/**
 * zoognoInvoiceService.js - issues Zoogno's own statutory documents, under Zoogno's GSTIN:
 *
 *   ZF  restaurant order (Section 9(5)): ONE invoice to the customer for the food, packaging
 *       and Zoogno's fees. The restaurant issues no invoice of its own for these orders.
 *   ZS  goods order: Zoogno's fees, to the customer (the seller invoices the goods).
 *   CR / CU  commission invoice to the seller, one per order, by the seller's GST status
 *       when the order was priced (registered = CR, B2B; unregistered = CU, B2C).
 *
 * Only orders priced with GST on top get these documents (paymentBreakdown.gstPricingMode
 * ON_TOP), so the new series start with that cut-over and older orders keep their numbering.
 *
 * Same guarantees as the seller register (invoiceService.js): each number is allocated inside
 * the transaction that creates its document (no gaps), unique indexes stop duplicates, and
 * documents are never deleted - cancelling keeps the number.
 */
import mongoose from "mongoose";
import ZoognoDocument from "../../models/zoognoDocument.js";
import Counter from "../../models/counter.js";
import Order from "../../models/order.js";
import Seller from "../../models/seller.js";
import User from "../../models/customer.js";
import { escapeRegExp } from "../admin/shared/sellerAdminUtils.js";
import logger from "../logger.js";
import { getGstConfig, stateCodeFromGstin, stateNameFromCode } from "./gstConfigService.js";
import { resolveSellerFssai } from "./fssaiService.js";
import {
  SUPPLY_KIND,
  deliveryStateCodeOf,
  displayStateName,
  placeOfSupplyFor,
} from "../../utils/placeOfSupply.js";
import { financialYearIST, formatZoognoDocNo, zoognoDocCounterId } from "./invoiceNumbering.js";
import {
  buildCommissionDocument,
  buildCustomerDocument,
  buildReturnCreditLines,
  totalsFromLines,
} from "./zoognoDocumentLines.js";
import {
  GST_PRICING_MODE,
  INVOICE_DOC_TYPE,
  INVOICE_ISSUE_TRIGGER,
  INVOICE_STATUS,
  ZOOGNO_RECIPIENT,
  ZOOGNO_SERIES,
} from "../../constants/finance.js";

const MAX_ISSUE_ATTEMPTS = 5;
const CUSTOMER_SERIES = [ZOOGNO_SERIES.RESTAURANT_ORDER, ZOOGNO_SERIES.ORDER_FEES];
const COMMISSION_SERIES = [ZOOGNO_SERIES.COMMISSION_REGISTERED, ZOOGNO_SERIES.COMMISSION_UNREGISTERED];

export async function ensureZoognoDocumentIndexes() {
  await ZoognoDocument.createIndexes();
}

// ─── helpers ────────────────────────────────────────────────────────────────

const isDuplicateKeyError = (err) => err?.code === 11000 || /E11000/.test(String(err?.message || ""));
const toPlain = (doc) => (doc && typeof doc.toObject === "function" ? doc.toObject() : doc);
const isCancelled = (o) => o?.workflowStatus === "CANCELLED" || o?.status === "cancelled";
const isOnTop = (o) => o?.paymentBreakdown?.gstPricingMode === GST_PRICING_MODE.ON_TOP;
const isDelivered = (o) => o?.workflowStatus === "DELIVERED" || o?.status === "delivered" || Boolean(o?.deliveredAt);

async function loadOrder(orderOrId) {
  if (orderOrId && typeof orderOrId === "object" && orderOrId._id && Array.isArray(orderOrId.items)) {
    return toPlain(orderOrId);
  }
  const id = orderOrId?._id || orderOrId;
  return id ? Order.findById(id).lean() : null;
}

async function runInTransaction(work) {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } finally {
    session.endSession();
  }
}

async function allocateSequence(counterId, session) {
  const doc = await Counter.findOneAndUpdate(
    { _id: counterId },
    { $inc: { sequence_value: 1 } },
    { upsert: true, new: true, session },
  );
  return doc.sequence_value;
}

async function loadContext(order) {
  const [gstConfig, seller, customer] = await Promise.all([
    getGstConfig(),
    order.seller
      ? Seller.findById(order.seller).select("name shopName gstin stateCode state fssaiNumber").lean()
      : null,
    order.customer ? User.findById(order.customer).select("name").lean() : null,
  ]);
  const zoognoStateCode =
    gstConfig.zoognoStateCode || (gstConfig.zoognoGstin ? stateCodeFromGstin(gstConfig.zoognoGstin) : "") || "";
  const sellerStateCode =
    seller?.stateCode || (seller?.gstin ? stateCodeFromGstin(seller.gstin) : null) || zoognoStateCode;
  return { gstConfig, seller, customer, zoognoStateCode, sellerStateCode };
}

/**
 * Create one document, allocating its number in the same transaction. `findExisting` makes it
 * idempotent: concurrent or repeated calls converge on the single document.
 */
async function persistDocument({ series, docType, fields, findExisting, orderId }) {
  const already = await findExisting();
  if (already) return { document: already, created: false };

  let lastErr;
  for (let attempt = 0; attempt < MAX_ISSUE_ATTEMPTS; attempt += 1) {
    const issuedAt = new Date();
    const financialYear = financialYearIST(issuedAt);
    try {
      const document = await runInTransaction(async (session) => {
        const documentSeq = await allocateSequence(zoognoDocCounterId(series, docType, financialYear), session);
        const documentNo = formatZoognoDocNo({ series, docType, financialYear, seq: documentSeq });
        const [created] = await ZoognoDocument.create(
          [{ ...fields, series, docType, status: INVOICE_STATUS.ISSUED, financialYear, documentNo, documentSeq, issuedAt }],
          { session },
        );
        if (orderId) {
          await Order.updateOne(
            { _id: orderId },
            {
              $push: {
                zoognoDocuments: { documentId: created._id, series, docType, documentNo, issuedAt },
              },
            },
            { session },
          );
        }
        return toPlain(created);
      });
      return { document, created: true };
    } catch (err) {
      lastErr = err;
      if (!isDuplicateKeyError(err)) throw err;
      const again = await findExisting();
      if (again) return { document: again, created: false };
    }
  }
  logger.error("Zoogno document issue failed after retries", { scope: "INVOICE", series, error: lastErr?.message });
  throw lastErr;
}

function supplierFields(ctx) {
  return {
    supplierLegalName: ctx.gstConfig.zoognoLegalName || "Zoogno",
    supplierGstin: ctx.gstConfig.zoognoGstin || "",
    supplierStateCode: ctx.zoognoStateCode,
  };
}

// ─── customer document (ZF / ZS) ──────────────────────────────────────────────

/**
 * Issue the order's customer document (ZF or ZS). Idempotent.
 * @returns {{ document, created, skipped? }}
 */
export async function issueZoognoCustomerDocument(orderOrId, { trigger = INVOICE_ISSUE_TRIGGER.DISPATCH } = {}) {
  const order = await loadOrder(orderOrId);
  if (!order) return { document: null, created: false, skipped: "ORDER_NOT_FOUND" };
  if (isCancelled(order)) return { document: null, created: false, skipped: "ORDER_CANCELLED" };
  if (!isOnTop(order)) return { document: null, created: false, skipped: "NOT_APPLICABLE" };

  const ctx = await loadContext(order);
  // Place of Supply per line: food + packaging where the restaurant is (s.12(4)), the fees
  // at the customer's confirmed delivery State (s.12(2)(b)). Orders without a confirmed
  // delivery State keep the seller's State for both, as before.
  const deliveryStateCode = deliveryStateCodeOf(order);
  const posArgs = { deliveryStateCode, sellerStateCode: ctx.sellerStateCode, supplierStateCode: ctx.zoognoStateCode };
  const foodPosCode = placeOfSupplyFor(SUPPLY_KIND.FOOD, posArgs);
  const feePosCode = placeOfSupplyFor(SUPPLY_KIND.SERVICE_FEE, posArgs);
  const built = buildCustomerDocument(order, {
    supplierStateCode: ctx.zoognoStateCode,
    foodPosCode,
    feePosCode,
    gstConfig: ctx.gstConfig,
  });
  if (!built) return { document: null, created: false, skipped: "NOT_APPLICABLE" };

  const { series, lines, isInterState, ...totals } = built;
  // Document-level POS: the one POS of all lines, or the customer's State when they differ.
  const lineCodes = [...new Set(lines.map((l) => l.placeOfSupplyCode).filter(Boolean))];
  const posCode = lineCodes.length === 1 ? lineCodes[0] : feePosCode;
  return persistDocument({
    series,
    docType: INVOICE_DOC_TYPE.INVOICE,
    orderId: order._id,
    findExisting: () =>
      ZoognoDocument.findOne({ orderMongoId: order._id, series, docType: INVOICE_DOC_TYPE.INVOICE }).lean(),
    fields: {
      issueTrigger: trigger,
      ...supplierFields(ctx),
      recipientType: ZOOGNO_RECIPIENT.CUSTOMER,
      recipientName: ctx.customer?.name || order.address?.name || "",
      supplyType: "B2C",
      placeOfSupply: displayStateName(posCode) || order.address?.state || "",
      placeOfSupplyCode: posCode,
      isInterState,
      orderMongoId: order._id,
      orderRefId: order.orderId,
      sellerId: order.seller,
      sellerName: ctx.seller?.shopName || ctx.seller?.name || "",
      customerState: deliveryStateCode ? displayStateName(deliveryStateCode) : order.address?.state || "",
      customerStateCode: deliveryStateCode || "",
      customerPincode: order.address?.pincode || "",
      sellerGstin: order.paymentBreakdown?.sellerTaxProfile?.gstin || null,
      sellerFssai: (await resolveSellerFssai(ctx.seller, order)) || null,
      customerId: order.customer,
      customerName: ctx.customer?.name || "",
      paymentMode: order.paymentMode || null,
      ...totals,
      lines,
    },
  });
}

// ─── commission document (CR / CU) ────────────────────────────────────────────

/** Issue the commission invoice to the seller for one delivered order. Idempotent. */
export async function issueCommissionDocument(orderOrId, { trigger = INVOICE_ISSUE_TRIGGER.DELIVERY_BACKSTOP } = {}) {
  const order = await loadOrder(orderOrId);
  if (!order) return { document: null, created: false, skipped: "ORDER_NOT_FOUND" };
  if (!isOnTop(order)) return { document: null, created: false, skipped: "NOT_APPLICABLE" };

  const ctx = await loadContext(order);
  // The seller (recipient) location, s.12(2)(a).
  const posCode = placeOfSupplyFor(SUPPLY_KIND.COMMISSION, {
    sellerStateCode: ctx.sellerStateCode,
    supplierStateCode: ctx.zoognoStateCode,
  });
  const built = buildCommissionDocument(order, {
    supplierStateCode: ctx.zoognoStateCode,
    posCode,
    gstConfig: ctx.gstConfig,
  });
  if (!built) return { document: null, created: false, skipped: "NOT_APPLICABLE" };

  const { series, lines, isInterState, recipientGstin, supplyType, ...totals } = built;
  const sellerName = ctx.seller?.shopName || ctx.seller?.name || "";
  return persistDocument({
    series,
    docType: INVOICE_DOC_TYPE.INVOICE,
    orderId: order._id,
    // One commission invoice per order, in whichever series it went to.
    findExisting: () =>
      ZoognoDocument.findOne({
        orderMongoId: order._id,
        series: { $in: COMMISSION_SERIES },
        docType: INVOICE_DOC_TYPE.INVOICE,
      }).lean(),
    fields: {
      issueTrigger: trigger,
      ...supplierFields(ctx),
      recipientType: ZOOGNO_RECIPIENT.SELLER,
      recipientName: sellerName,
      recipientGstin,
      supplyType,
      placeOfSupply: stateNameFromCode(posCode) || ctx.seller?.state || "",
      placeOfSupplyCode: posCode,
      isInterState,
      orderMongoId: order._id,
      orderRefId: order.orderId,
      sellerId: order.seller,
      sellerName,
      sellerGstin: recipientGstin,
      ...totals,
      lines,
    },
  });
}

// ─── cancellation / credit notes ──────────────────────────────────────────────

/**
 * Cancel the order's customer document (ZF/ZS) when the order is cancelled before delivery.
 * The number is kept. After delivery a credit note is the right instrument, so nothing changes.
 */
export async function cancelZoognoDocumentsForOrder(orderOrId, { reason = "Order cancelled", cancelledBy = "system" } = {}) {
  const order = await loadOrder(orderOrId);
  if (!order) return { cancelled: 0, skipped: "ORDER_NOT_FOUND" };
  // Orders priced before the switch never get Zoogno documents: nothing to look up.
  if (!isOnTop(order)) return { cancelled: 0, skipped: "NOT_APPLICABLE" };
  if (isDelivered(order)) return { cancelled: 0, skipped: "ALREADY_DELIVERED" };
  const result = await ZoognoDocument.updateMany(
    {
      orderMongoId: order._id,
      series: { $in: CUSTOMER_SERIES },
      docType: INVOICE_DOC_TYPE.INVOICE,
      status: INVOICE_STATUS.ISSUED,
    },
    {
      $set: {
        status: INVOICE_STATUS.CANCELLED,
        cancelledAt: new Date(),
        cancelReason: String(reason).slice(0, 500),
        cancelledBy,
      },
    },
  );
  return { cancelled: result.modifiedCount || 0 };
}

/**
 * Credit note on the ZF invoice for returned food (its own CN series). Idempotent per order.
 * `returnItems`: order.returnItems ({ itemIndex?, product, variantSlot?, quantity }).
 */
export async function issueZoognoCreditNoteForReturn(orderOrId, { returnItems = [], reason = "RETURN", noteKey } = {}) {
  const order = await loadOrder(orderOrId);
  if (!order) return { document: null, created: false, skipped: "ORDER_NOT_FOUND" };
  if (!isOnTop(order)) return { document: null, created: false, skipped: "NO_ORIGINAL_DOCUMENT" };
  const original = await ZoognoDocument.findOne({
    orderMongoId: order._id,
    series: ZOOGNO_SERIES.RESTAURANT_ORDER,
    docType: INVOICE_DOC_TYPE.INVOICE,
  }).lean();
  if (!original) return { document: null, created: false, skipped: "NO_ORIGINAL_DOCUMENT" };
  if (original.status === INVOICE_STATUS.CANCELLED) {
    return { document: null, created: false, skipped: "ORIGINAL_DOCUMENT_CANCELLED" };
  }

  const items = Array.isArray(order.items) ? order.items : [];
  const resolved = returnItems.map((ri) => ({
    quantity: ri.quantity,
    itemIndex: Number.isInteger(ri.itemIndex) && items[ri.itemIndex]
      ? ri.itemIndex
      : items.findIndex(
          (it) => String(it.product) === String(ri.product) && (ri.variantSlot == null || it.variantSlot === ri.variantSlot),
        ),
  }));
  const lines = buildReturnCreditLines(original, order, resolved);
  if (lines.length === 0) return { document: null, created: false, skipped: "NOTHING_TO_CREDIT" };

  const key = noteKey || `${INVOICE_DOC_TYPE.CREDIT_NOTE}:${order._id}:RETURN`;
  const { _id, documentNo, documentSeq, issuedAt, createdAt, updatedAt, __v, status, lines: _l, ...copy } = original;
  return persistDocument({
    series: ZOOGNO_SERIES.RESTAURANT_ORDER,
    docType: INVOICE_DOC_TYPE.CREDIT_NOTE,
    orderId: order._id,
    findExisting: () => ZoognoDocument.findOne({ noteKey: key }).lean(),
    fields: {
      ...copy,
      issueTrigger: INVOICE_ISSUE_TRIGGER.RETURN,
      ...totalsFromLines(lines),
      lines,
      // Only food is credited: inter-State follows those lines, not the original's fees.
      isInterState: lines.some((l) => Number(l.igstAmount) > 0),
      originalDocumentId: _id,
      originalDocumentNo: documentNo,
      reason: String(reason || "").slice(0, 500),
      noteKey: key,
      cancelledAt: undefined,
      cancelReason: undefined,
      cancelledBy: undefined,
    },
  });
}

// ─── reads ─────────────────────────────────────────────────────────────────────

export function getZoognoCustomerDocument(orderMongoId) {
  return ZoognoDocument.findOne({
    orderMongoId,
    series: { $in: CUSTOMER_SERIES },
    docType: INVOICE_DOC_TYPE.INVOICE,
  }).lean();
}

/**
 * Register filter. `sellerId` confines a seller to their own commission documents: the seller
 * controller always passes the authenticated seller, never a client value.
 */
export function buildZoognoDocumentFilter(params = {}) {
  const filter = {};
  if (params.sellerId) {
    filter.sellerId = mongoose.Types.ObjectId.isValid(String(params.sellerId))
      ? new mongoose.Types.ObjectId(String(params.sellerId))
      : params.sellerId;
  }
  if (params.series) {
    const list = String(params.series).split(",").filter(Boolean);
    filter.series = list.length > 1 ? { $in: list } : list[0];
  }
  if (params.docType) filter.docType = params.docType;
  if (params.status) filter.status = params.status;
  if (params.financialYear) filter.financialYear = params.financialYear;
  const term = String(params.search || "").trim();
  if (term) {
    const rx = new RegExp(escapeRegExp(term), "i");
    filter.$or = [{ documentNo: rx }, { originalDocumentNo: rx }, { orderRefId: rx }, { sellerName: rx }, { recipientName: rx }];
  }
  if (params.startDate || params.endDate) {
    filter.issuedAt = {};
    if (params.startDate) filter.issuedAt.$gte = new Date(params.startDate);
    if (params.endDate) {
      const end = new Date(params.endDate);
      end.setHours(23, 59, 59, 999);
      filter.issuedAt.$lte = end;
    }
  }
  return filter;
}

export async function listZoognoDocuments(params = {}, { skip = 0, limit = 25, page = 1 } = {}) {
  const filter = buildZoognoDocumentFilter(params);
  const [items, total] = await Promise.all([
    ZoognoDocument.find(filter).sort({ issuedAt: -1, _id: -1 }).skip(skip).limit(limit).lean(),
    ZoognoDocument.countDocuments(filter),
  ]);
  return { items, page, limit, total, totalPages: Math.ceil(total / limit) || 1 };
}

export async function getZoognoDocumentById(id, { sellerId } = {}) {
  if (!mongoose.Types.ObjectId.isValid(String(id))) return null;
  const filter = { _id: id };
  if (sellerId) {
    filter.sellerId = sellerId;
    filter.series = { $in: COMMISSION_SERIES }; // sellers see their commission invoices only
  }
  return ZoognoDocument.findOne(filter).lean();
}

export { COMMISSION_SERIES, CUSTOMER_SERIES };

/**
 * gstTransactionService.js
 *
 * Creates GST transaction records when an order is settled (delivered).
 *
 * Per delivered order, creates:
 *  1. SELLER_PRODUCT_SALE   — one per line item (seller's outward supply)
 *  2. ZOOGNO_SERVICE_SALE   — PLATFORM_FEE + DELIVERY_FEE (Zoogno's service supply)
 *  3. ZOOGNO_SELLER_COMMISSION — one per order (Zoogno's commission from seller)
 *
 * Section 52 TCS vs Section 9(5):
 *  - Section 52: Seller is the supplier. Seller raises invoice. Zoogno captures it.
 *    Zoogno collects TCS and files GSTR-8.
 *  - Section 9(5): Zoogno is deemed supplier. Zoogno raises invoice.
 *    Zoogno pays GST. This is applied only to specifically notified services/categories.
 *
 * Design: raw financial data from order.paymentBreakdown is the source of truth.
 *         This service READS from orders and WRITES to GstTransaction.
 *         It does NOT modify financial data.
 */

import GstTransaction from "../../models/gstTransaction.js";
import Seller from "../../models/seller.js";
import User from "../../models/customer.js";
import { roundCurrency } from "../../utils/money.js";
import { escapeRegExp } from "../admin/shared/sellerAdminUtils.js";
import {
  getGstConfig,
  computeFinancialYear,
  computeTaxPeriod,
  computeTaxBreakdown,
  computeInclusiveTaxBreakdown,
  stateCodeFromGstin,
  stateNameFromCode,
  nextInvoiceNumber,
  nextGstTxnId,
  buildSettlementId,
} from "./gstConfigService.js";
import {
  GST_TXN_TYPE,
  GST_SERVICE_TYPE,
  INVOICE_SERIES,
  INVOICE_ISSUE_TRIGGER,
  TAX_DOCUMENT_KIND,
  SELLER_GST_STATUS,
  COMMISSION_GST_RATE_PERCENT,
  ECO_TAX_MECHANISM,
  ZOOGNO_LINE_KIND,
  ZOOGNO_SERIES,
} from "../../constants/finance.js";
import { orderLineSale, isSellerSupplyTaxable } from "../../utils/lineGst.js";
import { feeAmountIncludingGst, isGstOnTop } from "../../utils/gstOnTop.js";
import { goodsEcoMechanism } from "../../utils/productType.js";
import { SELLER_TAX_PROFILE_FIELDS, sellerForOrderTax } from "../../utils/sellerGst.js";
import { issueInvoiceForOrder, issueCreditNoteForOrder } from "./invoiceService.js";
import {
  SUPPLY_KIND,
  deliveryStateCodeOf,
  displayStateName,
  placeOfSupplyFor,
} from "../../utils/placeOfSupply.js";
import {
  issueCommissionDocument,
  issueZoognoCreditNoteForReturn,
  issueZoognoCustomerDocument,
} from "./zoognoInvoiceService.js";

/**
 * Tax fields for a ledger row taken from a line of an issued Zoogno document: the rates from
 * the usual breakdown, the amounts exactly as printed on the document (no re-derivation).
 */
function taxFromDocumentLine(line, { supplierStateCode, posCode, customerGstin }) {
  const base = computeTaxBreakdown({
    supplierStateCode,
    posCode: line.placeOfSupplyCode || posCode,
    taxableValue: line.taxableValue,
    gstRate: line.gstRate,
    customerGstin,
  });
  // As printed: a line with IGST is inter-State, one with CGST/SGST is not.
  const printedInter =
    typeof line.isInterState === "boolean"
      ? line.isInterState
      : Number(line.igstAmount) > 0
        ? true
        : Number(line.cgstAmount) > 0 || Number(line.sgstAmount) > 0
          ? false
          : base.isInterState;
  const rate = Number(line.gstRate) || 0;
  const half = roundCurrency(rate / 2);
  return {
    ...base,
    isInterState: printedInter,
    igstRate: printedInter ? rate : 0,
    cgstRate: printedInter ? 0 : half,
    sgstRate: printedInter ? 0 : half,
    taxableValue: roundCurrency(line.taxableValue || 0),
    cgstAmount: roundCurrency(line.cgstAmount || 0),
    sgstAmount: roundCurrency(line.sgstAmount || 0),
    igstAmount: roundCurrency(line.igstAmount || 0),
    gstAmount: roundCurrency(line.gstAmount || 0),
    invoiceTotal: roundCurrency(line.lineTotal || 0),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Main Entry Point — called from settleDeliveredOrder
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Create all GST transaction records for a delivered order.
 * Safe to call: checks if records already exist (idempotent).
 *
 * @param {Object} order - Populated/partially populated order document
 * @param {Object} opts
 * @param {mongoose.ClientSession} opts.session - DB session (optional)
 * @param {Object} opts.payoutRef - Payout document created during settlement
 */
export async function createGstTransactionsForOrder(order, { session, payoutRef } = {}) {
  try {
    // Idempotency: skip if already created
    const existing = await GstTransaction.countDocuments(
      { orderId: order._id, status: "ACTIVE" },
      session ? { session } : {},
    );
    if (existing > 0) return;

    const gstConfig = await getGstConfig();
    const deliveredAt = order.deliveredAt || order.updatedAt || new Date();
    const financialYear = computeFinancialYear(deliveredAt, gstConfig.fyStartMonth);
    const taxPeriod = computeTaxPeriod(deliveredAt);

    // Fetch seller & customer data
    const [seller, customer] = await Promise.all([
      order.seller
        ? Seller.findById(order.seller)
            .select(`name shopName state ${SELLER_TAX_PROFILE_FIELDS}`)
            .lean()
            .then((s) => sellerForOrderTax(s, order))
        : null,
      order.customer
        ? User.findById(order.customer).select("name email phone addresses").lean()
        : null,
    ]);

    // The seller's tax invoice is normally raised at dispatch (confirmPickupAtomic). This is the
    // backstop: it returns that invoice, or - if dispatch-time issuance was missed (e.g. an
    // admin "delivered" override) - raises it now, flagged DELIVERY_BACKSTOP for audit.
    // Failure here must not stop the Zoogno service/commission records being created.
    let invoice = null;
    try {
      const issued = await issueInvoiceForOrder(order, {
        trigger: INVOICE_ISSUE_TRIGGER.DELIVERY_BACKSTOP,
      });
      invoice = issued.invoice;
    } catch (invoiceErr) {
      console.error("[GstTransactionService] Invoice backstop failed:", invoiceErr.message, { orderId: String(order._id) });
    }

    // GST-on-top orders: Zoogno's own customer document (ZF / ZS), normally issued at dispatch
    // with the seller's invoice; this returns it, or raises it late as a backstop.
    let zoognoCustomerDoc = null;
    if (isGstOnTop(order.paymentBreakdown)) {
      try {
        const issued = await issueZoognoCustomerDocument(order, {
          trigger: INVOICE_ISSUE_TRIGGER.DELIVERY_BACKSTOP,
        });
        zoognoCustomerDoc = issued.document;
      } catch (docErr) {
        console.error("[GstTransactionService] Zoogno document backstop failed:", docErr.message, { orderId: String(order._id) });
      }
    }

    const ctx = buildContext({ order, seller, customer, gstConfig, financialYear, taxPeriod, deliveredAt, payoutRef });
    ctx.invoice = invoice;
    ctx.zoognoCustomerDoc = zoognoCustomerDoc;

    const docs = [];

    // 1. SELLER_PRODUCT_SALE records (per line item)
    const sellerSaleDocs = await buildSellerProductSaleDocs(ctx);
    docs.push(...sellerSaleDocs);

    // 2. ZOOGNO_SERVICE_SALE records (platform fee + delivery fee)
    const zoognoServiceDocs = await buildZoognoServiceDocs(ctx);
    docs.push(...zoognoServiceDocs);

    // 3. ZOOGNO_SELLER_COMMISSION record
    if ((order.paymentBreakdown?.adminProductCommissionTotal || 0) > 0) {
      const commissionDoc = await buildCommissionDoc(ctx);
      if (commissionDoc) docs.push(commissionDoc);
    }

    if (docs.length > 0) {
      const insertOpts = session ? { session } : {};
      await GstTransaction.insertMany(docs, insertOpts);
    }
  } catch (err) {
    // Non-blocking: GST txn creation failure must NOT break the finance settlement
    console.error("[GstTransactionService] Error creating GST transactions:", err.message, { orderId: String(order._id) });
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Context Builder — shared state for all sub-builders
// ─────────────────────────────────────────────────────────────────────────────

function buildContext({ order, seller, customer, gstConfig, financialYear, taxPeriod, deliveredAt, payoutRef }) {
  const breakdown = order.paymentBreakdown || {};

  // Seller state
  const sellerGstin = seller?.gstin || null;
  const sellerGstStatus = seller?.gstStatus || "UNREGISTERED";
  let sellerStateCode = seller?.stateCode || null;
  if (!sellerStateCode && sellerGstin) {
    sellerStateCode = stateCodeFromGstin(sellerGstin);
  }
  const sellerState = stateNameFromCode(sellerStateCode);
  const sellerEcoMechanism = seller?.ecoTaxMechanism || gstConfig.defaultEcoTaxMechanism;

  // Zoogno state (supplier for service/commission invoices)
  const zoognoStateCode = gstConfig.zoognoStateCode || "";
  const zoognoGstin = gstConfig.zoognoGstin || "";

  // Customer's delivery State as confirmed at checkout (null on older orders).
  const deliveryStateCode = deliveryStateCodeOf(order);
  const deliveryState = deliveryStateCode ? displayStateName(deliveryStateCode) : order.address?.state || "";
  const customerGstin = null; // B2C consumers typically don't provide GSTIN
  // Place of Supply per kind of supply (utils/placeOfSupply.js): goods and the fees at the
  // delivery State, restaurant food at the restaurant's State. Without a confirmed delivery
  // State everything stays at the seller's State, as it was.
  const posArgs = { deliveryStateCode, sellerStateCode: sellerStateCode || "", supplierStateCode: zoognoStateCode };
  const goodsPosCode = placeOfSupplyFor(SUPPLY_KIND.GOODS, posArgs) || "";
  const foodPosCode = placeOfSupplyFor(SUPPLY_KIND.FOOD, posArgs) || "";
  const feePosCode = placeOfSupplyFor(SUPPLY_KIND.SERVICE_FEE, posArgs) || "";
  const posCode = sellerStateCode || ""; // legacy single POS (kept for callers that still read it)

  const settlementId = payoutRef
    ? buildSettlementId(payoutRef._id)
    : buildSettlementId(order._id, "ORD");

  return {
    order,
    breakdown,
    seller,
    customer,
    gstConfig,
    financialYear,
    taxPeriod,
    taxPeriodDate: deliveredAt,
    deliveredAt,
    payoutRef,

    sellerGstin,
    sellerGstStatus,
    sellerStateCode,
    sellerState,
    sellerEcoMechanism,

    zoognoStateCode,
    zoognoGstin,
    customerGstin,
    posCode,
    goodsPosCode,
    foodPosCode,
    feePosCode,
    deliveryState,
    deliveryStateCode,
    settlementId,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// 1. SELLER_PRODUCT_SALE (per line item)
// ─────────────────────────────────────────────────────────────────────────────

async function buildSellerProductSaleDocs(ctx) {
  const { order, breakdown, gstConfig, financialYear, taxPeriod, ctx: _c, ...rest } = { ...ctx };
  const items = order.items || [];
  if (items.length === 0) return [];

  // The seller's sale belongs to the period of its INVOICE date (time of supply, CGST s.12(2)),
  // not the delivery date - otherwise an order dispatched on 31 Jan and delivered on 1 Feb
  // would report in February against a January-dated invoice and fail to reconcile with the
  // seller's GSTR-1. Falls back to delivery date only if no invoice exists.
  const invoice = ctx.invoice || null;
  // Food with GST on top is invoiced by ZOOGNO on its ZF invoice (Section 9(5)): those rows follow
  // that document. Goods follow the seller's invoice - on an order with both, each line its own.
  const zf = ctx.zoognoCustomerDoc?.series === ZOOGNO_SERIES.RESTAURANT_ORDER ? ctx.zoognoCustomerDoc : null;
  const periodOf = (document) => ({
    financialYear: document?.financialYear || financialYear,
    taxPeriod: document ? computeTaxPeriod(document.issuedAt) : taxPeriod,
    taxPeriodDate: document?.issuedAt || ctx.taxPeriodDate,
  });
  // With GST on top a restaurant's goods are its own Section 52 supply (utils/productType.js).
  const goodsMechanism = isGstOnTop(breakdown) ? goodsEcoMechanism(ctx.sellerEcoMechanism) : ctx.sellerEcoMechanism;
  const zfFields = zf
    ? {
        section: ECO_TAX_MECHANISM.SECTION_9_5,
        zoognoInvoiceNo: zf.documentNo,
        zoognoInvoiceDate: zf.issuedAt,
        zoognoInvoiceSeries: zf.series,
      }
    : {};

  const docs = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    // On a ZF line the GST is Zoogno's (9(5)) whatever the restaurant's registration, and the
    // row carries the amounts printed on the ZF invoice.
    const zfLine = zf?.lines?.find((l) => l.kind === ZOOGNO_LINE_KIND.FOOD && l.lineItemIndex === i);
    const period = periodOf(zfLine ? zf : invoice);
    const lineMechanism = zfLine ? ECO_TAX_MECHANISM.SECTION_9_5 : goodsMechanism;
    const gstTxnId = await nextGstTxnId(period.financialYear);
    const sale = orderLineSale(order, i);
    const qty = sale.quantity;
    // Follows the issued document where there is one, so the ledger and the invoice agree.
    const registered = invoice
      ? invoice.documentKind === TAX_DOCUMENT_KIND.TAX_INVOICE
      : ctx.sellerGstStatus === SELLER_GST_STATUS.REGISTERED;
    const taxable = isSellerSupplyTaxable({
      gstStatus: registered ? SELLER_GST_STATUS.REGISTERED : SELLER_GST_STATUS.UNREGISTERED,
      ecoTaxMechanism: lineMechanism,
    });
    const gstRate = taxable ? sale.gstRate : 0;

    // Food: the ZF line's POS (restaurant State). Goods: the seller invoice's POS (delivery State).
    const rowPos = zfLine
      ? zfLine.placeOfSupplyCode || ctx.foodPosCode
      : invoice?.placeOfSupplyCode || ctx.goodsPosCode;
    const taxBreak = zfLine
      ? taxFromDocumentLine(zfLine, {
          supplierStateCode: zf.supplierStateCode || ctx.zoognoStateCode || ctx.sellerStateCode,
          posCode: rowPos,
          customerGstin: ctx.customerGstin,
        })
      : computeInclusiveTaxBreakdown({
          supplierStateCode: ctx.sellerStateCode,
          posCode: rowPos,
          grossValue: sale.netValue,
          gstRate,
          customerGstin: ctx.customerGstin,
        });

    // TCS is what was actually withheld when the order was priced (utils/sellerTcs.js). Orders
    // priced before that existed had nothing withheld, so they record none.
    const frozenTcs = ctx.breakdown?.lineItems?.[i] || {};
    const tcsAmount = roundCurrency(frozenTcs.tcsAmount || 0);
    const tcsTaxableValue = roundCurrency(frozenTcs.tcsTaxableValue || 0);
    const tcsApplicable = tcsTaxableValue > 0;

    docs.push({
      gstTxnId,
      txnType: GST_TXN_TYPE.SELLER_PRODUCT_SALE,
      status: "ACTIVE",
      orderId: order._id,
      orderRefId: order.orderId,
      lineItemIndex: i,
      lineItemId: item._id || undefined,

      financialYear: period.financialYear,
      taxPeriod: period.taxPeriod,
      taxPeriodDate: period.taxPeriodDate,

      // Seller
      sellerId: order.seller,
      sellerName: ctx.seller?.shopName || ctx.seller?.name || "",
      sellerGstin: ctx.sellerGstin,
      sellerGstStatus: ctx.sellerGstStatus,
      sellerStateCode: ctx.sellerStateCode,
      sellerState: ctx.sellerState,
      sellerEcoTaxMechanism: lineMechanism,

      // Customer
      customerId: order.customer,
      customerName: ctx.customer?.name || "",
      customerGstin: ctx.customerGstin,
      customerType: ctx.customerGstin ? "B2B" : "B2C",
      customerState: ctx.deliveryState,
      customerStateCode: ctx.deliveryStateCode || undefined,

      // Supply
      supplyType: ctx.customerGstin ? "B2B" : "B2C",
      placeOfSupply: displayStateName(rowPos) || ctx.deliveryState,
      placeOfSupplyCode: rowPos,
      isInterState: taxBreak.isInterState,
      isUnionTerritory: taxBreak.isUnionTerritory,
      section: lineMechanism,

      // Invoice (Section 52: seller raises own invoice) - the seller's statutory number from
      // their own series, plus Zoogno's platform-wide reference. Null only for orders that
      // pre-date dual numbering; reports show those as such rather than inventing a number.
      // A food line is on Zoogno's ZF instead (zfFields below), never on the seller's invoice.
      supplierInvoiceNo: zfLine ? null : invoice?.sellerDocNo || null,
      supplierInvoiceDate: (zfLine ? zf.issuedAt : invoice?.issuedAt) || ctx.deliveredAt,
      zoognoRefNo: zfLine ? null : invoice?.zoognoRefNo || null,
      invoiceId: zfLine ? undefined : invoice?._id || undefined,

      // Product line
      productId: item.product,
      productName: item.name,
      hsnSac: item.hsnCode || "",
      quantity: qty,
      unit: "NOS",

      // Tax
      grossValue: sale.grossValue,
      discountAmount: sale.discount,
      ...taxBreak,
      cessRate: 0,
      cessAmount: 0,

      // TCS
      tcsApplicable,
      tcsRate: tcsApplicable ? ctx.breakdown.tcsRate : 0,
      tcsAmount,
      tcsTaxableValue,
      tcsGstin: tcsApplicable ? (gstConfig.tcsGstin || gstConfig.zoognoGstin) : null,

      // Settlement
      settlementId: ctx.settlementId,
      payoutId: ctx.payoutRef?._id,
      settlementDate: ctx.deliveredAt,
      settlementStatus: "PENDING",

      generatedBy: "SYSTEM",
      ...(zfLine ? zfFields : {}),
    });
  }

  // The restaurant's packaging charge is part of the same 9(5) supply, at the same rate.
  const packagingLine = zf?.lines?.find((l) => l.kind === ZOOGNO_LINE_KIND.PACKAGING);
  if (packagingLine) {
    const zfPeriod = periodOf(zf);
    const gstTxnId = await nextGstTxnId(zfPeriod.financialYear);
    const rowPos = packagingLine.placeOfSupplyCode || ctx.foodPosCode;
    const taxBreak = taxFromDocumentLine(packagingLine, {
      supplierStateCode: zf.supplierStateCode || ctx.zoognoStateCode || ctx.sellerStateCode,
      posCode: rowPos,
      customerGstin: ctx.customerGstin,
    });
    docs.push({
      gstTxnId,
      txnType: GST_TXN_TYPE.SELLER_PRODUCT_SALE,
      status: "ACTIVE",
      orderId: order._id,
      orderRefId: order.orderId,
      lineItemIndex: -1, // not an order item
      financialYear: zfPeriod.financialYear,
      taxPeriod: zfPeriod.taxPeriod,
      taxPeriodDate: zfPeriod.taxPeriodDate,
      sellerId: order.seller,
      sellerName: ctx.seller?.shopName || ctx.seller?.name || "",
      sellerGstin: ctx.sellerGstin,
      sellerGstStatus: ctx.sellerGstStatus,
      sellerStateCode: ctx.sellerStateCode,
      sellerState: ctx.sellerState,
      sellerEcoTaxMechanism: ctx.sellerEcoMechanism,
      customerId: order.customer,
      customerName: ctx.customer?.name || "",
      customerGstin: ctx.customerGstin,
      customerType: "B2C",
      customerState: ctx.deliveryState,
      customerStateCode: ctx.deliveryStateCode || undefined,
      supplyType: "B2C",
      placeOfSupply: displayStateName(rowPos) || ctx.deliveryState,
      placeOfSupplyCode: rowPos,
      isInterState: taxBreak.isInterState,
      isUnionTerritory: taxBreak.isUnionTerritory,
      supplierInvoiceNo: null,
      supplierInvoiceDate: zf.issuedAt,
      productName: "Packaging charges",
      hsnSac: packagingLine.hsnSac || "",
      quantity: 1,
      unit: "NOS",
      grossValue: packagingLine.lineTotal,
      discountAmount: 0,
      ...taxBreak,
      cessRate: 0,
      cessAmount: 0,
      tcsApplicable: false,
      tcsRate: 0,
      tcsAmount: 0,
      tcsTaxableValue: 0,
      settlementId: ctx.settlementId,
      payoutId: ctx.payoutRef?._id,
      settlementDate: ctx.deliveredAt,
      settlementStatus: "PENDING",
      generatedBy: "SYSTEM",
      ...zfFields,
    });
  }
  return docs;
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. ZOOGNO_SERVICE_SALE (platform fee + delivery fee)
// ─────────────────────────────────────────────────────────────────────────────

async function buildZoognoServiceDocs(ctx) {
  const { breakdown, gstConfig } = ctx;
  const docs = [];

  // GST-on-top orders: the fees are on Zoogno's ZF / ZS document, issued at dispatch, so the rows
  // carry its number, date and exact amounts. Older orders keep the delivery-time ZG_INV number.
  const zoognoDoc = ctx.zoognoCustomerDoc || null;
  const financialYear = zoognoDoc?.financialYear || ctx.financialYear;
  const taxPeriod = zoognoDoc ? computeTaxPeriod(zoognoDoc.issuedAt) : ctx.taxPeriod;
  const taxPeriodDate = zoognoDoc?.issuedAt || ctx.taxPeriodDate;

  // Zoogno invoice number — shared across platform + delivery on same order
  const zoognoInvoiceNo = zoognoDoc
    ? zoognoDoc.documentNo
    : await nextInvoiceNumber(INVOICE_SERIES.ZOOGNO_SERVICE, financialYear);
  const zoognoInvoiceDate = zoognoDoc?.issuedAt || ctx.deliveredAt;
  const zoognoInvoiceSeries = zoognoDoc?.series || INVOICE_SERIES.ZOOGNO_SERVICE;

  const serviceLines = [];
  // Each amount below has its GST backed out. On GST-on-top orders that is the fee PLUS the GST
  // added to it (frozen on the order), and surge, a delivery charge with its own added GST, is
  // reported as a second delivery-type line. GST-inclusive orders are reported exactly as before.
  const onTop = isGstOnTop(breakdown);

  // Platform fee
  const platformFee = feeAmountIncludingGst(breakdown, "platformFee");
  if (platformFee > 0) {
    serviceLines.push({
      serviceType: GST_SERVICE_TYPE.PLATFORM_FEE,
      kind: ZOOGNO_LINE_KIND.PLATFORM_FEE,
      sacCode: gstConfig.platformFeeSac,
      sacDescription: gstConfig.platformFeeDescription,
      amount: platformFee,
      gstRate: breakdown.serviceGstRates?.platformFee ?? gstConfig.platformFeeGstRate,
    });
  }

  // Delivery fee
  const deliveryFee = feeAmountIncludingGst(breakdown, "deliveryFee");
  if (deliveryFee > 0) {
    serviceLines.push({
      serviceType: GST_SERVICE_TYPE.DELIVERY_FEE,
      kind: ZOOGNO_LINE_KIND.DELIVERY_FEE,
      sacCode: gstConfig.deliveryFeeSac,
      sacDescription: gstConfig.deliveryFeeDescription,
      amount: deliveryFee,
      gstRate: breakdown.serviceGstRates?.deliveryFee ?? gstConfig.deliveryFeeGstRate,
    });
  }
  const surgeCharge = onTop ? feeAmountIncludingGst(breakdown, "surgeCharge") : 0;
  if (surgeCharge > 0) {
    serviceLines.push({
      serviceType: GST_SERVICE_TYPE.DELIVERY_FEE,
      kind: ZOOGNO_LINE_KIND.SURGE_CHARGE,
      sacCode: gstConfig.deliveryFeeSac,
      sacDescription: `${gstConfig.deliveryFeeDescription} (surge)`,
      amount: surgeCharge,
      gstRate:
        breakdown.serviceGstRates?.surgeCharge ??
        breakdown.serviceGstRates?.deliveryFee ??
        gstConfig.deliveryFeeGstRate,
    });
  }

  // Handling fee
  const handlingFee = feeAmountIncludingGst(breakdown, "handlingFee");
  if (handlingFee > 0) {
    serviceLines.push({
      serviceType: GST_SERVICE_TYPE.HANDLING_FEE,
      kind: ZOOGNO_LINE_KIND.HANDLING_FEE,
      sacCode: gstConfig.handlingFeeSac,
      sacDescription: gstConfig.handlingFeeDescription,
      amount: handlingFee,
      gstRate: breakdown.serviceGstRates?.handlingFee ?? gstConfig.handlingFeeGstRate,
    });
  }

  for (const line of serviceLines) {
    const gstTxnId = await nextGstTxnId(financialYear);

    // Zoogno is the supplier for service invoices
    const docLine = zoognoDoc?.lines?.find((l) => l.kind === line.kind);
    // Fees: supplied where the customer receives them (the delivery State).
    const rowPos = docLine?.placeOfSupplyCode || ctx.feePosCode;
    const taxBreak = docLine
      ? taxFromDocumentLine(docLine, {
          supplierStateCode: ctx.zoognoStateCode,
          posCode: rowPos,
          customerGstin: ctx.customerGstin,
        })
      : computeInclusiveTaxBreakdown({
          supplierStateCode: ctx.zoognoStateCode,
          posCode: rowPos,
          grossValue: line.amount,
          gstRate: line.gstRate,
          customerGstin: ctx.customerGstin,
        });

    docs.push({
      gstTxnId,
      txnType: GST_TXN_TYPE.ZOOGNO_SERVICE_SALE,
      status: "ACTIVE",
      orderId: ctx.order._id,
      orderRefId: ctx.order.orderId,

      financialYear,
      taxPeriod,
      taxPeriodDate,

      // For service invoices, Zoogno is the seller/supplier
      sellerId: ctx.order.seller,
      sellerName: ctx.seller?.shopName || ctx.seller?.name || "",
      sellerGstin: ctx.sellerGstin,
      sellerGstStatus: ctx.sellerGstStatus,
      sellerStateCode: ctx.zoognoStateCode, // Zoogno's state as supplier
      sellerState: ctx.gstConfig.zoognoState,
      sellerEcoTaxMechanism: ctx.sellerEcoMechanism,

      // Customer
      customerId: ctx.order.customer,
      customerName: ctx.customer?.name || "",
      customerGstin: ctx.customerGstin,
      customerType: ctx.customerGstin ? "B2B" : "B2C",
      customerState: ctx.deliveryState,
      customerStateCode: ctx.deliveryStateCode || undefined,

      // Supply
      supplyType: ctx.customerGstin ? "B2B" : "B2C",
      placeOfSupply: displayStateName(rowPos) || ctx.deliveryState,
      placeOfSupplyCode: rowPos,
      isInterState: taxBreak.isInterState,
      isUnionTerritory: taxBreak.isUnionTerritory,
      section: "SECTION_52_TCS", // Zoogno's own service is always its own supply

      // Invoice
      zoognoInvoiceNo,
      zoognoInvoiceDate,
      zoognoInvoiceSeries,

      // Service line
      hsnSac: line.sacCode,
      quantity: 1,
      unit: "SRV",
      serviceType: line.serviceType,
      sacCode: line.sacCode,
      sacDescription: line.sacDescription,

      // Tax
      grossValue: line.amount,
      discountAmount: 0,
      ...taxBreak,
      cessRate: 0,
      cessAmount: 0,

      // No TCS on Zoogno's own service invoices
      tcsApplicable: false,

      // Settlement
      settlementId: ctx.settlementId,
      payoutId: ctx.payoutRef?._id,
      settlementDate: ctx.deliveredAt,
      settlementStatus: "PENDING",

      generatedBy: "SYSTEM",
    });
  }
  return docs;
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. ZOOGNO_SELLER_COMMISSION
// ─────────────────────────────────────────────────────────────────────────────

async function buildCommissionDoc(ctx) {
  const { breakdown, gstConfig, financialYear, taxPeriod } = ctx;
  const commissionBase = roundCurrency(breakdown.productSubtotal || 0);
  const commissionValue = roundCurrency(breakdown.adminProductCommissionTotal || 0);
  if (commissionValue <= 0) return null;

  // Determine commission % from snapshot if available, else compute
  const commissionPct = commissionBase > 0
    ? roundCurrency((commissionValue / commissionBase) * 100)
    : 0;

  // GST-on-top orders: the commission invoice is Zoogno's CR (registered seller) or CU
  // (unregistered) document, issued here at delivery. If that fails the row still gets written
  // with the old ZG_COM number, so the ledger is never missing the commission.
  let commissionDoc = null;
  if (isGstOnTop(breakdown)) {
    try {
      commissionDoc = (await issueCommissionDocument(ctx.order)).document;
    } catch (docErr) {
      console.error("[GstTransactionService] Commission document failed:", docErr.message, { orderId: String(ctx.order._id) });
    }
  }

  const gstTxnId = await nextGstTxnId(financialYear);
  const commissionInvoiceNo = commissionDoc
    ? commissionDoc.documentNo
    : await nextInvoiceNumber(INVOICE_SERIES.ZOOGNO_COMMISSION, financialYear);

  // The rate actually deducted from the payout wins over today's configuration.
  const commissionGstRate =
    breakdown.commissionGstRate ??
    (breakdown.commissionGstAmount > 0 ? COMMISSION_GST_RATE_PERCENT : gstConfig.commissionGstRate);

  // Zoogno charges seller: Zoogno's state is supplier state, seller's state is recipient state
  const docLine = commissionDoc?.lines?.find((l) => l.kind === ZOOGNO_LINE_KIND.COMMISSION);
  const taxBreak = docLine
    ? taxFromDocumentLine(docLine, {
        supplierStateCode: ctx.zoognoStateCode,
        posCode: ctx.sellerStateCode || ctx.zoognoStateCode,
        customerGstin: commissionDoc.recipientGstin,
      })
    : computeTaxBreakdown({
        supplierStateCode: ctx.zoognoStateCode,
        posCode: ctx.sellerStateCode || ctx.zoognoStateCode,
        taxableValue: commissionValue,
        gstRate: commissionGstRate,
        customerGstin: ctx.sellerGstin, // Seller may be registered (B2B)
      });
  // A CU invoice goes to the seller as unregistered, even if a GSTIN is on file but unverified.
  const recipientGstin = commissionDoc ? commissionDoc.recipientGstin || null : ctx.sellerGstin;

  return {
    gstTxnId,
    txnType: GST_TXN_TYPE.ZOOGNO_SELLER_COMMISSION,
    status: "ACTIVE",
    orderId: ctx.order._id,
    orderRefId: ctx.order.orderId,

    financialYear,
    taxPeriod,
    taxPeriodDate: ctx.taxPeriodDate,

    // Commission: seller is the recipient (customer here)
    sellerId: ctx.order.seller,
    sellerName: ctx.seller?.shopName || ctx.seller?.name || "",
    sellerGstin: ctx.sellerGstin,
    sellerGstStatus: ctx.sellerGstStatus,
    sellerStateCode: ctx.sellerStateCode,
    sellerState: ctx.sellerState,
    sellerEcoTaxMechanism: ctx.sellerEcoMechanism,

    // Seller is the "customer" for commission invoice
    customerId: ctx.order.seller,
    customerName: ctx.seller?.shopName || ctx.seller?.name || "",
    customerGstin: recipientGstin,
    customerType: recipientGstin ? "B2B" : "B2C",
    customerState: ctx.sellerState,
    customerStateCode: ctx.sellerStateCode,

    // Supply: Zoogno to seller
    supplyType: recipientGstin ? "B2B" : "B2C",
    placeOfSupply: ctx.sellerState,
    placeOfSupplyCode: ctx.sellerStateCode,
    isInterState: taxBreak.isInterState,
    isUnionTerritory: taxBreak.isUnionTerritory,
    section: "NOT_APPLICABLE", // Commission is Zoogno's own outward supply

    // Invoice — Zoogno raises commission invoice to seller
    zoognoInvoiceNo: commissionInvoiceNo,
    zoognoInvoiceDate: commissionDoc?.issuedAt || ctx.deliveredAt,
    zoognoInvoiceSeries: commissionDoc?.series || INVOICE_SERIES.ZOOGNO_COMMISSION,

    // Service line
    hsnSac: gstConfig.commissionSac,
    quantity: 1,
    unit: "SRV",
    serviceType: GST_SERVICE_TYPE.OTHER,
    sacCode: gstConfig.commissionSac,
    sacDescription: gstConfig.commissionDescription,

    // Tax
    // Commission is charged to the seller with GST on top.
    grossValue: taxBreak.invoiceTotal,
    discountAmount: 0,
    taxableValue: commissionValue,
    gstRate: commissionGstRate,
    ...taxBreak,
    cessRate: 0,
    cessAmount: 0,

    // Commission-specific
    commissionPercentage: commissionPct,
    commissionBase,
    commissionValue,
    commissionGstAmount: taxBreak.gstAmount,
    commissionInvoiceTotal: taxBreak.invoiceTotal,

    // No TCS on commission invoices
    tcsApplicable: false,

    // Settlement
    settlementId: ctx.settlementId,
    payoutId: ctx.payoutRef?._id,
    settlementDate: ctx.deliveredAt,
    settlementStatus: "PENDING",

    generatedBy: "SYSTEM",
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Credit Note Creation (for Returns)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Issue the seller's CREDIT NOTE for a completed return and mirror it into the GST ledger.
 *
 *  1. The statutory document (seller's own CN series + Zoogno reference, linked to the original
 *     invoice number) is issued by invoiceService - only for the items actually returned.
 *  2. GstTransaction CREDIT_NOTE rows are written so the CA-package CSVs net the sale off.
 *
 * Idempotent and self-healing: re-running returns the same credit note and only writes
 * ledger rows that are missing. Orders with no issued invoice (delivered before dual
 * numbering existed) are skipped - a credit note must reference a real invoice number.
 *
 * Throws on failure so the caller can log it; the refund itself is already complete.
 */
export async function createCreditNoteForReturn(order, refundAmount, { session } = {}) {
  const returnItems = (Array.isArray(order.returnItems) ? order.returnItems : [])
    .map((ri) => (typeof ri?.toObject === "function" ? ri.toObject() : ri))
    .filter((ri) => ri && ri.status !== "rejected");

  // Each returned line is credited by whoever invoiced it: goods by the seller (seller's CN
  // series), food priced with GST on top by Zoogno (ZF credit note, Section 9(5)). An order with
  // both can get one of each; issueCreditNoteForOrder and the ZF note each take only their lines.
  const notes = [];
  const seller = await issueCreditNoteForOrder(order, { returnItems, reason: "RETURN" });
  if (seller.note) notes.push({ note: seller.note, created: seller.created, zoognoNote: false });
  let skipped = seller.note ? undefined : seller.skipped;

  if (isGstOnTop(order.paymentBreakdown) && order.paymentBreakdown?.section95?.applicable) {
    const zf = await issueZoognoCreditNoteForReturn(order, { returnItems, reason: "RETURN" });
    if (zf.document) {
      const d = zf.document;
      notes.push({
        note: { ...d, sellerDocNo: d.documentNo, zoognoRefNo: d.documentNo, originalSellerDocNo: d.originalDocumentNo },
        created: zf.created,
        zoognoNote: true,
      });
    } else if (!notes.length && !["NO_ORIGINAL_DOCUMENT", "NOTHING_TO_CREDIT"].includes(zf.skipped)) {
      skipped = zf.skipped;
    }
  }

  if (notes.length === 0) {
    if (skipped && !["NO_ORIGINAL_INVOICE", "NOTHING_TO_CREDIT"].includes(skipped)) {
      console.warn(`[GstTransactionService] Credit note not issued (${skipped})`, { orderId: String(order._id) });
    }
    return { note: null, notes: [], skipped };
  }

  for (const entry of notes) {
    await mirrorCreditNoteToLedger(order, entry.note, { zoognoNote: entry.zoognoNote, session });
  }
  return { note: notes[0].note, created: notes[0].created, notes: notes.map((n) => n.note) };
}

/** GstTransaction CREDIT_NOTE rows for one credit note, netting off the matching sale rows. */
async function mirrorCreditNoteToLedger(order, note, { zoognoNote = false, session } = {}) {
  const alreadyMirrored = await GstTransaction.countDocuments({
    orderId: order._id,
    txnType: GST_TXN_TYPE.CREDIT_NOTE,
    creditNoteNo: note.sellerDocNo,
  });
  if (alreadyMirrored > 0) return;

  const originals = await GstTransaction.find({
    orderId: order._id,
    txnType: GST_TXN_TYPE.SELLER_PRODUCT_SALE,
    status: "ACTIVE",
  }).lean();
  const originalByLine = new Map(originals.map((o) => [o.lineItemIndex, o]));

  const taxPeriod = computeTaxPeriod(note.issuedAt);
  const docs = [];
  for (const line of note.lines || []) {
    const orig = originalByLine.get(line.lineItemIndex);
    if (!orig) continue; // no matching sale row in the ledger to net off
    const gstTxnId = await nextGstTxnId(note.financialYear);

    docs.push({
      gstTxnId,
      txnType: GST_TXN_TYPE.CREDIT_NOTE,
      status: "ACTIVE",
      orderId: order._id,
      orderRefId: order.orderId,
      lineItemIndex: line.lineItemIndex,

      financialYear: note.financialYear,
      taxPeriod,
      taxPeriodDate: note.issuedAt,

      sellerId: orig.sellerId,
      sellerName: orig.sellerName,
      sellerGstin: orig.sellerGstin,
      sellerGstStatus: orig.sellerGstStatus,
      sellerStateCode: orig.sellerStateCode,
      sellerState: orig.sellerState,
      sellerEcoTaxMechanism: orig.sellerEcoTaxMechanism,

      customerId: orig.customerId,
      customerName: orig.customerName,
      customerGstin: orig.customerGstin,
      customerType: orig.customerType,
      customerState: orig.customerState,

      supplyType: orig.supplyType,
      placeOfSupply: orig.placeOfSupply,
      placeOfSupplyCode: orig.placeOfSupplyCode,
      isInterState: orig.isInterState,
      isUnionTerritory: orig.isUnionTerritory,
      section: orig.section,

      // The credit note is the SELLER's document in the seller's series; Zoogno's own
      // platform-wide reference is kept alongside it.
      creditNoteNo: note.sellerDocNo,
      zoognoRefNo: note.zoognoRefNo,
      // invoiceId points into the seller-invoice register; a ZF note lives in ZoognoDocument.
      invoiceId: zoognoNote ? undefined : note._id,
      ...(zoognoNote
        ? { zoognoInvoiceNo: note.documentNo, zoognoInvoiceDate: note.issuedAt, zoognoInvoiceSeries: note.series }
        : {}),
      supplierInvoiceDate: note.issuedAt,
      originalGstTxnId: orig.gstTxnId,
      originalInvoiceNo: note.originalSellerDocNo,
      isAdjustment: true,
      refundValue: line.taxableValue,
      adjustmentReason: "RETURN",

      productId: orig.productId,
      productName: orig.productName,
      hsnSac: orig.hsnSac,
      quantity: line.quantity,
      unit: orig.unit,

      // Taxes come from the credit-note document itself so both records always agree.
      grossValue: line.grossValue,
      discountAmount: line.discountAmount,
      taxableValue: line.taxableValue,
      gstRate: line.gstRate,
      cgstRate: orig.cgstRate,
      sgstRate: orig.sgstRate,
      igstRate: orig.igstRate,
      cgstAmount: line.cgstAmount,
      sgstAmount: line.sgstAmount,
      igstAmount: line.igstAmount,
      isUTGST: orig.isUTGST,
      gstAmount: line.gstAmount,
      invoiceTotal: line.lineTotal,
      cessRate: 0,
      cessAmount: 0,

      tcsApplicable: false,
      // Returned goods reduce the net supplies TCS is reported on. Kept in separate fields so
      // existing totals that add up tcsAmount are not inflated by adjustments.
      ...tcsReversalFor(orig, line.quantity),
      ...operatorTaxReversalFor(orig, line),

      settlementStatus: "NOT_APPLICABLE",
      generatedBy: "SYSTEM",
    });
  }

  if (docs.length > 0) {
    await GstTransaction.insertMany(docs, session ? { session } : {});
  }
}

/**
 * Section 9(5) with an unregistered seller: the seller's credit note is a bill of supply with no
 * tax, but Zoogno did report tax on the sale, so reverse the matching share of that.
 */
function operatorTaxReversalFor(original, line) {
  if (!original.gstAmount || line.gstAmount || !original.quantity) return {};
  const ratio = Math.min(1, Number(line.quantity || 0) / original.quantity);
  const part = (value) => roundCurrency((value || 0) * ratio);
  return {
    taxableValue: part(original.taxableValue),
    refundValue: part(original.taxableValue),
    gstRate: original.gstRate,
    cgstAmount: part(original.cgstAmount),
    sgstAmount: part(original.sgstAmount),
    igstAmount: part(original.igstAmount),
    gstAmount: part(original.gstAmount),
    invoiceTotal: part(original.invoiceTotal),
  };
}

function tcsReversalFor(original, returnedQuantity) {
  if (!original.tcsTaxableValue || !original.quantity) return {};
  const ratio = Math.min(1, Number(returnedQuantity || 0) / original.quantity);
  return {
    tcsRate: original.tcsRate,
    tcsReversedTaxableValue: roundCurrency(original.tcsTaxableValue * ratio),
    tcsReversedAmount: roundCurrency(original.tcsAmount * ratio),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Query Helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Build MongoDB filter from user-supplied filter params.
 * Used by report generators and admin list API.
 */
export function buildGstFilter(params = {}) {
  const filter = { status: "ACTIVE" };

  if (params.financialYear) filter.financialYear = params.financialYear;
  if (params.taxPeriod) filter.taxPeriod = params.taxPeriod;
  if (params.txnType) filter.txnType = params.txnType;
  if (params.sellerId) filter.sellerId = params.sellerId;
  if (params.sellerGstin) filter.sellerGstin = params.sellerGstin;
  if (params.sellerName && String(params.sellerName).trim()) {
    filter.sellerName = {
      $regex: escapeRegExp(String(params.sellerName).trim()),
      $options: "i",
    };
  }
  if (params.sellerGstStatus) filter.sellerGstStatus = params.sellerGstStatus;
  if (params.section) filter.section = params.section;
  if (params.supplyType) filter.supplyType = params.supplyType;
  if (params.serviceType) filter.serviceType = params.serviceType;
  if (params.isInterState !== undefined && params.isInterState !== "") {
    filter.isInterState =
      params.isInterState === "true" || params.isInterState === true;
  }
  if (params.settlementStatus) filter.settlementStatus = params.settlementStatus;
  if (params.settlementId) filter.settlementId = params.settlementId;
  if (params.isAdjustment !== undefined && params.isAdjustment !== "") {
    filter.isAdjustment =
      params.isAdjustment === "true" || params.isAdjustment === true;
  }

  // Date range
  if (params.startDate || params.endDate) {
    filter.taxPeriodDate = {};
    if (params.startDate) filter.taxPeriodDate.$gte = new Date(params.startDate);
    if (params.endDate) filter.taxPeriodDate.$lte = new Date(params.endDate);
  }

  return filter;
}

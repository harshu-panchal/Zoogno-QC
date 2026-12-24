/**
 * billService.js - the customer's bill for one order, as printed (A4 or 58/80 mm thermal).
 *
 * The bill is never calculated here: it is assembled from the documents already issued for the
 * order, so what is printed always matches what was reported.
 *   Restaurant order (Section 9(5)): Zoogno's ZF tax invoice - food, packaging and fees.
 *   Food + goods from one seller: the ZF invoice + the seller's own invoice for the goods.
 *   Goods order: the seller's own invoice for the goods + Zoogno's ZS invoice for the fees.
 * Only orders priced with GST added at checkout have these documents. For older orders the bill
 * is reported unavailable and the apps keep their existing invoice PDFs.
 *
 * buildBill() is pure (unit-tested); getBillForOrder() loads the data and checks access.
 */
import Invoice from "../../models/invoice.js";
import Seller from "../../models/seller.js";
import Setting from "../../models/setting.js";
import { WORKFLOW_STATUS } from "../../constants/orderWorkflow.js";
import {
  INVOICE_DOC_TYPE,
  INVOICE_ISSUE_TRIGGER,
  INVOICE_STATUS,
  SELLER_GST_STATUS,
  TAX_DOCUMENT_KIND,
  ZOOGNO_LINE_KIND,
  ZOOGNO_SERIES,
} from "../../constants/finance.js";
import { roundCurrency } from "../../utils/money.js";
import { amountInWords } from "../../utils/amountInWords.js";
import { getOrderWithAccess } from "../orderQueryService.js";
import { getGstConfig, stateNameFromCode } from "./gstConfigService.js";
import { getZoognoCustomerDocument } from "./zoognoInvoiceService.js";
import { displayStateName } from "../../utils/placeOfSupply.js";
import { resolveSellerFssai } from "./fssaiService.js";
import { nameWithVariant } from "../../utils/itemName.js";

const FOOD_KINDS = new Set([ZOOGNO_LINE_KIND.FOOD, ZOOGNO_LINE_KIND.PACKAGING]);

/**
 * "Odisha (21)" when every line has one Place of Supply; otherwise each State with what is
 * supplied there, e.g. "Odisha (21): food & packaging; Chhattisgarh (22): goods, charges".
 */
export function placeOfSupplyText(zoognoDoc, sellerInvoice) {
  const entries = new Map(); // code -> { name, what: Set }
  const add = (code, name, what) => {
    if (!code && !name) return;
    const key = code || name;
    const e = entries.get(key) || { code, name: name || displayStateName(code) || stateNameFromCode(code), what: new Set() };
    e.what.add(what);
    entries.set(key, e);
  };
  for (const l of zoognoDoc?.lines || []) {
    const code = l.placeOfSupplyCode || zoognoDoc.placeOfSupplyCode || "";
    const name = l.placeOfSupplyCode ? l.placeOfSupply : zoognoDoc.placeOfSupply;
    add(code, name, FOOD_KINDS.has(l.kind) ? "food & packaging" : "charges");
  }
  if (sellerInvoice) add(sellerInvoice.placeOfSupplyCode || "", sellerInvoice.placeOfSupply || "", "goods");
  const label = (e) => `${e.name || ""}${e.code ? ` (${e.code})` : ""}`.trim();
  const list = [...entries.values()];
  if (list.length <= 1) return list.length ? label(list[0]) : "";
  return list.map((e) => `${label(e)}: ${[...e.what].join(", ")}`).join("; ");
}
import { issueInvoiceForOrder } from "./invoiceService.js";

export const BILL_UNAVAILABLE = {
  LEGACY_ORDER: "LEGACY_ORDER", // priced before GST was added at checkout: use the old invoice
  NOT_YET_ISSUED: "NOT_YET_ISSUED", // documents are issued at pickup (or when the seller prints)
  CANCELLED: "CANCELLED", // the order was cancelled before any document was issued
};

const num = (v) => Number(v) || 0;
const joinParts = (...parts) => parts.map((p) => String(p || "").trim()).filter(Boolean).join(", ");

const PAYMENT_MODE_LABEL = { ONLINE: "Online", COD: "Cash on delivery", WALLET: "Wallet" };
const PAYMENT_STATUS_LABEL = {
  PAID: "Paid",
  CASH_COLLECTED: "Paid (cash)",
  PARTIALLY_REMITTED: "Paid (cash)",
  COD_RECONCILED: "Paid (cash)",
  PENDING_CASH_COLLECTION: "To be paid on delivery",
  CREATED: "Pending",
  FAILED: "Failed",
  REFUNDED: "Refunded",
};

// Workflow states after the seller accepted and before pickup: a seller (or admin) may print the
// bill then - the document is issued early, flagged MANUAL.
const EARLY_ISSUE_STATES = new Set([
  WORKFLOW_STATUS.SELLER_ACCEPTED,
  WORKFLOW_STATUS.DELIVERY_SEARCH,
  WORKFLOW_STATUS.DELIVERY_ASSIGNED,
  WORKFLOW_STATUS.PICKUP_READY,
]);

const DOC_HEADING = {
  [ZOOGNO_SERIES.RESTAURANT_ORDER]: "Tax Invoice",
  [ZOOGNO_SERIES.ORDER_FEES]: "Tax Invoice - Delivery & Platform Services",
};

function billLine(l, { showTax, item }) {
  const line = {
    kind: l.kind || "GOODS",
    // The variant comes from the order item, so invoices issued without it show it too.
    description: item
      ? nameWithVariant(item, l.description || l.productName || "Item")
      : l.description || l.productName || "Item",
    hsnSac: showTax ? l.hsnSac || "" : "",
    quantity: num(l.quantity) || 1,
    unitPrice: roundCurrency(num(l.unitPrice)),
    discount: roundCurrency(num(l.discountAmount)),
    taxableValue: roundCurrency(num(l.taxableValue)),
    gstRate: showTax ? num(l.gstRate) : 0,
    cgst: showTax ? roundCurrency(num(l.cgstAmount)) : 0,
    sgst: showTax ? roundCurrency(num(l.sgstAmount)) : 0,
    igst: showTax ? roundCurrency(num(l.igstAmount)) : 0,
    total: roundCurrency(num(l.lineTotal)),
  };
  line.gst = roundCurrency(line.cgst + line.sgst + line.igst);
  return line;
}

function docTotals(doc) {
  return {
    taxableValue: roundCurrency(num(doc.taxableValue)),
    cgst: roundCurrency(num(doc.cgstAmount)),
    sgst: roundCurrency(num(doc.sgstAmount)),
    igst: roundCurrency(num(doc.igstAmount)),
    gst: roundCurrency(num(doc.gstAmount)),
    total: roundCurrency(num(doc.grandTotal)),
  };
}

/** Zoogno's ZF / ZS document as a bill section. */
function zoognoSection(doc, { zoognoName, items = [] }) {
  return {
    role: "ZOOGNO",
    heading: DOC_HEADING[doc.series] || "Tax Invoice",
    documentKind: TAX_DOCUMENT_KIND.TAX_INVOICE,
    series: doc.series,
    documentNo: doc.documentNo,
    issuedAt: doc.issuedAt,
    status: doc.status,
    supplierName: doc.supplierLegalName || zoognoName,
    supplierGstin: doc.supplierGstin || "",
    showTax: true,
    lines: (doc.lines || []).map((l) => billLine(l, { showTax: true, item: items[l.lineItemIndex] })),
    totals: docTotals(doc),
  };
}

/** The seller's own invoice (goods orders). A bill of supply shows no GSTIN, HSN or GST. */
function sellerSection(invoice, { items = [] } = {}) {
  const showTax = invoice.documentKind === TAX_DOCUMENT_KIND.TAX_INVOICE;
  const totals = docTotals(invoice);
  if (!showTax) Object.assign(totals, { cgst: 0, sgst: 0, igst: 0, gst: 0, taxableValue: totals.total });
  return {
    role: "SELLER",
    heading: showTax ? "Tax Invoice - Goods" : "Bill of Supply - Goods",
    documentKind: invoice.documentKind,
    documentNo: invoice.sellerDocNo,
    zoognoRefNo: invoice.zoognoRefNo,
    issuedAt: invoice.issuedAt,
    status: invoice.status,
    supplierName: invoice.sellerName || "",
    supplierGstin: showTax ? invoice.sellerGstin || "" : "",
    showTax,
    lines: (invoice.lines || []).map((l) => billLine(l, { showTax, item: items[l.lineItemIndex] })),
    totals,
  };
}

const ITEM_KINDS = new Set(["FOOD", "GOODS"]);
const FEE_LABEL = {
  [ZOOGNO_LINE_KIND.PACKAGING]: "Packaging charges",
  [ZOOGNO_LINE_KIND.DELIVERY_FEE]: "Delivery charges",
  [ZOOGNO_LINE_KIND.SURGE_CHARGE]: "Surge charge",
  [ZOOGNO_LINE_KIND.HANDLING_FEE]: "Handling charges",
  [ZOOGNO_LINE_KIND.PLATFORM_FEE]: "Platform fee",
};

/**
 * Customer-facing summary, Zomato style: item total, discount, each charge, the GST, anything
 * paid that is not a taxable supply (tip), and the grand total the customer was charged.
 */
function buildSummary(sections, order) {
  const lines = sections.flatMap((s) => s.lines);
  const items = lines.filter((l) => ITEM_KINDS.has(l.kind));
  const rows = [];
  const add = (label, amount, extra = {}) => {
    const value = roundCurrency(amount);
    if (Math.abs(value) >= 0.005) rows.push({ label, amount: value, ...extra });
  };

  add("Item total", items.reduce((a, l) => a + l.taxableValue + l.discount, 0));
  add("Discount", -items.reduce((a, l) => a + l.discount, 0), { discount: true });
  for (const kind of Object.keys(FEE_LABEL)) {
    add(FEE_LABEL[kind], lines.filter((l) => l.kind === kind).reduce((a, l) => a + l.taxableValue, 0));
  }
  const tax = (key) => sections.reduce((a, s) => a + s.totals[key], 0);
  add("CGST", tax("cgst"), { tax: true });
  add("SGST", tax("sgst"), { tax: true });
  add("IGST", tax("igst"), { tax: true });

  const documentsTotal = roundCurrency(sections.reduce((a, s) => a + s.totals.total, 0));
  const bd = order.paymentBreakdown || {};
  const tip = roundCurrency(num(bd.tipTotal ?? order.pricing?.tip));
  const unreachable = roundCurrency(num(bd.unreachableChargeCharged ?? order.pricing?.unreachableCharge));
  add("Tip for delivery partner", tip, { nonTaxable: true });
  add("Previous order charge", unreachable, { nonTaxable: true });

  // What the customer was charged. A difference of under a rupee is rounding; anything bigger is
  // shown as such rather than hidden, so the bill always adds up to the amount paid.
  const charged = roundCurrency(num(bd.grandTotal) || num(order.pricing?.total) || documentsTotal + tip + unreachable);
  const remainder = roundCurrency(charged - documentsTotal - tip - unreachable);
  if (Math.abs(remainder) >= 0.005) {
    add(Math.abs(remainder) < 1 ? "Round off" : "Other charges", remainder, { nonTaxable: true });
  }
  return { rows, documentsTotal, grandTotal: charged };
}

/**
 * The bill for one order, from its issued documents.
 * @returns {{ available: true, ... } | { available: false, reason }}
 */
export function buildBill({ order, seller = null, settings = {}, gstConfig = {}, zoognoDoc = null, sellerInvoice = null }) {
  const bd = order?.paymentBreakdown || {};
  if (bd.gstPricingMode !== "ON_TOP") return { available: false, reason: BILL_UNAVAILABLE.LEGACY_ORDER };

  const restaurant = Boolean(bd.section95?.applicable);
  const zoognoName = gstConfig.zoognoLegalName || settings.companyName || "Zoogno";
  const sections = [];
  if (restaurant) {
    // Food, packaging and fees on Zoogno's ZF; any goods on the same order follow on the
    // seller's own invoice (product type per line, utils/productType.js).
    if (zoognoDoc) sections.push(zoognoSection(zoognoDoc, { zoognoName, items: order.items }));
    if (sellerInvoice) sections.push(sellerSection(sellerInvoice, { items: order.items }));
  } else {
    if (sellerInvoice) sections.push(sellerSection(sellerInvoice, { items: order.items }));
    if (zoognoDoc) sections.push(zoognoSection(zoognoDoc, { zoognoName, items: order.items }));
  }
  if (sections.length === 0) {
    const cancelled = order.workflowStatus === WORKFLOW_STATUS.CANCELLED || order.status === "cancelled";
    return { available: false, reason: cancelled ? BILL_UNAVAILABLE.CANCELLED : BILL_UNAVAILABLE.NOT_YET_ISSUED };
  }

  // The restaurant's GSTIN only when it was verified when the order was placed.
  const profile = bd.sellerTaxProfile || {};
  const sellerGstin = profile.gstStatus === SELLER_GST_STATUS.REGISTERED && profile.gstin ? profile.gstin : "";
  const primary = sections.find((s) => s.role === "ZOOGNO") || sections[0];
  const address = order.address || {};
  // The delivery State / PIN confirmed at checkout; older orders show what they stored.
  const deliveryState = address.stateCode ? displayStateName(address.stateCode) || address.state : address.state;
  const pinInCity = address.pincode && String(address.city || "").includes(address.pincode);
  const customer = order.customer && typeof order.customer === "object" ? order.customer : {};
  const summary = buildSummary(sections, order);

  const footnotes = [];
  if (restaurant) {
    footnotes.push(
      `GST on food and packaging is paid by ${zoognoName} as the e-commerce operator under Section 9(5) of the CGST Act, 2017.`,
    );
    if (sellerInvoice) {
      footnotes.push("Grocery and other products on this order are supplied and invoiced by the seller.");
    }
  }
  if (sections.some((s) => s.role === "SELLER" && !s.showTax)) {
    footnotes.push("Goods are supplied by a seller not registered under GST: no GST is charged on them.");
  }
  if (sections.some((s) => s.status === INVOICE_STATUS.CANCELLED)) {
    footnotes.push("This document has been cancelled.");
  }

  return {
    available: true,
    orderId: order.orderId,
    orderDate: order.createdAt,
    type: restaurant ? (sellerInvoice ? "MIXED" : "RESTAURANT") : "GOODS",
    title: "TAX INVOICE",
    cancelled: sections.every((s) => s.status === INVOICE_STATUS.CANCELLED),
    brand: { name: settings.appName || zoognoName, logoUrl: settings.logoUrl || "" },
    zoogno: {
      legalName: primary.role === "ZOOGNO" ? primary.supplierName : zoognoName,
      gstin: (zoognoDoc && zoognoDoc.supplierGstin) || gstConfig.zoognoGstin || "",
      address: joinParts(settings.address, settings.pinCode),
      fssai: settings.fssaiLicense || "",
    },
    invoice: { documentNo: primary.documentNo, issuedAt: primary.issuedAt, series: primary.series || null },
    merchant: {
      label: restaurant ? "Restaurant" : "Sold by",
      name: seller?.shopName || seller?.name || sellerInvoice?.sellerName || "",
      address: joinParts(seller?.address, seller?.locality, seller?.city, seller?.state, seller?.pincode),
      gstin: sellerGstin,
      // Food sellers always show the line, so a missing licence is visible on the bill.
      fssai: seller?.fssaiNumber || zoognoDoc?.sellerFssai || (restaurant ? "Not provided" : ""),
    },
    customer: {
      name: address.name || customer.name || "",
      address: joinParts(address.address, address.landmark, address.city, deliveryState, pinInCity ? "" : address.pincode),
      state: deliveryState || "",
      stateCode: address.stateCode || "",
      pincode: address.pincode || "",
      phone: address.phone || customer.phone || "",
    },
    placeOfSupply: placeOfSupplyText(zoognoDoc, sellerInvoice),
    sections,
    summary: summary.rows,
    grandTotal: summary.grandTotal,
    amountInWords: amountInWords(summary.grandTotal),
    payment: {
      mode: PAYMENT_MODE_LABEL[order.paymentMode] || order.paymentMode || "",
      status: PAYMENT_STATUS_LABEL[order.paymentStatus] || order.paymentStatus || "",
    },
    signatory: {
      forName: primary.supplierName || zoognoName,
      signatureUrl: primary.role === "ZOOGNO" ? settings.signatureUrl || "" : "",
      label: "Authorised Signatory",
    },
    footnotes,
  };
}

const BILL_ROLES = new Set(["customer", "user", "seller", "admin"]);

/**
 * Load and assemble the bill, with the same access rule as the order details (customer, the
 * order's seller, admin; delivery partners do not get the bill).
 * `issue`: a seller or admin printing before pickup gets the document issued now (MANUAL).
 */
export async function getBillForOrder(orderId, { userId, role, issue = false } = {}) {
  const roleNorm = String(role || "").toLowerCase();
  if (!BILL_ROLES.has(roleNorm)) {
    const err = new Error("Access denied. You are not authorized to view this bill.");
    err.statusCode = 403;
    throw err;
  }
  const { payload: order, isGroupSummary } = await getOrderWithAccess(orderId, userId, role);
  if (isGroupSummary) return { available: false, reason: BILL_UNAVAILABLE.NOT_YET_ISSUED };
  if (order.paymentBreakdown?.gstPricingMode !== "ON_TOP") {
    return { available: false, reason: BILL_UNAVAILABLE.LEGACY_ORDER };
  }

  const loadDocuments = () =>
    Promise.all([
      getZoognoCustomerDocument(order._id),
      Invoice.findOne({ orderMongoId: order._id, docType: INVOICE_DOC_TYPE.INVOICE }).lean(),
    ]);
  let [zoognoDoc, sellerInvoice] = await loadDocuments();

  const canIssueEarly = issue && (roleNorm === "seller" || roleNorm === "admin") && EARLY_ISSUE_STATES.has(order.workflowStatus);
  if (!zoognoDoc && !sellerInvoice && canIssueEarly) {
    await issueInvoiceForOrder(order._id, { trigger: INVOICE_ISSUE_TRIGGER.MANUAL });
    [zoognoDoc, sellerInvoice] = await loadDocuments();
  }

  const sellerId = order.seller?._id || order.seller;
  const [seller, settings, gstConfig] = await Promise.all([
    sellerId
      ? Seller.findById(sellerId).select("name shopName address locality city state pincode fssaiNumber").lean()
      : null,
    Setting.findOne().select("appName companyName logoUrl signatureUrl address pinCode fssaiLicense").lean(),
    getGstConfig(),
  ]);
  if (seller) seller.fssaiNumber = await resolveSellerFssai(seller, order);

  const bill = buildBill({ order, seller, settings: settings || {}, gstConfig, zoognoDoc, sellerInvoice });
  if (!bill.available && bill.reason === BILL_UNAVAILABLE.NOT_YET_ISSUED) {
    bill.canIssue = (roleNorm === "seller" || roleNorm === "admin") && EARLY_ISSUE_STATES.has(order.workflowStatus);
  }
  return bill;
}

/**
 * gstReportService.js
 *
 * Generates all 5 GST CSVs + ZIP CA package from the GstTransaction collection.
 *
 * Reports:
 *  1. SELLER_SALES_GST.csv         — seller's product sales
 *  2. ZOOGNO_SERVICE_INVOICE.csv   — Zoogno platform + delivery fee invoices
 *  3. SELLER_COMMISSION.csv        — Zoogno commission invoices to sellers
 *  4. SETTLEMENT_REPORT.csv        — per-settlement reconciliation
 *  5. GST_RECONCILIATION_SUMMARY.csv — monthly consolidated GST working
 *
 * All reports read from GstTransaction. No raw order data needed at report time.
 */

import GstTransaction from "../../models/gstTransaction.js";
import Order from "../../models/order.js";
import Invoice from "../../models/invoice.js";
import { buildGstFilter } from "./gstTransactionService.js";
import { buildInvoiceFilter } from "./invoiceService.js";
import { roundCurrency } from "../../utils/money.js";
import { getActiveFields, projectRow } from "./gstExportTemplateService.js";
import { ZOOGNO_REPORTS, generateZoognoReportCsv, generateZoognoReportJson } from "./zoognoReportService.js";

// Reports on Zoogno's own GSTIN, read from its document register (zoognoReportService.js).
const ZOOGNO_REPORT_FILES = Object.entries(ZOOGNO_REPORTS).map(([reportType, r]) => ({ reportType, name: `${r.name}.csv` }));

// ─────────────────────────────────────────────────────────────────────────────
// CSV Utilities
// ─────────────────────────────────────────────────────────────────────────────

function escapeCsv(value) {
  if (value == null || value === undefined) return "";
  const text = String(value).replace(/"/g, '""');
  if (text.includes(",") || text.includes("\n") || text.includes('"')) {
    return `"${text}"`;
  }
  return text;
}

function buildCsv(headers, rows) {
  const lines = [headers.map(escapeCsv).join(",")];
  for (const row of rows) {
    lines.push(row.map(escapeCsv).join(","));
  }
  return lines.join("\n");
}

function fmtDate(d) {
  if (!d) return "";
  const date = d instanceof Date ? d : new Date(d);
  return `${String(date.getDate()).padStart(2, "0")}-${String(date.getMonth() + 1).padStart(2, "0")}-${date.getFullYear()}`;
}

function fmtAmt(n) {
  return n != null ? roundCurrency(n).toFixed(2) : "0.00";
}

function yesNo(v) {
  return v ? "YES" : "NO";
}

function buildHsnSummaryCsv(txns) {
  if (!txns || txns.length === 0) return "";

  // Keyed by HSN **and** GST rate: different rates under the same HSN must stay in separate
  // rows rather than being summed into one incorrect combined bucket.
  const byHsn = new Map();
  for (const t of txns) {
    const hsn = t.hsnSac || t.sacCode || "UNKNOWN";
    const rate = Number(t.gstRate ?? 0);
    const key = `${hsn}|${rate}`;
    if (!byHsn.has(key)) {
      byHsn.set(key, {
        hsn,
        rate,
        description: t.productName || t.sacDescription || t.serviceType || "",
        uqc: t.unit || "NOS",
        qty: 0,
        taxableValue: 0,
        igst: 0,
        cgst: 0,
        sgst: 0,
        cess: 0,
        totalValue: 0,
      });
    }
    const stat = byHsn.get(key);

    stat.qty += Number(t.quantity || 1);
    
    const tv = Number(t.taxableValue || t.commissionValue || 0);
    const ig = Number(t.igstAmount || 0);
    const cg = Number(t.cgstAmount || 0);
    const sg = Number(t.sgstAmount || 0);
    const ce = Number(t.cessAmount || 0);
    const tot = Number(t.invoiceTotal || t.commissionInvoiceTotal || (tv + ig + cg + sg + ce) || 0);

    stat.taxableValue += tv;
    stat.igst += ig;
    stat.cgst += cg;
    stat.sgst += sg;
    stat.cess += ce;
    stat.totalValue += tot;
  }

  const headers = [
    "HSN/SAC", "Description", "GST Rate (%)", "UQC", "Total Quantity", "Total Value",
    "Taxable Value", "Integrated Tax (IGST)", "Central Tax (CGST)", "State/UT Tax (SGST)", "Cess"
  ];

  const rows = [];
  let grandQty = 0, grandTv = 0, grandIg = 0, grandCg = 0, grandSg = 0, grandCe = 0, grandTot = 0;

  for (const stat of byHsn.values()) {
    rows.push([
      stat.hsn, stat.description, stat.rate, stat.uqc, stat.qty,
      fmtAmt(stat.totalValue), fmtAmt(stat.taxableValue),
      fmtAmt(stat.igst), fmtAmt(stat.cgst), fmtAmt(stat.sgst), fmtAmt(stat.cess)
    ]);
    grandQty += stat.qty;
    grandTv += stat.taxableValue;
    grandIg += stat.igst;
    grandCg += stat.cgst;
    grandSg += stat.sgst;
    grandCe += stat.cess;
    grandTot += stat.totalValue;
  }

  rows.push([
    "Total", "", "", "", grandQty,
    fmtAmt(grandTot), fmtAmt(grandTv),
    fmtAmt(grandIg), fmtAmt(grandCg), fmtAmt(grandSg), fmtAmt(grandCe)
  ]);

  return "HSN SUMMARY\n" + buildCsv(headers, rows);
}

// ─────────────────────────────────────────────────────────────────────────────
// SELLER-WISE TCS (Section 52) - per seller and tax period, net of returns
// ─────────────────────────────────────────────────────────────────────────────

const SELLER_TCS_FIELDS = [
  ["taxPeriod", "Tax_Period"], ["sellerId", "Seller_ID"], ["sellerName", "Seller_Name"],
  ["sellerGstin", "Seller_GSTIN"], ["orders", "Orders"],
  ["grossTaxableValue", "Gross_Taxable_Supplies"], ["returnedTaxableValue", "Returns_Taxable_Value"],
  ["netTaxableValue", "Net_Taxable_Value"], ["tcsIgst", "TCS_IGST"], ["tcsCgst", "TCS_CGST"],
  ["tcsSgst", "TCS_SGST"], ["tcsTotal", "TCS_Total"],
];

export async function getSellerTcsRows(params = {}) {
  const filter = buildGstFilter(params);
  delete filter.txnType;
  filter.$or = [
    { txnType: "SELLER_PRODUCT_SALE", tcsTaxableValue: { $gt: 0 } },
    { txnType: "CREDIT_NOTE", tcsReversedTaxableValue: { $gt: 0 } },
  ];

  const txns = await GstTransaction.find(filter).sort({ taxPeriodDate: 1 }).lean();
  const groups = new Map();
  for (const t of txns) {
    const key = `${t.taxPeriod}|${t.sellerId}`;
    if (!groups.has(key)) {
      groups.set(key, {
        taxPeriod: t.taxPeriod, sellerId: String(t.sellerId), sellerName: t.sellerName || "",
        sellerGstin: t.sellerGstin || "", orderIds: new Set(), grossTaxableValue: 0,
        returnedTaxableValue: 0, tcsIgst: 0, tcsCgst: 0, tcsSgst: 0,
      });
    }
    const group = groups.get(key);
    const isReturn = t.txnType === "CREDIT_NOTE";
    if (isReturn) {
      group.returnedTaxableValue += Number(t.tcsReversedTaxableValue || 0);
    } else {
      group.orderIds.add(String(t.orderId));
      group.grossTaxableValue += Number(t.tcsTaxableValue || 0);
    }
    const tcs = isReturn ? -Number(t.tcsReversedAmount || 0) : Number(t.tcsAmount || 0);
    if (t.isInterState) {
      group.tcsIgst += tcs;
    } else {
      group.tcsCgst += tcs / 2;
      group.tcsSgst += tcs / 2;
    }
  }

  const money = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
  return [...groups.values()].map(({ orderIds, ...group }) => ({
    ...group,
    orders: orderIds.size,
    grossTaxableValue: money(group.grossTaxableValue),
    returnedTaxableValue: money(group.returnedTaxableValue),
    netTaxableValue: money(group.grossTaxableValue - group.returnedTaxableValue),
    tcsIgst: money(group.tcsIgst),
    tcsCgst: money(group.tcsCgst),
    tcsSgst: money(group.tcsSgst),
    tcsTotal: money(group.tcsIgst + group.tcsCgst + group.tcsSgst),
  }));
}

export async function generateSellerTcsCsv(params = {}) {
  const rows = await getSellerTcsRows(params);
  return buildCsv(
    SELLER_TCS_FIELDS.map(([, header]) => header),
    rows.map((row) => SELLER_TCS_FIELDS.map(([key]) => row[key])),
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// 1. SELLER_SALES_GST.csv
// ─────────────────────────────────────────────────────────────────────────────

export async function generateSellerSalesGstCsv(params = {}) {
  const filter = {
    ...buildGstFilter(params),
    txnType: "SELLER_PRODUCT_SALE",
  };

  const txns = await GstTransaction.find(filter)
    .sort({ taxPeriodDate: 1, orderRefId: 1, lineItemIndex: 1 })
    .lean();

  const headers = [
    "Financial_Year", "Tax_Period", "Order_ID", "Seller_ID", "Seller_Name",
    "Seller_GSTIN", "Seller_GST_Status", "Seller_State",
    "Invoice_No", "Invoice_Date",
    "Customer_Type", "Customer_GSTIN", "Customer_Name", "Customer_State",
    "Place_of_Supply", "Place_of_Supply_Code",
    "Product_Name", "HSN_SAC", "Quantity", "Unit",
    "Taxable_Value", "GST_Rate",
    "CGST_Rate", "SGST_Rate", "IGST_Rate",
    "IGST", "CGST", "SGST_UTGST", "Cess",
    "Invoice_Tax", "Invoice_Total",
    "ECO_TCS_Applicable", "ECO_TCS_Rate", "ECO_TCS_Amount",
    "Section_9_5_Applicable",
    "ECO_Mechanism", "Supply_Type", "Is_Inter_State",
    "Credit_Debit_Note", "Original_Invoice_No",
    "Order_Status", "Settlement_ID", "Settlement_Status",
    // Appended (not inserted) so every existing column keeps its position for CA tooling.
    "Zoogno_Ref_No", "Invoice_Status",
    "Value_Before_Discount", "Seller_Discount",
  ];

  let totQty = 0, totTv = 0, totIgst = 0, totCgst = 0, totSgst = 0, totCess = 0, totGst = 0, totInv = 0, totTcs = 0;

  const rows = txns.map((t) => {
    totQty += Number(t.quantity || 0);
    totTv += Number(t.taxableValue || 0);
    totIgst += Number(t.igstAmount || 0);
    totCgst += Number(t.cgstAmount || 0);
    totSgst += Number(t.sgstAmount || 0);
    totCess += Number(t.cessAmount || 0);
    totGst += Number(t.gstAmount || 0);
    totInv += Number(t.invoiceTotal || 0);
    totTcs += Number(t.tcsAmount || 0);

    return [
      t.financialYear,
      t.taxPeriod,
      t.orderRefId,
      t.sellerId ? String(t.sellerId) : "",
      t.sellerName,
      t.sellerGstin || "UNREGISTERED",
      t.sellerGstStatus,
      t.sellerState,
      // The seller's real statutory number. Never fabricated: rows for orders that pre-date
      // dual numbering are left blank and labelled in Invoice_Status instead.
      t.supplierInvoiceNo || "",
      fmtDate(t.supplierInvoiceDate),
      t.customerType,
      t.customerGstin || "",
      t.customerName,
      t.customerState,
      t.placeOfSupply,
      t.placeOfSupplyCode,
      t.productName,
      t.hsnSac,
      t.quantity,
      t.unit,
      fmtAmt(t.taxableValue),
      t.gstRate,
      t.cgstRate || 0,
      t.sgstRate || 0,
      t.igstRate || 0,
      fmtAmt(t.igstAmount),
      fmtAmt(t.cgstAmount),
      fmtAmt(t.sgstAmount),
      fmtAmt(t.cessAmount),
      fmtAmt(t.gstAmount),
      fmtAmt(t.invoiceTotal),
      yesNo(t.tcsApplicable),
      t.tcsRate || 0,
      fmtAmt(t.tcsAmount),
      yesNo(t.section === "SECTION_9_5"),
      t.section,
      t.supplyType,
      yesNo(t.isInterState),
      t.isAdjustment ? (t.creditNoteNo ? "CREDIT_NOTE" : "DEBIT_NOTE") : "NO",
      t.originalInvoiceNo || "",
      "DELIVERED",
      t.settlementId || "",
      t.settlementStatus,
      t.zoognoRefNo || "",
      t.supplierInvoiceNo ? "ISSUED" : "NOT_ISSUED_PRE_DUAL_NUMBERING",
      t.grossValue == null ? "" : fmtAmt(t.grossValue),
      t.discountAmount == null ? "" : fmtAmt(t.discountAmount),
    ];
  });

  const grandTotalRow = new Array(headers.length).fill("");
  grandTotalRow[0] = "Grand Total";
  grandTotalRow[18] = totQty;
  grandTotalRow[20] = fmtAmt(totTv);
  grandTotalRow[25] = fmtAmt(totIgst);
  grandTotalRow[26] = fmtAmt(totCgst);
  grandTotalRow[27] = fmtAmt(totSgst);
  grandTotalRow[28] = fmtAmt(totCess);
  grandTotalRow[29] = fmtAmt(totGst);
  grandTotalRow[30] = fmtAmt(totInv);
  grandTotalRow[33] = fmtAmt(totTcs);
  rows.push(grandTotalRow);

  const mainCsv = buildCsv(headers, rows);
  return mainCsv + "\n\n" + buildHsnSummaryCsv(txns);
}

// ─────────────────────────────────────────────────────────────────────────────
// MONEY BREAKDOWN - rate-wise GST totals, and where each order's money went
// ─────────────────────────────────────────────────────────────────────────────

const PRODUCT_TXN_TYPES = ["SELLER_PRODUCT_SALE", "CREDIT_NOTE", "DEBIT_NOTE"];
const SUPPLY_LABELS = {
  ZOOGNO_SERVICE_SALE: "Zoogno fees",
  ZOOGNO_SELLER_COMMISSION: "Zoogno commission",
};

/** Rows written before GST was backed out of the price have no grossValue; keep them visible. */
const gstBasis = (txn) => (txn.grossValue == null ? "OLD_RECORD" : "CURRENT");

const GST_RATE_FIELDS = [
  ["taxPeriod", "Tax_Period"], ["supply", "Supply"], ["gstRate", "GST_Rate"],
  ["taxableValue", "Taxable_Value"], ["cgst", "CGST"], ["sgst", "SGST_UTGST"], ["igst", "IGST"],
  ["gstTotal", "Total_GST"], ["totalValue", "Value_Including_GST"], ["basis", "Record_Basis"],
];

export async function getGstRateSummaryRows(params = {}) {
  const filter = buildGstFilter(params);
  delete filter.txnType;
  if (params.productSalesOnly) filter.txnType = { $in: PRODUCT_TXN_TYPES };

  const txns = await GstTransaction.find(filter).sort({ taxPeriodDate: 1 }).lean();
  const groups = new Map();
  for (const t of txns) {
    const supply = SUPPLY_LABELS[t.txnType] || "Product sales";
    const gstRate = Number(t.gstRate || 0);
    const basis = gstBasis(t);
    const key = `${t.taxPeriod}|${supply}|${gstRate}|${basis}`;
    if (!groups.has(key)) {
      groups.set(key, {
        taxPeriod: t.taxPeriod, supply, gstRate, basis,
        taxableValue: 0, cgst: 0, sgst: 0, igst: 0, gstTotal: 0, totalValue: 0,
      });
    }
    const group = groups.get(key);
    // Returns reduce the period's sales.
    const sign = t.txnType === "CREDIT_NOTE" ? -1 : 1;
    const add = (field, value) => {
      group[field] = roundCurrency(group[field] + sign * Number(value || 0));
    };
    add("taxableValue", t.taxableValue);
    add("cgst", t.cgstAmount);
    add("sgst", t.sgstAmount);
    add("igst", t.igstAmount);
    add("gstTotal", t.gstAmount);
    add("totalValue", t.invoiceTotal);
  }
  return [...groups.values()];
}

const MONEY_FIELDS = [
  ["taxPeriod", "Tax_Period"], ["orderId", "Order_ID"], ["sellerName", "Seller_Name"],
  ["sellerGstin", "Seller_GSTIN"],
  ["productValue", "Product_Value"], ["sellerDiscount", "Seller_Discount"],
  ["productTaxable", "Product_Taxable_Value"], ["productCgst", "Product_CGST"],
  ["productSgst", "Product_SGST"], ["productIgst", "Product_IGST"],
  ["rateWise", "Product_GST_Rate_Wise"],
  ["feesValue", "Zoogno_Fees"], ["feesTaxable", "Fees_Taxable_Value"], ["feesGst", "Fees_GST"],
  ["tip", "Rider_Tip"], ["platformDiscount", "Zoogno_Funded_Discount"],
  ["otherCharges", "Other_Charges_Or_Difference"], ["customerPaid", "Customer_Paid"],
  ["commission", "Commission"], ["commissionGst", "Commission_GST"], ["tcs", "TCS"],
  ["sellerPayout", "Seller_Payout"], ["riderPayout", "Rider_Payout"],
  ["returnedValue", "Returned_Value"], ["returnedGst", "Returned_GST"],
  ["basis", "Record_Basis"],
];

export async function getMoneyBreakdownRows(params = {}) {
  const filter = buildGstFilter(params);
  delete filter.txnType;
  // An order's rows can fall in different periods (invoice date vs delivery date), so pick the
  // orders with the filter and then read all of each order's rows.
  const orderIds = await GstTransaction.find(filter).distinct("orderId");
  if (!orderIds.length) return [];

  const [txns, orders] = await Promise.all([
    GstTransaction.find({ status: "ACTIVE", orderId: { $in: orderIds } })
      .sort({ taxPeriodDate: 1, orderRefId: 1, lineItemIndex: 1 })
      .lean(),
    Order.find({ _id: { $in: orderIds } }).select("paymentBreakdown").lean(),
  ]);
  const breakdowns = new Map(orders.map((o) => [String(o._id), o.paymentBreakdown || {}]));

  const byOrder = new Map();
  for (const t of txns) {
    const key = String(t.orderId);
    if (!byOrder.has(key)) byOrder.set(key, []);
    byOrder.get(key).push(t);
  }

  const sum = (list, pick) => roundCurrency(list.reduce((acc, t) => acc + Number(pick(t) || 0), 0));

  return [...byOrder.entries()].map(([key, list]) => {
    const b = breakdowns.get(key) || {};
    const sales = list.filter((t) => t.txnType === "SELLER_PRODUCT_SALE");
    const fees = list.filter((t) => t.txnType === "ZOOGNO_SERVICE_SALE");
    const returns = list.filter((t) => t.txnType === "CREDIT_NOTE");
    const head = sales[0] || list[0];

    const rates = new Map();
    for (const t of sales) {
      const rate = Number(t.gstRate || 0);
      const entry = rates.get(rate) || { taxable: 0, gst: 0 };
      entry.taxable = roundCurrency(entry.taxable + Number(t.taxableValue || 0));
      entry.gst = roundCurrency(entry.gst + Number(t.gstAmount || 0));
      rates.set(rate, entry);
    }

    const productNet = sum(sales, (t) => t.invoiceTotal);
    const feesValue = sum(fees, (t) => t.invoiceTotal);
    const sellerDiscount = sum(sales, (t) => t.discountAmount);
    const platformDiscount = roundCurrency(
      b.platformFundedDiscount ??
        Math.max(0, Number(b.discountTotal || 0) - Number(b.sellerFundedDiscount || 0)),
    );
    const tip = roundCurrency(b.tipTotal || 0);
    const customerPaid = roundCurrency(b.grandTotal || 0);

    return {
      taxPeriod: head.taxPeriod,
      orderId: head.orderRefId,
      sellerName: head.sellerName || "",
      sellerGstin: head.sellerGstin || "",
      productValue: sum(sales, (t) => t.grossValue ?? t.invoiceTotal),
      sellerDiscount,
      productTaxable: sum(sales, (t) => t.taxableValue),
      productCgst: sum(sales, (t) => t.cgstAmount),
      productSgst: sum(sales, (t) => t.sgstAmount),
      productIgst: sum(sales, (t) => t.igstAmount),
      rateWise: [...rates.entries()]
        .map(([rate, v]) => `${rate}%: taxable ${v.taxable} + GST ${v.gst}`)
        .join("; "),
      feesValue,
      feesTaxable: sum(fees, (t) => t.taxableValue),
      feesGst: sum(fees, (t) => t.gstAmount),
      tip,
      platformDiscount,
      otherCharges: roundCurrency(customerPaid - (productNet + feesValue + tip - platformDiscount)),
      customerPaid,
      commission: roundCurrency(b.adminProductCommissionTotal || 0),
      commissionGst: roundCurrency(b.commissionGstAmount || 0),
      tcs: roundCurrency(b.tcsAmount || 0),
      sellerPayout: roundCurrency(b.sellerPayoutTotal || 0),
      riderPayout: roundCurrency(b.riderPayoutTotal || 0),
      returnedValue: sum(returns, (t) => t.invoiceTotal),
      returnedGst: sum(returns, (t) => t.gstAmount),
      basis: list.some((t) => gstBasis(t) === "OLD_RECORD") ? "OLD_RECORD" : "CURRENT",
    };
  });
}

const COMPUTED_REPORTS = {
  gst_rate_summary: { rows: getGstRateSummaryRows, fields: GST_RATE_FIELDS },
  money_breakdown: { rows: getMoneyBreakdownRows, fields: MONEY_FIELDS },
};

async function computedReportCsv(reportType, params) {
  const { rows, fields } = COMPUTED_REPORTS[reportType];
  const data = await rows(params);
  return buildCsv(
    fields.map(([, header]) => header),
    data.map((row) => fields.map(([key]) => row[key])),
  );
}

export async function generateGstRateSummaryCsv(params = {}) {
  return computedReportCsv("gst_rate_summary", params);
}

export async function generateMoneyBreakdownCsv(params = {}) {
  return computedReportCsv("money_breakdown", params);
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. ZOOGNO_SERVICE_INVOICE.csv
// ─────────────────────────────────────────────────────────────────────────────

export async function generateZoognoServiceInvoiceCsv(params = {}) {
  const filter = {
    ...buildGstFilter(params),
    txnType: "ZOOGNO_SERVICE_SALE",
  };

  const txns = await GstTransaction.find(filter)
    .sort({ taxPeriodDate: 1, zoognoInvoiceNo: 1 })
    .lean();

  const headers = [
    "Financial_Year", "Tax_Period", "Order_ID",
    "Zoogno_Invoice_No", "Invoice_Date",
    "Customer_Type", "Customer_GSTIN", "Customer_Name", "Customer_State",
    "Place_of_Supply",
    "Service_Type", "SAC", "Description",
    "Taxable_Value", "GST_Rate",
    "IGST", "CGST", "SGST_UTGST", "Cess",
    "GST_Amount", "Invoice_Total",
    "Supply_Type", "Is_Inter_State",
    "IRN", "IRN_Date", "E_Invoice_Status",
    "Credit_Debit_Note", "Original_Invoice_No",
    "Settlement_ID",
  ];

  let totTv = 0, totIgst = 0, totCgst = 0, totSgst = 0, totCess = 0, totGst = 0, totInv = 0;

  const rows = txns.map((t) => {
    totTv += Number(t.taxableValue || 0);
    totIgst += Number(t.igstAmount || 0);
    totCgst += Number(t.cgstAmount || 0);
    totSgst += Number(t.sgstAmount || 0);
    totCess += Number(t.cessAmount || 0);
    totGst += Number(t.gstAmount || 0);
    totInv += Number(t.invoiceTotal || 0);

    return [
      t.financialYear,
      t.taxPeriod,
      t.orderRefId,
      "PLT-" + t.orderRefId,
      fmtDate(t.zoognoInvoiceDate),
      t.customerType,
      t.customerGstin || "",
      t.customerName,
      t.customerState,
      t.placeOfSupply,
      t.serviceType,
      t.sacCode,
      t.sacDescription,
      fmtAmt(t.taxableValue),
      t.gstRate,
      fmtAmt(t.igstAmount),
      fmtAmt(t.cgstAmount),
      fmtAmt(t.sgstAmount),
      fmtAmt(t.cessAmount),
      fmtAmt(t.gstAmount),
      fmtAmt(t.invoiceTotal),
      t.supplyType,
      yesNo(t.isInterState),
      t.irn || "",
      fmtDate(t.irnDate),
      t.eInvoiceStatus || "NOT_REQUIRED",
      t.isAdjustment ? "CREDIT_NOTE" : "NO",
      t.originalInvoiceNo || "",
      t.settlementId || "",
    ];
  });

  const grandTotalRow = new Array(headers.length).fill("");
  grandTotalRow[0] = "Grand Total";
  grandTotalRow[13] = fmtAmt(totTv);
  grandTotalRow[15] = fmtAmt(totIgst);
  grandTotalRow[16] = fmtAmt(totCgst);
  grandTotalRow[17] = fmtAmt(totSgst);
  grandTotalRow[18] = fmtAmt(totCess);
  grandTotalRow[19] = fmtAmt(totGst);
  grandTotalRow[20] = fmtAmt(totInv);
  rows.push(grandTotalRow);

  return buildCsv(headers, rows);
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. SELLER_COMMISSION.csv
// ─────────────────────────────────────────────────────────────────────────────

export async function generateSellerCommissionCsv(params = {}) {
  const filter = {
    ...buildGstFilter(params),
    txnType: "ZOOGNO_SELLER_COMMISSION",
  };
  // Commission invoices are always recorded with section: "NOT_APPLICABLE"
  // (the ECO section 52/9(5)/Normal-Supply distinction only describes how a
  // SELLER's own product sale is taxed, not Zoogno's own commission supply).
  // None of the 3 section options the admin UI exposes ever match, so
  // honoring this filter here would silently return zero rows no matter
  // which section is selected — drop it instead.
  delete filter.section;

  const txns = await GstTransaction.find(filter)
    .sort({ taxPeriodDate: 1, zoognoInvoiceNo: 1 })
    .lean();

  const headers = [
    "Financial_Year", "Tax_Period", "Order_ID",
    "Seller_ID", "Seller_Name", "Seller_GSTIN", "Seller_GST_Status",
    "Commission_Invoice_No", "Commission_Invoice_Date",
    "Commission_Percentage", "Gross_Order_Value", "Commission_Base_Value",
    "SAC", "GST_Rate",
    "IGST", "CGST", "SGST_UTGST", "Cess",
    "GST_Amount", "Commission_Invoice_Total",
    "Amount_Receivable_From_Seller",
    "Settlement_ID", "Settlement_Date", "Settlement_Status",
    "Credit_Debit_Note", "Original_Invoice_No",
  ];

  let totGross = 0, totCommBase = 0, totIgst = 0, totCgst = 0, totSgst = 0, totCess = 0, totGst = 0, totInv = 0;

  const rows = txns.map((t) => {
    totGross += Number(t.commissionBase || 0);
    totCommBase += Number(t.commissionValue || 0);
    totIgst += Number(t.igstAmount || 0);
    totCgst += Number(t.cgstAmount || 0);
    totSgst += Number(t.sgstAmount || 0);
    totCess += Number(t.cessAmount || 0);
    totGst += Number(t.commissionGstAmount || 0);
    totInv += Number(t.commissionInvoiceTotal || 0);

    return [
      t.financialYear,
      t.taxPeriod,
      t.orderRefId,
      t.sellerId ? String(t.sellerId) : "",
      t.sellerName,
      t.sellerGstin || "UNREGISTERED",
      t.sellerGstStatus,
      "PLT-" + t.orderRefId,
      fmtDate(t.zoognoInvoiceDate),
      fmtAmt(t.commissionPercentage),
      fmtAmt(t.commissionBase),
      fmtAmt(t.commissionValue),
      t.sacCode,
      t.gstRate,
      fmtAmt(t.igstAmount),
      fmtAmt(t.cgstAmount),
      fmtAmt(t.sgstAmount),
      fmtAmt(t.cessAmount),
      fmtAmt(t.commissionGstAmount),
      fmtAmt(t.commissionInvoiceTotal),
      fmtAmt(t.commissionInvoiceTotal), // Amount receivable = commission + GST
      t.settlementId || "",
      fmtDate(t.settlementDate),
      t.settlementStatus,
      t.isAdjustment ? "CREDIT_NOTE" : "NO",
      t.originalInvoiceNo || "",
    ];
  });

  const grandTotalRow = new Array(headers.length).fill("");
  grandTotalRow[0] = "Grand Total";
  grandTotalRow[10] = fmtAmt(totGross);
  grandTotalRow[11] = fmtAmt(totCommBase);
  grandTotalRow[14] = fmtAmt(totIgst);
  grandTotalRow[15] = fmtAmt(totCgst);
  grandTotalRow[16] = fmtAmt(totSgst);
  grandTotalRow[17] = fmtAmt(totCess);
  grandTotalRow[18] = fmtAmt(totGst);
  grandTotalRow[19] = fmtAmt(totInv);
  grandTotalRow[20] = fmtAmt(totInv);
  rows.push(grandTotalRow);

  return buildCsv(headers, rows);
}

// ─────────────────────────────────────────────────────────────────────────────
// 3b. ZOOGNO_COMMISSION_SUMMARY.csv — GSTR-1 "B2B Summary" style, grouped by
// seller then invoice, with a rate-wise tax breakdown row per invoice and a
// grand Total row. Same underlying data as SELLER_COMMISSION.csv (one
// GstTransaction per commission invoice) but presented the way a CA expects
// to see it for return filing / reconciliation, instead of one flat row per
// transaction.
// ─────────────────────────────────────────────────────────────────────────────

export async function generateZoognoCommissionSummaryCsv(params = {}) {
  const filter = {
    ...buildGstFilter(params),
    txnType: "ZOOGNO_SELLER_COMMISSION",
  };
  // See the matching comment in generateSellerCommissionCsv — section is
  // always "NOT_APPLICABLE" for commission invoices and never matches the
  // admin UI's 3 section options.
  delete filter.section;

  const txns = await GstTransaction.find(filter)
    .sort({ sellerName: 1, zoognoInvoiceDate: 1, zoognoInvoiceNo: 1 })
    .lean();

  const bySeller = new Map();
  for (const t of txns) {
    const key = t.sellerGstin || t.sellerId ? String(t.sellerId) : t.sellerName || "UNKNOWN";
    if (!bySeller.has(key)) bySeller.set(key, []);
    bySeller.get(key).push(t);
  }

  const lines = [];
  let grandTaxable = 0;
  let grandIgst = 0;
  let grandCgst = 0;
  let grandSgst = 0;
  let grandCess = 0;

  for (const [, sellerTxns] of bySeller) {
    const seller = sellerTxns[0];
    lines.push([escapeCsv(seller.sellerName || "")].join(","));
    lines.push([escapeCsv(`Summary For B2B (${sellerTxns.length})`)].join(","));
    lines.push("");
    lines.push(
      ["GSTIN/UIN", "Receiver Name", "Invoice Number", "Invoice Date", "Place Of Supply", "Invoice Value", "Supply Type"]
        .map(escapeCsv).join(","),
    );

    for (const t of sellerTxns) {
      lines.push(
        [
          t.sellerGstin || "UNREGISTERED",
          t.sellerName || "",
          "PLT-" + t.orderRefId,
          fmtDate(t.zoognoInvoiceDate),
          t.placeOfSupply || "",
          fmtAmt(t.commissionInvoiceTotal),
          t.isInterState ? "Inter state" : "Intra state",
        ].map(escapeCsv).join(","),
      );
      lines.push(
        ["", "", "Rate(%)", "Taxable Value (₹)", "Integrated Tax (₹)", "Central Tax (₹)", "State/UT Tax (₹)", "CESS (₹)"]
          .map(escapeCsv).join(","),
      );
      lines.push(
        [
          "", "",
          t.gstRate ?? 0,
          fmtAmt(t.commissionValue),
          fmtAmt(t.igstAmount),
          fmtAmt(t.cgstAmount),
          fmtAmt(t.sgstAmount),
          fmtAmt(t.cessAmount),
        ].map(escapeCsv).join(","),
      );

      grandTaxable += Number(t.commissionValue) || 0;
      grandIgst += Number(t.igstAmount) || 0;
      grandCgst += Number(t.cgstAmount) || 0;
      grandSgst += Number(t.sgstAmount) || 0;
      grandCess += Number(t.cessAmount) || 0;
    }

    lines.push("");
  }

  lines.push(
    [
      "Total", "", "",
      fmtAmt(grandTaxable),
      fmtAmt(grandIgst),
      fmtAmt(grandCgst),
      fmtAmt(grandSgst),
      fmtAmt(grandCess),
    ].map(escapeCsv).join(","),
  );

  return lines.join("\n") + "\n\n" + buildHsnSummaryCsv(txns);
}

// ─────────────────────────────────────────────────────────────────────────────
// 3c. SELLER_WISE_COMMISSION_SUMMARY.csv — Same GSTR-1 B2B Summary layout as
// 3b above, but with a **Total row per seller** after each seller's invoices,
// so that the CA can see each individual seller's taxable value and tax
// breakdown at a glance, in addition to the overall Grand Total.
// ─────────────────────────────────────────────────────────────────────────────

export async function generateSellerWiseCommissionSummaryCsv(params = {}) {
  const filter = {
    ...buildGstFilter(params),
    txnType: "ZOOGNO_SELLER_COMMISSION",
  };
  delete filter.section;

  const txns = await GstTransaction.find(filter)
    .sort({ sellerName: 1, zoognoInvoiceDate: 1, zoognoInvoiceNo: 1 })
    .lean();

  const bySeller = new Map();
  for (const t of txns) {
    const key = t.sellerGstin || t.sellerId ? String(t.sellerId) : t.sellerName || "UNKNOWN";
    if (!bySeller.has(key)) bySeller.set(key, []);
    bySeller.get(key).push(t);
  }

  const lines = [];
  let grandTaxable = 0;
  let grandIgst = 0;
  let grandCgst = 0;
  let grandSgst = 0;
  let grandCess = 0;

  for (const [, sellerTxns] of bySeller) {
    const seller = sellerTxns[0];
    const sellerDisplayName = seller.sellerName || "UNKNOWN";

    lines.push([escapeCsv(sellerDisplayName)].join(","));
    lines.push([escapeCsv(`Summary For B2B (${sellerTxns.length})`)].join(","));
    lines.push("");
    lines.push(
      ["GSTIN/UIN", "Receiver Name", "Invoice Number", "Invoice Date", "Place Of Supply", "Invoice Value", "Supply Type"]
        .map(escapeCsv).join(","),
    );

    let sellerTaxable = 0;
    let sellerIgst = 0;
    let sellerCgst = 0;
    let sellerSgst = 0;
    let sellerCess = 0;

    for (const t of sellerTxns) {
      lines.push(
        [
          t.sellerGstin || "UNREGISTERED",
          t.sellerName || "",
          "PLT-" + t.orderRefId,
          fmtDate(t.zoognoInvoiceDate),
          t.placeOfSupply || "",
          fmtAmt(t.commissionInvoiceTotal),
          t.isInterState ? "Inter state" : "Intra state",
        ].map(escapeCsv).join(","),
      );
      lines.push(
        ["", "", "Rate(%)", "Taxable Value (₹)", "Integrated Tax (₹)", "Central Tax (₹)", "State/UT Tax (₹)", "CESS (₹)"]
          .map(escapeCsv).join(","),
      );
      lines.push(
        [
          "", "",
          t.gstRate ?? 0,
          fmtAmt(t.commissionValue),
          fmtAmt(t.igstAmount),
          fmtAmt(t.cgstAmount),
          fmtAmt(t.sgstAmount),
          fmtAmt(t.cessAmount),
        ].map(escapeCsv).join(","),
      );

      const tv = Number(t.commissionValue) || 0;
      const ig = Number(t.igstAmount) || 0;
      const cg = Number(t.cgstAmount) || 0;
      const sg = Number(t.sgstAmount) || 0;
      const ce = Number(t.cessAmount) || 0;

      sellerTaxable += tv;
      sellerIgst += ig;
      sellerCgst += cg;
      sellerSgst += sg;
      sellerCess += ce;
    }

    // ── Per-seller Total row ──
    lines.push(
      [
        `Total (${sellerDisplayName})`, "", "",
        fmtAmt(sellerTaxable),
        fmtAmt(sellerIgst),
        fmtAmt(sellerCgst),
        fmtAmt(sellerSgst),
        fmtAmt(sellerCess),
      ].map(escapeCsv).join(","),
    );
    lines.push("");

    grandTaxable += sellerTaxable;
    grandIgst += sellerIgst;
    grandCgst += sellerCgst;
    grandSgst += sellerSgst;
    grandCess += sellerCess;
  }

  // ── Grand Total row ──
  lines.push(
    [
      "Grand Total", "", "",
      fmtAmt(grandTaxable),
      fmtAmt(grandIgst),
      fmtAmt(grandCgst),
      fmtAmt(grandSgst),
      fmtAmt(grandCess),
    ].map(escapeCsv).join(","),
  );

  return lines.join("\n") + "\n\n" + buildHsnSummaryCsv(txns);
}

// ─────────────────────────────────────────────────────────────────────────────
// 4. SETTLEMENT_REPORT.csv
// ─────────────────────────────────────────────────────────────────────────────

/** The settlement aggregation pipeline, shared by the CSV and JSON exporters so there is one
 * source of truth for how a settlement's figures are computed. */
function buildSettlementPipeline(baseFilter) {
  return [
    { $match: { ...baseFilter, status: "ACTIVE" } },
    {
      $group: {
        _id: {
          settlementId: "$settlementId",
          sellerId: "$sellerId",
          financialYear: "$financialYear",
          taxPeriod: "$taxPeriod",
        },
        sellerName: { $first: "$sellerName" },
        sellerGstin: { $first: "$sellerGstin" },
        settlementDate: { $first: "$settlementDate" },
        payoutId: { $first: "$payoutId" },

        // Product sales (SELLER_PRODUCT_SALE)
        grossProductSales: {
          $sum: {
            $cond: [{ $eq: ["$txnType", "SELLER_PRODUCT_SALE"] }, "$taxableValue", 0]
          }
        },
        productGst: {
          $sum: {
            $cond: [{ $eq: ["$txnType", "SELLER_PRODUCT_SALE"] }, "$gstAmount", 0]
          }
        },
        tcsCollected: {
          $sum: {
            $cond: [{ $eq: ["$txnType", "SELLER_PRODUCT_SALE"] }, "$tcsAmount", 0]
          }
        },

        // Platform fee
        platformFee: {
          $sum: {
            $cond: [
              { $and: [{ $eq: ["$txnType", "ZOOGNO_SERVICE_SALE"] }, { $eq: ["$serviceType", "PLATFORM_FEE"] }] },
              "$taxableValue", 0
            ]
          }
        },
        platformFeeGst: {
          $sum: {
            $cond: [
              { $and: [{ $eq: ["$txnType", "ZOOGNO_SERVICE_SALE"] }, { $eq: ["$serviceType", "PLATFORM_FEE"] }] },
              "$gstAmount", 0
            ]
          }
        },

        // Delivery fee
        deliveryFee: {
          $sum: {
            $cond: [
              { $and: [{ $eq: ["$txnType", "ZOOGNO_SERVICE_SALE"] }, { $eq: ["$serviceType", "DELIVERY_FEE"] }] },
              "$taxableValue", 0
            ]
          }
        },
        deliveryFeeGst: {
          $sum: {
            $cond: [
              { $and: [{ $eq: ["$txnType", "ZOOGNO_SERVICE_SALE"] }, { $eq: ["$serviceType", "DELIVERY_FEE"] }] },
              "$gstAmount", 0
            ]
          }
        },

        // Commission
        commissionValue: {
          $sum: {
            $cond: [{ $eq: ["$txnType", "ZOOGNO_SELLER_COMMISSION"] }, "$commissionValue", 0]
          }
        },
        commissionGst: {
          $sum: {
            $cond: [{ $eq: ["$txnType", "ZOOGNO_SELLER_COMMISSION"] }, "$commissionGstAmount", 0]
          }
        },

        // Refunds
        refundValue: { $sum: "$refundValue" },
      }
    },
    { $sort: { "_id.settlementId": 1 } }
  ];
}

export async function generateSettlementReportCsv(params = {}) {
  const baseFilter = { ...buildGstFilter(params) };
  delete baseFilter.txnType;

  const results = await GstTransaction.aggregate(buildSettlementPipeline(baseFilter));

  const headers = [
    "Financial_Year", "Tax_Period", "Settlement_ID", "Settlement_Date",
    "Seller_ID", "Seller_Name", "Seller_GSTIN",
    "Gross_Product_Sales", "Product_GST",
    "Zoogno_Commission", "Commission_GST",
    "Zoogno_Platform_Fee", "Platform_Fee_GST",
    "Delivery_Collected", "Delivery_GST",
    "TCS_Collected",
    "Refunds",
    "Payout_ID",
  ];

  let totGrossProductSales = 0, totProductGst = 0, totCommissionValue = 0, totCommissionGst = 0, totPlatformFee = 0, totPlatformFeeGst = 0, totDeliveryFee = 0, totDeliveryFeeGst = 0, totTcsCollected = 0, totRefundValue = 0;

  const rows = results.map((r) => {
    totGrossProductSales += Number(r.grossProductSales || 0);
    totProductGst += Number(r.productGst || 0);
    totCommissionValue += Number(r.commissionValue || 0);
    totCommissionGst += Number(r.commissionGst || 0);
    totPlatformFee += Number(r.platformFee || 0);
    totPlatformFeeGst += Number(r.platformFeeGst || 0);
    totDeliveryFee += Number(r.deliveryFee || 0);
    totDeliveryFeeGst += Number(r.deliveryFeeGst || 0);
    totTcsCollected += Number(r.tcsCollected || 0);
    totRefundValue += Number(r.refundValue || 0);

    const id = r._id;
    return [
      id.financialYear,
      id.taxPeriod,
      id.settlementId || "",
      fmtDate(r.settlementDate),
      id.sellerId ? String(id.sellerId) : "",
      r.sellerName,
      r.sellerGstin || "UNREGISTERED",
      fmtAmt(r.grossProductSales),
      fmtAmt(r.productGst),
      fmtAmt(r.commissionValue),
      fmtAmt(r.commissionGst),
      fmtAmt(r.platformFee),
      fmtAmt(r.platformFeeGst),
      fmtAmt(r.deliveryFee),
      fmtAmt(r.deliveryFeeGst),
      fmtAmt(r.tcsCollected),
      fmtAmt(r.refundValue),
      r.payoutId ? String(r.payoutId) : "",
    ];
  });

  const grandTotalRow = new Array(headers.length).fill("");
  grandTotalRow[0] = "Grand Total";
  grandTotalRow[7] = fmtAmt(totGrossProductSales);
  grandTotalRow[8] = fmtAmt(totProductGst);
  grandTotalRow[9] = fmtAmt(totCommissionValue);
  grandTotalRow[10] = fmtAmt(totCommissionGst);
  grandTotalRow[11] = fmtAmt(totPlatformFee);
  grandTotalRow[12] = fmtAmt(totPlatformFeeGst);
  grandTotalRow[13] = fmtAmt(totDeliveryFee);
  grandTotalRow[14] = fmtAmt(totDeliveryFeeGst);
  grandTotalRow[15] = fmtAmt(totTcsCollected);
  grandTotalRow[16] = fmtAmt(totRefundValue);
  rows.push(grandTotalRow);

  const mainCsv = buildCsv(headers, rows);
  const allTxnsForHsn = await GstTransaction.find({ ...baseFilter, status: "ACTIVE" }).lean();
  return mainCsv + "\n\n" + buildHsnSummaryCsv(allTxnsForHsn);
}

// ─────────────────────────────────────────────────────────────────────────────
// 5. GST_RECONCILIATION_SUMMARY.csv
// ─────────────────────────────────────────────────────────────────────────────

/** The reconciliation aggregation pipeline, shared by the CSV and JSON exporters. */
function buildReconciliationPipeline(baseFilter) {
  return [
    { $match: { ...baseFilter, status: "ACTIVE" } },
    {
      $group: {
        _id: { financialYear: "$financialYear", taxPeriod: "$taxPeriod" },

        sellerCount: { $addToSet: "$sellerId" },
        registeredSellerCount: {
          $addToSet: {
            $cond: [{ $eq: ["$sellerGstStatus", "REGISTERED"] }, "$sellerId", "$$REMOVE"]
          }
        },
        unregisteredSellerCount: {
          $addToSet: {
            $cond: [{ $eq: ["$sellerGstStatus", "UNREGISTERED"] }, "$sellerId", "$$REMOVE"]
          }
        },

        // Seller product taxable values
        b2bTaxableValue: {
          $sum: {
            $cond: [
              { $and: [{ $eq: ["$txnType", "SELLER_PRODUCT_SALE"] }, { $eq: ["$supplyType", "B2B"] }] },
              "$taxableValue", 0
            ]
          }
        },
        b2cTaxableValue: {
          $sum: {
            $cond: [
              { $and: [{ $eq: ["$txnType", "SELLER_PRODUCT_SALE"] }, { $eq: ["$supplyType", "B2C"] }] },
              "$taxableValue", 0
            ]
          }
        },
        interstateTaxableValue: {
          $sum: {
            $cond: [
              { $and: [{ $eq: ["$txnType", "SELLER_PRODUCT_SALE"] }, { $eq: ["$isInterState", true] }] },
              "$taxableValue", 0
            ]
          }
        },
        intrastateTaxableValue: {
          $sum: {
            $cond: [
              { $and: [{ $eq: ["$txnType", "SELLER_PRODUCT_SALE"] }, { $eq: ["$isInterState", false] }] },
              "$taxableValue", 0
            ]
          }
        },

        // Tax totals for seller sales
        igstTotal: {
          $sum: { $cond: [{ $eq: ["$txnType", "SELLER_PRODUCT_SALE"] }, "$igstAmount", 0] }
        },
        cgstTotal: {
          $sum: { $cond: [{ $eq: ["$txnType", "SELLER_PRODUCT_SALE"] }, "$cgstAmount", 0] }
        },
        sgstTotal: {
          $sum: { $cond: [{ $eq: ["$txnType", "SELLER_PRODUCT_SALE"] }, "$sgstAmount", 0] }
        },
        cessTotal: {
          $sum: { $cond: [{ $eq: ["$txnType", "SELLER_PRODUCT_SALE"] }, "$cessAmount", 0] }
        },
        totalOutputTax: {
          $sum: { $cond: [{ $eq: ["$txnType", "SELLER_PRODUCT_SALE"] }, "$gstAmount", 0] }
        },

        // Commission totals
        commissionTaxableValue: {
          $sum: { $cond: [{ $eq: ["$txnType", "ZOOGNO_SELLER_COMMISSION"] }, "$commissionValue", 0] }
        },
        commissionGstTotal: {
          $sum: { $cond: [{ $eq: ["$txnType", "ZOOGNO_SELLER_COMMISSION"] }, "$commissionGstAmount", 0] }
        },

        // Platform fee totals
        platformFeeTaxableValue: {
          $sum: {
            $cond: [
              { $and: [{ $eq: ["$txnType", "ZOOGNO_SERVICE_SALE"] }, { $eq: ["$serviceType", "PLATFORM_FEE"] }] },
              "$taxableValue", 0
            ]
          }
        },
        platformFeeGstTotal: {
          $sum: {
            $cond: [
              { $and: [{ $eq: ["$txnType", "ZOOGNO_SERVICE_SALE"] }, { $eq: ["$serviceType", "PLATFORM_FEE"] }] },
              "$gstAmount", 0
            ]
          }
        },

        // Delivery fee totals
        deliveryTaxableValue: {
          $sum: {
            $cond: [
              { $and: [{ $eq: ["$txnType", "ZOOGNO_SERVICE_SALE"] }, { $eq: ["$serviceType", "DELIVERY_FEE"] }] },
              "$taxableValue", 0
            ]
          }
        },
        deliveryGstTotal: {
          $sum: {
            $cond: [
              { $and: [{ $eq: ["$txnType", "ZOOGNO_SERVICE_SALE"] }, { $eq: ["$serviceType", "DELIVERY_FEE"] }] },
              "$gstAmount", 0
            ]
          }
        },

        // TCS
        tcsCollectedTotal: { $sum: "$tcsAmount" },

        // Section 9(5)
        sec95TaxableValue: {
          $sum: {
            $cond: [{ $eq: ["$section", "SECTION_9_5"] }, "$taxableValue", 0]
          }
        },
        sec95GstTotal: {
          $sum: {
            $cond: [{ $eq: ["$section", "SECTION_9_5"] }, "$gstAmount", 0]
          }
        },

        // Credit/Debit notes
        creditNoteTotal: {
          $sum: { $cond: [{ $eq: ["$txnType", "CREDIT_NOTE"] }, "$refundValue", 0] }
        },
        debitNoteTotal: {
          $sum: { $cond: [{ $eq: ["$txnType", "DEBIT_NOTE"] }, "$refundValue", 0] }
        },
        refundValueTotal: { $sum: "$refundValue" },
      }
    },
    { $sort: { "_id.financialYear": 1, "_id.taxPeriodDate": 1 } }
  ];
}

export async function generateGstReconciliationCsv(params = {}) {
  const baseFilter = buildGstFilter(params);
  delete baseFilter.txnType;

  const results = await GstTransaction.aggregate(buildReconciliationPipeline(baseFilter));

  const headers = [
    "Financial_Year", "Tax_Period",
    "Seller_Count", "Registered_Seller_Count", "Unregistered_Seller_Count",
    "B2B_Taxable_Value", "B2C_Taxable_Value",
    "Interstate_Taxable_Value", "Intrastate_Taxable_Value",
    "IGST", "CGST", "SGST", "Cess",
    "Total_Output_Tax",
    "Commission_Taxable_Value", "Commission_GST",
    "Platform_Fee_Taxable_Value", "Platform_Fee_GST",
    "Delivery_Taxable_Value", "Delivery_GST",
    "TCS_Collected",
    "Section_9_5_Taxable_Value", "Section_9_5_Tax",
    "Credit_Notes", "Debit_Notes", "Refund_Value",
  ];

  let totals = new Array(26).fill(0);

  const rows = results.map((r) => {
    totals[5] += Number(r.b2bTaxableValue || 0);
    totals[6] += Number(r.b2cTaxableValue || 0);
    totals[7] += Number(r.interstateTaxableValue || 0);
    totals[8] += Number(r.intrastateTaxableValue || 0);
    totals[9] += Number(r.igstTotal || 0);
    totals[10] += Number(r.cgstTotal || 0);
    totals[11] += Number(r.sgstTotal || 0);
    totals[12] += Number(r.cessTotal || 0);
    totals[13] += Number(r.totalOutputTax || 0);
    totals[14] += Number(r.commissionTaxableValue || 0);
    totals[15] += Number(r.commissionGstTotal || 0);
    totals[16] += Number(r.platformFeeTaxableValue || 0);
    totals[17] += Number(r.platformFeeGstTotal || 0);
    totals[18] += Number(r.deliveryTaxableValue || 0);
    totals[19] += Number(r.deliveryGstTotal || 0);
    totals[20] += Number(r.tcsCollectedTotal || 0);
    totals[21] += Number(r.sec95TaxableValue || 0);
    totals[22] += Number(r.sec95GstTotal || 0);
    totals[23] += Number(r.creditNoteTotal || 0);
    totals[24] += Number(r.debitNoteTotal || 0);
    totals[25] += Number(r.refundValueTotal || 0);

    return [
      r._id.financialYear,
      r._id.taxPeriod,
      (r.sellerCount || []).filter(Boolean).length,
      (r.registeredSellerCount || []).filter(Boolean).length,
      (r.unregisteredSellerCount || []).filter(Boolean).length,
      fmtAmt(r.b2bTaxableValue),
      fmtAmt(r.b2cTaxableValue),
      fmtAmt(r.interstateTaxableValue),
      fmtAmt(r.intrastateTaxableValue),
      fmtAmt(r.igstTotal),
      fmtAmt(r.cgstTotal),
      fmtAmt(r.sgstTotal),
      fmtAmt(r.cessTotal),
      fmtAmt(r.totalOutputTax),
      fmtAmt(r.commissionTaxableValue),
      fmtAmt(r.commissionGstTotal),
      fmtAmt(r.platformFeeTaxableValue),
      fmtAmt(r.platformFeeGstTotal),
      fmtAmt(r.deliveryTaxableValue),
      fmtAmt(r.deliveryGstTotal),
      fmtAmt(r.tcsCollectedTotal),
      fmtAmt(r.sec95TaxableValue),
      fmtAmt(r.sec95GstTotal),
      fmtAmt(r.creditNoteTotal),
      fmtAmt(r.debitNoteTotal),
      fmtAmt(r.refundValueTotal),
    ];
  });

  const grandTotalRow = new Array(headers.length).fill("");
  grandTotalRow[0] = "Grand Total";
  for (let i = 5; i <= 25; i++) {
    grandTotalRow[i] = fmtAmt(totals[i]);
  }
  rows.push(grandTotalRow);

  const mainCsv = buildCsv(headers, rows);
  const allTxnsForHsn = await GstTransaction.find({ ...baseFilter, status: "ACTIVE" }).lean();
  return mainCsv + "\n\n" + buildHsnSummaryCsv(allTxnsForHsn);
}

// ─────────────────────────────────────────────────────────────────────────────
// CA Package — all CSVs as named buffers (frontend zips them)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Generate all CSVs and return as named string map.
 * The controller will zip these and send as application/zip.
 */
export async function generateCaPackage(params = {}) {
  const fy = params.financialYear || "ALL";
  const period = params.taxPeriod || "ALL";
  const dirName = `ZOOGNO_GST_${fy}_${period}`.replace(/\s+/g, "_");

  const [sellerSales, serviceInvoice, commission, commissionSummary, sellerWiseCommissionSummary, settlement, reconciliation, rateSummary, moneyBreakdown] = await Promise.all([
    generateSellerSalesGstCsv(params),
    generateZoognoServiceInvoiceCsv(params),
    generateSellerCommissionCsv(params),
    generateZoognoCommissionSummaryCsv(params),
    generateSellerWiseCommissionSummaryCsv(params),
    generateSettlementReportCsv(params),
    generateGstReconciliationCsv(params),
    generateGstRateSummaryCsv(params),
    generateMoneyBreakdownCsv(params),
  ]);
  const zoognoReports = await Promise.all(ZOOGNO_REPORT_FILES.map((f) => generateZoognoReportCsv(f.reportType, params)));

  return {
    dirName,
    files: [
      { name: "Seller_Sales_GST.csv", content: sellerSales },
      { name: "Zoogno_Service_Invoices.csv", content: serviceInvoice },
      { name: "Seller_Commission.csv", content: commission },
      { name: "Zoogno_Commission_Summary.csv", content: commissionSummary },
      { name: "Seller_Wise_Commission_Summary.csv", content: sellerWiseCommissionSummary },
      { name: "Seller_Settlement.csv", content: settlement },
      { name: "GST_Reconciliation_Summary.csv", content: reconciliation },
      { name: "GST_Rate_Summary.csv", content: rateSummary },
      { name: "Order_Money_Breakdown.csv", content: moneyBreakdown },
      ...ZOOGNO_REPORT_FILES.map((f, i) => ({ name: f.name, content: zoognoReports[i] })),
    ],
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Paginated Transaction List (for admin panel table view)
// ─────────────────────────────────────────────────────────────────────────────

// Only these fields may be sorted on — keeps `sortField` from being used to
// force a full-collection scan on an unindexed field.
const SORTABLE_FIELDS = {
  taxPeriodDate: "taxPeriodDate",
  sellerName: "sellerName",
  orderRefId: "orderRefId",
};

export async function listGstTransactions(params = {}) {
  const filter = buildGstFilter(params);
  const page = Math.max(parseInt(params.page, 10) || 1, 1);
  const limit = Math.min(Math.max(parseInt(params.limit, 10) || 25, 1), 200);
  const skip = (page - 1) * limit;

  const sortField = SORTABLE_FIELDS[params.sortField] || "taxPeriodDate";
  const sortDir = params.sortOrder === "asc" ? 1 : -1;
  // Secondary sort keeps paging stable when the primary field has ties
  // (many rows share the same sellerName or taxPeriodDate).
  const sort = { [sortField]: sortDir, _id: sortDir };

  const [items, total] = await Promise.all([
    GstTransaction.find(filter)
      .sort(sort)
      .skip(skip)
      .limit(limit)
      .lean(),
    GstTransaction.countDocuments(filter),
  ]);

  return { items, total, page, limit, totalPages: Math.ceil(total / limit) || 1 };
}

// ─────────────────────────────────────────────────────────────────────────────
// DOCUMENTS ISSUED - the invoice register (tax invoices, cancelled invoices,
// credit notes, debit notes). This is the GSTR-1 "documents issued" (Table 13) view:
// every number in the seller's series appears exactly once, cancelled ones included.
// Sourced from the Invoice register, NOT the GST ledger, so it lists only documents that
// were actually issued - including invoices cancelled after dispatch, which never reach
// the ledger - and never another seller's.
// ─────────────────────────────────────────────────────────────────────────────

const MONTH_INDEX = {
  Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5,
  Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11,
};

/** "Aug-2026" -> { startDate, endDate } (first and last day of that month). */
function taxPeriodToRange(taxPeriod) {
  const m = /^([A-Za-z]{3})-(\d{4})$/.exec(String(taxPeriod || ""));
  if (!m || !(m[1] in MONTH_INDEX)) return null;
  const year = Number(m[2]);
  const month = MONTH_INDEX[m[1]];
  return { startDate: new Date(year, month, 1), endDate: new Date(year, month + 1, 0) };
}

const DOC_TYPE_LABEL = {
  INVOICE: "INVOICE",
  CREDIT_NOTE: "CREDIT_NOTE",
  DEBIT_NOTE: "DEBIT_NOTE",
};

export async function generateDocumentsIssuedCsv(params = {}) {
  const range =
    !params.startDate && !params.endDate ? taxPeriodToRange(params.taxPeriod) : null;
  const filter = buildInvoiceFilter({ ...params, ...(range || {}) });

  const docs = await Invoice.find(filter)
    .sort({ sellerName: 1, docType: 1, financialYear: 1, sellerDocSeq: 1 })
    .lean();

  const headers = [
    "Financial_Year", "Document_Type", "Document_Kind", "Seller_Document_No",
    "Zoogno_Ref_No", "Issue_Date", "Status", "Cancelled_On", "Cancel_Reason",
    "Seller_ID", "Seller_Name", "Seller_GSTIN", "Order_ID", "Customer_Name",
    "Taxable_Value", "CGST", "SGST_UTGST", "IGST", "Cess", "Total_Tax", "Document_Total",
    "Original_Seller_Document_No", "Original_Zoogno_Ref_No", "Reason", "Issued_By_Trigger",
  ];

  const rows = docs.map((d) => [
    d.financialYear,
    DOC_TYPE_LABEL[d.docType] || d.docType,
    d.documentKind,
    d.sellerDocNo,
    d.zoognoRefNo,
    fmtDate(d.issuedAt),
    d.status,
    fmtDate(d.cancelledAt),
    d.cancelReason || "",
    d.sellerId ? String(d.sellerId) : "",
    d.sellerName,
    d.sellerGstin || "UNREGISTERED",
    d.orderRefId,
    d.customerName,
    fmtAmt(d.taxableValue),
    fmtAmt(d.cgstAmount),
    fmtAmt(d.sgstAmount),
    fmtAmt(d.igstAmount),
    fmtAmt(d.cessAmount),
    fmtAmt(d.gstAmount),
    fmtAmt(d.grandTotal),
    d.originalSellerDocNo || "",
    d.originalZoognoRefNo || "",
    d.reason || "",
    d.issueTrigger || "",
  ]);

  // Series summary: one row per (seller, document type, financial year).
  const groups = new Map();
  for (const d of docs) {
    const key = `${d.sellerId}|${d.docType}|${d.financialYear}`;
    let g = groups.get(key);
    if (!g) {
      g = { sample: d, from: d, to: d, total: 0, cancelled: 0 };
      groups.set(key, g);
    }
    g.total += 1;
    if (d.status === "CANCELLED") g.cancelled += 1;
    if (d.sellerDocSeq < g.from.sellerDocSeq) g.from = d;
    if (d.sellerDocSeq > g.to.sellerDocSeq) g.to = d;
  }
  const summaryHeaders = [
    "Seller_Name", "Seller_GSTIN", "Document_Type", "Financial_Year",
    "From_No", "To_No", "Total_Issued", "Cancelled", "Net_Issued", "Gaps_In_Range",
  ];
  const summaryRows = [...groups.values()].map((g) => [
    g.sample.sellerName,
    g.sample.sellerGstin || "UNREGISTERED",
    DOC_TYPE_LABEL[g.sample.docType] || g.sample.docType,
    g.sample.financialYear,
    g.from.sellerDocNo,
    g.to.sellerDocNo,
    g.total,
    g.cancelled,
    g.total - g.cancelled,
    // Should always be 0: allocation is transactional, so a number exists iff its document does.
    g.to.sellerDocSeq - g.from.sellerDocSeq + 1 - g.total,
  ]);

  return (
    buildCsv(headers, rows) +
    "\n\nDOCUMENT SERIES SUMMARY (GSTR-1 Table 13)\n" +
    buildCsv(summaryHeaders, summaryRows)
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// JSON export — same underlying data, shaped through an admin-configurable field
// template instead of a fixed CSV column layout. The CSV generators above are
// untouched; this reads the same collections with the same filters.
// ─────────────────────────────────────────────────────────────────────────────

/** Sum every numeric value across a set of projected (already-relabelled) rows. */
function sumNumericFields(rows) {
  const totals = {};
  for (const row of rows) {
    for (const [label, value] of Object.entries(row)) {
      if (typeof value === "number" && Number.isFinite(value)) {
        totals[label] = roundCurrency((totals[label] || 0) + value);
      }
    }
  }
  return totals;
}

async function jsonRowsForFlatReport(reportType, params) {
  const fieldDefs = await getActiveFields(reportType);

  if (reportType === "documents_issued") {
    const range =
      !params.startDate && !params.endDate ? taxPeriodToRange(params.taxPeriod) : null;
    const filter = buildInvoiceFilter({ ...params, ...(range || {}) });
    const docs = await Invoice.find(filter)
      .sort({ sellerName: 1, docType: 1, financialYear: 1, sellerDocSeq: 1 })
      .lean();
    return { fieldDefs, rows: docs.map((d) => projectRow(fieldDefs, d)) };
  }

  const txnTypeByReport = {
    seller_sales: "SELLER_PRODUCT_SALE",
    service_invoice: "ZOOGNO_SERVICE_SALE",
    commission: "ZOOGNO_SELLER_COMMISSION",
  };
  const txnType = txnTypeByReport[reportType];
  if (!txnType) return null;

  const filter = { ...buildGstFilter(params), txnType };
  const txns = await GstTransaction.find(filter).sort({ taxPeriodDate: 1, orderRefId: 1 }).lean();
  return { fieldDefs, rows: txns.map((t) => projectRow(fieldDefs, t)) };
}

async function jsonRowsForSettlement(params) {
  const fieldDefs = await getActiveFields("settlement");
  const baseFilter = { ...buildGstFilter(params) };
  delete baseFilter.txnType;
  const results = await GstTransaction.aggregate(buildSettlementPipeline(baseFilter));
  const rows = results.map((r) =>
    projectRow(fieldDefs, {
      financialYear: r._id.financialYear,
      taxPeriod: r._id.taxPeriod,
      settlementId: r._id.settlementId,
      sellerId: r._id.sellerId ? String(r._id.sellerId) : "",
      sellerName: r.sellerName,
      sellerGstin: r.sellerGstin,
      settlementDate: r.settlementDate,
      payoutId: r.payoutId ? String(r.payoutId) : "",
      grossProductSales: r.grossProductSales,
      productGst: r.productGst,
      commissionValue: r.commissionValue,
      commissionGst: r.commissionGst,
      platformFee: r.platformFee,
      platformFeeGst: r.platformFeeGst,
      deliveryFee: r.deliveryFee,
      deliveryFeeGst: r.deliveryFeeGst,
      tcsCollected: r.tcsCollected,
      refundValue: r.refundValue,
    }),
  );
  return { fieldDefs, rows };
}

async function jsonRowsForReconciliation(params) {
  const fieldDefs = await getActiveFields("reconciliation");
  const baseFilter = buildGstFilter(params);
  delete baseFilter.txnType;
  const results = await GstTransaction.aggregate(buildReconciliationPipeline(baseFilter));
  const rows = results.map((r) =>
    projectRow(fieldDefs, {
      financialYear: r._id.financialYear,
      taxPeriod: r._id.taxPeriod,
      sellerCount: (r.sellerCount || []).filter(Boolean).length,
      registeredSellerCount: (r.registeredSellerCount || []).filter(Boolean).length,
      unregisteredSellerCount: (r.unregisteredSellerCount || []).filter(Boolean).length,
      b2bTaxableValue: r.b2bTaxableValue,
      b2cTaxableValue: r.b2cTaxableValue,
      interstateTaxableValue: r.interstateTaxableValue,
      intrastateTaxableValue: r.intrastateTaxableValue,
      igstTotal: r.igstTotal,
      cgstTotal: r.cgstTotal,
      sgstTotal: r.sgstTotal,
      cessTotal: r.cessTotal,
      totalOutputTax: r.totalOutputTax,
      commissionTaxableValue: r.commissionTaxableValue,
      commissionGstTotal: r.commissionGstTotal,
      platformFeeTaxableValue: r.platformFeeTaxableValue,
      platformFeeGstTotal: r.platformFeeGstTotal,
      deliveryTaxableValue: r.deliveryTaxableValue,
      deliveryGstTotal: r.deliveryGstTotal,
      tcsCollectedTotal: r.tcsCollectedTotal,
      sec95TaxableValue: r.sec95TaxableValue,
      sec95GstTotal: r.sec95GstTotal,
      creditNoteTotal: r.creditNoteTotal,
      debitNoteTotal: r.debitNoteTotal,
      refundValueTotal: r.refundValueTotal,
    }),
  );
  return { fieldDefs, rows };
}

/** Grouped-by-seller GSTR-1 B2B-style JSON, matching the *_commission_summary CSVs' grouping
 * (same underlying ZOOGNO_SELLER_COMMISSION transactions), with a per-seller Total and a
 * Grand Total - naturally nested, so no flat field template is applied here. */
async function jsonCommissionSummary(params, { perSellerTotal = false } = {}) {
  const filter = { ...buildGstFilter(params), txnType: "ZOOGNO_SELLER_COMMISSION" };
  delete filter.section;
  const txns = await GstTransaction.find(filter)
    .sort({ sellerName: 1, zoognoInvoiceDate: 1, zoognoInvoiceNo: 1 })
    .lean();

  const bySeller = new Map();
  for (const t of txns) {
    const key = t.sellerGstin || t.sellerId ? String(t.sellerId) : t.sellerName || "UNKNOWN";
    if (!bySeller.has(key)) bySeller.set(key, []);
    bySeller.get(key).push(t);
  }

  const sellers = [];
  const grandTotals = { taxableValue: 0, igstAmount: 0, cgstAmount: 0, sgstAmount: 0, cessAmount: 0 };

  for (const [, sellerTxns] of bySeller) {
    const seller = sellerTxns[0];
    const sellerTotals = { taxableValue: 0, igstAmount: 0, cgstAmount: 0, sgstAmount: 0, cessAmount: 0 };
    const invoices = sellerTxns.map((t) => {
      sellerTotals.taxableValue = roundCurrency(sellerTotals.taxableValue + Number(t.commissionValue || 0));
      sellerTotals.igstAmount = roundCurrency(sellerTotals.igstAmount + Number(t.igstAmount || 0));
      sellerTotals.cgstAmount = roundCurrency(sellerTotals.cgstAmount + Number(t.cgstAmount || 0));
      sellerTotals.sgstAmount = roundCurrency(sellerTotals.sgstAmount + Number(t.sgstAmount || 0));
      sellerTotals.cessAmount = roundCurrency(sellerTotals.cessAmount + Number(t.cessAmount || 0));
      return {
        invoiceNumber: "PLT-" + t.orderRefId,
        invoiceDate: t.zoognoInvoiceDate,
        placeOfSupply: t.placeOfSupply,
        supplyType: t.isInterState ? "Inter state" : "Intra state",
        gstRate: t.gstRate ?? 0,
        taxableValue: t.commissionValue,
        igstAmount: t.igstAmount,
        cgstAmount: t.cgstAmount,
        sgstAmount: t.sgstAmount,
        cessAmount: t.cessAmount,
        invoiceTotal: t.commissionInvoiceTotal,
      };
    });

    grandTotals.taxableValue = roundCurrency(grandTotals.taxableValue + sellerTotals.taxableValue);
    grandTotals.igstAmount = roundCurrency(grandTotals.igstAmount + sellerTotals.igstAmount);
    grandTotals.cgstAmount = roundCurrency(grandTotals.cgstAmount + sellerTotals.cgstAmount);
    grandTotals.sgstAmount = roundCurrency(grandTotals.sgstAmount + sellerTotals.sgstAmount);
    grandTotals.cessAmount = roundCurrency(grandTotals.cessAmount + sellerTotals.cessAmount);

    sellers.push({
      sellerName: seller.sellerName || "UNKNOWN",
      sellerGstin: seller.sellerGstin || "UNREGISTERED",
      invoiceCount: sellerTxns.length,
      invoices,
      ...(perSellerTotal ? { totals: sellerTotals } : {}),
    });
  }

  return { sellers, grandTotals };
}

/**
 * Build the JSON export for a report type, using the same query/filters as the matching CSV
 * generator. Returns null for an unknown report type so the controller can 400.
 */
export async function generateGstReportJson(reportType, params = {}) {
  const generatedAt = new Date().toISOString();

  if (ZOOGNO_REPORTS[reportType]) return generateZoognoReportJson(reportType, params);

  if (reportType === "settlement") {
    const { fieldDefs, rows } = await jsonRowsForSettlement(params);
    return { reportType, generatedAt, fields: fieldDefs, totals: sumNumericFields(rows), rows };
  }
  if (reportType === "reconciliation") {
    const { fieldDefs, rows } = await jsonRowsForReconciliation(params);
    return { reportType, generatedAt, fields: fieldDefs, totals: sumNumericFields(rows), rows };
  }
  if (reportType === "commission_summary") {
    const { sellers, grandTotals } = await jsonCommissionSummary(params, { perSellerTotal: false });
    return { reportType, generatedAt, sellers, grandTotals };
  }
  if (reportType === "seller_commission_summary") {
    const { sellers, grandTotals } = await jsonCommissionSummary(params, { perSellerTotal: true });
    return { reportType, generatedAt, sellers, grandTotals };
  }

  const computed = COMPUTED_REPORTS[reportType];
  if (computed) {
    const rows = await computed.rows(params);
    const fields = computed.fields.map(([key, label]) => ({ key, label }));
    return { reportType, generatedAt, fields, totals: sumNumericFields(rows), rows };
  }

  if (reportType === "seller_tcs") {
    const rows = await getSellerTcsRows(params);
    const fields = SELLER_TCS_FIELDS.map(([key, label]) => ({ key, label }));
    return { reportType, generatedAt, fields, totals: sumNumericFields(rows), rows };
  }

  const flat = await jsonRowsForFlatReport(reportType, params);
  if (!flat) return null;
  return { reportType, generatedAt, fields: flat.fieldDefs, totals: sumNumericFields(flat.rows), rows: flat.rows };
}

/** JSON equivalent of generateCaPackage: every report bundled as structured data in one object. */
export async function generateCaPackageJson(params = {}) {
  const reportTypes = [
    "seller_sales", "gst_rate_summary", "money_breakdown", "documents_issued", "service_invoice", "commission",
    "commission_summary", "seller_commission_summary", "settlement", "reconciliation",
    ...Object.keys(ZOOGNO_REPORTS),
  ];
  const results = await Promise.all(reportTypes.map((rt) => generateGstReportJson(rt, params)));
  const reports = {};
  reportTypes.forEach((rt, i) => { reports[rt] = results[i]; });
  return {
    dirName: `ZOOGNO_GST_${params.financialYear || "ALL"}_${params.taxPeriod || "ALL"}`.replace(/\s+/g, "_"),
    generatedAt: new Date().toISOString(),
    reports,
  };
}

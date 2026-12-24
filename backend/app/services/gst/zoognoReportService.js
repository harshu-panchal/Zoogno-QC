/**
 * zoognoReportService.js - GST reports for Zoogno's OWN GSTIN, read from its document register
 * (ZoognoDocument: ZF, ZS, CR, CU and their credit notes). The seller-side reports in
 * gstReportService.js read the GST ledger and the sellers' invoice register; these complement
 * them for what Zoogno itself files.
 *
 *   zoogno_documents_issued  every Zoogno number, cancelled ones included, with a series summary
 *                            (the GSTR-1 "Documents issued" view, Table 13)
 *   section_9_5              restaurant supplies Zoogno pays GST on under Section 9(5), line by
 *                            line, with a summary by restaurant registration, place of supply
 *                            and rate (the shape GSTR-1 Table 15 asks for)
 *   zoogno_commission        commission invoices to sellers: CR (registered, B2B) and CU
 *                            (unregistered, B2C), with a monthly summary
 *   zoogno_hsn_summary       taxable value and tax by SAC and rate, B2B and B2C (GSTR-1 Table 12)
 *
 * The same four views, narrowed to one area so each can be filed and reconciled on its own:
 *   service_fees_hsn_summary / service_fees_documents_issued
 *                            customer service fees (platform, delivery, surge, handling) on ZF and
 *                            ZS invoices; the SAC summary leaves out the food and packaging lines
 *   commission_registered / commission_unregistered
 *                            commission invoices, CR (B2B) and CU (B2C) each on its own
 *   commission_hsn_summary / commission_documents_issued
 *                            the SAC summary and documents issued for CR and CU, shown separately
 *
 * Rules shared by all of them: a credit note counts negative; a cancelled document stays in the
 * register (its number was used) but carries no value or tax. The table mapping is for the CA to
 * confirm before filing.
 *
 * The build*() functions are pure (unit-tested); generate*() load the documents and filter them.
 */
import ZoognoDocument from "../../models/zoognoDocument.js";
import {
  INVOICE_DOC_TYPE,
  INVOICE_STATUS,
  ZOOGNO_LINE_KIND,
  ZOOGNO_SERIES,
} from "../../constants/finance.js";
import { roundCurrency } from "../../utils/money.js";
import { buildZoognoDocumentFilter } from "./zoognoInvoiceService.js";

// ── shared helpers ───────────────────────────────────────────────────────────

const num = (v) => Number(v) || 0;
const amt = (v) => roundCurrency(num(v)).toFixed(2);

function escapeCsv(value) {
  if (value == null) return "";
  const text = String(value).replace(/"/g, '""');
  return /[",\n]/.test(text) ? `"${text}"` : text;
}

function toCsv({ headers, rows }) {
  return [headers, ...rows].map((r) => r.map(escapeCsv).join(",")).join("\n");
}

function fmtDate(d) {
  if (!d) return "";
  const date = d instanceof Date ? d : new Date(d);
  return `${String(date.getDate()).padStart(2, "0")}-${String(date.getMonth() + 1).padStart(2, "0")}-${date.getFullYear()}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** Tax period of a date, e.g. "Dec-2026" (same format as the GST ledger). */
export function taxPeriodOf(d) {
  if (!d) return "";
  const date = d instanceof Date ? d : new Date(d);
  return `${MONTHS[date.getMonth()]}-${date.getFullYear()}`;
}

/** "Aug-2026" -> first and last day of that month. */
function taxPeriodToRange(taxPeriod) {
  const m = /^([A-Za-z]{3})-(\d{4})$/.exec(String(taxPeriod || ""));
  const month = m ? MONTHS.indexOf(m[1]) : -1;
  if (month < 0) return null;
  const year = Number(m[2]);
  return { startDate: new Date(year, month, 1), endDate: new Date(year, month + 1, 0) };
}

export const SERIES_NAME = {
  [ZOOGNO_SERIES.RESTAURANT_ORDER]: "Restaurant orders (Section 9(5))",
  [ZOOGNO_SERIES.ORDER_FEES]: "Order fees",
  [ZOOGNO_SERIES.COMMISSION_REGISTERED]: "Commission - registered sellers",
  [ZOOGNO_SERIES.COMMISSION_UNREGISTERED]: "Commission - unregistered sellers",
};

const TABLE_13_NATURE = {
  [INVOICE_DOC_TYPE.INVOICE]: "Invoices for outward supply",
  [INVOICE_DOC_TYPE.CREDIT_NOTE]: "Credit Note",
  [INVOICE_DOC_TYPE.DEBIT_NOTE]: "Debit Note",
};

/** +1 for an invoice / debit note, -1 for a credit note, 0 for anything cancelled. */
export function documentSign(doc) {
  if (doc.status === INVOICE_STATUS.CANCELLED) return 0;
  return doc.docType === INVOICE_DOC_TYPE.CREDIT_NOTE ? -1 : 1;
}

const TAX_KEYS = ["taxableValue", "cgstAmount", "sgstAmount", "igstAmount", "gstAmount"];
function signed(source, sign, keys = TAX_KEYS) {
  return Object.fromEntries(keys.map((k) => [k, roundCurrency(num(source[k]) * sign)]));
}

function addInto(target, values) {
  for (const [k, v] of Object.entries(values)) target[k] = roundCurrency(num(target[k]) + num(v));
  return target;
}

/**
 * Place of Supply of one line: its own (food at the restaurant's State, fees at the customer's)
 * or, on documents issued before lines carried one, the document's.
 */
export function linePlaceOfSupply(line, doc) {
  const code = line?.placeOfSupplyCode || doc?.placeOfSupplyCode || "";
  const name = line?.placeOfSupplyCode ? line.placeOfSupply || "" : doc?.placeOfSupply || "";
  const interState =
    typeof line?.isInterState === "boolean"
      ? line.isInterState
      : num(line?.igstAmount) > 0 || (num(line?.gstAmount) === 0 && Boolean(doc?.isInterState));
  return { code, name, interState };
}

// ── 1. Documents issued (GSTR-1 Table 13) ────────────────────────────────────

export function buildDocumentsIssued(docs = []) {
  const sorted = [...docs].sort(
    (a, b) =>
      String(a.series).localeCompare(String(b.series)) ||
      String(a.docType).localeCompare(String(b.docType)) ||
      String(a.financialYear).localeCompare(String(b.financialYear)) ||
      num(a.documentSeq) - num(b.documentSeq),
  );
  const register = {
    headers: [
      "Financial_Year", "Series", "Series_Name", "Document_Type", "GSTR1_Table13_Nature", "Document_No",
      "Issue_Date", "Status", "Cancelled_On", "Cancel_Reason", "Recipient_Type", "Recipient_Name",
      "Recipient_GSTIN", "Supply_Type", "Place_Of_Supply", "Place_Of_Supply_Code", "Order_ID", "Seller_Name",
      "Taxable_Value", "CGST", "SGST_UTGST", "IGST", "Total_Tax", "Document_Total",
      "Original_Document_No", "Reason", "Issued_By_Trigger",
    ],
    rows: sorted.map((d) => [
      d.financialYear, d.series, SERIES_NAME[d.series] || d.series, d.docType, TABLE_13_NATURE[d.docType] || d.docType,
      d.documentNo, fmtDate(d.issuedAt), d.status, fmtDate(d.cancelledAt), d.cancelReason || "",
      d.recipientType, d.recipientName || "", d.recipientGstin || "", d.supplyType, d.placeOfSupply || "",
      d.placeOfSupplyCode || "", d.orderRefId || "", d.sellerName || "",
      amt(d.taxableValue), amt(d.cgstAmount), amt(d.sgstAmount), amt(d.igstAmount), amt(d.gstAmount),
      amt(d.grandTotal), d.originalDocumentNo || "", d.reason || "", d.issueTrigger || "",
    ]),
  };

  const groups = new Map();
  for (const d of sorted) {
    const key = `${d.series}|${d.docType}|${d.financialYear}`;
    const g = groups.get(key) || { sample: d, from: d, to: d, total: 0, cancelled: 0 };
    g.total += 1;
    if (d.status === INVOICE_STATUS.CANCELLED) g.cancelled += 1;
    if (num(d.documentSeq) < num(g.from.documentSeq)) g.from = d;
    if (num(d.documentSeq) > num(g.to.documentSeq)) g.to = d;
    groups.set(key, g);
  }
  const summary = {
    headers: [
      "GSTR1_Table13_Nature", "Series", "Series_Name", "Document_Type", "Financial_Year",
      "From_No", "To_No", "Total_Issued", "Cancelled", "Net_Issued", "Gaps_In_Range",
    ],
    rows: [...groups.values()].map((g) => [
      TABLE_13_NATURE[g.sample.docType] || g.sample.docType, g.sample.series, SERIES_NAME[g.sample.series] || g.sample.series,
      g.sample.docType, g.sample.financialYear, g.from.documentNo, g.to.documentNo, g.total, g.cancelled,
      g.total - g.cancelled,
      // Should be 0: numbers are allocated in the same transaction as the document.
      num(g.to.documentSeq) - num(g.from.documentSeq) + 1 - g.total,
    ]),
  };
  return { register, summary };
}

// ── 2. Section 9(5) restaurant supplies (GSTR-1 Table 15 shape) ──────────────

const S95_KINDS = new Set([ZOOGNO_LINE_KIND.FOOD, ZOOGNO_LINE_KIND.PACKAGING]);

export function buildSection95(docs = []) {
  const rows = [];
  const groups = new Map();
  const total = {};
  for (const d of docs) {
    if (d.series !== ZOOGNO_SERIES.RESTAURANT_ORDER) continue;
    const sign = documentSign(d);
    if (sign === 0) continue; // cancelled before delivery: no supply
    const registered = Boolean(d.sellerGstin);
    const period = taxPeriodOf(d.issuedAt);
    for (const l of d.lines || []) {
      if (!S95_KINDS.has(l.kind)) continue;
      const v = signed(l, sign);
      const pos = linePlaceOfSupply(l, d);
      rows.push([
        d.financialYear, period, d.docType, d.documentNo, fmtDate(d.issuedAt), d.originalDocumentNo || "",
        d.orderRefId || "", d.sellerName || "", d.sellerGstin || "", registered ? "Registered" : "Unregistered",
        "B2C", pos.name, pos.code, l.kind === ZOOGNO_LINE_KIND.FOOD ? "Food" : "Packaging",
        l.description || "", l.hsnSac || "", num(l.quantity) * sign, amt(v.taxableValue), num(l.gstRate),
        amt(v.cgstAmount), amt(v.sgstAmount), amt(v.igstAmount), amt(v.gstAmount),
        amt(roundCurrency(num(l.lineTotal) * sign)),
      ]);
      // Registered restaurants are reported per GSTIN; unregistered ones together.
      const key = [period, registered ? "R" : "U", registered ? d.sellerGstin : "", pos.code, num(l.gstRate)].join("|");
      const g = groups.get(key) || {
        period, registered, gstin: registered ? d.sellerGstin : "", name: registered ? d.sellerName || "" : "",
        pos: pos.name, posCode: pos.code, rate: num(l.gstRate), values: {},
      };
      addInto(g.values, v);
      groups.set(key, g);
      addInto(total, v);
    }
  }
  const register = {
    headers: [
      "Financial_Year", "Tax_Period", "Document_Type", "Document_No", "Document_Date", "Original_Document_No",
      "Order_ID", "Restaurant_Name", "Restaurant_GSTIN", "Restaurant_Registration", "Customer_Type",
      "Place_Of_Supply", "Place_Of_Supply_Code", "Line_Type", "Description", "SAC", "Quantity",
      "Taxable_Value", "GST_Rate", "CGST", "SGST_UTGST", "IGST", "Total_Tax", "Line_Total",
    ],
    rows,
  };
  const summaryRows = [...groups.values()]
    .sort((a, b) => a.period.localeCompare(b.period) || Number(b.registered) - Number(a.registered) || a.gstin.localeCompare(b.gstin))
    .map((g) => [
      g.period, g.registered ? "Registered" : "Unregistered", g.gstin, g.name, g.pos, g.posCode, g.rate,
      amt(g.values.taxableValue), amt(g.values.cgstAmount), amt(g.values.sgstAmount), amt(g.values.igstAmount),
      amt(g.values.gstAmount),
    ]);
  summaryRows.push([
    "TOTAL", "", "", "", "", "", "", amt(total.taxableValue), amt(total.cgstAmount), amt(total.sgstAmount),
    amt(total.igstAmount), amt(total.gstAmount),
  ]);
  const summary = {
    headers: [
      "Tax_Period", "Restaurant_Registration", "Restaurant_GSTIN", "Restaurant_Name", "Place_Of_Supply",
      "Place_Of_Supply_Code", "GST_Rate", "Taxable_Value", "CGST", "SGST_UTGST", "IGST", "Total_Tax",
    ],
    rows: summaryRows,
  };
  return { register, summary };
}

// ── 3. Commission invoices (CR / CU) ─────────────────────────────────────────

const COMMISSION_SERIES = [ZOOGNO_SERIES.COMMISSION_REGISTERED, ZOOGNO_SERIES.COMMISSION_UNREGISTERED];

export function buildCommissionReport(docs = []) {
  const rows = [];
  const groups = new Map();
  const total = {};
  for (const d of docs) {
    if (!COMMISSION_SERIES.includes(d.series)) continue;
    const sign = documentSign(d);
    const v = signed(d, sign);
    const line = (d.lines || [])[0] || {};
    const period = taxPeriodOf(d.issuedAt);
    rows.push([
      d.financialYear, period, d.series, d.series === ZOOGNO_SERIES.COMMISSION_REGISTERED ? "B2B" : "B2C",
      d.docType, d.documentNo, fmtDate(d.issuedAt), d.status, d.sellerName || d.recipientName || "",
      d.recipientGstin || "", d.placeOfSupply || "", d.placeOfSupplyCode || "", d.orderRefId || "",
      line.hsnSac || "", num(line.gstRate), amt(v.taxableValue), amt(v.cgstAmount), amt(v.sgstAmount),
      amt(v.igstAmount), amt(v.gstAmount), amt(roundCurrency(num(d.grandTotal) * sign)), d.originalDocumentNo || "",
    ]);
    if (sign === 0) continue;
    const key = `${period}|${d.series}|${num(line.gstRate)}`;
    const g = groups.get(key) || { period, series: d.series, rate: num(line.gstRate), count: 0, values: {} };
    g.count += 1;
    addInto(g.values, v);
    groups.set(key, g);
    addInto(total, v);
  }
  const register = {
    headers: [
      "Financial_Year", "Tax_Period", "Series", "Supply_Type", "Document_Type", "Document_No", "Document_Date",
      "Status", "Seller_Name", "Seller_GSTIN", "Place_Of_Supply", "Place_Of_Supply_Code", "Order_ID", "SAC",
      "GST_Rate", "Taxable_Value", "CGST", "SGST_UTGST", "IGST", "Total_Tax", "Invoice_Total", "Original_Document_No",
    ],
    rows,
  };
  const summaryRows = [...groups.values()]
    .sort((a, b) => a.period.localeCompare(b.period) || a.series.localeCompare(b.series))
    .map((g) => [
      g.period, g.series, g.series === ZOOGNO_SERIES.COMMISSION_REGISTERED ? "B2B (GSTR-1 Table 4A)" : "B2C (GSTR-1 Table 7)",
      g.rate, g.count, amt(g.values.taxableValue), amt(g.values.cgstAmount), amt(g.values.sgstAmount),
      amt(g.values.igstAmount), amt(g.values.gstAmount),
    ]);
  summaryRows.push(["TOTAL", "", "", "", "", amt(total.taxableValue), amt(total.cgstAmount), amt(total.sgstAmount), amt(total.igstAmount), amt(total.gstAmount)]);
  return {
    register,
    summary: {
      headers: ["Tax_Period", "Series", "Reported_As", "GST_Rate", "Documents", "Taxable_Value", "CGST", "SGST_UTGST", "IGST", "Total_Tax"],
      rows: summaryRows,
    },
  };
}

// ── 4. SAC summary (GSTR-1 Table 12) ─────────────────────────────────────────

/** `lineKinds` (optional): only these line kinds, e.g. the customer service fees. */
export function buildHsnSummary(docs = [], { lineKinds = null } = {}) {
  const groups = new Map();
  const total = {};
  for (const d of docs) {
    const sign = documentSign(d);
    if (sign === 0) continue;
    const supplyType = d.supplyType === "B2B" ? "B2B" : "B2C";
    for (const l of d.lines || []) {
      if (lineKinds && !lineKinds.includes(l.kind)) continue;
      const s95 = d.series === ZOOGNO_SERIES.RESTAURANT_ORDER && S95_KINDS.has(l.kind);
      const key = [supplyType, l.hsnSac || "", num(l.gstRate), s95 ? "9(5)" : "OWN"].join("|");
      const g = groups.get(key) || {
        supplyType, sac: l.hsnSac || "", rate: num(l.gstRate), description: l.description || "",
        nature: s95 ? "Section 9(5) restaurant supply" : "Own supply", series: new Set(), lines: 0, values: {},
      };
      g.series.add(d.series);
      g.lines += sign;
      const v = signed(l, sign);
      addInto(g.values, { ...v, lineTotal: roundCurrency(num(l.lineTotal) * sign) });
      groups.set(key, g);
      addInto(total, { ...v, lineTotal: roundCurrency(num(l.lineTotal) * sign) });
    }
  }
  const rows = [...groups.values()]
    .sort((a, b) => a.supplyType.localeCompare(b.supplyType) || a.sac.localeCompare(b.sac) || a.rate - b.rate)
    .map((g) => [
      g.supplyType, g.sac, g.description, g.nature, [...g.series].sort().join(" "), "NA", g.lines,
      g.rate, amt(g.values.lineTotal), amt(g.values.taxableValue), amt(g.values.igstAmount),
      amt(g.values.cgstAmount), amt(g.values.sgstAmount), amt(g.values.gstAmount),
    ]);
  rows.push(["TOTAL", "", "", "", "", "", "", "", amt(total.lineTotal), amt(total.taxableValue), amt(total.igstAmount), amt(total.cgstAmount), amt(total.sgstAmount), amt(total.gstAmount)]);
  return {
    register: {
      headers: [
        "Supply_Type", "SAC", "Description", "Nature", "Series", "UQC", "Lines", "GST_Rate", "Total_Value",
        "Taxable_Value", "IGST", "CGST", "SGST_UTGST", "Total_Tax",
      ],
      rows,
    },
    summary: null,
  };
}

// ── 5. Place of Supply summary (GSTR-1 Tables 4A / 7, inter vs intra-State) ──

/**
 * Every line of Zoogno's documents by tax period, B2B/B2C, Place of Supply, inter- or
 * intra-State and rate: the figures GSTR-1 asks per State. A ZF with food at the restaurant's
 * State and fees at the customer's falls into two rows. Credit notes reduce their period.
 */
export function buildPlaceOfSupplySummary(docs = []) {
  const groups = new Map();
  const total = {};
  const register = [];
  for (const d of docs) {
    const sign = documentSign(d);
    if (sign === 0) continue;
    const supplyType = d.supplyType === "B2B" ? "B2B" : "B2C";
    const period = taxPeriodOf(d.issuedAt);
    for (const l of d.lines || []) {
      const pos = linePlaceOfSupply(l, d);
      const v = signed(l, sign);
      register.push([
        period, d.series, d.docType, d.documentNo, fmtDate(d.issuedAt), d.orderRefId || "", supplyType,
        l.kind, d.supplierStateCode || "", pos.name, pos.code, pos.interState ? "Inter-State" : "Intra-State",
        num(l.gstRate), amt(v.taxableValue), amt(v.igstAmount), amt(v.cgstAmount), amt(v.sgstAmount), amt(v.gstAmount),
      ]);
      const key = [period, supplyType, pos.code, pos.interState ? "I" : "L", num(l.gstRate)].join("|");
      const g = groups.get(key) || {
        period, supplyType, pos: pos.name, posCode: pos.code, inter: pos.interState, rate: num(l.gstRate), lines: 0, values: {},
      };
      g.lines += sign;
      addInto(g.values, v);
      groups.set(key, g);
      addInto(total, v);
    }
  }
  const rows = [...groups.values()]
    .sort((a, b) => a.period.localeCompare(b.period) || a.supplyType.localeCompare(b.supplyType) ||
      a.posCode.localeCompare(b.posCode) || a.rate - b.rate)
    .map((g) => [
      g.period, g.supplyType, g.pos, g.posCode, g.inter ? "Inter-State" : "Intra-State", g.rate, g.lines,
      amt(g.values.taxableValue), amt(g.values.igstAmount), amt(g.values.cgstAmount), amt(g.values.sgstAmount),
      amt(g.values.gstAmount),
    ]);
  rows.push(["TOTAL", "", "", "", "", "", "", amt(total.taxableValue), amt(total.igstAmount), amt(total.cgstAmount), amt(total.sgstAmount), amt(total.gstAmount)]);
  return {
    register: {
      headers: [
        "Tax_Period", "Series", "Document_Type", "Document_No", "Document_Date", "Order_ID", "Supply_Type",
        "Line_Kind", "Supplier_State_Code", "Place_Of_Supply", "Place_Of_Supply_Code", "Inter_Or_Intra",
        "GST_Rate", "Taxable_Value", "IGST", "CGST", "SGST_UTGST", "Total_Tax",
      ],
      rows: register,
    },
    summary: {
      headers: [
        "Tax_Period", "Supply_Type", "Place_Of_Supply", "Place_Of_Supply_Code", "Inter_Or_Intra", "GST_Rate",
        "Lines", "Taxable_Value", "IGST", "CGST", "SGST_UTGST", "Total_Tax",
      ],
      rows,
    },
  };
}

// ── loading, CSV and JSON ────────────────────────────────────────────────────

const CUSTOMER_SERIES = [ZOOGNO_SERIES.RESTAURANT_ORDER, ZOOGNO_SERIES.ORDER_FEES];
export const SERVICE_FEE_LINE_KINDS = [
  ZOOGNO_LINE_KIND.DELIVERY_FEE,
  ZOOGNO_LINE_KIND.SURGE_CHARGE,
  ZOOGNO_LINE_KIND.HANDLING_FEE,
  ZOOGNO_LINE_KIND.PLATFORM_FEE,
];

export const ZOOGNO_REPORTS = {
  zoogno_documents_issued: {
    name: "Zoogno_Documents_Issued",
    build: buildDocumentsIssued,
    summaryTitle: "DOCUMENT SERIES SUMMARY (GSTR-1 Table 13)",
  },
  section_9_5: {
    name: "Section_9_5_Restaurant_Supplies",
    series: [ZOOGNO_SERIES.RESTAURANT_ORDER],
    build: buildSection95,
    summaryTitle: "SUMMARY BY RESTAURANT REGISTRATION, PLACE OF SUPPLY AND RATE (GSTR-1 Table 15 shape)",
  },
  zoogno_commission: {
    name: "Zoogno_Commission_Invoices_CR_CU",
    series: COMMISSION_SERIES,
    build: buildCommissionReport,
    summaryTitle: "MONTHLY SUMMARY BY SERIES",
  },
  zoogno_hsn_summary: {
    name: "Zoogno_SAC_Summary",
    build: (docs) => buildHsnSummary(docs),
  },
  zoogno_place_of_supply: {
    name: "Zoogno_Place_Of_Supply_Summary",
    build: buildPlaceOfSupplySummary,
    summaryTitle: "SUMMARY BY PLACE OF SUPPLY, INTER/INTRA-STATE AND RATE (GSTR-1 Tables 4A / 7)",
  },

  // Customer service fees (platform, delivery, surge, handling) on ZF and ZS invoices.
  service_fees_hsn_summary: {
    name: "Customer_Service_Fees_SAC_Summary",
    series: CUSTOMER_SERIES,
    build: (docs) => buildHsnSummary(docs, { lineKinds: SERVICE_FEE_LINE_KINDS }),
  },
  service_fees_documents_issued: {
    name: "Customer_Service_Fees_Documents_Issued",
    series: CUSTOMER_SERIES,
    build: buildDocumentsIssued,
    summaryTitle: "DOCUMENT SERIES SUMMARY - ZF AND ZS (GSTR-1 Table 13)",
  },

  // Commission to sellers, registered (CR) and unregistered (CU) kept apart.
  commission_registered: {
    name: "Commission_Registered_Sellers_CR",
    series: [ZOOGNO_SERIES.COMMISSION_REGISTERED],
    build: buildCommissionReport,
    summaryTitle: "MONTHLY SUMMARY - REGISTERED SELLERS (B2B)",
  },
  commission_unregistered: {
    name: "Commission_Unregistered_Sellers_CU",
    series: [ZOOGNO_SERIES.COMMISSION_UNREGISTERED],
    build: buildCommissionReport,
    summaryTitle: "MONTHLY SUMMARY - UNREGISTERED SELLERS (B2C)",
  },
  commission_hsn_summary: {
    name: "Commission_SAC_Summary_CR_CU",
    series: COMMISSION_SERIES,
    // B2B rows are the CR invoices, B2C rows the CU invoices.
    build: (docs) => buildHsnSummary(docs),
  },
  commission_documents_issued: {
    name: "Commission_Documents_Issued_CR_CU",
    series: COMMISSION_SERIES,
    build: buildDocumentsIssued,
    summaryTitle: "DOCUMENT SERIES SUMMARY - CR AND CU (GSTR-1 Table 13)",
  },
};

/**
 * Documents for a report. Filters: financialYear, taxPeriod ("Dec-2026"), startDate, endDate,
 * sellerId (a seller's own commission report is scoped by the controller, never the client).
 */
export async function loadZoognoReportDocuments(reportType, params = {}) {
  const report = ZOOGNO_REPORTS[reportType];
  if (!report) return null;
  const range = !params.startDate && !params.endDate ? taxPeriodToRange(params.taxPeriod) : null;
  const filter = buildZoognoDocumentFilter({
    financialYear: params.financialYear,
    startDate: range?.startDate || params.startDate,
    endDate: range?.endDate || params.endDate,
    sellerId: params.sellerId,
    series: report.series ? report.series.join(",") : undefined,
  });
  return ZoognoDocument.find(filter).sort({ series: 1, docType: 1, financialYear: 1, documentSeq: 1 }).lean();
}

export async function generateZoognoReportCsv(reportType, params = {}) {
  const report = ZOOGNO_REPORTS[reportType];
  const docs = await loadZoognoReportDocuments(reportType, params);
  if (!report || !docs) return null;
  const { register, summary } = report.build(docs);
  let csv = toCsv(register);
  if (summary) csv += `\n\n${report.summaryTitle || "SUMMARY"}\n${toCsv(summary)}`;
  return csv;
}

const asObjects = ({ headers, rows }) => rows.map((r) => Object.fromEntries(headers.map((h, i) => [h, r[i]])));

export async function generateZoognoReportJson(reportType, params = {}) {
  const report = ZOOGNO_REPORTS[reportType];
  const docs = await loadZoognoReportDocuments(reportType, params);
  if (!report || !docs) return null;
  const { register, summary } = report.build(docs);
  return {
    reportType,
    filters: {
      financialYear: params.financialYear || null,
      taxPeriod: params.taxPeriod || null,
      startDate: params.startDate || null,
      endDate: params.endDate || null,
    },
    generatedAt: new Date().toISOString(),
    rows: asObjects(register),
    ...(summary ? { summary: asObjects(summary) } : {}),
  };
}

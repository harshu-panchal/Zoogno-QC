import { describe, expect, it } from "@jest/globals";

const {
  buildDocumentsIssued,
  buildSection95,
  buildCommissionReport,
  buildHsnSummary,
  documentSign,
  taxPeriodOf,
} = await import("../app/services/gst/zoognoReportService.js");

// Same-state documents (CGST + SGST); amounts as the document builders store them.
const line = (kind, taxable, rate, extra = {}) => {
  const gst = Math.round(taxable * rate) / 100;
  const half = Math.round((gst / 2) * 100) / 100;
  return {
    kind, description: kind, hsnSac: extra.hsnSac || "", quantity: 1, taxableValue: taxable, gstRate: rate,
    cgstAmount: half, sgstAmount: Math.round((gst - half) * 100) / 100, igstAmount: 0, gstAmount: gst,
    lineTotal: Math.round((taxable + gst) * 100) / 100, ...extra,
  };
};
const doc = (over) => {
  const lines = over.lines || [];
  const sum = (k) => Math.round(lines.reduce((a, l) => a + l[k], 0) * 100) / 100;
  return {
    financialYear: "2026-27", docType: "INVOICE", status: "ISSUED", issuedAt: new Date(2026, 11, 5),
    placeOfSupply: "Odisha", placeOfSupplyCode: "21", supplyType: "B2C",
    taxableValue: sum("taxableValue"), cgstAmount: sum("cgstAmount"), sgstAmount: sum("sgstAmount"),
    igstAmount: 0, gstAmount: sum("gstAmount"), grandTotal: sum("lineTotal"), ...over,
  };
};

const zf1 = doc({
  series: "ZF", documentNo: "ZF/26-27/000001", documentSeq: 1, orderRefId: "ORD-1", sellerName: "Spice Hub",
  sellerGstin: "21ABCDE1234F1ZC",
  lines: [line("FOOD", 200, 5, { hsnSac: "996331" }), line("PACKAGING", 20, 5, { hsnSac: "996331" }), line("DELIVERY_FEE", 30, 18, { hsnSac: "996813" })],
});
const zf2 = doc({
  series: "ZF", documentNo: "ZF/26-27/000002", documentSeq: 2, orderRefId: "ORD-2", sellerName: "Dhaba", sellerGstin: null,
  lines: [line("FOOD", 100, 5, { hsnSac: "996331", quantity: 2, lineItemIndex: 0 })],
});
const zfCancelled = doc({
  series: "ZF", documentNo: "ZF/26-27/000003", documentSeq: 3, status: "CANCELLED", cancelledAt: new Date(2026, 11, 6),
  sellerName: "Dhaba", lines: [line("FOOD", 50, 5, { hsnSac: "996331" })],
});
const zfCredit = doc({
  series: "ZF", docType: "CREDIT_NOTE", documentNo: "ZF/26-27/CN00001", documentSeq: 1, originalDocumentNo: "ZF/26-27/000002",
  sellerName: "Dhaba", sellerGstin: null, issuedAt: new Date(2026, 11, 7),
  lines: [line("FOOD", 50, 5, { hsnSac: "996331", quantity: 1, lineItemIndex: 0 })],
});
const zs = doc({ series: "ZS", documentNo: "ZS/26-27/000001", documentSeq: 1, lines: [line("PLATFORM_FEE", 10, 18, { hsnSac: "998599" })] });
const cr = doc({
  series: "CR", documentNo: "CR/26-27/000001", documentSeq: 1, supplyType: "B2B", recipientGstin: "21ABCDE1234F1ZC",
  sellerName: "Spice Hub", lines: [line("COMMISSION", 40, 18, { hsnSac: "998599" })],
});
const cu = doc({ series: "CU", documentNo: "CU/26-27/000001", documentSeq: 1, sellerName: "Dhaba", lines: [line("COMMISSION", 20, 18, { hsnSac: "998599" })] });

const all = [zf1, zf2, zfCancelled, zfCredit, zs, cr, cu];
const col = (table, name) => table.headers.indexOf(name);

describe("report helpers", () => {
  it("counts credit notes negative and cancelled documents as nothing", () => {
    expect(documentSign(zf1)).toBe(1);
    expect(documentSign(zfCredit)).toBe(-1);
    expect(documentSign(zfCancelled)).toBe(0);
    expect(taxPeriodOf(new Date(2026, 11, 5))).toBe("Dec-2026");
  });
});

describe("Zoogno documents issued (Table 13)", () => {
  it("lists every number, cancelled ones included, with one summary row per series", () => {
    const { register, summary } = buildDocumentsIssued(all);
    expect(register.rows).toHaveLength(7);
    const zfInvoices = summary.rows.find((r) => r[1] === "ZF" && r[3] === "INVOICE");
    expect(zfInvoices.slice(5)).toEqual(["ZF/26-27/000001", "ZF/26-27/000003", 3, 1, 2, 0]);
    expect(summary.rows.find((r) => r[1] === "ZF" && r[3] === "CREDIT_NOTE")[0]).toBe("Credit Note");
  });

  it("reports a gap in a series", () => {
    const { summary } = buildDocumentsIssued([zf1, zfCancelled]); // number 2 missing
    expect(summary.rows[0][col(summary, "Gaps_In_Range")]).toBe(1);
  });
});

describe("Section 9(5) report", () => {
  it("covers only food and packaging on ZF documents, net of credit notes and without cancelled ones", () => {
    const { register, summary } = buildSection95(all);
    // zf1 food + packaging, zf2 food, credit note food; delivery fee and the cancelled invoice excluded
    expect(register.rows).toHaveLength(4);
    expect(register.rows.map((r) => r[col(register, "Line_Type")])).toEqual(["Food", "Packaging", "Food", "Food"]);
    const credit = register.rows[3];
    expect(credit[col(register, "Taxable_Value")]).toBe("-50.00");
    expect(credit[col(register, "Quantity")]).toBe(-1);

    const total = summary.rows.at(-1);
    expect(total[0]).toBe("TOTAL");
    expect(total[col(summary, "Taxable_Value")]).toBe("270.00"); // 200 + 20 + 100 - 50
    expect(total[col(summary, "Total_Tax")]).toBe("13.50");
  });

  it("reports registered restaurants per GSTIN and unregistered ones together", () => {
    const { summary } = buildSection95(all);
    const rows = summary.rows.slice(0, -1);
    expect(rows).toHaveLength(2);
    expect(rows[0].slice(1, 3)).toEqual(["Registered", "21ABCDE1234F1ZC"]);
    expect(rows[0][col(summary, "Taxable_Value")]).toBe("220.00");
    expect(rows[1].slice(1, 3)).toEqual(["Unregistered", ""]);
    expect(rows[1][col(summary, "Taxable_Value")]).toBe("50.00");
  });
});

describe("commission report (CR / CU)", () => {
  it("separates B2B and B2C commission invoices", () => {
    const { register, summary } = buildCommissionReport(all);
    expect(register.rows.map((r) => [r[2], r[3], r[col(register, "Seller_GSTIN")]])).toEqual([
      ["CR", "B2B", "21ABCDE1234F1ZC"],
      ["CU", "B2C", ""],
    ]);
    expect(summary.rows.map((r) => r[2])).toEqual(["B2B (GSTR-1 Table 4A)", "B2C (GSTR-1 Table 7)", ""]);
    expect(summary.rows.at(-1)[col(summary, "Taxable_Value")]).toBe("60.00");
    expect(summary.rows.at(-1)[col(summary, "Total_Tax")]).toBe("10.80");
  });
});

describe("SAC summary (Table 12)", () => {
  it("groups by B2B/B2C, SAC and rate, keeping 9(5) supplies apart", () => {
    const { register } = buildHsnSummary(all);
    const find = (type, sac, nature) =>
      register.rows.find((r) => r[0] === type && r[1] === sac && (!nature || r[3] === nature));
    const s95 = find("B2C", "996331", "Section 9(5) restaurant supply");
    expect(s95[col(register, "Taxable_Value")]).toBe("270.00");
    expect(s95[col(register, "Series")]).toBe("ZF");
    expect(find("B2C", "996813")[col(register, "Taxable_Value")]).toBe("30.00");
    // Platform fee (ZS) and the CU commission share SAC 998599 and rate 18 in B2C.
    expect(find("B2C", "998599")[col(register, "Taxable_Value")]).toBe("30.00");
    expect(find("B2C", "998599")[col(register, "Series")]).toBe("CU ZS");
    expect(find("B2B", "998599")[col(register, "Taxable_Value")]).toBe("40.00");
    expect(register.rows.at(-1)[col(register, "Taxable_Value")]).toBe("370.00");
  });
});

describe("service-fee and commission reports, each on its own", () => {
  it("customer service fees SAC summary keeps only fee lines on ZF and ZS", async () => {
    const { ZOOGNO_REPORTS, SERVICE_FEE_LINE_KINDS } = await import("../app/services/gst/zoognoReportService.js");
    const report = ZOOGNO_REPORTS.service_fees_hsn_summary;
    expect(report.series).toEqual(["ZF", "ZS"]);
    expect(SERVICE_FEE_LINE_KINDS).not.toContain("FOOD");
    const { register } = report.build([zf1, zf2, zfCancelled, zfCredit, zs]);
    const sacs = register.rows.filter((r) => r[0] !== "TOTAL").map((r) => r[col(register, "SAC")]);
    expect(sacs.sort()).toEqual(["996813", "998599"]); // delivery (ZF) + platform (ZS); no food or packaging
    const total = register.rows.find((r) => r[0] === "TOTAL");
    expect(total[col(register, "Taxable_Value")]).toBe("40.00");
    expect(total[col(register, "Total_Tax")]).toBe("7.20");
  });

  it("service fees documents issued covers ZF and ZS numbers only", async () => {
    const { ZOOGNO_REPORTS } = await import("../app/services/gst/zoognoReportService.js");
    const { summary } = ZOOGNO_REPORTS.service_fees_documents_issued.build([zf1, zf2, zfCancelled, zfCredit, zs]);
    expect(new Set(summary.rows.map((r) => r[1]))).toEqual(new Set(["ZF", "ZS"]));
  });

  it("commission reports split registered (CR) and unregistered (CU) sellers", async () => {
    const { ZOOGNO_REPORTS } = await import("../app/services/gst/zoognoReportService.js");
    expect(ZOOGNO_REPORTS.commission_registered.series).toEqual(["CR"]);
    expect(ZOOGNO_REPORTS.commission_unregistered.series).toEqual(["CU"]);
    const reg = ZOOGNO_REPORTS.commission_registered.build([cr]);
    expect(reg.register.rows).toHaveLength(1);
    expect(reg.register.rows[0][col(reg.register, "Seller_GSTIN")]).toBe("21ABCDE1234F1ZC");

    const sac = ZOOGNO_REPORTS.commission_hsn_summary.build([cr, cu]).register;
    const byType = Object.fromEntries(sac.rows.filter((r) => r[0] !== "TOTAL").map((r) => [r[0], r[col(sac, "Taxable_Value")]]));
    expect(byType).toEqual({ B2B: "40.00", B2C: "20.00" });

    const docs = ZOOGNO_REPORTS.commission_documents_issued.build([cr, cu]).summary;
    expect(docs.rows.map((r) => r[1]).sort()).toEqual(["CR", "CU"]);
  });
});

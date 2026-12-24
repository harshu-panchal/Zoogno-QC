import { describe, expect, it } from "@jest/globals";

const {
  formatZoognoDocNo,
  zoognoDocCounterId,
  sellerPrefixCandidates,
  SELLER_DOC_MAX_LENGTH,
} = await import("../app/services/gst/invoiceNumbering.js");
const {
  splitGst,
  isInterStateSupply,
  totalsFromLines,
  buildCustomerDocument,
  buildCommissionDocument,
  buildReturnCreditLines,
} = await import("../app/services/gst/zoognoDocumentLines.js");

const gstConfig = {
  deliveryFeeSac: "996813",
  handlingFeeSac: "998599",
  platformFeeSac: "998599",
  commissionSac: "998599",
};

// A restaurant order priced with GST on top: 2 x Thali at 100, a 10 coupon share on the line,
// packaging 20, delivery 30 and platform fee 10, each with GST added.
const restaurantOrder = () => ({
  _id: "o1",
  items: [{ product: "p1", name: "Thali", quantity: 2, price: 100 }],
  paymentBreakdown: {
    gstPricingMode: "ON_TOP",
    section95: { applicable: true, sac: "996331", gstRate: 5, packagingValue: 20, packagingGstAmount: 1 },
    lineItems: [{ gstTaxableValue: 190, gstAmount: 9.5, gstDiscountShare: 10, gstRate: 5 }],
    serviceFeeGst: {
      deliveryFee: { taxableValue: 30, gstRate: 18, gstAmount: 5.4 },
      platformFee: { taxableValue: 10, gstRate: 18, gstAmount: 1.8 },
      surgeCharge: { taxableValue: 0, gstRate: 18, gstAmount: 0 },
    },
    adminProductCommissionTotal: 40,
    commissionGstRate: 18,
    commissionGstAmount: 7.2,
    sellerTaxProfile: { gstStatus: "UNREGISTERED", gstin: null },
  },
});

describe("Zoogno document numbers", () => {
  it("formats invoices and credit notes within the 16-character limit", () => {
    const inv = formatZoognoDocNo({ series: "ZF", docType: "INVOICE", financialYear: "2026-27", seq: 1 });
    const cn = formatZoognoDocNo({ series: "CU", docType: "CREDIT_NOTE", financialYear: "2026-27", seq: 99999 });
    expect(inv).toBe("ZF/26-27/000001");
    expect(cn).toBe("CU/26-27/CN99999");
    expect(cn.length).toBeLessThanOrEqual(SELLER_DOC_MAX_LENGTH);
  });

  it("refuses an unknown series and a sequence that would overflow the limit", () => {
    expect(() => formatZoognoDocNo({ series: "ZZ", docType: "INVOICE", financialYear: "2026-27", seq: 1 })).toThrow();
    expect(() =>
      formatZoognoDocNo({ series: "ZF", docType: "CREDIT_NOTE", financialYear: "2026-27", seq: 100000 }),
    ).toThrow();
  });

  it("keeps one counter per series, document type and financial year", () => {
    expect(zoognoDocCounterId("CR", "INVOICE", "2026-27")).toBe("ZOOGNO_DOC:CR:INVOICE:2026-27");
    expect(zoognoDocCounterId("CR", "INVOICE", "2026-27")).not.toBe(zoognoDocCounterId("CU", "INVOICE", "2026-27"));
  });

  it("never hands a Zoogno series prefix to a seller", () => {
    for (const name of ["ZF Foods", "Z S Mart", "CR Kitchen", "CU", "Zoo Store"]) {
      const candidates = sellerPrefixCandidates(name);
      for (const reserved of ["ZF", "ZS", "CR", "CU", "ZOO"]) expect(candidates).not.toContain(reserved);
      expect(candidates.length).toBeGreaterThan(0);
    }
  });
});

describe("GST split", () => {
  it("splits a fixed amount into CGST + SGST that add back exactly", () => {
    const t = splitGst(0.05, false);
    expect(t.cgstAmount + t.sgstAmount).toBeCloseTo(0.05, 10);
    expect(t.igstAmount).toBe(0);
  });

  it("uses IGST between different states", () => {
    expect(splitGst(9.5, true)).toEqual({ cgstAmount: 0, sgstAmount: 0, igstAmount: 9.5, gstAmount: 9.5 });
    expect(isInterStateSupply("21", "29")).toBe(true);
    expect(isInterStateSupply("21", "21")).toBe(false);
    expect(isInterStateSupply("", "21")).toBe(false);
  });
});

describe("customer document (ZF / ZS)", () => {
  it("puts food, packaging and fees of a restaurant order on one ZF invoice", () => {
    const doc = buildCustomerDocument(restaurantOrder(), { supplierStateCode: "21", posCode: "21", gstConfig });
    expect(doc.series).toBe("ZF");
    expect(doc.lines.map((l) => l.kind)).toEqual(["FOOD", "PACKAGING", "DELIVERY_FEE", "PLATFORM_FEE"]);

    const food = doc.lines[0];
    expect(food).toMatchObject({ hsnSac: "996331", taxableValue: 190, discountAmount: 10, grossValue: 200, gstAmount: 9.5 });
    expect(doc.lines[2].hsnSac).toBe("996813");

    expect(doc.taxableValue).toBe(250);
    expect(doc.gstAmount).toBe(17.7);
    expect(doc.grandTotal).toBe(267.7);
    expect(doc.cgstAmount + doc.sgstAmount).toBeCloseTo(doc.gstAmount, 10);
  });

  it("gives a goods order a ZS invoice with its fees only", () => {
    const order = restaurantOrder();
    order.paymentBreakdown.section95 = { applicable: false };
    const doc = buildCustomerDocument(order, { supplierStateCode: "21", posCode: "29", gstConfig });
    expect(doc.series).toBe("ZS");
    expect(doc.lines.map((l) => l.kind)).toEqual(["DELIVERY_FEE", "PLATFORM_FEE"]);
    expect(doc.isInterState).toBe(true);
    expect(doc.igstAmount).toBe(7.2);
  });

  it("issues nothing for orders priced before the switch, or a goods order without fees", () => {
    const inclusive = restaurantOrder();
    inclusive.paymentBreakdown.gstPricingMode = "INCLUSIVE";
    expect(buildCustomerDocument(inclusive, { gstConfig })).toBeNull();

    const noFees = restaurantOrder();
    noFees.paymentBreakdown.section95 = { applicable: false };
    noFees.paymentBreakdown.serviceFeeGst = {};
    expect(buildCustomerDocument(noFees, { gstConfig })).toBeNull();
  });
});

describe("commission document (CR / CU)", () => {
  it("uses CU for an unregistered seller, with the GST deducted from the payout", () => {
    const doc = buildCommissionDocument(restaurantOrder(), { supplierStateCode: "21", posCode: "21", gstConfig });
    expect(doc.series).toBe("CU");
    expect(doc.supplyType).toBe("B2C");
    expect(doc.recipientGstin).toBeNull();
    expect(doc).toMatchObject({ taxableValue: 40, gstAmount: 7.2, grandTotal: 47.2 });
  });

  it("uses CR for a registered seller with a GSTIN", () => {
    const order = restaurantOrder();
    order.paymentBreakdown.sellerTaxProfile = { gstStatus: "REGISTERED", gstin: "21ABCDE1234F1ZC" };
    const doc = buildCommissionDocument(order, { supplierStateCode: "21", posCode: "21", gstConfig });
    expect(doc.series).toBe("CR");
    expect(doc.supplyType).toBe("B2B");
    expect(doc.recipientGstin).toBe("21ABCDE1234F1ZC");
  });

  it("treats a registered seller without a GSTIN as unregistered", () => {
    const order = restaurantOrder();
    order.paymentBreakdown.sellerTaxProfile = { gstStatus: "REGISTERED", gstin: "" };
    expect(buildCommissionDocument(order, { gstConfig }).series).toBe("CU");
  });

  it("issues nothing without commission", () => {
    const order = restaurantOrder();
    order.paymentBreakdown.adminProductCommissionTotal = 0;
    expect(buildCommissionDocument(order, { gstConfig })).toBeNull();
  });
});

describe("ZF credit note for a return", () => {
  it("credits the returned share of the food line", () => {
    const order = restaurantOrder();
    const original = buildCustomerDocument(order, { supplierStateCode: "21", posCode: "21", gstConfig });
    const lines = buildReturnCreditLines(original, order, [{ itemIndex: 0, quantity: 1 }]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ kind: "FOOD", quantity: 1, taxableValue: 95, gstAmount: 4.75, lineTotal: 99.75 });
    expect(totalsFromLines(lines).grandTotal).toBe(99.75);
  });

  it("never credits more than was ordered, and ignores unknown lines", () => {
    const order = restaurantOrder();
    const original = buildCustomerDocument(order, { supplierStateCode: "21", posCode: "21", gstConfig });
    const lines = buildReturnCreditLines(original, order, [
      { itemIndex: 0, quantity: 5 },
      { itemIndex: 3, quantity: 1 },
    ]);
    expect(lines).toHaveLength(1);
    expect(lines[0].taxableValue).toBe(190);
    expect(lines[0].gstAmount).toBe(9.5);
  });
});

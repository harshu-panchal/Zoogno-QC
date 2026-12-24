import { describe, expect, it, jest } from "@jest/globals";

// The bill builder is pure; keep the order-query module (cache, sockets) out of the test.
jest.unstable_mockModule("../app/services/orderQueryService.js", () => ({
  getOrderWithAccess: async () => {
    throw new Error("not used in these tests");
  },
}));

const { amountInWords, integerToIndianWords } = await import("../app/utils/amountInWords.js");
const { buildBill, BILL_UNAVAILABLE } = await import("../app/services/gst/billService.js");
const { buildCustomerDocument } = await import("../app/services/gst/zoognoDocumentLines.js");

describe("amount in words (Indian numbering)", () => {
  it("uses thousand, lakh and crore", () => {
    expect(integerToIndianWords(0)).toBe("Zero");
    expect(integerToIndianWords(105)).toBe("One Hundred Five");
    expect(integerToIndianWords(123405)).toBe("One Lakh Twenty Three Thousand Four Hundred Five");
    expect(integerToIndianWords(25000000)).toBe("Two Crore Fifty Lakh");
    expect(integerToIndianWords(1000000000)).toBe("One Hundred Crore");
  });

  it("adds paise only when there are some", () => {
    expect(amountInWords(267.7)).toBe("Rupees Two Hundred Sixty Seven and Seventy Paise Only");
    expect(amountInWords(500)).toBe("Rupees Five Hundred Only");
    expect(amountInWords(0.05)).toBe("Rupees Zero and Five Paise Only");
  });
});

const gstConfig = {
  zoognoLegalName: "Zoogno Technologies Pvt Ltd",
  zoognoGstin: "21AAAAA0000A1Z5",
  deliveryFeeSac: "996813",
  platformFeeSac: "998599",
};
const settings = { appName: "Zoogno", logoUrl: "https://x/logo.png", address: "Plot 1, Bhubaneswar", pinCode: "751001" };
const seller = { shopName: "Spice Hub", address: "Main Road", city: "Bhubaneswar", state: "Odisha", pincode: "751002", fssaiNumber: "12345678901234" };

const restaurantOrder = () => ({
  _id: "o1",
  orderId: "ORD-1",
  createdAt: new Date("2026-12-01T10:00:00Z"),
  workflowStatus: "DELIVERED",
  paymentMode: "ONLINE",
  paymentStatus: "PAID",
  address: { name: "Asha", address: "12 Lane", city: "Bhubaneswar", state: "Odisha", phone: "9000000000" },
  items: [{ product: "p1", name: "Thali", quantity: 2, price: 100 }],
  paymentBreakdown: {
    gstPricingMode: "ON_TOP",
    section95: { applicable: true, sac: "996331", gstRate: 5, packagingValue: 20, packagingGstAmount: 1 },
    lineItems: [{ gstTaxableValue: 190, gstAmount: 9.5, gstDiscountShare: 10, gstRate: 5 }],
    serviceFeeGst: {
      deliveryFee: { taxableValue: 30, gstRate: 18, gstAmount: 5.4 },
      platformFee: { taxableValue: 10, gstRate: 18, gstAmount: 1.8 },
    },
    tipTotal: 20,
    grandTotal: 287.7,
    sellerTaxProfile: { gstStatus: "UNREGISTERED", gstin: null },
  },
});

const zfDocument = (order) => ({
  ...buildCustomerDocument(order, { supplierStateCode: "21", posCode: "21", gstConfig }),
  documentNo: "ZF/26-27/000001",
  issuedAt: new Date("2026-12-01T10:20:00Z"),
  status: "ISSUED",
  supplierLegalName: gstConfig.zoognoLegalName,
  supplierGstin: gstConfig.zoognoGstin,
  placeOfSupply: "Odisha",
  placeOfSupplyCode: "21",
});

describe("order bill", () => {
  it("is one ZF tax invoice for a restaurant order, adding up to what was paid", () => {
    const order = restaurantOrder();
    const bill = buildBill({ order, seller, settings, gstConfig, zoognoDoc: zfDocument(order) });

    expect(bill.available).toBe(true);
    expect(bill.type).toBe("RESTAURANT");
    expect(bill.invoice.documentNo).toBe("ZF/26-27/000001");
    expect(bill.sections).toHaveLength(1);
    expect(bill.zoogno).toMatchObject({ legalName: gstConfig.zoognoLegalName, gstin: gstConfig.zoognoGstin, address: "Plot 1, Bhubaneswar, 751001" });
    expect(bill.merchant).toMatchObject({ name: "Spice Hub", fssai: "12345678901234", gstin: "" });
    expect(bill.placeOfSupply).toBe("Odisha (21)");
    expect(bill.payment).toEqual({ mode: "Online", status: "Paid" });

    const row = (label) => bill.summary.find((r) => r.label === label)?.amount;
    expect(row("Item total")).toBe(200);
    expect(row("Discount")).toBe(-10);
    expect(row("Packaging charges")).toBe(20);
    expect(row("Delivery charges")).toBe(30);
    expect(row("Platform fee")).toBe(10);
    expect(row("CGST") + row("SGST")).toBeCloseTo(17.7, 10);
    expect(row("Tip for delivery partner")).toBe(20);
    expect(row("Round off")).toBeUndefined();

    const summed = bill.summary.reduce((a, r) => a + r.amount, 0);
    expect(summed).toBeCloseTo(bill.grandTotal, 10);
    expect(bill.grandTotal).toBe(287.7);
    expect(bill.amountInWords).toBe("Rupees Two Hundred Eighty Seven and Seventy Paise Only");
    expect(bill.footnotes[0]).toMatch(/Section 9\(5\)/);
  });

  it("shows the restaurant GSTIN only when it was verified when the order was placed", () => {
    const order = restaurantOrder();
    order.paymentBreakdown.sellerTaxProfile = { gstStatus: "REGISTERED", gstin: "21ABCDE1234F1ZC" };
    const bill = buildBill({ order, seller, settings, gstConfig, zoognoDoc: zfDocument(order) });
    expect(bill.merchant.gstin).toBe("21ABCDE1234F1ZC");
  });

  it("puts the seller's goods invoice and the ZS fee invoice on one bill for a goods order", () => {
    const order = restaurantOrder();
    order.paymentBreakdown.section95 = { applicable: false };
    order.paymentBreakdown.tipTotal = 0;
    order.paymentBreakdown.grandTotal = 160.2; // goods 113 + fees 47.2
    const zs = { ...zfDocument(order), documentNo: "ZS/26-27/000001" };
    const sellerInvoice = {
      documentKind: "BILL_OF_SUPPLY",
      sellerDocNo: "SPH/26-27/000001",
      zoognoRefNo: "ZOO/INV/2026-27/000001",
      sellerName: "Spice Hub",
      sellerGstin: "",
      issuedAt: new Date(),
      status: "ISSUED",
      taxableValue: 113,
      gstAmount: 0,
      grandTotal: 113,
      lines: [{ productName: "Rice 1kg", hsnSac: "1006", quantity: 1, unitPrice: 113, taxableValue: 113, gstRate: 5, lineTotal: 113 }],
    };
    const bill = buildBill({ order, seller, settings, gstConfig, zoognoDoc: zs, sellerInvoice });

    expect(bill.type).toBe("GOODS");
    expect(bill.sections.map((s) => s.role)).toEqual(["SELLER", "ZOOGNO"]);
    expect(bill.invoice.documentNo).toBe("ZS/26-27/000001");
    // A bill of supply carries no HSN or GST.
    expect(bill.sections[0].showTax).toBe(false);
    expect(bill.sections[0].lines[0]).toMatchObject({ hsnSac: "", gstRate: 0, gst: 0 });
    expect(bill.grandTotal).toBe(160.2);
    expect(bill.summary.find((r) => r.label === "Round off")).toBeUndefined();
    expect(bill.footnotes.join(" ")).toMatch(/not registered under GST/);
  });

  it("is unavailable for orders priced before GST was added at checkout, or before issue", () => {
    const legacy = restaurantOrder();
    legacy.paymentBreakdown.gstPricingMode = "INCLUSIVE";
    expect(buildBill({ order: legacy })).toEqual({ available: false, reason: BILL_UNAVAILABLE.LEGACY_ORDER });

    const pending = restaurantOrder();
    pending.workflowStatus = "SELLER_ACCEPTED";
    expect(buildBill({ order: pending }).reason).toBe(BILL_UNAVAILABLE.NOT_YET_ISSUED);

    const cancelled = restaurantOrder();
    cancelled.workflowStatus = "CANCELLED";
    expect(buildBill({ order: cancelled }).reason).toBe(BILL_UNAVAILABLE.CANCELLED);
  });

  it("shows a difference from the amount charged instead of hiding it", () => {
    const order = restaurantOrder();
    order.paymentBreakdown.grandTotal = 287.71;
    const bill = buildBill({ order, seller, settings, gstConfig, zoognoDoc: zfDocument(order) });
    expect(bill.summary.find((r) => r.label === "Round off").amount).toBe(0.01);
    expect(bill.grandTotal).toBe(287.71);
  });
});

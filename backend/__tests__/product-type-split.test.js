import { describe, expect, it, jest } from "@jest/globals";

jest.unstable_mockModule("../app/models/category.js", () => ({
  default: {
    find: () => ({
      select: () => ({
        lean: async () => [
          { _id: "sub-1", name: "Meals", isCommissionActive: true, adminCommissionType: "percentage", adminCommissionValue: 20 },
        ],
        session() {
          return this;
        },
      }),
    }),
  },
}));

const { generateOrderPaymentBreakdown } = await import("../app/services/finance/pricingService.js");
const { finalizeBreakdownTotals } = await import("../app/utils/gstOnTop.js");
const pt = await import("../app/utils/productType.js");
const { buildCustomerDocument } = await import("../app/services/gst/zoognoDocumentLines.js");
const { buildBill } = await import("../app/services/gst/billService.js");
const { computeProportionalDiscountRefund } = await import("../app/services/bestOfferService.js");

const restaurant = {
  gstStatus: "REGISTERED",
  gstin: "21ABCDE1234F1ZC",
  businessType: "RESTAURANT",
  ecoTaxMechanism: "SECTION_9_5",
};

const mixedItems = [
  { productId: "p1", productName: "Thali", quantity: 2, price: 100, sellerId: "s1", subcategoryId: "sub-1", productGstRate: 5, productType: "FOOD" },
  { productId: "p2", productName: "Rice 1kg", quantity: 1, price: 105, sellerId: "s1", subcategoryId: "sub-1", productGstRate: 5, hsnCode: "1006", productType: "GOODS" },
];

const price = (items, extra = {}) =>
  generateOrderPaymentBreakdown({
    preHydratedItems: items,
    distanceKm: 0,
    deliverySettings: { gstConfig: { gstOnTopEnabled: true }, globalPlatformFeeType: "fixed", globalPlatformFeeValue: 10 },
    commissionBase: "original",
    sellerTaxProfile: restaurant,
    ...extra,
  });

describe("product type helpers", () => {
  it("reads the type from the product, else from the seller", () => {
    expect(pt.normalizeProductType("food")).toBe("FOOD");
    expect(pt.normalizeProductType("Grocery / Other Products")).toBe("GOODS");
    expect(pt.normalizeProductType("")).toBeNull();
    expect(pt.productTypeOf({ productType: "GOODS" }, restaurant)).toBe("GOODS");
    expect(pt.productTypeOf({}, restaurant)).toBe("FOOD");
    expect(pt.productTypeOf({}, { businessType: "GOODS", ecoTaxMechanism: "SECTION_52_TCS" })).toBe("GOODS");
  });

  it("food lines exist only on GST-on-top orders with a 9(5) supply; untyped lines there are food", () => {
    const bd = { gstPricingMode: "ON_TOP", section95: { applicable: true }, lineItems: [{ productType: "FOOD" }, { productType: "GOODS" }, {}] };
    expect([0, 1, 2].map((i) => pt.isFoodLine(bd, i))).toEqual([true, false, true]);
    expect(pt.isFoodLine({ ...bd, gstPricingMode: "INCLUSIVE" }, 0)).toBe(false);
    expect(pt.isFoodLine({ ...bd, section95: { applicable: false } }, 0)).toBe(false);
    expect(pt.sellerLineIndexes({ items: [{}, {}, {}], paymentBreakdown: bd })).toEqual([1]);
    expect(pt.hasSellerLines({ items: [{}], paymentBreakdown: { ...bd, lineItems: [{ productType: "FOOD" }] } })).toBe(false);
  });

  it("a restaurant's goods are under Section 52", () => {
    expect(pt.goodsTaxProfile(restaurant).ecoTaxMechanism).toBe("SECTION_52_TCS");
    expect(pt.goodsEcoMechanism("SECTION_52_TCS")).toBe("SECTION_52_TCS");
  });
});

const gstConfig = {
  zoognoLegalName: "Zoogno Technologies Pvt Ltd",
  zoognoGstin: "21AAAAA0000A1Z5",
  deliveryFeeSac: "996813",
  handlingFeeSac: "998599",
  platformFeeSac: "998599",
};

const mixedOrder = async () => {
  const bd = await price(mixedItems, { packagingCharge: 20 });
  return {
    _id: "o1",
    orderId: "ORD-1",
    createdAt: new Date("2026-12-07T10:00:00Z"),
    workflowStatus: "DELIVERED",
    paymentMode: "ONLINE",
    paymentStatus: "PAID",
    address: { name: "Asha", address: "12 Lane", city: "Bhubaneswar", state: "Odisha" },
    items: [
      { product: "p1", name: "Thali", quantity: 2, price: 100 },
      { product: "p2", name: "Rice 1kg", quantity: 1, price: 105 },
    ],
    paymentBreakdown: bd,
  };
};

describe("pricing an order with food and groceries from one seller", () => {
  it("adds 5% on the food only; the groceries keep their GST-inclusive price and HSN", async () => {
    const bd = await price(mixedItems, { packagingCharge: 20 });
    expect(bd.lineItems.map((l) => l.productType)).toEqual(["FOOD", "GOODS"]);
    expect(bd.lineItems[0]).toMatchObject({ gstOnTop: true, sacCode: "996331", gstTaxableValue: 200, gstAmount: 10, tcsAmount: 0 });
    expect(bd.lineItems[1].gstOnTop).toBeUndefined();
    expect(bd.lineItems[1]).toMatchObject({ hsnCode: "1006", gstNetValue: 105, gstTaxableValue: 100, gstAmount: 5 });
    // 9(5) covers the food and the packaging, not the rice.
    expect(bd.section95).toMatchObject({ applicable: true, foodValue: 200, packagingValue: 20, taxableValue: 220, gstAmount: 11 });
    expect(bd.taxTotal).toBe(12.8); // 11 + 1.80 platform fee GST; the rice's GST is inside its price
    expect(bd.grandTotal).toBe(347.8); // 200 + 10 + 20 + 1 + 105 + 10 + 1.80
  });

  it("collects TCS on the groceries only, and commission on everything", async () => {
    const bd = await price(mixedItems, { packagingCharge: 20 });
    expect(bd.tcsAmount).toBe(0.5); // on the rice's 100 taxable value
    expect(bd.packagingCommission).toBe(4); // at the food lines' 20%
    expect(bd.adminProductCommissionTotal).toBe(65); // 40 + 21 + 4
    // 160 + 84 + 16, less 11.70 GST on the commission and 0.50 TCS.
    expect(bd.sellerPayoutTotal).toBe(247.8);
  });

  it("an all-grocery order from a restaurant has no 9(5) supply and no packaging", async () => {
    const bd = await price([mixedItems[1]], { packagingCharge: 20 });
    expect(bd.section95.applicable).toBe(false);
    expect(bd.packagingCharge).toBe(0);
    expect(bd.tcsAmount).toBe(0.5);
  });

  it("products saved before the type existed follow the seller, as before", async () => {
    const bd = await price(mixedItems.map(({ productType, ...item }) => item));
    expect(bd.lineItems.map((l) => l.productType)).toEqual(["FOOD", "FOOD"]);
    expect(bd.section95.foodValue).toBe(305);
  });
});

describe("discount on a mixed order", () => {
  it("lowers the food's 9(5) value by the food's share of the discount only", () => {
    const bd = finalizeBreakdownTotals({
      gstPricingMode: "ON_TOP",
      productSubtotal: 300,
      packagingCharge: 0,
      discountTotal: 30,
      platformFeeCharged: 10,
      serviceGstRates: { platformFee: 18 },
      section95: { applicable: true, gstRate: 5, sac: "996331" },
      lineItems: [{ itemSubtotal: 200, productType: "FOOD" }, { itemSubtotal: 100, productType: "GOODS" }],
    });
    expect(bd.section95).toMatchObject({ foodValue: 200, discount: 20, foodTaxableValue: 180, foodGstAmount: 9 });
    expect(bd.lineItems[0].gstTaxableValue).toBe(180);
    expect(bd.lineItems[1].gstTaxableValue).toBeUndefined();
  });
});

describe("Zoogno's ZF invoice on a mixed order", () => {
  it("carries the food, packaging and fees, and leaves the groceries to the seller", async () => {
    const order = await mixedOrder();
    const doc = buildCustomerDocument(order, { supplierStateCode: "21", posCode: "21", gstConfig });
    const kinds = doc.lines.map((l) => l.kind);
    expect(kinds).toEqual(expect.arrayContaining(["FOOD", "PACKAGING", "PLATFORM_FEE"]));
    expect(doc.lines.some((l) => /Rice/.test(l.description || l.productName || ""))).toBe(false);
    const food = doc.lines.filter((l) => l.kind === "FOOD");
    expect(food).toHaveLength(1);
    expect(food[0].taxableValue).toBe(200);
    expect(pt.sellerLineIndexes(order)).toEqual([1]);
  });
});

describe("bill for a mixed order", () => {
  it("shows ZF first, then the seller's invoice for the groceries, adding up to what was paid", async () => {
    const order = await mixedOrder();
    const zf = {
      ...buildCustomerDocument(order, { supplierStateCode: "21", posCode: "21", gstConfig }),
      documentNo: "ZF/26-27/000001",
      issuedAt: new Date("2026-12-07T10:20:00Z"),
      status: "ISSUED",
      supplierLegalName: gstConfig.zoognoLegalName,
      supplierGstin: gstConfig.zoognoGstin,
      placeOfSupply: "Odisha",
      placeOfSupplyCode: "21",
    };
    const sellerInvoice = {
      documentKind: "TAX_INVOICE",
      sellerDocNo: "SPH/26-27/000001",
      zoognoRefNo: "ZOO/INV/2026-27/000001",
      sellerName: "Spice Hub",
      sellerGstin: restaurant.gstin,
      issuedAt: new Date("2026-12-07T10:20:00Z"),
      status: "ISSUED",
      taxableValue: 100,
      gstAmount: 5,
      grandTotal: 105,
      lines: [{ productName: "Rice 1kg", hsnSac: "1006", quantity: 1, unitPrice: 105, taxableValue: 100, gstRate: 5, cgstAmount: 2.5, sgstAmount: 2.5, lineTotal: 105 }],
    };
    const bill = buildBill({ order, seller: { shopName: "Spice Hub" }, gstConfig, zoognoDoc: zf, sellerInvoice });
    expect(bill.type).toBe("MIXED");
    expect(bill.sections.map((s) => s.role)).toEqual(["ZOOGNO", "SELLER"]);
    expect(bill.invoice.documentNo).toBe("ZF/26-27/000001");
    expect(bill.grandTotal).toBeCloseTo(347.8, 2);
    expect(bill.footnotes.join(" ")).toMatch(/Section 9\(5\)/);
    expect(bill.footnotes.join(" ")).toMatch(/invoiced by the seller/);
  });
});

describe("returns on a mixed order", () => {
  it("refunds the added GST of the returned food only", async () => {
    const order = await mixedOrder();
    const rice = computeProportionalDiscountRefund(order, 105, [{ product: "p2", quantity: 1, itemIndex: 1 }]);
    expect(rice.foodGstRefunded).toBe(0);
    expect(rice.customerRefundAmount).toBe(105);

    const oneThali = computeProportionalDiscountRefund(order, 100, [{ product: "p1", quantity: 1, itemIndex: 0 }]);
    expect(oneThali.foodGstRefunded).toBe(5);
    expect(oneThali.customerRefundAmount).toBe(105);

    // Matched by product when the index is not recorded; rejected lines refund nothing.
    const both = computeProportionalDiscountRefund(order, 305, [
      { product: "p1", quantity: 2 },
      { product: "p2", quantity: 1 },
      { product: "p1", quantity: 2, status: "rejected" },
    ]);
    expect(both.foodGstRefunded).toBe(10);
    expect(both.customerRefundAmount).toBe(315);
  });
});

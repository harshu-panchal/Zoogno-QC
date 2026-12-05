import { describe, expect, it, jest } from "@jest/globals";

jest.unstable_mockModule("../app/models/category.js", () => ({
  default: {
    find: () => ({
      select: () => ({
        lean: async () => [
          {
            _id: "sub-1",
            name: "Samosa",
            isCommissionActive: true,
            adminCommissionType: "percentage",
            adminCommissionValue: 20,
          },
        ],
        session() {
          return this;
        },
      }),
    }),
  },
}));

const { generateOrderPaymentBreakdown } = await import("../app/services/finance/pricingService.js");

const price = (extra = {}) =>
  generateOrderPaymentBreakdown({
    preHydratedItems: [
      { productId: "p1", productName: "Alu Samosa", quantity: 2, price: 77, sellerId: "s1", subcategoryId: "sub-1" },
    ],
    distanceKm: 1,
    deliverySettings: {},
    commissionBase: "original",
    ...extra,
  });

describe("seller payout", () => {
  it("deducts 18% GST on the commission", async () => {
    const result = await price();
    expect(result.adminProductCommissionTotal).toBe(30.8);
    expect(result.commissionGstAmount).toBe(5.54);
    expect(result.sellerPayoutTotal).toBe(117.66);
  });

  it("deducts a seller-funded discount as well", async () => {
    const result = await price({
      discountTotal: 20,
      offerDiscount: 20,
      sellerFundedDiscount: 20,
      platformFundedOfferDiscount: 0,
    });
    expect(result.sellerPayoutTotal).toBe(97.66);
  });

  const registered = { gstStatus: "REGISTERED", gstin: "21ABCDE1234F1Z5", ecoTaxMechanism: "SECTION_52_TCS" };
  const taxed = (seller, line = {}, extra = {}) =>
    price({
      preHydratedItems: [
        { productId: "p1", productName: "Namkeen", quantity: 2, price: 105, sellerId: "s1", subcategoryId: "sub-1", productGstRate: 5, hsnCode: "210690", ...line },
      ],
      deliverySettings: { gstConfig: { tcsRate: 1 } },
      sellerTaxProfile: seller,
      ...extra,
    });

  it("withholds 0.5% TCS on the value without GST, even if the config still says 1%", async () => {
    const result = await taxed(registered);
    expect(result.tcsTaxableValue).toBe(200);
    expect(result.tcsRate).toBe(0.5);
    expect(result.tcsAmount).toBe(1);
    // 210 - 42 commission - 7.56 GST on it - 1 TCS
    expect(result.sellerPayoutTotal).toBe(159.44);
    expect(result.lineItems[0].tcsAmount).toBe(1);
  });

  it("takes a seller-funded discount out of the TCS base", async () => {
    const result = await taxed(registered, {}, { discountTotal: 21, offerDiscount: 21, sellerFundedDiscount: 21 });
    expect(result.tcsTaxableValue).toBe(180);
    expect(result.tcsAmount).toBe(0.9);
  });

  it.each([
    ["an unregistered seller", { ...registered, gstStatus: "UNREGISTERED" }, {}, "SELLER_NOT_REGISTERED"],
    ["a composition dealer", { ...registered, gstStatus: "COMPOSITION" }, {}, "SELLER_NOT_REGISTERED"],
    ["a seller without a GSTIN", { ...registered, gstin: "" }, {}, "SELLER_GSTIN_MISSING"],
    ["a restaurant on Section 9(5)", { ...registered, ecoTaxMechanism: "SECTION_9_5" }, {}, "NOT_SECTION_52"],
    ["restaurant service lines", registered, { hsnCode: "996331" }, "RESTAURANT_SERVICE"],
    ["exempt goods", registered, { productGstRate: 0 }, "EXEMPT_SUPPLY"],
  ])("withholds no TCS from %s", async (_label, seller, line, reason) => {
    const result = await taxed(seller, line);
    expect(result.tcsAmount).toBe(0);
    expect(result.tcsExclusionReason).toBe(reason);
  });

  it("does not charge the seller for a platform-funded discount", async () => {
    const result = await price({
      discountTotal: 20,
      offerDiscount: 20,
      sellerFundedDiscount: 0,
      platformFundedOfferDiscount: 20,
    });
    expect(result.sellerPayoutTotal).toBe(117.66);
  });
});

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
const {
  addGst,
  computeSection95,
  computeServiceFeeGst,
  feeAmountIncludingGst,
  finalizeBreakdownTotals,
  gstOnTopSettings,
} = await import("../app/utils/gstOnTop.js");
const { splitInclusive, orderLineSale } = await import("../app/utils/lineGst.js");
const { computeProportionalDiscountRefund } = await import("../app/services/bestOfferService.js");

const restaurant = { gstStatus: "UNREGISTERED", gstin: null, businessType: "RESTAURANT", ecoTaxMechanism: "SECTION_9_5" };
const goodsSeller = { gstStatus: "REGISTERED", gstin: "21ABCDE1234F1ZC", businessType: "GOODS", ecoTaxMechanism: "SECTION_52_TCS" };

const price = ({ gstConfig = { gstOnTopEnabled: true }, seller = restaurant, ...extra } = {}) =>
  generateOrderPaymentBreakdown({
    preHydratedItems: [
      { productId: "p1", productName: "Thali", quantity: 2, price: 100, sellerId: "s1", subcategoryId: "sub-1", productGstRate: 5 },
    ],
    distanceKm: 0,
    deliverySettings: { gstConfig, globalPlatformFeeType: "fixed", globalPlatformFeeValue: 10 },
    commissionBase: "original",
    sellerTaxProfile: seller,
    ...extra,
  });

describe("GST maths", () => {
  it("taxable value + GST always splits back to the same taxable value", () => {
    for (const rate of [5, 12, 18, 28]) {
      for (let paise = 1; paise <= 50000; paise += 97) {
        const taxable = paise / 100;
        const { grossValue, gstAmount } = addGst(taxable, rate);
        expect(splitInclusive(grossValue, rate)).toEqual({ taxableValue: taxable, gstAmount });
      }
    }
  });

  it("restaurant GST: discounts lower the food value, packaging is added, lines add up", () => {
    const s95 = computeSection95({
      lineItems: [{ itemSubtotal: 150 }, { itemSubtotal: 50 }],
      discount: 20,
      packagingCharge: 20,
      gstRate: 5,
    });
    expect(s95.lines.map((l) => [l.gstDiscountShare, l.gstTaxableValue, l.gstAmount, l.gstNetValue])).toEqual([
      [15, 135, 6.75, 141.75],
      [5, 45, 2.25, 47.25],
    ]);
    expect(s95).toMatchObject({
      foodTaxableValue: 180,
      foodGstAmount: 9,
      packagingValue: 20,
      packagingGstAmount: 1,
      taxableValue: 200,
      gstAmount: 10,
      cgstAmount: 5,
      sgstAmount: 5,
      sac: "996331",
    });
  });

  it("a discount larger than the food leaves nothing taxable on the food", () => {
    const s95 = computeSection95({ lineItems: [{ itemSubtotal: 50 }], discount: 80, gstRate: 5 });
    expect(s95).toMatchObject({ discount: 50, foodTaxableValue: 0, gstAmount: 0 });
  });

  it("fee GST uses the rates frozen on the order; surge follows delivery", () => {
    const gst = computeServiceFeeGst({
      deliveryFeeCharged: 30,
      surgeChargeCharged: 10,
      handlingFeeCharged: 5,
      platformFeeCharged: 10,
      serviceGstRates: { deliveryFee: 18, handlingFee: 18, platformFee: 12 },
    });
    expect(gst.deliveryFee.gstAmount).toBe(5.4);
    expect(gst.surgeCharge).toMatchObject({ gstRate: 18, gstAmount: 1.8 });
    expect(gst.platformFee.gstAmount).toBe(1.2);
    expect(gst.total).toBe(9.3);
  });

  it("switch and cut-over date", () => {
    const now = new Date("2026-12-10T00:00:00Z");
    expect(gstOnTopSettings({}, now).enabled).toBe(false);
    expect(gstOnTopSettings({ gstOnTopEnabled: true }, now).enabled).toBe(true);
    expect(gstOnTopSettings({ gstOnTopEnabled: true, gstOnTopFrom: "2027-01-01" }, now).enabled).toBe(false);
    expect(gstOnTopSettings({ gstOnTopEnabled: true, gstOnTopFrom: "2026-12-01" }, now).enabled).toBe(true);
  });
});

describe("restaurant order with GST on top", () => {
  it("adds 5% on food and packaging and 18% on fees to the bill", async () => {
    const bd = await price({
      packagingCharge: 20,
      discountTotal: 20,
      offerDiscount: 20,
      sellerFundedDiscount: 20,
      platformFundedOfferDiscount: 0,
    });
    expect(bd.gstPricingMode).toBe("ON_TOP");
    expect(bd.packagingCharge).toBe(20);
    expect(bd.section95).toMatchObject({ applicable: true, taxableValue: 200, gstAmount: 10 });
    expect(bd.serviceFeeGst.platformFee.gstAmount).toBe(1.8);

    const fees = bd.deliveryFeeCharged + bd.handlingFeeCharged + bd.platformFeeCharged;
    const feeGst = bd.serviceFeeGst.total;
    expect(bd.taxTotal).toBeCloseTo(10 + feeGst, 2);
    expect(bd.grandTotal).toBeCloseTo(200 + 20 + fees - 20 + 10 + feeGst, 2);
  });

  it("packaging goes to the restaurant, less commission at the order's rate; GST is not payout", async () => {
    const bd = await price({ packagingCharge: 20 });
    // 20% commission on 200 of food, so 20% (4) of the 20 packaging.
    expect(bd.packagingCommission).toBe(4);
    expect(bd.adminProductCommissionTotal).toBe(44);
    expect(bd.commissionGstAmount).toBe(7.92);
    // 160 for the food + 16 for the packaging - 7.92 GST on commission. No TCS on 9(5).
    expect(bd.sellerPayoutTotal).toBe(168.08);
    expect(bd.tcsAmount).toBe(0);
  });

  it("each food line records its taxable value and the GST added to it", async () => {
    const bd = await price();
    expect(bd.lineItems[0]).toMatchObject({ gstOnTop: true, gstRate: 5, gstTaxableValue: 200, gstAmount: 10, gstNetValue: 210 });
    // Code that backs GST out of the line (invoices, GST ledger) gets the same numbers.
    const order = { items: [{ price: 100, quantity: 2 }], paymentBreakdown: bd };
    const sale = orderLineSale(order, 0);
    expect(splitInclusive(sale.netValue, sale.gstRate)).toEqual({ taxableValue: 200, gstAmount: 10 });
  });

  it("goods sellers pay no food GST, but fee GST is still added", async () => {
    const bd = await price({ seller: goodsSeller, packagingCharge: 20 });
    expect(bd.section95.applicable).toBe(false);
    expect(bd.packagingCharge).toBe(0);
    expect(bd.taxTotal).toBe(bd.serviceFeeGst.total);
    // Goods prices stay GST-inclusive: the product's 5% is inside the price.
    expect(bd.lineItems[0]).toMatchObject({ gstNetValue: 200, gstTaxableValue: 190.48, gstAmount: 9.52 });
  });

  it("is off by default: GST-inclusive pricing exactly as before, no packaging", async () => {
    const bd = await price({ gstConfig: {}, packagingCharge: 20 });
    expect(bd).toMatchObject({ gstPricingMode: "INCLUSIVE", packagingCharge: 0, taxTotal: 0 });
    expect(bd.section95.applicable).toBe(false);
    expect(bd.serviceFeeGst).toBeUndefined();
    expect(bd.grandTotal).toBe(200 + bd.deliveryFeeCharged + bd.handlingFeeCharged + bd.platformFeeCharged);
  });
});

describe("totals after checkout adjustments", () => {
  const base = () => ({
    gstPricingMode: "ON_TOP",
    productSubtotal: 200,
    packagingCharge: 0,
    discountTotal: 0,
    deliveryFeeCharged: 30,
    platformFeeCharged: 10,
    serviceGstRates: { deliveryFee: 18, platformFee: 18, handlingFee: 18 },
    section95: { applicable: true, gstRate: 5, sac: "996331" },
    lineItems: [{ itemSubtotal: 200 }],
    riderPayoutBase: 25,
    adminProductCommissionTotal: 40,
  });

  it("free delivery removes the delivery fee and its GST", () => {
    const bd = finalizeBreakdownTotals(base());
    expect(bd.grandTotal).toBe(257.2); // 200 food + 10 GST + 30 delivery + 5.40 + 10 platform + 1.80
    bd.deliveryFeeCharged = 0;
    finalizeBreakdownTotals(bd);
    expect(bd.taxTotal).toBe(11.8);
    expect(bd.grandTotal).toBe(221.8);
  });

  it("a changed discount recomputes the food GST", () => {
    const bd = finalizeBreakdownTotals({ ...base(), discountTotal: 40 });
    expect(bd.section95.gstAmount).toBe(8);
    expect(bd.lineItems[0].gstTaxableValue).toBe(160);
  });

  it("the tip is added to the bill but is not a platform cost", () => {
    const bd = finalizeBreakdownTotals({ ...base(), tipTotal: 20, riderPayoutTotal: 45 });
    expect(bd.platformLogisticsMargin).toBe(30 + 10 - 25);
    expect(bd.grandTotal).toBe(277.2); // 257.20 as above + 20 tip
  });

  it("fees are reported with their added GST on GST-on-top orders only", () => {
    const bd = finalizeBreakdownTotals(base());
    expect(feeAmountIncludingGst(bd, "deliveryFee")).toBe(35.4);
    expect(feeAmountIncludingGst({ deliveryFeeCharged: 30 }, "deliveryFee")).toBe(30);
  });
});

describe("partial return refund", () => {
  it("refunds the food GST with the returned food", () => {
    const order = {
      paymentBreakdown: {
        gstPricingMode: "ON_TOP",
        productSubtotal: 200,
        discountTotal: 0,
        section95: { applicable: true, foodGstAmount: 10 },
      },
    };
    const refund = computeProportionalDiscountRefund(order, 100);
    expect(refund.foodGstRefunded).toBe(5);
    expect(refund.customerRefundAmount).toBe(105);
  });

  it("GST-inclusive orders refund as before", () => {
    const refund = computeProportionalDiscountRefund({ paymentBreakdown: { productSubtotal: 200 } }, 100);
    expect(refund).toMatchObject({ foodGstRefunded: 0, customerRefundAmount: 100 });
  });
});

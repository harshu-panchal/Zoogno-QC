import { describe, expect, test } from "@jest/globals";
import { computeSellerLineGst, orderLineSale, splitInclusive } from "../app/utils/lineGst.js";
import { computeInclusiveTaxBreakdown } from "../app/services/gst/gstConfigService.js";
import { computeCommissionGstAmount } from "../app/utils/commissionGst.js";

const registered = { gstStatus: "REGISTERED", gstin: "21ABCDE1234F1Z5" };

describe("GST is backed out of the price, never added on top", () => {
  test("taxable value plus GST is exactly the amount paid", () => {
    expect(splitInclusive(105, 5)).toEqual({ taxableValue: 100, gstAmount: 5 });
    for (const [value, rate] of [[99.99, 18], [1, 5], [123.45, 12], [7, 28]]) {
      const { taxableValue, gstAmount } = splitInclusive(value, rate);
      expect(Math.round((taxableValue + gstAmount) * 100)).toBe(Math.round(value * 100));
    }
  });

  test("intra-state splits into CGST + SGST and inter-state is all IGST", () => {
    const intra = computeInclusiveTaxBreakdown({ supplierStateCode: "21", posCode: "21", grossValue: 100, gstRate: 18 });
    expect(intra).toMatchObject({ taxableValue: 84.75, cgstAmount: 7.63, sgstAmount: 7.62, igstAmount: 0, invoiceTotal: 100 });
    const inter = computeInclusiveTaxBreakdown({ supplierStateCode: "21", posCode: "19", grossValue: 100, gstRate: 18 });
    expect(inter).toMatchObject({ igstAmount: 15.25, cgstAmount: 0, sgstAmount: 0, invoiceTotal: 100 });
  });
});

describe("rates frozen on the order", () => {
  const lineItems = [{ itemSubtotal: 200, gstRate: 18 }, { itemSubtotal: 105, gstRate: 5 }];

  test("each product keeps its own rate, after the seller's discount", () => {
    const [a, b] = computeSellerLineGst({ lineItems, seller: registered, sellerFundedDiscount: 30.5 });
    expect(a.gstDiscountShare + b.gstDiscountShare).toBeCloseTo(30.5, 2);
    expect(a).toMatchObject({ gstRate: 18, gstNetValue: 180, gstTaxableValue: 152.54, gstAmount: 27.46 });
    expect(b).toMatchObject({ gstRate: 5, gstNetValue: 94.5, gstTaxableValue: 90, gstAmount: 4.5 });
  });

  test("an unregistered seller's sale carries no GST, unless Zoogno pays it under 9(5)", () => {
    const unregistered = { gstStatus: "UNREGISTERED" };
    const [plain] = computeSellerLineGst({ lineItems, seller: unregistered });
    expect(plain).toMatchObject({ gstApplicable: false, gstAmount: 0, gstTaxableValue: 200 });
    const [operator] = computeSellerLineGst({ lineItems, seller: { ...unregistered, ecoTaxMechanism: "SECTION_9_5" } });
    expect(operator).toMatchObject({ gstApplicable: true, gstAmount: 30.51 });
  });

  test("a partial return takes the matching share of the frozen line", () => {
    const order = {
      items: [{ price: 100, quantity: 2, gstRate: 18 }],
      paymentBreakdown: { lineItems: [{ gstRate: 18, gstNetValue: 180, gstDiscountShare: 20 }] },
    };
    expect(orderLineSale(order, 0, 1)).toEqual({ quantity: 1, grossValue: 100, discount: 10, netValue: 90, gstRate: 18 });
  });

  test("orders priced before rates were saved are not given one", () => {
    expect(orderLineSale({ items: [{ price: 50, quantity: 2 }] }, 0)).toMatchObject({ netValue: 100, gstRate: 0 });
  });

  test("commission GST follows the configured rate, 18% by default", () => {
    expect(computeCommissionGstAmount(100)).toBe(18);
    expect(computeCommissionGstAmount(100, 12)).toBe(12);
  });
});

import { beforeEach, describe, expect, jest, test } from "@jest/globals";

const ledger = [];
let order;

const chain = (value) => ({
  select() { return this; },
  sort() { return this; },
  lean: async () => value,
});

jest.unstable_mockModule("../app/models/gstTransaction.js", () => ({
  default: {
    countDocuments: async () => 0,
    insertMany: async (docs) => { ledger.push(...docs); },
    find: () => ({
      ...chain(ledger),
      distinct: async () => [...new Set(ledger.map((row) => row.orderId))],
    }),
  },
}));
jest.unstable_mockModule("../app/models/seller.js", () => ({
  default: {
    findById: () => chain({ shopName: "Veg Mart", gstin: "21ABCDE1234F1ZC", gstStatus: "REGISTERED", gstVerification: { status: "VERIFIED" }, stateCode: "21" }),
  },
}));
jest.unstable_mockModule("../app/models/customer.js", () => ({ default: { findById: () => chain({ name: "Asha" }) } }));
jest.unstable_mockModule("../app/models/order.js", () => ({ default: { find: () => chain([order]) } }));
jest.unstable_mockModule("../app/services/gst/invoiceService.js", () => ({
  issueInvoiceForOrder: async () => ({ invoice: null }),
  issueCreditNoteForOrder: async () => ({ note: null }),
  buildInvoiceFilter: () => ({}),
}));
const actualConfig = await import("../app/services/gst/gstConfigService.js");
jest.unstable_mockModule("../app/services/gst/gstConfigService.js", () => ({
  ...actualConfig,
  getGstConfig: async () => ({
    zoognoStateCode: "21", zoognoGstin: "21ZOOGN1234F1Z5", fyStartMonth: 4,
    platformFeeGstRate: 18, deliveryFeeGstRate: 18, handlingFeeGstRate: 18, commissionGstRate: 18,
    defaultEcoTaxMechanism: "SECTION_52_TCS",
  }),
  nextGstTxnId: async () => "GST-1",
  nextInvoiceNumber: async () => "ZOO-1",
}));

const { createGstTransactionsForOrder } = await import("../app/services/gst/gstTransactionService.js");
const { getGstRateSummaryRows, getMoneyBreakdownRows } = await import("../app/services/gst/gstReportService.js");
const { computeSellerLineGst } = await import("../app/utils/lineGst.js");

beforeEach(async () => {
  ledger.length = 0;
  const lineGst = computeSellerLineGst({
    lineItems: [{ itemSubtotal: 118, gstRate: 18 }, { itemSubtotal: 105, gstRate: 5 }],
    seller: { gstStatus: "REGISTERED" },
  });
  order = {
    _id: "o1", orderId: "ORD-1", seller: "s1", customer: "c1", address: { state: "Odisha" },
    items: [
      { name: "Soap", price: 118, quantity: 1, gstRate: 18, hsnCode: "3401" },
      { name: "Atta", price: 105, quantity: 1, gstRate: 5, hsnCode: "1101" },
    ],
    paymentBreakdown: {
      lineItems: lineGst, productSubtotal: 223, platformFeeCharged: 11.8, deliveryFeeCharged: 23.6,
      serviceGstRates: { platformFee: 18, deliveryFee: 18 }, tipTotal: 10, discountTotal: 8,
      sellerFundedDiscount: 0, platformFundedDiscount: 8, grandTotal: 260.4,
      adminProductCommissionTotal: 20, commissionGstAmount: 3.6, commissionGstRate: 18,
      sellerPayoutTotal: 198.4, tcsAmount: 1, riderPayoutTotal: 30,
    },
  };
  await createGstTransactionsForOrder(order);
});

describe("GST ledger and money breakdown", () => {
  test("each product is reported at its own rate and totals what the customer paid", () => {
    const sales = ledger.filter((row) => row.txnType === "SELLER_PRODUCT_SALE");
    expect(sales.map((row) => [row.gstRate, row.taxableValue, row.gstAmount, row.invoiceTotal])).toEqual([
      [18, 100, 18, 118],
      [5, 100, 5, 105],
    ]);
  });

  test("fees contain their GST; commission GST is on top, as deducted from the payout", () => {
    const fees = ledger.filter((row) => row.txnType === "ZOOGNO_SERVICE_SALE");
    expect(fees.map((row) => [row.taxableValue, row.gstAmount, row.invoiceTotal])).toEqual([[10, 1.8, 11.8], [20, 3.6, 23.6]]);
    const commission = ledger.find((row) => row.txnType === "ZOOGNO_SELLER_COMMISSION");
    expect(commission).toMatchObject({ taxableValue: 20, gstAmount: 3.6, invoiceTotal: 23.6 });
  });

  test("the order breakdown reconciles to the amount the customer paid", async () => {
    const [row] = await getMoneyBreakdownRows({});
    expect(row).toMatchObject({
      orderId: "ORD-1", productValue: 223, productTaxable: 200, productCgst: 11.5, productSgst: 11.5,
      feesValue: 35.4, feesTaxable: 30, feesGst: 5.4, tip: 10, platformDiscount: 8,
      otherCharges: 0, customerPaid: 260.4, commissionGst: 3.6, sellerPayout: 198.4, basis: "CURRENT",
    });
    expect(row.rateWise).toBe("18%: taxable 100 + GST 18; 5%: taxable 100 + GST 5");
  });

  test("the rate summary keeps each rate and supply separate", async () => {
    const rows = await getGstRateSummaryRows({});
    expect(rows.map((r) => [r.supply, r.gstRate, r.taxableValue, r.gstTotal])).toEqual([
      ["Product sales", 18, 100, 18],
      ["Product sales", 5, 100, 5],
      ["Zoogno fees", 18, 30, 5.4],
      ["Zoogno commission", 18, 20, 3.6],
    ]);
  });
});

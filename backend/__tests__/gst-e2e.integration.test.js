/**
 * End-to-end GST flow against a REAL MongoDB (replica set: invoice numbering uses transactions).
 * Nothing in the GST code is mocked: orders are priced by the pricing service, invoices are
 * issued at "dispatch", the ledger is written at "delivery", returns, cancellations, the bill
 * and the reports all run as they would in production.
 *
 * Skipped unless GST_E2E_MONGO_URI is set. The database named below is DROPPED at the start:
 * never point this at a real database.
 *
 *   GST_E2E_MONGO_URI="mongodb://127.0.0.1:27999/?replicaSet=rs0" \
 *     node --experimental-vm-modules node_modules/jest/bin/jest.js __tests__/gst-e2e.integration.test.js
 */
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";

const URI = process.env.GST_E2E_MONGO_URI;
const DB_NAME = "zoogno_gst_e2e_test";
const run = URI ? describe : describe.skip;

process.env.CACHE_ENABLED = "false"; // no Redis in the test environment

const mongoose = (await import("mongoose")).default;
const Order = (await import("../app/models/order.js")).default;
const Seller = (await import("../app/models/seller.js")).default;
const Customer = (await import("../app/models/customer.js")).default;
const Category = (await import("../app/models/category.js")).default;
const Setting = (await import("../app/models/setting.js")).default;
const Invoice = (await import("../app/models/invoice.js")).default;
const GstTransaction = (await import("../app/models/gstTransaction.js")).default;
const ZoognoDocument = (await import("../app/models/zoognoDocument.js")).default;
const { generateOrderPaymentBreakdown } = await import("../app/services/finance/pricingService.js");
const { getGstConfig } = await import("../app/services/gst/gstConfigService.js");
const { taxProfileForSeller, gstinCheckDigit } = await import("../app/utils/sellerGst.js");
const { issueInvoiceForOrder, cancelInvoiceForOrder, ensureInvoiceIndexes } = await import("../app/services/gst/invoiceService.js");
const { createGstTransactionsForOrder, createCreditNoteForReturn } = await import("../app/services/gst/gstTransactionService.js");
const { getBillForOrder } = await import("../app/services/gst/billService.js");
const { generateZoognoReportCsv, generateZoognoReportJson } = await import("../app/services/gst/zoognoReportService.js");
const { generateCaPackage } = await import("../app/services/gst/gstReportService.js");
const { financialYearIST } = await import("../app/services/gst/invoiceNumbering.js");
const { computeProportionalDiscountRefund } = await import("../app/services/bestOfferService.js");

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const sum = (arr, f) => r2(arr.reduce((a, x) => a + (Number(f(x)) || 0), 0));
const gstin = (state, pan) => {
  const first14 = `${state}${pan}1Z`;
  return `${first14}${gstinCheckDigit(first14)}`;
};

const FY = financialYearIST(new Date());
const SHORT_FY = `${FY.slice(2, 4)}-${FY.slice(5)}`;

const ids = {};
let seq = 0;

const ODISHA_ADDRESS = { name: "Asha Rout", address: "12 Lane", city: "Bhubaneswar", state: "Odisha", phone: "9000000001" };

async function placeOrder(seller, { items, tip = 0, onTop = true, workflowStatus = "SELLER_ACCEPTED", address = ODISHA_ADDRESS } = {}) {
  const gstConfig = { ...(await getGstConfig({ bypassCache: true })), gstOnTopEnabled: onTop };
  const breakdown = await generateOrderPaymentBreakdown({
    preHydratedItems: items.map((it) => ({
      productId: String(it.product), productName: it.name, quantity: it.quantity, price: it.price,
      sellerId: String(seller._id), subcategoryId: String(ids.category), productGstRate: it.gstRate,
      productType: it.productType,
    })),
    distanceKm: 2,
    deliverySettings: {
      gstConfig, deliveryPricingMode: "fixed_price", fixedDeliveryFee: 30,
      globalPlatformFeeType: "fixed", globalPlatformFeeValue: 10,
    },
    commissionBase: "original",
    sellerTaxProfile: taxProfileForSeller(seller),
    packagingCharge: onTop && seller.businessType === "RESTAURANT" ? seller.packagingCharge : 0,
    tipTotal: tip,
  });
  seq += 1;
  const order = await Order.create({
    orderId: `ORD-E2E-${String(seq).padStart(4, "0")}`,
    customer: ids.customer,
    seller: seller._id,
    items: items.map((it) => ({ product: it.product, name: it.name, quantity: it.quantity, price: it.price, hsnCode: it.hsn })),
    address,
    paymentMode: "ONLINE",
    paymentStatus: "PAID",
    payment: { method: "online", status: "completed" },
    status: "confirmed",
    workflowStatus,
    paymentBreakdown: breakdown,
    pricing: { subtotal: breakdown.productSubtotal, total: breakdown.grandTotal, tip },
  });
  return Order.findById(order._id).lean();
}

async function deliver(order) {
  await Order.updateOne({ _id: order._id }, { $set: { workflowStatus: "DELIVERED", status: "delivered", deliveredAt: new Date() } });
  const delivered = await Order.findById(order._id).lean();
  await createGstTransactionsForOrder(delivered);
  return delivered;
}

const thali = () => ({ product: new mongoose.Types.ObjectId(), name: "Veg Thali", quantity: 2, price: 100, gstRate: 5, hsn: "996331" });
const lassi = () => ({ product: new mongoose.Types.ObjectId(), name: "Lassi", quantity: 1, price: 60, gstRate: 5, hsn: "996331" });
const rice = () => ({ product: new mongoose.Types.ObjectId(), name: "Basmati Rice 1kg", quantity: 1, price: 210, gstRate: 5, hsn: "1006" });

run("GST end to end (real database)", () => {
  const sellers = {};

  beforeAll(async () => {
    await mongoose.connect(URI, { dbName: DB_NAME, serverSelectionTimeoutMS: 5000 });
    await mongoose.connection.db.dropDatabase();
    await Promise.all([Order, Invoice, ZoognoDocument, GstTransaction].map((m) => m.init()));
    await ensureInvoiceIndexes();

    await Setting.create({
      appName: "Zoogno",
      address: "Plot 7, Patia, Bhubaneswar",
      pinCode: "751024",
      fssaiLicense: "10019022000111",
      gstConfig: {
        zoognoGstin: gstin("21", "AAACZ1234M"),
        zoognoLegalName: "Zoogno Technologies Private Limited",
        zoognoStateCode: "21",
        zoognoState: "Odisha",
        gstOnTopEnabled: true,
        restaurantGstRate: 5,
        restaurantSac: "996331",
      },
    });

    ids.category = new mongoose.Types.ObjectId();
    await Category.collection.insertOne({
      _id: ids.category, name: "Meals", isCommissionActive: true, adminCommissionType: "percentage", adminCommissionValue: 20,
    });
    ids.customer = new mongoose.Types.ObjectId();
    ids.otherCustomer = new mongoose.Types.ObjectId();
    await Customer.collection.insertMany([
      { _id: ids.customer, name: "Asha Rout", phone: "9000000001" },
      { _id: ids.otherCustomer, name: "Someone Else", phone: "9000000002" },
    ]);

    const base = (n, extra) => ({
      _id: new mongoose.Types.ObjectId(), name: `Owner ${n}`, email: `s${n}@e2e.test`, phone: `98000000${n}`,
      password: "x", isActive: true, isVerified: true, address: "Main Road", city: "Bhubaneswar", state: "Odisha",
      pincode: "751001", ...extra,
    });
    const verified = (g) => ({ gstStatus: "REGISTERED", gstin: g, gstVerification: { status: "VERIFIED", gstin: g } });
    sellers.dhaba = base(10, {
      shopName: "Dhaba Express", businessType: "RESTAURANT", ecoTaxMechanism: "SECTION_9_5", gstStatus: "UNREGISTERED",
      stateCode: "21", fssaiNumber: "12345678901234", packagingCharge: 20,
    });
    sellers.spice = base(11, {
      shopName: "Spice Hub", businessType: "RESTAURANT", ecoTaxMechanism: "SECTION_9_5", stateCode: "21",
      fssaiNumber: "22345678901234", packagingCharge: 15, ...verified(gstin("21", "ABCDE1234F")),
    });
    sellers.pending = base(12, {
      // Declared registered but NOT verified: billed as unregistered.
      shopName: "Pending Kitchen", businessType: "RESTAURANT", ecoTaxMechanism: "SECTION_9_5", stateCode: "21",
      packagingCharge: 0, gstStatus: "REGISTERED", gstin: gstin("21", "PQRST6789K"), gstVerification: { status: "PENDING" },
    });
    sellers.mart = base(13, {
      shopName: "Mumbai Mart", businessType: "GOODS", ecoTaxMechanism: "SECTION_52_TCS", stateCode: "27", state: "Maharashtra",
      ...verified(gstin("27", "LMNOP4321Q")),
    });
    sellers.kirana = base(14, {
      shopName: "Kirana Corner", businessType: "GOODS", ecoTaxMechanism: "SECTION_52_TCS", gstStatus: "UNREGISTERED", stateCode: "21",
    });
    await Seller.collection.insertMany(Object.values(sellers));
  }, 60000);

  afterAll(async () => {
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.db.dropDatabase();
      await mongoose.disconnect();
    }
  });

  const state = {};

  it("restaurant order: one ZF invoice at dispatch, no seller invoice, adds up to what was charged", async () => {
    const order = await placeOrder(sellers.dhaba, { items: [thali(), lassi()], tip: 10 });
    const bd = order.paymentBreakdown;
    expect(bd.gstPricingMode).toBe("ON_TOP");
    expect(bd.section95.applicable).toBe(true);

    const issued = await issueInvoiceForOrder(order, { trigger: "DISPATCH" });
    expect(issued.skipped).toBe("ZOOGNO_ISSUES_UNDER_SECTION_9_5");
    const zf = issued.zoognoDocument;
    expect(zf.documentNo).toBe(`ZF/${SHORT_FY}/000001`);
    expect(zf.lines.map((l) => l.kind)).toEqual(["FOOD", "FOOD", "PACKAGING", "DELIVERY_FEE", "PLATFORM_FEE"]);
    expect(await Invoice.countDocuments({ orderMongoId: order._id })).toBe(0);
    // The ZF invoice plus the tip is exactly what the customer paid.
    expect(r2(zf.grandTotal + bd.tipTotal)).toBe(r2(bd.grandTotal));
    // Food and packaging at 5% (9(5)), fees at 18%.
    expect(sum(zf.lines.filter((l) => l.kind === "FOOD" || l.kind === "PACKAGING"), (l) => l.gstAmount)).toBe(r2(bd.section95.gstAmount));
    expect(sum(zf.lines.filter((l) => l.kind.endsWith("_FEE")), (l) => l.gstAmount)).toBe(r2(bd.serviceFeeGst.total));

    // Re-dispatch (retry) returns the same document.
    const again = await issueInvoiceForOrder(order, { trigger: "DISPATCH" });
    expect(String(again.zoognoDocument._id)).toBe(String(zf._id));
    state.dhabaOrder = order;
    state.dhabaZf = zf;
  });

  it("delivery: ledger rows carry the ZF number and amounts; commission goes on a CU invoice", async () => {
    const order = await deliver(state.dhabaOrder);
    const rows = await GstTransaction.find({ orderId: order._id }).lean();
    const sales = rows.filter((r) => r.txnType === "SELLER_PRODUCT_SALE");
    const services = rows.filter((r) => r.txnType === "ZOOGNO_SERVICE_SALE");
    const commission = rows.filter((r) => r.txnType === "ZOOGNO_SELLER_COMMISSION");

    expect(sales).toHaveLength(3); // two items + packaging
    expect(new Set(sales.map((r) => r.section))).toEqual(new Set(["SECTION_9_5"]));
    expect(new Set([...sales, ...services].map((r) => r.zoognoInvoiceNo))).toEqual(new Set([state.dhabaZf.documentNo]));
    expect(sum(sales, (r) => r.gstAmount)).toBe(r2(order.paymentBreakdown.section95.gstAmount));
    expect(sum(services, (r) => r.gstAmount)).toBe(r2(order.paymentBreakdown.serviceFeeGst.total));

    expect(commission).toHaveLength(1);
    expect(commission[0].zoognoInvoiceNo).toBe(`CU/${SHORT_FY}/000001`);
    expect(commission[0].zoognoInvoiceSeries).toBe("CU");
    expect(r2(commission[0].gstAmount)).toBe(r2(order.paymentBreakdown.commissionGstAmount));
    const cu = await ZoognoDocument.findOne({ orderMongoId: order._id, series: "CU" }).lean();
    expect(cu.recipientGstin || null).toBeNull();
    expect(cu.supplyType).toBe("B2C");

    // Delivery settlement re-run is idempotent.
    await createGstTransactionsForOrder(order);
    expect(await GstTransaction.countDocuments({ orderId: order._id })).toBe(rows.length);
    expect(await ZoognoDocument.countDocuments({ orderMongoId: order._id })).toBe(2);
    state.dhabaOrder = order;
  });

  it("bill: customer, seller and admin get it; others do not; it adds up", async () => {
    const order = state.dhabaOrder;
    const bill = await getBillForOrder(order.orderId, { userId: String(ids.customer), role: "customer" });
    expect(bill.available).toBe(true);
    expect(bill.invoice.documentNo).toBe(state.dhabaZf.documentNo);
    expect(bill.merchant).toMatchObject({ name: "Dhaba Express", fssai: "12345678901234", gstin: "" });
    expect(bill.zoogno.legalName).toBe("Zoogno Technologies Private Limited");
    expect(bill.grandTotal).toBe(r2(order.paymentBreakdown.grandTotal));
    expect(sum(bill.summary, (r) => r.amount)).toBe(bill.grandTotal);
    expect(bill.summary.find((r) => r.label === "Round off")).toBeUndefined();

    await expect(getBillForOrder(order.orderId, { userId: String(sellers.dhaba._id), role: "seller" })).resolves.toMatchObject({ available: true });
    await expect(getBillForOrder(order.orderId, { userId: "x", role: "admin" })).resolves.toMatchObject({ available: true });
    await expect(getBillForOrder(order.orderId, { userId: String(ids.otherCustomer), role: "customer" })).rejects.toMatchObject({ statusCode: 403 });
    await expect(getBillForOrder(order.orderId, { userId: String(sellers.spice._id), role: "seller" })).rejects.toMatchObject({ statusCode: 403 });
    await expect(getBillForOrder(order.orderId, { userId: "rider", role: "delivery" })).rejects.toMatchObject({ statusCode: 403 });
  });

  it("return: a ZF credit note for the returned item, mirrored in the ledger, once", async () => {
    const order = state.dhabaOrder;
    const item = order.items[0]; // 2 x Veg Thali, return one
    await Order.updateOne(
      { _id: order._id },
      { $set: { returnItems: [{ product: item.product, name: item.name, quantity: 1, price: item.price, itemIndex: 0, status: "approved" }] } },
    );
    const withReturn = await Order.findById(order._id).lean();
    const { note } = await createCreditNoteForReturn(withReturn, 100);
    expect(note.documentNo).toBe(`ZF/${SHORT_FY}/CN00001`);
    expect(note.originalDocumentNo).toBe(state.dhabaZf.documentNo);
    const foodLine = state.dhabaZf.lines.find((l) => l.lineItemIndex === 0);
    expect(r2(note.taxableValue)).toBe(r2(foodLine.taxableValue / 2));

    const cnRows = await GstTransaction.find({ orderId: order._id, txnType: "CREDIT_NOTE" }).lean();
    expect(cnRows).toHaveLength(1);
    expect(cnRows[0].creditNoteNo).toBe(note.documentNo);
    expect(cnRows[0].section).toBe("SECTION_9_5");
    expect(r2(cnRows[0].gstAmount)).toBe(r2(note.gstAmount));

    await createCreditNoteForReturn(withReturn, 100); // retry
    expect(await GstTransaction.countDocuments({ orderId: order._id, txnType: "CREDIT_NOTE" })).toBe(1);
    expect(await ZoognoDocument.countDocuments({ orderMongoId: order._id, docType: "CREDIT_NOTE" })).toBe(1);
  });

  it("registered (verified) restaurant: GSTIN on the bill, commission on a CR invoice", async () => {
    const order = await placeOrder(sellers.spice, { items: [thali()] });
    await issueInvoiceForOrder(order, { trigger: "DISPATCH" });
    const delivered = await deliver(order);
    const cr = await ZoognoDocument.findOne({ orderMongoId: order._id, series: { $in: ["CR", "CU"] } }).lean();
    expect(cr.series).toBe("CR");
    expect(cr.documentNo).toBe(`CR/${SHORT_FY}/000001`);
    expect(cr.recipientGstin).toBe(sellers.spice.gstin);
    expect(cr.supplyType).toBe("B2B");
    const bill = await getBillForOrder(delivered.orderId, { userId: String(ids.customer), role: "customer" });
    expect(bill.merchant.gstin).toBe(sellers.spice.gstin);
  });

  it("unverified registration is billed as unregistered (CU, no GSTIN)", async () => {
    const order = await placeOrder(sellers.pending, { items: [lassi()] });
    expect(order.paymentBreakdown.sellerTaxProfile.gstStatus).toBe("UNREGISTERED");
    await issueInvoiceForOrder(order, { trigger: "DISPATCH" });
    await deliver(order);
    const doc = await ZoognoDocument.findOne({ orderMongoId: order._id, series: { $in: ["CR", "CU"] } }).lean();
    expect(doc.series).toBe("CU");
    const bill = await getBillForOrder(order.orderId, { userId: String(ids.customer), role: "customer" });
    expect(bill.merchant.gstin).toBe("");
  });

  it("goods order, registered seller in another state: seller tax invoice + ZS with IGST, one bill", async () => {
    const order = await placeOrder(sellers.mart, { items: [rice()] });
    expect(order.paymentBreakdown.section95?.applicable).toBeFalsy();
    await issueInvoiceForOrder(order, { trigger: "DISPATCH" });
    const invoice = await Invoice.findOne({ orderMongoId: order._id }).lean();
    const zs = await ZoognoDocument.findOne({ orderMongoId: order._id, series: "ZS" }).lean();
    expect(invoice.documentKind).toBe("TAX_INVOICE");
    expect(zs.documentNo).toBe(`ZS/${SHORT_FY}/000001`);
    expect(zs.isInterState).toBe(true); // Zoogno in 21, supply at the seller's location (27)
    expect(zs.igstAmount).toBeGreaterThan(0);
    expect(zs.cgstAmount + zs.sgstAmount).toBe(0);

    const bill = await getBillForOrder(order.orderId, { userId: String(ids.customer), role: "customer" });
    expect(bill.type).toBe("GOODS");
    expect(bill.sections.map((s) => s.role)).toEqual(["SELLER", "ZOOGNO"]);
    expect(bill.grandTotal).toBe(r2(order.paymentBreakdown.grandTotal));
    expect(sum(bill.summary, (r) => r.amount)).toBe(bill.grandTotal);
    expect(bill.summary.find((r) => r.label === "Other charges")).toBeUndefined();

    const delivered = await deliver(order);
    const services = await GstTransaction.find({ orderId: delivered._id, txnType: "ZOOGNO_SERVICE_SALE" }).lean();
    expect(new Set(services.map((r) => r.zoognoInvoiceNo))).toEqual(new Set([zs.documentNo]));
    const sales = await GstTransaction.find({ orderId: delivered._id, txnType: "SELLER_PRODUCT_SALE" }).lean();
    expect(sales[0].supplierInvoiceNo).toBe(invoice.sellerDocNo);
  });

  it("goods order, unregistered seller: bill of supply without tax + ZS", async () => {
    const order = await placeOrder(sellers.kirana, { items: [rice()] });
    await issueInvoiceForOrder(order, { trigger: "DISPATCH" });
    const bill = await getBillForOrder(order.orderId, { userId: String(ids.customer), role: "customer" });
    const goods = bill.sections.find((s) => s.role === "SELLER");
    expect(goods.documentKind).toBe("BILL_OF_SUPPLY");
    expect(goods.showTax).toBe(false);
    expect(goods.lines.every((l) => l.gst === 0 && l.hsnSac === "")).toBe(true);
    expect(sum(bill.summary, (r) => r.amount)).toBe(bill.grandTotal);
  });

  it("cancelled after dispatch: ZF cancelled, number kept, no ledger rows", async () => {
    const order = await placeOrder(sellers.dhaba, { items: [lassi()] });
    const { zoognoDocument } = await issueInvoiceForOrder(order, { trigger: "DISPATCH" });
    await Order.updateOne({ _id: order._id }, { $set: { workflowStatus: "CANCELLED", status: "cancelled" } });
    await cancelInvoiceForOrder(order._id, { reason: "Customer cancelled", cancelledBy: "test" });
    const doc = await ZoognoDocument.findById(zoognoDocument._id).lean();
    expect(doc.status).toBe("CANCELLED");
    expect(doc.documentNo).toBe(zoognoDocument.documentNo);
    expect(await GstTransaction.countDocuments({ orderId: order._id })).toBe(0);
    state.cancelledNo = doc.documentNo;
  });

  it("returned to the restaurant undelivered (RTO): ZF cancelled, so 9(5) never counts it", async () => {
    const order = await placeOrder(sellers.spice, { items: [thali()] });
    const { zoognoDocument } = await issueInvoiceForOrder(order, { trigger: "DISPATCH" });
    await Order.updateOne({ _id: order._id }, { $set: { workflowStatus: "RTO", status: "rto", isRto: true } });
    await cancelInvoiceForOrder(await Order.findById(order._id).lean(), { reason: "Doorstep rejection", cancelledBy: "system" });
    expect((await ZoognoDocument.findById(zoognoDocument._id).lean()).status).toBe("CANCELLED");
  });

  it("printing before pickup: customers wait, the seller can issue the bill early (MANUAL)", async () => {
    const order = await placeOrder(sellers.dhaba, { items: [thali()] });
    const forCustomer = await getBillForOrder(order.orderId, { userId: String(ids.customer), role: "customer", issue: true });
    expect(forCustomer).toMatchObject({ available: false, reason: "NOT_YET_ISSUED" });
    expect(forCustomer.canIssue).toBeFalsy();
    expect(await ZoognoDocument.countDocuments({ orderMongoId: order._id })).toBe(0);

    const ask = await getBillForOrder(order.orderId, { userId: String(sellers.dhaba._id), role: "seller" });
    expect(ask).toMatchObject({ available: false, canIssue: true });
    const printed = await getBillForOrder(order.orderId, { userId: String(sellers.dhaba._id), role: "seller", issue: true });
    expect(printed.available).toBe(true);
    const doc = await ZoognoDocument.findOne({ orderMongoId: order._id }).lean();
    expect(doc.issueTrigger).toBe("MANUAL");
    // Pickup later reuses it.
    const atPickup = await issueInvoiceForOrder(order, { trigger: "DISPATCH" });
    expect(String(atPickup.zoognoDocument._id)).toBe(String(doc._id));
  });

  it("orders priced before the switch keep the old invoices and get no Zoogno documents", async () => {
    const order = await placeOrder(sellers.dhaba, { items: [thali()], onTop: false });
    expect(order.paymentBreakdown.gstPricingMode).toBe("INCLUSIVE");
    await issueInvoiceForOrder(order, { trigger: "DISPATCH" });
    expect(await ZoognoDocument.countDocuments({ orderMongoId: order._id })).toBe(0);
    const bill = await getBillForOrder(order.orderId, { userId: String(ids.customer), role: "customer" });
    expect(bill).toEqual({ available: false, reason: "LEGACY_ORDER" });
    const delivered = await deliver(order);
    const commission = await GstTransaction.findOne({ orderId: delivered._id, txnType: "ZOOGNO_SELLER_COMMISSION" }).lean();
    if (commission) expect(commission.zoognoInvoiceSeries).not.toMatch(/^(CR|CU)$/);
  });

  it("numbering under parallel requests: one document per order, no gaps, no duplicates", async () => {
    const orders = [];
    for (let i = 0; i < 12; i += 1) orders.push(await placeOrder(sellers.spice, { items: [lassi()] }));
    // Each order dispatched twice at the same time (e.g. a retry racing the first call).
    await Promise.all(orders.flatMap((o) => [issueInvoiceForOrder(o, { trigger: "DISPATCH" }), issueInvoiceForOrder(o, { trigger: "DISPATCH" })]));
    const docs = await ZoognoDocument.find({ orderMongoId: { $in: orders.map((o) => o._id) } }).lean();
    expect(docs).toHaveLength(12);
    const all = await ZoognoDocument.find({ series: "ZF", docType: "INVOICE", financialYear: FY }).sort({ documentSeq: 1 }).lean();
    expect(all.map((d) => d.documentSeq)).toEqual(all.map((_, i) => i + 1));
    expect(new Set(all.map((d) => d.documentNo)).size).toBe(all.length);
  });

  it("food and groceries on one order: food on ZF, groceries on the seller's invoice, per line", async () => {
    const food = { ...thali(), productType: "FOOD" };
    const groceries = { ...rice(), productType: "GOODS" };
    const order = await placeOrder(sellers.spice, { items: [food, groceries], tip: 10 });
    const bd = order.paymentBreakdown;
    expect(bd.lineItems.map((l) => l.productType)).toEqual(["FOOD", "GOODS"]);
    expect(bd.section95).toMatchObject({ applicable: true, foodValue: 200 });
    expect(bd.lineItems[1].tcsAmount).toBeGreaterThan(0); // groceries: Section 52 TCS
    expect(bd.lineItems[0].tcsAmount).toBe(0);

    const issued = await issueInvoiceForOrder(order, { trigger: "DISPATCH" });
    const zf = await ZoognoDocument.findOne({ orderMongoId: order._id, docType: "INVOICE" }).lean();
    expect(zf.series).toBe("ZF");
    expect(zf.lines.map((l) => l.kind)).toEqual(["FOOD", "PACKAGING", "DELIVERY_FEE", "PLATFORM_FEE"]);
    const invoice = issued.invoice;
    expect(invoice.documentKind).toBe("TAX_INVOICE");
    expect(invoice.lines).toHaveLength(1);
    expect(invoice.lines[0]).toMatchObject({ hsnSac: "1006" });
    expect(r2(invoice.grandTotal)).toBe(210);
    expect(await ZoognoDocument.countDocuments({ orderMongoId: order._id, series: "ZS" })).toBe(0);
    // ZF + the seller's invoice + the tip is exactly what the customer paid.
    expect(r2(zf.grandTotal + invoice.grandTotal + bd.tipTotal)).toBe(r2(bd.grandTotal));

    const bill = await getBillForOrder(order.orderId, { userId: String(ids.customer), role: "customer" });
    expect(bill.type).toBe("MIXED");
    // Both FSSAI licences: Zoogno (settings) and the restaurant (seller profile).
    expect(bill.zoogno.fssai).toBe("10019022000111");
    expect(bill.merchant.fssai).toBe("22345678901234");
    expect(bill.sections.map((s) => s.role)).toEqual(["ZOOGNO", "SELLER"]);
    expect(bill.grandTotal).toBe(r2(bd.grandTotal));
    expect(sum(bill.summary, (r) => r.amount)).toBe(bill.grandTotal);

    const delivered = await deliver(order);
    const sales = await GstTransaction.find({ orderId: delivered._id, txnType: "SELLER_PRODUCT_SALE" }).lean();
    const s95 = sales.filter((r) => r.section === "SECTION_9_5");
    const goods = sales.filter((r) => r.section !== "SECTION_9_5");
    expect(s95).toHaveLength(2); // the food line + packaging
    expect(new Set(s95.map((r) => r.zoognoInvoiceNo))).toEqual(new Set([zf.documentNo]));
    expect(sum(s95, (r) => r.gstAmount)).toBe(r2(bd.section95.gstAmount));
    expect(goods).toHaveLength(1);
    expect(goods[0]).toMatchObject({ section: "SECTION_52_TCS", supplierInvoiceNo: invoice.sellerDocNo });
    expect(goods[0].zoognoInvoiceNo || null).toBeNull();
    const services = await GstTransaction.find({ orderId: delivered._id, txnType: "ZOOGNO_SERVICE_SALE" }).lean();
    expect(new Set(services.map((r) => r.zoognoInvoiceNo))).toEqual(new Set([zf.documentNo]));
    const cr = await ZoognoDocument.findOne({ orderMongoId: order._id, series: "CR" }).lean();
    expect(r2(cr.gstAmount)).toBe(r2(bd.commissionGstAmount));

    // Return one thali and the rice: a ZF credit note and a seller credit note.
    await Order.updateOne({ _id: order._id }, { $set: { returnItems: [
      { product: food.product, name: food.name, quantity: 1, price: 100, itemIndex: 0, status: "approved" },
      { product: groceries.product, name: groceries.name, quantity: 1, price: 210, itemIndex: 1, status: "approved" },
    ] } });
    const withReturn = await Order.findById(order._id).lean();
    const { notes } = await createCreditNoteForReturn(withReturn, 310);
    expect(notes).toHaveLength(2);
    const zfCn = notes.find((n) => n.series === "ZF");
    const sellerCn = notes.find((n) => n.series !== "ZF");
    expect(zfCn.documentNo).toMatch(new RegExp(`^ZF/${SHORT_FY}/CN`));
    expect(r2(zfCn.taxableValue)).toBe(r2(zf.lines[0].taxableValue / 2));
    expect(sellerCn.lines).toHaveLength(1);
    expect(r2(sellerCn.grandTotal)).toBe(210);

    const cnRows = await GstTransaction.find({ orderId: order._id, txnType: "CREDIT_NOTE" }).lean();
    expect(cnRows).toHaveLength(2);
    expect(cnRows.find((r) => r.section === "SECTION_9_5").creditNoteNo).toBe(zfCn.documentNo);
    expect(cnRows.find((r) => r.section !== "SECTION_9_5").creditNoteNo).toBe(sellerCn.sellerDocNo);

    await createCreditNoteForReturn(withReturn, 310); // retry
    expect(await GstTransaction.countDocuments({ orderId: order._id, txnType: "CREDIT_NOTE" })).toBe(2);

    // The customer gets back the GST added on the returned thali (5), not on the rice.
    const refund = computeProportionalDiscountRefund(withReturn, 310, withReturn.returnItems);
    expect(refund.foodGstRefunded).toBe(5);
  });

  it("customer in another State: goods and fees IGST at the delivery State, food CGST+SGST at the restaurant's", async () => {
    // Odisha restaurant (21), customer confirmed Chhattisgarh (22) at checkout.
    const address = {
      name: "Ravi Sahu", address: "Station Road", city: "Mahasamund", state: "Chhattisgarh", stateCode: "22",
      pincode: "493445", stateConfirmed: true, phone: "9000000003",
    };
    const food = { ...thali(), productType: "FOOD" };
    const groceries = { ...rice(), productType: "GOODS" };
    const order = await placeOrder(sellers.spice, { items: [food, groceries], address });
    expect(order.address).toMatchObject({ stateCode: "22", pincode: "493445" });

    const { invoice } = await issueInvoiceForOrder(order, { trigger: "DISPATCH" });
    // The groceries: the seller's invoice, POS = delivery State, IGST.
    expect(invoice).toMatchObject({ placeOfSupplyCode: "22", placeOfSupply: "Chhattisgarh", isInterState: true, customerPincode: "493445" });
    expect(invoice.cgstAmount).toBe(0);
    expect(invoice.igstAmount).toBeGreaterThan(0);

    const zf = await ZoognoDocument.findOne({ orderMongoId: order._id, series: "ZF" }).lean();
    const byKind = Object.fromEntries(zf.lines.map((l) => [l.kind, l]));
    expect(byKind.FOOD).toMatchObject({ placeOfSupplyCode: "21", isInterState: false, igstAmount: 0 });
    expect(byKind.PACKAGING).toMatchObject({ placeOfSupplyCode: "21", isInterState: false, igstAmount: 0 });
    for (const k of ["DELIVERY_FEE", "PLATFORM_FEE"]) {
      expect(byKind[k]).toMatchObject({ placeOfSupplyCode: "22", isInterState: true, cgstAmount: 0, sgstAmount: 0 });
      expect(byKind[k].igstAmount).toBe(byKind[k].gstAmount);
    }
    expect(zf).toMatchObject({ isInterState: true, customerStateCode: "22", placeOfSupplyCode: "22" });

    const bill = await getBillForOrder(order.orderId, { userId: String(ids.customer), role: "customer" });
    expect(bill.placeOfSupply).toBe("Odisha (21): food & packaging; Chhattisgarh (22): charges, goods");
    expect(bill.customer.address).toContain("493445");

    const delivered = await deliver(order);
    const rows = await GstTransaction.find({ orderId: delivered._id }).lean();
    const s95 = rows.filter((r) => r.section === "SECTION_9_5");
    expect(s95.every((r) => r.placeOfSupplyCode === "21" && !r.isInterState && r.igstAmount === 0)).toBe(true);
    const goods = rows.find((r) => r.txnType === "SELLER_PRODUCT_SALE" && r.section !== "SECTION_9_5");
    expect(goods).toMatchObject({ placeOfSupplyCode: "22", isInterState: true, customerStateCode: "22", cgstAmount: 0 });
    expect(r2(goods.igstAmount)).toBe(r2(invoice.igstAmount));
    const services = rows.filter((r) => r.txnType === "ZOOGNO_SERVICE_SALE");
    expect(services.length).toBeGreaterThan(0);
    expect(services.every((r) => r.placeOfSupplyCode === "22" && r.isInterState && r.cgstAmount === 0)).toBe(true);
    const commission = rows.find((r) => r.txnType === "ZOOGNO_SELLER_COMMISSION");
    expect(commission).toMatchObject({ placeOfSupplyCode: "21", isInterState: false });

    // The Place of Supply report shows the Chhattisgarh supplies as inter-State.
    const report = await generateZoognoReportJson("zoogno_place_of_supply", {});
    const cg = report.summary.filter((r) => r.Place_Of_Supply_Code === "22");
    expect(cg.length).toBeGreaterThan(0);
    expect(cg.every((r) => r.Inter_Or_Intra === "Inter-State" && Number(r.CGST) === 0)).toBe(true);
    const od = report.summary.filter((r) => r.Place_Of_Supply_Code === "21");
    expect(od.every((r) => r.Inter_Or_Intra === "Intra-State" && Number(r.IGST) === 0)).toBe(true);
  });

  it("reports tie out with the ledger and the register", async () => {
    // Section 9(5): the report counts every ZF invoice by its INVOICE date (issued at dispatch),
    // the ledger only orders already delivered. So: report = ZF food + packaging lines (issued,
    // net of credit notes); and for delivered orders, ledger = the same lines.
    const s95 = await generateZoognoReportJson("section_9_5", { financialYear: FY });
    const total = s95.summary.find((r) => r.Tax_Period === "TOTAL");
    const zfDocs = await ZoognoDocument.find({ series: "ZF", status: { $ne: "CANCELLED" } }).lean();
    const s95Lines = (docs, k) =>
      r2(docs.reduce((a, d) => a + (d.docType === "CREDIT_NOTE" ? -1 : 1) *
        sum(d.lines.filter((l) => l.kind === "FOOD" || l.kind === "PACKAGING"), (l) => l[k]), 0));
    expect(Number(total.Taxable_Value)).toBe(s95Lines(zfDocs, "taxableValue"));
    expect(Number(total.Total_Tax)).toBe(s95Lines(zfDocs, "gstAmount"));

    const deliveredIds = (await Order.find({ workflowStatus: "DELIVERED" }).select("_id").lean()).map((o) => String(o._id));
    const deliveredZf = zfDocs.filter((d) => deliveredIds.includes(String(d.orderMongoId)));
    const ledger = await GstTransaction.find({ zoognoInvoiceSeries: "ZF", section: "SECTION_9_5", status: "ACTIVE" }).lean();
    const ledgerNet = (k) => r2(sum(ledger.filter((r) => r.txnType === "SELLER_PRODUCT_SALE"), (r) => r[k]) - sum(ledger.filter((r) => r.txnType === "CREDIT_NOTE"), (r) => r[k]));
    expect(ledgerNet("taxableValue")).toBe(s95Lines(deliveredZf, "taxableValue"));
    expect(ledgerNet("gstAmount")).toBe(s95Lines(deliveredZf, "gstAmount"));

    // Commission: report = ledger commission rows of GST-on-top orders.
    const com = await generateZoognoReportJson("zoogno_commission", { financialYear: FY });
    const comRows = await GstTransaction.find({ txnType: "ZOOGNO_SELLER_COMMISSION", zoognoInvoiceSeries: { $in: ["CR", "CU"] } }).lean();
    expect(Number(com.summary.at(-1).Total_Tax)).toBe(sum(comRows, (r) => r.gstAmount));

    // Documents issued: every number once, the cancelled one counted, no gaps.
    const docs = await generateZoognoReportJson("zoogno_documents_issued", { financialYear: FY });
    expect(docs.rows.length).toBe(await ZoognoDocument.countDocuments());
    expect(docs.rows.find((r) => r.Document_No === state.cancelledNo).Status).toBe("CANCELLED");
    for (const s of docs.summary) expect(s.Gaps_In_Range).toBe(0);
    expect(docs.summary.find((s) => s.Series === "ZF" && s.Document_Type === "INVOICE").Cancelled).toBe(2); // cancel + RTO

    // SAC summary total = all issued Zoogno documents, net of credit notes.
    const sac = await generateZoognoReportJson("zoogno_hsn_summary", { financialYear: FY });
    const issued = await ZoognoDocument.find({ status: { $ne: "CANCELLED" } }).lean();
    const net = r2(sum(issued, (d) => (d.docType === "CREDIT_NOTE" ? -1 : 1) * d.taxableValue));
    expect(Number(sac.rows.at(-1).Taxable_Value)).toBe(net);

    // CSV downloads and the CA package include the new reports.
    const csv = await generateZoognoReportCsv("section_9_5", { taxPeriod: s95.rows[0].Tax_Period });
    expect(csv.split("\n")[0]).toMatch(/^Financial_Year,Tax_Period,Document_Type/);
    const pkg = await generateCaPackage({ financialYear: FY });
    expect(pkg.files.map((f) => f.name)).toEqual(expect.arrayContaining([
      "Section_9_5_Restaurant_Supplies.csv", "Zoogno_Commission_Invoices_CR_CU.csv",
      "Zoogno_Documents_Issued.csv", "Zoogno_SAC_Summary.csv",
      "Customer_Service_Fees_SAC_Summary.csv", "Customer_Service_Fees_Documents_Issued.csv",
      "Commission_Registered_Sellers_CR.csv", "Commission_Unregistered_Sellers_CU.csv",
      "Commission_SAC_Summary_CR_CU.csv", "Commission_Documents_Issued_CR_CU.csv",
    ]));

    // Service-fee SAC summary = fee lines of issued ZF/ZS documents, net of credit notes.
    const FEE_KINDS = ["DELIVERY_FEE", "SURGE_CHARGE", "HANDLING_FEE", "PLATFORM_FEE"];
    const feeSac = await generateZoognoReportJson("service_fees_hsn_summary", { financialYear: FY });
    const customerDocs = issued.filter((d) => d.series === "ZF" || d.series === "ZS");
    const feeNet = r2(sum(customerDocs, (d) => (d.docType === "CREDIT_NOTE" ? -1 : 1) *
      sum(d.lines.filter((l) => FEE_KINDS.includes(l.kind)), (l) => l.gstAmount)));
    expect(Number(feeSac.rows.at(-1).Total_Tax)).toBe(feeNet);
    const feeDocs = await generateZoognoReportJson("service_fees_documents_issued", { financialYear: FY });
    expect(feeDocs.rows.length).toBe(await ZoognoDocument.countDocuments({ series: { $in: ["ZF", "ZS"] } }));

    // CR + CU commission reports add up to the combined commission report.
    const cr = await generateZoognoReportJson("commission_registered", { financialYear: FY });
    const cu = await generateZoognoReportJson("commission_unregistered", { financialYear: FY });
    expect(new Set(cr.rows.map((r) => r.Series))).toEqual(new Set(["CR"]));
    expect(new Set(cu.rows.map((r) => r.Series))).toEqual(new Set(["CU"]));
    expect(r2(Number(cr.summary.at(-1).Total_Tax) + Number(cu.summary.at(-1).Total_Tax))).toBe(Number(com.summary.at(-1).Total_Tax));
    const comDocs = await generateZoognoReportJson("commission_documents_issued", { financialYear: FY });
    expect(comDocs.rows.length).toBe(await ZoognoDocument.countDocuments({ series: { $in: ["CR", "CU"] } }));

    // A seller's commission report is confined to that seller.
    const mine = await generateZoognoReportJson("zoogno_commission", { financialYear: FY, sellerId: String(sellers.spice._id) });
    expect(mine.rows.length).toBeGreaterThan(0);
    expect(new Set(mine.rows.map((r) => r.Seller_Name))).toEqual(new Set(["Spice Hub"]));
  });
});

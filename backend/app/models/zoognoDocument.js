import mongoose from "mongoose";
import {
  ALL_INVOICE_DOC_TYPES,
  ALL_INVOICE_ISSUE_TRIGGERS,
  ALL_INVOICE_STATUSES,
  ALL_ZOOGNO_LINE_KINDS,
  ALL_ZOOGNO_SERIES,
  INVOICE_DOC_TYPE,
  INVOICE_STATUS,
  ZOOGNO_RECIPIENT,
} from "../constants/finance.js";

/**
 * ZoognoDocument - register of the statutory documents ZOOGNO issues under its own GSTIN
 * (sellers' own invoices stay in models/invoice.js):
 *
 *   ZF/26-27/000001  restaurant order: food under Section 9(5) + Zoogno's fees, to the customer
 *   ZS/26-27/000001  goods order: Zoogno's fees, to the customer
 *   CR/26-27/000001  commission, to a GST-registered seller (B2B)
 *   CU/26-27/000001  commission, to an unregistered seller (B2C)
 *   <series>/26-27/CN00001  credit note in the same series
 *
 * Every amount is copied from the order's frozen paymentBreakdown, so the document, the payment
 * and the GST ledger agree. Documents are never deleted: cancelling keeps the number.
 *
 * Integrity (enforced by the indexes, not just application code):
 *   - a number is unique forever, cancelled ones included
 *   - a sequence value is used once per (series, docType, FY) - no duplicates, and as every
 *     number is allocated inside the transaction that creates its document, no gaps
 *   - one invoice per order per series
 */
const lineSchema = new mongoose.Schema(
  {
    kind: { type: String, enum: ALL_ZOOGNO_LINE_KINDS, required: true },
    description: String,
    hsnSac: String,
    productId: { type: mongoose.Schema.Types.ObjectId, ref: "Product" },
    lineItemIndex: Number, // order item index, for FOOD lines
    quantity: Number,
    unitPrice: Number,
    grossValue: Number, // before discount, without GST
    discountAmount: Number,
    taxableValue: Number,
    gstRate: Number,
    cgstAmount: Number,
    sgstAmount: Number,
    igstAmount: Number,
    gstAmount: Number,
    lineTotal: Number, // taxable value + GST
    // Place of Supply of this line: food/packaging follow the restaurant State, fees the
    // customer's delivery State, so one ZF can mix CGST+SGST and IGST lines.
    placeOfSupply: String,
    placeOfSupplyCode: String,
    isInterState: Boolean,
  },
  { _id: false },
);

const zoognoDocumentSchema = new mongoose.Schema(
  {
    series: { type: String, enum: ALL_ZOOGNO_SERIES, required: true },
    docType: { type: String, enum: ALL_INVOICE_DOC_TYPES, required: true },
    status: { type: String, enum: ALL_INVOICE_STATUSES, default: INVOICE_STATUS.ISSUED, index: true },
    financialYear: { type: String, required: true }, // "2026-27"
    documentNo: { type: String, required: true }, // ZF/26-27/000001
    documentSeq: { type: Number, required: true },
    issuedAt: { type: Date, required: true, index: true },
    issueTrigger: { type: String, enum: ALL_INVOICE_ISSUE_TRIGGERS },

    // Supplier: Zoogno, as configured when issued.
    supplierLegalName: String,
    supplierGstin: String,
    supplierStateCode: String,

    // Recipient
    recipientType: { type: String, enum: Object.values(ZOOGNO_RECIPIENT), required: true },
    recipientName: String,
    recipientGstin: String, // a registered seller's GSTIN on CR documents
    supplyType: { type: String, enum: ["B2B", "B2C"], default: "B2C" },
    placeOfSupply: String,
    placeOfSupplyCode: String,
    isInterState: { type: Boolean, default: false },

    // Order and seller (the seller is the restaurant on ZF, the recipient on CR/CU)
    orderMongoId: { type: mongoose.Schema.Types.ObjectId, ref: "Order", required: true },
    orderRefId: { type: String, index: true },
    sellerId: { type: mongoose.Schema.Types.ObjectId, ref: "Seller", index: true },
    sellerName: String,
    sellerGstin: String,
    sellerFssai: String,
    customerId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    customerName: String,
    // Delivery State / PIN the customer confirmed (empty on orders placed before capture)
    customerState: String,
    customerStateCode: String,
    customerPincode: String,
    paymentMode: String,

    // Amounts (INR)
    taxableValue: { type: Number, default: 0 },
    cgstAmount: { type: Number, default: 0 },
    sgstAmount: { type: Number, default: 0 },
    igstAmount: { type: Number, default: 0 },
    gstAmount: { type: Number, default: 0 },
    grandTotal: { type: Number, default: 0 },
    lines: [lineSchema],

    // Credit notes
    originalDocumentId: { type: mongoose.Schema.Types.ObjectId, ref: "ZoognoDocument" },
    originalDocumentNo: String,
    reason: String,
    noteKey: String, // idempotency key, e.g. "CREDIT_NOTE:<orderId>:RETURN"

    // Cancellation (the number is kept)
    cancelledAt: Date,
    cancelReason: String,
    cancelledBy: String,
  },
  { timestamps: true },
);

zoognoDocumentSchema.index({ documentNo: 1 }, { unique: true });
zoognoDocumentSchema.index({ series: 1, docType: 1, financialYear: 1, documentSeq: 1 }, { unique: true });
zoognoDocumentSchema.index(
  { orderMongoId: 1, series: 1 },
  {
    unique: true,
    partialFilterExpression: { docType: INVOICE_DOC_TYPE.INVOICE },
    name: "uniq_zoogno_invoice_per_order_series",
  },
);
zoognoDocumentSchema.index(
  { noteKey: 1 },
  { unique: true, partialFilterExpression: { noteKey: { $type: "string" } } },
);
zoognoDocumentSchema.index({ series: 1, financialYear: 1, issuedAt: 1 });

export default mongoose.model("ZoognoDocument", zoognoDocumentSchema);

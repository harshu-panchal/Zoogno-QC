import mongoose from "mongoose";
import { WORKFLOW_STATUS } from "../constants/orderWorkflow.js";
import {
  ALL_COD_COLLECTION_METHODS,
  ALL_ORDER_PAYMENT_STATUSES,
  ALL_ORDER_SETTLEMENT_STATUSES,
  ALL_PAYMENT_MODES,
  CURRENCY,
} from "../constants/finance.js";

const orderSchema = new mongoose.Schema(
  {
    orderId: {
      type: String,
      required: true,
      unique: true,
    },
    customer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    seller: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Seller",
    },
    items: [
      {
        product: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "Product",
          required: true,
        },
        name: String,
        quantity: {
          type: Number,
          required: true,
          min: 1,
        },
        price: {
          type: Number,
          required: true,
        },
        mrp: {
          type: Number,
        },
        variantSlot: String,
        variantName: String,
        image: String,
        hsnCode: String,
        gstRate: {
          type: Number,
        },
        upcNumber: String,
      },
    ],
    address: {
      type: {
        type: String,
        enum: ["Home", "Work", "Other"],
        default: "Home",
      },
      name: String,
      address: String,
      city: String,
      state: String,
      // GST Place of Supply: the delivery State (2-digit GST code) and PIN the customer
      // confirmed at checkout. stateCode is null on orders placed before it was captured,
      // or by a client that did not confirm it; those keep the seller-State POS.
      stateCode: String,
      pincode: String,
      stateConfirmed: { type: Boolean, default: false },
      phone: String,
      landmark: String,
      location: {
        lat: Number,
        lng: Number,
      },
    },
    payment: {
      method: {
        type: String,
        enum: ["cash", "online", "wallet"],
        default: "cash",
      },
      status: {
        type: String,
        enum: ["pending", "completed", "failed", "refunded"],
        default: "pending",
      },
      transactionId: String,
    },
    pricing: {
      subtotal: Number,
      deliveryFee: Number,
      handlingFee: Number,
      platformFee: Number,
      packagingCharge: { type: Number, default: 0 },
      gst: Number,
      tip: {
        type: Number,
        default: 0,
      },
      discount: {
        type: Number,
        default: 0,
      },
      surgeCharge: {
        type: Number,
        default: 0,
      },
      surgeRuleName: {
        type: String,
        default: null,
      },
      total: Number,
      walletAmount: {
        type: Number,
        default: 0,
      },
      // Customer Unreachable module: pending charge carried over from an earlier order.
      unreachableCharge: {
        type: Number,
        default: 0,
      },
    },
    paymentMode: {
      type: String,
      enum: ALL_PAYMENT_MODES,
      default: "COD",
      index: true,
    },
    paymentStatus: {
      type: String,
      enum: ALL_ORDER_PAYMENT_STATUSES,
      default: "CREATED",
      index: true,
    },
    codCollectionMethod: {
      type: String,
      enum: ALL_COD_COLLECTION_METHODS,
      default: "NONE",
      index: true,
    },
    codCollection: {
      merchantOrderId: { type: String, default: null, index: true },
      gatewayPaymentId: { type: String, default: null },
      transactionId: { type: String, default: null },
      collectedAt: { type: Date, default: null },
      collectedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Delivery",
        default: null,
      },
      qrExpiresAt: { type: Date, default: null },
    },
    stockReservation: {
      status: {
        type: String,
        enum: ["RESERVED", "COMMITTED", "RELEASED"],
        default: "COMMITTED",
        index: true,
      },
      reservedAt: {
        type: Date,
        default: Date.now,
      },
      expiresAt: {
        type: Date,
        default: null,
      },
      releasedAt: {
        type: Date,
        default: null,
      },
    },
    checkoutGroupId: {
      type: String,
      index: true,
      default: null,
    },
    checkoutGroupSize: {
      type: Number,
      default: 1,
    },
    checkoutGroupIndex: {
      type: Number,
      default: 0,
    },
    placement: {
      idempotencyKey: {
        type: String,
        default: undefined,
      },
      idempotencyKeyExpiry: {
        type: Date,
        default: null,
      },
      createdFrom: {
        type: String,
        enum: ["DIRECT_ITEMS", "CART"],
        default: "DIRECT_ITEMS",
      },
    },
    orderStatus: {
      type: String,
      default: "pending",
      index: true,
    },
    autoAccepted: {
      type: Boolean,
      default: false,
    },
    settlementStatus: {
      overall: {
        type: String,
        enum: ALL_ORDER_SETTLEMENT_STATUSES,
        default: "PENDING",
      },
      sellerPayout: {
        type: String,
        enum: ["NOT_APPLICABLE", "HOLD", "PENDING", "PROCESSING", "COMPLETED", "FAILED", "CANCELLED"],
        default: "PENDING",
      },
      riderPayout: {
        type: String,
        enum: ["NOT_APPLICABLE", "PENDING", "PROCESSING", "COMPLETED", "FAILED"],
        default: "PENDING",
      },
      adminEarningCredited: {
        type: Boolean,
        default: false,
      },
      reconciledAt: {
        type: Date,
        default: null,
      },
    },
    distanceSnapshot: {
      distanceKmActual: { type: Number, default: 0 },
      distanceKmRounded: { type: Number, default: 0 },
      source: { type: String, default: "haversine" },
    },
    pricingSnapshot: {
      deliverySettings: {
        type: Object,
        default: {},
      },
      handlingFeeStrategy: {
        type: String,
        default: null,
      },
      handlingCategoryUsed: {
        type: Object,
        default: {},
      },
      categoryCommissionSettings: {
        type: Array,
        default: [],
      },
    },
    paymentBreakdown: {
      currency: { type: String, default: CURRENCY },
      productSubtotal: { type: Number, default: 0 },
      deliveryFeeCharged: { type: Number, default: 0 },
      handlingFeeCharged: { type: Number, default: 0 },
      platformFeeCharged: { type: Number, default: 0 },
      surgeChargeCharged: { type: Number, default: 0 },
      surgeRuleName: { type: String, default: null },
      unreachableChargeCharged: { type: Number, default: 0 },
      tipTotal: { type: Number, default: 0 },
      discountTotal: { type: Number, default: 0 },
      offerDiscount: { type: Number, default: 0 },
      couponDiscount: { type: Number, default: 0 },
      sellerFundedDiscount: { type: Number, default: 0 },
      platformFundedDiscount: { type: Number, default: 0 },
      platformFundedOfferDiscount: { type: Number, default: 0 },
      platformFundedCouponDiscount: { type: Number, default: 0 },
      offerBudgetSpent: { type: Number, default: 0 },
      offerBudgetRefunded: { type: Boolean, default: false },
      offerSnapshot: {
        offerId: { type: mongoose.Schema.Types.ObjectId, ref: "BestOfferListing", default: null },
        offerText: { type: String, default: "" },
        discountType: { type: String, default: null },
        discountValue: { type: Number, default: 0 },
        maxDiscount: { type: Number, default: null },
        minOrderValue: { type: Number, default: 0 },
        sellerPct: { type: Number, default: 100 },
        platformPct: { type: Number, default: 0 },
        commissionBase: { type: String, default: "discounted" },
        budgetDateKey: { type: String, default: null },
      },
      couponSnapshot: {
        couponId: { type: mongoose.Schema.Types.ObjectId, ref: "Coupon", default: null },
        code: { type: String, default: null },
        discountAmount: { type: Number, default: 0 },
      },
      discountRefundSnapshot: {
        reversedTotal: { type: Number, default: 0 },
        sellerShareReversed: { type: Number, default: 0 },
        platformShareReversed: { type: Number, default: 0 },
        refundRatio: { type: Number, default: 0 },
        reversedAt: { type: Date, default: null },
      },
      taxTotal: { type: Number, default: 0 },
      grandTotal: { type: Number, default: 0 },
      sellerPayoutTotal: { type: Number, default: 0 },
      adminProductCommissionTotal: { type: Number, default: 0 },
      // 18% GST on adminProductCommissionTotal (see COMMISSION_GST_RATE_PERCENT), already
      // netted out of sellerPayoutTotal when the order is placed; kept for audit/visibility.
      commissionGstAmount: { type: Number, default: 0 },
      // Rates in force when the order was priced; null on older orders.
      commissionGstRate: { type: Number, default: null },
      serviceGstRates: {
        platformFee: { type: Number },
        deliveryFee: { type: Number },
        handlingFee: { type: Number },
        surgeCharge: { type: Number },
      },
      // INCLUSIVE (every order before the switch, and when it is off) or ON_TOP, where restaurant
      // food GST and fee GST were ADDED to the bill (utils/gstOnTop.js). Readers must check it.
      gstPricingMode: { type: String, enum: ["INCLUSIVE", "ON_TOP"], default: "INCLUSIVE" },
      // Restaurant packaging charge (GST-exclusive), paid to the restaurant less commission.
      packagingCharge: { type: Number, default: 0 },
      packagingCommission: { type: Number, default: 0 },
      packagingCommissionRate: { type: Number, default: 0 },
      // Section 9(5) GST on restaurant food + packaging, paid by Zoogno: { applicable, sac,
      // gstRate, foodValue, discount, foodTaxableValue, foodGstAmount, packagingValue,
      // packagingGstAmount, taxableValue, gstAmount, cgstAmount, sgstAmount, igstAmount }.
      section95: { type: Object, default: undefined },
      // GST added to each fee: { deliveryFee|surgeCharge|handlingFee|platformFee:
      // { taxableValue, gstRate, gstAmount }, total }.
      serviceFeeGst: { type: Object, default: undefined },
      // GST TCS (s.52) withheld from sellerPayoutTotal, with the rate used.
      tcsRate: { type: Number, default: 0 },
      tcsAmount: { type: Number, default: 0 },
      tcsTaxableValue: { type: Number, default: 0 },
      tcsExclusionReason: { type: String, default: null },
      // Seller GST position the order was priced under (effective = verified status).
      sellerTaxProfile: {
        gstStatus: { type: String, default: null },
        gstin: { type: String, default: null },
        ecoTaxMechanism: { type: String, default: null },
        businessType: { type: String, default: null },
      },
      riderPayoutBase: { type: Number, default: 0 },
      riderPayoutDistance: { type: Number, default: 0 },
      riderPayoutBonus: { type: Number, default: 0 },
      riderTipAmount: { type: Number, default: 0 },
      riderPayoutTotal: { type: Number, default: 0 },
      platformLogisticsMargin: { type: Number, default: 0 },
      platformTotalEarning: { type: Number, default: 0 },
      codCollectedAmount: { type: Number, default: 0 },
      codRemittedAmount: { type: Number, default: 0 },
      codPendingAmount: { type: Number, default: 0 },
      walletAmount: { type: Number, default: 0 },
      distanceKmActual: { type: Number, default: 0 },
      distanceKmRounded: { type: Number, default: 0 },
      snapshots: {
        deliverySettings: { type: Object, default: {} },
        categoryCommissionSettings: { type: Array, default: [] },
        handlingFeeStrategy: { type: String, default: null },
        handlingCategoryUsed: { type: Object, default: {} },
      },
      lineItems: {
        type: Array,
        default: [],
      },
    },
    financeFlags: {
      onlinePaymentCaptured: { type: Boolean, default: false },
      codMarkedCollected: { type: Boolean, default: false },
      deliveredSettlementApplied: { type: Boolean, default: false },
      sellerSettlementCredited: { type: Boolean, default: false },
      sellerSettlementReversed: { type: Boolean, default: false },
      sellerSettlementReversalAmount: { type: Number, default: 0 },
      sellerPayoutHeld: { type: Boolean, default: false },
      sellerPayoutQueued: { type: Boolean, default: false },
      riderPayoutQueued: { type: Boolean, default: false },
      adminEarningCredited: { type: Boolean, default: false },
    },
    status: {
      type: String,
      enum: [
        "pending",
        "confirmed",
        "packed",
        "out_for_delivery",
        "delivered",
        "cancelled",
        "rto",
      ],
      default: "pending",
    },
    workflowStatus: {
      type: String,
      enum: Object.values(WORKFLOW_STATUS),
    },
    workflowVersion: {
      type: Number,
      default: 1,
    },
    sellerPendingExpiresAt: Date,
    deliverySearchExpiresAt: Date,
    sellerAcceptedAt: Date,
    // Zomato-style preparation phase: seller commits a prep time on accept; the customer
    // app shows "being prepared" with `readyEta` until the order is ready.
    preparation: {
      estimatedMinutes: { type: Number, default: null },
      setBy: {
        type: String,
        enum: ["seller", "auto", "admin"],
        default: null,
      },
      setAt: { type: Date, default: null },
      // acceptedAt + estimatedMinutes — what the customer sees as "ready by".
      readyEta: { type: Date, default: null },
    },
    // When the rider broadcast should start (acceptedAt + prep - broadcastLead). While the
    // order sits in SELLER_ACCEPTED, a Bull delayed job (plus a polling fallback) begins the
    // delivery search at this time.
    deliveryBroadcastScheduledAt: { type: Date, default: null },
    assignedAt: Date,
    assignmentVersion: {
      type: Number,
      default: 0,
    },
    deliverySearchMeta: {
      radiusMeters: { type: Number, default: 5000 },
      attempt: { type: Number, default: 1 },
      lastBroadcastAt: Date,
    },
    // Summary of the seller's statutory tax invoice (full record lives in the `invoices`
    // collection). Set once at dispatch; carries BOTH numbers so every customer-facing
    // invoice can display the Zoogno reference and the seller's tax invoice number.
    invoice: {
      invoiceId: { type: mongoose.Schema.Types.ObjectId, ref: "Invoice" },
      zoognoRefNo: String,
      sellerInvoiceNo: String,
      issuedAt: Date,
      status: { type: String, enum: ["ISSUED", "CANCELLED"] },
    },
    // Documents ZOOGNO issued for this order under its own GSTIN (full records in the
    // `zoognodocuments` collection): ZF / ZS to the customer, CR / CU commission to the seller,
    // and credit notes. Only on orders priced with GST on top.
    zoognoDocuments: [
      {
        _id: false,
        documentId: { type: mongoose.Schema.Types.ObjectId, ref: "ZoognoDocument" },
        series: String,
        docType: String,
        documentNo: String,
        issuedAt: Date,
      },
    ],
    // Audit trail of every time an admin FORCED this order's status (see adminOrderStatusService).
    adminStatusOverrides: [
      {
        _id: false,
        from: String,
        to: String,
        fromWorkflow: String,
        toWorkflow: String,
        by: { type: mongoose.Schema.Types.ObjectId, ref: "Admin" },
        at: { type: Date, default: Date.now },
        reason: String,
      },
    ],
    pickupConfirmedAt: Date,
    pickupReadyAt: Date,
    outForDeliveryAt: Date,
    deliveryRiderStep: {
      type: Number,
      min: 1,
      max: 4,
    },
    timeSlot: {
      type: String,
      default: "now",
    },
    deliveryBoy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Delivery",
    },
    deliveryPartner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Delivery",
    },
    cancelledBy: {
      type: String,
      enum: ["customer", "seller", "admin", "system", "delivery"],
    },
    cancelReason: String,
    // Customer Unreachable module (set only when a rider reports the customer unreachable).
    customerUnreachable: {
      caseId: { type: mongoose.Schema.Types.ObjectId, ref: "CustomerUnreachableCase" },
      state: {
        type: String,
        enum: ["REPORTED", "CANCELLED", "RETRY"],
      },
      reachedAt: Date,
      reportedAt: Date,
      chargeAmount: { type: Number, default: 0 },
      reason: String,
      cancelledAt: Date,
    },
    // Pending unreachable charges that were added to THIS order at checkout.
    unreachableRecovery: {
      amount: { type: Number, default: 0 },
      chargeIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "UnreachableCharge" }],
    },
    isRto: {
      type: Boolean,
      default: false,
    },
    rtoReason: {
      type: String,
    },
    deviceType: {
      type: String,
      enum: ["Mobile", "Desktop", "Tablet"],
      default: "Mobile",
    },
    trafficSource: {
      type: String,
      enum: ["Direct", "Search", "Social", "Referral"],
      default: "Direct",
    },
    expiresAt: {
      type: Date,
    },
    acceptedAt: {
      type: Date,
    },
    deliveredAt: {
      type: Date,
    },
    skippedBy: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Delivery",
      },
    ],
    returnStatus: {
      type: String,
      enum: [
        "none",
        "return_requested",
        "return_approved",
        "return_rejected",
        "return_pickup_assigned",
        "return_in_transit",
        "return_drop_pending",
        "returned",
        "qc_passed",
        "qc_failed",
        "refund_completed",
      ],
      default: "none",
    },
    returnRequestedAt: {
      type: Date,
    },
    returnEligibleAt: {
      type: Date,
    },
    returnWindowExpiresAt: {
      type: Date,
    },
    returnDeadline: {
      type: Date,
    },
    returnReason: {
      type: String,
    },
    returnReasonDetail: {
      type: String,
    },
    returnConditionAssurance: {
      type: Boolean,
      default: false,
    },
    returnImages: [{ type: String }],
    returnItems: [
      {
        product: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "Product",
          required: true,
        },
        name: String,
        quantity: {
          type: Number,
          required: true,
          min: 1,
        },
        price: {
          type: Number,
          required: true,
        },
        variantSlot: String,
        itemIndex: {
          type: Number,
        },
        status: {
          type: String,
          enum: ["requested", "approved", "rejected", "returned"],
          default: "requested",
        },
        onTheSpotReturn: {
          type: Boolean,
          default: false,
        },
      },
    ],
    returnRejectedReason: {
      type: String,
    },
    returnDeliveryBoy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Delivery",
    },
    returnDeliveryCommission: {
      type: Number,
      default: 0,
    },
    returnRefundAmount: {
      type: Number,
      default: 0,
    },
    returnPickedAt: {
      type: Date,
    },
    returnDeliveredBackAt: {
      type: Date,
    },
    returnQcStatus: {
      type: String,
      enum: ["passed", "failed"],
    },
    returnQcAt: {
      type: Date,
    },
    returnQcBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Admin",
    },
    returnQcNote: {
      type: String,
    },
    returnPickupImages: [{ type: String }],
    returnPickupCondition: {
      type: String,
      enum: ["good", "damaged", "suspicious"],
    },
    returnPickupConditionNote: { type: String },
    returnDropVerifiedAt: { type: Date },
    returnDropVerifiedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Delivery",
    },
    refundIssuedAt: { type: Date },
    sellerPayoutReleasedAt: { type: Date },
    deliveryProofImages: [{ type: String }],
    otpValidatedAt: {
      type: Date,
    },
    otpValidationLocation: {
      lat: Number,
      lng: Number,
    },
    restaurantNote: {
      type: String,
      trim: true,
      maxlength: 500,
      default: "",
    },
    dontSendCutlery: {
      type: Boolean,
      default: false,
    },
  },
  { timestamps: true },
);

orderSchema.index({ status: 1, seller: 1, deliveryBoy: 1, createdAt: -1 });
orderSchema.index({ customer: 1, status: 1, createdAt: -1 });
orderSchema.index({ status: 1, expiresAt: 1 });
orderSchema.index({ seller: 1, returnStatus: 1, returnRequestedAt: -1 });
orderSchema.index({ workflowStatus: 1, sellerPendingExpiresAt: 1 });
orderSchema.index({ workflowStatus: 1, deliverySearchExpiresAt: 1 });
// Polling fallback for the delayed rider broadcast (SELLER_ACCEPTED orders due to broadcast).
orderSchema.index({ workflowStatus: 1, deliveryBroadcastScheduledAt: 1 });
orderSchema.index({ deliveryBoy: 1, workflowStatus: 1 });
// Supports the polled getAvailableOrders v2 query: workflowStatus=DELIVERY_SEARCH,
// deliveryBoy=null, seller in nearby sellers, sorted by createdAt.
orderSchema.index({ workflowStatus: 1, deliveryBoy: 1, seller: 1, createdAt: -1 });
orderSchema.index({ returnDeliveryBoy: 1, returnStatus: 1 });
orderSchema.index({ paymentMode: 1, paymentStatus: 1, createdAt: -1 });
orderSchema.index({ orderStatus: 1, "settlementStatus.overall": 1, createdAt: -1 });
orderSchema.index({ seller: 1, "settlementStatus.sellerPayout": 1, status: 1 });
orderSchema.index({ deliveryBoy: 1, "settlementStatus.riderPayout": 1, status: 1 });
orderSchema.index(
  { customer: 1, "placement.idempotencyKey": 1, createdAt: -1 },
  {
    partialFilterExpression: {
      "placement.idempotencyKey": { $type: "string" },
    },
  },
);
orderSchema.index({ "stockReservation.status": 1, "stockReservation.expiresAt": 1 });
orderSchema.index({ checkoutGroupId: 1, createdAt: -1 });
orderSchema.index({ checkoutGroupId: 1, checkoutGroupIndex: 1 });
orderSchema.index(
  { "placement.idempotencyKeyExpiry": 1 },
  { 
    expireAfterSeconds: 0,
    partialFilterExpression: { "placement.idempotencyKeyExpiry": { $type: "date" } }
  }
);

orderSchema.pre('save', function(next) {
  if (!this.orderStatus) {
    this.orderStatus = this.status || "pending";
  }
  if (!this.status && this.orderStatus) {
    this.status = this.orderStatus;
  }
  if (!this.paymentMode) {
    const method = String(this.payment?.method || "").toLowerCase();
    this.paymentMode = method === "online" ? "ONLINE" : "COD";
  }
  if (!this.paymentStatus) {
    const paymentStatusLegacy = String(this.payment?.status || "").toLowerCase();
    if (this.paymentMode === "ONLINE") {
      this.paymentStatus = paymentStatusLegacy === "completed" ? "PAID" : "CREATED";
    } else {
      this.paymentStatus = paymentStatusLegacy === "completed" ? "CASH_COLLECTED" : "PENDING_CASH_COLLECTION";
    }
  }
  if (!this.settlementStatus?.overall) {
    this.settlementStatus = {
      ...(this.settlementStatus || {}),
      overall: this.settlementStatus?.overall || "PENDING",
      sellerPayout: this.settlementStatus?.sellerPayout || "PENDING",
      riderPayout: this.settlementStatus?.riderPayout || "PENDING",
      adminEarningCredited: Boolean(this.settlementStatus?.adminEarningCredited),
      reconciledAt: this.settlementStatus?.reconciledAt || null,
    };
  }
  if (!this.deliveryPartner && this.deliveryBoy) {
    this.deliveryPartner = this.deliveryBoy;
  }
  if (!this.deliveryBoy && this.deliveryPartner) {
    this.deliveryBoy = this.deliveryPartner;
  }
  if (!this.customer) {
    const error = new Error('Order must have a valid customer reference');
    error.name = 'ValidationError';
    return next(error);
  }
  next();
});

orderSchema.pre('findOneAndUpdate', function(next) {
  const update = this.getUpdate();
  if (update.$unset && update.$unset.customer) {
    const error = new Error('Cannot unset customer field from order');
    error.name = 'ValidationError';
    return next(error);
  }
  if (update.$set && update.$set.customer === null) {
    const error = new Error('Cannot set customer field to null');
    error.name = 'ValidationError';
    return next(error);
  }
  next();
});

export default mongoose.model("Order", orderSchema);

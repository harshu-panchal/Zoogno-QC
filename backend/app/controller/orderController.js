import Order from "../models/order.js";
import Cart from "../models/cart.js";
import Product from "../models/product.js";
import Transaction from "../models/transaction.js";
import StockHistory from "../models/stockHistory.js";
import Seller from "../models/seller.js";
import Delivery from "../models/delivery.js";
import User from "../models/customer.js";
import Payout from "../models/payout.js";
import { roundCurrency } from "../utils/money.js";
import OrderOtp from "../models/orderOtp.js";
import handleResponse from "../utils/helper.js";
import getPagination from "../utils/pagination.js";
import { WORKFLOW_STATUS, DEFAULT_SELLER_TIMEOUT_MS } from "../constants/orderWorkflow.js";
import { ORDER_PAYMENT_STATUS } from "../constants/finance.js";
import {
  afterPlaceOrderV2,
  sellerAcceptAtomic,
  sellerRejectAtomic,
  deliveryAcceptAtomic,
  customerCancelV2,
  startDeliverySearchForOrder,
  isManualDispatchMode,
  sellerDispatchOrder,
  sellerSetPreparationTime,
} from "../services/orderWorkflowService.js";
import { applyDeliveredSettlement } from "../services/orderSettlement.js";
import {
  freezeFinancialSnapshot,
  reverseOrderFinanceOnCancellation,
} from "../services/finance/orderFinanceService.js";
import {
  generateOrderPaymentBreakdown,
  hydrateOrderItems,
} from "../services/finance/pricingService.js";
import { distanceMeters } from "../utils/geoUtils.js";
import {
  fetchAvailableOrdersForDelivery,
  fetchSellerOrdersPage,
  getCustomerOrders,
  getOrderWithAccess,
  getSellerReturns as getSellerReturnsFromService,
} from "../services/orderQueryService.js";
import { orderMatchQueryFromRouteParam } from "../utils/orderLookup.js";
import { assertEvidenceUploaded } from "../services/penalty/orderEvidenceService.js";
import { computeProportionalDiscountRefund } from "../services/bestOfferService.js";
import { EVIDENCE_STAGE } from "../models/orderEvidence.js";
import { createFinanceOrderSchema } from "../validation/financeValidation.js";
import { validateBody as validateWithJoi } from "../middleware/validate.js";
import { placeOrderAtomic } from "../services/orderPlacementService.js";
import { emitNotificationEvent } from "../modules/notifications/notification.emitter.js";
import { NOTIFICATION_EVENTS } from "../modules/notifications/notification.constants.js";
import {
  emitDeliveryBroadcastForSeller,
  emitReturnBroadcastForCustomer,
  emitOrderStatusUpdate,
  retractDeliveryBroadcastForOrder,
  emitToSeller,
  emitToDelivery,
} from "../services/orderSocketEmitter.js";
import * as walletService from "../services/finance/walletService.js";
import { OWNER_TYPE, INVOICE_ISSUE_TRIGGER } from "../constants/finance.js";
import {
  issueInvoiceForOrder,
  cancelInvoiceForOrder,
} from "../services/gst/invoiceService.js";
import { createCreditNoteForReturn } from "../services/gst/gstTransactionService.js";
import { getBillForOrder } from "../services/gst/billService.js";
import {
  forceOrderStatus,
  normalizeForcedStatus,
  ADMIN_FORCEABLE_STATUSES,
} from "../services/adminOrderStatusService.js";
import {
  processPayout,
  reverseSellerSettlementForOrder,
} from "../services/finance/payoutService.js";
import { buildKey, invalidate } from "../services/cacheService.js";
import { computeReturnWindowForOrder } from "../utils/returnWindow.js";
import logger from "../services/logger.js";
import OrderReturnService, { broadcastReturnPickup } from "../services/order/orderReturnService.js";
import { getTrackingState } from "../services/firebaseService.js";
import { assertRiderHasCapacity } from "../services/riderCapacityService.js";

function normalizePaymentMode(value) {
  const raw = String(value || "").trim().toUpperCase();
  if (!raw) return null;
  if (raw === "ONLINE") return "ONLINE";
  if (raw === "COD" || raw === "CASH") return "COD";
  return null;
}

function inferPaymentMode(payment = {}) {
  const candidates = [
    payment.paymentMode,
    payment.mode,
    payment.method,
    payment.type,
    payment.paymentMethod,
  ]
    .filter(Boolean)
    .map((value) => String(value).trim().toLowerCase());

  if (
    candidates.some(
      (value) =>
        value.includes("online") || value.includes("upi") || value.includes("card"),
    )
  ) {
    return "ONLINE";
  }
  if (candidates.some((value) => value.includes("cod") || value.includes("cash"))) {
    return "COD";
  }
  return null;
}

async function deriveDistanceKm({ sellerId, addressLocation }) {
  if (
    typeof addressLocation?.lat !== "number" ||
    typeof addressLocation?.lng !== "number" ||
    !Number.isFinite(addressLocation.lat) ||
    !Number.isFinite(addressLocation.lng) ||
    !sellerId
  ) {
    return 0;
  }

  const seller = await Seller.findById(sellerId).select("location").lean();
  const coords = seller?.location?.coordinates;
  if (!Array.isArray(coords) || coords.length < 2) return 0;
  const [lng, lat] = coords;
  const meters = distanceMeters(
    Number(addressLocation.lat),
    Number(addressLocation.lng),
    Number(lat),
    Number(lng),
  );
  return Number((meters / 1000).toFixed(3));
}

function buildFallbackBreakdownFromPricing(pricing = {}) {
  const subtotal = Number(pricing.subtotal || 0);
  const deliveryFee = Number(pricing.deliveryFee || 0);
  const handlingFee = Number(pricing.platformFee || 0);
  const taxTotal = Number(pricing.gst || 0);
  const discountTotal = Number(pricing.discount || 0);
  const grandTotal = Number(pricing.total || 0);

  return {
    productSubtotal: Number.isFinite(subtotal) ? subtotal : 0,
    deliveryFeeCharged: Number.isFinite(deliveryFee) ? deliveryFee : 0,
    handlingFeeCharged: Number.isFinite(handlingFee) ? handlingFee : 0,
    discountTotal: Number.isFinite(discountTotal) ? discountTotal : 0,
    taxTotal: Number.isFinite(taxTotal) ? taxTotal : 0,
    grandTotal: Number.isFinite(grandTotal) ? grandTotal : 0,
    snapshots: {
      deliverySettings: {},
      categoryCommissionSettings: [],
      handlingFeeStrategy: null,
      handlingCategoryUsed: {},
    },
    lineItems: [],
  };
}

/* ===============================
   PLACE ORDER
================================ */
export const placeOrder = async (req, res) => {
  try {
    const customerId = req.user?.id;
    if (!customerId) {
      return handleResponse(res, 401, "Unauthorized");
    }

    const {
      address,
      payment,
      timeSlot,
      items,
      paymentMode: paymentModeRaw,
      couponId,
      couponCode,
      restaurantNote,
      dontSendCutlery,
    } = req.body || {};

    const payload = validateWithJoi(createFinanceOrderSchema, {
      items,
      address,
      paymentMode:
        normalizePaymentMode(paymentModeRaw) ||
        normalizePaymentMode(payment?.paymentMode) ||
        inferPaymentMode(payment) ||
        "COD",
      timeSlot: timeSlot || "now",
      tipAmount: Number(req.body?.tipAmount || 0),
      couponId,
      couponCode,
      restaurantNote: typeof restaurantNote === "string" ? restaurantNote : "",
      dontSendCutlery: Boolean(dontSendCutlery),
    });

    const idempotencyKey = String(req.headers?.["idempotency-key"] || "").trim() || null;
    const placement = await placeOrderAtomic({
      customerId,
      payload,
      idempotencyKey,
    });

    try {
      await invalidate(buildKey("orders", "customer", `${customerId}:*`));
    } catch (cacheErr) {
      logger.warn("placeOrder cache invalidation failed", {
        scope: "placeOrder",
        customerId,
        correlationId: req.correlationId,
        error: cacheErr.message,
      });
    }

    return handleResponse(
      res,
      placement.duplicate ? 200 : 201,
      placement.duplicate
        ? "Duplicate request resolved using existing order"
        : "Order placed successfully",
      {
        order: placement.order,
        orders: placement.orders,
        checkoutGroup: placement.checkoutGroup,
        paymentRef:
          (Array.isArray(placement.orders) && placement.orders.length > 1
            ? placement.checkoutGroup?.checkoutGroupId
            : placement.order?.orderId) ||
          placement.checkoutGroup?.checkoutGroupId ||
          null,
      },
    );
  } catch (error) {
    logger.error("Place Order Error", {
      scope: "placeOrder",
      customerId: req.user?.id,
      correlationId: req.correlationId,
      error,
    });
    return handleResponse(res, error.statusCode || 500, error.message);
  }
};
/* ===============================
   GET CUSTOMER ORDERS
================================ */
export const getMyOrders = async (req, res) => {
  try {
    const pagination = getPagination(req, {
      defaultLimit: 20,
      maxLimit: 100,
    });
    const result = await getCustomerOrders(req.user.id, pagination);
    return handleResponse(res, 200, "Orders fetched successfully", result);
  } catch (error) {
    return handleResponse(res, error.statusCode || 500, error.message);
  }
};

/* ===============================
   GET SELLER RETURNS (Admin/Seller)
================================ */
export const getSellerReturns = async (req, res) => {
  try {
    const pagination = getPagination(req, {
      defaultLimit: 25,
      maxLimit: 100,
    });
    const result = await getSellerReturnsFromService({
      role: req.user.role,
      userId: req.user.id,
      filters: req.query || {},
      pagination,
    });
    return handleResponse(res, 200, "Seller returns fetched", result);
  } catch (error) {
    return handleResponse(res, error.statusCode || 500, error.message);
  }
};

/* ===============================
   GET ORDER DETAILS
================================ */
export const getOrderDetails = async (req, res) => {
  try {
    const userIdRaw = req.user?.id ?? req.user?._id;
    const result = await getOrderWithAccess(
      req.params.orderId,
      userIdRaw,
      req.user.role,
    );
    if (result.isGroupSummary) {
      return handleResponse(
        res,
        200,
        "Group summary retrieved",
        result.payload,
      );
    }
    return handleResponse(res, 200, "Order details fetched", result.payload);
  } catch (error) {
    if (!error.statusCode || error.statusCode === 500) {
      logger.error("Error fetching order details", {
        scope: "ORDER_ERROR",
        orderId: req.params?.orderId,
        userId: req.user?.id,
        correlationId: req.correlationId,
        error,
      });
    }
    return handleResponse(res, error.statusCode || 500, error.message);
  }
};

/* ===============================
   ORDER BILL (A4 / thermal)
================================ */
// The printable bill, assembled from the order's issued tax documents. Same access as the order
// details, minus delivery partners. `?issue=1` lets the seller (or admin) print before pickup:
// the document is then issued now. Orders priced before GST was added at checkout answer
// { available: false, reason: "LEGACY_ORDER" } and the apps use their existing invoice.
export const getOrderBill = async (req, res) => {
  try {
    const bill = await getBillForOrder(req.params.orderId, {
      userId: req.user?.id ?? req.user?._id,
      role: req.user?.role,
      issue: ["1", "true"].includes(String(req.query?.issue || "").toLowerCase()),
    });
    return handleResponse(res, 200, bill.available ? "Bill fetched" : "Bill not available", bill);
  } catch (error) {
    if (!error.statusCode || error.statusCode === 500) {
      logger.error("Error building order bill", {
        scope: "ORDER_ERROR",
        orderId: req.params?.orderId,
        userId: req.user?.id,
        correlationId: req.correlationId,
        error,
      });
    }
    return handleResponse(res, error.statusCode || 500, error.message);
  }
};

/* ===============================
   CANCEL ORDER
================================ */
export const cancelOrder = async (req, res) => {
  try {
    const { orderId } = req.params;
    const { reason } = req.body;
    const customerId = req.user.id;

    const orderKey = orderMatchQueryFromRouteParam(orderId);
    if (!orderKey) {
      return handleResponse(res, 404, "Order not found");
    }

    const order = await Order.findOne({ ...orderKey, customer: customerId });

    if (!order) {
      return handleResponse(res, 404, "Order not found");
    }

    // Customer Unreachable module: an order carrying a pending unreachable charge
    // cannot be cancelled by the customer (otherwise the charge could be dodged).
    if (Number(order.unreachableRecovery?.amount || 0) > 0) {
      return handleResponse(
        res,
        403,
        "This order includes a pending Customer Unreachable charge and cannot be cancelled. Please contact support.",
      );
    }

    if (order.workflowVersion >= 2) {
      try {
        const updated = await customerCancelV2(
          customerId,
          order.orderId,
          reason,
        );
        return handleResponse(res, 200, "Order cancelled successfully", updated);
      } catch (e) {
        return handleResponse(res, e.statusCode || 500, e.message);
      }
    }

    if (order.status !== "pending") {
      return handleResponse(
        res,
        400,
        "Order cannot be cancelled after confirmation",
      );
    }

    order.status = "cancelled";
    order.orderStatus = "cancelled";
    order.cancelledBy = "customer";
    order.cancelReason = reason || "Cancelled by user";
    await order.save();

    try {
      await invalidate(buildKey("orders", "customer", `${customerId}:*`));
    } catch (cacheErr) {
      logger.warn("cancelOrder cache invalidation failed", {
        scope: "cancelOrder",
        orderId: order.orderId,
        customerId,
        correlationId: req.correlationId,
        error: cacheErr.message,
      });
    }

    if (order.paymentBreakdown?.grandTotal != null) {
      try {
        await reverseOrderFinanceOnCancellation(order._id, {
          actorId: customerId,
          reason: reason || "Cancelled by customer before acceptance",
        });
      } catch (financeError) {
        logger.warn("cancelOrder finance reversal failed", {
          scope: "cancelOrder",
          orderId: order.orderId,
          customerId,
          correlationId: req.correlationId,
          error: financeError.message,
        });
      }
    }

    return handleResponse(res, 200, "Order cancelled successfully", order);
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

/* ===============================
   REQUEST RETURN (Customer)
================================ */
export const requestReturn = async (req, res) => {
  try {
    const order = await OrderReturnService.createReturnRequest(
      req.user.id,
      req.params.orderId,
      req.body || {},
    );
    return handleResponse(
      res,
      200,
      "Return request submitted successfully",
      order,
    );
  } catch (error) {
    return handleResponse(res, error.statusCode || 500, error.message);
  }
};

/* ===============================
   GET RETURN DETAILS (Order-scoped)
================================ */
export const getReturnDetails = async (req, res) => {
  try {
    const payload = await OrderReturnService.getReturnDetails(
      req.params.orderId,
      req.user.id,
      req.user.role,
    );
    return handleResponse(res, 200, "Return details fetched", payload);
  } catch (error) {
    return handleResponse(res, error.statusCode || 500, error.message);
  }
};

/* ===============================
   UPDATE ORDER STATUS (Admin/Seller/Delivery)
================================ */
export const updateOrderStatus = async (req, res) => {
  try {
    const { orderId } = req.params;
    const { status, deliveryBoyId, preparationMinutes } = req.body;
    const { id: userId, role } = req.user;

    const orderKey = orderMatchQueryFromRouteParam(orderId);
    if (!orderKey) {
      return handleResponse(res, 404, "Order not found");
    }

    const order = await Order.findOne(orderKey);

    if (!order) {
      return handleResponse(res, 404, "Order not found");
    }

    const canonicalOrderId = order.orderId;

    if (order.workflowVersion >= 2 && role === "seller") {
      if (status === "confirmed") {
        try {
          const updated = await sellerAcceptAtomic(
            userId,
            canonicalOrderId,
            false,
            preparationMinutes,
          );
          return handleResponse(res, 200, "Order accepted", updated);
        } catch (e) {
          return handleResponse(res, e.statusCode || 500, e.message);
        }
      }
      if (status === "cancelled") {
        try {
          const updated = await sellerRejectAtomic(userId, canonicalOrderId);
          return handleResponse(res, 200, "Order rejected", updated);
        } catch (e) {
          return handleResponse(res, e.statusCode || 500, e.message);
        }
      }
    }

    // Admin: FORCE the status. Any status -> any status, with workflowStatus kept in sync and the
    // side effects (stock, refunds, rider broadcast, timers, invoice) handled. See
    // services/adminOrderStatusService.js - the generic path below only ever wrote the legacy
    // `status`, which the panels do not read for v2 orders, so most changes silently did nothing.
    if (role === "admin" && status !== undefined) {
      const target = normalizeForcedStatus(status);
      if (!target) {
        return handleResponse(
          res,
          400,
          `Status must be one of: ${ADMIN_FORCEABLE_STATUSES.join(", ")}`,
        );
      }
      try {
        const forced = await forceOrderStatus(order._id, target, {
          adminId: userId,
          reason: req.body?.reason,
          deliveryBoyId,
        });
        try {
          await invalidate(buildKey("orders", "customer", `${order.customer.toString()}:*`));
        } catch (cacheErr) {
          logger.warn("forced status cache invalidation failed", {
            scope: "updateOrderStatus",
            orderId: canonicalOrderId,
            error: cacheErr.message,
          });
        }
        return handleResponse(
          res,
          200,
          forced.changed ? "Order status updated" : "Order is already in that status",
          { ...forced.order, adminStatusWarnings: forced.warnings },
        );
      } catch (e) {
        return handleResponse(res, e.statusCode || 500, e.message);
      }
    }

    // --- Data Isolation Check ---
    const isOwnerSeller =
      role === "seller" && order.seller?.toString() === userId;
    const isAssignedDeliveryBoy =
      role === "delivery" && order.deliveryBoy?.toString() === userId;
    const isAdmin = role === "admin";

    if (!isOwnerSeller && !isAssignedDeliveryBoy && !isAdmin) {
      return handleResponse(
        res,
        403,
        "Access denied. You are not authorized to update this order.",
      );
    }
    // -----------------------------

    // Penalty module: sellers must upload product-condition photos before packing.
    if (role === "seller" && status === "packed" && order.status !== "packed") {
      try {
        await assertEvidenceUploaded(order, EVIDENCE_STAGE.SELLER_DISPATCH);
      } catch (e) {
        return handleResponse(res, e.statusCode || 400, e.message);
      }
    }

    const oldStatus = order.status;
    if (status) {
      order.status = status;
      order.orderStatus = status;
    }
    if (deliveryBoyId) order.deliveryBoy = deliveryBoyId;

    // Admin delivery is an explicit override. Keep the v2 workflow in sync even
    // when the seller never accepted the order or no delivery partner exists.
    // Without this, v2 clients continue to show SELLER_PENDING because they use
    // workflowStatus as their source of truth instead of the legacy status field.
    if (isAdmin && status === "delivered") {
      order.deliveredAt = order.deliveredAt || new Date();
      if (order.workflowVersion >= 2) {
        order.workflowStatus = WORKFLOW_STATUS.DELIVERED;
        order.sellerPendingExpiresAt = null;
        order.deliverySearchExpiresAt = null;
        order.deliveryBroadcastScheduledAt = null;
      }
    }

    // Any other role finishing a v2 order must close its workflow too, or it stays "active"
    // for the rider forever.
    if (!isAdmin && order.workflowVersion >= 2) {
      if (status === "delivered") order.workflowStatus = WORKFLOW_STATUS.DELIVERED;
      else if (status === "cancelled") order.workflowStatus = WORKFLOW_STATUS.CANCELLED;
    }

    // Legacy orders: keep rider UI step in sync with status (delivery app refresh-safe)
    if (
      isAssignedDeliveryBoy &&
      role === "delivery" &&
      order.workflowVersion < 2 &&
      status
    ) {
      if (status === "packed") order.deliveryRiderStep = 2;
      else if (status === "out_for_delivery") order.deliveryRiderStep = 3;
    }

    // Handle Cancellation (Stock Reversal & Transaction Update)
    if (status === "cancelled" && oldStatus !== "cancelled") {
      // 1. Reverse Stock
      if (order.items.length > 0) {
        await Product.bulkWrite(
          order.items.map((item) => ({
            updateOne: {
              filter: { _id: item.product },
              update: { $inc: { stock: item.quantity } },
            },
          })),
        );

        await StockHistory.insertMany(
          order.items.map((item) => ({
            product: item.product,
            seller: order.seller,
            type: "Correction",
            quantity: item.quantity,
            note: `Order #${canonicalOrderId} Cancelled`,
            order: order._id,
          })),
        );
      }

      // 2. Update Transaction
      await Transaction.findOneAndUpdate(
        { reference: canonicalOrderId },
        { status: "Failed" },
      );

      emitNotificationEvent(NOTIFICATION_EVENTS.ORDER_CANCELLED, {
        orderId: canonicalOrderId,
        customerId: order.customer,
        userId: order.customer,
        sellerId: order.seller,
      });
    }

    // Handle Confirmation/Delivery (Settle Transaction for Demo)
    if (status === "delivered" && oldStatus !== "delivered") {
      order.deliveredAt = order.deliveredAt || new Date();

      // Important: persist deliveryBoy/status first so settlement can correctly:
      // - queue rider payout
      // - mark COD cash collected (system float)
      await order.save();
      let settled = null;
      try {
        const settlementResult = await applyDeliveredSettlement(order, canonicalOrderId);
        settled = settlementResult?.settled || null;
      } catch (settlementError) {
        // An admin override must still complete when normal fulfillment/finance
        // prerequisites (seller acceptance, rider assignment, payment capture)
        // are absent. Settlement remains unapplied and can be reconciled later.
        if (!isAdmin) throw settlementError;
        logger.error("Admin delivered order but settlement could not be applied", {
          scope: "updateOrderStatus",
          orderId: canonicalOrderId,
          adminId: userId,
          correlationId: req.correlationId,
          error: settlementError.message,
        });
      }

      await retractDeliveryBroadcastForOrder(canonicalOrderId).catch(() => {});
      emitOrderStatusUpdate(
        canonicalOrderId,
        {
          status: "delivered",
          workflowStatus: WORKFLOW_STATUS.DELIVERED,
        },
        order.customer,
      );

      emitNotificationEvent(NOTIFICATION_EVENTS.ORDER_DELIVERED, {
        orderId: canonicalOrderId,
        customerId: order.customer,
        userId: order.customer,
        sellerId: order.seller,
        deliveryId: order.deliveryBoy,
      });

      try {
        await invalidate(buildKey("orders", "customer", `${order.customer.toString()}:*`));
      } catch (cacheErr) {
        logger.warn("updateOrderStatus cache invalidation failed", {
          scope: "updateOrderStatus",
          orderId: canonicalOrderId,
          customerId: order.customer?.toString?.(),
          correlationId: req.correlationId,
          error: cacheErr.message,
        });
      }

      return handleResponse(res, 200, "Order status updated", settled || order);
    }

    await order.save();

    try {
      await invalidate(buildKey("orders", "customer", `${order.customer.toString()}:*`));
    } catch (cacheErr) {
      logger.warn("updateOrderStatus cache invalidation failed", {
        scope: "updateOrderStatus",
        orderId: order.orderId,
        customerId: order.customer?.toString?.(),
        correlationId: req.correlationId,
        error: cacheErr.message,
      });
    }

    // Statutory invoice lifecycle for manual status changes (idempotent; never blocks the update).
    //  - out_for_delivery = goods leave the seller -> raise the seller tax invoice now
    //    (v2 rider pickup does this in confirmPickupAtomic; legacy / admin overrides land here).
    //  - cancelled after the invoice exists -> mark it CANCELLED, number retained.
    try {
      if (status === "out_for_delivery" && oldStatus !== "out_for_delivery") {
        await issueInvoiceForOrder(order, { trigger: INVOICE_ISSUE_TRIGGER.DISPATCH });
      }
      if (status === "cancelled" && oldStatus !== "cancelled") {
        await cancelInvoiceForOrder(order, {
          reason: order.cancelReason || `Cancelled by ${role}`,
          cancelledBy: role,
        });
      }
    } catch (invoiceErr) {
      logger.error("Invoice lifecycle update failed on status change", {
        scope: "INVOICE",
        orderId: canonicalOrderId,
        status,
        error: invoiceErr.message,
      });
    }

    if (status === "confirmed" && role === "seller") {
      // This order is now 'Automatic' for delivery partners
      emitNotificationEvent(NOTIFICATION_EVENTS.ORDER_CONFIRMED, {
        orderId: canonicalOrderId,
        customerId: order.customer,
        userId: order.customer,
        sellerId: order.seller,
      });
    }

    if (status === "packed" || status === "out_for_delivery") {
      // V2 workflow: initiate delivery search broadcast to nearby delivery partners if none assigned yet.
      if (
        order.workflowVersion >= 2 &&
        !order.deliveryBoy &&
        ["SELLER_ACCEPTED", "PACKING", "PENDING_ACCEPTANCE"].includes(order.workflowStatus) &&
        !(await isManualDispatchMode())
      ) {
        try {
          await startDeliverySearchForOrder(order._id);
        } catch (searchErr) {
          logger.warn("Failed to start delivery search on order pack/dispatch", {
            orderId: canonicalOrderId,
            error: searchErr.message,
          });
        }
      }

      emitNotificationEvent(NOTIFICATION_EVENTS.ORDER_PACKED, {
        orderId: canonicalOrderId,
        customerId: order.customer,
        userId: order.customer,
        sellerId: order.seller,
        deliveryId: order.deliveryBoy,
      });
      if (order.deliveryBoy) {
        emitNotificationEvent(NOTIFICATION_EVENTS.ORDER_READY, {
          orderId: canonicalOrderId,
          deliveryId: order.deliveryBoy,
          sellerId: order.seller,
        });
      }
    }

    if (status === "out_for_delivery") {
      emitNotificationEvent(NOTIFICATION_EVENTS.OUT_FOR_DELIVERY, {
        orderId: canonicalOrderId,
        customerId: order.customer,
        userId: order.customer,
        sellerId: order.seller,
        deliveryId: order.deliveryBoy,
      });
    }

    return handleResponse(res, 200, "Order status updated", order);
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

/* ===============================
   DISPATCH TO DELIVERY (Seller "Proceed")
================================ */
export const dispatchOrderToDelivery = async (req, res) => {
  try {
    if (!(await isManualDispatchMode())) {
      return handleResponse(res, 400, "Manual dispatch is not enabled");
    }
    const updated = await sellerDispatchOrder(req.user.id, req.params.orderId);
    return handleResponse(res, 200, "Order sent to delivery partners", updated);
  } catch (error) {
    return handleResponse(res, error.statusCode || 500, error.message);
  }
};

/* ===============================
   SET PREPARATION TIME (seller, post-accept)
================================ */
export const setOrderPreparationTime = async (req, res) => {
  try {
    const { preparationMinutes } = req.body;
    const updated = await sellerSetPreparationTime(
      req.user.id,
      req.params.orderId,
      preparationMinutes,
    );
    return handleResponse(res, 200, "Preparation time updated", updated);
  } catch (error) {
    return handleResponse(res, error.statusCode || 500, error.message);
  }
};

/* ===============================
   APPROVE RETURN (Seller/Admin)
================================ */
export const approveReturnRequest = async (req, res) => {
  try {
    const order = await OrderReturnService.approveReturn(
      req.params.orderId,
      req.user.id,
      req.user.role,
    );
    return handleResponse(res, 200, "Return request approved", order);
  } catch (error) {
    return handleResponse(res, error.statusCode || 500, error.message);
  }
};

/* ===============================
   REJECT RETURN (Seller/Admin)
================================ */
export const rejectReturnRequest = async (req, res) => {
  try {
    const order = await OrderReturnService.rejectReturn(
      req.params.orderId,
      req.user.id,
      req.user.role,
      req.body?.reason,
    );
    return handleResponse(res, 200, "Return request rejected", order);
  } catch (error) {
    return handleResponse(res, error.statusCode || 500, error.message);
  }
};

/* ===============================
   QC CHECK (Admin)
================================ */
export const updateReturnQcStatus = async (req, res) => {
  try {
    const { orderId } = req.params;
    const { qcStatus, note } = req.body || {};
    const { id: userId, role } = req.user;

    if (role !== "admin") {
      return handleResponse(res, 403, "Access denied. Admins only.");
    }

    if (!["qc_passed", "qc_failed"].includes(qcStatus)) {
      return handleResponse(res, 400, "Invalid qcStatus value.");
    }

    const orderKey = orderMatchQueryFromRouteParam(orderId);
    if (!orderKey) {
      return handleResponse(res, 404, "Order not found");
    }

    const order = await Order.findOne(orderKey);
    if (!order) {
      return handleResponse(res, 404, "Order not found");
    }

    if (order.returnStatus !== "returned") {
      return handleResponse(
        res,
        400,
        "QC can only be completed after the item is returned.",
      );
    }

    order.returnStatus = qcStatus;
    order.returnQcStatus = qcStatus === "qc_passed" ? "passed" : "failed";
    order.returnQcAt = new Date();
    order.returnQcBy = userId;
    order.returnQcNote = note ? String(note).trim().slice(0, 500) : undefined;

    await order.save();

    if (qcStatus === "qc_passed") {
      const updated = await completeReturnAndRefund(order);
      return handleResponse(res, 200, "QC passed and refund processed", updated);
    }

    // QC failed: allow seller payout release if on hold
    // Fraud guard — prevent double release
    if (order.sellerPayoutReleasedAt) {
      return handleResponse(res, 409, "Seller payout already released for this order.");
    }
    const autoRelease =
      String(process.env.AUTO_RELEASE_SELLER_PAYOUT || "true").toLowerCase() === "true";
    if (autoRelease) {
      const payout = await Payout.findOne({
        payoutType: "SELLER",
        relatedOrderIds: order._id,
        status: { $in: ["PENDING", "PROCESSING"] },
      }).select("_id").lean();
      if (payout?._id) {
        try {
          await processPayout(payout._id);
        } catch (error) {
          logger.warn("Auto-release payout failed", {
            scope: "ReturnQC",
            error: error.message,
          });
        }
      }
    } else {
      await Order.updateOne(
        { _id: order._id },
        {
          $set: {
            "settlementStatus.sellerPayout": "PENDING",
            "financeFlags.sellerPayoutHeld": false,
          },
        },
      );
    }

    return handleResponse(res, 200, "QC failed recorded", order);
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

/* ===============================
   ASSIGN RETURN DELIVERY (Seller/Admin)
================================ */
export const assignReturnDelivery = async (req, res) => {
  try {
    const { orderId } = req.params;
    const { id: userId, role } = req.user;
    const { deliveryBoyId } = req.body || {};

    const orderKey = orderMatchQueryFromRouteParam(orderId);
    if (!orderKey) {
      return handleResponse(res, 404, "Order not found");
    }

    const order = await Order.findOne(orderKey);
    if (!order) {
      return handleResponse(res, 404, "Order not found");
    }

    const isOwnerSeller = role === "seller" && order.seller?.toString() === userId;
    const isAdmin = role === "admin";

    if (!isOwnerSeller && !isAdmin) {
      return handleResponse(
        res,
        403,
        "Access denied. You are not authorized to assign return pickup.",
      );
    }

    if (order.returnStatus !== "return_requested" && order.returnStatus !== "return_approved") {
      return handleResponse(
        res,
        400,
        "Return pickup can only be assigned for pending or approved returns.",
      );
    }

    const riderId =
      typeof deliveryBoyId === "string" && deliveryBoyId.trim().length > 0
        ? deliveryBoyId.trim()
        : null;

    // If Admin/Seller manually specified a rider
    if (riderId) {
      const partner = await Delivery.findById(riderId);
      if (!partner) {
        return handleResponse(res, 404, "Delivery partner not found.");
      }
      order.returnDeliveryBoy = riderId;
    } else {
      // If undefined/empty object, we want nearby riders to pick it up via broadcast (available orders pool)
      // `orderQueryService` will serve orders where `returnStatus="return_pickup_assigned"` and `returnDeliveryBoy=null`
      order.returnDeliveryBoy = null;
    }

    order.returnStatus = "return_pickup_assigned";

    await order.save();
    if (riderId) {
      emitNotificationEvent(NOTIFICATION_EVENTS.RETURN_PICKUP_ASSIGNED, {
        orderId: order.orderId,
        deliveryId: riderId,
        sellerId: order.seller,
        customerId: order.customer,
      });
      emitToDelivery(riderId, {
        event: "delivery:broadcast",
        payload: {
          orderId: order.orderId,
          type: "RETURN_PICKUP",
          preview: {
            pickup: "Customer Address",
            drop: "Seller Store",
            total: order.pricing?.total || 0,
          },
          deliverySearchExpiresAt: new Date(Date.now() + 60 * 1000).toISOString(),
          at: new Date().toISOString(),
        },
      });
    } else {
      await broadcastReturnPickup(order, 1);
    }

    return handleResponse(
      res,
      200,
      "Return pickup assigned successfully",
      order,
    );
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

/* ===============================
   ACCEPT RETURN PICKUP (Delivery)
================================ */
export const acceptReturnPickup = async (req, res) => {
  try {
    const { orderId } = req.params;
    const { id: userId, role } = req.user;

    if (role !== "delivery" && role !== "admin") {
      return handleResponse(res, 403, "Access denied.");
    }

    const orderKey = orderMatchQueryFromRouteParam(orderId);
    const order = await Order.findOne(orderKey);

    if (!order) return handleResponse(res, 404, "Order not found");

    if (order.returnDeliveryBoy && order.returnDeliveryBoy.toString() !== userId) {
      return handleResponse(
        res,
        403,
        "This return pickup is already assigned to another rider.",
      );
    }

    if (!order.returnDeliveryBoy) {
      if (role === "delivery") {
        try {
          await assertRiderHasCapacity(userId);
        } catch (e) {
          return handleResponse(res, e.statusCode || 500, e.message);
        }
      }
      order.returnDeliveryBoy = userId;
      order.returnStatus = "return_pickup_assigned";
      await order.save();

      // Retract broadcast so other riders stop seeing this task
      try {
        await retractDeliveryBroadcastForOrder(order.orderId, userId);
      } catch (e) {
        logger.warn("acceptReturnPickup retract broadcast failed", {
          scope: "acceptReturnPickup",
          error: e.message,
        });
      }

      // Notify customer their return pickup is assigned
      emitNotificationEvent(NOTIFICATION_EVENTS.RETURN_PICKUP_ASSIGNED, {
        orderId: order.orderId,
        customerId: order.customer,
        userId: order.customer,
        deliveryId: userId,
        data: { message: "A delivery partner has accepted your return pickup!" },
      });
    }

    return handleResponse(res, 200, "Return pickup accepted", order);
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

/* ===============================
   REJECT RETURN PICKUP (Delivery)
================================ */
export const rejectReturnPickup = async (req, res) => {
  try {
    const { orderId } = req.params;
    const { id: userId, role } = req.user;

    if (role !== "delivery" && role !== "admin") {
      return handleResponse(res, 403, "Access denied.");
    }

    const orderKey = orderMatchQueryFromRouteParam(orderId);
    const order = await Order.findOne(orderKey);

    if (!order) return handleResponse(res, 404, "Order not found");

    if (order.returnDeliveryBoy?.toString() !== userId) {
      // If it's a broadcast order, add to skippedBy
      if (!order.returnDeliveryBoy) {
        if (!order.skippedBy.includes(userId)) {
          order.skippedBy.push(userId);
          await order.save();
        }
        return handleResponse(res, 200, "Return pickup skipped");
      }
      return handleResponse(
        res,
        403,
        "You are not assigned to this return pickup.",
      );
    }

    if (order.returnStatus !== "return_pickup_assigned") {
      return handleResponse(res, 400, "Cannot reject in current status.");
    }

    order.returnDeliveryBoy = null;
    if (!order.skippedBy.includes(userId)) {
      order.skippedBy.push(userId);
    }
    order.returnStatus = "return_approved";
    await order.save();

    // Notify seller
    emitNotificationEvent(NOTIFICATION_EVENTS.RETURN_REJECTED, {
      orderId: order.orderId,
      sellerId: order.seller,
      customerId: order.customer,
      data: { reason: "Delivery partner rejected the pickup request." },
    });

    return handleResponse(res, 200, "Pickup rejected successfully.");
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

export const completeReturnAndRefund = async (order) => {
  if (!order) return null;
  if (order.returnStatus === "refund_completed") {
    return order;
  }
  if (order.returnStatus !== "qc_passed") {
    return order;
  }

  const grossReturnValue = Array.isArray(order.returnItems)
    ? order.returnItems.reduce(
        (sum, item) => sum + (item.price || 0) * (item.quantity || 0),
        0,
      )
    : 0;
  const discountRefund = computeProportionalDiscountRefund(order, grossReturnValue, order.returnItems);
  const refundAmount =
    order.returnRefundAmount != null && order.returnRefundAmount < grossReturnValue
      ? order.returnRefundAmount
      : discountRefund.customerRefundAmount;

  const commission = order.returnDeliveryCommission || 0;
  const walletRefundTotal = refundAmount;

  // 1. Credit customer wallet (full refund, even for COD)
  if (order.customer && walletRefundTotal > 0) {
    const customer = await User.findById(order.customer);
    if (customer) {
      customer.walletBalance = (customer.walletBalance || 0) + Number(walletRefundTotal.toFixed(2));
      await customer.save();

      await Transaction.create({
        user: customer._id,
        userModel: "User",
        order: order._id,
        type: "Refund",
        amount: Number(walletRefundTotal.toFixed(2)),
        status: "Settled",
        reference: `REF-WALLET-${order.orderId}`,
        meta: { orderId: order._id, type: "return_wallet" }
      });
    }
  }

  // 2. Reverse the credited seller settlement plus the return pickup charge. This is
  // idempotent and carries a shortfall into future settlements if funds were withdrawn.
  if (order.seller && (refundAmount > 0 || commission > 0)) {
    const reversal = await reverseSellerSettlementForOrder(order._id, {
      refundAmount,
      refundRatio: discountRefund.returnRatio,
      returnCharge: commission,
      reason: "Customer return accepted after delivery",
    });
    order = reversal.order;
  }

  if (order.paymentBreakdown && discountRefund.reversedTotal > 0) {
    order.paymentBreakdown.discountRefundSnapshot = {
      reversedTotal: discountRefund.reversedTotal,
      sellerShareReversed: discountRefund.sellerShareReversed,
      platformShareReversed: discountRefund.platformShareReversed,
      refundRatio: discountRefund.returnRatio,
      reversedAt: new Date(),
    };
  }

  // 3. Delivery partner earning for return pickup
  // Guard: commission is already credited at pickupOTP time (verifyReturnPickupOtp)
  // Only credit here if it wasn't already paid to prevent double payment
  const commissionAlreadyPaid = order.financeFlags?.returnPickupCommissionPaid;
  if (order.returnDeliveryBoy && commission > 0 && !commissionAlreadyPaid) {
    try {
      await walletService.creditWallet({
        ownerType: "DELIVERY_PARTNER",
        ownerId: order.returnDeliveryBoy,
        amount: commission,
        bucket: "available"
      });
    } catch (error) {
      logger.error("Failed to credit delivery boy", {
        scope: "ReturnFinance",
        deliveryBoyId: order.returnDeliveryBoy,
        error: error.message,
      });
    }

    await Transaction.create({
      user: order.returnDeliveryBoy,
      userModel: "Delivery",
      order: order._id,
      type: "Delivery Earning",
      amount: commission,
      status: "Settled",
      reference: `RET-DEL-${order.orderId}`,
    });
  }

  order.returnStatus = "refund_completed";
  if (order.payment) {
    order.payment.status = "refunded";
  }

  await order.save();

  // Seller credit note (seller's own CN series, linked to the original invoice number) plus
  // the GST-ledger rows. Non-blocking: the refund above has already completed and must not
  // be undone by a documentation failure; the call is idempotent so it can be re-run.
  try {
    await createCreditNoteForReturn(order, refundAmount);
  } catch (creditNoteErr) {
    logger.error("Credit note issuance failed after refund", {
      scope: "INVOICE",
      orderId: order.orderId,
      error: creditNoteErr.message,
    });
  }

  emitNotificationEvent(NOTIFICATION_EVENTS.REFUND_COMPLETED, {
    orderId: order.orderId,
    customerId: order.customer,
    userId: order.customer,
    sellerId: order.seller,
    deliveryId: order.returnDeliveryBoy,
    data: {
      refundAmount,
      returnDeliveryCommission: commission,
      isCOD: order.paymentMode === "COD"
    },
  });
  return order;
};

/* ===============================
   UPDATE RETURN STATUS (Delivery/Admin)
================================ */
export const updateReturnStatus = async (req, res) => {
  try {
    const { orderId } = req.params;
    const { returnStatus } = req.body || {};
    const { id: userId, role } = req.user;

    if (!returnStatus) {
      return handleResponse(res, 400, "returnStatus is required.");
    }

    const orderKey = orderMatchQueryFromRouteParam(orderId);
    if (!orderKey) {
      return handleResponse(res, 404, "Order not found");
    }

    const order = await Order.findOne(orderKey);

    if (!order) {
      return handleResponse(res, 404, "Order not found");
    }

    const isAssignedReturnDelivery =
      role === "delivery" && order.returnDeliveryBoy?.toString() === userId;
    const isAdmin = role === "admin";

    if (!isAssignedReturnDelivery && !isAdmin) {
      return handleResponse(
        res,
        403,
        "Access denied. You are not authorized to update this return.",
      );
    }

    const oldStatus = order.returnStatus;
    const allowedStatuses = [
      "return_pickup_assigned",
      "return_in_transit",
      "returned",
    ];

    if (!allowedStatuses.includes(returnStatus)) {
      return handleResponse(res, 400, "Invalid returnStatus value.");
    }

    // Only allow forward transitions
    const orderOf = (s) =>
      s === "return_pickup_assigned"
        ? 1
        : s === "return_in_transit"
          ? 2
          : s === "returned"
            ? 3
            : 0;

    if (orderOf(returnStatus) < orderOf(oldStatus)) {
      return handleResponse(res, 400, "Return status cannot move backwards.");
    }

    const now = new Date();

    if (returnStatus === "return_in_transit") {
      order.returnStatus = "return_in_transit";
      if (!order.returnPickedAt) {
        order.returnPickedAt = now;
      }
      await order.save();
      return handleResponse(res, 200, "Return status updated", order);
    }

    if (returnStatus === "returned") {
      order.returnStatus = "returned";
      if (!order.returnDeliveredBackAt) {
        order.returnDeliveredBackAt = now;
      }
      await order.save();
      await reverseSellerSettlementForOrder(order._id, {
        refundAmount: order.returnRefundAmount,
        returnCharge: order.returnDeliveryCommission,
        reason: "Order marked returned after customer complaint",
        actorId: userId,
      });
      return handleResponse(res, 200, "Return received", order);
    }

    order.returnStatus = returnStatus;
    await order.save();

    return handleResponse(res, 200, "Return status updated", order);
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

/* ===============================
   GET SELLER ORDERS
================================ */
export const getSellerOrders = async (req, res) => {
  try {
    const { id: userId, role } = req.user;
    const { startDate, endDate, status: statusParam, search } = req.query;

    const { page, limit, skip } = getPagination(req, {
      defaultLimit: 25,
      maxLimit: 100,
    });

    const { orders, total, summary } = await fetchSellerOrdersPage({
      role,
      userId,
      statusParam,
      startDate,
      endDate,
      search,
      skip,
      limit,
    });


    return handleResponse(
      res,
      200,
      role === "admin" ? "All orders fetched" : "Seller orders fetched",
      {
        items: orders,
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
        summary,
      },
    );
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

/* ===============================
   GET AVAILABLE ORDERS (Delivery Boy)
================================ */
export const getAvailableOrders = async (req, res) => {
  try {
    const { id: userId, role } = req.user;

    if (role !== "delivery" && role !== "admin") {
      return handleResponse(
        res,
        403,
        "Access denied. Only delivery partners can view available orders.",
      );
    }

    const { requiresLocation, orders } = await fetchAvailableOrdersForDelivery({
      userId,
      requestedLimit: req.query.limit,
      type: req.query.type || "delivery",
    });

    if (requiresLocation) {
      return handleResponse(
        res,
        200,
        "Update your location to see nearby orders",
        [],
      );
    }

    return handleResponse(
      res,
      200,
      orders.length > 0 ? "Available orders fetched" : "No orders found",
      orders,
    );
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

/* ===============================
   ACCEPT ORDER (Delivery Boy)
================================ */
export const acceptOrder = async (req, res) => {
  try {
    const orderId = decodeURIComponent(String(req.params.orderId || "")).trim();
    const userId = req.user?.id ?? req.user?._id;
    const { role } = req.user;

    if (!userId) {
      return handleResponse(res, 401, "Invalid or incomplete token");
    }

    if (role !== "delivery" && role !== "admin") {
      return handleResponse(res, 403, "Access denied.");
    }

    const orderKey = orderMatchQueryFromRouteParam(orderId);
    if (!orderKey) {
      return handleResponse(res, 404, "Order not found");
    }

    const order = await Order.findOne(orderKey);

    if (!order) {
      return handleResponse(res, 404, "Order not found");
    }

    if (order.workflowVersion >= 2) {
      try {
        const idem = req.headers["idempotency-key"];
        const { order: updated, duplicate } = await deliveryAcceptAtomic(
          userId,
          order.orderId,
          idem,
        );
        return handleResponse(
          res,
          200,
          duplicate ? "Already accepted" : "Order accepted successfully",
          updated,
        );
      } catch (e) {
        return handleResponse(res, e.statusCode || 500, e.message);
      }
    }

    if (order.deliveryBoy) {
      return handleResponse(
        res,
        400,
        "Order already assigned to another delivery partner",
      );
    }

    if (role === "delivery") {
      try {
        await assertRiderHasCapacity(userId);
      } catch (e) {
        return handleResponse(res, e.statusCode || 500, e.message);
      }
    }

    order.deliveryBoy = userId;
    if (order.status === "pending") {
      order.status = "confirmed";
    }

    await order.save();
    emitNotificationEvent(NOTIFICATION_EVENTS.DELIVERY_ASSIGNED, {
      orderId: order.orderId,
      deliveryId: userId,
      customerId: order.customer,
      sellerId: order.seller,
    });

    return handleResponse(res, 200, "Order accepted successfully", order);
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

/* ===============================
   SKIP ORDER (Delivery Boy)
================================ */
export const skipOrder = async (req, res) => {
  try {
    const { orderId } = req.params;
    const { id: userId, role } = req.user;

    if (role !== "delivery" && role !== "admin") {
      return handleResponse(res, 403, "Access denied.");
    }

    const orderKey = orderMatchQueryFromRouteParam(orderId);
    if (!orderKey) {
      return handleResponse(res, 404, "Order not found");
    }

    const order = await Order.findOne(orderKey);

    if (!order) {
      return handleResponse(res, 404, "Order not found");
    }

    // Add user to skippedBy array if not already there
    if (order.workflowVersion >= 2) {
      if (order.workflowStatus !== WORKFLOW_STATUS.DELIVERY_SEARCH) {
        return handleResponse(
          res,
          400,
          "Order cannot be skipped in current state",
        );
      }
    }

    if (!order.skippedBy.includes(userId)) {
      order.skippedBy.push(userId);
      await order.save();
    }

    return handleResponse(res, 200, "Order skipped successfully");
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

/* ===============================
   UPLOAD RETURN PICKUP PROOF (Delivery)
================================ */
export const uploadReturnPickupProof = async (req, res) => {
  try {
    const { orderId } = req.params;
    const { id: userId, role } = req.user;
    const { images, condition, conditionNote } = req.body || {};

    if (role !== "delivery" && role !== "admin") {
      return handleResponse(res, 403, "Access denied.");
    }

    const orderKey = orderMatchQueryFromRouteParam(orderId);
    if (!orderKey) return handleResponse(res, 404, "Order not found");

    const order = await Order.findOne(orderKey);
    if (!order) return handleResponse(res, 404, "Order not found");

    if (role === "delivery" && order.returnDeliveryBoy?.toString() !== userId) {
      return handleResponse(res, 403, "Not assigned to this return pickup.");
    }

    if (order.returnStatus !== "return_pickup_assigned") {
      return handleResponse(
        res,
        400,
        "Proof can only be uploaded when status is return_pickup_assigned.",
      );
    }

    if (!Array.isArray(images) || images.length === 0) {
      return handleResponse(res, 400, "At least one image URL is required.");
    }

    const validConditions = ["good", "damaged", "suspicious"];
    if (condition && !validConditions.includes(condition)) {
      return handleResponse(res, 400, "Condition must be: good, damaged, or suspicious.");
    }

    order.returnPickupImages = images.slice(0, 10);
    if (condition) order.returnPickupCondition = condition;
    if (conditionNote) order.returnPickupConditionNote = String(conditionNote).trim().slice(0, 500);
    await order.save();

    return handleResponse(res, 200, "Pickup proof uploaded", {
      returnPickupImages: order.returnPickupImages,
      returnPickupCondition: order.returnPickupCondition,
    });
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};
export const getOrderTrackingState = async (req, res) => {
  try {
    const { orderId } = req.params;
    if (!orderId) {
      return handleResponse(res, 400, "Order ID is required");
    }

    let location = null;
    let route = null;

    // Redis hot state first — avoids Firebase timeout spam when RTDB is slow/down
    try {
      const { getActiveTrackingState } = await import(
        "../services/liveTrackingService.js"
      );
      const hot = await getActiveTrackingState(orderId);
      if (hot && Number.isFinite(Number(hot.lat)) && Number.isFinite(Number(hot.lng))) {
        location = {
          lat: Number(hot.lat),
          lng: Number(hot.lng),
          heading: hot.heading ?? hot.bearing ?? null,
          speed: hot.speed ?? null,
          accuracy: hot.accuracy ?? null,
          eta_seconds: hot.eta_seconds ?? null,
          distance_remaining: hot.distance_remaining ?? null,
          route_version: hot.route_version ?? null,
          lastUpdatedAt: hot.lastUpdatedAt || hot.timestamp || null,
          source: "redis",
        };
      }
    } catch {
      /* Redis optional */
    }

    // Firebase only if Redis had no location (or to fill route polyline)
    try {
      const trackingState = await getTrackingState(orderId);
      if (!location && trackingState?.location) {
        location = trackingState.location;
      }
      route = trackingState?.route || null;
    } catch (err) {
      // Soft-fail: socket/Firebase live feeds still work without bootstrap
      if (process.env.DEBUG_LOCATION_TRACKING === "true") {
        console.warn(
          `[getOrderTrackingState] Firebase bootstrap skipped for ${orderId}:`,
          err.message,
        );
      }
    }

    return handleResponse(res, 200, "Tracking state fetched", { location, route });
  } catch (error) {
    logger.error("Error fetching order tracking state:", error);
    return handleResponse(res, 500, "Internal server error");
  }
};

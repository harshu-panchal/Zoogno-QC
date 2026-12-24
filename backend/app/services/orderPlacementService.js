import mongoose from "mongoose";
import Cart from "../models/cart.js";
import { buildKey, invalidate } from "./cacheService.js";
import CheckoutGroup from "../models/checkoutGroup.js";
import Order from "../models/order.js";
import User from "../models/customer.js";
import Seller from "../models/seller.js";
import Transaction from "../models/transaction.js";
import Coupon from "../models/coupon.js";
import { WORKFLOW_STATUS, DEFAULT_SELLER_TIMEOUT_MS } from "../constants/orderWorkflow.js";
import { ORDER_PAYMENT_STATUS } from "../constants/finance.js";
import { freezeFinancialSnapshot } from "./finance/orderFinanceService.js";
import {
  generateUniqueCheckoutGroupId,
  generateUniquePublicOrderId,
} from "./orderIdService.js";
import { afterPlaceOrderV2 } from "./orderWorkflowService.js";
import {
  computeStockReservationWindow,
  reserveStockForItems,
} from "./stockService.js";
import { isLowStockAlertsEnabled } from "./lowStockAlertService.js";
import {
  checkIdempotency,
  acquireIdempotencyLock,
  storeIdempotencyResult,
  storeIdempotencyError,
  releaseIdempotencyLock,
  isRetryableError,
  validateIdempotencyKey,
} from "./idempotencyService.js";
import { assertZoneServiceable } from "./customerVisibilityService.js";
import { buildCheckoutPricingSnapshot } from "./checkoutPricingService.js";
import { reserveOfferBudgetAtomic } from "./bestOfferService.js";
import {
  attachPendingChargesToSnapshot,
  claimChargesForOrder,
  notifyChargesApplied,
} from "./customerUnreachable/customerUnreachableService.js";
import { emitNotificationEvent } from "../modules/notifications/notification.emitter.js";
import { resolveDeliveryAddress } from "../utils/placeOfSupply.js";
import { NOTIFICATION_EVENTS } from "../modules/notifications/notification.constants.js";
import * as logger from "./logger.js";

const IDEMPOTENCY_RECORD_TTL_MS = 24 * 60 * 60 * 1000;

function normalizePaymentMode(raw) {
  const mode = String(raw || "COD").trim().toUpperCase();
  if (mode === "WALLET") return "WALLET";
  return mode === "ONLINE" ? "ONLINE" : "COD";
}

function normalizeAddress(address = {}) {
  const normalized = { ...(address || {}) };
  if (address?.location) {
    const lat = Number(address.location.lat);
    const lng = Number(address.location.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      delete normalized.location;
    } else {
      normalized.location = { lat, lng };
    }
  }
  return { ...normalized, ...resolveOrderAddressState(address) };
}

const ADDRESS_PROBLEM_MESSAGE = {
  PIN_MISSING: "Please enter the 6-digit PIN code of the delivery address.",
  STATE_MISSING: "Please select the State of the delivery address.",
  STATE_UNKNOWN: "Please select the State of the delivery address from the list.",
  PIN_STATE_MISMATCH: "The PIN code does not belong to the selected State. Please check the delivery address.",
};

/**
 * Delivery State + PIN for the order (the GST Place of Supply of goods and fees).
 *
 * A client that confirms them (sends `stateCode` or `pincode`, as the web checkout does) must
 * send a valid 6-digit PIN and a State that matches it, or the order is refused with a clear
 * message. An older client that sends neither keeps working: the PIN read from the address
 * text is stored, but no stateCode, so its GST stays on the seller-State rule.
 */
export function resolveOrderAddressState(address = {}) {
  const confirmed = Boolean(address?.stateCode || address?.pincode);
  const r = resolveDeliveryAddress(address || {});
  if (confirmed) {
    if (r.problems.length) {
      const err = new Error(ADDRESS_PROBLEM_MESSAGE[r.problems[0]] || "Please check the delivery address.");
      err.statusCode = 400;
      err.code = `ADDRESS_${r.problems[0]}`;
      throw err;
    }
    return { pincode: r.pincode, stateCode: r.stateCode, state: r.state, stateConfirmed: true };
  }
  return {
    pincode: r.pincode || undefined,
    stateCode: undefined,
    state: typeof address?.state === "string" ? address.state.trim() : address?.state,
    stateConfirmed: false,
  };
}

function mapOrderItemsForPersistence(hydratedItems = []) {
  return hydratedItems.map((item) => ({
    product: item.productId,
    name: item.productName,
    quantity: item.quantity,
    price: item.price,
    mrp: item.mrp,
    variantSlot: String(item.variantSku || item.variantSlot || "").trim() || undefined,
    variantName: String(item.variantName || item.variantSku || item.variantSlot || "").trim() || undefined,
    image: item.image || "",
    hsnCode: item.hsnCode,
    gstRate: item.productGstRate,
    upcNumber: item.upcNumber,
  }));
}

function placementSource(payload = {}) {
  return Array.isArray(payload.items) && payload.items.length > 0
    ? "DIRECT_ITEMS"
    : "CART";
}

function toPlain(doc) {
  if (!doc) return doc;
  if (typeof doc.toObject === "function") return doc.toObject();
  return doc;
}

function buildResultPayload({ checkoutGroup, orders }) {
  const plainGroup = toPlain(checkoutGroup);
  const plainOrders = Array.isArray(orders) ? orders.map((item) => toPlain(item)) : [];
  return {
    checkoutGroup: plainGroup,
    orders: plainOrders,
    order: plainOrders[0] || null,
  };
}

async function findExistingCheckoutByIdempotency(customerId, idempotencyKey) {
  if (!idempotencyKey) return null;

  const checkoutGroup = await CheckoutGroup.findOne({
    customer: customerId,
    "placement.idempotencyKey": idempotencyKey,
  }).lean();
  if (checkoutGroup) {
    const orders = await Order.find({
      checkoutGroupId: checkoutGroup.checkoutGroupId,
    })
      .sort({ checkoutGroupIndex: 1, createdAt: 1 })
      .lean();
    return { checkoutGroup, orders };
  }

  const legacyOrder = await Order.findOne({
    customer: customerId,
    "placement.idempotencyKey": idempotencyKey,
  }).lean();
  if (!legacyOrder) return null;
  return {
    checkoutGroup: null,
    orders: [legacyOrder],
  };
}

async function resolveOrderItemsInput({
  payload,
  customerId,
  session,
}) {
  let orderItemsInput = Array.isArray(payload.items) ? payload.items.filter(Boolean) : [];
  if (orderItemsInput.length > 0) {
    return {
      orderItemsInput,
      source: "DIRECT_ITEMS",
      cartDocument: null,
    };
  }

  const cart = await Cart.findOne({ customerId }, null, { session });
  if (!cart || !Array.isArray(cart.items) || cart.items.length === 0) {
    const err = new Error("Cannot place order with empty cart");
    err.statusCode = 400;
    throw err;
  }

  orderItemsInput = cart.items.map((item) => ({
    product: item.productId,
    variantSku: String(item.variantSku || "").trim(),
    quantity: item.quantity,
  }));
  return {
    orderItemsInput,
    source: "CART",
    cartDocument: cart,
  };
}

async function consumeCartItems({
  customerId,
  source,
  orderItemsInput,
  session,
  cartDocument = null,
}) {
  if (source === "CART") {
    const cart = cartDocument || (await Cart.findOne({ customerId }, null, { session }));
    if (!cart) return;
    cart.items = [];
    await cart.save({ session });
    await invalidate(buildKey("cart", "customer", String(customerId)));
    return;
  }

  const cart = cartDocument || (await Cart.findOne({ customerId }, null, { session }));
  if (!cart || !Array.isArray(cart.items) || cart.items.length === 0) {
    return;
  }

  const requestedQtyByLineKey = new Map();
  for (const item of orderItemsInput || []) {
    const productId = String(item.product || item.productId || "");
    if (!productId) continue;
    const variantSku = String(item.variantSku || item.variantSlot || "").trim();
    const quantity = Math.max(Number(item.quantity || 0), 0);
    if (!quantity) continue;
    const key = `${productId}::${variantSku || ""}`;
    requestedQtyByLineKey.set(key, (requestedQtyByLineKey.get(key) || 0) + quantity);
  }

  const remaining = [];
  for (const cartItem of cart.items) {
    const productId = String(cartItem.productId);
    const variantSku = String(cartItem.variantSku || "").trim();
    const key = `${productId}::${variantSku || ""}`;
    const requested = requestedQtyByLineKey.get(key) || 0;
    if (requested <= 0) {
      remaining.push(cartItem);
      continue;
    }
    const quantityLeft = Number(cartItem.quantity || 0) - requested;
    if (quantityLeft > 0) {
      remaining.push({
        productId: cartItem.productId,
        variantSku,
        quantity: quantityLeft,
      });
    }
    requestedQtyByLineKey.delete(key);
  }

  cart.items = remaining;
  await cart.save({ session });
  await invalidate(buildKey("cart", "customer", String(customerId)));
}

function buildCheckoutGroupStatus(paymentMode) {
  return paymentMode === "ONLINE" ? "PAYMENT_PENDING" : "CREATED";
}

function buildCheckoutGroupPaymentStatus(paymentMode) {
  if (paymentMode === "WALLET") return ORDER_PAYMENT_STATUS.PAID;
  return paymentMode === "ONLINE"
    ? ORDER_PAYMENT_STATUS.CREATED
    : ORDER_PAYMENT_STATUS.PENDING_CASH_COLLECTION;
}

export async function placeOrderAtomic({
  customerId,
  payload,
  idempotencyKey = null,
  retryCount = 0,
}) {
  const normalizedPayload = {
    ...(payload || {}),
    paymentMode: normalizePaymentMode(payload?.paymentMode),
  };
  // Refuse a wrong delivery State / PIN before any lock or idempotency record, so the
  // customer can correct it and place the order again.
  resolveOrderAddressState(normalizedPayload.address);

  if (idempotencyKey) {
    if (!validateIdempotencyKey(idempotencyKey)) {
      const error = new Error("Invalid idempotency key format");
      error.statusCode = 400;
      throw error;
    }

    const idempotencyCheck = await checkIdempotency(idempotencyKey, normalizedPayload);
    if (idempotencyCheck.exists && !idempotencyCheck.checksumMismatch) {
      if (idempotencyCheck.result.status === "error") {
        const error = new Error(idempotencyCheck.result.error.message);
        error.statusCode = idempotencyCheck.result.error.statusCode || 500;
        throw error;
      }
      return {
        ...idempotencyCheck.result.data,
        duplicate: true,
      };
    }
    if (idempotencyCheck.checksumMismatch) {
      const error = new Error("Idempotency key reused with different payload");
      error.statusCode = 422;
      throw error;
    }
    if (idempotencyCheck.inProgress) {
      const error = new Error("Request is being processed");
      error.statusCode = 409;
      throw error;
    }

    const lockAcquired = await acquireIdempotencyLock(idempotencyKey);
    if (!lockAcquired) {
      const error = new Error("Request is being processed");
      error.statusCode = 409;
      throw error;
    }
  }

  const existingByIdempotency = await findExistingCheckoutByIdempotency(customerId, idempotencyKey);
  if (existingByIdempotency) {
    const existingResult = buildResultPayload({
      checkoutGroup: existingByIdempotency.checkoutGroup,
      orders: existingByIdempotency.orders,
    });
    if (idempotencyKey) {
      await storeIdempotencyResult(idempotencyKey, existingResult, normalizedPayload);
    }
    return { ...existingResult, duplicate: true };
  }

  const session = await mongoose.startSession();
  try {
    session.startTransaction({
      readConcern: { level: "snapshot" },
      writeConcern: { w: "majority" },
      maxCommitTimeMS: parseInt(process.env.CHECKOUT_TRANSACTION_TIMEOUT_MS || "20000", 10),
    });

    const paymentMode = normalizePaymentMode(normalizedPayload.paymentMode);
    const normalizedAddress = normalizeAddress(normalizedPayload.address);
    // Admin can switch a zone off: products stay browsable but orders are refused.
    await assertZoneServiceable(normalizedAddress?.location);
    const idempotencyKeyExpiry = idempotencyKey
      ? new Date(Date.now() + IDEMPOTENCY_RECORD_TTL_MS)
      : null;
    const source = placementSource(normalizedPayload);
    let walletAmount = Math.max(0, Number(normalizedPayload.walletAmount || 0));
    const tipAmount = Math.max(0, Number(normalizedPayload.tipAmount || 0));

    // 1. Fetch user and validate wallet
    const user = await User.findById(customerId).session(session);
    if (walletAmount > 0) {
      if (!user) throw new Error("User not found");
      if (user.walletBalance < walletAmount) {
        throw new Error("Insufficient wallet balance");
      }
    }

    if (user && normalizedAddress && normalizedAddress.address) {
      const isExisting = Array.isArray(user.addresses) && user.addresses.some(
        (a) => a.fullAddress === normalizedAddress.address
      );
      if (!isExisting) {
        let label = String(normalizedAddress.type || "other").toLowerCase();
        if (!["home", "work", "other"].includes(label)) label = "other";
        
        if (!Array.isArray(user.addresses)) {
          user.addresses = [];
        }
        
        user.addresses.push({
          label,
          fullAddress: normalizedAddress.address,
          landmark: normalizedAddress.landmark || "",
          city: normalizedAddress.city || "",
          state: normalizedAddress.state || "",
          pincode: normalizedAddress.pincode || "",
          location: normalizedAddress.location || undefined,
        });
        await user.save({ session });
      }
    }

    const {
      orderItemsInput,
      source: resolvedSource,
      cartDocument,
    } = await resolveOrderItemsInput({
      payload: normalizedPayload,
      customerId,
      session,
    });

    const pricingSnapshot = await buildCheckoutPricingSnapshot({
      orderItems: orderItemsInput,
      address: normalizedAddress,
      tipAmount,
      discountTotal: Math.max(0, Number(normalizedPayload.discountTotal || 0)),
      couponCode: normalizedPayload.couponCode,
      customerId,
      session,
    });

    // Customer Unreachable module: add any pending charge as a separate, visible line.
    const unreachableRecovery = await attachPendingChargesToSnapshot(pricingSnapshot, customerId, { session });

    const sellerIdsInSnapshot =pricingSnapshot.sellerBreakdownEntries.map(e => e.sellerId);
    const sellersStatus = await Seller.find({ _id: { $in: sellerIdsInSnapshot } }).select("isOnline").lean().session(session);
    for (const seller of sellersStatus) {
      if (seller.isOnline === false) {
        const err = new Error("One or more stores in your order are currently offline and not accepting orders");
        err.statusCode = 400;
        throw err;
      }
    }

    if (paymentMode === "WALLET") {
      walletAmount = pricingSnapshot.aggregateBreakdown.grandTotal;
      if (user.walletBalance < walletAmount) {
        const err = new Error("Insufficient wallet balance");
        err.statusCode = 400;
        throw err;
      }
    }

    if (pricingSnapshot.sellerCount > 1 && process.env.NODE_ENV !== "test") {
      const err = new Error("Order cannot contain products from multiple sellers");
      err.statusCode = 400;
      throw err;
    }

    // Atomically reserve platform budget for any platform-funded Best Offer inside this transaction
    for (const entry of pricingSnapshot.sellerBreakdownEntries) {
      const spent = Number(entry?.breakdown?.offerBudgetSpent || 0);
      const offerId = entry?.breakdown?.offerSnapshot?.offerId;
      const budgetDateKey = entry?.breakdown?.offerSnapshot?.budgetDateKey;
      if (spent > 0 && offerId) {
        await reserveOfferBudgetAtomic({
          offerId,
          amount: spent,
          todayKey: budgetDateKey,
          session,
        });
      }
    }

    const checkoutGroupId = await generateUniqueCheckoutGroupId({ session });
    const checkoutReservation = computeStockReservationWindow(paymentMode);
    const checkoutGroup = new CheckoutGroup({
      checkoutGroupId,
      customer: customerId,
      paymentMode,
      paymentStatus: buildCheckoutGroupPaymentStatus(paymentMode),
      status: buildCheckoutGroupStatus(paymentMode),
      stockReservation: checkoutReservation,
      pricingSummary: pricingSnapshot.aggregateBreakdown,
      walletAmount,
      sellerCount: pricingSnapshot.sellerCount,
      itemCount: pricingSnapshot.itemCount,
      addressSnapshot: normalizedAddress,
      placement: {
        idempotencyKey: idempotencyKey || undefined,
        idempotencyKeyExpiry,
        createdFrom: resolvedSource || source,
      },
      expiresAt: checkoutReservation.expiresAt || null,
      metadata: {
        timeSlot: normalizedPayload.timeSlot || "now",
        tipAmount,
      },
    });
    await checkoutGroup.save({ session });

    const orders = [];
    const pendingLowStockAlerts = [];
    const sellerTimeoutMs = DEFAULT_SELLER_TIMEOUT_MS();
    const shouldStartSellerWorkflow = paymentMode === "COD" || paymentMode === "WALLET";

    for (let index = 0; index < pricingSnapshot.sellerBreakdownEntries.length; index += 1) {
      const entry = pricingSnapshot.sellerBreakdownEntries[index];
      const orderId = await generateUniquePublicOrderId({ session });
      const orderReservation = computeStockReservationWindow(paymentMode);
      const sellerPendingUntil = shouldStartSellerWorkflow
        ? new Date(Date.now() + sellerTimeoutMs)
        : null;
      const orderExpiresAt = orderReservation.expiresAt || sellerPendingUntil || null;

      const sellerLowStockAlerts = await reserveStockForItems({
        items: entry.items,
        sellerId: entry.sellerId,
        orderId,
        session,
        paymentMode,
      });
      if (Array.isArray(sellerLowStockAlerts) && sellerLowStockAlerts.length > 0) {
        pendingLowStockAlerts.push(...sellerLowStockAlerts);
      }

      const orderGrandTotal = Number(entry.breakdown?.grandTotal || 0);
      const groupGrandTotal = Number(pricingSnapshot.aggregateBreakdown?.grandTotal || 1);
      const proportionateWallet = (orderGrandTotal / groupGrandTotal) * walletAmount;

      const order = new Order({
        orderId,
        customer: customerId,
        seller: entry.sellerId,
        items: mapOrderItemsForPersistence(entry.items),
        address: normalizedAddress,
        paymentMode,
        paymentStatus:
          paymentMode === "WALLET" ? ORDER_PAYMENT_STATUS.PAID :
          paymentMode === "ONLINE"
            ? ORDER_PAYMENT_STATUS.CREATED
            : ORDER_PAYMENT_STATUS.PENDING_CASH_COLLECTION,
        payment: {
          method: paymentMode === "WALLET" ? "wallet" : paymentMode === "ONLINE" ? "online" : "cash",
          status: paymentMode === "WALLET" ? "completed" : "pending",
        },
        pricing: {
          ...entry.breakdown, // This might overwrite fields, be careful
          tip: entry.breakdown.tipTotal,
          total: entry.breakdown.grandTotal,
          walletAmount: proportionateWallet,
        },
        status: "pending",
        orderStatus: "pending",
        timeSlot: normalizedPayload.timeSlot || "now",
        restaurantNote: String(normalizedPayload.restaurantNote || "").trim(),
        dontSendCutlery: Boolean(normalizedPayload.dontSendCutlery),
        workflowVersion: 2,
        workflowStatus: shouldStartSellerWorkflow
          ? WORKFLOW_STATUS.SELLER_PENDING
          : WORKFLOW_STATUS.CREATED,
        sellerPendingExpiresAt: sellerPendingUntil,
        expiresAt: orderExpiresAt,
        stockReservation: orderReservation,
        checkoutGroupId,
        checkoutGroupSize: pricingSnapshot.sellerCount,
        checkoutGroupIndex: index,
        placement: {
          idempotencyKey: idempotencyKey || undefined,
          idempotencyKeyExpiry,
          createdFrom: resolvedSource || source,
        },
        settlementStatus: {
          overall: "PENDING",
          sellerPayout: "NOT_APPLICABLE",
          riderPayout: "NOT_APPLICABLE",
          adminEarningCredited: false,
        },
      });

      freezeFinancialSnapshot(order, entry.breakdown);
      if (unreachableRecovery && index === 0) {
        order.unreachableRecovery = {
          amount: unreachableRecovery.amount,
          chargeIds: unreachableRecovery.chargeIds,
        };
      }
      await order.save({ session });
      if (unreachableRecovery && index === 0) {
        await claimChargesForOrder({ chargeIds: unreachableRecovery.chargeIds, order, session });
      }
      orders.push(order);
    }

    checkoutGroup.orderIds = orders.map((order) => order._id);
    checkoutGroup.publicOrderIds = orders.map((order) => order.orderId);
    checkoutGroup.sellerBreakdown = orders.map((order, index) => ({
      seller: order.seller,
      order: order._id,
      publicOrderId: order.orderId,
      itemCount: order.items.reduce((sum, item) => sum + Number(item.quantity || 0), 0),
      subtotal: Number(order.paymentBreakdown?.productSubtotal || 0),
      sellerPayout: Number(order.paymentBreakdown?.sellerPayoutTotal || 0),
      riderTipAmount: Number(order.paymentBreakdown?.riderTipAmount || 0),
      adminCommission: Number(order.paymentBreakdown?.adminProductCommissionTotal || 0),
      grandTotal: Number(order.paymentBreakdown?.grandTotal || 0),
    }));
    await checkoutGroup.save({ session });

    // Deduct wallet balance if used
    if (walletAmount > 0) {
      user.walletBalance -= walletAmount;
      await user.save({ session });

      await Transaction.create([{
        user: customerId,
        userModel: "User",
        type: "Wallet Payment",
        amount: -walletAmount,
        status: "Settled",
        reference: `WLT-CHOUT-${checkoutGroupId}`,
        meta: { checkoutGroupId }
      }], { session });
    }

    const transactionRows = orders.map((order) => ({
      user: order.seller,
      userModel: "Seller",
      order: order._id,
      type: "Order Payment",
      amount: Number(order.paymentBreakdown?.sellerPayoutTotal || order.pricing?.sellerPayoutTotal || order.paymentBreakdown?.grandTotal || order.pricing?.total || 0),
      status: "Pending",
      reference: order.orderId,
      meta: {
        checkoutGroupId,
      },
    }));
    if (transactionRows.length > 0) {
      await Transaction.create(transactionRows, { session, ordered: true });
    }

    await consumeCartItems({
      customerId,
      source: resolvedSource || source,
      orderItemsInput,
      session,
      cartDocument,
    });

    await session.commitTransaction();

    if (unreachableRecovery) {
      notifyChargesApplied(orders[0], unreachableRecovery.amount);
    }

    // Increment coupon usedCount after successful order placement (outside transaction — best effort)
    const couponId = normalizedPayload.couponId;
    if (couponId) {
      Coupon.findByIdAndUpdate(couponId, { $inc: { usedCount: 1 } }).catch(() => {});
    }

    const resultPayload = buildResultPayload({
      checkoutGroup,
      orders,
    });

    if (idempotencyKey) {
      await storeIdempotencyResult(idempotencyKey, resultPayload, normalizedPayload);
    }

    if (shouldStartSellerWorkflow) {
      for (const order of orders) {
        void afterPlaceOrderV2(order).catch((error) => {
          logger.warn("[placeOrderAtomic] afterPlaceOrderV2 failed", {
            orderId: order.orderId,
            message: error.message,
          });
        });
      }
    }

    if (shouldStartSellerWorkflow) {
      for (const order of orders) {
        emitNotificationEvent(NOTIFICATION_EVENTS.ORDER_PLACED, {
          orderId: order.orderId,
          checkoutGroupId,
          customerId,
          userId: customerId,
        });
        if (order.seller) {
          emitNotificationEvent(NOTIFICATION_EVENTS.NEW_ORDER, {
            orderId: order.orderId,
            checkoutGroupId,
            sellerId: order.seller,
            customerId,
          });
        }
      }
    }

    if (pendingLowStockAlerts.length > 0 && await isLowStockAlertsEnabled()) {
      pendingLowStockAlerts.forEach((alertPayload) => {
        emitNotificationEvent(NOTIFICATION_EVENTS.LOW_STOCK_ALERT, alertPayload);
      });
    }

    return { ...resultPayload, duplicate: false };
  } catch (error) {
    await session.abortTransaction();

    if (idempotencyKey) {
      if (isRetryableError(error)) {
        await releaseIdempotencyLock(idempotencyKey);
      } else {
        await storeIdempotencyError(idempotencyKey, error, normalizedPayload);
      }
    }

    if (error?.code === 11000) {
      if (idempotencyKey) {
        const existing = await findExistingCheckoutByIdempotency(customerId, idempotencyKey);
        if (existing) {
          const existingResult = buildResultPayload({
            checkoutGroup: existing.checkoutGroup,
            orders: existing.orders,
          });
          await storeIdempotencyResult(idempotencyKey, existingResult, normalizedPayload);
          return { ...existingResult, duplicate: true };
        }
      }

      if (retryCount < 2 && /orderId|checkoutGroupId/i.test(String(error.message || ""))) {
        return placeOrderAtomic({
          customerId,
          payload: normalizedPayload,
          idempotencyKey,
          retryCount: retryCount + 1,
        });
      }
    }

    throw error;
  } finally {
    session.endSession();
  }
}

export default {
  placeOrderAtomic,
};

import Order from "../models/order.js";
import Delivery from "../models/delivery.js";
import Seller from "../models/seller.js";
import Customer from "../models/customer.js";
import Zone from "../models/zone.js";
import CheckoutGroup from "../models/checkoutGroup.js";
import QRPaperBag from "../models/qrPaperBag.js";
import Basket from "../models/basket.js";
import OrderOtp from "../models/orderOtp.js";
import { WORKFLOW_STATUS } from "../constants/orderWorkflow.js";
import { distanceMeters } from "../utils/geoUtils.js";
import { redactRiderPrivateFields } from "../utils/riderPrivacy.js";
import {
  orderMatchQueryFlexible,
} from "../utils/orderLookup.js";
import { buildKey, getOrSet, getTTL } from "./cacheService.js";
import { resolveWorkflowStatus } from "./orderWorkflowService.js";
import { getDeliveryPartnerIdsWithinSellerRadius } from "./deliveryNearbyService.js";
import logger from "./logger.js";
import mongoose from "mongoose";
import { getRiderCapacity } from "./riderCapacityService.js";

function svcErr(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function refToIdString(ref) {
  if (ref == null) return "";
  if (typeof ref === "object" && ref._id != null) return String(ref._id);
  return String(ref);
}

function normalizeSellerStatusFilter(statusParam) {
  if (!statusParam || statusParam === "all") {
    return {};
  }

  if (statusParam === "pending") {
    return { status: "pending" };
  }
  if (statusParam === "processed") {
    return { status: { $in: ["confirmed", "packed"] } };
  }
  if (statusParam === "out-for-delivery") {
    return { status: "out_for_delivery" };
  }
  if (statusParam === "delivered") {
    return { status: "delivered" };
  }
  if (statusParam === "cancelled") {
    return { status: "cancelled" };
  }
  if (statusParam === "returned") {
    return { returnStatus: { $ne: "none" } };
  }

  return {};
}

function appendDateRange(query, { startDate, endDate }) {
  if (!startDate && !endDate) {
    return query;
  }

  const range = {};
  if (startDate) {
    range.$gte = new Date(startDate);
  }
  if (endDate) {
    const end = new Date(endDate);
    end.setHours(23, 59, 59, 999);
    range.$lte = end;
  }

  return {
    ...query,
    createdAt: range,
  };
}

function unpaidOnlineHiddenFromSeller() {
  return {
    $nor: [
      {
        paymentMode: "ONLINE",
        paymentStatus: { $nin: ["PAID"] },
      },
      {
        "payment.method": "online",
        paymentStatus: { $nin: ["PAID"] },
      },
      {
        paymentMode: "ONLINE",
        workflowStatus: "CREATED",
      },
    ],
  };
}

export function buildSellerOrdersQuery({
  role,
  userId,
  statusParam,
  startDate,
  endDate,
}) {
  const base = role === "admin" ? {} : { seller: new mongoose.Types.ObjectId(userId) };
  const visibility = role === "admin" ? {} : unpaidOnlineHiddenFromSeller();
  const withStatus = {
    ...base,
    ...visibility,
    ...normalizeSellerStatusFilter(statusParam),
  };
  return appendDateRange(withStatus, { startDate, endDate });
}

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Builds the server-side search filter for the seller/admin orders list.
 *
 * Matches the search box's promise ("Order ID, Customer, or Shop"): a case-insensitive
 * regex on the order's own orderId/merchantOrderId, plus resolved customer-name and
 * seller-shop-name matches. Returns null when there is nothing to search, so the caller
 * leaves the base query untouched. This must run on the server because the list is
 * paginated - the old client-only filter could only see the current page.
 */
async function buildOrderSearchFilter(search) {
  const term = String(search || "").trim();
  if (!term) return null;

  const rx = new RegExp(escapeRegex(term), "i");
  const [customers, sellers] = await Promise.all([
    Customer.find({ name: rx }).select("_id").limit(200).lean(),
    Seller.find({ shopName: rx }).select("_id").limit(200).lean(),
  ]);

  const or = [{ orderId: rx }, { merchantOrderId: rx }];
  if (customers.length) {
    or.push({ customer: { $in: customers.map((c) => c._id) } });
  }
  if (sellers.length) {
    or.push({ seller: { $in: sellers.map((s) => s._id) } });
  }

  return { $or: or };
}

export async function fetchSellerOrdersPage({
  role,
  userId,
  statusParam,
  startDate,
  endDate,
  search,
  skip,
  limit,
}) {
  const baseQuery = buildSellerOrdersQuery({
    role,
    userId,
    statusParam,
    startDate,
    endDate,
  });

  // AND the search filter onto the role/status/date-scoped base query so pagination,
  // counts and summary all reflect the search - not just the rows on the current page.
  const searchFilter = await buildOrderSearchFilter(search);
  const query = searchFilter ? { $and: [baseQuery, searchFilter] } : baseQuery;

  const [orders, total, summaryRows] = await Promise.all([
    Order.find(query)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .populate("customer", "name phone")
      .populate("items.product", "name mainImage price salePrice variants")
      .populate("deliveryBoy", "name phone profileImage documents averageRating")
      .populate("seller", "shopName shopImage name address locality city state pincode gstin cinNumber panNumber documents tradeLicenseNumber")
      .lean(),
    Order.countDocuments(query),
    Order.aggregate([
      { $match: query },
      {
        $group: {
          _id: null,
          totalOrders: { $sum: 1 },
          totalAmount: { $sum: { $ifNull: ["$pricing.total", 0] } },
          pending: {
            $sum: { $cond: [{ $eq: ["$status", "pending"] }, 1, 0] },
          },
          confirmed: {
            $sum: { $cond: [{ $eq: ["$status", "confirmed"] }, 1, 0] },
          },
          packed: {
            $sum: { $cond: [{ $eq: ["$status", "packed"] }, 1, 0] },
          },
          outForDelivery: {
            $sum: { $cond: [{ $eq: ["$status", "out_for_delivery"] }, 1, 0] },
          },
          delivered: {
            $sum: { $cond: [{ $eq: ["$status", "delivered"] }, 1, 0] },
          },
          cancelled: {
            $sum: { $cond: [{ $eq: ["$status", "cancelled"] }, 1, 0] },
          },
          returned: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $ne: ["$returnStatus", null] },
                    { $ne: ["$returnStatus", ""] },
                    { $ne: ["$returnStatus", "none"] },
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
    ]),
  ]);

  orders.forEach((o) => redactRiderPrivateFields(o, { role, userId }));

  // Orders still looking for a rider show "N riders nearby" - count the riders a broadcast
  // reaches right now, once per seller (a seller's page is one seller; admin may have several).
  try {
    const searching = orders.filter(
      (o) => o.workflowVersion >= 2 && o.workflowStatus === WORKFLOW_STATUS.DELIVERY_SEARCH && !o.deliveryBoy,
    );
    const counts = new Map();
    for (const o of searching) {
      const sid = refToIdString(o.seller);
      if (!counts.has(sid)) {
        counts.set(
          sid,
          getDeliveryPartnerIdsWithinSellerRadius(sid).then((ids) => ids.length).catch(() => 0),
        );
      }
    }
    for (const o of searching) o.nearbyRiderCount = await counts.get(refToIdString(o.seller));
  } catch (e) {
    logger.warn("nearby rider count failed", { error: e.message });
  }

  const rawSummary = summaryRows?.[0] || {};
  const summary = {
    totalOrders: Number(rawSummary.totalOrders || 0),
    totalAmount: Number(rawSummary.totalAmount || 0),
    pending: Number(rawSummary.pending || 0),
    confirmed: Number(rawSummary.confirmed || 0),
    packed: Number(rawSummary.packed || 0),
    outForDelivery: Number(rawSummary.outForDelivery || 0),
    delivered: Number(rawSummary.delivered || 0),
    cancelled: Number(rawSummary.cancelled || 0),
    returned: Number(rawSummary.returned || 0),
  };
  summary.activeOrders =
    summary.pending +
    summary.confirmed +
    summary.packed +
    summary.outForDelivery;

  return {
    query,
    orders,
    total,
    summary,
  };
}

function parseAvailableOrdersLimit(requestedLimit) {
  const maxLimit = 50;
  const parsed = parseInt(requestedLimit, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return 20;
  }
  return Math.min(parsed, maxLimit);
}

async function resolveNearbySellerIds(deliveryPartner, userId) {
  // Find the active zone containing the delivery partner
  const zone = await Zone.findOne({
    isActive: true,
    location: {
      $geoIntersects: {
        $geometry: deliveryPartner.location,
      },
    },
  }).lean();

  if (!zone) {
    return { sellerIds: [], usedFallback: false };
  }

  // Find all sellers located in the same active zone
  const nearbySellers = await Seller.find({
    location: {
      $geoWithin: {
        $geometry: zone.location,
      },
    },
  })
    .select("_id")
    .lean();

  let sellerIds = nearbySellers.map((seller) => seller._id);
  let usedFallback = false;

  if (sellerIds.length === 0 && process.env.NODE_ENV !== "production") {
    const allSellers = await Seller.find({}).select("_id").lean();
    sellerIds = allSellers.map((seller) => seller._id);
    usedFallback = true;
    console.log(
      `DEV LOG - Zone search found 0 sellers in zone ${zone.name}. Bypassing zone check for Delivery Partner: ${userId}`,
    );
  }

  return {
    sellerIds,
    usedFallback,
  };
}

function filterV2OrdersByRadius(v2Orders, deliveryCoords) {
  // Zone-based matching is handled in resolveNearbySellerIds. Bypass distance filtering.
  return v2Orders;
}

function mergeAvailableOrders(v2Orders, legacyOrders, returnPickups, limit) {
  const seen = new Set();
  const merged = [];

  for (const order of [...v2Orders, ...legacyOrders, ...returnPickups]) {
    if (seen.has(order.orderId)) continue;
    seen.add(order.orderId);
    merged.push(order);
    if (merged.length >= limit) break;
  }

  return merged;
}

export async function fetchAvailableOrdersForDelivery({
  userId,
  requestedLimit,
  type = "delivery",
}) {
  const limit = parseAvailableOrdersLimit(requestedLimit);
  const showDeliveries = type === "delivery" || type === "all";
  const showReturns = type === "return" || type === "all";

  const [assignedReturnPickupsRaw, deliveryPartner] = await Promise.all([
    showReturns
      ? Order.find({
          returnStatus: "return_pickup_assigned",
          returnDeliveryBoy: userId,
          skippedBy: { $nin: [userId] },
        })
          .sort({ createdAt: -1, _id: -1 })
          .limit(limit)
          .populate("customer", "name phone")
          .populate("seller", "shopName shopImage address name location")
          .lean()
      : Promise.resolve([]),
    Delivery.findById(userId),
  ]);

  const assignedReturnPickups = assignedReturnPickupsRaw.map((rp) => ({
    ...rp,
    isReturnPickup: true,
  }));

  if (
    !deliveryPartner ||
    !deliveryPartner.location ||
    !Array.isArray(deliveryPartner.location.coordinates)
  ) {
    return {
      requiresLocation: showDeliveries && assignedReturnPickups.length === 0,
      orders: assignedReturnPickups,
      limit,
    };
  }

  // A rider at the admin's active-order limit is offered nothing new; work already theirs stays.
  const [{ sellerIds }, { atCapacity }] = await Promise.all([
    resolveNearbySellerIds(deliveryPartner, userId),
    getRiderCapacity(userId),
  ]);
  const offerNewDeliveries = showDeliveries && !atCapacity;

  const [v2OrdersRaw, legacyOrders, returnPickupsRaw] = await Promise.all([
    offerNewDeliveries
      ? Order.find({
          workflowVersion: { $gte: 2 },
          workflowStatus: WORKFLOW_STATUS.DELIVERY_SEARCH,
          deliveryBoy: null,
          seller: { $in: sellerIds },
          skippedBy: { $nin: [userId] },
        })
          .sort({ createdAt: -1, _id: -1 })
          .limit(limit)
          .populate("customer", "name phone")
          .populate("seller", "shopName shopImage address name location serviceRadius")
          .lean()
      : Promise.resolve([]),
    offerNewDeliveries
      ? Order.find({
          $or: [
            { workflowVersion: { $exists: false } },
            { workflowVersion: { $lt: 2 } },
          ],
          status: { $in: ["confirmed", "packed"] },
          deliveryBoy: null,
          seller: { $in: sellerIds },
          skippedBy: { $nin: [userId] },
        })
          .sort({ createdAt: -1, _id: -1 })
          .limit(limit)
          .populate("customer", "name phone")
          .populate("seller", "shopName shopImage address name location")
          .lean()
      : Promise.resolve([]),
    showReturns
      ? Order.find({
          returnStatus: { $in: ["return_approved", "return_pickup_assigned"] },
          skippedBy: { $nin: [userId] },
          $or: [
            ...(atCapacity ? [] : [{ returnDeliveryBoy: null, seller: { $in: sellerIds } }]),
            {
              returnDeliveryBoy: userId,
            },
          ],
        })
          .sort({ createdAt: -1, _id: -1 })
          .limit(limit)
          .populate("customer", "name phone")
          .populate("seller", "shopName shopImage address name location")
          .lean()
      : Promise.resolve([]),
  ]);

  const v2Orders = showDeliveries
    ? filterV2OrdersByRadius(v2OrdersRaw, deliveryPartner.location.coordinates)
    : [];

  const returnPickups = returnPickupsRaw.map((rp) => ({
    ...rp,
    isReturnPickup: true,
  }));

  const orders = mergeAvailableOrders(
    v2Orders,
    legacyOrders,
    [...assignedReturnPickups, ...returnPickups],
    limit,
  );

  const { previewDeliverySurgesForOrder } = await import(
    "../domains/deliverySurge/deliverySurge.evaluation.js"
  );

  const ordersWithEarnings = await Promise.all(
    orders.map(async (order) => {
      if (order.isReturnPickup) return order;
      try {
        const earningsBreakdown = await previewDeliverySurgesForOrder(order);
        return {
          ...order,
          earningsBreakdown: {
            baseEarning: earningsBreakdown.baseEarning,
            surgeCharge: earningsBreakdown.surgeCharge,
            surgeItems: earningsBreakdown.surgeItems || [],
            totalEarning: earningsBreakdown.totalEarning,
          },
          riderEarnings: earningsBreakdown.totalEarning,
        };
      } catch {
        const base = Number(order.paymentBreakdown?.riderPayoutTotal || 0);
        return {
          ...order,
          earningsBreakdown: {
            baseEarning: base,
            surgeCharge: 0,
            surgeItems: [],
            totalEarning: base,
          },
          riderEarnings: base,
        };
      }
    }),
  );

  return {
    requiresLocation: false,
    orders: ordersWithEarnings,
    limit,
  };
}

/**
 * Customer-facing paginated order list (cached).
 * Replaces inline logic from orderController.getMyOrders.
 */
export async function getCustomerOrders(customerId, pagination) {
  const { page, limit, skip } = pagination;
  const cacheKey = buildKey(
    "orders",
    "customer",
    `${customerId}:p${page}:l${limit}`,
  );

  return getOrSet(
    cacheKey,
    async () => {
      const [orders, total] = await Promise.all([
        // No populate on items.product: the order's `items` already carry a snapshot
        // (name, image, price, mrp, variantName) and that is all the orders-list and
        // order-transactions screens render. Populating pulled every product's full
        // `variants` array into an extra $in query and the response payload for data
        // the client discards - the main cost of this hot, per-customer listing.
        Order.find({ customer: customerId })
          .select(
            "orderId checkoutGroupId customer seller items address payment pricing status workflowStatus workflowVersion returnStatus timeSlot createdAt customerUnreachable",
          )
          .sort({ createdAt: -1, _id: -1 })
          .skip(skip)
          .limit(limit)
          .lean(),
        Order.countDocuments({ customer: customerId }),
      ]);

      return {
        items: orders,
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      };
    },
    getTTL("orders"),
  );
}

/**
 * Fetches an order with role-based access control. Returns a "virtual" group
 * summary if the ID is a checkout group identifier and no concrete order
 * exists.
 *
 * Throws: 403 (access denied), 404 (not found), 500 (data integrity).
 */
export async function getOrderWithAccess(orderId, userId, role) {
  const orderKey = orderMatchQueryFlexible(orderId);
  if (!orderKey) {
    throw svcErr("Order not found", 404);
  }

  let order = await Order.findOne(orderKey)
    .populate("customer", "name email phone")
    .populate("items.product", "name mainImage price salePrice variants")
    .populate("deliveryBoy", "name phone profileImage documents averageRating")
    .populate("returnDeliveryBoy", "name phone")
    .populate("seller", "shopName shopImage name address locality city state pincode phone location gstin cinNumber panNumber documents tradeLicenseNumber")
    .lean();

  if (!order) {
    if (orderId && orderId.startsWith("CHK-")) {
      const group = await CheckoutGroup.findOne({
        checkoutGroupId: orderId,
      }).lean();
      if (group) {
        return {
          isGroupSummary: true,
          payload: {
            orderId: group.checkoutGroupId,
            status: group.status?.toLowerCase() || "pending",
            orderStatus: group.status?.toLowerCase() || "pending",
            paymentStatus:
              group.paymentStatus === "CAPTURED"
                ? "PAID"
                : group.paymentStatus || "CREATED",
            workflowStatus: group.status || "CREATED",
            pricing: {
              subtotal: group.pricingSummary?.subtotal || 0,
              deliveryFee: group.pricingSummary?.deliveryFee || 0,
              platformFee: group.pricingSummary?.platformFee || 0,
              total: group.pricingSummary?.totalAmount || 0,
            },
            address: group.addressSnapshot || {},
            items: [],
            createdAt: group.createdAt,
            isGroupSummary: true,
            isFragmented: true,
          },
        };
      }
    }
    throw svcErr("Order not found", 404);
  }

  // Find associated paper bags and baskets in parallel (independent queries)
  const [bags, baskets] = await Promise.all([
    QRPaperBag.find({ currentOrderId: order._id }).lean(),
    Basket.find({ currentOrderId: order._id }).lean(),
  ]);
  order.bags = bags || [];
  order.baskets = baskets || [];

  // Defensive: customer reference integrity check (BUGFIX preserved)
  if (!order.customer) {
    logger.error("Order has null/undefined customer field", {
      scope: "ORDER_BUG",
      orderId: order.orderId,
      _id: order._id,
      workflowStatus: order.workflowStatus,
    });

    const rawOrder = await Order.findOne(orderKey).lean();
    if (rawOrder && rawOrder.customer) {
      logger.error("Customer reference exists but failed to populate", {
        scope: "ORDER_BUG",
        orderId: order.orderId,
        customerRef: rawOrder.customer,
      });
      order.customer = rawOrder.customer;
    } else {
      logger.error("Customer field is null in database", {
        scope: "ORDER_BUG",
        orderId: order.orderId,
      });
      throw svcErr(
        "Order data integrity error: customer reference is missing",
        500,
      );
    }
  }

  if (!order.workflowStatus) {
    order.workflowStatus = resolveWorkflowStatus(order);
  }

  const uid = userId != null ? String(userId).trim() : "";
  const roleNorm = String(role || "").toLowerCase();
  const sellerIdStr =
    typeof order.seller === "object" && order.seller?._id
      ? order.seller._id.toString()
      : order.seller?.toString();

  const customerIdStr = refToIdString(order.customer);

  const isOwnerCustomer =
    (roleNorm === "customer" || roleNorm === "user") &&
    order.customer &&
    customerIdStr === uid;
  const isOwnerSeller = role === "seller" && sellerIdStr === uid;
  const primaryRiderId = refToIdString(order.deliveryBoy);
  const returnRiderId = refToIdString(order.returnDeliveryBoy);
  const isAssignedDeliveryBoy =
    role === "delivery" &&
    (primaryRiderId === uid || returnRiderId === uid);

  const isBroadcastedOrder =
    role === "delivery" &&
    ((!order.deliveryBoy &&
      order.workflowStatus === WORKFLOW_STATUS.DELIVERY_SEARCH) ||
      (!order.returnDeliveryBoy &&
        ["return_approved", "return_pickup_assigned"].includes(
          order.returnStatus,
        )));

  const isAdmin = role === "admin";

  if (
    !isOwnerCustomer &&
    !isOwnerSeller &&
    !isAssignedDeliveryBoy &&
    !isBroadcastedOrder &&
    !isAdmin
  ) {
    logger.warn("Authorization denied for order", {
      scope: "ORDER_ACCESS",
      orderId: order.orderId,
      requestedBy: uid,
      role: roleNorm,
      customerIdStr,
      hasCustomer: !!order.customer,
    });
    throw svcErr(
      "Access denied. You are not authorized to view this order.",
      403,
    );
  }

  // Fetch active delivery OTP if the order is out for delivery
  if (order.workflowStatus === WORKFLOW_STATUS.OUT_FOR_DELIVERY || order.status === "out_for_delivery") {
    const activeOtp = await OrderOtp.findOne({
      orderId: order.orderId,
      type: "delivery",
      consumedAt: null,
      expiresAt: { $gt: new Date() }
    }).sort({ createdAt: -1 }).lean();

    if (activeOtp && activeOtp.code) {
      order.activeDeliveryOtp = {
        otp: activeOtp.code,
        expiresAt: activeOtp.expiresAt,
        deliveryPersonNearby: true
      };
    }
  }

  redactRiderPrivateFields(order, { role: roleNorm, userId: uid });

  return {
    isGroupSummary: false,
    payload: order,
  };
}

/**
 * Returns paginated seller/admin view of orders with active return status.
 */
export async function getSellerReturns({
  role,
  userId,
  filters = {},
  pagination,
}) {
  const { status, startDate, endDate } = filters;
  const { page, limit, skip } = pagination;

  const query = {};
  if (role !== "admin") {
    query.seller = userId;
  }
  query.returnStatus = { $ne: "none" };

  if (status && status !== "all") {
    query.returnStatus = status;
  }

  if (startDate || endDate) {
    query.returnRequestedAt = {};
    if (startDate) {
      query.returnRequestedAt.$gte = new Date(startDate);
    }
    if (endDate) {
      const end = new Date(endDate);
      end.setHours(23, 59, 59, 999);
      query.returnRequestedAt.$lte = end;
    }
  }

  const countQuery = { ...query };
  delete countQuery.returnStatus;
  countQuery.returnStatus = { $ne: "none" };

  const [orders, total, statusAgg] = await Promise.all([
    Order.find(query)
      .sort({ returnRequestedAt: -1, createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .populate("customer", "name phone")
      .populate("returnDeliveryBoy", "name phone")
      .lean(),
    Order.countDocuments(query),
    Order.aggregate([
      { $match: countQuery },
      { $group: { _id: "$returnStatus", count: { $sum: 1 } } }
    ])
  ]);

  // Attach active OTPs for return_drop_pending orders
  const pendingDropOrderIds = orders
    .filter((o) => o.returnStatus === "return_drop_pending")
    .map((o) => o.orderId);

  if (pendingDropOrderIds.length > 0) {
    const activeOtps = await OrderOtp.find({
      orderId: { $in: pendingDropOrderIds },
      type: "return_drop",
      consumedAt: null
    }).sort({ createdAt: -1 }).lean();

    const otpMap = {};
    activeOtps.forEach((otpRecord) => {
      // Keep only the latest valid OTP per order
      if (!otpMap[otpRecord.orderId]) {
        otpMap[otpRecord.orderId] = otpRecord;
      }
    });

    orders.forEach((o) => {
      if (o.returnStatus === "return_drop_pending" && otpMap[o.orderId]) {
        o.activeOtp = otpMap[o.orderId].code;
        o.activeOtpExpiresAt = otpMap[o.orderId].expiresAt;
      }
    });
  }

  const statusCounts = statusAgg.reduce((acc, curr) => {
    acc[curr._id] = curr.count;
    return acc;
  }, {});

  return {
    items: orders,
    page,
    limit,
    total,
    totalPages: Math.ceil(total / limit) || 1,
    statusCounts,
  };
}

export default {
  buildSellerOrdersQuery,
  fetchSellerOrdersPage,
  fetchAvailableOrdersForDelivery,
  getCustomerOrders,
  getOrderWithAccess,
  getSellerReturns,
};

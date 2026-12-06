/**
 * Emits Socket.IO events for order workflow. Safe if socket not initialized.
 */

import mongoose from "mongoose";
import Notification from "../models/notification.js";
import { 
  getDeliveryPartnerIdsWithinSellerRadius,
  getDeliveryPartnerIdsWithinCustomerRadius
} from "./deliveryNearbyService.js";
import { emitNotificationEvent } from "../modules/notifications/notification.emitter.js";
import { NOTIFICATION_EVENTS } from "../modules/notifications/notification.constants.js";
import logger from "./logger.js";
import Order from "../models/order.js";
import { WORKFLOW_STATUS } from "../constants/orderWorkflow.js";

let _getIo = null;

export function registerOrderSocketGetter(fn) {
  _getIo = fn;
}

function getIo() {
  try {
    return _getIo ? _getIo() : null;
  } catch {
    return null;
  }
}

function normalizeSellerId(sellerId) {
  if (sellerId == null) return null;
  if (typeof sellerId === "object" && sellerId._id) {
    return sellerId._id.toString();
  }
  return String(sellerId);
}

function normalizeDeliveryId(deliveryId) {
  if (deliveryId == null) return null;
  if (typeof deliveryId === "object" && deliveryId._id) {
    return deliveryId._id.toString();
  }
  return String(deliveryId);
}

/**
 * Emit workflow status to the order room (clients that joined `join_order`)
 * and optionally to the customer’s personal room so the app updates even before
 * opening order details (e.g. checkout success overlay).
 */
export function emitOrderStatusUpdate(orderId, payload, customerId) {
  const s = getIo();
  if (!s) return;
  const body = {
    orderId,
    ...payload,
    at: new Date().toISOString(),
  };
  s.to(`order:${orderId}`).emit("order:status:update", body);
  const cid =
    customerId != null &&
    typeof customerId === "object" &&
    typeof customerId.toString === "function"
      ? customerId.toString()
      : customerId;
  if (cid) {
    s.to(`customer:${cid}`).emit("order:status:update", body);
  }
}

export function emitOrderLocationUpdate(orderId, location) {
  const s = getIo();
  if (!s || !orderId || !location) return;

  const payload = {
    orderId,
    location,
    at: new Date().toISOString(),
    // Flatten for clients that read top-level lat/lng (trackingClient.js)
    lat: location.lat ?? location.latitude,
    lng: location.lng ?? location.longitude,
    heading: location.heading ?? location.bearing,
    bearing: location.bearing ?? location.heading,
    speed: location.speed,
    accuracy: location.accuracy,
    eta_seconds: location.eta_seconds,
    distance_remaining: location.distance_remaining,
    route_version: location.route_version,
    status: location.status,
    lastUpdatedAt: location.lastUpdatedAt || location.timestamp,
  };

  s.to(`order:${orderId}`).emit("order:location:update", payload);
}

export function emitOrderRouteUpdate(orderId, route) {
  const s = getIo();
  if (!s || !orderId || !route) return;
  s.to(`order:${orderId}`).emit("order:route:update", {
    orderId,
    route,
    at: new Date().toISOString(),
  });
}

export function emitToSeller(sellerId, { event, payload }) {
  const s = getIo();
  const sid =
    sellerId != null && typeof sellerId === "object" && sellerId._id
      ? String(sellerId._id)
      : sellerId != null && typeof sellerId.toString === "function"
      ? sellerId.toString().trim()
      : sellerId != null
      ? String(sellerId).trim()
      : null;
  if (!s || !sid || sid === "undefined" || sid === "null") {
    logger.warn("[emitToSeller] Invalid or missing sellerId, skipping notification emit", {
      sellerId,
      event,
    });
    return;
  }
  s.to(`seller:${sid}`).emit(event, payload);
}

export function emitToDelivery(deliveryId, { event, payload }) {
  const s = getIo();
  const id = normalizeDeliveryId(deliveryId);
  if (!s || !id) return;
  s.to(`delivery:${id}`).emit(event, payload);
}

/**
 * Notify only delivery partners whose live location is within the seller's
 * service radius (see Delivery model location + Seller.serviceRadius).
 */
export async function emitDeliveryBroadcastForSeller(sellerId, payload) {
  const s = getIo();
  const sid = normalizeSellerId(sellerId);
  if (!sid) return;

  const ids = await getDeliveryPartnerIdsWithinSellerRadius(sid);
  if (!ids.length) {
    logger.warn("Delivery broadcast reached NO riders (none online/in zone/under the active-order cap)", {
      orderId: payload?.orderId,
      sellerId: sid,
      retryAttempt: payload?.retryAttempt || 0,
    });
    return;
  }
  if (!s) {
    logger.warn("Delivery broadcast: no socket server in this process - riders get push/poll only", {
      orderId: payload?.orderId,
      riders: ids.length,
      retryAttempt: payload?.retryAttempt || 0,
    });
  } else {
    logger.info("Delivery broadcast sent", {
      orderId: payload?.orderId,
      riders: ids.length,
      retryAttempt: payload?.retryAttempt || 0,
    });
  }

  const body = { ...payload, at: new Date().toISOString() };

  if (s) {
    s.to(ids.map((id) => `delivery:${id}`)).emit("delivery:broadcast", body);
  }

  // Trigger Push Notifications for nearby riders
  if (ids.length > 0) {
    emitNotificationEvent(NOTIFICATION_EVENTS.NEW_DELIVERY_BROADCAST, {
      orderId: payload.orderId,
      deliveryIds: ids,
      data: {
        riderEarnings: payload.riderEarnings || 0,
        total: payload.preview?.total || 0,
        earningsBreakdown: payload.earningsBreakdown || null,
        deliverySearchExpiresAt: payload.deliverySearchExpiresAt || null,
      },
    });
  }

  // Avoid duplicate DB rows when delivery search retries with wider ring;
  // refresh unread notification expiry so poll clients can reopen the offer.
  const notificationDoc = (id) => ({
    recipient: new mongoose.Types.ObjectId(id),
    recipientModel: "Delivery",
    title: "New delivery order",
    message: `Order ${payload.orderId} — tap Accept on the alert or open this list.`,
    type: "order",
    data: {
      orderId: payload.orderId,
      preview: payload.preview || null,
      riderEarnings: payload.riderEarnings || 0,
      earningsBreakdown: payload.earningsBreakdown || null,
      deliverySearchExpiresAt: payload.deliverySearchExpiresAt || null,
    },
  });

  if (!payload.retryAttempt) {
    try {
      await Notification.insertMany(ids.map(notificationDoc), { ordered: false });
    } catch (e) {
      console.warn("[emitDeliveryBroadcastForSeller] notifications", e.message);
    }
  } else if (payload.orderId) {
    try {
      await Notification.updateMany(
        {
          recipientModel: "Delivery",
          type: "order",
          "data.orderId": payload.orderId,
          recipient: { $in: ids.map((id) => new mongoose.Types.ObjectId(id)) },
          isRead: false,
        },
        {
          $set: {
            "data.deliverySearchExpiresAt": payload.deliverySearchExpiresAt || null,
            "data.riderEarnings": payload.riderEarnings || 0,
            "data.earningsBreakdown": payload.earningsBreakdown || null,
          },
        },
      );

      // A rider who came online (or entered range) after the first broadcast wave has
      // no existing row for updateMany above to touch — without this, the order never
      // reaches them: they'd depend entirely on catching the live socket event, and
      // the notification-driven catch-up poll (DeliveryLayout) would find nothing.
      const existing = await Notification.find({
        recipientModel: "Delivery",
        type: "order",
        "data.orderId": payload.orderId,
        recipient: { $in: ids.map((id) => new mongoose.Types.ObjectId(id)) },
      })
        .select("recipient")
        .lean();
      const existingIds = new Set(existing.map((n) => n.recipient.toString()));
      const newIds = ids.filter((id) => !existingIds.has(id));
      if (newIds.length) {
        await Notification.insertMany(newIds.map(notificationDoc), { ordered: false });
      }
    } catch (e) {
      console.warn("[emitDeliveryBroadcastForSeller] retry notification refresh", e.message);
    }
  }
}

/**
 * Offer ONE already-open broadcast to ONE rider - used to catch up a rider who came online
 * after the broadcast wave that would have reached them.
 *
 * Sends the live `delivery:broadcast` socket event and keeps the in-app notification list
 * consistent (so the bell / popup-fallback sees it too). No push: the rider has just opened the
 * app, and a push would only duplicate the popup. If the rider already has a row for this order
 * (they saw an earlier wave) it is refreshed, never duplicated; a dismissed row stays dismissed.
 */
export async function emitDeliveryBroadcastToPartner(deliveryId, payload) {
  const id = normalizeDeliveryId(deliveryId);
  if (!id || !payload?.orderId || !mongoose.Types.ObjectId.isValid(id)) return;

  const s = getIo();
  if (s) {
    s.to(`delivery:${id}`).emit("delivery:broadcast", {
      ...payload,
      at: new Date().toISOString(),
    });
  }

  try {
    const recipient = new mongoose.Types.ObjectId(id);
    const rowFilter = {
      recipient,
      recipientModel: "Delivery",
      type: "order",
      "data.orderId": payload.orderId,
    };
    const existing = await Notification.exists(rowFilter);
    if (existing) {
      await Notification.updateOne(
        { ...rowFilter, isRead: false },
        {
          $set: {
            "data.deliverySearchExpiresAt": payload.deliverySearchExpiresAt || null,
            "data.riderEarnings": payload.riderEarnings || 0,
            "data.earningsBreakdown": payload.earningsBreakdown || null,
          },
        },
      );
      return;
    }
    await Notification.create({
      recipient,
      recipientModel: "Delivery",
      title: "New delivery order",
      message: `Order ${payload.orderId} — tap Accept on the alert or open this list.`,
      type: "order",
      data: {
        orderId: payload.orderId,
        preview: payload.preview || null,
        riderEarnings: payload.riderEarnings || 0,
        earningsBreakdown: payload.earningsBreakdown || null,
        deliverySearchExpiresAt: payload.deliverySearchExpiresAt || null,
      },
    });
  } catch (e) {
    console.warn("[emitDeliveryBroadcastToPartner] notification sync", e.message);
  }
}

/** Both row types a delivery broadcast creates - see retractDeliveryBroadcastForOrder. */
const BROADCAST_NOTIFICATION_TYPES = [
  "order",
  NOTIFICATION_EVENTS.NEW_DELIVERY_BROADCAST,
];

/**
 * Remove every still-open order offer from ONE rider's list (they reached the active-order
 * limit). No "withdrawn" socket event: the app would hide those orders for the whole session,
 * and the rider must be able to receive them again once a slot frees up.
 */
export async function clearOpenOffersForRider(deliveryId) {
  try {
    const filter = {
      recipient: deliveryId,
      recipientModel: "Delivery",
      type: { $in: BROADCAST_NOTIFICATION_TYPES },
    };
    const offered = await Notification.distinct("data.orderId", filter);
    if (!offered.length) return;
    const open = await Order.distinct("orderId", {
      orderId: { $in: offered },
      workflowStatus: WORKFLOW_STATUS.DELIVERY_SEARCH,
      deliveryBoy: null,
    });
    if (!open.length) return;
    await Notification.deleteMany({ ...filter, "data.orderId": { $in: open } });
  } catch (error) {
    console.warn("[clearOpenOffersForRider] failed", error.message);
  }
}

/**
 * Retract an order request from every delivery partner except the winner.
 * This clears stale push/in-app notifications and closes any open popup.
 */
export async function retractDeliveryBroadcastForOrder(orderId, winnerDeliveryId) {
  const s = getIo();
  const winnerId = normalizeDeliveryId(winnerDeliveryId);
  const winnerObjectId =
    winnerId && mongoose.Types.ObjectId.isValid(winnerId)
      ? new mongoose.Types.ObjectId(winnerId)
      : null;

  try {
    const query = {
      recipientModel: "Delivery",
      // A broadcast writes TWO rows per rider: the legacy "order" row used by the
      // in-app popup fallback, and the push-pipeline row typed NEW_DELIVERY_BROADCAST.
      // Retracting only the first left the second in every rider's bell list forever,
      // long after someone else had taken the order.
      type: { $in: BROADCAST_NOTIFICATION_TYPES },
      "data.orderId": orderId,
    };

    if (winnerObjectId) {
      query.recipient = { $ne: winnerObjectId };
    }

    const notifications = await Notification.find(query)
      .select("_id recipient")
      .lean();

    if (!notifications.length) {
      if (s) {
        s.to("delivery:online").emit("delivery:broadcast:withdrawn", {
          orderId,
          winnerDeliveryId: winnerId,
          at: new Date().toISOString(),
        });
      }
      return { removedCount: 0 };
    }

    const recipientIds = [
      ...new Set(
        notifications
          .map((n) => n.recipient?.toString?.() || String(n.recipient || ""))
          .filter(Boolean),
      ),
    ];

    if (s) {
      for (const recipientId of recipientIds) {
        s.to(`delivery:${recipientId}`).emit("delivery:broadcast:withdrawn", {
          orderId,
          winnerDeliveryId: winnerId,
          at: new Date().toISOString(),
        });
      }
    }

    await Notification.deleteMany({
      recipientModel: "Delivery",
      type: { $in: BROADCAST_NOTIFICATION_TYPES },
      "data.orderId": orderId,
      ...(winnerObjectId ? { recipient: { $ne: winnerObjectId } } : {}),
    });

    return { removedCount: notifications.length };
  } catch (error) {
    console.warn(
      "[retractDeliveryBroadcastForOrder] failed",
      orderId,
      error.message,
    );
    return { removedCount: 0 };
  }
}

/** Broadcast to all sockets in delivery:online (legacy / dev only). */
export function emitDeliveryBroadcast(payload) {
  const s = getIo();
  if (!s) return;
  s.to("delivery:online").emit("delivery:broadcast", {
    ...payload,
    at: new Date().toISOString(),
  });
}

export function emitToCustomer(customerId, { event, payload }) {
  const s = getIo();
  if (!s || !customerId) return;
  s.to(`customer:${customerId}`).emit(event, payload);
}

/**
 * Notify delivery partners near a CUSTOMER for return pickups.
 * Sends both Socket events (for open app) and Push (for background).
 */
export async function emitReturnBroadcastForCustomer(customerLocation, payload) {
  const s = getIo();
  if (!customerLocation) return;

  const ids = await getDeliveryPartnerIdsWithinCustomerRadius(customerLocation);
  if (!ids.length) {
    return;
  }

  const body = { ...payload, at: new Date().toISOString() };

  if (s) {
    s.to(ids.map((id) => `delivery:${id}`)).emit("delivery:broadcast", body);
  }

  // Send Push Notification
  emitNotificationEvent(NOTIFICATION_EVENTS.NEW_RETURN_BROADCAST, {
    orderId: payload.orderId,
    deliveryIds: ids,
  });

  // DB Sync for in-app notification list
  try {
    await Notification.insertMany(
      ids.map((id) => ({
        recipient: new mongoose.Types.ObjectId(id),
        recipientModel: "Delivery",
        title: "New Return Pickup Task",
        message: `Return pickup ${payload.orderId} nearby — tap to Accept.`,
        type: "order",
        data: {
          orderId: payload.orderId,
          type: "RETURN_PICKUP",
          preview: payload.preview || null,
        },
      })),
      { ordered: false }
    );
  } catch (err) {
    console.warn("[emitReturnBroadcastForCustomer] DB error", err.message);
  }
}

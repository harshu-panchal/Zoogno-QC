/**
 * The single definition of "how many active orders does this rider have" and of the admin's
 * "Max Active Orders per Delivery Boy" limit. Broadcast, the rider's available-orders list and
 * every accept path must use this, so they can never disagree.
 */
import mongoose from "mongoose";
import Delivery from "../models/delivery.js";
import Order from "../models/order.js";
import Setting from "../models/setting.js";
import { WORKFLOW_STATUS } from "../constants/orderWorkflow.js";

const DEFAULT_MAX_ACTIVE_ORDERS = 3;
const ACCEPT_LOCK_MS = 15000;

const ACTIVE_WORKFLOW_STATUSES = [
  WORKFLOW_STATUS.DELIVERY_ASSIGNED,
  WORKFLOW_STATUS.PICKUP_READY,
  WORKFLOW_STATUS.OUT_FOR_DELIVERY,
  WORKFLOW_STATUS.CUSTOMER_UNREACHABLE,
];

/** Some status changes only wrote the legacy `status`; such orders are finished all the same. */
const FINISHED_LEGACY_STATUSES = ["delivered", "cancelled", "rto"];

function activeOrderMatch(deliveryBoy) {
  return {
    deliveryBoy,
    workflowVersion: { $gte: 2 },
    workflowStatus: { $in: ACTIVE_WORKFLOW_STATUSES },
    status: { $nin: FINISHED_LEGACY_STATUSES },
  };
}

/** Read on every call, so a change in the admin panel applies immediately. */
export async function getMaxActiveOrders() {
  const setting = await Setting.findOne().select("maxActiveOrdersPerDeliveryBoy").lean();
  return setting?.maxActiveOrdersPerDeliveryBoy || DEFAULT_MAX_ACTIVE_ORDERS;
}

/** Of the given rider ids, those who can still take another order. */
export async function filterByMaxActiveOrders(candidateIds) {
  if (!candidateIds || !candidateIds.length) return [];

  const maxAllowed = await getMaxActiveOrders();
  const orderCounts = await Order.aggregate([
    {
      $match: activeOrderMatch({
        $in: candidateIds.map((id) => new mongoose.Types.ObjectId(String(id))),
      }),
    },
    { $group: { _id: "$deliveryBoy", count: { $sum: 1 } } },
  ]);

  const countMap = new Map(orderCounts.map((row) => [String(row._id), row.count]));
  return candidateIds.filter((id) => (countMap.get(String(id)) || 0) < maxAllowed);
}

export async function getRiderCapacity(deliveryId) {
  const [maxAllowed, activeCount] = await Promise.all([
    getMaxActiveOrders(),
    Order.countDocuments(activeOrderMatch(deliveryId)),
  ]);
  return { maxAllowed, activeCount, atCapacity: activeCount >= maxAllowed };
}

export async function assertRiderHasCapacity(deliveryId) {
  const capacity = await getRiderCapacity(deliveryId);
  if (capacity.atCapacity) {
    const err = new Error(
      `You have reached the maximum active orders limit of ${capacity.maxAllowed}. Please complete an order first.`,
    );
    err.statusCode = 403;
    throw err;
  }
  return capacity;
}

/**
 * Runs `work` while holding a per-rider lock. "Count, then assign" is otherwise racy: two
 * accepts arriving together would both see a free slot. Stored in MongoDB so it holds across
 * server processes; it expires on its own if a process dies while holding it.
 */
export async function withRiderAcceptLock(deliveryId, work) {
  const now = new Date();
  const until = new Date(now.getTime() + ACCEPT_LOCK_MS);
  const locked = await Delivery.updateOne(
    {
      _id: deliveryId,
      $or: [{ acceptLockUntil: null }, { acceptLockUntil: { $lte: now } }],
    },
    { $set: { acceptLockUntil: until } },
  );
  if (!locked.modifiedCount) {
    const err = new Error("Another order is being accepted. Please try again in a moment.");
    err.statusCode = 409;
    throw err;
  }
  try {
    return await work();
  } finally {
    await Delivery.updateOne(
      { _id: deliveryId, acceptLockUntil: until },
      { $set: { acceptLockUntil: null } },
    );
  }
}

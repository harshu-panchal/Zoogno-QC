import { jest } from "@jest/globals";
import mongoose from "mongoose";

let orders = [];
let maxSetting = 1;
let lockUntil = null;

const matches = (o, q) =>
  Object.entries(q).every(([key, cond]) => {
    const value = o[key];
    if (cond?.$in) return cond.$in.map(String).includes(String(value));
    if (cond?.$nin) return !cond.$nin.includes(value);
    if (cond?.$gte !== undefined) return value >= cond.$gte;
    return String(value) === String(cond);
  });

jest.unstable_mockModule("../app/models/order.js", () => ({
  default: {
    countDocuments: async (q) => orders.filter((o) => matches(o, q)).length,
    aggregate: async ([{ $match }]) => {
      const counts = new Map();
      for (const o of orders.filter((x) => matches(x, $match))) {
        counts.set(o.deliveryBoy, (counts.get(o.deliveryBoy) || 0) + 1);
      }
      return [...counts].map(([_id, count]) => ({ _id, count }));
    },
  },
}));
jest.unstable_mockModule("../app/models/setting.js", () => ({
  default: { findOne: () => ({ select: () => ({ lean: async () => ({ maxActiveOrdersPerDeliveryBoy: maxSetting }) }) }) },
}));
jest.unstable_mockModule("../app/models/delivery.js", () => ({
  default: {
    updateOne: async (filter, { $set }) => {
      const free = filter.$or ? !lockUntil || lockUntil <= new Date() : lockUntil === filter.acceptLockUntil;
      if (free) lockUntil = $set.acceptLockUntil;
      return { modifiedCount: free ? 1 : 0 };
    },
  },
}));

const { filterByMaxActiveOrders, assertRiderHasCapacity, withRiderAcceptLock } = await import(
  "../app/services/riderCapacityService.js"
);

const rider = String(new mongoose.Types.ObjectId());
const order = (workflowStatus = "DELIVERY_ASSIGNED", status = "packed") => ({
  deliveryBoy: rider,
  workflowVersion: 2,
  workflowStatus,
  status,
});

beforeEach(() => {
  orders = [];
  lockUntil = null;
});

describe("Max Active Orders per Delivery Boy", () => {
  test.each([1, 3, 5])("limit %i: offered below the limit, stopped at it", async (limit) => {
    maxSetting = limit;
    orders = Array.from({ length: limit - 1 }, () => order());
    expect(await filterByMaxActiveOrders([rider])).toEqual([rider]);
    orders.push(order("OUT_FOR_DELIVERY", "out_for_delivery"));
    expect(await filterByMaxActiveOrders([rider])).toEqual([]);
    await expect(assertRiderHasCapacity(rider)).rejects.toMatchObject({ statusCode: 403 });
  });

  test("delivering an order frees the slot", async () => {
    maxSetting = 1;
    orders = [order()];
    expect(await filterByMaxActiveOrders([rider])).toEqual([]);
    orders[0] = order("DELIVERED", "delivered");
    expect(await filterByMaxActiveOrders([rider])).toEqual([rider]);
  });

  test("finished orders with a stale workflow status do not count", async () => {
    maxSetting = 1;
    orders = [order("OUT_FOR_DELIVERY", "delivered"), order("DELIVERY_ASSIGNED", "cancelled")];
    expect(await filterByMaxActiveOrders([rider])).toEqual([rider]);
  });

  test("two accepts at once cannot both go through", async () => {
    maxSetting = 1;
    const accept = () =>
      withRiderAcceptLock(rider, async () => {
        await assertRiderHasCapacity(rider);
        orders.push(order());
      });
    const results = await Promise.allSettled([accept(), accept()]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(orders).toHaveLength(1);
    expect(lockUntil).toBeNull();
  });
});

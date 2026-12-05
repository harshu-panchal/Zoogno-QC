/**
 * Recovers GST on commission from orders where it was not deducted from the seller payout.
 *
 *   node scripts/recover-commission-gst.mjs                 list only (no database writes)
 *   node scripts/recover-commission-gst.mjs --apply         correct the listed orders
 *   add --only=ORD-1,ORD-2 to limit either mode to those orders
 *
 * Run from backend/. Each correction lowers the order's sellerPayoutTotal by the GST, so the
 * settlement wallet recovers it from the seller's unpaid and future earnings. The old values are
 * kept in the "commissiongstrecoveries" collection. An order is never corrected twice.
 */
import "dotenv/config";
import dns from "dns";
import fs from "fs";
import mongoose from "mongoose";

const RATE_PERCENT = 18;
const apply = process.argv.includes("--apply");
const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7).split(",");
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

if (process.env.DNS_SERVERS) dns.setServers(process.env.DNS_SERVERS.split(","));
await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 15000, autoIndex: false });
const db = mongoose.connection.db;
const orders = db.collection("orders");
const recoveries = db.collection("commissiongstrecoveries");

const missing = {
  seller: { $ne: null },
  // Delivered orders, plus still-open ones placed after the deduction stopped. Older orders that
  // never reached "delivered" earned the seller nothing, so there is nothing to recover.
  $or: [
    { status: "delivered" },
    {
      status: { $ne: "cancelled" },
      workflowStatus: { $ne: "CANCELLED" },
      createdAt: { $gte: new Date("2026-11-25T10:33:00Z") },
    },
  ],
  "paymentBreakdown.adminProductCommissionTotal": { $gt: 0 },
  "paymentBreakdown.commissionGstAmount": { $not: { $gt: 0 } },
  "financeFlags.sellerSettlementReversed": { $ne: true },
  ...(only ? { orderId: { $in: only } } : {}),
};
const rows = await orders.find(missing).sort({ createdAt: 1 }).toArray();

async function sum(collection, match, field) {
  const [r] = await db.collection(collection)
    .aggregate([{ $match: match }, { $group: { _id: null, t: { $sum: field } } }])
    .toArray();
  return r?.t || 0;
}

/** Same rules as the admin settlement screen, before this recovery. */
async function sellerBalance(seller) {
  const earned = await sum("orders", {
    seller,
    status: "delivered",
    "settlementStatus.sellerPayout": { $in: ["PENDING", "PROCESSING", "COMPLETED", "FAILED"] },
    $or: [{ returnWindowExpiresAt: { $lte: new Date() } }, { returnWindowExpiresAt: null }],
  }, "$paymentBreakdown.sellerPayoutTotal");
  const penalties = await sum("penalties", { beneficiaryType: "SELLER", beneficiary: seller, status: "APPLIED" }, "$amount");
  const paid = await sum("settlementpayouts", { beneficiaryType: "SELLER", beneficiaryId: seller, status: { $in: ["PENDING", "PROCESSING", "PAID"] } }, "$amount");
  return round2(earned - penalties - paid);
}

const sellers = new Map();
const lines = [["Order", "Date", "Seller", "Status", "Commission", "GST to recover", "Payout now", "Payout after"]];
for (const o of rows) {
  const key = String(o.seller);
  if (!sellers.has(key)) {
    const s = await db.collection("sellers").findOne({ _id: o.seller });
    sellers.set(key, { name: s?.shopName || s?.name || key, unpaid: await sellerBalance(o.seller), gst: 0, count: 0 });
  }
  const info = sellers.get(key);
  const b = o.paymentBreakdown;
  const before = round2(b.sellerPayoutTotal || 0);
  const gst = Math.min(before, round2((b.adminProductCommissionTotal * RATE_PERCENT) / 100));
  const after = round2(before - gst);
  info.gst = round2(info.gst + gst);
  info.count += 1;
  lines.push([o.orderId, o.createdAt.toISOString().slice(0, 10), info.name, o.status, b.adminProductCommissionTotal, gst, before, after]);

  if (!apply || gst <= 0) continue;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      // Matching the old payout makes a concurrent change abort this order instead of losing it.
      const result = await orders.updateOne(
        { _id: o._id, ...missing, "paymentBreakdown.sellerPayoutTotal": b.sellerPayoutTotal },
        { $set: { "paymentBreakdown.sellerPayoutTotal": after, "paymentBreakdown.commissionGstAmount": gst } },
        { session },
      );
      if (!result.modifiedCount) throw new Error(`${o.orderId} changed while being corrected`);
      await recoveries.insertOne(
        { _id: o._id, orderId: o.orderId, seller: o.seller, gst, payoutBefore: before, payoutAfter: after, at: new Date() },
        { session },
      );
      await db.collection("transactions").updateOne(
        { reference: o.orderId, userModel: "Seller" },
        { $set: { amount: after } },
        { session },
      );
    });
  } finally {
    await session.endSession();
  }
}

const csv = lines.map((l) => l.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
const file = new URL("../../gst-recovery-list.csv", import.meta.url);
if (!apply) fs.writeFileSync(file, csv);
console.log(apply ? "APPLIED" : "LIST ONLY - nothing changed in the database");
console.log(`orders: ${rows.length}`);
for (const s of sellers.values()) {
  console.log(JSON.stringify({ seller: s.name, orders: s.count, gst: s.gst, unpaidBeforeRun: s.unpaid, notCoveredByUnpaid: round2(Math.max(0, s.gst - Math.max(0, s.unpaid))) }));
}
await mongoose.disconnect();

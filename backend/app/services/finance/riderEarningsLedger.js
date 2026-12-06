/**
 * What a delivery partner has earned and already received, for the Settlement Wallet.
 * Admin totals, payout validation, the rider's own wallet and the statement all read these
 * rules, so they cannot disagree.
 *
 *   earned = rider payout of every delivered order
 *            + surge, incentive, bonus and return-pickup credits
 *   paid   = manual settlement payouts (SettlementPayout, summed by settlementService)
 *            + withdrawals settled through the older withdrawal flow
 */
import mongoose from "mongoose";
import Order from "../../models/order.js";
import Transaction from "../../models/transaction.js";
import { roundCurrency } from "../../utils/money.js";

const EXTRA_EARNING_TYPES = ["Surge", "Incentive", "Bonus"];
/** Return pickups are paid only as transactions; no order field includes them. */
const RETURN_EARNING_REFERENCE = /^RET-/;

function riderClause(field, riderId) {
  return { [field]: riderId ? new mongoose.Types.ObjectId(String(riderId)) : { $ne: null } };
}

function dateClause(field, dateRange) {
  return dateRange ? { [field]: { $gte: dateRange.start, $lte: dateRange.end } } : {};
}

/**
 * A delivered order is earned immediately: the return window holds back the seller's money,
 * not the rider's. The payout sub-status is only bookkeeping and can lag (a rider attached
 * after the first settlement stayed NOT_APPLICABLE), so only explicit holds are excluded.
 */
export function deliveredOrderEarningMatch(riderId = null, dateRange = null) {
  return {
    ...riderClause("deliveryBoy", riderId),
    $or: [{ status: "delivered" }, { workflowStatus: "DELIVERED" }],
    status: { $ne: "cancelled" },
    "settlementStatus.riderPayout": { $nin: ["HOLD", "CANCELLED"] },
    ...dateClause("deliveredAt", dateRange),
  };
}

export function extraEarningMatch(riderId = null, dateRange = null) {
  return {
    ...riderClause("user", riderId),
    userModel: "Delivery",
    status: "Settled",
    $or: [
      { type: { $in: EXTRA_EARNING_TYPES } },
      { type: "Delivery Earning", reference: RETURN_EARNING_REFERENCE },
    ],
    ...dateClause("createdAt", dateRange),
  };
}

export function settledWithdrawalMatch(riderId = null, dateRange = null) {
  return {
    ...riderClause("user", riderId),
    userModel: "Delivery",
    type: "Withdrawal",
    status: "Settled",
    ...dateClause("createdAt", dateRange),
  };
}

async function sum(Model, match, expression, session) {
  const aggregate = Model.aggregate([
    { $match: match },
    { $group: { _id: null, total: { $sum: expression } } },
  ]);
  if (session) aggregate.session(session);
  const [result] = await aggregate;
  return roundCurrency(result?.total || 0);
}

export async function getRiderEarnings(riderId = null, dateRange = null, session = null) {
  // One after the other: operations sharing a transaction session must not run in parallel.
  const orders = await sum(
    Order,
    deliveredOrderEarningMatch(riderId, dateRange),
    "$paymentBreakdown.riderPayoutTotal",
    session,
  );
  const extras = await sum(Transaction, extraEarningMatch(riderId, dateRange), "$amount", session);
  return roundCurrency(orders + extras);
}

export async function getRiderSettledWithdrawals(riderId = null, dateRange = null, session = null) {
  // Withdrawals are stored as negative amounts.
  return sum(Transaction, settledWithdrawalMatch(riderId, dateRange), { $abs: "$amount" }, session);
}

/** Every wallet credit (and old withdrawal debit) of one rider, newest first. */
export async function getRiderWalletStatement(riderId, { page = 1, limit = 20 } = {}) {
  const wanted = page * limit;
  const orderMatch = deliveredOrderEarningMatch(riderId);
  const transactionMatch = {
    $or: [extraEarningMatch(riderId), settledWithdrawalMatch(riderId)],
  };

  const [orders, transactions, orderCount, transactionCount] = await Promise.all([
    Order.find(orderMatch)
      .select("orderId deliveredAt createdAt paymentBreakdown.riderPayoutTotal")
      .sort({ deliveredAt: -1, createdAt: -1 })
      .limit(wanted)
      .lean(),
    Transaction.find(transactionMatch)
      .select("type amount reference createdAt")
      .sort({ createdAt: -1 })
      .limit(wanted)
      .lean(),
    Order.countDocuments(orderMatch),
    Transaction.countDocuments(transactionMatch),
  ]);

  const entries = [
    ...orders.map((order) => ({
      id: String(order._id),
      type: "Delivery Earning",
      reference: order.orderId,
      amount: roundCurrency(order.paymentBreakdown?.riderPayoutTotal || 0),
      date: order.deliveredAt || order.createdAt,
    })),
    ...transactions.map((txn) => ({
      id: String(txn._id),
      type: RETURN_EARNING_REFERENCE.test(txn.reference) ? "Return Pickup Earning" : txn.type,
      reference: txn.reference,
      amount: roundCurrency(txn.amount || 0),
      date: txn.createdAt,
    })),
  ].sort((a, b) => new Date(b.date) - new Date(a.date));

  const total = orderCount + transactionCount;
  return {
    items: entries.slice((page - 1) * limit, wanted),
    page,
    limit,
    total,
    totalPages: Math.ceil(total / limit) || 1,
  };
}

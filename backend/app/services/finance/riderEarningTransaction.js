import Transaction from "../../models/transaction.js";

/**
 * The rider app's earnings history reads Transaction rows. Written on every settlement path
 * (idempotent per order), including backfills that never go through applyDeliveredSettlement.
 */
export async function recordRiderEarningTransaction(order) {
  const amount = Math.round(order?.paymentBreakdown?.riderPayoutTotal || 0);
  if (!order?.deliveryBoy || amount <= 0) return;

  await Transaction.findOneAndUpdate(
    { reference: `DEL-ERN-${order.orderId}` },
    {
      $set: {
        amount,
        status: "Settled",
        meta: {
          tipAmount: Math.round(order.paymentBreakdown?.riderTipAmount || 0),
          payoutBase: Math.round(order.paymentBreakdown?.riderPayoutBase || 0),
          payoutDistance: Math.round(order.paymentBreakdown?.riderPayoutDistance || 0),
          payoutBonus: Math.round(order.paymentBreakdown?.riderPayoutBonus || 0),
        },
      },
      $setOnInsert: {
        user: order.deliveryBoy,
        userModel: "Delivery",
        order: order._id,
        type: "Delivery Earning",
        reference: `DEL-ERN-${order.orderId}`,
      },
    },
    { upsert: true },
  );
}

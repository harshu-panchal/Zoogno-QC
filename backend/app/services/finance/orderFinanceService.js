import mongoose from "mongoose";
import Order from "../../models/order.js";
import User from "../../models/customer.js";
import Transaction from "../../models/transaction.js";
import {
  COD_COLLECTION_METHOD,
  COMMISSION_GST_RATE_PERCENT,
  LEDGER_DIRECTION,
  LEDGER_TRANSACTION_TYPE,
  ORDER_PAYMENT_STATUS,
  ORDER_SETTLEMENT_STATUS,
  OWNER_TYPE,
  PAYOUT_TYPE,
} from "../../constants/finance.js";
import { addMoney, roundCurrency } from "../../utils/money.js";
import { getCodDueAmount } from "../../utils/codAmount.js";
import { computeReturnWindowDates } from "../../utils/returnWindow.js";
import { createLedgerEntry } from "./ledgerService.js";
import { createFinanceAuditLog } from "./auditLogService.js";
import {
  creditWallet,
  debitWallet,
  getOrCreateWallet,
  updateCashInHand,
} from "./walletService.js";
import {
  createPendingPayoutForOrder,
  creditSellerSettlementForOrder,
} from "./payoutService.js";
import { invalidateDeliveryCaches } from "../delivery/deliveryEarningsService.js";
import { createGstTransactionsForOrder } from "../gst/gstTransactionService.js";
import { refundOfferBudgetForCancelledOrder } from "../bestOfferService.js";
import logger from "../logger.js";
import { recordRiderEarningTransaction } from "./riderEarningTransaction.js";

function toOrderIdQuery(orderOrId) {
  if (!orderOrId) return null;
  if (typeof orderOrId === "object" && orderOrId._id) {
    return { _id: orderOrId._id };
  }
  if (mongoose.Types.ObjectId.isValid(orderOrId)) {
    return { _id: new mongoose.Types.ObjectId(orderOrId) };
  }
  return { orderId: String(orderOrId) };
}

async function findOrderForUpdate(orderOrId, session) {
  const query = toOrderIdQuery(orderOrId);
  if (!query) {
    throw new Error("Order not found");
  }
  const order = await Order.findOne(query, null, { session });
  if (!order) {
    throw new Error("Order not found");
  }
  // Backward-compat: older / partially-upgraded orders may have paymentBreakdown without snapshots.
  // Mongoose will throw a cast error on save if `paymentBreakdown.snapshots` is undefined.
  if (order.paymentBreakdown) {
    const snapshots = order.paymentBreakdown.snapshots;
    if (!snapshots || typeof snapshots !== "object") {
      order.paymentBreakdown.snapshots = {
        deliverySettings: {},
        categoryCommissionSettings: [],
        handlingFeeStrategy: null,
        handlingCategoryUsed: {},
      };
    }
  }
  return order;
}

function computeOverallSettlement(order) {
  const settlement = order.settlementStatus || {};
  const sellerDone = settlement.sellerPayout === "COMPLETED";
  const riderDone =
    settlement.riderPayout === "COMPLETED" ||
    settlement.riderPayout === "NOT_APPLICABLE";
  const adminDone = Boolean(settlement.adminEarningCredited);

  if (sellerDone && riderDone && adminDone) {
    settlement.overall = ORDER_SETTLEMENT_STATUS.COMPLETED;
    if (!settlement.reconciledAt) settlement.reconciledAt = new Date();
  } else if (sellerDone || riderDone || adminDone) {
    settlement.overall = ORDER_SETTLEMENT_STATUS.PARTIAL;
  } else {
    settlement.overall = ORDER_SETTLEMENT_STATUS.PENDING;
  }
  return settlement;
}

function syncLegacyPricing(order) {
  const breakdown = order.paymentBreakdown || {};
  order.pricing = {
    subtotal: breakdown.productSubtotal || order.pricing?.subtotal || 0,
    deliveryFee: breakdown.deliveryFeeCharged || order.pricing?.deliveryFee || 0,
    handlingFee: breakdown.handlingFeeCharged || order.pricing?.handlingFee || 0,
    platformFee: breakdown.platformFeeCharged || order.pricing?.platformFee || 0,
    gst: breakdown.taxTotal || order.pricing?.gst || 0,
    tip: breakdown.tipTotal || order.pricing?.tip || 0,
    discount: breakdown.discountTotal || order.pricing?.discount || 0,
    total: breakdown.grandTotal || order.pricing?.total || 0,
    walletAmount: breakdown.walletAmount || order.pricing?.walletAmount || 0,
    surgeCharge: breakdown.surgeChargeCharged || order.pricing?.surgeCharge || 0,
    surgeRuleName: breakdown.surgeRuleName || order.pricing?.surgeRuleName || null,
    unreachableCharge: breakdown.unreachableChargeCharged || order.pricing?.unreachableCharge || 0,
  };
}

function ensurePaymentBreakdownSnapshots(order) {
  if (!order?.paymentBreakdown) return;
  const snapshots = order.paymentBreakdown.snapshots;
  if (snapshots && typeof snapshots === "object") return;
  order.paymentBreakdown.snapshots = {
    deliverySettings: {},
    categoryCommissionSettings: [],
    handlingFeeStrategy: null,
    handlingCategoryUsed: {},
  };
}

export function freezeFinancialSnapshot(order, breakdown) {
  if (!order || !breakdown) return order;

  const sanitized = { ...breakdown };
  if (!sanitized.snapshots || typeof sanitized.snapshots !== "object") {
    sanitized.snapshots = {
      deliverySettings: {},
      categoryCommissionSettings: [],
      handlingFeeStrategy: null,
      handlingCategoryUsed: {},
    };
  }

  order.paymentBreakdown = {
    ...sanitized,
    codCollectedAmount: roundCurrency(sanitized.codCollectedAmount || 0),
    codRemittedAmount: roundCurrency(sanitized.codRemittedAmount || 0),
    codPendingAmount: roundCurrency(sanitized.codPendingAmount || 0),
    walletAmount: roundCurrency(sanitized.walletAmount || order.pricing?.walletAmount || 0),
  };
  ensurePaymentBreakdownSnapshots(order);

  order.distanceSnapshot = {
    distanceKmActual: roundCurrency(sanitized.distanceKmActual || 0),
    distanceKmRounded: roundCurrency(sanitized.distanceKmRounded || 0),
    source: sanitized?.snapshots?.deliverySettings?.distanceSource || "haversine",
  };

  order.pricingSnapshot = {
    deliverySettings: sanitized?.snapshots?.deliverySettings || {},
    categoryCommissionSettings: sanitized?.snapshots?.categoryCommissionSettings || [],
    handlingFeeStrategy: sanitized?.snapshots?.handlingFeeStrategy || null,
    handlingCategoryUsed: sanitized?.snapshots?.handlingCategoryUsed || {},
  };

  syncLegacyPricing(order);
  return order;
}

/**
 * 18% GST on the admin's product commission (see COMMISSION_GST_RATE_PERCENT) — this is
 * a tax the seller owes Zoogno on the commission service, deducted from the seller's
 * payout. Computed at settlement time, not at pricing time.
 */
export function computeCommissionGstAmount(commissionBase) {
  const base = Math.max(Number(commissionBase) || 0, 0);
  return roundCurrency((base * COMMISSION_GST_RATE_PERCENT) / 100);
}

export async function createPendingSellerPayout(order, { session, actorId } = {}) {
  if (!order?.seller) return null;
  if (order.financeFlags?.sellerSettlementCredited) return null;

  // sellerPayoutTotal is frozen when the order is placed. Settlement must never
  // recalculate or rewrite it: doing so changes historical earnings and the
  // remaining-payable figures after admins have already recorded payouts.
  const amount = roundCurrency(order.paymentBreakdown?.sellerPayoutTotal || 0);
  if (amount <= 0) {
    order.financeFlags = {
      ...(order.financeFlags || {}),
      sellerSettlementCredited: true,
      sellerPayoutQueued: true,
    };
    order.settlementStatus = {
      ...(order.settlementStatus || {}),
      sellerPayout: "NOT_APPLICABLE",
    };
    return null;
  }

  const payout = await creditSellerSettlementForOrder(
    {
      order,
      beneficiaryId: order.seller,
      amount,
      actorId: actorId || null,
      metadata: { flow: "order_delivered" },
    },
    { session },
  );

  order.financeFlags = {
    ...(order.financeFlags || {}),
    sellerPayoutQueued: true,
    sellerSettlementCredited: true,
    sellerPayoutHeld: false,
  };
  order.settlementStatus = {
    ...(order.settlementStatus || {}),
    sellerPayout: "COMPLETED",
  };
  await Transaction.findOneAndUpdate(
    { reference: order.orderId, userModel: "Seller" },
    {
      $set: { status: "Settled", amount },
      $setOnInsert: {
        user: order.seller,
        userModel: "Seller",
        order: order._id,
        type: "Order Payment",
        reference: order.orderId,
      },
    },
    { upsert: true, new: true, session },
  );
  return payout;
}

export async function releaseHeldSellerPayout(orderOrId, { actorId = null } = {}) {
  const session = await mongoose.startSession();
  try {
    session.startTransaction();
    const order = await findOrderForUpdate(orderOrId, session);

    if (!order?.seller) {
      await session.commitTransaction();
      return null;
    }

    if (order.financeFlags?.sellerPayoutQueued) {
      await session.commitTransaction();
      return null;
    }

    const payout = await createPendingSellerPayout(order, { session, actorId });
    order.financeFlags = {
      ...(order.financeFlags || {}),
      sellerPayoutHeld: false,
    };
    if (payout) {
      order.settlementStatus = {
        ...(order.settlementStatus || {}),
        sellerPayout: "PENDING",
      };
    }

    await order.save({ session });
    await session.commitTransaction();
    return payout;
  } catch (error) {
    await session.abortTransaction();
    throw error;
  } finally {
    session.endSession();
  }
}

export async function createPendingRiderPayout(order, { session, actorId } = {}) {
  if (!order?.deliveryBoy) {
    order.settlementStatus = {
      ...(order.settlementStatus || {}),
      riderPayout: "NOT_APPLICABLE",
    };
    return null;
  }
  if (order.financeFlags?.riderPayoutQueued) return null;

  const amount = roundCurrency(order.paymentBreakdown?.riderPayoutTotal || 0);
  if (amount <= 0) {
    order.settlementStatus = {
      ...(order.settlementStatus || {}),
      riderPayout: "NOT_APPLICABLE",
    };
    return null;
  }

  const payout = await createPendingPayoutForOrder(
    {
      order,
      payoutType: PAYOUT_TYPE.DELIVERY_PARTNER,
      beneficiaryId: order.deliveryBoy,
      amount,
      createdBy: actorId || null,
      metadata: { flow: "order_delivered" },
    },
    { session },
  );

  order.financeFlags = {
    ...(order.financeFlags || {}),
    riderPayoutQueued: true,
  };
  order.settlementStatus = {
    ...(order.settlementStatus || {}),
    riderPayout: "PENDING",
  };
  return payout;
}

export async function creditAdminEarning(order, { session, actorId } = {}) {
  if (order.financeFlags?.adminEarningCredited) return null;

  // Requirement: For COD orders, do not recognize/credit admin earning at delivery time.
  // COD inflows are tracked via remittance (system float) instead.
  if (order.paymentMode === "COD") {
    order.settlementStatus = {
      ...(order.settlementStatus || {}),
      adminEarningCredited: true,
    };
    order.financeFlags = {
      ...(order.financeFlags || {}),
      adminEarningCredited: true,
    };
    return null;
  }

  const adminEarning = roundCurrency(order.paymentBreakdown?.platformTotalEarning || 0);
  if (adminEarning <= 0) {
    order.settlementStatus = {
      ...(order.settlementStatus || {}),
      adminEarningCredited: true,
    };
    order.financeFlags = {
      ...(order.financeFlags || {}),
      adminEarningCredited: true,
    };
    return null;
  }

  const adminWallet = await getOrCreateWallet(OWNER_TYPE.ADMIN, null, { session });
  await createLedgerEntry(
    {
      orderId: order._id,
      walletId: adminWallet._id,
      actorType: OWNER_TYPE.ADMIN,
      actorId: null,
      type: LEDGER_TRANSACTION_TYPE.ADMIN_EARNING_CREDITED,
      direction: LEDGER_DIRECTION.CREDIT,
      amount: adminEarning,
      paymentMode: order.paymentMode,
      description: "Platform earning recognized on delivery",
      reference: order.orderId,
    },
    { session },
  );

  order.settlementStatus = {
    ...(order.settlementStatus || {}),
    adminEarningCredited: true,
  };
  order.financeFlags = {
    ...(order.financeFlags || {}),
    adminEarningCredited: true,
  };

  await createFinanceAuditLog(
    {
      action: "ORDER_DELIVERED_SETTLED",
      actorType: OWNER_TYPE.ADMIN,
      actorId: actorId || null,
      orderId: order._id,
      metadata: { adminEarning },
    },
    { session },
  );

  return adminEarning;
}

export async function handleOnlineOrderFinance(
  orderOrId,
  { actorId = null, transactionId = "", metadata = {} } = {},
) {
  const session = await mongoose.startSession();
  try {
    session.startTransaction();
    const order = await findOrderForUpdate(orderOrId, session);

    if (order.paymentMode !== "ONLINE") {
      order.paymentMode = "ONLINE";
    }

    if (order.financeFlags?.onlinePaymentCaptured) {
      await session.commitTransaction();
      return order;
    }

    const grandTotal = roundCurrency(order.paymentBreakdown?.grandTotal || order.pricing?.total || 0);
    const credit = await creditWallet({
      ownerType: OWNER_TYPE.ADMIN,
      ownerId: null,
      amount: grandTotal,
      bucket: "available",
      session,
    });

    await createLedgerEntry(
      {
        orderId: order._id,
        walletId: credit.wallet._id,
        actorType: OWNER_TYPE.ADMIN,
        actorId: null,
        type: LEDGER_TRANSACTION_TYPE.ORDER_ONLINE_PAYMENT_CAPTURED,
        direction: LEDGER_DIRECTION.CREDIT,
        amount: grandTotal,
        paymentMode: "ONLINE",
        metadata: {
          ...metadata,
          gatewayTransactionId: transactionId || undefined,
        },
        description: "Online payment captured from customer",
        reference: order.orderId,
        balanceBefore: credit.before,
        balanceAfter: credit.after,
      },
      { session },
    );

    order.financeFlags = {
      ...(order.financeFlags || {}),
      onlinePaymentCaptured: true,
    };
    order.paymentStatus = ORDER_PAYMENT_STATUS.PAID;
    order.payment = {
      ...(order.payment || {}),
      method: "online",
      status: "completed",
      transactionId: transactionId || order.payment?.transactionId,
    };

    await createFinanceAuditLog(
      {
        action: "ONLINE_PAYMENT_VERIFIED",
        actorType: OWNER_TYPE.ADMIN,
        actorId: actorId || null,
        orderId: order._id,
        metadata: {
          amount: grandTotal,
          gatewayTransactionId: transactionId || null,
        },
      },
      { session },
    );

    await order.save({ session });
    await session.commitTransaction();
    return order;
  } catch (error) {
    await session.abortTransaction();
    throw error;
  } finally {
    session.endSession();
  }
}

export async function handleCodOrderFinance(
  orderOrId,
  { amount = null, deliveryPartnerId = null, actorId = null } = {},
) {
  const session = await mongoose.startSession();
  try {
    session.startTransaction();
    const order = await findOrderForUpdate(orderOrId, session);

    if (order.paymentMode === "ONLINE") {
      throw new Error("COD collection is not allowed for ONLINE orders");
    }

    if (order.paymentMode !== "COD") {
      order.paymentMode = "COD";
    }

    const isDelivered =
      order.status === "delivered" || order.orderStatus === "delivered";
    if (!isDelivered) {
      throw new Error("COD can only be collected after order delivery");
    }

    if (order.financeFlags?.codMarkedCollected) {
      await session.commitTransaction();
      return order;
    }

    if (!order.deliveryBoy && deliveryPartnerId) {
      order.deliveryBoy = deliveryPartnerId;
      order.deliveryPartner = deliveryPartnerId;
    }
    const partnerId = order.deliveryBoy || deliveryPartnerId;
    if (!partnerId) {
      throw new Error("Delivery partner is required for COD collection");
    }

    const codAmountGross = roundCurrency(
      amount == null ? order.paymentBreakdown?.grandTotal || order.pricing?.total || 0 : amount,
    );
    if (codAmountGross <= 0) {
      throw new Error("COD collection amount must be greater than 0");
    }

    // New Requirement: system float (COD) tracks the full collected amount.
    // Delivery partners owe 100% of the COD cash they collect. Their earnings are settled separately.
    const deliveryPartnerCommission = roundCurrency(
      order.paymentBreakdown?.riderPayoutTotal || 0,
    );
    const codAmountNet = codAmountGross;

    await updateCashInHand({
      ownerType: OWNER_TYPE.DELIVERY_PARTNER,
      ownerId: partnerId,
      deltaAmount: codAmountNet,
      session,
    });

    if (!order.paymentBreakdown) order.paymentBreakdown = {};
    order.paymentBreakdown.codCollectedAmount = roundCurrency(
      (order.paymentBreakdown.codCollectedAmount || 0) + codAmountNet,
    );
    order.paymentBreakdown.codRemittedAmount = roundCurrency(order.paymentBreakdown.codRemittedAmount || 0);
    order.paymentBreakdown.codPendingAmount = roundCurrency(
      order.paymentBreakdown.codCollectedAmount - order.paymentBreakdown.codRemittedAmount,
    );

    order.paymentStatus = ORDER_PAYMENT_STATUS.CASH_COLLECTED;
    order.payment = {
      ...(order.payment || {}),
      method: "cash",
      status: "completed",
    };
    order.codCollectionMethod = COD_COLLECTION_METHOD.CASH;
    order.codCollection = {
      ...(order.codCollection || {}),
      collectedAt: new Date(),
      collectedBy: partnerId,
    };
    order.financeFlags = {
      ...(order.financeFlags || {}),
      codMarkedCollected: true,
    };

    const riderWallet = await getOrCreateWallet(
      OWNER_TYPE.DELIVERY_PARTNER,
      partnerId,
      { session },
    );
    await createLedgerEntry(
      {
        orderId: order._id,
        walletId: riderWallet._id,
        actorType: OWNER_TYPE.DELIVERY_PARTNER,
        actorId: partnerId,
        type: LEDGER_TRANSACTION_TYPE.ORDER_COD_COLLECTED,
        direction: LEDGER_DIRECTION.CREDIT,
        amount: codAmountNet,
        paymentMode: "COD",
        description: "COD cash added to system float (full order amount)",
        reference: order.orderId,
      },
      { session },
    );

    // Provide the legacy Transaction for Admin Cash Collection UI which relies on it
    await Transaction.create(
      [
        {
          user: partnerId,
          userModel: "Delivery",
          type: "Cash Collection",
          amount: codAmountNet,
          status: "Settled",
          reference: `COD-${order.orderId}`,
          order: order._id,
        },
      ],
      { session },
    );

    await createFinanceAuditLog(
      {
        action: "COD_MARKED_COLLECTED",
        actorType: OWNER_TYPE.DELIVERY_PARTNER,
        actorId: actorId || partnerId,
        orderId: order._id,
        metadata: {
          amountGross: codAmountGross,
          deliveryPartnerCommission,
          amountNet: codAmountNet,
          deliveryPartnerId: String(partnerId),
        },
      },
      { session },
    );

    await order.save({ session });
    await session.commitTransaction();
    await invalidateDeliveryCaches(partnerId).catch(() => {});
    return order;
  } catch (error) {
    await session.abortTransaction();
    throw error;
  } finally {
    session.endSession();
  }
}

export async function handleCodUpiQrFinance(
  orderOrId,
  {
    amount = null,
    deliveryPartnerId = null,
    actorId = null,
    merchantOrderId = null,
    transactionId = null,
    gatewayPaymentId = null,
  } = {},
) {
  const session = await mongoose.startSession();
  try {
    session.startTransaction();
    const order = await findOrderForUpdate(orderOrId, session);

    if (order.paymentMode === "ONLINE") {
      throw new Error("COD UPI QR is not allowed for ONLINE orders");
    }
    if (order.paymentMode !== "COD") {
      order.paymentMode = "COD";
    }

    if (order.financeFlags?.codMarkedCollected) {
      // Race: the rider delivered before the UPI confirmation reached us, so the order was
      // booked as CASH and added to cash-in-hand. The customer actually paid by UPI, so move
      // it out of the rider's cash (money went straight to the platform gateway).
      if (order.codCollectionMethod === COD_COLLECTION_METHOD.CASH) {
        const heldPartnerId = order.codCollection?.collectedBy || order.deliveryBoy;
        const collected = roundCurrency(order.paymentBreakdown?.codCollectedAmount || 0);
        const stillHeld = roundCurrency(
          Math.max(0, collected - (order.paymentBreakdown?.codRemittedAmount || 0)),
        );
        if (heldPartnerId && stillHeld > 0) {
          await updateCashInHand({
            ownerType: OWNER_TYPE.DELIVERY_PARTNER,
            ownerId: heldPartnerId,
            deltaAmount: -stillHeld,
            session,
          });
        }
        order.paymentBreakdown.codRemittedAmount = collected;
        order.paymentBreakdown.codPendingAmount = 0;
        order.paymentStatus = ORDER_PAYMENT_STATUS.PAID;
        order.codCollectionMethod = COD_COLLECTION_METHOD.UPI_QR;
        order.codCollection = {
          ...(order.codCollection || {}),
          merchantOrderId: merchantOrderId || order.codCollection?.merchantOrderId || null,
          gatewayPaymentId: gatewayPaymentId || transactionId || null,
          transactionId: transactionId || gatewayPaymentId || null,
          reclassifiedFromCash: true,
        };
        order.payment = {
          ...(order.payment || {}),
          transactionId: transactionId || gatewayPaymentId || merchantOrderId,
        };
        await Transaction.updateOne(
          { reference: `COD-${order.orderId}` },
          { $set: { status: "Failed", "meta.reclassifiedToUpi": true } },
          { session },
        );
        await Transaction.create(
          [
            {
              user: heldPartnerId || order.customer,
              userModel: heldPartnerId ? "Delivery" : "User",
              type: "COD UPI Collection",
              amount: collected,
              status: "Settled",
              reference: `COD-QR-${order.orderId}-${Date.now()}`,
              order: order._id,
              meta: {
                collectionMethod: COD_COLLECTION_METHOD.UPI_QR,
                merchantOrderId,
                transactionId,
                gatewayPaymentId,
                reclassifiedFromCash: true,
                removedFromCashInHand: stillHeld,
              },
            },
          ],
          { session },
        );
        await order.save({ session });
      }
      await session.commitTransaction();
      if (order.deliveryBoy) await invalidateDeliveryCaches(order.deliveryBoy).catch(() => {});
      return order;
    }

    if (!order.deliveryBoy && deliveryPartnerId) {
      order.deliveryBoy = deliveryPartnerId;
      order.deliveryPartner = deliveryPartnerId;
    }
    const partnerId = order.deliveryBoy || deliveryPartnerId;

    const codAmountNet = roundCurrency(
      amount == null ? getCodDueAmount(order) : amount,
    );
    if (codAmountNet <= 0) {
      throw new Error("COD UPI QR amount must be greater than 0");
    }

    if (!order.paymentBreakdown) order.paymentBreakdown = {};
    order.paymentBreakdown.codCollectedAmount = roundCurrency(codAmountNet);
    order.paymentBreakdown.codRemittedAmount = roundCurrency(codAmountNet);
    order.paymentBreakdown.codPendingAmount = 0;

    order.paymentStatus = ORDER_PAYMENT_STATUS.PAID;
    order.payment = {
      ...(order.payment || {}),
      method: "cash",
      status: "completed",
      transactionId: transactionId || gatewayPaymentId || merchantOrderId,
    };
    order.codCollectionMethod = COD_COLLECTION_METHOD.UPI_QR;
    order.codCollection = {
      merchantOrderId: merchantOrderId || null,
      gatewayPaymentId: gatewayPaymentId || transactionId || null,
      transactionId: transactionId || gatewayPaymentId || null,
      collectedAt: new Date(),
      collectedBy: partnerId || null,
      qrExpiresAt: order.codCollection?.qrExpiresAt || null,
    };
    order.financeFlags = {
      ...(order.financeFlags || {}),
      codMarkedCollected: true,
    };

    const adminWallet = await getOrCreateWallet(OWNER_TYPE.ADMIN, null, { session });
    await createLedgerEntry(
      {
        orderId: order._id,
        walletId: adminWallet._id,
        actorType: OWNER_TYPE.ADMIN,
        actorId: actorId || partnerId,
        type: LEDGER_TRANSACTION_TYPE.ORDER_COD_UPI_COLLECTED,
        direction: LEDGER_DIRECTION.CREDIT,
        amount: codAmountNet,
        paymentMode: "COD",
        description: "COD collected via UPI QR (platform gateway)",
        reference: merchantOrderId || order.orderId,
      },
      { session },
    );

    await Transaction.create(
      [
        {
          user: partnerId || order.customer,
          userModel: partnerId ? "Delivery" : "User",
          type: "COD UPI Collection",
          amount: codAmountNet,
          status: "Settled",
          reference: `COD-QR-${order.orderId}-${Date.now()}`,
          order: order._id,
          meta: {
            collectionMethod: COD_COLLECTION_METHOD.UPI_QR,
            merchantOrderId,
            transactionId,
            gatewayPaymentId,
          },
        },
      ],
      { session },
    );

    await createFinanceAuditLog(
      {
        action: "COD_UPI_COLLECTED",
        actorType: OWNER_TYPE.DELIVERY_PARTNER,
        actorId: actorId || partnerId,
        orderId: order._id,
        metadata: {
          amount: codAmountNet,
          merchantOrderId,
          transactionId,
          deliveryPartnerId: partnerId ? String(partnerId) : null,
        },
      },
      { session },
    );

    await order.save({ session });
    await session.commitTransaction();
    if (partnerId) {
      await invalidateDeliveryCaches(partnerId).catch(() => {});
    }
    return order;
  } catch (error) {
    await session.abortTransaction();
    throw error;
  } finally {
    session.endSession();
  }
}

/** After commit, and never allowed to fail the settlement; any later settlement retries it. */
async function recordRiderEarning(order) {
  try {
    await recordRiderEarningTransaction(order);
  } catch (err) {
    logger.error("Rider earning transaction could not be recorded", {
      scope: "FINANCE",
      orderId: order.orderId,
      error: err.message,
    });
  }
}

export async function settleDeliveredOrder(orderOrId, { actorId = null } = {}) {
  const session = await mongoose.startSession();
  try {
    session.startTransaction();
    const order = await findOrderForUpdate(orderOrId, session);

    if (order.status !== "delivered") {
      order.status = "delivered";
    }
    order.orderStatus = "delivered";
    if (!order.deliveredAt) {
      order.deliveredAt = new Date();
    }

    if (!order.returnEligibleAt || !order.returnWindowExpiresAt) {
      const { eligibleAt, windowExpiresAt } = await computeReturnWindowDates(order.deliveredAt);
      order.returnEligibleAt = order.returnEligibleAt || eligibleAt;
      order.returnWindowExpiresAt = order.returnWindowExpiresAt || windowExpiresAt;
      order.returnDeadline = order.returnDeadline || windowExpiresAt;
    }

    if (order.paymentMode === "ONLINE" && !order.financeFlags?.onlinePaymentCaptured) {
      throw new Error("Cannot settle delivered online order before payment capture");
    }

    const sellerAlreadyCredited =
      order.financeFlags?.sellerSettlementCredited &&
      ["COMPLETED", "NOT_APPLICABLE"].includes(order.settlementStatus?.sellerPayout);
    // Tracked apart from deliveredSettlementApplied: a rider can be attached after the order was
    // first settled (e.g. admin forced "delivered", then assigned the rider).
    const riderPayoutOutstanding =
      Boolean(order.deliveryBoy) &&
      !order.financeFlags?.riderPayoutQueued &&
      order.settlementStatus?.riderPayout !== "COMPLETED" &&
      roundCurrency(order.paymentBreakdown?.riderPayoutTotal || 0) > 0;

    if (
      order.financeFlags?.deliveredSettlementApplied &&
      sellerAlreadyCredited &&
      !riderPayoutOutstanding
    ) {
      await session.commitTransaction();
      await recordRiderEarning(order);
      return order;
    }

    await createPendingSellerPayout(order, { session, actorId });
    if (!order.financeFlags?.deliveredSettlementApplied || riderPayoutOutstanding) {
      await createPendingRiderPayout(order, { session, actorId });
    }
    if (!order.financeFlags?.deliveredSettlementApplied) {
      await creditAdminEarning(order, { session, actorId });
    }

    order.financeFlags = {
      ...(order.financeFlags || {}),
      deliveredSettlementApplied: true,
    };

    order.settlementStatus = computeOverallSettlement(order);

    await order.save({ session });
    await session.commitTransaction();
    await recordRiderEarning(order);

    // Customer Unreachable module: a pending charge carried by this order is recovered
    // (admin earning only). Non-blocking — must never break settlement.
    if (order.unreachableRecovery?.chargeIds?.length) {
      import("../customerUnreachable/customerUnreachableService.js")
        .then(({ recoverChargesForDeliveredOrder }) => recoverChargesForDeliveredOrder(order))
        .catch((err) => {
          console.error("[unreachable] charge recovery failed:", err.message);
        });
    }

    // Create GST transaction records + the invoice backstop they trigger (see
    // gstTransactionService.createGstTransactionsForOrder). Awaited (not fire-and-forget via
    // setImmediate) so a status change - including an admin's forced "delivered" - reliably
    // finishes updating GST/invoices before the caller moves on, instead of leaving it to a
    // detached callback that could silently never complete and was only ever console.error'd.
    // createGstTransactionsForOrder has its own internal try/catch and never throws, so this
    // still can't break settlement itself; it is idempotent (checks existing records first),
    // so re-running it for an order that already has GST transactions is a no-op.
    await createGstTransactionsForOrder(order, {}).catch((err) => {
      logger.error("Post-settlement GST txn / invoice backstop creation failed", {
        scope: "GST",
        orderId: order.orderId,
        error: err.message,
      });
    });

    return order;
  } catch (error) {
    await session.abortTransaction();
    throw error;
  } finally {
    session.endSession();
  }
}

export async function reconcileCodCash(
  orderOrId,
  amount,
  deliveryPartnerId,
  { actorId = null, metadata = {} } = {},
) {
  const session = await mongoose.startSession();
  try {
    session.startTransaction();
    const order = await findOrderForUpdate(orderOrId, session);
    const partnerId = deliveryPartnerId || order.deliveryBoy;
    if (!partnerId) {
      throw new Error("Delivery partner is required for reconciliation");
    }
    if (order.paymentMode !== "COD") {
      throw new Error("COD reconciliation is only allowed for COD orders");
    }

    const requested = roundCurrency(amount || 0);
    if (requested <= 0) {
      throw new Error("Reconciliation amount must be greater than 0");
    }

    const codCollected = roundCurrency(order.paymentBreakdown?.codCollectedAmount || 0);
    const codRemitted = roundCurrency(order.paymentBreakdown?.codRemittedAmount || 0);
    const codPending = roundCurrency(codCollected - codRemitted);
    if (codPending <= 0) {
      throw new Error("No COD pending amount for this order");
    }
    if (requested > codPending) {
      throw new Error("Reconciliation amount exceeds COD pending amount");
    }

    await updateCashInHand({
      ownerType: OWNER_TYPE.DELIVERY_PARTNER,
      ownerId: partnerId,
      deltaAmount: -requested,
      session,
    });

    const adminCredit = await creditWallet({
      ownerType: OWNER_TYPE.ADMIN,
      ownerId: null,
      amount: requested,
      bucket: "available",
      session,
    });

    const riderWallet = await getOrCreateWallet(
      OWNER_TYPE.DELIVERY_PARTNER,
      partnerId,
      { session },
    );

    await createLedgerEntry(
      {
        orderId: order._id,
        walletId: riderWallet._id,
        actorType: OWNER_TYPE.DELIVERY_PARTNER,
        actorId: partnerId,
        type: LEDGER_TRANSACTION_TYPE.COD_REMITTED,
        direction: LEDGER_DIRECTION.DEBIT,
        amount: requested,
        paymentMode: "COD",
        metadata,
        description: "COD remitted by delivery partner",
        reference: order.orderId,
      },
      { session },
    );

    await createLedgerEntry(
      {
        orderId: order._id,
        walletId: adminCredit.wallet._id,
        actorType: OWNER_TYPE.ADMIN,
        actorId: null,
        type: LEDGER_TRANSACTION_TYPE.COD_REMITTED,
        direction: LEDGER_DIRECTION.CREDIT,
        amount: requested,
        paymentMode: "COD",
        metadata,
        description: "COD remittance credited to admin wallet",
        reference: order.orderId,
        balanceBefore: adminCredit.before,
        balanceAfter: adminCredit.after,
      },
      { session },
    );

    const nextRemitted = addMoney(codRemitted, requested);
    const nextPending = roundCurrency(codCollected - nextRemitted);

    if (!order.paymentBreakdown) order.paymentBreakdown = {};
    order.paymentBreakdown.codCollectedAmount = codCollected;
    order.paymentBreakdown.codRemittedAmount = nextRemitted;
    order.paymentBreakdown.codPendingAmount = nextPending;

    order.paymentStatus =
      nextPending <= 0
        ? ORDER_PAYMENT_STATUS.COD_RECONCILED
        : ORDER_PAYMENT_STATUS.PARTIALLY_REMITTED;

    if (nextPending <= 0) {
      if (!order.settlementStatus) order.settlementStatus = {};
      order.settlementStatus.reconciledAt = new Date();
    }

    await createFinanceAuditLog(
      {
        action: "COD_RECONCILED",
        actorType: OWNER_TYPE.ADMIN,
        actorId: actorId || null,
        orderId: order._id,
        metadata: {
          amount: requested,
          deliveryPartnerId: String(partnerId),
          codRemittedAmount: nextRemitted,
          codPendingAmount: nextPending,
        },
      },
      { session },
    );

    await order.save({ session });
    await session.commitTransaction();
    await invalidateDeliveryCaches(partnerId).catch(() => {});
    return order;
  } catch (error) {
    await session.abortTransaction();
    throw error;
  } finally {
    session.endSession();
  }
}

export async function reverseOrderFinanceOnCancellation(
  orderOrId,
  { actorId = null, reason = "Order cancelled before settlement" } = {},
) {
  const session = await mongoose.startSession();
  try {
    session.startTransaction();
    const order = await findOrderForUpdate(orderOrId, session);

    if (order.paymentMode === "ONLINE" && order.financeFlags?.onlinePaymentCaptured) {
      const refundAmount = roundCurrency(order.paymentBreakdown?.grandTotal || 0);
      if (refundAmount > 0) {
        const debitResult = await debitWallet({
          ownerType: OWNER_TYPE.ADMIN,
          ownerId: null,
          amount: refundAmount,
          bucket: "available",
          session,
        });

        await createLedgerEntry(
          {
            orderId: order._id,
            walletId: debitResult.wallet._id,
            actorType: OWNER_TYPE.ADMIN,
            actorId: null,
            type: LEDGER_TRANSACTION_TYPE.REFUND,
            direction: LEDGER_DIRECTION.DEBIT,
            amount: refundAmount,
            paymentMode: "ONLINE",
            description: reason,
            reference: order.orderId,
            balanceBefore: debitResult.before,
            balanceAfter: debitResult.after,
          },
          { session },
        );
      }
      order.paymentStatus = ORDER_PAYMENT_STATUS.REFUNDED;
    }

    // NEW: Refund Wallet Amount Used
    const walletUsed = roundCurrency(order.pricing?.walletAmount || order.paymentBreakdown?.walletAmount || 0);
    if (walletUsed > 0) {
      await creditWallet({
        ownerType: OWNER_TYPE.CUSTOMER,
        ownerId: order.customer,
        amount: walletUsed,
        bucket: "available",
        session,
      });

      const customerWallet = await getOrCreateWallet(OWNER_TYPE.CUSTOMER, order.customer, { session });
      await createLedgerEntry(
        {
          orderId: order._id,
          walletId: customerWallet._id,
          actorType: OWNER_TYPE.CUSTOMER,
          actorId: order.customer,
          type: LEDGER_TRANSACTION_TYPE.WALLET_REFUND,
          direction: LEDGER_DIRECTION.CREDIT,
          amount: walletUsed,
          paymentMode: "WALLET",
          description: `Refund for wallet payment: ${reason}`,
          reference: order.orderId,
        },
        { session },
      );
    }

    order.settlementStatus = {
      ...(order.settlementStatus || {}),
      overall: ORDER_SETTLEMENT_STATUS.CANCELLED,
      sellerPayout: "NOT_APPLICABLE",
      riderPayout: "NOT_APPLICABLE",
    };

    await createFinanceAuditLog(
      {
        action: "FINANCE_ADJUSTMENT_APPLIED",
        actorType: OWNER_TYPE.ADMIN,
        actorId: actorId || null,
        orderId: order._id,
        metadata: { reason },
      },
      { session },
    );

    await order.save({ session });
    await refundOfferBudgetForCancelledOrder(order._id, { session });
    await session.commitTransaction();
    return order;
  } catch (error) {
    await session.abortTransaction();
    throw error;
  } finally {
    session.endSession();
  }
}

export async function handleRtoFinance(orderOrId, { actorId = null, reason = "RTO deduction" } = {}) {
  const session = await mongoose.startSession();
  try {
    session.startTransaction();
    const order = await findOrderForUpdate(orderOrId, session);

    const shippingFee = roundCurrency(order.pricing?.deliveryFee || order.paymentBreakdown?.deliveryFeeCharged || 0);
    const platformFee = roundCurrency(order.pricing?.platformFee || order.paymentBreakdown?.platformFeeCharged || 0);
    const penaltyBase = shippingFee + platformFee;
    const gstOnPenalty = roundCurrency(penaltyBase * 0.18);
    const totalPenalty = penaltyBase + gstOnPenalty;

    if (order.paymentMode === "ONLINE" && order.financeFlags?.onlinePaymentCaptured) {
      const grandTotal = roundCurrency(order.paymentBreakdown?.grandTotal || order.pricing?.total || 0);
      const refundAmount = Math.max(grandTotal - totalPenalty, 0);

      if (refundAmount > 0) {
        const debitResult = await debitWallet({
          ownerType: OWNER_TYPE.ADMIN,
          ownerId: null,
          amount: refundAmount,
          bucket: "available",
          session,
        });
        
        await creditWallet({
          ownerType: OWNER_TYPE.CUSTOMER,
          ownerId: order.customer,
          amount: refundAmount,
          bucket: "available",
          session,
        });

        const customerWallet = await getOrCreateWallet(OWNER_TYPE.CUSTOMER, order.customer, { session });
        await createLedgerEntry(
          {
            orderId: order._id,
            walletId: customerWallet._id,
            actorType: OWNER_TYPE.CUSTOMER,
            actorId: order.customer,
            type: LEDGER_TRANSACTION_TYPE.WALLET_REFUND,
            direction: LEDGER_DIRECTION.CREDIT,
            amount: refundAmount,
            paymentMode: "WALLET",
            description: `Refund for prepaid RTO (deducted penalty: ${totalPenalty})`,
            reference: order.orderId,
          },
          { session },
        );
      }
      order.paymentStatus = ORDER_PAYMENT_STATUS.REFUNDED;
    } else if (order.paymentMode === "COD") {
      // Add penalty to customer pending dues
      await User.findByIdAndUpdate(
        order.customer,
        { $inc: { pendingDues: totalPenalty } },
        { session }
      );
    }

    order.settlementStatus = {
      ...(order.settlementStatus || {}),
      overall: ORDER_SETTLEMENT_STATUS.CANCELLED,
      sellerPayout: "NOT_APPLICABLE",
      riderPayout: "NOT_APPLICABLE",
    };

    await order.save({ session });
    await session.commitTransaction();
    return { order, penaltyApplied: totalPenalty };
  } catch (error) {
    await session.abortTransaction();
    throw error;
  } finally {
    session.endSession();
  }
}

export async function handleDamagedReturnFinance(orderOrId, penaltyAmount, { actorId = null } = {}) {
  const session = await mongoose.startSession();
  try {
    session.startTransaction();
    const order = await findOrderForUpdate(orderOrId, session);

    // Charge seller by debiting their wallet
    const debitResult = await debitWallet({
      ownerType: OWNER_TYPE.SELLER,
      ownerId: order.seller,
      amount: penaltyAmount,
      bucket: "available",
      session,
    });

    const sellerWallet = await getOrCreateWallet(OWNER_TYPE.SELLER, order.seller, { session });
    await createLedgerEntry(
      {
        orderId: order._id,
        walletId: sellerWallet._id,
        actorType: OWNER_TYPE.SELLER,
        actorId: order.seller,
        type: LEDGER_TRANSACTION_TYPE.SELLER_PENALTY,
        direction: LEDGER_DIRECTION.DEBIT,
        amount: penaltyAmount,
        paymentMode: "WALLET",
        description: `Penalty for Damaged/Expired on-the-spot return`,
        reference: order.orderId,
        balanceBefore: debitResult.before,
        balanceAfter: debitResult.after,
      },
      { session },
    );

    // Credit Admin wallet
    await creditWallet({
      ownerType: OWNER_TYPE.ADMIN,
      ownerId: null,
      amount: penaltyAmount,
      bucket: "available",
      session,
    });

    await session.commitTransaction();
    return order;
  } catch (error) {
    await session.abortTransaction();
    throw error;
  } finally {
    session.endSession();
  }
}

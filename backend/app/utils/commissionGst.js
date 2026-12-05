import { COMMISSION_GST_RATE_PERCENT } from "../constants/finance.js";
import { roundCurrency } from "./money.js";

/** 18% GST on Zoogno's product commission, which the seller bears out of their payout. */
export function computeCommissionGstAmount(commissionBase) {
  const base = Math.max(Number(commissionBase) || 0, 0);
  return roundCurrency((base * COMMISSION_GST_RATE_PERCENT) / 100);
}

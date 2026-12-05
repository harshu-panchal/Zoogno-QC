import { COMMISSION_GST_RATE_PERCENT } from "../constants/finance.js";
import { roundCurrency } from "./money.js";

export function resolveCommissionGstRate(configuredRate) {
  const rate = Number(configuredRate ?? COMMISSION_GST_RATE_PERCENT);
  return Number.isFinite(rate) && rate >= 0 ? rate : COMMISSION_GST_RATE_PERCENT;
}

/** GST on Zoogno's product commission, which the seller bears out of their payout. */
export function computeCommissionGstAmount(commissionBase, configuredRate) {
  const base = Math.max(Number(commissionBase) || 0, 0);
  return roundCurrency((base * resolveCommissionGstRate(configuredRate)) / 100);
}

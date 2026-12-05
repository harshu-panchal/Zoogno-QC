/**
 * GST TCS under CGST s.52, withheld by Zoogno from a seller's payout. The only place that decides
 * whether it applies, so the payout, the GSTR records and the TCS report cannot disagree.
 *
 * Withheld only on a taxable supply by a GST-registered seller on the Section 52 mechanism.
 * Not withheld from:
 *  - unregistered sellers (their supplies through an e-commerce operator are not taxable supplies
 *    on which TCS is collected) and composition dealers (barred from supplying where TCS applies);
 *  - Section 9(5) supplies such as restaurant service, where the operator pays the GST itself;
 *  - exempt / nil-rated goods (GST rate 0).
 * The base is the net value of the supply: GST-inclusive price, less any discount the seller
 * funds, less the GST contained in it.
 */
import { ECO_TAX_MECHANISM, SELLER_GST_STATUS } from "../constants/finance.js";
import { roundCurrency } from "./money.js";

/** 0.25% CGST + 0.25% SGST, or 0.5% IGST (Notification 15/2024-Central Tax, 10 July 2024). */
export const STATUTORY_TCS_RATE_PERCENT = 0.5;

export const TCS_EXCLUSION = {
  NO_SELLER_PROFILE: "NO_SELLER_PROFILE",
  SELLER_NOT_REGISTERED: "SELLER_NOT_REGISTERED",
  SELLER_GSTIN_MISSING: "SELLER_GSTIN_MISSING",
  NOT_SECTION_52: "NOT_SECTION_52",
  DISABLED: "DISABLED",
  EXEMPT_SUPPLY: "EXEMPT_SUPPLY",
  GST_RATE_UNKNOWN: "GST_RATE_UNKNOWN",
  RESTAURANT_SERVICE: "RESTAURANT_SERVICE",
};

const GSTIN_PATTERN = /^\d{2}[A-Z0-9]{13}$/i;
const RESTAURANT_SERVICE_SAC_PREFIX = "9963";

/** Admin > GST Config may lower or switch off the rate, never raise it above the legal one. */
export function resolveTcsRate(gstConfig) {
  const configured = Number(gstConfig?.tcsRate ?? STATUTORY_TCS_RATE_PERCENT);
  if (!Number.isFinite(configured) || configured <= 0) return 0;
  return Math.min(configured, STATUTORY_TCS_RATE_PERCENT);
}

function sellerExclusion(seller, gstConfig) {
  if (!seller) return TCS_EXCLUSION.NO_SELLER_PROFILE;
  if (seller.gstStatus !== SELLER_GST_STATUS.REGISTERED) return TCS_EXCLUSION.SELLER_NOT_REGISTERED;
  if (!GSTIN_PATTERN.test(String(seller.gstin || "").trim())) return TCS_EXCLUSION.SELLER_GSTIN_MISSING;
  const mechanism =
    seller.ecoTaxMechanism || gstConfig?.defaultEcoTaxMechanism || ECO_TAX_MECHANISM.SECTION_52_TCS;
  if (mechanism !== ECO_TAX_MECHANISM.SECTION_52_TCS) return TCS_EXCLUSION.NOT_SECTION_52;
  return resolveTcsRate(gstConfig) > 0 ? null : TCS_EXCLUSION.DISABLED;
}

function lineExclusion(line) {
  if (String(line.hsnCode || "").startsWith(RESTAURANT_SERVICE_SAC_PREFIX)) {
    return TCS_EXCLUSION.RESTAURANT_SERVICE;
  }
  if (line.gstRate === undefined || line.gstRate === null) return TCS_EXCLUSION.GST_RATE_UNKNOWN;
  return Number(line.gstRate) > 0 ? null : TCS_EXCLUSION.EXEMPT_SUPPLY;
}

/**
 * @param {Array<{itemSubtotal:number, gstRate?:number, hsnCode?:string}>} lineItems
 * @param seller {gstStatus, gstin, ecoTaxMechanism}
 */
export function computeSellerTcs({ lineItems = [], seller, gstConfig, sellerFundedDiscount = 0 } = {}) {
  const blocked = sellerExclusion(seller, gstConfig);
  const rate = blocked ? 0 : resolveTcsRate(gstConfig);
  const total = lineItems.reduce((sum, line) => sum + Number(line.itemSubtotal || 0), 0);

  const lines = lineItems.map((line) => {
    const exclusion = blocked || lineExclusion(line);
    if (exclusion) {
      return { tcsTaxableValue: 0, tcsAmount: 0, tcsExclusionReason: exclusion };
    }
    const gross = Number(line.itemSubtotal || 0);
    const discount = total > 0 ? (Number(sellerFundedDiscount || 0) * gross) / total : 0;
    const taxable = roundCurrency((Math.max(0, gross - discount) * 100) / (100 + Number(line.gstRate)));
    return {
      tcsTaxableValue: taxable,
      tcsAmount: roundCurrency((taxable * rate) / 100),
      tcsExclusionReason: null,
    };
  });

  const tcsAmount = roundCurrency(lines.reduce((sum, line) => sum + line.tcsAmount, 0));
  const tcsTaxableValue = roundCurrency(lines.reduce((sum, line) => sum + line.tcsTaxableValue, 0));
  return {
    lines,
    tcsAmount,
    tcsTaxableValue,
    tcsRate: tcsTaxableValue > 0 ? rate : 0,
    tcsExclusionReason: tcsTaxableValue > 0 ? null : lines[0]?.tcsExclusionReason || blocked,
  };
}

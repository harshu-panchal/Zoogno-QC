/**
 * GST added ON TOP of the price at checkout (client decision of 2026-12-07), switched on by
 * Admin > GST Config (gstOnTopEnabled, optional gstOnTopFrom cut-over):
 *
 *  - Food (product type FOOD, utils/productType.js): Zoogno pays 5% GST under CGST Section 9(5).
 *    Menu prices exclude GST, so the 5% is added to the bill. The taxable value is the food after
 *    ALL discounts (seller- and Zoogno-funded; on an order that also has goods, the food's share
 *    of them), plus the restaurant's packaging charge.
 *  - Every order: GST (18% by default) is added to the delivery, surge, handling and platform fees.
 *  - Goods prices stay GST-inclusive, as before.
 *
 * The mode is frozen on each order (paymentBreakdown.gstPricingMode). Orders priced before the
 * switch stay INCLUSIVE, and every reader must check the mode before backing tax out of a price.
 *
 * Every GST amount is rounded so that taxable value + GST, split back at the same rate, returns
 * exactly the same taxable value. Code that backs GST out of a GST-inclusive amount therefore
 * gets the same numbers when it is given (taxable value + GST).
 */
import {
  ECO_TAX_MECHANISM,
  GST_PRICING_MODE,
  SELLER_BUSINESS_TYPE,
} from "../constants/finance.js";
import { roundCurrency } from "./money.js";
import { isFoodLineItem } from "./productType.js";

export const DEFAULT_RESTAURANT_GST_RATE = 5;
export const DEFAULT_RESTAURANT_SAC = "996331";
export const DEFAULT_SERVICE_FEE_GST_RATE = 18;
export const MAX_PACKAGING_CHARGE = 1000;

/** Fees that carry GST, keyed as in paymentBreakdown.serviceGstRates. */
export const SERVICE_FEES = [
  { key: "deliveryFee", field: "deliveryFeeCharged" },
  { key: "surgeCharge", field: "surgeChargeCharged" },
  { key: "handlingFee", field: "handlingFeeCharged" },
  { key: "platformFee", field: "platformFeeCharged" },
];

const num = (value) => Number(value) || 0;

function rateOr(value, fallback) {
  const rate = Number(value);
  return Number.isFinite(rate) && rate >= 0 && rate <= 28 ? rate : fallback;
}

/** Whether new orders are priced with GST on top, and at which restaurant rate. */
export function gstOnTopSettings(gstConfig = {}, now = new Date()) {
  const from = gstConfig?.gstOnTopFrom ? new Date(gstConfig.gstOnTopFrom) : null;
  const started = !from || Number.isNaN(from.getTime()) || now >= from;
  return {
    enabled: gstConfig?.gstOnTopEnabled === true && started,
    restaurantGstRate: rateOr(gstConfig?.restaurantGstRate, DEFAULT_RESTAURANT_GST_RATE),
    restaurantSac: String(gstConfig?.restaurantSac || DEFAULT_RESTAURANT_SAC),
  };
}

/** Restaurant service, where Zoogno pays the GST under Section 9(5). */
export function isRestaurantSupply(sellerTaxProfile) {
  if (!sellerTaxProfile) return false;
  return (
    sellerTaxProfile.businessType === SELLER_BUSINESS_TYPE.RESTAURANT ||
    sellerTaxProfile.ecoTaxMechanism === ECO_TAX_MECHANISM.SECTION_9_5
  );
}

export function isGstOnTop(breakdown) {
  return breakdown?.gstPricingMode === GST_PRICING_MODE.ON_TOP;
}

/** GST added to a GST-exclusive amount. */
export function addGst(taxableValue, gstRate) {
  const taxable = roundCurrency(Math.max(0, num(taxableValue)));
  const rate = Math.max(0, num(gstRate));
  const gstAmount = roundCurrency((taxable * rate) / 100);
  return { taxableValue: taxable, gstRate: rate, gstAmount, grossValue: roundCurrency(taxable + gstAmount) };
}

function splitCgstSgst(gstAmount) {
  const cgstAmount = roundCurrency(gstAmount / 2);
  return { cgstAmount, sgstAmount: roundCurrency(gstAmount - cgstAmount), igstAmount: 0 };
}

/**
 * Section 9(5) GST on a restaurant order.
 * Restaurant and customer are in the same delivery area, so the tax is CGST + SGST.
 *
 * @param lineItems        [{ itemSubtotal }] food lines at menu price (GST-exclusive)
 * @param discount         every discount on the order: seller offers and Zoogno coupons/offers
 * @param packagingCharge  the restaurant's packaging charge (part of the same supply)
 */
export function computeSection95({
  lineItems = [],
  discount = 0,
  packagingCharge = 0,
  gstRate = DEFAULT_RESTAURANT_GST_RATE,
  sac = DEFAULT_RESTAURANT_SAC,
} = {}) {
  const foodValue = roundCurrency(lineItems.reduce((sum, line) => sum + num(line.itemSubtotal), 0));
  const discountApplied = roundCurrency(Math.min(Math.max(num(discount), 0), foodValue));
  let allocated = 0;

  const lines = lineItems.map((line, index) => {
    const gross = roundCurrency(num(line.itemSubtotal));
    let share = 0;
    if (discountApplied > 0 && foodValue > 0) {
      // The last line takes the remainder so the shares add up to the discount exactly.
      share = index === lineItems.length - 1
        ? roundCurrency(Math.max(0, discountApplied - allocated))
        : roundCurrency((discountApplied * gross) / foodValue);
      allocated = roundCurrency(allocated + share);
    }
    const tax = addGst(Math.max(0, gross - share), gstRate);
    return {
      gstRate: tax.gstRate,
      gstApplicable: true,
      gstOnTop: true,
      sacCode: sac,
      gstDiscountShare: share,
      gstTaxableValue: tax.taxableValue,
      gstAmount: tax.gstAmount,
      // What the customer pays for the line, GST included (read by orderLineSale & invoices).
      gstNetValue: tax.grossValue,
    };
  });

  const foodTaxableValue = roundCurrency(lines.reduce((sum, line) => sum + line.gstTaxableValue, 0));
  const foodGstAmount = roundCurrency(lines.reduce((sum, line) => sum + line.gstAmount, 0));
  const packaging = addGst(packagingCharge, gstRate);
  const gstAmount = roundCurrency(foodGstAmount + packaging.gstAmount);

  return {
    applicable: true,
    sac,
    gstRate: num(gstRate),
    foodValue,
    discount: discountApplied,
    foodTaxableValue,
    foodGstAmount,
    packagingValue: packaging.taxableValue,
    packagingGstAmount: packaging.gstAmount,
    taxableValue: roundCurrency(foodTaxableValue + packaging.taxableValue),
    gstAmount,
    ...splitCgstSgst(gstAmount),
    lines,
  };
}

/** GST added to each Zoogno fee on the order, at the rates frozen on it. */
export function computeServiceFeeGst(breakdown = {}) {
  const rates = breakdown.serviceGstRates || {};
  const result = { total: 0 };
  for (const { key, field } of SERVICE_FEES) {
    const fallback = key === "surgeCharge" ? rates.deliveryFee : undefined;
    const tax = addGst(breakdown[field], rateOr(rates[key] ?? fallback, DEFAULT_SERVICE_FEE_GST_RATE));
    result[key] = { taxableValue: tax.taxableValue, gstRate: tax.gstRate, gstAmount: tax.gstAmount };
    result.total = roundCurrency(result.total + tax.gstAmount);
  }
  return result;
}

/**
 * The amount to back GST out of for a fee: the fee itself on GST-inclusive orders, the fee plus
 * the GST added to it on GST-on-top orders.
 */
export function feeAmountIncludingGst(breakdown = {}, key) {
  const fee = SERVICE_FEES.find((f) => f.key === key);
  const charged = roundCurrency(num(fee ? breakdown[fee.field] : 0));
  if (!isGstOnTop(breakdown)) return charged;
  return roundCurrency(charged + num(breakdown.serviceFeeGst?.[key]?.gstAmount));
}

/**
 * Recomputes every derived total of ONE seller's breakdown from its parts, in place. Called by
 * pricing and again after each checkout adjustment (handling fee moved, surge, free delivery,
 * capped discounts, tip), so the GST and the amount payable can never drift apart.
 * A later unreachable-charge add-on is applied on top of this (customerUnreachableService).
 */
export function finalizeBreakdownTotals(breakdown) {
  const bd = breakdown;
  const onTop = isGstOnTop(bd);
  let taxTotal = 0;

  if (onTop && bd.section95?.applicable) {
    const lineItems = Array.isArray(bd.lineItems) ? bd.lineItems : [];
    // Only the food lines; goods lines keep the seller's GST-inclusive figures (lineGst.js).
    const foodLines = lineItems.filter(isFoodLineItem);
    const foodValue = foodLines.reduce((sum, line) => sum + num(line.itemSubtotal), 0);
    const allValue = lineItems.reduce((sum, line) => sum + num(line.itemSubtotal), 0);
    // Order-level discounts are shared between food and goods in proportion to their value.
    const foodDiscount = foodLines.length === lineItems.length || allValue <= 0
      ? num(bd.discountTotal)
      : roundCurrency((num(bd.discountTotal) * foodValue) / allValue);
    const s95 = computeSection95({
      lineItems: foodLines,
      discount: foodDiscount,
      packagingCharge: bd.packagingCharge,
      gstRate: bd.section95.gstRate,
      sac: bd.section95.sac,
    });
    foodLines.forEach((line, index) => Object.assign(line, s95.lines[index]));
    const { lines, ...block } = s95;
    bd.section95 = block;
    taxTotal += s95.gstAmount;
  }
  if (onTop) {
    bd.serviceFeeGst = computeServiceFeeGst(bd);
    taxTotal += bd.serviceFeeGst.total;
  }
  bd.taxTotal = roundCurrency(taxTotal);

  const fees =
    num(bd.deliveryFeeCharged) +
    num(bd.surgeChargeCharged) +
    num(bd.handlingFeeCharged) +
    num(bd.platformFeeCharged);
  bd.grandTotal = roundCurrency(
    Math.max(
      0,
      num(bd.productSubtotal) +
        num(bd.packagingCharge) +
        fees -
        num(bd.discountTotal) +
        num(bd.tipTotal) +
        bd.taxTotal,
    ),
  );

  // The tip passes straight to the rider, so only the rider's earnings are a platform cost.
  const riderCost = num(bd.riderPayoutBase) + num(bd.riderPayoutDistance) + num(bd.riderPayoutBonus);
  bd.platformLogisticsMargin = roundCurrency(fees - riderCost);
  bd.platformTotalEarning = roundCurrency(
    num(bd.adminProductCommissionTotal) + bd.platformLogisticsMargin - num(bd.platformFundedDiscount),
  );
  return bd;
}

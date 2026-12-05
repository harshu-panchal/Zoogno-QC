/**
 * GST contained in what the customer pays. Shelf prices and Zoogno's fees are GST-INCLUSIVE
 * (nothing is added at checkout), so tax is always backed out of the amount, never added on top.
 * The order, the invoice register, the GST ledger and the reports all go through here.
 */
import {
  ECO_TAX_MECHANISM,
  SELLER_GST_STATUS,
} from "../constants/finance.js";
import { roundCurrency } from "./money.js";

export function splitInclusive(value, gstRate) {
  const net = roundCurrency(value || 0);
  const rate = Math.max(Number(gstRate) || 0, 0);
  const taxableValue = roundCurrency((net * 100) / (100 + rate));
  // Derived by subtraction so that taxable + GST always equals the amount paid, to the paisa.
  return { taxableValue, gstAmount: roundCurrency(net - taxableValue) };
}

/**
 * A seller's supply carries GST when the seller is registered, or when it falls under
 * Section 9(5), where Zoogno pays the tax whatever the seller's own status.
 */
export function isSellerSupplyTaxable(seller, gstConfig) {
  if (!seller) return false;
  if (seller.gstStatus === SELLER_GST_STATUS.REGISTERED) return true;
  const mechanism = seller.ecoTaxMechanism || gstConfig?.defaultEcoTaxMechanism;
  return mechanism === ECO_TAX_MECHANISM.SECTION_9_5;
}

/**
 * Per-line GST frozen on the order when it is priced.
 * @param {Array<{itemSubtotal:number, gstRate?:number}>} lineItems
 */
export function computeSellerLineGst({ lineItems = [], seller, gstConfig, sellerFundedDiscount = 0 } = {}) {
  const taxable = isSellerSupplyTaxable(seller, gstConfig);
  const total = lineItems.reduce((sum, line) => sum + Number(line.itemSubtotal || 0), 0);
  const discountTotal = roundCurrency(Math.min(Math.max(Number(sellerFundedDiscount) || 0, 0), total));
  let allocated = 0;

  return lineItems.map((line, index) => {
    const gross = roundCurrency(line.itemSubtotal || 0);
    let discount = 0;
    if (discountTotal > 0 && total > 0) {
      // The last line takes the remainder so the shares add up to the discount exactly.
      discount = index === lineItems.length - 1
        ? roundCurrency(Math.max(0, discountTotal - allocated))
        : roundCurrency((discountTotal * gross) / total);
      allocated = roundCurrency(allocated + discount);
    }
    const net = roundCurrency(Math.max(0, gross - discount));
    const gstRate = Math.max(Number(line.gstRate) || 0, 0);
    const split = splitInclusive(net, taxable ? gstRate : 0);
    return {
      gstRate,
      gstApplicable: taxable,
      gstDiscountShare: discount,
      gstNetValue: net,
      gstTaxableValue: split.taxableValue,
      gstAmount: split.gstAmount,
    };
  });
}

/**
 * What one order line (or `quantity` units of it, for a return) was sold for, and at which rate.
 * Orders priced before the rate was recorded have neither, and stay at 0%: today's product rate
 * is not evidence of what applied then.
 */
export function orderLineSale(order, index, quantity) {
  const item = order?.items?.[index] || {};
  const lineQuantity = Number(item.quantity) || 1;
  const units = quantity ?? lineQuantity;
  const frozen = order?.paymentBreakdown?.lineItems?.[index];

  if (frozen?.gstNetValue !== undefined && frozen?.gstNetValue !== null) {
    const ratio = units / lineQuantity;
    const netValue = roundCurrency(frozen.gstNetValue * ratio);
    const discount = roundCurrency((frozen.gstDiscountShare || 0) * ratio);
    return {
      quantity: units,
      grossValue: roundCurrency(netValue + discount),
      discount,
      netValue,
      gstRate: Number(frozen.gstRate) || 0,
    };
  }

  const grossValue = roundCurrency((Number(item.price) || 0) * units);
  return {
    quantity: units,
    grossValue,
    discount: 0,
    netValue: grossValue,
    gstRate: Number(item.gstRate) || 0,
  };
}

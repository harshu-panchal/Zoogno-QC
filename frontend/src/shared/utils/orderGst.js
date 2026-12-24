// GST contained in what the customer paid, read from the rates frozen on the order. Mirrors
// backend/app/utils/lineGst.js: prices and fees are GST-inclusive, so tax is backed out.

const money = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;

export function splitInclusive(value, gstRate) {
  const net = money(value);
  const rate = Math.max(Number(gstRate) || 0, 0);
  const taxable = money((net * 100) / (100 + rate));
  const gst = money(net - taxable);
  const cgst = money(gst / 2);
  return { net, rate, taxable, gst, cgst, sgst: money(gst - cgst) };
}

/**
 * One order line. `recorded` is false for orders placed before the rate was saved with them:
 * they show no tax split rather than an assumed rate.
 */
export function getLineGst(order, index) {
  const item = order?.items?.[index] || {};
  const quantity = item.quantity || item.qty || 1;
  const frozen = order?.paymentBreakdown?.lineItems?.[index];

  if (frozen?.gstNetValue !== undefined && frozen?.gstNetValue !== null) {
    const applicable = frozen.gstApplicable !== false;
    return {
      recorded: true,
      applicable,
      discount: money(frozen.gstDiscountShare),
      ...splitInclusive(frozen.gstNetValue, applicable ? frozen.gstRate : 0),
    };
  }

  const recorded = item.gstRate !== undefined && item.gstRate !== null;
  return {
    recorded,
    applicable: recorded,
    discount: 0,
    ...splitInclusive((item.price || 0) * quantity, recorded ? item.gstRate : 0),
  };
}

export function getServiceGstRate(order, key) {
  const rates = order?.paymentBreakdown?.serviceGstRates || {};
  if (key === "surgeCharge") return rates.surgeCharge ?? rates.deliveryFee ?? 18;
  return rates[key] ?? 18;
}

/** True for orders priced with GST ADDED to food (restaurants) and fees (backend utils/gstOnTop.js). */
export function isGstOnTop(order) {
  return order?.paymentBreakdown?.gstPricingMode === "ON_TOP";
}

/**
 * A fee as an amount to back GST out of: the fee itself on GST-inclusive orders, the fee plus
 * the GST frozen on the order when GST was added on top.
 */
export function feeWithGst(order, key, amount) {
  const fee = money(amount);
  if (!isGstOnTop(order)) return fee;
  return money(fee + Number(order?.paymentBreakdown?.serviceFeeGst?.[key]?.gstAmount || 0));
}

export function getPlatformFundedDiscount(order) {
  const breakdown = order?.paymentBreakdown || {};
  if (breakdown.platformFundedDiscount !== undefined) return money(breakdown.platformFundedDiscount);
  const total = Number(order?.pricing?.discount || breakdown.discountTotal || 0);
  return money(Math.max(0, total - Number(breakdown.sellerFundedDiscount || 0)));
}

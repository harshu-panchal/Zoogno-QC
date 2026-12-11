/**
 * zoognoDocumentLines.js - PURE: builds the lines of Zoogno's own documents (ZF, ZS, CR, CU)
 * from an order's frozen paymentBreakdown. No database access, so the rules are unit-tested.
 *
 * Amounts are never recomputed from today's settings. The GST on each line is the GST the
 * customer actually paid (or, for commission, what was deducted from the seller's payout);
 * it is only split into CGST + SGST (same state) or IGST (different states) here.
 */
import {
  GST_PRICING_MODE,
  SELLER_GST_STATUS,
  ZOOGNO_LINE_KIND,
  ZOOGNO_SERIES,
} from "../../constants/finance.js";
import { roundCurrency } from "../../utils/money.js";
import { isFoodLine } from "../../utils/productType.js";
import { displayStateName } from "../../utils/placeOfSupply.js";
import { nameWithVariant } from "../../utils/itemName.js";

const num = (v) => Number(v) || 0;

/** Split a GST amount that is already fixed. */
export function splitGst(gstAmount, isInterState) {
  const gst = roundCurrency(num(gstAmount));
  if (isInterState) return { cgstAmount: 0, sgstAmount: 0, igstAmount: gst, gstAmount: gst };
  const cgstAmount = roundCurrency(gst / 2);
  return { cgstAmount, sgstAmount: roundCurrency(gst - cgstAmount), igstAmount: 0, gstAmount: gst };
}

export function isInterStateSupply(supplierStateCode, posCode) {
  return Boolean(supplierStateCode && posCode && supplierStateCode !== posCode);
}

/** Place of Supply fields stored on each line. */
function posFields(posCode, interState) {
  return {
    placeOfSupplyCode: posCode || "",
    placeOfSupply: displayStateName(posCode),
    isInterState: Boolean(interState),
  };
}

function line({ kind, description, hsnSac, taxableValue, gstRate, gstAmount, interState, posCode, extra = {} }) {
  const taxable = roundCurrency(num(taxableValue));
  const tax = splitGst(gstAmount, interState);
  return {
    kind,
    description,
    hsnSac: hsnSac || "",
    quantity: 1,
    unitPrice: taxable,
    grossValue: taxable,
    discountAmount: 0,
    taxableValue: taxable,
    gstRate: num(gstRate),
    ...tax,
    lineTotal: roundCurrency(taxable + tax.gstAmount),
    ...posFields(posCode, interState),
    ...extra,
  };
}

export function totalsFromLines(lines) {
  const sum = (key) => roundCurrency(lines.reduce((acc, l) => acc + num(l[key]), 0));
  return {
    taxableValue: sum("taxableValue"),
    cgstAmount: sum("cgstAmount"),
    sgstAmount: sum("sgstAmount"),
    igstAmount: sum("igstAmount"),
    gstAmount: sum("gstAmount"),
    grandTotal: sum("lineTotal"),
  };
}

const FEE_LINES = [
  { key: "deliveryFee", kind: ZOOGNO_LINE_KIND.DELIVERY_FEE, sac: "deliveryFeeSac", label: "Delivery charges" },
  { key: "surgeCharge", kind: ZOOGNO_LINE_KIND.SURGE_CHARGE, sac: "deliveryFeeSac", label: "Surge charge" },
  { key: "handlingFee", kind: ZOOGNO_LINE_KIND.HANDLING_FEE, sac: "handlingFeeSac", label: "Handling charges" },
  { key: "platformFee", kind: ZOOGNO_LINE_KIND.PLATFORM_FEE, sac: "platformFeeSac", label: "Platform fee" },
];

/**
 * The customer document for an order priced with GST on top: ZF for an order with food (the food
 * lines, packaging and all the fees on one invoice; any goods on the same order are on the
 * seller's own invoice), ZS for a goods-only order (fees only). Returns null when the order gets
 * none: priced before the switch, or a goods order without fees.
 *
 * Place of Supply is set per line: food and packaging at `foodPosCode` (the restaurant's
 * State, IGST Act s.12(4)), the fees at `feePosCode` (the customer's delivery State,
 * s.12(2)(b)). Each line is split into CGST+SGST or IGST against the supplier's State, so one
 * ZF may carry both. `posCode` is the old single POS, used for any of the two not given.
 *
 * @param gstConfig  SAC codes (deliveryFeeSac, handlingFeeSac, platformFeeSac)
 */
export function buildCustomerDocument(
  order,
  { supplierStateCode, posCode, foodPosCode, feePosCode, gstConfig = {} } = {},
) {
  const bd = order?.paymentBreakdown || {};
  if (bd.gstPricingMode !== GST_PRICING_MODE.ON_TOP) return null;
  const foodPos = foodPosCode || posCode || "";
  const feePos = feePosCode || posCode || "";
  const foodInterState = isInterStateSupply(supplierStateCode, foodPos);
  const feeInterState = isInterStateSupply(supplierStateCode, feePos);
  const restaurant = Boolean(bd.section95?.applicable);
  const lines = [];

  if (restaurant) {
    const items = Array.isArray(order.items) ? order.items : [];
    items.forEach((item, index) => {
      if (!isFoodLine(bd, index)) return; // goods: the seller invoices it
      const frozen = bd.lineItems?.[index] || {};
      const discount = roundCurrency(num(frozen.gstDiscountShare));
      const taxable = roundCurrency(num(frozen.gstTaxableValue));
      const tax = splitGst(frozen.gstAmount, foodInterState);
      lines.push({
        kind: ZOOGNO_LINE_KIND.FOOD,
        description: nameWithVariant(item, item.name || frozen.productName || "Item"),
        hsnSac: bd.section95.sac || "",
        productId: item.product,
        lineItemIndex: index,
        quantity: num(item.quantity) || 1,
        unitPrice: roundCurrency(num(item.price)),
        grossValue: roundCurrency(taxable + discount),
        discountAmount: discount,
        taxableValue: taxable,
        gstRate: num(frozen.gstRate ?? bd.section95.gstRate),
        ...tax,
        lineTotal: roundCurrency(taxable + tax.gstAmount),
        ...posFields(foodPos, foodInterState),
      });
    });
    if (num(bd.section95.packagingValue) > 0) {
      lines.push(
        line({
          kind: ZOOGNO_LINE_KIND.PACKAGING,
          description: "Packaging charges",
          hsnSac: bd.section95.sac,
          taxableValue: bd.section95.packagingValue,
          gstRate: bd.section95.gstRate,
          gstAmount: bd.section95.packagingGstAmount,
          interState: foodInterState,
          posCode: foodPos,
        }),
      );
    }
  }

  for (const fee of FEE_LINES) {
    const frozen = bd.serviceFeeGst?.[fee.key];
    if (!frozen || num(frozen.taxableValue) <= 0) continue;
    lines.push(
      line({
        kind: fee.kind,
        description: fee.label,
        hsnSac: gstConfig[fee.sac],
        taxableValue: frozen.taxableValue,
        gstRate: frozen.gstRate,
        gstAmount: frozen.gstAmount,
        interState: feeInterState,
        posCode: feePos,
      }),
    );
  }

  if (lines.length === 0) return null;
  return {
    series: restaurant ? ZOOGNO_SERIES.RESTAURANT_ORDER : ZOOGNO_SERIES.ORDER_FEES,
    // Any IGST line makes the document (partly) inter-State.
    isInterState: lines.some((l) => l.isInterState),
    lines,
    ...totalsFromLines(lines),
  };
}

/**
 * Commission invoice to the seller for one order: CR when the seller was GST-registered (and
 * verified) when the order was priced, CU otherwise. Uses the commission and its GST exactly
 * as deducted from the seller's payout. Null when there was no commission or the order was
 * priced before the switch.
 */
export function buildCommissionDocument(order, { supplierStateCode, posCode, gstConfig = {} } = {}) {
  const bd = order?.paymentBreakdown || {};
  if (bd.gstPricingMode !== GST_PRICING_MODE.ON_TOP) return null;
  const commission = roundCurrency(num(bd.adminProductCommissionTotal));
  if (commission <= 0) return null;

  const profile = bd.sellerTaxProfile || {};
  const registered = profile.gstStatus === SELLER_GST_STATUS.REGISTERED && Boolean(profile.gstin);
  const interState = isInterStateSupply(supplierStateCode, posCode);
  const gstRate = num(bd.commissionGstRate ?? gstConfig.commissionGstRate ?? 18);
  const gstAmount = bd.commissionGstAmount != null
    ? bd.commissionGstAmount
    : roundCurrency((commission * gstRate) / 100);

  const lines = [
    line({
      kind: ZOOGNO_LINE_KIND.COMMISSION,
      description: gstConfig.commissionDescription || "Marketplace commission",
      hsnSac: gstConfig.commissionSac,
      taxableValue: commission,
      gstRate,
      gstAmount,
      interState,
      posCode,
    }),
  ];
  return {
    series: registered ? ZOOGNO_SERIES.COMMISSION_REGISTERED : ZOOGNO_SERIES.COMMISSION_UNREGISTERED,
    recipientGstin: registered ? profile.gstin : null,
    supplyType: registered ? "B2B" : "B2C",
    isInterState: interState,
    lines,
    ...totalsFromLines(lines),
  };
}

/**
 * Credit-note lines for returned food on a ZF invoice: the matching share of each original
 * line's taxable value and GST (the same 5% the customer is refunded).
 * `returnItems`: [{ itemIndex, quantity }]
 */
export function buildReturnCreditLines(original, order, returnItems = []) {
  const items = Array.isArray(order?.items) ? order.items : [];
  const byIndex = new Map(
    (original?.lines || [])
      .filter((l) => l.kind === ZOOGNO_LINE_KIND.FOOD)
      .map((l) => [l.lineItemIndex, l]),
  );
  const out = [];
  for (const ri of returnItems) {
    const orig = byIndex.get(ri.itemIndex);
    if (!orig) continue;
    const ordered = num(items[ri.itemIndex]?.quantity) || num(orig.quantity) || 1;
    const quantity = Math.min(num(ri.quantity), ordered);
    if (quantity <= 0) continue;
    const ratio = quantity / ordered;
    const part = (v) => roundCurrency(num(v) * ratio);
    const tax = splitGst(part(orig.gstAmount), orig.isInterState ?? num(orig.igstAmount) > 0);
    const taxable = part(orig.taxableValue);
    out.push({
      ...orig,
      quantity,
      grossValue: part(orig.grossValue),
      discountAmount: part(orig.discountAmount),
      taxableValue: taxable,
      ...tax,
      lineTotal: roundCurrency(taxable + tax.gstAmount),
    });
  }
  return out;
}

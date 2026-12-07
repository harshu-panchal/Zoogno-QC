/**
 * Food vs goods, per product and per order line (client decision of 2026-12-07).
 *
 * A product is FOOD (restaurant service) or GOODS (grocery / other products), chosen on the
 * product form; one seller may sell both. On an order priced with GST on top the type is frozen
 * on each line (paymentBreakdown.lineItems[i].productType) and decides who invoices it:
 *
 *   FOOD   Zoogno, under Section 9(5): 5% added on top, on Zoogno's ZF invoice together with the
 *          packaging charge and all the fees. No TCS.
 *   GOODS  the seller, on the seller's own invoice (tax invoice or bill of supply) with the
 *          product's HSN and GST rate, prices GST-inclusive, TCS as usual. Zoogno's fees go on
 *          ZF when the order also has food, on ZS otherwise.
 *
 * Orders priced before the switch (GST inclusive) keep the old seller-level rule untouched.
 * Orders priced with GST on top before lines carried a type treat every line as the seller's
 * type, which is what they were priced as.
 */
import {
  ECO_TAX_MECHANISM,
  GST_PRICING_MODE,
  PRODUCT_TYPE,
} from "../constants/finance.js";
import { isRestaurantSupply } from "./gstOnTop.js";

const TYPES = new Set(Object.values(PRODUCT_TYPE));

/** "FOOD" | "GOODS" | null for anything else ("food", "Food Products" and the like included). */
export function normalizeProductType(value) {
  const v = String(value ?? "").trim().toUpperCase();
  if (TYPES.has(v)) return v;
  if (v.startsWith("FOOD")) return PRODUCT_TYPE.FOOD;
  if (v.startsWith("GROCERY") || v.startsWith("GOODS") || v.startsWith("OTHER")) return PRODUCT_TYPE.GOODS;
  return null;
}

/**
 * A product's type: its own, or - for products saved before the field existed - the seller's
 * (a restaurant's products are food, everyone else's are goods).
 */
export function productTypeOf(product, sellerTaxProfile) {
  const own = normalizeProductType(product?.productType);
  if (own) return own;
  return isRestaurantSupply(sellerTaxProfile) ? PRODUCT_TYPE.FOOD : PRODUCT_TYPE.GOODS;
}

/** Food line of a breakdown being priced: frozen type, or (older GST-on-top orders) all lines. */
export function isFoodLineItem(line) {
  const type = normalizeProductType(line?.productType);
  return type ? type === PRODUCT_TYPE.FOOD : true;
}

/**
 * Whether order line `index` is food that Zoogno invoices under Section 9(5). Only ever true on
 * an order priced with GST on top that carries a Section 9(5) supply.
 */
export function isFoodLine(breakdown, index) {
  if (breakdown?.gstPricingMode !== GST_PRICING_MODE.ON_TOP) return false;
  if (!breakdown?.section95?.applicable) return false;
  return isFoodLineItem(breakdown?.lineItems?.[index]);
}

/** Whether the order has any line the seller invoices (every order but an all-food one). */
export function hasSellerLines(order) {
  const items = Array.isArray(order?.items) ? order.items : [];
  const bd = order?.paymentBreakdown || {};
  return items.some((_, index) => !isFoodLine(bd, index));
}

/** Indexes of the order lines the seller invoices. */
export function sellerLineIndexes(order) {
  const items = Array.isArray(order?.items) ? order.items : [];
  const bd = order?.paymentBreakdown || {};
  return items.map((_, index) => index).filter((index) => !isFoodLine(bd, index));
}

/**
 * The tax mechanism for a seller's GOODS. A restaurant is on Section 9(5) for its food, but the
 * groceries it sells are its own supply under Section 52 like any other seller's.
 */
export function goodsEcoMechanism(mechanism) {
  return mechanism === ECO_TAX_MECHANISM.SECTION_9_5 ? ECO_TAX_MECHANISM.SECTION_52_TCS : mechanism;
}

/** The seller's tax profile as it applies to their goods (see goodsEcoMechanism). */
export function goodsTaxProfile(profile) {
  if (!profile) return profile;
  return { ...profile, ecoTaxMechanism: goodsEcoMechanism(profile.ecoTaxMechanism) };
}

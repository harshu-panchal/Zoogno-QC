/**
 * itemName.js - PURE: an order item's name with its variant, for invoices and bills:
 * "Chicken Momo" + "5 piece" -> "Chicken Momo (5 piece)".
 *
 * The variant is left off when it says nothing: a bare number ("1"), "default", an internal
 * SKU code ("chick-0D9877", stored as the variant name when the product had none), or a
 * variant the product name already carries.
 * Mirrored in frontend/src/shared/utils/itemName.js.
 */
const tidy = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
/** "1 KG" and "1KG" are the same size. */
const joinUnits = (v) => v.replace(/(\d) (?=[a-z])/gi, "$1");

export function variantLabel(item, name = item?.name) {
  const variant = tidy(item?.variantName);
  if (!variant || /^\d+(\.\d+)?$/.test(variant) || /^default$/i.test(variant)) return "";
  const slot = tidy(item?.variantSlot);
  if (variant === slot && /^\S*-\S*$/.test(variant) && /\d/.test(variant)) return "";
  const escaped = joinUnits(variant).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (new RegExp(`(^|[^a-z0-9])${escaped}($|[^a-z0-9])`, "i").test(joinUnits(tidy(name)))) return "";
  return variant;
}

export function nameWithVariant(item, name = item?.name) {
  const base = String(name || "Item");
  const label = variantLabel(item, base);
  return label ? `${base} (${label})` : base;
}

/**
 * Reports, and optionally fills in, the product type (Food / Grocery-Other) on existing products.
 *
 *   node scripts/backfill-product-type.mjs            report only (no database writes)
 *   node scripts/backfill-product-type.mjs --apply    set productType where it is missing
 *
 * Run from backend/. A product with no productType gets its seller's:
 *   - seller businessType RESTAURANT (or ecoTaxMechanism SECTION_9_5)  -> FOOD
 *   - every other seller                                               -> GOODS
 * That is exactly how such products are already priced (utils/productType.js), so --apply changes
 * no price or tax: it only makes the type visible and editable on the product form.
 *
 * Nothing else is changed: HSN codes and GST rates stay as they are. Food products whose stored
 * HSN / rate differ from the restaurant SAC and rate are LISTED; the restaurant SAC and rate are
 * set the next time the product is saved with type Food. Goods products without a valid HSN are
 * listed too, for the seller to correct.
 */
import "dotenv/config";
import dns from "dns";
import mongoose from "mongoose";

const apply = process.argv.includes("--apply");
const HSN_PATTERN = /^(\d{4}|\d{6}|\d{8})$/;

if (process.env.DNS_SERVERS) dns.setServers(process.env.DNS_SERVERS.split(","));
await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 15000, autoIndex: false });
const db = mongoose.connection.db;

const sellers = await db
  .collection("sellers")
  .find({}, { projection: { shopName: 1, businessType: 1, ecoTaxMechanism: 1 } })
  .toArray();
const foodSeller = new Set(
  sellers
    .filter((s) => s.businessType === "RESTAURANT" || s.ecoTaxMechanism === "SECTION_9_5")
    .map((s) => String(s._id)),
);

const products = db.collection("products");
const rows = await products
  .find({}, { projection: { name: 1, sellerId: 1, productType: 1, hsnCode: 1, gstRate: 1 } })
  .toArray();

const report = {
  total: rows.length,
  alreadyTyped: 0,
  toFood: [],
  toGoods: [],
  foodWithOtherHsnOrRate: [],
  goodsWithoutValidHsn: [],
};

for (const p of rows) {
  const label = `${p._id} ${p.name || ""}`.trim();
  const type = p.productType || (foodSeller.has(String(p.sellerId)) ? "FOOD" : "GOODS");
  if (p.productType) report.alreadyTyped += 1;
  else (type === "FOOD" ? report.toFood : report.toGoods).push(p._id);

  if (type === "FOOD" && (String(p.hsnCode || "") !== "996331" || Number(p.gstRate) !== 5)) {
    report.foodWithOtherHsnOrRate.push(`${label} [HSN ${p.hsnCode || "-"}, ${p.gstRate ?? "-"}%]`);
  }
  if (type === "GOODS" && !HSN_PATTERN.test(String(p.hsnCode || ""))) {
    report.goodsWithoutValidHsn.push(`${label} [HSN "${p.hsnCode || ""}"]`);
  }
}

console.log(`Products: ${report.total}`);
console.log(`  already have a type: ${report.alreadyTyped}`);
console.log(`  to set FOOD:  ${report.toFood.length}`);
console.log(`  to set GOODS: ${report.toGoods.length}`);
const list = (title, items) => {
  if (items.length === 0) return;
  console.log(`\n${title} (${items.length}):`);
  for (const line of items.slice(0, 200)) console.log(`  ${line}`);
  if (items.length > 200) console.log(`  ... and ${items.length - 200} more`);
};
list("Food products with another HSN or rate (set on their next save as Food)", report.foodWithOtherHsnOrRate);
list("Goods products without a valid HSN (seller to correct)", report.goodsWithoutValidHsn);

if (apply) {
  const now = new Date();
  const [food, goods] = await Promise.all([
    report.toFood.length
      ? products.updateMany({ _id: { $in: report.toFood }, productType: { $exists: false } }, { $set: { productType: "FOOD", updatedAt: now } })
      : { modifiedCount: 0 },
    report.toGoods.length
      ? products.updateMany({ _id: { $in: report.toGoods }, productType: { $exists: false } }, { $set: { productType: "GOODS", updatedAt: now } })
      : { modifiedCount: 0 },
  ]);
  console.log(`\nApplied: ${food.modifiedCount} set to FOOD, ${goods.modifiedCount} set to GOODS.`);
} else {
  console.log("\nReport only. Run with --apply to set the missing product types.");
}

await mongoose.disconnect();

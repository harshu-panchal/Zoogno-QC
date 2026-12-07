/**
 * Reports, and optionally fills in, the GST verification fields on existing sellers.
 *
 *   node scripts/audit-seller-gst.mjs            report only (no database writes)
 *   node scripts/audit-seller-gst.mjs --apply    fill in the missing fields listed in the report
 *
 * Run from backend/. With --apply, a seller gets only what is missing:
 *   - gstVerification.status: PENDING for REGISTERED/COMPOSITION, NOT_APPLICABLE otherwise.
 *     Nobody is marked VERIFIED here: an admin verifies each GSTIN on the GST verification screen.
 *   - businessType: GOODS. Sellers that look like restaurants are only LISTED; an admin decides.
 * Each changed seller gets one MIGRATION row in "sellergstaudits". Seller IDs, GSTINs, orders and
 * settlements are never changed, and no seller is created or deleted.
 *
 * Until an admin verifies them, registered sellers are billed as unregistered on new orders.
 */
import "dotenv/config";
import dns from "dns";
import mongoose from "mongoose";
import { validateGstin, gstSnapshot } from "../app/utils/sellerGst.js";

const apply = process.argv.includes("--apply");
const REGISTERED = ["REGISTERED", "COMPOSITION"];
const RESTAURANT_HINT = /restaurant|food|cafe|café|bakery|kitchen|dhaba|biryani|pizza|sweet|mithai|hotel|tiffin|meals?/i;

if (process.env.DNS_SERVERS) dns.setServers(process.env.DNS_SERVERS.split(","));
await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 15000, autoIndex: false });
const db = mongoose.connection.db;
const sellers = db.collection("sellers");
const audits = db.collection("sellergstaudits");

const rows = await sellers
  .find({}, {
    projection: {
      sellerId: 1, shopName: 1, category: 1, gstStatus: 1, gstin: 1, stateCode: 1,
      ecoTaxMechanism: 1, businessType: 1, fssaiNumber: 1, gstVerification: 1,
    },
  })
  .toArray();

const report = { total: rows.length, toFill: [], invalidGstin: [], looksLikeRestaurant: [] };
const now = new Date();

for (const s of rows) {
  const label = `${s.sellerId || s._id} ${s.shopName || ""}`.trim();
  const registered = REGISTERED.includes(s.gstStatus);

  if (registered) {
    const check = validateGstin(s.gstin);
    if (!check.valid) report.invalidGstin.push(`${label}: "${s.gstin || ""}" (${check.reason})`);
  }
  if (!s.businessType && RESTAURANT_HINT.test(`${s.category || ""} ${s.shopName || ""}`)) {
    report.looksLikeRestaurant.push(`${label} [category: ${s.category || "-"}]`);
  }

  const set = {};
  if (!s.gstVerification?.status) {
    set.gstVerification = {
      ...(s.gstVerification || {}),
      status: registered ? "PENDING" : "NOT_APPLICABLE",
      gstin: registered ? s.gstin || null : null,
      method: "SYSTEM",
      updatedAt: now,
      updatedByType: "system",
    };
  }
  if (!s.businessType) set.businessType = "GOODS";
  if (!Object.keys(set).length) continue;

  report.toFill.push(`${label}: ${Object.keys(set).join(", ")}${set.gstVerification ? ` -> ${set.gstVerification.status}` : ""}`);
  if (!apply) continue;

  const before = gstSnapshot(s);
  const res = await sellers.updateOne({ _id: s._id }, { $set: set });
  if (res.modifiedCount) {
    await audits.insertOne({
      sellerId: s._id,
      action: "MIGRATION",
      before,
      after: gstSnapshot({ ...s, ...set }),
      remarks: "Filled missing GST verification fields",
      actorType: "system",
      createdAt: now,
      updatedAt: now,
    });
  }
}

const list = (title, items) => {
  console.log(`\n${title}: ${items.length}`);
  for (const line of items) console.log(`  - ${line}`);
};
console.log(`Sellers checked: ${report.total}  (${apply ? "APPLY" : "report only, nothing written"})`);
list(apply ? "Filled in" : "Would fill in", report.toFill);
list("Registered with an invalid GSTIN (fix before verifying)", report.invalidGstin);
list("May be restaurants (set business type on the GST screen)", report.looksLikeRestaurant);

await mongoose.disconnect();

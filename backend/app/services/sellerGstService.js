/**
 * sellerGstService - reads and changes a seller's GST details and verification, always through
 * the pure rules in utils/sellerGst.js, and writes one SellerGstAudit row per real change.
 *
 * Existing sellers are changed in place: seller IDs, orders and settlements are never touched.
 */
import mongoose from "mongoose";
import Seller from "../models/seller.js";
import SellerGstAudit from "../models/sellerGstAudit.js";
import { escapeRegExp } from "./admin/shared/sellerAdminUtils.js";
import {
  GST_VERIFICATION_STATUS,
  SELLER_GST_AUDIT_ACTION,
} from "../constants/finance.js";
import {
  planGstUpdate,
  taxProfileForSeller,
  verificationStatusOf,
  SellerGstError,
} from "../utils/sellerGst.js";

const GST_FIELDS =
  "sellerId name shopName email phone category foodType gstStatus gstin stateCode state ecoTaxMechanism " +
  "businessType fssaiNumber packagingCharge gstVerification documents.gstCertificate documents.fssaiLicense " +
  "applicationStatus isVerified isActive createdAt";

function notFound() {
  const err = new Error("Seller not found");
  err.statusCode = 404;
  return err;
}

function toObjectId(id) {
  return mongoose.Types.ObjectId.isValid(String(id)) ? new mongoose.Types.ObjectId(String(id)) : null;
}

/** What the admin screens show for one seller. */
export function formatSellerGst(seller) {
  if (!seller) return null;
  const profile = taxProfileForSeller(seller);
  return {
    id: String(seller._id),
    sellerId: seller.sellerId || "",
    shopName: seller.shopName || "",
    ownerName: seller.name || "",
    phone: seller.phone || "",
    email: seller.email || "",
    category: seller.category || "",
    state: seller.state || "",
    gstStatus: profile.declaredGstStatus,
    effectiveGstStatus: profile.gstStatus,
    gstin: seller.gstin || "",
    stateCode: profile.stateCode || "",
    businessType: profile.businessType,
    ecoTaxMechanism: seller.ecoTaxMechanism || "",
    fssaiNumber: seller.fssaiNumber || "",
    packagingCharge: Number(seller.packagingCharge) || 0,
    verification: {
      status: verificationStatusOf(seller),
      gstin: seller.gstVerification?.gstin || "",
      method: seller.gstVerification?.method || "",
      verifiedAt: seller.gstVerification?.verifiedAt || null,
      remarks: seller.gstVerification?.remarks || "",
      lastCheckedAt: seller.gstVerification?.lastCheckedAt || null,
      updatedAt: seller.gstVerification?.updatedAt || null,
      updatedByType: seller.gstVerification?.updatedByType || "",
    },
    gstCertificateUrl: seller.documents?.gstCertificate || "",
    fssaiLicenseUrl: seller.documents?.fssaiLicense || "",
    applicationStatus: seller.applicationStatus || "",
    isActive: Boolean(seller.isActive),
  };
}

export async function recordGstAudit({ sellerId, action, before, after, remarks, actorType, actorId }) {
  await SellerGstAudit.create({
    sellerId,
    action,
    before,
    after,
    remarks: remarks || undefined,
    actorType,
    actorId: toObjectId(actorId) || undefined,
  });
}

/**
 * Apply a GST change to a stored seller and audit it.
 * @returns {{ seller: object, changed: boolean }}
 */
export async function updateSellerGst({
  sellerId,
  changes,
  actorType = "admin",
  actorId = null,
  action = SELLER_GST_AUDIT_ACTION.ADMIN_UPDATE,
}) {
  const id = toObjectId(sellerId);
  if (!id) throw notFound();
  const current = await Seller.findById(id).select(GST_FIELDS).lean();
  if (!current) throw notFound();

  const plan = planGstUpdate(current, changes, { actorType, actorId, now: new Date() });
  if (!plan.changed) return { seller: formatSellerGst(current), changed: false };

  const update = { $set: plan.set };
  if (plan.unset.length) update.$unset = Object.fromEntries(plan.unset.map((f) => [f, 1]));
  const updated = await Seller.findByIdAndUpdate(id, update, { new: true, runValidators: true })
    .select(GST_FIELDS)
    .lean();

  await recordGstAudit({
    sellerId: id,
    action,
    before: plan.before,
    after: plan.after,
    remarks: plan.remarks,
    actorType,
    actorId,
  });
  return { seller: formatSellerGst(updated), changed: true };
}

/**
 * For code paths that save a loaded seller DOCUMENT themselves (seller profile update):
 * copies the planned fields onto it. Call recordGstAudit after the save succeeds.
 */
export function applyGstPlanToDocument(doc, plan) {
  for (const [key, value] of Object.entries(plan.set)) doc.set(key, value);
  for (const key of plan.unset) doc.set(key, undefined);
}

export async function getSellerGstDetails(sellerId, { historyLimit = 50 } = {}) {
  const id = toObjectId(sellerId);
  if (!id) throw notFound();
  const [seller, history] = await Promise.all([
    Seller.findById(id).select(GST_FIELDS).lean(),
    SellerGstAudit.find({ sellerId: id }).sort({ createdAt: -1 }).limit(historyLimit).lean(),
  ]);
  if (!seller) throw notFound();
  return {
    seller: formatSellerGst(seller),
    history: history.map((h) => ({
      id: String(h._id),
      action: h.action,
      actorType: h.actorType,
      actorId: h.actorId ? String(h.actorId) : null,
      remarks: h.remarks || "",
      before: h.before || null,
      after: h.after || null,
      createdAt: h.createdAt,
    })),
  };
}

/** Sellers for the GST verification screen, with counts per verification status. */
export async function listSellersForGstReview({
  verificationStatus,
  gstStatus,
  businessType,
  search,
  page = 1,
  limit = 25,
} = {}) {
  const and = [];
  if (gstStatus) and.push({ gstStatus });
  if (businessType === "GOODS") {
    and.push({ $or: [{ businessType: "GOODS" }, { businessType: { $exists: false } }] });
  } else if (businessType) {
    and.push({ businessType });
  }
  if (verificationStatus) and.push(verificationFilter(verificationStatus));
  const term = String(search || "").trim();
  if (term) {
    const rx = new RegExp(escapeRegExp(term), "i");
    and.push({ $or: [{ shopName: rx }, { name: rx }, { sellerId: rx }, { gstin: rx }, { phone: rx }] });
  }
  const filter = and.length ? { $and: and } : {};

  const safeLimit = Math.min(Math.max(Number(limit) || 25, 1), 100);
  const safePage = Math.max(Number(page) || 1, 1);

  const [items, total, counts] = await Promise.all([
    Seller.find(filter)
      .select(GST_FIELDS)
      .sort({ "gstVerification.updatedAt": -1, createdAt: -1, _id: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .lean(),
    Seller.countDocuments(filter),
    countByVerification(),
  ]);

  return {
    items: items.map(formatSellerGst),
    total,
    page: safePage,
    limit: safeLimit,
    totalPages: Math.ceil(total / safeLimit) || 1,
    counts,
  };
}

const REGISTERED_STATUSES = ["REGISTERED", "COMPOSITION"];

/** Mongo filter matching verificationStatusOf() - including records saved before it existed. */
function verificationFilter(status) {
  const missing = { $or: [{ "gstVerification.status": { $exists: false } }, { "gstVerification.status": null }] };
  if (status === GST_VERIFICATION_STATUS.PENDING) {
    return {
      $or: [
        { "gstVerification.status": "PENDING" },
        { $and: [missing, { gstStatus: { $in: REGISTERED_STATUSES } }] },
      ],
    };
  }
  if (status === GST_VERIFICATION_STATUS.NOT_APPLICABLE) {
    return {
      $or: [
        { "gstVerification.status": "NOT_APPLICABLE" },
        { $and: [missing, { gstStatus: { $nin: REGISTERED_STATUSES } }] },
      ],
    };
  }
  return { "gstVerification.status": status };
}

async function countByVerification() {
  const statuses = Object.values(GST_VERIFICATION_STATUS);
  const values = await Promise.all(statuses.map((s) => Seller.countDocuments(verificationFilter(s))));
  return Object.fromEntries(statuses.map((s, i) => [s, values[i]]));
}

export { SellerGstError };

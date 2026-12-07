/**
 * Seller GST profile rules - PURE (no database), so they can be unit-tested and shared by the
 * signup, seller-profile, admin and migration code paths.
 *
 *  - validateGstin(): format, state code and the GSTIN check digit.
 *  - effectiveGstStatus(): the status tax and invoices must use. A declared registration counts
 *    only once an admin has VERIFIED it (client decision, 2026-12-07); until then the seller is
 *    treated as unregistered.
 *  - taxProfileForSeller(): the {gstStatus, gstin, ecoTaxMechanism, ...} object the pricing, TCS,
 *    invoice and GST-ledger code consumes, already reduced to the effective status.
 *  - planGstUpdate(): turns a requested change into the fields to store plus an audit entry.
 */
import {
  ECO_TAX_MECHANISM,
  GST_STATE_CODES,
  GST_VERIFICATION_STATUS,
  SELLER_BUSINESS_TYPE,
  SELLER_GST_STATUS,
} from "../constants/finance.js";

const GSTIN_ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const FSSAI_PATTERN = /^[0-9]{14}$/;
const MAX_PACKAGING_CHARGE = 1000;

/** Fields every caller must load for taxProfileForSeller() to be correct. */
export const SELLER_TAX_PROFILE_FIELDS =
  "gstStatus gstin ecoTaxMechanism gstVerification businessType stateCode";

export function normalizeGstin(value) {
  return String(value ?? "").replace(/\s+/g, "").toUpperCase();
}

export function normalizeFssai(value) {
  return String(value ?? "").replace(/\s+/g, "");
}

/** The 15th character of a GSTIN: a base-36 check digit over the first 14 (GSTN algorithm). */
export function gstinCheckDigit(first14) {
  let sum = 0;
  for (let i = 0; i < 14; i += 1) {
    const value = GSTIN_ALPHABET.indexOf(first14[i]);
    if (value < 0) return null;
    const product = value * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return GSTIN_ALPHABET[(36 - (sum % 36)) % 36];
}

/** @returns {{valid: boolean, gstin: string, stateCode: string|null, reason: string|null}} */
export function validateGstin(value) {
  const gstin = normalizeGstin(value);
  const fail = (reason) => ({ valid: false, gstin, stateCode: null, reason });
  if (!gstin) return fail("GSTIN is required");
  if (!GSTIN_PATTERN.test(gstin)) return fail("GSTIN format is invalid");
  const stateCode = gstin.slice(0, 2);
  if (!GST_STATE_CODES[stateCode]) return fail("GSTIN state code is invalid");
  if (gstinCheckDigit(gstin.slice(0, 14)) !== gstin[14]) {
    return fail("GSTIN check digit does not match (check for a typing mistake)");
  }
  return { valid: true, gstin, stateCode, reason: null };
}

export function isRegisteredStatus(status) {
  return status === SELLER_GST_STATUS.REGISTERED || status === SELLER_GST_STATUS.COMPOSITION;
}

export function verificationStatusOf(seller) {
  const status = seller?.gstVerification?.status;
  if (status) return status;
  // Records created before verification existed: unregistered needs nothing, the rest wait.
  return isRegisteredStatus(seller?.gstStatus)
    ? GST_VERIFICATION_STATUS.PENDING
    : GST_VERIFICATION_STATUS.NOT_APPLICABLE;
}

/** The GST status tax and invoices use: a declared registration only once it is verified. */
export function effectiveGstStatus(seller) {
  const declared = seller?.gstStatus || SELLER_GST_STATUS.UNREGISTERED;
  if (!isRegisteredStatus(declared)) return SELLER_GST_STATUS.UNREGISTERED;
  if (verificationStatusOf(seller) !== GST_VERIFICATION_STATUS.VERIFIED) {
    return SELLER_GST_STATUS.UNREGISTERED;
  }
  if (!validateGstin(seller?.gstin).valid) return SELLER_GST_STATUS.UNREGISTERED;
  return declared;
}

export function businessTypeOf(seller) {
  return seller?.businessType === SELLER_BUSINESS_TYPE.RESTAURANT
    ? SELLER_BUSINESS_TYPE.RESTAURANT
    : SELLER_BUSINESS_TYPE.GOODS;
}

/**
 * The seller as tax code must see it. `gstStatus` is the EFFECTIVE status and `gstin` is only
 * present when that status is a registration, so nothing downstream can print or use the GSTIN
 * of an unverified seller. `declaredGstStatus` keeps what the seller declared, for display.
 */
export function taxProfileForSeller(seller) {
  if (!seller) return null;
  const gstStatus = effectiveGstStatus(seller);
  const registered = isRegisteredStatus(gstStatus);
  const gstin = registered ? normalizeGstin(seller.gstin) : null;
  return {
    gstStatus,
    declaredGstStatus: seller.gstStatus || SELLER_GST_STATUS.UNREGISTERED,
    gstVerificationStatus: verificationStatusOf(seller),
    gstin,
    stateCode: seller.stateCode || (gstin ? gstin.slice(0, 2) : null),
    ecoTaxMechanism: seller.ecoTaxMechanism,
    businessType: businessTypeOf(seller),
  };
}

/** Overlay the effective tax profile on a loaded seller document (other fields untouched). */
export function withEffectiveGst(seller) {
  if (!seller) return seller;
  const profile = taxProfileForSeller(seller);
  return {
    ...seller,
    gstStatus: profile.gstStatus,
    gstin: profile.gstin,
    stateCode: profile.stateCode,
    declaredGstStatus: profile.declaredGstStatus,
    businessType: profile.businessType,
  };
}

/**
 * The seller as an ORDER's tax documents must see it: the GST position frozen on the order when
 * it was priced (paymentBreakdown.sellerTaxProfile) wins over the seller's current one, so
 * verifying or changing a seller later never re-taxes an order already placed. Orders priced
 * before the snapshot existed fall back to the seller's current effective status.
 */
export function sellerForOrderTax(seller, order) {
  if (!seller) return seller;
  const live = withEffectiveGst(seller);
  const frozen = order?.paymentBreakdown?.sellerTaxProfile;
  if (!frozen?.gstStatus) return live;
  return {
    ...live,
    gstStatus: frozen.gstStatus,
    gstin: isRegisteredStatus(frozen.gstStatus) ? frozen.gstin || live.gstin : null,
    ecoTaxMechanism: frozen.ecoTaxMechanism || live.ecoTaxMechanism,
    businessType: frozen.businessType || live.businessType,
  };
}

export class SellerGstError extends Error {
  constructor(message) {
    super(message);
    this.name = "SellerGstError";
    this.statusCode = 400;
  }
}

/** Just the GST fields, for audit before/after snapshots. */
export function gstSnapshot(seller) {
  return {
    gstStatus: seller?.gstStatus || SELLER_GST_STATUS.UNREGISTERED,
    gstin: seller?.gstin ? normalizeGstin(seller.gstin) : null,
    stateCode: seller?.stateCode || null,
    businessType: businessTypeOf(seller),
    ecoTaxMechanism: seller?.ecoTaxMechanism || null,
    fssaiNumber: seller?.fssaiNumber || null,
    packagingCharge: Math.round((Number(seller?.packagingCharge) || 0) * 100) / 100,
    verificationStatus: verificationStatusOf(seller),
  };
}

const ADMIN_VERIFICATION_CHOICES = [
  GST_VERIFICATION_STATUS.PENDING,
  GST_VERIFICATION_STATUS.VERIFIED,
  GST_VERIFICATION_STATUS.REJECTED,
];

/**
 * Work out the stored fields for a requested GST change.
 *
 * @param current  the seller as stored (lean object or document)
 * @param changes  admin: { gstStatus, gstin, businessType, fssaiNumber, packagingCharge,
 *                         verificationStatus, remarks }
 *                 seller/signup: { gstStatus?, gstin, businessType?, fssaiNumber, packagingCharge }
 *                 (no verification)
 * @param opts     { actorType: "admin"|"seller"|"system", actorId, now }
 * @returns {{ set: object, unset: string[], before: object, after: object, changed: boolean }}
 * @throws SellerGstError (statusCode 400) for anything invalid
 */
export function planGstUpdate(current = {}, changes = {}, { actorType = "admin", actorId = null, now = new Date() } = {}) {
  const isAdmin = actorType === "admin";
  const before = gstSnapshot(current);
  const has = (key) => Object.prototype.hasOwnProperty.call(changes, key) && changes[key] !== undefined;

  let gstStatus = before.gstStatus;
  let gstin = before.gstin;

  if (has("gstStatus")) {
    if (!Object.values(SELLER_GST_STATUS).includes(changes.gstStatus)) {
      throw new SellerGstError("Invalid GST status");
    }
    gstStatus = changes.gstStatus;
  }
  if (has("gstin")) {
    gstin = normalizeGstin(changes.gstin) || null;
    // A seller who only edits the GSTIN field declares (or drops) a registration by doing so.
    if (!has("gstStatus")) {
      if (!gstin) gstStatus = SELLER_GST_STATUS.UNREGISTERED;
      else if (!isRegisteredStatus(gstStatus)) gstStatus = SELLER_GST_STATUS.REGISTERED;
    }
  }

  let stateCode = before.stateCode;
  if (isRegisteredStatus(gstStatus)) {
    const check = validateGstin(gstin);
    if (!check.valid) throw new SellerGstError(check.reason);
    gstin = check.gstin;
    stateCode = check.stateCode; // the GSTIN is authoritative for a registered seller's state
  } else {
    gstin = null; // unregistered: GSTIN is not required and must not be shown
  }

  let businessType = before.businessType;
  let ecoTaxMechanism = before.ecoTaxMechanism;
  if (has("businessType")) {
    if (!Object.values(SELLER_BUSINESS_TYPE).includes(changes.businessType)) {
      throw new SellerGstError("Invalid business type");
    }
    businessType = changes.businessType;
  }
  if (businessType !== before.businessType || !ecoTaxMechanism) {
    if (businessType === SELLER_BUSINESS_TYPE.RESTAURANT) {
      ecoTaxMechanism = ECO_TAX_MECHANISM.SECTION_9_5;
    } else if (!ecoTaxMechanism || ecoTaxMechanism === ECO_TAX_MECHANISM.SECTION_9_5) {
      ecoTaxMechanism = ECO_TAX_MECHANISM.SECTION_52_TCS;
    }
  }

  let fssaiNumber = before.fssaiNumber;
  if (has("fssaiNumber")) {
    const value = normalizeFssai(changes.fssaiNumber);
    if (value && !FSSAI_PATTERN.test(value)) {
      throw new SellerGstError("FSSAI licence number must be 14 digits");
    }
    fssaiNumber = value || null;
  }

  let packagingCharge = before.packagingCharge;
  if (has("packagingCharge")) {
    const raw = changes.packagingCharge === "" || changes.packagingCharge === null ? 0 : Number(changes.packagingCharge);
    if (!Number.isFinite(raw) || raw < 0 || raw > MAX_PACKAGING_CHARGE) {
      throw new SellerGstError(`Packaging charge must be between 0 and ${MAX_PACKAGING_CHARGE}`);
    }
    packagingCharge = Math.round(raw * 100) / 100;
  }
  // Packaging is charged only by restaurants (part of the restaurant supply).
  if (businessType !== SELLER_BUSINESS_TYPE.RESTAURANT) packagingCharge = 0;

  const remarks = String(changes.remarks ?? "").trim().slice(0, 500);
  const detailsChanged = gstStatus !== before.gstStatus || gstin !== before.gstin;
  let verificationStatus = before.verificationStatus;
  let verificationDecided = false;

  if (!isRegisteredStatus(gstStatus)) {
    verificationStatus = GST_VERIFICATION_STATUS.NOT_APPLICABLE;
  } else if (isAdmin && has("verificationStatus")) {
    if (!ADMIN_VERIFICATION_CHOICES.includes(changes.verificationStatus)) {
      throw new SellerGstError("Invalid verification status");
    }
    if (changes.verificationStatus === GST_VERIFICATION_STATUS.REJECTED && !remarks) {
      throw new SellerGstError("Give a reason when rejecting GST details");
    }
    verificationStatus = changes.verificationStatus;
    verificationDecided = true;
  } else if (detailsChanged || verificationStatus === GST_VERIFICATION_STATUS.NOT_APPLICABLE) {
    verificationStatus = GST_VERIFICATION_STATUS.PENDING;
  }

  const after = {
    gstStatus,
    gstin,
    stateCode,
    businessType,
    ecoTaxMechanism,
    fssaiNumber,
    packagingCharge,
    verificationStatus,
  };
  const fieldsChanged = Object.keys(after).some((key) => after[key] !== before[key]);
  const changed = fieldsChanged || verificationDecided || Boolean(remarks && isAdmin);

  const previous = current?.gstVerification || {};
  const verified = verificationStatus === GST_VERIFICATION_STATUS.VERIFIED;
  const statusMoved = verificationStatus !== before.verificationStatus || verificationDecided;
  const gstVerification = {
    status: verificationStatus,
    // Which GSTIN the decision was about: a later GSTIN edit sends it back to PENDING.
    gstin,
    method: statusMoved ? (isAdmin ? "MANUAL" : "SYSTEM") : previous.method || null,
    verifiedAt: verified ? (statusMoved ? now : previous.verifiedAt || now) : null,
    verifiedBy: verified ? (statusMoved ? actorId : previous.verifiedBy || null) : null,
    remarks: isAdmin && remarks ? remarks : statusMoved ? null : previous.remarks || null,
    lastCheckedAt: statusMoved ? now : previous.lastCheckedAt || null,
    updatedAt: now,
    updatedBy: actorId,
    updatedByType: actorType,
  };

  const set = { gstStatus, businessType, ecoTaxMechanism, packagingCharge, gstVerification };
  const unset = [];
  if (gstin) set.gstin = gstin; else unset.push("gstin");
  if (stateCode) set.stateCode = stateCode;
  if (fssaiNumber) set.fssaiNumber = fssaiNumber; else unset.push("fssaiNumber");

  return { set, unset, before, after, changed, remarks: remarks || null };
}

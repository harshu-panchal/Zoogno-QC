import mongoose from "mongoose";
import { ALL_SELLER_GST_AUDIT_ACTIONS } from "../constants/finance.js";

/**
 * SellerGstAudit - append-only history of every change to a seller's GST details and
 * verification: who changed what, when, and why. Never updated or deleted.
 */
const snapshotSchema = new mongoose.Schema(
  {
    gstStatus: String,
    gstin: String,
    stateCode: String,
    businessType: String,
    ecoTaxMechanism: String,
    fssaiNumber: String,
    verificationStatus: String,
  },
  { _id: false },
);

const sellerGstAuditSchema = new mongoose.Schema(
  {
    sellerId: { type: mongoose.Schema.Types.ObjectId, ref: "Seller", required: true, index: true },
    action: { type: String, enum: ALL_SELLER_GST_AUDIT_ACTIONS, required: true },
    before: snapshotSchema,
    after: snapshotSchema,
    remarks: { type: String, trim: true },
    actorType: { type: String, enum: ["admin", "seller", "system"], required: true },
    actorId: { type: mongoose.Schema.Types.ObjectId },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

sellerGstAuditSchema.index({ sellerId: 1, createdAt: -1 });

export default mongoose.model("SellerGstAudit", sellerGstAuditSchema);

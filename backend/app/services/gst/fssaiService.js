/**
 * fssaiService.js - the seller's FSSAI licence number to print on a bill.
 *
 * The seller profile's `fssaiNumber` wins. Most sellers never filled it in, but typed their
 * licence on their products (product.fssaiLicense) instead; when every product on the order
 * that has one carries the SAME valid 14-digit number, that number is the seller's. Several
 * different numbers (e.g. the manufacturers' licences on packaged goods) prove nothing, so
 * then nothing is guessed.
 */
import Product from "../../models/product.js";
import { normalizeFssai } from "../../utils/sellerGst.js";

export const isValidFssai = (value) => /^\d{14}$/.test(normalizeFssai(value));

/** The one valid licence shared by these values, or "" (pure: unit-tested). */
export function commonFssai(values = []) {
  const valid = new Set(values.map(normalizeFssai).filter(isValidFssai));
  return valid.size === 1 ? [...valid][0] : "";
}

export async function resolveSellerFssai(seller, order) {
  const own = normalizeFssai(seller?.fssaiNumber);
  if (own) return own;
  const productIds = (order?.items || []).map((it) => it?.product?._id || it?.product).filter(Boolean);
  if (productIds.length === 0) return "";
  const products = await Product.find({ _id: { $in: productIds } }).select("fssaiLicense").lean();
  return commonFssai(products.map((p) => p.fssaiLicense));
}

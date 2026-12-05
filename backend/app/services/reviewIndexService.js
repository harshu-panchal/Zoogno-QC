import Review from "../models/review.js";

const LEGACY_INDEX = "userId_1_productId_1";

/**
 * Moves the reviews collection from "one review per customer per product" to "one per product
 * per order". Safe to run on every boot; existing review documents are not modified.
 */
export async function ensureReviewIndexes(collection = Review.collection) {
  // Build the new guard first, so there is never a moment without duplicate protection.
  // Creating it also creates the collection on a fresh database.
  await collection.createIndex({ userId: 1, productId: 1, order: 1 }, { unique: true });

  const indexes = await collection.indexes();
  if (!indexes.some((index) => index.name === LEGACY_INDEX)) return;

  try {
    await collection.dropIndex(LEGACY_INDEX);
    console.log(`[Startup] Dropped legacy review index ${LEGACY_INDEX}`);
  } catch (error) {
    // Another process booting at the same time may have dropped it already.
    if (error?.codeName !== "IndexNotFound") throw error;
  }
}

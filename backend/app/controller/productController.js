import { SELLER_TAX_PROFILE_FIELDS, taxProfileForSeller } from "../utils/sellerGst.js";
import Product from "../models/product.js";
import Category from "../models/category.js";
import { generateUniqueRandomSku } from "../services/skuService.js";
import {
  resolveCommissionConfig,
  resolveHandlingConfig,
  calculateCategoryCommission,
  calculateHandlingFee,
} from "../services/finance/pricingService.js";
import { handleResponse } from "../utils/helper.js";
import { getOrCreateFinanceSettings } from "../services/finance/financeSettingsService.js";
import { computeCommissionGstAmount } from "../services/finance/orderFinanceService.js";
import getPagination from "../utils/pagination.js";
import { computeSellerTcs } from "../utils/sellerTcs.js";
import Seller from "../models/seller.js";
import { getGstConfig } from "../services/gst/gstConfigService.js";
import { gstOnTopSettings } from "../utils/gstOnTop.js";
import { goodsTaxProfile, normalizeProductType, productTypeOf } from "../utils/productType.js";
import { PRODUCT_TYPE } from "../constants/finance.js";
import {
  parseCustomerCoordinates,
  getNearbySellerIdsForCustomer,
} from "../services/customerVisibilityService.js";
import {
  enqueueProductIndex,
  enqueueProductRemoval,
} from "../services/searchSyncService.js";
import { buildKey, getOrSet, getTTL, invalidate } from "../services/cacheService.js";
import { uploadToCloudinary } from "../services/mediaService.js";
import logger from "../services/logger.js";
import { resolveCategoryName, resolveSellerName } from "../services/entityNameCache.js";
import { searchCustomerProducts } from "../services/search/productSearch.js";
import { anyFieldMatch, andInto, parseSearchTerm } from "../utils/searchTerm.js";
import { distanceMeters } from "../utils/geoUtils.js";
import {
  PRODUCT_APPROVAL_STATUS,
  getProductApprovalConfig,
  getApprovedOrLegacyFilter,
  buildApprovalStatusFilter,
  normalizeProductModerationFields,
  sanitizeApprovalNote,
  resolveProductApprovalStatus,
  sellerEditRequiresModeration,
} from "../services/productModerationService.js";
import {
  assertSellerPriceNotLockedForOffer,
  buildUpdatedPriceHistory,
} from "../services/bestOfferService.js";

export function calculateDynamicDeliveryTime(coords, sellerInfo) {
  if (!sellerInfo) return "8-15 mins";
  
  const prepTime = sellerInfo.preparationTime || 10;
  
  if (coords && coords.valid && sellerInfo.location && sellerInfo.location.length === 2) {
    const [sellerLng, sellerLat] = sellerInfo.location;
    if (sellerLng !== 0 || sellerLat !== 0) {
      const distMeters = distanceMeters(coords.lat, coords.lng, sellerLat, sellerLng);
      const distKm = distMeters / 1000;
      const travelTimeMins = distKm * 3; // 20 km/h speed
      const buffer = 5;
      const totalTime = Math.round(prepTime + travelTimeMins + buffer);
      return `${Math.max(5, totalTime - 5)}-${totalTime + 5} mins`;
    }
  }
  
  return `${prepTime}-${prepTime + 10} mins`;
}

function buildProductListKey(queryParams) {
  const sorted = Object.keys(queryParams)
    .sort()
    .reduce((acc, k) => {
      acc[k] = String(queryParams[k] ?? "").trim().toLowerCase();
      return acc;
    }, {});
  return buildKey("catalog", "productList", JSON.stringify(sorted));
}

function isCustomerVisibilityRequest(req) {
  const role = String(req.user?.role || "").toLowerCase();
  // Admin and seller should not be subject to location filtering
  return !role || (role !== "admin" && role !== "seller" && role !== "delivery");
}

function parseSellerIdFilters({ sellerId, sellerIds }) {
  if (typeof sellerIds === "string" && sellerIds.trim()) {
    return sellerIds
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean)
      .map(String);
  }

  if (sellerId) {
    return [String(sellerId)];
  }

  return [];
}



function parseJsonIfString(value) {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed) return value;
  try {
    return JSON.parse(trimmed);
  } catch {
    return value;
  }
}

function normalizeUrl(value) {
  const normalized = String(value || "").trim();
  if (!/^https?:\/\//i.test(normalized)) return "";
  return normalized;
}

function parseImageList(input) {
  const candidate = parseJsonIfString(input);
  if (Array.isArray(candidate)) {
    return candidate.map((item) => normalizeUrl(item)).filter(Boolean);
  }
  if (typeof candidate === "string" && candidate.includes(",")) {
    return candidate
      .split(",")
      .map((item) => normalizeUrl(item))
      .filter(Boolean);
  }
  const single = normalizeUrl(candidate);
  return single ? [single] : [];
}

function applyMediaFields(productData) {
  const explicitMainImage = normalizeUrl(productData.mainImage || productData.mainImageUrl);
  const galleryImages = parseImageList(productData.galleryImages);
  const genericImages = parseImageList(productData.images);

  const mergedGallery = [...galleryImages, ...genericImages].filter(Boolean);
  if (explicitMainImage) {
    productData.mainImage = explicitMainImage;
  } else if (mergedGallery.length > 0) {
    productData.mainImage = mergedGallery[0];
    mergedGallery.shift();
  } else {
    delete productData.mainImage;
  }

  if (mergedGallery.length > 0) {
    productData.galleryImages = mergedGallery;
  } else if (!Array.isArray(productData.galleryImages)) {
    productData.galleryImages = [];
  }
}

const PRODUCT_IMAGE_UPLOAD_CONCURRENCY = 2;

async function applyUploadedProductFiles(productData, files = [], scope) {
  if (!Array.isArray(files) || files.length === 0) return;

  const galleryUrls = new Array(files.length);
  let nextIndex = 0;

  const worker = async () => {
    while (nextIndex < files.length) {
      const index = nextIndex++;
      const file = files[index];

      try {
        const url = await uploadToCloudinary(file.buffer, "products", {
          mimeType: file.mimetype,
          resourceType: "image",
        });

        if (file.fieldname === "mainImage") {
          productData.mainImage = url;
        } else if (file.fieldname === "galleryImages") {
          galleryUrls[index] = url;
        }
      } catch (error) {
        logger.error("Product image processing failed", { scope, error });
      }
    }
  };

  const workerCount = Math.min(PRODUCT_IMAGE_UPLOAD_CONCURRENCY, files.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  const uploadedGalleryUrls = galleryUrls.filter(Boolean);
  if (uploadedGalleryUrls.length > 0) {
    productData.galleryImages = uploadedGalleryUrls;
  }
}

function runProductPostWriteTasks(productId, scope) {
  const id = String(productId);
  const tasks = [
    enqueueProductIndex(id),
    invalidate(`cache:catalog:product:${id}`),
    invalidate(buildKey("catalog", "productList", "*")),
    invalidate("cache:offersections:public:*"),
  ];

  // Search indexing and cache invalidation are non-critical follow-up work.
  // They must not turn a successful MongoDB write into a client-side timeout.
  void Promise.allSettled(tasks).then((results) => {
    results.forEach((result, index) => {
      if (result.status === "rejected") {
        logger.error("Product post-write task failed", {
          scope,
          taskIndex: index,
          productId: id,
          error: result.reason,
        });
      }
    });
  });
}

const RESTRICTED_MODERATION_FIELDS = [
  "approvalStatus",
  "approvalRequestedAt",
  "approvalReviewedAt",
  "approvalReviewedBy",
  "approvalNote",
  "lastSubmittedByRole",
];

const HSN_PATTERN = /^(\d{4}|\d{6}|\d{8})$/;

function productTypeError(message) {
  const err = new Error(message);
  err.statusCode = 400;
  return err;
}

/**
 * Product type rules, on create and update (client decision of 2026-12-07):
 *  FOOD   GST rate and SAC come from Admin > GST Config (5%, 996331 by default) under Section 9(5);
 *         whatever the form sent for them is replaced.
 *  GOODS  the seller's own HSN (4, 6 or 8 digits) and GST rate.
 * A product with no type yet (saved before the field existed) keeps its HSN and rate untouched
 * until a type is chosen; for tax it follows its seller's business type (utils/productType.js).
 *
 * @param productData  the incoming fields (modified in place)
 * @param existing     the stored product, on update
 */
async function applyProductTypeRules(productData, { existing = null, sellerId = null } = {}) {
  const sent = Object.prototype.hasOwnProperty.call(productData, "productType");
  let type = null;
  if (sent) {
    type = normalizeProductType(productData.productType);
    if (!type) throw productTypeError("Choose a product type: Food Products, or Grocery / Other Products");
  } else if (existing) {
    type = normalizeProductType(existing.productType);
  } else {
    const seller = sellerId
      ? await Seller.findById(sellerId).select(SELLER_TAX_PROFILE_FIELDS).lean()
      : null;
    type = productTypeOf(null, taxProfileForSeller(seller));
  }
  if (!type) {
    delete productData.productType;
    return;
  }
  productData.productType = type;

  if (type === PRODUCT_TYPE.FOOD) {
    const { restaurantSac, restaurantGstRate } = gstOnTopSettings(await getGstConfig());
    productData.hsnCode = restaurantSac;
    productData.gstRate = restaurantGstRate;
    return;
  }

  // An edit that touches neither the type nor the HSN leaves a goods product's HSN as stored.
  if (!sent && productData.hsnCode === undefined && productData.gstRate === undefined) return;
  const hsn = String(productData.hsnCode ?? existing?.hsnCode ?? "").trim();
  // A product moved from food to goods still carries the restaurant SAC: it needs a real HSN.
  if (!HSN_PATTERN.test(hsn) || hsn.startsWith("9963")) {
    throw productTypeError("Enter the product's HSN code (4, 6 or 8 digits)");
  }
  productData.hsnCode = hsn;
  if (productData.gstRate !== undefined && productData.gstRate !== "") {
    const rate = Number(productData.gstRate);
    if (!Number.isFinite(rate) || rate < 0 || rate > 28) {
      throw productTypeError("GST rate must be between 0 and 28%");
    }
    productData.gstRate = rate;
  } else if (!existing) {
    throw productTypeError("Choose the product's GST rate");
  }
}

function stripRestrictedModerationFields(payload = {}) {
  for (const field of RESTRICTED_MODERATION_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(payload, field)) {
      delete payload[field];
    }
  }
}

function normalizeProductDocumentModeration(product) {
  if (!product) return product;
  return normalizeProductModerationFields(product);
}

function normalizeProductListModeration(items = []) {
  if (!Array.isArray(items)) return [];
  return items.map((item) => normalizeProductDocumentModeration(item));
}

function buildSellerPendingModerationUpdate() {
  return {
    approvalStatus: PRODUCT_APPROVAL_STATUS.PENDING,
    approvalRequestedAt: new Date(),
    approvalReviewedAt: null,
    approvalReviewedBy: null,
    approvalNote: "",
    lastSubmittedByRole: "seller",
  };
}

function buildSellerApprovedModerationUpdate() {
  return {
    approvalStatus: PRODUCT_APPROVAL_STATUS.APPROVED,
    approvalRequestedAt: null,
    approvalReviewedAt: null,
    approvalReviewedBy: null,
    approvalNote: "",
    lastSubmittedByRole: "seller",
  };
}

function buildAdminApprovedModerationUpdate(adminId, note = "") {
  return {
    approvalStatus: PRODUCT_APPROVAL_STATUS.APPROVED,
    approvalRequestedAt: null,
    approvalReviewedAt: new Date(),
    approvalReviewedBy: adminId || null,
    approvalNote: sanitizeApprovalNote(note),
    lastSubmittedByRole: "admin",
  };
}

function buildAdminRejectedModerationUpdate(adminId, note = "") {
  return {
    approvalStatus: PRODUCT_APPROVAL_STATUS.REJECTED,
    approvalRequestedAt: null,
    approvalReviewedAt: new Date(),
    approvalReviewedBy: adminId || null,
    approvalNote: sanitizeApprovalNote(note),
    lastSubmittedByRole: "admin",
  };
}

/* ===============================
   GET ALL PRODUCTS (Public/Admin)
================================ */
export const getProducts = async (req, res) => {
  try {
    const {
      search,
      category,
      subcategory,
      header,
      status,
      approvalStatus,
      sellerId,
      featured,
      categoryId,
      subcategoryId,
      headerId,
      categoryIds,
      sellerIds,
      sort,
      lat,
      lng,
      stockStatus,
      foodPreference,
      onSale,
      minPrice,
      maxPrice,
      weight,
    } = req.query;
    const enforceRadius = isCustomerVisibilityRequest(req);

    const query = {};
    // Customer app: handled by the search engine (multi-word, multi-field, ranked, typo-tolerant;
    // see services/search/productSearch.js). It needs the finished filter, so it runs below.
    let wildSearchTerm = null;
    // Shop names are only matched among sellers that actually serve this customer.
    let searchSellerScope = null;
    // parseSearchTerm: a string/number, the first string of ?search=a&search=b, and never an object.
    // (Previously a non-string `search` was silently ignored and the whole catalogue came back.)
    const cleanSearch = parseSearchTerm(search);
    if (cleanSearch) {
      if (enforceRadius) {
        wildSearchTerm = cleanSearch;
      } else {
        // Admin / seller listings keep their existing single-substring matching.
        const trimmedSearch = cleanSearch;
        const escapedSearch = trimmedSearch.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, "\\$&");
        const searchRegex = { $regex: escapedSearch, $options: "i" };

        // Find matching category IDs case-insensitively
        const matchingCats = await Category.find({
          name: searchRegex
        }).select("_id").lean();
        const matchingCategoryIds = matchingCats.map((c) => c._id);

        query.$or = [
          { name: searchRegex },
          { brand: searchRegex },
          { sku: searchRegex },
          { hsnCode: searchRegex },
          { upcNumber: searchRegex },
          { tags: searchRegex },
          ...(matchingCategoryIds.length ? [{ categoryId: { $in: matchingCategoryIds } }] : [])
        ];
      }
    }

    // Support both field names for flexibility (backward compatibility)
    const finalHeaderId = header || headerId;
    const finalCategoryId = category || categoryId;
    const finalSubcategoryId = subcategory || subcategoryId;

    if (finalHeaderId && finalHeaderId !== "all") query.headerId = finalHeaderId;
    if (finalCategoryId && finalCategoryId !== "all") query.categoryId = finalCategoryId;
    if (finalSubcategoryId && finalSubcategoryId !== "all") query.subcategoryId = finalSubcategoryId;

    const requestedSellerIds = parseSellerIdFilters({ sellerId, sellerIds });
    const coords = parseCustomerCoordinates({ lat, lng });
    const shouldApplyLocationFilter = enforceRadius || coords.valid;
    if (enforceRadius && !coords.valid) {
      return handleResponse(
        res,
        400,
        "lat and lng are required for customer product visibility",
      );
    }
    if (shouldApplyLocationFilter) {
      const nearbySellerIds = await getNearbySellerIdsForCustomer(
        coords.lat,
        coords.lng,
      );

      if (!nearbySellerIds.length) {
        return handleResponse(res, 200, "No sellers found in your area", {
          items: [],
          page: 1,
          limit: 24,
          total: 0,
          totalPages: 1,
        });
      }

      const nearbySet = new Set(nearbySellerIds.map(String));
      const finalSellerIds = requestedSellerIds.length
        ? requestedSellerIds.filter((id) => nearbySet.has(String(id)))
        : nearbySellerIds;

      if (!finalSellerIds.length) {
        return handleResponse(res, 200, "No products available in your area", {
          items: [],
          page: 1,
          limit: 24,
          total: 0,
          totalPages: 1,
        });
      }

      query.sellerId = { $in: finalSellerIds };
      searchSellerScope = finalSellerIds;
    }

    if (categoryIds && typeof categoryIds === "string") {
      const ids = categoryIds
        .split(",")
        .map((id) => id.trim())
        .filter((id) => id && id !== "all");
      if (ids.length) query.categoryId = { $in: ids };
    }
    // Multiple sellers: sellerIds=id1,id2 (or single sellerId)
    if (!query.sellerId) {
      if (sellerIds && typeof sellerIds === "string") {
        const ids = sellerIds
          .split(",")
          .map((id) => id.trim())
          .filter((id) => id && id !== "all");
        if (ids.length) query.sellerId = { $in: ids };
      } else if (sellerId) {
        query.sellerId = sellerId;
      }
    }

    if (featured !== undefined) query.isFeatured = featured === "true";

    // Customer-facing category filters. Conditions that use `$or` are placed
    // inside `$and` so they compose safely with the search `$or` above.
    const appendAndCondition = (condition) => {
      if (!Array.isArray(query.$and)) query.$and = [];
      query.$and.push(condition);
    };

    if (stockStatus === "in") {
      appendAndCondition({ stock: { $gt: 0 }, isOutOfStock: { $ne: true } });
    } else if (stockStatus === "out") {
      appendAndCondition({
        $or: [{ stock: { $lte: 0 } }, { isOutOfStock: true }],
      });
    }

    if (["veg", "non-veg"].includes(String(foodPreference || "").toLowerCase())) {
      query.foodPreference = String(foodPreference).toLowerCase();
    }

    if (weight && typeof weight === "string" && weight.trim()) {
      const escapedWeight = weight.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const exactWeight = { $regex: `^${escapedWeight}$`, $options: "i" };
      appendAndCondition({
        $or: [{ weight: exactWeight }, { "variants.name": exactWeight }],
      });
    }

    const parsedMinPrice = Number(minPrice);
    const parsedMaxPrice = Number(maxPrice);
    const hasMinPrice = minPrice !== undefined && minPrice !== "" && Number.isFinite(parsedMinPrice) && parsedMinPrice >= 0;
    const hasMaxPrice = maxPrice !== undefined && maxPrice !== "" && Number.isFinite(parsedMaxPrice) && parsedMaxPrice >= 0;
    const effectivePriceExpression = {
      $cond: [
        {
          $and: [
            { $gt: ["$salePrice", 0] },
            { $lt: ["$salePrice", "$price"] },
          ],
        },
        "$salePrice",
        "$price",
      ],
    };
    const priceExpressions = [];
    if (hasMinPrice) priceExpressions.push({ $gte: [effectivePriceExpression, parsedMinPrice] });
    if (hasMaxPrice) priceExpressions.push({ $lte: [effectivePriceExpression, parsedMaxPrice] });
    if (String(onSale).toLowerCase() === "true") {
      priceExpressions.push({ $gt: ["$salePrice", 0] });
      priceExpressions.push({ $lt: ["$salePrice", "$price"] });
    }
    if (priceExpressions.length) {
      appendAndCondition({ $expr: { $and: priceExpressions } });
    }

    let finalQuery = { ...query };
    if (enforceRadius) {
      finalQuery.status = "active";
      finalQuery = { $and: [finalQuery, getApprovedOrLegacyFilter()] };
    } else {
      if (status && status !== "all") {
        finalQuery.status = status;
      }
      if (approvalStatus && String(approvalStatus).trim().toLowerCase() !== "all") {
        const moderationFilter = buildApprovalStatusFilter(approvalStatus);
        if (Object.keys(moderationFilter).length > 0) {
          finalQuery = { $and: [finalQuery, moderationFilter] };
        }
      }
    }

    const { page, limit, skip } = getPagination(req, {
      defaultLimit: 24,
      maxLimit: 100,
    });

    const sortMap = {
      newest: { createdAt: -1 },
      oldest: { createdAt: 1 },
      "name-asc": { name: 1, createdAt: -1 },
      "name-desc": { name: -1, createdAt: -1 },
      "price-asc": { price: 1, createdAt: -1 },
      "price-desc": { price: -1, createdAt: -1 },
      "stock-asc": { stock: 1, createdAt: -1 },
      "stock-desc": { stock: -1, createdAt: -1 },
    };
    const sortQuery = sortMap[String(sort || "newest").toLowerCase()] || sortMap.newest;

    const PRODUCT_LIST_SELECT =
      "name slug description sku price salePrice stock gstRate hsnCode productType upcNumber brand weight tags mainImage galleryImages headerId categoryId subcategoryId sellerId shelfLife countryOfOrigin fssaiLicense foodPreference customerCare status approvalStatus approvalRequestedAt approvalReviewedAt approvalReviewedBy approvalNote lastSubmittedByRole isFeatured isReturnable isOutOfStock returnWindow variants createdAt";

    // With a text query the customer gets relevance order, unless they explicitly chose another
    // sort (price, name...). The apps send "newest" as a default, so that counts as "no choice".
    const relevanceSort = ["", "newest", "relevance"].includes(String(sort || "").toLowerCase());

    const fetchFn = async () => {
      let rawProducts;
      let total;
      let searchMeta = null;

      const searched = wildSearchTerm
        ? await searchCustomerProducts({
            rawQuery: wildSearchTerm,
            baseFilter: finalQuery,
            sellerScopeIds: searchSellerScope,
            select: PRODUCT_LIST_SELECT,
            page,
            limit,
            sortQuery,
            relevance: relevanceSort,
          })
        : null;

      if (searched) {
        rawProducts = searched.items;
        total = searched.total;
        searchMeta = searched.meta;
      } else {
        [rawProducts, total] = await Promise.all([
          Product.find(finalQuery)
            .select(PRODUCT_LIST_SELECT)
            // No .populate() — names resolved via cache-backed entityNameCache
            .sort(sortQuery)
            .skip(skip)
            .limit(limit)
            .lean(),
          Product.countDocuments(finalQuery),
        ]);
      }

      // Collect unique category IDs (headerId, categoryId, subcategoryId) and seller IDs
      const categoryIdSet = new Set();
      const sellerIdSet = new Set();
      for (const p of rawProducts) {
        if (p.headerId) categoryIdSet.add(String(p.headerId));
        if (p.categoryId) categoryIdSet.add(String(p.categoryId));
        if (p.subcategoryId) categoryIdSet.add(String(p.subcategoryId));
        if (p.sellerId) sellerIdSet.add(String(p.sellerId));
      }

      // Resolve names in parallel via cache-backed service
      const [categoryEntries, sellerEntries] = await Promise.all([
        Promise.all(
          [...categoryIdSet].map(async (id) => [id, await resolveCategoryName(id)]),
        ),
        Promise.all(
          [...sellerIdSet].map(async (id) => [id, await resolveSellerName(id)]),
        ),
      ]);

      const nameMap = Object.fromEntries([...categoryEntries, ...sellerEntries]);

      // Enrich products to match the shape previously returned by .populate()
      const products = rawProducts.map((p) => ({
        ...p,
        headerId: p.headerId
          ? { _id: p.headerId, name: nameMap[String(p.headerId)] ?? null }
          : null,
        categoryId: p.categoryId
          ? { _id: p.categoryId, name: nameMap[String(p.categoryId)] ?? null }
          : null,
        subcategoryId: p.subcategoryId
          ? { _id: p.subcategoryId, name: nameMap[String(p.subcategoryId)] ?? null }
          : null,
        sellerId: p.sellerId
          ? { 
              _id: p.sellerId, 
              shopName: nameMap[String(p.sellerId)]?.shopName ?? null,
              estimatedDeliveryTime: calculateDynamicDeliveryTime(coords, nameMap[String(p.sellerId)])
            }
          : null,
      }));

      return {
        items: normalizeProductListModeration(products),
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
        // How the text query was matched ("exact" | "corrected" | "related" | "none"), plus the
        // corrected spelling when we fixed a typo. Absent for non-search listings.
        ...(searchMeta ? { search: searchMeta } : {}),
      };
    };

    const role = String(req.user?.role || "").toLowerCase();
    const shouldCache = !role || (role !== "admin" && role !== "seller");

    const result = shouldCache
      ? await getOrSet(buildProductListKey(req.query), fetchFn, getTTL("productList"))
      : await fetchFn();

    return handleResponse(res, 200, "Products fetched successfully", result);
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

/* ===============================
   GET SELLER PRODUCTS
================================ */
export const getSellerProducts = async (req, res) => {
  try {
    const sellerId = req.user.id;
    const { stockStatus, sort, approvalStatus, q, search } = req.query;
    // `q` and `search` are both accepted; take the first that is a usable string
    const searchTerm = parseSearchTerm(q) || parseSearchTerm(search) || null;
    const { page, limit, skip } = getPagination(req, {
      defaultLimit: 20,
      maxLimit: 100,
    });

    const baseSellerQuery = { sellerId };
    const query = { ...baseSellerQuery };

    // Escaped, and ANDed in: the approval filter below ("approved" = approved OR legacy-missing)
    // also uses $or, and assigning it used to silently REPLACE the search, so searching inside
    // the Approved tab returned everything. Brand is searched too.
    andInto(query, anyFieldMatch(["name", "sku", "tags", "brand", "variants.sku"], searchTerm));

    if (stockStatus === "in") {
      query.stock = { $gt: 0 };
    } else if (stockStatus === "out") {
      query.stock = 0;
    }

    if (approvalStatus && String(approvalStatus).trim().toLowerCase() !== "all") {
      const approvalFilter = buildApprovalStatusFilter(approvalStatus);
      if (Object.keys(approvalFilter).length > 0) {
        Object.assign(query, approvalFilter);
      }
    }

    const sortMap = {
      newest: { createdAt: -1 },
      oldest: { createdAt: 1 },
      "name-asc": { name: 1, createdAt: -1 },
      "name-desc": { name: -1, createdAt: -1 },
      "price-asc": { price: 1, createdAt: -1 },
      "price-desc": { price: -1, createdAt: -1 },
      "stock-asc": { stock: 1, createdAt: -1 },
      "stock-desc": { stock: -1, createdAt: -1 },
    };
    const sortQuery = sortMap[String(sort || "newest").toLowerCase()] || sortMap.newest;

    const [
      products,
      total,
      totalAll,
      activeCount,
      lowStockCount,
      outOfStockCount,
      pendingCount,
      approvedCount,
      rejectedCount,
    ] = await Promise.all([
      Product.find(query)
        .select(
          "name slug description sku price salePrice stock lowStockAlert gstRate hsnCode productType upcNumber brand weight tags mainImage galleryImages headerId categoryId subcategoryId sellerId shelfLife countryOfOrigin fssaiLicense foodPreference customerCare status approvalStatus approvalRequestedAt approvalReviewedAt approvalReviewedBy approvalNote lastSubmittedByRole isFeatured isReturnable isOutOfStock returnWindow variants createdAt",
        )
        .populate("headerId", "name")
        .populate("categoryId", "name")
        .populate("subcategoryId", "name")
        .populate("sellerId", "shopName")
        .sort(sortQuery)
        .skip(skip)
        .limit(limit)
        .lean(),
      Product.countDocuments(query),
      Product.countDocuments(baseSellerQuery),
      Product.countDocuments({ ...baseSellerQuery, status: "active" }),
      Product.countDocuments({
        ...baseSellerQuery,
        $expr: {
          $and: [
            {
              $gt: [
                {
                  $convert: {
                    input: "$stock",
                    to: "double",
                    onError: 0,
                    onNull: 0,
                  },
                },
                0,
              ],
            },
            {
              $lte: [
                {
                  $convert: {
                    input: "$stock",
                    to: "double",
                    onError: 0,
                    onNull: 0,
                  },
                },
                {
                  $let: {
                    vars: {
                      rawThreshold: {
                        $convert: {
                          input: "$lowStockAlert",
                          to: "double",
                          onError: 0,
                          onNull: 0,
                        },
                      },
                    },
                    in: {
                      $cond: [{ $gt: ["$$rawThreshold", 0] }, "$$rawThreshold", 5],
                    },
                  },
                },
              ],
            },
          ],
        },
      }),
      Product.countDocuments({ ...baseSellerQuery, stock: 0 }),
      Product.countDocuments({
        ...baseSellerQuery,
        approvalStatus: PRODUCT_APPROVAL_STATUS.PENDING,
      }),
      Product.countDocuments({
        ...baseSellerQuery,
        $and: [
          { ...baseSellerQuery },
          buildApprovalStatusFilter(PRODUCT_APPROVAL_STATUS.APPROVED),
        ],
      }),
      Product.countDocuments({
        ...baseSellerQuery,
        approvalStatus: PRODUCT_APPROVAL_STATUS.REJECTED,
      }),
    ]);

    return handleResponse(res, 200, "Seller products fetched", {
      items: normalizeProductListModeration(products),
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit) || 1,
      summary: {
        total: totalAll,
        active: activeCount,
        lowStock: lowStockCount,
        outOfStock: outOfStockCount,
        pending: pendingCount,
        approved: approvedCount,
        rejected: rejectedCount,
      },
    });
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

/* ===============================
   CREATE PRODUCT
================================ */
export const createProduct = async (req, res) => {
  try {
    const role = String(req.user?.role || "").toLowerCase();
    const productData = { ...req.body };
    stripRestrictedModerationFields(productData);

    if (role === "admin") {
      if (!productData.sellerId) {
        return handleResponse(res, 400, "sellerId is required for admin-created products");
      }
    } else {
      productData.sellerId = req.user.id;
    }

    // Handle multipart files (mainImage and galleryImages)
    const files = req.files || [];
    await applyUploadedProductFiles(productData, files, "createProduct");

    // Parse JSON fields if they come as strings from FormData
    if (typeof productData.variants === "string") {
      try {
        productData.variants = JSON.parse(productData.variants);
      } catch (e) {
        logger.error("Failed to parse variants JSON", {
          scope: "createProduct",
          error: e,
        });
      }
    }
    if (typeof productData.tags === "string" && productData.tags.startsWith("[")) {
      try {
        productData.tags = JSON.parse(productData.tags);
      } catch (e) {
        // Not JSON, keep as is
      }
    }

    // Explicitly parse booleans
    if (productData.isOutOfStock !== undefined) {
      productData.isOutOfStock = productData.isOutOfStock === "true" || productData.isOutOfStock === true;
    }
    if (productData.isReturnable !== undefined) {
      productData.isReturnable = productData.isReturnable === "true" || productData.isReturnable === true;
    }

    if (!productData.name) {
      return handleResponse(res, 400, "Product name is required");
    }

    try {
      await applyProductTypeRules(productData, { sellerId: productData.sellerId });
    } catch (typeErr) {
      if (typeErr.statusCode === 400) return handleResponse(res, 400, typeErr.message);
      throw typeErr;
    }



    productData.description =
      typeof productData.description === "string"
        ? productData.description.trim()
        : productData.description || "";

    // Auto-generate product SKU if missing
    if (!productData.sku || String(productData.sku).trim() === "" || productData.sku === "undefined" || productData.sku === "null") {
      productData.sku = await generateUniqueRandomSku(productData.name);
    }

    applyMediaFields(productData);

    // Handle tags if string
    if (typeof productData.tags === "string") {
      productData.tags = productData.tags.split(",").map((tag) => tag.trim());
    }

    // Handle variants if string (multipart/form-data sends as string)
    if (typeof productData.variants === "string") {
      try {
        productData.variants = JSON.parse(productData.variants);
      } catch (e) {
        productData.variants = [];
      }
    }

    if (Array.isArray(productData.variants)) {
      for (let i = 0; i < productData.variants.length; i++) {
        let variant = productData.variants[i];
        if (!variant.sku || String(variant.sku).trim() === "" || variant.sku === "undefined" || variant.sku === "null") {
          variant.sku = await generateUniqueRandomSku(productData.name);
        }
      }
    }

    let moderationUpdate = {};
    let successMessage = "Product created successfully";

    if (role === "admin") {
      moderationUpdate = buildAdminApprovedModerationUpdate(req.user?.id || null);
    } else {
      const approvalConfig = await getProductApprovalConfig();
      if (approvalConfig.sellerCreateRequiresApproval) {
        moderationUpdate = buildSellerPendingModerationUpdate();
        successMessage = "Product submitted for admin approval";
      } else {
        moderationUpdate = buildSellerApprovedModerationUpdate();
      }
    }
    Object.assign(productData, moderationUpdate);
    productData.priceHistory = buildUpdatedPriceHistory([], {
      price: productData.price,
      salePrice: productData.salePrice,
    });

    const product = await Product.create(productData);

    if (product && product._id) {
      runProductPostWriteTasks(product._id, "createProduct");
    }

    return handleResponse(
      res,
      201,
      successMessage,
      normalizeProductDocumentModeration(product?.toObject?.() || product),
    );
  } catch (error) {
    logger.error("Create Product Error", { scope: "createProduct", error });
    if (error.code === 11000) {
      return handleResponse(res, 400, "SKU already exists: " + error.message);
    }
    return handleResponse(res, 500, error.message);
  }
};

/* ===============================
   UPDATE PRODUCT
================================ */
export const updateProduct = async (req, res) => {
  try {
    const { id } = req.params;
    const sellerId = req.user.id;
    const role = String(req.user.role || "").toLowerCase();
    const productData = { ...req.body };
    stripRestrictedModerationFields(productData);
    if (Object.prototype.hasOwnProperty.call(productData, "sellerId")) {
      delete productData.sellerId;
    }

    // Handle multipart files (mainImage and galleryImages)
    const files = req.files || [];
    await applyUploadedProductFiles(productData, files, "updateProduct");

    // Parse JSON fields
    if (typeof productData.variants === "string") {
      try {
        productData.variants = JSON.parse(productData.variants);
      } catch (e) {
        logger.error("Failed to parse variants JSON during update", {
          scope: "updateProduct",
          error: e,
        });
      }
    }
    if (typeof productData.tags === "string" && productData.tags.startsWith("[")) {
      try {
        productData.tags = JSON.parse(productData.tags);
      } catch (e) {
        // Not JSON, keep as is
      }
    }
    
    // Explicitly parse booleans
    if (productData.isOutOfStock !== undefined) {
      productData.isOutOfStock = productData.isOutOfStock === "true" || productData.isOutOfStock === true;
    }
    if (productData.isReturnable !== undefined) {
      productData.isReturnable = productData.isReturnable === "true" || productData.isReturnable === true;
    }

    // Admin bypasses sellerId check
    const query = role === "admin" ? { _id: id } : { _id: id, sellerId };
    const product = await Product.findOne(query);

    if (!product) {
      return handleResponse(res, 404, "Product not found or unauthorized");
    }

    try {
      await applyProductTypeRules(productData, { existing: product, sellerId: product.sellerId });
    } catch (typeErr) {
      if (typeErr.statusCode === 400) return handleResponse(res, 400, typeErr.message);
      throw typeErr;
    }

    try {
      await assertSellerPriceNotLockedForOffer({
        sellerId: product.sellerId,
        existingProduct: product,
        incomingData: productData,
        role,
      });
    } catch (lockErr) {
      return handleResponse(res, lockErr.statusCode || 400, lockErr.message);
    }

    if (productData.price !== undefined || productData.salePrice !== undefined) {
      productData.priceHistory = buildUpdatedPriceHistory(product.priceHistory, {
        price: productData.price !== undefined ? productData.price : product.price,
        salePrice: productData.salePrice !== undefined ? productData.salePrice : product.salePrice,
      });
    }



    if (productData.description !== undefined) {
      productData.description =
        typeof productData.description === "string"
          ? productData.description.trim()
          : productData.description || "";
    }

    const skuBaseName = productData.name || product.name;
    if (!productData.sku || String(productData.sku).trim() === "" || productData.sku === "undefined" || productData.sku === "null") {
      productData.sku = product.sku || (await generateUniqueRandomSku(skuBaseName));
    }

    applyMediaFields(productData);

    if (typeof productData.tags === "string") {
      productData.tags = productData.tags.split(",").map((tag) => tag.trim());
    }

    if (typeof productData.variants === "string") {
      try {
        productData.variants = JSON.parse(productData.variants);
      } catch (e) {
        // keep existing if invalid?
      }
    }

    if (Array.isArray(productData.variants)) {
      for (let i = 0; i < productData.variants.length; i++) {
        let variant = productData.variants[i];
        if (!variant.sku || String(variant.sku).trim() === "" || variant.sku === "undefined" || variant.sku === "null") {
          variant.sku = await generateUniqueRandomSku(skuBaseName);
        }
      }
    }

    let moderationUpdate = {};
    let successMessage = "Product updated successfully";

    if (role === "admin") {
      moderationUpdate = buildAdminApprovedModerationUpdate(req.user?.id || null);
    } else {
      const approvalConfig = await getProductApprovalConfig();
      if (
        sellerEditRequiresModeration(
          product,
          approvalConfig.sellerEditRequiresApproval,
        )
      ) {
        moderationUpdate = buildSellerPendingModerationUpdate();
        successMessage = "Product changes submitted for admin approval";
      } else {
        moderationUpdate = buildSellerApprovedModerationUpdate();
      }
    }
    Object.assign(productData, moderationUpdate);

    const updatedProduct = await Product.findByIdAndUpdate(
      id,
      { $set: productData },
      { new: true, runValidators: true },
    );

    runProductPostWriteTasks(id, "updateProduct");

    return handleResponse(
      res,
      200,
      successMessage,
      normalizeProductDocumentModeration(updatedProduct?.toObject?.() || updatedProduct),
    );
  } catch (error) {
    logger.error("Update Product Error", { scope: "updateProduct", error });
    if (error.name === "ValidationError") {
      return handleResponse(
        res,
        400,
        Object.values(error.errors)
          .map((e) => e.message)
          .join(", "),
      );
    }
    if (error.name === "CastError") {
      return handleResponse(res, 400, `Invalid ${error.path}: ${error.value}`);
    }
    if (error.code === 11000) {
      return handleResponse(res, 400, "SKU already exists");
    }
    return handleResponse(res, 500, error.message);
  }
};

/* ===============================
   DELETE PRODUCT
================================ */
export const deleteProduct = async (req, res) => {
  try {
    const { id } = req.params;
    const sellerId = req.user?.id || req.user?._id;
    const role = req.user?.role;

    if (!sellerId && role !== "admin") {
      return handleResponse(res, 401, "Unauthorized: missing user ID");
    }

    const query = role === "admin" ? { _id: id } : { _id: id, sellerId };
    const product = await Product.findOneAndDelete(query);

    if (!product) {
      return handleResponse(res, 404, "Product not found or unauthorized");
    }

    // Enqueue search index removal asynchronously
    await enqueueProductRemoval(id);
    await invalidate(`cache:catalog:product:${id}`);

    try {
      await invalidate(buildKey("catalog", "productList", "*"));
      await invalidate("cache:offersections:public:*");
    } catch (cacheErr) {
      logger.error("Cache invalidation error", {
        scope: "deleteProduct",
        error: cacheErr,
      });
    }

    return handleResponse(res, 200, "Product deleted successfully");
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

/* ===============================
   GET SINGLE PRODUCT
================================ */
export const getProductById = async (req, res) => {
  try {
    const { id } = req.params;
    const enforceRadius = isCustomerVisibilityRequest(req);

    let nearbySellerSet = null;
    const coords = parseCustomerCoordinates(req.query || {});
    if (enforceRadius) {
      if (!coords.valid) {
        return handleResponse(
          res,
          400,
          "lat and lng are required for customer product visibility",
        );
      }
      const nearbySellerIds = await getNearbySellerIdsForCustomer(
        coords.lat,
        coords.lng,
      );
      nearbySellerSet = new Set(nearbySellerIds.map(String));
    }

    const cacheKey = buildKey("catalog", "product", id);
    const product = await getOrSet(
      cacheKey,
      async () =>
        Product.findById(id)
          .select(
            "name slug description sku price salePrice stock lowStockAlert gstRate hsnCode productType upcNumber brand weight mainImage galleryImages headerId categoryId subcategoryId sellerId shelfLife countryOfOrigin fssaiLicense foodPreference customerCare status approvalStatus approvalRequestedAt approvalReviewedAt approvalReviewedBy approvalNote lastSubmittedByRole isFeatured isReturnable isOutOfStock returnWindow variants createdAt",
          )
          .populate("headerId", "name")
          .populate("categoryId", "name")
          .populate("subcategoryId", "name")
          .populate("sellerId", "shopName shopImage preparationTime location estimatedDeliveryTime ratingAverage ratingCount")
          .lean(),
      getTTL("product"),
    );

    if (!product) {
      return handleResponse(res, 404, "Product not found");
    }

    if (enforceRadius) {
      const approvalState = resolveProductApprovalStatus(product);
      if (product.status !== "active" || approvalState !== PRODUCT_APPROVAL_STATUS.APPROVED) {
        return handleResponse(res, 404, "Product not found");
      }
    }

    if (enforceRadius) {
      const sellerIdForProduct = String(product?.sellerId?._id || product?.sellerId);
      if (!nearbySellerSet || !nearbySellerSet.has(sellerIdForProduct)) {
        return handleResponse(res, 404, "Product not available in your area");
      }
    }

    let finalProduct = { ...product };
    if (finalProduct.sellerId) {
      finalProduct.sellerId = {
        ...finalProduct.sellerId,
        estimatedDeliveryTime: calculateDynamicDeliveryTime(coords, finalProduct.sellerId)
      };
    }

    return handleResponse(
      res,
      200,
      "Product details fetched",
      normalizeProductDocumentModeration(finalProduct),
    );
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

/* ===============================
   ADMIN MODERATION LIST
================================ */
export const getModerationProducts = async (req, res) => {
  try {
    const {
      approvalStatus = "all",
      status = "all",
      search = "",
      sellerId,
      category,
      categoryId,
      subcategory,
      subcategoryId,
      header,
      headerId,
      sort = "newest",
    } = req.query;
    const { page, limit, skip } = getPagination(req, {
      defaultLimit: 25,
      maxLimit: 100,
    });

    const baseQuery = {};
    if (status && status !== "all") {
      baseQuery.status = status;
    }
    if (sellerId && sellerId !== "all") {
      baseQuery.sellerId = sellerId;
    }

    const finalHeaderId = header || headerId;
    const finalCategoryId = category || categoryId;
    const finalSubcategoryId = subcategory || subcategoryId;
    if (finalHeaderId && finalHeaderId !== "all") {
      baseQuery.headerId = finalHeaderId;
    }
    if (finalCategoryId && finalCategoryId !== "all") {
      baseQuery.categoryId = finalCategoryId;
    }
    if (finalSubcategoryId && finalSubcategoryId !== "all") {
      baseQuery.subcategoryId = finalSubcategoryId;
    }

    // Escaped (a raw "(" threw a 500) and widened to the fields an admin actually searches by.
    const moderationSearch = anyFieldMatch(["name", "slug", "sku", "brand", "tags", "variants.sku"], search);
    if (moderationSearch) baseQuery.$or = moderationSearch.$or;

    let moderatedQuery = { ...baseQuery };
    const approvalFilter = buildApprovalStatusFilter(approvalStatus);
    if (Object.keys(approvalFilter).length > 0) {
      moderatedQuery = { $and: [moderatedQuery, approvalFilter] };
    }

    const sortMap = {
      newest: { createdAt: -1 },
      oldest: { createdAt: 1 },
      "name-asc": { name: 1, createdAt: -1 },
      "name-desc": { name: -1, createdAt: -1 },
      "price-asc": { price: 1, createdAt: -1 },
      "price-desc": { price: -1, createdAt: -1 },
    };
    const sortQuery = sortMap[String(sort || "newest").toLowerCase()] || sortMap.newest;

    const [items, total, allCount, pendingCount, approvedCount, rejectedCount, activeCount, lowStockCount, outOfStockCount] =
      await Promise.all([
        Product.find(moderatedQuery)
          .select(
            "name slug description sku price salePrice stock lowStockAlert gstRate hsnCode productType upcNumber brand weight tags mainImage galleryImages headerId categoryId subcategoryId sellerId shelfLife countryOfOrigin fssaiLicense foodPreference customerCare status approvalStatus approvalRequestedAt approvalReviewedAt approvalReviewedBy approvalNote lastSubmittedByRole isFeatured isReturnable isOutOfStock returnWindow variants createdAt",
          )
          .populate("headerId", "name")
          .populate("categoryId", "name")
          .populate("subcategoryId", "name")
          .populate("sellerId", "shopName name")
          .populate("approvalReviewedBy", "name email")
          .sort(sortQuery)
          .skip(skip)
          .limit(limit)
          .lean(),
        Product.countDocuments(moderatedQuery),
        Product.countDocuments(baseQuery),
        Product.countDocuments({
          ...baseQuery,
          approvalStatus: PRODUCT_APPROVAL_STATUS.PENDING,
        }),
        Product.countDocuments({
          $and: [
            { ...baseQuery },
            buildApprovalStatusFilter(PRODUCT_APPROVAL_STATUS.APPROVED),
          ],
        }),
        Product.countDocuments({
          ...baseQuery,
          approvalStatus: PRODUCT_APPROVAL_STATUS.REJECTED,
        }),
        Product.countDocuments({ ...moderatedQuery, status: "active" }),
        Product.countDocuments({ ...moderatedQuery, stock: { $gt: 0, $lte: 10 } }),
        Product.countDocuments({ ...moderatedQuery, stock: 0 }),
      ]);

    return handleResponse(res, 200, "Moderation products fetched", {
      items: normalizeProductListModeration(items),
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit) || 1,
      counts: {
        all: allCount,
        pending: pendingCount,
        approved: approvedCount,
        rejected: rejectedCount,
        active: activeCount,
        lowStock: lowStockCount,
        outOfStock: outOfStockCount,
      },
    });
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

/* ===============================
   ADMIN MODERATION ACTIONS
================================ */
export const approveProduct = async (req, res) => {
  try {
    const { id } = req.params;
    const note = req.body?.approvalNote ?? req.body?.note ?? "";
    const moderationUpdate = buildAdminApprovedModerationUpdate(
      req.user?.id || null,
      note,
    );
    moderationUpdate.status = "active";

    const updated = await Product.findByIdAndUpdate(
      id,
      { $set: moderationUpdate },
      { new: true, runValidators: true },
    )
      .populate("headerId", "name")
      .populate("categoryId", "name")
      .populate("subcategoryId", "name")
      .populate("sellerId", "shopName name")
      .populate("approvalReviewedBy", "name email");

    if (!updated) {
      return handleResponse(res, 404, "Product not found");
    }

    await enqueueProductIndex(id);
    await invalidate(`cache:catalog:product:${id}`);
    await invalidate(buildKey("catalog", "productList", "*"));
    await invalidate("cache:offersections:public:*");

    return handleResponse(
      res,
      200,
      "Product approved successfully",
      normalizeProductDocumentModeration(updated?.toObject?.() || updated),
    );
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

export const rejectProduct = async (req, res) => {
  try {
    const { id } = req.params;
    const note = req.body?.approvalNote ?? req.body?.note ?? "";
    const moderationUpdate = buildAdminRejectedModerationUpdate(
      req.user?.id || null,
      note,
    );

    const updated = await Product.findByIdAndUpdate(
      id,
      { $set: moderationUpdate },
      { new: true, runValidators: true },
    )
      .populate("headerId", "name")
      .populate("categoryId", "name")
      .populate("subcategoryId", "name")
      .populate("sellerId", "shopName name")
      .populate("approvalReviewedBy", "name email");

    if (!updated) {
      return handleResponse(res, 404, "Product not found");
    }

    await enqueueProductIndex(id);
    await invalidate(`cache:catalog:product:${id}`);
    await invalidate(buildKey("catalog", "productList", "*"));
    await invalidate("cache:offersections:public:*");

    return handleResponse(
      res,
      200,
      "Product rejected successfully",
      normalizeProductDocumentModeration(updated?.toObject?.() || updated),
    );
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

/* ===============================
   SETTLEMENT PREVIEW (SELLER)
================================ */
export const getSettlementPreview = async (req, res) => {
  try {
    const { price, salePrice, headerId, categoryId, subcategoryId, gstRate, hsnCode, productType } = req.body;
    const effectivePrice = Number(salePrice) > 0 ? Number(salePrice) : Number(price);

    if (!effectivePrice || effectivePrice <= 0) {
      return handleResponse(res, 200, "Valid price required", {
        customerPrice: 0,
        commissionFee: 0,
        commissionPercentage: 0,
        commissionGstAmount: 0,
        handlingFee: 0,
        taxAmount: 0,
        bankSettlementAmount: 0,
      });
    }

    // Attempt to resolve category to get correct config
    // Start from most specific (subcategory) up to header
    const targetId = subcategoryId || categoryId || headerId;
    let category = null;
    if (targetId) {
      category = await Category.findById(targetId);
    }
    
    // Fallback if not found or no ID provided
    if (!category && categoryId) {
       category = await Category.findById(categoryId);
    }

    const effectiveSettings = await getOrCreateFinanceSettings();
    
    const item = {
      price: effectivePrice,
      quantity: 1,
      headerCategoryId: targetId || null,
    };

    let commissionConfig = category;
    if (effectiveSettings.useGlobalBilling) {
      commissionConfig = {
        adminCommissionType: effectiveSettings.globalCommissionType || "percentage",
        adminCommissionValue: effectiveSettings.globalCommissionValue || 0,
        adminCommission: effectiveSettings.globalCommissionValue || 0,
        adminCommissionFixedRule: "per_qty",
      };
    }
    
    const commissionResult = calculateCategoryCommission(item, commissionConfig);
    const commissionFee = commissionResult.adminCommission || 0;

    // 18% GST on the commission (see COMMISSION_GST_RATE_PERCENT) — the actual seller
    // payout nets this out at order settlement; shown here too so the preview matches
    // what the seller will really receive.
    const commissionGstAmount = computeCommissionGstAmount(commissionFee);

    // Handling fees are removed from bank settlement calculation as requested
    const handlingFee = 0;

    // Resolve for UI display percentages
    const uiCommissionConfig = effectiveSettings.useGlobalBilling
       ? commissionConfig
       : resolveCommissionConfig(category);

    const seller = taxProfileForSeller(
      await Seller.findById(req.user.id).select(SELLER_TAX_PROFILE_FIELDS).lean(),
    );
    // Food is Zoogno's Section 9(5) supply (no TCS); with GST on top a restaurant's goods are its
    // own Section 52 supply (utils/productType.js).
    const onTop = gstOnTopSettings(effectiveSettings.gstConfig);
    const food = (normalizeProductType(productType) || productTypeOf(null, seller)) === PRODUCT_TYPE.FOOD;
    const { tcsRate, tcsAmount } = computeSellerTcs({
      lineItems: [{
        itemSubtotal: effectivePrice,
        gstRate: food ? onTop.restaurantGstRate : gstRate ?? 18,
        hsnCode: food ? onTop.restaurantSac : hsnCode,
      }],
      seller: onTop.enabled ? goodsTaxProfile(seller) : seller,
      gstConfig: effectiveSettings.gstConfig,
    });

    // Bank settlement amount is Customer Price minus commission, GST on it and GST TCS
    const bankSettlementAmount = Number(
      (effectivePrice - commissionFee - commissionGstAmount - tcsAmount).toFixed(2),
    );

    return handleResponse(res, 200, "Settlement breakdown preview", {
      customerPrice: effectivePrice,
      commissionFee,
      commissionPercentage: uiCommissionConfig.value ?? uiCommissionConfig.adminCommissionValue ?? 0,
      commissionGstAmount,
      tcsRate,
      tcsAmount,
      handlingFee,
      bankSettlementAmount,
    });
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

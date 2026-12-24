import Product from "../../models/product.js";
import Category from "../../models/category.js";
import {
  PRODUCT_APPROVAL_STATUS,
  resolveProductApprovalStatus,
} from "../productModerationService.js";
import {
  COMMISSION_FIXED_RULE,
  COMMISSION_TYPE,
  DELIVERY_PRICING_MODE,
  GST_PRICING_MODE,
  HANDLING_FEE_STRATEGY,
  HANDLING_FEE_TYPE,
} from "../../constants/finance.js";
import {
  addMoney,
  ceilKm,
  clampMoney,
  percentOf,
  roundCurrency,
} from "../../utils/money.js";
import { getOrCreateFinanceSettings } from "./financeSettingsService.js";
import { computeCommissionGstAmount, resolveCommissionGstRate } from "../../utils/commissionGst.js";
import { computeSellerLineGst } from "../../utils/lineGst.js";
import { computeSellerTcs } from "../../utils/sellerTcs.js";
import {
  DEFAULT_RESTAURANT_SAC,
  finalizeBreakdownTotals,
  gstOnTopSettings,
  MAX_PACKAGING_CHARGE,
} from "../../utils/gstOnTop.js";
import { goodsTaxProfile, productTypeOf } from "../../utils/productType.js";
import { PRODUCT_TYPE } from "../../constants/finance.js";

function toObjectIdString(value) {
  if (!value) return "";
  if (typeof value === "object" && value._id) return String(value._id);
  return String(value);
}

function normalizeLineQuantity(quantity) {
  const q = Number(quantity || 0);
  if (!Number.isFinite(q) || q <= 0) return 1;
  return Math.floor(q);
}

function normalizeLinePrice(value) {
  const amount = Number(value || 0);
  return Number.isFinite(amount) ? clampMoney(amount, 0) : 0;
}

export function resolveCommissionConfig(category) {
  if (!category) {
    return {
      type: COMMISSION_TYPE.PERCENTAGE,
      value: 0,
      fixedRule: COMMISSION_FIXED_RULE.PER_QTY,
    };
  }

  const type = category.adminCommissionType || COMMISSION_TYPE.PERCENTAGE;

  // Backward-compat: admin UI still writes legacy `adminCommission` while newer
  // pricing reads `adminCommissionValue`. Because `adminCommissionValue` has a
  // schema default of 0 and updates can bypass save hooks, we treat a zero
  // `adminCommissionValue` as "unset" when legacy is non-zero.
  const legacyAdminCommission = Number(category.adminCommission ?? 0);
  const primaryAdminCommission = Number(category.adminCommissionValue);
  const resolvedRaw =
    category.adminCommissionValue == null ||
      (!Number.isFinite(primaryAdminCommission) ||
        (primaryAdminCommission === 0 && legacyAdminCommission > 0))
      ? legacyAdminCommission
      : primaryAdminCommission;
  const value = Number(resolvedRaw ?? 0);
  const fixedRule =
    category.adminCommissionFixedRule || COMMISSION_FIXED_RULE.PER_QTY;

  return {
    type,
    value: Number.isFinite(value) ? Math.max(value, 0) : 0,
    fixedRule,
  };
}

export function resolveHandlingConfig(category) {
  if (!category) {
    return { type: HANDLING_FEE_TYPE.NONE, value: 0 };
  }

  const type =
    category.handlingFeeType ||
    (Number(category.handlingFees || 0) > 0
      ? HANDLING_FEE_TYPE.FIXED
      : HANDLING_FEE_TYPE.NONE);

  // Backward-compat: admin UI writes legacy `handlingFees` while pricing reads
  // `handlingFeeValue`. Since `handlingFeeValue` defaults to 0, treat it as
  // unset when legacy is non-zero.
  const legacyHandlingFees = Number(category.handlingFees ?? 0);
  const primaryHandlingValue = Number(category.handlingFeeValue);
  const resolvedRaw =
    category.handlingFeeValue == null ||
      (!Number.isFinite(primaryHandlingValue) ||
        (primaryHandlingValue === 0 && legacyHandlingFees > 0))
      ? legacyHandlingFees
      : primaryHandlingValue;
  const value = Number(resolvedRaw ?? 0);

  return {
    type,
    value: Number.isFinite(value) ? Math.max(value, 0) : 0,
  };
}

export function calculateProductSubtotal(items = []) {
  return roundCurrency(
    items.reduce((sum, item) => {
      const quantity = normalizeLineQuantity(item.quantity);
      const unitPrice = normalizeLinePrice(item.price);
      return sum + unitPrice * quantity;
    }, 0),
  );
}

export function calculateCategoryCommission(item, categoryConfig, options = {}) {
  const quantity = normalizeLineQuantity(item.quantity);
  const itemSubtotal = roundCurrency(normalizeLinePrice(item.price) * quantity);
  const itemOfferDiscount = roundCurrency(Math.max(0, Number(options.offerDiscount || 0)));
  const commissionBase = options.commissionBase === "original" ? "original" : "discounted";
  const commissionBaseSubtotal =
    commissionBase === "discounted"
      ? roundCurrency(Math.max(0, itemSubtotal - itemOfferDiscount))
      : itemSubtotal;
  const { type, value, fixedRule } = resolveCommissionConfig(categoryConfig);

  let adminCommission = 0;
  if (type === COMMISSION_TYPE.PERCENTAGE) {
    adminCommission = percentOf(commissionBaseSubtotal, value);
  } else {
    const fixedBase =
      fixedRule === COMMISSION_FIXED_RULE.PER_ITEM ? value : value * quantity;
    adminCommission = roundCurrency(fixedBase);
  }

  adminCommission = clampMoney(adminCommission, 0, commissionBaseSubtotal);
  const sellerPayout = roundCurrency(itemSubtotal - adminCommission);

  return {
    itemSubtotal,
    commissionBaseSubtotal,
    adminCommission,
    sellerPayout,
    appliedCommissionType: type,
    appliedCommissionValue: value,
    appliedFixedRule: fixedRule,
  };
}

function calculateHandlingForCategory({ type, value }, categorySubtotal) {
  if (type === HANDLING_FEE_TYPE.NONE) return 0;
  if (type === HANDLING_FEE_TYPE.PERCENTAGE) {
    return percentOf(categorySubtotal, value);
  }
  return roundCurrency(value);
}

export function calculateHandlingFee(cartItems, options = {}) {
  const {
    handlingFeeStrategy = HANDLING_FEE_STRATEGY.HIGHEST_CATEGORY_FEE,
    categoryById = new Map(),
  } = options;

  const categorySubtotalMap = new Map();
  for (const item of cartItems) {
    const subcategoryId = toObjectIdString(item.subcategoryId);
    const itemSubtotal = roundCurrency(normalizeLinePrice(item.price) * normalizeLineQuantity(item.quantity));
    categorySubtotalMap.set(subcategoryId, addMoney(categorySubtotalMap.get(subcategoryId) || 0, itemSubtotal));
  }

  const categoryFees = [];
  for (const [subcategoryId, subtotal] of categorySubtotalMap.entries()) {
    const category = categoryById.get(subcategoryId);

    let handling = { type: HANDLING_FEE_TYPE.NONE, value: 0 };
    if (category && category.isCommissionActive) {
      handling = resolveHandlingConfig(category);
    }

    const fee = calculateHandlingForCategory(handling, subtotal);
    categoryFees.push({
      subcategoryId: subcategoryId || null,
      categoryName: category?.name || "Unknown",
      subtotal,
      handlingFeeType: handling.type,
      handlingFeeValue: handling.value,
      computedFee: roundCurrency(fee),
    });
  }

  let totalHandlingFee = 0;
  let handlingCategoryUsed = null;

  if (categoryFees.length === 0) {
    totalHandlingFee = 0;
  } else if (handlingFeeStrategy === HANDLING_FEE_STRATEGY.SUM_OF_CATEGORY_FEES) {
    totalHandlingFee = categoryFees.reduce((sum, row) => addMoney(sum, row.computedFee), 0);
  } else if (handlingFeeStrategy === HANDLING_FEE_STRATEGY.PER_ITEM_FEE) {
    totalHandlingFee = cartItems.reduce((sum, item) => {
      const subcategoryId = toObjectIdString(item.subcategoryId);
      const category = categoryById.get(subcategoryId);

      let handling = { type: HANDLING_FEE_TYPE.NONE, value: 0 };
      if (category && category.isCommissionActive) {
        handling = resolveHandlingConfig(category);
      }

      const quantity = normalizeLineQuantity(item.quantity);
      const itemSubtotal = roundCurrency(normalizeLinePrice(item.price) * quantity);
      const perLine =
        handling.type === HANDLING_FEE_TYPE.FIXED
          ? roundCurrency(handling.value * quantity)
          : calculateHandlingForCategory(handling, itemSubtotal);
      return addMoney(sum, perLine);
    }, 0);
  } else {
    const maxCategory = categoryFees.reduce((best, row) =>
      row.computedFee > (best?.computedFee || 0) ? row : best,
    );
    totalHandlingFee = roundCurrency(maxCategory?.computedFee || 0);
    handlingCategoryUsed = maxCategory || null;
  }

  if (!handlingCategoryUsed && categoryFees.length > 0) {
    handlingCategoryUsed = categoryFees
      .slice()
      .sort((a, b) => b.computedFee - a.computedFee)[0];
  }

  return {
    handlingFeeCharged: roundCurrency(totalHandlingFee),
    handlingFeeStrategy,
    handlingCategoryUsed,
    categoryFees,
  };
}

export function calculateCustomerDeliveryFee(distanceKm, deliverySettings) {
  const mode =
    deliverySettings.deliveryPricingMode || DELIVERY_PRICING_MODE.DISTANCE_BASED;
  const actualDistance = Number(distanceKm || 0);
  const normalizedDistance = Number.isFinite(actualDistance)
    ? Math.max(actualDistance, 0)
    : 0;

  if (mode === DELIVERY_PRICING_MODE.FIXED_PRICE) {
    const fixedFee = roundCurrency(
      deliverySettings.fixedDeliveryFee ?? deliverySettings.customerBaseDeliveryFee ?? 0,
    );
    return {
      deliveryFeeCharged: fixedFee,
      distanceKmActual: normalizedDistance,
      distanceKmRounded: roundCurrency(normalizedDistance),
      roundedExtraKm: 0,
      mode,
      baseFee: fixedFee,
      extraFee: 0,
    };
  }

  const baseFee = roundCurrency(deliverySettings.customerBaseDeliveryFee ?? 0);
  const baseDistance = Math.max(Number(deliverySettings.baseDistanceCapacityKm || 0), 0);
  const surcharge = roundCurrency(deliverySettings.incrementalKmSurcharge ?? 0);

  if (normalizedDistance <= baseDistance) {
    return {
      deliveryFeeCharged: baseFee,
      distanceKmActual: normalizedDistance,
      distanceKmRounded: roundCurrency(baseDistance),
      roundedExtraKm: 0,
      mode,
      baseFee,
      extraFee: 0,
    };
  }

  const extraKm = normalizedDistance - baseDistance;
  const roundedExtraKm = ceilKm(extraKm);
  const extraFee = roundCurrency(roundedExtraKm * surcharge);
  const total = addMoney(baseFee, extraFee);

  return {
    deliveryFeeCharged: total,
    distanceKmActual: normalizedDistance,
    distanceKmRounded: roundCurrency(baseDistance + roundedExtraKm),
    roundedExtraKm,
    mode,
    baseFee,
    extraFee,
  };
}

export function calculateRiderPayout(distanceKm, deliverySettings) {
  const riderEarningType = deliverySettings.riderEarningType || 'fixed';
  const actualDistance = Number(distanceKm || 0);
  const normalizedDistance = Number.isFinite(actualDistance)
    ? Math.max(actualDistance, 0)
    : 0;

  if (riderEarningType === 'fixed') {
    const fixedAmount = roundCurrency(deliverySettings.riderFixedAmount ?? 20);
    return {
      riderPayoutBase: fixedAmount,
      riderPayoutDistance: 0,
      riderPayoutBonus: 0,
      riderPayoutTotal: fixedAmount,
      roundedExtraKm: 0,
    };
  }

  const baseEarning = roundCurrency(
    deliverySettings.riderBaseEarning
      ?? deliverySettings.customerBaseDeliveryFee
      ?? 25,
  );
  const baseDistance = Math.max(
    Number(
      deliverySettings.riderBaseDistance
        ?? deliverySettings.baseDistanceCapacityKm
        ?? 4,
    ),
    0,
  );
  const extraPerKm = roundCurrency(deliverySettings.riderExtraPerKm ?? 5);

  if (normalizedDistance <= baseDistance) {
    return {
      riderPayoutBase: baseEarning,
      riderPayoutDistance: 0,
      riderPayoutBonus: 0,
      riderPayoutTotal: baseEarning,
      roundedExtraKm: 0,
    };
  }

  const extraKm = normalizedDistance - baseDistance;
  const roundedExtraKm = ceilKm(extraKm);
  const riderDistance = roundCurrency(roundedExtraKm * extraPerKm);
  const riderTotal = addMoney(baseEarning, riderDistance);

  return {
    riderPayoutBase: baseEarning,
    riderPayoutDistance: riderDistance,
    riderPayoutBonus: 0,
    riderPayoutTotal: riderTotal,
    roundedExtraKm,
  };
}

export async function hydrateOrderItems(
  orderItems = [],
  { session = null, enforceServerPricing = true } = {},
) {
  if (!Array.isArray(orderItems) || orderItems.length === 0) {
    return [];
  }

  const productIds = orderItems
    .map((item) => item.product || item.productId || item._id || item.id)
    .filter(Boolean);

  const productQuery = Product.find({ _id: { $in: productIds } })
    .select("_id name salePrice price mainImage headerId categoryId subcategoryId sellerId status approvalStatus variants hsnCode gstRate productType upcNumber stock isOutOfStock")
    .lean();
  if (session) productQuery.session(session);
  const products = await productQuery;

  const productMap = new Map(products.map((product) => [String(product._id), product]));

  return orderItems.map((item) => {
    const productId = String(item.product || item.productId || item._id || item.id);
    const product = productMap.get(productId);
    if (!product) {
      throw new Error(`Product not found for line item: ${productId}`);
    }
    if (product.status !== "active") {
      throw new Error(`Product is not available for purchase: ${product.name}`);
    }
    if (resolveProductApprovalStatus(product) !== PRODUCT_APPROVAL_STATUS.APPROVED) {
      throw new Error(`Product is not approved for purchase: ${product.name}`);
    }
    if (product.isOutOfStock) {
      const err = new Error(`Product is out of stock: ${product.name}`);
      err.statusCode = 400;
      throw err;
    }

    const rawVariantSku = String(item.variantSku || item.variantSlot || "").trim();
    let resolvedVariant = null;
    if (rawVariantSku) {
      const variants = Array.isArray(product.variants) ? product.variants : [];
      resolvedVariant =
        variants.find((v) => String(v?.sku || "").trim() === rawVariantSku) ||
        variants.find((v) => String(v?.name || "").trim() === rawVariantSku) ||
        null;
      if (!resolvedVariant) {
        const err = new Error(`Invalid variant for product: ${product.name}`);
        err.statusCode = 400;
        throw err;
      }
    }

    const quantity = normalizeLineQuantity(item.quantity);
    const availableStock = resolvedVariant && resolvedVariant.stock !== undefined ? resolvedVariant.stock : (product.stock || 0);

    if (quantity > availableStock) {
      const err = new Error(`Insufficient stock for product: ${product.name}. Only ${availableStock} units available.`);
      err.statusCode = 400;
      throw err;
    }

    const serverUnitPrice = normalizeLinePrice(
      resolvedVariant
        ? resolvedVariant.salePrice || resolvedVariant.price || product.salePrice || product.price
        : product.salePrice || product.price,
    );
    const inferredUnitPrice = enforceServerPricing
      ? serverUnitPrice
      : normalizeLinePrice(item.price) || serverUnitPrice;

    const originalUnitPrice = normalizeLinePrice(
      resolvedVariant ? resolvedVariant.price || product.price : product.price
    );

    return {
      productId,
      productName: item.name || product.name,
      quantity,
      price: inferredUnitPrice,
      mrp: originalUnitPrice,
      image: item.image || product.mainImage,
      headerCategoryId: String(product.headerId),
      categoryId: String(product.categoryId),
      subcategoryId: String(product.subcategoryId),
      sellerId: String(product.sellerId),
      variantSku: rawVariantSku || "",
      variantName: resolvedVariant ? String(resolvedVariant?.name || "").trim() : "",
      hsnCode: product.hsnCode,
      productGstRate: product.gstRate,
      productType: product.productType || null,
      upcNumber: product.upcNumber,
    };
  });
}

export async function generateOrderPaymentBreakdown({
  items = [],
  preHydratedItems = null,
  distanceKm = 0,
  discountTotal = 0,
  offerDiscount = null,
  couponDiscount = null,
  sellerFundedDiscount = null,
  platformFundedOfferDiscount = null,
  platformFundedCouponDiscount = null,
  commissionBase = "discounted",
  sellerTaxProfile = null,
  packagingCharge = 0,
  offerSnapshot = null,
  couponSnapshot = null,
  tipTotal = 0,
  deliverySettings,
  handlingFeeStrategy,
  session = null,
}) {
  const normalizedItems = Array.isArray(preHydratedItems) && preHydratedItems.length > 0
    ? preHydratedItems
    : await hydrateOrderItems(items, { session, enforceServerPricing: true });
  if (normalizedItems.length === 0) {
    throw new Error("Cart is empty");
  }

  const sellerIds = Array.from(new Set(normalizedItems.map((item) => item.sellerId)));
  if (sellerIds.length > 1) {
    throw new Error("Multi-seller checkout is not supported in current flow");
  }

  const subcategoryIds = Array.from(
    new Set(normalizedItems.map((item) => item.subcategoryId).filter(Boolean)),
  );

  const categoryQuery = Category.find({ _id: { $in: subcategoryIds } })
    .select(
      "_id name isCommissionActive adminCommission adminCommissionType adminCommissionValue adminCommissionFixedRule handlingFees handlingFeeType handlingFeeValue",
    )
    .lean();
  if (session) categoryQuery.session(session);
  const categories = await categoryQuery;
  const categoryById = new Map(categories.map((category) => [String(category._id), category]));

  const effectiveSettings =
    deliverySettings || (await getOrCreateFinanceSettings({ session }));
  const effectiveHandlingStrategy =
    handlingFeeStrategy || effectiveSettings.handlingFeeStrategy;
  const effectiveCommissionBase =
    commissionBase || effectiveSettings?.offerGuardrails?.commissionBase || "discounted";

  const rawProductSubtotal = calculateProductSubtotal(normalizedItems);
  const hasExplicitSplit =
    sellerFundedDiscount != null ||
    platformFundedOfferDiscount != null ||
    platformFundedCouponDiscount != null ||
    offerDiscount != null ||
    couponDiscount != null;

  const resolvedOfferDiscount = roundCurrency(
    Math.min(Math.max(0, Number(offerDiscount || 0)), rawProductSubtotal),
  );
  const resolvedSellerFunded = roundCurrency(
    Math.max(0, Number(sellerFundedDiscount || 0)),
  );
  const resolvedPlatformOffer = roundCurrency(
    Math.max(0, Number(platformFundedOfferDiscount || 0)),
  );
  const resolvedCouponDiscount = roundCurrency(
    Math.max(
      0,
      Number(
        couponDiscount != null
          ? couponDiscount
          : hasExplicitSplit
          ? 0
          : discountTotal || 0,
      ),
    ),
  );
  const resolvedPlatformCoupon = roundCurrency(
    Math.max(
      0,
      Number(
        platformFundedCouponDiscount != null
          ? platformFundedCouponDiscount
          : resolvedCouponDiscount,
      ),
    ),
  );
  const resolvedPlatformFunded = roundCurrency(
    resolvedPlatformOffer + resolvedPlatformCoupon,
  );
  const normalizedDiscount = roundCurrency(
    hasExplicitSplit
      ? resolvedOfferDiscount + resolvedCouponDiscount
      : discountTotal || 0,
  );

  let productSubtotal = 0;
  let mrpSubtotal = 0;
  let sellerPayoutBeforeOffer = 0;
  let adminProductCommissionTotal = 0;
  let allocatedOfferSoFar = 0;

  const lineItems = normalizedItems.map((item, idx) => {
    const category = categoryById.get(String(item.subcategoryId));
    let commissionConfig = category;
    if (effectiveSettings.useGlobalBilling) {
      commissionConfig = {
        adminCommissionType: effectiveSettings.globalCommissionType || "percentage",
        adminCommissionValue: effectiveSettings.globalCommissionValue || 0,
        adminCommission: effectiveSettings.globalCommissionValue || 0,
        adminCommissionFixedRule: "per_qty",
      };
    } else if (!category || !category.isCommissionActive) {
      commissionConfig = {
        adminCommissionType: COMMISSION_TYPE.PERCENTAGE,
        adminCommissionValue: 0,
        adminCommission: 0,
        adminCommissionFixedRule: COMMISSION_FIXED_RULE.PER_QTY,
      };
    }
    const quantity = normalizeLineQuantity(item.quantity);
    const lineRawSubtotal = roundCurrency(normalizeLinePrice(item.price) * quantity);
    let lineOfferDiscount = 0;
    if (resolvedOfferDiscount > 0 && rawProductSubtotal > 0) {
      if (idx === normalizedItems.length - 1) {
        lineOfferDiscount = roundCurrency(
          Math.max(0, resolvedOfferDiscount - allocatedOfferSoFar),
        );
      } else {
        lineOfferDiscount = roundCurrency(
          (lineRawSubtotal / rawProductSubtotal) * resolvedOfferDiscount,
        );
        allocatedOfferSoFar = addMoney(allocatedOfferSoFar, lineOfferDiscount);
      }
    }

    const commission = calculateCategoryCommission(item, commissionConfig, {
      offerDiscount: lineOfferDiscount,
      commissionBase: effectiveCommissionBase,
    });
    productSubtotal = addMoney(productSubtotal, commission.itemSubtotal);
    sellerPayoutBeforeOffer = addMoney(sellerPayoutBeforeOffer, commission.sellerPayout);
    adminProductCommissionTotal = addMoney(
      adminProductCommissionTotal,
      commission.adminCommission,
    );

    const itemMrpSubtotal = roundCurrency((item.mrp || item.price) * quantity);
    mrpSubtotal = addMoney(mrpSubtotal, itemMrpSubtotal);

    return {
      productId: item.productId,
      productName: item.productName,
      quantity: item.quantity,
      unitPrice: item.price,
      itemSubtotal: commission.itemSubtotal,
      offerDiscountShare: lineOfferDiscount,
      commissionBaseSubtotal: commission.commissionBaseSubtotal,
      sellerPayout: commission.sellerPayout,
      adminProductCommission: commission.adminCommission,
      headerCategoryId: item.headerCategoryId,
      categoryId: item.categoryId,
      subcategoryId: item.subcategoryId,
      subcategoryName: category?.name || "Unknown",
      appliedCommissionType: commission.appliedCommissionType,
      appliedCommissionValue: commission.appliedCommissionValue,
      appliedCommissionFixedRule: commission.appliedFixedRule,
    };
  });

  // GST on top (utils/gstOnTop.js): food lines carry 5% under Section 9(5), added to the bill,
  // and the restaurant's packaging charge joins any order with food. Goods lines stay the
  // seller's own GST-inclusive supply. Off: everything stays as before, seller by seller.
  // Each line's product type is frozen on it (utils/productType.js).
  const gstOnTop = gstOnTopSettings(effectiveSettings.gstConfig);
  lineItems.forEach((line, idx) => {
    line.productType = productTypeOf(normalizedItems[idx], sellerTaxProfile);
  });
  const isFood = (idx) => gstOnTop.enabled && lineItems[idx].productType === PRODUCT_TYPE.FOOD;
  const section95Applies = lineItems.some((_, idx) => isFood(idx));
  const packaging = section95Applies
    ? roundCurrency(Math.min(Math.max(Number(packagingCharge) || 0, 0), MAX_PACKAGING_CHARGE))
    : 0;
  // Packaging is paid to the restaurant and carries commission at the food's own commission
  // rate (the commission on the food lines divided by the food it was charged on).
  const foodLines = lineItems.filter((_, idx) => isFood(idx));
  const commissionBaseTotal = foodLines.reduce((sum, line) => sum + Number(line.commissionBaseSubtotal || 0), 0);
  const foodCommission = foodLines.reduce((sum, line) => sum + Number(line.adminProductCommission || 0), 0);
  const packagingCommissionRate = commissionBaseTotal > 0
    ? Math.min(1, Math.max(0, foodCommission / commissionBaseTotal))
    : 0;
  const packagingCommission = roundCurrency(packaging * packagingCommissionRate);
  if (packaging > 0) {
    adminProductCommissionTotal = addMoney(adminProductCommissionTotal, packagingCommission);
    sellerPayoutBeforeOffer = addMoney(sellerPayoutBeforeOffer, packaging - packagingCommission);
  }

  // The seller bears the GST on the commission, the GST TCS and any discount they fund. Netted
  // here, when the amount is frozen on the order, because settlement must never rewrite it.
  const commissionGstRate = resolveCommissionGstRate(effectiveSettings.gstConfig?.commissionGstRate);
  const commissionGstAmount = computeCommissionGstAmount(adminProductCommissionTotal, commissionGstRate);
  // With GST on top a restaurant's GOODS are its own Section 52 supply (TCS, its own GST status);
  // its food is Zoogno's Section 9(5) supply, which carries no TCS. Without it: as before.
  const lineSeller = gstOnTop.enabled ? goodsTaxProfile(sellerTaxProfile) : sellerTaxProfile;
  const tcs = computeSellerTcs({
    lineItems: lineItems.map((line, idx) => ({
      itemSubtotal: line.itemSubtotal,
      gstRate: normalizedItems[idx].productGstRate,
      // Restaurant service SAC: excluded from TCS (utils/sellerTcs.js).
      hsnCode: isFood(idx) ? gstOnTop.restaurantSac || DEFAULT_RESTAURANT_SAC : normalizedItems[idx].hsnCode,
    })),
    seller: lineSeller,
    gstConfig: effectiveSettings.gstConfig,
    sellerFundedDiscount: resolvedSellerFunded,
  });
  // Frozen per line, for the GSTR records and for reversing TCS on a partial return.
  lineItems.forEach((line, idx) => Object.assign(line, tcs.lines[idx]));
  const { tcsRate, tcsAmount, tcsTaxableValue, tcsExclusionReason } = tcs;
  // The GST inside each line's price, for the invoice, the GST ledger and the reports.
  const lineGst = computeSellerLineGst({
    lineItems: lineItems.map((line, idx) => ({
      itemSubtotal: line.itemSubtotal,
      gstRate: normalizedItems[idx].productGstRate,
    })),
    // Food lines are redone by finalizeBreakdownTotals (Section 9(5), GST on top).
    seller: lineSeller,
    gstConfig: effectiveSettings.gstConfig,
    sellerFundedDiscount: resolvedSellerFunded,
  });
  lineItems.forEach((line, idx) =>
    Object.assign(line, lineGst[idx], { hsnCode: normalizedItems[idx].hsnCode || "" }),
  );
  const sellerPayoutTotal = roundCurrency(
    Math.max(0, sellerPayoutBeforeOffer - resolvedSellerFunded - commissionGstAmount - tcsAmount),
  );

  let handlingFeeCharged = 0;
  let handlingCategoryUsed = null;
  let categoryFees = [];

  if (effectiveSettings.useGlobalBilling) {
    const type = effectiveSettings.globalHandlingFeeType || "none";
    const value = effectiveSettings.globalHandlingFeeValue || 0;

    if (type === "fixed") {
      handlingFeeCharged = roundCurrency(value);
    } else if (type === "percentage") {
      handlingFeeCharged = percentOf(productSubtotal, value);
    }
    handlingCategoryUsed = {
      categoryName: "Global Setting",
      computedFee: handlingFeeCharged,
      handlingFeeType: type,
      handlingFeeValue: value,
    };
  } else {
    const handling = calculateHandlingFee(normalizedItems, {
      handlingFeeStrategy: effectiveHandlingStrategy,
      categoryById,
    });
    handlingFeeCharged = handling.handlingFeeCharged;
    handlingCategoryUsed = handling.handlingCategoryUsed;
    categoryFees = handling.categoryFees;
  }

  const delivery = calculateCustomerDeliveryFee(distanceKm, effectiveSettings);
  const rider = calculateRiderPayout(distanceKm, effectiveSettings);

  let platformFeeCharged = 0;
  const platformFeeType = effectiveSettings.globalPlatformFeeType || "none";
  const platformFeeValue = effectiveSettings.globalPlatformFeeValue || 0;

  if (platformFeeType === "fixed") {
    platformFeeCharged = roundCurrency(platformFeeValue);
  } else if (platformFeeType === "percentage") {
    platformFeeCharged = percentOf(productSubtotal, platformFeeValue);
  }

  const normalizedTip = roundCurrency(tipTotal || 0);

  const riderTipAmount = normalizedTip;
  const riderPayoutTotal = roundCurrency(
    rider.riderPayoutBase +
    rider.riderPayoutDistance +
    rider.riderPayoutBonus +
    riderTipAmount,
  );

  const snapshots = {
    deliverySettings: {
      ...effectiveSettings,
    },
    categoryCommissionSettings: categories.map((category) => ({
      subcategoryId: String(category._id),
      subcategoryName: category.name,
      isCommissionActive: category.isCommissionActive,
      adminCommissionType: effectiveSettings.useGlobalBilling
        ? (effectiveSettings.globalCommissionType || "percentage")
        : (category.isCommissionActive ? (category.adminCommissionType || COMMISSION_TYPE.PERCENTAGE) : COMMISSION_TYPE.PERCENTAGE),
      adminCommissionValue: effectiveSettings.useGlobalBilling
        ? (effectiveSettings.globalCommissionValue || 0)
        : (category.isCommissionActive ? resolveCommissionConfig(category).value : 0),
      adminCommissionFixedRule: effectiveSettings.useGlobalBilling
        ? "per_qty"
        : (category.isCommissionActive ? (category.adminCommissionFixedRule || COMMISSION_FIXED_RULE.PER_QTY) : COMMISSION_FIXED_RULE.PER_QTY),
      handlingFeeType: effectiveSettings.useGlobalBilling
        ? (effectiveSettings.globalHandlingFeeType || "none")
        : (category.isCommissionActive ? (category.handlingFeeType || HANDLING_FEE_TYPE.FIXED) : HANDLING_FEE_TYPE.NONE),
      handlingFeeValue: effectiveSettings.useGlobalBilling
        ? (effectiveSettings.globalHandlingFeeValue || 0)
        : (category.isCommissionActive ? resolveHandlingConfig(category).value : 0),
    })),
    handlingFeeStrategy: effectiveHandlingStrategy,
    handlingCategoryUsed: handlingCategoryUsed,
    globalPlatformFeeType: platformFeeType,
    globalPlatformFeeValue: platformFeeValue,
  };

  const itemDiscountTotal = roundCurrency(mrpSubtotal - productSubtotal);

  const breakdown = {
    sellerId: sellerIds[0],
    lineItems,
    commissionGstRate,
    serviceGstRates: {
      platformFee: effectiveSettings.gstConfig?.platformFeeGstRate ?? 18,
      deliveryFee: effectiveSettings.gstConfig?.deliveryFeeGstRate ?? 18,
      handlingFee: effectiveSettings.gstConfig?.handlingFeeGstRate ?? 18,
      // Surge is a delivery charge: same rate as the delivery fee.
      surgeCharge: effectiveSettings.gstConfig?.deliveryFeeGstRate ?? 18,
    },
    gstPricingMode: gstOnTop.enabled ? GST_PRICING_MODE.ON_TOP : GST_PRICING_MODE.INCLUSIVE,
    packagingCharge: packaging,
    packagingCommission,
    packagingCommissionRate: roundCurrency(packagingCommissionRate * 100),
    // Seeded here; finalizeBreakdownTotals fills in the amounts (and redoes them whenever the
    // discount changes at checkout).
    section95: section95Applies
      ? { applicable: true, gstRate: gstOnTop.restaurantGstRate, sac: gstOnTop.restaurantSac }
      : { applicable: false },
    taxTotal: 0,
    currency: "INR",
    productSubtotal,
    mrpSubtotal,
    itemDiscountTotal,
    deliveryFeeCharged: delivery.deliveryFeeCharged,
    handlingFeeCharged: handlingFeeCharged,
    platformFeeCharged,
    tipTotal: normalizedTip,
    discountTotal: normalizedDiscount,
    offerDiscount: resolvedOfferDiscount,
    couponDiscount: resolvedCouponDiscount,
    sellerFundedDiscount: resolvedSellerFunded,
    platformFundedDiscount: resolvedPlatformFunded,
    platformFundedOfferDiscount: resolvedPlatformOffer,
    platformFundedCouponDiscount: resolvedPlatformCoupon,
    offerBudgetSpent: resolvedPlatformOffer,
    offerBudgetRefunded: false,
    offerSnapshot: offerSnapshot || null,
    couponSnapshot: couponSnapshot || null,
    grandTotal: 0, // set by finalizeBreakdownTotals
    sellerPayoutTotal,
    adminProductCommissionTotal,
    commissionGstAmount,
    tcsRate,
    tcsAmount,
    tcsTaxableValue,
    tcsExclusionReason,
    // The seller's GST position this order was priced under (verified status, not declared).
    // Invoices and the GST ledger follow it, so a later change cannot re-tax a placed order.
    sellerTaxProfile: sellerTaxProfile
      ? {
          gstStatus: sellerTaxProfile.gstStatus || null,
          gstin: sellerTaxProfile.gstin || null,
          ecoTaxMechanism: sellerTaxProfile.ecoTaxMechanism || null,
          businessType: sellerTaxProfile.businessType || null,
        }
      : null,
    riderPayoutBase: rider.riderPayoutBase,
    riderPayoutDistance: rider.riderPayoutDistance,
    riderPayoutBonus: rider.riderPayoutBonus,
    riderTipAmount,
    riderPayoutTotal,
    platformLogisticsMargin: 0, // set by finalizeBreakdownTotals
    platformTotalEarning: 0, // set by finalizeBreakdownTotals
    codCollectedAmount: 0,
    codRemittedAmount: 0,
    codPendingAmount: 0,
    distanceKmActual: delivery.distanceKmActual,
    distanceKmRounded: delivery.distanceKmRounded,
    snapshots,
  };
  return finalizeBreakdownTotals(breakdown);
}

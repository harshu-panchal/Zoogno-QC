import handleResponse from "../../utils/helper.js";
import { updateSellerGst } from "../../services/sellerGstService.js";
import getPagination from "../../utils/pagination.js";
import {
  getActiveSellersData,
  getSellerLocationsData,
  getSellerOptions,
} from "../../services/admin/sellerDirectoryService.js";
import { getIO } from "../../socket/socketManager.js";
import { invalidate, buildKey } from "../../services/cacheService.js";
import Seller from "../../models/seller.js";
import { uploadToCloudinary } from "../../services/mediaService.js";

export const getSellerLocations = async (req, res) => {
  try {
    const {
      q = "",
      category = "all",
      city = "all",
      lifecycle = "all",
      mapLimit: rawMapLimit = "500",
      sort = "orders_desc",
      zone = "all",
    } = req.query;

    const { page, limit, skip } = getPagination(req, {
      defaultLimit: 25,
      maxLimit: 100,
    });

    const data = await getSellerLocationsData({
      q,
      category,
      city,
      lifecycle,
      mapLimit: rawMapLimit,
      sort,
      page,
      limit,
      skip,
      zone,
    });

    return handleResponse(res, 200, "Seller locations fetched successfully", data);
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

export const getActiveSellers = async (req, res) => {
  try {
    const { q = "", category = "all", sort = "recent", zone = "all" } = req.query;
    const { page, limit, skip } = getPagination(req, {
      defaultLimit: 20,
      maxLimit: 100,
    });

    const data = await getActiveSellersData({
      q,
      category,
      sort,
      page,
      limit,
      skip,
      zone,
    });

    return handleResponse(res, 200, "Active sellers fetched successfully", data);
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

export const getSellers = async (req, res) => {
  try {
    const sellers = await getSellerOptions();
    return handleResponse(res, 200, "Sellers fetched", sellers);
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

export const deleteSeller = async (req, res) => {
  try {
    const { id } = req.params;
    const seller = await Seller.findByIdAndDelete(id);
    if (!seller) {
      return handleResponse(res, 404, "Seller not found");
    }
    return handleResponse(res, 200, "Seller deleted successfully", seller);
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

export const forceToggleStoreStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { isOnline } = req.body;
    
    if (typeof isOnline !== 'boolean') {
      return handleResponse(res, 400, "isOnline must be a boolean");
    }

    const seller = await Seller.findByIdAndUpdate(
      id,
      { isOnline },
      { new: true }
    );

    if (!seller) {
      return handleResponse(res, 404, "Seller not found");
    }

    // Invalidate product caches that might contain this seller's products
    invalidate(buildKey("products", "list", "*"));
    invalidate(buildKey("sellers", "nearby", "*"));
    invalidate(buildKey("category", "list", "*"));

    // Emit socket event to customers and the seller themselves
    try {
      const io = getIO();
      if (io) {
        io.to("customer:online").emit("seller-status-updated", {
          sellerId: seller._id,
          isOnline: seller.isOnline,
        });
        io.to(`seller:${seller._id}`).emit("store-status-updated", {
          isOnline: seller.isOnline,
        });
      }
    } catch (socketError) {
      console.warn("Socket emission failed for admin store status:", socketError.message);
    }

    return handleResponse(res, 200, "Store status updated by admin", {
      isOnline: seller.isOnline
    });
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

export const updateSellerStorefrontImage = async (req, res) => {
  try {
    const { id } = req.params;
    const file = req.file;

    if (!file) {
      return handleResponse(res, 400, "No image provided");
    }

    const seller = await Seller.findById(id);
    if (!seller) {
      return handleResponse(res, 404, "Seller not found");
    }

    const url = await uploadToCloudinary(file.buffer, "sellers/storefront", {
      mimeType: file.mimetype,
      resourceType: "image",
    });

    seller.storefrontImage = url;
    await seller.save();

    invalidate(buildKey("sellers", "nearby", "*"));

    return handleResponse(res, 200, "Storefront image updated successfully", {
      storefrontImage: url,
    });
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

const TAX_TREATMENTS = ["SECTION_52_TCS", "SECTION_9_5", "NORMAL_SUPPLY", "NOT_APPLICABLE"];

/*
 * Decides whether GST TCS is withheld from this seller. Applies to orders placed afterwards.
 * Section 9(5) is the restaurant treatment, so the business type is kept in step (and audited).
 */
export const updateSellerTaxTreatment = async (req, res) => {
  try {
    const { ecoTaxMechanism } = req.body;
    if (!TAX_TREATMENTS.includes(ecoTaxMechanism)) {
      return handleResponse(res, 400, "Invalid GST treatment");
    }
    const current = await Seller.findById(req.params.id).select("businessType").lean();
    if (!current) return handleResponse(res, 404, "Seller not found");
    const isRestaurant = current.businessType === "RESTAURANT";
    const wantsRestaurant = ecoTaxMechanism === "SECTION_9_5";
    if (isRestaurant !== wantsRestaurant) {
      await updateSellerGst({
        sellerId: req.params.id,
        changes: { businessType: wantsRestaurant ? "RESTAURANT" : "GOODS" },
        actorType: "admin",
        actorId: req.user?.id,
      });
    }
    const seller = await Seller.findByIdAndUpdate(
      req.params.id,
      { ecoTaxMechanism },
      { new: true, runValidators: true },
    ).select("_id ecoTaxMechanism");
    if (!seller) return handleResponse(res, 404, "Seller not found");
    return handleResponse(res, 200, "GST treatment updated", seller);
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

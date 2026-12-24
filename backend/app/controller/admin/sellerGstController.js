import handleResponse from "../../utils/helper.js";
import {
  getSellerGstDetails,
  listSellersForGstReview,
  updateSellerGst,
} from "../../services/sellerGstService.js";

function fail(res, error) {
  return handleResponse(res, error.statusCode || 500, error.message || "Something went wrong");
}

/* GET /admin/sellers/gst-review - sellers with their GST status and verification state. */
export const listSellerGstReview = async (req, res) => {
  try {
    const { verificationStatus, gstStatus, businessType, search, page, limit } = req.query;
    const result = await listSellersForGstReview({
      verificationStatus,
      gstStatus,
      businessType,
      search,
      page,
      limit,
    });
    return handleResponse(res, 200, "Seller GST review list", result);
  } catch (error) {
    return fail(res, error);
  }
};

/* GET /admin/sellers/:id/gst - one seller's GST details and change history. */
export const getSellerGst = async (req, res) => {
  try {
    const result = await getSellerGstDetails(req.params.id);
    return handleResponse(res, 200, "Seller GST details", result);
  } catch (error) {
    return fail(res, error);
  }
};

/* PATCH /admin/sellers/:id/gst - correct GST details and/or verify them. Applies to new orders. */
export const updateSellerGstDetails = async (req, res) => {
  try {
    const { gstStatus, gstin, businessType, fssaiNumber, packagingCharge, verificationStatus, remarks } =
      req.body || {};
    const { seller, changed } = await updateSellerGst({
      sellerId: req.params.id,
      changes: { gstStatus, gstin, businessType, fssaiNumber, packagingCharge, verificationStatus, remarks },
      actorType: "admin",
      actorId: req.user?.id,
    });
    const history = (await getSellerGstDetails(req.params.id)).history;
    return handleResponse(res, 200, changed ? "GST details updated" : "No changes to save", {
      seller,
      history,
      changed,
    });
  } catch (error) {
    return fail(res, error);
  }
};

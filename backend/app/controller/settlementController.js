import mongoose from "mongoose";
import handleResponse from "../utils/helper.js";
import { BENEFICIARY_TYPE } from "../models/settlementPayout.js";
import {
  getBeneficiarySummary,
  getPayoutHistory,
} from "../services/finance/settlementService.js";
import { getRiderWalletStatement } from "../services/finance/riderEarningsLedger.js";

function beneficiaryTypeForRole(role) {
  if (role === "seller") return BENEFICIARY_TYPE.SELLER;
  if (role === "delivery") return BENEFICIARY_TYPE.DELIVERY_PARTNER;
  return null;
}

/* Seller/Delivery self-view: today/this-week/this-month/overall earned-paid-remaining. */
export const getMySettlementSummary = async (req, res) => {
  try {
    const beneficiaryType = beneficiaryTypeForRole(req.user.role);
    if (!beneficiaryType) {
      return handleResponse(res, 403, "Access denied");
    }

    const summary = await getBeneficiarySummary(beneficiaryType, req.user.id);
    return handleResponse(res, 200, "Settlement summary fetched", summary);
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

/* Seller/Delivery self-view: paginated payout history. */
export const getMyPayoutHistory = async (req, res) => {
  try {
    const beneficiaryType = beneficiaryTypeForRole(req.user.role);
    if (!beneficiaryType) {
      return handleResponse(res, 403, "Access denied");
    }

    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));

    const history = await getPayoutHistory(beneficiaryType, req.user.id, { page, limit, search: req.query.search });
    return handleResponse(res, 200, "Payout history fetched", history);
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

/* Wallet statement (every earning credit): a rider's own, or any rider's for an admin. */
export const getRiderStatement = async (req, res) => {
  try {
    const riderId = req.user.role === "delivery" ? req.user.id : req.params.partnerId;
    if (!mongoose.isValidObjectId(riderId)) {
      return handleResponse(res, 400, "Invalid delivery partner id");
    }

    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));

    const statement = await getRiderWalletStatement(riderId, { page, limit });
    return handleResponse(res, 200, "Earning history fetched", statement);
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

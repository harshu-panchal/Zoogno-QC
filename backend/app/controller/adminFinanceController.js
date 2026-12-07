import Payout from "../models/payout.js";
import Wallet from "../models/wallet.js";
import Order from "../models/order.js";
import Seller from "../models/seller.js";
import Delivery from "../models/delivery.js";
import handleResponse from "../utils/helper.js";
import getPagination from "../utils/pagination.js";
import { listInvoices, getInvoiceById } from "../services/gst/invoiceService.js";
import { listZoognoDocuments, getZoognoDocumentById } from "../services/gst/zoognoInvoiceService.js";
import { ZOOGNO_REPORTS, generateZoognoReportCsv } from "../services/gst/zoognoReportService.js";
import { getAdminFinanceSummary } from "../services/finance/walletService.js";
import { getLedgerEntries } from "../services/finance/ledgerService.js";
import { bulkProcessPayouts } from "../services/finance/payoutService.js";
import { exportFinanceStatement } from "../services/finance/statementService.js";
import {
  FINANCE_AUDIT_ACTION,
  OWNER_TYPE,
} from "../constants/finance.js";
import {
  getOrCreateFinanceSettings,
  updateDeliveryFinanceSettings,
} from "../services/finance/financeSettingsService.js";
import { createFinanceAuditLog } from "../services/finance/auditLogService.js";
import {
  financeLedgerQuerySchema,
  payoutProcessSchema,
  updateDeliverySettingsSchema,
} from "../validation/financeValidation.js";
import { validateBodySafe as validateWithJoi } from "../middleware/validate.js";
import {
  getGstConfig,
  updateGstConfig,
} from "../services/gst/gstConfigService.js";
import {
  listGstTransactions,
  generateSellerSalesGstCsv,
  generateGstRateSummaryCsv,
  generateMoneyBreakdownCsv,
  generateSellerTcsCsv,
  generateZoognoServiceInvoiceCsv,
  generateSellerCommissionCsv,
  generateZoognoCommissionSummaryCsv,
  generateSellerWiseCommissionSummaryCsv,
  generateSettlementReportCsv,
  generateGstReconciliationCsv,
  generateCaPackage,
  generateCaPackageJson,
  generateDocumentsIssuedCsv,
  generateGstReportJson,
} from "../services/gst/gstReportService.js";
import {
  listTemplates as listGstExportTemplates,
  upsertTemplate as upsertGstExportTemplate,
  deleteTemplate as deleteGstExportTemplate,
} from "../services/gst/gstExportTemplateService.js";

export const getAdminFinanceSummaryController = async (req, res) => {
  try {
    const summary = await getAdminFinanceSummary();
    return handleResponse(res, 200, "Admin finance summary fetched", summary);
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

export const getAdminFinanceLedgerController = async (req, res) => {
  try {
    const validated = validateWithJoi(financeLedgerQuerySchema, req.query || {});
    if (!validated.isValid) {
      return handleResponse(res, 400, validated.message);
    }
    const ledger = await getLedgerEntries(validated.value);
    return handleResponse(res, 200, "Finance ledger fetched", ledger);
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

export const getAdminFinancePayoutsController = async (req, res) => {
  try {
    const {
      seller,
      rider,
      status,
      page = 1,
      limit = 25,
    } = req.query;

    const query = {};
    if (status) query.status = status;

    const includeSeller = String(seller).toLowerCase() === "true";
    const includeRider = String(rider).toLowerCase() === "true";
    if (includeSeller && !includeRider) query.payoutType = "SELLER";
    if (!includeSeller && includeRider) query.payoutType = "DELIVERY_PARTNER";

    const safePage = Math.max(parseInt(page, 10) || 1, 1);
    const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 25, 1), 200);
    const skip = (safePage - 1) * safeLimit;

    const [rawItems, total] = await Promise.all([
      Payout.find(query)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(safeLimit)
        .populate("relatedOrderIds", "orderId paymentMode paymentStatus status")
        .lean(),
      Payout.countDocuments(query),
    ]);

    const sellerIds = rawItems
      .filter((item) => item.payoutType === "SELLER")
      .map((item) => item.beneficiaryId);
    const riderIds = rawItems
      .filter((item) => item.payoutType === "DELIVERY_PARTNER")
      .map((item) => item.beneficiaryId);

    const [sellers, riders] = await Promise.all([
      Seller.find({ _id: { $in: sellerIds } })
        .select("_id shopName name phone")
        .lean(),
      Delivery.find({ _id: { $in: riderIds } })
        .select("_id name phone")
        .lean(),
    ]);

    const sellerMap = new Map(sellers.map((seller) => [String(seller._id), seller]));
    const riderMap = new Map(riders.map((rider) => [String(rider._id), rider]));

    const items = rawItems.map((item) => {
      const beneficiary =
        item.payoutType === "SELLER"
          ? sellerMap.get(String(item.beneficiaryId))
          : riderMap.get(String(item.beneficiaryId));
      return {
        ...item,
        beneficiary: beneficiary || null,
      };
    });

    return handleResponse(res, 200, "Finance payouts fetched", {
      items,
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.ceil(total / safeLimit) || 1,
    });
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

export const processAdminFinancePayoutsController = async (req, res) => {
  try {
    const validated = validateWithJoi(payoutProcessSchema, req.body || {});
    if (!validated.isValid) {
      return handleResponse(res, 400, validated.message);
    }

    const result = await bulkProcessPayouts({
      payoutIds: validated.value.payoutIds,
      payoutType: validated.value.payoutType,
      limit: validated.value.limit,
      remarks: validated.value.remarks || "",
      adminId: req.user?.id || null,
    });

    return handleResponse(res, 200, "Payout processing completed", result);
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

export const exportAdminFinanceStatementController = async (req, res) => {
  try {
    const statement = await exportFinanceStatement(req.query || {});
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${statement.fileName}"`,
    );
    return res.status(200).send(statement.csv);
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

export const getDeliverySettingsController = async (req, res) => {
  try {
    const settings = await getOrCreateFinanceSettings();
    return handleResponse(res, 200, "Delivery finance settings fetched", settings);
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

export const updateDeliverySettingsController = async (req, res) => {
  try {
    const validated = validateWithJoi(updateDeliverySettingsSchema, req.body || {});
    if (!validated.isValid) {
      return handleResponse(res, 400, validated.message);
    }
    const updated = await updateDeliveryFinanceSettings(validated.value);
    await createFinanceAuditLog({
      action: FINANCE_AUDIT_ACTION.DELIVERY_SETTINGS_UPDATED,
      actorType: OWNER_TYPE.ADMIN,
      actorId: req.user?.id || null,
      metadata: {
        updatedFields: Object.keys(validated.value || {}),
      },
    });
    return handleResponse(res, 200, "Delivery finance settings updated", updated);
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

export const getSellerWalletSummaryController = async (req, res) => {
  try {
    const sellerId = req.user?.id;
    const wallet = await Wallet.findOne({ ownerType: "SELLER", ownerId: sellerId }).lean();
    return handleResponse(res, 200, "Seller wallet summary fetched", {
      availableBalance: wallet?.availableBalance || 0,
      pendingBalance: wallet?.pendingBalance || 0,
      adjustmentBalance: wallet?.adjustmentBalance || 0,
      totalCredited: wallet?.totalCredited || 0,
      totalDebited: wallet?.totalDebited || 0,
    });
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

export const getRiderWalletSummaryController = async (req, res) => {
  try {
    const riderId = req.user?.id;
    const wallet = await Wallet.findOne({
      ownerType: "DELIVERY_PARTNER",
      ownerId: riderId,
    }).lean();
    return handleResponse(res, 200, "Rider wallet summary fetched", {
      availableBalance: wallet?.availableBalance || 0,
      pendingBalance: wallet?.pendingBalance || 0,
      cashInHand: wallet?.cashInHand || 0,
      totalCredited: wallet?.totalCredited || 0,
      totalDebited: wallet?.totalDebited || 0,
    });
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

export const getAdminEarningsController = async (req, res) => {
  try {
    const { page = 1, limit = 20, status = "delivered", zoneId, startDate, endDate } = req.query;
    
    const safePage = Math.max(parseInt(page, 10) || 1, 1);
    const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 100);
    const skip = (safePage - 1) * safeLimit;

    // We only want orders where the platform actually earned something
    const query = {
      status,
      "paymentBreakdown.platformTotalEarning": { $gt: 0 }
    };

    // Date range filter
    if (startDate || endDate) {
      query.createdAt = {};
      if (startDate) {
        query.createdAt.$gte = new Date(startDate);
      }
      if (endDate) {
        // Set end of day for the endDate so the entire day is included
        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);
        query.createdAt.$lte = end;
      }
    }

    if (zoneId && zoneId !== 'all') {
      const sellersInZone = await Seller.find({ zone: zoneId }).select('_id').lean();
      const sellerIds = sellersInZone.map(s => s._id);
      query.seller = { $in: sellerIds };
    }

    const [items, total] = await Promise.all([
      Order.find(query)
        .select("orderId customer seller paymentMode status createdAt paymentBreakdown pricing")
        .populate("customer", "name email phone")
        .populate("seller", "shopName name")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(safeLimit)
        .lean(),
      Order.countDocuments(query),
    ]);

    // Aggregate overall totals for the top summary cards across all such orders
    const [aggregations] = await Order.aggregate([
      { $match: query },
      {
        $group: {
          _id: null,
          totalEarning: { $sum: "$paymentBreakdown.platformTotalEarning" },
          totalCommission: { $sum: "$paymentBreakdown.adminProductCommissionTotal" },
          totalSurge: { $sum: "$paymentBreakdown.surgeChargeCharged" },
          totalLogisticsMargin: { $sum: "$paymentBreakdown.platformLogisticsMargin" },
          // GST on commission, deducted from seller payouts. This is a tax liability
          // owed to the government, not platform revenue — kept out of totalEarning.
          totalCommissionGst: { $sum: "$paymentBreakdown.commissionGstAmount" }
        }
      }
    ]);

    const summary = aggregations || {
      totalEarning: 0,
      totalCommission: 0,
      totalSurge: 0,
      totalLogisticsMargin: 0,
      totalCommissionGst: 0
    };

    return handleResponse(res, 200, "Admin earnings fetched successfully", {
      items,
      summary,
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.ceil(total / safeLimit) || 1,
    });
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

export const exportAdminEarningsController = async (req, res) => {
  try {
    const { status = "delivered", zoneId, startDate, endDate } = req.query;
    
    // We only want orders where the platform actually earned something
    const query = {
      status,
      "paymentBreakdown.platformTotalEarning": { $gt: 0 }
    };

    // Date range filter
    if (startDate || endDate) {
      query.createdAt = {};
      if (startDate) {
        query.createdAt.$gte = new Date(startDate);
      }
      if (endDate) {
        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);
        query.createdAt.$lte = end;
      }
    }

    if (zoneId && zoneId !== 'all') {
      const sellersInZone = await Seller.find({ zone: zoneId }).select('_id').lean();
      const sellerIds = sellersInZone.map(s => s._id);
      query.seller = { $in: sellerIds };
    }

    const items = await Order.find(query)
      .select("orderId customer seller paymentMode status createdAt paymentBreakdown pricing")
      .populate("customer", "name email phone")
      .populate("seller", "shopName name")
      .sort({ createdAt: -1 })
      .lean();

    const csvLines = [
      "Order ID,Date,Customer,Seller,Order Value,Offer Discount,Coupon Discount,Seller Funded Discount,Platform Funded Discount,Product Commission,Commission GST (18%),Logistics Margin,Surge Charge,Net Earning,Seller Payout,Rider Payout"
    ];

    for (const o of items) {
      const comm = o.paymentBreakdown?.adminProductCommissionTotal || 0;
      const commissionGst = o.paymentBreakdown?.commissionGstAmount || 0;
      const surge = o.paymentBreakdown?.surgeChargeCharged || 0;
      const delivery = o.paymentBreakdown?.deliveryFeeCharged || 0;
      const handling = o.paymentBreakdown?.handlingFeeCharged || 0;
      const rider = o.paymentBreakdown?.riderPayoutTotal || 0;
      const offerDisc = o.paymentBreakdown?.offerDiscount || 0;
      const couponDisc = o.paymentBreakdown?.couponDiscount || 0;
      const sellerDisc = o.paymentBreakdown?.sellerFundedDiscount || 0;
      const platformDisc = o.paymentBreakdown?.platformFundedDiscount ?? (offerDisc === 0 ? (o.paymentBreakdown?.discountTotal || 0) : 0);
      const pureLogistics = delivery + handling - rider;
      const computedTotal =
        o.paymentBreakdown?.platformTotalEarning ??
        (comm + pureLogistics + surge - platformDisc);
      const date = new Date(o.createdAt).toLocaleString('en-IN', {
          day: '2-digit', month: 'short', year: 'numeric',
          hour: '2-digit', minute: '2-digit'
      }).replace(/,/g, '');
      const customer = (o.customer?.name || 'Unknown').replace(/,/g, ' ');
      const seller = (o.seller?.shopName || o.seller?.name || 'Unknown').replace(/,/g, ' ');

      csvLines.push(`${o.orderId},${date},${customer},${seller},${o.paymentBreakdown?.grandTotal || 0},${offerDisc},${couponDisc},${sellerDisc},${platformDisc},${comm},${commissionGst},${pureLogistics},${surge},${computedTotal},${o.paymentBreakdown?.sellerPayoutTotal || 0},${rider}`);
    }

    const csvData = csvLines.join('\n');
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="admin_earnings_${new Date().toISOString().slice(0, 10)}.csv"`,
    );
    return res.status(200).send(csvData);
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

// ─── GST Controllers ─────────────────────────────────────────────────────────

/** GET /finance/gst/config */
export const getGstConfigController = async (req, res) => {
  try {
    const config = await getGstConfig({ bypassCache: true });
    return handleResponse(res, 200, "GST config fetched", config);
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

/** PUT /finance/gst/config */
export const updateGstConfigController = async (req, res) => {
  try {
    const updates = req.body || {};
    const updated = await updateGstConfig(updates);
    return handleResponse(res, 200, "GST config updated", updated);
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

/** GET /finance/gst/transactions */
export const listGstTransactionsController = async (req, res) => {
  try {
    const result = await listGstTransactions(req.query || {});
    return handleResponse(res, 200, "GST transactions fetched", result);
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

/**
 * GET /finance/invoices - centralized register of EVERY seller's invoices, credit notes and
 * debit notes. `search` matches either number (Zoogno reference or seller invoice number),
 * the linked original number, the order id or the seller name.
 * Filters: sellerId, docType, status, financialYear, startDate, endDate, page, limit.
 */
export const listAdminInvoicesController = async (req, res) => {
  try {
    const { sellerId, search, docType, status, financialYear, startDate, endDate } = req.query || {};
    const pagination = getPagination(req, { defaultLimit: 25, maxLimit: 100 });
    const result = await listInvoices(
      { sellerId, search, docType, status, financialYear, startDate, endDate },
      pagination,
    );
    return handleResponse(res, 200, "Invoices fetched", result);
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

/**
 * GET /finance/zoogno-documents - Zoogno's OWN documents under its GSTIN: ZF (restaurant order,
 * Section 9(5)), ZS (order fees), CR / CU (commission to registered / unregistered sellers),
 * with their credit notes. Filters: series (comma list), sellerId, docType, status,
 * financialYear, startDate, endDate, search, page, limit.
 */
export const listZoognoDocumentsController = async (req, res) => {
  try {
    const { series, sellerId, search, docType, status, financialYear, startDate, endDate } = req.query || {};
    const pagination = getPagination(req, { defaultLimit: 25, maxLimit: 100 });
    const result = await listZoognoDocuments(
      { series, sellerId, search, docType, status, financialYear, startDate, endDate },
      pagination,
    );
    return handleResponse(res, 200, "Zoogno documents fetched", result);
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

export const getZoognoDocumentController = async (req, res) => {
  try {
    const document = await getZoognoDocumentById(req.params.documentId);
    if (!document) return handleResponse(res, 404, "Document not found");
    return handleResponse(res, 200, "Document fetched", document);
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

export const getAdminInvoiceController = async (req, res) => {
  try {
    const invoice = await getInvoiceById(req.params.invoiceId);
    if (!invoice) return handleResponse(res, 404, "Invoice not found");
    return handleResponse(res, 200, "Invoice fetched", invoice);
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

/**
 * GET /finance/gst/download?reportType=seller_sales&...
 * Supported reportType values:
 *   seller_sales | documents_issued | service_invoice | commission | settlement | reconciliation | ca_package
 *   and, for Zoogno's own GSTIN: zoogno_documents_issued | section_9_5 | zoogno_commission | zoogno_hsn_summary
 *   | service_fees_hsn_summary | service_fees_documents_issued | commission_registered
 *   | commission_unregistered | commission_hsn_summary | commission_documents_issued
 */
export const downloadGstReportController = async (req, res) => {
  try {
    const { reportType = "seller_sales", format, ...params } = req.query || {};
    const asJson = String(format || "").toLowerCase() === "json";

    if (reportType === "ca_package") {
      if (asJson) {
        const pkg = await generateCaPackageJson(params);
        const fy = params.financialYear || "ALL";
        const period = params.taxPeriod || "ALL";
        res.setHeader("Content-Type", "application/json");
        res.setHeader(
          "Content-Disposition",
          `attachment; filename="Zoogno_GST_CA_Package_${fy}_${period}.json"`,
        );
        return res.send(JSON.stringify(pkg, null, 2));
      }
      // CA Package: bundle all CSVs into a ZIP
      const pkg = await generateCaPackage(params);

      // Build ZIP in-memory using a simple concatenated approach
      // (No external zip library needed for basic use — we send as multipart or JSON list)
      // For real ZIP, install 'archiver' or 'jszip'. Here we send JSON with base64 CSVs.
      const encoded = pkg.files.map((f) => ({
        filename: f.name,
        content: Buffer.from(f.content, "utf8").toString("base64"),
      }));
      return handleResponse(res, 200, "CA package generated", {
        dirName: pkg.dirName,
        files: encoded,
      });
    }

    if (asJson) {
      const json = await generateGstReportJson(reportType, params);
      if (!json) return handleResponse(res, 400, `Unknown reportType: ${reportType}`);
      const fy = params.financialYear || "ALL";
      const period = params.taxPeriod || "ALL";
      res.setHeader("Content-Type", "application/json");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="Zoogno_GST_${reportType}_${fy}_${period}.json"`,
      );
      return res.send(JSON.stringify(json, null, 2));
    }

    const generators = {
      seller_sales: { fn: generateSellerSalesGstCsv, name: "Seller_Sales_GST" },
      seller_tcs: { fn: generateSellerTcsCsv, name: "Seller_Wise_TCS" },
      gst_rate_summary: { fn: generateGstRateSummaryCsv, name: "GST_Rate_Summary" },
      money_breakdown: { fn: generateMoneyBreakdownCsv, name: "Order_Money_Breakdown" },
      documents_issued: { fn: generateDocumentsIssuedCsv, name: "Documents_Issued" },
      service_invoice: { fn: generateZoognoServiceInvoiceCsv, name: "Zoogno_Service_Invoices" },
      commission: { fn: generateSellerCommissionCsv, name: "Seller_Commission" },
      commission_summary: { fn: generateZoognoCommissionSummaryCsv, name: "Zoogno_Commission_Summary" },
      seller_commission_summary: { fn: generateSellerWiseCommissionSummaryCsv, name: "Seller_Wise_Commission_Summary" },
      settlement: { fn: generateSettlementReportCsv, name: "Seller_Settlement" },
      reconciliation: { fn: generateGstReconciliationCsv, name: "GST_Reconciliation_Summary" },
      // Zoogno's own GSTIN, from its document register (ZF / ZS / CR / CU)
      ...Object.fromEntries(
        Object.entries(ZOOGNO_REPORTS).map(([type, r]) => [type, { fn: (p) => generateZoognoReportCsv(type, p), name: r.name }]),
      ),
    };

    const gen = generators[reportType];
    if (!gen) {
      return handleResponse(res, 400, `Unknown reportType: ${reportType}`);
    }

    const csv = await gen.fn(params);
    const fy = params.financialYear || "ALL";
    const period = params.taxPeriod || "ALL";
    const filename = `${gen.name}_${fy}_${period}.csv`;

    res.setHeader("Content-Type", "text/csv");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    return res.send(csv);
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

// ─── GST Export Templates (admin-configurable field mapping) ─────────────────

/** GET /finance/gst/export-templates?reportType=seller_sales */
export const listGstExportTemplatesController = async (req, res) => {
  try {
    const templates = await listGstExportTemplates(req.query?.reportType);
    return handleResponse(res, 200, "Export templates fetched", { templates });
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

/** POST /finance/gst/export-templates */
export const upsertGstExportTemplateController = async (req, res) => {
  try {
    const template = await upsertGstExportTemplate({
      ...req.body,
      createdBy: req.user?.id || req.user?._id || "admin",
    });
    return handleResponse(res, 200, "Export template saved", { template });
  } catch (error) {
    return handleResponse(res, 400, error.message);
  }
};

/** DELETE /finance/gst/export-templates/:id */
export const deleteGstExportTemplateController = async (req, res) => {
  try {
    const deleted = await deleteGstExportTemplate(req.params.id);
    if (!deleted) return handleResponse(res, 404, "Export template not found");
    return handleResponse(res, 200, "Export template deleted");
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

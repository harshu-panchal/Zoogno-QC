import express from "express";
import multer from "multer";
import {
    bootstrapAdmin,
    signupAdmin,
    loginAdmin,
    verifyAdminEmail,
    sendAdminOtp,
    verifyAdminOtp,
    ssoAdminLogin,
    refreshAdminToken,
    logoutAdmin
} from "../controller/adminAuthController.js";
import {
    getAdminProfile,
    updateAdminProfile,
    updateAdminPassword,
    getAdminStats,
    getDeliveryPartners,
    approveDeliveryPartner,
    rejectDeliveryPartner,
    updateDeliveryPartner,
    getActiveFleet,
    getAdminWalletData,
    getDeliveryTransactions,
    settleTransaction,
    bulkSettleDelivery,
    getActiveSellers,
    getPendingSellers,
    approveSellerApplication,
    rejectSellerApplication,
    getSellerTransactions,
    getDeliveryCashBalances,
    getRiderCashDetails,
    settleRiderCash,
    getCashSettlementHistory,
    getCodCollectionHistory,
    getUsers,
    getUserById,
    toggleUserStatus,
    notifyCustomer,
    getSellers,
    getSellerLocations,
    getPlatformSettings,
    updatePlatformSettings,
    deleteSeller,
    forceToggleStoreStatus,
    updateSellerTaxTreatment,
    updateSellerStorefrontImage,
    listSellerGstReview,
    getSellerGst,
    updateSellerGstDetails
} from "../controller/adminController.js";
import {
    exportAdminFinanceStatementController,
    getAdminFinanceLedgerController,
    getAdminFinancePayoutsController,
    getAdminFinanceSummaryController,
    getDeliverySettingsController,
    processAdminFinancePayoutsController,
    updateDeliverySettingsController,
    getAdminEarningsController,
    exportAdminEarningsController,
    getGstConfigController,
    updateGstConfigController,
    listGstTransactionsController,
    downloadGstReportController,
    listGstExportTemplatesController,
    upsertGstExportTemplateController,
    deleteGstExportTemplateController,
    listAdminInvoicesController,
    getAdminInvoiceController,
    listZoognoDocumentsController,
    getZoognoDocumentController,
} from "../controller/adminFinanceController.js";
import qrBagsAdminRoutes from "./qrBagsAdminRoutes.js";
import basketsAdminRoutes from "./basketsAdminRoutes.js";
import {
    createSlot,
    getSlots,
    updateSlot,
    deleteSlot,
    getOnlineDrivers,
    forceOfflineDriver,
    getSlotAnalytics
} from "../controller/admin/slotMasterController.js";

import { verifyToken, allowRoles } from "../middleware/authMiddleware.js";
import {
    adminBootstrapRateLimiter,
    authRouteRateLimiter,
    createContentLengthGuard,
} from "../middleware/securityMiddlewares.js";

const router = express.Router();

const smallAdminPayload = createContentLengthGuard(
    parseInt(process.env.ADMIN_AUTH_MAX_PAYLOAD_BYTES || "20480", 10),
    "Admin auth payload too large",
);
router.post("/bootstrap", adminBootstrapRateLimiter, smallAdminPayload, bootstrapAdmin);
router.post("/signup", adminBootstrapRateLimiter, smallAdminPayload, signupAdmin);
router.post("/login", authRouteRateLimiter, smallAdminPayload, loginAdmin);
router.post("/refresh-token", authRouteRateLimiter, smallAdminPayload, refreshAdminToken);
router.post("/logout", verifyToken, logoutAdmin);

// New Auth Flows
router.get("/verify-email", adminBootstrapRateLimiter, verifyAdminEmail);
router.post("/send-otp", authRouteRateLimiter, smallAdminPayload, sendAdminOtp);
router.post("/verify-otp", authRouteRateLimiter, smallAdminPayload, verifyAdminOtp);
router.post("/sso-login", authRouteRateLimiter, smallAdminPayload, ssoAdminLogin);

// QR Bags
router.use("/qr-bags", qrBagsAdminRoutes);

// Baskets (Bulky Orders)
router.use("/baskets", basketsAdminRoutes);

// Profile routes
router.get(
    "/profile",
    verifyToken,
    allowRoles("admin"),
    getAdminProfile
);

router.put(
    "/profile",
    verifyToken,
    allowRoles("admin"),
    updateAdminProfile
);

router.put(
    "/profile/password",
    verifyToken,
    allowRoles("admin"),
    updateAdminPassword
);

router.get(
    "/stats",
    verifyToken,
    allowRoles("admin"),
    getAdminStats
);
router.get(
    "/finance/summary",
    verifyToken,
    allowRoles("admin"),
    getAdminFinanceSummaryController,
);
router.get(
    "/finance/ledger",
    verifyToken,
    allowRoles("admin"),
    getAdminFinanceLedgerController,
);
router.get(
    "/finance/payouts",
    verifyToken,
    allowRoles("admin"),
    getAdminFinancePayoutsController,
);
router.post(
    "/finance/payouts/process",
    verifyToken,
    allowRoles("admin"),
    processAdminFinancePayoutsController,
);
router.get(
    "/finance/export-statement",
    verifyToken,
    allowRoles("admin"),
    exportAdminFinanceStatementController,
);
router.get(
    "/finance/export-earnings",
    verifyToken,
    allowRoles("admin"),
    exportAdminEarningsController,
);
router.get(
    "/finance/earnings",
    verifyToken,
    allowRoles("admin"),
    getAdminEarningsController,
);
router.get(
    "/settings/platform",
    verifyToken,
    allowRoles("admin"),
    getPlatformSettings
);
router.get(
    "/settings/delivery",
    verifyToken,
    allowRoles("admin"),
    getDeliverySettingsController,
);
router.put(
    "/settings/delivery",
    verifyToken,
    allowRoles("admin"),
    updateDeliverySettingsController,
);
router.put(
    "/settings/platform",
    verifyToken,
    allowRoles("admin"),
    updatePlatformSettings
);
router.get("/users", verifyToken, allowRoles("admin"), getUsers);
router.get("/users/:id", verifyToken, allowRoles("admin"), getUserById);
router.patch("/users/:id/status", verifyToken, allowRoles("admin"), toggleUserStatus);
router.post("/users/:id/notify", verifyToken, allowRoles("admin"), notifyCustomer);
router.get("/sellers", verifyToken, allowRoles("admin"), getSellers);
router.get("/sellers/locations", verifyToken, allowRoles("admin"), getSellerLocations);
router.get("/sellers/active", verifyToken, allowRoles("admin"), getActiveSellers);
router.get("/sellers/pending", verifyToken, allowRoles("admin"), getPendingSellers);
// Seller GST details & verification (static path must stay above the /sellers/:id routes).
router.get("/sellers/gst-review", verifyToken, allowRoles("admin"), listSellerGstReview);
router.get("/sellers/:id/gst", verifyToken, allowRoles("admin"), getSellerGst);
router.patch("/sellers/:id/gst", verifyToken, allowRoles("admin"), updateSellerGstDetails);

const upload = multer({ storage: multer.memoryStorage() });

router.patch("/sellers/approve/:id", verifyToken, allowRoles("admin"), approveSellerApplication);
router.delete("/sellers/reject/:id", verifyToken, allowRoles("admin"), rejectSellerApplication);
router.delete("/sellers/:id", verifyToken, allowRoles("admin"), deleteSeller);
router.patch("/sellers/:id/store-status", verifyToken, allowRoles("admin"), forceToggleStoreStatus);
router.patch("/sellers/:id/tax-treatment", verifyToken, allowRoles("admin"), updateSellerTaxTreatment);
router.patch("/sellers/:id/storefront-image", verifyToken, allowRoles("admin"), upload.single("storefrontImage"), updateSellerStorefrontImage);

router.get(
    "/delivery-partners",
    verifyToken,
    allowRoles("admin"),
    getDeliveryPartners
);

router.patch(
    "/delivery-partners/approve/:id",
    verifyToken,
    allowRoles("admin"),
    approveDeliveryPartner
);

router.patch(
    "/delivery-partners/:id",
    verifyToken,
    allowRoles("admin"),
    updateDeliveryPartner
);

router.delete(
    "/delivery-partners/reject/:id",
    verifyToken,
    allowRoles("admin"),
    rejectDeliveryPartner
);

router.get("/active-fleet", verifyToken, allowRoles("admin"), getActiveFleet);
router.get("/wallet-data", verifyToken, allowRoles("admin"), getAdminWalletData);

// Delivery Payouts / Funds
router.get("/delivery-transactions", verifyToken, allowRoles('admin'), getDeliveryTransactions);
router.put("/transactions/:id/settle", verifyToken, allowRoles("admin"), settleTransaction);
router.put("/transactions/bulk-settle-delivery", verifyToken, allowRoles("admin"), bulkSettleDelivery);

// Cash Collection Hub
router.get("/delivery-cash", verifyToken, allowRoles("admin"), getDeliveryCashBalances);
router.get("/rider-cash-details/:id", verifyToken, allowRoles("admin"), getRiderCashDetails);
router.post("/settle-cash", verifyToken, allowRoles("admin"), settleRiderCash);
router.get("/cash-history", verifyToken, allowRoles("admin"), getCashSettlementHistory);
router.get("/cod-collections", verifyToken, allowRoles("admin"), getCodCollectionHistory);

// Seller Transactions (read-only ledger view; payouts are managed via /api/settlements)
router.get("/seller-transactions", verifyToken, allowRoles("admin"), getSellerTransactions);



import {
    getAdmins,
    sendInviteOtp,
    inviteAdminUser,
    toggleAdminStatus,
    verifyInviteOtp,
    updateStaffPermissions
} from "../controller/adminStaffController.js";

// Protected admin route example
router.get(
    "/dashboard",
    verifyToken,
    allowRoles("admin"),
    (req, res) => {
        res.json({
            success: true,
            message: "Welcome to Admin Dashboard",
        });
    }
);


// Admin Staff Management Routes
router.get("/staff", verifyToken, allowRoles("admin"), getAdmins);
router.post("/staff/send-invite-otp", verifyToken, allowRoles("admin"), sendInviteOtp);
router.post("/staff/verify-otp", verifyToken, allowRoles("admin"), verifyInviteOtp);
router.post("/staff/invite", verifyToken, allowRoles("admin"), inviteAdminUser);
router.put("/staff/:id/status", verifyToken, allowRoles("admin"), toggleAdminStatus);
router.put("/staff/:id/permissions", verifyToken, allowRoles("admin"), updateStaffPermissions);

// Slot Management Routes
router.post("/slots", verifyToken, allowRoles("admin"), createSlot);
router.get("/slots", verifyToken, allowRoles("admin"), getSlots);
router.put("/slots/:id", verifyToken, allowRoles("admin"), updateSlot);
router.delete("/slots/:id", verifyToken, allowRoles("admin"), deleteSlot);
router.get("/online-drivers", verifyToken, allowRoles("admin"), getOnlineDrivers);
router.post("/drivers/:id/force-offline", verifyToken, allowRoles("admin"), forceOfflineDriver);
router.get("/slots-analytics", verifyToken, allowRoles("admin"), getSlotAnalytics);

// ─── GST Routes ────────────────────────────────────────────────────────────
// GST Tax Configuration (CA-configurable)
router.get("/finance/gst/config", verifyToken, allowRoles("admin"), getGstConfigController);
router.put("/finance/gst/config", verifyToken, allowRoles("admin"), updateGstConfigController);

// GST Transactions (raw ledger, paginated)
router.get("/finance/gst/transactions", verifyToken, allowRoles("admin"), listGstTransactionsController);

// Invoice register - every seller's tax invoices / credit notes / debit notes (dual numbered).
// ?search=<either number|order id|seller>&sellerId&docType&status&financialYear&startDate&endDate&page&limit
router.get("/finance/invoices", verifyToken, allowRoles("admin"), listAdminInvoicesController);
router.get("/finance/invoices/:invoiceId", verifyToken, allowRoles("admin"), getAdminInvoiceController);
// Zoogno's own documents (ZF / ZS / CR / CU) - a separate register from the sellers' invoices.
router.get("/finance/zoogno-documents", verifyToken, allowRoles("admin"), listZoognoDocumentsController);
router.get("/finance/zoogno-documents/:documentId", verifyToken, allowRoles("admin"), getZoognoDocumentController);

// GST CSV / JSON Downloads + CA Package
// ?reportType=seller_sales|documents_issued|service_invoice|commission|settlement|reconciliation|ca_package
// + &format=json for the JSON equivalent (admin-configurable field template applied)
// + filters: financialYear, taxPeriod, sellerId, sellerGstin, gstStatus, supplyType, section, startDate, endDate
router.get("/finance/gst/download", verifyToken, allowRoles("admin"), downloadGstReportController);

// GST export field-mapping templates (JSON/CSV column labels, order, visibility per reportType)
router.get("/finance/gst/export-templates", verifyToken, allowRoles("admin"), listGstExportTemplatesController);
router.post("/finance/gst/export-templates", verifyToken, allowRoles("admin"), upsertGstExportTemplateController);
router.delete("/finance/gst/export-templates/:id", verifyToken, allowRoles("admin"), deleteGstExportTemplateController);

export default router;


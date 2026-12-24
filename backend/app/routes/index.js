import customerRoute from "./customerAuth.js";
import deliveryRoute from "./deliveryAuth.js";
import adminRoute from "./adminAuth.js";
import zoneRoute from "./zoneRoutes.js";
import { getZoneServiceStatusPublic } from "../controller/admin/zoneController.js";
import sellerRoute from "./sellerAuth.js";
import categoryRoute from "./categoryRoutes.js";
import productRoute from "./productRoutes.js";
import cartRoute from "./cartRoutes.js";
import wishlistRoute from "./wishlistRoutes.js";
import orderRoute from "./orderRoutes.js";
import paymentRoute from "./paymentRoutes.js";
import notificationRoute from "./notificationRoutes.js";
import pushRoute from "./pushRoutes.js";
import ticketRoute from "./ticketRoutes.js";
import orderChatRoute from "./orderChatRoutes.js";
import reviewRoute from "./reviewRoutes.js";
import faqRoute from "./faqRoutes.js";
import experienceRoute from "./experienceRoutes.js";
import offerRoute from "./offerRoutes.js";
import couponRoute from "./couponRoutes.js";
import settingsRoute from "./settingsRoutes.js";
import mapsRoute from "./mapsRoutes.js";
import mediaRoute from "./mediaRoutes.js";
import healthRoute from "./healthRoutes.js";
import metricsRoute from "./metricsRoutes.js";
import authOtpRoute from "../modules/otp/otp.routes.js";
import sitemapRoute from "./sitemapRoutes.js";
import pageRoute from "./pageRoutes.js";
import surgeChargeRoute from "./surgeChargeRoutes.js";
import shareRoute from "./shareRoutes.js";
import sosRoute from "./sosRoutes.js";
import deliveryBonusRoute from "./deliveryBonusRoutes.js";
import deliveryRatingRoute from "./deliveryRatingRoutes.js";
import incentiveRoutes from "../domains/incentive/incentive.routes.js";
import { deliverySurgeRoutes } from "../domains/deliverySurge/index.js";
import settlementRoutes from "./settlementRoutes.js";
import customerUnreachableRoutes from "./customerUnreachableRoutes.js";
import penaltyRoutes from "./penaltyRoutes.js";
import orderEvidenceRoutes from "./orderEvidenceRoutes.js";
import bestOffersRoute from "./bestOffersRoutes.js";
import founderMessageRoute from "./founderMessageRoutes.js";

import express from "express";

const setupRoutes = (app) => {
    const router = express.Router();

    // Health and metrics endpoints (no /api prefix for standard paths)
    app.use("/health", healthRoute);
    app.use("/metrics", metricsRoute);
    
    // Share links for dynamic deep linking (no /api prefix so it's clean)
    app.use("/share", shareRoute);

    router.use("/customer", customerRoute);
    router.use("/delivery", deliveryRoute);
    // categoryRoute is mounted twice on purpose:
    //   /admin/categories → admin category management (auth enforced inside the router)
    //   /categories       → public category browsing (read-only handlers)
    // Same router, two URL surfaces. Do not deduplicate without coordinated frontend changes.
    router.use("/admin/categories", categoryRoute);
    router.use("/admin", adminRoute);
    router.use("/admin/zones", zoneRoute);
    router.get("/zones/service-status", getZoneServiceStatusPublic);
    router.use("/seller", sellerRoute);
    router.use("/settings", settingsRoute);
    router.use("/categories", categoryRoute);
    router.use("/products", productRoute);
    router.use("/cart", cartRoute);
    router.use("/wishlist", wishlistRoute);
    router.use("/orders", orderRoute);
    router.use("/payments", paymentRoute);
    router.use("/maps", mapsRoute);
    router.use("/media", mediaRoute);
    // experienceRoute, offerRoute, couponRoute are mounted at "/" intentionally:
    // each of these routers declares ABSOLUTE paths internally (e.g.
    //   router.get("/experience", ...), router.get("/offers", ...),
    //   router.get("/admin-offers", ...), router.get("/admin/coupons", ...))
    // Mounting them under an explicit prefix would double the path
    // ("/offers/offers", etc.) and break every existing frontend caller.
    // The right cleanup is to rewrite each router to use a relative prefix
    // and update the frontend in the same PR. Until then, keep the "/" mount.
    router.use("/", experienceRoute);
    router.use("/", offerRoute);
    router.use("/", couponRoute);
    router.use("/notifications", notificationRoute);
    router.use("/auth/otp", authOtpRoute);
    router.use("/push", pushRoute);
    router.use("/tickets", ticketRoute);
    router.use("/chat/order", orderChatRoute);
    router.use("/reviews", reviewRoute);
    router.use("/admin/faqs", faqRoute);
    router.use("/public/faqs", faqRoute); // For public access without admin prefix
    router.use("/sitemap.xml", sitemapRoute);
    router.use("/pages", pageRoute);
    router.use("/admin/surge-charges", surgeChargeRoute);
    router.use("/", sosRoute);
    router.use("/delivery-bonus", deliveryBonusRoute);
    router.use("/delivery-ratings", deliveryRatingRoute);
    router.use("/incentives", incentiveRoutes);
    router.use("/delivery-surges", deliverySurgeRoutes);
    router.use("/settlements", settlementRoutes);
    router.use("/customer-unreachable", customerUnreachableRoutes);
    router.use("/penalties", penaltyRoutes);
    router.use("/order-evidence", orderEvidenceRoutes);
    router.use("/best-offers", bestOffersRoute);
    router.use("/founder-messages", founderMessageRoute);

    app.use("/api", router);
}
export default setupRoutes;

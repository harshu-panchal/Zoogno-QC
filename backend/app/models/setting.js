import mongoose from "mongoose";
import {
    ALL_DELIVERY_PRICING_MODES,
    ALL_HANDLING_FEE_STRATEGIES,
} from "../constants/finance.js";

const settingSchema = new mongoose.Schema(
    {
        // General
        appName: {
            type: String,
            default: "Appzeto Quick Commerce",
        },
        supportEmail: {
            type: String,
            default: "support@appzeto.com",
        },
        supportPhone: {
            type: String,
            default: "",
        },
        currencySymbol: {
            type: String,
            default: "₹",
        },
        currencyCode: {
            type: String,
            default: "INR",
        },
        timezone: {
            type: String,
            default: "Asia/Kolkata",
        },

        // Branding
        logoUrl: String,
        faviconUrl: String,
        signatureUrl: String,
        primaryColor: {
            type: String,
            default: "#0ea5e9",
        },
        secondaryColor: {
            type: String,
            default: "#64748b",
        },

        // Legal
        companyName: String,
        taxId: String,
        address: String,
        gstin: String,
        panNumber: String,
        fssaiLicense: String,
        cinNumber: String,
        pinCode: String,

        // Social
        facebook: String,
        twitter: String,
        instagram: String,
        linkedin: String,
        youtube: String,

        // Apps
        playStoreLink: String,
        appStoreLink: String,

        // SEO
        metaTitle: String,
        metaDescription: String,
        metaKeywords: String,
        keywords: [{ type: String }], // Array for structured SEO keywords

        hsnCodes: {
            delivery: { type: String, default: "996813" },
            handling: { type: String, default: "996711" },
            surge: { type: String, default: "999999" }
        },

        // Optional: multi-tenant (null = default tenant)
        tenantId: {
            type: mongoose.Schema.Types.ObjectId,
            default: null,
            index: true,
        },

        // OTP Provider configuration
        otpProvider: {
            type: String,
            enum: ["smsIndiaHub", "firebase"],
            default: "smsIndiaHub",
        },

        // Payment Gateway configuration
        paymentGateway: {
            type: String,
            // "cashfree" is a legacy value still present in older documents.
            enum: ["razorpay", "cashfree"],
            default: "razorpay",
        },

        // Returns / logistics configuration
        returnDeliveryCommission: {
            // Flat amount per return pickup, paid by seller
            type: Number,
            default: 0,
        },
        returnWindowMinutes: {
            type: Number,
            default: 180, // Default 3 hours
        },
        returnEligibilityDelayMinutes: {
            type: Number,
            default: 2, // Default 2 mins to allow system settlement sync before allowing returns
        },
        maxActiveOrdersPerDeliveryBoy: {
            type: Number,
            default: 3,
            min: 1,
        },

        /**
         * Auto-applied when a seller rejects an order (sellerRejectAtomic): a penalty of
         * this % of the order's total value is deducted from the seller's wallet.
         * 0 = disabled (no auto penalty).
         */
        sellerRejectionPenaltyPercent: {
            type: Number,
            default: 0,
            min: 0,
            max: 100,
        },

        /**
         * Order preparation & rider-dispatch timing (Zomato-style "being prepared" flow).
         * - defaultPrepMinutes: pre-filled prep time a seller gets on accept, and the value
         *   used for auto-accepted orders.
         * - maxPrepMinutes: hard ceiling a seller may not exceed when setting prep time.
         * - broadcastLeadMinutes: how many minutes BEFORE the order is ready the system starts
         *   broadcasting to riders, so a rider arrives around the ready time. Broadcast fires at
         *   (acceptedAt + prepMinutes - broadcastLeadMinutes), clamped to "now" when lead >= prep.
         * - rebroadcastIntervalSeconds: the "x" — wait this long for a rider to accept before
         *   re-broadcasting (and widening the radius) to delivery partners.
         */
        orderPreparationConfig: {
            enabled: { type: Boolean, default: true },
            defaultPrepMinutes: { type: Number, default: 10, min: 1 },
            maxPrepMinutes: { type: Number, default: 20, min: 1 },
            broadcastLeadMinutes: { type: Number, default: 5, min: 0 },
            rebroadcastIntervalSeconds: { type: Number, default: 300, min: 30 },
        },

        /**
         * Finance / delivery pricing rules (single source of truth).
         * Existing keys are kept for backward compatibility.
         */
        deliveryPricingMode: {
            type: String,
            enum: ALL_DELIVERY_PRICING_MODES,
            default: "distance_based",
        },
        pricingMode: {
            type: String,
            enum: ALL_DELIVERY_PRICING_MODES,
            default: "distance_based",
        },
        customerBaseDeliveryFee: {
            type: Number,
            default: 30,
            min: 0,
        },
        riderEarningType: {
            type: String,
            enum: ['fixed', 'distance_based'],
            default: 'fixed',
        },
        riderFixedAmount: {
            type: Number,
            default: 20,
            min: 0,
        },
        riderBaseDistance: {
            type: Number,
            default: 4,
            min: 0,
        },
        riderBaseEarning: {
            type: Number,
            default: 25,
            min: 0,
        },
        riderExtraPerKm: {
            type: Number,
            default: 5,
            min: 0,
        },
        baseDeliveryCharge: {
            type: Number,
            default: 30,
            min: 0,
        },
        baseDistanceCapacityKm: {
            type: Number,
            default: 0.5,
            min: 0,
        },
        incrementalKmSurcharge: {
            type: Number,
            default: 10,
            min: 0,
        },
        deliveryPartnerRatePerKm: {
            type: Number,
            default: 5,
            min: 0,
        },
        fleetCommissionRatePerKm: {
            type: Number,
            default: 5,
            min: 0,
        },
        fixedDeliveryFee: {
            type: Number,
            default: 30,
            min: 0,
        },
        handlingFeeStrategy: {
            type: String,
            enum: ALL_HANDLING_FEE_STRATEGIES,
            default: "highest_category_fee",
        },
        freeDeliveryThreshold: {
            type: Number,
            default: 0,
        },
        codEnabled: {
            type: Boolean,
            default: true,
        },
        onlineEnabled: {
            type: Boolean,
            default: true,
        },
        useGlobalBilling: {
            type: Boolean,
            default: false,
        },
        globalCommissionType: {
            type: String,
            enum: ["percentage", "fixed"],
            default: "percentage",
        },
        globalCommissionValue: {
            type: Number,
            default: 0,
        },
        globalHandlingFeeType: {
            type: String,
            enum: ["none", "fixed", "percentage"],
            default: "none",
        },
        globalHandlingFeeValue: {
            type: Number,
            default: 0,
        },
        globalPlatformFeeType: {
            type: String,
            enum: ["none", "fixed", "percentage"],
            default: "none",
        },
        globalPlatformFeeValue: {
            type: Number,
            default: 0,
        },
        lowStockAlertsEnabled: {
            type: Boolean,
            default: true,
        },
        productApproval: {
            sellerCreateRequiresApproval: {
                type: Boolean,
                default: false,
            },
            sellerEditRequiresApproval: {
                type: Boolean,
                default: false,
            },
        },
        paperBagPricing: {
            small: { type: Number, default: 0 },
            medium: { type: Number, default: 0 },
            large: { type: Number, default: 0 },
            xl: { type: Number, default: 0 }
        },
        basketPricing: {
            small: { type: Number, default: 0 },
            medium: { type: Number, default: 0 },
            large: { type: Number, default: 0 }
        },

        // Feature toggles: basket, paper bag & order image upload flows
        basketFlowEnabled: {
            type: Boolean,
            default: true,
        },
        paperBagFlowEnabled: {
            type: Boolean,
            default: true,
        },
        orderImageUploadEnabled: {
            type: Boolean,
            default: true,
        },

        /**
         * Best Offers & Discount Guardrails.
         * - minPlatformMargin: minimum platform earning (₹) preserved after platform-funded discounts
         * - minSellerPayoutPct: minimum seller payout (% of subtotal) preserved after seller-funded discounts
         * - allowCouponStacking: whether admin coupons stack after seller offers
         * - commissionBase: "discounted" (recommended) or "original"
         */
        offerGuardrails: {
            minPlatformMargin: { type: Number, default: 5, min: 0 },
            minSellerPayoutPct: { type: Number, default: 60, min: 0, max: 100 },
            allowCouponStacking: { type: Boolean, default: true },
            commissionBase: {
                type: String,
                enum: ["discounted", "original"],
                default: "discounted",
            },
        },

        /**
         * GST Tax Configuration — CA/admin configurable.
         * NOT hardcoded. CA sets SAC codes, rates and ECO mechanism here.
         * This config drives all GST report generation.
         */
        gstConfig: {
            // --- Zoogno's own GST registrations ---
            // Main GSTIN for B2B invoicing & regular GST compliance
            zoognoGstin: { type: String, trim: true },
            zoognoLegalName: { type: String, trim: true, default: "Zoogno" },
            zoognoStateCode: { type: String, trim: true }, // e.g. "21" for Odisha
            zoognoState: { type: String, trim: true },

            // Separate TCS registration (Section 52) — MAY differ from main GSTIN
            tcsGstin: { type: String, trim: true },
            tcsStateName: { type: String, trim: true },

            // --- Default ECO tax mechanism for marketplace sellers ---
            // SECTION_52_TCS = seller raises invoice, Zoogno collects TCS
            // SECTION_9_5    = Zoogno is deemed supplier (specific notified categories only)
            // NORMAL_SUPPLY  = No TCS, seller handles own GST
            defaultEcoTaxMechanism: {
                type: String,
                enum: ["SECTION_52_TCS", "SECTION_9_5", "NORMAL_SUPPLY", "NOT_APPLICABLE"],
                default: "SECTION_52_TCS",
            },

            // --- TCS (Section 52) rate ---
            tcsRate: { type: Number, default: 0.5, min: 0, max: 100 }, // capped at the statutory 0.5%

            // --- Platform Fee service config ---
            platformFeeSac: { type: String, trim: true, default: "998599" },
            platformFeeGstRate: { type: Number, default: 18, min: 0, max: 28 },
            platformFeeDescription: { type: String, trim: true, default: "Online Marketplace Services" },

            // --- Delivery Fee service config ---
            deliveryFeeSac: { type: String, trim: true, default: "996813" },
            deliveryFeeGstRate: { type: Number, default: 18, min: 0, max: 28 },
            deliveryFeeDescription: { type: String, trim: true, default: "Local Delivery of Goods" },

            // --- Handling Fee service config ---
            handlingFeeSac: { type: String, trim: true, default: "996711" },
            handlingFeeGstRate: { type: Number, default: 18, min: 0, max: 28 },
            handlingFeeDescription: { type: String, trim: true, default: "Packaging and Handling Charges" },

            // --- Commission service config (Zoogno charges seller) ---
            commissionSac: { type: String, trim: true, default: "998599" },
            commissionGstRate: { type: Number, default: 18, min: 0, max: 28 },
            commissionDescription: { type: String, trim: true, default: "Marketplace Commission" },

            // --- GST added on top at checkout (utils/gstOnTop.js) ---
            // Off by default. When on, restaurant food gets restaurantGstRate (Section 9(5),
            // paid by Zoogno) and every Zoogno fee gets its fee GST rate ADDED to the bill.
            // Orders priced before keep GST-inclusive pricing.
            gstOnTopEnabled: { type: Boolean, default: false },
            gstOnTopFrom: { type: Date, default: null }, // optional cut-over; null = immediately
            restaurantGstRate: { type: Number, default: 5, min: 0, max: 28 },
            restaurantSac: { type: String, trim: true, default: "996331" },

            // --- Financial Year ---
            fyStartMonth: { type: Number, default: 4, min: 1, max: 12 }, // April = 4

            // --- E-Invoice threshold (in Rs) ---
            eInvoiceThreshold: { type: Number, default: 50000000 }, // 5 Cr default
        },
    },
    {
        timestamps: true,
    }
);

settingSchema.pre("save", function syncFinanceAliases(next) {
    if (!this.pricingMode && this.deliveryPricingMode) {
        this.pricingMode = this.deliveryPricingMode;
    }
    if (!this.deliveryPricingMode && this.pricingMode) {
        this.deliveryPricingMode = this.pricingMode;
    }

    if (this.baseDeliveryCharge == null) {
        this.baseDeliveryCharge = this.customerBaseDeliveryFee ?? 30;
    }
    if (this.customerBaseDeliveryFee == null) {
        this.customerBaseDeliveryFee = this.baseDeliveryCharge ?? 30;
    }

    // Removed legacy aliases for riderBasePayout and deliveryPartnerRatePerKm

    if (this.fixedDeliveryFee == null) {
        this.fixedDeliveryFee = this.baseDeliveryCharge ?? this.customerBaseDeliveryFee ?? 30;
    }

    next();
});

export default mongoose.model("Setting", settingSchema);

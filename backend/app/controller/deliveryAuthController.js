import Delivery from "../models/delivery.js";
import jwt from "jsonwebtoken";
import handleResponse from "../utils/helper.js";
import { sendSmsIndiaHubOtp } from "../services/smsIndiaHubService.js";
import { generateOTP, useRealSMS } from "../utils/otp.js";
import { isTestLoginOtpPhone, TEST_LOGIN_OTP } from "../utils/testLoginOtp.js";
import { uploadToCloudinary } from "../services/mediaService.js";
import DriverStatus from "../models/driverStatus.js";
import { getFirebaseAdminApp } from "../config/firebaseAdmin.js";
import admin from "firebase-admin";
import PushToken from "../modules/notifications/token.model.js";
import { offerOpenBroadcastsToDeliveryPartner } from "../services/deliveryBroadcastCatchUp.js";

/** A GPS fix newer than this is trusted for matching straight away when a rider goes online. */
const FRESH_LOCATION_MAX_AGE_MS = 2 * 60 * 1000;

// Firebase tokens carry the phone in E.164 (e.g. +916268423925).
// Delivery records store the bare 10-digit number, so derive both.
const phoneFromFirebaseToken = (decoded) => {
    const e164 = decoded?.phone_number || "";
    const phone10 = e164.replace(/\D/g, "").slice(-10);
    return { e164, phone10 };
};

const generateToken = (delivery) =>
    jwt.sign(
        { id: delivery._id, role: "delivery" },
        process.env.JWT_SECRET,
        { expiresIn: process.env.JWT_EXPIRES_IN || "7d" }
    );

const generateRefreshToken = (delivery) =>
    jwt.sign(
        { id: delivery._id, role: "delivery" },
        process.env.JWT_SECRET,
        { expiresIn: process.env.JWT_REFRESH_EXPIRES_IN || "30d" }
    );

/* ===============================
   SIGNUP – Send OTP
================================ */
export const signupDelivery = async (req, res) => {
    try {
        const {
            name, phone, vehicleType,
            email, address, vehicleNumber,
            drivingLicenseNumber,
            accountHolder, accountNumber, ifsc
        } = req.body;

        if (!name || !phone) {
            return handleResponse(res, 400, "Name and phone are required");
        }

        let delivery = await Delivery.findOne({ phone });

        if (delivery && delivery.isVerified) {
            return handleResponse(res, 400, "Delivery partner already exists");
        }

        const otp = generateOTP();

        let aadharUrl = delivery?.documents?.aadhar || "";
        let panUrl = delivery?.documents?.pan || "";
        let dlUrl = delivery?.documents?.drivingLicense || "";
        let profileImageUrl = delivery?.profileImage || "";

        // Handle File Uploads via Multer
        if (req.files && Array.isArray(req.files)) {
            for (const file of req.files) {
                if (file.fieldname === "profileImage") {
                    profileImageUrl = await uploadToCloudinary(file.buffer, "delivery/profiles", {
                        mimeType: file.mimetype,
                        resourceType: "image",
                    });
                } else if (file.fieldname === "aadhar") {
                    aadharUrl = await uploadToCloudinary(file.buffer, "delivery/documents", {
                        mimeType: file.mimetype,
                        resourceType: "image",
                    });
                } else if (file.fieldname === "pan") {
                    panUrl = await uploadToCloudinary(file.buffer, "delivery/documents", {
                        mimeType: file.mimetype,
                        resourceType: "image",
                    });
                } else if (file.fieldname === "dl") {
                    dlUrl = await uploadToCloudinary(file.buffer, "delivery/documents", {
                        mimeType: file.mimetype,
                        resourceType: "image",
                    });
                }
            }
        }

        const normalizedAadhar = String(req.body?.aadharUrl || req.body?.aadhar || "").trim();
        const normalizedPan = String(req.body?.panUrl || req.body?.pan || "").trim();
        const normalizedDl = String(
            req.body?.drivingLicenseUrl || req.body?.dlUrl || req.body?.dl || "",
        ).trim();
        const normalizedProfileImage = String(req.body?.profileImageUrl || req.body?.profileImage || "").trim();

        if (/^https?:\/\//i.test(normalizedAadhar)) aadharUrl = normalizedAadhar;
        if (/^https?:\/\//i.test(normalizedPan)) panUrl = normalizedPan;
        if (/^https?:\/\//i.test(normalizedDl)) dlUrl = normalizedDl;
        if (/^https?:\/\//i.test(normalizedProfileImage)) profileImageUrl = normalizedProfileImage;

        const deliveryData = {
            name,
            phone,
            vehicleType,
            email,
            address,
            vehicleNumber,
            drivingLicenseNumber,
            accountHolder,
            accountNumber,
            ifsc,
            profileImage: profileImageUrl,
            documents: {
                aadhar: aadharUrl,
                pan: panUrl,
                drivingLicense: dlUrl,
            },
            otp,
            otpExpiry: Date.now() + 5 * 60 * 1000,
        };

        if (!delivery) {
            delivery = await Delivery.create(deliveryData);
        } else {
            Object.assign(delivery, deliveryData);
            await delivery.save();
        }

        if (useRealSMS()) {
            await sendSmsIndiaHubOtp({ phone, otp });
        }

        return handleResponse(res, 200, "OTP sent successfully");
    } catch (error) {
        return handleResponse(res, 500, error.message);
    }
};

/* ===============================
   LOGIN – Send OTP
================================ */
export const loginDelivery = async (req, res) => {
    try {
        const { phone } = req.body;

        if (!phone) {
            return handleResponse(res, 400, "Phone number is required");
        }

        const delivery = await Delivery.findOne({ phone });

        if (!delivery || !delivery.isVerified) {
            return handleResponse(res, 404, "Delivery partner not found");
        }

        let otp = generateOTP();
        const isTestLogin = isTestLoginOtpPhone(phone);
        if (isTestLogin) otp = TEST_LOGIN_OTP;

        delivery.otp = otp;
        delivery.otpExpiry = Date.now() + 5 * 60 * 1000;
        await delivery.save();

        if (useRealSMS() && !isTestLogin) {
            await sendSmsIndiaHubOtp({ phone, otp });
        }

        return handleResponse(res, 200, "OTP sent successfully");
    } catch (error) {
        return handleResponse(res, 500, error.message);
    }
};

/* ===============================
   VERIFY OTP
================================ */
export const verifyDeliveryOTP = async (req, res) => {
    try {
        const { phone, otp } = req.body;

        if (!phone || !otp) {
            return handleResponse(res, 400, "Phone and OTP are required");
        }

        const delivery = await Delivery.findOne({
            phone,
            otp,
            otpExpiry: { $gt: Date.now() },
        });

        if (!delivery) {
            return handleResponse(res, 400, "Invalid or expired OTP");
        }

        delivery.isVerified = true;
        // isOnline is now strictly managed by Slot Cron Jobs
        delivery.otp = undefined;
        delivery.otpExpiry = undefined;
        delivery.lastLogin = new Date();

        await delivery.save();

        const token = generateToken(delivery);
        const refreshToken = generateRefreshToken(delivery);
        delivery.refreshToken = refreshToken;
        await delivery.save();

        return handleResponse(res, 200, "Login successful", {
            token,
            refreshToken,
            delivery,
        });
    } catch (error) {
        return handleResponse(res, 500, error.message);
    }
};

/* ===============================
   FIREBASE LOGIN
   OTP is verified client-side by Firebase; we only verify the ID token.
================================ */
export const firebaseLoginDelivery = async (req, res) => {
    try {
        const { token } = req.body;
        if (!token) {
            return handleResponse(res, 400, "Firebase ID token is required");
        }

        const app = getFirebaseAdminApp();
        if (!app) {
            return handleResponse(res, 500, "Firebase Admin is not configured on the server");
        }

        const decoded = await admin.auth(app).verifyIdToken(token);
        const { e164, phone10 } = phoneFromFirebaseToken(decoded);
        if (!phone10) {
            return handleResponse(res, 400, "Phone number is missing in the Firebase token");
        }

        const delivery = await Delivery.findOne({ phone: { $in: [phone10, e164] } });
        if (!delivery) {
            return handleResponse(res, 404, "Delivery partner not found. Please sign up first.");
        }

        delivery.isVerified = true;
        delivery.otp = undefined;
        delivery.otpExpiry = undefined;
        delivery.lastLogin = new Date();
        await delivery.save();

        const jwtToken = generateToken(delivery);
        const refreshToken = generateRefreshToken(delivery);
        delivery.refreshToken = refreshToken;
        await delivery.save();

        return handleResponse(res, 200, "Login successful", { token: jwtToken, refreshToken, delivery });
    } catch (error) {
        return handleResponse(res, error.statusCode || 500, error.message);
    }
};

/* ===============================
   FIREBASE SIGNUP
   Phone already verified by Firebase; persist registration + documents.
================================ */
export const firebaseSignupDelivery = async (req, res) => {
    try {
        const { token } = req.body;
        if (!token) {
            return handleResponse(res, 400, "Firebase ID token is required");
        }

        const app = getFirebaseAdminApp();
        if (!app) {
            return handleResponse(res, 500, "Firebase Admin is not configured on the server");
        }

        const decoded = await admin.auth(app).verifyIdToken(token);
        const { phone10 } = phoneFromFirebaseToken(decoded);
        if (!phone10) {
            return handleResponse(res, 400, "Phone number is missing in the Firebase token");
        }

        const {
            name, vehicleType, email, address, vehicleNumber,
            drivingLicenseNumber, accountHolder, accountNumber, ifsc,
        } = req.body;

        if (!name) {
            return handleResponse(res, 400, "Name is required");
        }

        let delivery = await Delivery.findOne({ phone: phone10 });
        if (delivery && delivery.isVerified) {
            return handleResponse(res, 400, "Delivery partner already exists. Please login.");
        }

        let aadharUrl = delivery?.documents?.aadhar || "";
        let panUrl = delivery?.documents?.pan || "";
        let dlUrl = delivery?.documents?.drivingLicense || "";
        let profileImageUrl = delivery?.profileImage || "";

        if (req.files && Array.isArray(req.files)) {
            for (const file of req.files) {
                if (file.fieldname === "profileImage") {
                    profileImageUrl = await uploadToCloudinary(file.buffer, "delivery/profiles", {
                        mimeType: file.mimetype,
                        resourceType: "image",
                    });
                } else if (file.fieldname === "aadhar") {
                    aadharUrl = await uploadToCloudinary(file.buffer, "delivery/documents", {
                        mimeType: file.mimetype,
                        resourceType: "image",
                    });
                } else if (file.fieldname === "pan") {
                    panUrl = await uploadToCloudinary(file.buffer, "delivery/documents", {
                        mimeType: file.mimetype,
                        resourceType: "image",
                    });
                } else if (file.fieldname === "dl") {
                    dlUrl = await uploadToCloudinary(file.buffer, "delivery/documents", {
                        mimeType: file.mimetype,
                        resourceType: "image",
                    });
                }
            }
        }

        const deliveryData = {
            name,
            phone: phone10,
            vehicleType,
            email,
            address,
            vehicleNumber,
            drivingLicenseNumber,
            accountHolder,
            accountNumber,
            ifsc,
            profileImage: profileImageUrl,
            documents: {
                aadhar: aadharUrl,
                pan: panUrl,
                drivingLicense: dlUrl,
            },
            isVerified: true,
            otp: undefined,
            otpExpiry: undefined,
            lastLogin: new Date(),
        };

        if (!delivery) {
            delivery = await Delivery.create(deliveryData);
        } else {
            Object.assign(delivery, deliveryData);
            await delivery.save();
        }

        const jwtToken = generateToken(delivery);
        const refreshToken = generateRefreshToken(delivery);
        delivery.refreshToken = refreshToken;
        await delivery.save();

        return handleResponse(res, 200, "Registration successful", { token: jwtToken, refreshToken, delivery });
    } catch (error) {
        return handleResponse(res, error.statusCode || 500, error.message);
    }
};

/* ===============================
   GET PROFILE
================================ */
export const getDeliveryProfile = async (req, res) => {
    try {
        const delivery = await Delivery.findById(req.user.id);
        if (!delivery) {
            return handleResponse(res, 404, "Delivery partner not found");
        }

        // Sync Delivery's isOnline flag with DriverStatus to enforce slot management strictly
        // Temporarily commented out to allow manual toggling of isOnline during testing
        /*
        const status = await DriverStatus.findOne({ deliveryId: delivery._id });
        const actualOnlineStatus = status ? status.isOnline : false;

        if (delivery.isOnline !== actualOnlineStatus) {
            delivery.isOnline = actualOnlineStatus;
            await delivery.save();
        }
        */

        return handleResponse(res, 200, "Profile fetched successfully", delivery);
    } catch (error) {
        return handleResponse(res, 500, error.message);
    }
};

/* ===============================
   UPDATE PROFILE
================================ */
export const updateDeliveryProfile = async (req, res) => {
    try {
        const {
            name,
            vehicleType,
            vehicleNumber,
            drivingLicenseNumber,
            currentArea,
            isOnline,
            emergencyContacts,
            privacySettings,
            accountHolder,
            accountNumber,
            ifsc,
            upiId,
            address,
            city,
            state,
            pincode
        } = req.body;

        const delivery = await Delivery.findById(req.user.id);
        if (!delivery) {
            return handleResponse(res, 404, "Delivery partner not found");
        }

        if (name) delivery.name = name;
        if (vehicleType) delivery.vehicleType = vehicleType;
        if (vehicleNumber) delivery.vehicleNumber = vehicleNumber;
        if (drivingLicenseNumber) delivery.drivingLicenseNumber = drivingLicenseNumber;
        if (currentArea) delivery.currentArea = currentArea;
        if (accountHolder) delivery.accountHolder = accountHolder;
        if (accountNumber) delivery.accountNumber = accountNumber;
        if (ifsc) delivery.ifsc = ifsc;
        if (upiId) delivery.upiId = upiId;
        if (address) delivery.address = address;
        if (city) delivery.city = city;
        if (state) delivery.state = state;
        if (pincode) delivery.pincode = pincode;
        
        if (emergencyContacts) {
            try {
                // emergencyContacts might come as stringified JSON if FormData is used
                delivery.emergencyContacts = typeof emergencyContacts === 'string' ? JSON.parse(emergencyContacts) : emergencyContacts;
            } catch (e) {
                console.error("Error parsing emergencyContacts", e);
            }
        }
        
        if (privacySettings) {
            try {
                const parsedPrivacy = typeof privacySettings === 'string' ? JSON.parse(privacySettings) : privacySettings;
                if (!delivery.privacySettings) delivery.privacySettings = {};
                if (typeof parsedPrivacy.shareLiveLocation !== 'undefined') {
                    delivery.privacySettings.shareLiveLocation = parsedPrivacy.shareLiveLocation;
                }
                if (typeof parsedPrivacy.profileVisibility !== 'undefined') {
                    delivery.privacySettings.profileVisibility = parsedPrivacy.profileVisibility;
                }
            } catch (e) {
                console.error("Error parsing privacySettings", e);
            }
        }

        // A rider who comes online mid-search must be offered the broadcasts that are already
        // open - otherwise they only ever hear about an order on the next re-broadcast wave.
        // Their stored location is from their LAST session, so unless it is fresh we wait for the
        // first location post (updateDeliveryLocation consumes this flag) before matching.
        let offerOpenBroadcastsNow = false;
        if (typeof isOnline !== 'undefined') {
            delivery.isOnline = isOnline === 'true' || isOnline === true;
            if (delivery.isOnline) {
                const lastFixAgeMs = delivery.lastLocationAt
                    ? Date.now() - new Date(delivery.lastLocationAt).getTime()
                    : Infinity;
                offerOpenBroadcastsNow = lastFixAgeMs <= FRESH_LOCATION_MAX_AGE_MS;
                delivery.broadcastCatchUpPending = !offerOpenBroadcastsNow;
            } else {
                delivery.broadcastCatchUpPending = false;
            }
        }

        // Initialize documents object if it doesn't exist
        if (!delivery.documents) {
            delivery.documents = {};
        }

        // Handle File Uploads via Multer
        if (req.files && Array.isArray(req.files)) {
            for (const file of req.files) {
                if (file.fieldname === "profileImage") {
                    delivery.profileImage = await uploadToCloudinary(file.buffer, "delivery/profiles", {
                        mimeType: file.mimetype,
                        resourceType: "image",
                    });
                } else if (file.fieldname === "aadhar") {
                    delivery.documents.aadhar = await uploadToCloudinary(file.buffer, "delivery/documents", {
                        mimeType: file.mimetype,
                        resourceType: "image",
                    });
                } else if (file.fieldname === "pan") {
                    delivery.documents.pan = await uploadToCloudinary(file.buffer, "delivery/documents", {
                        mimeType: file.mimetype,
                        resourceType: "image",
                    });
                } else if (file.fieldname === "drivingLicense") {
                    delivery.documents.drivingLicense = await uploadToCloudinary(file.buffer, "delivery/documents", {
                        mimeType: file.mimetype,
                        resourceType: "image",
                    });
                }
            }
        }

        delivery.markModified("documents");
        await delivery.save();

        if (offerOpenBroadcastsNow) {
            // Fire-and-forget: never delay or fail the profile update.
            offerOpenBroadcastsToDeliveryPartner(delivery._id).catch((err) => {
                console.error("[deliveryAuth] broadcast catch-up on going online failed:", err.message);
            });
        }

        return handleResponse(res, 200, "Profile updated successfully", delivery);
    } catch (error) {
        return handleResponse(res, 500, error.message);
    }
};

/* ===============================
   REFRESH TOKEN
================================ */
export const refreshDeliveryToken = async (req, res) => {
    try {
        const { refreshToken } = req.body;
        if (!refreshToken) {
            return handleResponse(res, 401, "Refresh token is required");
        }

        const decoded = jwt.verify(refreshToken, process.env.JWT_SECRET);
        const delivery = await Delivery.findById(decoded.id).select("+refreshToken");

        if (!delivery) {
            return handleResponse(res, 401, "Invalid refresh token");
        }

        const newAccessToken = jwt.sign(
            { id: delivery._id, role: "delivery" },
            process.env.JWT_SECRET,
            { expiresIn: process.env.JWT_EXPIRES_IN || "7d" }
        );
        // Do not rotate the refresh token to prevent multi-tab race conditions and multi-device logouts

        return handleResponse(res, 200, "Token refreshed successfully", {
            token: newAccessToken,
            refreshToken: refreshToken,
        });
    } catch (error) {
        return handleResponse(res, 401, "Refresh token expired or invalid");
    }
};

export const logoutDelivery = async (req, res) => {
    try {
        const userId = req.user.id;
        const { fcmToken } = req.body;

        if (fcmToken) {
            await PushToken.deleteOne({ userId, token: fcmToken });
        }

        return handleResponse(res, 200, "Logged out successfully");
    } catch (error) {
        return handleResponse(res, 500, error.message);
    }
};

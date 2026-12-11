import React, { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@core/context/AuthContext";
import { useSettings } from "@core/context/SettingsContext";
import { UserRole } from "@core/constants/roles";
import {
  Mail,
  Lock,
  User,
  Phone,
  ArrowRight,
  Store,
  ShoppingBag,
  TrendingUp,
  Rocket,
  Globe,
  MapPin,
  LayoutList,
  FileText,
  Upload,
  CheckCircle,
  Navigation,
  Loader2,
  Eye,
  EyeOff,
  AlertTriangle,
  ShieldCheck,
} from "lucide-react";
import { toast } from "sonner";
import Lottie from "lottie-react";
import sellerAnimation from "../../../assets/INSTANT_6.json";
import { sellerApi } from "../services/sellerApi";
import MapPicker from "../../../shared/components/MapPicker";
import { mapPickerGeocodeFn } from "@/core/services/mapsApi";
import {
  findZoneContainingPoint,
  isPointInAnyZone,
} from "@shared/components/map/SellerLocationMap";
import { auth, signInWithPhoneNumber } from "../../../firebase/firebase";
import { firebaseErrorMessage, getRecaptchaVerifier, resetRecaptcha } from "../../../firebase/otpHelpers";
import DynamicPageModal from "../components/DynamicPageModal";

const createInitialVerificationState = () => ({
  status: "idle",
  otp: "",
  token: "",
  isOtpVisible: false,
  isSending: false,
  isVerifying: false,
  verifiedValue: "",
  confirmationResult: null,
});

const REQUIRED_DOCUMENT_CONFIG = [
  { id: "tradeLicense", label: "Trade License" },
  { id: "gstCertificate", label: "GST Certificate" },
  { id: "idProof", label: "ID Proof" },
  { id: "sellerImage", label: "Seller Photo" },
];

function defaultSignupFormData() {
  return {
    email: "",
    password: "",
    name: "",
    shopName: "",
    phone: "",
    locality: "",
    pincode: "",
    city: "",
    state: "",
    category: "",
    description: "",
    lat: null,
    lng: null,
    radius: 5,
    address: "",
    panNumber: "",
    cinNumber: "",
    tradeLicenseNumber: "",
    gstin: "",
    businessType: "GOODS", // "GOODS" or "RESTAURANT" (cooked food, GST paid by Zoogno under 9(5))
    fssaiNumber: "",
    bagOption: "", // "purchase", "query", or "none"
    zone: "",
  };
}

// Keeps an in-progress seller registration safe across an accidental refresh, dropped
// network, or closed tab — restored the next time this page is opened.
const SIGNUP_DRAFT_STORAGE_KEY = "zoogno_seller_signup_draft_v1";

function loadSignupDraft() {
  try {
    const raw = localStorage.getItem(SIGNUP_DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const draft = JSON.parse(raw);
    return draft && typeof draft === "object" ? draft : null;
  } catch {
    // Corrupted entry — drop it rather than let it break the form.
    try { localStorage.removeItem(SIGNUP_DRAFT_STORAGE_KEY); } catch { /* ignore */ }
    return null;
  }
}

function saveSignupDraft({ formData, signupStep, hasGst, documents }) {
  try {
    // Never persist the password. Never persist the actual KYC document files/images
    // (ID proof, GST certificate, trade license, seller photo) either — only their file
    // names, as a reminder of what to re-attach; the documents themselves always have
    // to be re-selected after a restore.
    const safeFormData = { ...formData };
    delete safeFormData.password;
    const documentNames = {};
    Object.entries(documents || {}).forEach(([key, file]) => {
      if (file) documentNames[key] = file.name;
    });
    localStorage.setItem(
      SIGNUP_DRAFT_STORAGE_KEY,
      JSON.stringify({ formData: safeFormData, signupStep, hasGst, documentNames }),
    );
  } catch {
    // Persistence is a convenience, not a requirement — give up silently.
  }
}

function clearSignupDraft() {
  try {
    localStorage.removeItem(SIGNUP_DRAFT_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

function buildInitialSignupState() {
  const draft = loadSignupDraft();
  if (!draft || !draft.formData) {
    return { restored: false, formData: {}, signupStep: 1, hasGst: true, documentNames: {} };
  }

  const rawStep = Number(draft.signupStep) > 0 ? Number(draft.signupStep) : 1;
  // Phone/email verification tokens are never persisted (they're short-lived and
  // tied to a live OTP session, not something a reload can safely carry over), so any
  // restored progress past step 2 is capped back to step 2 — the seller re-verifies
  // their phone (then email) in a couple of taps, but every field they already typed
  // on later steps is still exactly as they left it.
  const signupStep = Math.min(rawStep, 2);

  return {
    restored: true,
    formData: draft.formData,
    signupStep,
    hasGst: draft.hasGst !== false,
    documentNames: draft.documentNames || {},
  };
}

const Auth = () => {
  const [initialSignupDraft] = useState(() => buildInitialSignupState());
  const [draftRestored, setDraftRestored] = useState(initialSignupDraft.restored);
  const [documentNames, setDocumentNames] = useState(initialSignupDraft.documentNames);

  const [isLogin, setIsLogin] = useState(!initialSignupDraft.restored);
  const [isLoading, setIsLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [signupStep, setSignupStep] = useState(initialSignupDraft.signupStep);
  const [isForgotPassword, setIsForgotPassword] = useState(false);
  const [forgotStep, setForgotStep] = useState(1);
  const [isMapOpen, setIsMapOpen] = useState(false);
  const [hasGst, setHasGst] = useState(initialSignupDraft.hasGst);
  const { login } = useAuth();
  const { settings } = useSettings();
  const otpProvider = settings?.otpProvider || "smsIndiaHub";

  const [pageModalOpen, setPageModalOpen] = useState(false);
  const [pageModalSlug, setPageModalSlug] = useState("");
  const [pageModalTitle, setPageModalTitle] = useState("");

  const openPageModal = (slug, title) => {
    setPageModalSlug(slug);
    setPageModalTitle(title);
    setPageModalOpen(true);
  };
  const navigate = useNavigate();
  const appName = settings?.appName || "App";
  const logoUrl = settings?.logoUrl || "";
  const [verifications, setVerifications] = useState({
    email: createInitialVerificationState(),
    phone: createInitialVerificationState(),
  });

  const [formData, setFormData] = useState(() => ({
    ...defaultSignupFormData(),
    ...initialSignupDraft.formData,
  }));
  const [zones, setZones] = useState([]);

  const handleLocationSelect = (location) => {
    const containingZone = findZoneContainingPoint(
      location.lat,
      location.lng,
      zones,
    );
    setFormData((prev) => ({
      ...prev,
      lat: location.lat,
      lng: location.lng,
      radius: location.radius,
      address: location.address,
      locality: location.locality || prev.locality,
      pincode: location.pincode || prev.pincode,
      city: location.city || prev.city,
      state: location.state || prev.state,
      zone: location.zone || containingZone?._id || prev.zone,
    }));
  };

  const [documents, setDocuments] = useState({
    tradeLicense: null,
    gstCertificate: null,
    idProof: null,
    sellerImage: null,
  });

  const getMissingRequiredDocuments = () =>
    REQUIRED_DOCUMENT_CONFIG.filter((doc) => {
      if (!hasGst && doc.id === "gstCertificate") return false;
      return !documents[doc.id];
    });

  const updateVerificationState = (field, updates) => {
    setVerifications((prev) => ({
      ...prev,
      [field]: {
        ...prev[field],
        ...updates,
      },
    }));
  };

  const resetVerificationState = (field) => {
    setVerifications((prev) => ({
      ...prev,
      [field]: createInitialVerificationState(),
    }));
  };

  const getVerificationPayload = (field) => {
    const channel = field === "email" ? "email" : "phone";
    return channel === "email"
      ? { channel, email: formData.email }
      : { channel, phone: formData.phone };
  };

  const handleChange = (e) => {
    const { name, value } = e.target;
    if (name === "name") {
      // Owner name: only alphabets and spaces
      const cleaned = value.replace(/[^a-zA-Z\s]/g, "");
      setFormData({ ...formData, [name]: cleaned });
    } else if (name === "email") {
      // Business email: trim leading spaces, disallow spaces inside
      const cleaned = value.replace(/\s+/g, "").toLowerCase();
      if (cleaned !== formData.email) {
        resetVerificationState("email");
      }
      setFormData({ ...formData, [name]: cleaned });
    } else if (name === "phone") {
      // Contact number: only digits, max 10 characters
      let digitsOnly = value.replace(/[^0-9]/g, "").slice(0, 10);
      
      // Reject if the first digit is not 6, 7, 8, or 9
      if (digitsOnly.length > 0 && !/^[6-9]/.test(digitsOnly)) {
        toast.error("Mobile number must start with 6, 7, 8, or 9");
        digitsOnly = "";
      }
      
      if (digitsOnly !== formData.phone) {
        resetVerificationState("phone");
      }
      setFormData({ ...formData, [name]: digitsOnly });
    } else if (name === "city" || name === "state") {
      // City & State: only alphabets and spaces
      const cleaned = value.replace(/[^a-zA-Z\s]/g, "");
      setFormData({ ...formData, [name]: cleaned });
    } else if (name === "pincode") {
      const digitsOnly = value.replace(/[^0-9]/g, "").slice(0, 6);
      setFormData({ ...formData, [name]: digitsOnly });
    } else if (name === "password") {
      // Password: allow any characters, min length 6
      setFormData({ ...formData, [name]: value });
    } else if (["panNumber", "cinNumber", "tradeLicenseNumber", "gstin"].includes(name)) {
      setFormData({ ...formData, [name]: value.toUpperCase() });
    } else {
      setFormData({ ...formData, [name]: value });
    }
  };

  const handleDocumentChange = (e, docName) => {
    setDocuments({ ...documents, [docName]: e.target.files[0] });
  };

  const handleCameraClick = async (e, docName) => {
    if (window.flutter_inappwebview && window.flutter_inappwebview.callHandler) {
      e.preventDefault();
      try {
        const result = await window.flutter_inappwebview.callHandler('openCamera');
        if (result && result.success) {
          const res = await fetch(`data:${result.mimeType};base64,${result.base64}`);
          const blob = await res.blob();
          const file = new File([blob], result.fileName || 'camera_image.jpg', { type: result.mimeType });
          
          setDocuments(prev => ({ ...prev, [docName]: file }));
        }
      } catch (error) {
        console.error("Flutter bridge error:", error);
      }
    }
  };

  const handleSendVerificationOtp = async (field) => {
    const currentValue = formData[field];
    const isEmailField = field === "email";

    if (
      (isEmailField &&
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(currentValue || "")) ||
      (!isEmailField && !/^[6-9]\d{9}$/.test(currentValue || ""))
    ) {
      toast.error(
        isEmailField
          ? "Invalid email"
          : "Enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9 before requesting OTP.",
      );
      return;
    }

    updateVerificationState(field, {
      isSending: true,
      isOtpVisible: true,
      otp: "",
      token: "",
      status: "sending",
    });

    try {
      if (field === "phone") {
        if (otpProvider === "firebase") {
          if (!import.meta.env.VITE_FIREBASE_API_KEY || !import.meta.env.VITE_FIREBASE_PROJECT_ID) {
            throw new Error("Firebase is not configured. Add VITE_FIREBASE_* to the frontend env and restart the dev server.");
          }
          // Fresh verifier + explicit render() — same pattern as delivery auth.
          resetRecaptcha();
          const recaptchaVerifier = getRecaptchaVerifier();
          await recaptchaVerifier.render();
          const phoneNumber = "+91" + currentValue;
          const confirmationResult = await signInWithPhoneNumber(auth, phoneNumber, recaptchaVerifier);
          updateVerificationState(field, {
            isSending: false,
            isOtpVisible: true,
            status: "otp-sent",
            confirmationResult: confirmationResult,
          });
          toast.success("Verification OTP sent to your phone via Firebase.");
        } else {
          await sellerApi.sendVerificationOtp(getVerificationPayload(field));
          updateVerificationState(field, {
            isSending: false,
            isOtpVisible: true,
            status: "otp-sent",
          });
          toast.success("Verification OTP sent to your phone via SMS.");
        }
      } else {
        await sellerApi.sendVerificationOtp(getVerificationPayload(field));
        updateVerificationState(field, {
          isSending: false,
          isOtpVisible: true,
          status: "otp-sent",
        });
        toast.success("Verification OTP sent to your email.");
      }
    } catch (error) {
      // No code was sent, so hide the code box - except on "wait before resending" (429),
      // where the earlier code is still good.
      updateVerificationState(field, {
        isSending: false,
        status: "idle",
        isOtpVisible: error?.response?.status === 429,
      });
      console.error("[OTP] code:", error?.code, "| message:", error?.message, error);
      if (field === "phone" && otpProvider === "firebase") resetRecaptcha();
      toast.error(
        field === "phone" && otpProvider === "firebase"
          ? firebaseErrorMessage(error)
          : (error.response?.data?.message || error.message || "Failed to send OTP"),
      );
    }
  };

  const handleVerifyOtp = async (field) => {
    const verificationState = verifications[field];
    const expectedPhoneLength = otpProvider === "firebase" ? 6 : 4;
    
    // Email uses 4 digit, Phone uses 6 digit (firebase) or 4 digit (smsIndiaHub)
    if (field === "email" && !/^\d{4}$/.test(verificationState.otp || "")) {
      toast.error("Enter a valid 4-digit OTP.");
      return;
    }
    if (field === "phone" && !new RegExp(`^\\d{${expectedPhoneLength}}$`).test(verificationState.otp || "")) {
      toast.error(`Enter a valid ${expectedPhoneLength}-digit OTP.`);
      return;
    }

    updateVerificationState(field, {
      isVerifying: true,
    });

    try {
      if (field === "phone" && otpProvider === "firebase") {
        const result = await verificationState.confirmationResult.confirm(verificationState.otp);
        const token = await result.user.getIdToken();
        resetRecaptcha();
        updateVerificationState(field, {
          isVerifying: false,
          isOtpVisible: false,
          status: "verified",
          otp: "",
          token: token,
          verifiedValue: formData[field],
        });
        toast.success("Phone number verified successfully via Firebase.");
      } else {
        const response = await sellerApi.verifyVerificationOtp({
          ...getVerificationPayload(field),
          otp: verificationState.otp,
        });
        const verificationToken = response.data?.result?.verificationToken || "";

        updateVerificationState(field, {
          isVerifying: false,
          isOtpVisible: false,
          status: "verified",
          otp: "",
          token: verificationToken,
          verifiedValue: formData[field],
        });
        toast.success(field === "phone" ? "Phone number verified successfully." : "Email verified successfully.");
      }
    } catch (error) {
      updateVerificationState(field, {
        isVerifying: false,
      });
      console.error("[OTP verify] code:", error?.code, "| message:", error?.message, error);
      toast.error(
        field === "phone" && otpProvider === "firebase"
          ? firebaseErrorMessage(error)
          : (error.response?.data?.message || error.message || "Failed to verify OTP"),
      );
    }
  };

  const handlePanelWheel = (e) => {
    const panel = e.currentTarget;
    if (panel.scrollHeight <= panel.clientHeight) {
      return;
    }

    e.preventDefault();
    panel.scrollTop += e.deltaY;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    try {
      if (isForgotPassword) {
        if (forgotStep === 1) {
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email)) {
            toast.error("Please enter a valid business email address.");
            return;
          }
          setIsLoading(true);
          await sellerApi.sendForgotPasswordOtp({
            channel: "email",
            email: formData.email,
          });
          toast.success("Password reset OTP sent to your email.");
          setForgotStep(2);
        } else if (forgotStep === 2) {
          if (!/^\d{4}$/.test(verifications.email.otp)) {
            toast.error("Enter a valid 4-digit OTP.");
            return;
          }
          setIsLoading(true);
          const response = await sellerApi.verifyForgotPasswordOtp({
            channel: "email",
            email: formData.email,
            otp: verifications.email.otp,
          });
          updateVerificationState("email", {
            token: response.data?.result?.resetToken || "",
            status: "verified",
          });
          toast.success("OTP verified successfully.");
          setForgotStep(3);
        } else if (forgotStep === 3) {
          const pwd = (formData.password || "").trim();
          if (pwd.length < 6) {
            toast.error("Password must be at least 6 characters.");
            return;
          }
          setIsLoading(true);
          await sellerApi.resetPassword({
            resetToken: verifications.email.token,
            newPassword: formData.password,
          });
          toast.success("Password changed successfully.");
          setForgotStep(4);
        } else if (forgotStep === 4) {
          // Finish and go back to login
          setIsForgotPassword(false);
          setIsLogin(true);
          setForgotStep(1);
          setFormData(prev => ({ ...prev, password: "" }));
          setVerifications({
            email: createInitialVerificationState(),
            phone: createInitialVerificationState(),
          });
        }
        setIsLoading(false);
        return;
      }

      if (isLogin) {
        setIsLoading(true);
        const response = await sellerApi.login({
          email: formData.email,
          password: formData.password,
        });
        const { token, refreshToken, seller } = response.data.result;
        login({
          ...seller,
          token,
          refreshToken,
          role: "seller",
        });
        toast.success("Welcome back, Partner!");
        navigate("/seller");
        return;
      }

      // Signup step validations
      if (!isLogin) {
        if (signupStep === 1) {
          const ownerName = formData.name.trim();
          const shopName = formData.shopName.trim();
          if (!ownerName || !shopName) {
            toast.error("Please enter owner name and shop name.");
            return;
          }
          if (ownerName.length < 3 || shopName.length < 3) {
            toast.error("Owner name and shop name must be at least 3 characters long.");
            return;
          }
        } else if (signupStep === 2) {
          if (!/^[6-9]\d{9}$/.test(formData.phone)) {
            toast.error("Enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9.");
            return;
          }
          if (verifications.phone.status !== "verified" || !verifications.phone.token) {
            toast.error("Please verify your contact number before continuing.");
            return;
          }
        } else if (signupStep === 3) {
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email)) {
            toast.error("Please enter a valid business email address.");
            return;
          }
          if (verifications.email.status !== "verified" || !verifications.email.token) {
            toast.error("Please verify your business email before continuing.");
            return;
          }
        } else if (signupStep === 4) {
          if (!formData.category.trim() || !formData.description.trim()) {
             toast.error("Please fill all business details.");
             return;
          }
          const pan = formData.panNumber.trim();
          if (!pan || !/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(pan)) {
             toast.error("Please enter a valid Indian PAN Number (e.g., ABCDE1234F).");
             return;
          }
          if (!formData.cinNumber.trim() || !/^[A-Z0-9]+$/.test(formData.cinNumber.trim())) {
             toast.error("Please enter a valid alphanumeric CIN Number.");
             return;
          }
          const pwd = (formData.password || "").trim();
          if (pwd.length < 6) {
            toast.error("Password must be at least 6 characters.");
            return;
          }
        } else if (signupStep === 5) {
          if (!formData.lat || !formData.lng) {
             toast.error("Please pin your shop location on the map.");
             return;
          }
          if (!formData.locality.trim() || !formData.city.trim() || !formData.state.trim() || !formData.address.trim()) {
             toast.error("Please fill all address fields completely.");
             return;
          }
          if (!/^\d{6}$/.test(formData.pincode.trim())) {
             toast.error("Please enter a valid 6-digit Pincode.");
             return;
          }
          if (!formData.zone) {
             toast.error("Please select a delivery zone");
             return;
          }
          if (zones.length > 0 && !isPointInAnyZone(formData.lat, formData.lng, zones)) {
             toast.error("Your store location must be within a delivery zone.");
             return;
          }
          const selectedZoneObj = zones.find((z) => String(z._id) === String(formData.zone));
          if (
            selectedZoneObj &&
            !findZoneContainingPoint(formData.lat, formData.lng, [selectedZoneObj])
          ) {
             toast.error("Your store location must be within the selected delivery zone.");
             return;
          }
        } else if (signupStep === 6) {
          if (hasGst) {
            const gstin = (formData.gstin || "").trim();
            if (!gstin || !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(gstin)) {
               toast.error("Please enter a valid GSTIN.");
               return;
            }
          }
          const fssai = (formData.fssaiNumber || "").trim();
          if (fssai && !/^d{14}$/.test(fssai)) {
             toast.error("FSSAI licence number must be 14 digits.");
             return;
          }
          if (!formData.tradeLicenseNumber.trim()) {
             toast.error("Please enter your Trade License Number.");
             return;
          }
          const missingRequiredDocuments = getMissingRequiredDocuments();
          if (missingRequiredDocuments.length > 0) {
            toast.error(
              `Please upload all required documents: ${missingRequiredDocuments
                .map((doc) => doc.label)
                .join(", ")}`
            );
            return;
          }
        }
      }

      if (!isLogin && signupStep < 7) {
        setSignupStep((prev) => prev + 1);
        return;
      }

      setIsLoading(true);
      const address =
        formData.address ||
        [
          formData.locality,
          formData.city,
          formData.state,
          formData.pincode,
        ]
          .filter(Boolean)
          .join(", ");

      const signupPayload = new FormData();

      Object.entries({
        ...formData,
        gstin: hasGst ? formData.gstin : "",
        gstStatus: hasGst ? "REGISTERED" : "UNREGISTERED",
        address,
        lat: formData.lat,
        lng: formData.lng,
        radius: formData.radius,
        emailVerificationToken: verifications.email.token,
        phoneVerificationToken: verifications.phone.token,
      }).forEach(([key, value]) => {
        if (value !== null && value !== undefined && value !== "") {
          signupPayload.append(key, value);
        }
      });

      Object.entries(documents).forEach(([key, file]) => {
        if (!hasGst && key === "gstCertificate") return;
        if (file) {
          signupPayload.append(key, file);
        }
      });

      await sellerApi.signup(signupPayload);

      // Application submitted — the draft is no longer needed. Left in place on
      // failure (e.g. the network drops mid-submit) so the seller doesn't lose their work.
      clearSignupDraft();
      setDraftRestored(false);
      setDocumentNames({});
      setIsLogin(true);
      setIsForgotPassword(false);
      setSignupStep(1);
      setForgotStep(1);
      setDocuments({
        tradeLicense: null,
        gstCertificate: null,
        idProof: null,
        sellerImage: null,
      });
      setVerifications({
        email: createInitialVerificationState(),
        phone: createInitialVerificationState(),
      });
      setFormData((prev) => ({
        ...prev,
        password: "",
      }));
      toast.success(
        "Application submitted. Login is enabled only after admin approval.",
      );
      navigate("/seller/pending-approval", {
        replace: true,
        state: {
          approvalRequired: true,
          applicationStatus: "pending",
        },
      });
    } catch (error) {
      if (isLogin && error.response?.status === 403) {
        const applicationStatus =
          error.response?.data?.result?.applicationStatus || "pending";
        const rejectionReason =
          error.response?.data?.result?.rejectionReason || "";
        navigate("/seller/pending-approval", {
          replace: true,
          state: {
            approvalRequired: true,
            applicationStatus,
            rejectionReason,
          },
        });
      }
      toast.error(error.response?.data?.message || "Authentication failed");
    } finally {
      setIsLoading(false);
    }
  };

  // Persist the in-progress registration so a refresh, dropped network, or closed tab
  // never wipes out what the seller already filled in. Debounced so it isn't writing
  // on every keystroke, and only while actually mid-signup.
  React.useEffect(() => {
    if (isLogin || isForgotPassword) return;
    const handle = setTimeout(() => {
      saveSignupDraft({ formData, signupStep, hasGst, documents });
    }, 600);
    return () => clearTimeout(handle);
  }, [formData, signupStep, hasGst, documents, isLogin, isForgotPassword]);

  const handleDiscardSignupDraft = () => {
    clearSignupDraft();
    setDraftRestored(false);
    setDocumentNames({});
    setSignupStep(1);
    setHasGst(true);
    setFormData(defaultSignupFormData());
    setDocuments({
      tradeLicense: null,
      gstCertificate: null,
      idProof: null,
      sellerImage: null,
    });
    setVerifications({
      email: createInitialVerificationState(),
      phone: createInitialVerificationState(),
    });
  };

    // Handle body scroll locking for modals
    React.useEffect(() => {
        const hasOpenModal = isMapOpen;
        if (hasOpenModal) {
            document.body.style.overflow = 'hidden';
            if (window.lenis) window.lenis.stop();
        } else {
            document.body.style.overflow = '';
            if (window.lenis) window.lenis.start();
        }
        return () => {
            document.body.style.overflow = '';
            if (window.lenis) window.lenis.start();
        };
    }, [isMapOpen]);

    React.useEffect(() => {
      return () => resetRecaptcha();
    }, []);

    React.useEffect(() => {
      if (isLogin || isForgotPassword) return;
      let cancelled = false;
      (async () => {
        try {
          const zonesRes = await sellerApi.getZones({ includeInactive: true });
          if (!cancelled) {
            setZones(zonesRes.data?.results || zonesRes.data?.data || []);
          }
        } catch {
          toast.error("Failed to load delivery zones");
        }
      })();
      return () => {
        cancelled = true;
      };
    }, [isLogin, isForgotPassword]);

    const selectedZoneName = zones.find((z) => String(z._id) === String(formData.zone))?.name;
    const isInsideZone =
      !zones.length ||
      formData.lat == null ||
      formData.lng == null ||
      isPointInAnyZone(formData.lat, formData.lng, zones);

    return (
    <div className="fixed inset-0 flex items-center justify-center bg-[#fcfaff] p-6 font-['Outfit'] overflow-hidden">
      {/* Elegant Ambient Background */}
      <div className="absolute inset-0 z-0 overflow-hidden pointer-events-none">
        <div className="absolute top-[-10%] left-[-5%] w-[60%] h-[60%] bg-slate-100/50 rounded-full blur-[120px]" />
        <div className="absolute bottom-[-5%] right-[-5%] w-[40%] h-[40%] bg-slate-50/50 rounded-full blur-[100px]" />
      </div>

      <motion.div
        initial={{ opacity: 0, scale: 0.98 }}
        animate={{ opacity: 1, scale: 1 }}
        className="relative z-10 w-full max-w-[1000px] min-h-[600px] max-h-[90vh] bg-white rounded-lg shadow-[0_50px_120px_rgba(0,0,0,0.04)] border border-white flex flex-col md:flex-row overflow-hidden">
        {/* Visual Side Panel */}
        <div className="hidden md:flex w-[45%] bg-linear-to-br from-slate-900 via-slate-950 to-black relative flex-col items-center justify-center p-10 overflow-hidden">
          {/* Abstract Decorative Circles */}
          <div className="absolute inset-0 opacity-20">
            <div className="absolute top-0 left-0 w-64 h-64 bg-white/10 rounded-full blur-3xl -translate-x-1/2 -translate-y-1/2" />
            <div className="absolute bottom-0 right-0 w-96 h-96 bg-slate-500/10 rounded-full blur-3xl translate-x-1/2 translate-y-1/2" />
          </div>

          <motion.div
            initial={{ opacity: 0, y: 30 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.8 }}
            className="relative z-10 w-full flex flex-col items-center">
            {/* Lottie Animation for Seller */}
            <div className="w-full max-w-[350px] drop-shadow-[0_20px_60px_rgba(0,0,0,0.5)]">
              <Lottie
                animationData={sellerAnimation}
                loop={true}
                className="w-full h-auto"
              />
            </div>

            <div className="mt-8 text-center space-y-4">
              <h2 className="text-2xl font-black text-white tracking-tight leading-tight uppercase underline decoration-white/20 underline-offset-8">
                Seller <span className="text-slate-600">Expansion.</span>
              </h2>
            </div>
          </motion.div>

          {/* Partner Badges */}
          <div className="absolute bottom-12 left-0 right-0 px-12 flex justify-between items-center opacity-60">
            <div className="flex items-center gap-2 text-white/80">
              <Rocket size={16} />
              <span className="text-[10px] font-black uppercase tracking-widest">
                Growth First
              </span>
            </div>
            <div className="flex items-center gap-2 text-white/80">
              <Globe size={16} />
              <span className="text-[10px] font-black uppercase tracking-widest">
                Pan India
              </span>
            </div>
          </div>
        </div>

        {/* Form Content Side */}
        <div
          className="w-full md:w-[55%] min-h-0 p-6 md:p-8 flex flex-col justify-center bg-white overflow-y-auto overscroll-contain touch-pan-y custom-scrollbar relative"
          onWheelCapture={handlePanelWheel}
          style={{ WebkitOverflowScrolling: "touch" }}>
          <div className="flex absolute top-6 right-6 z-20">
            <div className="w-12 h-12 md:w-16 md:h-16 rounded-2xl bg-white border border-slate-200/80 shadow-sm flex items-center justify-center overflow-hidden">
              {logoUrl ? (
                <img loading="lazy" src={logoUrl}
                  alt={`${appName} logo`}
                  className="w-full h-full object-cover"
                />
              ) : (
                <Store className="text-slate-700 w-6 h-6 md:w-8 md:h-8" />
              )}
            </div>
          </div>
          <AnimatePresence mode="wait">
            <motion.div
              key={isForgotPassword ? `forgot-step-${forgotStep}` : (isLogin ? "login" : `signup-step-${signupStep}`)}
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -20 }}
              transition={{ duration: 0.5, ease: [0.23, 1, 0.32, 1] }}
              className="space-y-6 py-4 md:py-6">
              <div className="space-y-3">
                <span className="inline-block px-4 py-1 bg-slate-100 text-slate-800 rounded-full text-[10px] font-black uppercase tracking-widest border border-slate-200">
                  {isForgotPassword 
                    ? "Account Recovery" 
                    : isLogin
                      ? "Welcome Back"
                      : `New Partnership - Step ${signupStep} of 7`}
                </span>
                <h1 className="text-3xl font-black text-slate-900 tracking-tighter">
                  {isForgotPassword 
                    ? "Reset Password"
                    : <>Seller <span className="text-slate-900">{isLogin ? "Login" : "Signup"}</span></>}
                </h1>
                <p className="text-slate-600 font-medium text-base leading-relaxed">
                  {isForgotPassword
                    ? forgotStep === 1
                      ? "Enter your registered email address to receive an OTP."
                      : forgotStep === 2
                        ? "Enter the OTP sent to your email to verify your identity."
                        : forgotStep === 3
                          ? "Create a new strong password for your account."
                          : "Your password has been successfully reset."
                    : isLogin
                    ? "Access your unified seller dashboard and manage orders."
                    : signupStep === 1
                      ? "Register your store and start selling instantly."
                      : signupStep === 2
                        ? "Verify your contact number."
                        : signupStep === 3
                          ? "Verify your business email."
                          : signupStep === 4
                            ? "Provide your business details."
                            : signupStep === 5
                              ? "Set your shop address and service area precisely."
                              : signupStep === 6
                                ? "Upload verification documents to complete your application."
                                : "Choose paper bag options for delivering orders."}
                </p>
              </div>

              {!isForgotPassword && !isLogin && draftRestored && (
                <div className="flex items-center justify-between gap-3 bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold rounded-lg px-4 py-3">
                  <span>We restored your registration progress — pick up where you left off.</span>
                  <button
                    type="button"
                    onClick={handleDiscardSignupDraft}
                    className="shrink-0 text-amber-700 hover:text-amber-900 underline underline-offset-2"
                  >
                    Start over
                  </button>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-3">
                {/* LOGIN OR SIGNUP STEP 1 */}
                {!isForgotPassword && (isLogin || signupStep === 1) && (
                  <>
                    {!isLogin && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div className="relative group">
                          <div className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-300 group-focus-within:text-violet-600 transition-colors">
                            <User size={18} />
                          </div>
                          <input
                            type="text"
                            name="name"
                            required
                            placeholder="Owner Name"
                            className="w-full pl-12 pr-6 py-3 bg-white border border-slate-200/80 rounded-2xl text-sm font-bold text-slate-800 shadow-[0_4px_12px_rgba(0,0,0,0.03)] outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-500 transition-all duration-300 placeholder:text-slate-400"
                            value={formData.name}
                            onChange={handleChange}
                          />
                        </div>
                        <div className="relative group">
                          <div className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-300 group-focus-within:text-violet-600 transition-colors">
                            <Store size={18} />
                          </div>
                          <input
                            type="text"
                            name="shopName"
                            required
                            placeholder="Shop / Business Name"
                            className="w-full pl-12 pr-6 py-3 bg-white border border-slate-200/80 rounded-2xl text-sm font-bold text-slate-800 shadow-[0_4px_12px_rgba(0,0,0,0.03)] outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-500 transition-all duration-300 placeholder:text-slate-400"
                            value={formData.shopName}
                            onChange={handleChange}
                          />
                        </div>
                      </div>
                    )}
                  </>
                )}

                {/* SIGNUP STEP 2: Phone */}
                {!isForgotPassword && !isLogin && signupStep === 2 && (
                  <>
                    <div className="relative group">
                      <div className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-300 group-focus-within:text-violet-600 transition-colors">
                        <Phone size={18} />
                      </div>
                      <span className="absolute left-11 top-1/2 -translate-y-1/2 text-slate-500 text-sm font-bold border-r border-slate-200 pr-2.5">
                        +91
                      </span>
                      <input
                        type="tel"
                        name="phone"
                        required
                        placeholder="10-digit mobile"
                        className="w-full pl-[5.5rem] pr-28 py-3 bg-white border border-slate-200/80 rounded-2xl text-sm font-bold text-slate-800 shadow-[0_4px_12px_rgba(0,0,0,0.03)] outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-500 transition-all duration-300 placeholder:text-slate-400"
                        value={formData.phone}
                        onChange={handleChange}
                      />
                      <button
                        type="button"
                        onClick={() => handleSendVerificationOtp("phone")}
                        disabled={
                          verifications.phone.isSending ||
                          verifications.phone.status === "verified" ||
                          !/^[6-9]\d{9}$/.test(formData.phone || "")
                        }
                        className={`absolute right-3 top-1/2 -translate-y-1/2 px-3 py-1.5 rounded-md text-[10px] font-black uppercase tracking-wider transition-all ${verifications.phone.status === "verified"
                          ? "bg-brand-100 text-brand-700 cursor-default"
                          : "bg-slate-900 text-white hover:bg-black disabled:opacity-50 disabled:cursor-not-allowed"
                          }`}>
                        {verifications.phone.isSending ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : verifications.phone.status === "verified" ? (
                          "Verified"
                        ) : verifications.phone.isOtpVisible ? (
                          "Resend"
                        ) : (
                          "Verify"
                        )}
                      </button>
                    </div>
                    {verifications.phone.isOtpVisible && verifications.phone.status !== "verified" && (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <label className="text-xs font-bold text-slate-600 ml-1">Enter Phone OTP</label>
                          <button
                            type="button"
                            onClick={() => handleVerifyOtp("phone")}
                            disabled={verifications.phone.isVerifying || verifications.phone.otp.length !== (otpProvider === "firebase" ? 6 : 4)}
                            className="shrink-0 rounded-md bg-slate-900 text-white px-3 py-1.5 text-[10px] font-black uppercase tracking-wider shadow-sm hover:bg-black disabled:opacity-50"
                          >
                            {verifications.phone.isVerifying ? "Checking..." : "Confirm OTP"}
                          </button>
                        </div>
                        <div className="flex items-center rounded-lg border border-slate-200 bg-slate-50 px-3 py-3">
                          <input
                            type="text"
                            inputMode="numeric"
                            maxLength={otpProvider === "firebase" ? 6 : 4}
                            placeholder={otpProvider === "firebase" ? "6-digit OTP" : "4-digit OTP"}
                            value={verifications.phone.otp}
                            onChange={(e) =>
                              updateVerificationState("phone", {
                                otp: e.target.value.replace(/\D/g, "").slice(0, otpProvider === "firebase" ? 6 : 4),
                              })
                            }
                            className="w-full bg-transparent text-sm font-bold text-slate-700 outline-none placeholder:text-slate-400"
                          />
                        </div>
                      </div>
                    )}
                    {verifications.phone.status === "verified" && (
                      <div className="flex items-center gap-2 text-[11px] font-bold text-brand-600">
                        <CheckCircle className="h-4 w-4" />
                        <span>Phone number verified successfully.</span>
                      </div>
                    )}
                    {verifications.phone.status !== "verified" && (
                      <p className="text-[11px] text-slate-500 font-medium px-1">
                        {otpProvider === "firebase"
                          ? `OTP is sent to +91${formData.phone || "XXXXXXXXXX"}. A Firebase test number must match this exactly.`
                          : `OTP is sent to +91${formData.phone || "XXXXXXXXXX"} via SMS.`}
                      </p>
                    )}
                  </>
                )}

                {/* SIGNUP STEP 3: Email */}
                {!isForgotPassword && !isLogin && signupStep === 3 && (
                  <>
                    <div className="relative group">
                      <div className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-300 group-focus-within:text-violet-600 transition-colors">
                        <Mail size={18} />
                      </div>
                      <input
                        type="email"
                        name="email"
                        required
                        inputMode="email"
                        autoComplete="email"
                        placeholder="Business Email"
                        className={`w-full pl-12 py-3 bg-white border border-slate-200/80 rounded-2xl text-sm font-bold text-slate-800 shadow-[0_4px_12px_rgba(0,0,0,0.03)] outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-500 transition-all duration-300 placeholder:text-slate-400 pr-28`}
                        value={formData.email}
                        onChange={handleChange}
                      />
                      <button
                        type="button"
                        onClick={() => handleSendVerificationOtp("email")}
                        disabled={
                          verifications.email.isSending ||
                          verifications.email.status === "verified" ||
                          !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email || "")
                        }
                        className={`absolute right-3 top-1/2 -translate-y-1/2 px-3 py-1.5 rounded-md text-[10px] font-black uppercase tracking-wider transition-all ${verifications.email.status === "verified"
                          ? "bg-brand-100 text-brand-700 cursor-default"
                          : "bg-slate-900 text-white hover:bg-black disabled:opacity-50 disabled:cursor-not-allowed"
                          }`}>
                        {verifications.email.isSending ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : verifications.email.status === "verified" ? (
                          "Verified"
                        ) : verifications.email.isOtpVisible ? (
                          "Resend"
                        ) : (
                          "Verify"
                        )}
                      </button>
                    </div>
                    {verifications.email.isOtpVisible && verifications.email.status !== "verified" && (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <label className="text-xs font-bold text-slate-600 ml-1">Enter Email OTP</label>
                          <button
                            type="button"
                            onClick={() => handleVerifyOtp("email")}
                            disabled={verifications.email.isVerifying || verifications.email.otp.length !== 4}
                            className="shrink-0 rounded-md bg-slate-900 text-white px-3 py-1.5 text-[10px] font-black uppercase tracking-wider shadow-sm hover:bg-black disabled:opacity-50"
                          >
                            {verifications.email.isVerifying ? "Checking..." : "Confirm OTP"}
                          </button>
                        </div>
                        <div className="flex items-center rounded-lg border border-slate-200 bg-slate-50 px-3 py-3">
                          <input
                            type="text"
                            inputMode="numeric"
                            maxLength={4}
                            placeholder="4-digit OTP"
                            value={verifications.email.otp}
                            onChange={(e) =>
                              updateVerificationState("email", {
                                otp: e.target.value.replace(/\D/g, "").slice(0, 4),
                              })
                            }
                            className="w-full bg-transparent text-sm font-bold text-slate-700 outline-none placeholder:text-slate-400"
                          />
                        </div>
                      </div>
                    )}
                    {verifications.email.status === "verified" && (
                      <div className="flex items-center gap-2 text-[11px] font-bold text-brand-600">
                        <CheckCircle className="h-4 w-4" />
                        <span>Email verified successfully.</span>
                      </div>
                    )}
                  </>
                )}

                {/* SIGNUP STEP 4: Business Details */}
                {!isForgotPassword && !isLogin && signupStep === 4 && (
                  <>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div className="relative group">
                        <div className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-300 group-focus-within:text-violet-600 transition-colors">
                          <Store size={18} />
                        </div>
                        <input
                          type="text"
                          name="category"
                          required
                          placeholder="Business Category"
                          className="w-full pl-12 pr-6 py-3 bg-white border border-slate-200/80 rounded-2xl text-sm font-bold text-slate-800 shadow-[0_4px_12px_rgba(0,0,0,0.03)] outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-500 transition-all duration-300 placeholder:text-slate-400"
                          value={formData.category}
                          onChange={handleChange}
                        />
                      </div>
                      <div className="relative group">
                        <div className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-300 group-focus-within:text-violet-600 transition-colors">
                          <FileText size={18} />
                        </div>
                        <input
                          type="text"
                          name="description"
                          required
                          placeholder="Brief Description"
                          className="w-full pl-12 pr-6 py-3 bg-white border border-slate-200/80 rounded-2xl text-sm font-bold text-slate-800 shadow-[0_4px_12px_rgba(0,0,0,0.03)] outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-500 transition-all duration-300 placeholder:text-slate-400"
                          value={formData.description}
                          onChange={handleChange}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div className="relative group">
                        <div className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-300 group-focus-within:text-violet-600 transition-colors">
                          <FileText size={18} />
                        </div>
                        <input
                          type="text"
                          name="panNumber"
                          required
                          placeholder="PAN Number"
                          className="w-full pl-12 pr-6 py-3 bg-white border border-slate-200/80 rounded-2xl text-sm font-bold text-slate-800 shadow-[0_4px_12px_rgba(0,0,0,0.03)] outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-500 transition-all duration-300 placeholder:text-slate-400"
                          value={formData.panNumber}
                          onChange={handleChange}
                        />
                      </div>
                      <div className="relative group">
                        <div className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-300 group-focus-within:text-violet-600 transition-colors">
                          <FileText size={18} />
                        </div>
                        <input
                          type="text"
                          name="cinNumber"
                          required
                          placeholder="CIN Number"
                          className="w-full pl-12 pr-6 py-3 bg-white border border-slate-200/80 rounded-2xl text-sm font-bold text-slate-800 shadow-[0_4px_12px_rgba(0,0,0,0.03)] outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-500 transition-all duration-300 placeholder:text-slate-400"
                          value={formData.cinNumber}
                          onChange={handleChange}
                        />
                      </div>
                    </div>

                    <div className="relative group">
                      <div className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-300 group-focus-within:text-violet-600 transition-colors">
                        <Lock size={18} />
                      </div>
                      <input
                        type={showPassword ? "text" : "password"}
                        name="password"
                        required
                        minLength={6}
                        autoComplete="current-password"
                        placeholder="Create a password"
                        className="w-full pl-12 pr-14 py-3 bg-white border border-slate-200/80 rounded-2xl text-sm font-bold text-slate-800 shadow-[0_4px_12px_rgba(0,0,0,0.03)] outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-500 transition-all duration-300 placeholder:text-slate-400"
                        value={formData.password}
                        onChange={handleChange}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        className="absolute right-5 top-1/2 -translate-y-1/2 text-slate-300 hover:text-slate-600 transition-colors px-2"
                        tabIndex="-1">
                        {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                      </button>
                    </div>
                  </>
                )}

                {!isForgotPassword && isLogin && (
                  <>
                    <div className="relative group">
                      <div className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-300 group-focus-within:text-violet-600 transition-colors">
                        <Mail size={18} />
                      </div>
                      <input
                        type="email"
                        name="email"
                        required
                        inputMode="email"
                        autoComplete="email"
                        placeholder="Business Email"
                        className="w-full pl-12 pr-6 py-3 bg-white border border-slate-200/80 rounded-2xl text-sm font-bold text-slate-800 shadow-[0_4px_12px_rgba(0,0,0,0.03)] outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-500 transition-all duration-300 placeholder:text-slate-400"
                        value={formData.email}
                        onChange={handleChange}
                      />
                    </div>
                    <div className="relative group">
                      <div className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-300 group-focus-within:text-violet-600 transition-colors">
                        <Lock size={18} />
                      </div>
                      <input
                        type={showPassword ? "text" : "password"}
                        name="password"
                        required
                        minLength={6}
                        autoComplete="current-password"
                        placeholder="Enter your password"
                        className="w-full pl-12 pr-14 py-3 bg-white border border-slate-200/80 rounded-2xl text-sm font-bold text-slate-800 shadow-[0_4px_12px_rgba(0,0,0,0.03)] outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-500 transition-all duration-300 placeholder:text-slate-400"
                        value={formData.password}
                        onChange={handleChange}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        className="absolute right-5 top-1/2 -translate-y-1/2 text-slate-300 hover:text-slate-600 transition-colors px-2"
                        tabIndex="-1">
                        {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                      </button>
                    </div>
                  </>
                )}

                {/* Forgot Password Link on Login screen */}
                {!isForgotPassword && isLogin && (
                  <div className="flex justify-end mt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setIsForgotPassword(true);
                        setForgotStep(1);
                        setFormData(prev => ({ ...prev, email: "", password: "" }));
                        setVerifications({
                          email: createInitialVerificationState(),
                          phone: createInitialVerificationState(),
                        });
                      }}
                      className="text-xs font-bold text-brand-600 hover:text-brand-700 transition-colors">
                      Forgot Password?
                    </button>
                  </div>
                )}

                {/* FORGOT PASSWORD STEPS */}
                {isForgotPassword && (
                  <>
                    {forgotStep === 1 && (
                      <div className="relative group">
                        <div className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-300 group-focus-within:text-violet-600 transition-colors">
                          <Mail size={18} />
                        </div>
                        <input
                          type="email"
                          name="email"
                          required
                          inputMode="email"
                          autoComplete="email"
                          placeholder="Registered Business Email"
                          className="w-full pl-12 pr-6 py-3 bg-white border border-slate-200/80 rounded-2xl text-sm font-bold text-slate-800 shadow-[0_4px_12px_rgba(0,0,0,0.03)] outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-500 transition-all duration-300 placeholder:text-slate-400"
                          value={formData.email}
                          onChange={handleChange}
                        />
                      </div>
                    )}

                    {forgotStep === 2 && (
                      <div className="space-y-4">
                        <div className="relative group opacity-50 cursor-not-allowed">
                          <div className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-300">
                            <Mail size={18} />
                          </div>
                          <input
                            type="email"
                            disabled
                            value={formData.email}
                            className="w-full pl-12 pr-6 py-3 bg-slate-50 border border-slate-200/80 rounded-2xl text-sm font-bold text-slate-500 shadow-[0_4px_12px_rgba(0,0,0,0.03)] outline-none"
                          />
                        </div>
                        <div className="space-y-2">
                          <label className="text-xs font-bold text-slate-600 ml-1">Enter 4-Digit OTP</label>
                          <div className="flex items-center rounded-2xl border border-slate-200 bg-white px-3 py-3 shadow-[0_4px_12px_rgba(0,0,0,0.03)] focus-within:ring-4 focus-within:ring-brand-500/10 focus-within:border-brand-500 transition-all duration-300">
                            <input
                              type="text"
                              inputMode="numeric"
                              maxLength={4}
                              placeholder="4-digit OTP"
                              value={verifications.email.otp}
                              onChange={(e) =>
                                updateVerificationState("email", {
                                  otp: e.target.value.replace(/\D/g, "").slice(0, 4),
                                })
                              }
                              className="w-full bg-transparent text-sm font-bold text-slate-800 outline-none placeholder:text-slate-400 pl-2"
                            />
                          </div>
                        </div>
                      </div>
                    )}

                    {forgotStep === 3 && (
                      <div className="relative group">
                        <div className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-300 group-focus-within:text-violet-600 transition-colors">
                          <Lock size={18} />
                        </div>
                        <input
                          type={showPassword ? "text" : "password"}
                          name="password"
                          required
                          minLength={6}
                          autoComplete="new-password"
                          placeholder="Enter new password"
                          className="w-full pl-12 pr-14 py-3 bg-white border border-slate-200/80 rounded-2xl text-sm font-bold text-slate-800 shadow-[0_4px_12px_rgba(0,0,0,0.03)] outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-500 transition-all duration-300 placeholder:text-slate-400"
                          value={formData.password}
                          onChange={handleChange}
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword(!showPassword)}
                          className="absolute right-5 top-1/2 -translate-y-1/2 text-slate-300 hover:text-slate-600 transition-colors px-2"
                          tabIndex="-1">
                          {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                        </button>
                      </div>
                    )}

                    {forgotStep === 4 && (
                      <div className="flex flex-col items-center justify-center py-6">
                        <div className="w-16 h-16 bg-green-100 text-green-600 rounded-full flex items-center justify-center mb-4">
                          <CheckCircle size={32} />
                        </div>
                        <h3 className="text-xl font-bold text-slate-800 mb-2">Password Reset Successful</h3>
                        <p className="text-center text-slate-500 text-sm">
                          Your account password has been updated. You can now login with your new password.
                        </p>
                      </div>
                    )}
                  </>
                )}

                {/* SIGNUP STEP 5 (Shop address and service area) */}
                {!isForgotPassword && !isLogin && signupStep === 5 && (
                  <div className="space-y-3">
                    <div className="pt-2">
                      <p className="text-sm font-black text-slate-600 uppercase tracking-widest mb-3">
                        Shop Location & Service Area
                      </p>
                    <div className="mb-3">
                      <label className="block text-xs font-black uppercase text-slate-500 mb-1">
                        Delivery Zone
                      </label>
                      <select
                        name="zone"
                        value={formData.zone}
                        onChange={handleChange}
                        className="w-full px-3.5 py-3 bg-white border border-slate-200/80 rounded-2xl text-sm font-bold text-slate-800 shadow-[0_4px_12px_rgba(0,0,0,0.03)] outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-500"
                        required
                      >
                        <option value="">Select a zone</option>
                        {zones.map((z) => (
                          <option key={z._id} value={z._id}>
                            {z.name}{z.isActive === false ? " — Service currently off" : ""}
                          </option>
                        ))}
                      </select>
                    </div>

                      <button
                        type="button"
                        onClick={() => setIsMapOpen(true)}
                        className={`w-full flex items-center justify-between p-4 rounded-lg border-2 border-dashed transition-all cursor-pointer ${formData.lat
                          ? "border-brand-200 bg-brand-50/50"
                          : "border-slate-200 bg-slate-50 hover:border-slate-300"
                          }`}>
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <div
                            className={`p-2 rounded-md shrink-0 ${formData.lat ? "bg-brand-100 text-brand-600" : "bg-white text-slate-600 shadow-sm"}`}>
                            {formData.lat ? (
                              <CheckCircle className="w-4 h-4" />
                            ) : (
                              <MapPin className="w-4 h-4" />
                            )}
                          </div>
                          <div className="text-left min-w-0 flex-1 pr-2">
                            <p
                              className={`text-xs font-bold truncate ${formData.lat ? "text-brand-700" : "text-slate-600"}`}>
                              {formData.lat
                                ? "Location Selected"
                                : "Pin Shop on Map"}
                            </p>
                            <p className="text-xs text-slate-600 font-medium truncate">
                              {formData.lat
                                ? `${formData.address} (${formData.radius}km)`
                                : "Precisely mark your shop location"}
                            </p>
                          </div>
                        </div>
                        {formData.lat && (
                          <span className="shrink-0 text-[10px] font-black text-brand-600 bg-brand-100 px-2 py-0.5 rounded-full uppercase tracking-tighter">
                            Verified
                          </span>
                        )}
                      </button>
                    </div>

                    {!isInsideZone && formData.lat != null && formData.lng != null && (
                      <div className="p-4 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl flex items-start gap-3 mt-3">
                        <AlertTriangle className="w-5 h-5 shrink-0 text-rose-600 mt-0.5" />
                        <div>
                          <p className="font-bold text-sm">Store Outside Active Delivery Zones</p>
                          <p className="text-xs text-rose-700 mt-1">
                            Move the pin inside a purple zone boundary before saving.
                          </p>
                        </div>
                      </div>
                    )}

                    {isInsideZone && formData.lat != null && formData.lng != null && (
                      <div className="p-4 bg-emerald-50 border border-emerald-100 text-emerald-800 rounded-xl flex items-start gap-3 mt-3">
                        <ShieldCheck className="w-5 h-5 shrink-0 text-emerald-600 mt-0.5" />
                        <div>
                          <p className="font-bold text-sm">Location Validated</p>
                          <p className="text-xs text-emerald-700 mt-1">
                            Your store is inside an active service zone
                            {selectedZoneName ? ` (${selectedZoneName})` : ""}.
                          </p>
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div className="relative group">
                        <div className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-300 group-focus-within:text-violet-600 transition-colors">
                          <MapPin size={18} />
                        </div>
                        <input
                          type="text"
                          name="locality"
                          required
                          placeholder="Locality / Area"
                          className="w-full pl-12 pr-6 py-3 bg-white border border-slate-200/80 rounded-2xl text-sm font-bold text-slate-800 shadow-[0_4px_12px_rgba(0,0,0,0.03)] outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-500 transition-all duration-300 placeholder:text-slate-400"
                          value={formData.locality}
                          onChange={handleChange}
                        />
                      </div>
                      <div className="relative group">
                        <div className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-300 group-focus-within:text-violet-600 transition-colors">
                          <MapPin size={18} />
                        </div>
                        <input
                          type="text"
                          name="pincode"
                          required
                          placeholder="Pincode"
                          className="w-full pl-12 pr-6 py-3 bg-white border border-slate-200/80 rounded-2xl text-sm font-bold text-slate-800 shadow-[0_4px_12px_rgba(0,0,0,0.03)] outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-500 transition-all duration-300 placeholder:text-slate-400"
                          value={formData.pincode}
                          onChange={handleChange}
                        />
                      </div>
                      <div className="relative group">
                        <div className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-300 group-focus-within:text-violet-600 transition-colors">
                          <MapPin size={18} />
                        </div>
                        <input
                          type="text"
                          name="city"
                          required
                          placeholder="City"
                          className="w-full pl-12 pr-6 py-3 bg-white border border-slate-200/80 rounded-2xl text-sm font-bold text-slate-800 shadow-[0_4px_12px_rgba(0,0,0,0.03)] outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-500 transition-all duration-300 placeholder:text-slate-400"
                          value={formData.city}
                          onChange={handleChange}
                        />
                      </div>
                      <div className="relative group">
                        <div className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-300 group-focus-within:text-violet-600 transition-colors">
                          <MapPin size={18} />
                        </div>
                        <input
                          type="text"
                          name="state"
                          required
                          placeholder="State"
                          className="w-full pl-12 pr-6 py-3 bg-white border border-slate-200/80 rounded-2xl text-sm font-bold text-slate-800 shadow-[0_4px_12px_rgba(0,0,0,0.03)] outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-500 transition-all duration-300 placeholder:text-slate-400"
                          value={formData.state}
                          onChange={handleChange}
                        />
                      </div>
                    </div>

                    <div className="relative group">
                      <div className="absolute left-5 top-5 text-slate-300 group-focus-within:text-violet-600 transition-colors">
                        <MapPin size={18} />
                      </div>
                      <textarea
                        name="address"
                        rows={3}
                        required
                        placeholder="Full address"
                        className="w-full pl-12 pr-6 py-3 bg-white border border-slate-200/80 rounded-2xl text-sm font-bold text-slate-800 shadow-[0_4px_12px_rgba(0,0,0,0.03)] outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-500 transition-all duration-300 placeholder:text-slate-400 resize-none"
                        value={formData.address}
                        onChange={handleChange}
                      />
                    </div>
                  </div>
                )}

                {/* SIGNUP STEP 6 (Verification documents) */}
                {!isForgotPassword && !isLogin && signupStep === 6 && (
                  <div className="space-y-3">
                    <div className="pt-2">
                      <p className="text-sm font-black text-slate-600 uppercase tracking-widest mb-3">
                        Verification Documents
                      </p>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-4">
                        <div className="relative group">
                          <div className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-300 group-focus-within:text-violet-600 transition-colors">
                            <FileText size={18} />
                          </div>
                          <input
                            type="text"
                            name="tradeLicenseNumber"
                            required
                            placeholder="Trade License Number"
                            className="w-full pl-12 pr-6 py-3 bg-white border border-slate-200/80 rounded-2xl text-sm font-bold text-slate-800 shadow-[0_4px_12px_rgba(0,0,0,0.03)] outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-500 transition-all duration-300 placeholder:text-slate-400"
                            value={formData.tradeLicenseNumber}
                            onChange={handleChange}
                          />
                        </div>
                        
                        <div className="grid grid-cols-2 gap-2">
                          {[
                            { value: "GOODS", title: "Shop / Goods", note: "Grocery, retail, packaged items" },
                            { value: "RESTAURANT", title: "Restaurant", note: "Cooked food" },
                          ].map((opt) => (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() => setFormData({ ...formData, businessType: opt.value })}
                              className={`rounded-2xl border px-4 py-3 text-left transition-all ${
                                (formData.businessType || "GOODS") === opt.value
                                  ? "border-brand-500 bg-brand-50 ring-2 ring-brand-500/20"
                                  : "border-slate-200 bg-white hover:border-slate-300"
                              }`}
                            >
                              <span className="block text-sm font-bold text-slate-800">{opt.title}</span>
                              <span className="block text-[11px] font-medium text-slate-500">{opt.note}</span>
                            </button>
                          ))}
                        </div>

                        <div className="relative group">
                          <div className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-300 group-focus-within:text-violet-600 transition-colors">
                            <FileText size={18} />
                          </div>
                          <input
                            type="text"
                            name="fssaiNumber"
                            inputMode="numeric"
                            maxLength={14}
                            placeholder={formData.businessType === "RESTAURANT" ? "FSSAI Licence Number (14 digits)" : "FSSAI Licence Number (optional)"}
                            className="w-full pl-12 pr-6 py-3 bg-white border border-slate-200/80 rounded-2xl text-sm font-bold text-slate-800 shadow-[0_4px_12px_rgba(0,0,0,0.03)] outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-500 transition-all duration-300 placeholder:text-slate-400"
                            value={formData.fssaiNumber || ""}
                            onChange={(e) => setFormData({ ...formData, fssaiNumber: e.target.value.replace(/D/g, "").slice(0, 14) })}
                          />
                        </div>

                        <div className="flex items-center gap-3 py-2 px-1">
                          <input 
                            type="checkbox" 
                            id="hasGstToggle" 
                            checked={hasGst}
                            onChange={(e) => setHasGst(e.target.checked)}
                            className="w-5 h-5 text-brand-600 rounded border-slate-300 focus:ring-brand-500"
                          />
                          <label htmlFor="hasGstToggle" className="text-sm font-bold text-slate-700 select-none cursor-pointer">
                            I have a GST Registration Number
                          </label>
                        </div>

                        {hasGst && (
                          <div>
                          <div className="relative group">
                            <div className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-300 group-focus-within:text-violet-600 transition-colors">
                              <FileText size={18} />
                            </div>
                            <input
                              type="text"
                              name="gstin"
                              required
                              placeholder="GST Certificate Number (GSTIN)"
                              className="w-full pl-12 pr-6 py-3 bg-white border border-slate-200/80 rounded-2xl text-sm font-bold text-slate-800 shadow-[0_4px_12px_rgba(0,0,0,0.03)] outline-none focus:ring-4 focus:ring-brand-500/10 focus:border-brand-500 transition-all duration-300 placeholder:text-slate-400"
                              value={formData.gstin}
                              onChange={handleChange}
                            />
                          </div>
                            <p className="mt-1.5 px-1 text-[11px] font-medium text-slate-500">
                              Our team checks your GSTIN before it is used on invoices. Until then, orders are billed without GST.
                            </p>
                          </div>
                        )}
                      </div>

                      <div className="space-y-3">
                        {REQUIRED_DOCUMENT_CONFIG.filter(d => hasGst || d.id !== 'gstCertificate').map((doc) => (
                          <div key={doc.id} className="relative">
                            <input
                              type="file"
                              id={doc.id}
                              className="hidden"
                              accept="image/*,.pdf"
                              onChange={(e) => handleDocumentChange(e, doc.id)}
                            />
                            <label
                              htmlFor={doc.id}
                              onClick={(e) => handleCameraClick(e, doc.id)}
                              className={`flex items-center justify-between p-3.5 rounded-lg border-2 border-dashed transition-all cursor-pointer ${documents[doc.id]
                                ? "border-brand-200 bg-brand-50/50"
                                : "border-slate-200 bg-slate-50 hover:border-slate-300"
                                }`}>
                              <div className="flex items-center gap-3">
                                <div
                                  className={`p-2 rounded-md ${documents[doc.id] ? "bg-brand-100 text-brand-600" : "bg-white text-slate-600 shadow-sm"}`}>
                                  {documents[doc.id] ? (
                                    <CheckCircle className="w-4 h-4" />
                                  ) : (
                                    <Upload className="w-4 h-4" />
                                  )}
                                </div>
                                <div className="text-left">
                                  <p
                                    className={`text-xs font-bold ${documents[doc.id] ? "text-brand-700" : "text-slate-600"}`}>
                                    {doc.label}
                                  </p>
                                  <p className="text-xs text-slate-600 font-medium truncate max-w-[150px]">
                                    {documents[doc.id]
                                      ? documents[doc.id].name
                                      : documentNames[doc.id]
                                        ? `Please re-attach: ${documentNames[doc.id]}`
                                        : "Upload secure PDF or image"}
                                  </p>
                                </div>
                              </div>
                            </label>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* SIGNUP STEP 7 (Paper Bags) */}
                {!isForgotPassword && !isLogin && signupStep === 7 && (
                  <div className="space-y-3">
                    <div className="pt-2">
                      <p className="text-sm font-black text-slate-600 uppercase tracking-widest mb-3">
                        Branded Paper Bags
                      </p>
                      <p className="text-xs text-slate-500 mb-4">
                        To maintain quality and trust, we offer branded paper bags for your deliveries. Would you like to request bags now?
                      </p>

                      <div className="space-y-3">
                        {[
                          { id: "purchase", label: "Yes, I want to purchase bags", icon: <ShoppingBag className="w-5 h-5" /> },
                          { id: "query", label: "I have a query about bags", icon: <FileText className="w-5 h-5" /> },
                          { id: "none", label: "No, I'll use my own packaging for now", icon: <CheckCircle className="w-5 h-5" /> }
                        ].map((opt) => (
                          <div
                            key={opt.id}
                            onClick={() => setFormData({ ...formData, bagOption: opt.id })}
                            className={`flex items-center gap-4 p-4 rounded-lg border-2 transition-all cursor-pointer ${formData.bagOption === opt.id
                              ? "border-brand-500 bg-brand-50"
                              : "border-slate-200 bg-slate-50 hover:border-slate-300"
                              }`}
                          >
                            <div className={`${formData.bagOption === opt.id ? "text-brand-600" : "text-slate-400"}`}>
                              {opt.icon}
                            </div>
                            <span className={`text-sm font-bold ${formData.bagOption === opt.id ? "text-brand-700" : "text-slate-700"}`}>
                              {opt.label}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                <div className="flex gap-3 pt-2">
                  {!isForgotPassword && !isLogin && signupStep > 1 && (
                    <button
                      type="button"
                      onClick={() => setSignupStep((prev) => Math.max(1, prev - 1))}
                      className="w-1/3 bg-slate-100 text-slate-600 rounded-lg py-4 text-sm font-black tracking-[2px] transition-all hover:bg-slate-200">
                      BACK
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={
                      isLoading ||
                      (!isForgotPassword &&
                        !isLogin &&
                        signupStep === 5 &&
                        (formData.lat == null ||
                          formData.lng == null ||
                          !formData.zone ||
                          !isInsideZone))
                    }
                    className={`${!isForgotPassword && !isLogin && signupStep > 1 ? "w-2/3" : "w-full"} bg-slate-900 text-white rounded-lg py-4 text-sm font-black tracking-[2px] shadow-[0_25px_50px_-12px_rgba(0,0,0,0.3)] hover:bg-black transition-all active:scale-[0.98] disabled:opacity-50 flex items-center justify-center gap-3 group`}>
                    {isLoading
                      ? "WORKING..."
                      : isForgotPassword
                        ? (forgotStep === 1 ? "SEND OTP" : forgotStep === 2 ? "VERIFY OTP" : forgotStep === 3 ? "RESET PASSWORD" : "LOGIN NOW")
                      : isLogin
                        ? "ENTER DASHBOARD"
                        : signupStep < 7
                          ? "NEXT STEP"
                          : "SUBMIT APPLICATION"}
                    <ArrowRight
                      className="group-hover:translate-x-2 transition-transform"
                      size={20}
                    />
                  </button>
                </div>
              </form>

              <div className="pt-1 border-t border-slate-50 flex flex-col items-center gap-1">
                {!isForgotPassword && (isLogin || signupStep === 1) && (
                  <p className="text-slate-600 font-bold text-sm">
                    {isLogin ? "New to the platform?" : "Already part of us?"}{" "}
                    <button
                      type="button"
                      onClick={() => {
                        setIsLogin(!isLogin);
                        setSignupStep(1);
                        setVerifications({
                          email: createInitialVerificationState(),
                          phone: createInitialVerificationState(),
                        });
                      }}
                      className="text-slate-900 hover:text-black transition-colors px-2">
                      {isLogin ? "Register Store" : "Sign In"}
                    </button>
                  </p>
                )}
                {isForgotPassword && (
                  <p className="text-slate-600 font-bold text-sm">
                    Remember your password?{" "}
                    <button
                      type="button"
                      onClick={() => {
                        setIsForgotPassword(false);
                        setIsLogin(true);
                        setForgotStep(1);
                      }}
                      className="text-slate-900 hover:text-black transition-colors px-2">
                      Back to Login
                    </button>
                  </p>
                )}
                <div className="flex items-center gap-3 mt-3 text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                  <button type="button" onClick={() => openPageModal("seller-privacy-policy", "Privacy Policy")} className="hover:text-brand-600 transition-colors">Privacy Policy</button>
                  <span className="text-slate-300">•</span>
                  <button type="button" onClick={() => openPageModal("seller-terms-conditions", "Terms & Conditions")} className="hover:text-brand-600 transition-colors">Terms & Conditions</button>
                </div>
              </div>
            </motion.div>
          </AnimatePresence>
          <div
            id="recaptcha-container"
            className="flex justify-center mt-3 empty:mt-0"
          />
        </div>
      </motion.div>


      {isMapOpen && (
        <MapPicker
          isOpen={isMapOpen}
          onClose={() => setIsMapOpen(false)}
          onConfirm={handleLocationSelect}
          preferCurrentLocationOnOpen={true}
          geocodeFn={mapPickerGeocodeFn}
          zones={zones}
          initialZone={formData.zone}
          initialLocation={
            formData.lat ? { lat: formData.lat, lng: formData.lng } : null
          }
          initialRadius={formData.radius}
          mapProvider="google"
        />
      )}

      <DynamicPageModal
        isOpen={pageModalOpen}
        onClose={() => setPageModalOpen(false)}
        slug={pageModalSlug}
        title={pageModalTitle}
      />
    </div>
  );
};

export default Auth;

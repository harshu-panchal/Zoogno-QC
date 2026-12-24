import React, { useState, useEffect, useRef } from "react";
import { motion } from "framer-motion";
import {
  User,
  Mail,
  Phone,
  Store,
  Shield,
  Edit2,
  Save,
  X,
  Rocket,
  Globe,
  MapPin,
  CheckCircle,
  Briefcase,
  FileText,
  Landmark,
  FileCheck,
  Globe2,
  Lock,
  Clock,
  Video,
  Film,
  Trash2,
  Upload,
  Sparkles,
  Check,
  Printer,
} from "lucide-react";
import { sellerApi } from "../services/sellerApi";
import { toast } from "sonner";
import Card from "@shared/components/ui/Card";
import Button from "@shared/components/ui/Button";
import Modal from "@shared/components/ui/Modal";
import PrinterSettingsModal from "@shared/invoice/PrinterSettingsModal";
import { readPrinterSettings } from "@shared/invoice/printerSettings";
import MapPicker from "../../../shared/components/MapPicker";

// The seller's GST verification state as shown next to the GSTIN.
const GST_VERIFICATION_DISPLAY = {
  VERIFIED: { label: "Verified", className: "border-emerald-200 bg-emerald-50 text-emerald-700" },
  PENDING: { label: "Verification pending", className: "border-amber-200 bg-amber-50 text-amber-700" },
  REJECTED: { label: "Rejected", className: "border-rose-200 bg-rose-50 text-rose-700" },
};
function gstVerificationOf(profile) {
  if (!profile) return null;
  const registered = ["REGISTERED", "COMPOSITION"].includes(profile.gstStatus);
  const status = profile.gstVerification?.status || (registered ? "PENDING" : null);
  return GST_VERIFICATION_DISPLAY[status] || null;
}

const SellerProfile = () => {
  const [profile, setProfile] = useState(null);
  const [isEditing, setIsEditing] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isMapOpen, setIsMapOpen] = useState(false);
  const [printerSettings, setPrinterSettings] = useState(() => readPrinterSettings());
  const [isPrinterSettingsOpen, setIsPrinterSettingsOpen] = useState(false);

  // Bank/UPI details are the payout destination — editing them is gated behind its own
  // OTP step-up verification, independent of the general "Edit Profile" toggle above.
  const [bankEditing, setBankEditing] = useState(false);
  const [bankOtpModalOpen, setBankOtpModalOpen] = useState(false);
  const [bankOtpSent, setBankOtpSent] = useState(false);
  const [bankOtpValue, setBankOtpValue] = useState("");
  const [bankOtpToken, setBankOtpToken] = useState("");
  const [bankMaskedTarget, setBankMaskedTarget] = useState("");
  const [isSendingBankOtp, setIsSendingBankOtp] = useState(false);
  const [isVerifyingBankOtp, setIsVerifyingBankOtp] = useState(false);
  const [isSavingBank, setIsSavingBank] = useState(false);
  const [formData, setFormData] = useState({
    name: "",
    shopName: "",
    phone: "",
    email: "",
    shopImage: "",
    lat: null,
    lng: null,
    radius: 5,
    address: "",
    category: "",
    description: "",
    panNumber: "",
    cinNumber: "",
    tradeLicenseNumber: "",
    gstin: "",
    locality: "",
    city: "",
    state: "",
    pincode: "",
    documents: {},
    bankDetails: {
      accountHolderName: "",
      bankName: "",
      accountNumber: "",
      ifscCode: "",
      accountType: "Savings",
      cancelledChequeImage: ""
    },
    upiDetails: {
      upiId: "",
      qrCodeImage: ""
    },
    preparationTime: 10,
    storefrontVideo: "",
    foodType: "BOTH",
  });

  useEffect(() => {
    fetchProfile();
  }, []);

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

  const fetchProfile = async () => {
    try {
      const response = await sellerApi.getProfile();
      const data = response.data.result;
      setProfile(data);
      
      const hasLocation = data.location?.coordinates && 
                         (data.location.coordinates[0] !== 0 || data.location.coordinates[1] !== 0);

      setFormData({
        name: data.name,
        shopName: data.shopName,
        phone: data.phone,
        email: data.email,
        shopImage: data.shopImage || "",
        lat: hasLocation ? data.location.coordinates[1] : null,
        lng: hasLocation ? data.location.coordinates[0] : null,
        radius: data.serviceRadius || 5,
        address: data.address || "",
        locality: data.locality || "",
        city: data.city || "",
        state: data.state || "",
        pincode: data.pincode || "",
        category: data.category || "",
        description: data.description || "",
        panNumber: data.panNumber || "",
        cinNumber: data.cinNumber || "",
        tradeLicenseNumber: data.tradeLicenseNumber || "",
        gstin: data.gstin || "",
        fssaiNumber: data.fssaiNumber || "",
        packagingCharge: data.packagingCharge ? String(data.packagingCharge) : "",
        documents: data.documents || {},
        bankDetails: data.bankDetails || {
          accountHolderName: "",
          bankName: "",
          accountNumber: "",
          ifscCode: "",
          accountType: "Savings",
          cancelledChequeImage: ""
        },
        upiDetails: data.upiDetails || {
          upiId: "",
          qrCodeImage: ""
        },
        preparationTime: data.preparationTime || 10,
        storefrontVideo: data.storefrontVideo || "",
        foodType: data.foodType || "BOTH",
      });
    } catch (error) {
      toast.error("Failed to fetch profile");
    } finally {
      setIsLoading(false);
    }
  };

  const fileInputRef = useRef(null);
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);

  const openFlutterCamera = async () => {
    if (window.flutter_inappwebview && window.flutter_inappwebview.callHandler) {
        const result = await window.flutter_inappwebview.callHandler('openCamera');
        if (result && result.success) {
            const byteCharacters = atob(result.base64);
            const byteArrays = [];
            for (let offset = 0; offset < byteCharacters.length; offset += 512) {
                const slice = byteCharacters.slice(offset, offset + 512);
                const byteNumbers = new Array(slice.length);
                for (let i = 0; i < slice.length; i++) {
                    byteNumbers[i] = slice.charCodeAt(i);
                }
                const byteArray = new Uint8Array(byteNumbers);
                byteArrays.push(byteArray);
            }
            const blob = new Blob(byteArrays, { type: result.mimeType });
            const file = new File([blob], result.fileName || "camera_image.jpg", { type: result.mimeType });
            return file;
        }
    }
    return null;
  };

  const processShopImageFile = async (file) => {
    if (!file.type.startsWith("image/")) {
      toast.error("Please select an image file");
      return;
    }

    setIsUploadingPhoto(true);
    try {
      const uploadData = new FormData();
      uploadData.append("file", file);
      const res = await sellerApi.uploadMedia(uploadData);
      const url = res.data.url || res.data.result?.url || res.data.secureUrl || res.data.result?.secureUrl;
      
      setFormData((prev) => ({ ...prev, shopImage: url }));
      
      // Auto save so the image is persistent immediately
      await sellerApi.updateProfile({ shopImage: url });
      setProfile((prev) => ({ ...prev, shopImage: url }));
      toast.success("Shop photo updated successfully");
    } catch (error) {
      toast.error("Failed to upload shop photo");
    } finally {
      setIsUploadingPhoto(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  };

  const handlePhotoUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await processShopImageFile(file);
  };

  const videoInputRef = useRef(null);
  const [isUploadingVideo, setIsUploadingVideo] = useState(false);

  const processStorefrontVideoFile = async (file) => {
    if (!file.type.startsWith("video/")) {
      toast.error("Please select a video file (MP4, WebM)");
      return;
    }
    if (file.size > 80 * 1024 * 1024) {
      toast.error("Video file size must be less than 80MB");
      return;
    }

    setIsUploadingVideo(true);
    try {
      const uploadData = new FormData();
      uploadData.append("file", file);
      const res = await sellerApi.uploadMedia(uploadData);
      const url = res.data.url || res.data.result?.url || res.data.secureUrl || res.data.result?.secureUrl;
      setFormData((prev) => ({ ...prev, storefrontVideo: url }));
      await sellerApi.updateProfile({ storefrontVideo: url });
      setProfile((prev) => ({ ...prev, storefrontVideo: url }));
      toast.success("Storefront video uploaded and saved successfully!");
    } catch (error) {
      console.error("Video upload error:", error);
      toast.error("Failed to upload video");
    } finally {
      setIsUploadingVideo(false);
      if (videoInputRef.current) {
        videoInputRef.current.value = "";
      }
    }
  };

  const handleVideoUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await processStorefrontVideoFile(file);
  };

  const handleRemoveStorefrontVideo = async () => {
    try {
      setFormData((prev) => ({ ...prev, storefrontVideo: "" }));
      await sellerApi.updateProfile({ storefrontVideo: "" });
      setProfile((prev) => ({ ...prev, storefrontVideo: "" }));
      toast.success("Storefront video removed");
    } catch (error) {
      toast.error("Failed to remove video");
    }
  };

  const handleLocationSelect = (location) => {
    setFormData((prev) => ({
      ...prev,
      lat: location.lat,
      lng: location.lng,
      radius: location.radius,
      address: location.address,
    }));
  };

  const handleChange = (e) => {
    const { name, value } = e.target;
    if (name === "name") {
      // Disallow numbers in seller name
      const cleaned = value.replace(/[0-9]/g, "");
      setFormData({ ...formData, [name]: cleaned });
    } else if (name === "phone") {
      // Allow only digits, max 10 characters
      const digitsOnly = value.replace(/[^0-9]/g, "").slice(0, 10);
      setFormData({ ...formData, [name]: digitsOnly });
    } else if (name === "email") {
      // Trim spaces, keep as-is otherwise; HTML5 type=email will help validate shape
      setFormData({ ...formData, [name]: value.trimStart() });
    } else if (name.startsWith("bankDetails.")) {
      const field = name.split(".")[1];
      setFormData({
        ...formData,
        bankDetails: { ...formData.bankDetails, [field]: value }
      });
    } else if (name.startsWith("upiDetails.")) {
      const field = name.split(".")[1];
      setFormData({
        ...formData,
        upiDetails: { ...formData.upiDetails, [field]: value }
      });
    } else {
      setFormData({ ...formData, [name]: value });
    }
  };

  const processBankFile = async (file, type) => {
    if (!file.type.startsWith("image/")) {
      toast.error("Please select an image file");
      return;
    }

    try {
      const uploadData = new FormData();
      uploadData.append("file", file);
      const res = await sellerApi.uploadMedia(uploadData);
      const url = res.data.url || res.data.result?.url || res.data.secureUrl || res.data.result?.secureUrl;
      
      if (type === "cheque") {
        setFormData(prev => ({ ...prev, bankDetails: { ...prev.bankDetails, cancelledChequeImage: url } }));
        toast.success("Cheque image uploaded successfully");
      } else if (type === "qr") {
        setFormData(prev => ({ ...prev, upiDetails: { ...prev.upiDetails, qrCodeImage: url } }));
        toast.success("QR code uploaded successfully");
      }
    } catch (error) {
      toast.error("Failed to upload image");
    }
  };

  const handleBankUpload = async (e, type) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await processBankFile(file, type);
    e.target.value = "";
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    // Basic phone validation: must be exactly 10 digits
    if (!/^[0-9]{10}$/.test(formData.phone)) {
      toast.error("Please enter a valid 10-digit phone number.");
      return;
    }
    // Basic email validation
    if (!formData.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email)) {
      toast.error("Please enter a valid email address.");
      return;
    }
    setIsSaving(true);
    try {
      // Bank/UPI details are saved through their own OTP-gated flow below (see
      // handleSaveBankDetails) — deliberately left out of this general payload so
      // the main "Save Changes" button can never touch the payout destination.
      const payload = {
        name: formData.name,
        shopName: formData.shopName,
        phone: formData.phone,
        email: formData.email,
        shopImage: formData.shopImage,
        lat: formData.lat,
        lng: formData.lng,
        radius: formData.radius,
        address: formData.address,
        panNumber: formData.panNumber,
        cinNumber: formData.cinNumber,
        tradeLicenseNumber: formData.tradeLicenseNumber,
        gstin: (formData.gstin || "").trim().toUpperCase(),
        fssaiNumber: (formData.fssaiNumber || "").trim(),
        ...(profile?.businessType === "RESTAURANT"
          ? { packagingCharge: Number(formData.packagingCharge || 0) }
          : {}),
        category: formData.category,
        description: formData.description,
        locality: formData.locality,
        city: formData.city,
        state: formData.state,
        pincode: formData.pincode,
        preparationTime: formData.preparationTime,
        storefrontVideo: formData.storefrontVideo,
        foodType: formData.foodType,
      };
      await sellerApi.updateProfile(payload);
      toast.success("Profile updated successfully");
      setIsEditing(false);
      fetchProfile();
    } catch (error) {
      toast.error(error.response?.data?.message || "Failed to update profile");
    } finally {
      setIsSaving(false);
    }
  };

  const handleSendBankOtp = async () => {
    setIsSendingBankOtp(true);
    try {
      const res = await sellerApi.sendBankUpdateOtp({ channel: "phone" });
      setBankMaskedTarget(res.data?.result?.maskedTarget || "");
      setBankOtpSent(true);
      toast.success("OTP sent to your registered mobile number");
    } catch (error) {
      toast.error(error.response?.data?.message || "Failed to send OTP");
      setBankOtpModalOpen(false);
    } finally {
      setIsSendingBankOtp(false);
    }
  };

  const handleStartBankEdit = () => {
    setBankOtpValue("");
    setBankOtpSent(false);
    setBankOtpToken("");
    setBankOtpModalOpen(true);
    handleSendBankOtp();
  };

  const handleVerifyBankOtp = async () => {
    if (!/^\d{4}$/.test(bankOtpValue)) {
      toast.error("Enter a valid 4-digit OTP");
      return;
    }
    setIsVerifyingBankOtp(true);
    try {
      const res = await sellerApi.verifyBankUpdateOtp({ channel: "phone", otp: bankOtpValue });
      const token = res.data?.result?.bankUpdateToken || "";
      setBankOtpToken(token);
      setBankEditing(true);
      setBankOtpModalOpen(false);
      toast.success("Verified! You can now update your bank/UPI details.");
    } catch (error) {
      toast.error(error.response?.data?.message || "Invalid or expired OTP");
    } finally {
      setIsVerifyingBankOtp(false);
    }
  };

  const handleCancelBankEdit = () => {
    setBankEditing(false);
    setBankOtpToken("");
    // Discard any unsaved edits, reverting back to the last fetched values.
    setFormData((prev) => ({
      ...prev,
      bankDetails: profile?.bankDetails || prev.bankDetails,
      upiDetails: profile?.upiDetails || prev.upiDetails,
    }));
  };

  const handleSaveBankDetails = async () => {
    setIsSavingBank(true);
    try {
      await sellerApi.updateProfile({
        bankDetails: formData.bankDetails,
        upiDetails: formData.upiDetails,
        bankUpdateToken: bankOtpToken,
      });
      toast.success("Bank & UPI details updated successfully");
      setBankEditing(false);
      setBankOtpToken("");
      fetchProfile();
    } catch (error) {
      toast.error(error.response?.data?.message || "Failed to update bank/UPI details");
    } finally {
      setIsSavingBank(false);
    }
  };

  const toggleStatus = async () => {
    try {
      const newStatus = !profile.isActive;
      await sellerApi.updateProfile({ isActive: newStatus });
      setProfile((prev) => ({ ...prev, isActive: newStatus }));
      toast.success(`Shop is now ${newStatus ? "Active" : "Inactive"}`);
    } catch (error) {
      toast.error("Failed to update shop status");
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-slate-900"></div>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto p-3 md:p-6 font-['Outfit']">
      {/* Header Section */}
      <div className="relative mb-8 md:mb-12 px-2 md:px-0">
        {/* Banner Background */}
        <div className="bg-linear-to-r from-slate-900 via-slate-950 to-black rounded-2xl shadow-xl relative overflow-hidden flex flex-col justify-end min-h-[18rem] md:h-56 pb-6 pt-12 md:pt-0">
          <div className="absolute inset-0 opacity-20 pointer-events-none">
            <div className="absolute top-0 left-0 w-64 h-64 bg-white/10 rounded-full blur-3xl -translate-x-1/2 -translate-y-1/2" />
            <div className="absolute bottom-0 right-0 w-96 h-96 bg-slate-500/10 rounded-full blur-3xl translate-x-1/2 translate-y-1/2" />
          </div>

          {/* Profile Info Row */}
          <div className="relative z-10 px-4 md:px-8 lg:px-10 grid grid-cols-1 md:grid-cols-[140px_minmax(0,1fr)_auto] items-center md:items-end gap-4 md:gap-6">
          {/* Avatar Container */}
          <div className="h-32 w-32 md:h-36 md:w-36 rounded-full bg-white p-1.5 shadow-[0_20px_50px_rgba(0,0,0,0.15)] flex-shrink-0 mx-auto md:mx-0 relative group">
            <div className="h-full w-full rounded-full bg-slate-50 flex items-center justify-center border-4 border-slate-50 overflow-hidden relative">
              {formData.shopImage ? (
                <img loading="lazy" src={formData.shopImage} alt="Shop" className="w-full h-full object-cover" />
              ) : (
                <span className="text-7xl font-black text-slate-900">
                  {profile?.name?.charAt(0)}
                </span>
              )}
              
              <div 
                onClick={async () => {
                  if (!isUploadingPhoto) {
                    if (window.flutter_inappwebview?.callHandler) {
                      const file = await openFlutterCamera();
                      if (file) await processShopImageFile(file);
                    } else {
                      fileInputRef.current?.click();
                    }
                  }
                }}
                className={`absolute inset-0 flex items-center justify-center transition-all duration-300 cursor-pointer rounded-full ${isUploadingPhoto ? 'bg-black/60 backdrop-blur-md opacity-100' : 'bg-black/40 backdrop-blur-sm opacity-0 group-hover:opacity-100'}`}
              >
                {isUploadingPhoto ? (
                  <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-white"></div>
                ) : (
                  <div className="text-white text-center flex flex-col items-center gap-1">
                    <Edit2 size={20} />
                    <span className="text-[10px] font-black uppercase tracking-widest">Update Photo</span>
                  </div>
                )}
              </div>
            </div>
            <input 
              type="file" 
              ref={fileInputRef} 
              onChange={handlePhotoUpload} 
              accept="image/*" 
              className="hidden" 
            />
          </div>

          {/* Info Block */}
          <div className="min-w-0 pb-2 md:pb-4 text-center md:text-left">
            <div className="flex flex-wrap items-center justify-center md:justify-start gap-4 mb-3">
              <span className="px-4 py-1.5 bg-white/10 backdrop-blur-xl text-white text-[10px] font-black uppercase tracking-[2px] rounded-full border border-white/20">
                {profile?.role}
              </span>
              <button
                onClick={toggleStatus}
                className={`group flex items-center gap-2 px-4 py-1.5 text-[10px] font-black uppercase tracking-[2px] rounded-full border transition-all hover:scale-105 active:scale-95 ${
                  profile?.isActive
                    ? "bg-emerald-500 text-white border-emerald-400 shadow-[0_0_20px_rgba(16,185,129,0.4)]"
                    : "bg-rose-500 text-white border-rose-400 shadow-[0_0_20px_rgba(244,63,94,0.4)]"
                }`}>
                <div
                  className={`w-2 h-2 rounded-full animate-pulse ${
                    profile?.isActive ? "bg-emerald-200" : "bg-rose-200"
                  }`}
                />
                {profile?.isActive ? "Active" : "Inactive"}
              </button>
            </div>
            <h1 className="text-4xl md:text-5xl lg:text-6xl font-black text-white tracking-tighter drop-shadow-sm mb-1 break-words">
              {profile?.name}
            </h1>
            <div className="flex items-center gap-3">
              <p className="text-white/60 font-black tracking-[1px] text-lg">
                {profile?.shopName}
              </p>
              {profile?.sellerId && (
                <span className="px-2 py-0.5 bg-white/20 text-white text-[10px] uppercase rounded-md tracking-widest">{profile.sellerId}</span>
              )}
            </div>
          </div>

          {/* Action Button */}
          <div className="pb-2 md:pb-4 w-full md:w-auto flex flex-col sm:flex-row gap-3">
            <Button
              type="button"
              onClick={() => setIsPrinterSettingsOpen(true)}
              className="w-full md:w-auto bg-white/10 backdrop-blur-md text-white border border-white/20 hover:bg-white hover:text-slate-950 transition-all rounded-lg px-5 py-4 md:py-5 flex items-center justify-center gap-2.5 font-black tracking-[1.5px] text-xs shadow-[0_20px_40px_rgba(0,0,0,0.1)] whitespace-nowrap"
            >
              <Printer size={18} />
              <span>PRINTER</span>
              <span className="rounded bg-white/20 px-1.5 py-0.5 text-[10px] font-extrabold uppercase">
                {printerSettings.paperWidth}
              </span>
            </Button>
            {!isEditing ? (
              <Button
                onClick={() => setIsEditing(true)}
                className="w-full md:w-auto bg-white/10 backdrop-blur-md text-white border border-white/20 hover:bg-white hover:text-slate-950 transition-all rounded-lg px-6 lg:px-12 py-4 md:py-5 flex items-center justify-center gap-3 md:gap-4 font-black tracking-[2px] md:tracking-[3px] text-xs shadow-[0_20px_40px_rgba(0,0,0,0.1)] hover:scale-[1.03] active:scale-[0.95] whitespace-nowrap">
                <Edit2 size={18} /> EDIT PROFILE
              </Button>
            ) : (
              <div className="w-full md:w-auto flex gap-3 md:gap-4 justify-center md:justify-end">
                <Button
                  onClick={() => setIsEditing(false)}
                  variant="outline"
                  className="h-[64px] w-[64px] flex items-center justify-center bg-white/5 text-white border border-white/20 hover:bg-white hover:text-slate-900 rounded-lg shadow-lg transition-all backdrop-blur-md">
                  <X size={24} className="stroke-[2.5]" />
                </Button>
                <Button
                  onClick={handleSubmit}
                  disabled={isSaving}
                  className="min-w-0 max-w-full bg-white text-slate-950 hover:bg-slate-100 rounded-lg px-5 md:px-8 lg:px-12 py-4 md:py-5 font-black tracking-[2px] md:tracking-[3px] text-xs flex items-center gap-3 md:gap-4 shadow-[0_25px_50px_rgba(0,0,0,0.15)] h-[64px] whitespace-nowrap">
                  {isSaving ? (
                    "UPDATING..."
                  ) : (
                    <>
                      <Save size={20} /> SAVE CHANGES
                    </>
                  )}
                </Button>
              </div>
            )}
          </div>
        </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Main Info Card */}
        <div className="lg:col-span-2 space-y-6">
          <Card className="p-5 md:p-6 border border-slate-100 shadow-xs rounded-2xl">
            <h3 className="text-lg font-black text-slate-900 mb-5 border-b border-slate-100 pb-3">
              Business Profile
            </h3>

            <form className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 md:gap-5">
                <div className="space-y-3">
                  <label className="text-xs font-black uppercase tracking-widest text-slate-600 ml-1">
                    Seller Identity
                  </label>
                  <div className="relative group">
                    <div className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-slate-900 transition-colors">
                      <User size={16} />
                    </div>
                    <input
                      type="text"
                      name="name"
                      value={formData.name}
                      onChange={handleChange}
                      disabled={!isEditing}
                      className="w-full pl-11 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold text-slate-700 outline-none focus:bg-white focus:border-slate-300 transition-all disabled:opacity-70"
                    />
                  </div>
                </div>

                <div className="space-y-3">
                  <label className="text-xs font-black uppercase tracking-widest text-slate-600 ml-1">
                    Store Name
                  </label>
                  <div className="relative group">
                    <div className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-300 group-focus-within:text-slate-900 transition-colors">
                      <Store size={18} />
                    </div>
                    <input
                      type="text"
                      name="shopName"
                      value={formData.shopName}
                      onChange={handleChange}
                      disabled={!isEditing}
                      className="w-full pl-11 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold text-slate-700 outline-none focus:bg-white focus:border-slate-300 transition-all disabled:opacity-70"
                    />
                  </div>
                </div>

                <div className="space-y-3">
                  <label className="text-xs font-black uppercase tracking-widest text-slate-600 ml-1">
                    Preparation Time (Minutes)
                  </label>
                  <div className="relative group">
                    <div className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-300 group-focus-within:text-slate-900 transition-colors">
                      <Clock size={18} />
                    </div>
                    <input
                      type="number"
                      name="preparationTime"
                      value={formData.preparationTime}
                      onChange={handleChange}
                      disabled={!isEditing}
                      placeholder="e.g. 10"
                      className="w-full pl-11 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold text-slate-700 outline-none focus:bg-white focus:border-slate-300 transition-all disabled:opacity-70"
                    />
                  </div>
                </div>

                <div className="space-y-3">
                  <label className="text-xs font-black uppercase tracking-widest text-slate-600 ml-1">
                    Contact Number
                  </label>
                  <div className="relative group">
                    <div className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-300 group-focus-within:text-slate-900 transition-colors">
                      <Phone size={18} />
                    </div>
                    <input
                      type="tel"
                      name="phone"
                      value={formData.phone}
                      onChange={handleChange}
                      disabled={!isEditing}
                      className="w-full pl-11 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold text-slate-700 outline-none focus:bg-white focus:border-slate-300 transition-all disabled:opacity-70"
                    />
                  </div>
                </div>

                <div className="space-y-3">
                  <label className="text-xs font-black uppercase tracking-widest text-slate-600 ml-1">
                    Email Address
                  </label>
                  <div className="relative group">
                    <div className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-300">
                      <Mail size={18} />
                    </div>
                    <input
                      type="email"
                      name="email"
                      value={formData.email}
                      onChange={handleChange}
                      disabled={!isEditing}
                      className="w-full pl-11 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold text-slate-700 outline-none focus:bg-white focus:border-slate-300 transition-all disabled:opacity-70"
                    />
                  </div>
                </div>

              </div>
            </form>
          </Card>

          {/* Storefront Experience & Hero Video Card */}
          <Card className="p-5 md:p-6 border border-slate-100 shadow-xs rounded-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 mb-5">
              <div>
                <h3 className="text-lg font-black text-slate-900 flex items-center gap-2">
                  <Film size={20} className="text-brand-600" />
                  Storefront Experience & Media
                </h3>
                <p className="text-xs text-slate-500 font-medium mt-0.5">
                  Customize the background video and dining category shown on your store page
                </p>
              </div>
              <span className="hidden sm:inline-flex px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                Customer Storefront
              </span>
            </div>

            <div className="space-y-6">
              {/* Storefront Video Section */}
              <div>
                <label className="text-xs font-black uppercase tracking-widest text-slate-600 mb-2 block">
                  Storefront Hero Video
                </label>
                <input
                  ref={videoInputRef}
                  type="file"
                  accept="video/mp4,video/webm,video/*"
                  onChange={handleVideoUpload}
                  className="hidden"
                />

                {formData.storefrontVideo ? (
                  <div className="space-y-3">
                    <div className="relative rounded-2xl overflow-hidden bg-black aspect-video max-h-60 border border-slate-800 shadow-inner group">
                      <video
                        src={formData.storefrontVideo}
                        controls
                        muted
                        loop
                        playsInline
                        className="w-full h-full object-cover"
                      />
                      <div className="absolute top-2 right-2 flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => videoInputRef.current?.click()}
                          disabled={isUploadingVideo}
                          className="px-3 py-1.5 rounded-lg bg-black/70 hover:bg-black text-white text-xs font-bold backdrop-blur-md transition-all flex items-center gap-1.5 border border-white/20"
                        >
                          <Upload size={13} />
                          {isUploadingVideo ? "Uploading..." : "Replace"}
                        </button>
                        <button
                          type="button"
                          onClick={handleRemoveStorefrontVideo}
                          className="p-1.5 rounded-lg bg-red-600/80 hover:bg-red-600 text-white backdrop-blur-md transition-all"
                          title="Remove video"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                    <p className="text-[11px] text-slate-400">
                      This looping background video plays in the hero banner of your public storefront page.
                    </p>
                  </div>
                ) : (
                  <div
                    onClick={() => !isUploadingVideo && videoInputRef.current?.click()}
                    className={`border-2 border-dashed border-slate-200 hover:border-brand-500 rounded-2xl p-6 text-center cursor-pointer transition-all bg-slate-50/50 hover:bg-brand-50/30 flex flex-col items-center justify-center ${
                      isUploadingVideo ? "opacity-60 cursor-not-allowed" : ""
                    }`}
                  >
                    <div className="w-12 h-12 rounded-full bg-brand-50 text-brand-600 flex items-center justify-center mb-3">
                      {isUploadingVideo ? (
                        <div className="w-6 h-6 border-2 border-brand-600 border-t-transparent rounded-full animate-spin" />
                      ) : (
                        <Video size={24} />
                      )}
                    </div>
                    <p className="text-sm font-bold text-slate-800">
                      {isUploadingVideo ? "Uploading and optimizing video..." : "Upload Storefront Background Video"}
                    </p>
                    <p className="text-xs text-slate-500 mt-1 max-w-sm">
                      Recommended: Short 5-15 sec looping video of your kitchen, ambiance, or signature dish (MP4/WebM, up to 80MB).
                    </p>
                  </div>
                )}
              </div>

              {/* Food Preference Selection */}
              <div>
                <label className="text-xs font-black uppercase tracking-widest text-slate-600 mb-2 block">
                  Store Dining Theme / Food Type
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {[
                    { key: "PURE_VEG", label: "Pure Veg 🌿", desc: "100% Vegetarian menu" },
                    { key: "NON_VEG", label: "Non-Veg 🍗", desc: "Non-vegetarian dishes" },
                    { key: "BOTH", label: "Veg & Non-Veg 🍽", desc: "Serving both varieties" },
                  ].map((item) => {
                    const isSelected = (formData.foodType || "BOTH") === item.key;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={async () => {
                          setFormData((prev) => ({ ...prev, foodType: item.key }));
                          try {
                            await sellerApi.updateProfile({ foodType: item.key });
                            setProfile((prev) => ({ ...prev, foodType: item.key }));
                            toast.success(`Dining theme set to ${item.label}`);
                          } catch (err) {
                            toast.error("Failed to update dining theme");
                          }
                        }}
                        className={`p-3.5 rounded-xl border text-left transition-all relative ${
                          isSelected
                            ? "border-emerald-600 bg-emerald-50/60 ring-2 ring-emerald-500/20 shadow-xs"
                            : "border-slate-200 bg-slate-50/40 hover:bg-slate-50 hover:border-slate-300"
                        }`}
                      >
                        <div className="flex items-center justify-between mb-1">
                          <span className={`text-sm font-black ${isSelected ? "text-emerald-900" : "text-slate-800"}`}>
                            {item.label}
                          </span>
                          {isSelected && <Check size={16} className="text-emerald-600" />}
                        </div>
                        <p className="text-[11px] text-slate-500 font-medium">{item.desc}</p>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </Card>

          {/* Legal & Tax Details Card */}
          <Card className="p-8 border-none shadow-[0_20px_50px_rgba(0,0,0,0.05)] rounded-lg">
            <h3 className="text-xl font-black text-slate-900 mb-8 border-b border-slate-50 pb-4">
              Legal & Tax Information
            </h3>
            <form className="space-y-8">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                <div className="space-y-3">
                  <label className="text-xs font-black uppercase tracking-widest text-slate-600 ml-1">
                    Category
                  </label>
                  <div className="relative group">
                    <div className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-300 group-focus-within:text-slate-900 transition-colors">
                      <Briefcase size={18} />
                    </div>
                    <input
                      type="text"
                      name="category"
                      value={formData.category}
                      onChange={handleChange}
                      disabled={!isEditing}
                      className="w-full pl-11 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold text-slate-700 outline-none focus:bg-white focus:border-slate-300 transition-all disabled:opacity-70"
                    />
                  </div>
                </div>

                <div className="space-y-3">
                  <label className="text-xs font-black uppercase tracking-widest text-slate-600 ml-1 flex items-center gap-2">
                    GSTIN
                    {(() => {
                      const v = gstVerificationOf(profile);
                      return v ? (
                        <span className={`rounded-full border px-2 py-0.5 text-[9px] font-bold normal-case tracking-normal ${v.className}`}>
                          {v.label}
                        </span>
                      ) : null;
                    })()}
                  </label>
                  <div className="relative group">
                    <div className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-300 group-focus-within:text-slate-900 transition-colors">
                      <FileCheck size={18} />
                    </div>
                    <input
                      type="text"
                      name="gstin"
                      value={formData.gstin}
                      onChange={handleChange}
                      disabled={!isEditing}
                      maxLength={15}
                      placeholder="Leave empty if not GST registered"
                      className="w-full pl-11 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold text-slate-700 outline-none focus:bg-white focus:border-slate-300 transition-all disabled:opacity-70 uppercase"
                    />
                  </div>
                  {profile?.gstVerification?.status === "REJECTED" && profile.gstVerification.remarks && (
                    <p className="ml-1 text-[11px] font-semibold text-rose-600">Rejected: {profile.gstVerification.remarks}</p>
                  )}
                  {isEditing && (
                    <p className="ml-1 text-[11px] font-medium text-slate-500">
                      A changed GSTIN is checked again by our team. Until it is verified, new orders are billed without GST.
                    </p>
                  )}
                </div>

                <div className="space-y-3">
                  <label className="text-xs font-black uppercase tracking-widest text-slate-600 ml-1">
                    FSSAI Licence Number
                  </label>
                  <div className="relative group">
                    <div className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-300 group-focus-within:text-slate-900 transition-colors">
                      <FileCheck size={18} />
                    </div>
                    <input
                      type="text"
                      name="fssaiNumber"
                      inputMode="numeric"
                      maxLength={14}
                      value={formData.fssaiNumber || ""}
                      onChange={(e) => setFormData((prev) => ({ ...prev, fssaiNumber: e.target.value.replace(/\D/g, "").slice(0, 14) }))}
                      disabled={!isEditing}
                      placeholder="14 digits (required for food sellers)"
                      className="w-full pl-11 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold text-slate-700 outline-none focus:bg-white focus:border-slate-300 transition-all disabled:opacity-70"
                    />
                  </div>
                </div>

                {profile?.businessType === "RESTAURANT" && (
                  <div className="space-y-3">
                    <label className="text-xs font-black uppercase tracking-widest text-slate-600 ml-1">
                      Packaging Charge per Order (₹)
                    </label>
                    <div className="relative group">
                      <div className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-300 group-focus-within:text-slate-900 transition-colors">
                        <Briefcase size={18} />
                      </div>
                      <input
                        type="number"
                        name="packagingCharge"
                        min={0}
                        max={1000}
                        step="0.5"
                        value={formData.packagingCharge || ""}
                        onChange={(e) => setFormData((prev) => ({ ...prev, packagingCharge: e.target.value }))}
                        disabled={!isEditing}
                        placeholder="0"
                        className="w-full pl-11 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold text-slate-700 outline-none focus:bg-white focus:border-slate-300 transition-all disabled:opacity-70"
                      />
                    </div>
                    <p className="ml-1 text-[11px] font-medium text-slate-500">
                      Added to each order without GST; 5% GST is added on top. Paid to you, less commission.
                    </p>
                  </div>
                )}

                <div className="space-y-3">
                  <label className="text-xs font-black uppercase tracking-widest text-slate-600 ml-1">
                    PAN Number
                  </label>
                  <div className="relative group">
                    <div className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-300 group-focus-within:text-slate-900 transition-colors">
                      <FileText size={18} />
                    </div>
                    <input
                      type="text"
                      name="panNumber"
                      value={formData.panNumber}
                      onChange={handleChange}
                      disabled={!isEditing}
                      className="w-full pl-11 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold text-slate-700 outline-none focus:bg-white focus:border-slate-300 transition-all disabled:opacity-70"
                    />
                  </div>
                </div>

                <div className="space-y-3">
                  <label className="text-xs font-black uppercase tracking-widest text-slate-600 ml-1">
                    CIN Number
                  </label>
                  <div className="relative group">
                    <div className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-300 group-focus-within:text-slate-900 transition-colors">
                      <Landmark size={18} />
                    </div>
                    <input
                      type="text"
                      name="cinNumber"
                      value={formData.cinNumber}
                      onChange={handleChange}
                      disabled={!isEditing}
                      className="w-full pl-11 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold text-slate-700 outline-none focus:bg-white focus:border-slate-300 transition-all disabled:opacity-70"
                    />
                  </div>
                </div>

                <div className="space-y-3">
                  <label className="text-xs font-black uppercase tracking-widest text-slate-600 ml-1">
                    Trade License Number
                  </label>
                  <div className="relative group">
                    <div className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-300 group-focus-within:text-slate-900 transition-colors">
                      <FileCheck size={18} />
                    </div>
                    <input
                      type="text"
                      name="tradeLicenseNumber"
                      value={formData.tradeLicenseNumber}
                      onChange={handleChange}
                      disabled={!isEditing}
                      className="w-full pl-11 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold text-slate-700 outline-none focus:bg-white focus:border-slate-300 transition-all disabled:opacity-70"
                    />
                  </div>
                </div>

                <div className="space-y-3 md:col-span-2">
                  <label className="text-xs font-black uppercase tracking-widest text-slate-600 ml-1">
                    Description
                  </label>
                  <div className="relative group">
                    <textarea
                      name="description"
                      value={formData.description}
                      onChange={handleChange}
                      disabled={!isEditing}
                      rows={3}
                      className="w-full px-6 py-4 bg-slate-50 border-2 border-transparent rounded-lg text-sm font-bold text-slate-700 outline-none focus:bg-white focus:border-slate-100 transition-all disabled:opacity-70"
                    />
                  </div>
                </div>
              </div>
            </form>
          </Card>

          {/* Uploaded Documents Card */}
          <Card className="p-8 border-none shadow-[0_20px_50px_rgba(0,0,0,0.05)] rounded-lg">
            <h3 className="text-xl font-black text-slate-900 mb-8 border-b border-slate-50 pb-4">
              Uploaded Documents
            </h3>
            {Object.keys(formData.documents || {}).length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {Object.entries(formData.documents).map(([key, url]) => {
                  // Format the key to a readable label
                  const label = key
                    .replace(/([A-Z])/g, " $1")
                    .replace(/^./, (str) => str.toUpperCase());
                  
                  // Scroll locking is now handled at the top level

    return (
                    <a
                      key={key}
                      href={url}
                      target="_blank"
                      rel="noreferrer"
                      className="flex flex-col gap-2 p-4 border border-slate-100 rounded-xl hover:border-slate-300 hover:bg-slate-50 transition-all group"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-bold text-slate-700">{label}</span>
                        <FileText size={16} className="text-slate-400 group-hover:text-brand-600 transition-colors" />
                      </div>
                      <span className="text-xs text-slate-400 truncate">{url}</span>
                    </a>
                  );
                })}
              </div>
            ) : (
              <p className="text-sm text-slate-500 italic">No documents uploaded.</p>
            )}
          </Card>

          {/* Bank & UPI Details Card */}
          <Card className="p-8 border-none shadow-[0_20px_50px_rgba(0,0,0,0.05)] rounded-lg">
            <div className="flex items-center justify-between mb-2 border-b border-slate-50 pb-4">
              <h3 className="text-xl font-black text-slate-900">
                Bank & UPI Details
              </h3>
              {!bankEditing ? (
                <button
                  type="button"
                  onClick={handleStartBankEdit}
                  className="flex items-center gap-2 text-xs font-black uppercase tracking-widest text-slate-600 hover:text-brand-600 transition-colors"
                >
                  <Lock size={14} /> Edit
                </button>
              ) : (
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={handleCancelBankEdit}
                    disabled={isSavingBank}
                    className="text-xs font-black uppercase tracking-widest text-slate-500 hover:text-slate-800 transition-colors"
                  >
                    Cancel
                  </button>
                  <Button
                    onClick={handleSaveBankDetails}
                    disabled={isSavingBank}
                    className="px-4 py-2 text-xs font-black uppercase tracking-widest"
                  >
                    {isSavingBank ? "Saving..." : "Save"}
                  </Button>
                </div>
              )}
            </div>
            <p className="text-xs text-slate-400 font-medium mb-6 flex items-center gap-1.5">
              <Lock size={12} /> OTP verification is required before these details can be changed.
            </p>
            <div className="space-y-8">
              {/* Bank Details */}
              <div className="space-y-4">
                <h4 className="text-sm font-black text-slate-800 border-b border-slate-100 pb-2">Bank Account</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  <div className="space-y-2">
                    <label className="text-xs font-black uppercase tracking-widest text-slate-600 ml-1">Bank Name</label>
                    <input
                      type="text"
                      name="bankDetails.bankName"
                      value={formData.bankDetails?.bankName || ""}
                      onChange={handleChange}
                      disabled={!bankEditing}
                      className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold text-slate-700 outline-none focus:bg-white focus:border-slate-300 transition-all disabled:opacity-70"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-xs font-black uppercase tracking-widest text-slate-600 ml-1">Account Holder Name</label>
                    <input
                      type="text"
                      name="bankDetails.accountHolderName"
                      value={formData.bankDetails?.accountHolderName || ""}
                      onChange={handleChange}
                      disabled={!bankEditing}
                      className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold text-slate-700 outline-none focus:bg-white focus:border-slate-300 transition-all disabled:opacity-70"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-xs font-black uppercase tracking-widest text-slate-600 ml-1">Account Number</label>
                    <input
                      type="text"
                      name="bankDetails.accountNumber"
                      value={formData.bankDetails?.accountNumber || ""}
                      onChange={handleChange}
                      disabled={!bankEditing}
                      className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold text-slate-700 outline-none focus:bg-white focus:border-slate-300 transition-all disabled:opacity-70"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-xs font-black uppercase tracking-widest text-slate-600 ml-1">IFSC Code</label>
                    <input
                      type="text"
                      name="bankDetails.ifscCode"
                      value={formData.bankDetails?.ifscCode || ""}
                      onChange={handleChange}
                      disabled={!bankEditing}
                      className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold text-slate-700 outline-none focus:bg-white focus:border-slate-300 transition-all disabled:opacity-70"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-xs font-black uppercase tracking-widest text-slate-600 ml-1">Account Type</label>
                    <select
                      name="bankDetails.accountType"
                      value={formData.bankDetails?.accountType || "Savings"}
                      onChange={handleChange}
                      disabled={!bankEditing}
                      className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold text-slate-700 outline-none focus:bg-white focus:border-slate-300 transition-all disabled:opacity-70"
                    >
                      <option value="Savings">Savings</option>
                      <option value="Current">Current</option>
                    </select>
                  </div>
                  <div className="space-y-2">
                    <label className="text-xs font-black uppercase tracking-widest text-slate-600 ml-1">Cancelled Cheque</label>
                    {formData.bankDetails?.cancelledChequeImage ? (
                      <div className="flex items-center gap-4">
                        <a href={formData.bankDetails.cancelledChequeImage} target="_blank" rel="noreferrer" className="text-sm font-bold text-brand-600 hover:underline flex-1 truncate">
                          View Uploaded Cheque
                        </a>
                        {bankEditing && (
                          <label
                            className="cursor-pointer bg-slate-100 text-slate-600 hover:bg-slate-200 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors"
                            onClick={async (e) => {
                                if (window.flutter_inappwebview?.callHandler) {
                                    e.preventDefault();
                                    const file = await openFlutterCamera();
                                    if (file) await processBankFile(file, "cheque");
                                }
                            }}
                          >
                            Change
                            <input type="file" className="hidden" accept="image/*" onChange={(e) => handleBankUpload(e, "cheque")} />
                          </label>
                        )}
                      </div>
                    ) : (
                      <div className="flex items-center gap-4">
                        <span className="text-sm text-slate-400 italic flex-1">Not uploaded</span>
                        {bankEditing && (
                          <label
                            className="cursor-pointer bg-slate-100 text-slate-600 hover:bg-slate-200 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors"
                            onClick={async (e) => {
                                if (window.flutter_inappwebview?.callHandler) {
                                    e.preventDefault();
                                    const file = await openFlutterCamera();
                                    if (file) await processBankFile(file, "cheque");
                                }
                            }}
                          >
                            Upload
                            <input type="file" className="hidden" accept="image/*" onChange={(e) => handleBankUpload(e, "cheque")} />
                          </label>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* UPI Details */}
              <div className="space-y-4 pt-4">
                <h4 className="text-sm font-black text-slate-800 border-b border-slate-100 pb-2">UPI Details</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  <div className="space-y-2">
                    <label className="text-xs font-black uppercase tracking-widest text-slate-600 ml-1">UPI ID</label>
                    <input
                      type="text"
                      name="upiDetails.upiId"
                      value={formData.upiDetails?.upiId || ""}
                      onChange={handleChange}
                      disabled={!bankEditing}
                      className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold text-slate-700 outline-none focus:bg-white focus:border-slate-300 transition-all disabled:opacity-70"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-xs font-black uppercase tracking-widest text-slate-600 ml-1">QR Code</label>
                    {formData.upiDetails?.qrCodeImage ? (
                      <div className="flex items-center gap-4">
                        <a href={formData.upiDetails.qrCodeImage} target="_blank" rel="noreferrer" className="text-sm font-bold text-brand-600 hover:underline flex-1 truncate">
                          View QR Code
                        </a>
                        {bankEditing && (
                          <label
                            className="cursor-pointer bg-slate-100 text-slate-600 hover:bg-slate-200 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors"
                            onClick={async (e) => {
                                if (window.flutter_inappwebview?.callHandler) {
                                    e.preventDefault();
                                    const file = await openFlutterCamera();
                                    if (file) await processBankFile(file, "qr");
                                }
                            }}
                          >
                            Change
                            <input type="file" className="hidden" accept="image/*" onChange={(e) => handleBankUpload(e, "qr")} />
                          </label>
                        )}
                      </div>
                    ) : (
                      <div className="flex items-center gap-4">
                        <span className="text-sm text-slate-400 italic flex-1">Not uploaded</span>
                        {bankEditing && (
                          <label
                            className="cursor-pointer bg-slate-100 text-slate-600 hover:bg-slate-200 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors"
                            onClick={async (e) => {
                                if (window.flutter_inappwebview?.callHandler) {
                                    e.preventDefault();
                                    const file = await openFlutterCamera();
                                    if (file) await processBankFile(file, "qr");
                                }
                            }}
                          >
                            Upload
                            <input type="file" className="hidden" accept="image/*" onChange={(e) => handleBankUpload(e, "qr")} />
                          </label>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </Card>


        </div>

        {/* Sidebar Card */}
        <div className="space-y-6">
          <Card className="p-6 border-none shadow-[0_20px_50px_rgba(0,0,0,0.05)] rounded-3xl bg-gradient-to-br from-slate-900 via-slate-900/95 to-slate-800 text-white">
            <h4 className="text-[10px] font-black uppercase tracking-[4px] text-white/40 mb-6">
              Security & Trust
            </h4>
            <div className="space-y-6">
              <div className="flex items-center gap-4">
                <div className="h-10 w-10 rounded-xl bg-white/10 flex items-center justify-center">
                  <Shield size={20} className="text-white" />
                </div>
                <div>
                  <p className="text-xs font-black uppercase tracking-widest text-white/60">
                    Verification
                  </p>
                  <p className="text-sm font-bold">
                    {profile?.isVerified
                      ? "Verified Merchant"
                      : "Verification Pending"}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-4">
                <div className="h-10 w-10 rounded-xl bg-white/10 flex items-center justify-center">
                  <Rocket size={20} className="text-white" />
                </div>
                <div>
                  <p className="text-xs font-black uppercase tracking-widest text-white/60">
                    Partner Tier
                  </p>
                  <p className="text-sm font-bold">Standard Growth</p>
                </div>
              </div>
              <div className="flex items-center gap-4">
                <div className="h-10 w-10 rounded-xl bg-white/10 flex items-center justify-center">
                  <Globe size={20} className="text-white" />
                </div>
                <div>
                  <p className="text-xs font-black uppercase tracking-widest text-white/60">
                    Region
                  </p>
                  <p className="text-sm font-bold">Pan India Reach</p>
                </div>
              </div>
            </div>
          </Card>
        </div>
      </div>

      {/* Bank/UPI OTP Verification Modal */}
      <Modal
        isOpen={bankOtpModalOpen}
        onClose={() => setBankOtpModalOpen(false)}
        title="Verify It's You"
      >
        <div className="space-y-5">
          <div className="flex items-start gap-3 bg-slate-50 border border-slate-100 rounded-xl p-4">
            <Lock size={18} className="text-slate-500 mt-0.5 shrink-0" />
            <p className="text-sm text-slate-600 font-medium">
              For your security, changing bank account or UPI details requires OTP
              verification.
              {bankOtpSent && bankMaskedTarget && (
                <> An OTP was sent to <span className="font-black text-slate-900">{bankMaskedTarget}</span>.</>
              )}
            </p>
          </div>

          {isSendingBankOtp ? (
            <div className="flex items-center justify-center py-6">
              <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-slate-900"></div>
            </div>
          ) : (
            <>
              <div className="space-y-2">
                <label className="text-xs font-black uppercase tracking-widest text-slate-600 ml-1">
                  Enter OTP
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={4}
                  value={bankOtpValue}
                  onChange={(e) => setBankOtpValue(e.target.value.replace(/[^0-9]/g, "").slice(0, 4))}
                  placeholder="4-digit OTP"
                  className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-base font-bold tracking-widest text-center text-slate-800 outline-none focus:bg-white focus:border-slate-300 transition-all"
                />
              </div>

              <div className="flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={handleSendBankOtp}
                  disabled={isSendingBankOtp}
                  className="text-xs font-black uppercase tracking-widest text-slate-500 hover:text-slate-800 transition-colors"
                >
                  Resend OTP
                </button>
                <Button
                  onClick={handleVerifyBankOtp}
                  disabled={isVerifyingBankOtp || bankOtpValue.length !== 4}
                  className="px-6 py-2.5 text-xs font-black uppercase tracking-widest"
                >
                  {isVerifyingBankOtp ? "Verifying..." : "Verify"}
                </Button>
              </div>
            </>
          )}
        </div>
      </Modal>
      <PrinterSettingsModal
        open={isPrinterSettingsOpen}
        onClose={() => setIsPrinterSettingsOpen(false)}
        onSave={setPrinterSettings}
      />
    </div>
  );
};

export default SellerProfile;

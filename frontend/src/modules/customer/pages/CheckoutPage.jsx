import React, { useState, useEffect, useRef, useMemo } from "react";
import { Link, useNavigate } from "react-router-dom";
import Lottie from "lottie-react";
import { useInViewAnimation } from "@/core/hooks/useInViewAnimation";
import { useCart } from "../context/CartContext";
import { useAuth } from "../../../core/context/AuthContext";
import { useWishlist } from "../context/WishlistContext";
import { customerApi } from "../services/customerApi";
import { useLocation as useAppLocation } from "../context/LocationContext";
import { applyCloudinaryTransform } from "@/core/utils/imageUtils";
import {
  MapPin,
  Clock,
  CreditCard,
  Banknote,
  ChevronRight,
  ChevronLeft,
  Share2,
  Gift,
  ShoppingBag,
  ChevronDown,
  ChevronUp,
  Heart,
  Truck,
  Tag,
  Sparkles,
  Plus,
  Minus,
  Search,
  X,
  Clipboard,
  Check,
  Contact2,
  Wallet,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { motion, AnimatePresence } from "framer-motion";
import { useToast } from "@shared/components/ui/Toast";
import { useSettings } from "@core/context/SettingsContext";
import SlideToPay from "../components/shared/SlideToPay";
import PaymentChoiceModal from "./checkout/components/PaymentChoiceModal";
import { resolvePaymentFlow, toPaymentMode, walletAmountForOrder } from "@shared/utils/paymentChoice";
import { openRazorpayCheckout } from "@/shared/utils/razorpayCheckout";
import { getCachedGeocode, setCachedGeocode } from "@/core/utils/geocodeCache";
import {
  getOrderSocket,
  joinOrderRoom,
  leaveOrderRoom,
  onOrderStatusUpdate,
} from "@/core/services/orderSocket";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";


// Sub-components
import CheckoutAddressSection from "./checkout/components/CheckoutAddressSection";
import DeliveryRegionConfirm from "./checkout/components/DeliveryRegionConfirm";
import { deliveryRegionProblem, extractPincode, stateCodeOf, stateNameOf } from "@shared/utils/indianStates";
import MapPicker from "@/shared/components/MapPicker";
import { mapPickerGeocodeFn } from "@/core/services/mapsApi";

import CheckoutCartSummary from "./checkout/components/CheckoutCartSummary";
import CheckoutPricingBreakdown from "./checkout/components/CheckoutPricingBreakdown";
import CheckoutPaymentSelector from "./checkout/components/CheckoutPaymentSelector";
import CheckoutCouponSection from "./checkout/components/CheckoutCouponSection";
import CheckoutRecommendedProducts from "./checkout/components/CheckoutRecommendedProducts";
import CheckoutWishlistSection from "./checkout/components/CheckoutWishlistSection";
import CheckoutOrderSuccess from "./checkout/components/CheckoutOrderSuccess";
import CouponCelebrationModal from "../components/checkout/CouponCelebrationModal";

// currentLocation starts as a {latitude:0, longitude:0} placeholder before
// geolocation resolves, and 0 passes Number.isFinite() — so it must be
// excluded explicitly, not just checked for presence, or coupon zone
// eligibility gets evaluated against "the middle of the ocean".
function resolveCouponLocation(currentAddress, currentLocation) {
  const lat = currentAddress?.location?.lat ?? currentLocation?.latitude;
  const lng = currentAddress?.location?.lng ?? currentLocation?.longitude;
  const hasLoc = Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0);
  return hasLoc ? { lat, lng } : {};
}

const CheckoutPage = () => {
  const {
    cart,
    addToCart,
    cartTotal,
    cartCount,
    updateQuantity,
    removeFromCart,
    clearCart,
  } = useCart();
  const { wishlist, addToWishlist, fetchFullWishlist, isFullDataFetched } =
    useWishlist();
  const { showToast } = useToast();
  const { user, isAuthenticated } = useAuth();
  const { settings } = useSettings();

  const wishlistSectionRef = useRef(null);
  const wishlistFetchedRef = useRef(false);

  // Scroll to top on mount
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  // useInViewAnimation for floating/particle animation containers
  const { ref: emptyCartAnimRef, isVisible: emptyCartVisible } = useInViewAnimation();

  // Lazy-load wishlist via IntersectionObserver
  useEffect(() => {
    if (!isAuthenticated) return;
    if (!("IntersectionObserver" in window)) {
      if (!wishlistFetchedRef.current) {
        wishlistFetchedRef.current = true;
        fetchFullWishlist();
      }
      return;
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && !wishlistFetchedRef.current) {
          wishlistFetchedRef.current = true;
          fetchFullWishlist();
          observer.disconnect();
        }
      },
      { rootMargin: "200px" }
    );

    if (wishlistSectionRef.current) observer.observe(wishlistSectionRef.current);
    return () => observer.disconnect();
  }, [isAuthenticated]);

  const appName = settings?.appName || "App";
  const {
    savedAddresses: locationSavedAddresses,
    currentLocation,
    refreshLocation,
    isFetchingLocation,
    updateLocation,
    refreshAddresses,
    isServiceOff,
    openZoneOffModal,
  } = useAppLocation();

  useEffect(() => {
    if (isAuthenticated && refreshAddresses) {
      refreshAddresses();
    }
  }, [isAuthenticated, refreshAddresses]);
  const navigate = useNavigate();

  // State management
  const [currentStep, setCurrentStep] = useState(1);
  const [selectedTimeSlot, setSelectedTimeSlot] = useState("now");
  // No default: the customer chooses Online / COD in a popup when they slide to place the order
  // (they may also tap one in the list beforehand, which is only used to pre-highlight the popup).
  const [selectedPayment, setSelectedPayment] = useState(null);
  const [isPaymentChoiceOpen, setIsPaymentChoiceOpen] = useState(false);
  const [selectedTip, setSelectedTip] = useState(0);
  const [showAllCartItems, setShowAllCartItems] = useState(false);
  const [isPlacingOrder, setIsPlacingOrder] = useState(false);
  const [isLocatingForOrder, setIsLocatingForOrder] = useState(false);
  const [isMapPinModalOpen, setIsMapPinModalOpen] = useState(false);
  // True when the customer explicitly dropped a pin on the map for THIS order — that pin
  // must win over the automatic live-GPS re-fetch in handlePlaceOrder, otherwise picking
  // an exact spot (e.g. a specific gate/entrance) would be pointless.
  const [manualPinSelected, setManualPinSelected] = useState(false);
  const [selectedCoupon, setSelectedCoupon] = useState(null);
  const [isAddressModalOpen, setIsAddressModalOpen] = useState(false);
  const [isResolvingAddressCoords, setIsResolvingAddressCoords] = useState(false);
  const [isCouponModalOpen, setIsCouponModalOpen] = useState(false);
  const [appliedOfferCelebration, setAppliedOfferCelebration] = useState(null);
  const [useWallet, setUseWallet] = useState(false);
  const [walletAmountToUse, setWalletAmountToUse] = useState(0);
  const [showSuccess, setShowSuccess] = useState(false);
  const [orderId, setOrderId] = useState(null);
  const [pricingPreview, setPricingPreview] = useState(null);
  const [isPreviewLoading, setIsPreviewLoading] = useState(false);
  const [isLocationUnavailableModalOpen, setIsLocationUnavailableModalOpen] = useState(false);
  const [locationUnavailableMessage, setLocationUnavailableMessage] = useState("");
  const postOrderNavigateRef = useRef(null);
  const previewDebounceRef = useRef(null);
  const celebratedAutoOfferRef = useRef(null);
  const [currentAddress, setCurrentAddress] = useState({
    type: "Home",
    name: "",
    address: "",
    landmark: "",
    city: "",
    state: "",
    phone: "",
  });
  const [isEditAddressOpen, setIsEditAddressOpen] = useState(false);
  const [editAddressForm, setEditAddressForm] = useState({
    type: "Home",
    name: "",
    address: "",
    landmark: "",
    city: "",
    state: "",
    phone: "",
    location: null,
  });

  // Automatically pre-fill name/phone from the logged-in user if available
  useEffect(() => {
    if (user && !currentAddress.name && !currentAddress.phone) {
      const defaultName = user.name || "";
      const defaultPhone = user.phone || "";
      setCurrentAddress(prev => ({ ...prev, name: defaultName, phone: defaultPhone }));
      setEditAddressForm(prev => ({ ...prev, name: defaultName, phone: defaultPhone }));
    }
  }, [user]);

  // Live GPS is the default delivery address. Saved addresses are available through
  // "Change", but must never win a race against a location fix that is still being
  // resolved when checkout first opens.
  useEffect(() => {
    const isValidCurrent =
      currentLocation &&
      currentLocation.name &&
      currentLocation.name !== "Locating..." &&
      currentLocation.name !== "Please select your location" &&
      Number.isFinite(currentLocation.latitude) &&
      Number.isFinite(currentLocation.longitude) &&
      (currentLocation.latitude !== 0 || currentLocation.longitude !== 0);

    if (isValidCurrent) {
      // Do not replace an exact map pin. A pin is the one deliberate exception
      // to the live-location default for this checkout.
      if (!manualPinSelected) {
        setCurrentAddress((prev) => ({
          ...prev,
          type: "Other",
          address: currentLocation.name,
          landmark: "",
          city: [currentLocation.city, currentLocation.pincode]
            .filter(Boolean)
            .join(" - "),
          state: currentLocation.state || "",
          location: {
            lat: currentLocation.latitude,
            lng: currentLocation.longitude,
          },
        }));
      }
    }
  }, [currentLocation, manualPinSelected]);
  const [showRecipientForm, setShowRecipientForm] = useState(false);
  const [recipientData, setRecipientData] = useState({
    completeAddress: "",
    landmark: "",
    state: "",
    pincode: "",
    name: "",
    phone: "",
  });
  const [savedRecipient, setSavedRecipient] = useState(null);
  // Delivery State + PIN the customer confirms (GST Place of Supply). Filled in from the
  // recipient or the location until the customer edits it.
  const [deliveryRegion, setDeliveryRegion] = useState({ stateCode: "", pincode: "", touched: false });
  const [showRegionError, setShowRegionError] = useState(false);
  useEffect(() => {
    if (deliveryRegion.touched) return;
    const source = savedRecipient
      ? { state: savedRecipient.state, pincode: savedRecipient.pincode }
      : manualPinSelected
        ? { state: currentAddress.state, pincode: extractPincode(currentAddress.city) }
        : { stateCode: currentLocation?.stateCode, state: currentLocation?.state, pincode: currentLocation?.pincode };
    const next = {
      stateCode: stateCodeOf(source.stateCode) || stateCodeOf(source.state) || "",
      pincode: String(source.pincode || "").trim(),
      touched: false,
    };
    setDeliveryRegion((prev) =>
      prev.stateCode === next.stateCode && prev.pincode === next.pincode ? prev : next,
    );
  }, [savedRecipient, manualPinSelected, currentAddress.state, currentAddress.city, currentLocation, deliveryRegion.touched]);

  // A different recipient or map pin is a new address: fill the State / PIN from it again.
  useEffect(() => {
    setDeliveryRegion((prev) => (prev.touched ? { ...prev, touched: false } : prev));
  }, [savedRecipient, manualPinSelected]);

  const regionProblem = () => deliveryRegionProblem(deliveryRegion);
  // Stops at the address step when the State / PIN is missing or does not match.
  const blockOnRegion = () => {
    const problem = regionProblem();
    if (!problem) return false;
    setShowRegionError(true);
    showToast(problem, "error");
    return true;
  };
  const [recommendedProducts, setRecommendedProducts] = useState([]);
  const [coupons, setCoupons] = useState([]);
  const [manualCode, setManualCode] = useState("");
  const [emptyBoxData, setEmptyBoxData] = useState(null);
  const [restaurantNote, setRestaurantNote] = useState("");
  const [dontSendCutlery, setDontSendCutlery] = useState(false);

  // Dynamically load empty-box Lottie only when cart is empty
  useEffect(() => {
    if (cart.length === 0) {
      import("../../../assets/lottie/Empty box.json")
        .then((m) => setEmptyBoxData(m.default))
        .catch(() => { });
    }
  }, [cart.length === 0]); // eslint-disable-line react-hooks/exhaustive-deps

  const paymentMethods = [
    ...(settings?.onlineEnabled === false
      ? []
      : [
        {
          id: "online",
          label: "Pay Online",
          icon: CreditCard,
          sublabel: "UPI / Cards / NetBanking",
        },
      ]),
    ...(settings?.codEnabled === false
      ? []
      : [
        {
          id: "cash",
          label: "Cash on Delivery",
          icon: Banknote,
          sublabel: "Pay after delivery",
          badge: "You can pay online for this order anytime",
        },
      ]),
    {
      id: "wallet",
      label: "Wallet",
      icon: Wallet,
      sublabel: `Balance: ₹${user?.walletBalance || 0}`,
      disabled: (user?.walletBalance || 0) < (pricingPreview?.grandTotal || Infinity),
    }
  ];

  const tipAmounts = [
    { value: 0, label: "No Tip" },
    { value: 10, label: "Rs.10" },
    { value: 20, label: "Rs.20" },
    { value: 30, label: "Rs.30" },
  ];

  const discountAmount = selectedCoupon
    ? selectedCoupon.discountAmount || selectedCoupon.discount || 0
    : 0;

  const RECIPIENT_STORAGE_KEY = "appzeto_checkout_recipient_v1";

  // Derived display values for primary delivery card
  const displayName = savedRecipient?.name || currentAddress.name || user?.name || "Customer";
  const displayPhone =
    savedRecipient?.phone || currentAddress.phone || user?.phone || "";
  const displayAddress = savedRecipient
    ? `${savedRecipient.completeAddress}${savedRecipient.landmark ? `, ${savedRecipient.landmark}` : ""}${savedRecipient.pincode ? ` - ${savedRecipient.pincode}` : ""}`
    : currentAddress.address ? `${currentAddress.address}${currentAddress.landmark ? `, ${currentAddress.landmark}` : ""}, ${currentAddress.city}` : "Please select or add a delivery address";

  // If the chosen method stops being offered (e.g. an admin disables it), clear it. We never
  // auto-pick another one - that is the customer's decision.
  useEffect(() => {
    if (!selectedPayment) return;
    const stillOffered = paymentMethods.some((method) => method.id === selectedPayment && !method.disabled);
    if (!stillOffered) {
      setSelectedPayment(null);
    }
  }, [paymentMethods, selectedPayment]);

  useEffect(() => {
    if (selectedPayment === "wallet" && pricingPreview?.grandTotal) {
      setWalletAmountToUse(pricingPreview.grandTotal);
    } else if (useWallet && user?.walletBalance && pricingPreview?.grandTotal) {
      const maxAvailable = Number(user.walletBalance || 0);
      const totalToPay = Number(pricingPreview.grandTotal || 0);
      setWalletAmountToUse(Math.min(maxAvailable, totalToPay));
    } else {
      setWalletAmountToUse(0);
    }
  }, [useWallet, user?.walletBalance, pricingPreview?.grandTotal, selectedPayment]);

  const finalAmountToPay = Math.max(0, (pricingPreview?.grandTotal || 0) - walletAmountToUse);

  /**
   * Builds the address to submit with the order.
   *
   * @param {object|null} liveLocation - A fresh GPS fix (LocationContext's
   *   `{ name, city, state, pincode, latitude, longitude }` shape), fetched right before
   *   placing the order. When present, it OVERRIDES the location/address/city/state of
   *   whatever was selected (saved address, "order for someone else", or current
   *   location) — this app always delivers to the customer's exact current position.
   *   Name/phone (who the order is for) are unaffected, since GPS can't supply those.
   */
  const buildAddressForOrder = (liveLocation = null) => {
    // The State + PIN go with the order separately (the server checks they match). A fresh GPS
    // fix may update them, unless the customer edited them.
    const liveRegion =
      liveLocation && !deliveryRegion.touched
        ? {
            stateCode: stateCodeOf(liveLocation.stateCode) || stateCodeOf(liveLocation.state),
            pincode: String(liveLocation.pincode || "").trim(),
          }
        : null;
    const region =
      liveRegion && liveRegion.stateCode && liveRegion.pincode && !deliveryRegionProblem(liveRegion)
        ? liveRegion
        : deliveryRegion;
    const regionFields = region.stateCode || region.pincode
      ? { state: stateNameOf(region.stateCode), stateCode: region.stateCode, pincode: region.pincode }
      : {};
    return { ...buildAddressBase(liveLocation), ...regionFields };
  };

  const buildAddressBase = (liveLocation = null) => {
    const hasLiveLocation =
      liveLocation &&
      typeof liveLocation.latitude === "number" &&
      typeof liveLocation.longitude === "number" &&
      Number.isFinite(liveLocation.latitude) &&
      Number.isFinite(liveLocation.longitude);

    const liveOverride = hasLiveLocation
      ? {
          address: liveLocation.name,
          city: [liveLocation.city, liveLocation.pincode].filter(Boolean).join(" - "),
          state: liveLocation.state || "",
          location: { lat: liveLocation.latitude, lng: liveLocation.longitude },
        }
      : null;

    if (savedRecipient) {
      const fallbackLocation =
        currentLocation?.latitude && currentLocation?.longitude
          ? { lat: currentLocation.latitude, lng: currentLocation.longitude }
          : undefined;
      return {
        type: "Other",
        name: savedRecipient.name,
        address: liveOverride?.address || savedRecipient.completeAddress,
        landmark: liveOverride ? "" : savedRecipient.landmark || "",
        state: liveOverride?.state || savedRecipient.state || "",
        city: liveOverride?.city || (savedRecipient.pincode ? `${savedRecipient.pincode}` : ""),
        phone: savedRecipient.phone,
        location: liveOverride?.location || fallbackLocation,
      };
    }

    const addrLoc = currentAddress?.location;
    const hasAddrLoc =
      addrLoc &&
      typeof addrLoc.lat === "number" &&
      typeof addrLoc.lng === "number" &&
      Number.isFinite(addrLoc.lat) &&
      Number.isFinite(addrLoc.lng);

    return {
      ...currentAddress,
      ...(liveOverride || {}),
      name: currentAddress.name || user?.name || "Customer",
      phone: currentAddress.phone || user?.phone || "",
      location: liveOverride?.location || (hasAddrLoc ? { lat: addrLoc.lat, lng: addrLoc.lng } : undefined),
    };
  };

  const handleSaveRecipient = () => {
    if (
      !recipientData.completeAddress ||
      !recipientData.name ||
      !recipientData.state ||
      recipientData.phone.length !== 10
    ) {
      showToast("Please fill all required fields", "error");
      return;
    }
    setSavedRecipient(recipientData);
    setManualPinSelected(false);
    setShowRecipientForm(false);
    try {
      if (typeof window !== "undefined") {
        window.localStorage.setItem(
          RECIPIENT_STORAGE_KEY,
          JSON.stringify(recipientData),
        );
      }
    } catch {
      // ignore storage errors
    }
    showToast("Recipient details saved!", "success");
  };

  const handleMoveToWishlist = (item) => {
    addToWishlist(item);
    removeFromCart(item.id, item.variantSku);
    showToast(`${item.name} moved to wishlist`, "success");
  };

  const handleOpenEditAddress = () => {
    setEditAddressForm(currentAddress);
    setIsEditAddressOpen(true);
  };

  const isValidLatLng = (loc) =>
    loc &&
    typeof loc.lat === "number" &&
    typeof loc.lng === "number" &&
    Number.isFinite(loc.lat) &&
    Number.isFinite(loc.lng);

  const resolveAddressCoords = async (addressText) => {
    const q = String(addressText || "").trim();
    if (!q) return null;

    const cacheKey = `addr:${q}`;
    const cached = getCachedGeocode(cacheKey);
    if (cached?.location?.lat && cached?.location?.lng) {
      return cached.location;
    }

    try {
      const resp = await customerApi.geocodeAddress(q);
      const loc = resp.data?.result?.location;
      if (isValidLatLng(loc)) {
        setCachedGeocode(cacheKey, { location: { lat: loc.lat, lng: loc.lng } });
        return { lat: loc.lat, lng: loc.lng };
      }
    } catch (e) {
      const serverMsg =
        e?.response?.data?.message ||
        e?.response?.data?.error?.message ||
        e?.message ||
        null;
      const err = new Error(serverMsg || "Could not geocode address");
      err.__serverMsg = serverMsg;
      throw err;
    }

    return null;
  };

  const handleSelectSavedAddress = async (addr) => {
    const rawText = addr?.address || "";
    const addrLoc = addr?.location;
    const hasLoc = isValidLatLng(addrLoc);
    const pid = typeof addr?.placeId === "string" ? addr.placeId.trim() : "";

    setIsResolvingAddressCoords(true);
    try {
      let resolvedLoc = null;
      try {
        if (hasLoc) {
          resolvedLoc = addrLoc;
        } else if (pid) {
          const cacheKey = `pid:${pid}`;
          const cached = getCachedGeocode(cacheKey);
          if (cached?.location?.lat && cached?.location?.lng) {
            resolvedLoc = cached.location;
          } else {
            const resp = await customerApi.geocodePlaceId(pid);
            const loc = resp.data?.result?.location;
            if (isValidLatLng(loc)) {
              resolvedLoc = { lat: loc.lat, lng: loc.lng };
              setCachedGeocode(cacheKey, { location: resolvedLoc });
            }
          }
        } else {
          resolvedLoc = await resolveAddressCoords(rawText);
        }
      } catch (e) {
        showToast(
          e?.__serverMsg ||
          e?.message ||
          "Could not fetch coordinates for this address. Delivery charges may not update.",
          "error",
        );
      }

      if (!resolvedLoc) {
        showToast(
          "Could not fetch coordinates for this address. Please edit the address or choose a different one.",
          "error",
        );
        return;
      }

      setCurrentAddress({
        type: addr.label,
        name: user?.name || currentAddress.name,
        address: rawText,
        city: "",
        phone: addr.phone || currentAddress.phone,
        landmark: "",
        ...(pid ? { placeId: pid } : {}),
        ...(resolvedLoc ? { location: resolvedLoc } : {}),
      });

      if (resolvedLoc) {
        updateLocation(
          {
            name: rawText,
            time: currentLocation?.time || "12-15 mins",
            city: currentLocation?.city,
            state: currentLocation?.state,
            pincode: currentLocation?.pincode,
            latitude: resolvedLoc.lat,
            longitude: resolvedLoc.lng,
          },
          { persist: true, updateSavedHome: false },
        );
      }

      setSavedRecipient(null);
      setManualPinSelected(false);
      if (typeof window !== "undefined") {
        window.localStorage.removeItem(RECIPIENT_STORAGE_KEY);
      }
      setIsAddressModalOpen(false);
    } finally {
      setIsResolvingAddressCoords(false);
    }
  };

  const handleSaveEditedAddress = async () => {
    if (
      !editAddressForm.name.trim() ||
      !editAddressForm.address.trim() ||
      !editAddressForm.city.trim() ||
      !editAddressForm.state.trim()
    ) {
      showToast("Please fill name, address, city and state", "error");
      return;
    }

    let location = editAddressForm.location || null;
    let placeId = null;
    let formattedAddress = null;

    if (!location) {
      try {
        const query = [
          editAddressForm.address,
          editAddressForm.landmark,
          editAddressForm.city,
          editAddressForm.state,
        ]
          .filter(Boolean)
          .join(", ");
        const resp = await customerApi.geocodeAddress(query);
        const loc = resp.data?.result?.location;
        if (
          loc &&
          typeof loc.lat === "number" &&
          typeof loc.lng === "number" &&
          Number.isFinite(loc.lat) &&
          Number.isFinite(loc.lng)
        ) {
          location = { lat: loc.lat, lng: loc.lng };
          placeId = resp.data?.result?.placeId || null;
          formattedAddress = resp.data?.result?.formattedAddress || null;
          updateLocation(
            {
              name: resp.data?.result?.formattedAddress || query,
              time: currentLocation?.time || "12-15 mins",
              city: currentLocation?.city,
              state: currentLocation?.state,
              pincode: currentLocation?.pincode,
              latitude: loc.lat,
              longitude: loc.lng,
            },
            { persist: true, updateSavedHome: false },
          );
        }
      } catch (e) {
        showToast(
          e.response?.data?.message ||
          "Could not fetch coordinates for this address. Delivery charges may be inaccurate.",
          "error",
        );
      }
    }

    setCurrentAddress({
      ...editAddressForm,
      ...(location ? { location } : {}),
      ...(placeId ? { placeId } : {}),
      ...(formattedAddress ? { formattedAddress } : {}),
    });
    // An explicit, specific location for this checkout (dragged on the map or resolved
    // from the typed address) — same precedence as the dedicated "Pin on map" button.
    if (location) {
      setManualPinSelected(true);
    }
    setIsEditAddressOpen(false);
    showToast("Delivery address updated", "success");
  };

  const handleUseCurrentLiveLocation = async () => {
    // Explicitly asking for live location again — any earlier map pin no longer applies.
    setManualPinSelected(false);
    const result = await refreshLocation();

    if (result?.ok && result.location) {
      const liveLocation = result.location;
      setCurrentAddress((prev) => ({
        ...prev,
        address: liveLocation.name,
        landmark: "",
        city: [liveLocation.city, liveLocation.pincode].filter(Boolean).join(" - "),
        state: liveLocation.state || "",
        ...(typeof liveLocation.latitude === "number" &&
          typeof liveLocation.longitude === "number"
          ? { location: { lat: liveLocation.latitude, lng: liveLocation.longitude } }
          : {}),
      }));
      setSavedRecipient(null);
      if (typeof window !== "undefined") {
        window.localStorage.removeItem(RECIPIENT_STORAGE_KEY);
      }
      showToast("Using your current live location", "success");
      return;
    }

    if (currentLocation?.name) {
      setCurrentAddress((prev) => ({
        ...prev,
        address: currentLocation.name,
        landmark: "",
        city: [currentLocation.city, currentLocation.pincode].filter(Boolean).join(" - "),
        state: currentLocation.state || "",
        ...(typeof currentLocation.latitude === "number" &&
          typeof currentLocation.longitude === "number"
          ? { location: { lat: currentLocation.latitude, lng: currentLocation.longitude } }
          : {}),
      }));
      setSavedRecipient(null);
      if (typeof window !== "undefined") {
        window.localStorage.removeItem(RECIPIENT_STORAGE_KEY);
      }
      showToast("Using your last detected location", "success");
      return;
    }

    showToast(result?.error || "Unable to detect current location", "error");
  };

  const handleConfirmMapPin = (loc) => {
    if (!loc || typeof loc.lat !== "number" || typeof loc.lng !== "number") return;
    setCurrentAddress((prev) => ({
      ...prev,
      address: loc.address || prev.address,
      landmark: "",
      city: [loc.city, loc.pincode].filter(Boolean).join(" - "),
      state: loc.state || prev.state,
      location: { lat: loc.lat, lng: loc.lng },
    }));
    setSavedRecipient(null);
    if (typeof window !== "undefined") {
      window.localStorage.removeItem(RECIPIENT_STORAGE_KEY);
    }
    // This exact pin is what ships with the order — skip the automatic live-GPS
    // re-fetch at place-order time so it isn't silently replaced.
    setManualPinSelected(true);
    setIsMapPinModalOpen(false);
    showToast("Delivery location pinned", "success");
  };

  const handleShare = async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: `${appName} Checkout`,
          text: `Hey! I am ordering some goodies from ${appName}.`,
          url: window.location.href,
        });
      } catch (err) {
        console.log("Error sharing:", err);
      }
    } else {
      navigator.clipboard.writeText(window.location.href);
      showToast("Link copied to clipboard!", "success");
    }
  };

  const handleApplyCoupon = async (coupon) => {
    try {
      const payload = {
        code: coupon.code,
        cartTotal,
        items: cart,
        customerId: user?._id,
        ...resolveCouponLocation(currentAddress, currentLocation),
      };
      const res = await customerApi.validateCoupon(payload);
      if (res.data.success) {
        const data = res.data.result;
        const discountVal =
          data?.discountAmount ||
          data?.discount ||
          (coupon.discountType === "percentage"
            ? Math.round((cartTotal * Number(coupon.discountValue || 0)) / 100)
            : Number(coupon.discountValue || 0));

        setSelectedCoupon({
          ...coupon,
          ...data,
          discountAmount: discountVal,
        });
        setIsCouponModalOpen(false);

        // Creative celebration with sky shot confetti fireworks (after Dialog closes cleanly)
        setTimeout(() => {
          setAppliedOfferCelebration({
            code: coupon.code,
            discountAmount: discountVal,
            discountType: coupon.discountType,
            description: coupon.description,
          });
        }, 150);
        showToast(`Coupon ${coupon.code} applied!`, "success");
      } else {
        showToast(res.data.message || "Unable to apply coupon", "error");
      }
    } catch (error) {
      showToast(
        error.response?.data?.message || "Unable to apply coupon",
        "error",
      );
    }
  };

  const handleApplyManualCode = async () => {
    if (!manualCode.trim()) {
      showToast("Please enter a coupon code", "error");
      return;
    }
    try {
      const res = await customerApi.validateCoupon({
        code: manualCode.trim(),
        cartTotal,
        items: cart,
        customerId: user?._id,
        ...resolveCouponLocation(currentAddress, currentLocation),
      });
      if (res.data.success) {
        const data = res.data.result;
        const discountVal =
          data?.discountAmount ||
          data?.discount ||
          Number(data?.discountValue || 0);

        setSelectedCoupon({
          code: manualCode.trim(),
          description: "Applied manually",
          ...data,
          discountAmount: discountVal,
        });
        setIsCouponModalOpen(false);

        // Creative celebration with sky shot confetti fireworks (after Dialog closes cleanly)
        setTimeout(() => {
          setAppliedOfferCelebration({
            code: manualCode.trim(),
            discountAmount: discountVal,
            discountType: data?.discountType,
            description: data?.description || "Coupon code successfully applied to your order!",
          });
        }, 150);
        showToast(`Coupon ${manualCode.trim()} applied!`, "success");
      } else {
        showToast(res.data.message || "Invalid coupon", "error");
      }
    } catch (error) {
      showToast(
        error.response?.data?.message || "Invalid coupon",
        "error",
      );
    }
  };

  const handleAddToCart = (product) => {
    addToCart(product);
    showToast(`${product.name} added to cart!`, "success");
  };

  const getCartItem = (productId) => cart.find((item) => item.id === productId);

  // Stable key for recommended products effect — only changes when product IDs change
  const cartProductIdKey = useMemo(
    () =>
      cart
        .map((i) => i.id || i._id)
        .sort()
        .join(","),
    [cart]
  );

  // Load recipient from localStorage + fetch coupons on mount
  useEffect(() => {
    try {
      if (typeof window !== "undefined") {
        const raw = window.localStorage.getItem(RECIPIENT_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && parsed.completeAddress && parsed.name && parsed.phone) {
            setRecipientData(parsed);
            setSavedRecipient(parsed);
          }
        }
      }
    } catch {
      // ignore parse errors
    }

  }, []);

  // Fetch zone-eligible coupons whenever we actually know where the
  // customer is. currentLocation starts as a (0,0) placeholder before
  // geolocation resolves, so that's excluded explicitly rather than just
  // checked for presence — otherwise the first fetch (before a real
  // location/address is known) would filter out every zone-scoped coupon
  // and this effect would never run again to correct it.
  useEffect(() => {
    const fetchCoupons = async () => {
      try {
        const res = await customerApi.getActiveCoupons(resolveCouponLocation(currentAddress, currentLocation));
        if (res.data.success) {
          const list = res.data.result || res.data.results || [];
          setCoupons(list);
        }
      } catch {
        // silently ignore
      }
    };
    fetchCoupons();
  }, [currentAddress?.location?.lat, currentAddress?.location?.lng, currentLocation?.latitude, currentLocation?.longitude]);

  // Debounced checkoutPreview — fires 400 ms after last dependency change
  useEffect(() => {
    if (!isAuthenticated || cart.length === 0) {
      setPricingPreview(null);
      return;
    }

    const buildPreviewPayload = () => ({
      items: cart.map((item) => ({
        product: item.id || item._id,
        name: item.name,
        variantSku: String(item.variantSku || "").trim(),
        quantity: item.quantity,
        price: item.price,
        image: item.image,
      })),
      address: buildAddressForOrder(),
      discountTotal: discountAmount,
      taxTotal: 0,
      tipAmount: selectedTip,
      // Pricing does not depend on the payment mode, so before the customer has chosen one the
      // preview simply uses ONLINE.
      paymentMode: toPaymentMode(selectedPayment),
      timeSlot: selectedTimeSlot,
      couponId: selectedCoupon?.couponId || null,
      couponCode: selectedCoupon?.code || null,
    });

    const fetchPreview = async () => {
      try {
        setIsPreviewLoading(true);
        const res = await customerApi.checkoutPreview(buildPreviewPayload());
        if (res.data?.success) {
          setPricingPreview(res.data.result?.breakdown ?? null);
          setIsLocationUnavailableModalOpen(false);
        }
      } catch (error) {
        console.error("Checkout preview failed", error);
        setPricingPreview(null);
        if (error?.response?.status === 400 || error?.response?.status === 404) {
          setLocationUnavailableMessage(
            error.response?.data?.message || "Products are not available at this location."
          );
          setIsLocationUnavailableModalOpen(true);
        }
      } finally {
        setIsPreviewLoading(false);
      }
    };

    clearTimeout(previewDebounceRef.current);
    previewDebounceRef.current = setTimeout(fetchPreview, 400);

    return () => clearTimeout(previewDebounceRef.current);
  }, [
    isAuthenticated,
    cart,
    selectedPayment,
    selectedTip,
    selectedTimeSlot,
    discountAmount,
    savedRecipient,
    currentAddress,
    currentLocation,
    selectedCoupon,
  ]);

  // Show celebration modal once when an automatic Store Offer (BestOffer) applies
  useEffect(() => {
    const offerDiscount = Number(pricingPreview?.offerDiscount || 0);
    if (offerDiscount <= 0) {
      celebratedAutoOfferRef.current = null;
      return;
    }

    const snap = pricingPreview?.offerSnapshot;
    const offerKey = `${snap?.offerId || "store"}:${offerDiscount}`;
    if (celebratedAutoOfferRef.current === offerKey) return;
    celebratedAutoOfferRef.current = offerKey;

    const offerLabel = snap?.offerText || "STORE OFFER";
    setAppliedOfferCelebration({
      code: offerLabel,
      discountAmount: offerDiscount,
      discountType: snap?.discountType,
      description: snap?.offerText
        ? `Store Offer (${snap.offerText}) automatically applied to your order!`
        : "Store Offer automatically applied to your order!",
    });
  }, [pricingPreview?.offerDiscount, pricingPreview?.offerSnapshot]);

  // Recommended products — only re-fetches when the set of product IDs changes
  useEffect(() => {
    if (cart.length === 0) {
      setRecommendedProducts([]);
      return;
    }
    const categoryId = cart[0]?.categoryId?._id || cart[0]?.categoryId;
    if (!categoryId) return;

    const cartIds = new Set(cart.map((i) => i.id || i._id));
    const lat = currentAddress?.location?.lat || currentLocation?.latitude;
    const lng = currentAddress?.location?.lng || currentLocation?.longitude;

    customerApi
      .getProducts({ 
        categoryId, 
        limit: 10,
        ...(lat && lng ? { lat, lng } : {})
      })
      .then((res) => {
        if (res.data?.success) {
          const items = (res.data.result?.items || [])
            .map((p) => ({ ...p, id: p._id }))
            .filter((p) => !cartIds.has(p.id));
          setRecommendedProducts(items.slice(0, 8));
        }
      })
      .catch(() => { });
  }, [cartProductIdKey]);

  // Things that must be right before we ask how to pay or place the order. Shows the reason and
  // returns true if the order cannot go ahead - so the customer is never asked to pick a payment
  // method only to be told afterwards that their phone number is missing.
  const orderIsBlocked = () => {
    const preliminaryAddress = buildAddressForOrder();
    if (!preliminaryAddress.name) {
      showToast("Delivery name is missing. Please update your profile or add a recipient.", "error");
      return true;
    }
    if (!preliminaryAddress.phone) {
      showToast("Delivery phone number is missing. Please add a phone number or use 'Ordering for someone else'.", "error");
      return true;
    }
    if (isServiceOff) {
      openZoneOffModal();
      return true;
    }
    if (regionProblem()) {
      setCurrentStep(2);
      blockOnRegion();
      return true;
    }
    if (!pricingPreview) {
      setIsLocationUnavailableModalOpen(true);
      return true;
    }
    return false;
  };

  // The slider calls this. It never places the order directly: the customer first picks
  // Online / Cash on Delivery in a popup. The popup is skipped only when there is nothing to
  // choose - nothing left to pay (free order / fully covered by wallet), or only one usable method.
  const requestPlaceOrder = () => {
    if (isPlacingOrder || isLocatingForOrder || isPaymentChoiceOpen) return;
    if (orderIsBlocked()) return;

    const flow = resolvePaymentFlow({
      amountDue: finalAmountToPay,
      walletAmountToUse,
      methods: paymentMethods,
    });
    if (flow.action === "none") {
      showToast("No payment method is available right now.", "error");
    } else if (flow.action === "place") {
      handlePlaceOrder(flow.method);
    } else {
      setIsPaymentChoiceOpen(true);
    }
  };

  const handlePaymentChosen = (method) => {
    setSelectedPayment(method);
    setIsPaymentChoiceOpen(false);
    handlePlaceOrder(method);
  };

  const handlePlaceOrder = async (paymentChoice) => {
    // The method comes in explicitly: React state set a moment ago in the popup is not visible yet.
    const choice = paymentChoice || selectedPayment;
    if (!choice) {
      setIsPaymentChoiceOpen(true);
      return;
    }

    // Name/phone (who the order is for) don't depend on live GPS — check those first,
    // before spending time on a location fetch.
    if (orderIsBlocked()) return;

    // Always deliver to the customer's exact current location: fetch a fresh GPS fix
    // right before placing the order (never a cached/stale one), and use it as the
    // delivery address — this overrides whatever saved address or recipient address
    // was selected for the purposes of WHERE the order ships.
    //
    // Exception: if the customer explicitly dropped a pin on the map for this order,
    // that pin is a more deliberate, precise choice than raw GPS (e.g. a specific gate
    // or entrance) — it wins, and we skip the re-fetch entirely.
    let liveLocation = null;
    if (!manualPinSelected) {
      setIsLocatingForOrder(true);
      try {
        const locResult = await refreshLocation();
        if (locResult?.ok && locResult.location) {
          liveLocation = locResult.location;
        } else {
          showToast(
            "Couldn't get your exact current location — using your last known location instead.",
            "warning",
          );
        }
      } catch {
        showToast(
          "Couldn't get your exact current location — using your last known location instead.",
          "warning",
        );
      } finally {
        setIsLocatingForOrder(false);
      }
    }

    const orderAddress = buildAddressForOrder(liveLocation);
    if (!orderAddress.address) {
      showToast(
        "Please enable location access in your browser/device settings to place an order.",
        "error",
      );
      return;
    }

    // Wallet / amount due are derived from the method chosen NOW (the state versions were computed
    // for whatever was selected before the popup).
    const grandTotal = Number(pricingPreview?.grandTotal || 0);
    const walletForOrder = walletAmountForOrder({
      method: choice,
      grandTotal,
      useWallet,
      walletBalance: user?.walletBalance,
    });
    const amountDue = Math.max(0, grandTotal - walletForOrder);

    setIsPlacingOrder(true);
    try {
      const taxAmount = pricingPreview?.taxTotal || 0;
      const orderData = {
        address: orderAddress,
        paymentMode: toPaymentMode(choice, "COD"),
        discountTotal: discountAmount,
        taxTotal: taxAmount,
        tipAmount: selectedTip,
        timeSlot: selectedTimeSlot,
        walletAmount: walletForOrder,
        couponId: selectedCoupon?.couponId || null,
        couponCode: selectedCoupon?.code || null,
        restaurantNote: restaurantNote.trim(),
        dontSendCutlery,
        items: cart.map((item) => ({
          product: item.id || item._id,
          name: item.name,
          variantSku: String(item.variantSku || "").trim(),
          quantity: item.quantity,
          price: item.price,
          image: item.image,
        })),
      };

      const response = await customerApi.createOrder(orderData);

      if (response.data.success) {
        const result = response.data.result;
        const mainOrder =
          result.order ||
          (Array.isArray(result.orders) ? result.orders[0] : null);
        const mainOrderId = mainOrder?.orderId || result.orderId;
        const paymentRef =
          result.paymentRef || result.checkoutGroupId || mainOrderId;

        if (!mainOrderId) {
          setIsPlacingOrder(false);
          showToast(
            "Order placed but ID not received. Checking order history...",
            "warning"
          );
          navigate("/orders");
          return;
        }

        if (choice === "online" && amountDue > 0) {
          try {
            const paymentRes = await customerApi.createPaymentOrder({
              orderRef: paymentRef,
              orderId: mainOrderId,
            });

            if (!paymentRes.data.success) {
              throw new Error(paymentRes.data.message || "Failed to initiate payment gateway");
            }

            const result = paymentRes.data.result;
            // Razorpay's script is loaded only for an actual online payment,
            // not on every app boot. On success the user is sent to
            // result.redirectUrl (/payment-status?merchantOrderId=...), which
            // verifies the payment with the backend.
            const outcome = await openRazorpayCheckout({
              checkout: result?.checkout,
              redirectUrl: result?.redirectUrl,
            });

            if (outcome === "dismissed") {
              // Popup closed without paying: the order stays unpaid and can be retried from its detail page.
              setIsPlacingOrder(false);
              showToast("Payment was not completed. You can retry from your order.", "warning");
              navigate(`/orders/${mainOrderId}`);
            }
            return;

          } catch (payError) {
            setIsPlacingOrder(false);
            showToast(
              payError.message ||
              "Order created but payment gateway failed. Please pay from order details.",
              "error"
            );
            navigate(`/orders/${mainOrderId}`);
            return;
          }
        }

        // COD flow
        clearCart();
        showToast("Order placed — waiting for seller to accept.", "success");
        setOrderId(mainOrderId);
        setShowSuccess(true);

        if (postOrderNavigateRef.current) {
          clearTimeout(postOrderNavigateRef.current);
        }
        postOrderNavigateRef.current = setTimeout(() => {
          postOrderNavigateRef.current = null;
          setIsPlacingOrder(false);
          navigate(`/orders/${mainOrderId}`);
        }, 3000);
      } else {
        setIsPlacingOrder(false);
        showToast(response.data.message || "Could not place order.", "error");
      }
    } catch (error) {
      setIsPlacingOrder(false);
      if (error.response?.status === 403 && /service is currently unavailable/i.test(error.response?.data?.message || "")) {
        openZoneOffModal();
        return;
      }
      showToast(
        error.response?.data?.message ||
        "Failed to place order. Please try again.",
        "error"
      );
    }
  };

  // After order placement: WebSocket listener + single fallback fetch
  useEffect(() => {
    if (!orderId || !showSuccess) return undefined;

    const getToken = () => localStorage.getItem("auth_customer");
    getOrderSocket(getToken);
    joinOrderRoom(orderId, getToken);

    const applyCancelled = (order) => {
      if (order.workflowStatus === "CANCELLED" || order.status === "cancelled") {
        if (postOrderNavigateRef.current) {
          clearTimeout(postOrderNavigateRef.current);
          postOrderNavigateRef.current = null;
        }
        setShowSuccess(false);
        showToast("Order cancelled — seller did not accept in time.", "error");
        navigate(`/orders/${orderId}`, { replace: true });
        return true;
      }
      return false;
    };

    // Single immediate check (covers WebSocket-unavailable case)
    customerApi
      .getOrderDetails(orderId)
      .then((r) => {
        if (r.data?.result) applyCancelled(r.data.result);
      })
      .catch(() => { });

    const off = onOrderStatusUpdate(getToken, (order) => applyCancelled(order));

    return () => {
      off();
      leaveOrderRoom(orderId, getToken);
    };
  }, [orderId, showSuccess]);

  // ─── Empty cart state ────────────────────────────────────────────────────────
  if (cart.length === 0 && !showSuccess) {
    return (
      <div className="min-h-screen bg-white flex flex-col items-center justify-center p-6 relative overflow-hidden font-sans">
        <div className="absolute top-0 left-0 w-full h-full bg-[radial-gradient(circle_at_top_right,_var(--tw-gradient-stops))] from-brand-50/50 via-transparent to-transparent pointer-events-none" />
        <div className="absolute -top-20 -right-20 w-80 h-80 bg-brand-100/30 rounded-full blur-3xl pointer-events-none animate-pulse" />
        <div className="absolute top-40 -left-20 w-60 h-60 bg-yellow-100/40 rounded-full blur-3xl pointer-events-none animate-pulse" />
        <div className="relative z-10 flex flex-col items-center text-center max-w-sm mx-auto">
          <div ref={emptyCartAnimRef} className="relative w-56 h-56 md:w-64 md:h-64 mb-8 flex items-center justify-center">
            <motion.div
              animate={emptyCartVisible ? { y: [-8, 8, -8] } : { y: 0 }}
              transition={emptyCartVisible ? { duration: 4, repeat: Infinity, ease: "easeInOut" } : { duration: 0 }}
              className="relative z-10 rounded-[2rem] bg-white/90 p-6 shadow-[0_20px_50px_rgba(0,0,0,0.1)] border border-brand-100">
              {emptyBoxData ? (
                <Lottie animationData={emptyBoxData} loop className="h-36 w-36 md:h-44 md:w-44" />
              ) : (
                <div className="w-56 h-56" />
              )}
            </motion.div>
            <motion.div
              animate={emptyCartVisible ? { rotate: 360 } : { rotate: 0 }}
              transition={emptyCartVisible ? { duration: 20, repeat: Infinity, ease: "linear" } : { duration: 0 }}
              className="absolute inset-0 border-2 border-dashed border-slate-200 rounded-full"
            />
          </div>
          <h2 className="text-3xl font-black text-slate-800 mb-3 tracking-tight">Your Cart is Empty</h2>
          <p className="text-slate-500 mb-8 leading-relaxed font-medium">
            It feels lighter than air! <br />
            Explore our aisles and fill it with goodies.
          </p>
          <Link
            to="/"
            className="group relative inline-flex items-center justify-center px-8 py-4 bg-gradient-to-r from-primary to-[var(--brand-400)] text-white font-bold rounded-2xl overflow-hidden shadow-xl shadow-brand-600/20 transition-all hover:scale-[1.02] active:scale-95 w-full sm:w-auto">
            <div className="absolute inset-0 bg-white/20 translate-y-full group-hover:translate-y-0 transition-transform duration-300" />
            <span className="relative flex items-center gap-2 text-lg">
              Start Shopping <ChevronRight size={20} />
            </span>
          </Link>
          <div className="mt-8 flex gap-6 text-slate-400">
            <div className="flex flex-col items-center gap-2">
              <div className="p-3 bg-slate-50 rounded-2xl"><Clock size={20} /></div>
              <span className="text-[10px] font-bold uppercase tracking-wider">Fast Delivery</span>
            </div>
            <div className="flex flex-col items-center gap-2">
              <div className="p-3 bg-slate-50 rounded-2xl"><Tag size={20} /></div>
              <span className="text-[10px] font-bold uppercase tracking-wider">Daily Deals</span>
            </div>
            <div className="flex flex-col items-center gap-2">
              <div className="p-3 bg-slate-50 rounded-2xl"><Sparkles size={20} /></div>
              <span className="text-[10px] font-bold uppercase tracking-wider">Fresh Items</span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const getDynamicDeliveryTime = () => {
    if (pricingPreview?.distanceKmActual != null) {
      const distance = pricingPreview.distanceKmActual;
      const extraTime = Math.floor(distance * 3.5);
      const minTime = 10 + extraTime;
      const maxTime = 15 + extraTime;
      return `${minTime}-${maxTime} mins`;
    }
    return currentLocation?.time || "12-15 mins";
  };

  // ─── Main checkout return ────────────────────────────────────────────────────
  return (
    <div className="min-h-screen bg-[#f5f1e8] pb-[calc(10rem+env(safe-area-inset-bottom,0px))] lg:pb-8 font-sans">
      {/* Order Success Overlay */}
      <CheckoutOrderSuccess orderId={orderId} show={showSuccess} />

      {/* Premium Header */}
      <div className="bg-gradient-to-br from-[var(--brand-700)] via-[var(--brand-600)] to-[var(--brand-400)] pt-6 pb-12 md:pb-24 relative z-10 shadow-lg md:rounded-b-[4rem] rounded-b-[2rem] overflow-hidden">
        <div className="absolute top-0 right-0 w-[500px] h-[500px] bg-white/5 rounded-full blur-[100px] -mr-32 -mt-64 pointer-events-none" />
        <div className="absolute bottom-0 left-1/4 w-64 h-64 bg-brand-400/10 rounded-full blur-[80px] pointer-events-none" />
        <div className="max-w-7xl mx-auto px-4 md:px-8 relative z-10">
          <div className="flex items-center justify-between">
            <button
              onClick={() => navigate(-1)}
              className="w-12 h-12 flex items-center justify-center bg-white/10 hover:bg-white/20 backdrop-blur-md rounded-2xl transition-all active:scale-95">
              <ChevronLeft size={28} className="text-white" />
            </button>
            <div className="flex flex-col items-center">
              <h1 className="text-xl md:text-3xl font-[1000] text-white tracking-tight uppercase">Checkout</h1>
              <div className="flex items-center gap-2 mt-1">
                <span className="h-1.5 w-1.5 bg-brand-400 rounded-full animate-pulse" />
                <p className="text-brand-100/90 text-[10px] md:text-xs font-black tracking-[0.2em] uppercase">
                  {cartCount} {cartCount === 1 ? "Item" : "Items"} in cart
                </p>
              </div>
            </div>
            <button
              onClick={handleShare}
              className="h-12 px-4 flex items-center gap-2 bg-white/10 hover:bg-white/20 backdrop-blur-md rounded-2xl transition-all active:scale-95">
              <Share2 size={20} className="text-white" />
              <span className="text-xs font-black text-white uppercase tracking-widest hidden sm:block">Share</span>
            </button>
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 md:px-8 -mt-12 md:-mt-16 lg:-mt-20 relative z-20">
        {/* Step Indicator */}
        <div className="bg-white rounded-3xl p-4 shadow-sm mb-6 flex items-center justify-between">
          {[1, 2, 3].map((step) => (
            <div key={step} className="flex flex-col items-center flex-1 relative z-10">
              <div
                className={`w-8 h-8 md:w-10 md:h-10 rounded-full flex items-center justify-center font-bold text-sm md:text-base ${
                  currentStep === step
                    ? "bg-primary text-white shadow-lg shadow-primary/30"
                    : currentStep > step
                    ? "bg-brand-100 text-brand-600"
                    : "bg-slate-100 text-slate-400"
                }`}
              >
                {currentStep > step ? <Check size={16} /> : step}
              </div>
              <span className={`text-[10px] md:text-xs font-bold mt-2 uppercase tracking-wider ${
                currentStep >= step ? "text-slate-800" : "text-slate-400"
              }`}>
                {step === 1 ? "Billing" : step === 2 ? "Address" : "Payment"}
              </span>
            </div>
          ))}
        </div>

        <div className="lg:grid lg:grid-cols-12 lg:gap-8 items-start">
          {/* Left Column */}
          <div className="lg:col-span-7 xl:col-span-8 space-y-6 pb-[calc(10rem+env(safe-area-inset-bottom,0px))] lg:pb-8">
            {currentStep === 1 && (
              <>
                {/* Delivery Time Banner */}
                <div className="bg-white rounded-2xl p-4 shadow-sm border border-slate-100 mt-3">
                  <div className="flex items-center gap-3">
                    <div className="h-12 w-12 rounded-full bg-brand-50 flex items-center justify-center flex-shrink-0">
                      <Clock size={24} className="text-primary" />
                    </div>
                    <div>
                      <h3 className="font-black text-slate-800 text-lg">
                        Delivery in {getDynamicDeliveryTime()}
                      </h3>
                      <p className="text-sm text-slate-500">Shipment of {cartCount} items</p>
                    </div>
                  </div>
                </div>

                <CheckoutCartSummary
                  cart={cart}
                  onUpdateQuantity={updateQuantity}
                  onRemoveFromCart={removeFromCart}
                  onMoveToWishlist={handleMoveToWishlist}
                  showAll={showAllCartItems}
                  onToggleShowAll={() => setShowAllCartItems((v) => !v)}
                  restaurantNote={restaurantNote}
                  onChangeNote={setRestaurantNote}
                  dontSendCutlery={dontSendCutlery}
                  onToggleCutlery={() => setDontSendCutlery((v) => !v)}
                  onAddMoreItems={() => {
                    const sellerId =
                      cart[0]?.sellerId?._id ||
                      cart[0]?.sellerId ||
                      cart[0]?.seller?._id ||
                      cart[0]?.seller ||
                      pricingPreview?.sellerGroups?.[0]?.sellerId;
                    navigate(sellerId ? `/store/${sellerId}` : "/shop-by-store");
                  }}
                />

                <CheckoutWishlistSection
                  wishlist={wishlist}
                  sectionRef={wishlistSectionRef}
                />

                <CheckoutRecommendedProducts
                  products={recommendedProducts}
                  cart={cart}
                  onAddToCart={handleAddToCart}
                  onGetCartItem={getCartItem}
                />
              </>
            )}

            {currentStep === 2 && (
              <>
                <CheckoutAddressSection
                  currentAddress={currentAddress}
                  savedRecipient={savedRecipient}
                  savedAddresses={locationSavedAddresses}
                  onSelectAddress={() => setIsAddressModalOpen(true)}
                  onEditAddress={handleOpenEditAddress}
                  onUseCurrentLocation={handleUseCurrentLiveLocation}
                  onPinOnMap={() => setIsMapPinModalOpen(true)}
                  isPinnedOnMap={manualPinSelected}
                  isFetchingLocation={isFetchingLocation}
                  showRecipientForm={showRecipientForm}
                  onToggleRecipientForm={() => setShowRecipientForm((v) => !v)}
                  recipientData={recipientData}
                  onRecipientDataChange={setRecipientData}
                  onSaveRecipient={handleSaveRecipient}
                  onRemoveRecipient={() => setSavedRecipient(null)}
                  displayName={displayName}
                  displayPhone={displayPhone}
                  displayAddress={displayAddress}
                />
                <DeliveryRegionConfirm
                  value={deliveryRegion}
                  onChange={(next) => {
                    setDeliveryRegion(next);
                    setShowRegionError(false);
                  }}
                  showError={showRegionError}
                />
                
                <div className="flex gap-4 mt-6">
                  <Button
                    variant="outline"
                    onClick={() => setCurrentStep(1)}
                    className="flex-1 h-12 rounded-xl font-bold border-slate-200 text-slate-600 hover:bg-slate-50"
                  >
                    Back to Cart
                  </Button>
                  <Button
                    onClick={() => {
                      const addr = buildAddressForOrder();
                      if (!addr.address || !addr.name || !addr.phone) {
                        showToast("Please ensure delivery name, phone, and address are filled.", "error");
                        return;
                      }
                      if (blockOnRegion()) return;
                      setCurrentStep(3);
                    }}
                    className="flex-1 h-12 rounded-xl font-bold bg-primary text-white hover:bg-[#0b721b]"
                  >
                    Continue to Payment
                  </Button>
                </div>
              </>
            )}

            {currentStep === 3 && (
              <>
                <CheckoutPaymentSelector
                  paymentMethods={paymentMethods}
                  selectedPayment={selectedPayment}
                  onSelectPayment={setSelectedPayment}
                  useWallet={useWallet}
                  onToggleWallet={() => setUseWallet((v) => !v)}
                  walletBalance={user?.walletBalance || 0}
                  walletAmountToUse={walletAmountToUse}
                />
                <div className="flex gap-4 mt-6">
                  <Button
                    variant="outline"
                    onClick={() => setCurrentStep(2)}
                    className="flex-1 h-12 rounded-xl font-bold border-slate-200 text-slate-600 hover:bg-slate-50"
                  >
                    Back to Address
                  </Button>
                </div>
              </>
            )}
          </div>

          {/* Right Column */}
          <div className="lg:col-span-5 xl:col-span-4 space-y-6 lg:sticky lg:top-8 pb-[calc(10rem+env(safe-area-inset-bottom,0px))] lg:pb-8">
            {currentStep === 1 && (
              <>
                <CheckoutCouponSection
                  coupons={coupons}
                  selectedCoupon={selectedCoupon}
                  manualCode={manualCode}
                  onApplyCoupon={handleApplyCoupon}
                  onRemoveCoupon={() => setSelectedCoupon(null)}
                  onManualCodeChange={setManualCode}
                  isOpen={isCouponModalOpen}
                  onOpenChange={setIsCouponModalOpen}
                  onApplyManualCode={handleApplyManualCode}
                />

                <CheckoutPricingBreakdown
                  pricingPreview={pricingPreview}
                  isPreviewLoading={isPreviewLoading}
                  selectedTip={selectedTip}
                  onSelectTip={setSelectedTip}
                  tipAmounts={tipAmounts}
                  walletAmountToUse={walletAmountToUse}
                  finalAmountToPay={finalAmountToPay}
                  cartTotal={cartTotal}
                  selectedCoupon={selectedCoupon}
                  discountAmount={discountAmount}
                />

                <div className="hidden lg:block">
                  <Button
                    onClick={() => setCurrentStep(2)}
                    className="w-full h-14 rounded-2xl font-bold bg-primary text-white hover:bg-[#0b721b] text-lg shadow-lg shadow-primary/30 flex items-center justify-center gap-2"
                  >
                    Continue to Address <ChevronRight size={20} />
                  </Button>
                </div>
              </>
            )}

            {currentStep === 2 && (
              <>
                <CheckoutPricingBreakdown
                  pricingPreview={pricingPreview}
                  isPreviewLoading={isPreviewLoading}
                  selectedTip={selectedTip}
                  onSelectTip={setSelectedTip}
                  tipAmounts={tipAmounts}
                  walletAmountToUse={walletAmountToUse}
                  finalAmountToPay={finalAmountToPay}
                  cartTotal={cartTotal}
                  selectedCoupon={selectedCoupon}
                  discountAmount={discountAmount}
                />
              </>
            )}

            {currentStep === 3 && (
              <>
                <CheckoutPricingBreakdown
                  pricingPreview={pricingPreview}
                  isPreviewLoading={isPreviewLoading}
                  selectedTip={selectedTip}
                  onSelectTip={setSelectedTip}
                  tipAmounts={tipAmounts}
                  walletAmountToUse={walletAmountToUse}
                  finalAmountToPay={finalAmountToPay}
                  cartTotal={cartTotal}
                  selectedCoupon={selectedCoupon}
                  discountAmount={discountAmount}
                />
                <div className="hidden lg:block">
                  <SlideToPay
                    amount={finalAmountToPay}
                    onSuccess={requestPlaceOrder}
                    isLoading={isPlacingOrder || isPreviewLoading || isLocatingForOrder}
                    text={
                      isLocatingForOrder
                        ? "Fetching your location..."
                        : finalAmountToPay === 0 ? "Place Free Order" : "Order Now"
                    }
                  />
                  <p className="text-center text-[10px] text-slate-400 font-bold mt-4 uppercase tracking-[0.1em]">
                    🔒 SSL encrypted secure checkout
                  </p>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Sticky Footer — Mobile Only */}
      <div className="lg:hidden fixed bottom-0 left-0 right-0 bg-white border-t border-slate-200 px-4 pt-4 shadow-[0_-10px_40px_rgba(0,0,0,0.1)] z-50 rounded-t-3xl pb-[max(3rem,calc(1rem+env(safe-area-inset-bottom,0px)))]">
        <div className="max-w-4xl mx-auto flex gap-3">
          {currentStep === 1 && (
            <Button
              onClick={() => setCurrentStep(2)}
              className="w-full h-14 rounded-2xl font-bold bg-primary text-white hover:bg-[#0b721b] text-lg shadow-lg shadow-primary/30 flex items-center justify-center gap-2"
            >
              Continue to Address <ChevronRight size={20} />
            </Button>
          )}
          {currentStep === 2 && (
            <Button
              onClick={() => {
                const addr = buildAddressForOrder();
                if (!addr.address || !addr.name || !addr.phone) {
                  showToast("Please ensure delivery name, phone, and address are filled.", "error");
                  return;
                }
                if (blockOnRegion()) return;
                setCurrentStep(3);
              }}
              className="w-full h-14 rounded-2xl font-bold bg-primary text-white hover:bg-[#0b721b] text-lg shadow-lg shadow-primary/30 flex items-center justify-center gap-2"
            >
              Continue to Payment <ChevronRight size={20} />
            </Button>
          )}
          {currentStep === 3 && (
            <div className="w-full">
              <SlideToPay
                amount={finalAmountToPay}
                onSuccess={requestPlaceOrder}
                isLoading={isPlacingOrder || isPreviewLoading || isLocatingForOrder}
                text={
                  isLocatingForOrder
                    ? "Fetching your location..."
                    : finalAmountToPay === 0 ? "Place Free Order" : "Slide to Pay"
                }
              />
            </div>
          )}
        </div>
      </div>

      {/* Payment choice: opened when the customer slides to place the order */}
      <PaymentChoiceModal
        open={isPaymentChoiceOpen}
        options={paymentMethods.filter((method) => !method.disabled)}
        amount={finalAmountToPay}
        initialChoice={selectedPayment}
        onClose={() => setIsPaymentChoiceOpen(false)}
        onConfirm={handlePaymentChosen}
      />

      {/* Address Selection Modal */}
      <Dialog open={isAddressModalOpen} onOpenChange={setIsAddressModalOpen}>
        <DialogContent className="w-full max-w-lg sm:max-w-[480px] max-h-[85vh] sm:max-h-[80vh] flex flex-col p-0 overflow-hidden rounded-t-[28px] sm:rounded-3xl max-sm:fixed max-sm:bottom-0 max-sm:top-auto max-sm:translate-y-0 max-sm:left-0 max-sm:translate-x-0 max-sm:w-full max-sm:border-x-0 max-sm:border-b-0">
          {/* Header */}
          <div className="p-5 pb-3 sm:p-6 sm:pb-4 border-b border-slate-100 flex-shrink-0">
            <DialogHeader className="text-left">
              <DialogTitle className="text-lg font-black text-slate-900">Select Delivery Address</DialogTitle>
              <DialogDescription className="text-xs text-slate-500">
                Choose where you want your order delivered.
              </DialogDescription>
            </DialogHeader>
          </div>

          {/* Scrollable Address List */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-3 overscroll-contain">
            {locationSavedAddresses && locationSavedAddresses.length > 0 ? (
              locationSavedAddresses.map((addr) => {
                const isSelected = currentAddress.id === addr.id;
                return (
                  <button
                    key={addr.id}
                    type="button"
                    onClick={() => handleSelectSavedAddress(addr)}
                    disabled={isResolvingAddressCoords}
                    className={`w-full p-4 rounded-2xl border-2 text-left transition-all ${
                      isSelected
                        ? "border-primary bg-brand-50/70 shadow-sm"
                        : "border-slate-100 bg-white hover:border-slate-200 active:scale-[0.99]"
                    }`}
                  >
                    <div className="flex items-center justify-between mb-2">
                      <div className="flex items-center gap-2.5">
                        <div
                          className={`p-2 rounded-full ${
                            isSelected
                              ? "bg-primary text-primary-foreground"
                              : "bg-slate-100 text-slate-500"
                          }`}
                        >
                          <MapPin size={16} />
                        </div>
                        <span className="font-black text-slate-800 uppercase tracking-widest text-[11px]">
                          {addr.label || "Other"}
                        </span>
                      </div>
                      {isSelected && (
                        <span className="text-[11px] font-bold text-primary bg-primary/10 px-2 py-0.5 rounded-full">
                          Selected
                        </span>
                      )}
                    </div>
                    <p className="text-sm font-bold text-slate-800 mb-0.5">
                      {user?.name || currentAddress.name || "Customer"}
                    </p>
                    <p className="text-xs text-slate-500 leading-relaxed mb-1.5">{addr.address}</p>
                    {addr.phone && (
                      <p className="text-[11px] text-slate-400 font-medium">Phone: {addr.phone}</p>
                    )}
                  </button>
                );
              })
            ) : (
              <div className="py-8 text-center text-slate-400">
                <MapPin size={32} className="mx-auto mb-2 opacity-40 text-slate-400" />
                <p className="text-sm font-bold text-slate-600">No saved addresses</p>
                <p className="text-xs text-slate-400 mt-1">Add a new delivery address below</p>
              </div>
            )}
          </div>

          {/* Fixed Footer */}
          <div className="p-4 sm:p-6 pt-3 border-t border-slate-100 bg-slate-50/60 flex-shrink-0 pb-[max(1rem,env(safe-area-inset-bottom,0px))]">
            <Button
              variant="outline"
              className="w-full h-11 border-brand-600 text-brand-600 hover:bg-brand-50 font-bold rounded-xl active:scale-95 transition-transform"
              onClick={() => {
                setIsAddressModalOpen(false);
                navigate("/addresses");
              }}
            >
              <Plus size={16} className="mr-2" /> Add New Address
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Pin Delivery Location on Map */}
      <MapPicker
        isOpen={isMapPinModalOpen}
        onClose={() => setIsMapPinModalOpen(false)}
        onConfirm={handleConfirmMapPin}
        geocodeFn={mapPickerGeocodeFn}
        initialLocation={currentAddress?.location || null}
        preferCurrentLocationOnOpen={!currentAddress?.location}
        showRadius={false}
      />

      {/* Edit Current Address Modal */}
      <Dialog open={isEditAddressOpen} onOpenChange={setIsEditAddressOpen}>
        <DialogContent className="w-full max-w-lg sm:max-w-[480px] max-h-[85vh] sm:max-h-[80vh] flex flex-col p-0 overflow-hidden rounded-t-[28px] sm:rounded-3xl max-sm:fixed max-sm:bottom-0 max-sm:top-auto max-sm:translate-y-0 max-sm:left-0 max-sm:translate-x-0 max-sm:w-full max-sm:border-x-0 max-sm:border-b-0">
          <motion.div
            initial={{ y: "100%", opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: "100%", opacity: 0 }}
            transition={{ type: "spring", stiffness: 260, damping: 25 }}
            className="p-5 sm:p-6 flex flex-col max-h-[85vh] overflow-hidden">
            <DialogHeader className="text-left flex-shrink-0">
              <DialogTitle className="text-lg font-black text-slate-900">Edit Delivery Address</DialogTitle>
              <DialogDescription className="text-xs text-slate-500">Update the details of your current delivery address.</DialogDescription>
            </DialogHeader>
            <div className="grid gap-4 py-4 flex-1 overflow-y-auto px-1">
              <div className="grid gap-2">
                <Label className="text-xs font-semibold text-slate-700">Pin Location on Map</Label>
                <MapPicker
                  inline
                  isOpen={isEditAddressOpen}
                  preferCurrentLocationOnOpen={!editAddressForm.location}
                  showRadius={false}
                  geocodeFn={mapPickerGeocodeFn}
                  initialLocation={editAddressForm.location}
                  onConfirm={(loc) => {
                    setEditAddressForm(prev => ({
                      ...prev,
                      location: { lat: loc.lat, lng: loc.lng },
                      address: loc.address || prev.address || "",
                      // The "City / Pincode" input holds the 6-digit pincode.
                      city: loc.pincode || prev.city || "",
                      state: loc.state || prev.state || ""
                    }));
                  }}
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="edit-address" className="text-xs font-semibold text-slate-700">Address</Label>
                <Input
                  id="edit-address"
                  value={editAddressForm.address}
                  onChange={(e) => {
                    const val = e.target.value.replace(/[^a-zA-Z0-9\s]/g, '');
                    setEditAddressForm((prev) => ({ ...prev, address: val }));
                  }}
                  className="h-10"
                  placeholder="House, street, area"
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="edit-landmark" className="text-xs font-semibold text-slate-700">Nearest Landmark (optional)</Label>
                <Input
                  id="edit-landmark"
                  value={editAddressForm.landmark || ""}
                  onChange={(e) => {
                    const val = e.target.value.replace(/[^a-zA-Z0-9\s,-]/g, '');
                    setEditAddressForm((prev) => ({ ...prev, landmark: val }));
                  }}
                  className="h-10"
                  placeholder="e.g. Near City Mall, Opp. Temple"
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="edit-state" className="text-xs font-semibold text-slate-700">State</Label>
                <Input
                  id="edit-state"
                  value={editAddressForm.state || ""}
                  onChange={(e) => {
                    const val = e.target.value.replace(/[^a-zA-Z\s]/g, '');
                    setEditAddressForm((prev) => ({ ...prev, state: val }));
                  }}
                  className="h-10"
                  placeholder="e.g. Madhya Pradesh"
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="edit-city" className="text-xs font-semibold text-slate-700">City / Pincode</Label>
                <Input
                  id="edit-city"
                  value={editAddressForm.city}
                  onChange={(e) => {
                    const val = e.target.value.replace(/\D/g, '').slice(0, 6);
                    setEditAddressForm((prev) => ({ ...prev, city: val }));
                  }}
                  className="h-10"
                  placeholder="City / Pincode"
                  maxLength={6}
                />
              </div>
            </div>
            <DialogFooter className="mt-2 flex flex-row gap-3 sm:space-x-0 w-full">
              <Button
                variant="outline"
                onClick={() => setIsEditAddressOpen(false)}
                className="flex-1 border-slate-200 text-slate-600 hover:bg-slate-50">
                Cancel
              </Button>
              <Button
                onClick={handleSaveEditedAddress}
                className="flex-1 bg-primary hover:bg-[#0b721b] text-white font-bold">
                Save changes
              </Button>
            </DialogFooter>
          </motion.div>
        </DialogContent>
      </Dialog>

      {/* Location Unavailable Modal */}
      <Dialog
        open={isLocationUnavailableModalOpen}
        onOpenChange={setIsLocationUnavailableModalOpen}>
        <DialogContent className="max-w-[340px] md:max-w-md rounded-[24px] p-0 overflow-hidden bg-white shadow-2xl border-0">
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="p-6 md:p-8 flex flex-col items-center text-center">
            <div className="h-16 w-16 bg-rose-50 rounded-full flex items-center justify-center mb-5 text-rose-500">
              <MapPin size={32} strokeWidth={2.5} />
            </div>
            <DialogTitle className="text-xl md:text-2xl font-black text-slate-900 tracking-tight mb-3">
              Location Unavailable
            </DialogTitle>
            <DialogDescription className="text-slate-500 text-sm md:text-base leading-relaxed mb-8">
              {locationUnavailableMessage ||
                "Some products in your cart are not available at your selected location. Please change your delivery location or clear your cart."}
            </DialogDescription>
            <div className="flex flex-col gap-3 w-full">
              <Button
                onClick={() => {
                  setIsLocationUnavailableModalOpen(false);
                  setIsAddressModalOpen(true);
                }}
                className="w-full bg-primary hover:bg-[#0b721b] text-white font-bold h-12 rounded-xl">
                Change Location
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  setIsLocationUnavailableModalOpen(false);
                  navigate("/cart");
                }}
                className="w-full border-slate-200 text-slate-600 hover:bg-slate-50 font-bold h-12 rounded-xl">
                Go back to Cart
              </Button>
            </div>
          </motion.div>
        </DialogContent>
      </Dialog>

      {/* Creative Offer Celebration Modal with Sky Shot Confetti */}
      <CouponCelebrationModal
        data={appliedOfferCelebration}
        onClose={() => setAppliedOfferCelebration(null)}
      />

      <style
        dangerouslySetInnerHTML={{
          __html: `
            .no-scrollbar::-webkit-scrollbar { display: none; }
            .no-scrollbar { -ms-overflow-style: none; scrollbar-width: none; }
          `,
        }}
      />
    </div>
  );
};

export default CheckoutPage;

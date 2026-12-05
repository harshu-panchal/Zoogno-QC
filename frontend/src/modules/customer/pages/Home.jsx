import React, { useState, useEffect, useMemo, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useInViewAnimation } from "@/core/hooks/useInViewAnimation";
import { Sparkles, Heart, Snowflake, ChevronLeft, ChevronRight } from "lucide-react";
import SEO from "@core/components/SEO";

// Swapped from @mui/icons-material to lucide-react (see homeConstants.js for
// why) — keys/usages below (`icon: HomeIcon`, etc.) are unchanged.
import {
  Home as HomeIcon,
  Laptop as DevicesIcon,
  ShoppingBasket as LocalGroceryStoreIcon,
  CookingPot as KitchenIcon,
  Baby as ChildCareIcon,
  PawPrint as PetsIcon,
  Dumbbell as SportsSoccerIcon,
  Gift as CardGiftcardIcon,
} from "lucide-react";
import { motion, useScroll, useTransform } from "framer-motion";
import { isMobileOrWebView } from "@/core/utils/deviceUtils";
import { customerApi } from "../services/customerApi";
import { toast } from "sonner";
import ProductCard from "../components/shared/ProductCard";
import MainLocationHeader from "../components/shared/MainLocationHeader";
import { useProductDetail } from "../context/ProductDetailContext";
import { cn } from "@/lib/utils";
import CardBanner from "@/assets/CardBanner.jpg";
import SectionRenderer from "../components/experience/SectionRenderer";
import ExperienceBannerCarousel from "../components/experience/ExperienceBannerCarousel";
import DynamicEventBanner from "../components/shared/DynamicEventBanner";
import { useLocation } from "../context/LocationContext";
import { useSettings } from "@core/context/SettingsContext";
const Lottie = React.lazy(() => import("lottie-react"));
import { applyCloudinaryTransform } from "@/core/utils/imageUtils";

import {
  MARQUEE_MESSAGES,
  ICON_COMPONENTS,
} from "../constants/homeConstants";
import PromoMarquee from "../components/home/PromoMarquee";
import QuickCategorySlider from "../components/home/QuickCategorySlider";
import LowestPriceSection from "../components/home/LowestPriceSection";
import ShopByStoreSection from "../components/shared/ShopByStoreSection";
import MoreRestaurantsSection from "../components/home/MoreRestaurantsSection";
import BestOffersSection from "../components/home/BestOffersSection";
import OfferSections from "../components/home/OfferSections";
import LottieLoader from '@/shared/components/ui/LottieLoader';
import LocationPermissionModal from "../components/home/LocationPermissionModal";
const DEFAULT_CATEGORY_THEME = {
  gradient: "linear-gradient(to bottom, var(--primary), var(--brand-400))",
  shadow: "shadow-brand-500/20",
  accent: "text-[#1A1A1A]",
};

const CATEGORY_METADATA = {
  All: {
    icon: HomeIcon,
    theme: DEFAULT_CATEGORY_THEME,
    banner: {
      title: "HOUSEFULL",
      subtitle: "SALE",
      floatingElements: "sparkles",
    },
  },
  Grocery: {
    icon: LocalGroceryStoreIcon,
    theme: {
      gradient: "linear-gradient(to bottom, #FF9F1C, #FFBF69)",
      shadow: "shadow-orange-500/20",
      accent: "text-orange-900",
    },
    banner: {
      title: "SUPERSAVER",
      subtitle: "FRESH & FAST",
      floatingElements: "leaves",
    },
  },
  Wedding: {
    icon: CardGiftcardIcon,
    theme: {
      gradient: "linear-gradient(to bottom, #FF4D6D, #FF8FA3)",
      shadow: "shadow-rose-500/20",
      accent: "text-rose-900",
    },
    banner: { title: "WEDDING", subtitle: "BLISS", floatingElements: "hearts" },
  },
  "Home & Kitchen": {
    icon: KitchenIcon,
    theme: {
      gradient: "linear-gradient(to bottom, #BC6C25, #DDA15E)",
      shadow: "shadow-amber-500/20",
      accent: "text-amber-900",
    },
    banner: { title: "HOME", subtitle: "KITCHEN", floatingElements: "smoke" },
  },
  Electronics: {
    icon: DevicesIcon,
    theme: {
      gradient: "linear-gradient(to bottom, #7209B7, #B5179E)",
      shadow: "shadow-purple-500/20",
      accent: "text-purple-900",
    },
    banner: {
      title: "TECH FEST",
      subtitle: "GADGETS",
      floatingElements: "tech",
    },
  },
  Kids: {
    icon: ChildCareIcon,
    theme: {
      gradient: "linear-gradient(to bottom, #4CC9F0, #A0E7E5)",
      shadow: "shadow-brand-500/20",
      accent: "text-brand-900",
    },
    banner: {
      title: "LITTLE ONE",
      subtitle: "CARE",
      floatingElements: "bubbles",
    },
  },
  "Pet Supplies": {
    icon: PetsIcon,
    theme: {
      gradient: "linear-gradient(to bottom, #FB8500, #FFB703)",
      shadow: "shadow-yellow-500/20",
      accent: "text-yellow-900",
    },
    banner: { title: "PAWSOME", subtitle: "DEALS", floatingElements: "bones" },
  },
  Sports: {
    icon: SportsSoccerIcon,
    theme: {
      gradient: "linear-gradient(to bottom, #4361EE, #4895EF)",
      shadow: "shadow-brand-500/20",
      accent: "text-brand-900",
    },
    banner: { title: "SPORTS", subtitle: "GEAR", floatingElements: "confetti" },
  },
};

const ALL_CATEGORY = {
  id: "all",
  _id: "all",
  name: "All",
  icon: HomeIcon,
  theme: DEFAULT_CATEGORY_THEME,
  headerColor: "#0e7490",
  headerFontColor: "#111111",
  headerIconColor: "#111111",
  banner: {
    title: "HOUSEFULL",
    subtitle: "SALE",
    floatingElements: "sparkles",
    textColor: "text-white",
  },
};

const EMPTY_HERO_CONFIG = {
  banners: { items: [] },
  categoryIds: [],
  mediaType: "image",
  videoUrl: null,
  fallbackImageUrl: null,
  dynamicConfig: null,
};

const homePageDataCache = new Map();
const headerSectionsMemoryCache = {};
const heroConfigMemoryCache = {};

const hasUsableLocation = (location) => {
  const lat = Number(location?.latitude);
  const lng = Number(location?.longitude);
  return Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0);
};

const getHomePageDataCacheKey = (location) => {
  const lat = Number(location?.latitude);
  const lng = Number(location?.longitude);
  if (!hasUsableLocation(location)) return "home:no-location";
  return `home:${lat.toFixed(3)}:${lng.toFixed(3)}`;
};

const getCachedHomePageData = (location) =>
  homePageDataCache.get(getHomePageDataCacheKey(location)) || null;

const Home = () => {
  const { scrollY } = useScroll();
  const { isOpen: isProductDetailOpen } = useProductDetail();
  const { currentLocation, refreshLocation, isLocationReady } = useLocation();
  const { settings } = useSettings();
  const navigate = useNavigate();
  const quickCatsRef = useRef(null);
  const fetchGenerationRef = useRef(0);
  const locationBucket = getHomePageDataCacheKey(currentLocation);
  const cachedHomePageData = getCachedHomePageData(currentLocation);

  const [showLocationModal, setShowLocationModal] = useState(false);

  // Location permission is now handled entirely by LocationContext on initial app load.
  // We no longer aggressively check and fetch location every time the Home page mounts.

  const { ref: particleContainerRef, isVisible: particlesVisible } = useInViewAnimation();
  const heroRef = useRef(null);
  const heroVideoRef = useRef(null);
  const [heroVisible, setHeroVisible] = useState(true);

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") {
      setHeroVisible(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => setHeroVisible(entry.isIntersecting), { rootMargin: "0px" });
    const el = heroRef.current;
    if (el) observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const [categories, setCategories] = useState(() => cachedHomePageData?.categories || [ALL_CATEGORY]);
  const [activeCategory, setActiveCategory] = useState(() => cachedHomePageData?.activeCategory || ALL_CATEGORY);
  const [products, setProducts] = useState(() => cachedHomePageData?.products || []);
  const productsRef = useRef(cachedHomePageData?.products || []);
  const [quickCategories, setQuickCategories] = useState(() => cachedHomePageData?.quickCategories || []);
  const [isLoading, setIsLoading] = useState(() => !cachedHomePageData);
  const [experienceSections, setExperienceSections] = useState(() => cachedHomePageData?.experienceSections || []);
  const [headerSections, setHeaderSections] = useState([]);
  const [heroConfig, setHeroConfig] = useState(() => cachedHomePageData?.heroConfig || heroConfigMemoryCache.__home__ || EMPTY_HERO_CONFIG);
  const [mobileBannerIndex, setMobileBannerIndex] = useState(0);
  const [isInstantBannerJump, setIsInstantBannerJump] = useState(false);
  const [categoryMap, setCategoryMap] = useState(() => cachedHomePageData?.categoryMap || {});
  const [subcategoryMap, setSubcategoryMap] = useState(() => cachedHomePageData?.subcategoryMap || {});
  const [pendingReturn, setPendingReturn] = useState(null);
  const [offerSections, setOfferSections] = useState(() => cachedHomePageData?.offerSections || []);
  const [nearbySellers, setNearbySellers] = useState(() => cachedHomePageData?.nearbySellers || []);

  // Stop downloading/decoding the hero video once it scrolls off-screen (and
  // resume when it scrolls back), instead of buffering an autoplay loop the
  // user isn't looking at.
  useEffect(() => {
    const videoEl = heroVideoRef.current;
    if (!videoEl) return;
    if (heroVisible) {
      videoEl.play?.().catch(() => {});
    } else {
      videoEl.pause?.();
    }
  }, [heroVisible, heroConfig.videoUrl]);

  // Keep the cache in sync with the user's selected tab (activeCategory)
  // so that if Home unmounts and remounts (e.g., when opening a product and
  // React Router navigates to ProductDetailPage), it remembers the tab.
  useEffect(() => {
    const cacheKey = getHomePageDataCacheKey(currentLocation);
    const existing = homePageDataCache.get(cacheKey);
    if (existing && existing.activeCategory?._id !== activeCategory?._id) {
      homePageDataCache.set(cacheKey, { ...existing, activeCategory });
    }
  }, [activeCategory, currentLocation]);

  useEffect(() => {
    productsRef.current = products || [];
  }, [products]);



  const applyHomePageData = (data, { cacheKey, persist = true } = {}) => {
    if (!data) return;
    setCategoryMap(data.categoryMap || {});
    setSubcategoryMap(data.subcategoryMap || {});
    setCategories(data.categories || [ALL_CATEGORY]);
    setQuickCategories(data.quickCategories || []);
    setProducts(data.products || []);
    setExperienceSections(data.experienceSections || []);
    setOfferSections(data.offerSections || []);
    setNearbySellers(data.nearbySellers || []);
    if (data.heroConfig) setHeroConfig(data.heroConfig);
    setActiveCategory((prev) => {
      const stored = window.sessionStorage.getItem("experienceReturn");
      if (stored) {
        try {
          const parsed = JSON.parse(stored);
          if (parsed?.headerId) {
            const match = (data.formattedHeaders || []).find((h) => h._id === parsed.headerId);
            if (match) return match;
          }
        } catch (e) { }
      }
      if (!prev || prev._id === "all") return data.activeCategory || data.categories?.[0] || ALL_CATEGORY;
      return (data.categories || []).find((cat) => cat._id === prev._id) || data.activeCategory || prev;
    });
    if (persist && cacheKey) homePageDataCache.set(cacheKey, data);
  };

  const [lowestPriceProducts, setLowestPriceProducts] = useState([]);
  const [isLowestPriceLoading, setIsLowestPriceLoading] = useState(false);

  // Fetch category-specific lowest price products when activeCategory or location changes
  useEffect(() => {
    let isMounted = true;
    const fetchCategoryLowestPriceProducts = async () => {
      const isAllCategory = !activeCategory || activeCategory._id === "all" || activeCategory.id === "all";
      if (!isLocationReady || !hasUsableLocation(currentLocation) || isAllCategory) {
        setLowestPriceProducts([]);
        setIsLowestPriceLoading(false);
        return;
      }
      setIsLowestPriceLoading(true);
      try {
        const params = { limit: 12, sort: "price-asc" };
        if (activeCategory && activeCategory._id !== "all" && activeCategory.id !== "all") {
          // If a header is selected, pass headerId or categoryId
          params.headerId = activeCategory._id || activeCategory.id;
        }
        params.lat = currentLocation.latitude;
        params.lng = currentLocation.longitude;
        const res = await customerApi.getProducts(params);
        if (isMounted && res?.data?.success) {
          const rawResult = res.data.result;
          const items = Array.isArray(res.data.results)
            ? res.data.results
            : Array.isArray(rawResult?.items)
              ? rawResult.items
              : Array.isArray(rawResult)
                ? rawResult
                : [];
          const formatted = items.map((p) => ({
            ...p,
            id: p._id,
            image: p.mainImage || p.image || "https://images.unsplash.com/photo-1550989460-0adf9ea622e2?auto=format&fit=crop&q=80&w=400&h=400",
            price: p.salePrice || p.price,
            originalPrice: p.price,
            weight: p.weight || "1 unit",
            deliveryTime: p.sellerId?.estimatedDeliveryTime || "8-15 mins",
            variants: p.variants || [],
            shopName: p.sellerId?.shopName || p.shopName || "Unknown"
          }));
          setLowestPriceProducts(formatted);
        }
      } catch (err) {
        console.error("Error fetching lowest price products:", err);
      } finally {
        if (isMounted) setIsLowestPriceLoading(false);
      }
    };

    fetchCategoryLowestPriceProducts();
    return () => { isMounted = false; };
  }, [activeCategory?._id, activeCategory?.id, isLocationReady, locationBucket]);

  const fetchData = async ({ forceRefresh = false } = {}) => {
    const generation = ++fetchGenerationRef.current;
    const cacheKey = getHomePageDataCacheKey(currentLocation);
    if (!forceRefresh) {
      const cached = homePageDataCache.get(cacheKey);
      if (cached) {
        if (generation === fetchGenerationRef.current) {
          applyHomePageData(cached, { cacheKey, persist: false });
          setIsLoading(false);
        }
        return;
      }
    }
    setIsLoading(true);
    const hasValidLocation = hasUsableLocation(currentLocation);
    const productParams = { limit: 20, sort: "price-asc" };
    if (hasValidLocation) {
      productParams.lat = currentLocation.latitude;
      productParams.lng = currentLocation.longitude;
    }

    // Start every request together, but keep products on their own critical
    // path. Optional merchandising APIs must not hold the catalog spinner.
    const productRequest = hasValidLocation
      ? customerApi.getProducts(productParams)
      : Promise.resolve({ data: { success: true, result: { items: [] } } });
    const supportingRequest = Promise.all([
      customerApi.getCategories().catch(() => null),
      customerApi.getExperienceSections(
        hasValidLocation
          ? { pageType: "home", lat: currentLocation.latitude, lng: currentLocation.longitude }
          : { pageType: "home" },
      ).catch(() => null),
      hasValidLocation
        ? customerApi.getOfferSections({ lat: currentLocation.latitude, lng: currentLocation.longitude }).catch(() => null)
        : Promise.resolve(null),
      hasValidLocation
        ? customerApi.getNearbySellers({ lat: currentLocation.latitude, lng: currentLocation.longitude }).catch(() => null)
        : Promise.resolve(null),
    ]);

    let formattedProducts = productsRef.current || [];
    try {
      const prodRes = await productRequest;
      if (prodRes?.data?.success) {
        const rawResult = prodRes.data.result;
        const dbProds = Array.isArray(prodRes.data.results)
          ? prodRes.data.results
          : Array.isArray(rawResult?.items)
            ? rawResult.items
            : Array.isArray(rawResult)
              ? rawResult
              : [];
        formattedProducts = dbProds.map((p) => ({ ...p, id: p._id, image: p.mainImage || p.image || "https://images.unsplash.com/photo-1550989460-0adf9ea622e2?auto=format&fit=crop&q=80&w=400&h=400", price: p.salePrice || p.price, originalPrice: p.price, weight: p.weight || "1 unit", deliveryTime: p.sellerId?.estimatedDeliveryTime || "8-15 mins", variants: p.variants || [], shopName: p.sellerId?.shopName || p.shopName || "Unknown" }));
      }
      if (generation === fetchGenerationRef.current) {
        productsRef.current = formattedProducts;
        setProducts(formattedProducts);
      }
    } catch (error) {
      if (generation === fetchGenerationRef.current) {
        console.error("Error fetching products:", error);
      }
    } finally {
      if (generation === fetchGenerationRef.current) setIsLoading(false);
    }

    try {
      const [catRes, expRes, sectionsRes, sellersRes] = await supportingRequest;
      const nextHomeData = {
        categories: [ALL_CATEGORY],
        activeCategory: ALL_CATEGORY,
        products: formattedProducts,
        quickCategories: [],
        experienceSections: [],
        offerSections: [],
        nearbySellers: [],
        categoryMap: {},
        subcategoryMap: {},
        formattedHeaders: [],
        heroConfig: heroConfigMemoryCache.__home__ || EMPTY_HERO_CONFIG,
      };
      if (catRes?.data?.success) {
        const dbCats = catRes.data.results || catRes.data.result || [];
        const catMap = {};
        const subMap = {};
        dbCats.forEach((c) => { if (c.type === "category") catMap[c._id] = c; else if (c.type === "subcategory") subMap[c._id] = c; });
        nextHomeData.categoryMap = catMap;
        nextHomeData.subcategoryMap = subMap;
        const formattedHeaders = dbCats.filter((cat) => cat.type === "header").map((cat) => {
          const catName = cat.name;
          const meta = CATEGORY_METADATA[catName] || CATEGORY_METADATA[catName.toUpperCase()] || { icon: Sparkles, theme: DEFAULT_CATEGORY_THEME, banner: { title: catName.toUpperCase(), subtitle: "TOP PICKS", floatingElements: "sparkles" } };
          const IconComp = (cat.iconId && ICON_COMPONENTS[cat.iconId]) || meta.icon || Sparkles;
          return { ...cat, id: cat._id, icon: IconComp, theme: meta.theme, banner: { ...meta.banner, textColor: "text-white" } };
        });
        nextHomeData.formattedHeaders = formattedHeaders;
        const allHeaderFromAdmin = formattedHeaders.find((h) => (h.slug?.toLowerCase() === "all") || (h.name?.toLowerCase() === "all"));
        const mergedAllCategory = allHeaderFromAdmin ? { ...ALL_CATEGORY, headerColor: allHeaderFromAdmin.headerColor || ALL_CATEGORY.headerColor, headerFontColor: allHeaderFromAdmin.headerFontColor || ALL_CATEGORY.headerFontColor, headerIconColor: allHeaderFromAdmin.headerIconColor || ALL_CATEGORY.headerIconColor, icon: allHeaderFromAdmin.icon || ALL_CATEGORY.icon } : ALL_CATEGORY;
        nextHomeData.categories = [mergedAllCategory, ...formattedHeaders.filter((h) => !((h.slug?.toLowerCase() === "all") || (h.name?.toLowerCase() === "all")))];
        nextHomeData.activeCategory = mergedAllCategory;
        nextHomeData.quickCategories = dbCats.filter((cat) => cat.type === "category").map((cat) => ({ id: cat._id, name: cat.name, image: cat.image || "https://cdn-icons-png.flaticon.com/128/2321/2321831.png" }));
      }
      if (expRes?.data?.success) nextHomeData.experienceSections = Array.isArray(expRes.data.result || expRes.data.results) ? (expRes.data.result || expRes.data.results) : [];
      const sectionsList = sectionsRes?.data?.results || sectionsRes?.data?.result || sectionsRes?.data;
      nextHomeData.offerSections = Array.isArray(sectionsList) ? sectionsList : [];

      const sellersList = sellersRes?.data?.results || sellersRes?.data?.result;
      nextHomeData.nearbySellers = Array.isArray(sellersList) ? sellersList : [];

      if (generation === fetchGenerationRef.current) {
        applyHomePageData(nextHomeData, { cacheKey });
      }
    } catch (error) {
      if (generation === fetchGenerationRef.current) console.error("Error fetching home sections:", error);
    }
  };

  const hydrateSelectedSectionProducts = async (sections = []) => {
    const selectedProductIds = Array.from(new Set(sections.flatMap((s) => s?.displayType === "products" ? (s?.config?.products?.productIds || []) : []).map((id) => String(id || "").trim()).filter(Boolean)));
    if (!selectedProductIds.length) return;
    const existingIds = new Set(productsRef.current.map((p) => String(p?._id || p?.id || "").trim()));
    const missingIds = selectedProductIds.filter((id) => !existingIds.has(id));
    if (!missingIds.length) return;
    try {
      const locationParams = hasUsableLocation(currentLocation) ? { lat: currentLocation.latitude, lng: currentLocation.longitude } : undefined;
      const missingResults = await Promise.allSettled(missingIds.map((id) => customerApi.getProductById(id, locationParams)));
      const fetchedMissing = missingResults.filter((r) => r.status === "fulfilled").flatMap((r) => { const p = r.value?.data?.result || r.value?.data?.results; return Array.isArray(p) ? p : (p ? [p] : []); }).map((p) => ({ ...p, id: p._id, image: p.mainImage || p.image || "https://images.unsplash.com/photo-1550989460-0adf9ea622e2?auto=format&fit=crop&q=80&w=400&h=400", price: p.salePrice || p.price, originalPrice: p.price, weight: p.weight || "1 unit", deliveryTime: p.sellerId?.estimatedDeliveryTime || "8-15 mins", variants: p.variants || [], shopName: p.sellerId?.shopName || p.shopName || "Unknown" }));
      if (fetchedMissing.length) setProducts((prev) => { const merged = [...prev]; const mergedIds = new Set(merged.map((p) => String(p?._id || p?.id || "").trim())); fetchedMissing.forEach((p) => { const key = String(p?._id || p?.id || "").trim(); if (!mergedIds.has(key)) { merged.push(p); mergedIds.add(key); } }); return merged; });
    } catch (e) { }
  };

  useEffect(() => {
    if (!isLocationReady) return;
    fetchData();
  }, [isLocationReady, locationBucket]);
  const headerSectionsCache = useRef(headerSectionsMemoryCache);
  const heroConfigCache = useRef(heroConfigMemoryCache);

  useEffect(() => {
    let cancelled = false;
    const fetchHeaderSections = async () => {
      if (!activeCategory || activeCategory._id === "all") { setHeaderSections([]); return; }
      // currentLocation starts at a (0,0) placeholder before geolocation
      // resolves, and 0 passes Number.isFinite() — so it must be excluded
      // here, not just checked for finiteness, or zone-scoped sections get
      // fetched (and cached) against "the middle of the ocean" and never
      // retried once the real location loads.
      const hasLoc = Number.isFinite(currentLocation?.latitude) && Number.isFinite(currentLocation?.longitude)
        && (currentLocation.latitude !== 0 || currentLocation.longitude !== 0);
      const locationBucket = hasLoc ? `${currentLocation.latitude.toFixed(3)}:${currentLocation.longitude.toFixed(3)}` : "no-location";
      const cacheKey = `${activeCategory._id}:${locationBucket}`;
      if (headerSectionsCache.current[cacheKey]) { if (!cancelled) setHeaderSections(headerSectionsCache.current[cacheKey]); return; }
      try {
        const res = await customerApi.getExperienceSections(hasLoc ? { pageType: "header", headerId: activeCategory._id, lat: currentLocation.latitude, lng: currentLocation.longitude } : { pageType: "header", headerId: activeCategory._id });
        if (cancelled) return;
        if (res.data.success) { const sections = Array.isArray(res.data.result || res.data.results) ? (res.data.result || res.data.results) : []; headerSectionsCache.current[cacheKey] = sections; setHeaderSections(sections); await hydrateSelectedSectionProducts(sections); }
        else setHeaderSections([]);
      } catch (e) { if (!cancelled) setHeaderSections([]); }
    };
    fetchHeaderSections();
    return () => { cancelled = true; };
  }, [activeCategory, locationBucket]);

  useEffect(() => {
    if (!isLocationReady) return undefined;
    let cancelled = false;
    const fetchHeroConfig = async () => {
      try {
        const isHeader = activeCategory && activeCategory._id !== "all";
        // See the matching comment in fetchHeaderSections above: (0,0) is a
        // real placeholder value here, not "no location", so it must be
        // excluded explicitly and folded into the cache key — otherwise the
        // first (bogus) fetch caches a result that's never retried once the
        // real location resolves.
        const hasLoc = Number.isFinite(currentLocation?.latitude) && Number.isFinite(currentLocation?.longitude)
          && (currentLocation.latitude !== 0 || currentLocation.longitude !== 0);
        const locationBucket = hasLoc ? `${currentLocation.latitude.toFixed(3)}:${currentLocation.longitude.toFixed(3)}` : "no-location";
        const cacheKey = `${isHeader ? activeCategory._id : "__home__"}:${locationBucket}`;
        if (heroConfigCache.current[cacheKey]) { if (!cancelled) setHeroConfig(heroConfigCache.current[cacheKey]); return; }
        const locParams = hasLoc ? { lat: currentLocation.latitude, lng: currentLocation.longitude } : {};
        let payload = null;
        if (isHeader) { const res = await customerApi.getHeroConfig({ pageType: "header", headerId: activeCategory._id, ...locParams }); if (res.data?.success && res.data?.result) payload = res.data.result; }
        if (!payload || (payload.banners?.items?.length === 0 && !payload.categoryIds?.length && !payload.videoUrl)) { const homeRes = await customerApi.getHeroConfig({ pageType: "home", ...locParams }); if (homeRes.data?.success && homeRes.data?.result) payload = homeRes.data.result; }
        const resolved = payload && (payload.banners?.items?.length > 0 || payload.categoryIds?.length > 0 || payload.videoUrl || payload.mediaType === "dynamic")
          ? {
              banners: payload.banners || { items: [] },
              categoryIds: payload.categoryIds || [],
              mediaType: payload.mediaType || "image",
              videoUrl: payload.videoUrl || null,
              fallbackImageUrl: payload.fallbackImageUrl || null,
              dynamicConfig: payload.dynamicConfig || null,
            }
          : { banners: { items: [] }, categoryIds: [], mediaType: "image", videoUrl: null, fallbackImageUrl: null, dynamicConfig: null };
        if (cancelled) return;
        heroConfigCache.current[cacheKey] = resolved;
        if (!isHeader) { const homeCacheKey = getHomePageDataCacheKey(currentLocation); const cachedHomeData = homePageDataCache.get(homeCacheKey); if (cachedHomeData) homePageDataCache.set(homeCacheKey, { ...cachedHomeData, heroConfig: resolved }); }
        setHeroConfig(resolved);
      } catch (e) { if (!cancelled) setHeroConfig(EMPTY_HERO_CONFIG); }
    };
    fetchHeroConfig();
    return () => { cancelled = true; };
  }, [activeCategory, isLocationReady, locationBucket]);

  useEffect(() => {
    const firstUrl = heroConfig?.banners?.items?.[0]?.imageUrl;
    if (!firstUrl) return;
    const link = document.createElement("link");
    link.rel = "preload"; link.as = "image"; link.href = applyCloudinaryTransform(firstUrl, "f_auto,q_auto,c_fill,g_auto,w_824,h_380");
    link.setAttribute("fetchpriority", "high"); document.head.appendChild(link);
    return () => { if (link.parentNode) link.parentNode.removeChild(link); };
  }, [heroConfig?.banners?.items?.[0]?.imageUrl]);

  useEffect(() => {
    const totalSlides = 3;
    const intervalId = setInterval(() => { setMobileBannerIndex((prev) => prev >= totalSlides - 1 ? prev : prev + 1); }, 3500);
    return () => clearInterval(intervalId);
  }, []);

  const handleBannerTransitionEnd = () => { if (mobileBannerIndex === 2) { setIsInstantBannerJump(true); setMobileBannerIndex(0); } };
  useEffect(() => { if (!isInstantBannerJump) return; const id = requestAnimationFrame(() => setIsInstantBannerJump(false)); return () => cancelAnimationFrame(id); }, [isInstantBannerJump]);

  const productsById = useMemo(() => { const map = {}; products.forEach((p) => { map[p._id || p.id] = p; }); return map; }, [products]);
  const effectiveQuickCategories = useMemo(() => {
    const ids = heroConfig.categoryIds || [];
    if (ids.length > 0) { const resolved = ids.map((id) => categoryMap[id]).filter(Boolean).map((c) => ({ id: c._id, name: c.name, image: c.image || "https://cdn-icons-png.flaticon.com/128/2321/2321831.png" })); if (resolved.length > 0) return resolved; }
    return quickCategories;
  }, [heroConfig.categoryIds, categoryMap, quickCategories]);

  const isHeaderCategory = activeCategory && activeCategory._id !== "all" && activeCategory.id !== "all";
  const sectionsForRenderer = isHeaderCategory ? headerSections : experienceSections;
  const isMobile = useMemo(() => isMobileOrWebView(), []);
  const opacity = useTransform(scrollY, (heroVisible && !isMobile) ? [0, 300] : [0, 0], [1, 0.6]);
  const y = useTransform(scrollY, (heroVisible && !isMobile) ? [0, 300] : [0, 0], [0, 80]);
  const scale = useTransform(scrollY, (heroVisible && !isMobile) ? [0, 300] : [0, 0], [1, 0.95]);
  const pointerEvents = useTransform(scrollY, (heroVisible && !isMobile) ? [0, 100] : [0, 0], ["auto", "none"]);

  useEffect(() => {
    if (!pendingReturn?.sectionId) return;
    const allSections = isHeaderCategory ? headerSections : experienceSections;
    if (!allSections.length) return;
    if (allSections.some((s) => s._id === pendingReturn.sectionId)) { const el = document.getElementById(`section-${pendingReturn.sectionId}`); if (el) { el.scrollIntoView({ behavior: "instant", block: "start" }); window.sessionStorage.removeItem("experienceReturn"); setPendingReturn(null); } }
  }, [headerSections, experienceSections, pendingReturn, isHeaderCategory]);

  const renderFloatingElements = (type, isVisible = true) => {
    if (isMobile) return null;
    return null; // Particles were already simplified out earlier
  };

  return (
    <div className={cn("min-h-screen home-content-pt pt-[190px] md:pt-[250px] transition-[padding-top] duration-200", products.length === 0 && !isLoading ? "bg-white" : "bg-[#F5F7F8]")}>
      <SEO title="Home" description="Welcome to our store" />
      {showLocationModal && (
        <LocationPermissionModal onComplete={() => setShowLocationModal(false)} />
      )}
      <div className={cn("contents", isProductDetailOpen && "hidden md:contents")}>
        <MainLocationHeader categories={categories} activeCategory={activeCategory} onCategorySelect={setActiveCategory} />
      </div>

      {isLoading && (
        <div className="flex min-h-[35vh] items-center justify-center" role="status" aria-label="Loading products">
          <LottieLoader />
        </div>
      )}

      {products.length === 0 && !isLoading ? (
        <div className="flex flex-col items-center justify-center pt-24 pb-48">
          <div className="w-64 h-64 md:w-96 md:h-96 mb-8 rounded-3xl overflow-hidden">
            <video
              src="/coming-soon-animation-gif-download-10839535.mp4"
              autoPlay
              loop
              muted
              playsInline
              className="w-full h-full object-contain"
            />
          </div>
          <h3 className="text-3xl md:text-5xl font-black text-slate-800 text-center uppercase">Service <span className="text-primary">Unavailable</span></h3>
          <p className="text-slate-500 font-bold max-w-md text-center px-10 text-sm md:text-lg opacity-80">Ah! We haven't reached your neighborhood yet.</p>
          <button onClick={() => window.location.reload()} className="mt-12 px-10 py-4 bg-primary text-white font-black rounded-[24px] uppercase text-[13px] tracking-widest transition-all active:scale-95">Check Again</button>
        </div>
      ) : (
        <>
          <motion.div ref={heroRef} className="block md:hidden will-change-transform" style={isMobile ? { opacity: 1 } : { opacity, y, scale, pointerEvents }}>
            <div className="relative w-full overflow-hidden">
              {heroConfig.mediaType === "dynamic" && heroConfig.dynamicConfig ? (
                <DynamicEventBanner config={heroConfig.dynamicConfig} headerColor={activeCategory?.headerColor} />
              ) : heroConfig.mediaType === "video" && heroConfig.videoUrl ? (
                <div className="w-full relative overflow-hidden shadow-sm bg-black flex items-center justify-center aspect-[16/8] sm:aspect-[21/9]">
                  <video
                    ref={heroVideoRef}
                    src={heroConfig.videoUrl}
                    poster={heroConfig.fallbackImageUrl || undefined}
                    preload="metadata"
                    autoPlay
                    loop
                    muted
                    playsInline
                    className="w-full h-full object-cover object-center"
                  />
                </div>
              ) : heroConfig.banners?.items?.length ? (
                <ExperienceBannerCarousel section={{ title: "" }} items={heroConfig.banners.items} fullWidth edgeToEdge />
              ) : (
                <div className="w-full relative overflow-hidden shadow-sm flex items-center justify-center">
                  <img loading="lazy" src={CardBanner} alt="Banner" className="w-full h-full object-cover object-center aspect-[16/8] sm:aspect-[21/9]" />
                </div>
              )}
            </div>
          </motion.div>

          {!isHeaderCategory && <BestOffersSection />}

          <PromoMarquee />
          <QuickCategorySlider categories={effectiveQuickCategories} onCategoryClick={(id) => navigate(`/category/${id}`)} />
          <LowestPriceSection
            products={lowestPriceProducts.length > 0 ? lowestPriceProducts : products}
            categoryName={activeCategory?.name && activeCategory._id !== "all" ? activeCategory.name : null}
            isLoading={isLowestPriceLoading}
            onSeeAll={() =>
              navigate(
                activeCategory && activeCategory._id !== "all"
                  ? `/category/${activeCategory._id}?sort=price-asc&type=header`
                  : "/category/all?sort=price-asc"
              )
            }
          />

          {!isHeaderCategory && (
            <>
              <ShopByStoreSection sellers={nearbySellers} />
              <MoreRestaurantsSection sellers={nearbySellers} />
              <OfferSections sections={offerSections} />
            </>
          )}

          {sectionsForRenderer.length > 0 && (
            <div className="container mx-auto px-4 md:px-8 lg:px-[50px] py-10 md:py-16">
              <SectionRenderer sections={sectionsForRenderer} productsById={productsById} categoriesById={categoryMap} subcategoriesById={subcategoryMap} />
            </div>
          )}
        </>
      )}
    </div>
  );
};

export default Home;

import React, { useState, useMemo, useRef, useEffect } from "react";
import Card from "@shared/components/ui/Card";
import Badge from "@shared/components/ui/Badge";
import {
  HiOutlinePlus,
  HiOutlineCube,
  HiOutlineMagnifyingGlass,
  HiOutlineFunnel,
  HiOutlineTrash,
  HiOutlinePencilSquare,
  HiOutlineEye,
  HiOutlinePhoto,
  HiOutlineArchiveBox,
  HiOutlineTag,
  HiOutlineScale,
  HiOutlineArrowPath,
  HiOutlineXMark,
  HiOutlineChevronRight,
  HiOutlineCheckCircle,
  HiOutlineExclamationCircle,
  HiOutlineFolderOpen,
  HiOutlineSwatch,
  HiOutlineSquaresPlus,
} from "react-icons/hi2";
import Modal from "@shared/components/ui/Modal";
import { cn } from "@/lib/utils";
import { motion, AnimatePresence } from "framer-motion";
import { useNavigate, useSearchParams } from "react-router-dom";
import { sellerApi } from "../services/sellerApi";
import { toast } from "sonner";
import Pagination from "@shared/components/ui/Pagination";
import { getProductSaveErrorMessage } from "@core/utils/productSaveError";

const ProductManagement = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const qFromUrl = searchParams.get("q") || "";

  const [products, setProducts] = useState([]);
  const [dbCategories, setDbCategories] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [total, setTotal] = useState(0);
  const [summaryStats, setSummaryStats] = useState(null);

  const fetchSeq = useRef(0);
  const fetchProducts = async (requestedPage = 1, q = "") => {
    const mine = ++fetchSeq.current; // a slower, older response must not overwrite a newer search
    setIsLoading(true);
    try {
      const res = await sellerApi.getProducts({
        page: requestedPage,
        limit: pageSize,
        sort: sortBy,
        approvalStatus: filterApproval,
        q: q || undefined,
      });
      if (mine !== fetchSeq.current) return;
      if (res.data.success) {
        // Backend returns handleResponse(..., { items, page, limit, total, totalPages })
        const payload = res.data.result || {};
        const rawProducts = Array.isArray(payload.items)
          ? payload.items
          : (res.data.results || []);
        const safe = Array.isArray(rawProducts) ? rawProducts : [];
        setProducts(safe);
        if (typeof payload.total === "number") {
          setTotal(payload.total);
        } else {
          setTotal(safe.length);
        }
        if (payload.summary && typeof payload.summary === "object") {
          setSummaryStats({
            total: Number(payload.summary.total) || 0,
            active: Number(payload.summary.active) || 0,
            lowStock: Number(payload.summary.lowStock) || 0,
            outOfStock: Number(payload.summary.outOfStock) || 0,
          });
        } else {
          setSummaryStats(null);
        }
        if (typeof payload.page === "number") {
          setPage(payload.page);
        } else {
          setPage(requestedPage);
        }
      }
    } catch (error) {
      if (mine !== fetchSeq.current) return;
      toast.error("Failed to fetch products");
    } finally {
      if (mine === fetchSeq.current) setIsLoading(false);
    }
  };

  const fetchCategories = async () => {
    try {
      const res = await sellerApi.getCategoryTree();
      if (res.data.success) {
        setDbCategories(res.data.results || res.data.result || []);
      }
    } catch (error) {
      // fail silently
    }
  };

  React.useEffect(() => {
    fetchCategories();
  }, []);

  const categories = dbCategories;

  const [searchTerm, setSearchTerm] = useState(qFromUrl);
  const [debouncedSearch, setDebouncedSearch] = useState(qFromUrl);

  React.useEffect(() => {
    if (qFromUrl !== searchTerm) setSearchTerm(qFromUrl);
  }, [qFromUrl]);

  React.useEffect(() => {
    const timer = setTimeout(() => {
        setDebouncedSearch(searchTerm);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  const [filterCategory, setFilterCategory] = useState("all");
  const [filterStatus, setFilterStatus] = useState("All");
  const [filterApproval, setFilterApproval] = useState("all"); // all | approved | pending | rejected
  const [sortBy, setSortBy] = useState("newest");
  const [priceMin, setPriceMin] = useState("");
  const [priceMax, setPriceMax] = useState("");
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const filterDropdownRef = useRef(null);
  const [isProductModalOpen, setIsProductModalOpen] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [itemToDelete, setItemToDelete] = useState(null);
  const [viewingVariants, setViewingVariants] = useState(null);
  const [isVariantsViewModalOpen, setIsVariantsViewModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState(null);
  const [modalTab, setModalTab] = useState("general");

  const [settlementPreview, setSettlementPreview] = useState(null);
  const [isPreviewLoading, setIsPreviewLoading] = useState(false);

  const displaySku = (product) =>
    product.sku ||
    (Array.isArray(product.variants) && product.variants.length > 0 && product.variants[0]?.sku) ||
    "Auto-Generated";

  const resolveLowStockThreshold = (product) => {
    const parsed = Number(product?.lowStockAlert);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 5;
  };

  const handleModalScrollWheel = (event) => {
    const container = event.currentTarget;
    if (container.scrollHeight <= container.clientHeight) return;
    container.scrollTop += event.deltaY;
    event.preventDefault();
    event.stopPropagation();
  };

  React.useEffect(() => {
    if (!isProductModalOpen) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [isProductModalOpen]);

  // Close filter dropdown on outside click
  React.useEffect(() => {
    if (!isFilterOpen) return;
    const handleClickOutside = (event) => {
      if (
        filterDropdownRef.current &&
        !filterDropdownRef.current.contains(event.target)
      ) {
        setIsFilterOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [isFilterOpen]);

  React.useEffect(() => {
    fetchProducts(1, debouncedSearch);
  }, [debouncedSearch, filterCategory, filterStatus, filterApproval, sortBy, pageSize]);

  const [formData, setFormData] = useState({
    name: "",
    sku: "",
    description: "",
    price: "",
    salePrice: "",
    stock: "",
    lowStockAlert: 5,
    category: "",
    header: "",
    subcategory: "",
    status: "active",
    isReturnable: false,
    isOutOfStock: false,
    returnWindow: 7,
    tags: "",
    weight: "",
    brand: "",
    productType: "",
    hsnCode: "",
    upcNumber: "",
    foodPreference: "none",
    mainImage: null,
    galleryImages: [],
    variants: [
      { id: Date.now(), name: "", price: "", salePrice: "", stock: "", sku: "" },
    ],
  });

  React.useEffect(() => {
    const firstVariant = formData.variants?.[0] || {};
    const price = firstVariant.price;
    const salePrice = firstVariant.salePrice;
    const headerId = formData.header;
    const categoryId = formData.category;
    const subcategoryId = formData.subcategory;

    if (Number(price) > 0 || Number(salePrice) > 0) {
      const fetchPreview = async () => {
        setIsPreviewLoading(true);
        try {
          const res = await sellerApi.getProductSettlementPreview({
            price,
            salePrice,
            headerId,
            categoryId,
            subcategoryId,
            gstRate: formData.gstRate,
            hsnCode: formData.hsnCode,
            productType: formData.productType || undefined,
          });
          if (res.data.success) {
            setSettlementPreview(res.data.result || res.data.results);
          }
        } catch (error) {
          console.error("Failed to fetch settlement preview:", error);
        } finally {
          setIsPreviewLoading(false);
        }
      };

      const delayDebounceFn = setTimeout(() => {
        fetchPreview();
      }, 600);

      return () => clearTimeout(delayDebounceFn);
    } else {
      setSettlementPreview(null);
    }
  }, [formData.variants?.[0]?.price, formData.variants?.[0]?.salePrice, formData.header, formData.category, formData.subcategory, formData.gstRate, formData.hsnCode, formData.productType]);

  const safeProducts = useMemo(
    () => (Array.isArray(products) ? products : []),
    [products]
  );

  const filteredProducts = useMemo(() => {
    const min = priceMin ? Number(priceMin) : null;
    const max = priceMax ? Number(priceMax) : null;

    return safeProducts.filter((p) => {
      // The text search is done by the SERVER (name, SKU, variant SKUs, brand, tags). Re-checking only
      // name + SKU here hid products the server had matched by brand or tag.
      const matchesCategory =
        filterCategory === "all" ||
        (p.categoryId?._id || p.categoryId) === filterCategory ||
        (p.headerId?._id || p.headerId) === filterCategory;

      let matchesStatus = filterStatus === "All";
      if (filterStatus === "Active") matchesStatus = p.status === "active";
      if (filterStatus === "Low Stock")
        matchesStatus = p.stock > 0 && p.stock <= resolveLowStockThreshold(p);
      if (filterStatus === "Out of Stock") matchesStatus = p.stock === 0;

      let matchesPrice = true;
      const effectivePrice = Number(p.salePrice ?? p.price ?? 0);
      if (min !== null && !Number.isNaN(min)) {
        matchesPrice = matchesPrice && effectivePrice >= min;
      }
      if (max !== null && !Number.isNaN(max)) {
        matchesPrice = matchesPrice && effectivePrice <= max;
      }

      const rawApproval = String(p.approvalStatus || "").trim().toLowerCase();
      const normalizedApproval = rawApproval || "approved"; // legacy products without moderation fields are treated as approved
      let matchesApproval = true;
      if (filterApproval !== "all") {
        matchesApproval = normalizedApproval === filterApproval;
      }

      return (
        matchesCategory &&
        matchesStatus &&
        matchesApproval &&
        matchesPrice
      );
    });
  }, [
    safeProducts,
    filterCategory,
    filterStatus,
    filterApproval,
    priceMin,
    priceMax,
  ]);

  const stats = useMemo(
    () => ({
      total:
        summaryStats?.total ??
        (typeof total === "number" ? total : safeProducts.length),
      lowStock:
        summaryStats?.lowStock ??
        safeProducts.filter((p) => p.stock > 0 && p.stock <= resolveLowStockThreshold(p)).length,
      outOfStock:
        summaryStats?.outOfStock ??
        safeProducts.filter((p) => p.stock === 0).length,
      active:
        summaryStats?.active ??
        safeProducts.filter((p) => p.status === "active").length,
    }),
    [safeProducts, summaryStats, total],
  );

  const ApprovalBadge = ({ approvalStatus }) => {
    const normalized = String(approvalStatus || "approved").toLowerCase();
    if (normalized === "pending") {
      return <Badge variant="warning" className="text-[10px] px-2 py-0.5">Pending Approval</Badge>;
    }
    if (normalized === "rejected") {
      return <Badge variant="error" className="text-[10px] px-2 py-0.5">Rejected</Badge>;
    }
    return <Badge variant="success" className="text-[10px] px-2 py-0.5">Approved</Badge>;
  };

  const handleSave = async () => {
    try {
      let rootPrice = formData.price;
      let rootSalePrice = formData.salePrice;
      let rootStock = formData.stock;

      if (formData.variants && formData.variants.length > 0) {
        rootPrice = formData.variants[0].price;
        rootSalePrice = formData.variants[0].salePrice;
        rootStock = formData.variants.reduce((acc, v) => acc + (Number(v.stock) || 0), 0);

        for (let i = 0; i < formData.variants.length; i++) {
          const v = formData.variants[i];
          const vPrice = Number(v.price) || 0;
          const vSalePrice = Number(v.salePrice) || 0;
          const vStock = Number(v.stock) || 0;

          if (vPrice < 0) {
            toast.error(`Variant "${v.name || `Variant ${i + 1}`}": Price cannot be negative`);
            return;
          }
          if (vSalePrice < 0) {
            toast.error(`Variant "${v.name || `Variant ${i + 1}`}": Sale price cannot be negative`);
            return;
          }
          if (vStock < 0) {
            toast.error(`Variant "${v.name || `Variant ${i + 1}`}": Stock cannot be negative`);
            return;
          }
          if (vSalePrice > vPrice) {
            toast.error(`Variant "${v.name || `Variant ${i + 1}`}": Sale price (${vSalePrice}) cannot be greater than MRP price (${vPrice})`);
            return;
          }
        }
      } else {
        if (Number(rootPrice) < 0) {
          toast.error("Price cannot be negative");
          return;
        }
        if (Number(rootSalePrice) < 0) {
          toast.error("Sale price cannot be negative");
          return;
        }
        if (Number(rootStock) < 0) {
          toast.error("Stock cannot be negative");
          return;
        }
        if (Number(rootSalePrice) > Number(rootPrice)) {
          toast.error("Sale price cannot be greater than MRP price");
          return;
        }
      }

      if (!formData.name || rootPrice === '' || rootPrice === undefined || rootStock === '' || rootStock === undefined || !formData.header || !formData.category || !formData.subcategory) {
        toast.error("Please fill all required fields, including categories");
        return;
      }

      // Product type decides the GST: food gets 5% under Section 9(5) automatically.
      if (!formData.productType) {
        toast.error("Please choose a Product Type");
        return;
      }
      const isFood = formData.productType === "FOOD";

      // HSN Code Validation (grocery / other products only)
      if (!isFood && !formData.hsnCode) {
        toast.error("Please provide an HSN Code");
        return;
      }
      const hsnRegex = /^(?:\d{4}|\d{6}|\d{8})$/;
      if (!isFood && (!hsnRegex.test(formData.hsnCode) || formData.hsnCode.startsWith("9963"))) {
        toast.error("HSN Code must be exactly 4, 6, or 8 digits (numeric only)");
        return;
      }

      // UPC Number Validation
      if (formData.upcNumber) {
        const upcRegex = /^(?:\d{8}|\d{12}|\d{13}|\d{14})$/;
        if (!upcRegex.test(formData.upcNumber)) {
          toast.error("UPC Number must be exactly 8, 12, 13, or 14 digits (numeric only)");
          return;
        }
      }

      const data = new FormData();
      data.append("name", formData.name);
      data.append("sku", formData.sku);
      data.append("description", formData.description);
      data.append("price", Number(rootPrice));
      data.append("salePrice", Number(rootSalePrice) || 0);
      data.append("stock", Number(rootStock));
      data.append("headerId", formData.header);
      data.append("categoryId", formData.category);
      data.append("subcategoryId", formData.subcategory);
      data.append("status", formData.status);
      data.append("isReturnable", formData.isReturnable);
      data.append("isOutOfStock", formData.isOutOfStock);
      if (formData.isReturnable) {
        data.append("returnWindow", Number(formData.returnWindow));
      }
      data.append("brand", formData.brand);
      data.append("weight", formData.weight);
      data.append("tags", formData.tags);
      data.append("productType", formData.productType);
      // Food: the server sets SAC 996331 and 5% (Section 9(5)).
      if (!isFood) {
        data.append("hsnCode", formData.hsnCode);
        data.append("gstRate", formData.gstRate);
      }
      if (formData.upcNumber) {
        data.append("upcNumber", formData.upcNumber);
      }
      
      // Additional Details
      if (formData.shelfLife) data.append("shelfLife", formData.shelfLife);
      if (formData.countryOfOrigin) data.append("countryOfOrigin", formData.countryOfOrigin);
      if (formData.fssaiLicense) data.append("fssaiLicense", formData.fssaiLicense);
      data.append("foodPreference", formData.foodPreference);
      data.append("variants", JSON.stringify(formData.variants));

      if (formData.mainImageFile) {
        data.append("mainImage", formData.mainImageFile);
      }
      if (formData.galleryFiles && formData.galleryFiles.length > 0) {
        formData.galleryFiles.forEach((file) => data.append("galleryImages", file));
      }

      if (editingItem) {
        const response = await sellerApi.updateProduct(editingItem._id || editingItem.id, data);
        const approvalStatus = response?.data?.result?.approvalStatus;
        if (approvalStatus === "pending") {
          toast.success("Product changes submitted for admin approval");
        } else {
          toast.success(response?.data?.message || "Product updated successfully");
        }
      } else {
        const response = await sellerApi.createProduct(data);
        const approvalStatus = response?.data?.result?.approvalStatus;
        if (approvalStatus === "pending") {
          toast.success("Product submitted for admin approval");
        } else {
          toast.success(response?.data?.message || "Product created successfully");
        }
      }

      setIsProductModalOpen(false);
      setEditingItem(null);
      fetchProducts();
    } catch (error) {
      toast.error(getProductSaveErrorMessage(error));
    }
  };

  const handleImageUpload = (e, type) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      const reader = new FileReader();
      reader.onloadend = () => {
        if (type === "main") {
          setFormData({ ...formData, mainImage: reader.result, mainImageFile: file });
        } else {
          setFormData({
            ...formData,
            galleryImages: [...formData.galleryImages, reader.result],
            galleryFiles: [...(formData.galleryFiles || []), file]
          });
        }
      };
      reader.readAsDataURL(file);
    }
  };

  const exportProducts = () => {
    console.log("Exporting products...");
    alert("Exporting " + safeProducts.length + " products as CSV (Simulation)");
  };

  const handleDeleteClick = (product) => {
    setItemToDelete(product);
    setIsDeleteModalOpen(true);
  };

  const confirmDelete = async () => {
    try {
      await sellerApi.deleteProduct(itemToDelete._id || itemToDelete.id);
      toast.success("Product deleted successfully");
      setIsDeleteModalOpen(false);
      setItemToDelete(null);
      fetchProducts();
    } catch (error) {
      toast.error("Failed to delete product");
    }
  };

  const handleToggleOutOfStock = async (product, checked) => {
    const targetId = String(product._id || product.id || "");
    try {
      // Optimistically update the UI
      setProducts((prev) => prev.map((p) => {
        const pId = String(p._id || p.id || "");
        if (pId === targetId && pId !== "") {
          return { ...p, isOutOfStock: checked };
        }
        return p;
      }));

      // Call API
      const formData = new FormData();
      formData.append("isOutOfStock", checked);
      await sellerApi.updateProduct(targetId, formData);
      toast.success(checked ? "Product marked as Out of Stock" : "Product marked as In Stock");
    } catch (error) {
      toast.error("Failed to update stock status");
      // Revert optimistic update
      setProducts((prev) => prev.map((p) => {
        const pId = String(p._id || p.id || "");
        if (pId === targetId && pId !== "") {
          return { ...p, isOutOfStock: !checked };
        }
        return p;
      }));
    }
  };

  const openEditModal = (item = null) => {
    if (item) {
      setFormData({
        name: item.name || "",
        sku: item.sku || "",
        description: item.description || "",
        price: item.price || "",
        salePrice: item.salePrice || "",
        stock: item.stock || "",
        lowStockAlert: item.lowStockAlert || 5,
        header: item.headerId?._id || item.headerId || "",
        category: item.categoryId?._id || item.categoryId || "",
        subcategory: item.subcategoryId?._id || item.subcategoryId || "",
        status: item.status || "active",
        isReturnable: item.isReturnable || false,
        isOutOfStock: item.isOutOfStock || false,
        returnWindow: item.returnWindow || 7,
        tags: Array.isArray(item.tags) ? item.tags.join(", ") : item.tags || "",
        weight: item.weight || "",
        brand: item.brand || "",
        productType: item.productType || "",
        hsnCode: item.hsnCode || "",
        gstRate: item.gstRate !== undefined && item.gstRate !== null ? Number(item.gstRate) : 18,
        upcNumber: item.upcNumber || "",
        shelfLife: item.shelfLife || "",
        countryOfOrigin: item.countryOfOrigin || "India",
        fssaiLicense: item.fssaiLicense || "",
        foodPreference: item.foodPreference || "none",
        mainImage: item.mainImage || null,
        galleryImages: item.galleryImages || [],
        variants: (item.variants && item.variants.length > 0) ? item.variants.map(v => ({ ...v, id: v._id || Date.now() })) : [
          {
            id: Date.now(),
            name: "",
            price: item.price || "",
            salePrice: item.salePrice || "",
            stock: item.stock || "",
            sku: item.sku || "",
          },
        ],
      });
      setEditingItem(item);
    } else {
      setFormData({
        name: "",
        sku: "",
        description: "",
        price: "",
        salePrice: "",
        stock: "",
        lowStockAlert: 5,
        category: "",
        header: "",
        status: "active",
        isReturnable: false,
        isOutOfStock: false,
        returnWindow: 7,
        tags: "",
        weight: "",
        brand: "",
        productType: "",
        hsnCode: "",
        gstRate: 18,
        upcNumber: "",
        shelfLife: "",
        countryOfOrigin: "India",
        fssaiLicense: "",
        foodPreference: "none",
        mainImage: null,
        galleryImages: [],
        variants: [
          {
            id: Date.now(),
            name: "",
            price: "",
            salePrice: "",
            stock: "",
            sku: "",
          },
        ],
      });
      setEditingItem(null);
    }
    setModalTab("general");
    setIsProductModalOpen(true);
  };


  // Handle body scroll locking for modals
  React.useEffect(() => {
    const hasOpenModal = isFilterOpen || isProductModalOpen || isDeleteModalOpen || isVariantsViewModalOpen;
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
  }, [isFilterOpen, isProductModalOpen, isDeleteModalOpen, isVariantsViewModalOpen]);

  return (
    <div className="space-y-6 pb-16">

      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-800 flex items-center gap-2">
            Product List
            <Badge
              variant="primary"
              className="text-[9px] px-1.5 py-0 font-bold tracking-wider uppercase">
              Live
            </Badge>
          </h1>
          <p className="text-gray-500 mt-1">
            Track your items, prices, and how many are left in stock.
          </p>
        </div>
        <button
          onClick={() => navigate("/seller/products/add")}
          className="flex items-center gap-2 bg-black  text-primary-foreground px-4 py-2 rounded-lg hover:bg-brand-700 transition-colors">
          <HiOutlinePlus className="h-5 w-5" />
          Add New Product
        </button>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          {
            label: "All Items",
            val: stats.total,
            icon: HiOutlineCube,
            color: "text-white",
            bg: "bg-slate-900",
            status: "All",
          },
          {
            label: "Active Items",
            val: stats.active,
            icon: HiOutlineCheckCircle,
            color: "text-white",
            bg: "bg-slate-900",
            status: "Active",
          },
          {
            label: "Low Stock",
            val: stats.lowStock,
            icon: HiOutlineExclamationCircle,
            color: "text-white",
            bg: "bg-slate-900",
            status: "Low Stock",
          },
          {
            label: "Out of Stock",
            val: stats.outOfStock,
            icon: HiOutlineArchiveBox,
            color: "text-white",
            bg: "bg-slate-900",
            status: "Out of Stock",
          },
        ].map((stat, i) => (
          <Card
            key={i}
            className={cn(
              "border-none shadow-sm ring-1 ring-slate-100 p-4 relative overflow-hidden group cursor-pointer",
              filterStatus === stat.status && "ring-2 ring-brand-500",
            )}
            onClick={() => setFilterStatus(stat.status)}
          >
            <div className="flex items-center gap-3">
              <div className={cn("h-10 w-10 rounded-xl flex items-center justify-center transition-transform group-hover:scale-110 duration-300", stat.bg, stat.color)}>
                <stat.icon className="h-5 w-5" />
              </div>
              <div>
                <p className="ds-label">{stat.label}</p>
                <h4 className="ds-stat-medium">{stat.val}</h4>
              </div>
            </div>
          </Card>
        ))}
      </div>

      {/* Toolbox */}

      <Card className="border-none shadow-sm ring-1 ring-slate-100 p-3 bg-white/60 backdrop-blur-xl">
        <div className="flex flex-col lg:flex-row gap-3 items-center">
          <div className="relative flex-1 group w-full">
            <HiOutlineMagnifyingGlass className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 group-focus-within:text-primary transition-all" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => {
                const value = e.target.value;
                setSearchTerm(value);
                const next = new URLSearchParams(searchParams);
                if (value) next.set("q", value);
                else next.delete("q");
                setSearchParams(next);
              }}
              placeholder="Search by name or SKU..."
              className="w-full pl-10 pr-4 py-2.5 bg-slate-100/50 border-none rounded-xl text-xs font-semibold text-slate-700 placeholder:text-slate-400 focus:ring-2 focus:ring-primary/5 transition-all outline-none"
            />
          </div>
          <div className="flex gap-2 shrink-0 w-full lg:w-auto">
            <select
              value={filterCategory}
              onChange={(e) => setFilterCategory(e.target.value)}
              className="flex-1 lg:flex-none px-4 py-2.5 bg-white ring-1 ring-slate-200 rounded-xl text-xs font-bold text-slate-700 focus:ring-2 focus:ring-primary/5 outline-none appearance-none cursor-pointer"
            >
              <option value="all">All Categories</option>
              {categories.map((h) => (
                <optgroup key={h._id || h.id} label={h.name}>
                  <option value={h._id || h.id}>All {h.name}</option>
                  {(h.children || []).map((c) => (
                    <option key={c._id || c.id} value={c._id || c.id}>
                      {c.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            <select
              value={filterApproval}
              onChange={(e) => setFilterApproval(e.target.value)}
              className="flex-1 lg:flex-none px-4 py-2.5 bg-white ring-1 ring-slate-200 rounded-xl text-xs font-bold text-slate-700 focus:ring-2 focus:ring-primary/5 outline-none appearance-none cursor-pointer"
              aria-label="Filter by approval status"
              title="Approval"
            >
              <option value="all">All Approvals</option>
              <option value="approved">Approved</option>
              <option value="pending">Pending</option>
              <option value="rejected">Rejected</option>
            </select>
            <button
              onClick={() => setIsFilterOpen((prev) => !prev)}
              className="flex items-center space-x-2 px-4 py-2.5 bg-white ring-1 ring-slate-200 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-50 transition-all"
            >
              <HiOutlineFunnel className="h-4 w-4" />
              <span>Filters</span>
            </button>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              className="flex-1 lg:flex-none px-4 py-2.5 bg-white ring-1 ring-slate-200 rounded-xl text-xs font-bold text-slate-700 focus:ring-2 focus:ring-primary/5 outline-none appearance-none cursor-pointer"
            >
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
              <option value="name-asc">Name A-Z</option>
              <option value="name-desc">Name Z-A</option>
              <option value="price-asc">Price Low-High</option>
              <option value="price-desc">Price High-Low</option>
              <option value="stock-asc">Stock Low-High</option>
              <option value="stock-desc">Stock High-Low</option>
            </select>
          </div>
        </div>
      </Card>


      {/* Product Table */}

      <Card className="border-none shadow-xl ring-1 ring-slate-100 overflow-hidden rounded-xl">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50/50 border-b border-slate-100">
                <th className="px-6 py-3 text-left text-[10px] font-semibold text-gray-600 uppercase tracking-wider">
                  Product
                </th>
                <th className="px-6 py-3 text-left text-[10px] font-semibold text-gray-600 uppercase tracking-wider">
                  Product Code
                </th>
                <th className="px-6 py-3 text-left text-[10px] font-semibold text-gray-600 uppercase tracking-wider">
                  Header
                </th>
                <th className="px-6 py-3 text-left text-[10px] font-semibold text-gray-600 uppercase tracking-wider">
                  Category
                </th>
                <th className="px-6 py-3 text-left text-[10px] font-semibold text-gray-600 uppercase tracking-wider">
                  Subcategory
                </th>
                <th className="px-6 py-3 text-center text-[10px] font-semibold text-gray-600 uppercase tracking-wider">
                  Variant
                </th>
                <th className="px-6 py-3 text-center text-[10px] font-semibold text-gray-600 uppercase tracking-wider">
                  Approval
                </th>
                <th className="px-6 py-3 text-center text-[10px] font-semibold text-gray-600 uppercase tracking-wider">
                  Out of Stock
                </th>
                <th className="px-6 py-3 text-right text-[10px] font-semibold text-gray-600 uppercase tracking-wider">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {filteredProducts.map((p) => (
                <tr
                  key={p._id || p.id}
                  className="hover:bg-gray-50/50 transition-colors group border-b border-gray-100 last:border-b-0">
                  <td className="px-6 py-4">
                    <div className="flex items-center gap-4">
                      <div className="h-14 w-14 rounded-lg overflow-hidden bg-slate-100 ring-1 ring-slate-200">
                        <img loading="lazy" src={
                            p.mainImage ||
                            p.image ||
                            "https://images.unsplash.com/photo-1550989460-0adf9ea622e2?auto=format&fit=crop&q=80&w=400&h=400"
                          }
                          alt={p.name}
                          className="h-full w-full object-cover group-hover:scale-110 transition-transform duration-500"
                        />
                      </div>
                      <div>
                        <p className="text-sm font-medium text-slate-900">
                          {p.name}
                        </p>
                        {String(p.approvalStatus || "").toLowerCase() === "pending" ? (
                          <p className="text-[10px] font-medium text-amber-600">
                            Hidden from customers until admin approval.
                          </p>
                        ) : null}
                        {String(p.approvalStatus || "").toLowerCase() === "rejected" ? (
                          <p className="text-[10px] font-medium text-rose-600">
                            {p.approvalNote ? `Rejected: ${p.approvalNote}` : "Rejected by admin. Update and resubmit."}
                          </p>
                        ) : null}
                      </div>
                    </div>
                  </td>
                  <td className="px-6 py-4">
                    <span className="text-sm font-medium text-slate-900">
                      {displaySku(p)}
                    </span>
                  </td>
                  <td className="px-6 py-4 text-left">
                    <div className="flex flex-col">
                      <span className="text-xs font-medium text-slate-900 uppercase tracking-tight bg-slate-100 px-3 py-0.5 rounded-full w-fit">
                        {p.headerId?.name || "N/A"}
                      </span>
                    </div>
                  </td>
                  <td className="px-6 py-4">
                    <span className="text-sm font-medium text-slate-900">
                      {p.categoryId?.name || "N/A"}
                    </span>
                  </td>
                  <td className="px-6 py-4">
                    <span className="text-sm font-medium text-slate-900">
                      {p.subcategoryId?.name || "N/A"}
                    </span>
                  </td>
                  <td className="px-6 py-4 text-center">
                    {p.variants?.length > 0 ? (
                      <div
                        onClick={() => {
                          setViewingVariants(p);
                          setIsVariantsViewModalOpen(true);
                        }}
                        className="flex flex-col items-center cursor-pointer hover:bg-slate-50 p-1.5 rounded-xl transition-all active:scale-95 group"
                      >
                        <Badge
                          variant="indigo"
                          className="text-xs font-medium px-3 py-0.5 group-hover:shadow-sm transition-all"
                        >
                          {p.variants.length} VARIANTS
                        </Badge>
                      </div>
                    ) : (
                      <span className="text-xs font-medium text-slate-400 bg-slate-50 border border-slate-100 px-2 py-1 rounded italic">
                        None
                      </span>
                    )}
                  </td>
                  <td className="px-6 py-4 text-center">
                    <div className="flex flex-col items-center gap-1">
                      <ApprovalBadge approvalStatus={p.approvalStatus} />
                      {p.approvalReviewedAt ? (
                        <span className="text-[10px] text-slate-400">
                          Reviewed
                        </span>
                      ) : p.approvalRequestedAt ? (
                        <span className="text-[10px] text-slate-400">
                          Submitted
                        </span>
                      ) : null}
                    </div>
                  </td>
                  <td className="px-6 py-4 text-center">
                    <label className="relative inline-flex items-center cursor-pointer">
                      <input
                        type="checkbox"
                        className="sr-only peer"
                        checked={p.isOutOfStock || false}
                        onChange={(e) => handleToggleOutOfStock(p, e.target.checked)}
                      />
                      <div className="w-9 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-rose-500"></div>
                    </label>
                  </td>
                  <td className="px-6 py-4 text-right">
                    <div className="flex items-center justify-end space-x-2">
                      <button
                        onClick={() => openEditModal(p)}
                        className="p-1 hover:text-brand-600 rounded-lg transition-all text-slate-500">
                        <HiOutlinePencilSquare className="h-4 w-4" />
                      </button>
                      <button
                        onClick={() => handleDeleteClick(p)}
                        className="p-1 hover:text-rose-600 rounded-lg transition-all text-slate-500">
                        <HiOutlineTrash className="h-4 w-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>


      {isFilterOpen && (
        <div
          ref={filterDropdownRef}
          className="absolute z-[9999] right-36 top-[350px] w-64 rounded-xl border border-slate-200 bg-white shadow-xl p-4 space-y-3"
        >
          <div>
            <p className="text-[11px] font-semibold text-slate-600 uppercase tracking-[0.18em] mb-1">
              Status
            </p>
            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 focus:ring-2 focus:ring-primary/10 outline-none bg-white"
            >
              <option value="All">All</option>
              <option value="Active">Active</option>
              <option value="Low Stock">Low Stock</option>
              <option value="Out of Stock">Out of Stock</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <p className="text-[11px] font-semibold text-slate-600 uppercase tracking-[0.18em] mb-1">
                Min Price
              </p>
              <input
                type="number"
                value={priceMin}
                onChange={(e) => setPriceMin(e.target.value)}
                placeholder="e.g. 100"
                className="w-full px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 focus:ring-2 focus:ring-primary/10 outline-none bg-white"
              />
            </div>
            <div>
              <p className="text-[11px] font-semibold text-slate-600 uppercase tracking-[0.18em] mb-1">
                Max Price
              </p>
              <input
                type="number"
                value={priceMax}
                onChange={(e) => setPriceMax(e.target.value)}
                placeholder="e.g. 1000"
                className="w-full px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 focus:ring-2 focus:ring-primary/10 outline-none bg-white"
              />
            </div>
          </div>
          <div className="flex items-center justify-between pt-1">
            <button
              type="button"
              onClick={() => {
                setFilterCategory("all");
                setFilterStatus("All");
                setFilterApproval("all");
                setPriceMin("");
                setPriceMax("");
                setSearchTerm("");
                setSearchParams({});
              }}
              className="text-[11px] font-bold text-slate-600 hover:text-slate-700"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={() => setIsFilterOpen(false)}
              className="px-3 py-1.5 text-[11px] font-semibold rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
            >
              Done
            </button>
          </div>
        </div>
      )}

      <div className="mt-4">
        <Pagination
          page={page}
          totalPages={Math.ceil(total / pageSize) || 1}
          total={total}
          pageSize={pageSize}
          onPageChange={(p) => fetchProducts(p, debouncedSearch)}
          onPageSizeChange={(newSize) => {
            setPageSize(newSize);
            setPage(1);
            fetchProducts(1, debouncedSearch);
          }}
          loading={isLoading}
        />
      </div>

      {/* Edit Modal (Copy from Admin) */}
      <AnimatePresence>
        {isProductModalOpen && (
          <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 lg:p-12 overflow-y-auto">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 bg-slate-900/40 backdrop-blur-md"
              onClick={() => setIsProductModalOpen(false)}
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              className="w-full max-w-5xl relative z-10 bg-white rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[calc(100vh-2rem)]">
              {/* Modal Header */}
              <div className="flex items-center justify-between p-6 border-b border-slate-100">
                <div className="flex items-center space-x-3">
                  <div className="h-10 w-10 bg-slate-900 text-white rounded-xl flex items-center justify-center">
                    <HiOutlineCube className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-lg font-bold text-slate-900">
                      Edit Product
                    </h3>
                    <div className="flex items-center space-x-2 mt-0.5">
                      <Badge
                        variant="primary"
                        className="text-[7px] font-bold uppercase tracking-widest px-1 bg-brand-100 text-brand-700">
                        SELLER
                      </Badge>
                      <HiOutlineChevronRight className="h-2.5 w-2.5 text-slate-300" />
                      <span className="text-xs font-bold text-slate-600 uppercase tracking-widest">
                        {formData.sku || "PENDING SKU"}
                      </span>
                    </div>
                  </div>
                </div>
                <button
                  onClick={() => setIsProductModalOpen(false)}
                  className="p-2 hover:bg-slate-100 rounded-full transition-colors text-slate-600">
                  <HiOutlineXMark className="h-5 w-5" />
                </button>
              </div>

              <div className="flex flex-col lg:flex-row flex-1 min-h-0 overflow-hidden">
                {/* Modal Sidebar Tabs */}
                <div
                  className="lg:w-1/4 bg-slate-50/50 border-r border-slate-100 p-4 space-y-1 overflow-y-auto min-h-0"
                  onWheel={handleModalScrollWheel}>
                  {[
                    {
                      id: "general",
                      label: "General Info",
                      icon: HiOutlineTag,
                    },
                    {
                      id: "variants",
                      label: "Item Variants",
                      icon: HiOutlineSwatch,
                    },
                    {
                      id: "category",
                      label: "Groups",
                      icon: HiOutlineFolderOpen,
                    },
                    { id: "media", label: "Photos", icon: HiOutlinePhoto },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      onClick={() => setModalTab(tab.id)}
                      className={cn(
                        "w-full flex items-center space-x-3 px-4 py-3 rounded-xl text-xs font-bold transition-all text-left",
                        modalTab === tab.id
                          ? "bg-white text-primary shadow-sm ring-1 ring-slate-100"
                          : "text-slate-600 hover:bg-slate-100",
                      )}>
                      <tab.icon className="h-4 w-4" />
                      <span>{tab.label}</span>
                    </button>
                  ))}

                  <div className="pt-8 px-4">
                    <div className="p-4 bg-brand-50 rounded-2xl border border-brand-100">
                      <p className="text-[9px] font-bold text-brand-600 uppercase tracking-widest mb-1">
                        Status
                      </p>
                      <select
                        value={formData.status}
                        onChange={(e) =>
                          setFormData({ ...formData, status: e.target.value })
                        }
                        className="w-full bg-transparent border-none text-xs font-bold text-brand-700 outline-none p-0 cursor-pointer focus:ring-0">
                        <option value="active">PUBLISHED</option>
                        <option value="inactive">DRAFT</option>
                      </select>
                    </div>
                  </div>
                </div>

                {/* Modal Content Area */}
                <div
                  className="flex-1 p-8 overflow-y-auto min-h-0 overscroll-contain custom-scrollbar"
                  onWheel={handleModalScrollWheel}>
                  {modalTab === "general" && (
                    <div className="space-y-6 animate-in fade-in slide-in-from-right-2 duration-300">
                      <div className="grid grid-cols-1 gap-6">
                        <div className="space-y-1.5 flex flex-col">
                          <label className="text-[10px] sm:text-xs font-bold text-slate-600 uppercase tracking-widest ml-1">
                            Product Title
                          </label>
                          <input
                            value={formData.name}
                            onChange={(e) => setFormData(prev => ({ ...prev, name: e.target.value }))}
                            className="w-full px-4 py-2.5 bg-slate-100 border-none rounded-xl text-sm font-semibold outline-none ring-primary/5 focus:ring-2"
                            placeholder="e.g. Premium Basmati Rice"
                          />
                        </div>
                      </div>
                      <div className="space-y-1.5 flex flex-col">
                        <label className="text-[10px] sm:text-xs font-bold text-slate-600 uppercase tracking-widest ml-1">
                          About this item
                        </label>
                        <textarea
                          value={formData.description}
                          onChange={(e) =>
                            setFormData({
                              ...formData,
                              description: e.target.value,
                            })
                          }
                          onWheel={(e) => e.stopPropagation()}
                          onTouchMove={(e) => e.stopPropagation()}
                          className="w-full px-4 py-3 bg-slate-100 border-none rounded-2xl text-sm font-semibold min-h-[160px] max-h-[260px] outline-none resize-none overflow-y-auto custom-scrollbar"
                          placeholder="Describe the item here..."
                        />
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <div className="space-y-1.5 flex flex-col">
                          <label className="text-[10px] sm:text-xs font-bold text-slate-600 uppercase tracking-widest ml-1">
                            Brand Name
                          </label>
                          <input
                            value={formData.brand}
                            onChange={(e) =>
                              setFormData({
                                ...formData,
                                brand: e.target.value,
                              })
                            }
                            className="w-full px-4 py-2.5 bg-slate-100 border-none rounded-xl text-sm font-semibold outline-none ring-primary/5 focus:ring-2"
                            placeholder="e.g. Amul"
                          />
                        </div>
                      </div>
                      <div className="space-y-1.5 flex flex-col">
                        <label className="text-[10px] sm:text-xs font-bold text-slate-600 uppercase tracking-widest ml-1">
                          Product Type <span className="text-rose-500">*</span>
                        </label>
                        <select
                          value={formData.productType}
                          onChange={(e) => {
                            const productType = e.target.value;
                            setFormData((prev) => ({
                              ...prev,
                              productType,
                              // Moving food to goods: the restaurant SAC is not a goods HSN.
                              ...(productType === "GOODS" && String(prev.hsnCode || "").startsWith("9963") ? { hsnCode: "", gstRate: 18 } : {}),
                            }));
                          }}
                          className="w-full px-4 py-2.5 bg-slate-100 border-none rounded-xl text-sm font-semibold outline-none ring-primary/5 focus:ring-2 cursor-pointer"
                        >
                          <option value="">Select Product Type</option>
                          <option value="FOOD">Food Products</option>
                          <option value="GOODS">Grocery / Other Products</option>
                        </select>
                        {formData.productType === "FOOD" && (
                          <p className="text-[11px] text-emerald-700 bg-emerald-50 rounded-lg px-3 py-2 ml-1">
                            GST is applied automatically: 5% under Section 9(5), SAC 996331. Zoogno pays this GST and invoices the food.
                          </p>
                        )}
                      </div>
                      {formData.productType === "GOODS" && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <div className="space-y-1.5 flex flex-col">
                          <label className="text-[10px] sm:text-xs font-bold text-slate-600 uppercase tracking-widest ml-1">
                            HSN Code <span className="text-rose-500">*</span>
                          </label>
                          <input
                            value={formData.hsnCode}
                            onChange={(e) => setFormData({ ...formData, hsnCode: e.target.value })}
                            className="w-full px-4 py-2.5 bg-slate-100 border-none rounded-xl text-sm font-semibold outline-none ring-primary/5 focus:ring-2 transition-all"
                            placeholder="Example: 48194000"
                            type="text"
                          />
                          <p className="text-[10px] text-slate-500 ml-1">Must be 4, 6 or 8 digits</p>
                        </div>
                        <div className="space-y-1.5 flex flex-col">
                          <label className="text-[10px] sm:text-xs font-bold text-slate-600 uppercase tracking-widest ml-1">
                            GST Rate (%) <span className="text-rose-500">*</span>
                          </label>
                          <select
                            value={String(formData.gstRate)}
                            onChange={(e) => setFormData({ ...formData, gstRate: Number(e.target.value) })}
                            className="w-full px-4 py-2.5 bg-slate-100 border-none rounded-xl text-sm font-semibold outline-none ring-primary/5 focus:ring-2 cursor-pointer"
                          >
                            <option value="0">0% (Exempt)</option>
                            <option value="5">5%</option>
                            <option value="12">12%</option>
                            <option value="18">18%</option>
                            <option value="28">28%</option>
                          </select>
                          <p className="text-[10px] text-slate-500 ml-1">Default is 18%</p>
                        </div>
                      </div>
                      )}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <div className="space-y-1.5 flex flex-col">
                          <label className="text-[10px] sm:text-xs font-bold text-slate-600 uppercase tracking-widest ml-1">
                            UPC Number
                          </label>
                          <input
                            value={formData.upcNumber}
                            onChange={(e) => setFormData({ ...formData, upcNumber: e.target.value })}
                            className="w-full px-4 py-2.5 bg-slate-100 border-none rounded-xl text-sm font-semibold outline-none ring-primary/5 focus:ring-2 transition-all"
                            placeholder="Example: 890123456789"
                            type="text"
                          />
                          <p className="text-[10px] text-slate-500 ml-1">Optional. Must be 8, 12, 13 or 14 digits</p>
                        </div>
                        <div className="space-y-1.5 flex flex-col">
                          <label className="text-[10px] sm:text-xs font-bold text-slate-600 uppercase tracking-widest ml-1">
                            Search Keywords (Tags)
                          </label>
                          <input
                            value={formData.tags}
                            onChange={(e) => setFormData({ ...formData, tags: e.target.value })}
                            className="w-full px-4 py-2.5 bg-slate-100 border-none rounded-xl text-sm font-semibold outline-none ring-primary/5 focus:ring-2 transition-all"
                            placeholder="e.g. dhudh, milks, Guras, Khira"
                            type="text"
                          />
                          <p className="text-[10px] text-slate-500 ml-1">Comma-separated alternative names for search.</p>
                        </div>
                      </div>

                      {/* Additional Details */}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mt-6">
                        <div className="space-y-1.5 flex flex-col">
                          <label className="text-[10px] sm:text-xs font-bold text-slate-600 uppercase tracking-widest ml-1">
                            Shelf Life
                          </label>
                          <input
                            value={formData.shelfLife}
                            onChange={(e) => setFormData({ ...formData, shelfLife: e.target.value })}
                            className="w-full px-4 py-2.5 bg-slate-100 border-none rounded-xl text-sm font-semibold outline-none ring-primary/5 focus:ring-2 transition-all"
                            placeholder="Example: 3 Days, 1 Year"
                            type="text"
                          />
                          <p className="text-[10px] text-slate-500 ml-1">Optional.</p>
                        </div>
                        <div className="space-y-1.5 flex flex-col">
                          <label className="text-[10px] sm:text-xs font-bold text-slate-600 uppercase tracking-widest ml-1">
                            Country of Origin
                          </label>
                          <input
                            value={formData.countryOfOrigin}
                            onChange={(e) => setFormData({ ...formData, countryOfOrigin: e.target.value })}
                            className="w-full px-4 py-2.5 bg-slate-100 border-none rounded-xl text-sm font-semibold outline-none ring-primary/5 focus:ring-2 transition-all"
                            placeholder="Example: India"
                            type="text"
                          />
                          <p className="text-[10px] text-slate-500 ml-1">Default is India.</p>
                        </div>
                        <div className="space-y-1.5 flex flex-col">
                          <label className="text-[10px] sm:text-xs font-bold text-slate-600 uppercase tracking-widest ml-1">
                            FSSAI License
                          </label>
                          <input
                            value={formData.fssaiLicense}
                            onChange={(e) => setFormData({ ...formData, fssaiLicense: e.target.value })}
                            className="w-full px-4 py-2.5 bg-slate-100 border-none rounded-xl text-sm font-semibold outline-none ring-primary/5 focus:ring-2 transition-all"
                            placeholder="Example: 1001234567890"
                            type="text"
                          />
                          <p className="text-[10px] text-slate-500 ml-1">Optional. Required for food items.</p>
                        </div>
                        <div className="space-y-1.5 flex flex-col">
                          <label className="text-[10px] sm:text-xs font-bold text-slate-600 uppercase tracking-widest ml-1">
                            Food Preference
                          </label>
                          <select
                            value={formData.foodPreference}
                            onChange={(e) => setFormData({ ...formData, foodPreference: e.target.value })}
                            className="w-full px-4 py-2.5 bg-slate-100 border-none rounded-xl text-sm font-semibold outline-none ring-primary/5 focus:ring-2 cursor-pointer"
                          >
                            <option value="none">Not Applicable (Non-food)</option>
                            <option value="veg">Veg</option>
                            <option value="non-veg">Non-Veg</option>
                          </select>
                          <p className="text-[10px] text-slate-500 ml-1">Shows green/red icon on app.</p>
                        </div>
                      </div>

                      {/* Bank Settlement Breakdown */}
                      <div className="bg-slate-50 rounded-xl p-5 border border-slate-200 mt-6 animate-in fade-in slide-in-from-bottom-2">
                        <h3 className="text-sm font-bold text-slate-800 mb-4 flex items-center justify-between">
                          <span>Bank Settlement Breakdown</span>
                          {isPreviewLoading && <HiOutlineArrowPath className="animate-spin text-slate-400" />}
                        </h3>

                        {settlementPreview ? (
                          <div className="space-y-3">
                            <div className="flex justify-between text-xs font-medium text-slate-600">
                              <span>Customer Price</span>
                              <span>₹{settlementPreview.customerPrice?.toLocaleString()}</span>
                            </div>
                            <div className="flex justify-between text-xs font-medium text-slate-600">
                              <span>Commission fee ({settlementPreview.commissionPercentage}%)</span>
                              <span className="text-rose-500">-₹{settlementPreview.commissionFee?.toLocaleString()}</span>
                            </div>
                            {settlementPreview.commissionGstAmount > 0 && (
                              <div className="flex justify-between text-xs font-medium text-slate-600">
                                <span>GST on commission (18%)</span>
                                <span className="text-rose-500">-₹{settlementPreview.commissionGstAmount?.toLocaleString()}</span>
                              </div>
                            )}
                            {settlementPreview.tcsAmount > 0 && (
                              <div className="flex justify-between text-xs font-medium text-slate-600">
                                <span>GST TCS ({settlementPreview.tcsRate}%)</span>
                                <span className="text-rose-500">-₹{settlementPreview.tcsAmount?.toLocaleString()}</span>
                              </div>
                            )}
                            {settlementPreview.handlingFee > 0 && (
                              <div className="flex justify-between text-xs font-medium text-slate-600">
                                <span>Handling charge</span>
                                <span className="text-rose-500">-₹{settlementPreview.handlingFee?.toLocaleString()}</span>
                              </div>
                            )}

                            <div className="border-t border-dashed border-slate-300 pt-3 mt-3">
                              <div className="flex justify-between text-sm font-black text-slate-900">
                                <span>Bank settlement amount</span>
                                <span className="text-brand-600">₹{settlementPreview.bankSettlementAmount?.toLocaleString()}</span>
                              </div>
                            </div>
                          </div>
                        ) : (
                          <div className="text-xs text-slate-500 italic text-center py-4">
                            Enter product price and select categories to see your expected earnings.
                          </div>
                        )}
                      </div>

                      <div className="grid grid-cols-1 gap-6 pt-2">
                        <div className="flex items-center justify-between p-4 bg-slate-50 border border-slate-100 rounded-xl">
                          <div>
                            <p className="text-xs font-bold text-slate-800">Out of Stock</p>
                            <p className="text-[10px] font-medium text-slate-500">Manually mark product as out of stock</p>
                          </div>
                          <label className="relative inline-flex items-center cursor-pointer">
                            <input
                              type="checkbox"
                              className="sr-only peer"
                              checked={formData.isOutOfStock}
                              onChange={(e) => setFormData({ ...formData, isOutOfStock: e.target.checked })}
                            />
                            <div className="w-9 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-rose-500"></div>
                          </label>
                        </div>
                        <div className="flex items-center justify-between p-4 bg-slate-50 border border-slate-100 rounded-xl">
                          <div>
                            <p className="text-xs font-bold text-slate-800">Returnable Item</p>
                            <p className="text-[10px] font-medium text-slate-500">Allow customers to return this item after delivery</p>
                          </div>
                          <label className="relative inline-flex items-center cursor-pointer">
                            <input
                              type="checkbox"
                              className="sr-only peer"
                              checked={formData.isReturnable}
                              onChange={(e) => setFormData({ ...formData, isReturnable: e.target.checked })}
                            />
                            <div className="w-9 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-primary"></div>
                          </label>
                        </div>
                        {formData.isReturnable && (
                          <div className="flex items-center justify-between p-4 bg-slate-50 border border-slate-100 rounded-xl mt-2 animate-in fade-in slide-in-from-top-2">
                            <div>
                              <p className="text-xs font-bold text-slate-800">Return Window (Days)</p>
                              <p className="text-[10px] font-medium text-slate-500">Number of days a customer has to return the item</p>
                            </div>
                            <div className="w-24">
                              <input
                                type="number"
                                min="1"
                                value={formData.returnWindow}
                                onChange={(e) => setFormData({ ...formData, returnWindow: e.target.value })}
                                className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm font-semibold outline-none ring-primary/5 focus:ring-2 focus:border-primary transition-all text-center"
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                  {/* Additional tabs populated as needed */}
                  {modalTab === "category" && (
                    <div className="space-y-6 animate-in fade-in slide-in-from-right-2 duration-300">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <div className="space-y-1.5 flex flex-col">
                          <label className="text-[10px] sm:text-xs font-bold text-slate-600 uppercase tracking-widest ml-1">
                            Main Group <span className="text-rose-500">*</span>
                          </label>
                          <select
                            value={formData.header}
                            onChange={(e) =>
                              setFormData({ ...formData, header: e.target.value, category: "", subcategory: "" })
                            }
                            className="w-full px-4 py-2.5 bg-slate-100 border-none rounded-xl text-sm font-bold outline-none cursor-pointer">
                            <option value="">Select Main Group</option>
                            {categories.map((h) => (
                              <option key={h._id || h.id} value={h._id || h.id}>
                                {h.name}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="space-y-1.5 flex flex-col">
                          <label className="text-[10px] sm:text-xs font-bold text-slate-600 uppercase tracking-widest ml-1">
                            Specific Category <span className="text-rose-500">*</span>
                          </label>
                          <select
                            value={formData.category}
                            onChange={(e) =>
                              setFormData({ ...formData, category: e.target.value, subcategory: "" })
                            }
                            disabled={!formData.header}
                            className="w-full px-4 py-2.5 bg-slate-100 border-none rounded-xl text-sm font-bold outline-none cursor-pointer disabled:opacity-50">
                            <option value="">Select Category</option>
                            {categories
                              .find((h) => String(h._id || h.id) === String(formData.header))
                              ?.children?.map((c) => (
                                <option key={c._id || c.id} value={c._id || c.id}>
                                  {c.name}
                                </option>
                              ))}
                          </select>
                        </div>
                      </div>
                      <div className="space-y-1.5 flex flex-col">
                        <label className="text-[10px] sm:text-xs font-bold text-slate-600 uppercase tracking-widest ml-1">
                          Sub-Category <span className="text-rose-500">*</span>
                        </label>
                        <select
                          value={formData.subcategory}
                          onChange={(e) =>
                            setFormData({ ...formData, subcategory: e.target.value })
                          }
                          disabled={!formData.category}
                          className="w-full px-4 py-2.5 bg-slate-100 border-none rounded-xl text-sm font-bold outline-none cursor-pointer disabled:opacity-50">
                          <option value="">Select Sub-Category</option>
                          {categories
                            .find((h) => String(h._id || h.id) === String(formData.header))
                            ?.children?.find((c) => String(c._id || c.id) === String(formData.category))
                            ?.children?.map((sc) => (
                              <option key={sc._id || sc.id} value={sc._id || sc.id}>
                                {sc.name}
                              </option>
                            ))}
                        </select>
                      </div>
                    </div>
                  )}

                  {modalTab === "media" && (
                    <div className="space-y-8 animate-in fade-in slide-in-from-right-2 duration-300">
                      <div className="space-y-3">
                        <label className="text-xs font-bold text-slate-600 uppercase tracking-widest ml-1">
                          Main Cover Photo
                        </label>
                        <div className="flex flex-col md:flex-row items-start gap-6">
                          <div className="w-48 aspect-square rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50 flex flex-col items-center justify-center group hover:border-primary hover:bg-primary/5 transition-all cursor-pointer overflow-hidden relative">
                            <input
                              type="file"
                              className="absolute inset-0 opacity-0 cursor-pointer z-10"
                              onChange={(e) => handleImageUpload(e, "main")}
                            />
                            {formData.mainImage ? (
                              <img loading="lazy" src={formData.mainImage} alt="Main Preview" className="w-full h-full object-cover" />
                            ) : (
                              <div className="flex flex-col items-center">
                                <HiOutlinePhoto className="h-10 w-10 text-slate-200" />
                                <p className="text-[10px] text-slate-600 font-bold mt-2">UPLOAD</p>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="space-y-3">
                        <label className="text-xs font-bold text-slate-600 uppercase tracking-widest ml-1">
                          Gallery Photos
                        </label>
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                          {(formData.galleryImages || []).slice(0, 4).map((img, idx) => (
                            <div
                              key={`${img}-${idx}`}
                              className="aspect-square rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50 overflow-hidden relative">
                              <img loading="lazy" src={img} alt={`Gallery ${idx + 1}`} className="w-full h-full object-cover" />
                            </div>
                          ))}
                          {Array.from({ length: Math.max(0, 4 - (formData.galleryImages || []).length) }).map((_, idx) => (
                            <div
                              key={`upload-${idx}`}
                              className="aspect-square rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50 flex flex-col items-center justify-center group hover:border-primary hover:bg-primary/5 transition-all cursor-pointer overflow-hidden relative">
                              <input
                                type="file"
                                className="absolute inset-0 opacity-0 cursor-pointer z-10"
                                onChange={(e) => handleImageUpload(e, "gallery")}
                              />
                              <div className="flex flex-col items-center">
                                <HiOutlinePhoto className="h-8 w-8 text-slate-200" />
                                <p className="text-[10px] text-slate-600 font-bold mt-2">UPLOAD</p>
                              </div>
                            </div>
                          ))}
                        </div>
                        <p className="text-[10px] text-slate-500 font-medium">
                          Existing gallery images are shown here. Uploading new images will append them to the gallery.
                        </p>
                      </div>
                    </div>
                  )}

                  {modalTab === "variants" && (
                    <div className="space-y-6 animate-in fade-in slide-in-from-right-2 duration-300">
                      <div className="flex items-center justify-between">
                        <h4 className="text-sm font-bold">Product Variants</h4>
                        <button
                          type="button"
                          onClick={() =>
                            setFormData((prev) => ({
                              ...prev,
                              variants: [
                                ...prev.variants,
                                {
                                  id: Date.now(),
                                  name: "",
                                  price: "",
                                  salePrice: "",
                                  stock: "",
                                  sku: "",
                                },
                              ],
                            }))
                          }
                          className="bg-primary/10 text-primary px-3 py-1 rounded-lg text-[10px] font-bold">+ ADD</button>
                      </div>
                      <div className="space-y-3">
                        {formData.variants.map((v, i) => (
                          <div key={v.id} className="p-4 bg-slate-50 rounded-2xl border border-slate-100 grid grid-cols-1 md:grid-cols-6 gap-4 items-end">
                            <div className="md:col-span-2 space-y-1">
                              <label className="text-[8px] font-bold text-slate-600 uppercase tracking-widest ml-1">Variant Name</label>
                              <input value={v.name} onChange={e => {
                                const news = [...formData.variants];
                                news[i].name = e.target.value;
                                setFormData({ ...formData, variants: news });
                              }} placeholder="e.g. 1kg, 1 pack, 1 liter..." className="w-full bg-white px-3 py-2 rounded-xl text-xs ring-1 ring-slate-100 outline-none" />
                            </div>
                            <div className="space-y-1">
                              <label className="text-[8px] font-bold text-slate-600 uppercase tracking-widest ml-1">Price</label>
                              <input type="number" min="0" value={v.price} onChange={e => {
                                const news = [...formData.variants];
                                news[i].price = e.target.value;
                                setFormData({ ...formData, variants: news });
                              }} placeholder="Price" className="w-full bg-white px-3 py-2 rounded-xl text-xs ring-1 ring-slate-100 outline-none" />
                            </div>
                            <div className="space-y-1">
                              <label className="text-[8px] font-bold text-brand-400 uppercase tracking-widest ml-1">Sale Price</label>
                              <input type="number" min="0" value={v.salePrice} onChange={e => {
                                const news = [...formData.variants];
                                news[i].salePrice = e.target.value;
                                setFormData({ ...formData, variants: news });
                              }} placeholder="Sale" className="w-full bg-brand-50/50 px-3 py-2 rounded-xl text-xs ring-1 ring-brand-100 text-brand-700 outline-none" />
                            </div>
                            <div className="space-y-1">
                              <label className="text-[8px] font-bold text-slate-600 uppercase tracking-widest ml-1">Stock</label>
                              <input type="number" min="0" value={v.stock} onChange={e => {
                                const news = [...formData.variants];
                                news[i].stock = e.target.value;
                                setFormData({ ...formData, variants: news });
                              }} placeholder="Stock" className="w-full bg-white px-3 py-2 rounded-xl text-xs ring-1 ring-slate-100 outline-none" />
                            </div>
                            <div className="flex items-center gap-2">
                              <button type="button" onClick={() => {
                                setFormData((prev) => {
                                  const remaining = prev.variants.filter((_, idx) => idx !== i);
                                  return { ...prev, variants: remaining };
                                });
                              }} className="text-rose-500 p-2 hover:bg-rose-50 rounded-lg shrink-0 mb-0.5">
                                <HiOutlineTrash className="h-4 w-4" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Modal Footer */}
              <div className="p-6 border-t border-slate-100 bg-slate-50/50 flex items-center justify-end gap-3">
                <button
                  onClick={() => setIsProductModalOpen(false)}
                  className="px-6 py-2.5 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100">
                  CLOSE
                </button>
                <button
                  onClick={handleSave}
                  className="bg-slate-900 text-white px-10 py-2.5 rounded-xl text-xs font-bold shadow-xl hover:-translate-y-0.5 transition-all">
                  SAVE CHANGES
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Delete Modal */}
      <Modal
        isOpen={isDeleteModalOpen}
        onClose={() => setIsDeleteModalOpen(false)}
        title="Confirm Deletion"
        size="sm"
        footer={
          <div className="flex gap-4 justify-end w-full">
            <button
              onClick={() => setIsDeleteModalOpen(false)}
              className="px-4 py-2 text-sm font-semibold text-slate-600 hover:text-slate-700 transition-colors">
              Cancel
            </button>
            <button
              onClick={confirmDelete}
              className="px-6 py-2.5 bg-rose-600 text-white rounded-xl text-sm font-semibold shadow-lg shadow-rose-100 hover:bg-rose-700 transition-all active:scale-95">
              Delete product
            </button>
          </div>
        }>
        <div className="px-6 py-6 flex flex-col items-center text-center space-y-5">
          <div className="h-18 w-18 md:h-20 md:w-20 bg-rose-50 rounded-full flex items-center justify-center text-rose-500">
            <HiOutlineTrash className="h-9 w-9 md:h-10 md:w-10" />
          </div>
          <div className="space-y-2 max-w-md">
            <h4 className="text-lg font-semibold text-slate-900">
              Are you absolutely sure?
            </h4>
            <p className="text-sm text-slate-600 leading-relaxed">
              This action cannot be undone. This will permanently remove{" "}
              <span className="font-semibold text-slate-900">
                {itemToDelete?.name}
              </span>{" "}
              from the catalog.
            </p>
          </div>
        </div>
      </Modal>

      {/* Viewing Variants Modal */}
      <Modal
        isOpen={isVariantsViewModalOpen}
        onClose={() => setIsVariantsViewModalOpen(false)}
        title="Product Variants Details"
        size="lg"
      >
        <div className="py-2">
          <div className="flex items-center gap-4 mb-6 p-4 bg-slate-50 rounded-2xl border border-slate-100">
            <div className="h-16 w-16 bg-white rounded-xl shadow-sm overflow-hidden flex items-center justify-center border border-slate-100">
              {viewingVariants?.mainImage || viewingVariants?.galleryImages?.[0] || viewingVariants?.image ? (
                <img loading="lazy" src={viewingVariants.mainImage || viewingVariants.galleryImages?.[0] || viewingVariants.image} alt="" className="h-full w-full object-cover" />
              ) : (
                <HiOutlineCube className="h-8 w-8 text-slate-200" />
              )}
            </div>
            <div>
              <h3 className="text-lg font-black text-slate-900 leading-tight">{viewingVariants?.name}</h3>
              <div className="flex items-center gap-2 mt-1">
                <Badge variant="primary" className="text-[8px] font-bold uppercase tracking-widest px-1.5 py-0.5">{viewingVariants?.categoryId?.name || 'Category'}</Badge>
                <span className="text-xs font-bold text-slate-600 uppercase tracking-widest">Master SKU: {viewingVariants?.sku || viewingVariants?._id?.slice(-6).toUpperCase() || 'N/A'}</span>
              </div>
            </div>
          </div>

          <div className="overflow-hidden rounded-2xl border border-slate-100 shadow-sm bg-white">
            <table className="w-full text-left">
              <thead>
                <tr className="bg-slate-50/50 border-b border-slate-100">
                  <th className="px-6 py-4 text-[10px] font-black text-slate-600 uppercase tracking-widest">Variant Specification</th>
                  <th className="px-6 py-4 text-[10px] font-black text-slate-600 uppercase tracking-widest text-center">Unit Price</th>
                  <th className="px-6 py-4 text-[10px] font-black text-slate-600 uppercase tracking-widest text-center">Available Stock</th>
                  <th className="px-6 py-4 text-[10px] font-black text-slate-600 uppercase tracking-widest text-right">Variant SKU</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {viewingVariants?.variants?.map((v, idx) => (
                  <tr key={idx} className="hover:bg-slate-50/30 transition-all cursor-default">
                    <td className="px-6 py-4">
                      <div className="flex flex-col">
                        <span className="text-xs font-black text-slate-700 group-hover:text-primary transition-colors">{v.name}</span>
                        <span className="text-[9px] text-slate-600 font-bold uppercase tracking-widest mt-0.5">Variation {idx + 1}</span>
                      </div>
                    </td>
                    <td className="px-6 py-4 text-center">
                      <div className="flex flex-col items-center">
                        <span className={cn("text-xs font-bold", v.salePrice > 0 ? "text-slate-600 line-through scale-90" : "text-slate-900")}>₹{v.price}</span>
                        {v.salePrice > 0 && <span className="text-xs font-bold text-brand-600">₹{v.salePrice}</span>}
                      </div>
                    </td>
                    <td className="px-6 py-4 text-center">
                      <Badge variant={v.stock === 0 ? "rose" : v.stock <= 10 ? "amber" : "emerald"} className="text-[10px] font-black uppercase tracking-widest px-2 shadow-sm">
                        {v.stock === 0 ? 'OUT OF STOCK' : `${v.stock} UNITS`}
                      </Badge>
                    </td>
                    <td className="px-6 py-4 text-right">
                      <span className="text-[10px] font-bold text-slate-600 font-mono tracking-tighter uppercase bg-slate-100 px-2 py-1 rounded-lg">
                        {v.sku || 'N/A'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-8 flex justify-end">
            <button
              onClick={() => setIsVariantsViewModalOpen(false)}
              className="bg-slate-900 text-white px-8 py-3 rounded-2xl text-[10px] font-black uppercase tracking-widest shadow-xl hover:-translate-y-0.5 transition-all active:scale-95"
            >
              CLOSE VIEWER
            </button>
          </div>
        </div>
      </Modal>
    </div >
  );
};

export default ProductManagement;

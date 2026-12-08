import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  FileBarChart, Download, Filter, RefreshCw, Package,
  ChevronDown, X, CheckCircle, AlertCircle, Loader,
  ArrowUp, ArrowDown, ArrowUpDown, Search, Settings, Braces, Trash2, Plus
} from "lucide-react";
import adminFinanceApi from "../services/api/financeApi";
import adminUsersApi from "../services/api/usersApi";

// ─── Constants ────────────────────────────────────────────────────────────────

const CURRENT_FY = (() => {
  const now = new Date();
  const yr = now.getFullYear();
  const mo = now.getMonth() + 1;
  return mo >= 4 ? `${yr}-${String(yr + 1).slice(-2)}` : `${yr - 1}-${String(yr).slice(-2)}`;
})();

const MONTHS = [
  "Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec","Jan","Feb","Mar"
];

const FY_OPTIONS = (() => {
  const yr = new Date().getFullYear();
  return [`${yr - 1}-${String(yr).slice(-2)}`, `${yr}-${String(yr + 1).slice(-2)}`];
})();

const REPORT_TYPES = [
  {
    id: "money_breakdown",
    label: "Order Money Breakdown",
    desc: "Per order: product value, rate-wise GST, fees and their GST, commission, TCS and payouts",
    color: "#059669",
    icon: "💰",
  },
  {
    id: "gst_rate_summary",
    label: "GST Rate-wise Summary",
    desc: "Taxable value and CGST/SGST/IGST for each GST rate and month, net of returns",
    color: "#2563eb",
    icon: "📐",
  },
  {
    id: "seller_tcs",
    label: "Seller-wise TCS (Section 52)",
    desc: "TCS withheld per seller and month, net of returns, split IGST/CGST/SGST",
    color: "#b45309",
    icon: "🧾",
  },
  {
    id: "seller_sales",
    label: "Seller Sales GST",
    desc: "Seller product sales with HSN, taxable value, IGST/CGST/SGST, TCS",
    color: "#6366f1",
    icon: "📦",
  },
  {
    id: "documents_issued",
    label: "Documents Issued (Invoice Register)",
    desc: "All sellers' tax invoices, cancelled invoices, credit & debit notes with BOTH numbers, plus a GSTR-1 Table 13 series summary",
    color: "#0d9488",
    icon: "🗂️",
  },
  {
    id: "service_invoice",
    label: "Zoogno Service Invoices",
    desc: "Platform fee & delivery fee invoices raised by Zoogno",
    color: "#0ea5e9",
    icon: "🧾",
  },
  {
    id: "commission",
    label: "Seller Commission",
    desc: "Commission invoices Zoogno raises to sellers with GST",
    color: "#f59e0b",
    icon: "💼",
  },
  {
    id: "commission_summary",
    label: "Zoogno Commission Summary",
    desc: "GSTR-1 B2B-style summary — grouped by seller & invoice, rate-wise tax breakdown, with grand Total",
    color: "#8b5cf6",
    icon: "🧮",
  },
  {
    id: "seller_commission_summary",
    label: "Seller-wise Commission Summary",
    desc: "Per-seller totals — same B2B layout but with individual seller Total rows + Grand Total",
    color: "#14b8a6",
    icon: "📋",
  },
  {
    id: "settlement",
    label: "Settlement Report",
    desc: "Per-settlement reconciliation for CA accounting",
    color: "#10b981",
    icon: "⚖️",
  },
  {
    id: "reconciliation",
    label: "GST Reconciliation Summary",
    desc: "Monthly consolidated GST working (GSTR-1/3B/8 ready)",
    color: "#ec4899",
    icon: "📊",
  },
  // Zoogno's own GSTIN, from its document register (ZF / ZS / CR / CU). Fixed columns: no
  // field template. Orders priced before GST was added at checkout have no such documents.
  {
    id: "section_9_5",
    label: "Section 9(5) Restaurant Supplies",
    desc: "Food and packaging Zoogno pays GST on as the operator (ZF), net of credit notes, summarised by restaurant registration, place of supply and rate",
    color: "#dc2626",
    icon: "🍽️",
    noTemplate: true,
  },
  {
    id: "zoogno_commission",
    label: "Commission Invoices (CR / CU)",
    desc: "Zoogno's commission invoices to registered (CR, B2B) and unregistered (CU, B2C) sellers, with a monthly summary",
    color: "#d97706",
    icon: "🧾",
    noTemplate: true,
  },
  {
    id: "zoogno_documents_issued",
    label: "Zoogno Documents Issued",
    desc: "Every ZF / ZS / CR / CU number, cancelled ones and credit notes included, with the GSTR-1 Table 13 series summary",
    color: "#0f766e",
    icon: "🗂️",
    noTemplate: true,
  },
  {
    id: "zoogno_hsn_summary",
    label: "Zoogno SAC Summary",
    desc: "Taxable value and tax on Zoogno's documents by SAC and rate, B2B and B2C, with 9(5) supplies kept apart (GSTR-1 Table 12)",
    color: "#4f46e5",
    icon: "🔢",
    noTemplate: true,
  },
  {
    id: "zoogno_place_of_supply",
    label: "Place of Supply Summary",
    desc: "Every line of Zoogno's documents by place of supply (customer's or restaurant's State), inter-State (IGST) or intra-State (CGST + SGST) and rate (GSTR-1 Tables 4A / 7)",
    color: "#7c3aed",
    icon: "📍",
    noTemplate: true,
  },
  // Customer service fees (platform, delivery, surge, handling) on their own.
  {
    id: "service_fees_hsn_summary",
    label: "Service Fees SAC Summary",
    desc: "Customer service fees only (platform, delivery, surge, handling) on ZF and ZS invoices: taxable value and GST by SAC and rate, B2B and B2C (GSTR-1 Table 12)",
    color: "#0284c7",
    icon: "🔢",
    noTemplate: true,
  },
  {
    id: "service_fees_documents_issued",
    label: "Service Fees Documents Issued",
    desc: "ZF and ZS invoice numbers and credit notes, cancelled ones included, with series-wise counts (GSTR-1 Table 13)",
    color: "#0369a1",
    icon: "🗂️",
    noTemplate: true,
  },
  // Commission to sellers, registered (CR) and unregistered (CU) kept apart.
  {
    id: "commission_registered",
    label: "Commission – Registered Sellers (CR)",
    desc: "Commission invoices to GST-registered sellers (B2B), with seller GSTIN and a monthly summary",
    color: "#b45309",
    icon: "🏢",
    noTemplate: true,
  },
  {
    id: "commission_unregistered",
    label: "Commission – Unregistered Sellers (CU)",
    desc: "Commission invoices to unregistered sellers (B2C), with a monthly summary",
    color: "#c2410c",
    icon: "🏪",
    noTemplate: true,
  },
  {
    id: "commission_hsn_summary",
    label: "Commission SAC Summary (CR / CU)",
    desc: "Commission taxable value and GST by SAC and rate, registered (B2B) and unregistered (B2C) shown separately",
    color: "#a16207",
    icon: "🔢",
    noTemplate: true,
  },
  {
    id: "commission_documents_issued",
    label: "Commission Documents Issued (CR / CU)",
    desc: "CR and CU invoice numbers and credit notes, cancelled ones included, with series-wise counts (GSTR-1 Table 13)",
    color: "#92400e",
    icon: "🗂️",
    noTemplate: true,
  },
];

const TXN_TYPE_LABELS = {
  SELLER_PRODUCT_SALE: "Seller Sale",
  ZOOGNO_SERVICE_SALE: "Zoogno Service",
  ZOOGNO_SELLER_COMMISSION: "Commission",
  CREDIT_NOTE: "Credit Note",
  DEBIT_NOTE: "Debit Note",
};

const STATUS_COLORS = {
  SELLER_PRODUCT_SALE: "#6366f1",
  ZOOGNO_SERVICE_SALE: "#0ea5e9",
  ZOOGNO_SELLER_COMMISSION: "#f59e0b",
  CREDIT_NOTE: "#ef4444",
  DEBIT_NOTE: "#f97316",
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** Drop empty filter values but keep boolean-like "false". */
function compactGstParams(obj = {}) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === "" || v === null || v === undefined) continue;
    out[k] = v;
  }
  return out;
}

function buildGstFilterParams(filters = {}) {
  return compactGstParams({
    financialYear: filters.financialYear,
    taxPeriod: filters.taxPeriod,
    sellerName: filters.sellerName?.trim(),
    sellerGstin: filters.sellerGstin?.trim(),
    sellerGstStatus: filters.sellerGstStatus,
    supplyType: filters.supplyType,
    section: filters.section,
    txnType: filters.txnType,
    isInterState: filters.isInterState,
  });
}

function apiPayload(res) {
  return res?.data?.result ?? res?.data?.data ?? res?.data ?? null;
}

/**
 * Validate blob is CSV (not JSON error) and trigger download.
 * @returns {Promise<number>} data row count (excluding header)
 */
async function downloadCsvResponse(blob, filename) {
  if (!(blob instanceof Blob)) {
    throw new Error("Invalid download response");
  }

  const peek = await blob.slice(0, 80).text();
  const trimmed = peek.trimStart();
  const looksJson =
    trimmed.startsWith("{") ||
    trimmed.startsWith("[") ||
    (blob.type || "").includes("json");

  if (looksJson) {
    const text = await blob.text();
    let message = "Download failed";
    try {
      const json = JSON.parse(text);
      message = json.message || json.error || message;
    } catch {
      /* keep default */
    }
    throw new Error(message);
  }

  const textClone = await blob.slice(0).text();
  downloadBlob(blob, filename);
  const lines = textClone.split(/\r?\n/).filter((l) => l.trim().length > 0);
  return Math.max(0, lines.length - 1);
}

/** JSON export: the response is already a JSON object (not CSV text), so download it as-is. */
function downloadJsonResponse(data, filename) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  downloadBlob(blob, filename);
  const rows = Array.isArray(data?.rows)
    ? data.rows.length
    : Array.isArray(data?.sellers)
      ? data.sellers.reduce((n, s) => n + (s.invoices?.length || 0), 0)
      : 0;
  return rows;
}

function downloadCaPackageFromJson(data) {
  const files = data?.files || [];
  if (!files.length) {
    throw new Error("No report files generated for the selected filters");
  }

  files.forEach((f, index) => {
    const name = f.filename || f.name;
    if (!name || !f.content) return;
    window.setTimeout(() => {
      const bytes = atob(f.content);
      const arr = new Uint8Array(bytes.length);
      for (let i = 0; i < bytes.length; i++) arr[i] = bytes.charCodeAt(i);
      const blob = new Blob([arr], { type: "text/csv;charset=utf-8" });
      // Basename only — browsers ignore folder paths in download attribute
      downloadBlob(blob, name);
    }, index * 300);
  });

  return files.length;
}

function fmt(n) {
  return n != null ? Number(n).toFixed(2) : "—";
}

// ─── Main Component ───────────────────────────────────────────────────────────

export default function GstReports() {
  const [filters, setFilters] = useState({
    financialYear: CURRENT_FY,
    taxPeriod: "",
    sellerName: "",
    sellerGstin: "",
    sellerGstStatus: "",
    supplyType: "",
    section: "",
    txnType: "",
    isInterState: "",
  });
  const [sellerNameInput, setSellerNameInput] = useState("");
  const [sort, setSort] = useState({ field: "orderRefId", order: "asc" });

  const [downloading, setDownloading] = useState({});
  const [dlStatus, setDlStatus] = useState({});
  const [dlMessage, setDlMessage] = useState(null);
  const [txns, setTxns] = useState([]);
  const [txnTotal, setTxnTotal] = useState(0);
  const [txnPage, setTxnPage] = useState(1);
  const [txnLoading, setTxnLoading] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [templateReportType, setTemplateReportType] = useState(null);

  // Seller dropdown state
  const [sellerList, setSellerList] = useState([]);
  const [sellerSearch, setSellerSearch] = useState("");
  const [showSellerDropdown, setShowSellerDropdown] = useState(false);
  const [sellerLoading, setSellerLoading] = useState(false);
  const sellerDropdownRef = useRef(null);

  // Fetch all sellers on mount
  useEffect(() => {
    let cancelled = false;
    const loadSellers = async () => {
      setSellerLoading(true);
      try {
        const res = await adminUsersApi.getActiveSellers({ limit: 500 });
        const payload = res?.data?.result || res?.data?.data || res?.data || {};
        const items = Array.isArray(payload.items) ? payload.items : Array.isArray(payload) ? payload : [];
        if (!cancelled) setSellerList(items);
      } catch {
        if (!cancelled) setSellerList([]);
      } finally {
        if (!cancelled) setSellerLoading(false);
      }
    };
    loadSellers();
    return () => { cancelled = true; };
  }, []);

  // Close seller dropdown on outside click
  useEffect(() => {
    const handler = (e) => {
      if (sellerDropdownRef.current && !sellerDropdownRef.current.contains(e.target)) {
        setShowSellerDropdown(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  // Debounce the seller-name text input before it becomes an active filter
  // (and fires a request), same pattern as the customer-facing search box.
  useEffect(() => {
    const handle = setTimeout(() => {
      setFilters((p) => {
        if (p.sellerName === sellerNameInput) return p;
        return { ...p, sellerName: sellerNameInput };
      });
      setTxnPage(1);
    }, 400);
    return () => clearTimeout(handle);
  }, [sellerNameInput]);

  const toggleSellerNameSort = () => {
    setSort((p) =>
      p.field === "sellerName"
        ? { field: "sellerName", order: p.order === "asc" ? "desc" : "asc" }
        : { field: "sellerName", order: "asc" },
    );
    setTxnPage(1);
  };

  const fetchTxns = useCallback(async () => {
    setTxnLoading(true);
    try {
      const params = {
        ...buildGstFilterParams(filters),
        sortField: sort.field,
        sortOrder: sort.order,
        page: txnPage,
        limit: 25,
      };
      const res = await adminFinanceApi.getGstTransactions(params);
      const d = apiPayload(res) || {};
      setTxns(d.items || []);
      setTxnTotal(d.total || 0);
    } catch {
      setTxns([]);
      setTxnTotal(0);
    } finally {
      setTxnLoading(false);
    }
  }, [filters, sort, txnPage]);

  useEffect(() => { fetchTxns(); }, [fetchTxns]);

  const handleDownload = async (reportId, format = "csv") => {
    const key = format === "json" ? `${reportId}:json` : reportId;
    setDownloading((p) => ({ ...p, [key]: true }));
    setDlStatus((p) => ({ ...p, [key]: null }));
    setDlMessage(null);
    try {
      const params = buildGstFilterParams(filters);
      const fy = params.financialYear || "ALL";
      const period = params.taxPeriod || "ALL";

      if (reportId === "ca_package") {
        if (format === "json") {
          const res = await adminFinanceApi.downloadCaPackage({ ...params, format: "json" });
          const payload = apiPayload(res) || res.data;
          const rows = downloadJsonResponse(payload, `Zoogno_GST_CA_Package_${fy}_${period}.json`);
          setDlStatus((p) => ({ ...p, [key]: "ok" }));
          setDlMessage({ type: "ok", text: `Downloaded CA package JSON (${rows.toLocaleString()} total rows across all reports).` });
        } else {
          const res = await adminFinanceApi.downloadCaPackage(params);
          if (res.data?.success === false) {
            throw new Error(res.data?.message || "CA package download failed");
          }
          const payload = apiPayload(res);
          const count = downloadCaPackageFromJson(payload);
          setDlStatus((p) => ({ ...p, [key]: "ok" }));
          setDlMessage({
            type: "ok",
            text: `Downloading ${count} CA report file${count === 1 ? "" : "s"} for ${fy} / ${period}. Allow multiple downloads if prompted.`,
          });
        }
      } else if (format === "json") {
        const res = await adminFinanceApi.downloadGstReport(reportId, { ...params, format: "json" });
        const rows = downloadJsonResponse(res.data, `Zoogno_GST_${reportId}_${fy}_${period}.json`);
        setDlStatus((p) => ({ ...p, [key]: "ok" }));
        setDlMessage({
          type: rows > 0 ? "ok" : "warn",
          text: rows > 0 ? `Downloaded ${rows.toLocaleString()} row${rows === 1 ? "" : "s"} as JSON.` : "Download complete — 0 matching records for the selected filters.",
        });
      } else {
        const res = await adminFinanceApi.downloadGstReport(reportId, params);
        const rows = await downloadCsvResponse(
          res.data,
          `Zoogno_GST_${reportId}_${fy}_${period}.csv`,
        );
        setDlStatus((p) => ({ ...p, [key]: "ok" }));
        setDlMessage({
          type: rows > 0 ? "ok" : "warn",
          text:
            rows > 0
              ? `Downloaded ${rows.toLocaleString()} row${rows === 1 ? "" : "s"}.`
              : "Download complete — 0 matching records for the selected filters (header-only CSV).",
        });
      }
    } catch (err) {
      setDlStatus((p) => ({ ...p, [key]: "err" }));
      setDlMessage({
        type: "err",
        text: err?.message || "Download failed. Please try again.",
      });
    } finally {
      setDownloading((p) => ({ ...p, [key]: false }));
    }
  };

  const setFilter = (key, val) => {
    setFilters((p) => ({ ...p, [key]: val }));
    setTxnPage(1);
  };

  const clearFilters = () => {
    setFilters({
      financialYear: CURRENT_FY,
      taxPeriod: "", sellerName: "", sellerGstin: "",
      sellerGstStatus: "", supplyType: "", section: "", txnType: "", isInterState: "",
    });
    setSellerNameInput("");
    setSellerSearch("");
    setSort({ field: "orderRefId", order: "asc" });
    setTxnPage(1);
  };

  const activeFilterCount = Object.entries(filters).filter(
    ([k, v]) => v && !(k === "financialYear" && v === CURRENT_FY)
  ).length;

  return (
    <div style={{ padding: "24px", maxWidth: 1200, margin: "0 auto", fontFamily: "Inter, sans-serif" }}>
      {/* Header */}
      <div style={{ display: "flex", alignItems: "center", gap: 14, marginBottom: 28 }}>
        <div style={{
          width: 48, height: 48, borderRadius: 14,
          background: "linear-gradient(135deg, #6366f1, #4f46e5)",
          display: "flex", alignItems: "center", justifyContent: "center",
        }}>
          <FileBarChart size={24} color="#fff" />
        </div>
        <div>
          <h1 style={{ margin: 0, fontSize: 22, fontWeight: 700, color: "#0f172a" }}>GST Reports</h1>
          <p style={{ margin: "2px 0 0", fontSize: 13, color: "#64748b" }}>
            CA-ready GST reports for GSTR-1, GSTR-3B &amp; GSTR-8 filing
          </p>
        </div>
        <div style={{ marginLeft: "auto", display: "flex", gap: 10 }}>
          <button
            onClick={() => setShowFilters((p) => !p)}
            style={{
              display: "flex", alignItems: "center", gap: 6,
              padding: "8px 16px", borderRadius: 8,
              border: `1.5px solid ${activeFilterCount > 0 ? "#6366f1" : "#e2e8f0"}`,
              background: activeFilterCount > 0 ? "#ede9fe" : "#fff",
              color: activeFilterCount > 0 ? "#6366f1" : "#334155",
              fontSize: 13, fontWeight: 500, cursor: "pointer",
            }}
          >
            <Filter size={14} />
            Filters
            {activeFilterCount > 0 && (
              <span style={{
                background: "#6366f1", color: "#fff",
                borderRadius: "999px", padding: "1px 7px", fontSize: 11,
              }}>
                {activeFilterCount}
              </span>
            )}
          </button>
          <button
            onClick={() => handleDownload("ca_package")}
            disabled={downloading.ca_package}
            style={{
              display: "flex", alignItems: "center", gap: 6,
              padding: "8px 18px", borderRadius: 8,
              background: "linear-gradient(135deg, #10b981, #059669)",
              color: "#fff", fontSize: 13, fontWeight: 600,
              cursor: downloading.ca_package ? "not-allowed" : "pointer",
              border: "none", boxShadow: "0 2px 8px rgba(16,185,129,0.3)",
            }}
          >
            {downloading.ca_package ? <Loader size={14} className="spin" /> : <Package size={14} />}
            Download CA Package
          </button>
        </div>
      </div>

      {dlMessage && (
        <div
          style={{
            marginBottom: 16,
            padding: "12px 16px",
            borderRadius: 10,
            display: "flex",
            alignItems: "center",
            gap: 10,
            fontSize: 13,
            fontWeight: 500,
            background:
              dlMessage.type === "ok"
                ? "#ecfdf5"
                : dlMessage.type === "warn"
                  ? "#fffbeb"
                  : "#fef2f2",
            border: `1.5px solid ${
              dlMessage.type === "ok"
                ? "#86efac"
                : dlMessage.type === "warn"
                  ? "#fcd34d"
                  : "#fecaca"
            }`,
            color:
              dlMessage.type === "ok"
                ? "#166534"
                : dlMessage.type === "warn"
                  ? "#92400e"
                  : "#991b1b",
          }}
        >
          {dlMessage.type === "ok" ? (
            <CheckCircle size={16} />
          ) : (
            <AlertCircle size={16} />
          )}
          <span style={{ flex: 1 }}>{dlMessage.text}</span>
          <button
            type="button"
            onClick={() => setDlMessage(null)}
            style={{ background: "none", border: "none", cursor: "pointer", color: "inherit", padding: 0 }}
            aria-label="Dismiss"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* Filters Panel */}
      {showFilters && (
        <div style={{
          background: "#fff", borderRadius: 14,
          border: "1.5px solid #e2e8f0",
          padding: "20px 24px", marginBottom: 24,
          boxShadow: "0 2px 8px rgba(0,0,0,0.06)",
        }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
            <h3 style={{ margin: 0, fontSize: 14, fontWeight: 700, color: "#0f172a" }}>Filters</h3>
            <button onClick={clearFilters} style={{ background: "none", border: "none", color: "#6366f1", cursor: "pointer", fontSize: 12, fontWeight: 600 }}>
              Clear All
            </button>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))", gap: 14 }}>
            {/* Financial Year */}
            <div>
              <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "#475569", marginBottom: 5 }}>Financial Year</label>
              <select value={filters.financialYear} onChange={(e) => setFilter("financialYear", e.target.value)}
                style={{ width: "100%", padding: "8px 10px", borderRadius: 7, border: "1.5px solid #e2e8f0", fontSize: 12, color: "#0f172a", background: "#f8fafc" }}>
                <option value="">All Years</option>
                {FY_OPTIONS.map((f) => <option key={f} value={f}>{f}</option>)}
              </select>
            </div>
            {/* Tax Period */}
            <div>
              <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "#475569", marginBottom: 5 }}>Month</label>
              <select value={filters.taxPeriod} onChange={(e) => setFilter("taxPeriod", e.target.value)}
                style={{ width: "100%", padding: "8px 10px", borderRadius: 7, border: "1.5px solid #e2e8f0", fontSize: 12, color: "#0f172a", background: "#f8fafc" }}>
                <option value="">All Months</option>
                {MONTHS.map((m) => {
                  const yr = filters.financialYear
                    ? (["Jan","Feb","Mar"].includes(m)
                      ? "20" + filters.financialYear.slice(-2)
                      : filters.financialYear.slice(0, 4))
                    : new Date().getFullYear();
                  const val = `${m}-${yr}`;
                  return <option key={val} value={val}>{val}</option>;
                })}
              </select>
            </div>
            {/* Seller Name Dropdown */}
            <div ref={sellerDropdownRef} style={{ position: "relative" }}>
              <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "#475569", marginBottom: 5 }}>Seller Name</label>
              <button
                type="button"
                onClick={() => setShowSellerDropdown((p) => !p)}
                style={{
                  width: "100%", padding: "8px 10px", borderRadius: 7,
                  border: `1.5px solid ${showSellerDropdown ? "#6366f1" : "#e2e8f0"}`,
                  fontSize: 12, color: sellerNameInput ? "#0f172a" : "#94a3b8",
                  background: "#f8fafc", cursor: "pointer",
                  display: "flex", alignItems: "center", justifyContent: "space-between",
                  boxSizing: "border-box", textAlign: "left",
                }}
              >
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}>
                  {sellerNameInput || "All Sellers"}
                </span>
                {sellerNameInput ? (
                  <X
                    size={13}
                    style={{ flexShrink: 0, color: "#94a3b8", cursor: "pointer" }}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSellerNameInput("");
                      setSellerSearch("");
                      setShowSellerDropdown(false);
                    }}
                  />
                ) : (
                  <ChevronDown size={13} style={{ flexShrink: 0, color: "#94a3b8", transition: "transform 0.2s", transform: showSellerDropdown ? "rotate(180deg)" : "none" }} />
                )}
              </button>
              {showSellerDropdown && (
                <div style={{
                  position: "absolute", top: "100%", left: 0, right: 0,
                  marginTop: 4, background: "#fff", borderRadius: 8,
                  border: "1.5px solid #e2e8f0", boxShadow: "0 8px 24px rgba(0,0,0,0.12)",
                  zIndex: 50, maxHeight: 260, display: "flex", flexDirection: "column",
                }}>
                  {/* Search input inside dropdown */}
                  <div style={{ padding: "8px 10px", borderBottom: "1px solid #f1f5f9" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, background: "#f8fafc", borderRadius: 6, padding: "6px 8px", border: "1px solid #e2e8f0" }}>
                      <Search size={12} style={{ color: "#94a3b8", flexShrink: 0 }} />
                      <input
                        type="text"
                        placeholder="Search sellers..."
                        value={sellerSearch}
                        onChange={(e) => setSellerSearch(e.target.value)}
                        autoFocus
                        style={{ border: "none", outline: "none", background: "transparent", fontSize: 12, width: "100%", color: "#0f172a" }}
                      />
                    </div>
                  </div>
                  {/* Options */}
                  <div style={{ overflowY: "auto", flex: 1, maxHeight: 200 }}>
                    {/* All Sellers option */}
                    <div
                      onClick={() => { setSellerNameInput(""); setSellerSearch(""); setShowSellerDropdown(false); }}
                      style={{
                        padding: "8px 12px", fontSize: 12, cursor: "pointer",
                        color: !sellerNameInput ? "#6366f1" : "#334155",
                        fontWeight: !sellerNameInput ? 600 : 400,
                        background: !sellerNameInput ? "#ede9fe" : "transparent",
                      }}
                      onMouseEnter={(e) => { if (sellerNameInput) e.currentTarget.style.background = "#f8fafc"; }}
                      onMouseLeave={(e) => { if (sellerNameInput) e.currentTarget.style.background = "transparent"; }}
                    >
                      All Sellers
                    </div>
                    {sellerLoading ? (
                      <div style={{ padding: "16px 12px", textAlign: "center", color: "#94a3b8", fontSize: 12 }}>
                        <Loader size={14} className="spin" style={{ display: "inline-block", marginRight: 6 }} />
                        Loading sellers...
                      </div>
                    ) : (
                      sellerList
                        .filter((s) => {
                          if (!sellerSearch) return true;
                          const q = sellerSearch.toLowerCase();
                          const name = (s.shopName || s.ownerName || s.email || "").toLowerCase();
                          return name.includes(q);
                        })
                        .map((s) => {
                          const name = s.shopName || s.ownerName || s.email || "Unknown";
                          const isSelected = sellerNameInput === name;
                          return (
                            <div
                              key={s._id}
                              onClick={() => { setSellerNameInput(name); setSellerSearch(""); setShowSellerDropdown(false); }}
                              style={{
                                padding: "8px 12px", fontSize: 12, cursor: "pointer",
                                color: isSelected ? "#6366f1" : "#334155",
                                fontWeight: isSelected ? 600 : 400,
                                background: isSelected ? "#ede9fe" : "transparent",
                                display: "flex", flexDirection: "column", gap: 1,
                              }}
                              onMouseEnter={(e) => { if (!isSelected) e.currentTarget.style.background = "#f8fafc"; }}
                              onMouseLeave={(e) => { if (!isSelected) e.currentTarget.style.background = isSelected ? "#ede9fe" : "transparent"; }}
                            >
                              <span>{name}</span>
                              {s.gstin && (
                                <span style={{ fontSize: 10, color: "#94a3b8", fontFamily: "monospace" }}>{s.gstin}</span>
                              )}
                            </div>
                          );
                        })
                    )}
                    {!sellerLoading && sellerList.filter((s) => {
                      if (!sellerSearch) return true;
                      const q = sellerSearch.toLowerCase();
                      return (s.shopName || s.ownerName || s.email || "").toLowerCase().includes(q);
                    }).length === 0 && (
                      <div style={{ padding: "12px", textAlign: "center", color: "#94a3b8", fontSize: 12 }}>
                        No sellers found
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
            {/* Seller GSTIN */}
            <div>
              <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "#475569", marginBottom: 5 }}>Seller GSTIN</label>
              <input type="text" placeholder="29XXXXX1234..." value={filters.sellerGstin}
                onChange={(e) => setFilter("sellerGstin", e.target.value)}
                style={{ width: "100%", padding: "8px 10px", borderRadius: 7, border: "1.5px solid #e2e8f0", fontSize: 12, boxSizing: "border-box" }} />
            </div>
            {/* GST Status */}
            <div>
              <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "#475569", marginBottom: 5 }}>Seller GST Status</label>
              <select value={filters.sellerGstStatus} onChange={(e) => setFilter("sellerGstStatus", e.target.value)}
                style={{ width: "100%", padding: "8px 10px", borderRadius: 7, border: "1.5px solid #e2e8f0", fontSize: 12, color: "#0f172a", background: "#f8fafc" }}>
                <option value="">All</option>
                <option value="REGISTERED">Registered</option>
                <option value="UNREGISTERED">Unregistered</option>
                <option value="COMPOSITION">Composition</option>
              </select>
            </div>
            {/* Supply Type */}
            <div>
              <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "#475569", marginBottom: 5 }}>Supply Type</label>
              <select value={filters.supplyType} onChange={(e) => setFilter("supplyType", e.target.value)}
                style={{ width: "100%", padding: "8px 10px", borderRadius: 7, border: "1.5px solid #e2e8f0", fontSize: 12, color: "#0f172a", background: "#f8fafc" }}>
                <option value="">All</option>
                <option value="B2B">B2B</option>
                <option value="B2C">B2C</option>
              </select>
            </div>
            {/* Section */}
            <div>
              <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "#475569", marginBottom: 5 }}>ECO Section</label>
              <select value={filters.section} onChange={(e) => setFilter("section", e.target.value)}
                style={{ width: "100%", padding: "8px 10px", borderRadius: 7, border: "1.5px solid #e2e8f0", fontSize: 12, color: "#0f172a", background: "#f8fafc" }}>
                <option value="">All</option>
                <option value="SECTION_52_TCS">Section 52 (TCS)</option>
                <option value="SECTION_9_5">Section 9(5)</option>
                <option value="NORMAL_SUPPLY">Normal Supply</option>
              </select>
            </div>
            {/* Txn Type */}
            <div>
              <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "#475569", marginBottom: 5 }}>Record Type</label>
              <select value={filters.txnType} onChange={(e) => setFilter("txnType", e.target.value)}
                style={{ width: "100%", padding: "8px 10px", borderRadius: 7, border: "1.5px solid #e2e8f0", fontSize: 12, color: "#0f172a", background: "#f8fafc" }}>
                <option value="">All</option>
                {Object.entries(TXN_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            {/* Inter-State */}
            <div>
              <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "#475569", marginBottom: 5 }}>Inter-State</label>
              <select value={filters.isInterState} onChange={(e) => setFilter("isInterState", e.target.value)}
                style={{ width: "100%", padding: "8px 10px", borderRadius: 7, border: "1.5px solid #e2e8f0", fontSize: 12, color: "#0f172a", background: "#f8fafc" }}>
                <option value="">All</option>
                <option value="true">Inter-State (IGST)</option>
                <option value="false">Intra-State (CGST+SGST)</option>
              </select>
            </div>
          </div>
        </div>
      )}

      {/* Download Cards Grid */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))", gap: 16, marginBottom: 32 }}>
        {REPORT_TYPES.map((r) => (
          <div key={r.id} style={{
            background: "#fff", borderRadius: 14,
            border: "1.5px solid #e2e8f0",
            padding: "20px 22px",
            boxShadow: "0 1px 4px rgba(0,0,0,0.05)",
            transition: "box-shadow 0.2s",
            display: "flex", flexDirection: "column", gap: 12,
          }}>
            <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
              <div style={{
                width: 44, height: 44, borderRadius: 12,
                background: `${r.color}18`,
                display: "flex", alignItems: "center", justifyContent: "center",
                fontSize: 20, flexShrink: 0,
              }}>
                {r.icon}
              </div>
              <div style={{ flex: 1 }}>
                <h3 style={{ margin: 0, fontSize: 14, fontWeight: 700, color: "#1e293b" }}>{r.label}</h3>
                <p style={{ margin: "4px 0 0", fontSize: 12, color: "#64748b", lineHeight: 1.5 }}>{r.desc}</p>
              </div>
              {!r.noTemplate && (
              <button
                onClick={() => setTemplateReportType(r.id)}
                title="Manage export field template"
                style={{
                  flexShrink: 0, background: "none", border: "none", cursor: "pointer",
                  color: "#94a3b8", padding: 4, borderRadius: 6,
                }}
              >
                <Settings size={15} />
              </button>
              )}
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button
                onClick={() => handleDownload(r.id)}
                disabled={downloading[r.id]}
                style={{
                  flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 8,
                  padding: "9px 16px", borderRadius: 9,
                  background: downloading[r.id] ? "#f1f5f9" : `${r.color}15`,
                  color: downloading[r.id] ? "#94a3b8" : r.color,
                  border: `1.5px solid ${downloading[r.id] ? "#e2e8f0" : r.color + "40"}`,
                  fontSize: 13, fontWeight: 600, cursor: downloading[r.id] ? "not-allowed" : "pointer",
                  transition: "all 0.15s",
                }}
              >
                {downloading[r.id] ? (
                  <><Loader size={14} /> Generating...</>
                ) : dlStatus[r.id] === "ok" ? (
                  <><CheckCircle size={14} color="#10b981" /> Downloaded</>
                ) : dlStatus[r.id] === "err" ? (
                  <><AlertCircle size={14} color="#ef4444" /> Failed — Retry</>
                ) : (
                  <><Download size={14} /> CSV</>
                )}
              </button>
              <button
                onClick={() => handleDownload(r.id, "json")}
                disabled={downloading[`${r.id}:json`]}
                title="Download as JSON"
                style={{
                  display: "flex", alignItems: "center", justifyContent: "center", gap: 6,
                  padding: "9px 14px", borderRadius: 9,
                  background: downloading[`${r.id}:json`] ? "#f1f5f9" : "#f8fafc",
                  color: downloading[`${r.id}:json`] ? "#94a3b8" : "#475569",
                  border: "1.5px solid #e2e8f0",
                  fontSize: 13, fontWeight: 600,
                  cursor: downloading[`${r.id}:json`] ? "not-allowed" : "pointer",
                }}
              >
                {downloading[`${r.id}:json`] ? <Loader size={14} /> : <Braces size={14} />}
                JSON
              </button>
            </div>
          </div>
        ))}
      </div>

      {templateReportType && (
        <GstExportTemplateModal
          reportType={templateReportType}
          reportLabel={REPORT_TYPES.find((r) => r.id === templateReportType)?.label || templateReportType}
          onClose={() => setTemplateReportType(null)}
        />
      )}

      {/* CA Package Banner */}
      <div style={{
        background: "linear-gradient(135deg, #f0fdf4, #dcfce7)",
        border: "1.5px solid #86efac",
        borderRadius: 14, padding: "20px 24px",
        display: "flex", alignItems: "center", gap: 16,
        marginBottom: 32,
      }}>
        <div style={{ fontSize: 32 }}>📁</div>
        <div style={{ flex: 1 }}>
          <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: "#166534" }}>
            Download Complete CA GST Package
          </h3>
          <p style={{ margin: "4px 0 0", fontSize: 13, color: "#15803d" }}>
            All 7 reports in one download — Seller Sales, Service Invoices, Commission, Commission Summary, Seller-wise Commission Summary, Settlement &amp; Reconciliation Summary
          </p>
        </div>
        <button
          onClick={() => handleDownload("ca_package")}
          disabled={downloading.ca_package}
          style={{
            display: "flex", alignItems: "center", gap: 8,
            padding: "10px 22px", borderRadius: 10,
            background: "#16a34a", color: "#fff",
            fontSize: 14, fontWeight: 700,
            cursor: downloading.ca_package ? "not-allowed" : "pointer",
            border: "none", flexShrink: 0,
            boxShadow: "0 4px 14px rgba(22,163,74,0.3)",
          }}
        >
          {downloading.ca_package ? <Loader size={14} /> : <Package size={14} />}
          {downloading.ca_package ? "Generating..." : "Download CA Package"}
        </button>
        <button
          onClick={() => handleDownload("ca_package", "json")}
          disabled={downloading["ca_package:json"]}
          style={{
            display: "flex", alignItems: "center", gap: 8,
            padding: "10px 18px", borderRadius: 10,
            background: "#fff", color: "#166534",
            fontSize: 14, fontWeight: 700,
            cursor: downloading["ca_package:json"] ? "not-allowed" : "pointer",
            border: "1.5px solid #86efac", flexShrink: 0,
          }}
        >
          {downloading["ca_package:json"] ? <Loader size={14} /> : <Braces size={14} />}
          JSON
        </button>
      </div>

      {/* GST Transaction Table */}
      <div style={{
        background: "#fff", borderRadius: 14,
        border: "1.5px solid #e2e8f0",
        boxShadow: "0 1px 4px rgba(0,0,0,0.05)",
        overflow: "hidden",
      }}>
        <div style={{ padding: "16px 20px", borderBottom: "1px solid #f1f5f9", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h3 style={{ margin: 0, fontSize: 14, fontWeight: 700, color: "#0f172a" }}>
            GST Transaction Ledger
            <span style={{ marginLeft: 8, fontSize: 12, color: "#64748b", fontWeight: 400 }}>
              ({txnTotal.toLocaleString()} records)
            </span>
          </h3>
          <button onClick={fetchTxns} style={{ background: "none", border: "none", cursor: "pointer", color: "#6366f1", display: "flex", alignItems: "center", gap: 5, fontSize: 12, fontWeight: 600 }}>
            <RefreshCw size={13} /> Refresh
          </button>
        </div>

        {txnLoading ? (
          <div style={{ padding: 40, textAlign: "center", color: "#94a3b8" }}>
            <Loader size={24} className="spin" />
            <p style={{ marginTop: 10, fontSize: 13 }}>Loading transactions...</p>
          </div>
        ) : txns.length === 0 ? (
          <div style={{ padding: 40, textAlign: "center", color: "#94a3b8" }}>
            <FileBarChart size={32} />
            <p style={{ marginTop: 10, fontSize: 13 }}>No GST transactions found for the selected filters.</p>
            <p style={{ fontSize: 12 }}>Transactions are created automatically when orders are delivered &amp; settled.</p>
          </div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
              <thead>
                <tr style={{ background: "#f8fafc" }}>
                  {["S.No", "Invoice / Ref No", "Period", "Type", "Order ID", "Seller", "GST Status", "Supply Type", "Taxable Value", "GST", "TCS", "Section"].map((h) =>
                    h === "Seller" ? (
                      <th key={h} style={{ padding: "10px 12px", textAlign: "left", color: "#475569", fontWeight: 600, fontSize: 11, whiteSpace: "nowrap", borderBottom: "1px solid #e2e8f0" }}>
                        <button
                          type="button"
                          onClick={toggleSellerNameSort}
                          title="Sort alphabetically by seller name"
                          style={{
                            display: "flex", alignItems: "center", gap: 4,
                            background: "none", border: "none", padding: 0,
                            font: "inherit", color: sort.field === "sellerName" ? "#6366f1" : "inherit",
                            cursor: "pointer",
                          }}
                        >
                          {h}
                          {sort.field === "sellerName" ? (
                            sort.order === "asc" ? <ArrowUp size={12} /> : <ArrowDown size={12} />
                          ) : (
                            <ArrowUpDown size={12} style={{ opacity: 0.5 }} />
                          )}
                        </button>
                      </th>
                    ) : (
                      <th key={h} style={{ padding: "10px 12px", textAlign: h === "S.No" ? "center" : "left", color: "#475569", fontWeight: 600, fontSize: 11, whiteSpace: "nowrap", borderBottom: "1px solid #e2e8f0" }}>
                        {h}
                      </th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {txns.map((t, i) => {
                  // The real issued number for this row's document - never derived from the order id:
                  //  seller sale -> the seller's statutory invoice no. (their own series)
                  //  credit note -> the seller's credit-note no.
                  //  Zoogno service/commission -> Zoogno's own invoice no.
                  // plus Zoogno's platform-wide reference when the row has one.
                  const docNo = t.supplierInvoiceNo || t.creditNoteNo || t.zoognoInvoiceNo || null;
                  return (
                  <tr key={t._id || i} style={{ borderBottom: "1px solid #f1f5f9" }}>
                    <td style={{ padding: "9px 12px", textAlign: "center", color: "#94a3b8", fontWeight: 600, fontSize: 11 }}>{(txnPage - 1) * 25 + i + 1}</td>
                    <td style={{ padding: "9px 12px", whiteSpace: "nowrap" }}>
                      <div style={{ display: "flex", flexDirection: "column", gap: 1 }}>
                        <span
                          title={docNo ? undefined : "No invoice number: this order pre-dates dual invoice numbering"}
                          style={{ color: docNo ? "#6366f1" : "#94a3b8", fontWeight: 700, fontFamily: "monospace", fontSize: 12 }}
                        >
                          {docNo || "—"}
                        </span>
                        {t.zoognoRefNo && (
                          <span style={{ color: "#0d9488", fontSize: 10, fontFamily: "monospace" }}>{t.zoognoRefNo}</span>
                        )}
                        <span style={{ color: "#94a3b8", fontSize: 9, fontFamily: "monospace" }}>{t.gstTxnId}</span>
                      </div>
                    </td>
                    <td style={{ padding: "9px 12px", whiteSpace: "nowrap", color: "#334155" }}>{t.taxPeriod}</td>
                    <td style={{ padding: "9px 12px", whiteSpace: "nowrap" }}>
                      <span style={{
                        background: `${STATUS_COLORS[t.txnType] || "#94a3b8"}18`,
                        color: STATUS_COLORS[t.txnType] || "#94a3b8",
                        padding: "3px 8px", borderRadius: 5, fontSize: 10, fontWeight: 700,
                      }}>
                        {TXN_TYPE_LABELS[t.txnType] || t.txnType}
                      </span>
                    </td>
                    <td style={{ padding: "9px 12px", color: "#334155", fontFamily: "monospace", fontSize: 11 }}>{t.orderRefId}</td>
                    <td style={{ padding: "9px 12px", color: "#334155", whiteSpace: "nowrap" }}>{t.sellerName || "—"}</td>
                    <td style={{ padding: "9px 12px" }}>
                      <span style={{
                        background: t.sellerGstStatus === "REGISTERED" ? "#dcfce7" : t.sellerGstStatus === "COMPOSITION" ? "#fef9c3" : "#fee2e2",
                        color: t.sellerGstStatus === "REGISTERED" ? "#16a34a" : t.sellerGstStatus === "COMPOSITION" ? "#ca8a04" : "#dc2626",
                        padding: "2px 7px", borderRadius: 5, fontSize: 10, fontWeight: 700,
                      }}>
                        {t.sellerGstStatus}
                      </span>
                    </td>
                    <td style={{ padding: "9px 12px", color: "#334155", fontSize: 11 }}>
                      {t.supplyType} {t.isInterState ? "•IGST" : "•CGST+SGST"}
                    </td>
                    <td style={{ padding: "9px 12px", textAlign: "right", fontWeight: 600, color: "#0f172a" }}>₹{fmt(t.taxableValue)}</td>
                    <td style={{ padding: "9px 12px", textAlign: "right", color: "#6366f1", fontWeight: 600 }}>₹{fmt(t.gstAmount)}</td>
                    <td style={{ padding: "9px 12px", textAlign: "right", color: "#f59e0b", fontWeight: 600 }}>₹{fmt(t.tcsAmount)}</td>
                    <td style={{ padding: "9px 12px", fontSize: 10, color: "#64748b", whiteSpace: "nowrap" }}>{t.section}</td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {txnTotal > 25 && (
          <div style={{ padding: "12px 20px", borderTop: "1px solid #f1f5f9", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ fontSize: 12, color: "#64748b" }}>
              Page {txnPage} of {Math.ceil(txnTotal / 25)}
            </span>
            <div style={{ display: "flex", gap: 8 }}>
              <button disabled={txnPage <= 1} onClick={() => setTxnPage((p) => p - 1)}
                style={{ padding: "6px 12px", borderRadius: 6, border: "1.5px solid #e2e8f0", background: "#fff", color: "#334155", cursor: txnPage <= 1 ? "not-allowed" : "pointer", fontSize: 12 }}>
                ← Prev
              </button>
              <button disabled={txnPage >= Math.ceil(txnTotal / 25)} onClick={() => setTxnPage((p) => p + 1)}
                style={{ padding: "6px 12px", borderRadius: 6, border: "1.5px solid #e2e8f0", background: "#fff", color: "#334155", cursor: txnPage >= Math.ceil(txnTotal / 25) ? "not-allowed" : "pointer", fontSize: 12 }}>
                Next →
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Export Template Manager ───────────────────────────────────────────────────
// Lightweight editor for a report's JSON/CSV export field mapping: which fields
// are included, their display label and their order. Saving writes the admin's
// default template for this reportType; the underlying GST data is never touched.

function GstExportTemplateModal({ reportType, reportLabel, onClose }) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [fieldsList, setFieldsList] = useState([]);
  const [templateId, setTemplateId] = useState(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await adminFinanceApi.listGstExportTemplates(reportType);
        const payload = apiPayload(res) || {};
        const templates = payload.templates || [];
        const active = templates.find((t) => t.isDefault) || templates[0];
        if (!cancelled) {
          if (active) {
            setTemplateId(active._id);
            setFieldsList(
              [...active.fields].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
            );
          } else {
            setTemplateId(null);
            setFieldsList([]);
          }
        }
      } catch (err) {
        if (!cancelled) setError(err?.message || "Failed to load template");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [reportType]);

  const updateField = (idx, patch) => {
    setFieldsList((prev) => prev.map((f, i) => (i === idx ? { ...f, ...patch } : f)));
  };

  const moveField = (idx, dir) => {
    setFieldsList((prev) => {
      const next = [...prev];
      const target = idx + dir;
      if (target < 0 || target >= next.length) return prev;
      [next[idx], next[target]] = [next[target], next[idx]];
      return next.map((f, i) => ({ ...f, order: i }));
    });
  };

  const removeField = (idx) => {
    setFieldsList((prev) => prev.filter((_, i) => i !== idx).map((f, i) => ({ ...f, order: i })));
  };

  const addField = () => {
    setFieldsList((prev) => [...prev, { key: "", label: "", order: prev.length, enabled: true }]);
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      const payload = {
        _id: templateId || undefined,
        reportType,
        name: "Default",
        isDefault: true,
        fields: fieldsList.map((f, i) => ({ ...f, order: i })),
      };
      const res = await adminFinanceApi.saveGstExportTemplate(payload);
      const saved = (apiPayload(res) || {}).template;
      if (saved?._id) setTemplateId(saved._id);
    } catch (err) {
      setError(err?.message || "Failed to save template");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 50, display: "flex", alignItems: "center", justifyContent: "center", background: "rgba(0,0,0,0.4)" }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", borderRadius: 16, width: "min(640px, 94vw)", maxHeight: "85vh", overflowY: "auto", padding: 24, boxShadow: "0 20px 60px rgba(0,0,0,0.25)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 6 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: "#0f172a" }}>Export Field Template</h3>
            <p style={{ margin: "2px 0 0", fontSize: 12, color: "#64748b" }}>{reportLabel}</p>
          </div>
          <button onClick={onClose} style={{ background: "none", border: "none", cursor: "pointer", color: "#94a3b8" }}><X size={18} /></button>
        </div>
        <p style={{ fontSize: 12, color: "#64748b", margin: "8px 0 16px" }}>
          Controls the field label, order and visibility for this report's JSON (and CSV) export. The underlying GST figures are never changed by this — only how they're presented.
        </p>

        {error && (
          <div style={{ marginBottom: 12, padding: "8px 12px", borderRadius: 8, background: "#fef2f2", border: "1px solid #fecaca", color: "#991b1b", fontSize: 12 }}>{error}</div>
        )}

        {loading ? (
          <div style={{ padding: 30, textAlign: "center", color: "#94a3b8" }}><Loader size={20} className="spin" /></div>
        ) : (
          <>
            <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: "48vh", overflowY: "auto", marginBottom: 12 }}>
              {fieldsList.length === 0 && (
                <div style={{ fontSize: 12, color: "#94a3b8", padding: "12px 0" }}>
                  No custom template yet — using the built-in default field list. Add fields below to start customizing, or close this and export as-is.
                </div>
              )}
              {fieldsList.map((f, idx) => (
                <div key={idx} style={{ display: "flex", gap: 8, alignItems: "center", padding: "6px 8px", borderRadius: 8, background: "#f8fafc", border: "1px solid #e2e8f0" }}>
                  <input
                    type="checkbox"
                    checked={f.enabled !== false}
                    onChange={(e) => updateField(idx, { enabled: e.target.checked })}
                    title="Include in export"
                  />
                  <input
                    type="text"
                    value={f.key}
                    onChange={(e) => updateField(idx, { key: e.target.value })}
                    placeholder="field key (e.g. taxableValue)"
                    style={{ width: "38%", padding: "6px 8px", fontSize: 11, fontFamily: "monospace", borderRadius: 6, border: "1px solid #e2e8f0" }}
                  />
                  <input
                    type="text"
                    value={f.label}
                    onChange={(e) => updateField(idx, { label: e.target.value })}
                    placeholder="display label"
                    style={{ flex: 1, padding: "6px 8px", fontSize: 12, borderRadius: 6, border: "1px solid #e2e8f0" }}
                  />
                  <button onClick={() => moveField(idx, -1)} disabled={idx === 0} style={{ background: "none", border: "none", cursor: idx === 0 ? "not-allowed" : "pointer", color: "#94a3b8" }}><ArrowUp size={14} /></button>
                  <button onClick={() => moveField(idx, 1)} disabled={idx === fieldsList.length - 1} style={{ background: "none", border: "none", cursor: idx === fieldsList.length - 1 ? "not-allowed" : "pointer", color: "#94a3b8" }}><ArrowDown size={14} /></button>
                  <button onClick={() => removeField(idx)} style={{ background: "none", border: "none", cursor: "pointer", color: "#ef4444" }}><Trash2 size={14} /></button>
                </div>
              ))}
            </div>
            <button
              onClick={addField}
              style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "#6366f1", background: "none", border: "none", cursor: "pointer", marginBottom: 16, padding: 0 }}
            >
              <Plus size={14} /> Add field
            </button>
          </>
        )}

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
          <button onClick={onClose} style={{ padding: "8px 16px", borderRadius: 8, border: "1.5px solid #e2e8f0", background: "#fff", color: "#334155", fontSize: 13, fontWeight: 600, cursor: "pointer" }}>
            Close
          </button>
          <button
            onClick={handleSave}
            disabled={saving || loading}
            style={{ padding: "8px 18px", borderRadius: 8, border: "none", background: "#6366f1", color: "#fff", fontSize: 13, fontWeight: 700, cursor: saving ? "not-allowed" : "pointer" }}
          >
            {saving ? "Saving..." : "Save as Default"}
          </button>
        </div>
      </div>
    </div>
  );
}

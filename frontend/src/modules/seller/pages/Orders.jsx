import React, { useState, useMemo, useEffect, useRef } from 'react';
import Card from '@shared/components/ui/Card';
import Button from '@shared/components/ui/Button';
import Badge from '@shared/components/ui/Badge';
import Input from '@shared/components/ui/Input';
import {
    HiOutlineMagnifyingGlass,
    HiOutlineEye,
    HiOutlinePrinter,
    HiOutlineCheck,
    HiOutlineXMark,
    HiOutlineTruck,
    HiOutlineBanknotes,
    HiOutlineClock,
    HiOutlineArchiveBoxXMark,
    HiOutlineChartBar,
    HiOutlineChevronDown,
    HiOutlineChevronRight,
    HiOutlineInboxStack,
    HiOutlineMapPin,
    HiOutlinePhone,
    HiOutlineCalendarDays,
    HiOutlineQrCode,
    HiOutlineArchiveBox,
    HiOutlineDocumentText
} from 'react-icons/hi2';
import { motion, AnimatePresence } from 'framer-motion';
import { cn } from '@/lib/utils';
import { maskPhoneNumber } from '@/shared/utils/formatUtils';

// Orders Page

import { MagicCard } from '@/components/ui/magic-card';
import { BlurFade } from '@/components/ui/blur-fade';

import { sellerApi } from '../services/sellerApi';
import { buildSellerOrderParams, orderMatchesSellerTab } from '@shared/utils/sellerOrderFilters';
import { useToast } from '@shared/components/ui/Toast';
import { getLegacyStatusFromOrder } from '@/shared/utils/orderStatus';
import { Loader2 } from 'lucide-react';
import Pagination from '@shared/components/ui/Pagination';
import { DatePicker } from "@/components/ui/date-picker";
import { getOrderStatusVariant } from '../components/orders';
import OrderConditionPhotos from '@shared/components/OrderConditionPhotos';
import PreparationTimeModal from '../components/PreparationTimeModal';
import OrderBagScannerModal from '../components/OrderBagScannerModal';
import BagManualSelectModal from '../components/BagManualSelectModal';
import OrderBasketScannerModal from '../components/OrderBasketScannerModal';
import BasketManualSelectModal from '../components/BasketManualSelectModal';
import { generateInvoicePdf } from '@/shared/utils/invoiceGenerator';
import { generateAdminInvoicePdf } from '@/shared/utils/adminInvoiceGenerator';
import BillPrintButtons from '@/shared/invoice/BillPrintButtons';
import PrinterSettingsModal from '@/shared/invoice/PrinterSettingsModal';
import { readPrinterSettings } from '@/shared/invoice/printerSettings';
import { fetchOrderBill, printBillHtml, printPdfDoc } from '@/shared/invoice/printBill';
import { isGstOnTop } from '@/shared/utils/orderGst';
import { useSettings } from '@core/context/SettingsContext';
import { generateBagQRDataURL } from '@/shared/utils/qrBagUtils';
import { createPortal } from 'react-dom';

const STATUS_OPTIONS = [
    { value: 'pending', label: 'Pending' },
    { value: 'confirmed', label: 'Confirmed' },
    { value: 'packed', label: 'Packed' },
    { value: 'out_for_delivery', label: 'Out for Delivery' },
    { value: 'delivered', label: 'Delivered' },
    { value: 'cancelled', label: 'Cancelled' }
];

const StatusDropdown = ({ value, onChange, variant = 'default' }) => {
    const [isOpen, setIsOpen] = useState(false);
    const dropdownRef = useRef(null);

    useEffect(() => {
        const handleClickOutside = (event) => {
            if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
                setIsOpen(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    const selectedOption = STATUS_OPTIONS.find(opt => opt.value === (value || '').toLowerCase()) || STATUS_OPTIONS[0];
    const statusColor = getOrderStatusVariant(value);

    const colorClasses = 
        statusColor === 'warning' ? "bg-amber-100 text-amber-700 hover:bg-amber-200/80" :
        statusColor === 'info' ? "bg-brand-100 text-brand-700 hover:bg-brand-200/80" :
        statusColor === 'primary' ? "bg-brand-100 text-brand-700 hover:bg-brand-200/80" :
        statusColor === 'secondary' ? "bg-purple-100 text-purple-700 hover:bg-purple-200/80" :
        statusColor === 'success' ? "bg-brand-100 text-brand-700 hover:bg-brand-200/80" :
        statusColor === 'error' ? "bg-rose-100 text-rose-700 hover:bg-rose-200/80" :
        "bg-slate-100 text-slate-700 hover:bg-slate-200/80";

    const baseClasses = variant === 'modal' 
        ? "w-full text-[10px] pl-3 pr-8 py-2 rounded-xl font-black uppercase tracking-wider transition-all shadow-sm outline-none"
        : variant === 'table'
        ? "w-full text-[10px] pl-3 pr-8 py-1.5 rounded-full font-black uppercase tracking-widest transition-all shadow-sm outline-none"
        : "w-full min-w-[100px] text-[10px] pl-2 pr-6 py-1.5 rounded-lg font-black uppercase transition-all outline-none";

    return (
        <div className="relative inline-block w-full" ref={dropdownRef} onClick={(e) => e.stopPropagation()}>
            <button
                type="button"
                onClick={() => setIsOpen(!isOpen)}
                className={cn("flex items-center justify-between border border-transparent w-full", baseClasses, colorClasses)}
            >
                <span className="truncate">
                    {variant === 'table' ? (selectedOption.value === 'out_for_delivery' ? 'Out for Delivery' : selectedOption.label) : 
                     variant === 'modal' ? selectedOption.label :
                     (selectedOption.value === 'out_for_delivery' ? 'Out' : selectedOption.label)}
                </span>
                <HiOutlineChevronDown className={cn("absolute right-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 opacity-60 transition-transform duration-200 shrink-0", isOpen && "rotate-180")} />
            </button>

            <AnimatePresence>
                {isOpen && (
                    <motion.div
                        initial={{ opacity: 0, y: -5, scale: 0.95 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: -5, scale: 0.95 }}
                        transition={{ duration: 0.15 }}
                        className={cn(
                            "absolute z-[9999] mt-1 w-40 bg-white rounded-xl shadow-xl border border-slate-100 overflow-hidden py-1",
                            variant === 'modal' ? "bottom-full mb-1 right-0" : "top-full right-0"
                        )}
                    >
                        {STATUS_OPTIONS.map((option) => (
                            <button
                                key={option.value}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    onChange(option.value);
                                    setIsOpen(false);
                                }}
                                className={cn(
                                    "w-full text-left px-4 py-2.5 text-[10px] font-bold uppercase tracking-wider transition-colors",
                                    (value || '').toLowerCase() === option.value 
                                        ? "bg-primary/5 text-primary" 
                                        : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                                )}
                            >
                                {option.label}
                            </button>
                        ))}
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
};

const Orders = () => {
    const { settings } = useSettings();
    const basketFlowEnabled = settings?.basketFlowEnabled ?? true;
    const paperBagFlowEnabled = settings?.paperBagFlowEnabled ?? true;
    const orderImageUploadEnabled = settings?.orderImageUploadEnabled ?? true;
    const prepConfig = settings?.orderPreparationConfig || {};
    const prepEnabled = prepConfig.enabled !== false;
    const prepDefaultMinutes = Number(prepConfig.defaultPrepMinutes) || 10;
    const prepMaxMinutes = Number(prepConfig.maxPrepMinutes) || 20;
    const [printerSettings, setPrinterSettings] = useState(() => readPrinterSettings());
    const [isPrinterSettingsOpen, setIsPrinterSettingsOpen] = useState(false);
    const [orders, setOrders] = useState([]);
    const [summary, setSummary] = useState({
        totalOrders: 0,
        totalAmount: 0,
        pending: 0,
        confirmed: 0,
        packed: 0,
        outForDelivery: 0,
        delivered: 0,
        cancelled: 0,
        returned: 0,
        activeOrders: 0,
    });
    const [loading, setLoading] = useState(true);
    const [activeTab, setActiveTab] = useState('All');
    const [searchTerm, setSearchTerm] = useState('');
    const [debouncedSearch, setDebouncedSearch] = useState('');
    const [startDate, setStartDate] = useState('');
    const [endDate, setEndDate] = useState('');

    useEffect(() => {
        const timer = setTimeout(() => {
            setDebouncedSearch(searchTerm);
        }, 300);
        return () => clearTimeout(timer);
    }, [searchTerm]);

    const [isDetailsModalOpen, setIsDetailsModalOpen] = useState(false);
    const [isQuickViewModalOpen, setIsQuickViewModalOpen] = useState(false);
    const [selectedOrder, setSelectedOrder] = useState(null);
    const [linkedBag, setLinkedBag] = useState(null);
    const [bagLoading, setBagLoading] = useState(false);
    const [isScannerOpen, setIsScannerOpen] = useState(false);
    const [isManualSelectOpen, setIsManualSelectOpen] = useState(false);
    const [linkedBasket, setLinkedBasket] = useState(null);
    const [basketLoading, setBasketLoading] = useState(false);
    const [isBasketScannerOpen, setIsBasketScannerOpen] = useState(false);
    const [isBasketManualSelectOpen, setIsBasketManualSelectOpen] = useState(false);
    const [linkedBagQrUrl, setLinkedBagQrUrl] = useState(null);
    const [linkedBasketQrUrl, setLinkedBasketQrUrl] = useState(null);
    const [isPackSelectionModalOpen, setIsPackSelectionModalOpen] = useState(false);
    const [packPhotosReady, setPackPhotosReady] = useState(true);
    const [prepModalOrderId, setPrepModalOrderId] = useState(null);
    const [isAcceptingPrep, setIsAcceptingPrep] = useState(false);
    const [prepEditOrderId, setPrepEditOrderId] = useState(null);
    const [isSavingPrepEdit, setIsSavingPrepEdit] = useState(false);
    const [prepNowTick, setPrepNowTick] = useState(Date.now());

    useEffect(() => {
        if (linkedBag) {
            generateBagQRDataURL(linkedBag).then(setLinkedBagQrUrl).catch(() => setLinkedBagQrUrl(null));
        } else {
            setLinkedBagQrUrl(null);
        }
    }, [linkedBag]);

    useEffect(() => {
        if (linkedBasket) {
            generateBagQRDataURL(linkedBasket).then(setLinkedBasketQrUrl).catch(() => setLinkedBasketQrUrl(null));
        } else {
            setLinkedBasketQrUrl(null);
        }
    }, [linkedBasket]);

    const { showToast } = useToast();
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(20);
    const [total, setTotal] = useState(0);
    const hasMountedRef = useRef(false);

    // Initial load: show full-page loader once
    useEffect(() => {
        fetchOrders(page, true).finally(() => {
            hasMountedRef.current = true;
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Subsequent changes (page, dates, search, tab): update data without full page "refresh".
    // A new search or tab starts again from page 1 (the old page number may not exist any more).
    const prevFiltersRef = useRef({ debouncedSearch, activeTab });
    useEffect(() => {
        if (!hasMountedRef.current) return;
        const prev = prevFiltersRef.current;
        const filtersChanged = prev.debouncedSearch !== debouncedSearch || prev.activeTab !== activeTab;
        prevFiltersRef.current = { debouncedSearch, activeTab };
        if (filtersChanged && page !== 1) {
            setPage(1); // the page change re-runs this effect and fetches
            return;
        }
        fetchOrders(page, false);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [page, startDate, endDate, debouncedSearch, activeTab]);

    // Prevent background scrolling when any modal is open
    useEffect(() => {
        const hasOpenModal = isDetailsModalOpen || isQuickViewModalOpen || isScannerOpen || isManualSelectOpen || isBasketScannerOpen || isBasketManualSelectOpen || isPackSelectionModalOpen;
        if (hasOpenModal) {
            document.body.style.overflow = 'hidden';
            document.documentElement.style.overflow = 'hidden';
            document.body.classList.add('overflow-hidden');
            if (window.lenis) window.lenis.stop();
        } else {
            document.body.style.overflow = '';
            document.documentElement.style.overflow = '';
            document.body.classList.remove('overflow-hidden');
            if (window.lenis) window.lenis.start();
        }
        return () => {
            document.body.style.overflow = '';
            document.documentElement.style.overflow = '';
            document.body.classList.remove('overflow-hidden');
            if (window.lenis) window.lenis.start();
        };
    }, [isDetailsModalOpen, isQuickViewModalOpen, isScannerOpen, isManualSelectOpen]);

    const fetchSeq = useRef(0);
    const fetchOrders = async (requestedPage = 1, showPageLoader = false) => {
        const mine = ++fetchSeq.current; // only the newest request may update the screen
        try {
            if (showPageLoader) {
                setLoading(true);
            }
            // Search and the status tab are sent to the SERVER. They used to filter only the 20 orders
            // already loaded, so an order on any other page could not be found.
            const params = buildSellerOrderParams({
                page: requestedPage,
                search: debouncedSearch,
                tab: activeTab,
                startDate,
                endDate,
            });

            const response = await sellerApi.getOrders(params);
            if (mine !== fetchSeq.current) return;

            // Backend returns handleResponse(..., { items, page, limit, total, totalPages })
            const payload = response.data.result || {};
            const rawOrders = Array.isArray(payload.items)
                ? payload.items
                : (response.data.results || []);

            const formattedOrders = (rawOrders || []).map(order => {
                const bd = order.paymentBreakdown || order.pricing || {};
                const productSubtotal = Number(bd.productSubtotal || order.items?.reduce((s, i) => s + (Number(i.price || 0) * Number(i.quantity || 1)), 0) || 0);
                // Only the seller-funded part: a platform-funded offer does not reduce the payout.
                const sellerDiscount = Number(bd.sellerFundedDiscount || 0);
                const commissionGst = Number(bd.commissionGstAmount || 0);
                const tcs = Number(bd.tcsAmount || 0);
                const commission = Number(bd.adminProductCommissionTotal || 0);
                const sellerPayout = Number(bd.sellerPayoutTotal || (productSubtotal - sellerDiscount - commission - commissionGst - tcs) || 0);

                return {
                    id: order.orderId,
                    _id: order._id,
                    customer: {
                        name: order.customer?.name || 'Unknown',
                        phone: maskPhoneNumber(order.customer?.phone || ''),
                        avatar: (order.customer?.name || 'U').charAt(0)
                    },
                    items: (order.items || []).map(item => ({
                        productId: item.product?._id || item.product,
                        name: item.name || item.product?.name || 'Item',
                        price: item.price,
                        qty: item.quantity,
                        image: item.image,
                        variantName: item.variantName,
                        variantSlot: item.variantSlot
                    })),
                    total: order.pricing?.total || 0,
                    sellerPayout,
                    status: getLegacyStatusFromOrder(order),
                    workflowStatus: order.workflowStatus,
                    workflowVersion: order.workflowVersion,
                    riderName: order.deliveryBoy?.name || null,
                    nearbyRiderCount: typeof order.nearbyRiderCount === 'number' ? order.nearbyRiderCount : null,
                    preparation: order.preparation || null,
                    autoAccepted: order.autoAccepted || false,
                    date: order.createdAt
                        ? new Date(order.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
                        : '',
                    time: order.createdAt
                        ? new Date(order.createdAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
                        : '',
                    address: order.address
                        ? `${order.address.address || ''}, ${order.address.city || ''}`.trim()
                        : '',
                    location: order.address?.location || null,
                    payment: order.payment?.method === 'cash' || order.payment?.method === 'cod'
                        ? 'Cash on Delivery'
                        : order.payment?.method === 'wallet' ? 'Wallet' : 'Online Paid',
                    seller: order.seller,
                    restaurantNote: order.restaurantNote || '',
                    dontSendCutlery: Boolean(order.dontSendCutlery),
                    pricing: order.pricing,
                    paymentBreakdown: order.paymentBreakdown,
                    bill: {
                        itemTotal: productSubtotal,
                        sellerDiscount,
                        commission,
                        commissionGst,
                        tcs,
                        tcsRate: Number(bd.tcsRate || 0),
                        sellerPayout,
                        tax: order.pricing?.taxTotal || 0,
                        grandTotal: Number(bd.grandTotal || order.pricing?.total || 0),
                    }
                };
            });

            setOrders(formattedOrders);
            setSummary({
                totalOrders: Number(payload.summary?.totalOrders || payload.total || formattedOrders.length || 0),
                totalAmount: Number(payload.summary?.totalAmount || 0),
                pending: Number(payload.summary?.pending || 0),
                confirmed: Number(payload.summary?.confirmed || 0),
                packed: Number(payload.summary?.packed || 0),
                outForDelivery: Number(payload.summary?.outForDelivery || 0),
                delivered: Number(payload.summary?.delivered || 0),
                cancelled: Number(payload.summary?.cancelled || 0),
                returned: Number(payload.summary?.returned || 0),
                activeOrders: Number(payload.summary?.activeOrders || 0),
            });
            if (typeof payload.total === 'number') {
                setTotal(payload.total);
            } else {
                setTotal(formattedOrders.length);
            }
        } catch (error) {
            console.error("Failed to fetch orders:", error);
            showToast("Failed to fetch orders", "error");
        } finally {
            if (showPageLoader) {
                setLoading(false);
            }
        }
    };

    const tabs = ['All', 'Pending', 'Confirmed', 'Packed', 'Out for Delivery', 'Delivered', 'Cancelled'];
    const todayStr = new Date().toISOString().split('T')[0];

    const safeOrders = useMemo(
        () => (Array.isArray(orders) ? orders : []),
        [orders]
    );

    // The server applies the search and the (coarse) status filter. Only the exact tab is re-checked
    // here: the API's "processed" covers Confirmed AND Packed, which have separate tabs.
    const filteredOrders = useMemo(() => {
        return safeOrders.filter(order => orderMatchesSellerTab(order, activeTab));
    }, [safeOrders, activeTab]);

    // Any confirmed order still being prepared (has a future/own readyEta)?
    const hasPreparingOrders = useMemo(
        () =>
            safeOrders.some(
                (o) => o.workflowStatus === 'SELLER_ACCEPTED' && o?.preparation?.readyEta,
            ),
        [safeOrders],
    );

    // Tick once a second while there's a preparation countdown to show (in the list or the
    // open details modal). Driven by a single interval to avoid per-card timers.
    useEffect(() => {
        const modalPreparing =
            isDetailsModalOpen &&
            selectedOrder?.workflowStatus === 'SELLER_ACCEPTED' &&
            selectedOrder?.preparation?.readyEta;
        if (!hasPreparingOrders && !modalPreparing) return undefined;
        setPrepNowTick(Date.now());
        const id = setInterval(() => setPrepNowTick(Date.now()), 1000);
        return () => clearInterval(id);
    }, [hasPreparingOrders, isDetailsModalOpen, selectedOrder?.workflowStatus, selectedOrder?.preparation?.readyEta]);

    // Compact "being prepared" countdown badge for order cards/rows.
    // What the customer ordered: "2 × Egg Noodles (500g)", one line per product.
    const renderItemsList = (order) => {
        const items = order.items || [];
        if (!items.length) return null;
        return (
            <div className="mt-2 space-y-1.5">
                <ul className="space-y-0.5">
                    {items.map((it, i) => (
                        <li key={`${it.productId || i}-${it.variantSlot || ''}`} className="text-[11px] font-semibold text-slate-700 leading-snug">
                            <span className="font-black text-slate-900">{it.qty} ×</span> {it.name}
                            {(it.variantName || it.variantSlot) && (
                                <span className="text-slate-500"> ({it.variantName || it.variantSlot})</span>
                            )}
                        </li>
                    ))}
                </ul>
                {(order.dontSendCutlery || order.restaurantNote) && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        {order.dontSendCutlery && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-[10px] font-bold text-emerald-700">
                                No Cutlery
                            </span>
                        )}
                        {order.restaurantNote && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-[10px] font-semibold text-amber-800 max-w-full truncate">
                                Note: {order.restaurantNote}
                            </span>
                        )}
                    </div>
                )}
            </div>
        );
    };

    // Delivery-partner line: while a rider is being found -> "N riders nearby, assigning one
    // soon"; once one accepts -> their name.
    const renderRiderLine = (order) => {
        if (order.riderName && !['cancelled', 'pending'].includes(order.status)) {
            return (
                <p className="mt-1 text-[10px] font-bold text-emerald-700 text-right">
                    Rider: {order.riderName}
                </p>
            );
        }
        if (order.workflowStatus === 'DELIVERY_SEARCH' && !order.riderName) {
            const n = order.nearbyRiderCount;
            return (
                <p className="mt-1 text-[10px] font-bold text-amber-700 text-right">
                    {n > 0
                        ? `${n} rider${n === 1 ? '' : 's'} nearby, assigning one soon`
                        : 'Finding a rider nearby…'}
                </p>
            );
        }
        return null;
    };

    const renderPrepCountdownBadge = (order) => {
        if (order?.workflowStatus !== 'SELLER_ACCEPTED') return null;
        const etaMs = order?.preparation?.readyEta
            ? new Date(order.preparation.readyEta).getTime()
            : null;
        if (!etaMs) return null;
        const remaining = Math.max(0, etaMs - prepNowTick);
        const isUp = remaining <= 0;
        const mm = Math.floor(remaining / 60000);
        const ss = Math.floor((remaining % 60000) / 1000);
        return (
            <span
                className={cn(
                    'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-black tabular-nums',
                    isUp ? 'bg-rose-100 text-rose-700' : 'bg-orange-100 text-orange-700',
                )}
            >
                <HiOutlineClock className="h-3 w-3" />
                {isUp ? "Ready" : `${mm}:${String(ss).padStart(2, '0')}`}
            </span>
        );
    };

    const stats = useMemo(() => [
        {
            label: 'Total Orders',
            value: summary.totalOrders,
            icon: HiOutlineArchiveBoxXMark,
            color: 'text-brand-600',
            bg: 'bg-brand-50'
        },
        {
            label: 'Pending',
            value: summary.pending,
            icon: HiOutlineClock,
            color: 'text-amber-600',
            bg: 'bg-amber-50'
        },
        {
            label: 'Confirmed',
            value: summary.confirmed,
            icon: HiOutlineCheck,
            color: 'text-brand-600',
            bg: 'bg-brand-50'
        },
        {
            label: 'Delivered',
            value: summary.delivered,
            icon: HiOutlineCheck,
            color: 'text-brand-600',
            bg: 'bg-brand-50'
        }
    ], [summary]);

    const getStatusColor = getOrderStatusVariant;

    const handleViewDetails = async (order) => {
        setSelectedOrder(order);
        setIsDetailsModalOpen(true);
        setBagLoading(true);
        setBasketLoading(true);
        try {
            const res = await sellerApi.getLabelData(order.id);
            if (res.data?.data?.bagId) {
                setLinkedBag(res.data.data.bagId);
            } else {
                setLinkedBag(null);
            }
            if (res.data?.data?.basketId) {
                setLinkedBasket(res.data.data.basketId);
            } else {
                setLinkedBasket(null);
            }
        } catch (e) {
            setLinkedBag(null);
            setLinkedBasket(null);
        } finally {
            setBagLoading(false);
            setBasketLoading(false);
        }
    };

    const handleLinkBag = async (bagId) => {
        if (!selectedOrder) return;
        try {
            await sellerApi.scanAndAttachBag({ bagId, orderId: selectedOrder.id || selectedOrder._id });
            showToast('Bag successfully linked to order', 'success');
            setLinkedBag(bagId);
            setIsScannerOpen(false);
            setIsManualSelectOpen(false);
            if (['pending', 'confirmed'].includes(selectedOrder.status.toLowerCase())) {
                setSelectedOrder(prev => ({ ...prev, status: 'packed' }));
                try {
                    await sellerApi.updateOrderStatus(selectedOrder.id || selectedOrder._id, { status: 'packed' });
                    setOrders(prevOrders => prevOrders.map(o => (o.id === (selectedOrder.id || selectedOrder._id) || o._id === (selectedOrder.id || selectedOrder._id)) ? { ...o, status: 'packed' } : o));
                } catch (err) {
                    console.error("Failed to auto-update status to packed:", err);
                }
            }
            await fetchOrders(); // Refresh order status if it changed
        } catch (error) {
            console.error("Failed to link bag:", error);
            showToast(error.response?.data?.message || 'Failed to link bag', 'error');
            setIsScannerOpen(false); // Close scanner on error so seller can read the toast
        }
    };

    const handleLinkBasket = async (basketId) => {
        if (!selectedOrder) return;
        try {
            await sellerApi.scanAndAttachBasket({ basketId, orderId: selectedOrder.id || selectedOrder._id });
            showToast('Basket successfully linked to order', 'success');
            setLinkedBasket(basketId);
            setIsBasketScannerOpen(false);
            setIsBasketManualSelectOpen(false);
            if (['pending', 'confirmed'].includes(selectedOrder.status.toLowerCase())) {
                setSelectedOrder(prev => ({ ...prev, status: 'packed' }));
                try {
                    await sellerApi.updateOrderStatus(selectedOrder.id || selectedOrder._id, { status: 'packed' });
                    setOrders(prevOrders => prevOrders.map(o => (o.id === (selectedOrder.id || selectedOrder._id) || o._id === (selectedOrder.id || selectedOrder._id)) ? { ...o, status: 'packed' } : o));
                } catch (err) {
                    console.error("Failed to auto-update status to packed:", err);
                }
            }
            await fetchOrders(); // Refresh order status if it changed
        } catch (error) {
            console.error("Failed to link basket:", error);
            showToast(error.response?.data?.message || 'Failed to link basket', 'error');
            setIsBasketScannerOpen(false); // Close scanner on error so seller can read the toast
        }
    };

    const isManualDispatchMode = !basketFlowEnabled && !paperBagFlowEnabled && !orderImageUploadEnabled;
    const [isDispatching, setIsDispatching] = useState(false);

    const handleProceedToDelivery = async (orderId) => {
        if (isDispatching) return;
        setIsDispatching(true);
        try {
            await sellerApi.dispatchOrderToDelivery(orderId);
            showToast('Order sent to delivery partners', 'success');
            setSelectedOrder(prev => prev ? { ...prev, workflowStatus: 'DELIVERY_SEARCH' } : prev);
            setIsDetailsModalOpen(false);
            fetchOrders();
        } catch (error) {
            showToast(error.response?.data?.message || 'Failed to send order to delivery', 'error');
        } finally {
            setIsDispatching(false);
        }
    };

    const openPrepModal = (orderId) => {
        setPrepModalOrderId(orderId);
    };

    const handleConfirmPrepAccept = async (minutes) => {
        if (!prepModalOrderId) return;
        if (!Number.isFinite(minutes) || minutes < 1) {
            showToast('Enter a valid preparation time', 'error');
            return;
        }
        if (minutes > prepMaxMinutes) {
            showToast(`Preparation time cannot exceed ${prepMaxMinutes} minutes`, 'error');
            return;
        }
        setIsAcceptingPrep(true);
        try {
            await sellerApi.updateOrderStatus(prepModalOrderId, {
                status: 'confirmed',
                preparationMinutes: minutes,
            });
            showToast('Order accepted', 'success');
            setPrepModalOrderId(null);
            fetchOrders();
            if (selectedOrder && (selectedOrder.id === prepModalOrderId || selectedOrder._id === prepModalOrderId)) {
                setSelectedOrder({ ...selectedOrder, status: 'confirmed' });
            }
        } catch (error) {
            showToast(error.response?.data?.message || 'Failed to accept order', 'error');
        } finally {
            setIsAcceptingPrep(false);
        }
    };

    const handleSavePrepEdit = async (minutes) => {
        if (!prepEditOrderId) return;
        if (!Number.isFinite(minutes) || minutes < 1) {
            showToast('Enter a valid preparation time', 'error');
            return;
        }
        if (minutes > prepMaxMinutes) {
            showToast(`Preparation time cannot exceed ${prepMaxMinutes} minutes`, 'error');
            return;
        }
        setIsSavingPrepEdit(true);
        try {
            await sellerApi.setOrderPreparationTime(prepEditOrderId, minutes);
            showToast('Preparation time updated', 'success');
            setPrepEditOrderId(null);
            fetchOrders();
            if (selectedOrder && (selectedOrder.id === prepEditOrderId || selectedOrder._id === prepEditOrderId)) {
                setSelectedOrder({
                    ...selectedOrder,
                    preparation: {
                        ...(selectedOrder.preparation || {}),
                        estimatedMinutes: minutes,
                        readyEta: new Date(Date.now() + minutes * 60000).toISOString(),
                    },
                });
            }
        } catch (error) {
            showToast(error.response?.data?.message || 'Failed to update preparation time', 'error');
        } finally {
            setIsSavingPrepEdit(false);
        }
    };

    const handleStatusUpdate = async (orderId, newStatus) => {
        // Accepting an order: prompt the seller for a preparation time first.
        if (newStatus.toLowerCase() === 'confirmed' && prepEnabled) {
            openPrepModal(orderId);
            return;
        }

        if (newStatus.toLowerCase() === 'packed') {
            const order = orders.find(o => o.id === orderId || o._id === orderId);
            if (!order) return;

            // If neither basket nor paper bag flow is enabled, mark as packed immediately
            if (!basketFlowEnabled && !paperBagFlowEnabled) {
                try {
                    await sellerApi.updateOrderStatus(orderId, { status: 'packed' });
                    showToast('Order marked as packed', 'success');
                    fetchOrders();
                    if (selectedOrder && (selectedOrder.id === orderId || selectedOrder._id === orderId)) {
                        setSelectedOrder({ ...selectedOrder, status: 'packed' });
                    }
                } catch (error) {
                    showToast(error.response?.data?.message || 'Failed to update order status', 'error');
                }
                return;
            }

            // If only paper bag is enabled, jump directly to paper bag scanner
            if (paperBagFlowEnabled && !basketFlowEnabled) {
                setSelectedOrder(order);
                setIsScannerOpen(true);
                return;
            }

            // If only basket is enabled, jump directly to basket scanner
            if (basketFlowEnabled && !paperBagFlowEnabled) {
                setSelectedOrder(order);
                setIsBasketScannerOpen(true);
                return;
            }

            // Both are enabled: open selection modal
            setSelectedOrder(order);
            setIsPackSelectionModalOpen(true);
            return;
        }

        try {
            await sellerApi.updateOrderStatus(orderId, { status: newStatus.toLowerCase() });
            showToast(`Order status updated to ${newStatus}`, "success");
            fetchOrders(); // Refresh orders
            if (selectedOrder && (selectedOrder.id === orderId || selectedOrder._id === orderId)) {
                setSelectedOrder({ ...selectedOrder, status: newStatus });
            }
        } catch (error) {
            console.error("Failed to update status:", error);
            const errMsg = error.response?.data?.message || "Failed to update status";
            showToast(errMsg, "error");
        }
    };

    const exportOrders = () => {
        const data = filteredOrders;
        if (!data.length) {
            showToast("No orders to export", "warning");
            return;
        }
        const escapeCsv = (v) => {
            const s = String(v ?? "").replace(/"/g, '""');
            return /[",\n\r]/.test(s) ? `"${s}"` : s;
        };
        const headers = ["Order ID", "Customer", "Phone", "Date", "Time", "Total (₹)", "Status", "Address", "Payment"];
        const rows = data.map((o) => [
            o.id,
            o.customer?.name ?? "",
            o.customer?.phone ?? "",
            o.date,
            o.time,
            o.total,
            o.status,
            o.address ?? "",
            o.payment ?? "",
        ]);
        const csvContent = [
            headers.map(escapeCsv).join(","),
            ...rows.map((row) => row.map(escapeCsv).join(",")),
        ].join("\n");
        const blob = new Blob(["\uFEFF" + csvContent], { type: "text/csv;charset=utf-8;" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `orders-export-${new Date().toISOString().slice(0, 10)}.csv`;
        a.click();
        URL.revokeObjectURL(url);
        showToast(`Exported ${data.length} order(s) as CSV`, "success");
    };

    const bulkPrintInvoices = async () => {
        if (!filteredOrders || filteredOrders.length === 0) {
            showToast("No orders to print", "warning");
            return;
        }
        try {
            // Orders priced with GST on top print their GST bill (from the issued documents); the
            // older orders keep the PDF invoices. Bills not issued yet are skipped, never issued here.
            const gstOrders = filteredOrders.filter(isGstOnTop);
            const legacyOrders = filteredOrders.filter((o) => !isGstOnTop(o));
            showToast(`Generating invoices for ${filteredOrders.length} orders...`, "info");

            if (gstOrders.length > 0) {
                const results = await Promise.allSettled(gstOrders.map((o) => fetchOrderBill(o.id || o._id)));
                const bills = results
                    .filter((r) => r.status === "fulfilled" && r.value?.available)
                    .map((r) => r.value);
                const skipped = gstOrders.length - bills.length;
                if (bills.length > 0) await printBillHtml(bills, "a4");
                if (skipped > 0) {
                    showToast(`${skipped} order(s) skipped: their tax invoice is not issued yet`, "warning");
                }
            }
            if (legacyOrders.length === 0) return;

            const { jsPDF } = await import('jspdf');
            const doc = new jsPDF();
            for (let i = 0; i < legacyOrders.length; i++) {
                const order = legacyOrders[i];
                if (i > 0) doc.addPage();

                // Seller Invoice
                await generateInvoicePdf(order, settings, true, doc, null, null);

                doc.addPage();

                // Admin Invoice
                await generateAdminInvoicePdf(order, settings, true, doc);
            }
            await printPdfDoc(doc, `Bulk_Invoices_${new Date().toISOString().slice(0, 10)}.pdf`);
        } catch (error) {
            console.error("Failed to generate bulk invoices", error);
            showToast("Failed to generate bulk invoices", "error");
        }
    };

    return (
        <div className="space-y-4 sm:space-y-6 pb-20 sm:pb-16">
            <BlurFade delay={0.1}>
                {/* Page Header */}
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 sm:gap-4">
                    <div className="min-w-0">
                        <h1 className="text-2xl sm:text-3xl font-black text-slate-900 flex flex-wrap items-center gap-2">
                            Order Management
                            <Badge variant="primary" className="text-[10px] px-1.5 py-0 font-bold tracking-wider uppercase bg-brand-100 text-brand-700">Real-time</Badge>
                        </h1>
                        <p className="text-slate-600 text-sm sm:text-base mt-0.5 font-medium">Process and track your customer orders with ease.</p>
                    </div>
                    <div className="flex gap-2 flex-shrink-0">
                        <Button
                            onClick={() => setIsPrinterSettingsOpen(true)}
                            variant="outline"
                            title="Printer settings"
                            className="flex items-center space-x-1.5 sm:space-x-2 px-3 py-2 sm:px-4 sm:py-2.5 rounded-lg text-xs sm:text-sm font-bold text-slate-700 bg-white hover:bg-slate-50 border-slate-200"
                        >
                            <HiOutlinePrinter className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                            <span className="hidden sm:inline">PRINTER</span>
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-extrabold text-slate-600 uppercase">
                                {printerSettings.paperWidth}
                            </span>
                        </Button>
                        <Button
                            onClick={bulkPrintInvoices}
                            variant="outline"
                            className="flex items-center space-x-1.5 sm:space-x-2 px-3 py-2 sm:px-5 sm:py-2.5 rounded-lg text-xs sm:text-sm font-bold text-brand-600 bg-brand-50 hover:bg-brand-100 border-brand-200"
                        >
                            <HiOutlinePrinter className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                            <span className="hidden sm:inline">PRINT INVOICES</span>
                        </Button>
                        <Button
                            onClick={exportOrders}
                            variant="outline"
                            className="flex items-center space-x-1.5 sm:space-x-2 px-3 py-2 sm:px-5 sm:py-2.5 rounded-lg text-xs sm:text-sm font-bold text-slate-600 bg-white hover:bg-slate-50 border-slate-200"
                        >
                            <HiOutlineDocumentText className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                            <span className="hidden sm:inline">EXPORT ALL</span>
                        </Button>
                        <Button
                            onClick={() => setIsQuickViewModalOpen(true)}
                            className="px-4 py-2 sm:px-6 sm:py-2.5 rounded-lg text-xs sm:text-sm font-bold text-white bg-primary hover:bg-primary/90 shadow-xl flex items-center space-x-1.5 sm:space-x-2"
                        >
                            <HiOutlineEye className="h-3.5 w-3.5 sm:h-4 sm:w-4 sm:mr-0" />
                            <span className="hidden sm:inline">QUICK VIEW</span>
                        </Button>
                    </div>
                </div>
            </BlurFade>

            {/* Quick Stats */}
            {loading ? (
                <div className="min-h-[400px] flex flex-col items-center justify-center bg-white rounded-3xl border border-slate-100 shadow-sm">
                    <Loader2 className="h-10 w-10 text-primary animate-spin" />
                    <p className="text-slate-600 font-bold mt-4 uppercase tracking-widest text-xs">Fetching Active Orders...</p>
                </div>
            ) : (
                <>
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                        {stats.map((stat, i) => (
                            <BlurFade key={i} delay={0.1 + (i * 0.05)}>
                                <MagicCard
                                    className="border-none shadow-sm ring-1 ring-slate-100 p-0 overflow-hidden group bg-white"
                                    gradientColor={stat.bg.includes('indigo') ? "#eef2ff" : stat.bg.includes('amber') ? "#fffbeb" : stat.bg.includes('emerald') ? "#ecfdf5" : "#fff1f2"}
                                >
                                    <div className="flex items-center gap-2 sm:gap-3 p-3 sm:p-4 relative z-10">
                                        <div className={cn("h-10 w-10 sm:h-12 sm:w-12 rounded-lg flex items-center justify-center transition-transform group-hover:scale-110 duration-300 shadow-sm shrink-0", stat.bg, stat.color)}>
                                            <stat.icon className="h-5 w-5 sm:h-6 sm:w-6" />
                                        </div>
                                        <div className="min-w-0">
                                            <p className="text-[10px] sm:text-xs font-bold text-slate-600 uppercase tracking-widest truncate">{stat.label}</p>
                                            <h4 className="text-lg sm:text-2xl font-black text-slate-900 tracking-tight">{stat.value}</h4>
                                        </div>
                                    </div>
                                </MagicCard>
                            </BlurFade>
                        ))}
                    </div>

                    {/* Main Content Area */}
                    <BlurFade delay={0.3}>
                        <Card className="border-none shadow-xl ring-1 ring-slate-100 rounded-none md:rounded-lg bg-white overflow-visible -mx-3 md:mx-0">
                            {/* Tabs */}
                            <div className="border-b border-slate-100 bg-slate-50/30 overflow-x-auto scrollbar-hide">
                                <div className="flex px-3 sm:px-6 items-center min-w-max">
                                    {tabs.map((tab) => (
                                        <button
                                            key={tab}
                                            onClick={() => setActiveTab(tab)}
                                            className={cn(
                                                "relative py-3 sm:py-4 px-2.5 sm:px-4 text-xs sm:text-sm font-bold whitespace-nowrap transition-all duration-300",
                                                activeTab === tab
                                                    ? "text-primary scale-105"
                                                    : "text-slate-600 hover:text-slate-700"
                                            )}
                                        >
                                            {tab}
                                            {activeTab === tab && (
                                                <motion.div
                                                    layoutId="tab-underline"
                                                    className="absolute bottom-0 left-0 right-0 h-0.5 bg-primary rounded-full mx-2 sm:mx-4"
                                                />
                                            )}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            {/* Toolbox */}
                            <div className="p-3 sm:p-4 border-b border-slate-100 flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
                                <div className="relative flex-1 group w-full">
                                    <HiOutlineMagnifyingGlass className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-600 group-focus-within:text-primary transition-all" />
                                    <input
                                        type="text"
                                        value={searchTerm}
                                        onChange={(e) => setSearchTerm(e.target.value)}
                                        placeholder="Search by Order ID or Customer Name..."
                                        className="w-full pl-10 pr-4 py-2.5 bg-slate-100/50 border-none rounded-lg text-sm font-semibold text-slate-700 placeholder:text-slate-500 focus:ring-2 focus:ring-primary/5 transition-all outline-none"
                                    />
                                </div>
                                <div className="flex gap-3 shrink-0 w-full lg:w-auto items-center justify-end flex-wrap">
                                    <div className="flex items-center gap-2 w-full sm:w-auto justify-end sm:justify-start">
                                        <div className="w-full sm:w-32">
                                            <DatePicker
                                                value={startDate}
                                                max={todayStr}
                                                align="left"
                                                onChange={(value) => {
                                                    if (!value) {
                                                        setStartDate("");
                                                        setPage(1);
                                                        return;
                                                    }
                                                    const today = new Date().toISOString().split("T")[0];
                                                    if (value > today) {
                                                        showToast("Start date cannot be in the future", "error");
                                                        return;
                                                    }
                                                    if (endDate && value > endDate) {
                                                        showToast("Start date cannot be after end date", "error");
                                                        return;
                                                    }
                                                    setPage(1);
                                                    setStartDate(value);
                                                }}
                                                placeholder="From date"
                                            />
                                        </div>
                                        <span className="text-xs font-semibold text-slate-600 hidden sm:inline">
                                            to
                                        </span>
                                        <div className="w-full sm:w-32 mt-2 sm:mt-0">
                                            <DatePicker
                                                value={endDate}
                                                max={todayStr}
                                                min={startDate || undefined}
                                                align="right"
                                                popupClassName="mt-4"
                                                disabled={!startDate}
                                                onChange={(value) => {
                                                    if (!value) {
                                                        setEndDate("");
                                                        setPage(1);
                                                        return;
                                                    }
                                                    const today = new Date().toISOString().split("T")[0];
                                                    if (value > today) {
                                                        showToast("End date cannot be in the future", "error");
                                                        return;
                                                    }
                                                    if (startDate && value < startDate) {
                                                        showToast("End date cannot be before start date", "error");
                                                        return;
                                                    }
                                                    setPage(1);
                                                    setEndDate(value);
                                                }}
                                                placeholder="To date"
                                            />
                                        </div>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => { setStartDate(''); setEndDate(''); setPage(1); }}
                                        className="text-xs font-semibold text-slate-600 hover:text-slate-700"
                                    >
                                        Clear dates
                                    </button>
                                </div>
                            </div>

                            {/* Mobile: Card list */}
                            <div className="md:hidden py-3 px-0 sm:p-4 space-y-3">
                                {filteredOrders.length === 0 ? (
                                    <div className="flex flex-col items-center justify-center py-12 px-4">
                                        <div className="h-14 w-14 bg-slate-50 rounded-2xl flex items-center justify-center text-slate-300 mb-3">
                                            <HiOutlineInboxStack className="h-7 w-7" />
                                        </div>
                                        <h3 className="text-sm font-bold text-slate-900">No orders found</h3>
                                        <p className="text-xs text-slate-600 font-medium text-center mt-1">Adjust filters or search.</p>
                                        <Button variant="outline" className="mt-4 rounded-xl text-xs" onClick={() => { setActiveTab('All'); setSearchTerm(''); }}>CLEAR FILTERS</Button>
                                    </div>
                                ) : (
                                    <AnimatePresence mode="popLayout">
                                        {filteredOrders
                                            .map((order) => (
                                                <motion.div
                                                    key={order.id}
                                                    initial={{ opacity: 0, y: 10 }}
                                                    animate={{ opacity: 1, y: 0 }}
                                                    exit={{ opacity: 0, scale: 0.95 }}
                                                    className="bg-white border-y sm:border border-slate-100 rounded-none sm:rounded-xl p-4 shadow-sm active:bg-slate-50/50"
                                                >
                                                    <div className="flex items-start justify-between gap-3">
                                                        <div className="min-w-0 flex-1" onClick={() => handleViewDetails(order)}>
                                                            <p className="text-xs font-black text-slate-900 truncate">#{order.id}</p>
                                                            <p className="text-xs font-semibold text-slate-600 mt-0.5 flex items-center gap-1">
                                                                <HiOutlineCalendarDays className="h-3 w-3 shrink-0" />
                                                                {order.date} • {order.time}
                                                            </p>
                                                            <div className="flex items-center gap-2 mt-2">
                                                                <div className="h-7 w-7 rounded-full bg-slate-900 flex items-center justify-center text-[10px] font-black text-white shrink-0">
                                                                    {order.customer.avatar}
                                                                </div>
                                                                <p className="text-xs font-bold text-slate-800 truncate">{order.customer.name}</p>
                                                            </div>
                                                            {renderItemsList(order)}
                                                            <div className="flex items-center gap-2 mt-2">
                                                                <p className="text-sm font-black text-slate-900">₹{(order.sellerPayout ? Number(order.sellerPayout) : order.total).toLocaleString('en-IN')}</p>
                                                                {order.sellerPayout ? (
                                                                    <span className="text-[9px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200/60 px-1 py-0.5 rounded">Payout</span>
                                                                ) : null}
                                                                <Badge variant="outline" className={cn("text-[9px] px-1.5 py-0 uppercase border font-bold", order.payment?.includes('Online') ? 'border-green-200 text-green-700 bg-green-50' : order.payment?.includes('Wallet') ? 'border-blue-200 text-blue-700 bg-blue-50' : 'border-amber-200 text-amber-700 bg-amber-50')}>
                                                                    {order.payment}
                                                                </Badge>
                                                            </div>
                                                        </div>
                                                        <div className="flex flex-col items-end gap-2 shrink-0">
                                                            <Badge variant={getStatusColor(order.status)} className="text-[10px] font-black uppercase px-2 py-0">
                                                                {order.status}
                                                            </Badge>
                                                            {renderPrepCountdownBadge(order)}
                                                            {order.autoAccepted && (
                                                                <Badge variant="secondary" className="text-[9px] font-bold uppercase px-1.5 py-0 bg-purple-50 text-purple-600 border-purple-200">
                                                                    Auto Accepted
                                                                </Badge>
                                                            )}
                                                            <StatusDropdown
                                                                value={order.status}
                                                                onChange={(val) => handleStatusUpdate(order.id, val)}
                                                                variant="default"
                                                            />
                                                            {renderRiderLine(order)}
                                                            <button
                                                                onClick={() => handleViewDetails(order)}
                                                                className="p-2 hover:bg-slate-100 rounded-lg text-slate-600"
                                                            >
                                                                <HiOutlineEye className="h-4 w-4" />
                                                            </button>
                                                        </div>
                                                    </div>
                                                </motion.div>
                                            ))}
                                    </AnimatePresence>
                                )}
                            </div>

                            {/* Desktop: Table */}
                            <div className="hidden md:block overflow-x-auto">
                                <table className="w-full text-left border-collapse min-w-[640px]">
                                    <thead>
                                        <tr className="bg-slate-50/50 border-b border-slate-100">
                                            <th className="px-4 lg:px-6 py-3 lg:py-4 text-xs font-bold text-slate-600 uppercase tracking-widest">Order Details</th>
                                            <th className="px-4 lg:px-6 py-3 lg:py-4 text-xs font-bold text-slate-600 uppercase tracking-widest">Customer</th>
                                            <th className="px-4 lg:px-6 py-3 lg:py-4 text-xs font-bold text-slate-600 uppercase tracking-widest">Total</th>
                                            <th className="px-4 lg:px-6 py-3 lg:py-4 text-xs font-bold text-slate-600 uppercase tracking-widest">Status</th>
                                            <th className="px-4 lg:px-6 py-3 lg:py-4 text-xs font-bold text-slate-600 uppercase tracking-widest text-right">Actions</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-50">
                                        <AnimatePresence mode="popLayout">
                                            {filteredOrders
                                                .map((order) => (
                                                    <motion.tr
                                                        layout
                                                        initial={{ opacity: 0, y: 10 }}
                                                        animate={{ opacity: 1, y: 0 }}
                                                        exit={{ opacity: 0, scale: 0.95 }}
                                                        key={order.id}
                                                        className="hover:bg-slate-50/50 transition-colors group"
                                                    >
                                                        <td className="px-4 lg:px-6 py-3 lg:py-4">
                                                            <div>
                                                                <span className="text-xs font-bold text-slate-900 group-hover:text-primary transition-colors cursor-pointer" onClick={() => handleViewDetails(order)}>
                                                                    #{order.id}
                                                                </span>
                                                                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 mt-1">
                                                                    <HiOutlineCalendarDays className="h-3 w-3" />
                                                                    {order.date} • {order.time}
                                                                </div>
                                                            </div>
                                                        </td>
                                                        <td className="px-4 lg:px-6 py-3 lg:py-4">
                                                            <div className="flex items-center gap-3">
                                                                <div className="h-8 w-8 rounded-full bg-slate-900 flex items-center justify-center text-[10px] font-black text-white shadow-sm ring-2 ring-white">
                                                                    {order.customer.avatar}
                                                                </div>
                                                                <div>
                                                                    <p className="text-xs font-bold text-slate-900">{order.customer.name}</p>
                                                                    <p className="text-xs font-semibold text-slate-600">{order.customer.phone}</p>
                                                                </div>
                                                            </div>
                                                        </td>
                                                        <td className="px-4 lg:px-6 py-3 lg:py-4">
                                                            <div className="flex flex-col items-start gap-1">
                                                                <div className="flex flex-col">
                                                                    <div className="flex items-center gap-1.5">
                                                                        <span className="text-xs font-bold text-slate-900">₹{(order.sellerPayout ? Number(order.sellerPayout) : order.total).toLocaleString('en-IN')}</span>
                                                                        {order.sellerPayout ? (
                                                                            <span className="text-[8px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200/60 px-1 py-0.2 rounded">Payout</span>
                                                                        ) : null}
                                                                    </div>
                                                                    <span className="text-xs font-semibold text-slate-600">{order.items.length} items</span>
                                                                </div>
                                                                {renderItemsList(order)}
                                                                <Badge variant="outline" className={cn("text-[9px] px-1.5 py-0 uppercase border font-bold", order.payment?.includes('Online') ? 'border-green-200 text-green-700 bg-green-50' : order.payment?.includes('Wallet') ? 'border-blue-200 text-blue-700 bg-blue-50' : 'border-amber-200 text-amber-700 bg-amber-50')}>
                                                                    {order.payment}
                                                                </Badge>
                                                            </div>
                                                        </td>
                                                        <td className="px-4 lg:px-6 py-3 lg:py-4">
                                                                <StatusDropdown
                                                                    value={order.status}
                                                                    onChange={(val) => handleStatusUpdate(order.id, val)}
                                                                    variant="table"
                                                                />
                                                                {renderPrepCountdownBadge(order) && (
                                                                    <div className="mt-1">
                                                                        {renderPrepCountdownBadge(order)}
                                                                    </div>
                                                                )}
                                                                {order.autoAccepted && (
                                                                    <div className="mt-1">
                                                                        <Badge variant="secondary" className="text-[9px] font-bold uppercase px-1.5 py-0 bg-purple-50 text-purple-600 border-purple-200">
                                                                            Auto Accepted
                                                                        </Badge>
                                                                    </div>
                                                                )}
                                                                {renderRiderLine(order)}
                                                        </td>
                                                        <td className="px-4 lg:px-6 py-3 lg:py-4 text-right">
                                                            <div className="flex items-center justify-end space-x-1.5">
                                                                <button
                                                                    onClick={() => handleViewDetails(order)}
                                                                    className="p-1.5 hover:bg-white hover:text-primary rounded-lg transition-all text-slate-600 shadow-sm ring-1 ring-slate-100"
                                                                    title="View Details"
                                                                >
                                                                    <HiOutlineEye className="h-4 w-4" />
                                                                </button>
                                                                {isGstOnTop(order) ? (
                                                                    <div onClick={(e) => e.stopPropagation()}>
                                                                        <BillPrintButtons
                                                                            orderId={order.id || order._id}
                                                                            formats={[printerSettings.paperWidth]}
                                                                            allowIssue
                                                                            confirmIssue={false}
                                                                            label={null}
                                                                            buttonClassName="px-2 py-1 text-[11px]"
                                                                        />
                                                                    </div>
                                                                ) : (
                                                                <>
                                                                <button
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        generateAdminInvoicePdf(order, settings);
                                                                    }}
                                                                    className="p-1.5 hover:bg-white hover:text-fuchsia-600 rounded-lg transition-all text-slate-600 shadow-sm ring-1 ring-slate-100"
                                                                    title="Download Platform Invoice"
                                                                >
                                                                    <HiOutlineDocumentText className="h-4 w-4" />
                                                                </button>
                                                                <button
                                                                    onClick={async (e) => {
                                                                        e.stopPropagation();
                                                                        try {
                                                                            let labelData = {};
                                                                            try {
                                                                                const res = await sellerApi.getLabelData(order.id);
                                                                                labelData = res.data?.data || {};
                                                                            } catch {
                                                                                /* print without bag/basket ids */
                                                                            }
                                                                            const pdf = await generateInvoicePdf(order, settings, true, null, labelData.bagId, labelData.basketId);
                                                                            await printPdfDoc(pdf, `Invoice_${order.id}.pdf`);
                                                                        } catch (err) {
                                                                            showToast("Could not print the invoice", "error");
                                                                        }
                                                                    }}
                                                                    className="p-1.5 hover:bg-white hover:text-brand-600 rounded-lg transition-all text-slate-600 shadow-sm ring-1 ring-slate-100"
                                                                    title="Print Invoice"
                                                                >
                                                                    <HiOutlinePrinter className="h-4 w-4" />
                                                                </button>
                                                                </>
                                                                )}
                                                                {order.status === 'Pending' && (
                                                                    <>
                                                                        <button
                                                                            onClick={(e) => {
                                                                                e.stopPropagation();
                                                                                handleStatusUpdate(order.id, 'Processing');
                                                                            }}
                                                                            className="p-1.5 hover:bg-brand-50 hover:text-brand-600 rounded-lg transition-all text-slate-600 shadow-sm ring-1 ring-slate-100"
                                                                        >
                                                                            <HiOutlineCheck className="h-4 w-4" />
                                                                        </button>
                                                                        <button
                                                                            onClick={(e) => {
                                                                                e.stopPropagation();
                                                                                handleStatusUpdate(order.id, 'Cancelled');
                                                                            }}
                                                                            className="p-1.5 hover:bg-rose-50 hover:text-rose-600 rounded-lg transition-all text-slate-600 shadow-sm ring-1 ring-slate-100"
                                                                        >
                                                                            <HiOutlineXMark className="h-4 w-4" />
                                                                        </button>
                                                                    </>
                                                                )}
                                                            </div>
                                                        </td>
                                                    </motion.tr>
                                                ))}
                                        </AnimatePresence>
                                    </tbody>
                                </table>
                                {filteredOrders.length === 0 && (
                                    <div className="flex flex-col items-center justify-center py-20 px-6">
                                        <div className="h-16 w-16 bg-slate-50 rounded-2xl flex items-center justify-center text-slate-300 mb-4">
                                            <HiOutlineInboxStack className="h-8 w-8" />
                                        </div>
                                        <h3 className="text-sm font-bold text-slate-900">No orders found</h3>
                                        <p className="text-xs text-slate-600 font-medium max-w-xs text-center mt-1">We couldn't find any orders matching your current filters. Try adjusting your search.</p>
                                        <Button variant="outline" className="mt-6 rounded-xl text-xs" onClick={() => { setActiveTab('All'); setSearchTerm(''); }}>CLEAR ALL FILTERS</Button>
                                    </div>
                                )}
                            </div>

                            <div className="p-3 sm:p-4 border-t border-slate-50 bg-slate-50/30 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2 px-3 sm:px-6">
                                <p className="text-[10px] sm:text-xs font-bold text-slate-600 uppercase tracking-widest text-center sm:text-left">
                                    Showing {filteredOrders.length} of {total || summary.totalOrders || filteredOrders.length} Orders
                                </p>
                                <div className="flex gap-1 justify-center sm:justify-end">
                                    <button className="p-1.5 rounded-lg border border-slate-200 text-slate-600 opacity-50 cursor-not-allowed" aria-hidden><HiOutlineChevronRight className="h-3.5 w-3.5 rotate-180" /></button>
                                    <button className="p-1.5 rounded-lg border border-slate-200 text-slate-600 opacity-50 cursor-not-allowed" aria-hidden><HiOutlineChevronRight className="h-3.5 w-3.5" /></button>
                                </div>
                            </div>
                        </Card>
                    </BlurFade>

                    <div className="mt-3 sm:mt-4 px-2 sm:px-0">
                        <Pagination
                            page={page}
                            totalPages={Math.ceil((total || filteredOrders.length) / pageSize) || 1}
                            total={total || filteredOrders.length}
                            pageSize={pageSize}
                            onPageChange={(p) => setPage(p)}
                            onPageSizeChange={(newSize) => {
                                setPageSize(newSize);
                                setPage(1);
                                fetchOrders(1, false);
                            }}
                            loading={loading}
                        />
                    </div>

                    {/* Order Details Modal */}
                    {/* ... (existing details modal) */}

                    {/* Preparation Time Modal (shown when seller accepts an order) */}
                    <PreparationTimeModal
                        isOpen={Boolean(prepModalOrderId)}
                        orderId={prepModalOrderId}
                        defaultMinutes={prepDefaultMinutes}
                        maxMinutes={prepMaxMinutes}
                        isSubmitting={isAcceptingPrep}
                        onCancel={() => setPrepModalOrderId(null)}
                        onConfirm={handleConfirmPrepAccept}
                    />

                    {/* Preparation Time Modal (edit an already-accepted order) */}
                    <PreparationTimeModal
                        isOpen={Boolean(prepEditOrderId)}
                        orderId={prepEditOrderId}
                        defaultMinutes={selectedOrder?.preparation?.estimatedMinutes || prepDefaultMinutes}
                        maxMinutes={prepMaxMinutes}
                        isSubmitting={isSavingPrepEdit}
                        onCancel={() => setPrepEditOrderId(null)}
                        onConfirm={handleSavePrepEdit}
                    />

                    {/* Quick View Summary Modal */}
                    <AnimatePresence>
                        {isQuickViewModalOpen && (
                            <div className="fixed inset-0 z-[999] flex items-center justify-center p-3 sm:p-4" data-lenis-prevent="true">
                                <motion.div
                                    initial={{ opacity: 0 }}
                                    animate={{ opacity: 1 }}
                                    exit={{ opacity: 0 }}
                                    className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm"
                                    onClick={() => setIsQuickViewModalOpen(false)}
                                />
                                <motion.div
                                    initial={{ opacity: 0, scale: 0.95, y: 10 }}
                                    animate={{ opacity: 1, scale: 1, y: 0 }}
                                    exit={{ opacity: 0, scale: 0.95, y: 10 }}
                                    className="w-full max-w-lg relative z-10 bg-white rounded-2xl sm:rounded-3xl shadow-2xl overflow-hidden max-h-[90vh] overflow-y-auto"
                                >
                                    <div className="p-4 sm:p-6 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
                                        <div className="flex items-center gap-3 min-w-0">
                                            <div className="h-9 w-9 sm:h-10 sm:w-10 bg-primary text-primary-foreground rounded-xl flex items-center justify-center shadow-lg shadow-primary/20 shrink-0">
                                                <HiOutlineChartBar className="h-4 w-4 sm:h-5 sm:w-5" />
                                            </div>
                                            <div className="min-w-0">
                                                <h3 className="text-sm sm:text-base font-black text-slate-900 truncate">Quick Snapshot</h3>
                                                <p className="text-[10px] sm:text-xs font-bold text-slate-600 uppercase tracking-widest">Today's Performance</p>
                                            </div>
                                        </div>
                                        <button onClick={() => setIsQuickViewModalOpen(false)} className="p-2 hover:bg-slate-200 rounded-full transition-colors text-slate-600 shrink-0">
                                            <HiOutlineXMark className="h-5 w-5" />
                                        </button>
                                    </div>

                                    <div className="p-4 sm:p-6 space-y-4 sm:space-y-6">
                                        {/* Summary Grid */}
                                        <div className="grid grid-cols-2 gap-3 sm:gap-4">
                                            <div className="p-3 sm:p-4 rounded-2xl bg-brand-50 border border-brand-100">
                                                <p className="text-[10px] sm:text-xs font-bold text-brand-400 uppercase tracking-widest mb-1">Gross Sales</p>
                                                <p className="text-base sm:text-xl font-black text-brand-700 truncate">₹{summary.totalAmount.toLocaleString('en-IN')}</p>
                                            </div>
                                            <div className="p-3 sm:p-4 rounded-2xl bg-brand-50 border border-brand-100">
                                                <p className="text-[10px] sm:text-xs font-bold text-brand-400 uppercase tracking-widest mb-1">Avg. Order Value</p>
                                                <p className="text-base sm:text-xl font-black text-brand-700">₹{summary.totalOrders ? (summary.totalAmount / summary.totalOrders).toFixed(0) : '0'}</p>
                                            </div>
                                        </div>
                                    </div>

                                    <div className="p-4 sm:p-6 bg-slate-50 border-t border-slate-100">
                                        <Button
                                            onClick={() => {
                                                setIsQuickViewModalOpen(false);
                                                setActiveTab('Pending');
                                            }}
                                            className="w-full py-2.5 sm:py-3 text-[10px] sm:text-xs font-bold"
                                        >
                                            VIEW ALL PENDING ORDERS
                                        </Button>
                                    </div>
                                </motion.div>
                            </div>
                        )}
                    </AnimatePresence>
                    <AnimatePresence>
                        {isDetailsModalOpen && selectedOrder && (
                            <div className="fixed inset-0 z-[999] flex items-end sm:items-center justify-center sm:p-6 lg:p-12" data-lenis-prevent="true">
                                <motion.div
                                    initial={{ opacity: 0 }}
                                    animate={{ opacity: 1 }}
                                    exit={{ opacity: 0 }}
                                    className="fixed inset-0 bg-slate-900/40 backdrop-blur-md"
                                    onClick={() => setIsDetailsModalOpen(false)}
                                />
                                <motion.div
                                    initial={{ opacity: 0, scale: 0.95, y: 10 }}
                                    animate={{ opacity: 1, scale: 1, y: 0 }}
                                    exit={{ opacity: 0, scale: 0.95, y: 10 }}
                                    className="w-full max-w-lg sm:max-w-2xl relative z-10 bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden flex flex-col h-[90dvh] sm:h-auto sm:max-h-[90vh]"
                                >
                                    {/* Modal Header */}
                                    <div className="flex items-center justify-between px-4 py-3 sm:px-6 sm:py-4 border-b border-slate-100">
                                        <div className="flex items-center space-x-3">
                                            <div className="h-10 w-10 bg-slate-900 text-white rounded-xl flex items-center justify-center shadow-lg">
                                                <HiOutlineTruck className="h-5 w-5" />
                                            </div>
                                            <div>
                                                <h3 className="text-base font-black text-slate-900">Order Details</h3>
                                                <div className="flex flex-wrap items-center gap-2 mt-0.5">
                                                    <Badge variant={getStatusColor(selectedOrder.status)} className="text-[10px] font-black uppercase tracking-widest px-1.5 py-0">{selectedOrder.status}</Badge>
                                                    {selectedOrder.autoAccepted && (
                                                        <Badge variant="secondary" className="text-[9px] font-bold uppercase tracking-widest px-1.5 py-0 bg-purple-50 text-purple-600 border-purple-200">
                                                            Auto Accepted
                                                        </Badge>
                                                    )}
                                                    <span className="text-xs font-bold text-slate-600 uppercase tracking-widest break-all">#{selectedOrder.id}</span>
                                                </div>
                                                {(selectedOrder.date || selectedOrder.time) && (
                                                    <p className="text-[11px] font-bold text-slate-500 mt-1.5 flex items-center gap-1.5">
                                                        <HiOutlineCalendarDays className="h-3.5 w-3.5" />
                                                        {selectedOrder.date}
                                                        {selectedOrder.time && (
                                                            <>
                                                                <span className="text-slate-300">•</span>
                                                                <HiOutlineClock className="h-3.5 w-3.5" />
                                                                {selectedOrder.time}
                                                            </>
                                                        )}
                                                    </p>
                                                )}
                                            </div>
                                        </div>
                                        <div className="flex gap-2 items-center">
                                            {isGstOnTop(selectedOrder) ? (
                                                <BillPrintButtons
                                                    orderId={selectedOrder.id || selectedOrder._id}
                                                    formats={['80mm', '58mm', 'a4']}
                                                    allowIssue
                                                    confirmIssue={false}
                                                    label={null}
                                                    buttonClassName="px-2 py-1 text-[11px]"
                                                />
                                            ) : (
                                            <button
                                                onClick={async () => {
                                                    try {
                                                        const pdf = await generateInvoicePdf(selectedOrder, settings, true, null, linkedBag, linkedBasket);
                                                        await printPdfDoc(pdf, `Invoice_${selectedOrder.id}.pdf`);
                                                    } catch {
                                                        showToast("Could not print the invoice", "error");
                                                    }
                                                }}
                                                className="p-2 hover:bg-brand-50 hover:text-brand-600 rounded-xl transition-colors text-slate-500 shadow-sm ring-1 ring-slate-200"
                                                title="Download Invoice"
                                            >
                                                <HiOutlinePrinter className="h-4 w-4 sm:h-5 sm:w-5" />
                                            </button>
                                            )}
                                            <button onClick={() => setIsDetailsModalOpen(false)} className="p-2 hover:bg-slate-100 rounded-full transition-colors text-slate-600">
                                                <HiOutlineXMark className="h-5 w-5" />
                                            </button>
                                        </div>
                                    </div>

                                    <div className="px-4 py-4 sm:px-6 sm:py-5 overflow-y-auto custom-scrollbar flex-1">

                                        {/* Product condition photos — mandatory before the order can be packed when enabled */}
                                        {orderImageUploadEnabled && ['pending', 'confirmed', 'packed'].includes(selectedOrder.status?.toLowerCase()) && (
                                            <div className="mb-4 sm:mb-6">
                                                <OrderConditionPhotos
                                                    key={selectedOrder.id || selectedOrder._id}
                                                    orderId={selectedOrder.id || selectedOrder._id}
                                                    stage="SELLER_DISPATCH"
                                                    title="Product condition photos"
                                                    hint="Take clear photos of the product(s) as they leave your store. Required before packing."
                                                    items={selectedOrder.items}
                                                    onStatusChange={setPackPhotosReady}
                                                />
                                            </div>
                                        )}

                                        {/* Bag & Basket Linking UI — conditionally displayed based on admin toggles */}
                                        {(paperBagFlowEnabled || basketFlowEnabled) && (
                                            <div className={cn(
                                                "gap-3 sm:gap-4 mb-4 sm:mb-6",
                                                paperBagFlowEnabled && basketFlowEnabled ? "grid grid-cols-2" : "grid grid-cols-1",
                                                orderImageUploadEnabled && !packPhotosReady && ['pending', 'confirmed'].includes(selectedOrder.status?.toLowerCase()) && "opacity-40 pointer-events-none"
                                            )}>
                                                {paperBagFlowEnabled && (
                                                    <div className="bg-slate-50 border border-slate-100 rounded-2xl p-3 sm:p-5">
                                                        <div className="flex items-center justify-between mb-3">
                                                            <h4 className="text-[10px] sm:text-xs font-black text-slate-900 uppercase tracking-widest flex items-center gap-1.5">
                                                                <HiOutlineArchiveBox className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-brand-500" />
                                                                Bag
                                                            </h4>
                                                            {bagLoading && <Loader2 className="h-3.5 w-3.5 text-brand-500 animate-spin" />}
                                                        </div>

                                                        {!bagLoading && (
                                                            linkedBag ? (
                                                                <div className="bg-white p-2 sm:p-4 rounded-xl sm:rounded-2xl border border-brand-100 shadow-sm flex flex-col gap-2 sm:gap-3">
                                                                    <div className="flex items-center justify-between gap-2">
                                                                        <p className="text-[9px] sm:text-[10px] font-bold text-slate-500 uppercase tracking-widest">Linked Bag</p>
                                                                        {['pending', 'confirmed', 'packed'].includes(selectedOrder.status.toLowerCase()) && (
                                                                            <Button size="sm" variant="outline" className="h-6 text-[9px] font-bold px-1.5 py-0" onClick={() => setIsManualSelectOpen(true)}>
                                                                                SWAP
                                                                            </Button>
                                                                        )}
                                                                    </div>
                                                                    <div className="flex flex-col sm:flex-row items-center gap-2">
                                                                        {linkedBagQrUrl && <img loading="lazy" src={linkedBagQrUrl} alt="Bag QR" className="h-10 w-10 sm:h-14 sm:w-14 rounded-lg border border-slate-100 p-0.5 bg-white shrink-0" />}
                                                                        <p className="text-[10px] sm:text-sm font-black text-brand-700 break-all leading-tight text-center sm:text-left">{linkedBag}</p>
                                                                    </div>
                                                                </div>
                                                            ) : (
                                                                <div className="flex flex-col gap-2">
                                                                    <Button className="w-full text-[10px] sm:text-xs font-bold py-2" onClick={() => setIsScannerOpen(true)}>
                                                                        <HiOutlineQrCode className="h-3.5 w-3.5 sm:h-4 sm:w-4 mr-1" />
                                                                        SCAN BAG
                                                                    </Button>
                                                                    <span className="flex items-center justify-center text-[10px] font-bold text-slate-400 uppercase">OR</span>
                                                                    <Button variant="outline" className="w-full text-[10px] sm:text-xs font-bold py-2" onClick={() => setIsManualSelectOpen(true)}>
                                                                        SELECT BAG
                                                                    </Button>
                                                                </div>
                                                            )
                                                        )}
                                                    </div>
                                                )}

                                                {basketFlowEnabled && (
                                                    <div className="bg-slate-50 border border-slate-100 rounded-2xl p-3 sm:p-5">
                                                        <div className="flex items-center justify-between mb-3">
                                                            <h4 className="text-[10px] sm:text-xs font-black text-slate-900 uppercase tracking-widest flex items-center gap-1.5">
                                                                <HiOutlineArchiveBox className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-emerald-500" />
                                                                Basket
                                                            </h4>
                                                            {basketLoading && <Loader2 className="h-3.5 w-3.5 text-emerald-500 animate-spin" />}
                                                        </div>

                                                        {!basketLoading && (
                                                            linkedBasket ? (
                                                                <div className="bg-white p-2 sm:p-4 rounded-xl sm:rounded-2xl border border-emerald-100 shadow-sm flex flex-col gap-2 sm:gap-3">
                                                                    <div className="flex items-center justify-between gap-2">
                                                                        <p className="text-[9px] sm:text-[10px] font-bold text-slate-500 uppercase tracking-widest">Linked Basket</p>
                                                                        {['pending', 'confirmed', 'packed'].includes(selectedOrder.status.toLowerCase()) && (
                                                                            <Button size="sm" variant="outline" className="h-6 text-[9px] font-bold px-1.5 py-0" onClick={() => setIsBasketManualSelectOpen(true)}>
                                                                                SWAP
                                                                            </Button>
                                                                        )}
                                                                    </div>
                                                                    <div className="flex flex-col sm:flex-row items-center gap-2">
                                                                        {linkedBasketQrUrl && <img loading="lazy" src={linkedBasketQrUrl} alt="Basket QR" className="h-10 w-10 sm:h-14 sm:w-14 rounded-lg border border-slate-100 p-0.5 bg-white shrink-0" />}
                                                                        <p className="text-[10px] sm:text-sm font-black text-emerald-700 break-all leading-tight text-center sm:text-left">{linkedBasket}</p>
                                                                    </div>
                                                                </div>
                                                            ) : (
                                                                <div className="flex flex-col gap-2">
                                                                    <Button className="w-full text-[10px] sm:text-xs font-bold py-2 bg-emerald-600 hover:bg-emerald-700 text-white border-transparent" onClick={() => setIsBasketScannerOpen(true)}>
                                                                        <HiOutlineQrCode className="h-3.5 w-3.5 sm:h-4 sm:w-4 mr-1" />
                                                                        SCAN BASKET
                                                                    </Button>
                                                                    <span className="flex items-center justify-center text-[10px] font-bold text-slate-400 uppercase">OR</span>
                                                                    <Button variant="outline" className="w-full text-[10px] sm:text-xs font-bold py-2" onClick={() => setIsBasketManualSelectOpen(true)}>
                                                                        SELECT BASKET
                                                                    </Button>
                                                                </div>
                                                            )
                                                        )}
                                                    </div>
                                                )}
                                            </div>
                                        )}

                                        {/* Preparation time — settable/editable while the order is accepted (e.g. popup skipped) */}
                                        {prepEnabled && selectedOrder?.workflowStatus === 'SELLER_ACCEPTED' && (
                                            <div className="mb-6 sm:mb-8 rounded-2xl border border-orange-100 bg-orange-50/50 p-4 flex items-center justify-between gap-3">
                                                <div className="flex items-center gap-3 min-w-0">
                                                    <div className="h-10 w-10 rounded-xl bg-orange-100 flex items-center justify-center shrink-0">
                                                        <HiOutlineClock className="h-5 w-5 text-orange-600" />
                                                    </div>
                                                    <div className="min-w-0">
                                                        <p className="text-[10px] font-black text-orange-600 uppercase tracking-widest">Preparation Time</p>
                                                        {(() => {
                                                            const mins = selectedOrder?.preparation?.estimatedMinutes;
                                                            const etaMs = selectedOrder?.preparation?.readyEta
                                                                ? new Date(selectedOrder.preparation.readyEta).getTime()
                                                                : null;
                                                            if (!mins) {
                                                                return <p className="text-sm font-black text-slate-900">Not set</p>;
                                                            }
                                                            if (!etaMs) {
                                                                return <p className="text-sm font-black text-slate-900">{mins} minutes</p>;
                                                            }
                                                            const remaining = Math.max(0, etaMs - prepNowTick);
                                                            const mm = Math.floor(remaining / 60000);
                                                            const ss = Math.floor((remaining % 60000) / 1000);
                                                            const isUp = remaining <= 0;
                                                            return (
                                                                <div className="flex items-baseline gap-2">
                                                                    <p className={cn(
                                                                        "text-xl font-black tabular-nums tracking-tight",
                                                                        isUp ? "text-rose-600" : "text-slate-900"
                                                                    )}>
                                                                        {isUp ? "Time's up" : `${mm}:${String(ss).padStart(2, '0')}`}
                                                                    </p>
                                                                    <span className="text-[11px] font-bold text-slate-400">of {mins} min</span>
                                                                </div>
                                                            );
                                                        })()}
                                                    </div>
                                                </div>
                                                <Button
                                                    variant="outline"
                                                    className="text-xs font-bold border-orange-200 text-orange-700 hover:bg-orange-100 shrink-0"
                                                    onClick={() => setPrepEditOrderId(selectedOrder.id || selectedOrder._id)}
                                                >
                                                    {selectedOrder?.preparation?.estimatedMinutes ? 'Edit' : 'Set Time'}
                                                </Button>
                                            </div>
                                        )}

                                        {/* Manual dispatch: all of basket/bag/photo flows are off, so the seller sends the order to riders explicitly */}
                                        {isManualDispatchMode && selectedOrder?.workflowStatus === 'SELLER_ACCEPTED' && (
                                            <div className="mb-6 sm:mb-8">
                                                <Button
                                                    className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-black py-4 shadow-xl shadow-emerald-500/20 text-sm tracking-widest"
                                                    disabled={isDispatching}
                                                    onClick={() => handleProceedToDelivery(selectedOrder.id || selectedOrder._id)}
                                                >
                                                    <HiOutlineCheck className="h-5 w-5 mr-2" />
                                                    {isDispatching ? 'SENDING...' : 'PROCEED - SEND TO DELIVERY'}
                                                </Button>
                                            </div>
                                        )}

                                        {/* Pack Order Action */}
                                        {!isManualDispatchMode && ((linkedBag || linkedBasket) || (!paperBagFlowEnabled && !basketFlowEnabled)) && ['pending', 'confirmed'].includes(selectedOrder?.status?.toLowerCase()) && (
                                            <div className="mb-6 sm:mb-8">
                                                <Button
                                                    className="w-full bg-brand-600 hover:bg-brand-700 text-white font-black py-4 shadow-xl shadow-brand-500/20 text-sm tracking-widest"
                                                    onClick={async () => {
                                                        try {
                                                            await sellerApi.updateOrderStatus(selectedOrder.id || selectedOrder._id, { status: 'packed' });
                                                            showToast('Order successfully marked as packed', 'success');
                                                            setSelectedOrder(prev => ({ ...prev, status: 'packed' }));
                                                            fetchOrders();
                                                            setIsDetailsModalOpen(false);
                                                        } catch (err) {
                                                            showToast(err.response?.data?.message || 'Failed to update order status', 'error');
                                                        }
                                                    }}
                                                >
                                                    <HiOutlineCheck className="h-5 w-5 mr-2" />
                                                    SAVE & MARK AS PACKED
                                                </Button>
                                            </div>
                                        )}

                                        {/* Order Details Grid — Address, Contact, Summary, Payment */}
                                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6 mb-4 sm:mb-6">
                                            <div className="space-y-3">
                                                <div>
                                                    <div className="flex items-center justify-between gap-2 mb-2">
                                                        <h4 className="text-xs font-black text-slate-600 uppercase tracking-widest flex items-center gap-2">
                                                            <HiOutlineMapPin className="h-3 w-3 text-primary" /> Delivery Address
                                                        </h4>
                                                        {selectedOrder.location &&
                                                            typeof selectedOrder.location.lat === "number" &&
                                                            typeof selectedOrder.location.lng === "number" && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => {
                                                                        const { lat, lng } = selectedOrder.location;
                                                                        window.open(
                                                                            `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`,
                                                                            "_blank",
                                                                        );
                                                                    }}
                                                                    className="text-[10px] font-bold text-primary hover:underline"
                                                                >
                                                                    View on map
                                                                </button>
                                                            )}
                                                    </div>
                                                    <p className="text-xs font-bold text-slate-800 leading-relaxed bg-slate-50 p-3 rounded-2xl border border-slate-100 shadow-sm">
                                                        {selectedOrder.address}
                                                    </p>
                                                </div>
                                                <div>
                                                    <h4 className="text-xs font-black text-slate-600 uppercase tracking-widest mb-2 flex items-center gap-2">
                                                        <HiOutlinePhone className="h-3 w-3 text-brand-500" /> Contact Info
                                                    </h4>
                                                    <div className="bg-slate-50 p-3 rounded-2xl border border-slate-100 shadow-sm">
                                                        <p className="text-xs font-bold text-slate-800">{selectedOrder.customer.name}</p>
                                                        <p className="text-xs font-semibold text-slate-600 mt-0.5">{selectedOrder.customer.phone}</p>
                                                    </div>
                                                </div>
                                            </div>
                                            <div className="space-y-3">
                                                <div className="bg-primary/5 p-3 sm:p-4 rounded-3xl border border-primary/10">
                                                    <h4 className="text-xs font-black text-primary uppercase tracking-widest mb-3">Settlement & Bill</h4>
                                                    <div className="space-y-2">
                                                        <div className="flex justify-between text-xs">
                                                            <span className="font-bold text-slate-600">Items Subtotal</span>
                                                            <span className="font-black text-slate-900">₹{selectedOrder.bill?.itemTotal ? Number(selectedOrder.bill.itemTotal).toFixed(2) : (selectedOrder.total - 10).toFixed(2)}</span>
                                                        </div>
                                                        {Number(selectedOrder.bill?.sellerDiscount || 0) > 0 && (
                                                            <div className="flex justify-between text-xs text-rose-600">
                                                                <span className="font-bold">Store Offer (Funded by you)</span>
                                                                <span className="font-black">-₹{Number(selectedOrder.bill.sellerDiscount).toFixed(2)}</span>
                                                            </div>
                                                        )}
                                                        {Number(selectedOrder.bill?.commission || 0) > 0 && (
                                                            <div className="flex justify-between text-xs text-slate-500">
                                                                <span className="font-bold">Platform Commission</span>
                                                                <span className="font-black">-₹{Number(selectedOrder.bill.commission).toFixed(2)}</span>
                                                            </div>
                                                        )}
                                                        {Number(selectedOrder.bill?.commissionGst || 0) > 0 && (
                                                            <div className="flex justify-between text-xs text-slate-500">
                                                                <span className="font-bold">GST on Commission (18%)</span>
                                                                <span className="font-black">-₹{Number(selectedOrder.bill.commissionGst).toFixed(2)}</span>
                                                            </div>
                                                        )}
                                                        {Number(selectedOrder.bill?.tcs || 0) > 0 && (
                                                            <div className="flex justify-between text-xs text-slate-500">
                                                                <span className="font-bold">GST TCS ({selectedOrder.bill.tcsRate}%)</span>
                                                                <span className="font-black">-₹{Number(selectedOrder.bill.tcs).toFixed(2)}</span>
                                                            </div>
                                                        )}
                                                        <div className="h-px bg-primary/10 my-2" />
                                                        <div className="flex justify-between text-sm">
                                                            <span className="font-black text-slate-900">Your Settlement Payout</span>
                                                            <span className="font-black text-emerald-600 text-base">₹{Number(selectedOrder.sellerPayout || selectedOrder.bill?.sellerPayout || selectedOrder.total).toFixed(2)}</span>
                                                        </div>
                                                        <div className="flex justify-between text-[11px] text-slate-400 pt-1 border-t border-slate-100/80">
                                                            <span>Customer Paid:</span>
                                                            <span className="font-medium">₹{Number(selectedOrder.bill?.grandTotal || selectedOrder.total).toFixed(2)}</span>
                                                        </div>
                                                    </div>
                                                </div>
                                                <div className="bg-slate-900 p-3 sm:p-4 rounded-3xl text-white shadow-xl shadow-slate-900/10">
                                                    <h4 className="text-xs font-black text-slate-400 uppercase tracking-widest mb-2">Payment Status</h4>
                                                    <div className="flex items-center gap-2">
                                                        <HiOutlineBanknotes className="h-5 w-5 text-brand-400" />
                                                        <span className="text-xs font-bold tracking-tight">{selectedOrder.payment}</span>
                                                    </div>
                                                </div>
                                            </div>
                                        </div>

                                        <h4 className="text-xs font-black text-slate-600 uppercase tracking-widest mb-3 sm:mb-4">Items Ordered ({selectedOrder.items.length})</h4>
                                        <div className="space-y-3 max-h-52 sm:max-h-64 overflow-y-auto pr-1">
                                            {selectedOrder.items.map((item, idx) => (
                                                <div key={idx} className="flex items-center justify-between p-3 bg-white ring-1 ring-slate-100 rounded-2xl group hover:shadow-md transition-all">
                                                    <div className="flex items-center gap-4">
                                                        <div className="h-12 w-12 rounded-xl overflow-hidden bg-slate-50 ring-1 ring-slate-200">
                                                            <img loading="lazy" src={item.image} alt={item.name} className="h-full w-full object-cover group-hover:scale-110 transition-transform duration-500" />
                                                        </div>
                                                        <div>
                                                            <p className="text-xs font-bold text-slate-900">{item.name}</p>
                                                            {(item.variantName || item.variantSlot) && (<span className="inline-block bg-green-50 text-green-700 text-[10px] font-black uppercase px-2 py-0.5 rounded-md mt-0.5 border border-green-100">{item.variantName || item.variantSlot}</span>)}
                                                            <p className="text-xs font-semibold text-slate-600 mt-0.5">₹{item.price.toFixed(2)} × {item.qty}</p>
                                                        </div>
                                                    </div>
                                                    <div className="text-right">
                                                        <p className="text-xs font-black text-slate-900">₹{(item.price * item.qty).toFixed(2)}</p>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    </div>

                                    {/* Modal Footer */}
                                    <div className="px-4 py-3 pb-8 sm:px-6 sm:py-4 border-t border-slate-100 bg-slate-50 flex flex-col sm:flex-row gap-3 sm:gap-0 sm:items-center justify-end">
                                        <div className="flex gap-2 items-center">
                                            <button onClick={() => setIsDetailsModalOpen(false)} className="px-6 py-2.5 rounded-xl text-sm font-bold text-slate-600 hover:bg-slate-100 transition-all">CLOSE</button>
                                            <div className="relative inline-block w-40">
                                                <StatusDropdown
                                                    value={selectedOrder.status}
                                                    onChange={(val) => handleStatusUpdate(selectedOrder.id, val)}
                                                    variant="modal"
                                                />
                                            </div>
                                        </div>
                                    </div>
                                </motion.div>
                            </div>
                        )}
                    </AnimatePresence>
                </>
            )}

            <OrderBagScannerModal
                isOpen={isScannerOpen}
                onClose={() => setIsScannerOpen(false)}
                onScanSuccess={handleLinkBag}
            />
            <BagManualSelectModal
                isOpen={isManualSelectOpen}
                onClose={() => setIsManualSelectOpen(false)}
                onSelect={handleLinkBag}
                currentBagId={linkedBag}
            />
            <OrderBasketScannerModal
                isOpen={isBasketScannerOpen}
                onClose={() => setIsBasketScannerOpen(false)}
                onScanSuccess={handleLinkBasket}
            />
            <BasketManualSelectModal
                isOpen={isBasketManualSelectOpen}
                onClose={() => setIsBasketManualSelectOpen(false)}
                onSelect={handleLinkBasket}
                currentBasketId={linkedBasket}
            />

            <AnimatePresence>
                {isPackSelectionModalOpen && (
                    <div className="fixed inset-0 z-[1100] flex items-center justify-center p-4" data-lenis-prevent="true">
                        <motion.div
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm"
                            onClick={() => setIsPackSelectionModalOpen(false)}
                        />
                        <motion.div
                            initial={{ opacity: 0, scale: 0.95, y: 10 }}
                            animate={{ opacity: 1, scale: 1, y: 0 }}
                            exit={{ opacity: 0, scale: 0.95, y: 10 }}
                            className="w-full max-w-sm relative z-10 bg-white rounded-2xl shadow-2xl overflow-hidden p-6"
                        >
                            <div className="flex justify-between items-center mb-4">
                                <h3 className="text-lg font-black text-slate-900 pr-6 break-words leading-tight">
                                    Pack Order <br />
                                    <span className="text-primary text-base break-all mt-1 block">#{selectedOrder?.id}</span>
                                </h3>
                                <button onClick={() => setIsPackSelectionModalOpen(false)} className="p-1 hover:bg-slate-100 rounded-lg">
                                    <HiOutlineXMark className="h-5 w-5 text-slate-600" />
                                </button>
                            </div>
                            <p className="text-sm text-slate-600 mb-6 font-medium">Please assign a {paperBagFlowEnabled && basketFlowEnabled ? "bag or basket" : paperBagFlowEnabled ? "bag" : "basket"} to mark this order as packed.</p>
                            <div className="flex flex-col gap-3">
                                {paperBagFlowEnabled && (
                                    <>
                                        <Button onClick={() => { setIsPackSelectionModalOpen(false); setIsScannerOpen(true); }} className="w-full bg-primary hover:bg-primary/90 text-primary-foreground font-bold py-3 border-transparent shadow-sm">
                                            <HiOutlineQrCode className="h-4 w-4 mr-2" />
                                            SCAN BAG QR
                                        </Button>
                                        <Button onClick={() => { setIsPackSelectionModalOpen(false); setIsManualSelectOpen(true); }} variant="outline" className="w-full font-bold py-3">
                                            SELECT BAG MANUALLY
                                        </Button>
                                    </>
                                )}

                                {paperBagFlowEnabled && basketFlowEnabled && (
                                    <div className="flex items-center gap-2 my-2">
                                        <div className="flex-1 h-px bg-slate-100"></div>
                                        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">OR</span>
                                        <div className="flex-1 h-px bg-slate-100"></div>
                                    </div>
                                )}

                                {basketFlowEnabled && (
                                    <>
                                        <Button onClick={() => { setIsPackSelectionModalOpen(false); setIsBasketScannerOpen(true); }} className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-3 border-transparent">
                                            <HiOutlineQrCode className="h-4 w-4 mr-2" />
                                            SCAN BASKET QR
                                        </Button>
                                        <Button onClick={() => { setIsPackSelectionModalOpen(false); setIsBasketManualSelectOpen(true); }} variant="outline" className="w-full font-bold py-3">
                                            SELECT BASKET MANUALLY
                                        </Button>
                                    </>
                                )}
                            </div>
                        </motion.div>
                    </div>
                )}
            </AnimatePresence>
            <PrinterSettingsModal
                open={isPrinterSettingsOpen}
                onClose={() => setIsPrinterSettingsOpen(false)}
                onSave={setPrinterSettings}
            />
        </div>
    );
};

export default Orders;


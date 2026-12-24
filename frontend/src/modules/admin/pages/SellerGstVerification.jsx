import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Search, ShieldCheck, RefreshCw, X } from 'lucide-react';
import Card from '@shared/components/ui/Card';
import Pagination from '@shared/components/ui/Pagination';
import { useToast } from '@shared/components/ui/Toast';
import { cn } from '@/lib/utils';
import { adminApi } from '../services/adminApi';
import SellerGstPanel, {
    VerificationBadge,
    VERIFICATION_LABEL,
    GST_STATUS_LABEL,
    BUSINESS_TYPE_LABEL,
} from '../components/SellerGstPanel';

/**
 * Seller GST Verification - every seller's declared GST position and its review state.
 * Registered sellers are billed as unregistered until an admin verifies their GSTIN here.
 */

const TABS = ['PENDING', 'VERIFIED', 'REJECTED', 'NOT_APPLICABLE'];

const SellerGstVerification = () => {
    const { showToast } = useToast();
    const [tab, setTab] = useState('PENDING');
    const [search, setSearch] = useState('');
    const [businessType, setBusinessType] = useState('');
    const [gstStatus, setGstStatus] = useState('');
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(25);
    const [data, setData] = useState({ items: [], total: 0, totalPages: 1, counts: {} });
    const [loading, setLoading] = useState(true);
    const [selected, setSelected] = useState(null);
    const seq = useRef(0);

    const load = useCallback(async () => {
        const mine = ++seq.current;
        setLoading(true);
        try {
            const res = await adminApi.getSellerGstReview({
                verificationStatus: tab,
                ...(search.trim() && { search: search.trim() }),
                ...(businessType && { businessType }),
                ...(gstStatus && { gstStatus }),
                page,
                limit: pageSize,
            });
            if (mine !== seq.current) return;
            const result = res?.data?.result || {};
            setData({
                items: Array.isArray(result.items) ? result.items : [],
                total: Number(result.total) || 0,
                totalPages: Number(result.totalPages) || 1,
                counts: result.counts || {},
            });
        } catch (err) {
            if (mine !== seq.current) return;
            showToast(err?.response?.data?.message || 'Failed to load sellers', 'error');
        } finally {
            if (mine === seq.current) setLoading(false);
        }
    }, [tab, search, businessType, gstStatus, page, pageSize, showToast]);

    useEffect(() => {
        const t = setTimeout(load, 350);
        return () => clearTimeout(t);
    }, [load]);

    useEffect(() => {
        setPage(1);
    }, [tab, search, businessType, gstStatus, pageSize]);

    return (
        <div className="ds-section-spacing pb-12">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 px-1">
                <div>
                    <h1 className="ds-h1 flex items-center gap-3">
                        Seller GST Verification
                        <span className="p-2 bg-emerald-100 rounded-xl"><ShieldCheck className="h-5 w-5 text-emerald-700" /></span>
                    </h1>
                    <p className="ds-description mt-1">
                        A seller is billed as registered only after their GSTIN is verified here. Changes apply to new
                        orders; placed orders keep their GST treatment.
                    </p>
                </div>
                <button
                    onClick={load}
                    className="flex items-center gap-2 self-start px-4 py-2.5 bg-white ring-1 ring-slate-200 text-slate-700 rounded-xl text-xs font-bold hover:bg-slate-50"
                >
                    <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} /> Refresh
                </button>
            </div>

            <Card className="border-none shadow-2xl ring-1 ring-slate-100/50 bg-white rounded-xl overflow-hidden">
                <div className="flex flex-wrap gap-1 border-b border-slate-100 px-4 pt-3">
                    {TABS.map((t) => (
                        <button
                            key={t}
                            onClick={() => setTab(t)}
                            className={cn(
                                '-mb-px border-b-2 px-3 py-2 text-xs font-bold',
                                tab === t ? 'border-emerald-600 text-emerald-700' : 'border-transparent text-slate-500 hover:text-slate-700',
                            )}
                        >
                            {VERIFICATION_LABEL[t]}
                            <span className="ml-1.5 rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                                {data.counts?.[t] ?? 0}
                            </span>
                        </button>
                    ))}
                </div>

                <div className="p-4 border-b border-slate-50 flex flex-wrap items-center gap-2">
                    <div className="relative min-w-[16rem] flex-1 max-w-xl">
                        <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-300" />
                        <input
                            type="text"
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            placeholder="Search shop, owner, seller ID, GSTIN or phone…"
                            className="w-full pl-11 pr-4 py-3 bg-slate-50 border-none rounded-2xl text-xs font-semibold outline-none focus:ring-2 focus:ring-emerald-500/20"
                        />
                    </div>
                    <select value={gstStatus} onChange={(e) => setGstStatus(e.target.value)} className="rounded-xl bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 outline-none">
                        <option value="">Any GST status</option>
                        <option value="REGISTERED">Registered</option>
                        <option value="COMPOSITION">Composition</option>
                        <option value="UNREGISTERED">Unregistered</option>
                    </select>
                    <select value={businessType} onChange={(e) => setBusinessType(e.target.value)} className="rounded-xl bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 outline-none">
                        <option value="">All businesses</option>
                        <option value="RESTAURANT">Restaurants</option>
                        <option value="GOODS">Goods</option>
                    </select>
                </div>

                <div className="overflow-x-auto">
                    <table className="w-full text-left">
                        <thead>
                            <tr className="bg-slate-50/50 text-[10px] font-bold uppercase tracking-wide text-slate-400">
                                <th className="px-4 py-3">Seller</th>
                                <th className="px-4 py-3">Business</th>
                                <th className="px-4 py-3">Declared</th>
                                <th className="px-4 py-3">GSTIN</th>
                                <th className="px-4 py-3">Billed as</th>
                                <th className="px-4 py-3">Verification</th>
                                <th className="px-4 py-3" />
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-50">
                            {loading && data.items.length === 0 ? (
                                <tr><td colSpan={7} className="px-4 py-10 text-center text-xs font-semibold text-slate-400">Loading…</td></tr>
                            ) : data.items.length === 0 ? (
                                <tr><td colSpan={7} className="px-4 py-10 text-center text-xs font-semibold text-slate-400">No sellers here.</td></tr>
                            ) : (
                                data.items.map((s) => (
                                    <tr key={s.id} className="text-xs hover:bg-slate-50/60">
                                        <td className="px-4 py-3">
                                            <p className="font-bold text-slate-800">{s.shopName || '—'}</p>
                                            <p className="text-[11px] text-slate-400">{s.ownerName} · {s.sellerId || s.id.slice(-6)}</p>
                                        </td>
                                        <td className="px-4 py-3 font-semibold text-slate-600">{BUSINESS_TYPE_LABEL[s.businessType] || s.businessType}</td>
                                        <td className="px-4 py-3 font-semibold text-slate-600">{GST_STATUS_LABEL[s.gstStatus] || s.gstStatus}</td>
                                        <td className="px-4 py-3 font-mono text-[11px] text-slate-700">{s.gstin || '—'}</td>
                                        <td className="px-4 py-3 font-semibold text-slate-600">{GST_STATUS_LABEL[s.effectiveGstStatus] || s.effectiveGstStatus}</td>
                                        <td className="px-4 py-3"><VerificationBadge status={s.verification?.status} /></td>
                                        <td className="px-4 py-3 text-right">
                                            <button
                                                onClick={() => setSelected(s)}
                                                className="rounded-lg bg-slate-800 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-slate-900"
                                            >
                                                {s.verification?.status === 'PENDING' ? 'Review' : 'Open'}
                                            </button>
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>

                <Pagination
                    page={page}
                    totalPages={data.totalPages}
                    total={data.total}
                    pageSize={pageSize}
                    onPageChange={setPage}
                    onPageSizeChange={setPageSize}
                    loading={loading}
                />
            </Card>

            {selected && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onClick={() => setSelected(null)}>
                    <div
                        className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="mb-4 flex items-start justify-between gap-3">
                            <div>
                                <h2 className="text-base font-bold text-slate-800">{selected.shopName}</h2>
                                <p className="text-[11px] text-slate-400">
                                    {selected.ownerName} · {selected.phone} · {selected.state || 'State not set'}
                                </p>
                            </div>
                            <button onClick={() => setSelected(null)} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100">
                                <X className="h-4 w-4" />
                            </button>
                        </div>
                        <SellerGstPanel sellerId={selected.id} onUpdated={load} />
                    </div>
                </div>
            )}
        </div>
    );
};

export default SellerGstVerification;

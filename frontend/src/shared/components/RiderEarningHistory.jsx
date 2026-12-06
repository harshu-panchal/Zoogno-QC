import React, { useCallback, useEffect, useState } from "react";

const formatDate = (value) => {
    if (!value) return "—";
    return new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
};

const formatAmount = (value) =>
    `${value < 0 ? "-" : "+"}₹${Math.abs(Number(value || 0)).toLocaleString("en-IN")}`;

/**
 * Every credit in a delivery partner's settlement wallet. Used by the rider's own wallet and
 * the admin's partner detail; `fetchHistory` is the matching API call.
 */
const RiderEarningHistory = ({ fetchHistory, refreshKey = 0 }) => {
    const [items, setItems] = useState([]);
    const [page, setPage] = useState(1);
    const [totalPages, setTotalPages] = useState(1);
    const [loading, setLoading] = useState(true);
    const [failed, setFailed] = useState(false);

    const load = useCallback(async (pageNum) => {
        try {
            setLoading(true);
            setFailed(false);
            const res = await fetchHistory({ page: pageNum, limit: 10 });
            const payload = res.data.result || {};
            setItems(Array.isArray(payload.items) ? payload.items : []);
            setTotalPages(payload.totalPages || 1);
            setPage(payload.page || pageNum);
        } catch (error) {
            console.error("Failed to fetch earning history:", error);
            setFailed(true);
        } finally {
            setLoading(false);
        }
    }, [fetchHistory]);

    useEffect(() => {
        load(1);
    }, [load, refreshKey]);

    return (
        <div className="space-y-3">
            <h3 className="font-bold text-gray-800 uppercase tracking-widest text-[10px] px-1">Earning History</h3>
            <div className="bg-white rounded-2xl border border-gray-100 divide-y divide-gray-50">
                {loading ? (
                    <p className="p-6 text-center text-xs text-gray-400 font-medium">Loading...</p>
                ) : failed ? (
                    <p className="p-6 text-center text-xs text-rose-500 font-medium">
                        Could not load earnings.{" "}
                        <button type="button" onClick={() => load(page)} className="underline font-bold">Retry</button>
                    </p>
                ) : items.length === 0 ? (
                    <p className="p-6 text-center text-xs text-gray-400 font-medium">No earnings yet.</p>
                ) : (
                    items.map((item) => (
                        <div key={item.id} className="flex items-center justify-between gap-3 px-4 py-3">
                            <div className="min-w-0">
                                <p className="text-xs font-bold text-gray-900">{item.type}</p>
                                <p className="text-[10px] font-medium text-gray-400 mt-0.5 break-all">
                                    {formatDate(item.date)} • {item.reference}
                                </p>
                            </div>
                            <p className={`text-xs font-black shrink-0 ${item.amount < 0 ? "text-rose-600" : "text-emerald-600"}`}>
                                {formatAmount(item.amount)}
                            </p>
                        </div>
                    ))
                )}
            </div>
            {totalPages > 1 && (
                <div className="flex items-center justify-center gap-3">
                    <button
                        type="button"
                        disabled={page <= 1 || loading}
                        onClick={() => load(page - 1)}
                        className="px-4 py-2 rounded-xl text-[10px] font-bold uppercase bg-white border border-gray-100 disabled:opacity-40"
                    >
                        Prev
                    </button>
                    <span className="text-[10px] font-bold text-gray-500 uppercase">Page {page} of {totalPages}</span>
                    <button
                        type="button"
                        disabled={page >= totalPages || loading}
                        onClick={() => load(page + 1)}
                        className="px-4 py-2 rounded-xl text-[10px] font-bold uppercase bg-white border border-gray-100 disabled:opacity-40"
                    >
                        Next
                    </button>
                </div>
            )}
        </div>
    );
};

export default RiderEarningHistory;

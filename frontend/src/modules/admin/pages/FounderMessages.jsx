import React, { useEffect, useRef, useState } from 'react';
import Card from '@shared/components/ui/Card';
import Badge from '@shared/components/ui/Badge';
import Pagination from '@shared/components/ui/Pagination';
import { useToast } from '@shared/components/ui/Toast';
import { adminSupportApi } from '../services/api/supportApi';
import {
    Mail,
    Search,
    Send,
    Loader2,
    User,
    Phone,
    CheckCircle2,
    Clock,
    MessageSquareReply,
} from 'lucide-react';

const STATUS_TABS = [
    { key: 'all', label: 'All' },
    { key: 'unread', label: 'Unread' },
    { key: 'read', label: 'Read' },
    { key: 'replied', label: 'Replied' },
];

const FounderMessages = () => {
    const { showToast } = useToast();
    const [messages, setMessages] = useState([]);
    const [selected, setSelected] = useState(null);
    const [statusFilter, setStatusFilter] = useState('all');
    const [searchTerm, setSearchTerm] = useState('');
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(20);
    const [total, setTotal] = useState(0);
    const [counts, setCounts] = useState({ unread: 0, replied: 0 });
    const [loading, setLoading] = useState(true);

    const [replyText, setReplyText] = useState('');
    const [isReplying, setIsReplying] = useState(false);

    const fetchSeq = useRef(0);

    const fetchMessages = async (requestedPage = 1) => {
        const mine = ++fetchSeq.current;
        try {
            setLoading(true);
            const params = {
                page: requestedPage,
                limit: pageSize,
                status: statusFilter,
            };
            if (searchTerm.trim()) {
                params.search = searchTerm.trim();
            }

            const res = await adminSupportApi.getFounderMessages(params);
            if (mine !== fetchSeq.current) return;

            const payload = res?.data?.result || {};
            const items = Array.isArray(payload.items) ? payload.items : [];
            setMessages(items);
            setTotal(typeof payload.total === 'number' ? payload.total : items.length);
            setPage(typeof payload.page === 'number' ? payload.page : requestedPage);
            setCounts(payload.counts || { unread: 0, replied: 0 });

            setSelected((prev) => {
                if (!prev) return items[0] || null;
                const updated = items.find((item) => item._id === prev._id);
                return updated || items[0] || null;
            });
        } catch (error) {
            if (mine !== fetchSeq.current) return;
            console.error('Fetch Founder Messages Error:', error);
            showToast('Failed to load founder letters', 'error');
        } finally {
            if (mine === fetchSeq.current) setLoading(false);
        }
    };

    useEffect(() => {
        const timer = setTimeout(() => {
            fetchMessages(1);
        }, 300);
        return () => clearTimeout(timer);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [statusFilter, searchTerm, pageSize]);

    const handleSelectMessage = async (item) => {
        setSelected(item);
        setReplyText('');

        if (item.status === 'unread') {
            try {
                const res = await adminSupportApi.markFounderMessageRead(item._id);
                const updated = res?.data?.result;
                if (updated) {
                    setMessages((prev) =>
                        prev.map((m) => (m._id === updated._id ? updated : m))
                    );
                    setSelected(updated);
                    setCounts((prev) => ({
                        ...prev,
                        unread: Math.max(0, (prev.unread || 0) - 1),
                    }));
                }
            } catch {
                // Non-blocking
            }
        }
    };

    const handleSendReply = async (e) => {
        e.preventDefault();
        if (!selected || !replyText.trim() || isReplying) return;

        try {
            setIsReplying(true);
            const res = await adminSupportApi.replyFounderMessage(
                selected._id,
                replyText.trim()
            );
            const updated = res?.data?.result;
            if (updated) {
                setMessages((prev) =>
                    prev.map((m) => (m._id === updated._id ? updated : m))
                );
                setSelected(updated);
                setCounts((prev) => ({
                    ...prev,
                    replied: (prev.replied || 0) + 1,
                }));
            }
            setReplyText('');
            showToast('Reply sent to customer', 'success');
        } catch (error) {
            const msg = error?.response?.data?.message || 'Failed to send reply';
            showToast(msg, 'error');
        } finally {
            setIsReplying(false);
        }
    };

    const formatDateTime = (value) => {
        if (!value) return '';
        try {
            return new Date(value).toLocaleString('en-IN', {
                day: 'numeric',
                month: 'short',
                year: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
            });
        } catch {
            return '';
        }
    };

    const renderStatusBadge = (status) => {
        if (status === 'replied') {
            return <Badge variant="success">Replied</Badge>;
        }
        if (status === 'read') {
            return <Badge variant="warning">Read</Badge>;
        }
        return <Badge variant="info">Unread</Badge>;
    };

    return (
        <div className="space-y-6">
            {/* Header */}
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                    <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2.5">
                        <span className="h-9 w-9 rounded-xl bg-emerald-900/10 text-emerald-800 flex items-center justify-center">
                            <Mail size={20} />
                        </span>
                        Founder Letters
                    </h1>
                    <p className="text-sm text-slate-500 mt-1">
                        Read customer thoughts from &ldquo;Write to the founder&rdquo; and send a personal reply.
                    </p>
                </div>

                <div className="flex items-center gap-2">
                    <div className="px-3 py-1.5 rounded-lg bg-sky-50 border border-sky-200 text-sky-800 text-xs font-semibold">
                        Unread: {counts.unread || 0}
                    </div>
                    <div className="px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">
                        Replied: {counts.replied || 0}
                    </div>
                </div>
            </div>

            {/* Filters */}
            <Card className="p-4">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div className="flex items-center gap-1.5 flex-wrap">
                        {STATUS_TABS.map((tab) => (
                            <button
                                key={tab.key}
                                onClick={() => setStatusFilter(tab.key)}
                                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                                    statusFilter === tab.key
                                        ? 'bg-slate-900 text-white'
                                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                                }`}
                            >
                                {tab.label}
                            </button>
                        ))}
                    </div>

                    <div className="relative w-full md:w-72">
                        <Search
                            size={16}
                            className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                        />
                        <input
                            type="text"
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                            placeholder="Search by customer or thought..."
                            className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 focus:outline-none focus:border-slate-400"
                        />
                    </div>
                </div>
            </Card>

            {/* Master-Detail Layout */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                {/* Left List */}
                <Card className="lg:col-span-5 overflow-hidden flex flex-col">
                    <div className="px-4 py-3 border-b border-slate-100 bg-slate-50/70 flex items-center justify-between">
                        <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                            Letters ({total})
                        </span>
                    </div>

                    {loading ? (
                        <div className="py-16 flex justify-center">
                            <Loader2 size={24} className="animate-spin text-slate-400" />
                        </div>
                    ) : messages.length === 0 ? (
                        <div className="py-16 text-center px-6">
                            <Mail size={32} className="mx-auto text-slate-300 mb-2" />
                            <p className="text-sm font-medium text-slate-600">No founder letters found</p>
                            <p className="text-xs text-slate-400 mt-1">
                                Customer submissions from Profile &rarr; Write to the founder will appear here.
                            </p>
                        </div>
                    ) : (
                        <div className="divide-y divide-slate-100 max-h-[540px] overflow-y-auto">
                            {messages.map((item) => {
                                const isActive = selected?._id === item._id;
                                const customerName = item.customerId?.name || 'Customer';
                                return (
                                    <button
                                        key={item._id}
                                        onClick={() => handleSelectMessage(item)}
                                        className={`w-full text-left p-4 transition-colors hover:bg-slate-50 ${
                                            isActive ? 'bg-emerald-50/60 border-l-4 border-l-emerald-700' : ''
                                        }`}
                                    >
                                        <div className="flex items-center justify-between gap-2 mb-1">
                                            <span className="text-sm font-semibold text-slate-900 truncate">
                                                {customerName}
                                            </span>
                                            {renderStatusBadge(item.status)}
                                        </div>
                                        <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">
                                            {item.message}
                                        </p>
                                        <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400">
                                            <span>{item.customerId?.phone || 'No phone'}</span>
                                            <span>{formatDateTime(item.createdAt)}</span>
                                        </div>
                                    </button>
                                );
                            })}
                        </div>
                    )}

                    {total > pageSize && (
                        <div className="p-3 border-t border-slate-100">
                            <Pagination
                                currentPage={page}
                                totalItems={total}
                                pageSize={pageSize}
                                onPageChange={(p) => fetchMessages(p)}
                                onPageSizeChange={(size) => setPageSize(size)}
                            />
                        </div>
                    )}
                </Card>

                {/* Right Detail & Reply Pane */}
                <Card className="lg:col-span-7 p-6 flex flex-col justify-between min-h-[420px]">
                    {!selected ? (
                        <div className="my-auto text-center text-slate-400 py-12">
                            <Mail size={36} className="mx-auto mb-2 opacity-40" />
                            <p className="text-sm">Select a letter to read and reply</p>
                        </div>
                    ) : (
                        <div className="space-y-6">
                            {/* Customer Info */}
                            <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-100">
                                <div className="flex items-center gap-3">
                                    <div className="h-11 w-11 rounded-full bg-emerald-900/10 text-emerald-800 flex items-center justify-center">
                                        <User size={20} />
                                    </div>
                                    <div>
                                        <h2 className="text-base font-bold text-slate-900">
                                            {selected.customerId?.name || 'Customer'}
                                        </h2>
                                        <div className="flex items-center gap-3 text-xs text-slate-500 mt-0.5">
                                            {selected.customerId?.phone && (
                                                <span className="inline-flex items-center gap-1">
                                                    <Phone size={12} />
                                                    {selected.customerId.phone}
                                                </span>
                                            )}
                                            <span className="inline-flex items-center gap-1">
                                                <Clock size={12} />
                                                {formatDateTime(selected.createdAt)}
                                            </span>
                                        </div>
                                    </div>
                                </div>
                                {renderStatusBadge(selected.status)}
                            </div>

                            {/* Customer's Letter */}
                            <div className="rounded-2xl bg-[#FDF8EE] border border-[#E8DEC8] p-5">
                                <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-900/70 mb-2">
                                    Customer&apos;s Thought
                                </p>
                                <p className="text-sm text-slate-800 whitespace-pre-wrap leading-relaxed">
                                    {selected.message}
                                </p>
                            </div>

                            {/* Reply Section */}
                            {selected.status === 'replied' && selected.adminReply ? (
                                <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-5 space-y-2">
                                    <div className="flex items-center justify-between">
                                        <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-900">
                                            <CheckCircle2 size={15} />
                                            Founder Reply Sent
                                        </span>
                                        <span className="text-[11px] text-emerald-700">
                                            {formatDateTime(selected.repliedAt)}
                                        </span>
                                    </div>
                                    <p className="text-sm text-slate-800 whitespace-pre-wrap leading-relaxed">
                                        {selected.adminReply}
                                    </p>
                                </div>
                            ) : (
                                <form onSubmit={handleSendReply} className="space-y-3">
                                    <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                                        <MessageSquareReply size={14} />
                                        Write Founder Reply
                                    </label>
                                    <textarea
                                        value={replyText}
                                        onChange={(e) => setReplyText(e.target.value.slice(0, 2000))}
                                        rows={5}
                                        maxLength={2000}
                                        placeholder="Write a thoughtful reply to this customer..."
                                        className="w-full rounded-xl border border-slate-200 p-3.5 text-sm text-slate-800 focus:outline-none focus:border-emerald-700 resize-none"
                                    />
                                    <div className="flex items-center justify-between">
                                        <span className="text-xs text-slate-400">
                                            {replyText.length}/2000
                                        </span>
                                        <button
                                            type="submit"
                                            disabled={!replyText.trim() || isReplying}
                                            className="px-5 py-2.5 rounded-xl bg-emerald-900 hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-400 text-white text-sm font-semibold flex items-center gap-2 transition-colors"
                                        >
                                            {isReplying ? (
                                                <>
                                                    <Loader2 size={16} className="animate-spin" />
                                                    <span>Sending...</span>
                                                </>
                                            ) : (
                                                <>
                                                    <Send size={15} />
                                                    <span>Send Reply</span>
                                                </>
                                            )}
                                        </button>
                                    </div>
                                </form>
                            )}
                        </div>
                    )}
                </Card>
            </div>
        </div>
    );
};

export default FounderMessages;

import React, { useCallback, useEffect, useState } from 'react';
import { ShieldCheck, ShieldX, Clock, FileText, Save, History } from 'lucide-react';
import { useToast } from '@shared/components/ui/Toast';
import { cn } from '@/lib/utils';
import { adminApi } from '../services/adminApi';

/**
 * Seller GST verification panel: shows a seller's declared GST position, lets an admin correct
 * the details and verify or reject the GSTIN, and lists the change history.
 *
 * Only a VERIFIED registration is used for tax. Until then the seller is billed as unregistered.
 * Changes apply to orders placed afterwards; orders already placed keep their GST treatment.
 */

export const VERIFICATION_STYLE = {
    VERIFIED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    PENDING: 'bg-amber-50 text-amber-700 border-amber-200',
    REJECTED: 'bg-rose-50 text-rose-700 border-rose-200',
    NOT_APPLICABLE: 'bg-slate-50 text-slate-500 border-slate-200',
};

export const VERIFICATION_LABEL = {
    VERIFIED: 'Verified',
    PENDING: 'Pending review',
    REJECTED: 'Rejected',
    NOT_APPLICABLE: 'No GSTIN',
};

export const GST_STATUS_LABEL = {
    REGISTERED: 'Registered',
    COMPOSITION: 'Composition',
    UNREGISTERED: 'Unregistered',
};

export const BUSINESS_TYPE_LABEL = { RESTAURANT: 'Restaurant', GOODS: 'Goods' };

const ACTION_LABEL = {
    SIGNUP: 'Signed up',
    SELLER_UPDATE: 'Seller changed details',
    ADMIN_UPDATE: 'Admin update',
    MIGRATION: 'Data migration',
};

const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export const VerificationBadge = ({ status }) => (
    <span
        className={cn(
            'inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide',
            VERIFICATION_STYLE[status] || VERIFICATION_STYLE.NOT_APPLICABLE,
        )}
    >
        {VERIFICATION_LABEL[status] || status || '—'}
    </span>
);

const fmtDateTime = (d) =>
    d
        ? new Date(d).toLocaleString('en-IN', {
              day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
          })
        : '—';

const describeChange = (before, after) => {
    if (!after) return '';
    const fields = [
        ['gstStatus', 'GST status'],
        ['gstin', 'GSTIN'],
        ['verificationStatus', 'Verification'],
        ['businessType', 'Business type'],
        ['ecoTaxMechanism', 'Tax mechanism'],
        ['fssaiNumber', 'FSSAI'],
        ['packagingCharge', 'Packaging ₹'],
    ];
    return fields
        .filter(([key]) => (before?.[key] ?? null) !== (after?.[key] ?? null))
        .map(([key, label]) => `${label}: ${before?.[key] || '—'} → ${after?.[key] || '—'}`)
        .join(' · ');
};

const Field = ({ label, children, hint }) => (
    <label className="flex flex-col gap-1">
        <span className="text-[10px] font-bold uppercase tracking-wide text-slate-400">{label}</span>
        {children}
        {hint && <span className="text-[10px] text-slate-400">{hint}</span>}
    </label>
);

const inputClass =
    'rounded-lg bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 outline-none ring-1 ring-slate-200 focus:ring-2 focus:ring-emerald-500/30';

const SellerGstPanel = ({ sellerId, onUpdated }) => {
    const { showToast } = useToast();
    const [seller, setSeller] = useState(null);
    const [history, setHistory] = useState([]);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [form, setForm] = useState({
        gstStatus: 'UNREGISTERED',
        gstin: '',
        businessType: 'GOODS',
        fssaiNumber: '',
        packagingCharge: '',
    });
    const [remarks, setRemarks] = useState('');

    const applyResult = useCallback((result) => {
        const s = result?.seller;
        if (!s) return;
        setSeller(s);
        setHistory(Array.isArray(result.history) ? result.history : []);
        setForm({
            gstStatus: s.gstStatus || 'UNREGISTERED',
            gstin: s.gstin || '',
            businessType: s.businessType || 'GOODS',
            fssaiNumber: s.fssaiNumber || '',
            packagingCharge: s.packagingCharge ? String(s.packagingCharge) : '',
        });
    }, []);

    useEffect(() => {
        if (!sellerId) return undefined;
        let alive = true;
        setLoading(true);
        adminApi
            .getSellerGst(sellerId)
            .then((res) => alive && applyResult(res?.data?.result))
            .catch((err) => alive && showToast(err?.response?.data?.message || 'Failed to load GST details', 'error'))
            .finally(() => alive && setLoading(false));
        return () => {
            alive = false;
        };
    }, [sellerId, applyResult, showToast]);

    const submit = async (extra = {}) => {
        setSaving(true);
        try {
            const payload = {
                gstStatus: form.gstStatus,
                gstin: form.gstStatus === 'UNREGISTERED' ? '' : form.gstin.trim().toUpperCase(),
                businessType: form.businessType,
                fssaiNumber: form.fssaiNumber.trim(),
                packagingCharge: form.businessType === 'RESTAURANT' ? Number(form.packagingCharge || 0) : 0,
                ...extra,
            };
            const res = await adminApi.updateSellerGst(sellerId, payload);
            const result = res?.data?.result;
            applyResult(result);
            setRemarks('');
            showToast(res?.data?.message || 'Saved', result?.changed ? 'success' : 'info');
            if (result?.changed) onUpdated?.(result.seller);
        } catch (err) {
            showToast(err?.response?.data?.message || 'Could not save GST details', 'error');
        } finally {
            setSaving(false);
        }
    };

    const reject = () => {
        if (!remarks.trim()) {
            showToast('Write the reason for rejecting first', 'error');
            return;
        }
        submit({ verificationStatus: 'REJECTED', remarks: remarks.trim() });
    };

    if (loading) {
        return <div className="p-6 text-center text-xs font-semibold text-slate-400">Loading GST details…</div>;
    }
    if (!seller) {
        return <div className="p-6 text-center text-xs font-semibold text-rose-500">GST details unavailable.</div>;
    }

    const status = seller.verification?.status;
    const needsGstin = form.gstStatus !== 'UNREGISTERED';
    const gstinLooksValid = !needsGstin || GSTIN_RE.test(form.gstin.trim().toUpperCase());
    const dirty =
        form.gstStatus !== (seller.gstStatus || 'UNREGISTERED') ||
        (needsGstin && form.gstin.trim().toUpperCase() !== (seller.gstin || '')) ||
        form.businessType !== (seller.businessType || 'GOODS') ||
        form.fssaiNumber.trim() !== (seller.fssaiNumber || '') ||
        (form.businessType === 'RESTAURANT' && Number(form.packagingCharge || 0) !== Number(seller.packagingCharge || 0));
    const canDecide = needsGstin && !dirty && seller.gstin;

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 p-4">
                <div className="space-y-1">
                    <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-slate-700">GST verification</span>
                        <VerificationBadge status={status} />
                    </div>
                    <p className="text-[11px] text-slate-500">
                        Billed as{' '}
                        <span className="font-bold text-slate-700">
                            {GST_STATUS_LABEL[seller.effectiveGstStatus] || seller.effectiveGstStatus}
                        </span>
                        {seller.gstStatus !== seller.effectiveGstStatus && ' until the GSTIN is verified'}
                        {' · '}
                        {BUSINESS_TYPE_LABEL[seller.businessType] || seller.businessType}
                        {seller.ecoTaxMechanism && ` · ${seller.ecoTaxMechanism.replace(/_/g, ' ')}`}
                    </p>
                    {seller.verification?.verifiedAt && status === 'VERIFIED' && (
                        <p className="text-[10px] text-slate-400">Verified {fmtDateTime(seller.verification.verifiedAt)}</p>
                    )}
                    {status === 'REJECTED' && seller.verification?.remarks && (
                        <p className="text-[11px] font-semibold text-rose-600">Reason: {seller.verification.remarks}</p>
                    )}
                </div>
                <div className="flex flex-wrap gap-2">
                    {seller.gstCertificateUrl && (
                        <a href={seller.gstCertificateUrl} target="_blank" rel="noreferrer" className="flex items-center gap-1 rounded-lg bg-white px-3 py-1.5 text-[11px] font-bold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-100">
                            <FileText className="h-3.5 w-3.5" /> GST certificate
                        </a>
                    )}
                    {seller.fssaiLicenseUrl && (
                        <a href={seller.fssaiLicenseUrl} target="_blank" rel="noreferrer" className="flex items-center gap-1 rounded-lg bg-white px-3 py-1.5 text-[11px] font-bold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-100">
                            <FileText className="h-3.5 w-3.5" /> FSSAI licence
                        </a>
                    )}
                </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="GST status">
                    <select value={form.gstStatus} onChange={(e) => setForm((f) => ({ ...f, gstStatus: e.target.value }))} className={inputClass}>
                        <option value="UNREGISTERED">Unregistered</option>
                        <option value="REGISTERED">Registered (regular)</option>
                        <option value="COMPOSITION">Composition</option>
                    </select>
                </Field>
                <Field
                    label="GSTIN"
                    hint={needsGstin && form.gstin && !gstinLooksValid ? 'Format looks wrong (15 characters, e.g. 27AAPFU0939F1ZV)' : undefined}
                >
                    <input
                        value={needsGstin ? form.gstin : ''}
                        disabled={!needsGstin}
                        maxLength={15}
                        onChange={(e) => setForm((f) => ({ ...f, gstin: e.target.value.toUpperCase() }))}
                        placeholder={needsGstin ? '15-character GSTIN' : 'Not needed when unregistered'}
                        className={cn(inputClass, 'font-mono uppercase disabled:opacity-50', !gstinLooksValid && 'ring-rose-300')}
                    />
                </Field>
                <Field label="Business type" hint="Restaurants: Zoogno pays the 5% GST under Section 9(5).">
                    <select value={form.businessType} onChange={(e) => setForm((f) => ({ ...f, businessType: e.target.value }))} className={inputClass}>
                        <option value="GOODS">Goods (grocery, retail)</option>
                        <option value="RESTAURANT">Restaurant (cooked food)</option>
                    </select>
                </Field>
                <Field label="FSSAI licence number" hint="14 digits. Printed on food bills.">
                    <input
                        value={form.fssaiNumber}
                        inputMode="numeric"
                        maxLength={14}
                        onChange={(e) => setForm((f) => ({ ...f, fssaiNumber: e.target.value.replace(/\D/g, '') }))}
                        placeholder="Optional"
                        className={cn(inputClass, 'font-mono')}
                    />
                </Field>
                {form.businessType === 'RESTAURANT' && (
                    <Field
                        label="Packaging charge per order (₹)"
                        hint="Without GST. Paid to the restaurant, less commission; 5% GST is added. Applies once GST on top is switched on."
                    >
                        <input
                            type="number"
                            min={0}
                            max={1000}
                            step="0.5"
                            value={form.packagingCharge}
                            onChange={(e) => setForm((f) => ({ ...f, packagingCharge: e.target.value }))}
                            placeholder="0"
                            className={inputClass}
                        />
                    </Field>
                )}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2">
                <p className="mr-auto text-[10px] text-slate-400">
                    Changing the GSTIN or status sends it back for verification. New orders only.
                </p>
                <button
                    onClick={() => submit()}
                    disabled={saving || !dirty || !gstinLooksValid}
                    className="flex items-center gap-1.5 rounded-lg bg-slate-800 px-4 py-2 text-xs font-bold text-white hover:bg-slate-900 disabled:opacity-40"
                >
                    <Save className="h-3.5 w-3.5" /> Save details
                </button>
            </div>

            {canDecide && (
                <div className="space-y-2 rounded-xl ring-1 ring-slate-200 p-4">
                    <p className="text-xs font-bold text-slate-700">
                        Check {seller.gstin} on the GST portal and against the certificate, then decide:
                    </p>
                    <textarea
                        value={remarks}
                        onChange={(e) => setRemarks(e.target.value)}
                        rows={2}
                        placeholder="Remarks (required to reject, e.g. legal name does not match)"
                        className={cn(inputClass, 'w-full resize-none')}
                    />
                    <div className="flex flex-wrap justify-end gap-2">
                        {status !== 'PENDING' && (
                            <button
                                onClick={() => submit({ verificationStatus: 'PENDING', remarks: remarks.trim() })}
                                disabled={saving}
                                className="flex items-center gap-1.5 rounded-lg bg-white px-4 py-2 text-xs font-bold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50 disabled:opacity-40"
                            >
                                <Clock className="h-3.5 w-3.5" /> Back to pending
                            </button>
                        )}
                        {status !== 'REJECTED' && (
                            <button
                                onClick={reject}
                                disabled={saving}
                                className="flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-40"
                            >
                                <ShieldX className="h-3.5 w-3.5" /> Reject
                            </button>
                        )}
                        {status !== 'VERIFIED' && (
                            <button
                                onClick={() => submit({ verificationStatus: 'VERIFIED', remarks: remarks.trim() })}
                                disabled={saving}
                                className="flex items-center gap-1.5 rounded-lg bg-[#116A29] px-4 py-2 text-xs font-bold text-white hover:bg-[#0e5621] disabled:opacity-40"
                            >
                                <ShieldCheck className="h-3.5 w-3.5" /> Mark verified
                            </button>
                        )}
                    </div>
                </div>
            )}

            <div className="space-y-2">
                <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-400">
                    <History className="h-3.5 w-3.5" /> History
                </p>
                {history.length === 0 ? (
                    <p className="text-[11px] text-slate-400">No changes recorded yet.</p>
                ) : (
                    <ul className="max-h-56 space-y-2 overflow-y-auto pr-1">
                        {history.map((h) => (
                            <li key={h.id} className="rounded-lg bg-slate-50 px-3 py-2">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="text-[11px] font-bold text-slate-700">
                                        {ACTION_LABEL[h.action] || h.action}
                                    </span>
                                    <span className="text-[10px] text-slate-400">{fmtDateTime(h.createdAt)}</span>
                                </div>
                                <p className="text-[11px] text-slate-600">{describeChange(h.before, h.after) || 'Recorded'}</p>
                                {h.remarks && <p className="text-[11px] italic text-slate-500">“{h.remarks}”</p>}
                            </li>
                        ))}
                    </ul>
                )}
            </div>
        </div>
    );
};

export default SellerGstPanel;

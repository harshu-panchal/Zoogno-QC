import React, { useEffect, useState } from 'react';
import { Download, Printer } from 'lucide-react';
import { useToast } from '@shared/components/ui/Toast';
import { cn } from '@/lib/utils';
import { downloadBillPdf, fetchOrderBill, printBillHtml } from './printBill';
import { PRINTER_SETTINGS_EVENT, readPrinterSettings } from './printerSettings';

/**
 * The order's GST bill: pick the paper size (A4, 80 mm or 58 mm thermal), then Print or
 * Download PDF. Both produce that paper size.
 *
 * Shown only for orders priced with GST added at checkout (`isGstOnTop`); for those, the bill
 * comes from the issued tax documents. Older orders keep the existing invoice buttons.
 *
 * Props:
 *   orderId     order id (ORD-...)
 *   formats     paper sizes offered, first one selected; default all three
 *   allowIssue  seller/admin: before pickup, issue the invoice so it can be printed
 *   confirmIssue  ask before issuing it (default); false: Print issues and prints in one click
 *   label       text before the controls (null for none)
 *   className   wrapper classes; buttonClassName per button
 */
const LABEL = { a4: 'A4', '80mm': '80 mm', '58mm': '58 mm' };
const REASON = {
    NOT_YET_ISSUED: 'The bill is issued when the delivery partner picks up the order.',
    CANCELLED: 'This order was cancelled - no bill was issued.',
    LEGACY_ORDER: 'This order uses the older invoice format.',
};

// The paper size last chosen on this device, so Print goes straight to the usual printer.
const FORMAT_KEY = 'zoogno.billFormat';
const readSavedFormat = (formats) => {
    try {
        const saved = window.localStorage.getItem(FORMAT_KEY);
        return formats.includes(saved) ? saved : formats[0];
    } catch {
        return formats[0];
    }
};

const BillPrintButtons = ({
    orderId,
    formats = ['a4', '80mm', '58mm'],
    allowIssue = false,
    confirmIssue = true,
    className,
    buttonClassName,
    label = 'Bill',
}) => {
    const { showToast } = useToast();
    const [format, setFormatState] = useState(() => readSavedFormat(formats));
    const [busy, setBusy] = useState(null); // 'print' | 'pdf'

    useEffect(() => {
        const onSettingsChange = (e) => {
            const width = e?.detail?.paperWidth || readPrinterSettings().paperWidth;
            if (formats.includes(width)) {
                setFormatState(width);
            }
        };
        window.addEventListener(PRINTER_SETTINGS_EVENT, onSettingsChange);
        return () => window.removeEventListener(PRINTER_SETTINGS_EVENT, onSettingsChange);
    }, [formats]);

    const setFormat = (f) => {
        setFormatState(f);
        try {
            window.localStorage.setItem(FORMAT_KEY, f);
        } catch {
            /* private mode: the choice just isn't remembered */
        }
    };

    const run = async (action) => {
        if (busy) return;
        setBusy(action);
        try {
            let bill = await fetchOrderBill(orderId);
            if (!bill.available && bill.canIssue && allowIssue) {
                // confirmIssue=false (seller): clicking Print is the decision to issue the invoice.
                if (
                    confirmIssue &&
                    !window.confirm('The tax invoice for this order has not been issued yet. Issue it now? Its number is final once issued.')
                ) {
                    return;
                }
                bill = await fetchOrderBill(orderId, { issue: true });
            }
            if (!bill.available) {
                showToast(REASON[bill.reason] || 'Bill not available for this order', 'warning');
                return;
            }
            if (action === 'pdf') await downloadBillPdf(bill, format);
            else await printBillHtml(bill, format);
        } catch (err) {
            showToast(err?.response?.data?.message || err?.message || 'Could not prepare the bill', 'error');
        } finally {
            setBusy(null);
        }
    };

    const btn = cn(
        'inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-60',
        buttonClassName,
    );

    return (
        <div className={cn('flex flex-wrap items-center gap-2', className)} onClick={(e) => e.stopPropagation()}>
            {label && <span className="text-xs font-bold text-slate-500">{label}</span>}
            {formats.length > 1 && (
                <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5" role="radiogroup" aria-label="Paper size">
                    {formats.map((f) => (
                        <button
                            key={f}
                            type="button"
                            role="radio"
                            aria-checked={format === f}
                            onClick={() => setFormat(f)}
                            disabled={Boolean(busy)}
                            className={cn(
                                'rounded-md px-2 py-1 text-[11px] font-bold',
                                format === f ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700',
                            )}
                        >
                            {LABEL[f]}
                        </button>
                    ))}
                </div>
            )}
            <button type="button" onClick={() => run('print')} disabled={Boolean(busy)} className={btn} title={`Print (${LABEL[format]})`}>
                <Printer className="h-3.5 w-3.5" />
                {busy === 'print' ? 'Preparing…' : formats.length > 1 ? 'Print' : `Print ${LABEL[format]}`}
            </button>
            <button type="button" onClick={() => run('pdf')} disabled={Boolean(busy)} className={btn} title={`Download PDF (${LABEL[format]})`}>
                <Download className="h-3.5 w-3.5" />
                {busy === 'pdf' ? 'Preparing…' : 'PDF'}
            </button>
        </div>
    );
};

export default BillPrintButtons;

import React, { useState } from 'react';
import { Printer } from 'lucide-react';
import { useToast } from '@shared/components/ui/Toast';
import { cn } from '@/lib/utils';
import { fetchOrderBill, printBillHtml } from './printBill';

/**
 * Print the order's GST bill as A4, 80 mm or 58 mm (thermal).
 *
 * Shown only for orders priced with GST added at checkout (`isGstOnTop`); for those, the bill
 * comes from the issued tax documents. Older orders keep the existing invoice buttons.
 *
 * Props:
 *   orderId     order id (ORD-...)
 *   formats     which buttons to show, default all three
 *   allowIssue  seller/admin: before pickup, issue the invoice so it can be printed
 *   className   wrapper classes; buttonClassName per button
 */
const LABEL = { a4: 'A4', '80mm': '80 mm', '58mm': '58 mm' };
const REASON = {
    NOT_YET_ISSUED: 'The bill is issued when the delivery partner picks up the order.',
    CANCELLED: 'This order was cancelled - no bill was issued.',
    LEGACY_ORDER: 'This order uses the older invoice format.',
};

const BillPrintButtons = ({ orderId, formats = ['a4', '80mm', '58mm'], allowIssue = false, className, buttonClassName, label = 'Print bill' }) => {
    const { showToast } = useToast();
    const [busy, setBusy] = useState(null);

    const print = async (format) => {
        if (busy) return;
        setBusy(format);
        try {
            let bill = await fetchOrderBill(orderId);
            if (!bill.available && bill.canIssue && allowIssue) {
                const ok = window.confirm(
                    'The tax invoice for this order has not been issued yet. Issue it now to print the bill? Its number is final once issued.',
                );
                if (!ok) return;
                bill = await fetchOrderBill(orderId, { issue: true });
            }
            if (!bill.available) {
                showToast(REASON[bill.reason] || 'Bill not available for this order', 'warning');
                return;
            }
            await printBillHtml(bill, format);
        } catch (err) {
            showToast(err?.response?.data?.message || err?.message || 'Could not print the bill', 'error');
        } finally {
            setBusy(null);
        }
    };

    return (
        <div className={cn('flex flex-wrap items-center gap-2', className)}>
            {label && (
                <span className="flex items-center gap-1 text-xs font-bold text-slate-500">
                    <Printer className="h-4 w-4" /> {label}
                </span>
            )}
            {formats.map((f) => (
                <button
                    key={f}
                    type="button"
                    onClick={() => print(f)}
                    disabled={Boolean(busy)}
                    className={cn(
                        'rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-60',
                        buttonClassName,
                    )}
                >
                    {busy === f ? 'Preparing…' : LABEL[f]}
                </button>
            ))}
        </div>
    );
};

export default BillPrintButtons;

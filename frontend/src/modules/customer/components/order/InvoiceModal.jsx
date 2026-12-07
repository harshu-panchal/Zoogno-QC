import React, { useState } from 'react';
import { X, Printer, Download, Share2 } from 'lucide-react';
import { fetchOrderBill, printBillHtml } from '@/shared/invoice/printBill';
import { motion, AnimatePresence } from 'framer-motion';
import { useSettings } from '@core/context/SettingsContext';
import { generateInvoicePdf } from '@/shared/utils/invoiceGenerator';
import { generateAdminInvoicePdf } from '@/shared/utils/adminInvoiceGenerator';
import { feeWithGst, getLineGst, getServiceGstRate, isGstOnTop, splitInclusive } from '@/shared/utils/orderGst';

const BILL_REASON = {
    NOT_YET_ISSUED: 'Your tax invoice is issued when your order is picked up.',
    CANCELLED: 'This order was cancelled, so no tax invoice was issued.',
};

const InvoiceModal = ({ isOpen, onClose, order }) => {
    const { settings } = useSettings();
    const [billBusy, setBillBusy] = useState(false);
    const [billMessage, setBillMessage] = useState('');
    const appName = settings?.appName || 'App';
    const primaryColor = settings?.primaryColor || 'var(--primary)';
    if (!order) return null;

    // Normalize order data to handle both raw API responses and pre-mapped frontend models
    const displayOrderId = order.orderId || order.id || order._id || "N/A";
    const bill = {
        itemTotal: order.pricing?.subtotal || order.pricing?.itemTotal || order.paymentBreakdown?.productSubtotal || order.bill?.itemTotal || 0,
        deliveryFee: order.pricing?.deliveryFee || order.paymentBreakdown?.deliveryFeeCharged || order.bill?.deliveryFee || 0,
        handlingFee: order.pricing?.handlingFee || order.paymentBreakdown?.handlingFeeCharged || order.bill?.handlingFee || 0,
        platformFee: order.pricing?.platformFee || order.paymentBreakdown?.platformFeeCharged || order.bill?.platformFee || 0,
        tip: order.pricing?.tip || order.paymentBreakdown?.tipTotal || order.bill?.tip || 0,
        tax: order.pricing?.taxTotal || order.pricing?.gst || order.paymentBreakdown?.taxTotal || order.bill?.tax || 0,
        discount: order.pricing?.discount || order.paymentBreakdown?.discountTotal || order.bill?.discount || 0,
        surgeCharge: order.pricing?.surgeCharge || order.paymentBreakdown?.surgeChargeCharged || 0,
        unreachableCharge: order.pricing?.unreachableCharge || order.paymentBreakdown?.unreachableChargeCharged || 0,
        grandTotal: order.pricing?.total || order.paymentBreakdown?.grandTotal || order.bill?.grandTotal || 0,
    };
    const items = (order.items || []).map((item, index) => ({
        gst: getLineGst(order, index),
        name: item.product?.name || item.name || 'Product',
        qty: item.quantity || item.qty || 1,
        price: item.price || 0,
    }));
    const sum = (values) => values.reduce((total, value) => total + value, 0);
    const productGst = sum(items.map(item => (item.gst.recorded && item.gst.applicable ? item.gst.gst : 0)));
    const feeGst = sum(
        [
            ['deliveryFee', bill.deliveryFee],
            ['handlingFee', bill.handlingFee],
            ['platformFee', bill.platformFee],
            // Surge carries GST only where GST was added on top.
            ...(isGstOnTop(order) ? [['surgeCharge', bill.surgeCharge]] : []),
        ].map(([key, amount]) => splitInclusive(feeWithGst(order, key, amount), getServiceGstRate(order, key)).gst),
    );
    const productGstMissing = items.some(item => !item.gst.recorded);

    const handlePrint = () => {
        window.print();
    };

    // The browser's print dialog also offers "Save as PDF".
    const handleOfficialBill = async () => {
        setBillBusy(true);
        setBillMessage('');
        try {
            const result = await fetchOrderBill(displayOrderId);
            if (!result.available) {
                setBillMessage(BILL_REASON[result.reason] || 'The tax invoice is not available yet.');
                return;
            }
            await printBillHtml(result, 'a4');
        } catch (error) {
            setBillMessage(error?.response?.data?.message || 'Could not load the tax invoice. Please try again.');
        } finally {
            setBillBusy(false);
        }
    };

    const handleSaveCombinedPdf = async () => {
        try {
            // Generate the first invoice (Seller) but don't save yet
            const doc = await generateInvoicePdf(order, settings, true, null);
            
            // Add a new page for the platform invoice
            doc.addPage();
            
            // Generate the second invoice (Platform) on the new page
            await generateAdminInvoicePdf(order, settings, true, doc);
            
            // Finally save the combined PDF
            doc.save(`Complete_Invoice_${displayOrderId}.pdf`);
        } catch (error) {
            console.error("Failed to generate combined PDF:", error);
        }
    };

    return (
        <AnimatePresence>
            {isOpen && (
                <>
                    <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        onClick={onClose}
                        id="invoice-modal-overlay" className="fixed inset-0 z-[9999] flex items-center justify-center p-4 pb-20 bg-black/60 backdrop-blur-sm"
                    >
                        <motion.div
                            initial={{ opacity: 0, scale: 0.95, y: 10 }}
                            animate={{ opacity: 1, scale: 1, y: 0 }}
                            exit={{ opacity: 0, scale: 0.95, y: 10 }}
                            transition={{ type: "spring", duration: 0.5, bounce: 0.3 }}
                            onClick={(e) => e.stopPropagation()}
                            id="invoice-modal-card" className="bg-white rounded-3xl w-full max-w-lg overflow-hidden shadow-2xl relative flex flex-col max-h-[75vh]"
                        >
                            {/* Header */}
                            <div className="bg-slate-50 px-6 py-4 border-b border-slate-100 flex items-center justify-between">
                                <div>
                                    <h2 className="text-lg font-black text-slate-800">Invoice</h2>
                                    <p className="text-xs text-slate-500 font-medium">#{displayOrderId}</p>
                                </div>
                                <button onClick={onClose} className="p-2 bg-white rounded-full hover:bg-slate-200 transition-colors shadow-sm border border-slate-100">
                                    <X size={20} className="text-slate-500" />
                                </button>
                            </div>

                            {/* Printable Area */}
                            <div className="p-4 sm:p-8 space-y-6 overflow-y-auto flex-1" id="printable-invoice">
                                <div className="flex flex-col sm:flex-row justify-between items-start gap-4">
                                    <div className="max-w-full sm:max-w-[65%]">
                                        {appName.toLowerCase() === 'zoogno' ? (
                                            <h1 className="text-2xl font-black tracking-tight flex items-center">
                                                <span style={{ color: primaryColor }}>Zoog</span>
                                                <span style={{ color: '#135d1f' }}>no</span>
                                            </h1>
                                        ) : (
                                            <h1 className="text-2xl font-black tracking-tight" style={{ color: primaryColor }}>{appName}</h1>
                                        )}
                                        <p className="text-xs text-slate-500 mt-1 break-words">{settings?.companyName || 'Quick Commerce'}<br />{settings?.address || '—'}</p>
                                    </div>
                                    <div className="text-left sm:text-right">
                                        <p className="text-sm font-bold text-slate-800">Bill To:</p>
                                        <p className="text-xs text-slate-500 mt-1">{order.address.name}<br />{order.address.phone}</p>
                                    </div>
                                </div>

                                <div className="border rounded-xl overflow-hidden border-slate-100">
                                    <table className="w-full text-sm text-left table-fixed">
                                        <thead className="bg-slate-50 text-slate-500 font-bold border-b border-slate-100">
                                            <tr>
                                                <th className="px-4 py-3 w-[60%] sm:w-[70%]">Item</th>
                                                <th className="px-4 py-3 text-right w-[20%] sm:w-[15%]">Qty</th>
                                                <th className="px-4 py-3 text-right w-[20%] sm:w-[15%]">Price</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-50">
                                            {items.map((item, idx) => (
                                                <tr key={idx}>
                                                    <td className="px-4 py-3 text-slate-700 font-medium break-words">
                                                        {item.name}
                                                        {item.gst.recorded && item.gst.applicable && (
                                                            <span className="block text-xs text-slate-400 font-normal">
                                                                GST {item.gst.rate}%: ₹{item.gst.gst.toFixed(2)} on ₹{item.gst.taxable.toFixed(2)}
                                                            </span>
                                                        )}
                                                    </td>
                                                    <td className="px-4 py-3 text-slate-500 text-right">{item.qty}</td>
                                                    <td className="px-4 py-3 text-slate-800 font-bold text-right whitespace-nowrap">₹{item.price}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>

                                <div className="space-y-2 pt-2 border-t border-slate-100">
                                    <div className="flex justify-between text-sm text-slate-500">
                                        <span>Subtotal</span>
                                        <span>₹{bill.itemTotal}</span>
                                    </div>
                                    {bill.deliveryFee > 0 && (
                                        <div className="flex justify-between text-sm text-slate-500">
                                            <span>Delivery Fee</span>
                                            <span>₹{bill.deliveryFee}</span>
                                        </div>
                                    )}
                                    {bill.handlingFee > 0 && (
                                        <div className="flex justify-between text-slate-500 mb-2">
                                            <span>Handling Fee</span>
                                            <span>₹{bill.handlingFee}</span>
                                        </div>
                                    )}
                                    {bill.platformFee > 0 && (
                                        <div className="flex justify-between text-slate-500 mb-2">
                                            <span>Platform Fee</span>
                                            <span>₹{bill.platformFee}</span>
                                        </div>
                                    )}
                                    {bill.surgeCharge > 0 && (
                                        <div className="flex justify-between text-sm text-rose-500 font-medium">
                                            <span>Surge Charge</span>
                                            <span>₹{bill.surgeCharge}</span>
                                        </div>
                                    )}
                                    {bill.tax > 0 && (
                                        <div className="flex justify-between text-sm text-slate-500">
                                            <span>Tax</span>
                                            <span>₹{bill.tax}</span>
                                        </div>
                                    )}
                                    {bill.tip > 0 && (
                                        <div className="flex justify-between text-sm text-slate-500">
                                            <span>Tip</span>
                                            <span>₹{bill.tip}</span>
                                        </div>
                                    )}
                                    {bill.discount > 0 && (
                                        <div className="flex justify-between text-sm text-red-500">
                                            <span>Discount</span>
                                            <span>-₹{bill.discount}</span>
                                        </div>
                                    )}
                                    {bill.unreachableCharge > 0 && (
                                        <div className="text-sm">
                                            <div className="flex justify-between text-amber-700 font-semibold">
                                                <span>Customer Unreachable Charge</span>
                                                <span>+₹{bill.unreachableCharge}</span>
                                            </div>
                                            <p className="text-[11px] text-slate-400 mt-0.5">
                                                Previous cancellation adjustment — pending charge from an earlier order
                                                where the delivery partner could not reach you.
                                            </p>
                                        </div>
                                    )}
                                    <div className="flex justify-between text-base font-black text-slate-800 pt-2 border-t border-slate-100">
                                        <span>Total Paid</span>
                                        <span>₹{bill.grandTotal}</span>
                                    </div>
                                    <p className="text-xs text-slate-400">
                                        Prices include GST. Products: ₹{productGst.toFixed(2)}, fees: ₹{feeGst.toFixed(2)}.
                                        {productGstMissing && ' Product GST was not recorded for some items.'}
                                    </p>
                                </div>
                            </div>

                            {/* Footer Actions */}
                            {isGstOnTop(order) ? (
                            <div className="px-6 py-4 bg-slate-50 border-t border-slate-100 flex flex-col gap-2">
                                {/* GST-on-top orders: the official tax invoice, from the issued documents */}
                                <button onClick={handleOfficialBill} disabled={billBusy} className="w-full py-3 text-white rounded-xl font-bold flex items-center justify-center gap-2 transition-colors shadow-lg disabled:opacity-60" style={{ backgroundColor: primaryColor }}>
                                    <Download size={18} /> {billBusy ? 'Preparing…' : 'Tax invoice - Print / Save as PDF'}
                                </button>
                                {billMessage && <p className="text-center text-xs font-semibold text-slate-500">{billMessage}</p>}
                            </div>
                            ) : (
                            <div className="px-6 py-4 bg-slate-50 border-t border-slate-100 flex gap-3">
                                <button onClick={handlePrint} className="flex-1 py-3 text-white rounded-xl font-bold flex items-center justify-center gap-2 transition-colors shadow-lg" style={{ backgroundColor: primaryColor }}>
                                    <Printer size={18} /> Print
                                </button>
                                <button onClick={handleSaveCombinedPdf} className="flex-1 py-3 bg-white text-slate-700 border border-slate-200 rounded-xl font-bold flex items-center justify-center gap-2 hover:bg-slate-50 transition-colors">
                                    <Download size={18} /> Save PDF
                                </button>
                            </div>
                            )}

                            <style>
                                {`
                                    @media print {
                  body * { visibility: hidden; }
                  
  
                  /* The modal chrome is fixed/relative + max-height + overflow:hidden on screen.
                     visibility:hidden keeps their layout box around, and since
                     #printable-invoice is positioned relative to that clipped ancestor,
                     printing was clipping/duplicating the invoice across several broken pages.
                     Collapse the chrome to zero-height static boxes and let the invoice flow normally
                     as the only thing on the printed page. */
                  #invoice-modal-overlay,
                  #invoice-modal-card {
                    position: static !important;
                    inset: auto !important;
                    height: 0 !important;
                    min-height: 0 !important;
                    max-height: none !important;
                    overflow: visible !important;
                    margin: 0 !important;
                    padding: 0 !important;
                    border: none !important;
                    box-shadow: none !important;
                    background: none !important;
                  }
                  
                  #printable-invoice {
                      position: absolute;
                      left: 0;
                      top: 0;
                      width: 100%;
                      padding: 0 !important;
                      margin: 0 !important;
                  }
              }
                                        
                                        

                                `}
                            </style>
                        </motion.div>
                    </motion.div>
                </>
            )}
        </AnimatePresence>
    );
};

export default InvoiceModal;



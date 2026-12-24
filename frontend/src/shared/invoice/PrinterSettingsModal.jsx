import React, { useCallback, useEffect, useState } from 'react';
import { Check, Printer, RefreshCw, Usb, Cable, Monitor, X, AlertCircle } from 'lucide-react';
import { useToast } from '@shared/components/ui/Toast';
import { cn } from '@/lib/utils';
import {
    formatUsbDeviceName,
    getAuthorizedSerialPorts,
    getAuthorizedUsbPrinters,
    requestSerialPrinter,
    requestUsbPrinter,
    supportsWebSerial,
    supportsWebUsb,
} from './escposPrinter';
import { printThermalTestSlip } from './printBill';
import {
    readPrinterSettings,
    savePrinterSettings,
    SERIAL_BAUD_RATES,
} from './printerSettings';

const PAPER_OPTIONS = [
    { id: '58mm', label: '58 mm (POS58L)' },
    { id: '80mm', label: '80 mm' },
];

const MODE_OPTIONS = [
    { id: 'browser', label: 'Browser Print', desc: 'Uses system print dialog', icon: Monitor },
    { id: 'usb', label: 'Direct USB', desc: 'Silent ESC/POS (Chrome/Edge)', icon: Usb },
    { id: 'serial', label: 'Serial / BT COM', desc: 'COM port / BT SPP', icon: Cable },
];

const PrinterSettingsModal = ({ open, onClose, onSave }) => {
    const { showToast } = useToast();
    const [draft, setDraft] = useState(() => readPrinterSettings());
    const [usbDevices, setUsbDevices] = useState([]);
    const [serialPorts, setSerialPorts] = useState([]);
    const [scanning, setScanning] = useState(false);
    const [testing, setTesting] = useState(false);

    const refreshDevices = useCallback(async () => {
        setScanning(true);
        try {
            const [usb, serial] = await Promise.all([
                getAuthorizedUsbPrinters(),
                getAuthorizedSerialPorts(),
            ]);
            setUsbDevices(usb);
            setSerialPorts(serial);
        } finally {
            setScanning(false);
        }
    }, []);

    useEffect(() => {
        if (!open) return;
        setDraft(readPrinterSettings());
        refreshDevices();
    }, [open, refreshDevices]);

    if (!open) return null;

    const handleConnectHardware = async () => {
        try {
            if (draft.printMode === 'usb') {
                const picked = await requestUsbPrinter();
                setDraft((prev) => ({ ...prev, ...picked }));
                await refreshDevices();
                showToast(`Connected: ${picked.printerName}`, 'success');
            } else if (draft.printMode === 'serial') {
                const picked = await requestSerialPrinter();
                setDraft((prev) => ({ ...prev, ...picked }));
                await refreshDevices();
                showToast(`Connected: ${picked.printerName}`, 'success');
            }
        } catch (err) {
            if (err?.name === 'NotFoundError') return; // user cancelled browser picker
            showToast(err?.message || 'Could not connect to printer', 'error');
        }
    };

    const handleTestPrint = async () => {
        if (testing) return;
        setTesting(true);
        try {
            await printThermalTestSlip(draft);
            if (draft.printMode !== 'browser') {
                showToast('Test slip sent to thermal printer', 'success');
            }
        } catch (err) {
            showToast(err?.message || 'Test print failed', 'error');
        } finally {
            setTesting(false);
        }
    };

    const handleSave = () => {
        const saved = savePrinterSettings(draft);
        onSave?.(saved);
        showToast(`Printer settings saved (${saved.paperWidth === '58mm' ? '58 mm POS58L' : '80 mm'})`, 'success');
        onClose?.();
    };

    const needsUsbSupport = draft.printMode === 'usb' && !supportsWebUsb();
    const needsSerialSupport = draft.printMode === 'serial' && !supportsWebSerial();
    const hasDevice =
        draft.printMode === 'browser' ||
        (draft.printMode === 'usb' && (usbDevices.length > 0 || Boolean(draft.printerName))) ||
        (draft.printMode === 'serial' && (serialPorts.length > 0 || Boolean(draft.printerName)));

    return (
        <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
            onClick={onClose}
        >
            <div
                className="w-full max-w-lg rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden"
                onClick={(e) => e.stopPropagation()}
                role="dialog"
                aria-modal="true"
                aria-label="Printer settings"
            >
                {/* Header */}
                <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
                    <div className="flex items-center gap-2.5">
                        <div className="h-9 w-9 rounded-xl bg-brand-50 text-brand-600 flex items-center justify-center">
                            <Printer className="h-5 w-5" />
                        </div>
                        <div>
                            <h2 className="text-base font-extrabold text-slate-900">Select printer</h2>
                            <p className="text-xs text-slate-500">Desktop thermal &amp; bill print preferences</p>
                        </div>
                    </div>
                    <div className="flex items-center gap-1">
                        <button
                            type="button"
                            onClick={refreshDevices}
                            disabled={scanning}
                            title="Refresh connected printers"
                            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-50"
                        >
                            <RefreshCw className={cn('h-4 w-4', scanning && 'animate-spin')} />
                        </button>
                        <button
                            type="button"
                            onClick={onClose}
                            title="Close"
                            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                        >
                            <X className="h-4 w-4" />
                        </button>
                    </div>
                </div>

                {/* Body */}
                <div className="p-5 space-y-5 max-h-[75vh] overflow-y-auto">
                    {/* Paper width */}
                    <div>
                        <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
                            Paper width
                        </label>
                        <div className="grid grid-cols-2 gap-2.5">
                            {PAPER_OPTIONS.map((opt) => {
                                const active = draft.paperWidth === opt.id;
                                return (
                                    <button
                                        key={opt.id}
                                        type="button"
                                        onClick={() => setDraft((prev) => ({ ...prev, paperWidth: opt.id }))}
                                        className={cn(
                                            'flex items-center justify-center gap-2 rounded-xl border px-3.5 py-2.5 text-sm font-bold transition-all',
                                            active
                                                ? 'border-brand-600 bg-brand-50 text-brand-700 shadow-xs'
                                                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50',
                                        )}
                                    >
                                        {active && <Check className="h-4 w-4 shrink-0" />}
                                        <span>{opt.label}</span>
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    {/* Paper cutter toggle */}
                    <div className="flex items-center justify-between gap-4 rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3">
                        <div>
                            <div className="text-sm font-bold text-slate-900">Printer has paper cutter</div>
                            <div className="text-xs text-slate-500">
                                Keep off for POS58L / manual tear-off printers
                            </div>
                        </div>
                        <button
                            type="button"
                            role="switch"
                            aria-checked={draft.hasPaperCutter}
                            onClick={() => setDraft((prev) => ({ ...prev, hasPaperCutter: !prev.hasPaperCutter }))}
                            className={cn(
                                'relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200',
                                draft.hasPaperCutter ? 'bg-brand-600' : 'bg-slate-300',
                            )}
                        >
                            <span
                                className={cn(
                                    'pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition duration-200',
                                    draft.hasPaperCutter ? 'translate-x-5' : 'translate-x-0',
                                )}
                            />
                        </button>
                    </div>

                    {/* Connection mode */}
                    <div>
                        <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
                            Connection mode
                        </label>
                        <div className="grid grid-cols-3 gap-2">
                            {MODE_OPTIONS.map((m) => {
                                const Icon = m.icon;
                                const active = draft.printMode === m.id;
                                return (
                                    <button
                                        key={m.id}
                                        type="button"
                                        onClick={() => setDraft((prev) => ({ ...prev, printMode: m.id }))}
                                        className={cn(
                                            'flex flex-col items-start rounded-xl border p-2.5 text-left transition-all',
                                            active
                                                ? 'border-brand-600 bg-brand-50/80 text-brand-800'
                                                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50',
                                        )}
                                    >
                                        <Icon className="h-4 w-4 mb-1" />
                                        <span className="text-xs font-bold leading-tight">{m.label}</span>
                                        <span className="text-[10px] text-slate-500 leading-tight mt-0.5">{m.desc}</span>
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    {/* Direct USB / Serial device section */}
                    {draft.printMode !== 'browser' && (
                        <div className="rounded-xl border border-slate-200 p-4 space-y-3 bg-slate-50/50">
                            {(needsUsbSupport || needsSerialSupport) ? (
                                <div className="flex items-start gap-2.5 text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs">
                                    <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                                    <div>
                                        This browser does not support{' '}
                                        {draft.printMode === 'usb' ? 'WebUSB' : 'Web Serial'}. Use Chrome or Edge on
                                        desktop (HTTPS / localhost), or switch to <b>Browser Print</b>.
                                    </div>
                                </div>
                            ) : (
                                <>
                                    <div className="flex items-center justify-between gap-2">
                                        <div>
                                            <div className="text-xs font-bold text-slate-800">
                                                {draft.printMode === 'usb' ? 'Paired USB printers' : 'Paired Serial / COM ports'}
                                            </div>
                                            <div className="text-[11px] text-slate-500">
                                                {draft.printerName
                                                    ? `Selected: ${draft.printerName}`
                                                    : 'No printer paired yet'}
                                            </div>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={handleConnectHardware}
                                            className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-brand-700"
                                        >
                                            {draft.printMode === 'usb' ? 'Connect USB' : 'Connect COM port'}
                                        </button>
                                    </div>

                                    {draft.printMode === 'usb' && usbDevices.length > 0 && (
                                        <div className="space-y-1.5">
                                            {usbDevices.map((d, idx) => {
                                                const name = formatUsbDeviceName(d);
                                                const selected =
                                                    draft.usbVendorId === d.vendorId &&
                                                    draft.usbProductId === d.productId;
                                                return (
                                                    <button
                                                        key={`${d.vendorId}-${d.productId}-${idx}`}
                                                        type="button"
                                                        onClick={() =>
                                                            setDraft((prev) => ({
                                                                ...prev,
                                                                printerName: name,
                                                                usbVendorId: d.vendorId ?? null,
                                                                usbProductId: d.productId ?? null,
                                                            }))
                                                        }
                                                        className={cn(
                                                            'w-full flex items-center justify-between rounded-lg border px-3 py-2 text-xs font-semibold',
                                                            selected
                                                                ? 'border-brand-500 bg-brand-50 text-brand-800'
                                                                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50',
                                                        )}
                                                    >
                                                        <span>{name}</span>
                                                        {selected && <Check className="h-3.5 w-3.5" />}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    )}

                                    {draft.printMode === 'serial' && (
                                        <div className="flex items-center justify-between gap-3 pt-1">
                                            <span className="text-xs font-medium text-slate-600">
                                                Baud rate ({serialPorts.length} authorized port{serialPorts.length === 1 ? '' : 's'})
                                            </span>
                                            <select
                                                value={draft.baudRate}
                                                onChange={(e) =>
                                                    setDraft((prev) => ({ ...prev, baudRate: Number(e.target.value) }))
                                                }
                                                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-bold text-slate-700"
                                            >
                                                {SERIAL_BAUD_RATES.map((rate) => (
                                                    <option key={rate} value={rate}>
                                                        {rate} bps
                                                    </option>
                                                ))}
                                            </select>
                                        </div>
                                    )}
                                </>
                            )}
                        </div>
                    )}
                </div>

                {/* Footer */}
                <div className="flex items-center justify-between gap-3 px-5 py-4 border-t border-slate-100 bg-slate-50/70">
                    <button
                        type="button"
                        onClick={handleTestPrint}
                        disabled={testing || !hasDevice || needsUsbSupport || needsSerialSupport}
                        className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                    >
                        <Printer className="h-4 w-4" />
                        {testing ? 'Printing…' : 'Test print'}
                    </button>
                    <button
                        type="button"
                        onClick={handleSave}
                        className="inline-flex items-center gap-2 rounded-xl bg-brand-600 px-5 py-2 text-xs font-bold text-white hover:bg-brand-700 shadow-sm"
                    >
                        <Check className="h-4 w-4" />
                        Save printer
                    </button>
                </div>
            </div>
        </div>
    );
};

export default PrinterSettingsModal;

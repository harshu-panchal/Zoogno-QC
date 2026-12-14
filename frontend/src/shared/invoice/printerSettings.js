/**
 * printerSettings.js - Desktop thermal printer preferences stored in localStorage.
 *
 * Syncs `paperWidth` ('58mm' | '80mm') with `zoogno.billFormat` when a thermal size is active
 * so existing print controls stay consistent across the app.
 */

export const PRINTER_SETTINGS_KEY = 'zoogno.printerSettings';
export const BILL_FORMAT_KEY = 'zoogno.billFormat';
export const PRINTER_SETTINGS_EVENT = 'zoogno:printer-settings-changed';

export const PAPER_WIDTHS = ['58mm', '80mm'];
export const PRINT_MODES = ['browser', 'usb', 'serial'];
export const SERIAL_BAUD_RATES = [9600, 19200, 38400, 57600, 115200];

export const DEFAULT_PRINTER_SETTINGS = {
    paperWidth: '80mm',
    hasPaperCutter: false,
    printMode: 'browser', // 'browser' | 'usb' | 'serial'
    printerName: '',
    usbVendorId: null,
    usbProductId: null,
    baudRate: 9600,
};

export function normalizePrinterSettings(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    return {
        paperWidth: PAPER_WIDTHS.includes(src.paperWidth) ? src.paperWidth : DEFAULT_PRINTER_SETTINGS.paperWidth,
        hasPaperCutter: Boolean(src.hasPaperCutter),
        printMode: PRINT_MODES.includes(src.printMode) ? src.printMode : DEFAULT_PRINTER_SETTINGS.printMode,
        printerName: typeof src.printerName === 'string' ? src.printerName : '',
        usbVendorId: Number.isInteger(src.usbVendorId) ? src.usbVendorId : null,
        usbProductId: Number.isInteger(src.usbProductId) ? src.usbProductId : null,
        baudRate: SERIAL_BAUD_RATES.includes(Number(src.baudRate)) ? Number(src.baudRate) : 9600,
    };
}

export function readPrinterSettings(storage = typeof window !== 'undefined' ? window.localStorage : null) {
    if (!storage) return { ...DEFAULT_PRINTER_SETTINGS };
    try {
        const raw = storage.getItem(PRINTER_SETTINGS_KEY);
        if (raw) return normalizePrinterSettings(JSON.parse(raw));
        // Fall back to legacy billFormat if it was already set to a thermal width.
        const legacy = storage.getItem(BILL_FORMAT_KEY);
        if (PAPER_WIDTHS.includes(legacy)) {
            return normalizePrinterSettings({ paperWidth: legacy });
        }
    } catch {
        /* ignore malformed storage */
    }
    return { ...DEFAULT_PRINTER_SETTINGS };
}

export function savePrinterSettings(settings, storage = typeof window !== 'undefined' ? window.localStorage : null) {
    const next = normalizePrinterSettings(settings);
    if (storage) {
        try {
            storage.setItem(PRINTER_SETTINGS_KEY, JSON.stringify(next));
            storage.setItem(BILL_FORMAT_KEY, next.paperWidth);
        } catch {
            /* private browsing or quota exceeded */
        }
    }
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new CustomEvent(PRINTER_SETTINGS_EVENT, { detail: next }));
    }
    return next;
}

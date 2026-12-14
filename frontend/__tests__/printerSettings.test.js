import {
    DEFAULT_PRINTER_SETTINGS,
    normalizePrinterSettings,
    readPrinterSettings,
    savePrinterSettings,
} from '../src/shared/invoice/printerSettings.js';
import {
    buildEscPosBill,
    buildEscPosTestSlip,
    sanitizeEscPosText,
    THERMAL_COLS,
} from '../src/shared/invoice/escposPrinter.js';

function createMemoryStorage() {
    const store = new Map();
    return {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
    };
}

function hasCutCommand(bytes) {
    // GS V 66 0 -> [0x1D, 0x56, 0x42, 0x00]
    for (let i = 0; i <= bytes.length - 4; i += 1) {
        if (bytes[i] === 0x1d && bytes[i + 1] === 0x56 && bytes[i + 2] === 0x42 && bytes[i + 3] === 0x00) {
            return true;
        }
    }
    return false;
}

function decodeAscii(bytes) {
    return Array.from(bytes)
        .filter((b) => (b >= 0x20 && b <= 0x7e) || b === 0x0a)
        .map((b) => String.fromCharCode(b))
        .join('');
}

describe('printerSettings', () => {
    test('defaults to 80mm, cutter off, browser mode', () => {
        const storage = createMemoryStorage();
        expect(readPrinterSettings(storage)).toEqual(DEFAULT_PRINTER_SETTINGS);
    });

    test('saves and reads 58mm POS58L settings and syncs legacy billFormat', () => {
        const storage = createMemoryStorage();
        savePrinterSettings(
            {
                paperWidth: '58mm',
                hasPaperCutter: false,
                printMode: 'usb',
                printerName: 'POS58L Thermal',
                usbVendorId: 0x0416,
                usbProductId: 0x5011,
                baudRate: 115200,
            },
            storage,
        );

        const loaded = readPrinterSettings(storage);
        expect(loaded.paperWidth).toBe('58mm');
        expect(loaded.hasPaperCutter).toBe(false);
        expect(loaded.printMode).toBe('usb');
        expect(loaded.printerName).toBe('POS58L Thermal');
        expect(loaded.baudRate).toBe(115200);
        expect(storage.getItem('zoogno.billFormat')).toBe('58mm');
    });

    test('normalizes invalid values safely', () => {
        const norm = normalizePrinterSettings({ paperWidth: 'letter', printMode: 'fax', baudRate: 1234 });
        expect(norm.paperWidth).toBe('80mm');
        expect(norm.printMode).toBe('browser');
        expect(norm.baudRate).toBe(9600);
    });
});

describe('escposPrinter', () => {
    const sampleBill = {
        brand: { name: 'Zoogno' },
        title: 'TAX INVOICE',
        orderId: 'ORD-1001',
        invoice: { documentNo: 'INV-2026-01', issuedAt: '2026-12-14T10:00:00.000Z' },
        merchant: { label: 'Sold by', name: 'Fresh Mart', gstin: '27ABCDE1234F1Z5' },
        customer: { name: 'Aarav', address: '12 MG Road' },
        sections: [
            {
                heading: 'GOODS',
                supplierName: 'Fresh Mart',
                documentNo: 'INV-2026-01',
                issuedAt: '2026-12-14T10:00:00.000Z',
                showTax: true,
                lines: [
                    { description: 'Organic Apples 1kg', quantity: 2, unitPrice: 120, gstRate: 5, taxableValue: 228.57, total: 240 },
                ],
                totals: { taxableValue: 228.57, cgst: 5.71, sgst: 5.72, total: 240 },
            },
        ],
        summary: [{ label: 'Items Total', amount: 240 }],
        grandTotal: 240,
        amountInWords: 'Rupees Two Hundred Forty Only',
        payment: { mode: 'UPI', status: 'PAID' },
    };

    test('normalizes rupee symbol and non-ASCII punctuation for CP437 printers', () => {
        expect(sanitizeEscPosText('₹240.00 – Paid · OK')).toBe('Rs.240.00 - Paid . OK');
    });

    test('omits paper cutter command when hasPaperCutter is false (POS58L)', () => {
        const bytes = buildEscPosBill(sampleBill, { paperWidth: '58mm', hasPaperCutter: false });
        expect(hasCutCommand(bytes)).toBe(false);
        const text = decodeAscii(bytes);
        expect(text).toContain('ORD-1001');
        expect(text).toContain('Rs.240.00');
        // 58mm rule is 32 dashes
        expect(text).toContain('-'.repeat(THERMAL_COLS['58mm']));
        expect(text).not.toContain('-'.repeat(THERMAL_COLS['80mm']));
    });

    test('emits paper cutter command when hasPaperCutter is true', () => {
        const bytes = buildEscPosBill(sampleBill, { paperWidth: '80mm', hasPaperCutter: true });
        expect(hasCutCommand(bytes)).toBe(true);
        const text = decodeAscii(bytes);
        expect(text).toContain('-'.repeat(THERMAL_COLS['80mm']));
    });

    test('test slip respects paper width and cutter toggle', () => {
        const noCut = buildEscPosTestSlip({ paperWidth: '58mm', hasPaperCutter: false, printerName: 'POS58L' });
        expect(hasCutCommand(noCut)).toBe(false);
        expect(decodeAscii(noCut)).toContain('58 mm (POS58L)');

        const withCut = buildEscPosTestSlip({ paperWidth: '80mm', hasPaperCutter: true, printerName: 'Epson' });
        expect(hasCutCommand(withCut)).toBe(true);
        expect(decodeAscii(withCut)).toContain('Auto cut');
    });
});

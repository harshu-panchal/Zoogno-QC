/**
 * escposPrinter.js - Pure ESC/POS byte builder + WebUSB / Web Serial transport for desktop thermal printers.
 *
 * Works in Chromium-based desktop browsers (Chrome, Edge) over HTTPS or localhost.
 * - WebUSB: direct USB thermal printers (e.g. POS58L, 80mm USB counter printers)
 * - Web Serial: USB-to-Serial or Bluetooth Classic SPP paired as a Windows/macOS COM port
 */

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

const CMD_INIT = [ESC, 0x40]; // ESC @
const CMD_ALIGN_LEFT = [ESC, 0x61, 0x00];
const CMD_ALIGN_CENTER = [ESC, 0x61, 0x01];
const CMD_BOLD_OFF = [ESC, 0x45, 0x00];
const CMD_BOLD_ON = [ESC, 0x45, 0x01];
const CMD_SIZE_NORMAL = [GS, 0x21, 0x00];
const CMD_SIZE_DOUBLE = [GS, 0x21, 0x11];
const CMD_PARTIAL_CUT = [GS, 0x56, 0x42, 0x00]; // GS V 66 0

export const THERMAL_COLS = {
    '58mm': 32,
    '80mm': 48,
};

/** Normalize text to printable ASCII so standard CP437 thermal printers don't print garbled bytes. */
export function sanitizeEscPosText(value) {
    return String(value ?? '')
        .replace(/₹/g, 'Rs.')
        .replace(/[–—]/g, '-')
        .replace(/[·•]/g, '.')
        .replace(/[“”]/g, '"')
        .replace(/[‘’]/g, "'")
        .replace(/[^\x20-\x7E\n]/g, ' ');
}

function encodeAscii(str) {
    const clean = sanitizeEscPosText(str);
    const out = new Uint8Array(clean.length);
    for (let i = 0; i < clean.length; i += 1) {
        out[i] = clean.charCodeAt(i) & 0x7f;
    }
    return out;
}

class EscPosBuilder {
    constructor(cols = 48) {
        this.cols = cols;
        this.chunks = [Uint8Array.from(CMD_INIT)];
    }

    raw(bytes) {
        this.chunks.push(Uint8Array.from(bytes));
        return this;
    }

    align(mode) {
        if (mode === 'center') return this.raw(CMD_ALIGN_CENTER);
        return this.raw(CMD_ALIGN_LEFT);
    }

    bold(on) {
        return this.raw(on ? CMD_BOLD_ON : CMD_BOLD_OFF);
    }

    doubleSize(on) {
        return this.raw(on ? CMD_SIZE_DOUBLE : CMD_SIZE_NORMAL);
    }

    line(text = '') {
        const clean = sanitizeEscPosText(text).replace(/\n+/g, ' ').trim();
        if (!clean) {
            this.raw([LF]);
            return this;
        }
        // Word-wrap to column width
        const words = clean.split(/\s+/);
        let current = '';
        for (const word of words) {
            if (!current) {
                if (word.length <= this.cols) {
                    current = word;
                } else {
                    for (let i = 0; i < word.length; i += this.cols) {
                        const slice = word.slice(i, i + this.cols);
                        if (slice.length === this.cols) {
                            this.chunks.push(encodeAscii(slice), Uint8Array.from([LF]));
                        } else {
                            current = slice;
                        }
                    }
                }
            } else if (current.length + 1 + word.length <= this.cols) {
                current += ` ${word}`;
            } else {
                this.chunks.push(encodeAscii(current), Uint8Array.from([LF]));
                current = word.slice(0, this.cols);
                if (word.length > this.cols) {
                    for (let i = this.cols; i < word.length; i += this.cols) {
                        const slice = word.slice(i, i + this.cols);
                        if (slice.length === this.cols) {
                            this.chunks.push(encodeAscii(slice), Uint8Array.from([LF]));
                            current = '';
                        } else {
                            current = slice;
                        }
                    }
                }
            }
        }
        if (current) {
            this.chunks.push(encodeAscii(current), Uint8Array.from([LF]));
        }
        return this;
    }

    row(left, right) {
        const l = sanitizeEscPosText(left).replace(/\s+/g, ' ').trim();
        const r = sanitizeEscPosText(right).replace(/\s+/g, ' ').trim();
        const minGap = 1;
        const maxLeft = Math.max(4, this.cols - r.length - minGap);
        const leftPart = l.length > maxLeft ? `${l.slice(0, maxLeft - 1)}.` : l;
        const spaces = Math.max(minGap, this.cols - leftPart.length - r.length);
        this.chunks.push(encodeAscii(`${leftPart}${' '.repeat(spaces)}${r}`), Uint8Array.from([LF]));
        return this;
    }

    rule(char = '-') {
        this.chunks.push(encodeAscii(char.repeat(this.cols)), Uint8Array.from([LF]));
        return this;
    }

    feed(lines = 3) {
        this.raw(new Array(lines).fill(LF));
        return this;
    }

    cut(enabled) {
        if (enabled) this.raw(CMD_PARTIAL_CUT);
        return this;
    }

    build() {
        const total = this.chunks.reduce((sum, c) => sum + c.length, 0);
        const out = new Uint8Array(total);
        let offset = 0;
        for (const chunk of this.chunks) {
            out.set(chunk, offset);
            offset += chunk.length;
        }
        return out;
    }
}

const fmtMoney = (v) =>
    Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtInr = (v) => `${Number(v) < 0 ? '-' : ''}Rs.${fmtMoney(Math.abs(Number(v || 0)))}`;
const fmtDate = (d) =>
    d
        ? new Date(d).toLocaleString('en-IN', {
              day: '2-digit',
              month: 'short',
              year: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
          })
        : '';

/**
 * Build raw ESC/POS bytes for one bill (or array of bills) from GET /orders/:id/bill.
 */
export function buildEscPosBill(billOrBills, { paperWidth = '80mm', hasPaperCutter = false } = {}) {
    const bills = (Array.isArray(billOrBills) ? billOrBills : [billOrBills]).filter(Boolean);
    const cols = THERMAL_COLS[paperWidth] || THERMAL_COLS['80mm'];
    const b = new EscPosBuilder(cols);

    bills.forEach((bill, idx) => {
        if (idx > 0) {
            b.feed(2).rule('-').feed(1);
        }
        const m = bill.merchant || {};
        const c = bill.customer || {};

        b.align('center').bold(true).doubleSize(true).line(bill.brand?.name || 'ZOOGNO').doubleSize(false).bold(false);
        if (bill.zoogno?.legalName) b.line(bill.zoogno.legalName);
        if (bill.zoogno?.gstin) b.line(`GSTIN ${bill.zoogno.gstin}`);
        if (bill.zoogno?.fssai) b.line(`FSSAI ${bill.zoogno.fssai}`);
        if (bill.zoogno?.address) b.line(bill.zoogno.address);

        b.rule('-').bold(true).line(bill.title || 'TAX INVOICE').bold(false).rule('-');

        b.align('left');
        if (bill.invoice?.documentNo) b.row('Invoice No.', bill.invoice.documentNo);
        if (bill.invoice?.issuedAt) b.row('Date', fmtDate(bill.invoice.issuedAt));
        if (bill.orderId) b.row('Order ID', bill.orderId);
        b.rule('-');

        if (m.label || m.name) {
            if (m.label) b.line(m.label);
            if (m.name) b.bold(true).line(m.name).bold(false);
            if (m.address) b.line(m.address);
            if (m.gstin) b.line(`GSTIN ${m.gstin}`);
            if (m.fssai) b.line(`FSSAI ${m.fssai}`);
        }
        if (c.name) {
            b.line('Billed to:');
            b.bold(true).line(c.name).bold(false);
            if (c.address) b.line(c.address);
            if (bill.placeOfSupply) b.line(`Place of supply: ${bill.placeOfSupply}`);
        }

        for (const sec of bill.sections || []) {
            const t = sec.totals || {};
            b.rule('-').align('center').bold(true).line(`${sec.heading || ''}${sec.status === 'CANCELLED' ? ' - CANCELLED' : ''}`).bold(false).align('left');
            if (sec.supplierName) b.line(sec.supplierName);
            if (sec.supplierGstin) b.line(`GSTIN ${sec.supplierGstin}`);
            if (sec.documentNo) b.line(`No. ${sec.documentNo} ${fmtDate(sec.issuedAt)}`);
            b.rule('-');

            for (const l of sec.lines || []) {
                b.bold(true).line(l.description).bold(false);
                const qtyLine = `${l.quantity} x ${fmtMoney(l.unitPrice)}${l.discount ? ` - ${fmtMoney(l.discount)}` : ''}`;
                b.row(qtyLine, fmtMoney(l.total));
                if (sec.showTax) {
                    const meta = [l.hsnSac && `HSN ${l.hsnSac}`, `GST ${Number(l.gstRate || 0)}%`, `Taxable ${fmtMoney(l.taxableValue)}`]
                        .filter(Boolean)
                        .join(' . ');
                    if (meta) b.line(meta);
                }
            }

            b.rule('-');
            b.row('Taxable value', fmtMoney(t.taxableValue));
            if (sec.showTax) {
                if (Number(t.cgst)) b.row('CGST', fmtMoney(t.cgst));
                if (Number(t.sgst)) b.row('SGST', fmtMoney(t.sgst));
                if (Number(t.igst)) b.row('IGST', fmtMoney(t.igst));
            }
            b.bold(true).row('Total', fmtMoney(t.total)).bold(false);
        }

        b.rule('=');
        for (const r of bill.summary || []) {
            b.row(r.label, fmtInr(r.amount));
        }
        b.rule('-').bold(true).row('GRAND TOTAL', fmtInr(bill.grandTotal)).bold(false).rule('-');
        if (bill.amountInWords) b.line(bill.amountInWords);

        b.rule('-');
        if (bill.payment?.mode) b.row('Payment', bill.payment.mode);
        if (bill.payment?.status) b.row('Status', bill.payment.status);
        b.rule('-');

        for (const f of bill.footnotes || []) {
            b.line(f);
        }
        b.align('center');
        if (bill.signatory?.forName) b.line(`For ${bill.signatory.forName}`);
        if (bill.signatory?.label) b.bold(true).line(bill.signatory.label).bold(false);
        b.line('Computer-generated invoice');
    });

    b.feed(4).cut(hasPaperCutter);
    return b.build();
}

/**
 * Build a short ESC/POS test slip to verify paper width and cutter behavior.
 */
export function buildEscPosTestSlip({ paperWidth = '80mm', hasPaperCutter = false, printerName = '' } = {}) {
    const cols = THERMAL_COLS[paperWidth] || THERMAL_COLS['80mm'];
    const b = new EscPosBuilder(cols);
    b.align('center')
        .bold(true)
        .doubleSize(true)
        .line('ZOOGNO')
        .doubleSize(false)
        .line('PRINTER TEST SLIP')
        .bold(false)
        .rule('-')
        .align('left')
        .row('Paper width', paperWidth === '58mm' ? '58 mm (POS58L)' : '80 mm')
        .row('Columns', `${cols} chars`)
        .row('Paper cutter', hasPaperCutter ? 'ON (Auto cut)' : 'OFF (Manual tear)')
        .row('Printer', printerName || 'Direct ESC/POS')
        .row('Time', fmtDate(new Date()))
        .rule('-')
        .line('12345678901234567890123456789012'.slice(0, cols))
        .align('center')
        .line('Alignment & width OK')
        .feed(4)
        .cut(hasPaperCutter);
    return b.build();
}

// ── Browser Hardware Transports (WebUSB / Web Serial) ────────────────────────

export const supportsWebUsb = () => typeof navigator !== 'undefined' && Boolean(navigator.usb);
export const supportsWebSerial = () => typeof navigator !== 'undefined' && Boolean(navigator.serial);

export async function getAuthorizedUsbPrinters() {
    if (!supportsWebUsb()) return [];
    try {
        return await navigator.usb.getDevices();
    } catch {
        return [];
    }
}

export async function getAuthorizedSerialPorts() {
    if (!supportsWebSerial()) return [];
    try {
        return await navigator.serial.getPorts();
    } catch {
        return [];
    }
}

export function formatUsbDeviceName(device) {
    if (!device) return 'USB Thermal Printer';
    const parts = [device.manufacturerName, device.productName].filter(Boolean);
    if (parts.length) return parts.join(' ');
    const vid = device.vendorId ? `0x${device.vendorId.toString(16).padStart(4, '0')}` : '';
    const pid = device.productId ? `0x${device.productId.toString(16).padStart(4, '0')}` : '';
    return vid && pid ? `USB Printer (${vid}:${pid})` : 'USB Thermal Printer';
}

// The device/port the user picked this session. Preferred over "the first authorized one", so an
// old pairing (a previous printer, a dead COM port) never hijacks the print.
let pickedUsbDevice = null;
let pickedSerialPort = null;

export async function requestUsbPrinter() {
    if (!supportsWebUsb()) {
        throw new Error('WebUSB is not supported in this browser. Use Chrome or Edge on desktop.');
    }
    const device = await navigator.usb.requestDevice({ filters: [] });
    pickedUsbDevice = device;
    return {
        printerName: formatUsbDeviceName(device),
        usbVendorId: device.vendorId ?? null,
        usbProductId: device.productId ?? null,
    };
}

export async function requestSerialPrinter() {
    if (!supportsWebSerial()) {
        throw new Error('Web Serial is not supported in this browser. Use Chrome or Edge on desktop.');
    }
    const port = await navigator.serial.requestPort();
    pickedSerialPort = port;
    const info = typeof port.getInfo === 'function' ? port.getInfo() : {};
    const label =
        info.usbVendorId && info.usbProductId
            ? `Serial Printer (0x${info.usbVendorId.toString(16)}:0x${info.usbProductId.toString(16)})`
            : 'Serial / Bluetooth COM Printer';
    return {
        printerName: label,
        usbVendorId: info.usbVendorId ?? null,
        usbProductId: info.usbProductId ?? null,
    };
}

const USB_PRINTER_CLASS = 7;

// Prefer the printer-class interface (class 7); a composite device may also expose other bulk-out
// endpoints (storage, serial) that are not the printer.
function findUsbBulkOutEndpoint(device) {
    const config = device.configuration;
    if (!config) return null;
    let fallback = null;
    for (const iface of config.interfaces || []) {
        for (const alt of iface.alternates || []) {
            for (const ep of alt.endpoints || []) {
                if (ep.direction === 'out' && ep.type === 'bulk') {
                    const found = { interfaceNumber: iface.interfaceNumber, alternateSetting: alt.alternateSetting, endpointNumber: ep.endpointNumber };
                    if (alt.interfaceClass === USB_PRINTER_CLASS) return found;
                    if (!fallback) fallback = found;
                }
            }
        }
    }
    return fallback;
}

/** Turn the browser's terse USB / serial errors into something the user can act on. */
export function explainPrinterError(err, mode) {
    const name = err?.name || '';
    const msg = String(err?.message || '');
    if (err?.isPrinterError) return err;
    let text = msg || 'Could not talk to the printer.';
    if (mode === 'usb') {
        if (name === 'SecurityError' || /access denied|unable to claim|claimInterface|protected/i.test(msg)) {
            text =
                'The browser cannot take control of this USB printer. On Windows the printer\'s own driver is holding it: ' +
                'install the WinUSB driver for it (e.g. with Zadig), or switch to Browser Print. Also close other tabs/apps using the printer.';
        } else if (name === 'NetworkError' || /transfer|disconnected|unable to open/i.test(msg)) {
            text = 'USB printer did not respond. Check the cable and power, then reconnect it in Printer Settings.';
        } else if (name === 'NotFoundError') {
            text = 'USB printer not found. Reconnect it in Printer Settings.';
        }
    } else if (mode === 'serial') {
        if (/failed to open serial port/i.test(msg) || name === 'NetworkError') {
            text =
                'Could not open the COM port. Make sure the printer is on and paired, that no other app is using the port, ' +
                'and that the right COM port was picked (Bluetooth printers often add two COM ports: use the outgoing one).';
        } else if (name === 'NotFoundError') {
            text = 'Serial printer not found. Reconnect it in Printer Settings.';
        }
    }
    const wrapped = new Error(text);
    wrapped.isPrinterError = true;
    wrapped.cause = err;
    return wrapped;
}

async function writeUsbBytes(bytes, settings) {
    const devices = await getAuthorizedUsbPrinters();
    const device =
        (pickedUsbDevice && devices.includes(pickedUsbDevice) ? pickedUsbDevice : null) ||
        devices.find(
            (d) =>
                (settings.usbVendorId == null || d.vendorId === settings.usbVendorId) &&
                (settings.usbProductId == null || d.productId === settings.usbProductId),
        ) || devices[0];

    if (!device) {
        throw new Error('No authorized USB printer found. Open Printer Settings and click "Connect USB printer".');
    }

    await device.open();
    try {
        if (!device.configuration) {
            await device.selectConfiguration(1);
        }
        const target = findUsbBulkOutEndpoint(device);
        if (!target) {
            throw new Error('Connected USB device does not expose a thermal printer bulk-out endpoint.');
        }
        await device.claimInterface(target.interfaceNumber);
        try {
            if (target.alternateSetting) {
                await device.selectAlternateInterface(target.interfaceNumber, target.alternateSetting);
            }
            const CHUNK = 4096;
            for (let i = 0; i < bytes.length; i += CHUNK) {
                const result = await device.transferOut(target.endpointNumber, bytes.slice(i, i + CHUNK));
                if (result?.status && result.status !== 'ok') {
                    throw new Error(`USB transfer failed (${result.status}). The printer may be out of paper, cover open or busy.`);
                }
            }
        } finally {
            await device.releaseInterface(target.interfaceNumber).catch(() => {});
        }
    } finally {
        await device.close().catch(() => {});
    }
}

async function writeSerialBytes(bytes, settings) {
    const ports = await getAuthorizedSerialPorts();
    const port =
        (pickedSerialPort && ports.includes(pickedSerialPort) ? pickedSerialPort : null) ||
        ports.find((p) => {
            const info = typeof p.getInfo === 'function' ? p.getInfo() : {};
            return (
                (settings.usbVendorId == null || info.usbVendorId === settings.usbVendorId) &&
                (settings.usbProductId == null || info.usbProductId === settings.usbProductId)
            );
        }) || ports[0];

    if (!port) {
        throw new Error('No authorized Serial/Bluetooth COM printer found. Open Printer Settings and click "Connect COM port".');
    }

    const baudRate = Number(settings.baudRate) || 9600;
    try {
        await port.open({ baudRate });
    } catch (err) {
        // A previous attempt left the port open: reuse it instead of failing.
        if (!(err?.name === 'InvalidStateError' && port.writable)) throw err;
    }
    const writer = port.writable.getWriter();
    try {
        await writer.write(bytes);
    } finally {
        writer.releaseLock();
        await port.close().catch(() => {});
    }
}

export async function sendEscPosBytes(bytes, settings) {
    if (settings?.printMode === 'usb') {
        try {
            await writeUsbBytes(bytes, settings);
        } catch (err) {
            throw explainPrinterError(err, 'usb');
        }
        return;
    }
    if (settings?.printMode === 'serial') {
        try {
            await writeSerialBytes(bytes, settings);
        } catch (err) {
            throw explainPrinterError(err, 'serial');
        }
        return;
    }
    throw new Error('Direct ESC/POS printing requires USB or Serial mode.');
}

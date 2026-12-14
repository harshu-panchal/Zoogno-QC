import axiosInstance from '@core/api/axios';
import { buildEscPosBill, buildEscPosTestSlip, sendEscPosBytes } from './escposPrinter';
import { readPrinterSettings } from './printerSettings';
import { renderBillHtml, THERMAL_PAPER } from './renderBillHtml';

/**
 * Fetch the order's bill. Resolves to the server's answer: { available: true, ...bill } or
 * { available: false, reason, canIssue? }. `issue`: seller/admin printing before pickup.
 */
export async function fetchOrderBill(orderId, { issue = false } = {}) {
    const res = await axiosInstance.get(`/orders/${encodeURIComponent(String(orderId))}/bill`, {
        params: issue ? { issue: 1 } : undefined,
    });
    return res?.data?.result || { available: false };
}

const waitForImages = (doc, timeoutMs = 3000) =>
    Promise.race([
        Promise.all(
            Array.from(doc.images || []).map((img) =>
                img.complete ? null : new Promise((resolve) => { img.onload = resolve; img.onerror = resolve; }),
            ),
        ),
        new Promise((resolve) => setTimeout(resolve, timeoutMs)),
    ]);

const A4_MARGIN_MM = 12;

/**
 * An off-screen frame holding the bill, laid out at the paper's width so what is measured,
 * printed or captured is exactly what comes out of the printer.
 */
async function loadBillFrame(bill, format) {
    const thermal = THERMAL_PAPER[format];
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    Object.assign(frame.style, {
        position: 'fixed',
        left: '-10000px',
        top: '0',
        width: thermal ? `${thermal.paperMm}mm` : `${210 - 2 * A4_MARGIN_MM}mm`,
        height: '1000px',
        border: '0',
        background: '#fff',
    });
    document.body.appendChild(frame);
    const doc = frame.contentWindow.document;
    doc.open();
    doc.write(renderBillHtml(bill, format));
    doc.close();
    await waitForImages(doc);
    // The frame as tall as the bill, so nothing below it is measured, printed or captured.
    frame.style.height = `${Math.ceil(doc.body.getBoundingClientRect().bottom) + 1}px`;
    // Thermal: the page is the slip's height once images are in (renderBillHtml.js).
    if (typeof frame.contentWindow.__fitBillPage === 'function') frame.contentWindow.__fitBillPage();
    return { frame, doc };
}

const safeName = (v) => String(v || 'bill').replace(/[^A-Za-z0-9._-]+/g, '-');

/**
 * Print the bill (or several, for bulk printing).
 * When a thermal size (58mm/80mm) is chosen and direct USB/Serial ESC/POS mode is enabled in
 * Printer Settings, sends raw ESC/POS bytes directly to the printer (silent, no browser dialog).
 * Otherwise prints through the browser's print dialog.
 */
export async function printBillHtml(bill, format = 'a4', { forceBrowser = false } = {}) {
    const settings = readPrinterSettings();
    const isThermal = Boolean(THERMAL_PAPER[format]);
    if (!forceBrowser && isThermal && settings.printMode !== 'browser') {
        const bytes = buildEscPosBill(bill, {
            paperWidth: format,
            hasPaperCutter: settings.hasPaperCutter,
        });
        await sendEscPosBytes(bytes, settings);
        return;
    }

    const { frame } = await loadBillFrame(bill, format);

    const cleanup = () => setTimeout(() => frame.remove(), 500);
    frame.contentWindow.addEventListener('afterprint', cleanup, { once: true });
    frame.contentWindow.focus();
    frame.contentWindow.print();
    // Some browsers never fire afterprint; never leave the frame behind.
    setTimeout(() => frame.isConnected && frame.remove(), 60000);
}

/**
 * Print a sample test slip using the provided (or saved) printer settings.
 */
export async function printThermalTestSlip(customSettings) {
    const settings = customSettings || readPrinterSettings();
    const width = THERMAL_PAPER[settings.paperWidth] ? settings.paperWidth : '80mm';

    if (settings.printMode === 'usb' || settings.printMode === 'serial') {
        const bytes = buildEscPosTestSlip({
            paperWidth: width,
            hasPaperCutter: Boolean(settings.hasPaperCutter),
            printerName: settings.printerName,
        });
        await sendEscPosBytes(bytes, settings);
        return;
    }

    const sampleBill = {
        brand: { name: 'ZOOGNO' },
        title: 'PRINTER TEST SLIP',
        orderId: 'TEST-PRINT',
        invoice: { documentNo: `TEST-${width.toUpperCase()}`, issuedAt: new Date().toISOString() },
        merchant: { label: 'Printer configuration', name: settings.printerName || 'Browser Print Dialog' },
        sections: [
            {
                heading: 'TEST RECEIPT',
                supplierName: `Paper width: ${width === '58mm' ? '58 mm (POS58L)' : '80 mm'}`,
                documentNo: 'ALIGN-OK',
                issuedAt: new Date().toISOString(),
                showTax: false,
                lines: [
                    { description: 'Sample Item 1 (Width Check)', quantity: 1, unitPrice: 100, total: 100 },
                    { description: 'Sample Item 2 (Tear / Cut)', quantity: 2, unitPrice: 50, total: 100 },
                ],
                totals: { taxableValue: 200, total: 200 },
            },
        ],
        summary: [{ label: 'Test Total', amount: 200 }],
        grandTotal: 200,
        amountInWords: 'Rupees Two Hundred Only',
        payment: { mode: 'TEST', status: settings.hasPaperCutter ? 'Auto-cutter ON' : 'Manual tear-off' },
        footnotes: ['If this slip fits neatly inside the paper edges, your width setting is ready.'],
    };

    await printBillHtml(sampleBill, width, { forceBrowser: true });
}

// A PDF page can be at most 200 inches (5080 mm) long; a thermal slip longer than this (hundreds
// of lines) continues on a further page instead of being cut.
export const MAX_THERMAL_PAGE_MM = 5000;
// Browser canvas limits (Chrome: 32767 px a side, about 268 M pixels in all).
const MAX_CANVAS_SIDE = 32000;
const MAX_CANVAS_AREA = 250e6;

/** Highest fully white pixel row at or above `y` (within `range`), so a page never splits a line. */
function whiteRowAtOrAbove(ctx, width, y, range) {
    for (let row = y; row > y - range && row > 0; row -= 1) {
        const data = ctx.getImageData(0, row, width, 1).data;
        let white = true;
        for (let i = 0; i < data.length; i += 4) {
            if (data[i] < 245 || data[i + 1] < 245 || data[i + 2] < 245) { white = false; break; }
        }
        if (white) return row;
    }
    return y; // no gap found nearby (e.g. a picture): cut where the page ends
}

/**
 * The bill as a PDF (jsPDF document) at the chosen paper size - no print dialog, so it also works
 * on phones. A4: A4 pages with 12 mm margins. 80/58 mm: one page the paper's width and as long as
 * the slip, however long it is (beyond MAX_THERMAL_PAGE_MM, more pages of that length). Pages are
 * cut only at blank rows: no line is split or lost.
 */
export async function buildBillPdf(bill, format = 'a4') {
    const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')]);
    const { frame, doc } = await loadBillFrame(bill, format);
    try {
        const target = doc.documentElement; // the full paper width, side margins included
        const cssW = target.scrollWidth;
        const cssH = target.scrollHeight;
        const scale = Math.max(1, Math.min(3, Math.sqrt(MAX_CANVAS_AREA / (cssW * Math.min(cssH, MAX_CANVAS_SIDE)))));
        // A bill taller than one canvas allows is captured in vertical chunks, page by page.
        const chunkCss = Math.floor(MAX_CANVAS_SIDE / scale);

        const thermal = THERMAL_PAPER[format];
        const margin = thermal ? 0 : A4_MARGIN_MM;
        const pageW = thermal ? thermal.paperMm : 210;
        const contentW = pageW - 2 * margin;
        let pdf = null;

        // (A last sliver of a pixel or two is only the page edge: not a page of its own.)
        for (let top = 0; top < cssH - 2; ) {
            const lastChunk = top + chunkCss >= cssH;
            const canvas = await html2canvas(target, {
                scale,
                useCORS: true,
                backgroundColor: '#ffffff',
                windowWidth: cssW,
                windowHeight: cssH,
                y: top,
                height: Math.min(chunkCss, cssH - top),
            });
            const pxPerMm = canvas.width / contentW;
            const totalMm = canvas.height / pxPerMm;
            const maxContentMm = thermal ? Math.min(totalMm, MAX_THERMAL_PAGE_MM) : 297 - 2 * margin;
            const maxSlicePx = Math.floor(maxContentMm * pxPerMm);
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            // A chunk ends on a blank row, and the next chunk starts there: no line is split.
            const usedPx = lastChunk
                ? canvas.height
                : whiteRowAtOrAbove(ctx, canvas.width, canvas.height - 1, Math.floor(canvas.height / 4));

            for (let y = 0; y < usedPx; ) {
                let h = Math.min(maxSlicePx, usedPx - y);
                if (y + h < usedPx) {
                    const cut = whiteRowAtOrAbove(ctx, canvas.width, y + h, Math.floor(maxSlicePx / 4));
                    if (cut > y) h = cut - y;
                }
                const slice = document.createElement('canvas');
                slice.width = canvas.width;
                slice.height = h;
                const sctx = slice.getContext('2d');
                sctx.fillStyle = '#ffffff';
                sctx.fillRect(0, 0, slice.width, slice.height);
                sctx.drawImage(canvas, 0, y, canvas.width, h, 0, 0, canvas.width, h);
                const sliceMm = h / pxPerMm;
                if (sliceMm < 0.5 && pdf) { y += h; continue; }
                // Thermal pages are as long as their content; A4 pages are always A4.
                const pageFormat = thermal ? [pageW, sliceMm] : 'a4';
                // jsPDF orders the two sides by orientation: a short last slip is wider than tall.
                const orientation = thermal && sliceMm < pageW ? 'landscape' : 'portrait';
                if (!pdf) pdf = new jsPDF({ unit: 'mm', format: pageFormat, orientation, compress: true });
                else pdf.addPage(pageFormat, orientation);
                pdf.addImage(slice, 'PNG', margin, margin, contentW, sliceMm, undefined, 'FAST');
                y += h;
            }
            top += lastChunk ? chunkCss : Math.max(1, Math.floor(usedPx / scale));
        }
        return pdf;
    } finally {
        frame.remove();
    }
}

/** buildBillPdf, saved as Invoice_<number>_<size>.pdf. */
export async function downloadBillPdf(bill, format = 'a4') {
    const pdf = await buildBillPdf(bill, format);
    const first = Array.isArray(bill) ? bill[0] : bill;
    pdf.save(`Invoice_${safeName(first?.invoice?.documentNo || first?.orderId)}_${format}.pdf`);
}

const isMobileBrowser = () =>
    typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');

/**
 * Print a ready-made PDF (jsPDF document) straight away: the print dialog opens on the PDF, no
 * download step. Phones cannot print a PDF from inside a page, so there it is saved as before.
 */
export async function printPdfDoc(pdf, fileName = 'Invoice.pdf') {
    if (isMobileBrowser()) {
        pdf.save(fileName);
        return;
    }
    const url = URL.createObjectURL(pdf.output('blob'));
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    Object.assign(frame.style, { position: 'fixed', left: '-10000px', top: '0', width: '210mm', height: '297mm', border: '0' });
    const remove = () => {
        if (frame.isConnected) frame.remove();
        URL.revokeObjectURL(url);
    };
    await new Promise((resolve, reject) => {
        frame.onload = () => {
            // The browser's PDF viewer needs a moment after load before it can print.
            setTimeout(() => {
                try {
                    frame.contentWindow.focus();
                    frame.contentWindow.print();
                    resolve();
                } catch (err) {
                    reject(err);
                }
            }, 300);
        };
        frame.src = url;
        document.body.appendChild(frame);
    }).catch(() => {
        // A browser that will not print the frame: give the user the file instead.
        pdf.save(fileName);
    });
    setTimeout(remove, 60000);
}

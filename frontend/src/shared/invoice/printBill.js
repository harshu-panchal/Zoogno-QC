import axiosInstance from '@core/api/axios';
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
 * Print the bill (or several, for bulk printing) through the browser's print dialog. The page
 * is the paper size: A4, or 80/58 mm wide and as long as the slip (choose the thermal printer,
 * or "Save as PDF", in the dialog).
 */
export async function printBillHtml(bill, format = 'a4') {
    const { frame } = await loadBillFrame(bill, format);

    const cleanup = () => setTimeout(() => frame.remove(), 500);
    frame.contentWindow.addEventListener('afterprint', cleanup, { once: true });
    frame.contentWindow.focus();
    frame.contentWindow.print();
    // Some browsers never fire afterprint; never leave the frame behind.
    setTimeout(() => frame.isConnected && frame.remove(), 60000);
}

/**
 * The bill as a PDF (jsPDF document) at the chosen paper size - no print dialog, so it also works
 * on phones. A4: A4 pages with 12 mm margins. 80/58 mm: one page the paper's width and the
 * slip's length, as a thermal printer would print it.
 */
export async function buildBillPdf(bill, format = 'a4') {
    const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')]);
    const { frame, doc } = await loadBillFrame(bill, format);
    try {
        const target = doc.documentElement; // the full paper width, side margins included
        const canvas = await html2canvas(target, {
            scale: 3,
            useCORS: true,
            backgroundColor: '#ffffff',
            windowWidth: doc.documentElement.scrollWidth,
            windowHeight: doc.documentElement.scrollHeight,
        });
        const thermal = THERMAL_PAPER[format];
        let pdf;
        if (thermal) {
            const widthMm = thermal.paperMm;
            const heightMm = (canvas.height * widthMm) / canvas.width;
            pdf = new jsPDF({ unit: 'mm', format: [widthMm, heightMm], orientation: 'portrait', compress: true });
            pdf.addImage(canvas, 'PNG', 0, 0, widthMm, heightMm, undefined, 'FAST');
        } else {
            pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
            const contentW = 210 - 2 * A4_MARGIN_MM;
            const contentH = 297 - 2 * A4_MARGIN_MM;
            const pxPerMm = canvas.width / contentW;
            const pagePx = Math.floor(contentH * pxPerMm);
            for (let y = 0, page = 0; y < canvas.height; y += pagePx, page += 1) {
                const slice = document.createElement('canvas');
                slice.width = canvas.width;
                slice.height = Math.min(pagePx, canvas.height - y);
                const ctx = slice.getContext('2d');
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(0, 0, slice.width, slice.height);
                ctx.drawImage(canvas, 0, y, canvas.width, slice.height, 0, 0, canvas.width, slice.height);
                if (page > 0) pdf.addPage();
                pdf.addImage(slice, 'PNG', A4_MARGIN_MM, A4_MARGIN_MM, contentW, slice.height / pxPerMm, undefined, 'FAST');
            }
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

import axiosInstance from '@core/api/axios';
import { renderBillHtml } from './renderBillHtml';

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

/**
 * Print the bill (or several, for bulk printing) through the browser's print dialog from a
 * hidden frame, sized for the format (A4, or 58/80 mm thermal - pick the thermal printer and
 * "no margins" in the dialog).
 */
export async function printBillHtml(bill, format = 'a4') {
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    Object.assign(frame.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0' });
    document.body.appendChild(frame);
    const doc = frame.contentWindow.document;
    doc.open();
    doc.write(renderBillHtml(bill, format));
    doc.close();
    await waitForImages(doc);

    const cleanup = () => setTimeout(() => frame.remove(), 500);
    frame.contentWindow.addEventListener('afterprint', cleanup, { once: true });
    frame.contentWindow.focus();
    frame.contentWindow.print();
    // Some browsers never fire afterprint; never leave the frame behind.
    setTimeout(() => frame.isConnected && frame.remove(), 60000);
}

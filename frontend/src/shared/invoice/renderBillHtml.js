/**
 * renderBillHtml.js - turns the bill from GET /orders/:id/bill into a printable HTML page.
 *
 *   'a4'    full tax invoice with every column (customer download, admin)
 *   '80mm'  thermal slip, 72 mm printable width (restaurant counter printers)
 *   '58mm'  thermal slip, 48 mm printable width (small Bluetooth/USB printers)
 *
 * Pure: no DOM access, so it can be tested and reused (e.g. by the Flutter app later). Every
 * value is escaped. Nothing is calculated here: the server's bill already adds up.
 */

export const BILL_FORMATS = ['a4', '80mm', '58mm'];

const esc = (v) =>
    String(v ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

const money = (v) =>
    Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const inr = (v) => `${Number(v) < 0 ? '-' : ''}₹${money(Math.abs(Number(v || 0)))}`;
const pct = (v) => `${Number(v || 0)}%`;

const fmtDate = (d) =>
    d
        ? new Date(d).toLocaleString('en-IN', {
              day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
          })
        : '';

const kv = (label, value) => (value ? `<div class="kv"><span>${esc(label)}</span><b>${esc(value)}</b></div>` : '');

// ── A4 ───────────────────────────────────────────────────────────────────────

function a4Section(section) {
    const lines = section.lines || [];
    const any = (key) => lines.some((l) => Number(l[key]) !== 0);
    const cols = [
        { head: '#', cell: (_, i) => i + 1, cls: 'c' },
        { head: 'Item', cell: (l) => esc(l.description), cls: 'l' },
        section.showTax && { head: 'HSN/SAC', cell: (l) => esc(l.hsnSac), cls: 'c' },
        { head: 'Qty', cell: (l) => l.quantity, cls: 'r' },
        { head: 'Rate', cell: (l) => money(l.unitPrice), cls: 'r' },
        any('discount') && { head: 'Discount', cell: (l) => money(l.discount), cls: 'r' },
        { head: 'Taxable value', cell: (l) => money(l.taxableValue), cls: 'r' },
        section.showTax && { head: 'GST', cell: (l) => pct(l.gstRate), cls: 'r' },
        section.showTax && any('cgst') && { head: 'CGST', cell: (l) => money(l.cgst), cls: 'r' },
        section.showTax && any('sgst') && { head: 'SGST', cell: (l) => money(l.sgst), cls: 'r' },
        section.showTax && any('igst') && { head: 'IGST', cell: (l) => money(l.igst), cls: 'r' },
        { head: 'Total', cell: (l) => money(l.total), cls: 'r b' },
    ].filter(Boolean);
    const t = section.totals || {};
    const taxNote = section.showTax
        ? [t.cgst && `CGST ${inr(t.cgst)}`, t.sgst && `SGST ${inr(t.sgst)}`, t.igst && `IGST ${inr(t.igst)}`].filter(Boolean).join(' · ')
        : '';

    return `
    <section class="doc">
      <div class="doc-head">
        <div>
          <div class="doc-title">${esc(section.heading)}${section.status === 'CANCELLED' ? ' <span class="cancel">CANCELLED</span>' : ''}</div>
          <div class="muted">${esc(section.supplierName)}${section.supplierGstin ? ` · GSTIN ${esc(section.supplierGstin)}` : ''}</div>
        </div>
        <div class="r">
          <div><span class="muted">No.</span> <b>${esc(section.documentNo)}</b></div>
          <div class="muted">${esc(fmtDate(section.issuedAt))}</div>
        </div>
      </div>
      <table>
        <thead><tr>${cols.map((c) => `<th class="${c.cls}">${c.head}</th>`).join('')}</tr></thead>
        <tbody>${lines
            .map((l, i) => `<tr>${cols.map((c) => `<td class="${c.cls}">${c.cell(l, i)}</td>`).join('')}</tr>`)
            .join('')}</tbody>
      </table>
      <div class="doc-foot">
        <span class="muted">Taxable value ${inr(t.taxableValue)}${taxNote ? ` · ${taxNote}` : ''}</span>
        <b>${inr(t.total)}</b>
      </div>
    </section>`;
}

function summaryRows(bill, { compact = false } = {}) {
    return (bill.summary || [])
        .map(
            (r) => `<div class="row${r.tax ? ' tax' : ''}${compact ? '' : ' wide'}"><span>${esc(r.label)}</span><span>${inr(r.amount)}</span></div>`,
        )
        .join('');
}

function renderA4(bill) {
    const m = bill.merchant || {};
    const c = bill.customer || {};
    return `
    <header class="top">
      <div class="brand">
        ${bill.brand?.logoUrl ? `<img src="${esc(bill.brand.logoUrl)}" alt="" />` : ''}
        <div>
          <div class="brand-name">${esc(bill.brand?.name)}</div>
          <div class="muted">${esc(bill.zoogno?.legalName)}</div>
          ${bill.zoogno?.gstin ? `<div class="muted">GSTIN ${esc(bill.zoogno.gstin)}</div>` : ''}
          ${bill.zoogno?.fssai ? `<div class="muted">FSSAI Lic. No. ${esc(bill.zoogno.fssai)}</div>` : ''}
          ${bill.zoogno?.address ? `<div class="muted">${esc(bill.zoogno.address)}</div>` : ''}
        </div>
      </div>
      <div class="r">
        <div class="title">${esc(bill.title)}</div>
        ${kv('Invoice No.', bill.invoice?.documentNo)}
        ${kv('Invoice date', fmtDate(bill.invoice?.issuedAt))}
        ${kv('Order ID', bill.orderId)}
      </div>
    </header>

    <div class="parties">
      <div>
        <div class="label">${esc(m.label)}</div>
        <div class="b">${esc(m.name)}</div>
        ${m.address ? `<div>${esc(m.address)}</div>` : ''}
        ${m.gstin ? `<div>GSTIN ${esc(m.gstin)}</div>` : ''}
        ${m.fssai ? `<div>FSSAI Lic. No. ${esc(m.fssai)}</div>` : ''}
      </div>
      <div>
        <div class="label">Billed to</div>
        <div class="b">${esc(c.name)}</div>
        ${c.address ? `<div>${esc(c.address)}</div>` : ''}
        ${c.phone ? `<div>${esc(c.phone)}</div>` : ''}
        ${bill.placeOfSupply ? `<div>Place of supply: <b>${esc(bill.placeOfSupply)}</b></div>` : ''}
      </div>
    </div>

    ${(bill.sections || []).map(a4Section).join('')}

    <div class="bottom">
      <div class="words">
        <div class="label">Amount in words</div>
        <div class="b">${esc(bill.amountInWords)}</div>
        <div class="pay">Payment mode: <b>${esc(bill.payment?.mode)}</b> · Payment status: <b>${esc(bill.payment?.status)}</b></div>
      </div>
      <div class="summary">
        ${summaryRows(bill)}
        <div class="row grand wide"><span>Grand total</span><span>${inr(bill.grandTotal)}</span></div>
      </div>
    </div>

    <div class="sign">
      <div class="muted small">${(bill.footnotes || []).map((f) => `<div>${esc(f)}</div>`).join('')}
        <div>This is a computer-generated invoice.</div></div>
      <div class="c">
        <div class="small">For ${esc(bill.signatory?.forName)}</div>
        ${bill.signatory?.signatureUrl ? `<img class="signature" src="${esc(bill.signatory.signatureUrl)}" alt="" />` : '<div class="sig-space"></div>'}
        <div class="small b">${esc(bill.signatory?.label)}</div>
      </div>
    </div>`;
}

const A4_CSS = `
@page { size: A4; margin: 12mm; }
* { box-sizing: border-box; }
body { font-family: Arial, Helvetica, sans-serif; color: #111; font-size: 11px; margin: 0; }
.muted { color: #555; } .small { font-size: 9.5px; } .b { font-weight: 700; }
.l { text-align: left; } .r { text-align: right; } .c { text-align: center; }
.top { display: flex; justify-content: space-between; gap: 16px; border-bottom: 2px solid #111; padding-bottom: 10px; }
.brand { display: flex; gap: 10px; align-items: flex-start; }
.brand img { height: 48px; width: auto; }
.brand-name { font-size: 18px; font-weight: 800; }
.title { font-size: 16px; font-weight: 800; letter-spacing: 1px; margin-bottom: 4px; }
.kv { display: flex; justify-content: flex-end; gap: 8px; } .kv span { color: #555; }
.parties { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; padding: 10px 0; border-bottom: 1px solid #ddd; }
.label { font-size: 9px; text-transform: uppercase; letter-spacing: .8px; color: #666; margin-bottom: 2px; }
.doc { margin-top: 12px; page-break-inside: avoid; }
.doc-head { display: flex; justify-content: space-between; align-items: flex-end; margin-bottom: 4px; }
.doc-title { font-size: 12.5px; font-weight: 800; }
.cancel { color: #b91c1c; border: 1px solid #b91c1c; padding: 0 4px; font-size: 10px; }
table { width: 100%; border-collapse: collapse; }
th { background: #f3f4f6; font-size: 9.5px; text-transform: uppercase; padding: 5px 4px; border: 1px solid #ddd; }
td { padding: 5px 4px; border: 1px solid #e5e7eb; vertical-align: top; }
.doc-foot { display: flex; justify-content: space-between; padding: 5px 4px; border: 1px solid #e5e7eb; border-top: 0; background: #fafafa; }
.bottom { display: grid; grid-template-columns: 1.3fr 1fr; gap: 16px; margin-top: 14px; }
.pay { margin-top: 8px; }
.summary .row { display: flex; justify-content: space-between; padding: 2px 0; }
.summary .tax { color: #444; }
.summary .grand { border-top: 2px solid #111; margin-top: 4px; padding-top: 5px; font-size: 14px; font-weight: 800; }
.sign { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; margin-top: 18px; }
.signature { height: 40px; margin: 4px 0; } .sig-space { height: 40px; }
`;

// ── Thermal (58 / 80 mm) ─────────────────────────────────────────────────────

function thermalSection(section) {
    const t = section.totals || {};
    const lines = (section.lines || [])
        .map((l) => {
            const meta = section.showTax
                ? [l.hsnSac && `HSN/SAC ${esc(l.hsnSac)}`, `GST ${pct(l.gstRate)}`].filter(Boolean).join(' · ')
                : '';
            return `
        <div class="item">
          <div class="name">${esc(l.description)}</div>
          <div class="row"><span>${l.quantity} x ${money(l.unitPrice)}${l.discount ? ` - ${money(l.discount)}` : ''}</span><span>${money(l.total)}</span></div>
          ${meta ? `<div class="meta">${meta} · Taxable ${money(l.taxableValue)}</div>` : ''}
        </div>`;
        })
        .join('');
    const taxes = section.showTax
        ? [['CGST', t.cgst], ['SGST', t.sgst], ['IGST', t.igst]]
              .filter(([, v]) => Number(v))
              .map(([k, v]) => `<div class="row meta"><span>${k}</span><span>${money(v)}</span></div>`)
              .join('')
        : '';
    return `
    <div class="sec">
      <div class="sec-head">${esc(section.heading)}${section.status === 'CANCELLED' ? ' - CANCELLED' : ''}</div>
      <div class="meta">${esc(section.supplierName)}${section.supplierGstin ? `<br/>GSTIN ${esc(section.supplierGstin)}` : ''}</div>
      <div class="meta">No. ${esc(section.documentNo)} · ${esc(fmtDate(section.issuedAt))}</div>
      <div class="rule"></div>
      ${lines}
      <div class="rule"></div>
      <div class="row meta"><span>Taxable value</span><span>${money(t.taxableValue)}</span></div>
      ${taxes}
      <div class="row b"><span>Total</span><span>${money(t.total)}</span></div>
    </div>`;
}

function renderThermal(bill) {
    const m = bill.merchant || {};
    const c = bill.customer || {};
    return `
    <div class="center">
      ${bill.brand?.logoUrl ? `<img class="logo" src="${esc(bill.brand.logoUrl)}" alt="" />` : ''}
      <div class="brand">${esc(bill.brand?.name)}</div>
      <div class="meta">${esc(bill.zoogno?.legalName)}</div>
      ${bill.zoogno?.gstin ? `<div class="meta">GSTIN ${esc(bill.zoogno.gstin)}</div>` : ''}
      ${bill.zoogno?.fssai ? `<div class="meta">FSSAI ${esc(bill.zoogno.fssai)}</div>` : ''}
      ${bill.zoogno?.address ? `<div class="meta">${esc(bill.zoogno.address)}</div>` : ''}
      <div class="title">${esc(bill.title)}</div>
    </div>
    <div class="row"><span>Invoice No.</span><b>${esc(bill.invoice?.documentNo)}</b></div>
    <div class="row"><span>Date</span><span>${esc(fmtDate(bill.invoice?.issuedAt))}</span></div>
    <div class="row"><span>Order ID</span><span>${esc(bill.orderId)}</span></div>
    <div class="rule"></div>
    <div class="label">${esc(m.label)}</div>
    <div class="b">${esc(m.name)}</div>
    ${m.address ? `<div class="meta">${esc(m.address)}</div>` : ''}
    ${m.gstin ? `<div class="meta">GSTIN ${esc(m.gstin)}</div>` : ''}
    ${m.fssai ? `<div class="meta">FSSAI ${esc(m.fssai)}</div>` : ''}
    <div class="label">Billed to</div>
    <div class="b">${esc(c.name)}</div>
    ${c.address ? `<div class="meta">${esc(c.address)}</div>` : ''}
    ${bill.placeOfSupply ? `<div class="meta">Place of supply: ${esc(bill.placeOfSupply)}</div>` : ''}
    ${(bill.sections || []).map(thermalSection).join('')}
    <div class="rule double"></div>
    ${summaryRows(bill, { compact: true })}
    <div class="row grand"><span>GRAND TOTAL</span><span>${inr(bill.grandTotal)}</span></div>
    <div class="meta words">${esc(bill.amountInWords)}</div>
    <div class="rule"></div>
    <div class="row"><span>Payment</span><span>${esc(bill.payment?.mode)}</span></div>
    <div class="row"><span>Status</span><span>${esc(bill.payment?.status)}</span></div>
    <div class="rule"></div>
    ${(bill.footnotes || []).map((f) => `<div class="meta">${esc(f)}</div>`).join('')}
    <div class="center sign">
      <div class="meta">For ${esc(bill.signatory?.forName)}</div>
      ${bill.signatory?.signatureUrl ? `<img class="signature" src="${esc(bill.signatory.signatureUrl)}" alt="" />` : '<div class="sig-space"></div>'}
      <div class="meta b">${esc(bill.signatory?.label)}</div>
      <div class="meta">Computer-generated invoice</div>
    </div>`;
}

// Paper width per thermal format, and the printable width inside it.
export const THERMAL_PAPER = { '80mm': { paperMm: 80, printableMm: 72, fontPx: 11 }, '58mm': { paperMm: 58, printableMm: 48, fontPx: 9.5 } };

/*
 * A thermal page is the paper width by the slip's own height. "size: 80mm auto" is not valid
 * CSS - browsers drop it and print on Letter/A4 - so the page starts as a valid 80 x 297 mm and
 * FIT_PAGE_SCRIPT (below) sets the height to the content once it is laid out: one strip, no
 * cut-off and no blank paper. Images have fixed heights so the layout cannot move after that.
 */
const thermalCss = (paperMm, printableMm, fontPx) => `
@page { size: ${paperMm}mm 297mm; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #fff; }
body { width: ${printableMm}mm; margin: 0 auto; padding: 3mm 0; font-family: 'Courier New', Courier, monospace;
  font-size: ${fontPx}px; line-height: 1.3; color: #000; -webkit-print-color-adjust: exact; }
.center { text-align: center; } .b { font-weight: 700; }
.logo { height: 12mm; width: auto; max-width: 60%; object-fit: contain; filter: grayscale(1); }
.brand { font-size: ${fontPx + 3}px; font-weight: 800; }
.title { font-size: ${fontPx + 1}px; font-weight: 800; letter-spacing: 1px; margin: 3px 0; border-top: 1px dashed #000; border-bottom: 1px dashed #000; padding: 2px 0; }
.label { margin-top: 4px; font-size: ${fontPx - 1}px; text-decoration: underline; }
.meta { font-size: ${fontPx - 1}px; }
.row { display: flex; justify-content: space-between; gap: 4px; }
.row span:last-child, .row b:last-child { text-align: right; white-space: nowrap; }
.rule { border-top: 1px dashed #000; margin: 4px 0; }
.rule.double { border-top: 3px double #000; }
.sec { margin-top: 6px; }
.sec-head { font-weight: 800; text-align: center; margin-top: 4px; }
.item { margin: 3px 0; page-break-inside: avoid; }
.item .name { font-weight: 700; word-break: break-word; }
.grand { font-size: ${fontPx + 2}px; font-weight: 800; border-top: 1px dashed #000; border-bottom: 1px dashed #000; padding: 2px 0; margin: 3px 0; }
.words { margin: 2px 0 4px; }
.sign { margin-top: 6px; }
.signature { height: 10mm; width: auto; max-width: 60%; object-fit: contain; filter: grayscale(1); } .sig-space { height: 10mm; }
`;

/** Sets the thermal page height to the content (see thermalCss). Exposed as window.__fitBillPage. */
const fitPageScript = (paperMm) => `<script>(function () {
  function fit() {
    // The bill's own bottom edge - not the window, which may be taller than the slip.
    var px = document.body.getBoundingClientRect().bottom + (window.scrollY || 0);
    var total = Math.ceil((px * 25.4) / 96) + 2;
    // A page can be at most 5000 mm (the PDF limit). A longer slip is split into equal pages,
    // each just long enough (with room for the browser to move a line to the next page), so
    // the printer never feeds blank paper.
    var pages = Math.ceil(total / 5000);
    var mm = pages === 1 ? total : Math.ceil(total / pages) + 20;
    document.getElementById('bill-page-size').textContent = '@page { size: ${paperMm}mm ' + mm + 'mm; margin: 0; }';
    return mm;
  }
  window.__fitBillPage = fit;
  fit();
  window.addEventListener('load', fit);
})();</script>`;

/**
 * Full HTML document for one bill, or several (bulk printing: each starts on a new page, or for
 * thermal, follows the previous slip after a cut line).
 */
export function renderBillHtml(billOrBills, format = 'a4') {
    const bills = (Array.isArray(billOrBills) ? billOrBills : [billOrBills]).filter(Boolean);
    const fmt = BILL_FORMATS.includes(format) ? format : 'a4';
    const css = fmt === 'a4' ? A4_CSS : thermalCss(THERMAL_PAPER[fmt].paperMm, THERMAL_PAPER[fmt].printableMm, THERMAL_PAPER[fmt].fontPx);
    const render = fmt === 'a4' ? renderA4 : renderThermal;
    const body = bills
        .map((bill) => `<article class="bill">${render(bill)}</article>`)
        .join(fmt === 'a4' ? '' : '<div class="cut">- - - - - - - - - - - - - -</div>');
    const title = bills.length === 1 ? bills[0].invoice?.documentNo || bills[0].orderId : `Bills (${bills.length})`;
    const shared = `.bill + .bill { ${fmt === 'a4' ? 'page-break-before: always;' : 'margin-top: 4mm;'} } .cut { text-align: center; margin: 4mm 0; }`;
    const thermal = THERMAL_PAPER[fmt];
    const fit = thermal ? `<style id="bill-page-size"></style>${fitPageScript(thermal.paperMm)}` : '';
    return `<!DOCTYPE html><html><head><meta charset="utf-8" /><title>${esc(title)}</title><style>${css}${shared}</style></head><body>${body}${fit}</body></html>`;
}

/* Cup and Go Stock Receive — same-to-same copy of the existing admin
 * stock system (cup-and-go-menu-clone/admin + backup admin, verified
 * identical stock functions 2026-12-14):
 *  - stockItemHeaders default: Brownies, Marshmallow, Crunchy Caramel,
 *    Brownies Caramel, Cookies New York, Magic Bar, Tiramisu,
 *    Cake Cream Caramel, Cookies S'mores
 *  - stockRecords: { 'YYYY-MM-DD': { itemName: qty } } daily receive
 *    entries, editable any date, blank/0 removes that item that day
 *  - Monthly Stock Sheet: Day x item matrix, '-' empty, blue values,
 *    TOTAL row, GRAND TOTAL units, ITEM WISE TOTAL pcs, Total Days /
 *    Total Items / Grand Total; lifetime archive (any month)
 *  - Monthly PDF: A4 landscape, dark/gold admin design, file
 *    Monthly_Stock_YYYY-MM.pdf (mobile/PWA big PDF, Admin only)
 *  - WhatsApp month text: same format as admin sendStockWhatsApp
 * Computer print is the only different format: small thermal
 * (72mm) item-wise totals for the selected month.
 * Browser + Node (UMD). No network, no secrets. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.CNGStockReceive = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const DEFAULT_HEADERS = ['Brownies', 'Marshmallow', 'Crunchy Caramel',
    'Brownies Caramel', 'Cookies New York', 'Magic Bar', 'Tiramisu',
    'Cake Cream Caramel', "Cookies S'mores"];
  const DEFAULT_THRESHOLD = 5;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function headersOf(v) {
    const list = (Array.isArray(v) ? v : []).map(String).filter(Boolean);
    return list.length ? list : DEFAULT_HEADERS.slice();
  }
  function recordsOf(v) {
    return (v && typeof v === 'object' && !Array.isArray(v)) ? v : {};
  }
  /* Catalog transport: headers+records ride one JSON string under
     stock.receive (live rules allow any stock child). */
  function pack(headers, records, threshold) {
    return JSON.stringify({ headers: headersOf(headers),
      records: recordsOf(records),
      threshold: Number(threshold) > 0 ? Number(threshold) : DEFAULT_THRESHOLD });
  }
  function unpack(v) {
    try {
      const o = typeof v === 'string' ? JSON.parse(v) : v;
      if (o && typeof o === 'object') return {
        headers: headersOf(o.headers), records: recordsOf(o.records),
        threshold: Number(o.threshold) > 0 ? Number(o.threshold) : DEFAULT_THRESHOLD };
    } catch (e) {}
    return { headers: DEFAULT_HEADERS.slice(), records: {},
      threshold: DEFAULT_THRESHOLD };
  }
  function monthly(headers, records, monthValue) {
    headers = headersOf(headers); records = recordsOf(records);
    const parts = String(monthValue || '').split('-').map(Number);
    const year = parts[0], month = parts[1];
    if (!Number.isInteger(year) || !Number.isInteger(month) ||
        month < 1 || month > 12) throw new Error('Invalid stock report month');
    const daysInMonth = new Date(year, month, 0).getDate();
    const totals = {}; headers.forEach(h => { totals[h] = 0; });
    let grandTotal = 0;
    const rows = [];
    for (let day = 1; day <= daysInMonth; day++) {
      const dateKey = year + '-' + String(month).padStart(2, '0') + '-' +
        String(day).padStart(2, '0');
      const data = records[dateKey] || {};
      const values = headers.map(h => {
        const qty = Number(data[h] || 0);
        if (qty > 0) { totals[h] += qty; grandTotal += qty; }
        return qty > 0 ? qty : '-';
      });
      rows.push({ day, dateKey, values,
        hasData: values.some(v => v !== '-') });
    }
    return { year, month, monthValue, daysInMonth, headers, rows, totals,
      grandTotal, activeDays: rows.filter(r => r.hasData).length };
  }

  /* Monthly sheet HTML — admin renderStockMonthlyTable design. */
  function sheetHTML(headers, records, monthValue, shopName) {
    const m = monthly(headers, records, monthValue);
    const thItems = m.headers.map(h =>
      '<th style="padding:5px 4px;border:1px solid #555;background:#7a1226;' +
      'font-size:11px;font-weight:700;min-width:70px;color:#fff;">' +
      esc(h) + '</th>').join('');
    let html = '<div style="text-align:center;margin-bottom:7px;padding:8px;' +
      'background:#fdf3f5;border-radius:10px;border:1px solid #f0dde2;">' +
      '<h3 style="margin:0;text-transform:uppercase;font-size:15px;color:#7a1226;">' +
      esc(shopName || 'CUP AND GO') + '</h3>' +
      '<p style="margin:2px 0;font-size:12px;color:#8a6a72;">Monthly Stock Report - ' +
      '<b style="color:#7a1226;">' + esc(monthValue) + '</b></p></div>' +
      '<div style="overflow-x:auto;max-height:52vh;overflow-y:auto;' +
      'border:1px solid #f0dde2;border-radius:8px;">' +
      '<table class="stock-table" style="width:100%;border-collapse:collapse;' +
      'color:#000;font-size:11px;text-align:center;background:#fff;">' +
      '<thead><tr style="background:#7a1226;">' +
      '<th style="padding:5px 4px;border:1px solid #555;min-width:45px;' +
      'background:#7a1226;color:#fff;font-weight:700;">Day</th>' +
      thItems + '</tr></thead><tbody>';
    m.rows.forEach(row => {
      const tds = row.values.map(val =>
        '<td style="border:1px solid #ddd;padding:3px 3px;' +
        (val !== '-' ? 'font-weight:bold;color:#1a73e8;' : 'color:#9a8a90;') +
        '">' + val + '</td>').join('');
      html += '<tr style="background:' + (row.hasData ? '#ffffff' : '#f9f9f9') +
        ';"><td style="font-weight:bold;border:1px solid #ddd;padding:3px 3px;' +
        'background:#f0f0f0;color:#333;">' + row.day + '</td>' + tds + '</tr>';
    });
    html += '<tr style="border-top:3px solid #000;background:#f8f8f8;">' +
      '<td style="font-weight:900;border:2px solid #000;padding:7px 4px;' +
      'background:#e8e8e8;font-size:14px;color:#000;">TOTAL</td>' +
      m.headers.map(h => '<td style="border:2px solid #000;padding:7px 3px;' +
        'font-weight:900;font-size:14px;color:#d9534f;background:#fff3f0;">' +
        (m.totals[h] > 0 ? m.totals[h] : '0') + '</td>').join('') + '</tr>';
    html += '<tr style="background:#7a1226;border-top:2px solid #000;">' +
      '<td style="font-weight:900;border:1px solid #000;padding:6px 4px;' +
      'color:#fff;background:#7a1226;font-size:14px;">GRAND TOTAL</td>' +
      '<td colspan="' + m.headers.length + '" style="font-weight:900;' +
      'border:1px solid #000;padding:6px 4px;color:#fff;background:#7a1226;' +
      'font-size:17px;text-align:center;">' + m.grandTotal + ' units</td></tr>';
    html += '</tbody></table></div>';
    const breakdown = m.headers.map(h =>
      '<span style="display:inline-block;background:#fdf3f5;padding:3px 9px;' +
      'margin:3px;border-radius:20px;font-size:12px;border:1px solid #e8ccd3;' +
      'color:#2b1218;"><b style="color:#7a1226;">' + esc(h) + ':</b> ' +
      m.totals[h] + ' pcs</span>').join('');
    html += '<div style="margin-top:8px;padding:9px;background:#fdf3f5;' +
      'border-radius:10px;border:1px solid #e8ccd3;">' +
      '<div style="font-size:14px;font-weight:700;color:#7a1226;' +
      'margin-bottom:6px;">ITEM WISE TOTAL:</div>' +
      '<div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:7px;">' +
      breakdown + '</div>' +
      '<div style="border-top:2px dashed #e8ccd3;padding-top:7px;display:flex;' +
      'justify-content:space-between;flex-wrap:wrap;gap:10px;font-size:13px;' +
      'color:#8a6a72;"><span><b style="color:#2b1218;">Total Days:</b> ' +
      m.daysInMonth + '</span><span><b style="color:#2b1218;">Total Items:</b> ' +
      m.headers.length + '</span><span style="font-size:15px;color:#7a1226;' +
      'font-weight:900;">GRAND TOTAL: ' + m.grandTotal + ' units</span></div></div>';
    return html;
  }

  /* Admin sendStockWhatsApp text, same format. */
  function whatsappText(headers, records, monthValue, shopName) {
    const m = monthly(headers, records, monthValue);
    let dailySummary = '';
    m.rows.forEach(row => {
      const items = [];
      let dayTotal = 0;
      m.headers.forEach((h, i) => {
        if (row.values[i] !== '-') {
          dayTotal += row.values[i]; items.push(h + ': ' + row.values[i]);
        }
      });
      if (dayTotal > 0)
        dailySummary += '📅 Day ' + row.day + ': ' + items.join(', ') +
          ' = ' + dayTotal + ' pcs\n';
    });
    let msg = '📊 ' + (shopName || 'CUP AND GO') + ' - Monthly Stock Sheet\n' +
      '📅 Month: ' + monthValue + '\n━━━━━━━━━━━━━━━━━━\n\n' +
      '📦 Daily Breakdown:\n' + (dailySummary || 'No entries') +
      '\n━━━━━━━━━━━━━━━━━━\n📈 ITEM WISE TOTAL:\n';
    m.headers.forEach(h => { msg += '• ' + h + ': ' + m.totals[h] + ' pcs\n'; });
    msg += '━━━━━━━━━━━━━━━━━━\n🎯 GRAND TOTAL: ' + m.grandTotal + ' units\n' +
      '📆 Active Days: ' + m.activeDays + '\n\n_Generated on ' +
      new Date().toLocaleString('en-US') + '_';
    return msg;
  }

  /* Computer small thermal print (64mm safe width): same monthly totals,
     item-wise, sized for the receipt printer. */
  function thermalHTML(headers, records, monthValue, shopName) {
    const m = monthly(headers, records, monthValue);
    const rows = m.headers.map(h =>
      '<div style="display:flex;justify-content:space-between;gap:8px;' +
      'padding:2px 0;border-bottom:1px dotted #999;font-size:13px;">' +
      '<span style="min-width:0;">' + esc(h) + '</span><b style="white-space:nowrap;flex:none;">' + m.totals[h] + ' pcs</b></div>').join('');
    return '<div style="width:64mm;max-width:64mm;box-sizing:border-box;padding:0 1.5mm;margin:0 auto;font-family:Arial,Helvetica,' +
      'sans-serif;color:#000;line-height:1.35;">' +
      '<h3 style="text-align:center;margin:0;font-size:17px;font-weight:900;' +
      'letter-spacing:1px;">' + esc((shopName || 'CUP AND GO').toUpperCase()) + '</h3>' +
      '<div style="text-align:center;font-size:12px;font-weight:900;">' +
      'Monthly Stock Sheet</div>' +
      '<div style="text-align:center;font-size:12px;">' + esc(monthValue) +
      '<br>' + new Date().toLocaleString('en-US') + '</div>' +
      '<hr style="border:0;border-top:3px double #000;margin:6px 0;">' +
      '<div style="display:flex;justify-content:space-between;font-size:12px;' +
      'font-weight:900;border-bottom:1px solid #000;padding:2px 0;">' +
      '<span>Item</span><span>Total</span></div>' + rows +
      '<div style="display:flex;justify-content:space-between;gap:6px;font-size:14px;' +
      'font-weight:900;border:2px solid #000;outline:1px solid #000;' +
      'outline-offset:2px;padding:5px 7px;margin:8px 2px;">' +
      '<span style="min-width:0;">GRAND TOTAL</span><span style="white-space:nowrap;flex:none;">' + m.grandTotal + ' units</span></div>' +
      '<div style="display:flex;justify-content:space-between;font-size:12px;">' +
      '<span>Total Days: ' + m.daysInMonth + '</span>' +
      '<span>Active Days: ' + m.activeDays + '</span></div>' +
      '<div style="text-align:center;font-size:11px;margin-top:4px;">' +
      'Total Items: ' + m.headers.length + '</div></div>';
  }

  function pdfLabel(value, fallback) {
    const text = String(value == null ? '' : value).replace(/[\r\n]+/g, ' ').trim();
    const ascii = text.replace(/[^\x20-\x7E]/g, '').trim();
    return ascii || fallback || '-';
  }

  /* Big A4-landscape PDF, admin buildStockMonthlyPDF design drawn
     on canvas (mm coordinates x6) -> JPEG pages -> minimal PDF.
     Browser only (needs document/canvas). */
  function monthlyPdfBytes(headers, records, monthValue, shopName, doc) {
    doc = doc || (typeof document !== 'undefined' ? document : null);
    if (!doc) throw new Error('canvas-unavailable');
    const m = monthly(headers, records, monthValue);
    if (!m.headers.length) throw new Error('No stock items configured');
    const pageW = 297, pageH = 210, margin = 10, contentW = pageW - margin * 2;
    const dayW = 18, S = 6; /* px per mm */
    const dark = '#1a1a2e', gold = '#f1c40f', ink = '#141414', muted = '#696969';
    const label = pdfLabel(shopName, 'Cup And Go');
    const maxItems = Math.max(1, Math.floor((contentW - dayW) / 28));
    const chunks = [];
    for (let i = 0; i < m.headers.length; i += maxItems)
      chunks.push(m.headers.slice(i, i + maxItems));

    const pages = [];
    chunks.forEach((chunk, chunkIndex) => {
      const colW = (contentW - dayW) / chunk.length;
      const headerH = 11, rowH = 4.6, totalH = 7, grandH = 7;
      let canvas = null, x = null, y = 0;
      function newPage() {
        canvas = doc.createElement('canvas');
        canvas.width = pageW * S; canvas.height = pageH * S;
        x = canvas.getContext('2d');
        x.fillStyle = '#ffffff'; x.fillRect(0, 0, canvas.width, canvas.height);
        x.fillStyle = dark; x.fillRect(0, 0, canvas.width, 22 * S);
        text(label, margin, 9, 14, true, gold, 'left');
        text('MONTHLY STOCK REPORT', margin, 16, 8, true, '#ffffff', 'left');
        text(monthValue + '  ·  Part ' + (chunkIndex + 1) + '/' + chunks.length,
          pageW - margin, 11, 8, true, '#ffffff', 'right');
        text('Quantities received during the selected month',
          pageW - margin, 17, 7, false, '#d2d2d2', 'right');
        pages.push(canvas);
        y = 27;
        headerRow();
      }
      function text(value, tx, ty, size, bold, color, align) {
        x.font = (bold ? '700 ' : '400 ') + (size * S * 0.36) +
          'px Helvetica,Arial,sans-serif';
        x.fillStyle = color; x.textAlign = align || 'left';
        x.textBaseline = 'alphabetic';
        x.fillText(String(value), tx * S, ty * S);
      }
      function cell(cx, cy, w, h, value, fill, color, bold, size) {
        x.fillStyle = fill; x.strokeStyle = '#b9b9b9'; x.lineWidth = 1.2;
        x.beginPath(); x.rect(cx * S, cy * S, w * S, h * S); x.fill(); x.stroke();
        /* wrap like jsPDF splitTextToSize, max 2 lines */
        const words = String(value).split(' ');
        const lines = [''];
        x.font = (bold ? '700 ' : '400 ') + (Math.min(size, 8) * S * 0.36) +
          'px Helvetica,Arial,sans-serif';
        words.forEach(word => {
          const trial = lines[lines.length - 1]
            ? lines[lines.length - 1] + ' ' + word : word;
          if (x.measureText(trial).width > (w - 2) * S && lines.length < 2 &&
              lines[lines.length - 1]) lines.push(word);
          else lines[lines.length - 1] = trial;
        });
        const lineHeight = Math.min(3.2, h / Math.max(1, lines.length));
        const start = cy + (h - lines.length * lineHeight) / 2 + lineHeight - 0.8;
        lines.forEach((line, i) =>
          text(line, cx + w / 2, start + i * lineHeight,
            Math.min(size, 8), bold, color, 'center'));
      }
      function headerRow() {
        cell(margin, y, dayW, headerH, 'DAY', dark, '#ffffff', true, 7);
        chunk.forEach((name, i) => cell(margin + dayW + i * colW, y, colW,
          headerH, pdfLabel(name), dark, '#ffffff', true, 7));
        y += headerH;
      }
      newPage();
      m.rows.forEach((row, rowIndex) => {
        if (y + rowH + totalH + grandH > pageH - 12) newPage();
        const fill = rowIndex % 2 ? '#fafafa' : '#ffffff';
        cell(margin, y, dayW, rowH, row.day, fill, ink, true, 7);
        chunk.forEach((name, i) => {
          const value = row.values[m.headers.indexOf(name)];
          cell(margin + dayW + i * colW, y, colW, rowH, value, fill,
            value === '-' ? muted : '#1a73e8', value !== '-', 7);
        });
        y += rowH;
      });
      if (y + totalH + grandH > pageH - 12) newPage();
      cell(margin, y, dayW, totalH, 'TOTAL', '#fff3f0', ink, true, 7);
      chunk.forEach((name, i) => cell(margin + dayW + i * colW, y, colW,
        totalH, m.totals[name] || 0, '#fff3f0', '#d9534f', true, 8));
      y += totalH;
      x.fillStyle = dark; x.strokeStyle = dark;
      x.beginPath(); x.rect(margin * S, y * S, contentW * S, grandH * S);
      x.fill(); x.stroke();
      text('GRAND TOTAL: ' + m.grandTotal + ' units', pageW / 2, y + 4.8,
        9, true, gold, 'center');
    });
    pages.forEach((canvas, i) => {
      const x = canvas.getContext('2d');
      x.font = '400 ' + (7 * S * 0.36) + 'px Helvetica,Arial,sans-serif';
      x.fillStyle = muted; x.textBaseline = 'alphabetic';
      x.textAlign = 'left';
      x.fillText('Stock Report | ' + monthValue, margin * S, (pageH - 5) * S);
      x.textAlign = 'right';
      x.fillText('Page ' + (i + 1) + ' of ' + pages.length,
        (pageW - margin) * S, (pageH - 5) * S);
    });
    const images = pages.map(c => c.toDataURL('image/jpeg', 0.9).split(',')[1]);
    return pdfFromJpegs(images, pageW * S, pageH * S, 842, 595);
  }

  function pdfFromJpegs(images, W, H, mediaW, mediaH) {
    function b64bytes(b64) {
      const bin = atob(b64), out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    const enc = new TextEncoder(), chunks = [], offsets = [];
    let pos = 0;
    function push(data) {
      const b = typeof data === 'string' ? enc.encode(data) : data;
      chunks.push(b); pos += b.length;
    }
    function obj(n, body) {
      offsets[n] = pos; push(n + ' 0 obj\n'); push(body); push('\nendobj\n');
    }
    push('%PDF-1.4\n');
    const pageObjs = images.map((_, i) => 3 + i * 3);
    obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    obj(2, '<< /Type /Pages /Kids [' + pageObjs.map(n => n + ' 0 R').join(' ') +
      '] /Count ' + images.length + ' >>');
    images.forEach((img, i) => {
      const base = 3 + i * 3, bytes = b64bytes(img);
      obj(base, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + mediaW +
        ' ' + mediaH + '] /Resources << /XObject << /Im0 ' + (base + 2) +
        ' 0 R >> >> /Contents ' + (base + 1) + ' 0 R >>');
      const content = 'q ' + mediaW + ' 0 0 ' + mediaH + ' 0 0 cm /Im0 Do Q';
      obj(base + 1, '<< /Length ' + content.length + ' >>\nstream\n' +
        content + '\nendstream');
      offsets[base + 2] = pos;
      push((base + 2) + ' 0 obj\n<< /Type /XObject /Subtype /Image ' +
        '/Width ' + W + ' /Height ' + H + ' /ColorSpace /DeviceRGB ' +
        '/BitsPerComponent 8 /Filter /DCTDecode /Length ' + bytes.length +
        ' >>\nstream\n');
      push(bytes); push('\nendstream\nendobj\n');
    });
    const xref = pos, count = 3 + images.length * 3;
    push('xref\n0 ' + count + '\n0000000000 65535 f \n');
    for (let n = 1; n < count; n++)
      push(String(offsets[n] || 0).padStart(10, '0') + ' 00000 n \n');
    push('trailer\n<< /Size ' + count + ' /Root 1 0 R >>\nstartxref\n' +
      xref + '\n%%EOF');
    const total = chunks.reduce((a, b) => a + b.length, 0);
    const out = new Uint8Array(total);
    let at = 0;
    chunks.forEach(b => { out.set(b, at); at += b.length; });
    return out;
  }

  return { DEFAULT_HEADERS, DEFAULT_THRESHOLD, headersOf, recordsOf,
    pack, unpack, monthly, sheetHTML, whatsappText, thermalHTML,
    monthlyPdfBytes, pdfLabel };
});
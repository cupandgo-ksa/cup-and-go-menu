/* Cup and Go mobile POS shared queue core (phone + computer, one copy).
   Browser + Node compatible. Carries the approved final payment rules:
   one-tap Cash/Card, split both directions with optional cash tendered,
   Delivery/Print separate, and showBalance (Received + Balance/Change
   rows only for a cash note, a typed amount above the total, or split
   tendered above the cash part; exact cash shows no balance line). */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.CNGMobileQueue = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  let qrLib = (typeof qrcode !== 'undefined') ? qrcode : null;
  if (!qrLib && typeof require === 'function') { try { qrLib = require('./assets/qrcode.js'); } catch (e) { qrLib = null; } }
  const round2 = n => Math.round((Number(n) || 0) * 100) / 100;
  const money = n => round2(n).toFixed(2);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  /* ---- Flavor / option groups (Mohammed 2026-12-12) ----
     Mojito + Code Rad: exactly 1 of 8 flavors (color circles).
     Sweet Mix Box 48 (Pick Any Two): exactly 2 of 4.
     The live RTDB rules reject unknown item fields ($other:false), so a
     selection travels inside the existing item name as
     "Mojito — Strawberry" / "Sweet Mix Box — Pick Any Two — A + B"
     (<=80 chars, rules-safe, no rules deploy needed). Receipts parse the
     suffix back out and print it as a sub-line under the item. */
  const FLAVORS = [
    { name: 'Blue Raspberry', ar: 'توت أزرق', c1: '#29b6f6', c2: '#1565c0' },
    { name: 'Bubble Gum Cherry', ar: 'علكة كرز', c1: '#ff7eb6', c2: '#e91e63' },
    { name: 'Strawberry', ar: 'فراولة', c1: '#ff5a76', c2: '#d81b3a' },
    { name: 'Red Raspberry', ar: 'توت أحمر', c1: '#ec407a', c2: '#ad1457' },
    { name: 'Green Apple', ar: 'تفاح أخضر', c1: '#8be04e', c2: '#43a047' },
    { name: 'Black Grape', ar: 'عنب أسود', c1: '#8e24aa', c2: '#38006b' },
    { name: 'Grenadine', ar: 'رمان', c1: '#e53935', c2: '#7f0000' },
    { name: 'Peach', ar: 'خوخ', c1: '#ffcc9e', c2: '#fb8c00' }
  ];
  const SWEET_CHOICES = [
    { name: 'Caramel Brownie', ar: 'براوني كراميل', c1: '#c98a4b', c2: '#6d3b16' },
    { name: 'Crunchy Caramel', ar: 'كراميل مقرمش', c1: '#f2b04e', c2: '#b96a00' },
    { name: 'Marshmallow', ar: 'مارشميلو', c1: '#ffd7e6', c2: '#f48fb1' },
    { name: 'Classic Brownie', ar: 'براوني كلاسيك', c1: '#7a4a2b', c2: '#2e1608' }
  ];
  const normName = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  function optionGroupFor(product) {
    if (!product) return null;
    const n = normName(product.name);
    if (n === 'mojito' || n === 'code rad' || product.id === 17 || product.id === 16)
      return { kind: 'flavor', need: 1, choices: FLAVORS };
    if ((n.indexOf('sweet mix box') === 0 && (n.indexOf('pick any two') > -1 || round2(product.price) === 48)) || product.id === 31)
      return { kind: 'sweet', need: 2, choices: SWEET_CHOICES };
    return null;
  }
  function validSelection(product, options) {
    const g = optionGroupFor(product);
    if (!g) return !options || !options.length;
    if (!Array.isArray(options) || options.length !== g.need) return false;
    const names = g.choices.map(c => c.name);
    return options.every(o => names.indexOf(o) > -1) && new Set(options).size === options.length;
  }
  /* Split "Name — A + B" back into {name, options[]} when the suffix is a
     known selection for that item; otherwise leave the name untouched. */
  function splitOptionName(item) {
    const name = String((item && item.name) || '');
    if (item && Array.isArray(item.options) && item.options.length)
      return { name, options: item.options.slice() };
    const idx = name.lastIndexOf(' — ');
    if (idx < 0) return { name, options: [] };
    const base = name.slice(0, idx), suffix = name.slice(idx + 3);
    const g = optionGroupFor({ id: item && item.id, name: base, price: item && item.price });
    if (!g) return { name, options: [] };
    const opts = suffix.split(' + ').map(s => s.trim());
    if (!validSelection({ id: item.id, name: base, price: item.price }, opts)) return { name, options: [] };
    return { name: base, options: opts };
  }
  function encodeOptionName(item) {
    const parts = splitOptionName(item);
    return parts.options.length ? parts.name + ' — ' + parts.options.join(' + ') : parts.name;
  }
  let counter = 0;
  function makeIdempotencyKey(deviceId, now) {
    counter += 1;
    const rand = Math.random().toString(36).slice(2, 10);
    return [deviceId || 'mobile', now || Date.now(), counter, rand].join('-');
  }
  function paymentParts(payment, total, cashPart, cardPart) {
    total = round2(total);
    if (payment === 'Cash') return { cashPart: total, cardPart: 0 };
    if (payment === 'Card') return { cashPart: 0, cardPart: total };
    if (payment === 'Delivery') return { cashPart: 0, cardPart: 0 };
    if (payment === 'Split') {
      const hasCash = cashPart != null && cashPart !== '' && Number(cashPart) > 0;
      const hasCard = cardPart != null && cardPart !== '' && Number(cardPart) > 0;
      if (!hasCash && !hasCard) throw new Error('Split needs a cash part or a card part');
      const cash = hasCash ? round2(cashPart) : round2(total - round2(cardPart));
      const card = hasCard ? round2(cardPart) : round2(total - cash);
      if (!(cash > 0 && cash < total)) throw new Error('Split cash part must be greater than 0 and less than total');
      if (!(card > 0 && card < total)) throw new Error('Split card part must be greater than 0 and less than total');
      if (round2(cash + card) !== total) throw new Error('Split cash + card must equal total');
      return { cashPart: cash, cardPart: card };
    }
    throw new Error('Unsupported payment: ' + payment);
  }
  /* Approved one-tap payment resolution (prototype / computer POS pay()):
       Cash, no amount / Exact        -> exact cash, no balance line
       Cash, note or amount >= total  -> Received + Balance/Change
       Cash amount < total, tap Card  -> Split (cash part + card rest)
       Card amount < total, tap Cash  -> Split (card part + cash rest)
       Amount covers total + wrong button -> hint, nothing finalized
       Split page: cash/card fields sync both ways, optional cash tendered
       Print alone                    -> unpaid order slip, never a sale
       Delivery                       -> separate delivery sale, prints inside */
  function resolvePaymentAction(input) {
    input = input || {};
    const total = round2(input.total);
    const action = input.action;
    const cashIn = round2(input.cashEntered || 0);
    const cardIn = round2(input.cardEntered || 0);
    const entry = input.entry === 'card' ? 'card' : 'cash';
    const fail = error => ({ ok: false, error });
    if (!(total > 0)) return fail('empty-cart');
    if (action === 'Print') return { ok: true, payment: 'Cash', paid: false, cashPart: 0, cardPart: 0, received: 0, change: 0, cashNote: false, showBalance: false };
    if (action === 'Delivery') return { ok: true, payment: 'Delivery', paid: true, cashPart: 0, cardPart: 0, received: total, change: 0, cashNote: false, showBalance: false };
    if (action === 'Split') {
      let parts;
      try { parts = paymentParts('Split', total, input.cashPart, input.cardPart); }
      catch (e) { return fail('split-invalid'); }
      const tendered = input.cashTendered == null || input.cashTendered === '' ? parts.cashPart : round2(input.cashTendered);
      if (tendered < parts.cashPart) return fail('cash-tendered-less-than-cash-part');
      return { ok: true, payment: 'Split', paid: true, cashPart: parts.cashPart, cardPart: parts.cardPart,
        received: tendered, change: round2(tendered - parts.cashPart), cashNote: false,
        showBalance: tendered > parts.cashPart };
    }
    if (action === 'Cash') {
      if (entry === 'card' && cardIn > 0) {
        if (cardIn < total) { const p = paymentParts('Split', total, null, cardIn);
          return { ok: true, payment: 'Split', paid: true, cashPart: p.cashPart, cardPart: p.cardPart, received: p.cashPart, change: 0, cashNote: false, showBalance: false }; }
        return fail('card-covers-total-tap-card');
      }
      if (cashIn > 0 && cashIn < total) return fail('cash-less-than-total-tap-card');
      const received = cashIn > 0 ? cashIn : total;
      return { ok: true, payment: 'Cash', paid: true, cashPart: total, cardPart: 0,
        received, change: round2(received - total), cashNote: !!input.cashNote,
        showBalance: !!input.cashNote || received > total };
    }
    if (action === 'Card') {
      if (entry === 'card' && cardIn > 0 && cardIn < total) return fail('card-less-than-total-tap-cash');
      if (entry !== 'card' && cashIn > 0) {
        if (cashIn < total) { const p = paymentParts('Split', total, cashIn, null);
          return { ok: true, payment: 'Split', paid: true, cashPart: p.cashPart, cardPart: p.cardPart, received: p.cashPart, change: 0, cashNote: false, showBalance: false }; }
        return fail('cash-covers-total-tap-cash');
      }
      return { ok: true, payment: 'Card', paid: true, cashPart: 0, cardPart: total, received: total, change: 0, cashNote: false, showBalance: false };
    }
    return fail('unsupported-action');
  }
  /* Single showBalance rule used by phone preview, schema validation,
     master sale copy and the computer receipt — never trust a claimed
     flag alone, recompute it from the money fields. */
  function computeShowBalance(o) {
    if (!o || o.paid === false) return false;
    if (o.payment === 'Cash') return !!(o.cashNote || round2(o.received) > round2(o.total));
    if (o.payment === 'Split') return round2(o.received) > round2(o.cashPart);
    return false;
  }
  function createOrder(input) {
    input = input || {};
    const items = (input.items || []).filter(i => i && i.qty > 0).map(i => ({
      id: i.id, name: encodeOptionName(i), cat: String(i.cat || ''),
      price: round2(i.price), qty: Math.floor(i.qty)
    }));
    if (!items.length) throw new Error('Order has no items');
    const gross = round2(items.reduce((a, i) => a + i.price * i.qty, 0));
    const discount = Math.min(gross, Math.max(0, round2(input.discount || 0)));
    const total = round2(gross - discount);
    const vatRate = input.vatRate == null ? 15 : Number(input.vatRate);
    const vat = round2(total - total / (1 + vatRate / 100));
    const payment = input.payment || 'Cash';
    const paid = input.paid !== false;
    // Split both ways: staff may enter cash part first OR card part first.
    const parts = paid ? paymentParts(payment, total, input.cashPart, input.cardPart)
      : { cashPart: 0, cardPart: 0 };
    let received = 0, change = 0;
    if (paid && payment === 'Cash') {
      received = round2(input.received == null ? total : input.received);
      if (received < total) throw new Error('Cash received is less than total');
      change = round2(received - total);
    } else if (paid && payment === 'Split') {
      // Cash tendered may exceed the cash part; the excess is change.
      received = round2(input.received == null ? parts.cashPart : input.received);
      if (received < parts.cashPart) throw new Error('Cash tendered is less than cash part');
      change = round2(received - parts.cashPart);
    } else if (paid) { received = total; }  // Card / Delivery mirror the computer sale
    const cashNote = !!(input.cashNote && payment === 'Cash' && paid);
    const showBalance = computeShowBalance({ paid, payment, cashNote, received, total, cashPart: parts.cashPart });
    const now = input.ts || Date.now();
    return {
      schema: 1,
      idempotencyKey: input.idempotencyKey || makeIdempotencyKey(input.deviceId, now),
      deviceId: input.deviceId || 'mobile-prototype',
      cashier: input.cashier || 'Ashiq',
      source: input.source === 'window' ? 'window' : 'outside',
      mode: payment === 'Delivery' ? 'delivery' : 'shop',
      payment, paid, items, gross, discount, total, vat, vatRate,
      cashPart: parts.cashPart, cardPart: parts.cardPart,
      received, change, cashNote, showBalance,
      note: String(input.note || ''),
      printChoice: input.printChoice || 'pending', ts: now,
      date: input.date || new Date(now).toISOString().slice(0, 10),
      status: 'queued', attempts: 0, invoice: null
    };
  }
  function sourceLabel(order) { return order.source === 'window' ? 'Mobile Window' : 'Mobile Outside'; }
  /* Exact computer POS receipt (app.html receiptHTML): same structure, wording,
     payment lines, QR and English format. Mobile source stays internal metadata
     only and is never printed. Unpaid slip uses the same template with only the
     payment state changed (NOT PAID, no invoice number, no ZATCA QR) and never
     enters the sales report. */
  function zatcaQRPayload(sale, settings) {
    if (!sale) return '';
    try {
      /* Normalize once: spaces in a typed VAT must never reach the
         ZATCA TLV (audit bug 30). */
      const vatNo = String((settings && settings.vatNo) || '')
        .replace(/\s+/g, '');
      /* ZATCA seller name = Arabic legal name when set, else shop name. */
      const name = (settings && (settings.legalNameAr || settings.name || settings.receiptName)) || 'CUP AND GO';
      /* Credit note: QR carries the credit amount/VAT as positive values. */
      const isCredit = sale.type === 'credit-note';
      const qrTotal = isCredit ? Math.abs(Number(sale.total) || 0) : sale.total;
      const qrVatRate = Number(sale.vatRate == null ? 15 : sale.vatRate);
      const qrVatAbs = (sale.vat == null || sale.vat === '' ||
          (Number(sale.vat) === 0 && qrVatRate > 0 &&
           Number(sale.total) !== 0))
        ? round2(Math.abs(Number(sale.total) || 0) -
            Math.abs(Number(sale.total) || 0) / (1 + qrVatRate / 100))
        : Math.abs(Number(sale.vat) || 0);
      const qrVat = qrVatAbs;
      function tlv(tag, val) { const b = new TextEncoder().encode(String(val)); const out = [tag, b.length]; b.forEach(x => out.push(x)); return out; }
      const bytes = [].concat(tlv(1, name), tlv(2, vatNo), tlv(3, new Date(sale.ts).toISOString()), tlv(4, money(qrTotal)), tlv(5, money(qrVat)));
      let bin = ''; bytes.forEach(x => { bin += String.fromCharCode(x); });
      return (typeof btoa === 'function') ? btoa(bin) : Buffer.from(bin, 'binary').toString('base64');
    } catch (e) { return ''; }
  }
  function zatcaQR(sale, settings) {
    if (!qrLib || !sale) return '';
    /* QR only when the real 15-digit VAT number is set (Mohammed
       2026-12-16: QR did not work because VAT was blank). A QR with
       an empty VAT tag is rejected by the ZATCA app, so never print
       a fake one. Size stays SMALL (25mm, his word) — only the
       quiet zone is widened (margin 12 = full 4 modules) and edges
       kept crisp so the small QR still scans clean on thermal. */
    const vatNo = String((settings && settings.vatNo) || '').replace(/\s+/g, '');
    if (!/^\d{15}$/.test(vatNo)) return '';
    try {
      const payload = zatcaQRPayload(sale, settings);
      if (!payload) return '';
      const qr = qrLib(0, 'M'); qr.addData(payload); qr.make();
      return qr.createSvgTag({ cellSize: 3, margin: 12, scalable: true })
        .replace('<svg', '<svg shape-rendering="crispEdges" style="width:25mm!important;height:25mm!important"');
    } catch (e) { return ''; }
  }
  /* Mohammed 2026-12-16 19:19: QR is switchable. Real 15-digit VAT
     entered -> original ZATCA tax QR + VAT lines. No VAT yet ->
     QR shows receipt information, no VAT % line. */
  /* QR now (Mohammed 2026-12-16 19:27, supersedes customer-app
     link): scan shows RECEIPT INFORMATION like the old receipt —
     shop, invoice, date/time, total, taxable; no percentage, no
     fake VAT number. Real VAT entered -> ZATCA TLV tax QR. */
  function receiptInfoPayload(sale, settings) {
    const total = Math.abs(Number(sale.total) || 0);
    const when = new Date(sale.ts || Date.now());
    const fmt = x => x.toLocaleDateString('en-GB') + ' ' +
      x.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
    return 'Cup and Go\n' +
      'Simplified Tax Invoice\n' +
      'Invoice No: ' + (sale.invoice == null ? '-' : sale.invoice) + '\n' +
      (sale.ticketNo ? 'Ticket No: ' + sale.ticketNo + '\n' : '') +
      'Date: ' + fmt(when) + '\n' +
      'Total Taxable Amount: ' + money(total) + ' SAR\n' +
      'Total Amount Due: ' + money(total) + ' SAR';
  }
  function taxModeOf(settings) {
    return /^\d{15}$/.test(String((settings && settings.vatNo) || '').replace(/\s+/g, ''));
  }
  function receiptQR(sale, settings, big) {
    if (!qrLib || !sale) return '';
    if (taxModeOf(settings)) return zatcaQR(sale, settings);
    try {
      const qr = qrLib(0, 'M'); qr.addData(receiptInfoPayload(sale, settings)); qr.make();
      const mm = big ? '38mm' : '25mm';
      return qr.createSvgTag({ cellSize: 3, margin: 12, scalable: true })
        .replace('<svg', '<svg shape-rendering="crispEdges" style="width:' + mm + '!important;height:' + mm + '!important"');
    } catch (e) { return ''; }
  }
  function receiptHTML(order, sale, settings) {
    const s = sale || order;
    const st = settings || {};
    const rs = {
      name: st.name || st.receiptName || 'CUP AND GO',
      legalNameAr: st.legalNameAr || '',
      /* Only a real normalized 15-digit VAT prints as text; a short
         or spaced value is not a VAT number (audit bug 30). */
      vatNo: /^\d{15}$/.test(String(st.vatNo || '').replace(/\s+/g, ''))
        ? String(st.vatNo).replace(/\s+/g, '') : '',
      crNo: st.crNo || '',
      address: st.address != null ? st.address : (st.receiptAddress != null ? st.receiptAddress : 'Al Muhammadiyah, Hafar Al-Batin, Saudi Arabia'),
      phone: st.phone != null ? st.phone : (st.receiptPhone != null ? st.receiptPhone : '0554998306'),
      footer: st.footer != null ? st.footer : (st.receiptFooter != null ? st.receiptFooter : 'Please come again')
    };
    const isCredit = s.type === 'credit-note' || (order && order.type === 'credit-note');
    /* Credit-note money always prints negative, however it was stored. */
    const dispTotal = isCredit ? -Math.abs(Number(s.total) || 0) : Number(s.total) || 0;
    /* VAT truthful (audit bug 42): a row missing vat (restored /
       imported) must not print VAT 0.00 beside a taxable amount
       computed at total/1.15 — derive it the same way. An explicit
       stored vat (incl. a real 0 at vatRate 0) is kept. */
    const vatRate0 = Number(s.vatRate == null ? 15 : s.vatRate);
    const derivedVat = vatRate0 > 0
      ? round2(Math.abs(dispTotal) -
          Math.abs(dispTotal) / (1 + vatRate0 / 100)) : 0;
    const rawVat = (s.vat == null || s.vat === '' ||
      (Number(s.vat) === 0 && vatRate0 > 0 && dispTotal !== 0))
      ? derivedVat : Math.abs(Number(s.vat) || 0);
    const dispVat = isCredit ? -rawVat : rawVat;
    const isDelivery = (s.mode === 'delivery' || s.payment === 'Delivery');
    const isOnline = !!(s.onlineOrderKey || s.source === 'Online Order');
    const isRejected = !!(s.rejected || s.status === 'rejected' || s.status === 'cancelled');
    const isPickup = !isRejected && (s.fulfillment === 'pickup' || (isOnline && s.mode === 'shop'));
    /* Mohammed 2026-12-16 15:55: clean v6 design is ONLY for online
       customer orders (delivery + pickup, rejected online). Shop
       counter sales (incl. mobile-origin, reprints, shop credit
       notes) keep the OLD receipt design with Ticket No + Cashier. */
    const cleanReceipt = isOnline || isRejected || s.fulfillment === 'pickup';
    /* Clean receipt v6: qty in front, item on ONE line, amount right.
       Long names shrink a step instead of wrapping or cutting.
       Old shop rows: Name / Price / Qty / Amount columns. */
    const rows = (s.items || []).map(i => { const p = splitOptionName(i);
      const amt = isCredit ? -Math.abs(i.price * i.qty) : i.price * i.qty;
      if (!cleanReceipt) return '<tr><td>' + esc(p.name) + (p.options.length ? '<br><span style="font-size:11px">\u21b3 ' + esc(p.options.join(' + ')) + '</span>' : '') + '</td><td>' + money(i.price) + '</td><td>' + i.qty + '</td><td>' + money(amt) + '</td></tr>';
      const fs = p.name.length > 30 ? 10.5 : p.name.length > 24 ? 12 : 13.5;
      return '<tr><td style="text-align:left;width:12%;font-size:13px;font-weight:900">' + i.qty + 'x</td><td style="text-align:left;white-space:nowrap;font-size:' + fs + 'px">' + esc(p.name) + (p.options.length ? '<br><span style="font-size:11px;white-space:normal">\u21b3 ' + esc(p.options.join(' + ')) + '</span>' : '') + '</td><td style="text-align:right;font-size:13px;font-weight:900">' + money(amt) + '</td></tr>'; }).join('');
    const d = new Date(s.ts);
    const fmt = x => x.toLocaleDateString('en-GB') + ' ' + x.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
    const modeLabel = isCredit ? 'CREDIT NOTE' : isRejected ? 'REJECTED' : isPickup ? 'PICKUP' : isDelivery ? 'DELIVERY' : 'SHOP';
    const typeLabel = isRejected ? 'REJECTED \u0645\u0631\u0641\u0648\u0636'
      : isPickup ? 'PICKUP \u0627\u0633\u062a\u0644\u0627\u0645 \u0645\u0646 \u0627\u0644\u0645\u062a\u062c\u0631'
      : isDelivery ? 'DELIVERY \u062a\u0648\u0635\u064a\u0644' : 'SHOP \u0645\u062d\u0644';
    /* Big order number under the mode pill, customer full name under
       it (v6). Phone + address NEVER print (driver mobile + computer
       only); cashier name and ticket number never print either. */
    const orderNo = isOnline && s.onlineOrderId ? String(s.onlineOrderId).slice(-6) : '';
    const custName = String(s.customerName || '').trim();
    const custFs = custName.length > 26 ? 13 : custName.length > 20 ? 14.5 : 16.5;
    const totalPcs = (s.items || []).reduce((a, i) => a + (Number(i.qty) || 0), 0);
    const orderBlock = (!cleanReceipt ? '' : (orderNo
      ? '<div style="text-align:center;font-size:11px;letter-spacing:3px;margin-top:4px">ORDER NO. \u0631\u0642\u0645 \u0627\u0644\u0637\u0644\u0628</div>'
        + '<div style="text-align:center;font-size:26px;font-weight:900;line-height:1.15">#' + esc(orderNo) + '</div>' : '')
      + (custName
      ? '<div style="text-align:center;font-size:11px;letter-spacing:3px;margin-top:2px">CUSTOMER \u0627\u0644\u0639\u0645\u064a\u0644</div>'
        + '<div style="text-align:center;font-size:' + custFs + 'px;font-weight:900;line-height:1.2;overflow-wrap:anywhere">' + esc(custName) + '</div>' : ''));
    const payLabel = (isDelivery && !isOnline) ? 'DELIVERY' : String(s.payment || 'Cash').toUpperCase();
    const paid = order.paid !== false && s.paid !== false;
    /* Approved rows: typed cash above total, cash note, or split tendered
       above the cash part. Exact cash / card / delivery / unpaid: none.
       Legacy sales without the flag fall back to the money fields. */
    const showBal = !isCredit && paid && (s.showBalance !== undefined ? s.showBalance === true
      : computeShowBalance(Object.assign({}, s, { paid: true })));
    const vatRate = Number(s.vatRate == null ? 15 : s.vatRate);
    const vatDiv = 1 + (vatRate / 100);
    const taxMode = taxModeOf(rs);
    const origInv = s.originalInvoice != null ? s.originalInvoice
      : (s.originalInvoiceNo != null ? s.originalInvoiceNo : s.refInvoice);
    const payLine = isCredit
      ? '<div class="r"><span><b>REFUND استرداد</b></span><span><b>SAR ' + money(Math.abs(dispTotal)) + '</b></span></div>'
      : s.payment === 'Split'
      ? '<div class="r"><span><b>CASH</b></span><span><b>' + money(s.cashPart || 0) + '</b></span></div><div class="r"><span><b>CARD</b></span><span><b>' + money(s.cardPart || 0) + '</b></span></div><div class="r"><span><b>CASH + CARD</b></span><span><b>' + (paid ? 'PAID' : 'NOT PAID') + '</b></span></div>'
      : '<div class="r"><span><b>' + payLabel + '</b></span><span><b>' + (paid ? 'PAID' : 'NOT PAID') + '</b></span></div>';
    if (!cleanReceipt && !isCredit) {
      /* Shop receipt SAME-TO-SAME old ZKPOS (photo 2026-12-16 19:17):
         English one side, Arabic other side, boxed table, Total
         Taxable Amount with NO percentage, Total Amount Due,
         CARD PAID, Balance, big QR, Print Date, Thank you. */
      const box = 'border:1.5px solid #000;padding:5px 6px';
      const shopRows = (s.items || []).map(i => { const p = splitOptionName(i);
        return '<tr><td style="' + box + '">' + esc(p.name) +
          (p.options.length ? '<br><span style="font-size:11px">\u21b3 ' + esc(p.options.join(' + ')) + '</span>' : '') +
          '</td><td style="' + box + ';text-align:center">' + money(i.price) +
          '</td><td style="' + box + ';text-align:center">' + Number(i.qty).toFixed(2) +
          '</td><td style="' + box + ';text-align:center">' + money(i.price * i.qty) + '</td></tr>'; }).join('');
      const meta = (en, val, ar) => '<div style="display:flex;justify-content:space-between;gap:8px"><span>' + en +
        '</span><b>' + val + '</b><span dir="rtl">' + ar + '</span></div>';
      const taxableAmt = taxMode ? dispTotal / vatDiv : dispTotal;
      return '<div class="rcpt">'
        + '<h3 style="text-transform:lowercase">cup and go</h3>'
        + '<div class="c" dir="rtl">\u062d\u0641\u0631 \u0627\u0644\u0628\u0627\u0637\u0646 - \u062d\u064a \u0627\u0644\u0645\u062d\u0645\u062f\u064a\u0629</div>'
        + '<div class="c">Saudi Arabia<br>' + esc(rs.phone || '0554998306') + '</div>'
        + (taxMode && rs.legalNameAr ? '<div class="c" dir="rtl"><b>' + esc(rs.legalNameAr) + '</b></div>' : '')
        + (taxMode ? '<div class="c">VAT No \u0627\u0644\u0631\u0642\u0645 \u0627\u0644\u0636\u0631\u064a\u0628\u064a: <b>' + esc(rs.vatNo) + '</b></div>' : '')
        + '<div class="c" dir="rtl"><b>\u0641\u0627\u062a\u0648\u0631\u0629 \u0636\u0631\u064a\u0628\u064a\u0629 \u0645\u0628\u0633\u0637\u0629</b></div>'
        + '<div class="inv">Simplified Tax Invoice</div>'
        + '<hr class="dbl"><div class="c">Quick Serve</div>'
        + meta('Invoice No', (sale && sale.invoice ? esc(sale.invoice) : '\u2014'), '\u0631\u0642\u0645 \u0627\u0644\u0641\u0627\u062a\u0648\u0631\u0629')
        + (s.ticketNo ? meta('Ticket No', esc(s.ticketNo), '\u0631\u0642\u0645 \u0627\u0644\u062a\u0630\u0643\u0631\u0629') : '')
        + meta('Invoice Date', fmt(d), '\u062a\u0627\u0631\u064a\u062e \u0627\u0644\u0641\u0627\u062a\u0648\u0631\u0629')
        + meta('Cashier', esc(s.cashier || ''), '\u0623\u0645\u064a\u0646 \u0627\u0644\u0635\u0646\u062f\u0648\u0642')
        + '<table style="width:100%;border-collapse:collapse;margin-top:6px"><tr>'
        + '<th style="' + box + ';text-align:left">Name \u0627\u0633\u0645</th>'
        + '<th style="' + box + '">Price \u0633\u0639\u0631</th>'
        + '<th style="' + box + '">Qty \u0627\u0644\u0643\u0645\u064a\u0629</th>'
        + '<th style="' + box + '">Amount \u0643\u0645\u064a\u0629</th></tr>'
        + shopRows
        + '<tr><td colspan="3" style="' + box + '">Total Taxable Amount <span dir="rtl">\u0625\u062c\u0645\u0627\u0644\u064a \u0627\u0644\u0645\u0628\u0644\u063a \u0627\u0644\u062e\u0627\u0636\u0639 \u0644\u0644\u0636\u0631\u064a\u0628\u0629</span></td><td style="' + box + ';text-align:center">' + money(taxableAmt) + '</td></tr>'
        + (taxMode ? '<tr><td colspan="3" style="' + box + '">VAT ' + vatRate + '% <span dir="rtl">\u0636\u0631\u064a\u0628\u0629 \u0627\u0644\u0642\u064a\u0645\u0629 \u0627\u0644\u0645\u0636\u0627\u0641\u0629</span></td><td style="' + box + ';text-align:center">' + money(dispVat) + '</td></tr>' : '')
        + '<tr><td colspan="3" style="' + box + '"><b>Total Amount Due <span dir="rtl">\u0625\u062c\u0645\u0627\u0644\u064a \u0627\u0644\u0645\u0628\u0644\u063a \u0627\u0644\u0645\u0633\u062a\u062d\u0642</span></b></td><td style="' + box + ';text-align:center"><b>' + money(dispTotal) + '</b></td></tr>'
        + '</table>'
        + (s.discount ? '<div class="r"><span>Discount \u0627\u0644\u062e\u0635\u0645</span><span>-' + money(Math.abs(s.discount)) + '</span></div>' : '')
        + (s.payment === 'Split'
          ? '<div class="r"><span><b>CASH</b></span><span><b>' + money(s.cashPart || 0) + '</b></span></div><div class="r"><span><b>CARD</b></span><span><b>' + money(s.cardPart || 0) + '</b></span></div><div class="r"><span><b>CASH + CARD</b></span><span><b>' + (paid ? 'PAID' : 'NOT PAID') + '</b></span></div>'
          : '<div style="display:flex;justify-content:space-between;font-size:16px;margin-top:6px"><b>' + payLabel + '</b><b>' + (paid ? 'PAID' : 'NOT PAID') + '</b><b>' + money(dispTotal) + '</b></div>')
        + (showBal ? '<div class="r"><span>Received \u0627\u0644\u0645\u0633\u062a\u0644\u0645</span><span>' + money(s.received) + '</span></div>' : '')
        + (paid ? '<div class="r"><span>Balance <span dir="rtl">\u0627\u0644\u0628\u0627\u0642\u064a</span></span><span>' + money(showBal ? (s.change || 0) : 0) + '</span></div>' : '')
        + '<hr><div class="qr">' + (paid && sale ? receiptQR(sale, rs, true) : '') + '</div>'
        + '<div class="c">Print Date: ' + fmt(new Date()) + '</div>'
        + '<div class="thanks">Thank You</div></div>';
    }
    return '<div class="rcpt">'
      + '<h3>' + esc(rs.name) + '</h3>'
      + (rs.legalNameAr ? '<div class="c" dir="rtl">' + esc(rs.legalNameAr) + '</div>' : '')
      + ((rs.address || rs.phone) ? '<div class="c">' + esc(rs.address) + (rs.address && rs.phone ? '<br>' : '') + esc(rs.phone) + '</div>' : '')
      + (rs.vatNo ? '<div class="c">VAT No الرقم الضريبي: ' + esc(rs.vatNo) + '</div>' : '')
      + (rs.crNo ? '<div class="c">CR No السجل التجاري: ' + esc(rs.crNo) + '</div>' : '')
      + '<div class="orn">- • -</div>'
      /* Unpaid-slip adapter replaces this exact bilingual title with
         NOT PAID — WORK SLIP (see mobile-adapter unpaidSlipHTML). */
      + '<div class="inv">' + (isCredit ? 'Credit Note إشعار دائن' : 'Simplified Tax Invoice فاتورة ضريبية مبسطة') + '</div>'
      + '<div class="serve">QUICK SERVE</div>'
      + '<div class="mode"><span>' + (cleanReceipt ? modeLabel : typeLabel) + '</span></div>'
      + orderBlock
      + '<hr class="dbl">'
      + (cleanReceipt
        ? '<div class="r" style="font-size:11.5px;white-space:nowrap"><span>Invoice No رقم الفاتورة <b>' + (sale && sale.invoice ? sale.invoice : '—') + '</b></span><span>' + fmt(d) + '</span></div>'
        : '<div class="r"><span>Invoice No رقم الفاتورة <b>' + (sale && sale.invoice ? sale.invoice : '—') + '</b></span><span>' + fmt(d) + '</span></div>'
          + (s.ticketNo ? '<div class="r"><span>Ticket No رقم التذكرة <b>' + esc(s.ticketNo) + '</b></span><span></span></div>' : '')
          + '<div class="r"><span>Cashier الكاشير <b>' + esc(s.cashier || '') + '</b></span><span>' + typeLabel + '</span></div>')
      + (isCredit && origInv != null ? '<div class="r"><span>Original Invoice الفاتورة الأصلية <b>' + esc(origInv) + '</b></span><span></span></div>' : '')
      + (isCredit && s.reason ? '<div class="r"><span>Reason السبب</span><span>' + esc(s.reason) + '</span></div>' : '')
      + (isRejected ? '<div class="r"><span><b>REJECTED مرفوض</b>' + (s.rejectReasonText ? ' \u2022 ' + esc(s.rejectReasonText) : '') + '</span><span><b>NOT PAID</b></span></div>' : '')
      + (cleanReceipt ? '<div style="text-align:center;font-weight:900;font-size:13px;margin:4px 0">' + (paid && !isRejected ? 'Paid' : 'NOT PAID') + ' \u2022 Total items: ' + totalPcs + ' pcs</div>' : '')
      + (cleanReceipt && s.customerNote ? '<div style="margin:4px 0"><b>Order note</b><br>' + esc(s.customerNote) + '</div>' : '')
      + '<hr>'
      + (cleanReceipt
        ? '<table class="ritems"><tr><th style="text-align:left;width:12%">Qty</th><th style="text-align:left">Items</th><th style="text-align:right;white-space:nowrap">Price (SAR)</th></tr>'
        : '<table class="ritems"><tr><th>Name الاسم</th><th>Price السعر</th><th>Qty الكمية</th><th>Amount المبلغ</th></tr>') + rows + '</table>'
      + (s.discount ? '<div class="r"><span>Discount الخصم</span><span>-' + money(Math.abs(s.discount)) + '</span></div>' : '')
      + (s.deliveryCharge ? '<div class="r"><span>Delivery Charge رسوم التوصيل</span><span>' + money(s.deliveryCharge) + '</span></div>' : '')
      + (cleanReceipt
        ? '<div class="r"><span>Total Taxable Amount إجمالي المبلغ الخاضع للضريبة</span><span>' + money(taxMode ? dispTotal / vatDiv : dispTotal) + '</span></div>'
          + (taxMode ? '<div class="r"><span>VAT ' + vatRate + '% ضريبة القيمة المضافة</span><span>' + money(dispVat) + '</span></div>' : '')
          + '<hr><div class="r" style="font-size:12.5px;white-space:nowrap;padding:0 6px;box-sizing:border-box"><span><b>' + (isRejected ? 'Total' : 'Customer paid') + '</b></span><span><b>SAR ' + money(dispTotal) + '</b></span></div>'
        : '<div class="r"><span>Taxable الخاضع للضريبة ' + money(dispTotal / vatDiv) + '</span><span>VAT ضريبة القيمة المضافة ' + vatRate + '% ' + money(dispVat) + '</span></div>'
          + '<div class="r big"><span>TOTAL DUE الإجمالي المستحق</span><span>SAR ' + money(dispTotal) + '</span></div>')
      + payLine
      + (showBal ? '<div class="r"><span>Received المستلم</span><span>' + money(s.received) + '</span></div><div class="r bal"><span>Balance / Change الباقي</span><span>SAR ' + money(s.change || 0) + '</span></div>' : '')
      + '<div class="qr">' + (paid && sale && !isRejected ? receiptQR(sale, rs, false) : '') + '</div>'
      + '<div class="c">Print Date/Time تاريخ ووقت الطباعة: ' + fmt(new Date()) + '</div>'
      + '<div class="thanks">Thank You شكراً لكم</div>'
      + (rs.footer ? '<div class="again">' + esc(rs.footer) + '</div>' : '') + '</div>';
  }
  /* ---- VAT period report (ZATCA filing figures) ----
     sales: master sales (credit notes are type:'credit-note' with
     negative total/vat and net against output VAT). expenses: purchase
     rows; input VAT only when the row carries vatAmount/inputVat, or
     vatIncluded:true (then extracted at vatRate, default 15). Rows
     without VAT fields contribute purchases only, input VAT 0.
     from/to are inclusive YYYY-MM-DD; omit for all rows. */
  function vatPeriodReport(sales, expenses, from, to) {
    const dateOf = r => r.date || (r.ts ? new Date(r.ts).toISOString().slice(0, 10) : '');
    const inPeriod = r => { const d = dateOf(r); return (!from || d >= from) && (!to || d <= to); };
    const list = (sales || []).filter(inPeriod);
    const credits = list.filter(s => s.type === 'credit-note');
    const invoices = list.filter(s => s.type !== 'credit-note');
    let gross = 0, outputVat = 0, discounts = 0, cash = 0, card = 0, delivery = 0;
    list.forEach(s => {
      const isCredit = s.type === 'credit-note';
      const total = isCredit ? -Math.abs(Number(s.total) || 0) : Number(s.total) || 0;
      const vat = isCredit ? -Math.abs(Number(s.vat) || 0) : Number(s.vat) || 0;
      gross += total; outputVat += vat;
      if (!isCredit) discounts += Number(s.discount) || 0;
      let c = Number(s.cashPart) || 0, k = Number(s.cardPart) || 0;
      if (isCredit && !c && !k) { // refund with no parts recorded
        if (s.payment === 'Card') k = total;
        else if (s.payment !== 'Delivery' && s.mode !== 'delivery') c = total;
      }
      cash += c; card += k;
      if (s.payment === 'Delivery' || s.mode === 'delivery') delivery += total;
    });
    const creditTotal = round2(credits.reduce((a, s) => a - Math.abs(Number(s.total) || 0), 0));
    const creditVat = round2(credits.reduce((a, s) => a - Math.abs(Number(s.vat) || 0), 0));
    const invNos = invoices.map(s => Number(s.invoice)).filter(n => isFinite(n) && n > 0);
    let purchases = 0, inputVat = 0;
    (expenses || []).filter(inPeriod).forEach(e => {
      const amount = Number(e.amount != null ? e.amount : e.total) || 0;
      purchases += amount;
      if (e.vatAmount != null) inputVat += Number(e.vatAmount) || 0;
      else if (e.inputVat != null) inputVat += Number(e.inputVat) || 0;
      else if (e.vatIncluded) {
        const rate = Number(e.vatRate == null ? 15 : e.vatRate);
        inputVat += amount - amount / (1 + rate / 100);
      }
    });
    gross = round2(gross); outputVat = round2(outputVat);
    purchases = round2(purchases); inputVat = round2(inputVat);
    const taxable = round2(gross - outputVat);
    const netVatPayable = round2(outputVat - inputVat);
    return {
      from: from || null, to: to || null,
      gross, grossInclVat: gross,
      taxable, taxableExVat: taxable,
      outputVat, vat: outputVat,
      discounts: round2(discounts), discount: round2(discounts),
      creditNotes: { count: credits.length, total: creditTotal, vat: creditVat },
      creditNoteCount: credits.length, creditNoteTotal: creditTotal, creditNoteVat: creditVat,
      invoiceCount: invoices.length, orders: invoices.length,
      invoiceFrom: invNos.length ? Math.min.apply(null, invNos) : null,
      invoiceTo: invNos.length ? Math.max.apply(null, invNos) : null,
      invoiceRange: { from: invNos.length ? Math.min.apply(null, invNos) : null,
        to: invNos.length ? Math.max.apply(null, invNos) : null },
      cash: round2(cash), card: round2(card), delivery: round2(delivery),
      purchases, purchasesTotal: purchases, inputVat,
      netVatPayable, netVat: netVatPayable
    };
  }
  /* ---- Same PIN / role model as computer POS ----
     Live: PINs are verified against the computer-synced verifier (never plain
     text in the app, never sent as the online credential). Admin PIN = full
     Admin; each employee PIN = that employee only, selling access only. */
  /* Online orders (Mohammed 2026-12-15 03:31): order goes direct to
     the shop computer — Accept/Reject/Ready and pickup Collected are
     computer-only, pickup never appears on mobile. The mobile
     employee sector is the DRIVER only: Ready delivery orders with
     On the way, then Delivered. Admin gets 'online-report' only —
     how many orders, how much money, invoices — never controls. */
  const ADMIN_SECTORS = ['sale','receipts','print-status','hold','today-count','daily-report','monthly-report','yearly-report','online-report','stock-report','owner-report','more-reports','close-day','products','customers','expenses','users','settings','backup-restore','update','language','logout','close'];
  /* All cashiers get the Stock option to view + ADD stock and the
     separate Owner Report sector to enter/save the daily figures
     (Mohammed 2026-12-14); both sync to the shop computer / Admin.
     Stock + Owner Report PDF / Monthly stay Admin-only
     (enforced in admin-ui, not by sector alone). */
  const EMPLOYEE_SECTORS = ['sale','online-orders','receipts','print-status','hold','today-count','stock-report','owner-report','language','logout','close'];
  function isStockCashier(name) { return !!String(name || '').trim(); }
  function sectorsForUser(name, role) {
    return (role === 'admin' ? ADMIN_SECTORS : EMPLOYEE_SECTORS).slice();
  }
  function resolvePinLogin(pin, config) {
    config = config || {};
    if (config.adminPin && String(pin) === String(config.adminPin)) {
      return { ok: true, role: 'admin', name: config.adminName || 'Admin', sectors: ADMIN_SECTORS.slice() };
    }
    const emp = (config.employees || []).find(e => e.active !== false && String(e.pin) === String(pin));
    if (emp) return { ok: true, role: 'employee', name: emp.name, sectors: sectorsForUser(emp.name, 'employee') };
    return { ok: false, role: null, name: '', sectors: [] };
  }
  function canAccess(session, sector) { return !!(session && session.sectors && session.sectors.indexOf(sector) > -1); }
  /* Destructive / master actions: Admin PIN again + computer confirmation,
     never finalized offline. */
  const CONFIRM_ACTIONS = ['close-day','reset-reports','delete-product','delete-employee','restore-backup','change-admin-pin','credit-note.create'];
  function adminActionGuard(action, session, opts) {
    opts = opts || {};
    if (!session || session.role !== 'admin') return { ok: false, reason: 'admin-only' };
    if (CONFIRM_ACTIONS.indexOf(action) > -1) {
      if (!opts.pinConfirmed) return { ok: false, reason: 'admin-pin-confirmation-required' };
      if (!opts.online || !opts.computerConfirmed) return { ok: false, reason: 'computer-confirmation-required-not-offline' };
    }
    return { ok: true };
  }
  class MockOnlineQueue {
    constructor() { this.online = true; this.orders = new Map(); }
    submit(order) {
      order.attempts += 1;
      if (!this.online) { order.status = 'queued_offline'; return { ok: false, status: order.status, order }; }
      if (this.orders.has(order.idempotencyKey)) {
        const existing = this.orders.get(order.idempotencyKey);
        return { ok: true, duplicate: true, status: existing.status, order: existing };
      }
      order.status = 'sent';
      this.orders.set(order.idempotencyKey, order);
      return { ok: true, duplicate: false, status: order.status, order };
    }
  }
  class ComputerReceiver {
    constructor(opts) {
      opts = opts || {};
      this.sales = opts.sales || [];
      this.seq = opts.seq || 0;
      this.printerOnline = opts.printerOnline !== false;
      this.processed = new Map();
      this.printJobs = [];
      this.drawerEvents = [];
    }
    shouldOpenDrawer(order) {
      // Mobile outside/window cash is already in the staff member's hand.
      return order.source === 'counter' && order.paid && (order.payment === 'Cash' || order.payment === 'Split');
    }
    receive(order) {
      if (this.processed.has(order.idempotencyKey)) {
        const existing = this.processed.get(order.idempotencyKey);
        return Object.assign({ duplicate: true }, existing);
      }
      order.status = 'received_by_shop';
      let sale = null;
      if (order.paid) {
        sale = {
          invoice: ++this.seq, ts: order.ts, date: order.date, mode: order.mode,
          payment: order.payment, cashier: order.cashier, items: order.items,
          total: order.total, vat: order.vat, vatRate: order.vatRate,
          discount: order.discount, received: order.received, change: order.change,
          cashNote: !!order.cashNote, showBalance: computeShowBalance(order),
          cashPart: order.cashPart, cardPart: order.cardPart,
          source: sourceLabel(order), sourceCode: order.source, idempotencyKey: order.idempotencyKey,
          deviceId: order.deviceId
        };
        order.invoice = sale.invoice;
        this.sales.push(sale);
      }
      const record = { order, sale, status: order.status, printCount: 0, receiptHTML: receiptHTML(order, sale) };
      this.processed.set(order.idempotencyKey, record);
      if (this.shouldOpenDrawer(order)) this.drawerEvents.push(order.idempotencyKey);
      this.tryPrint(record);
      return Object.assign({ duplicate: false }, record);
    }
    tryPrint(record) {
      if (record.printCount > 0) { record.status = record.order.status = 'printed_inside'; return record; }
      if (!this.printerOnline) { record.status = record.order.status = 'received_print_failed'; return record; }
      record.printCount += 1;
      this.printJobs.push({ idempotencyKey: record.order.idempotencyKey, invoice: record.sale ? record.sale.invoice : null, html: record.receiptHTML });
      record.status = record.order.status = 'printed_inside';
      return record;
    }
    retryPrint(idempotencyKey) {
      const record = this.processed.get(idempotencyKey);
      if (!record) throw new Error('Unknown order');
      return this.tryPrint(record);
    }
    /* Reprint: same receipt again, never a new sale/invoice. */
    reprint(idempotencyKey) {
      const record = this.processed.get(idempotencyKey);
      if (!record) throw new Error('Unknown order');
      if (!this.printerOnline) {
        record.status = record.order.status = 'received_print_failed';
        return Object.assign({ duplicate: true, reprint: false }, record);
      }
      record.printCount += 1;
      this.printJobs.push({ idempotencyKey: record.order.idempotencyKey,
        invoice: record.sale ? record.sale.invoice : null, html: record.receiptHTML, reprint: true });
      record.status = record.order.status = 'printed_inside';
      return Object.assign({ duplicate: true, reprint: true }, record);
    }
    reportTotal() { return round2(this.sales.reduce((a, s) => a + s.total, 0)); }
  }
  class MobileOutbox {
    constructor() { this.pending = []; }
    enqueue(order) { if (!this.pending.some(o => o.idempotencyKey === order.idempotencyKey)) this.pending.push(order); return order; }
    flush(queue, receiver, onStatus) {
      const results = [];
      for (const order of [...this.pending]) {
        const sent = queue.submit(order);
        if (onStatus) onStatus(order, sent.status);
        if (!sent.ok) { results.push(sent); continue; }
        const received = receiver.receive(sent.order);
        if (onStatus) onStatus(order, received.status);
        results.push(received);
        this.pending = this.pending.filter(o => o.idempotencyKey !== order.idempotencyKey);
      }
      return results;
    }
  }
  return { round2, money, esc, FLAVORS, SWEET_CHOICES, optionGroupFor, validSelection, splitOptionName, encodeOptionName, paymentParts, resolvePaymentAction, computeShowBalance, createOrder, receiptHTML, zatcaQR, zatcaQRPayload, vatPeriodReport, sourceLabel, ADMIN_SECTORS, EMPLOYEE_SECTORS, isStockCashier, sectorsForUser, resolvePinLogin, canAccess, adminActionGuard, MockOnlineQueue, ComputerReceiver, MobileOutbox };
});

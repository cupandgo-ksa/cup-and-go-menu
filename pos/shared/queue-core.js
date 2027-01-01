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
  /* Report aggregation (Mohammed 2027-01-02): an aggregated item row
     (Day Close / Daily / Monthly / Yearly / Online / Item reports)
     keeps the base name as the main row and carries each selection
     combo with its count in row.optCounts, so every report can show
     a small sub-line under e.g. Sweet Mix Box — Pick Any Two:
     "↳ Caramel Brownie + Marshmallow ×1". Works for both storage
     shapes: options[] (computer/online) and the encoded name
     suffix (mobile-origin sales). Money/qty of the row unchanged. */
  function optionBaseName(item) { return splitOptionName(item).name; }
  function addOptCount(row, item, qty) {
    if (!row || !item) return row;
    const opts = splitOptionName(item).options;
    if (!opts.length) return row;
    const label = opts.join(' + ');
    if (!row.optCounts) row.optCounts = {};
    row.optCounts[label] = (row.optCounts[label] || 0) + (Number(qty) || 0);
    return row;
  }
  function mergeOptCounts(row, other) {
    if (!row || !other || !other.optCounts) return row;
    if (!row.optCounts) row.optCounts = {};
    Object.keys(other.optCounts).forEach(k => {
      row.optCounts[k] = (row.optCounts[k] || 0) + (Number(other.optCounts[k]) || 0);
    });
    return row;
  }
  function optSubLines(row) {
    if (!row || !row.optCounts) return [];
    return Object.keys(row.optCounts).sort()
      .filter(k => Number(row.optCounts[k]) !== 0)
      .map(k => ({ label: k, qty: Number(row.optCounts[k]) }));
  }
  let counter = 0;
  function makeIdempotencyKey(deviceId, now) {
    counter += 1;
    const rand = Math.random().toString(36).slice(2, 10);
    return [deviceId || 'mobile', now || Date.now(), counter, rand].join('-');
  }
  /* Manual (WhatsApp) delivery, 2026-12-28: payment stays 'Delivery',
     mode stays 'delivery'; the wire adds channel:'WhatsApp/Manual',
     deliveryCharge + deliveryFree, and cashPart/cardPart carry the
     chosen Cash/Card tender for the WHOLE collect total
     (items + charge). Legacy manual delivery (no channel/charge
     fields, parts 0/0, total = items) stays valid and unchanged;
     reports count it as Other, never cash. Charge mirrors the
     customer app / admin offer settings (publicSettings
     offerDeliveryCharge / offerFreeThreshold / offerFreeDelivery,
     defaults 5 / 50 / on): FREE only when freeOn && items >=
     threshold, otherwise the admin charge (tap-to-edit override is
     just a different deliveryCharge passed in). */
  const MANUAL_CHANNEL = 'WhatsApp/Manual';
  function manualDeliveryQuote(itemsTotal, offer) {
    offer = offer || {};
    const items = round2(itemsTotal);
    const rawCharge = offer.offerDeliveryCharge != null
      ? offer.offerDeliveryCharge : offer.charge;
    const rawThreshold = offer.offerFreeThreshold != null
      ? offer.offerFreeThreshold : offer.freeThreshold;
    const rawFreeOn = offer.offerFreeDelivery != null
      ? offer.offerFreeDelivery : offer.freeOn;
    const charge = rawCharge == null || !isFinite(Number(rawCharge)) ||
      Number(rawCharge) < 0 ? 5 : round2(rawCharge);
    const threshold = rawThreshold == null ||
      !isFinite(Number(rawThreshold)) || Number(rawThreshold) < 0
      ? 50 : round2(rawThreshold);
    const freeOn = rawFreeOn == null ? true : !!rawFreeOn;
    const deliveryFree = freeOn && items >= threshold;
    const deliveryCharge = deliveryFree ? 0 : charge;
    return { itemsTotal: items, deliveryCharge, deliveryFree,
      charge, threshold, freeOn, total: round2(items + deliveryCharge) };
  }
  function paymentParts(payment, total, cashPart, cardPart) {
    total = round2(total);
    if (payment === 'Cash') return { cashPart: total, cardPart: 0 };
    if (payment === 'Card') return { cashPart: 0, cardPart: total };
    if (payment === 'Delivery') {
      /* No tender named = legacy manual delivery, parts 0/0.
         A named tender must cover the whole collect total on the
         chosen side (Cash or Card, never split). */
      if (cashPart == null && cardPart == null)
        return { cashPart: 0, cardPart: 0 };
      const cash = round2(cashPart || 0), card = round2(cardPart || 0);
      if (cash < 0 || card < 0 || round2(cash + card) !== total ||
          (cash > 0 && card > 0))
        throw new Error('Delivery cash/card part must equal total on one side');
      return { cashPart: cash, cardPart: card };
    }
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
    if (action === 'Delivery') {
      /* Legacy call (no manual fields): exactly the old result.
         Manual call: input.total is the ITEMS total; pass
         deliveryCharge/deliveryFree (or offer settings to quote
         from) + deliveryPay:'Cash'|'Card' (or explicit
         cashPart/cardPart for the collect total). */
      const manual = input.channel != null ||
        input.deliveryCharge != null || input.deliveryFree != null ||
        input.deliveryPay != null || input.offer != null ||
        input.cashPart != null || input.cardPart != null;
      if (!manual) return { ok: true, payment: 'Delivery', paid: true, cashPart: 0, cardPart: 0, received: total, change: 0, cashNote: false, showBalance: false };
      const itemsTotal = round2(input.itemsTotal != null
        ? input.itemsTotal : total);
      let deliveryCharge, deliveryFree;
      if (input.deliveryCharge != null || input.deliveryFree != null) {
        deliveryFree = !!input.deliveryFree;
        deliveryCharge = deliveryFree ? 0
          : round2(Math.max(0, Number(input.deliveryCharge) || 0));
      } else {
        const q = manualDeliveryQuote(itemsTotal, input.offer);
        deliveryCharge = q.deliveryCharge;
        deliveryFree = q.deliveryFree;
      }
      const collect = round2(itemsTotal + deliveryCharge);
      let parts;
      if (input.deliveryPay === 'Cash' || input.deliveryPay === 'Card')
        parts = input.deliveryPay === 'Cash'
          ? { cashPart: collect, cardPart: 0 }
          : { cashPart: 0, cardPart: collect };
      else {
        try { parts = paymentParts('Delivery', collect,
          input.cashPart, input.cardPart); }
        catch (e) { return fail('delivery-pay-required'); }
        if (!parts.cashPart && !parts.cardPart)
          return fail('delivery-pay-required');
      }
      return { ok: true, payment: 'Delivery', paid: true,
        channel: MANUAL_CHANNEL, deliveryCharge, deliveryFree,
        itemsTotal, total: collect,
        cashPart: parts.cashPart, cardPart: parts.cardPart,
        received: collect, change: 0, cashNote: false,
        showBalance: false };
    }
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
    const payment = input.payment || 'Cash';
    const paid = input.paid !== false;
    /* Manual delivery only when the caller names it (channel /
       charge / free / tender / offer); a plain Delivery order is
       the legacy shape, byte-for-byte fields as before. */
    const manual = paid && payment === 'Delivery' &&
      (input.channel != null || input.deliveryCharge != null ||
       input.deliveryFree != null || input.deliveryPay != null ||
       input.offer != null || input.cashPart != null ||
       input.cardPart != null);
    let deliveryCharge = 0, deliveryFree = false;
    if (manual) {
      if (input.deliveryCharge != null || input.deliveryFree != null) {
        deliveryFree = !!input.deliveryFree;
        deliveryCharge = deliveryFree ? 0
          : round2(Math.max(0, Number(input.deliveryCharge) || 0));
      } else {
        const q = manualDeliveryQuote(round2(gross - discount),
          input.offer);
        deliveryCharge = q.deliveryCharge;
        deliveryFree = q.deliveryFree;
      }
    }
    const total = round2(gross - discount + deliveryCharge);
    const vatRate = input.vatRate == null ? 15 : Number(input.vatRate);
    const vat = round2(total - total / (1 + vatRate / 100));
    // Split both ways: staff may enter cash part first OR card part first.
    let parts;
    if (!paid) parts = { cashPart: 0, cardPart: 0 };
    else if (manual &&
        (input.deliveryPay === 'Cash' || input.deliveryPay === 'Card'))
      parts = input.deliveryPay === 'Cash'
        ? { cashPart: total, cardPart: 0 }
        : { cashPart: 0, cardPart: total };
    else parts = paymentParts(payment, total, input.cashPart, input.cardPart);
    if (manual && !parts.cashPart && !parts.cardPart)
      throw new Error('Manual delivery needs Cash or Card');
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
    const order = {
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
    if (manual) {
      order.channel = MANUAL_CHANNEL;
      order.deliveryCharge = deliveryCharge;
      order.deliveryFree = deliveryFree;
    }
    return order;
  }
  function sourceLabel(order) {
    if (order && (order.channel === MANUAL_CHANNEL ||
        order.source === MANUAL_CHANNEL)) return MANUAL_CHANNEL;
    return order && order.source === 'window'
      ? 'Mobile Window' : 'Mobile Outside';
  }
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
  /* QR is switchable: real 15-digit VAT entered -> original
     ZATCA TLV tax QR (unchanged). No VAT -> item name + price
     only (Mohammed 2026-12-31). */
  /* No-VAT receipt QR: Cup and Go shop name on the first line,
     then item name + price, one line per item (line amount in SAR).
     Long receipts shorten item names (never drop a price) so the
     printed QR stays scannable instead of failing/blank. */
  function receiptInfoPayload(sale, settings, maxName) {
    /* Shop name first line (Mohammed 2027-01-01): scanning the
       no-VAT QR shows Cup and Go above the item lines. */
    const build = cap => (((sale && sale.items) || []).length ? 'Cup and Go\n' : '') + ((sale && sale.items) || []).map(i => {
      let nm = String(i.name || 'Item').replace(/\s+/g, ' ').trim() || 'Item';
      if (cap && nm.length > cap) nm = nm.slice(0, cap).trim();
      const qty = Number(i.qty) || 1;
      return nm + ' - ' + money((Number(i.price) || 0) * qty) + ' SAR';
    }).join('\n');
    if (maxName) return build(maxName);
    let info = build(0);
    const bytes = x => { try { return new TextEncoder().encode(x).length; } catch (e) { return x.length; } };
    for (const cap of [48, 40, 32, 24, 18, 14, 10, 8, 6, 4, 3, 2]) {
      if (bytes(info) <= 1000) break;
      info = build(cap);
    }
    return info;
  }
  function taxModeOf(settings) {
    return /^\d{15}$/.test(String((settings && settings.vatNo) || '').replace(/\s+/g, ''));
  }
  function receiptQR(sale, settings, big) {
    if (!qrLib || !sale) return '';
    if (taxModeOf(settings)) return zatcaQR(sale, settings);
    const mm = typeof big === 'string' ? big : big ? '38mm' : '25mm';
    for (const cap of [0, 18, 10, 6]) {
      try {
        const info = receiptInfoPayload(sale, settings, cap);
        if (!info) return '';
        const qr = qrLib(0, 'M'); qr.addData(info); qr.make();
        return qr.createSvgTag({ cellSize: 3, margin: 12, scalable: true })
          .replace('<svg', '<svg shape-rendering="crispEdges" style="width:' + mm + '!important;height:' + mm + '!important"');
      } catch (e) { /* shorten names and retry, never blank */ }
    }
    return '';
  }
  /* His C&G PNG logo (customer/cag-logo-circle.png), small at
     receipt top, grayscale 180px for thermal. */
  const SHOP_LOGO = 'data:image/png;base64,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';
  function receiptHTML(order, sale, settings) {
    const s = sale || order;
    if (s && s.payment === 'Split') { const cp = +s.cashPart || 0, kp = +s.cardPart || 0, tt = +s.total || 0; if (cp && !kp) s.cardPart = round2(tt - cp); else if (kp && !cp) s.cashPart = round2(tt - kp); }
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
      return '<tr><td style="text-align:left;width:12%;font-size:13px;font-weight:900">' + i.qty + 'x</td><td style="text-align:left;white-space:normal;overflow-wrap:anywhere;line-height:1.25;font-size:' + fs + 'px">' + esc(p.name) + (p.options.length ? '<br><span style="font-size:11px;white-space:normal">\u21b3 ' + esc(p.options.join(' + ')) + '</span>' : '') + '</td><td style="text-align:right;font-size:13px;font-weight:900;white-space:nowrap;padding-right:2px">' + money(amt) + '</td></tr>'; }).join('');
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
    /* New manual (WhatsApp) delivery carries channel/charge/free +
       a Cash/Card tender; legacy manual delivery has none of these
       and must render exactly as before (SHOP pill, DELIVERY PAID,
       no charge line). */
    const isManualDelivery = !isOnline && s.payment === 'Delivery' &&
      (s.channel === MANUAL_CHANNEL || s.source === MANUAL_CHANNEL ||
       s.deliveryCharge != null || s.deliveryFree != null);
    const manualTender = isManualDelivery && round2(s.cashPart || 0) > 0
      ? 'CASH' : isManualDelivery && round2(s.cardPart || 0) > 0
      ? 'CARD' : '';
    const payLabel = manualTender || ((isDelivery && !isOnline)
      ? 'DELIVERY' : String(s.payment || 'Cash').toUpperCase());
    const chargeLineShop = !isManualDelivery ? ''
      : round2(s.deliveryCharge || 0)
      ? '<div style="display:flex;justify-content:space-between;font-size:13px;line-height:1.6;padding:1px"><span>Delivery Charge <span dir="rtl">رسوم التوصيل</span></span><span>' + money(s.deliveryCharge) + '</span></div>'
      : s.deliveryFree
      ? '<div style="display:flex;justify-content:space-between;font-size:13px;line-height:1.6;padding:1px"><span><b>Delivery Charge FREE</b> <span dir="rtl">رسوم التوصيل مجاناً</span></span><span><b>0.00</b></span></div>'
      : '';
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
      /* Shop receipt Owner Premium design 1 (Mohammed approved
         2026-12-16 20:32, sample shop-receipt-owner-sample-1):
         C&G badge, CUP AND GO + Arabic, invoice pill, boxed table,
         item name ONE line (smaller font, auto-shrink long names),
         Total Taxable Amount NO percentage, highlighted Total
         Amount Due, CARD/CASH PAID, Balance, QR receipt-info from
         the actual receipt, Print Date, Thank You / شكراً لكم.
         Thermal-safe black/grey only. Online Keeta unchanged. */
      const box = 'border:1.5px solid #000;padding:2px 4px;line-height:1.25';
      const shopRows = (s.items || []).map(i => { const p = splitOptionName(i);
        const fs = p.name.length > 30 ? 8.5 : p.name.length > 25 ? 9.5
          : p.name.length > 20 ? 10.5 : 12;
        return '<tr><td style="' + box + ';' + (p.name.length > 28 ? 'white-space:normal;overflow-wrap:anywhere' : 'white-space:nowrap') + ';font-size:' + fs + 'px">' + esc(p.name) +
          (p.options.length ? '<br><span style="font-size:10px;white-space:normal">↳ ' + esc(p.options.join(' + ')) + '</span>' : '') +
          '</td><td style="' + box + ';text-align:center;font-size:12px">' + money(i.price) +
          '</td><td style="' + box + ';text-align:center;font-size:12px">' + i.qty +
          '</td><td style="' + box + ';text-align:right;font-size:12px"><b>' + money(i.price * i.qty) + '</b></td></tr>'; }).join('');
      const meta = (en, val, ar, bold) => '<div style="display:flex;justify-content:space-between;gap:8px;font-size:12px;line-height:1.35;padding:0 1px;white-space:nowrap"><span>' +
        (bold ? '<b>' + en + ': ' + val + '</b>' : en + ': ' + val) +
        '</span><span dir="rtl">' + ar + '</span></div>';
      const taxableAmt = taxMode ? dispTotal / vatDiv : dispTotal;
      const paidAr = payLabel === 'CARD' ? 'مدفوع بالبطاقة'
        : payLabel === 'CASH' ? 'مدفوع نقداً' : '';
      return '<div class="rcpt" style="box-sizing:border-box;padding:0 1mm 5mm;line-height:1.45">'
        + '<div style="text-align:center;line-height:0;padding-top:2mm"><img src="' + SHOP_LOGO + '" alt="Cup and Go" style="width:12mm;height:auto"></div>'
        + '<h3 style="font-size:24px;letter-spacing:1px;margin-top:4px;text-transform:none">' + esc(rs.name) + '</h3>'
        + '<div class="c" dir="rtl" style="font-size:15px;font-weight:900;line-height:1.7;padding:1px 0">كوب آند غو</div>'
        + '<div class="c">Al Muhammadiyah, Hafar Al-Batin</div>'
        + '<div class="c" dir="rtl">المحمدية، حفر الباطن، السعودية</div>'
        + '<div class="c">' + esc(rs.phone || '0554998306') + '</div>'
        + (taxMode && rs.legalNameAr ? '<div class="c" dir="rtl"><b>' + esc(rs.legalNameAr) + '</b></div>' : '')
        + (taxMode ? '<div class="c">VAT No الرقم الضريبي: <b>' + esc(rs.vatNo) + '</b></div>' : '')
        + '<div style="display:flex;justify-content:space-between;gap:6px;background:#eee;border:1px solid #bbb;border-radius:8px;padding:4px 6px;margin:5px 0;font-size:11px;font-weight:900;line-height:1.45;white-space:nowrap;overflow:hidden"><span>Simplified Tax Invoice</span><span dir="rtl">فاتورة ضريبية مبسطة</span></div>'
        + meta('Invoice No', '<b>' + (sale && sale.invoice ? esc(sale.invoice) : '—') + '</b>', 'رقم الفاتورة', true)
        + (s.ticketNo ? meta('Ticket No', '<b>' + esc(s.ticketNo) + '</b>', 'رقم التذكرة') : '')
        + meta('Invoice Date', fmt(d), 'تاريخ الفاتورة')
        + meta('Cashier', esc(s.cashier || ''), 'أمين الصندوق')
        + '<div style="text-align:center;margin:3px 0 1px"><span style="display:inline-block;border:1.5px solid #000;border-radius:999px;padding:1px 14px;font-size:11px;font-weight:900;letter-spacing:3px;line-height:1.45">' + (isManualDelivery ? 'DELIVERY <span dir="rtl" style="letter-spacing:0">توصيل</span>' : 'SHOP <span dir="rtl" style="letter-spacing:0">محل</span>') + '</span></div>'
        + '<table style="width:100%;border-collapse:collapse;table-layout:fixed;margin-top:5px"><colgroup><col style="width:52%"><col style="width:16%"><col style="width:11%"><col style="width:21%"></colgroup><tr>'
        + '<th style="' + box + ';background:#eee;text-align:center;font-size:11px;white-space:nowrap;overflow:hidden;padding:2px 1px">Name<span dir="rtl" style="display:block;font-size:9px;line-height:1.3">اسم</span></th>'
        + '<th style="' + box + ';background:#eee;text-align:center;font-size:11px;white-space:nowrap;overflow:hidden;padding:2px 1px">Price<span dir="rtl" style="display:block;font-size:9px;line-height:1.3">سعر</span></th>'
        + '<th style="' + box + ';background:#eee;text-align:center;font-size:11px;white-space:nowrap;overflow:hidden;padding:2px 1px">Qty<span dir="rtl" style="display:block;font-size:8.5px;line-height:1.3">الكمية</span></th>'
        + '<th style="' + box + ';background:#eee;text-align:center;font-size:11px;white-space:nowrap;overflow:hidden;padding:2px 1px">Amount<span dir="rtl" style="display:block;font-size:9px;line-height:1.3">المبلغ</span></th></tr>'
        + shopRows + '</table>'
        + (s.discount ? '<div class="r"><span>Discount الخصم</span><span>-' + money(Math.abs(s.discount)) + '</span></div>' : '')
        + chargeLineShop
        + '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:4px;padding:1px"><span style="line-height:1.3"><span style="display:block;font-size:12.5px">Total Taxable Amount</span><span dir="rtl" style="display:block;text-align:left;font-size:12px">إجمالي المبلغ الخاضع للضريبة</span></span><span style="font-size:13px;white-space:nowrap">' + money(taxableAmt) + '</span></div>'
        + (taxMode ? '<div style="display:flex;justify-content:space-between;font-size:13px"><span>VAT ' + vatRate + '% <span dir="rtl">ضريبة القيمة المضافة</span></span><span>' + money(dispVat) + '</span></div>' : '')
        + '<div style="background:#eee;border-top:2px solid #000;border-bottom:2px solid #000;border-radius:6px;padding:5px 9px;margin:5px 0">'
        + '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;font-weight:900"><span style="line-height:1.3"><span style="display:block;font-size:12.5px;white-space:nowrap">Total Amount Due</span><span dir="rtl" style="display:block;text-align:left;font-size:11.5px">إجمالي المبلغ المستحق</span></span><span style="font-size:17px;white-space:nowrap">SAR ' + money(dispTotal) + '</span></div></div>'
        + (s.payment === 'Split'
          ? '<div class="r"><span><b>CARD PAID</b> <span dir="rtl">مدفوع بالبطاقة</span></span><span><b>' + money(s.cardPart || 0) + '</b></span></div><div class="r"><span><b>CASH PAID</b> <span dir="rtl">مدفوع نقداً</span></span><span><b>' + money(showBal ? (s.received || s.cashPart || 0) : (s.cashPart || 0)) + '</b></span></div>'
          : '<div style="display:flex;justify-content:space-between;font-size:13.5px;line-height:1.6;padding:1px"><span><b>' + payLabel + ' ' + (paid ? 'PAID' : 'NOT PAID') + '</b>' + (paidAr ? ' <span dir="rtl">' + paidAr + '</span>' : '') + '</span><span>' + money(dispTotal) + '</span></div>')
        + (showBal && s.payment !== 'Split' ? '<div class="r"><span>Received <span dir="rtl">المستلم</span></span><span>' + money(s.received) + '</span></div>' : '')
        + (paid ? '<div style="display:flex;justify-content:space-between;font-size:13.5px;line-height:1.6;padding:1px"><span>Balance <span dir="rtl">الباقي</span></span><span>' + money(showBal ? (s.change || 0) : 0) + '</span></div>' : '')
        + '<div class="qr">' + (paid && sale ? receiptQR(sale, rs, '22mm') : '') + '</div>'
        + (paid && sale ? '<div class="c" style="line-height:1.6">Scan for receipt information</div><div class="c" dir="rtl" style="line-height:1.75;padding-bottom:2px">امسح لعرض معلومات الفاتورة</div>' : '')
        + '<div class="c">Print Date: ' + fmt(new Date()) + '</div>'
        /* Thank You exactly centered, aligned with the QR above
           (Mohammed 2026-12-16 20:39). */
        + '<div style="text-align:center;font-size:18px;font-weight:900;line-height:1.6;margin-top:6px;padding:4px 2px 5px;border-top:1px dashed #999">Thank You <span dir="rtl">شكراً لكم</span></div></div>';
    }

    if (cleanReceipt && !isCredit) {
      /* Approved 2026-12-17: online delivery/pickup/rejected use the
         same clean shop-receipt frame. Arabic under English (never
         long mixed lines), boxed item table, Total Amount Due
         English one line smaller + Arabic under + amount big. */
      /* True boxed grid like shop receipt photo: every header/item
         cell bordered, border-box sizing so Amount stays inside. */
      const box = 'border:1.5px solid #000 !important;box-sizing:border-box;padding:2px 4px;line-height:1.25';
      const onlineRows = (s.items || []).map(i => { const p = splitOptionName(i);
        const fs = p.name.length > 30 ? 8.5 : p.name.length > 25 ? 9.5
          : p.name.length > 20 ? 10.5 : 12;
        return '<tr><td style="' + box + ';' + (p.name.length > 28 ? 'white-space:normal;overflow-wrap:anywhere' : 'white-space:nowrap') + ';font-size:' + fs + 'px">' + esc(p.name) +
          (p.options.length ? '<br><span style="font-size:10px;white-space:normal">↳ ' + esc(p.options.join(' + ')) + '</span>' : '') +
          '</td><td style="' + box + ';text-align:center;font-size:12px">' + money(i.price) +
          '</td><td style="' + box + ';text-align:center;font-size:12px">' + i.qty +
          '</td><td style="' + box + ';text-align:right;font-size:12px"><b>' + money(i.price * i.qty) + '</b></td></tr>'; }).join('');
      const modeAr = isRejected ? 'مرفوض' : isPickup ? 'استلام من المتجر' : 'توصيل للمنزل';
      const dateOnly = d.toLocaleDateString('en-GB');
      const timeOnly = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
      const metaRow = (en, ar, val) => '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;padding:1px"><span style="line-height:1.3"><span style="display:block;font-size:12.5px;font-weight:900;white-space:nowrap">' + en + '</span><span dir="rtl" style="display:block;text-align:left;font-size:11.5px">' + ar + '</span></span><span style="font-size:12.5px;white-space:nowrap">' + val + '</span></div>';
      const totalRow = (en, ar, val, bold) => '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:4px;padding:1px"><span style="line-height:1.3"><span style="display:block;font-size:12.5px;white-space:nowrap' + (bold ? ';font-weight:900' : '') + '">' + en + '</span><span dir="rtl" style="display:block;text-align:left;font-size:11.5px' + (bold ? ';font-weight:900' : '') + '">' + ar + '</span></span><span style="font-size:' + (bold ? '14' : '13') + 'px;white-space:nowrap' + (bold ? ';font-weight:900' : '') + '">' + val + '</span></div>';
      const paidLabel = isRejected || !paid ? 'NOT PAID'
        : s.payment === 'Split' ? 'CARD + CASH PAID' : payLabel + ' PAID';
      const paidAr2 = isRejected || !paid ? 'غير مدفوع'
        : payLabel === 'CARD' ? 'مدفوع بالبطاقة'
        : payLabel === 'CASH' ? 'مدفوع نقداً' : 'مدفوع';
      return '<div class="rcpt" style="box-sizing:border-box;width:100%;max-width:72mm;margin:0 auto;padding:0 1mm 5mm;overflow:hidden;line-height:1.45">'
        + '<div style="text-align:center;line-height:0;padding-top:2mm"><img src="' + SHOP_LOGO + '" alt="Cup and Go" style="width:14mm;height:auto"></div>'
        + '<h3 style="font-size:21px;letter-spacing:.5px;margin-top:4px;text-transform:none">' + esc(rs.name) + '</h3>'
        + '<div class="c" dir="rtl" style="font-size:14px;font-weight:900;line-height:1.7">كوب آند غو</div>'
        + '<div class="c">Al Muhammadiyah, Hafar Al-Batin</div>'
        + '<div class="c" dir="rtl">المحمدية، حفر الباطن، السعودية</div>'
        + '<div class="c">' + esc(rs.phone || '0554998306') + '</div>'
        + (taxMode && rs.legalNameAr ? '<div class="c" dir="rtl"><b>' + esc(rs.legalNameAr) + '</b></div>' : '')
        + (taxMode ? '<div class="c">VAT No</div><div class="c" dir="rtl">الرقم الضريبي: <b>' + esc(rs.vatNo) + '</b></div>' : '')
        + '<div style="background:#eee;border:1px solid #bbb;border-radius:8px;padding:4px 6px;margin:5px 0;text-align:center;line-height:1.4"><div style="font-size:12px;font-weight:900;white-space:nowrap">Simplified Tax Invoice</div><div dir="rtl" style="font-size:11.5px;font-weight:900">فاتورة ضريبية مبسطة</div></div>'
        + '<div style="text-align:center;margin:4px 0"><span style="display:inline-block;border:1.5px solid #000;border-radius:999px;padding:2px 22px;line-height:1.35"><span style="display:block;font-size:15px;font-weight:900;letter-spacing:2px">' + modeLabel + '</span><span dir="rtl" style="display:block;font-size:11.5px">' + modeAr + '</span></span></div>'
        + (orderNo ? '<div style="text-align:center;line-height:1.3;margin-top:3px"><div style="font-size:12px;font-weight:900">Order No.</div><div dir="rtl" style="font-size:11.5px">رقم الطلب</div><div style="font-size:26px;font-weight:900;line-height:1.15">#' + esc(orderNo) + '</div></div>' : '')
        + (custName ? '<div style="text-align:center;line-height:1.25"><div style="font-size:' + (custName.length > 26 ? 11 : custName.length > 20 ? 12 : 13) + 'px;font-weight:900;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc(custName) + '</div></div>' : '')
        + '<hr class="dbl">'
        + metaRow('Invoice No: ' + (sale && sale.invoice ? esc(sale.invoice) : '—'), 'رقم الفاتورة', dateOnly)
        + metaRow('Invoice Date', 'تاريخ الفاتورة', timeOnly)
        + (isRejected && s.rejectReasonText ? '<div style="margin:4px 0;padding:4px 6px;border:1.5px solid #000;border-radius:6px;line-height:1.4"><b>Reason</b><div dir="rtl" style="text-align:left">السبب</div><div>' + esc(s.rejectReasonText) + '</div></div>' : '')
        + (s.customerNote ? '<div style="margin:4px 0;line-height:1.4"><b>Order note</b><br>' + esc(s.customerNote) + '</div>' : '')
        + '<table style="width:100%;max-width:100%;box-sizing:border-box;border:1.5px solid #000;border-collapse:collapse;border-spacing:0;table-layout:fixed;margin-top:5px"><colgroup><col style="width:52%"><col style="width:16%"><col style="width:11%"><col style="width:21%"></colgroup><tr>'
        + '<th style="' + box + ';background:#eee;text-align:center;font-size:11px;white-space:nowrap;overflow:hidden;padding:2px 1px">Name<span dir="rtl" style="display:block;font-size:9px;line-height:1.3">اسم</span></th>'
        + '<th style="' + box + ';background:#eee;text-align:center;font-size:11px;white-space:nowrap;overflow:hidden;padding:2px 1px">Price<span dir="rtl" style="display:block;font-size:9px;line-height:1.3">سعر</span></th>'
        + '<th style="' + box + ';background:#eee;text-align:center;font-size:11px;white-space:nowrap;overflow:hidden;padding:2px 1px">Qty<span dir="rtl" style="display:block;font-size:8.5px;line-height:1.3">الكمية</span></th>'
        + '<th style="' + box + ';background:#eee;text-align:center;font-size:11px;white-space:nowrap;overflow:hidden;padding:2px 1px">Amount<span dir="rtl" style="display:block;font-size:9px;line-height:1.3">المبلغ</span></th></tr>'
        + onlineRows + '</table>'
        + (s.discount ? totalRow('Discount', 'الخصم', '-' + money(Math.abs(s.discount))) : '')
        + (s.deliveryCharge ? totalRow('Delivery Charge', 'رسوم التوصيل', money(s.deliveryCharge))
          : s.deliveryFree ? totalRow('Delivery Charge FREE', 'رسوم التوصيل مجاناً', '0.00', true) : '')
        + totalRow('Total Taxable Amount', 'إجمالي المبلغ الخاضع للضريبة', money(taxMode ? dispTotal / vatDiv : dispTotal))
        + (taxMode ? totalRow('VAT ' + vatRate + '%', 'ضريبة القيمة المضافة', money(dispVat)) : '')
        + '<div style="background:#eee;border:1.5px solid #000;border-radius:6px;padding:5px 9px;margin:5px 0"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;font-weight:900"><span style="line-height:1.3"><span style="display:block;font-size:12.5px;white-space:nowrap">Total Amount Due</span><span dir="rtl" style="display:block;text-align:left;font-size:11.5px">إجمالي المبلغ المستحق</span></span><span style="font-size:17px;white-space:nowrap">SAR ' + money(dispTotal) + '</span></div></div>'
        + '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;padding:1px"><span style="line-height:1.3"><span style="display:block;font-size:12.5px;font-weight:900;white-space:nowrap">Customer Paid</span><span dir="rtl" style="display:block;text-align:left;font-size:11.5px">' + paidAr2 + '</span></span><span style="font-size:13px;font-weight:900;white-space:nowrap">' + paidLabel + '</span></div>'
        + (showBal ? totalRow('Cash received', 'المستلم', 'SAR ' + money(s.received), true) + totalRow('Change to give', 'الباقي', 'SAR ' + money(s.change || 0), true) : '')
        + '<div class="qr">' + (paid && sale && !isRejected ? receiptQR(sale, rs, '22mm') : '') + '</div>'
        + (paid && sale && !isRejected ? '<div class="c" style="line-height:1.5">Scan for receipt information</div><div class="c" dir="rtl" style="line-height:1.7">امسح لعرض معلومات الفاتورة</div>' : '')
        + '<div class="c">Print Date: ' + fmt(new Date()) + '</div>'
        + '<div style="text-align:center;line-height:1.4;margin-top:6px;padding-top:4px;border-top:1px dashed #999"><div style="font-size:17px;font-weight:900">Thank You</div><div dir="rtl" style="font-size:14px;font-weight:900">شكراً لكم</div></div></div>';
    }
    return '<div class="rcpt" style="box-sizing:border-box;width:100%;max-width:72mm;margin:0 auto;padding:0 2mm 5mm;overflow:hidden">'
      + (cleanReceipt ? '<div style="text-align:center;line-height:0;padding-top:2mm"><img src="' + SHOP_LOGO + '" alt="Cup and Go" style="width:14mm;height:auto"></div>' : '')
      + '<h3 style="text-transform:none">' + esc(rs.name) + '</h3>'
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
        ? '<table class="ritems" style="width:100%;table-layout:fixed;border-collapse:collapse"><colgroup><col style="width:12%"><col style="width:63%"><col style="width:25%"></colgroup><tr><th style="text-align:left">Qty</th><th style="text-align:left">Items</th><th style="text-align:right;white-space:nowrap;padding-right:2px">Price (SAR)</th></tr>'
        : '<table class="ritems"><tr><th>Name الاسم</th><th>Price السعر</th><th>Qty الكمية</th><th>Amount المبلغ</th></tr>') + rows + '</table>'
      + (s.discount ? '<div class="r"><span>Discount الخصم</span><span>-' + money(Math.abs(s.discount)) + '</span></div>' : '')
      + (s.deliveryCharge ? '<div class="r"><span>Delivery Charge رسوم التوصيل</span><span>' + money(s.deliveryCharge) + '</span></div>'
        : s.deliveryFree ? '<div class="r"><span><b>Delivery Charge FREE رسوم التوصيل مجاناً</b></span><span><b>0.00</b></span></div>' : '')
      + (cleanReceipt
        ? '<div class="r"><span>Total Taxable Amount إجمالي المبلغ الخاضع للضريبة</span><span>' + money(taxMode ? dispTotal / vatDiv : dispTotal) + '</span></div>'
          + (taxMode ? '<div class="r"><span>VAT ' + vatRate + '% ضريبة القيمة المضافة</span><span>' + money(dispVat) + '</span></div>' : '')
          + '<hr><div class="r" style="font-size:12.5px;white-space:nowrap;padding:0 6px;box-sizing:border-box"><span><b>' + (isRejected ? 'Total' : 'Customer paid') + '</b></span><span><b>SAR ' + money(dispTotal) + '</b></span></div>'
        : '<div class="r"><span>Taxable الخاضع للضريبة ' + money(dispTotal / vatDiv) + '</span><span>VAT ضريبة القيمة المضافة ' + vatRate + '% ' + money(dispVat) + '</span></div>'
          + '<div class="r big"><span>TOTAL DUE الإجمالي المستحق</span><span>SAR ' + money(dispTotal) + '</span></div>')
      + payLine
      + (showBal ? '<div class="r"><span><b>Cash received المستلم</b></span><span><b>SAR ' + money(s.received) + '</b></span></div><div class="r bal"><span><b>Change to give الباقي</b></span><span><b>SAR ' + money(s.change || 0) + '</b></span></div>' : '')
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
      if (s.payment === 'Split' && c && !k) k = round2(total - c);
      if (s.payment === 'Split' && k && !c) c = round2(total - k);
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
  const ADMIN_SECTORS = ['sale','receipts','print-status','hold','today-count','daily-report','monthly-report','yearly-report','online-report','delivery-control','gift-redeem','stock-report','owner-report','more-reports','close-day','products','customers','expenses','users','settings','backup-restore','update','language','logout','close'];
  /* All cashiers get the Stock option to view + ADD stock and the
     separate Owner Report sector to enter/save the daily figures
     (Mohammed 2026-12-14); both sync to the shop computer / Admin.
     Stock + Owner Report PDF / Monthly stay Admin-only
     (enforced in admin-ui, not by sector alone). */
  const EMPLOYEE_SECTORS = ['sale','gift-redeem','online-orders','receipts','print-status','hold','today-count','stock-report','owner-report','update','language','logout','close'];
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
        if (order.channel === MANUAL_CHANNEL)
          sale.channel = MANUAL_CHANNEL;
        if (order.deliveryCharge != null || order.deliveryFree != null) {
          sale.deliveryCharge = round2(order.deliveryCharge || 0);
          sale.deliveryFree = !!order.deliveryFree;
        }
        if (order.fulfillment) sale.fulfillment = order.fulfillment;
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
  return { round2, money, esc, FLAVORS, SWEET_CHOICES, optionGroupFor, validSelection, splitOptionName, encodeOptionName, optionBaseName, addOptCount, mergeOptCounts, optSubLines, MANUAL_CHANNEL, manualDeliveryQuote, paymentParts, resolvePaymentAction, computeShowBalance, createOrder, receiptHTML, SHOP_LOGO, zatcaQR, zatcaQRPayload, receiptInfoPayload, vatPeriodReport, sourceLabel, ADMIN_SECTORS, EMPLOYEE_SECTORS, isStockCashier, sectorsForUser, resolvePinLogin, canAccess, adminActionGuard, MockOnlineQueue, ComputerReceiver, MobileOutbox };
});

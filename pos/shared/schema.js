/* Cup and Go Mobile POS — shared queue / order / admin-sync schema.
   Browser + Node (UMD). This is the contract the Firebase worker's rules
   design plugs into; see docs/FIREBASE-CONTRACT.md for the RTDB paths.
   No network, no secrets, no PINs ever travel in these payloads. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.CNGPosSchema = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const SCHEMA = 1;

  /* RTDB layout (additive top-level pos* nodes; nothing existing renamed).
     This is the single wire scheme shared by transport, rules fragment and
     merged rules draft. See shared/README.md for the adapter contract.
     posOrders/{key}            phone creates queued, computer claims/completes
     posAdminQueue/{key}        mobile Admin edits -> computer applies once
     posCommands/{key}          hardware: reprint / drawer / printer test
     posCatalog/current         computer publishes, paired staff read
     posComputerStatus/{uid}    computer heartbeat / printer state
     posReceipts/{invoice}      computer publishes, staff read (Receipts)
     posReports/current|todayCount  computer publishes (Admin / staff)
     posHoldBills/{id}          staff hold bills
     posPairingRequests/{id}    one-time pairing, Admin approves on computer
     posDeviceBundles/{deviceId} encrypted PIN-verifier/credential bundle
     posSecurity/staff|computers|devices  registry (rules-enforced)
     posSecurityEvents/{id}     create-only audit events */
  /* ---- Multi-shop namespace (staging v1.4.158 / v1.0.145) ----
     Shop 1 (no cng_shop_id, 'shop1', or the legacy pairing id
     'cup-and-go') keeps EVERY legacy root path byte-identical: no
     migration, current shop untouched. Any other shop lives under
     shops/{shopId}/... so orders, reports, pairing, cashiers and
     numbering never mix. Items stay shared: products and
     publicSettings/itemOff (item OFF applies to all shops) are
     never prefixed. shops/{id}/info and shopCodes/{hash} are
     explicit global paths, never rewritten. */
  const MAIN_SHOP_ID = 'shop1';
  function normalizeShopId(id) {
    if (!id || id === MAIN_SHOP_ID || id === 'cup-and-go') return MAIN_SHOP_ID;
    return /^[A-Za-z0-9_-]{1,64}$/.test(String(id)) ? String(id) : MAIN_SHOP_ID;
  }
  function currentShopId() {
    try {
      if (typeof localStorage !== 'undefined')
        return normalizeShopId(localStorage.getItem('cng_shop_id'));
    } catch (e) {}
    return MAIN_SHOP_ID;
  }
  /* Per-shop root nodes: everything the POS reads/writes except the
     shared item nodes above. Used to re-home a path that was built
     for a different shop (phone re-pairing without a reload). */
  const PER_SHOP_ROOT = /^(pos[A-Z]|customerOrders($|\/)|customerOrderHistory($|\/)|ownerReportsByDate($|\/)|driverControl($|\/)|stockRecords($|\/)|stockItemHeaders($|\/)|memberGift(Claims|Codes)($|\/)|settings($|\/)|privateSettings($|\/)|publicSettings($|\/(?!itemOff($|\/))))/;
  function nsPath(path, shopId) {
    const id = normalizeShopId(shopId);
    let p = String(path == null ? '' : path).replace(/^\/+/, '');
    if (!p) return p;                       // root multi-path PATCH
    if (p === 'shopCodes' || p.indexOf('shopCodes/') === 0 ||
        p === 'shopDirectory' || p.indexOf('shopDirectory/') === 0) return p;
    const m = p.match(/^shops\/[^/]+\/(.*)$/);
    if (m) {
      /* Explicit global shop record (shops/{id}/info) stays put;
         a per-shop node built for another shop is re-homed. */
      if (!PER_SHOP_ROOT.test(m[1])) return p;
      p = m[1];
    }
    if (p === 'products' || p.indexOf('products/') === 0 ||
        p === 'publicSettings/itemOff' ||
        p.indexOf('publicSettings/itemOff/') === 0) return p;
    return id === MAIN_SHOP_ID ? p : 'shops/' + id + '/' + p;
  }
  const LEGACY_PATHS = {
    orders: 'posOrders',
    adminCommands: 'posAdminQueue',
    hardwareCommands: 'posCommands',
    catalog: 'posCatalog/current',
    computerStatus: 'posComputerStatus',
    mobilePresence: 'posMobilePresence',
    receipts: 'posReceipts',
    reports: 'posReports',
    holdBills: 'posHoldBills',
    pairingRequests: 'posPairingRequests',
    deviceBundles: 'posDeviceBundles',
    security: 'posSecurity',
    securityEvents: 'posSecurityEvents'
  };
  function pathsFor(shopId) {
    const out = {};
    Object.keys(LEGACY_PATHS).forEach(k => {
      out[k] = nsPath(LEGACY_PATHS[k], shopId);
    });
    return out;
  }
  /* Shop 1: exactly the legacy literals above. Other shop: every
     pos* node under shops/{shopId}/. */
  const PATHS = pathsFor(currentShopId());
  /* Internal command type (app/master) <-> wire type (RTDB rules enum). */
  const WIRE_COMMAND_TYPE = {
    'product.upsert': 'product_upsert', 'product.delete': 'product_delete',
    'category.upsert': 'category_upsert', 'category.delete': 'category_delete',
    'price.set': 'price_change', 'stock.add': 'stock_add',
    /* Credit note rides the existing expense_add wire type: the live
       Firebase rules enum cannot change. Payload carries
       kind:'credit-note' (+ originalInvoice/amount/reason) and the
       computer distinguishes it from a plain expense by that kind. */
    'credit-note.create': 'expense_add',
    /* Old-history lookup rides stock_add (kind:'archive-lookup'):
       live rules allow stock_add for ALL active staff, so a cashier
       can date-search Receipts like the computer (Mohammed
       2027-01-01); expense_add was Admin-only in rules. Computer
       branches on payload.kind; old expense_add lookups still work. */
    'archive.lookup': 'stock_add',
    /* Report print rides expense_add too (kind:'report-print');
       live rules enum unchanged, computer branches on payload.kind. */
    'report.print': 'expense_add',
    'expense.add': 'expense_add', 'customer.upsert': 'customer_upsert',
    'customer.delete': 'customer_delete',
    'user.upsert': 'user_upsert', 'user.delete': 'user_delete',
    'settings.update': 'settings_update', 'hold.upsert': 'hold_upsert',
    'hold.delete': 'hold_delete', 'close-day': 'close_day',
    'reset-reports': 'reset_reports', 'restore-backup': 'restore_backup',
    'change-admin-pin': 'admin_pin_change',
    'receipt.reprint': 'reprint_receipt', 'printer.test': 'printer_test',
    'drawer.open': 'drawer_open'
  };
  const INTERNAL_COMMAND_TYPE = {};
  Object.keys(WIRE_COMMAND_TYPE).forEach(k => { INTERNAL_COMMAND_TYPE[WIRE_COMMAND_TYPE[k]] = k; });
  /* expense_add decodes back to expense.add; a credit note is told apart
     by payload.kind === 'credit-note', never by the wire type alone. */
  INTERNAL_COMMAND_TYPE['expense_add'] = 'expense.add';
  /* stock_add decodes back to stock.add; archive lookup is told
     apart by payload.kind === 'archive-lookup'. Without this the
     map above leaves stock_add -> 'archive.lookup' (last key wins)
     and the computer has no applier for that type, so every mobile
     date search (and stock/owner command) was rejected. */
  INTERNAL_COMMAND_TYPE['stock_add'] = 'stock.add';

  const ORDER_STATUS = ['queued_offline', 'queued', 'claimed', 'received_by_shop',
    'printed_inside', 'received_print_failed', 'held_for_admin', 'rejected', 'cancelled'];
  const COMMAND_STATUS = ['queued_offline', 'queued', 'claimed', 'applied',
    'awaiting_computer_confirm', 'confirmed', 'rejected'];
  const PAYMENTS = ['Cash', 'Card', 'Split', 'Delivery'];
  const SOURCES = ['outside', 'window'];
  /* Manual WhatsApp delivery rides source outside/window plus
     channel:'WhatsApp/Manual' (never source:'WhatsApp/Manual'
     on the wire; the master sale copies it to source). */
  const MANUAL_CHANNEL = 'WhatsApp/Manual';

  /* Admin command types mobile Admin may send. The computer applies each
     once (idempotency key) to its master data, then republishes catalog. */
  const COMMAND_TYPES = [
    'product.upsert', 'product.delete', 'category.upsert', 'category.delete',
    'price.set', 'stock.add', 'expense.add', 'credit-note.create', 'archive.lookup', 'report.print',
    'customer.upsert', 'customer.delete',
    'user.upsert', 'user.delete', 'settings.update',
    'receipt.reprint', 'hold.upsert', 'hold.delete',
    'printer.test', 'drawer.open',
    'close-day', 'reset-reports', 'restore-backup', 'change-admin-pin'
  ];
  /* Never finalized from the phone alone: Admin PIN again on the phone AND
     a human confirmation on the shop computer, and never while offline. */
  const DESTRUCTIVE = ['close-day', 'reset-reports', 'restore-backup',
    'product.delete', 'user.delete', 'change-admin-pin', 'credit-note.create'];
  const HARDWARE = ['receipt.reprint', 'printer.test', 'drawer.open'];
  /* Staff (employee) commands: reprint + stock.add for ALL cashiers
     (Mohammed 2026-12-14) so added stock and the daily Owner Report
     (stock.add kind:'owner-report', same wire type) sync to the shop
     computer / Admin. Every other employee command stays Admin-only;
     the computer re-checks device + known staff and audits it.
     Firebase rules must likewise allow stock_add in posAdminQueue
     for active staff (rules draft patch prepared, publish only
     after approval). Stock + Owner Report PDF/Monthly are
     Admin-only in the UI. */
  const STAFF_COMMANDS = ['receipt.reprint', 'stock.add', 'archive.lookup'];
  function staffCommandAllowed(type, actorName) {
    return STAFF_COMMANDS.indexOf(type) > -1;
  }

  const round2 = n => Math.round((Number(n) || 0) * 100) / 100;
  const isKey = k => typeof k === 'string' && /^[A-Za-z0-9._-]{8,128}$/.test(k);

  /* Validate + recompute an order on the computer before it touches the
     master sales/report. A tampered total/VAT/split is rejected, never
     silently trusted from the phone. Returns {ok, errors[]}. */
  function validateOrder(o) {
    const e = [];
    if (!o || typeof o !== 'object') return { ok: false, errors: ['not-an-object'] };
    if (o.schema !== SCHEMA) e.push('schema');
    if (!isKey(o.idempotencyKey)) e.push('idempotencyKey');
    if (!o.deviceId || typeof o.deviceId !== 'string') e.push('deviceId');
    if (!o.cashier || typeof o.cashier !== 'string') e.push('cashier');
    if (SOURCES.indexOf(o.source) < 0) e.push('source');
    if (PAYMENTS.indexOf(o.payment) < 0) e.push('payment');
    if (typeof o.paid !== 'boolean') e.push('paid');
    if (!Array.isArray(o.items) || !o.items.length || o.items.length > 50) e.push('items');
    let gross = 0;
    (o.items || []).forEach(i => {
      if (!i || !(i.qty > 0) || Math.floor(i.qty) !== i.qty || !(i.price >= 0) || !i.name) e.push('item');
      else gross += round2(i.price) * i.qty;
    });
    gross = round2(gross);
    const discount = round2(o.discount || 0);
    if (discount < 0 || discount > gross) e.push('discount');
    /* Manual delivery fields: all three travel together or none
       (legacy order). Charge is inside the VAT-inclusive total:
       total = gross - discount + deliveryCharge. */
    const hasChannel = o.channel != null;
    const hasCharge = o.deliveryCharge != null;
    const hasFree = o.deliveryFree != null;
    const manual = hasChannel || hasCharge || hasFree;
    let charge = 0;
    if (hasCharge) {
      if (typeof o.deliveryCharge !== 'number' ||
          !isFinite(o.deliveryCharge) || o.deliveryCharge < 0 ||
          o.deliveryCharge > 10000 ||
          round2(o.deliveryCharge) !== o.deliveryCharge)
        e.push('deliveryCharge');
      else charge = o.deliveryCharge;
    }
    if (hasFree && typeof o.deliveryFree !== 'boolean')
      e.push('deliveryFree');
    if (manual) {
      if (o.channel !== MANUAL_CHANNEL) e.push('channel');
      if (!hasCharge || !hasFree) e.push('delivery-fields-incomplete');
      if (o.payment !== 'Delivery') e.push('deliveryCharge-payment');
      if (o.mode !== 'delivery') e.push('deliveryCharge-mode');
      if (o.deliveryFree === true && charge !== 0)
        e.push('deliveryFree-charge');
      if (!o.paid) e.push('deliveryCharge-unpaid');
    }
    const total = round2(gross - discount + (manual ? charge : 0));
    if (round2(o.gross) !== gross) e.push('gross-mismatch');
    if (round2(o.total) !== total) e.push('total-mismatch');
    const vatRate = o.vatRate == null ? 15 : Number(o.vatRate);
    if (!(vatRate >= 0 && vatRate <= 100)) e.push('vatRate');
    if (round2(o.vat) !== round2(total - total / (1 + vatRate / 100))) e.push('vat-mismatch');
    if (o.paid) {
      const cash = round2(o.cashPart || 0), card = round2(o.cardPart || 0);
      if (o.payment === 'Cash' && (cash !== total || card !== 0)) e.push('cash-parts');
      if (o.payment === 'Card' && (card !== total || cash !== 0)) e.push('card-parts');
      if (o.payment === 'Split' && !(cash > 0 && cash < total && round2(cash + card) === total)) e.push('split-parts');
      if (o.payment === 'Delivery') {
        /* New manual: whole collect total on the chosen Cash/Card
           side. Legacy: 0/0 (reports count it Other). Anything
           else (split, partial, over) is tampered. */
        const legacyParts = cash === 0 && card === 0;
        const tenderParts = round2(cash + card) === total &&
          (cash === 0 || card === 0) && cash >= 0 && card >= 0;
        if (manual ? !tenderParts : !(legacyParts || tenderParts))
          e.push('delivery-parts');
        if (round2(o.received) !== total) e.push('received-mismatch');
      }
      if (o.payment === 'Cash' && round2(o.received) < total) e.push('received-less-than-total');
      if (o.payment === 'Cash' && round2(o.change) !== round2(round2(o.received) - total)) e.push('change-mismatch');
      if (o.payment === 'Split' && round2(o.received) < cash) e.push('received-less-than-cash-part');
      if (o.payment === 'Split' && round2(o.change) !== round2(round2(o.received) - cash)) e.push('split-change-mismatch');
      if ((o.payment === 'Card' || o.payment === 'Delivery') && round2(o.change || 0) !== 0) e.push('change-mismatch');
      /* showBalance must match the money fields (typed cash / cash note /
         split tendered); exact cash never carries a balance line. */
      const expectShow = (o.payment === 'Cash' && (!!o.cashNote || round2(o.received) > total))
        || (o.payment === 'Split' && round2(o.received) > cash);
      if (o.showBalance !== undefined && !!o.showBalance !== expectShow) e.push('showBalance-mismatch');
    } else {
      if (round2(o.cashPart || 0) !== 0 || round2(o.cardPart || 0) !== 0) e.push('unpaid-parts');
      if (round2(o.received || 0) !== 0 || round2(o.change || 0) !== 0) e.push('unpaid-money');
      if (o.showBalance) e.push('showBalance-mismatch');
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(o.date || ''))) e.push('date');
    if (!(o.ts > 0)) e.push('ts');
    return { ok: e.length === 0, errors: e };
  }

  let cmdCounter = 0;
  function makeCommand(input) {
    input = input || {};
    if (COMMAND_TYPES.indexOf(input.type) < 0) throw new Error('Unknown admin command: ' + input.type);
    if (!input.actor || (input.actor.role !== 'admin'
        && !(input.actor.role === 'employee' && STAFF_COMMANDS.indexOf(input.type) > -1)))
      throw new Error('Admin commands require Admin role (employee: reprint + stock add only)');
    cmdCounter += 1;
    const key = input.commandKey || [input.deviceId || 'mobile', Date.now(), cmdCounter,
        Math.random().toString(36).slice(2, 10),
        Math.random().toString(36).slice(2, 10)].join('-');
    return {
      schema: SCHEMA,
      commandKey: key,
      idempotencyKey: key,
      type: input.type,
      deviceId: input.deviceId || 'mobile',
      actorName: String(input.actor.name || 'Admin'),
      actorRole: input.actor.role,
      actorStaffId: input.actor.staffId || null,
      payload: input.payload || {},
      pinConfirmed: !!input.pinConfirmed,       // Admin PIN re-entered on phone
      pinVerifiedAt: input.pinVerifiedAt || null, // last Admin PIN verify (ms)
      computerConfirmed: false,                  // set only on the shop computer
      destructive: DESTRUCTIVE.indexOf(input.type) > -1,
      hardware: HARDWARE.indexOf(input.type) > -1,
      status: 'queued', attempts: 0, ts: input.ts || Date.now(), result: null
    };
  }
  function validateCommand(c) {
    const e = [];
    if (!c || c.schema !== SCHEMA) e.push('schema');
    if (!c || !isKey(c.commandKey)) e.push('commandKey');
    if (!c || COMMAND_TYPES.indexOf(c.type) < 0) e.push('type');
    if (c && DESTRUCTIVE.indexOf(c.type) > -1 && !c.pinConfirmed) e.push('pin-confirmation-required');
    if (c && c.actorRole === 'employee' && STAFF_COMMANDS.indexOf(c.type) < 0) e.push('employee-command-not-allowed');
    return { ok: e.length === 0, errors: e };
  }

  /* Catalog snapshot the computer publishes; phone never invents its own
     categories/products/prices/settings. PIN verifiers are NOT in the
     catalog (staff-readable): they travel only in the encrypted per-device
     bundle (shared/auth.js). Transport strips pinVerifiers if present. */
  function validateCatalog(cat) {
    const e = [];
    if (!cat || cat.schema !== SCHEMA) e.push('schema');
    if (!cat || !Array.isArray(cat.categories)) e.push('categories');
    if (!cat || !Array.isArray(cat.products)) e.push('products');
    if (!cat || !(cat.version >= 1)) e.push('version');
    return { ok: e.length === 0, errors: e };
  }

  return { SCHEMA, PATHS, LEGACY_PATHS, pathsFor, MAIN_SHOP_ID,
    normalizeShopId, currentShopId, nsPath, WIRE_COMMAND_TYPE, INTERNAL_COMMAND_TYPE, ORDER_STATUS, COMMAND_STATUS, PAYMENTS, SOURCES, MANUAL_CHANNEL,
    COMMAND_TYPES, DESTRUCTIVE, HARDWARE, STAFF_COMMANDS, staffCommandAllowed, round2, validateOrder,
    makeCommand, validateCommand, validateCatalog };
});

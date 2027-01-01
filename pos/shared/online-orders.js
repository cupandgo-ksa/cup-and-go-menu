/* Cup and Go — customer online orders core (shared computer + mobile).
   Pure logic only: normalize a Firebase /customerOrders record, status
   flow, build the master POS sale for an accepted order, and aggregate
   the Admin online report. No network, no DOM — unit tested.
   Flow (Mohammed 2026-12-15 03:31, supersedes 2026-12-14): the
   order goes DIRECT to the shop computer. COMPUTER only: popup ->
   Accept + Print (sale booked once, exact receipt prints inside)
   / Reject (only before Accept) -> Preparing -> Ready. Pickup is
   computer-only end to end: Accept -> Ready -> Collected at the
   counter; pickup NEVER appears on mobile (no popup/list/button).
   MOBILE is the driver only: a delivery order appears there only
   once the computer taps Ready (popup + list), with On the way
   only, then Delivered. No Accept/Reject/Ready/Collected button
   ever exists on mobile. Admin sees reports only.
   On the way is NOT a new Firebase status:
   it is sentToDriver=true (+ handledBy/statusAt, fields the live
   rules already allow staff to write), so no rules publish is
   needed; Received is the existing ready/preparing -> completed.
   Customer tracking already shows On the way for sentToDriver. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CNGOnlineOrders = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var OPTQ = null;
  try {
    OPTQ = (typeof module === 'object' && module.exports)
      ? require('./queue-core.js')
      : (typeof CNGMobileQueue !== 'undefined' ? CNGMobileQueue : null);
  } catch (e) { OPTQ = null; }
  function round2(n) { return Math.round((Number(n) || 0) * 100) / 100; }
  function str(v, max) {
    var s = String(v == null ? '' : v).trim();
    return max ? s.slice(0, max) : s;
  }
  var STATUSES = ['new', 'preparing', 'ready', 'completed', 'cancelled'];
  function normStatus(s) {
    s = String(s || 'new').toLowerCase();
    if (s === 'pending') return 'new';
    if (s === 'active' || s === 'accepted' || s === 'processing') return 'preparing';
    if (s === 'delivered' || s === 'done') return 'completed';
    return STATUSES.indexOf(s) > -1 ? s : 'new';
  }
  /* Reject reasons (EN/AR). Stored without a rules publish: the
     live Firebase rules let staff write handledBy (string <=80)
     but no free-text reason field, so the code rides in handledBy
     as "Name|reject:<code>" and normalize() splits it back out.
     A future rules file can add a real rejectReason field;
     normalize() already reads it if present. */
  var REJECT_REASONS = [
    { code: 'item_unavailable', en: 'Item unavailable',
      ar: 'الصنف غير متوفر' },
    { code: 'shop_busy', en: 'Shop busy / closed',
      ar: 'المحل مشغول / مغلق' },
    { code: 'delivery_area', en: 'Delivery area not covered',
      ar: 'منطقة التوصيل غير مشمولة' },
    { code: 'other', en: 'Other reason', ar: 'سبب آخر' }
  ];
  /* Auto-reject reason for a blocked number (Mohammed 2026-12-15
     15:30): label only, NOT in the manual reject picker. */
  /* Clear a stuck/test order (Mohammed 2026-12-16 16:34): the
     popup kept returning on every computer open and the only
     dismiss was Later (10-minute snooze). Clear writes the same
     cancelled status as Reject with this reason code, so the
     order leaves popup/active/driver/customer tracking, stays in
     history as cancelled test, and never enters sales/money.
     Only from 'new' (unaccepted = no sale/invoice booked yet);
     an accepted order must go through Credit Note instead. */
  var TEST_CLEAR_REASON = { code: 'test_clear',
    en: 'Test order cleared', ar: 'تم مسح طلب تجريبي' };
  var CUSTOMER_EXTRA_CANCEL_REASON = { code: 'customer_cancelled_extra_time',
    en: 'Customer cancelled — extra time', ar: 'ألغى العميل — وقت إضافي' };
  var BLOCKED_REASON = { code: 'blocked',
    en: 'This number was blocked from delivery because the previous order was cancelled. Pickup from the shop is still available.',
    ar: 'تم حظر هذا الرقم من التوصيل لأنك ألغيت طلبك في المرة السابقة. يمكنك الطلب للاستلام من المتجر.' };
  function rejectReasonLabel(code, lang) {
    if (code === 'blocked')
      return lang === 'ar' ? BLOCKED_REASON.ar : BLOCKED_REASON.en;
    if (code === 'customer_cancelled_extra_time')
      return lang === 'ar' ? CUSTOMER_EXTRA_CANCEL_REASON.ar : CUSTOMER_EXTRA_CANCEL_REASON.en;
    if (code === 'test_clear')
      return lang === 'ar' ? TEST_CLEAR_REASON.ar : TEST_CLEAR_REASON.en;
    var r = REJECT_REASONS.find(function (x) { return x.code === code; });
    if (!r) return '';
    return lang === 'ar' ? r.ar : r.en;
  }
  /* Report/history reason for one order (Mohammed 2026-12-31):
     a shop-typed Other message shows exactly as written; an
     auto-cancel (handledBy 'Auto', code shop_busy) reads
     'Auto-cancelled — not accepted in time' in the report, so
     it is never confused with a manual Shop-busy reject. The
     customer still gets the polite sorry/shop-busy message. */
  var AUTO_CANCEL_LABEL = {
    en: 'Auto-cancelled — not accepted in time',
    ar: 'أُلغي تلقائياً — لم يتم قبوله في الوقت' };
  function orderRejectLabel(o, lang) {
    if (!o) return '';
    if (str(o.rejectText, 300)) return str(o.rejectText, 300);
    var code = str(o.rejectReason, 40);
    if (code === 'shop_busy' && str(o.handledBy, 80) === 'Auto')
      return lang === 'ar' ? AUTO_CANCEL_LABEL.ar : AUTO_CANCEL_LABEL.en;
    return rejectReasonLabel(code, lang);
  }
  /* Parse handledBy reject encoding:
     "Name|reject:<code>" or "Name|reject:other|<typed text>".
     handledBy is the only staff free-text field the live rules
     allow (string <=80), so the typed message rides there. */
  function parseHandledBy(raw) {
    var h = String(raw || '');
    var m = h.match(/^(.*?)\|reject:([a-z_]+)(?:\|([\s\S]*))?$/);
    if (!m) return { by: h.slice(0, 80), code: '', text: '' };
    return { by: m[1].slice(0, 80), code: m[2],
      text: str(m[3] || '', 300) };
  }
  /* Saudi mobile canonical form 05xxxxxxxx ('' when not valid).
     05.., 9665.., +9665.., 009665.. and Arabic-Indic digits all
     fold to the same key, so a blocked number cannot slip past
     by changing its format. */
  function normPhone(v) {
    var d = String(v == null ? '' : v)
      .replace(/[\u0660-\u0669]/g, function (c) {
        return String(c.charCodeAt(0) - 0x660); })
      .replace(/[^0-9]/g, '');
    if (/^009665\d{8}$/.test(d)) d = '0' + d.slice(5);
    else if (/^9665\d{8}$/.test(d)) d = '0' + d.slice(3);
    return /^05\d{8}$/.test(d) ? d : '';
  }
  /* Member badge (Mohammed approved sample 2026-12-17): the
     customer app snapshots memberLevel + completedOrders onto
     each order. Only silver/gold/premium show a pill beside the
     customer name; normal / guest / old orders without the field
     show NOTHING (never a fake badge). One language only. */
  var MEMBER_LEVELS = ['silver', 'gold', 'premium', 'normal'];
  function normMemberLevel(v) {
    var lv = String(v == null ? '' : v).trim().toLowerCase();
    return MEMBER_LEVELS.indexOf(lv) > -1 ? lv : '';
  }
  function clampCompletedOrders(v) {
    var n = Math.floor(Number(v) || 0);
    return Math.max(0, Math.min(100000, n));
  }
  function memberBadge(o, ar) {
    var lv = normMemberLevel(o && typeof o === 'object'
      ? o.memberLevel : o);
    var label = {
      premium: ar ? '👑 عضو مميز' : '👑 Premium Member',
      gold: ar ? '🥇 عضو ذهبي' : '🥇 Gold Member',
      silver: ar ? '🥈 عضو فضي' : '🥈 Silver Member'
    }[lv];
    if (!label) return '';
    var tint = lv === 'silver'
      ? 'background:#eef1f4;color:#52606d;border:1px solid #c3ccd4'
      : 'background:#fff3d6;color:#8a5a00;border:1px solid #e3b94e';
    return '<span class="cngMemberBadge" data-member-level="' + lv +
      '" style="display:inline-flex;align-items:center;gap:4px;flex:none;' +
      'white-space:nowrap;vertical-align:middle;margin-inline-start:6px;' +
      'padding:2px 9px;border-radius:999px;font-size:11px;font-weight:900;' +
      'line-height:1.5;' + tint + '">' + label + '</span>';
  }
  /* New vs returning customer (Mohammed 2026-12-31, approved
     sample): completedOrders is the customer app's snapshot of
     orders completed BEFORE this one, so 0 = first order with
     us, >0 = returning with that many previous orders. Banner
     for computer popup + driver popup/card; one language only.
     Call/Location button row shared by both popups. */
  function customerKind(o) {
    var prev = clampCompletedOrders(o && o.completedOrders);
    return { isNew: prev === 0, previous: prev };
  }
  function customerKindBanner(o, ar) {
    var k = customerKind(o);
    if (k.isNew) return '<div data-customer-kind="new" style="' +
      'margin:0 0 10px;background:#e9f7ee;border:2px solid #0a7a55;' +
      'border-radius:14px;padding:10px 12px;text-align:center;' +
      'color:#065f43;line-height:1.45">' +
      '<div style="font-size:17px;font-weight:900">🆕 ' +
      (ar ? 'عميل جديد' : 'NEW CUSTOMER') + '</div>' +
      '<div style="font-size:13px;font-weight:800">' +
      (ar ? 'أول طلب معنا — قدّموا أفضل خدمة'
          : 'First order with us — give the best service') +
      '</div></div>';
    var lv = normMemberLevel(o && o.memberLevel);
    var lvLabel = { premium: ar ? '👑 عضو مميز' : '👑 Premium Member',
      gold: ar ? '🥇 عضو ذهبي' : '🥇 Gold Member',
      silver: ar ? '🥈 عضو فضي' : '🥈 Silver Member' }[lv] || '';
    return '<div data-customer-kind="returning" style="' +
      'margin:0 0 10px;background:#fff3d6;border:2px solid #e3b94e;' +
      'border-radius:14px;padding:10px 12px;text-align:center;' +
      'color:#8a5a00;line-height:1.45">' +
      '<div style="font-size:17px;font-weight:900">⭐ ' +
      (ar ? 'عميل سابق' : 'RETURNING CUSTOMER') + '</div>' +
      '<div style="font-size:15px;font-weight:900">' + k.previous + ' ' +
      (ar ? 'طلب سابق' : (k.previous === 1
        ? 'previous order' : 'previous orders')) +
      (lvLabel ? ' • ' + lvLabel : '') + '</div></div>';
  }
  /* Small one-line kind (Mohammed 2026-12-31): no big banner.
     Member label stays once beside the customer name. */
  function customerKindSmall(o, ar) {
    var k = customerKind(o);
    var txt = k.isNew
      ? '🆕 ' + (ar ? 'عميل جديد — أول طلب' : 'New customer — first order')
      : '⭐ ' + (ar ? 'عميل سابق' : 'Returning') + ' • ' + k.previous + ' ' +
        (ar ? 'طلب سابق' : (k.previous === 1 ? 'previous order' : 'previous orders'));
    return '<span data-customer-kind="' + (k.isNew ? 'new' : 'returning') +
      '" style="font-size:12px;font-weight:900;color:' +
      (k.isNew ? '#065f43' : '#8a5a00') + '">' + txt + '</span>';
  }
  function callLocationButtons(o, ar) {
    var btn = 'flex:1;display:flex;align-items:center;' +
      'justify-content:center;gap:7px;padding:11px 8px;' +
      'border-radius:13px;font-size:15px;font-weight:900;' +
      'text-decoration:none;box-sizing:border-box;';
    var out = '';
    if (o && o.customerPhone) out += '<a href="tel:' +
      String(o.customerPhone).replace(/[^0-9+]/g, '') + '" style="' +
      btn + 'background:#e9f7ee;border:1.5px solid #0a7a55;' +
      'color:#065f43">📞 ' + (ar ? 'اتصال' : 'Call') + '</a>';
    if (o && o.location) out += '<a target="_blank" rel="noopener" ' +
      'href="https://maps.google.com/?q=' + o.location.lat + ',' +
      o.location.lng + '" style="' + btn +
      'background:#fff3d6;border:1.5px solid #e3b94e;' +
      'color:#8a5a00">📍 ' + (ar ? 'الموقع' : 'Location') + '</a>';
    if (!out) return '';
    return '<div style="display:flex;gap:8px;margin:0 0 10px">' +
      out + '</div>';
  }
  /* Driver countdown (Mohammed 2026-12-31): the driver's own
     15 minutes (+ extra minutes taken from the customer) start
     ONLY when he taps On the way (sentToDriver + statusAt =
     that tap). Before that there is NO driver countdown — the
     preparing time is the shop's, not the driver's. Customer
     promise = preparing (admin wait, default 15) + driver
     15 + extra = 30 + extra by default.
     remainingMs <0 = late by that much. */
  function driverCountdown(o, now, waitMinutes) {
    var totalMin = Math.max(1, Math.floor(Number(waitMinutes) || 15)) +
      Math.max(0, Math.min(60, Math.floor(Number(o && o.extraMinutes) || 0)));
    var startAt = (o && o.sentToDriver)
      ? (Number(o.statusAt) || 0) : 0;
    var started = startAt > 0;
    var deadline = started ? startAt + totalMin * 60000 : 0;
    return { totalMin: totalMin, started: started, startAt: startAt,
      deadline: deadline,
      remainingMs: started
        ? deadline - (Number(now) || Date.now())
        : totalMin * 60000 };
  }
  function countdownLabel(remainingMs) {
    var late = remainingMs < 0;
    var s = Math.floor(Math.abs(remainingMs) / 1000);
    var mm = Math.floor(s / 60), ss = s % 60;
    return (late ? '+' : '') + (mm < 10 ? '0' : '') + mm + ':' +
      (ss < 10 ? '0' : '') + ss;
  }
  /* Customer directory for the computer Customers list: name +
     number only (no receipts), one row per number, newest first.
     blocked = {phone05:{name,blocked:true,...}} map or null. */
  function customerDirectory(orders, blocked) {
    var by = {};
    (orders || []).forEach(function (o) {
      if (!o) return;
      var ph = normPhone(o.customerPhone);
      if (!ph) return;
      var row = by[ph] || (by[ph] =
        { phone: ph, name: '', orders: 0, lastTs: 0,
          memberLevel: '', completedOrders: 0, memberTs: 0 });
      row.orders++;
      if ((o.ts || 0) >= row.lastTs) {
        row.lastTs = o.ts || 0;
        if (o.customerName) row.name = String(o.customerName).slice(0, 100);
      }
      /* Level from the most recent order that CARRIES a level
         (a newer old/guest order without the field must not wipe
         it; a newer 'normal' does clear the badge). */
      var lv = normMemberLevel(o.memberLevel);
      if (lv && (o.ts || 0) >= row.memberTs) {
        row.memberTs = o.ts || 0;
        row.memberLevel = lv;
        row.completedOrders = clampCompletedOrders(o.completedOrders);
      }
    });
    Object.keys(blocked || {}).forEach(function (k) {
      var ph = normPhone(k); if (!ph) return;
      var b = blocked[k];
      var row = by[ph] || (by[ph] =
        { phone: ph, name: '', orders: 0, lastTs: 0,
          memberLevel: '', completedOrders: 0, memberTs: 0 });
      if (!row.name && b && b.name) row.name = String(b.name).slice(0, 100);
    });
    return Object.keys(by).map(function (k) {
      var r = by[k];
      r.blocked = isBlockedPhone(blocked, r.phone);
      return r;
    }).sort(function (a, b) {
      if (a.blocked !== b.blocked) return a.blocked ? -1 : 1;
      return b.lastTs - a.lastTs;
    });
  }
  /* Item ON/OFF for online ordering (Mohammed 2026-12-15 16:29):
     cashier (computer + mobile Online) turns an item OFF when it
     is finished; customer app then shows it sold out and cannot
     order it. ON again = orderable. Stored in Firebase
     publicSettings/itemOff/{productKey} = {off:true,name,at,by};
     absent = ON. Shop counter sale is NOT affected. */
  function isItemOff(offMap, key) {
    if (!offMap || key == null) return false;
    var v = offMap[String(key)];
    return !!(v && (v === true || v.off === true));
  }
  function itemOffCount(offMap) {
    return Object.keys(offMap || {}).filter(function (k) {
      return isItemOff(offMap, k); }).length;
  }
  /* Rows for the cashier Items list from the website /products
     node: key + name + Arabic name + price + category + off.
     OFF items first so the cashier sees what is finished. */
  function itemAvailabilityRows(products, offMap) {
    return Object.keys(products || {}).map(function (k) {
      var v = products[k] || {};
      return { key: String(k), id: v.id,
        name: str(v.name || v.nameEn || ('Item ' + k), 100),
        nameAr: str(v.nameAr || '', 100),
        price: round2(v.price), category: str(v.category || '', 60),
        soldOut: v.soldOut === true || v.customerUnavailable === true,
        off: isItemOff(offMap, k) };
    }).filter(function (r) { return r.name; })
      .sort(function (a, b) {
        if (a.off !== b.off) return a.off ? -1 : 1;
        var ka = Number(a.key), kb = Number(b.key);
        if (isFinite(ka) && isFinite(kb)) return ka - kb;
        return a.key < b.key ? -1 : 1;
      });
  }
  function isBlockedPhone(blocked, phone) {
    var ph = normPhone(phone);
    if (!ph || !blocked) return false;
    var b = blocked[ph];
    return !!(b && (b === true || b.blocked === true));
  }
  /* Allowed transitions. Reject (cancelled) only from new: after
     Accept a sale/invoice exists, so cancelling must go through
     the Admin Credit Note flow, never by deleting the order/sale.
     Preparing can ONLY go to Ready (no early Collected/Delivered);
     On the way only from Ready (computer Ready sends it to the
     driver mobile). */
  var NEXT = {
    'new': ['preparing', 'cancelled'],
    'preparing': ['ready'],
    'ready': ['completed'],
    'completed': [],
    'cancelled': []
  };
  /* Device guard (Mohammed 2026-12-15 03:31). ctx = {device:
     'computer'|'mobile', fulfillment:'delivery'|'pickup',
     sentToDriver:bool}. Without ctx this is the bare flow check;
     WITH ctx the device split is enforced:
       computer: Accept/Reject (new), Ready (preparing, delivery
         AND pickup), Collected (ready pickup -> completed).
         NEVER On the way, NEVER delivery Delivered.
       mobile (driver): On the way (ready delivery, not yet sent),
         Delivered (on the way -> completed). NEVER Accept/Reject/
         Ready/Collected, and pickup is never a mobile order. */
  function canTransition(from, to, ctx) {
    var f = from === 'on_the_way' ? 'on_the_way' : normStatus(from);
    var ok;
    if (to === 'on_the_way') ok = f === 'ready';
    else if (f === 'on_the_way') ok = normStatus(to) === 'completed';
    else ok = (NEXT[f] || []).indexOf(normStatus(to)) > -1;
    if (!ok || !ctx || !ctx.device) return ok;
    var pickup = ctx.fulfillment === 'pickup';
    if (ctx.device === 'computer') {
      if (to === 'on_the_way') return false;
      if (normStatus(to) === 'completed') return pickup && f === 'ready';
      return true; /* preparing / cancelled / ready */
    }
    if (ctx.device === 'mobile') {
      if (pickup) return false;
      if (to === 'on_the_way') return f === 'ready' && !ctx.sentToDriver;
      if (normStatus(to) === 'completed')
        return f === 'on_the_way' ||
          (f === 'ready' && !!ctx.sentToDriver);
      return false; /* preparing / cancelled / ready: computer only */
    }
    return false;
  }
  /* Action buttons one device may show for one order. Mobile
     (driver) gets at most one: ontheway, then delivered. */
  function allowedActions(o, device) {
    if (!o) return [];
    var ctx = { device: device, fulfillment: o.fulfillment,
      sentToDriver: !!o.sentToDriver };
    var from = displayStatus(o), out = [];
    [['accept', 'preparing'], ['reject', 'cancelled'],
     ['ready', 'ready'], ['ontheway', 'on_the_way'],
     ['delivered', 'completed']].forEach(function (a) {
      if (canTransition(from, a[1], ctx)) out.push(a[0]);
    });
    return out;
  }
  /* Driver-mobile visibility: ONLY delivery orders the computer
     has made Ready (awaiting driver, or already on the way) and
     delivered history. New/Preparing/Rejected and ALL pickup
     orders are invisible on the mobile cashier/driver side.
     (Mobile Admin Online Report is a records view and still
     lists every order incl. pickup — View + Save, no controls.) */
  function driverVisible(o) {
    /* Mohammed 2026-12-31: a delivery order sits on the driver
       On-the-way page from the moment it arrives (new/preparing,
       ready or not), stays through Ready and On the way, then
       moves to Delivered history. Pickup/cancelled never here. */
    return !!(o && o.fulfillment !== 'pickup' &&
      (o.status === 'new' || o.status === 'preparing' ||
       o.status === 'ready' || o.status === 'completed'));
  }
  function driverPopupOrder(orders) {
    return (orders || []).filter(function (o) {
      return o && o.fulfillment !== 'pickup' &&
        o.status === 'ready' && !o.sentToDriver;
    }).sort(function (a, b) { return a.ts - b.ts; })[0] || null;
  }
  /* Driver has left with the order but it is not delivered yet.
     Ready only: a legacy preparing+sentToDriver order goes back
     through computer Ready before the driver can move it. */
  function isOnTheWay(o) {
    return !!(o && o.sentToDriver && o.status === 'ready');
  }
  function displayStatus(o) {
    return isOnTheWay(o) ? 'on_the_way' : normStatus(o && o.status);
  }
  /* Live driver tracking (2026-12-30): driver phone writes
     driverLoc {lat,lng,at} on the order while on the way; customer
     pin is deliveryLocation (normalized to location too). Pure
     haversine + approx ETA at ~25 km/h for the shop computer card.
     Returns null when either point is missing/invalid — callers
     show nothing (never a fake ETA). */
  function validLoc(v) {
    if (!v || typeof v !== 'object') return null;
    var lat = Number(v.lat), lng = Number(v.lng);
    if (!isFinite(lat) || !isFinite(lng) ||
        Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
    return { lat: lat, lng: lng };
  }
  function haversineM(a, b) {
    a = validLoc(a); b = validLoc(b);
    if (!a || !b) return null;
    var R = 6371000, rad = Math.PI / 180;
    var dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(a.lat * rad) * Math.cos(b.lat * rad) *
      Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  function driverEta(o) {
    if (!o) return null;
    var distM = haversineM(o.driverLoc,
      o.deliveryLocation || o.location);
    if (distM == null) return null;
    return { distM: distM, arrived: distM < 100,
      etaMin: Math.max(1, Math.ceil((distM / 1000) / 25 * 60)),
      at: Number(o.driverLoc && o.driverLoc.at) || 0 };
  }
  /* GPS device claim (Mohammed 2027-01-01): only the phone that
     tapped On the way shares GPS for that order. The claim
     {key: {by, at}} lives ONLY on that phone (localStorage) — no
     new order field, so Firebase rules can never reject the
     On-the-way save over it. Another phone logged in with the
     same driver ID has no claim and must never adopt/overwrite
     driverLoc. Pure decisions; the phone UI owns watch + writes. */
  function canShareDriverGeo(user, opts) {
    opts = opts || {};
    /* Proper driver auth only: employee role + a name, NOT on the
       PIN/pair screen (authMode — currentUser still holds the last
       or default employee there), driver switch not OFF. Admin
       (owner phone merely viewing) never shares. */
    return !!(user && user.role === 'employee' &&
      str(user.name, 80).trim() && !opts.authMode &&
      opts.driverEnabled !== false);
  }
  function geoClaimBy(claim) {
    return (claim && typeof claim === 'object')
      ? str(claim.by, 80).trim().toLowerCase() : '';
  }
  /* Order keys THIS device may share for: on-the-way delivery
     orders claimed here by the currently logged-in driver. */
  function geoClaimKeys(orders, claims, user) {
    if (!user || user.role !== 'employee') return [];
    var me = str(user.name, 80).trim().toLowerCase();
    if (!me || !claims || typeof claims !== 'object') return [];
    return (orders || []).filter(function (o) {
      return o && o.fulfillment !== 'pickup' && isOnTheWay(o) &&
        geoClaimBy(claims[o.key]) === me;
    }).map(function (o) { return o.key; });
  }
  var GEO_CLAIM_MAX_MS = 24 * 3600 * 1000;
  /* Drop claims that can never share again: malformed, older than
     24h, order delivered/cancelled/pickup, or the On-the-way save
     never landed (still not on the way 10 min after the tap).
     Unknown order (not in this phone's cache yet) keeps its claim
     so reopening the app mid-delivery resumes sharing. */
  function pruneGeoClaims(claims, orders, now) {
    now = Number(now) || Date.now();
    var byKey = {};
    (orders || []).forEach(function (o) { if (o) byKey[o.key] = o; });
    var out = {};
    Object.keys(claims || {}).forEach(function (k) {
      var c = claims[k];
      if (!geoClaimBy(c)) return;
      var at = Number(c.at) || 0;
      if (!at || now - at > GEO_CLAIM_MAX_MS ||
          at - now > 5 * 60 * 1000) return;
      var o = byKey[k];
      if (o && !(o.fulfillment !== 'pickup' && isOnTheWay(o))) {
        var st = normStatus(o.status);
        if (o.fulfillment === 'pickup' || st === 'completed' ||
            st === 'cancelled' || now - at > 10 * 60 * 1000) return;
      }
      out[k] = { by: str(c.by, 80), at: at };
    });
    return out;
  }
  function isOpen(o) {
    var s = normStatus(o && o.status);
    return s === 'new' || s === 'preparing' || s === 'ready';
  }
  /* Running-delivery limit (Mohammed 2026-12-28): at most
     maxRunningDeliveryOrders home-delivery orders running at
     once (default 2, 0 = no limit, clamp 0-20); pickup never
     counts and is never paused. Customers claim a slot by
     transaction on publicSettings/deliveryRunningCount (they
     cannot read other orders); POS decrements that counter on
     every terminal transition and the shop computer reconciles
     it to the true running count, so drift self-heals and
     delivery can never lock forever. Counter writes here are
     ETag CAS over the REST transport (_db), floor 0, retry on
     412, and NEVER throw: selling/delivering never waits or
     fails because of this counter. */
  var DELIVERY_COUNTER_PATH = 'publicSettings/deliveryRunningCount';
  function clampMaxRunningDeliveryOrders(v) {
    if (v === undefined || v === null || v === '') return 2;
    var n = Math.floor(Number(v));
    if (!isFinite(n)) return 2;
    return Math.min(20, Math.max(0, n));
  }
  function isRunningDelivery(o) {
    return !!o && String(o.fulfillment || 'delivery').toLowerCase() !== 'pickup' &&
      isOpen(o) && !o.cloudGone && !o.staleFinished;
  }
  function runningDeliveryCount(orders) {
    return (orders || []).filter(isRunningDelivery).length;
  }
  /* ETag CAS set of the counter to target(counter), or no write
     when target returns null (already right / floor). */
  function deliveryCounterCas(db, target, tries) {
    if (!db || !db._db) return Promise.resolve(false);
    tries = tries == null ? 5 : tries;
    return db._db('GET', DELIVERY_COUNTER_PATH, undefined, { etag: true })
      .then(function (cur) {
        var now = Math.max(0, Math.floor(Number(cur && cur.data) || 0));
        var next = target(now);
        if (next === null || next === undefined || next === now)
          return true;
        return db._db('PUT', DELIVERY_COUNTER_PATH, next,
          { ifMatch: (cur && cur.etag) || 'null_etag' })
          .then(function (r) {
            if (r && r.ok) return true;
            if (r && r.status === 412 && tries > 0)
              return deliveryCounterCas(db, target, tries - 1);
            return false;
          });
      }).catch(function () { return false; });
  }
  /* Terminal transition of a running DELIVERY order (delivered,
     rejected, auto-cancel, blocked, cleared) releases its slot.
     Pickup / non-terminal / already-finished: no-op. Call only
     AFTER the status write succeeded. */
  function releaseDeliverySlot(db, o, to) {
    var dest = normStatus(to);
    if (!isRunningDelivery(o) ||
        (dest !== 'completed' && dest !== 'cancelled'))
      return Promise.resolve(false);
    return deliveryCounterCas(db, function (now) {
      return now > 0 ? now - 1 : null;
    });
  }
  /* Absolute reconcile to the true running-delivery count.
     Caller debounces (computer: after load / order change) so a
     just-claimed slot whose order write is still travelling is
     not erased before the order itself lands. */
  function reconcileDeliveryCounter(db, orders) {
    var truth = runningDeliveryCount(orders);
    return deliveryCounterCas(db, function () { return truth; });
  }
  function shortId(o) {
    var id = String((o && (o.id || o.timestamp)) || '');
    return id.length > 6 ? id.slice(-6) : id;
  }
  function itemOptions(it) {
    var opts = [];
    if (it.flavour) opts.push(str(it.flavour, 60));
    if (it.size) opts.push(str(it.size, 60));
    if (Array.isArray(it.options)) it.options.forEach(function (x) {
      var s = str(x, 60); if (s && opts.indexOf(s) < 0) opts.push(s);
    });
    return opts;
  }
  function normalize(key, raw) {
    if (!raw || typeof raw !== 'object') return null;
    var items = (Array.isArray(raw.items) ? raw.items : []).map(function (it) {
      if (!it || typeof it !== 'object') return null;
      var qty = Math.max(1, Math.min(99, Math.floor(Number(it.qty) || 1)));
      var price = round2(it.price);
      return {
        id: it.id == null ? '' : it.id,
        productKey: str(it.productKey, 80),
        name: str(it.name, 140) || 'Item',
        price: price, qty: qty,
        note: str(it.note, 200),
        options: itemOptions(it),
        isOffer: !!it.isOffer
      };
    }).filter(Boolean);
    if (!items.length) return null;
    var subtotal = raw.subtotal != null ? round2(raw.subtotal)
      : round2(items.reduce(function (a, i) { return a + i.price * i.qty; }, 0));
    var discount = round2(raw.discountAmount || raw.discount || 0);
    var fulfillment = String(raw.fulfillment || 'delivery').toLowerCase() === 'pickup'
      ? 'pickup' : 'delivery';
    var deliveryCharge = fulfillment === 'pickup' ? 0
      : round2(raw.deliveryCharge || 0);
    var total = raw.total != null ? round2(raw.total)
      : round2(subtotal - discount + deliveryCharge);
    var ts = Number(raw.timestamp || raw.id) || 0;
    var loc = validLoc(raw.deliveryLocation);
    var dloc = validLoc(raw.driverLoc);
    return {
      key: String(key || ''),
      id: raw.id != null ? raw.id : ts,
      ts: ts,
      status: normStatus(raw.status),
      items: items,
      subtotal: subtotal, discount: discount, fulfillment: fulfillment,
      deliveryCharge: deliveryCharge, total: total,
      customerName: str(raw.customerName || raw.cashier, 100),
      memberLevel: normMemberLevel(raw.memberLevel),
      completedOrders: clampCompletedOrders(raw.completedOrders),
      customerPhone: str(raw.customerPhone, 24),
      customerNote: str(raw.customerNote, 300),
      paymentMethod: String(raw.paymentMethod || 'Cash').toLowerCase() === 'card'
        ? 'Card' : 'Cash',
      cashNote: str(raw.cashNote, 24),
      address: str(raw.deliveryAddress || raw.address, 300),
      location: loc,
      deliveryLocation: loc,
      driverLoc: dloc ? { lat: dloc.lat, lng: dloc.lng,
        at: Number(raw.driverLoc.at) || 0 } : null,
      housePhotoUrl: str(raw.housePhotoUrl, 500),
      invoice: raw.invoice != null ? Number(raw.invoice) : null,
      ticketNo: raw.ticketNo != null ? Number(raw.ticketNo) : null,
      handledBy: parseHandledBy(raw.handledBy).by,
      rejectReason: str(raw.rejectReason, 40) ||
        parseHandledBy(raw.handledBy).code,
      rejectText: str(raw.rejectText, 300) ||
        parseHandledBy(raw.handledBy).text,
      acceptedAt: Number(raw.acceptedAt) || 0,
      readyAt: Number(raw.readyAt) || 0,
      completedAt: Number(raw.completedAt) || 0,
      cancelledAt: Number(raw.cancelledAt) || 0,
      sentToDriver: !!raw.sentToDriver,
      extraMinutes: Math.max(0, Math.min(60, Math.floor(Number(raw.extraMinutes) || 0))),
      statusAt: Number(raw.statusAt) || 0,
      /* Shop-received ack time: while still 'new', a statusAt can
         only be the computer's arrival ack (see ackPatch); after
         Accept/Reject statusAt means that later move instead. */
      shopAckAt: normStatus(raw.status) === 'new'
        ? (Number(raw.statusAt) || 0) : 0,
      source: str(raw.source, 24)
    };
  }
  /* Cash the driver must collect / change to carry. cashNote is the
     note the customer chose in the app ('500','200','100','50','exact'). */
  function cashDue(o) {
    if (!o || o.paymentMethod !== 'Cash') return { received: 0, change: 0, exact: false };
    var note = Number(o.cashNote);
    if (!note || note <= o.total) return { received: o.total, change: 0, exact: true };
    return { received: note, change: round2(note - o.total), exact: false };
  }
  /* Master sale for an accepted order. Invoice/ticket are assigned by
     the shop computer only (bookExternalSale); this builds everything
     else. mode 'delivery' + payment Cash/Card keeps Delivery totals
     AND the Cash/Card split correct in every report. */
  function buildSale(o, opts) {
    opts = opts || {};
    var vatRate = Number(opts.vatRate == null ? 15 : opts.vatRate);
    var due = cashDue(o);
    var total = round2(o.total);
    return {
      ts: Number(opts.ts) || Date.now(),
      date: opts.date || '',
      mode: o.fulfillment === 'pickup' ? 'shop' : 'delivery',
      fulfillment: o.fulfillment === 'pickup' ? 'pickup' : 'delivery',
      payment: o.paymentMethod,
      cashier: str(opts.cashier, 80) || 'Online',
      items: o.items.map(function (i) {
        return { id: i.id, name: i.name, price: i.price, qty: i.qty,
          options: i.options.slice(), note: i.note || '' };
      }),
      total: total,
      vat: round2(total - total / (1 + vatRate / 100)),
      vatRate: vatRate,
      discount: round2(o.discount || 0),
      deliveryCharge: o.fulfillment === 'pickup' ? 0
        : round2(o.deliveryCharge || 0),
      received: o.paymentMethod === 'Cash' ? due.received : total,
      change: o.paymentMethod === 'Cash' ? due.change : 0,
      cashNote: o.paymentMethod === 'Cash' && !due.exact,
      showBalance: o.paymentMethod === 'Cash' && !due.exact,
      cashPart: o.paymentMethod === 'Cash' ? total : 0,
      cardPart: o.paymentMethod === 'Card' ? total : 0,
      source: 'Online Order',
      onlineOrderKey: o.key,
      onlineOrderId: o.id,
      customerName: o.customerName,
      customerPhone: o.customerPhone,
      customerNote: o.customerNote,
      deliveryAddress: o.address,
      cashNoteValue: o.cashNote || ''
    };
  }
  function dayKey(ts) {
    var d = new Date(Number(ts) || 0);
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }
  /* Admin online report aggregate over normalized orders.
     Accepted money = preparing/ready/completed (a sale exists).
     Cancelled/new are counted separately, never in money. */
  function aggregate(orders) {
    var r = { orders: 0, accepted: 0, cancelled: 0, waiting: 0,
      onTheWay: 0, delivered: 0, pickupOrders: 0, deliveryOrders: 0,
      pickupTotal: 0, deliveryTotal: 0, deliveryItems: 0, itemsTotal: 0,
      total: 0, cash: 0, card: 0, deliveryCharge: 0, discount: 0,
      itemsQty: 0, items: {} };
    (orders || []).forEach(function (o) {
      if (!o) return;
      r.orders++;
      if (o.status === 'cancelled') { r.cancelled++; return; }
      if (o.status === 'new') { r.waiting++; return; }
      r.accepted++;
      if (isOnTheWay(o)) r.onTheWay++;
      if (o.status === 'completed') r.delivered++;
      r.total = round2(r.total + o.total);
      if (o.paymentMethod === 'Card') r.card = round2(r.card + o.total);
      else r.cash = round2(r.cash + o.total);
      r.deliveryCharge = round2(r.deliveryCharge + (o.deliveryCharge || 0));
      /* Separate accounts for the owner: delivery-charge money apart
         from delivery item money apart from pickup (shop) money.
         itemsTotal = total - deliveryCharge (net of discount). */
      var itemsNet = round2(o.total - (o.deliveryCharge || 0));
      r.itemsTotal = round2(r.itemsTotal + itemsNet);
      if (o.fulfillment === 'pickup') {
        r.pickupOrders++; r.pickupTotal = round2(r.pickupTotal + o.total);
      } else {
        r.deliveryOrders++;
        r.deliveryTotal = round2(r.deliveryTotal + o.total);
        r.deliveryItems = round2(r.deliveryItems + itemsNet);
      }
      r.discount = round2(r.discount + (o.discount || 0));
      o.items.forEach(function (i) {
        r.itemsQty += i.qty;
        /* Base name main row + selection sub-line counts, same as
           every other report (Mohammed 2027-01-02). */
        var Q = OPTQ;
        var k = Q ? Q.optionBaseName(i) : i.name;
        if (!r.items[k]) r.items[k] = { name: k, price: i.price, qty: 0, amount: 0 };
        if (Q) Q.addOptCount(r.items[k], i, i.qty);
        r.items[k].qty += i.qty;
        r.items[k].amount = round2(r.items[k].amount + i.price * i.qty);
      });
    });
    r.itemRows = Object.keys(r.items).map(function (k) { return r.items[k]; })
      .sort(function (a, b) { return b.qty - a.qty || a.name.localeCompare(b.name); });
    delete r.items;
    return r;
  }
  /* Report day of an order: the booked sale's business date when the
     shop computer has booked it (so the Online Report matches the
     Day Close totals even for orders placed/accepted after
     midnight), otherwise the calendar day the customer ordered. */
  function orderDay(o, sale) {
    if (sale && /^\d{4}-\d{2}-\d{2}$/.test(String(sale.date || '')))
      return sale.date;
    return dayKey(o && o.ts);
  }
  function filterRange(orders, fromDay, toDay, dateOf) {
    return (orders || []).filter(function (o) {
      var d = dateOf ? dateOf(o) : dayKey(o.ts);
      return (!fromDay || d >= fromDay) && (!toDay || d <= toDay);
    });
  }
  /* Receipt/report type (Mohammed 2026-12-15): pickup = PICKUP,
     delivery (online or manual) = DELIVERY, rejected = REJECTED,
     counter = SHOP. No ONLINE type label any more. `order` is the
     linked online order when known. Existing booked sales that
     predate the fulfillment field are derived, never rewritten:
     an online sale was booked mode 'shop' only for pickup and
     mode 'delivery' only for delivery, so mode tells the type. */
  function saleChannel(sale, order) {
    sale = sale || {}; order = order || {};
    if (sale.rejected || sale.status === 'rejected' ||
        sale.status === 'cancelled' || order.status === 'cancelled')
      return 'rejected';
    var ff = String(sale.fulfillment || order.fulfillment || '')
      .toLowerCase();
    if (ff === 'pickup') return 'pickup';
    if (ff === 'delivery') return 'delivery';
    var online = !!(sale.onlineOrderKey ||
      sale.source === 'Online Order' || order.key);
    if (online) return sale.mode === 'shop' ? 'pickup' : 'delivery';
    if (sale.mode === 'delivery' || sale.payment === 'Delivery')
      return 'delivery';
    return 'shop';
  }
  var CHANNEL_LABELS = {
    pickup: { en: 'PICKUP', ar: 'استلام من المتجر' },
    delivery: { en: 'DELIVERY', ar: 'توصيل' },
    rejected: { en: 'REJECTED', ar: 'مرفوض' },
    shop: { en: 'SHOP', ar: 'محل' }
  };
  function channelLabel(channel, lang) {
    var l = CHANNEL_LABELS[channel] || CHANNEL_LABELS.shop;
    return lang === 'ar' ? l.ar : l.en;
  }
  /* Type label for one sale and/or its linked online order. */
  function saleTypeLabel(sale, order, lang) {
    return channelLabel(saleChannel(sale, order), lang);
  }
  /* Sale-shaped record for View/Print of one online order.
     Booked sale: returned as a copy with fulfillment backfilled
     from the order when an older record lacks it (the stored
     record is never mutated here). No booked sale (rejected or
     still waiting): built from the order with NO invoice/ticket
     fabricated and paid=false, so the receipt shape shows
     REJECTED / NOT PAID and it can never enter sales totals —
     it is a view/print copy only, never pushed into sales. */
  function receiptSaleForOrder(o, sale, opts) {
    opts = opts || {};
    if (sale) {
      var copy = Object.assign({}, sale);
      if (!copy.fulfillment && o && o.fulfillment)
        copy.fulfillment = o.fulfillment;
      if (copy.paid === undefined) copy.paid = true;
      return copy;
    }
    if (!o) return null;
    var rejected = normStatus(o.status) === 'cancelled';
    var built = buildSale(o, { ts: (o && (o.acceptedAt || o.ts)) ||
        opts.ts, cashier: opts.cashier || (o && o.handledBy) ||
        'Online', vatRate: opts.vatRate });
    built.invoice = (o && o.invoice) || null;
    built.ticketNo = (o && o.ticketNo) || null;
    built.date = opts.date || dayKey(o && o.ts);
    built.paid = !rejected && !!built.invoice;
    built.rejected = rejected;
    built.status = normStatus(o.status);
    built.rejectReason = (o && o.rejectReason) || '';
    built.rejectText = (o && o.rejectText) || '';
    built.handledBy = (o && o.handledBy) || built.cashier || '';
    if (!built.paid) { built.showBalance = false; built.change = 0; }
    return built;
  }
  /* Receipts list order: newest date first, then highest invoice
     serial first (then newest time). */
  function sortReceipts(list) {
    return (list || []).slice().sort(function (a, b) {
      var da = String(a.date || ''), db = String(b.date || '');
      if (da !== db) return db < da ? -1 : 1;
      var ia = Number(a.invoice), ib = Number(b.invoice);
      if (isFinite(ia) && isFinite(ib) && ia !== ib) return ib - ia;
      return (Number(b.ts) || 0) - (Number(a.ts) || 0);
    });
  }
  /* Day Close breakdown over booked sales (one account, split for
     the owner): shop sales (counter + online pickup), delivery item
     sales, delivery-charge money, cash/card, grand total. Credit
     notes (negative totals) net in their own channel. */
  function dayBreakdown(sales) {
    var r = { shop: 0, deliveryItems: 0, deliveryCharge: 0, pickup: 0,
      deliveryTotal: 0, cash: 0, card: 0, other: 0, total: 0, invoices: 0,
      shopInvoices: 0, deliveryInvoices: 0 };
    (sales || []).forEach(function (s) {
      if (!s) return;
      var total = round2(s.total || 0);
      /* Credit-note charge nets negative however it was stored. */
      var charge = s.type === 'credit-note'
        ? -Math.abs(round2(s.deliveryCharge || 0))
        : round2(s.deliveryCharge || 0);
      /* Stored sale lost its charge field: total = items -
         discount + extra + charge, difference is the charge. */
      if (!charge && s.type !== 'credit-note' &&
          (s.mode === 'delivery' || s.payment === 'Delivery')) {
        var itemsTotal = (s.items || []).reduce(function (a, i) {
          return a + Math.abs((i.price || 0) * (i.qty || 0));
        }, 0);
        var diff = round2(total - itemsTotal + (s.discount || 0) -
          (s.extra || s.extraCharge || 0));
        if (itemsTotal > 0 && diff > 0.004) charge = diff;
      }
      r.invoices++; r.total = round2(r.total + total);
      /* Tender from parts whenever booked (Split, online, new
         manual WhatsApp delivery). Legacy manual Delivery 0/0 =
         Other everywhere, never cash (tender unknown). Plain
         Cash/Card shop sales without parts keep their side. */
      var cashPart = round2(s.cashPart || 0);
      var cardPart = round2(s.cardPart || 0);
      if (cashPart || cardPart) {
        r.cash = round2(r.cash + cashPart);
        r.card = round2(r.card + cardPart);
      } else if (s.payment === 'Card') r.card = round2(r.card + total);
      else if (s.payment === 'Cash') r.cash = round2(r.cash + total);
      else r.other = round2(r.other + total);
      if (s.mode === 'delivery' || s.payment === 'Delivery') {
        r.deliveryInvoices++;
        r.deliveryCharge = round2(r.deliveryCharge + charge);
        r.deliveryItems = round2(r.deliveryItems + total - charge);
        r.deliveryTotal = round2(r.deliveryTotal + total);
      } else {
        r.shopInvoices++; r.shop = round2(r.shop + total);
        /* Legacy online pickup sales may lack fulfillment; they
           were booked mode 'shop' + online link (see saleChannel). */
        if (saleChannel(s) === 'pickup')
          r.pickup = round2(r.pickup + total);
      }
    });
    return r;
  }
  /* Status write payload for Firebase (partial update). */
  function statusPatch(o, to, by, now, reasonCode, rejectText) {
    now = Number(now) || Date.now();
    /* On the way: no status write (live rules allow only the known
       status transitions); sentToDriver/handledBy/statusAt are the
       already-allowed staff fields. statusAt doubles as the sent
       time for the customer tracking timer. */
    if (to === 'on_the_way')
      return { sentToDriver: true, handledBy: str(by, 80), statusAt: now };
    to = normStatus(to);
    var p = { status: to, handledBy: str(by, 80), statusAt: now };
    if (to === 'preparing') p.acceptedAt = now;
    if (to === 'ready') p.readyAt = now;
    if (to === 'completed') { p.completedAt = now; p.sentToDriver = true; }
    if (to === 'cancelled') {
      p.cancelledAt = now;
      var rc = (reasonCode === 'blocked' || reasonCode === 'test_clear' ||
        reasonCode === 'customer_cancelled_extra_time' ||
        REJECT_REASONS.some(
        function (x) { return x.code === reasonCode; }))
        ? reasonCode : 'other';
      var txt = rc === 'other' ? str(rejectText, 300) : '';
      if (txt) {
        /* Fit handledBy <=80 (live rules): name + code + text. */
        var head = (str(by, 20) || 'Cashier') + '|reject:other|';
        p.handledBy = head + txt.slice(0, Math.max(0, 80 - head.length));
      } else {
        p.handledBy = (str(by, 55) || 'Cashier') + '|reject:' + rc;
      }
    }
    return p;
  }
  /* statusPatch, but only when this device may make the move;
     null = blocked (wrong device / wrong state / pickup on
     mobile). UIs must write through this, never statusPatch. */
  /* Clear patch for a stuck/test order: null unless the order is
     still 'new' (unaccepted, no sale booked). Computer only. */
  function clearOrderPatch(o, by, now) {
    if (!o || normStatus(o.status) !== 'new') return null;
    var p = statusPatch(o, 'cancelled', by, now, 'test_clear');
    p.sentToDriver = false;
    return p;
  }
  /* Order-received ack (Mohammed 2026-12-16 21:32): the customer
     app stays on Processing until the order actually arrives on
     the shop computer, then shows the tick. The computer PATCHes
     ONLY {handledBy, statusAt} on first seeing a fresh cloud
     'new' order — status stays 'new', so Accept/Reject flow and
     the live rules (staff may write handledBy/statusAt) are
     untouched. Pure decision: returns the patch, or null when no
     ack must be sent:
       - not 'new' (already accepted/rejected/finished), or
       - already acked (handledBy / statusAt / shopAckAt set), or
       - not fresh: ts older than 15 min (no ack spam for old
         orders when the computer reopens; a small future clock
         skew from the customer's phone is still fresh), or
       - opts.blocked (blocked delivery order about to auto-
         reject — never tick it first), or
       - stale-finished/tombstone/cloud-gone local record.
     Once-per-session + retry pacing live in the computer caller. */
  var ACK_FRESH_MS = 15 * 60 * 1000;
  function ackPatch(o, now, by, opts) {
    opts = opts || {};
    if (!o || normStatus(o.status) !== 'new') return null;
    if (opts.blocked || opts.staleFinished || opts.tombstone ||
        o.staleFinished || o.cloudGone) return null;
    if (str(o.handledBy, 80) || Number(o.statusAt) > 0 ||
        Number(o.shopAckAt) > 0) return null;
    now = Number(now) || Date.now();
    var ts = Number(o.ts || o.timestamp || o.id) || 0;
    if (!ts) return null;
    var age = now - ts;
    if (age > ACK_FRESH_MS || age < -5 * 60 * 1000) return null;
    return { handledBy: str(by, 80) || 'Cashier', statusAt: now };
  }
  /* Auto-cancel (Mohammed 2026-12-17; 4 minutes 2026-12-31):
     an order still 'new' (not Accepted) 4 minutes after
     placement auto-cancels. The computer popup shows a small
     Accept-within countdown; the customer gets the polite
     sorry/shop-busy message (code shop_busy), while the report
     reads 'Auto-cancelled — not accepted in time' via the
     'Auto' handledBy prefix. Pure decision only; computer
     caller CAS-patches expect 'new', so a just-Accepted order
     can never be cancelled by a race. History stays, no
     sale/money booked. When the shop software is closed, the
     customer's own phone sends the same cancel (needs the
     Firebase owner-cancel rule at 240000ms). */
  var AUTO_CANCEL_MS = 4 * 60 * 1000;
  /* Admin control (Mohammed 2026-12-31): publicSettings/
     autoCancelMinutes, default 4, whole minutes 1-30. Read live
     by computer + customer so one setting controls both; a
     missing/invalid value is always the safe default 4. */
  function clampAutoCancelMinutes(v) {
    var n = Number(v);
    if (!isFinite(n)) return 4;
    return Math.max(1, Math.min(30, Math.round(n)));
  }
  function autoCancelMs(minutes) {
    return clampAutoCancelMinutes(minutes) * 60 * 1000;
  }
  function acceptCountdown(o, now, minutes) {
    var ts = Number(o && (o.ts || o.timestamp || o.id)) || 0;
    var deadline = ts ? ts + autoCancelMs(minutes) : 0;
    return { deadline: deadline,
      remainingMs: deadline ? deadline - (Number(now) || Date.now()) : 0 };
  }
  function autoCancelPatch(o, now, by, minutes) {
    if (!o || normStatus(o.status) !== 'new') return null;
    if (o.acceptedAt || o.sentToDriver || o.staleFinished || o.cloudGone) return null;
    now = Number(now) || Date.now();
    var ts = Number(o.ts || o.timestamp || o.id) || 0;
    if (!ts || now - ts < autoCancelMs(minutes)) return null;
    var p = statusPatch(o, 'cancelled', 'Auto', now, 'shop_busy');
    p.sentToDriver = false;
    return p;
  }
  function guardedStatusPatch(o, to, by, now, reasonCode, device, rejectText) {
    if (!o || !canTransition(displayStatus(o), to, { device: device,
      fulfillment: o.fulfillment, sentToDriver: !!o.sentToDriver }))
      return null;
    return statusPatch(o, to, by, now, reasonCode, rejectText);
  }

  /* Customer-note translation (Mohammed 2026-12-16): a Saudi
     customer writes the order note in Arabic; the shop staff are
     Bangladeshi and cannot read it. The note popup/card shows
     Translate buttons — Bangla FIRST, then English — so staff
     understand the note. Translation is display-only for the
     shop: the original note stays on the order and prints on the
     receipt exactly as the customer wrote it. Free no-key
     endpoints, tried in order (Google translate_a, then
     MyMemory); internet is needed, failure is shown plainly and
     tapping again retries. Note text is sent to that translation
     service only when staff tap / the popup auto-loads Bangla. */
  function noteTranslateLangs(note) {
    var n = str(note, 300);
    if (!n) return [];
    /* Arabic anywhere (even mixed with Bangla) still needs
       translation for the Arabic part — Bangla first, then English. */
    if (/[\u0600-\u06FF]/.test(n)) return ['bn', 'en'];
    if (/[\u0980-\u09FF]/.test(n) && !/[A-Za-z]/.test(n)) return [];
    if (/[A-Za-z]/.test(n)) return ['bn']; /* English note -> Bangla */
    return [];
  }

  /* Saudi-dialect cleanup BEFORE translation + post-fix AFTER
     (Mohammed 2026-12-16: ربع ساعه came out as one hour, Bangla
     garbled). Dialect words are rewritten to plain Arabic the
     translator understands; time phrases are pinned so
     ربع ساعة is always 15 minutes, never one hour. */
  function cleanDialectNote(note) {
    var n = str(note, 300);
    /* Word-boundary safe (audit bug 20): Arabic has no \b, so a
       boundary is start/end/space/punctuation. A blanket عندي
       rewrite corrupted allergy notes ('عندي حساسية' = I have an
       allergy, NOT 'it reaches me'), and bare ابي mangled حسابي /
       كتابي. Only the delivery phrase يكون عندي is rewritten, and
       only as whole words. ربع ساعه stays pinned to 15 minutes and
       الكوكيز (cookies) is pinned to a word translators keep. */
    var B = "(^|[\\s،,؛;:.!?؟()\"'])";
    var A = "(?=$|[\\s،,؛;:.!?؟()\"'])";
    var reps = [
      [new RegExp(B + 'ملاحظة\\s*[:：]?' + A, 'g'), '$1'],
      [new RegExp(B + 'ربع\\s*(?:ساعه|ساعة)' + A, 'g'), '$1' + '15 دقيقة'],
      [new RegExp(B + 'نص\\s*(?:ساعه|ساعة)' + A, 'g'), '$1' + '30 دقيقة'],
      [/لا\s*تتأخرون\s*بالطلب/g, 'لا تتأخروا في الطلب'],
      [new RegExp(B + 'لا\\s*تتأخرون' + A, 'g'), '$1' + 'لا تتأخروا'],
      [new RegExp(B + 'ويكون\\s*عندي' + A, 'g'), '$1' + 'ويصلني'],
      [new RegExp(B + 'يكون\\s*عندي' + A, 'g'), '$1' + 'يصلني'],
      [new RegExp(B + '(?:ابي|أبي|ابغى|أبغى)' + A, 'g'), '$1' + 'أريد'],
      [new RegExp(B + 'الكوكيز' + A, 'g'), '$1' + 'بسكويت الكوكيز'],
      [new RegExp(B + 'مو' + A, 'g'), '$1' + 'ليس'],
      [/جديد\s*ليس\s*قديم/g, 'جديداً وليس قديماً']
    ];
    reps.forEach(function (r) { n = n.replace(r[0], r[1]); });
    return n.replace(/\s+/g, ' ').trim();
  }
  function fixTranslatedNote(text, lang) {
    var t = String(text || '').trim();
    t = t.replace(/^(Note|দ্রষ্টব্য|নোট)\s*[:：]\s*/i, '');
    if (lang === 'bn') {
      t = t.replace(/এক\s*ঘণ্টার\s*এক\s*চতুর্থাংশ/g, '১৫ মিনিট')
           .replace(/এক\s*ঘন্টার\s*এক\s*চতুর্থাংশ/g, '১৫ মিনিট')
           .replace(/ঘণ্টার\s*চতুর্থাংশ/g, '১৫ মিনিট')
           .replace(/15\s*মিনিট/g, '১৫ মিনিট')
           .replace(/আপনার\s*অর্ডার\s*দেরি\s*করবেন\s*না/g, 'দেরি করবেন না')
           .replace(/অর্ডার\s*দেরি\s*করবেন\s*না/g, 'দেরি করবেন না');
    } else if (lang === 'en') {
      t = t.replace(/a quarter of an hour/gi, '15 minutes')
           .replace(/quarter of an hour/gi, '15 minutes')
           .replace(/I will order 15 minutes and I will have it/gi,
             'I need it within 15 minutes')
           .replace(/do not delay your order/gi, "please don't delay");
    }
    return t;
  }
  function parseGtx(data) {
    if (!data || !data[0] || !data[0].length) return '';
    return data[0].map(function (seg) {
      return seg && seg[0] ? String(seg[0]) : '';
    }).join('').trim();
  }
  function parseMyMemory(data) {
    if (!data || Number(data.responseStatus) !== 200) return '';
    var t = data.responseData &&
      String(data.responseData.translatedText || '').trim();
    if (!t || /QUERY LENGTH|INVALID|NO QUERY/i.test(t)) return '';
    return t;
  }
  function translateUrls(note, lang) {
    var q = encodeURIComponent(cleanDialectNote(note));
    var src = /[\u0600-\u06FF]/.test(String(note || '')) ? 'ar' : 'en';
    return [
      { url: 'https://translate.googleapis.com/translate_a/single' +
          '?client=dict-chrome-ex&sl=auto&tl=' + lang + '&dt=t&q=' + q,
        parse: parseGtx },
      { url: 'https://translate.googleapis.com/translate_a/single' +
          '?client=gtx&sl=auto&tl=' + lang + '&dt=t&q=' + q,
        parse: parseGtx },
      { url: 'https://api.mymemory.translated.net/get?q=' + q +
          '&langpair=' + src + '|' + lang,
        parse: parseMyMemory }
    ];
  }
  /* fetchFn injectable for tests; defaults to global fetch.
     Resolves the translated text, rejects if every endpoint
     fails (offline / rate-limited) so the UI can say so plainly. */
  var TRANSLATE_TIMEOUT_MS = 8000;
  function translateNote(note, lang, fetchFn) {
    var f = fetchFn || (typeof fetch !== 'undefined' ? fetch : null);
    if (!f || !str(note, 300) || (lang !== 'bn' && lang !== 'en'))
      return Promise.reject(new Error('translate-unavailable'));
    var tries = translateUrls(note, lang);
    /* Hard 8s overall deadline (audit bug 20): a hung endpoint must
       never leave the card on 'Translating…' forever or block retry.
       AbortController cancels the real fetch; the race also bounds
       injected fetches that ignore the signal. */
    var deadline = Date.now() + TRANSLATE_TIMEOUT_MS;
    function attempt(i) {
      if (i >= tries.length || Date.now() >= deadline)
        return Promise.reject(new Error('translate-failed'));
      var ctrl = (typeof AbortController !== 'undefined')
        ? new AbortController() : null;
      var left = Math.max(1, deadline - Date.now());
      var timer = setTimeout(function () {
        if (ctrl) try { ctrl.abort(); } catch (e) {}
      }, left);
      var work = Promise.resolve()
        .then(function () {
          return f(tries[i].url,
            ctrl ? { signal: ctrl.signal } : undefined);
        })
        .then(function (r) {
          if (!r || (r.ok === false)) throw new Error('http');
          return r.json();
        })
        .then(function (data) {
          var text = tries[i].parse(data);
          if (!text) throw new Error('empty');
          return fixTranslatedNote(text, lang);
        });
      return Promise.race([work, new Promise(function (res, rej) {
        setTimeout(function () { rej(new Error('translate-timeout')); },
          left);
      })]).then(function (v) { clearTimeout(timer); return v; },
        function () { clearTimeout(timer); return attempt(i + 1); });
    }
    return attempt(0);
  }
  return { round2: round2, STATUSES: STATUSES, normStatus: normStatus,
    canTransition: canTransition, allowedActions: allowedActions,
    driverVisible: driverVisible, driverPopupOrder: driverPopupOrder,
    isOpen: isOpen, shortId: shortId,
    clampMaxRunningDeliveryOrders: clampMaxRunningDeliveryOrders,
    isRunningDelivery: isRunningDelivery,
    runningDeliveryCount: runningDeliveryCount,
    releaseDeliverySlot: releaseDeliverySlot,
    reconcileDeliveryCounter: reconcileDeliveryCounter,
    DELIVERY_COUNTER_PATH: DELIVERY_COUNTER_PATH,
    isOnTheWay: isOnTheWay, displayStatus: displayStatus,
    validLoc: validLoc, haversineM: haversineM, driverEta: driverEta,
    canShareDriverGeo: canShareDriverGeo, geoClaimKeys: geoClaimKeys,
    pruneGeoClaims: pruneGeoClaims,
    normalize: normalize, cashDue: cashDue, buildSale: buildSale,
    dayKey: dayKey, aggregate: aggregate, filterRange: filterRange,
    orderDay: orderDay, saleChannel: saleChannel,
    channelLabel: channelLabel, saleTypeLabel: saleTypeLabel,
    receiptSaleForOrder: receiptSaleForOrder,
    REJECT_REASONS: REJECT_REASONS, BLOCKED_REASON: BLOCKED_REASON,
    TEST_CLEAR_REASON: TEST_CLEAR_REASON, clearOrderPatch: clearOrderPatch,
    normPhone: normPhone, customerDirectory: customerDirectory,
    normMemberLevel: normMemberLevel, memberBadge: memberBadge,
    clampCompletedOrders: clampCompletedOrders,
    customerKind: customerKind,
    customerKindBanner: customerKindBanner,
    customerKindSmall: customerKindSmall,
    callLocationButtons: callLocationButtons,
    driverCountdown: driverCountdown,
    countdownLabel: countdownLabel,
    isBlockedPhone: isBlockedPhone,
    isItemOff: isItemOff, itemOffCount: itemOffCount,
    itemAvailabilityRows: itemAvailabilityRows,
    rejectReasonLabel: rejectReasonLabel,
    orderRejectLabel: orderRejectLabel,
    AUTO_CANCEL_LABEL: AUTO_CANCEL_LABEL,
    parseHandledBy: parseHandledBy,
    clampAutoCancelMinutes: clampAutoCancelMinutes,
    autoCancelMs: autoCancelMs,
    acceptCountdown: acceptCountdown,
    sortReceipts: sortReceipts, dayBreakdown: dayBreakdown,
    statusPatch: statusPatch, guardedStatusPatch: guardedStatusPatch,
    ackPatch: ackPatch, ACK_FRESH_MS: ACK_FRESH_MS,
    autoCancelPatch: autoCancelPatch, AUTO_CANCEL_MS: AUTO_CANCEL_MS,
    noteTranslateLangs: noteTranslateLangs,
    ooNoteTranslateLangs: noteTranslateLangs,
    cleanDialectNote: cleanDialectNote,
    fixTranslatedNote: fixTranslatedNote, parseGtx: parseGtx,
    parseMyMemory: parseMyMemory, translateUrls: translateUrls,
    translateNote: translateNote,
    TRANSLATE_TIMEOUT_MS: TRANSLATE_TIMEOUT_MS };
});

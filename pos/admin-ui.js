/* Cup and Go Mobile POS — Admin/employee sector full pages (mobile/www).
 *
 * Every drawer sector opens as its own separate full page inside
 * #sectorScreen (approved UI: no popups, back = one page). Employee PIN
 * sees only employee sectors (sale, receipts, hold, today-count,
 * language, logout, close); Admin PIN sees all sectors.
 *
 * Wiring: Admin changes queue through the existing shared command
 * interface (MobileClient.queueAdminCommand -> transport.submitCommand,
 * computer applies once + republishes catalog). Reports/receipts/stock
 * use window.CNG_ADAPTER read models when provided (see adapter.js);
 * otherwise they compute from phone-local order history and say so.
 * Destructive actions (close-day, product/user delete, restore-backup,
 * reset-reports, change-admin-pin) require the Admin PIN again on a
 * full PIN page AND an online check here, then still need a human
 * confirmation on the shop computer — never finalized offline.
 */
(function () {
  'use strict';
  var ui = window.CNG_UI;
  var live = window.CNG_LIVE;
  var Q = window.CNGMobileQueue;
  if (!ui || !live) return;

  var L = {
    en: { save: 'Save', add: 'Add', edit: 'Edit', del: 'Delete', back: 'Back',
      queued: 'Sent to shop computer — waiting to apply', queuedPrint: 'Queued — will print inside', searching: 'Searching…', sendFailed: 'Could not send to shop computer — check internet and try again', waiting: 'Waiting…',
      noInternet: 'No internet — will retry automatically', received: 'Received by shop',
      printed: 'Printed inside', printedOk: '✓ Printed inside successfully', savedNoPrint: '✓ Saved in shop — auto-print off', printFailed: 'Print failed — retry', rejected: 'Order rejected', localOnly: 'Saved on this phone only',
      phoneOnly: 'Phone orders only — shop totals appear after computer sync',
      noData: 'No data yet', total: 'Total', orders: 'Orders', download: 'Download CSV', saveDownload: 'Save / Download', savePdf: 'Save', saveAll: 'Save All', savedPdf: 'Saved to Downloads', share: 'Share',
      confirmPin: 'Enter Admin PIN again', wrongPin: 'Wrong PIN', offline: 'Offline — this action is never done offline',
      awaitingPc: 'Waiting for confirmation on the shop computer', cancel: 'Cancel', confirm: 'Confirm',
      search: 'Search', name: 'Name', price: 'Price', category: 'Category', photo: 'Photo (gallery)',
      reprint: 'Reprint inside', view: 'View', print: 'Print', restore: 'Restore', holdNow: 'Hold current bill',
      amount: 'Amount', date: 'Date', phone: 'Phone', points: 'Points', role: 'Role', active: 'Active',
      newPin: 'New PIN (4 digits, optional)', qty: 'Quantity', vendor: 'Vendor / note' },
    ar: { save: 'حفظ', add: 'إضافة', edit: 'تعديل', del: 'حذف', back: 'رجوع',
      queued: 'أُرسل إلى كمبيوتر المحل — بانتظار التطبيق', queuedPrint: 'في الانتظار — ستُطبع بالداخل', searching: 'جارٍ البحث…', sendFailed: 'تعذر الإرسال إلى كمبيوتر المحل — تحقق من الإنترنت وحاول مجدداً', waiting: 'جارٍ الانتظار…',
      noInternet: 'لا يوجد إنترنت — ستتم إعادة المحاولة تلقائياً', received: 'استلمه المحل',
      printed: 'طُبع بالداخل', printedOk: '✓ طُبع بالداخل بنجاح', savedNoPrint: '✓ حُفظ في المحل — الطباعة التلقائية متوقفة', printFailed: 'فشلت الطباعة — حاول مجدداً', rejected: 'رُفض الطلب', localOnly: 'حُفظ في هذا الهاتف فقط',
      phoneOnly: 'طلبات الهاتف فقط — تظهر مجاميع المحل بعد المزامنة',
      noData: 'لا توجد بيانات بعد', total: 'المجموع', orders: 'طلبات', download: 'تنزيل CSV', saveDownload: 'حفظ / تنزيل', savePdf: 'حفظ', saveAll: 'حفظ الكل', savedPdf: 'حُفظ في التنزيلات', share: 'مشاركة',
      confirmPin: 'أدخل رقم المدير مرة أخرى', wrongPin: 'رقم خاطئ', offline: 'غير متصل — هذا الإجراء لا يتم أبداً دون اتصال',
      awaitingPc: 'بانتظار التأكيد على كمبيوتر المحل', cancel: 'إلغاء', confirm: 'تأكيد',
      search: 'بحث', name: 'الاسم', price: 'السعر', category: 'التصنيف', photo: 'صورة (المعرض)',
      reprint: 'إعادة طباعة بالداخل', view: 'عرض', print: 'طباعة', restore: 'استعادة', holdNow: 'تعليق الفاتورة الحالية',
      amount: 'المبلغ', date: 'التاريخ', phone: 'الهاتف', points: 'النقاط', role: 'الدور', active: 'نشط',
      newPin: 'رقم جديد (٤ أرقام، اختياري)', qty: 'الكمية', vendor: 'المورد / ملاحظة' }
  };
  function t(k) { return (L[ui.getLang()] || L.en)[k] || L.en[k] || k; }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(n) { return 'SAR ' + Q.round2(n || 0).toFixed(2); }
  /* Clean friendly label only — raw status codes / technical error
     text never reach the screen; raw values stay stored for auto-heal. */
  function statusLabel(o) {
    var status = (o && o.status) || 'queued';
    var err = String((o && o.error) || '').toLowerCase();
    var offline = /unknownhost|offline|unable to resolve|no address|network|timed? ?out|failed to fetch|connection|dns/.test(err);
    if (status === 'printed_inside') return t('printed');
    /* Auto-print tick OFF: received + saved is the clean final state. */
    if (o && (o.noPrintFinal ||
        (status === 'received_by_shop' && live.autoPrintOff && live.autoPrintOff())))
      return t('savedNoPrint');
    if (status === 'received_print_failed') return t('printFailed');
    if (status === 'rejected') return t('rejected');
    if (status === 'queued_offline' || offline) return t('noInternet');
    if (status === 'received_by_shop' || status === 'claimed' || status === 'held_for_admin') return t('received');
    return t('waiting');
  }
  function today() { return new Date().toISOString().slice(0, 10); }
  function isAdmin() { var u = ui.getUser(); return u && u.role === 'admin'; }

  /* ---------- local state (functional offline, syncs by command) ---------- */
  var KEY = 'cng_mobile_admin_local_v1';
  function local() {
    return live.storage.load(KEY, { customers: [], expenses: [], holds: [], users: [], settings: {}, stock: {} });
  }
  function saveLocal(v) { live.storage.save(KEY, v); }
  function copyText(text, okMsg) {
    function done() { msg(okMsg || 'Copied!', 'ok'); }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(function () {
        fallback();
      });
    } else fallback();
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text; ta.style.cssText = 'position:fixed;opacity:0;';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); done(); }
      catch (e) { msg('Copy failed — use WhatsApp', 'err'); }
      ta.remove();
    }
  }
  /* Previous website-admin stock/owner reports direct (read-only),
     merged into phone cache — no waiting for shop computer. */
  var legacyPromise = null, legacyPromiseAt = 0;
  function legacyReports() {
    /* 60s cache: a stock item just added in the website admin
       shows on the phone without restarting the app. */
    if (!legacyPromise || Date.now() - legacyPromiseAt > 60000) {
      legacyPromiseAt = Date.now();
      var ready = live.ensureStaffSession
        ? live.ensureStaffSession().catch(function () { return false; })
        : Promise.resolve(true);
      legacyPromise = ready.then(function () {
        return (live.transport && live.transport.getLegacyReports)
          ? live.transport.getLegacyReports() : null;
      }).then(function (legacy) {
        if (!legacy || !legacy.ownerReportsByDate) legacyPromise = null;
        return legacy;
      }).catch(function () { legacyPromise = null; return null; });
    }
    return legacyPromise;
  }

  /* Phone-local audit trail (settings save, credit-note request,
     backup). Computer audit events arrive inside computer reports;
     More Reports shows both. Never deleted by restore/reset. */
  var AUDIT_KEY = 'cng_mobile_audit_log_v1';
  function auditLog() {
    var v = live.storage.load(AUDIT_KEY, []);
    return Array.isArray(v) ? v : [];
  }
  function addAudit(type, detail) {
    try {
      var u = ui.getUser() || {};
      var list = auditLog();
      list.push({ ts: Date.now(), type: type, actor: u.name || 'Admin',
        role: u.role || 'admin', detail: detail || '' });
      live.storage.save(AUDIT_KEY, list.slice(-200));
    } catch (e) {}
  }
  function lastBackupAt() {
    return local().lastBackupAt ||
      live.storage.load('cng_mobile_last_backup_at', null) || null;
  }
  function backupReminderHtml(computerBackupAt) {
    var last = lastBackupAt();
    var comp = computerBackupAt || null;
    var newest = Math.max(last ? new Date(last).getTime() || 0 : 0,
      comp ? new Date(comp).getTime() || 0 : 0);
    var stale = !newest || (Date.now() - newest > 24 * 60 * 60 * 1000);
    var when = newest ? new Date(newest).toLocaleString() : 'never';
    return '<div class="admMsg on ' + (stale ? 'err' : 'ok') + '">' +
      (stale
        ? 'Daily backup reminder: last backup ' + esc(when) +
          ' — please download a backup today (Backup / Restore).'
        : 'Backup OK — last backup ' + esc(when) + '.') + '</div>';
  }
  /* Google Drive backup (mobile/PWA Admin) — ADDITIONAL to the shop
     computer Drive backup, which stays exactly as it is. Uses Google
     Identity Services token flow (drive.file only: files this app
     creates). Access token lives in memory only, never stored.
     Needs a Web OAuth client for this origin in config
     (driveWebClientId); the computer Desktop client cannot be used
     from a web origin. */
  var driveToken = '';
  function driveState() { return local().drive || {}; }
  function saveDriveState(patch) {
    var state = local();
    state.drive = Object.assign({}, state.drive || {}, patch || {});
    saveLocal(state);
    return state.drive;
  }
  function drivePayload() {
    var state = local();
    var safeLocal = Object.assign({}, state);
    delete safeLocal.users; delete safeLocal.drive;
    var pairing = live.client.pairing() || {};
    return { app: 'cup-and-go-mobile-pos', version: live.config.appVersion,
      exportedAt: new Date().toISOString(), deviceId: live.client.deviceId,
      shopId: pairing.shopId || 'cup-and-go',
      catalog: live.client.cachedCatalog(), local: safeLocal,
      history: live.history(), audit: auditLog() };
  }
  function loadGis() {
    return new Promise(function (resolve, reject) {
      if (window.google && google.accounts && google.accounts.oauth2) {
        resolve(); return;
      }
      var sc = document.createElement('script');
      sc.src = 'https://accounts.google.com/gsi/client';
      sc.async = true;
      sc.onload = function () { resolve(); };
      sc.onerror = function () {
        reject(new Error('Google sign-in could not load — check internet.'));
      };
      document.head.appendChild(sc);
    });
  }
  function driveConnect() {
    var clientId = live.config && live.config.driveWebClientId;
    if (location.protocol === 'file:') {
      return Promise.reject(new Error(
        'Open cupandgoksa.com/pos/ in the browser to connect Google Drive. ' +
        'Computer Drive backup stays as it is.'));
    }
    if (!clientId) {
      return Promise.reject(new Error(
        'Google Drive setup for mobile/PWA is not finished yet ' +
        '(Web sign-in client needed). Computer Drive backup stays as it is.'));
    }
    return loadGis().then(function () {
      return new Promise(function (resolve, reject) {
        var client = google.accounts.oauth2.initTokenClient({
          client_id: clientId,
          scope: 'https://www.googleapis.com/auth/drive.file ' +
            'https://www.googleapis.com/auth/userinfo.email',
          callback: function (resp) {
            if (resp && resp.access_token) {
              driveToken = resp.access_token;
              resolve(resp);
            } else {
              reject(new Error('Google sign-in cancelled.'));
            }
          },
          error_callback: function () {
            reject(new Error('Google sign-in cancelled.'));
          }
        });
        client.requestAccessToken({ prompt: 'consent' });
      });
    }).then(function () {
      return driveApi('GET',
        'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)');
    }).then(function (about) {
      var email = (about.user && about.user.emailAddress) || '';
      saveDriveState({ email: email, connectedAt: new Date().toISOString() });
      addAudit('drive.connect', { email: email });
      return email;
    });
  }
  function driveApi(method, url, body, headers) {
    if (!driveToken) return Promise.reject(new Error('Connect Google Drive first.'));
    return fetch(url, { method: method,
      headers: Object.assign({ Authorization: 'Bearer ' + driveToken },
        headers || {}), body: body }).then(function (res) {
      if (!res.ok) throw new Error('Google Drive error ' + res.status);
      return res.json().catch(function () { return {}; });
    });
  }
  function driveFolder() {
    var st = driveState();
    if (st.folderId) return Promise.resolve(st.folderId);
    var q = encodeURIComponent("name='Cup and Go POS Backup' and " +
      "mimeType='application/vnd.google-apps.folder' and trashed=false");
    return driveApi('GET', 'https://www.googleapis.com/drive/v3/files?q=' +
      q + '&fields=files(id,name)').then(function (found) {
      if (found.files && found.files[0]) {
        saveDriveState({ folderId: found.files[0].id });
        return found.files[0].id;
      }
      return driveApi('POST', 'https://www.googleapis.com/drive/v3/files',
        JSON.stringify({ name: 'Cup and Go POS Backup',
          mimeType: 'application/vnd.google-apps.folder' }),
        { 'Content-Type': 'application/json' }).then(function (made) {
        saveDriveState({ folderId: made.id });
        return made.id;
      });
    });
  }
  function driveUpload(name, text, folderId, existingId) {
    var boundary = 'cng' + Date.now().toString(36);
    var meta = existingId ? { name: name }
      : { name: name, parents: [folderId] };
    var body = '--' + boundary + '\r\nContent-Type: application/json\r\n\r\n' +
      JSON.stringify(meta) + '\r\n--' + boundary +
      '\r\nContent-Type: application/json\r\n\r\n' + text +
      '\r\n--' + boundary + '--';
    var url = 'https://www.googleapis.com/upload/drive/v3/files' +
      (existingId ? '/' + existingId : '') + '?uploadType=multipart';
    return driveApi(existingId ? 'PATCH' : 'POST', url, body,
      { 'Content-Type': 'multipart/related; boundary=' + boundary });
  }
  function driveBackupNow() {
    var text = JSON.stringify(drivePayload(), null, 2);
    var stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    return driveFolder().then(function (folderId) {
      return driveUpload('cup-and-go-mobile-backup-' + stamp + '.json',
        text, folderId, null).then(function () {
        var st = driveState();
        return driveUpload('cup-and-go-mobile-backup-latest.json',
          text, folderId, st.latestId || null);
      }).then(function (latest) {
        var now = new Date().toISOString();
        saveDriveState({ latestId: latest.id || driveState().latestId || '',
          lastBackupAt: now });
        var state = local(); state.lastBackupAt = now; saveLocal(state);
        live.storage.save('cng_mobile_last_backup_at', now);
        addAudit('drive.backup', {});
        return now;
      });
    });
  }
  function kv(label, value) {
    return '<div class="admKV"><span>' + esc(label) + '</span><b>' + esc(value) + '</b></div>';
  }
  /* VAT period section (computer vatPeriod when synced, else computed
     from phone orders + phone expenses via shared vatPeriodReport). */
  function vatPeriodHtml(vp, source) {
    if (!vp) return '<p class="muted">' + t('noData') + '</p>';
    var cn = vp.creditNotes || {};
    var range = (vp.invoiceFrom != null && vp.invoiceTo != null)
      ? vp.invoiceFrom + ' – ' + vp.invoiceTo : '—';
    return '<p class="muted">' + esc(source || '') + ' · ' +
      esc(vp.from || '') + ' → ' + esc(vp.to || '') + '</p>' +
      kv('Gross incl. VAT', money(vp.grossInclVat != null ? vp.grossInclVat : vp.gross)) +
      kv('Taxable (ex VAT)', money(vp.taxableExVat != null ? vp.taxableExVat : vp.taxable)) +
      kv('Output VAT', money(vp.outputVat)) +
      kv('Discounts', money(vp.discounts != null ? vp.discounts : vp.discount)) +
      kv('Credit notes', (cn.count != null ? cn.count : vp.creditNoteCount || 0) +
        ' · ' + money(cn.total != null ? cn.total : vp.creditNoteTotal) +
        ' · VAT ' + money(cn.vat != null ? cn.vat : vp.creditNoteVat)) +
      kv('Invoices', (vp.invoiceCount != null ? vp.invoiceCount : vp.orders || 0) +
        ' · No. ' + range) +
      kv('Cash / Card / Delivery', money(vp.cash) + ' / ' + money(vp.card) +
        ' / ' + money(vp.delivery)) +
      kv('Purchases', money(vp.purchasesTotal != null ? vp.purchasesTotal : vp.purchases)) +
      kv('Input VAT', money(vp.inputVat)) +
      kv('Net VAT payable', money(vp.netVatPayable != null ? vp.netVatPayable : vp.netVat));
  }
  function phoneVatPeriod() {
    if (!Q.vatPeriodReport) return null;
    var d = new Date(), y = d.getUTCFullYear();
    var qStart = Math.floor(d.getUTCMonth() / 3) * 3;
    var from = new Date(Date.UTC(y, qStart, 1)).toISOString().slice(0, 10);
    var to = new Date(Date.UTC(y, qStart + 3, 0)).toISOString().slice(0, 10);
    return Q.vatPeriodReport(paidOrders(), local().expenses || [], from, to);
  }
  function auditHtml(computerAudit) {
    var rows = (computerAudit || []).map(function (e) {
      return Object.assign({ source: 'computer' }, e);
    }).concat(auditLog().map(function (e) {
      return Object.assign({ source: 'phone' }, e);
    }));
    rows.sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); });
    rows = rows.slice(0, 50);
    if (!rows.length) return '<p class="muted">' + t('noData') + '</p>';
    return rows.map(function (e) {
      var detail = e.detail != null ? e.detail
        : (e.reason || e.result || e.originalInvoice || '');
      if (detail && typeof detail === 'object') {
        try { detail = JSON.stringify(detail); } catch (x) { detail = ''; }
      }
      return '<div class="admRow"><div class="admGrow"><b>' +
        esc(e.type || e.action || e.event || 'event') + '</b><small>' +
        esc(e.ts ? new Date(e.ts).toLocaleString() : '') + ' · ' +
        esc(e.actor || e.actorName || e.by || '') + ' · ' + esc(e.source) +
        (detail ? ' · ' + esc(String(detail).slice(0, 120)) : '') +
        '</small></div></div>';
    }).join('');
  }

  /* ---------- styles: minimal equal one-line buttons, approved theme ---------- */
  var style = document.createElement('style');
  style.textContent =
    '.admMsg{margin:10px 0;padding:10px 12px;border-radius:12px;background:#fff4d6;border:1px solid #e7c65a;color:#6d4d00;font-weight:800;font-size:13px;line-height:1.4;display:none}' +
    '.admMsg.on{display:block}.admMsg.err{background:#fdecea;border-color:#f2b8b2;color:#8f1d14}' +
    '.admMsg.ok{background:#e7f6ee;border-color:#9fd8b8;color:#0d5c37}' +
    '.admRow{display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid #f0dde2}' +
    '.admRow img{width:52px;height:52px;border-radius:12px;object-fit:cover;object-position:center 63%;flex:0 0 auto;background:#f6ece7}' +
    '.admGrow{flex:1;min-width:0}.admGrow b{display:block;font-size:14px;white-space:normal;overflow-wrap:break-word;line-height:1.3}' +
    '.admGrow small{color:#7a6870;font-size:12px;white-space:normal;overflow-wrap:break-word;display:block;line-height:1.3}' +
    '.admBtns{display:grid;grid-template-columns:1fr 1fr;gap:9px;margin-top:12px}' +
    '.admBtns.one{grid-template-columns:1fr}.admBtns.three{grid-template-columns:1fr 1fr 1fr}' +
    '.admBtn{min-height:50px;border-radius:14px;border:1.5px solid #d9b8c1;background:#fff;color:#7a1226;font-weight:900;font-size:14px;padding:0 8px;overflow:hidden;text-overflow:ellipsis}' +
    '.admBtn.primary{border:0;background:linear-gradient(135deg,#8c1730,#5c0d1d);color:#fff}' +
    '.admBtn.danger{border-color:#b42318;color:#b42318}.admBtn.small{min-height:42px;font-size:13px;flex:0 0 auto;padding:0 14px}' +
    '.admTable{width:100%;border-collapse:collapse;font-size:13px;margin-top:8px}' +
    '.admTable th,.admTable td{padding:7px 4px;border-bottom:1px solid #f0dde2;text-align:end;white-space:normal;overflow-wrap:break-word;vertical-align:top}' +
    '.admTable th:first-child,.admTable td:first-child{text-align:start}' +
    '.updBar{height:14px;border-radius:999px;background:#f3e4e8;overflow:hidden;margin:12px 0 8px}' +
    '.updFill{height:100%;width:0;border-radius:999px;background:linear-gradient(90deg,#8c1730,#c9a227);transition:width .25s}' +
    '.updPct{font-size:30px;font-weight:900;color:#4a0d1b;text-align:center}' +
    '.admBig{font-size:40px;font-weight:900;color:#4a0d1b;text-align:center;margin:14px 0 2px}' +
    '.admCenter{text-align:center;color:#7a6870;font-size:13px}' +
    '.admLow{color:#b42318;font-weight:900}' +
    '.admKV{display:flex;justify-content:space-between;gap:12px;padding:11px 0;border-bottom:1px solid #f0dde2;font-size:14px}' +
    '.admKV span{color:#7a6870;font-weight:700}.admKV b{text-align:end;word-break:break-word}' +
    '.admPin{font-size:26px;text-align:center;letter-spacing:10px;height:58px}' +
    '.admCheck{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 0;border-bottom:1px solid #f0dde2;font-weight:800;font-size:14px}' +
    '.admCheck input{width:24px;height:24px;flex:0 0 auto}' +
    '#sectorBody label{white-space:normal}';
  document.head.appendChild(style);

  /* ---------- navigation: full pages, back one page ---------- */
  var currentSector = null;
  var stack = []; /* [{title, desc, render}] sub-pages */
  function body() { return document.getElementById('sectorBody'); }
  function msg(text, kind) {
    var el = document.getElementById('admMsg');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'admMsg' + (text ? ' on ' : '') + (kind || '');
  }
  function toast(text) {
    var el = document.getElementById('admMsg');
    if (el && document.getElementById('sectorScreen').classList.contains('on')) { msg(text); return; }
    var help = document.getElementById('statusHelp');
    if (help) help.textContent = text;
  }
  function renderPage(render) {
    body().innerHTML = '<div class="admMsg" id="admMsg"></div>';
    render(body());
    window.scrollTo(0, 0);
  }
  function openSub(title, desc, render) {
    stack.push({ title: document.getElementById('sectorTitle').textContent,
      desc: document.getElementById('sectorDesc').textContent, render: currentRender });
    ui.sectorTitle(title, desc || '');
    currentRender = render;
    renderPage(render);
  }
  var currentRender = null;
  function back() {
    if (!stack.length) return false;
    var prev = stack.pop();
    ui.sectorTitle(prev.title, prev.desc);
    currentRender = prev.render;
    renderPage(prev.render);
    return true;
  }
  function refreshLang() {
    if (currentSector && document.getElementById('sectorScreen').classList.contains('on') && currentRender) {
      renderPage(currentRender);
    }
  }

  /* ---------- command helpers ---------- */
  function send(type, payload, opts) {
    if (!isAdmin() && type !== 'stock.add') { msg(t('localOnly')); return null; }
    try {
      var cmd = live.queueCommand(type, payload, opts || {});
      msg(type === 'report.print' ? t('queuedPrint') : t('queued'), 'ok');
      return cmd;
    } catch (e) {
      /* Never show raw technical errors to the shop. */
      msg(t('sendFailed'), 'err');
      return null;
    }
  }
  /* Destructive guard: Admin PIN again (full page) + online, then queue;
     the shop computer must still confirm on its own screen. */
  function destructive(title, run) {
    openSub(title, t('confirmPin'), function (el) {
      el.insertAdjacentHTML('beforeend',
        '<label>' + t('confirmPin') + '</label>' +
        '<input class="admPin" id="admPinIn" type="password" inputmode="numeric" maxlength="4" autocomplete="off">' +
        '<div class="admBtns"><button class="admBtn" id="admPinCancel">' + t('cancel') + '</button>' +
        '<button class="admBtn primary" id="admPinOk">' + t('confirm') + '</button></div>' +
        '<p class="muted">' + t('awaitingPc') + '</p>');
      document.getElementById('admPinCancel').onclick = function () { back(); };
      document.getElementById('admPinOk').onclick = function () {
        var pin = document.getElementById('admPinIn').value;
        if (!/^\d{4}$/.test(pin)) { msg(t('wrongPin'), 'err'); return; }
        if (!live.isOnline()) { msg(t('offline'), 'err'); return; }
        live.verifyPin(pin).then(function (ok) {
          if (!ok) { msg(t('wrongPin'), 'err'); return; }
          if (!live.isOnline()) { msg(t('offline'), 'err'); return; }
          back();
          run();
          msg(t('awaitingPc'), 'ok');
        });
      };
    });
  }
  function val(id) { var e = document.getElementById(id); return e ? e.value.trim() : ''; }
  function num(id) { return parseFloat(val(id)) || 0; }
  function field(label, id, value, type, extra) {
    return '<label>' + esc(label) + '</label><input id="' + id + '" type="' + (type || 'text') +
      '" value="' + esc(value == null ? '' : value) + '" ' + (extra || '') + '>';
  }
  function photoField(currentImg) {
    return '<label>' + t('photo') + '</label>' +
      (currentImg ? '<img id="admPhotoPreview" src="' + currentImg + '" style="width:100%;height:150px;object-fit:cover;object-position:center 63%;border-radius:14px;display:block">' : '<img id="admPhotoPreview" style="width:100%;height:150px;object-fit:cover;border-radius:14px;display:none">') +
      '<input id="admPhoto" type="file" accept="image/*" style="margin-top:8px">';
  }
  var pendingPhoto = null;
  function bindPhoto() {
    pendingPhoto = null;
    var input = document.getElementById('admPhoto');
    if (!input) return;
    input.onchange = function () {
      var file = input.files && input.files[0];
      if (!file) return;
      var img = new Image();
      img.onload = function () {
        var scale = Math.min(1, 520 / Math.max(img.width, img.height));
        var canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        pendingPhoto = canvas.toDataURL('image/jpeg', 0.82);
        var prev = document.getElementById('admPhotoPreview');
        prev.src = pendingPhoto; prev.style.display = 'block';
        URL.revokeObjectURL(img.src);
      };
      img.src = URL.createObjectURL(file);
    };
  }
  function csvDownload(name, rows) {
    var text = rows.map(function (r) {
      return r.map(function (c) { return '"' + String(c == null ? '' : c).replace(/"/g, '""') + '"'; }).join(',');
    }).join('\n');
    live.saveTextFile(name, text);
    msg(t('download') + ': ' + name, 'ok');
  }

  /* ---------- reports from phone history (+ adapter when wired) ---------- */
  function paidOrders() { return live.history().filter(function (o) { return o.paid !== false; }); }
  function summarize(orders) {
    var s = { orders: orders.filter(function (o) {
        return o.type !== 'credit-note';
      }).length, total: 0, cash: 0, card: 0, delivery: 0, vat: 0 };
    orders.forEach(function (o) {
      var isCredit = o.type === 'credit-note';
      var total = isCredit ? -Math.abs(o.total || 0) : (o.total || 0);
      var vat = isCredit ? -Math.abs(o.vat || 0) : (o.vat || 0);
      s.total += total; s.vat += vat;
      if (o.payment === 'Delivery') s.delivery += total;
      var c = o.cashPart || 0, k = o.cardPart || 0;
      if (isCredit && !c && !k) {
        if (o.payment === 'Card') k = total;
        else if (o.payment !== 'Delivery') c = total;
      }
      s.cash += c; s.card += k;
    });
    Object.keys(s).forEach(function (k) { if (k !== 'orders') s[k] = Q.round2(s[k]); });
    return s;
  }
  /* Compact report rows: date/label + View + Save only — no wide
     table, no mobile report printing (Mohammed 2026-12-14: inside
     Daily/Monthly/Yearly/More only View and Save/Download; computer
     print unchanged). View = full-page detail with Save/Download at
     the bottom; Save builds a PDF on the phone (offline, history +
     new sales already merged in rows) and saves it to Downloads,
     with Share when the native bridge offers it. The PDF page is
     rendered on a canvas first so Arabic shapes correctly with the
     phone font, then embedded as a JPEG page — no library, no net. */
  var reportSeq = 0;
  function mergeItemLists(a, b) {
    var g = {};
    (a || []).concat(b || []).forEach(function (i) {
      if (!i || !i.name) return;
      var r = g[i.name] || (g[i.name] =
        { name: i.name, price: i.price || 0, qty: 0, total: 0 });
      r.qty += i.qty || 0;
      r.total = Q.round2(r.total + (i.total || 0));
      if (i.price) r.price = i.price;
    });
    return Object.keys(g).map(function (k) { return g[k]; })
      .sort(function (x, y) { return y.total - x.total; });
  }
  function itemsOfOrders(list) {
    var g = {};
    (list || []).forEach(function (o) { (o.items || []).forEach(function (i) {
      var r = g[i.name] || (g[i.name] =
        { name: i.name, price: i.price || 0, qty: 0, total: 0 });
      var sign = o.type === 'credit-note' ? -1 : 1;
      r.qty += sign * Math.abs(i.qty || 0);
      r.total = Q.round2(r.total +
        sign * Math.abs((i.price || 0) * (i.qty || 0)));
      if (i.price) r.price = i.price;
    }); });
    return mergeItemLists(Object.keys(g).map(function (k) { return g[k]; }), []);
  }
  function archItems(arch, from, to) {
    if (!arch || !arch.days || !arch.start || !arch.itemNames) return [];
    var out = [];
    arch.days.forEach(function (d, idx) {
      if (!d || !d[5] || !d[5].length) return;
      var date = new Date(Date.parse(arch.start + 'T12:00:00') +
        idx * 86400000).toISOString().slice(0, 10);
      if ((from && date < from) || (to && date > to)) return;
      d[5].forEach(function (tr) {
        var n = arch.itemNames[tr[0]]; if (!n) return;
        out.push({ name: n, qty: tr[1], total: tr[2],
                   price: (arch.itemPrices || [])[tr[0]] || 0 });
      });
    });
    return mergeItemLists(out, []);
  }
  /* Simple report: receipt header, items, Cash/Card/Total. */
  function emptyClosingSec() {
    return { total: 0, qty: 0, cashiers: [], items: [],
             discount: 0, extra: 0 };
  }
  function closingOfOrders(list) {
    var out = { shop: emptyClosingSec(), delivery: emptyClosingSec(),
                discount: 0, vat: 0, extra: 0, total: 0,
                bd: { shop: 0, deliveryItems: 0, deliveryCharge: 0, pickup: 0 } };
    var maps = { shop: { c: {}, i: {} }, delivery: { c: {}, i: {} } };
    (list || []).forEach(function (o) {
      var isDel = o.payment === 'Delivery' || o.mode === 'delivery';
      var isCredit = o.type === 'credit-note';
      var total = isCredit ? -Math.abs(o.total || 0) : (o.total || 0);
      var c = o.cashPart || 0, k = o.cardPart || 0;
      if (isCredit && !c && !k) {
        if (o.payment === 'Card') k = total;
        else if (!isDel) c = total;
      }
      var other = (!c && !k) ? total : 0;
      var mode = isDel ? 'delivery' : 'shop';
      var chg = (isCredit ? -1 : 1) * Math.abs(o.deliveryCharge || 0);
      if (isDel) {
        out.bd.deliveryCharge = Q.round2(out.bd.deliveryCharge + chg);
        out.bd.deliveryItems = Q.round2(out.bd.deliveryItems + total - chg);
      } else {
        out.bd.shop = Q.round2(out.bd.shop + total);
        if (o.fulfillment === 'pickup')
          out.bd.pickup = Q.round2(out.bd.pickup + total);
      }
      var sec = out[mode];
      sec.total = Q.round2(sec.total + total);
      out.total = Q.round2(out.total + total);
      if (!isCredit) {
        out.discount = Q.round2(out.discount + (o.discount || 0));
        out.extra = Q.round2(out.extra + (o.extra || o.extraCharge || 0));
        sec.discount = Q.round2((sec.discount || 0) + (o.discount || 0));
        sec.extra = Q.round2((sec.extra || 0) +
          (o.extra || o.extraCharge || 0));
      }
      out.vat = Q.round2(out.vat +
        (isCredit ? -Math.abs(o.vat || 0) : (o.vat || 0)));
      var name = o.cashier || 'Cashier';
      var co = maps[mode].c[name] || (maps[mode].c[name] =
        { name: name, cash: 0, card: 0, other: 0, total: 0 });
      co.cash = Q.round2(co.cash + c); co.card = Q.round2(co.card + k);
      co.other = Q.round2(co.other + other);
      co.total = Q.round2(co.total + total);
      (o.items || []).forEach(function (i) {
        var sign = isCredit ? -1 : 1;
        var qty = sign * Math.abs(i.qty || 0);
        sec.qty += qty;
        var io = maps[mode].i[i.name] || (maps[mode].i[i.name] =
          { name: i.name, price: i.price || 0, qty: 0, total: 0 });
        io.qty += qty;
        io.total = Q.round2(io.total +
          sign * Math.abs((i.price || 0) * (i.qty || 0)));
        if (i.price) io.price = i.price;
      });
    });
    ['shop', 'delivery'].forEach(function (mode) {
      out[mode].cashiers = Object.keys(maps[mode].c).map(function (n) {
        return maps[mode].c[n];
      }).sort(function (a, b) { return b.total - a.total; });
      out[mode].items = Object.keys(maps[mode].i).map(function (n) {
        return maps[mode].i[n];
      }).sort(function (a, b) { return a.name < b.name ? -1 : 1; });
    });
    return out;
  }
  function mergeClosing(a, b) {
    if (!a) return b || null;
    if (!b) return a;
    var out = { shop: emptyClosingSec(), delivery: emptyClosingSec(),
      discount: Q.round2((a.discount || 0) + (b.discount || 0)),
      vat: Q.round2((a.vat || 0) + (b.vat || 0)),
      extra: Q.round2((a.extra || 0) + (b.extra || 0)),
      total: Q.round2((a.total || 0) + (b.total || 0)),
      bd: { shop: 0, deliveryItems: 0, deliveryCharge: 0, pickup: 0 } };
    [a.bd, b.bd].forEach(function (bd) {
      if (!bd) return;
      Object.keys(out.bd).forEach(function (k) {
        out.bd[k] = Q.round2(out.bd[k] + (bd[k] || 0));
      });
    });
    ['shop', 'delivery'].forEach(function (mode) {
      var cm = {}, im = {};
      [a[mode], b[mode]].forEach(function (sec) {
        if (!sec) return;
        out[mode].total = Q.round2(out[mode].total + (sec.total || 0));
        out[mode].qty += sec.qty || 0;
        out[mode].discount = Q.round2((out[mode].discount || 0) +
          (sec.discount || 0));
        out[mode].extra = Q.round2((out[mode].extra || 0) +
          (sec.extra || 0));
        (sec.cashiers || []).forEach(function (c) {
          var o = cm[c.name] || (cm[c.name] =
            { name: c.name, cash: 0, card: 0, other: 0, total: 0 });
          ['cash', 'card', 'other', 'total'].forEach(function (f) {
            o[f] = Q.round2(o[f] + (c[f] || 0));
          });
        });
        (sec.items || []).forEach(function (i) {
          var o = im[i.name] || (im[i.name] =
            { name: i.name, price: i.price || 0, qty: 0, total: 0 });
          o.qty += i.qty || 0;
          o.total = Q.round2(o.total + (i.total || 0));
          if (i.price) o.price = i.price;
        });
      });
      out[mode].cashiers = Object.keys(cm).map(function (n) { return cm[n]; })
        .sort(function (x, y) { return y.total - x.total; });
      out[mode].items = Object.keys(im).map(function (n) { return im[n]; })
        .sort(function (x, y) { return x.name < y.name ? -1 : 1; });
    });
    return out;
  }
  function archClosing(arch, from, to) {
    if (!arch || !arch.days || !arch.start) return null;
    var out = { shop: emptyClosingSec(), delivery: emptyClosingSec(),
                discount: 0, vat: 0, extra: 0, total: 0,
                bd: { shop: 0, deliveryItems: 0, deliveryCharge: 0, pickup: 0 } };
    var cm = {};
    arch.days.forEach(function (d, idx) {
      if (!d || !d[4]) return;
      var date = new Date(Date.parse(arch.start + 'T12:00:00') +
        idx * 86400000).toISOString().slice(0, 10);
      if ((from && date < from) || (to && date > to)) return;
      out.shop.total = Q.round2(out.shop.total + d[4]);
      out.bd.shop = Q.round2(out.bd.shop + d[4]);
      out.total = Q.round2(out.total + d[4]);
      var cashiers = d[6] || [];
      if (cashiers.length && arch.cashierNames) {
        cashiers.forEach(function (tr) {
          var name = arch.cashierNames[tr[0]] || 'Cashier';
          var o = cm[name] || (cm[name] =
            { name: name, cash: 0, card: 0, other: 0, total: 0 });
          o.cash = Q.round2(o.cash + (tr[1] || 0));
          o.card = Q.round2(o.card + (tr[2] || 0));
          o.other = Q.round2(o.other + (tr[3] || 0));
          o.total = Q.round2(o.total + (tr[4] || 0));
        });
      } else {
        var o2 = cm.Cashier || (cm.Cashier =
          { name: 'Cashier', cash: 0, card: 0, other: 0, total: 0 });
        o2.cash = Q.round2(o2.cash + (d[1] || 0));
        o2.card = Q.round2(o2.card + (d[2] || 0));
        o2.other = Q.round2(o2.other + (d[3] || 0));
        o2.total = Q.round2(o2.total + d[4]);
      }
    });
    if (!out.total) return null;
    out.shop.cashiers = Object.keys(cm).map(function (n) { return cm[n]; })
      .sort(function (a, b) { return b.total - a.total; });
    out.shop.items = archItems(arch, from, to);
    out.shop.qty = out.shop.items.reduce(function (a, i) {
      return a + (i.qty || 0);
    }, 0);
    return out;
  }
  function closingFromRow(r) {
    if (r.closing) return r.closing;
    var del = r.delivery || 0;
    var shopTotal = Q.round2((r.total || 0) - del);
    var out = { shop: emptyClosingSec(), delivery: emptyClosingSec(),
      discount: r.discount || 0, vat: r.vat || 0,
      extra: r.extra || r.extraCharge || 0,
      total: r.total || 0,
      bd: r.bd || { shop: shopTotal, deliveryItems: del,
                    deliveryCharge: 0, pickup: 0 } };
    out.shop.total = shopTotal;
    out.shop.items = r.items || [];
    out.shop.qty = out.shop.items.reduce(function (a, i) {
      return a + (i.qty || 0);
    }, 0);
    if (shopTotal || r.cash || r.card)
      out.shop.cashiers = [{ name: 'Cashier', cash: r.cash || 0,
        card: r.card || 0,
        other: Q.round2(shopTotal - (r.cash || 0) - (r.card || 0)),
        total: shopTotal }];
    var dsec = r.label === 'Delivery' ? out.delivery : out.shop;
    dsec.discount = out.discount; dsec.extra = out.extra;
    out.delivery.total = del;
    if (del) out.delivery.cashiers = [{ name: 'Cashier', cash: 0,
      card: 0, other: del, total: del }];
    return out;
  }
  function num2(v) { return (+v || 0).toFixed(2); }
  function simpleClosing(closing, onlyMode) {
    var secs = onlyMode === 'shop' ? [closing.shop]
      : onlyMode === 'delivery' ? [closing.delivery]
      : [closing.shop, closing.delivery];
    var items = {}, cash = 0, card = 0, total = 0, disc = 0, extra = 0;
    secs.forEach(function (sec) {
      if (!sec) return;
      total = Q.round2(total + (sec.total || 0));
      disc = Q.round2(disc + (sec.discount || 0));
      extra = Q.round2(extra + (sec.extra || 0));
      (sec.cashiers || []).forEach(function (c) {
        cash = Q.round2(cash + (c.cash || 0));
        card = Q.round2(card + (c.card || 0));
      });
      (sec.items || []).forEach(function (i) {
        var o = items[i.name] || (items[i.name] =
          { name: i.name, price: i.price || 0, qty: 0, total: 0 });
        o.qty += i.qty || 0;
        o.total = Q.round2(o.total + (i.total || 0));
        if (i.price) o.price = i.price;
      });
    });
    if (!onlyMode) {
      if (!disc) disc = closing.discount || 0;
      if (!extra) extra = closing.extra || 0;
    }
    return { items: Object.keys(items).sort().map(function (n) {
      return items[n]; }), cash: cash, card: card, total: total,
      discount: disc, extra: extra,
      bd: onlyMode ? null : (closing.bd || null) };
  }
  function closingLines(title, closing, onlyMode) {
    var d = simpleClosing(closing, onlyMode);
    var lines = [
      { center: 'CUP AND GO', size: 42, bold: true, spacing: 6 },
      { center: 'Al Muhammadiyah, Hafar Al-Batin, Saudi Arabia', size: 24 },
      { center: '0554998306', size: 24 },
      { center: '- \u2022 -', size: 22 },
      { center: title, size: 29, bold: true },
      { center: new Date().toLocaleString(), size: 24 },
      { text: '', size: 12 },
      { cols: ['Name الاسم', 'Price السعر', 'Qty الكمية', 'Amount المبلغ'],
        widths: [0.46, 0.18, 0.14, 0.22], size: 25, bold: true }];
    var tq = 0;
    d.items.forEach(function (i) {
      tq += i.qty || 0;
      lines.push({ cols: [String(i.name), num2(i.price),
        num2(i.qty), num2(i.total)],
        widths: [0.46, 0.18, 0.14, 0.22], size: 24 });
    });
    lines.push({ cols: ['Total Quantity الكمية الكلية', '', num2(tq), num2(d.total)],
      widths: [0.46, 0.18, 0.14, 0.22], size: 25, bold: true, tot: true });
    lines.push({ hr: true, size: 16 });
    if (d.discount > 0)
      lines.push({ r: ['Discount الخصم', num2(d.discount)], size: 27, bold: true });
    if (d.extra > 0)
      lines.push({ r: ['Extra Charge رسوم إضافية', num2(d.extra)], size: 27, bold: true });
    if (d.bd) {
      lines.push({ r: ['Shop Sales مبيعات المحل', num2(d.bd.shop)], size: 27, bold: true });
      lines.push({ r: ['Delivery Items أصناف التوصيل', num2(d.bd.deliveryItems)], size: 27, bold: true });
      lines.push({ r: ['Delivery Charge رسوم التوصيل', num2(d.bd.deliveryCharge)], size: 27, bold: true });
      lines.push({ r: ['Pickup استلام من المتجر', num2(d.bd.pickup)], size: 27, bold: true });
      lines.push({ hr: true, size: 16 });
    }
    lines.push({ r: ['Cash نقداً', num2(d.cash)], size: 27, bold: true });
    lines.push({ r: ['Card بطاقة', num2(d.card)], size: 27, bold: true });
    lines.push({ r: ['Total الإجمالي', num2(d.total)],
      size: 32, bold: true, big: true });
    lines.push({ text: '', size: 20 });
    return lines;
  }
  function reportLines(title, sections) {
    var lines = [];
    (sections || []).forEach(function (sec) {
      if (sec.closing) {
        lines = lines.concat(closingLines(sec.title || title,
          sec.closing, sec.onlyMode));
        return;
      }
      (sec.rows || []).forEach(function (r) {
        if (r.closing || (!r.itemRow && !r.qtyOnly)) {
          var only = r.label === 'Shop' ? 'shop'
            : r.label === 'Delivery' ? 'delivery' : null;
          var t2 = /^\d{4}/.test(String(r.label))
            ? title + ' — ' + r.label
            : (r.label === 'Grand' || r.label === t('total'))
              ? title + ' — Total' : title;
          lines = lines.concat(closingLines(t2, closingFromRow(r), only));
        } else {
          lines.push({ center: 'CUP AND GO', size: 42, bold: true, spacing: 6 });
          lines.push({ center: 'Al Muhammadiyah, Hafar Al-Batin, Saudi Arabia', size: 24 });
          lines.push({ center: '0554998306', size: 24 });
          lines.push({ center: '- \u2022 -', size: 22 });
          lines.push({ center: title, size: 28, bold: true });
          lines.push({ center: new Date().toLocaleString(), size: 24 });
          lines.push({ text: String(r.label), size: 28, bold: true });
          lines.push({ cols: ['Name الاسم', 'Price السعر', 'Qty الكمية', 'Amount المبلغ'],
            widths: [0.46, 0.18, 0.14, 0.22], size: 25, bold: true });
          lines.push({ cols: [String(r.label), num2(r.price),
            num2(r.orders), num2(r.total)],
            widths: [0.46, 0.18, 0.14, 0.22], size: 25 });
          lines.push({ r: ['Total الإجمالي', num2(r.total)],
            size: 32, bold: true, big: true });
        }
      });
    });
    return lines;
  }
  function bi(en, ar) {
    return '<span style="display:inline-flex;gap:5px;align-items:baseline;flex-wrap:wrap">' +
      '<span dir="ltr">' + en + '</span>' +
      '<span dir="rtl" lang="ar" style="font-family:Tahoma,Arial,sans-serif;unicode-bidi:isolate">' +
      ar + '</span></span>';
  }
  function closingHTML(title, closing, onlyMode) {
    var d = simpleClosing(closing, onlyMode);
    function big(label, val) {
      return '<div style="display:flex;justify-content:space-between;' +
        'font-size:18px;font-weight:900;border:2px solid #222;' +
        'outline:1px solid #222;outline-offset:2px;padding:6px 8px;margin:8px 2px">' +
        '<span>' + label + '</span><span>' + val + '</span></div>';
    }
    function rrow(label, val) {
      return '<div style="display:flex;justify-content:space-between;' +
        'padding:3px 0;font-weight:900"><span>' + label +
        '</span><span>' + val + '</span></div>';
    }
    var tq = 0;
    var rows = d.items.map(function (i) {
      tq += i.qty || 0;
      return '<tr><td>' + esc(i.name) + '</td>' +
        '<td style="text-align:right">' + num2(i.price) + '</td>' +
        '<td style="text-align:right">' + num2(i.qty) + '</td>' +
        '<td style="text-align:right">' + num2(i.total) + '</td></tr>';
    }).join('');
    var now = new Date().toLocaleString();
    return '<div class="cngrep" style="background:#fff;border-radius:6px;padding:22px 20px;' +
      'font-family:Arial,Helvetica,"Segoe UI",Tahoma,sans-serif;color:#222;font-size:13px;' +
      'border-top:6px dashed rgba(122,18,38,.25);line-height:1.45;letter-spacing:0">' +
      '<style>.cngrep td{border-bottom:1px dotted #999;padding:3px}.cngrep th{border-bottom:1px solid #222;padding:3px}</style>' +
      '<h3 style="text-align:center;font-size:21px;letter-spacing:3px;font-weight:900;margin:0">CUP AND GO</h3>' +
      '<div style="text-align:center;font-size:12px">Al Muhammadiyah, Hafar Al-Batin, Saudi Arabia<br>0554998306</div>' +
      '<div style="text-align:center;font-size:11px;letter-spacing:2px">- \u2022 -</div>' +
      '<div style="text-align:center;font-size:14px;font-weight:900">' + esc(title) + '</div>' +
      '<div style="text-align:center;font-size:12px;color:#555">' + now + '</div>' +
      '<hr style="border:0;border-top:3px double #222;margin:6px 0">' +
      '<table style="width:100%;border-collapse:collapse;table-layout:fixed;border-top:3px double #222;border-bottom:1px solid #222;font-size:12px;font-variant-numeric:tabular-nums">' +
      '<tr><th style="text-align:left">' + bi('Name','الاسم') + '</th><th style="text-align:right">' + bi('Price','السعر') + '</th>' +
      '<th style="text-align:right">' + bi('Qty','الكمية') + '</th><th style="text-align:right">' + bi('Amount','المبلغ') + '</th></tr>' +
      rows +
      '<tr style="font-weight:900;border-top:1.5px solid #222;border-bottom:1.5px solid #222"><td>' + bi('Total Quantity','الكمية الكلية') + '</td><td></td>' +
      '<td style="text-align:right">' + num2(tq) + '</td>' +
      '<td style="text-align:right">' + num2(d.total) + '</td></tr></table>' +
      '<hr style="border:0;border-top:1px dashed #bbb;margin:12px 0">' +
      (d.discount > 0 ? rrow(bi('Discount','الخصم'), num2(d.discount)) : '') +
      (d.extra > 0 ? rrow(bi('Extra Charge','رسوم إضافية'), num2(d.extra)) : '') +
      (d.bd ? rrow(bi('Shop Sales','مبيعات المحل'), num2(d.bd.shop)) +
        rrow(bi('Delivery Items','أصناف التوصيل'), num2(d.bd.deliveryItems)) +
        rrow(bi('Delivery Charge','رسوم التوصيل'), num2(d.bd.deliveryCharge)) +
        rrow(bi('Pickup','استلام من المتجر'), num2(d.bd.pickup)) +
        '<hr style="border:0;border-top:1px dashed #bbb;margin:8px 0">' : '') +
      rrow(bi('Cash','نقداً'), num2(d.cash)) +
      rrow(bi('Card','بطاقة'), num2(d.card)) +
      big(bi('Total','الإجمالي'), num2(d.total)) + '</div>';
  }
  function pdfFromLines(lines) {
    var W = 1240, H = 1754, margin = 90, pages = [], page = [], y = margin;
    lines.forEach(function (ln) {
      var h = (ln.size || 26) * 1.55;
      if (y + h > H - margin && page.length) { pages.push(page); page = []; y = margin; }
      page.push({ ln: ln, y: y }); y += h;
    });
    if (page.length || !pages.length) pages.push(page);
    var images = pages.map(function (pg) {
      var c = document.createElement('canvas'); c.width = W; c.height = H;
      var x = c.getContext('2d');
      x.fillStyle = '#ffffff'; x.fillRect(0, 0, W, H);
      x.fillStyle = '#222222';
      function fit(text, size, bold, maxW) {
        var sz = size;
        x.font = (bold ? '700 ' : '400 ') + sz + 'px Arial,Helvetica,"Segoe UI",Tahoma,sans-serif';
        while (sz > 15 && x.measureText(text).width > maxW) {
          sz -= 1;
          x.font = (bold ? '700 ' : '400 ') + sz + 'px Arial,Helvetica,"Segoe UI",Tahoma,sans-serif';
        }
        return sz;
      }
      pg.forEach(function (item) {
        var ln = item.ln, size = ln.size || 26, y = item.y;
        x.textBaseline = 'top'; x.direction = 'ltr';
        x.fillStyle = ln.color || '#222222';
        if (ln.sect) {
          fit(ln.sect, size, true, W - margin * 2 - 70);
          x.strokeStyle = '#222222'; x.lineWidth = 3;
          var sw = Math.min(W - margin * 2, x.measureText(ln.sect).width + 80);
          x.beginPath(); x.roundRect(W / 2 - sw / 2, y - 4, sw, size * 1.45, size * 0.72); x.stroke(); x.lineWidth = 1;
          x.fillStyle = '#222222';
          x.textAlign = 'center';
          x.fillText(ln.sect, W / 2, y);
        } else if (ln.center) {
          fit(ln.center, size, ln.bold, W - margin * 2);
          x.textAlign = 'center';
          try { x.letterSpacing = (ln.spacing || 0) + 'px'; } catch (e) {}
          x.fillText(ln.center, W / 2, y);
          try { x.letterSpacing = '0px'; } catch (e) {}
        } else if (ln.hr) {
          x.strokeStyle = '#999999'; x.setLineDash([6, 5]);
          x.beginPath(); x.moveTo(margin, y + 6);
          x.lineTo(W - margin, y + 6); x.stroke(); x.setLineDash([]);
        } else if (ln.cols) {
          var cx = margin, avail = W - margin * 2;
          if (ln.tot) {
            x.strokeStyle = '#222222'; x.lineWidth = 2;
            x.beginPath(); x.moveTo(margin, y - 3);
            x.lineTo(W - margin, y - 3); x.stroke();
            x.beginPath(); x.moveTo(margin, y + size * 1.35);
            x.lineTo(W - margin, y + size * 1.35); x.stroke();
            x.lineWidth = 1;
          }
          ln.cols.forEach(function (cell, ci) {
            var w = avail * (ln.widths[ci] || 0.25);
            fit(String(cell), size, ln.bold, w - 8);
            x.textAlign = ci === 0 ? 'left' : 'right';
            x.fillText(String(cell), ci === 0 ? cx : cx + w - 4, y);
            cx += w;
          });
        } else if (ln.r) {
          if (ln.big) {
            x.strokeStyle = '#222222'; x.lineWidth = 3;
            x.strokeRect(margin, y - 6, W - margin * 2, size * 1.55);
            x.lineWidth = 1.5;
            x.strokeRect(margin - 5, y - 11, W - margin * 2 + 10, size * 1.55 + 10);
            x.lineWidth = 1;
          }
          fit(String(ln.r[0]), size, ln.bold, avail0() * 0.68);
          x.textAlign = 'left'; x.fillText(String(ln.r[0]), margin + (ln.big ? 16 : 0), y);
          fit(String(ln.r[1]), size, ln.bold, avail0() * 0.3);
          x.textAlign = 'right'; x.fillText(String(ln.r[1]), W - margin - (ln.big ? 16 : 0), y);
        } else if (ln.left != null) {
          fit(ln.left, size, ln.bold, avail0() * 0.72);
          x.textAlign = 'left'; x.fillText(ln.left, margin, y);
          fit(String(ln.right), size, ln.bold, avail0() * 0.26);
          x.textAlign = 'right'; x.fillText(String(ln.right), W - margin, y);
        } else if (ln.text) {
          fit(ln.text, size, ln.bold, avail0());
          x.textAlign = 'left'; x.fillText(ln.text, margin, y);
        }
        function avail0() { return W - margin * 2; }
      });
      return c.toDataURL('image/jpeg', 0.88).split(',')[1];
    });
    /* Minimal multi-page PDF, one JPEG (DCTDecode) per page. */
    function b64bytes(b64) {
      var bin = atob(b64), out = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    var enc = new TextEncoder(), chunks = [], offsets = [], pos = 0;
    function push(data) {
      var b = typeof data === 'string' ? enc.encode(data) : data;
      chunks.push(b); pos += b.length;
    }
    function obj(n, body) { offsets[n] = pos; push(n + ' 0 obj\n'); push(body); push('\nendobj\n'); }
    push('%PDF-1.4\n');
    var pageObjs = images.map(function (_, i) { return 3 + i * 3; });
    obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    obj(2, '<< /Type /Pages /Kids [' + pageObjs.map(function (n) {
      return n + ' 0 R'; }).join(' ') + '] /Count ' + images.length + ' >>');
    images.forEach(function (img, i) {
      var base = 3 + i * 3, bytes = b64bytes(img);
      obj(base, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] ' +
        '/Resources << /XObject << /Im0 ' + (base + 2) + ' 0 R >> >> ' +
        '/Contents ' + (base + 1) + ' 0 R >>');
      var content = 'q 595 0 0 842 0 0 cm /Im0 Do Q';
      obj(base + 1, '<< /Length ' + content.length + ' >>\nstream\n' +
        content + '\nendstream');
      offsets[base + 2] = pos;
      push((base + 2) + ' 0 obj\n<< /Type /XObject /Subtype /Image ' +
        '/Width ' + W + ' /Height ' + H + ' /ColorSpace /DeviceRGB ' +
        '/BitsPerComponent 8 /Filter /DCTDecode /Length ' + bytes.length +
        ' >>\nstream\n');
      push(bytes); push('\nendstream\nendobj\n');
    });
    var xref = pos, count = 3 + images.length * 3;
    push('xref\n0 ' + count + '\n0000000000 65535 f \n');
    for (var n = 1; n < count; n++)
      push(String(offsets[n] || 0).padStart(10, '0') + ' 00000 n \n');
    push('trailer\n<< /Size ' + count + ' /Root 1 0 R >>\nstartxref\n' +
      xref + '\n%%EOF');
    var total = chunks.reduce(function (a, b) { return a + b.length; }, 0);
    var out = new Uint8Array(total), at = 0;
    chunks.forEach(function (b) { out.set(b, at); at += b.length; });
    return out;
  }
  function savePdfBytes(name, bytes, share) {
    if (live.savePdfFile) live.savePdfFile(name, bytes, !!share);
    else if (window.CupGoApp && window.CupGoApp.savePdfFile) {
      var bin = '';
      for (var i = 0; i < bytes.length; i += 32768)
        bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768));
      if (share && window.CupGoApp.sharePdfFile)
        window.CupGoApp.sharePdfFile(name, btoa(bin));
      else window.CupGoApp.savePdfFile(name, btoa(bin));
    } else {
      var a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      a.download = name; document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    }
    msg(t('savedPdf') + ': ' + name, 'ok');
    return name;
  }
  /* History View receipt Save/Download (Mohammed 2026-12-15):
     same receipt as View, saved as PDF on the phone. */
  function saveReceiptPdf(order, share) {
    try {
      var ch = OO ? OO.saleChannel(order) : 'shop';
      var chTxt = ch === 'rejected' ? 'REJECTED' : ch === 'pickup' ? 'PICKUP'
        : (ch === 'delivery' || ch === 'online') ? 'ONLINE' : 'SHOP';
      var lines = [
        { center: 'CUP AND GO', size: 42, bold: true, spacing: 6 },
        { center: 'Al Muhammadiyah, Hafar Al-Batin, Saudi Arabia', size: 24 },
        { center: '0554998306', size: 24 },
        { center: '- \u2022 -', size: 22 },
        { center: chTxt + ' RECEIPT', size: 30, bold: true },
        { r: ['Invoice', '#' + (order.invoice || '—')], size: 26, bold: true }];
      if (order.ticketNo)
        lines.push({ r: ['Ticket', '#' + order.ticketNo], size: 26 });
      lines.push({ r: ['Date', new Date(order.ts).toLocaleString()], size: 24 });
      if (order.cashier)
        lines.push({ r: ['Cashier', String(order.cashier)], size: 24 });
      lines.push({ hr: true, size: 16 });
      lines.push({ cols: ['Name الاسم', 'Price السعر', 'Qty الكمية', 'Amount المبلغ'],
        widths: [0.46, 0.18, 0.14, 0.22], size: 25, bold: true });
      var tq = 0;
      (order.items || []).forEach(function (i) {
        tq += i.qty || 0;
        lines.push({ cols: [String(i.name) +
          ((i.options && i.options.length) ? ' (' + i.options.join(' + ') + ')' : ''),
          num2(i.price), num2(i.qty), num2((i.price || 0) * (i.qty || 0))],
          widths: [0.46, 0.18, 0.14, 0.22], size: 24 });
      });
      lines.push({ cols: ['Total Quantity الكمية الكلية', '', num2(tq),
        num2(order.total)], widths: [0.46, 0.18, 0.14, 0.22],
        size: 25, bold: true, tot: true });
      lines.push({ hr: true, size: 16 });
      if (order.discount > 0)
        lines.push({ r: ['Discount الخصم', '-' + num2(order.discount)], size: 26, bold: true });
      if ((order.extra || order.extraCharge) > 0)
        lines.push({ r: ['Extra Charge رسوم إضافية',
          num2(order.extra || order.extraCharge)], size: 26, bold: true });
      if (order.deliveryCharge > 0)
        lines.push({ r: ['Delivery Charge رسوم التوصيل',
          num2(order.deliveryCharge)], size: 26, bold: true });
      lines.push({ r: ['Payment', String(order.payment || '')], size: 26, bold: true });
      if (order.received > 0)
        lines.push({ r: ['Received', num2(order.received)], size: 26 });
      if (order.change > 0)
        lines.push({ r: ['Change الباقي', num2(order.change)], size: 26, bold: true });
      lines.push({ r: ['Total الإجمالي', num2(order.total)],
        size: 34, bold: true, big: true });
      lines.push({ center: 'Thank you', size: 26, bold: true });
      var name = 'cup-and-go-receipt-' + (order.invoice || 'order') + '.pdf';
      return savePdfBytes(name, pdfFromLines(lines), share);
    } catch (e) { msg(t('sendFailed'), 'err'); return null; }
  }
  function saveReportPdf(title, sections, share) {
    try {
      var bytes = pdfFromLines(reportLines(title, sections));
      var stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
      var name = 'cup-and-go-' + title.toLowerCase().replace(/[^a-z0-9]+/g, '-') +
        '-' + stamp + '.pdf';
      return savePdfBytes(name, bytes, share);
    } catch (e) {
      msg(t('sendFailed'), 'err');
      return null;
    }
  }
  function saveReport(title, rows) {
    /* Daily Shop/Delivery/Grand rows: one report (Grand contains
       both), not three copies. */
    if (rows && rows.length === 3 && rows[0].label === 'Shop' &&
        rows[1].label === 'Delivery' && rows[2].label === 'Grand')
      rows = [rows[2]];
    /* Range (e.g. 6 months): one combined item-wise report for the
       whole range + Cash/Card/Total — not per-month sections.
       The Total row already carries the combined closing; if it is
       absent, merge the period closings. Individual month/year row
       Save/View still shows only that period. */
    if (rows && rows.length > 1 &&
        rows.some(function (r) { return /^\d{4}/.test(String(r.label)); })) {
      var tot = rows.filter(function (r) {
        return r.label === 'Grand' || r.label === t('total') ||
          r.label === 'Total';
      })[0];
      if (tot) rows = [tot];
      else {
        var merged = null;
        rows.forEach(function (r) {
          merged = mergeClosing(merged, closingFromRow(r));
        });
        return saveReportPdf(title,
          [{ title: title, closing: merged }]);
      }
    }
    return saveReportPdf(title, [{ rows: rows }]);
  }
  function reportDetail(title, rows) {
    openSub(title, '', function (el) {
      el.insertAdjacentHTML('beforeend', rows.map(function (r) {
        if (r.itemRow || r.qtyOnly) {
          return '<h2 style="margin:14px 0 2px">' + esc(r.label) + '</h2>' +
            '<div class="admKV"><span>Price</span><b>' + money(r.price) +
            '</b></div><div class="admKV"><span>' + t('qty') + '</span><b>' +
            r.orders + '</b></div><div class="admKV"><span>' + t('total') +
            '</span><b>' + money(r.total) + '</b></div>';
        }
        var only = r.label === 'Shop' ? 'shop'
          : r.label === 'Delivery' ? 'delivery' : null;
        var t2 = /^\d{4}/.test(String(r.label))
          ? title + ' — ' + r.label
          : (r.label === 'Grand' || r.label === t('total'))
            ? title + ' — Total' : title;
        return closingHTML(t2, closingFromRow(r), only);
      }).join('') +
      '<div class="admBtns"><button class="admBtn primary" id="admReportSave">' +
      t('saveDownload') + '</button>' +
      '<button class="admBtn" id="admReportShare">' + t('share') + '</button></div>');
      document.getElementById('admReportSave').onclick = function () { saveReport(title, rows); };
      document.getElementById('admReportShare').onclick = function () {
        saveReportPdf(title, [{ rows: rows }], true);
      };
    });
  }
  function reportList(rows, title) {
    if (!rows.length) return '<p class="muted">' + t('noData') + '</p>';
    var id = 'admRep' + (++reportSeq);
    setTimeout(function () {
      var box = document.getElementById(id);
      if (!box) return;
      box.querySelectorAll('[data-repview]').forEach(function (b) {
        b.onclick = function () { reportDetail(title, [rows[Number(b.dataset.repview)]]); };
      });
      box.querySelectorAll('[data-repsave]').forEach(function (b) {
        b.onclick = function () { saveReport(title, [rows[Number(b.dataset.repsave)]]); };
      });
    }, 0);
    return '<div id="' + id + '">' + rows.map(function (r, i) {
      return '<div class="admRow"><div class="admGrow"><b>' + esc(r.label) + '</b></div>' +
        '<button class="admBtn small" data-repview="' + i + '">' + t('view') + '</button>' +
        '<button class="admBtn small" data-repsave="' + i + '">' + t('savePdf') + '</button></div>';
    }).join('') + '</div>';
  }
  function reportTable(rows) { return reportList(rows, 'Report'); }
  /* Parity with computer POS reports (Mohammed 2026-12-12): Daily =
     one date only (Shop/Delivery/Grand + Close Day inside, like
     computer); Monthly = From/To range grouped by MONTH; Yearly =
     From/To range grouped by YEAR. Never daily rows inside Monthly. */
  function normalizePeriodRows(rows, kind, from, to) {
    var len = kind === 'monthly' ? 7 : 4, groups = {};
    (rows || []).forEach(function (r) {
      if (!r || !/^\d{4}/.test(String(r.label))) return; /* drop old Total */
      var key = String(r.label).slice(0, len);
      var g = groups[key] || (groups[key] = { label: key, orders: 0, cash: 0, card: 0, delivery: 0, vat: 0, total: 0, items: [], closing: null });
      ['orders', 'cash', 'card', 'delivery', 'vat', 'total'].forEach(function (k) { g[k] += r[k] || 0; });
      g.items = mergeItemLists(g.items, r.items);
      g.closing = mergeClosing(g.closing, r.closing || closingFromRow(r));
    });
    var out = Object.keys(groups).sort().reverse().filter(function (k) {
      return k >= from.slice(0, len) && k <= to.slice(0, len);
    }).map(function (k) {
      var g = groups[k];
      ['cash', 'card', 'delivery', 'vat', 'total'].forEach(function (f) { g[f] = Q.round2(g[f]); });
      return g;
    });
    if (out.length) {
      var tot = { label: t('total'), orders: 0, cash: 0, card: 0, delivery: 0, vat: 0, total: 0, items: [], closing: null };
      out.forEach(function (g) { ['orders', 'cash', 'card', 'delivery', 'vat', 'total'].forEach(function (f) { tot[f] += g[f]; }); tot.items = mergeItemLists(tot.items, g.items); tot.closing = mergeClosing(tot.closing, g.closing); });
      ['cash', 'card', 'delivery', 'vat', 'total'].forEach(function (f) { tot[f] = Q.round2(tot[f]); });
      out.push(tot);
    }
    return out;
  }
  function reportPage(kind) {
    return function (el) {
      var title = kind.charAt(0).toUpperCase() + kind.slice(1) + ' Report';
      el.insertAdjacentHTML('beforeend',
        (kind === 'daily'
          ? field(t('date'), 'admReportWhen', today(), 'date')
          : field('From', 'admReportFrom', '2020-01-01', 'date') +
            field('To', 'admReportTo', today(), 'date')) +
        '<p class="muted" id="admReportNote">' + t('phoneOnly') + '</p><div id="admReportBody"></div>' +
        '<div class="admBtns"><button class="admBtn primary" id="admReportSearch">' +
        t('search') + '</button>' +
        '<button class="admBtn" id="admReportSaveRange">' +
        (kind === 'daily' ? t('saveDownload')
          : t('saveAll')) + '</button></div>' +
        '<div class="admBtns one">' +
        (kind === 'daily'
          ? '<button class="admBtn primary" id="admGoClose">Close Day</button>'
          : '<button class="admBtn" id="admReportRefresh">Refresh</button>') + '</div>');
      var lastRows = [];
      function draw(rows, note) {
        lastRows = rows;
        document.getElementById('admReportBody').innerHTML = reportList(rows, title);
        if (note) document.getElementById('admReportNote').textContent = note;
      }
      function compute() {
        var orders = paidOrders();
        var dateOf = function (o) { return o.date || new Date(o.ts).toISOString().slice(0, 10); };
        if (kind === 'daily') {
          var when = val('admReportWhen') || today();
          var day = orders.filter(function (o) { return dateOf(o) === when; });
          var shopDay = day.filter(function (o) { return o.payment !== 'Delivery'; });
          var delDay = day.filter(function (o) { return o.payment === 'Delivery'; });
          draw([Object.assign({ label: 'Shop', items: itemsOfOrders(shopDay), closing: closingOfOrders(shopDay) }, summarize(shopDay)),
                Object.assign({ label: 'Delivery', items: itemsOfOrders(delDay), closing: closingOfOrders(delDay) }, summarize(delDay)),
                Object.assign({ label: 'Grand', items: itemsOfOrders(day), closing: closingOfOrders(day) }, summarize(day))]);
        } else {
          var from = val('admReportFrom') || today(), to = val('admReportTo') || today();
          if (from > to) { var tmp = from; from = to; to = tmp; }
          var inRange = orders.filter(function (o) { var d = dateOf(o); return d >= from && d <= to; });
          var len = kind === 'monthly' ? 7 : 4, groups = {};
          inRange.forEach(function (o) {
            var k = dateOf(o).slice(0, len);
            (groups[k] = groups[k] || []).push(o);
          });
          var rows = Object.keys(groups).sort().reverse().map(function (k) {
            return Object.assign({ label: k, items: itemsOfOrders(groups[k]),
              closing: closingOfOrders(groups[k]) }, summarize(groups[k]));
          });
          if (rows.length) rows.push(Object.assign(
            { label: t('total'), items: itemsOfOrders(inRange),
              closing: closingOfOrders(inRange) }, summarize(inRange)));
          draw(rows);
        }
        var reportSource = (live.adapter && live.adapter.getReport)
          ? live.adapter.getReport(kind, {})
          : (live.transport.getReports ? live.transport.getReports() : null);
        if (reportSource && reportSource.then) {
          reportSource.then(function (r) {
            if (!r) return;
            /* Old imported history aggregates ride r.archive (compact
               daily arrays + monthly/yearly rows, Admin-only blob). */
            var arch = r.archive || null;
            function archDay(date) {
              if (!arch || !arch.days || !arch.start) return null;
              var idx = Math.round((Date.parse(date + 'T12:00:00') -
                Date.parse(arch.start + 'T12:00:00')) / 86400000);
              var d = arch.days[idx];
              if (!d || !d[4]) return null;
              return { label: 'Shop', orders: d[0], cash: d[1], card: d[2],
                       delivery: 0, vat: 0, total: d[4],
                       items: archItems(arch, date, date),
                       closing: archClosing(arch, date, date) };
            }
            if (kind === 'daily') {
              var when2 = val('admReportWhen') || today();
              var dayRows = (r.daily && r.daily.when === when2 && r.daily.rows) ||
                (r.days && r.days[when2]);
              var oldDay = archDay(when2);
              if (oldDay) {
                var base = Array.isArray(dayRows) && dayRows.length ? dayRows : [
                  { label: 'Shop', orders: 0, cash: 0, card: 0, delivery: 0, vat: 0, total: 0 },
                  { label: 'Delivery', orders: 0, cash: 0, card: 0, delivery: 0, vat: 0, total: 0 },
                  { label: 'Grand', orders: 0, cash: 0, card: 0, delivery: 0, vat: 0, total: 0 }];
                dayRows = base.map(function (row) {
                  if (row.label === 'Delivery') return row;
                  var merged = Object.assign({}, row);
                  ['orders', 'cash', 'card', 'total'].forEach(function (k) {
                    merged[k] = Q.round2((merged[k] || 0) + oldDay[k]);
                  });
                  merged.items = mergeItemLists(merged.items, oldDay.items);
                  merged.closing = mergeClosing(
                    merged.closing || closingFromRow(merged), oldDay.closing);
                  return merged;
                });
              }
              if (Array.isArray(dayRows) && dayRows.length) draw(dayRows, 'Shop computer');
            } else {
              var sec = r[kind];
              /* Exact searched dates only: build archive rows from
                 compact DAILY arrays inside From-To, grouped by
                 month/year — partial periods never overcount. */
              var archRows = [];
              if (arch && arch.days && arch.start) {
                var f2 = val('admReportFrom') || today();
                var t2 = val('admReportTo') || today();
                var len2 = kind === 'monthly' ? 7 : 4;
                var groups2 = {};
                arch.days.forEach(function (d, idx) {
                  if (!d || !d[4]) return;
                  var date = new Date(Date.parse(arch.start + 'T12:00:00') +
                    idx * 86400000).toISOString().slice(0, 10);
                  if (date < f2 || date > t2) return;
                  var k = date.slice(0, len2);
                  var g = groups2[k] || (groups2[k] = { label: k,
                    orders: 0, cash: 0, card: 0, delivery: 0, vat: 0,
                    total: 0, items: [], closing: null });
                  g.orders += d[0]; g.cash += d[1]; g.card += d[2];
                  g.total += d[4];
                  g.items = mergeItemLists(g.items, archItems(arch, date, date));
                  g.closing = mergeClosing(g.closing,
                    archClosing(arch, date, date));
                });
                archRows = Object.keys(groups2).map(function (k) {
                  var g = groups2[k];
                  ['cash', 'card', 'total'].forEach(function (f3) {
                    g[f3] = Q.round2(g[f3]);
                  });
                  return g;
                });
              } else if (arch) {
                archRows = arch[kind] || [];
              }
              var crows = normalizePeriodRows(
                (sec && sec.rows || []).concat(archRows), kind,
                val('admReportFrom') || today(), val('admReportTo') || today());
              if (crows.length) draw(crows, 'Shop computer');
            }
          }).catch(function () {});
        }
      }
      ['admReportWhen', 'admReportFrom', 'admReportTo'].forEach(function (id) {
        var e = document.getElementById(id);
        if (e) e.onchange = compute;
      });
      var refresh = document.getElementById('admReportRefresh');
      if (refresh) refresh.onclick = compute;
      document.getElementById('admReportSearch').onclick = function () {
        var body = document.getElementById('admReportBody');
        var note = document.getElementById('admReportNote');
        if (note) note.textContent = t('searching');
        if (body) body.innerHTML =
          '<div style="text-align:center;padding:34px 0">' +
          '<div style="width:42px;height:42px;margin:0 auto 12px;border-radius:50%;' +
          'border:5px solid #f0dde2;border-top-color:#501825;' +
          'animation:admSpin .8s linear infinite"></div>' +
          '<style>@keyframes admSpin{to{transform:rotate(360deg)}}</style>' +
          '<b style="color:#501825">' + t('searching') + '</b></div>';
        setTimeout(compute, 450);
      };
      document.getElementById('admReportSaveRange').onclick = function () {
        /* Each month/year separate row, Total (grand) last — saved
           as a PDF on this phone, works offline. */
        if (lastRows.length) saveReport(title, lastRows);
      };
      var goClose = document.getElementById('admGoClose');
      if (goClose) goClose.onclick = function () { open('close-day'); };
      compute();
    };
  }

  /* ---------- Online Orders — DRIVER mobile (2026-12-15 03:31) --
     The order goes direct to the shop COMPUTER: Accept/Reject and
     Ready are computer-only buttons, NEVER on this phone. Pickup
     is computer-only end to end (Accept -> Ready -> Collected at
     the counter) and never appears here: no popup, no list, no
     button. This phone is the driver: a delivery order appears
     only after computer Ready (popup + Ready list) with On the
     way only, then Delivered. Admin gets Online Report only
     (records incl. pickup, View + Save, no controls/Print).
     Design matches the file background: white pinstripe glass,
     dark text, gold border — no maroon popup. */
  var OO = window.CNGOnlineOrders;
  var ooCache = [], ooRaw = {}, ooBusy = {}, ooSeen = {}, ooFilter = 'ready';
  var ooPopupKey = null, ooPopupLater = {};
  var ooReportMode = 'day';
  var ooDay = OO ? OO.dayKey(Date.now()) : '';
  var ooDeliveryOn = true, ooDeliveryMsg = '';
  /* Customers + block list (Mohammed 2026-12-15 15:30): name +
     number only, no receipts. Block/Unblock ADMIN ONLY here and
     on the computer; cashier/driver never sees the buttons. */
  var ooBlocked = {}, ooCustView = false, ooCustSearch = '';
  /* Item ON/OFF (Mohammed 2026-12-15 16:29): cashier Online >
     Items, same as computer. OFF = customer cannot order it
     online; counter sale unaffected. publicSettings/itemOff. */
  var ooItemOff = {}, ooItemsView = false, ooItemProducts = null,
    ooItemSearch = '', ooItemBusy = {}, ooItemsError = false,
    ooItemsLoading = false, ooItemsLoadedAt = 0, ooItemsRedraw = null;
  /* Speed (2026-12-15): slim cached item list, instant open. */
  try {
    var _oic = JSON.parse(localStorage.getItem('cngItemListCache') || 'null');
    if (_oic && typeof _oic === 'object' && Object.keys(_oic).length)
      ooItemProducts = _oic;
  } catch (e) {}
  var ooMonth = ooDay.slice(0, 7);
  var ooReportTouched = false, ooReportViewKey = null;
  function ooT(en, arb) { return ui.getLang() === 'ar' ? arb : en; }
  function ooUserName() { var u = ui.getUser(); return (u && u.name) || 'Cashier'; }
  function ooRebuild() {
    ooCache = Object.keys(ooRaw).map(function (k) {
      return OO.normalize(k, ooRaw[k]);
    }).filter(Boolean).sort(function (a, b) { return b.ts - a.ts; });
    return ooCache;
  }
  function ooMergeRaw(map) {
    var changed = false;
    Object.keys(map || {}).forEach(function (k) {
      if (!map[k] || typeof map[k] !== 'object') return;
      if (JSON.stringify(ooRaw[k]) !== JSON.stringify(map[k])) {
        ooRaw[k] = map[k]; changed = true;
      }
    });
    if (changed) ooRebuild();
    return changed;
  }
  /* days=40 full report fetch; days=3 light safety check. Merges
     into ooRaw so a light fetch never drops older history. */
  function ooFetch(days) {
    if (!OO || !live.transport || !live.transport._get)
      return Promise.resolve(ooCache);
    var full = !days || days >= 40;
    var ready = live.ensureStaffSession
      ? live.ensureStaffSession().catch(function () { return false; })
      : Promise.resolve(true);
    return ready.then(function () {
      var q = { orderBy: 'timestamp',
        startAt: Date.now() - (full ? 40 : days) * 24 * 3600 * 1000 };
      return Promise.all([
        live.transport._get('customerOrders', q).catch(function () { return null; }),
        full ? live.transport._get('customerOrderHistory', q)
          .catch(function () { return null; }) : Promise.resolve(null),
        live.transport._get('publicSettings/onlineDeliveryOn').catch(function () { return null; }),
        live.transport._get('publicSettings/onlineDeliveryMessage').catch(function () { return null; }),
        live.transport._get('publicSettings/blockedCustomers').catch(function () { return null; }),
        live.transport._get('publicSettings/itemOff').catch(function () { return null; })
      ]);
    }).then(function (r) {
      if (r[2] !== null && r[2] !== undefined) ooDeliveryOn = r[2] !== false;
      if (typeof r[3] === 'string') ooDeliveryMsg = r[3];
      if (r[4] && typeof r[4] === 'object') ooBlocked = r[4];
      if (r[5] && typeof r[5] === 'object') ooItemOff = r[5];
      ooMergeRaw(r[0]); ooMergeRaw(r[1]);
      return ooCache;
    }).catch(function () { return ooCache; });
  }
  function ooPatch(o, patch, expect) {
    /* PATCH status fields only; rules enforce staff-only status
       changes and legal transitions (no accept-after-reject). */
    return live.transport._db('PATCH', 'customerOrders/' + o.key, patch)
      .then(function (r) {
        if (!r.ok) throw new Error('write ' + r.status);
        return o;
      });
  }
  /* Styled confirm popup, no native browser confirm. */
  function ooConfirm(msg, okLabel) {
    return new Promise(function (resolve) {
      var old = document.getElementById('ooConfirmBack');
      if (old) old.remove();
      var back = document.createElement('div');
      back.id = 'ooConfirmBack';
      back.style.cssText = 'position:fixed;inset:0;z-index:99999;display:flex;' +
        'align-items:center;justify-content:center;background:rgba(58,13,21,.45);padding:20px';
      back.innerHTML = '<div style="background-color:#fff;' +
        'background-image:repeating-linear-gradient(90deg,rgba(122,18,38,.045) 0 1px,transparent 1px 26px);' +
        'border:1.5px solid rgba(201,162,75,.9);border-radius:20px;padding:24px;' +
        'max-width:440px;width:100%;box-shadow:0 24px 60px rgba(58,13,21,.35);' +
        'color:#3a0d15;text-align:center">' +
        '<p style="font-size:17px;font-weight:800;line-height:1.6;margin:0 0 20px"></p>' +
        '<div style="display:flex;gap:10px">' +
        '<button type="button" data-oc="no" style="flex:1;padding:15px;border-radius:14px;' +
        'border:1.5px solid #e3d3d8;background:#fff;color:#3a0d15;font-weight:900;' +
        'font-size:16px;font-family:inherit;cursor:pointer"></button>' +
        '<button type="button" data-oc="yes" style="flex:1;padding:15px;border-radius:14px;' +
        'border:0;background:linear-gradient(135deg,#0a7a55,#065f43);color:#fff;' +
        'font-weight:900;font-size:16px;font-family:inherit;cursor:pointer"></button>' +
        '</div></div>';
      back.querySelector('p').textContent = msg;
      back.querySelector('[data-oc="no"]').textContent = ooT('Cancel', 'إلغاء');
      back.querySelector('[data-oc="yes"]').textContent =
        okLabel || ooT('Yes', 'نعم');
      document.body.appendChild(back);
      function done(v) { back.remove(); resolve(v); }
      back.querySelector('[data-oc="yes"]').onclick = function () { done(true); };
      back.querySelector('[data-oc="no"]').onclick = function () { done(false); };
      back.onclick = function (e) { if (e.target === back) done(false); };
    });
  }
  function ooStatus(s) {
    return { new: ooT('NEW', 'جديد'), preparing: ooT('PREPARING', 'قيد التحضير'),
      ready: ooT('READY', 'جاهز'), on_the_way: ooT('ON THE WAY', 'في الطريق'),
      completed: ooT('DELIVERED', 'تم التوصيل'),
      cancelled: ooT('REJECTED', 'مرفوض') }[s] || s;
  }
  function ooDisplayStatus(o) { return ooStatus(OO.displayStatus(o)); }
  /* Dot status (Mohammed 2026-12-15): no long DELIVERED/REJECTED
     word squeezing the phone row — green tick = delivered/collected,
     red cross = rejected, amber dot = still running. Full word stays
     as title/aria-label only. */
  function ooStatusDot(o) {
    var st = OO.displayStatus(o), label = ooStatus(st);
    var bg = st === 'completed' ? '#0a7a55'
      : st === 'cancelled' ? '#c0392b' : '#d99a16';
    var mark = st === 'completed' ? '\u2713'
      : st === 'cancelled' ? '\u2715' : '\u2022';
    return '<span role="img" aria-label="' + esc(label) + '" title="' +
      esc(label) + '" style="flex:none;width:24px;height:24px;' +
      'border-radius:50%;background:' + bg + ';color:#fff;' +
      'display:inline-flex;align-items:center;justify-content:center;' +
      'font-size:13px;font-weight:900;line-height:1">' + mark + '</span>';
  }
  /* Receipt view for one online order (Mohammed 2026-12-15): View
     opens the same receipt shape as Receipts/computer — not a card
     under the list. Rejected = NOT PAID, no invoice/QR.
     Mobile Admin = View only; inside, Save / Download only —
     no Print inside, no Share (Mohammed 2026-12-15). Printing
     stays on the cashier side / shop computer. */
  function ooOpenReceipt(o) {
    var rejected = OO.displayStatus(o) === 'cancelled';
    var sale = OO.buildSale(o, { ts: o.acceptedAt || o.ts,
      cashier: o.handledBy || 'Online' });
    sale.invoice = o.invoice || null;
    sale.ticketNo = o.ticketNo || null;
    sale.paid = !rejected;
    var order = Object.assign({}, sale, { paid: !rejected });
    openSub(ooT('Online Order', 'طلب إلكتروني') + ' #' + OO.shortId(o),
      ooDisplayStatus(o) + ' \u2022 SAR ' + o.total.toFixed(2),
      function (el2) {
        el2.insertAdjacentHTML('beforeend',
          '<div class="admMsg" id="admMsg"></div>' +
          (rejected ? '<p class="muted"><b>' +
            ooT('REJECTED', 'مرفوض') + '</b>' +
            (o.rejectReason ? ' \u2022 ' + esc(OO.rejectReasonLabel(
              o.rejectReason, ui.getLang())) : '') + '</p>' : '') +
          '<div class="receiptWrap">' +
          Q.receiptHTML(order, sale, live.receiptSettings()) + '</div>' +
          '<div class="admBtns one"><button class="admBtn primary" ' +
          'id="ooReceiptSave">' + t('saveDownload') + '</button></div>');
        el2.querySelector('#ooReceiptSave').onclick = function () {
          saveReceiptPdf(order); };
      });
  }
  function ooPay(o) {
    var due = OO.cashDue(o);
    if (o.paymentMethod === 'Card') return ooT('CARD', 'بطاقة');
    if (due.exact) return ooT('CASH — exact', 'نقداً — بالضبط');
    return ooT('CASH ', 'نقداً ') + due.received.toFixed(2) + ' • ' +
      ooT('Change ', 'الباقي ') + due.change.toFixed(2);
  }
  var ooCardStyle = 'background-color:#fff;background-image:repeating-linear-gradient(90deg,rgba(122,18,38,.045) 0 1px,transparent 1px 26px);' +
    'border:1.5px solid rgba(201,162,75,.75);border-radius:18px;padding:14px;margin:0 0 12px;' +
    'box-shadow:0 10px 26px rgba(58,13,21,.10);color:#3a0d15;text-align:start';
  function ooCard(o, adminView) {
    var items = o.items.map(function (i) {
      return '<div class="admKV" style="display:flex;justify-content:space-between;gap:12px;padding:7px 0;border-bottom:1px solid #f0dde2"><span style="flex:1;min-width:0"><b>' + i.qty + ' ×</b> ' + esc(i.name) +
        (i.options.length ? '<br><small>' + esc(i.options.join(' + ')) + '</small>' : '') +
        (i.note ? '<br><small>' + esc(i.note) + '</small>' : '') +
        '</span><b style="flex:none;white-space:nowrap">' + (i.price * i.qty).toFixed(2) + '</b></div>';
    }).join('');
    var meta = '<div style="font-size:13px;color:#4a3438;line-height:1.7">' +
      ooT('Customer', 'العميل') + ': <b>' + esc(o.customerName || '—') + '</b>' +
      (o.customerPhone ? ' • <a href="tel:' + esc(o.customerPhone) +
        '" style="color:#0a7a55;font-weight:900;text-decoration:none">' +
        esc(o.customerPhone) + '</a>' : '') +
      (o.address ? '<br>' + esc(o.address) : '') +
      (o.location ? ' • <a target="_blank" href="https://maps.google.com/?q=' +
        o.location.lat + ',' + o.location.lng +
        '" style="color:#0a7a55;font-weight:900;text-decoration:none">' +
        ooT('Location', 'الموقع') + '</a>' : '') +
      (o.customerNote ? '<br>' + ooT('Note', 'ملاحظة') + ': <b>' +
        esc(o.customerNote) + '</b>' : '') +
      (o.invoice ? '<br>' + ooT('Invoice', 'فاتورة') + ' <b>#' + o.invoice + '</b>' : '') +
      (o.rejectReason ? '<br>' + ooT('Reject reason', 'سبب الرفض') + ': <b>' +
        esc(OO.rejectReasonLabel(o.rejectReason, ui.getLang())) + '</b>' : '') +
      '</div>';
    var btns = '';
    /* Driver card (Mohammed 2026-12-15 03:31): On the way, then
       Delivered — the ONLY two buttons mobile ever shows for an
       online order. No Accept/Reject/Ready/Collected here; those
       are shop-computer buttons. Pickup never reaches this card
       (driverVisible filter), Admin card has no buttons at all. */
    if (!adminView && OO.driverVisible(o)) {
      if (o.status === 'ready' && !o.sentToDriver)
        btns = '<div class="admBtns one"><button class="admBtn" data-oo="ontheway" data-k="' +
          esc(o.key) + '" style="background:linear-gradient(135deg,#0a7a55,#065f43);color:#fff;border:0">' +
          ooT('On the way', 'في الطريق') + '</button></div>';
      else if (OO.isOnTheWay(o))
        btns = '<div class="admBtns one"><button class="admBtn" data-oo="delivered" data-k="' +
          esc(o.key) + '" style="background:linear-gradient(135deg,#0a7a55,#065f43);color:#fff;border:0">' +
          ooT('Delivered', 'تم التوصيل') + '</button></div>';
    }
    return '<div style="' + ooCardStyle + '">' +
      '<div style="display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap">' +
      '<b style="font-size:16px;flex:1;min-width:0">' + ooT('Online Order', 'طلب إلكتروني') + ' #' +
      OO.shortId(o) + '</b>' + ooStatusDot(o) +
      '<span style="font-size:12px;font-weight:900;flex:none;white-space:nowrap;' +
          'background:#e9f7ee;color:#15803d;border-radius:999px;padding:4px 11px">' +
          (o.fulfillment === 'pickup' ? ooT('PICKUP', 'استلام من المتجر')
            : ooT('DELIVERY', 'توصيل')) + '</span></div>' +
      '<div style="font-size:12px;color:#7a6a6e;font-weight:700;margin:3px 0 6px">' +
      esc(new Date(o.ts).toLocaleString(ui.getLang() === 'ar' ? 'ar-SA' : 'en-GB',
        { day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true })) +
      '</div>' + items +
      (o.discount ? '<div class="admKV" style="display:flex;justify-content:space-between;gap:12px;padding:7px 0"><span style="flex:1;min-width:0">' + ooT('Discount', 'خصم') +
        '</span><b style="flex:none;white-space:nowrap">-' + o.discount.toFixed(2) + '</b></div>' : '') +
      (o.deliveryCharge ? '<div class="admKV" style="display:flex;justify-content:space-between;gap:12px;padding:7px 0"><span style="flex:1;min-width:0">' +
        ooT('Delivery charge', 'رسوم التوصيل') + '</span><b style="flex:none;white-space:nowrap">' +
        o.deliveryCharge.toFixed(2) + '</b></div>' : '') + meta +
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-top:8px">' +
      '<span style="font-weight:900;font-size:13px;background:#f7ecd2;color:#8a6a14;flex:1;min-width:0;' +
      'border-radius:10px;padding:5px 11px">' + ooPay(o) + '</span>' +
      '<b style="font-size:20px;flex:none;white-space:nowrap">SAR ' + o.total.toFixed(2) + '</b></div>' +
      btns + '</div>';
  }
  function ooBind(root, redraw) {
    root.querySelectorAll('[data-oo]').forEach(function (b) {
      b.onclick = function () {
        var o = ooCache.find(function (x) { return x.key === b.dataset.k; });
        if (!o || ooBusy[o.key]) return;
        /* Driver moves only. Anything else (a stale card, pickup,
           Accept/Reject/Ready) is blocked here even if rendered. */
        var to = { ontheway: 'on_the_way',
          delivered: 'completed' }[b.dataset.oo];
        var patch = to && OO.guardedStatusPatch(o, to, ooUserName(),
          null, null, 'mobile');
        if (!patch) { redraw(); return; }
        ooBusy[o.key] = 1; b.disabled = true;
        ooPatch(o, patch, o.status)
          .then(function () {
            if (ooPopupKey === o.key) ooPopupKey = null;
            msg(to === 'on_the_way'
              ? ooT('On the way — customer sees it live',
                    'في الطريق — العميل يرى ذلك مباشرة')
              : ooT('Delivered — thank you', 'تم التوصيل — شكراً'), 'ok');
            return ooFetch();
          })
          .catch(function () {
            msg(ooT('Could not save — check internet', 'تعذر الحفظ — تحقق من الإنترنت'), 'err');
          })
          .then(function () { delete ooBusy[o.key]; redraw(); });
      };
    });
  }
  function ooItemsHtml() {
    if (!ooItemProducts && !ooItemsError)
      return '<p class="muted">' + ooT('Loading items…', 'جارٍ تحميل الأصناف…') + '</p>';
    if (ooItemsError && !ooItemProducts)
      return '<p class="muted">' + ooT('Could not load items — check internet, then tap Items ON / OFF again.',
        'تعذر تحميل الأصناف — تحقق من الإنترنت ثم اضغط تشغيل / إيقاف الأصناف مجدداً.') + '</p>';
    var rows = OO.itemAvailabilityRows(ooItemProducts, ooItemOff);
    if (ooItemSearch) {
      var q = ooItemSearch.toLowerCase();
      rows = rows.filter(function (r) {
        return (r.name + ' ' + r.nameAr + ' ' + r.category)
          .toLowerCase().indexOf(q) > -1; });
    }
    var inp = 'flex:1;min-width:0;padding:9px 12px;border:1.5px solid ' +
      'rgba(201,162,75,.8);border-radius:12px;font-size:14px;background:#fff';
    /* Compact list (Mohammed 2026-12-15 16:41): item name on the
       start side, small ON/OFF switch on the other side — no big
       cards, no price/category/badge/explanation. */
    return '<div style="display:flex;gap:7px;margin-bottom:8px">' +
      '<input id="ooItemSearch" value="' + esc(ooItemSearch) +
      '" placeholder="' + ooT('Search item', 'ابحث عن صنف') +
      '" style="' + inp + '"></div>' +
      (rows.length ? rows.map(function (r) {
        var on = !r.off;
        return '<div style="display:flex;align-items:center;gap:10px;' +
          'padding:7px 12px;margin-bottom:6px;border-radius:12px;' +
          'background:' + (r.off ? '#fdf1f1' : 'rgba(255,255,255,.92)') +
          ';border:1px solid rgba(201,162,75,.4)">' +
          '<b style="flex:1;min-width:0;font-size:15px;color:' +
          (r.off ? '#8c2b2b' : '#3a0d15') + ';' +
          'white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' +
          esc(ui.getLang() === 'ar' && r.nameAr ? r.nameAr : r.name) +
          '</b>' +
          '<button type="button" role="switch" aria-checked="' + on +
          '" data-oo-itemoff="' + esc(r.key) + '" data-oo-itemname="' +
          esc(r.name) + '" ' + (ooItemBusy[r.key] ? 'disabled ' : '') +
          'style="width:58px;height:30px;flex:none;border-radius:999px;' +
          'border:1.5px solid rgba(201,162,75,.9);cursor:pointer;' +
          'position:relative;background:' + (on ? '#0a7a55' : '#e8dde0') + '">' +
          '<span style="position:absolute;top:2px;' +
          (on ? 'inset-inline-end:3px' : 'inset-inline-start:3px') +
          ';width:24px;height:24px;border-radius:50%;background:#fff;' +
          'box-shadow:0 3px 10px rgba(58,13,21,.3);display:flex;' +
          'align-items:center;justify-content:center;font-size:9px;' +
          'font-weight:900;color:' + (on ? '#0a7a55' : '#8c2b2b') + '">' +
          (on ? 'ON' : 'OFF') + '</span></button></div>';
      }).join('')
      : '<p class="muted">' + ooT('No items found.', 'لا توجد أصناف.') + '</p>');
  }
  function ooBindItems(el, redraw) {
    var si = el.querySelector('#ooItemSearch');
    if (si) si.oninput = function () {
      ooItemSearch = this.value;
      var pos = this.selectionStart; redraw();
      var n = el.querySelector('#ooItemSearch');
      if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch (e) {} }
    };
    el.querySelectorAll('[data-oo-itemoff]').forEach(function (b) {
      b.onclick = function () {
        var key = b.dataset.ooItemoff, name = b.dataset.ooItemname;
        if (ooItemBusy[key]) return;
        var off = !OO.isItemOff(ooItemOff, key);
        var prev = ooItemOff[key];
        if (off) ooItemOff[key] = { off: true, name: name };
        else delete ooItemOff[key];
        ooItemBusy[key] = 1; redraw();
        var req = off
          ? live.transport._db('PUT', 'publicSettings/itemOff/' + key,
              { off: true, name: String(name || '').slice(0, 100),
                at: Date.now(), by: ooUserName() })
          : live.transport._db('DELETE', 'publicSettings/itemOff/' + key);
        Promise.race([req, new Promise(function (_, rej) {
          setTimeout(function () { rej(new Error('timeout')); }, 8000);
        })]).then(function (r) {
          if (!r.ok) throw new Error('write');
          msg(off ? ooT('OFF — customer cannot order: ', 'متوقف — لا يمكن للعميل طلب: ') + name
                  : ooT('ON — customer can order again: ', 'مفتوح — يمكن للعميل الطلب مجدداً: ') + name, 'ok');
        }).catch(function () {
          if (prev) ooItemOff[key] = prev; else delete ooItemOff[key];
          msg(ooT('Could not save — check internet (cloud rules update may be needed)',
                  'تعذر الحفظ — تحقق من الإنترنت'), 'err');
        }).then(function () { delete ooItemBusy[key]; redraw(); });
      };
    });
  }
  function ooLoadItems(redraw) {
    /* Preload (Mohammed 2026-12-15 17:41): called as soon as
       Online Orders opens, so Items ON/OFF is instant. */
    if (redraw) ooItemsRedraw = redraw;
    if (ooItemsLoading || !live.transport) return;
    if (ooItemProducts && Date.now() - ooItemsLoadedAt < 60000) return;
    ooItemsLoading = true; ooItemsLoadedAt = Date.now();
    Promise.all([
      live.transport._get('products').catch(function () { return null; }),
      live.transport._get('publicSettings/itemOff').catch(function () { return null; })
    ]).then(function (r) {
      if (r[0] && typeof r[0] === 'object') {
        var slim = {};
        Object.keys(r[0]).forEach(function (k) {
          var v = r[0][k] || {};
          slim[k] = { id: v.id, name: v.name, nameAr: v.nameAr,
            category: v.category, price: v.price,
            soldOut: v.soldOut === true,
            customerUnavailable: v.customerUnavailable === true };
        });
        ooItemProducts = slim; ooItemsError = false;
        try { localStorage.setItem('cngItemListCache', JSON.stringify(slim)); } catch (e) {}
      } else if (!ooItemProducts) {
        ooItemsError = true; ooItemsLoadedAt = 0; /* retry soon */
      }
      /* Never overwrite a switch just flipped. */
      if (r[1] && typeof r[1] === 'object' &&
          !Object.keys(ooItemBusy).length) ooItemOff = r[1];
      if (ooItemsRedraw) ooItemsRedraw();
    }).then(function () { ooItemsLoading = false; });
  }
  function ooCashierPage(el) {
    ooLoadItems(null);
    function draw() {
      /* Driver chips only (Mohammed 2026-12-15 03:31): Ready /
         On the way / History. No New/Preparing — those live on
         the shop computer until Ready sends the order here. */
      var chips = [['ready', ooT('Ready', 'جاهز')],
        ['on_the_way', ooT('On the way', 'في الطريق')],
        ['all', ooT('History', 'السجل')]].map(function (c) {
        return '<button class="admBtn small" data-oof="' + c[0] + '" style="width:100%;padding:11px 4px;font-size:13px;white-space:nowrap;' +
          (ooFilter === c[0]
            ? 'background:#f7ecd2;border-color:rgba(201,162,75,.9);color:#3a0d15'
            : 'background:#fff') + '">' + c[1] + '</button>';
      }).join('');
      /* Pickup NEVER on mobile (no list either): driverVisible
         keeps only Ready/On-the-way delivery + delivered history.
         History = delivered delivery orders only. */
      var list = ooCache.filter(function (o) {
        if (!OO.driverVisible(o)) return false;
        if (ooFilter === 'all') return o.status === 'completed';
        if (ooFilter === 'on_the_way') return OO.isOnTheWay(o);
        return o.status === 'ready' && !o.sentToDriver;
      });
      el.innerHTML = '<div class="admMsg" id="admMsg"></div>' +
        '<div style="' + ooCardStyle + 'display:flex;align-items:center;justify-content:space-between;gap:12px">' +
        '<span><b style="font-size:16px">' + ooT('Online Delivery', 'التوصيل الإلكتروني') + '</b><br>' +
        '<small style="color:#7a6a6e;font-weight:700">' + (ooDeliveryOn
          ? ooT('ON — customers can order online', 'مفتوح — يمكن للعملاء الطلب إلكترونياً')
          : ooT('OFF — customers see the closed message', 'مغلق — يرى العملاء رسالة الإغلاق')) +
        '</small></span>' +
        '<button id="ooToggleBtn" role="switch" aria-checked="' + ooDeliveryOn +
        '" style="width:84px;height:44px;flex:none;border-radius:999px;border:1.5px solid rgba(201,162,75,.9);cursor:pointer;position:relative;background:' +
        (ooDeliveryOn ? '#0a7a55' : '#e8dde0') + '">' +
        '<span style="position:absolute;top:3px;' + (ooDeliveryOn ? 'inset-inline-end:4px' : 'inset-inline-start:4px') +
        ';width:36px;height:36px;border-radius:50%;background:#fff;box-shadow:0 3px 10px rgba(58,13,21,.3);display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:900;color:' +
        (ooDeliveryOn ? '#0a7a55' : '#8c2b2b') + '">' + (ooDeliveryOn ? 'ON' : 'OFF') + '</span></button></div>' +
        '<div style="display:flex;gap:7px;margin-bottom:12px">' +
        '<input id="ooClosedMsg" value="' + esc(ooDeliveryMsg) + '" placeholder="' +
        ooT('Closed message for customers (optional)', 'رسالة الإغلاق للعملاء (اختياري)') +
        '" style="flex:1;min-width:0;padding:12px;border:1.5px solid rgba(201,162,75,.8);border-radius:12px;font-size:14px;background:#fff">' +
        '<button class="admBtn small" id="ooMsgSave">' + ooT('Save', 'حفظ') + '</button></div>' +
        '<div class="admBtns one"><button class="admBtn" id="ooItemsBtn" style="' +
        (ooItemsView ? 'background:#7a1226;color:#fff' : '') + '">' +
        ooT('Items ON / OFF', 'تشغيل / إيقاف الأصناف') +
        (OO.itemOffCount(ooItemOff)
          ? ' • ' + OO.itemOffCount(ooItemOff) + ' OFF' : '') +
        '</button></div>' +
        (ooItemsView ? ooItemsHtml()
        : '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:7px;margin-bottom:12px">' +
        chips + '</div>' +
        (list.length ? list.map(function (o) { return ooCard(o, false); }).join('')
          : '<p class="muted">' + ooT('Nothing here yet. A delivery order appears here when the shop computer taps Ready.',
              'لا شيء هنا بعد. يظهر طلب التوصيل هنا عندما يضغط كمبيوتر المحل جاهز.') + '</p>'));
      var ib = el.querySelector('#ooItemsBtn');
      if (ib) ib.onclick = function () {
        ooItemsView = !ooItemsView;
        draw(); if (ooItemsView) ooLoadItems(draw);
      };
      if (ooItemsView) ooBindItems(el, draw);
      el.querySelectorAll('[data-oof]').forEach(function (b) {
        b.onclick = function () { ooFilter = b.dataset.oof; draw(); };
      });
      ooBind(el, draw);
      var tb = el.querySelector('#ooToggleBtn');
      if (tb) tb.onclick = function () {
        var next = !ooDeliveryOn;
        var goToggle = function () {
        live.transport._db('PUT', 'publicSettings/onlineDeliveryOn', next)
          .then(function (r) {
            if (!r.ok) throw new Error('write');
            ooDeliveryOn = next;
            live.transport._db('PUT', 'publicSettings/onlineDeliveryUpdatedBy', ooUserName()).catch(function () {});
            live.transport._db('PUT', 'publicSettings/onlineDeliveryUpdatedAt', Date.now()).catch(function () {});
            msg(next ? ooT('Online delivery ON', 'التوصيل الإلكتروني مفتوح')
                     : ooT('Online delivery OFF', 'التوصيل الإلكتروني مغلق'), 'ok');
            draw();
          }).catch(function () {
            msg(ooT('Could not save — check internet', 'تعذر الحفظ — تحقق من الإنترنت'), 'err');
          });
        };
        if (!next) ooConfirm(ooT('Turn OFF online delivery? Customers will see the closed message.',
          'إيقاف التوصيل الإلكتروني؟ سيرى العملاء رسالة الإغلاق.'),
          ooT('Turn OFF', 'إيقاف')).then(function (ok) { if (ok) goToggle(); });
        else goToggle();
      };
      var ms = el.querySelector('#ooMsgSave');
      if (ms) ms.onclick = function () {
        var v = el.querySelector('#ooClosedMsg').value.trim().slice(0, 300);
        live.transport._db('PUT', 'publicSettings/onlineDeliveryMessage', v)
          .then(function (r) {
            if (!r.ok) throw new Error('write');
            ooDeliveryMsg = v;
            msg(ooT('Closed message saved', 'تم حفظ رسالة الإغلاق'), 'ok'); draw();
          }).catch(function () {
            msg(ooT('Could not save — check internet', 'تعذر الحفظ — تحقق من الإنترنت'), 'err');
          });
      };
    }
    el.innerHTML = '<p class="muted">' + t('searching') + '</p>';
    ooFetch().then(draw);
  }
  function ooSetBlocked(ph, name, block, redraw) {
    if (!isAdmin()) {
      msg(ooT('Admin only — blocking is done from Admin',
        'للمدير فقط — الحظر يتم من المدير'), 'err'); return;
    }
    ph = OO.normPhone(ph);
    if (!ph) {
      msg(ooT('Enter a valid Saudi mobile number',
        'أدخل رقم جوال سعودي صحيح'), 'err'); return;
    }
    var label = (name || ph) + ' • ' + ph;
    ooConfirm(block
      ? ooT('Block ' + label + '? This number will not be able to order online.',
          'حظر ' + label + '؟ لن يتمكن هذا الرقم من الطلب إلكترونياً.')
      : ooT('Unblock ' + label + '? This number can order online again.',
          'إلغاء حظر ' + label + '؟ يمكن لهذا الرقم الطلب إلكترونياً مجدداً.'),
      block ? ooT('Block', 'حظر') : ooT('Unblock', 'إلغاء الحظر'))
    .then(function (ok) {
      if (!ok) return;
      var entry = { name: String(name || '').slice(0, 100),
        blocked: true, at: Date.now(), by: ooUserName() };
      var req = block
        ? live.transport._db('PUT',
            'publicSettings/blockedCustomers/' + ph, entry)
        : live.transport._db('DELETE',
            'publicSettings/blockedCustomers/' + ph);
      req.then(function (r) {
        if (!r.ok) throw new Error('write');
        if (block) ooBlocked[ph] = entry; else delete ooBlocked[ph];
        msg(block
          ? ooT('Blocked — delivery off for this number, pickup still allowed',
              'تم الحظر — التوصيل متوقف لهذا الرقم، والاستلام من المتجر متاح')
          : ooT('Unblocked — this number can order delivery again',
              'تم إلغاء الحظر — يمكن لهذا الرقم طلب التوصيل مجدداً'), 'ok');
        redraw();
      }).catch(function () {
        msg(ooT('Could not save — check internet (cloud rules update may be needed)',
          'تعذر الحفظ — تحقق من الإنترنت'), 'err');
      });
    });
  }
  function ooCustomersHtml() {
    var rows = OO.customerDirectory(ooCache, ooBlocked);
    if (ooCustSearch) {
      var q = ooCustSearch.toLowerCase();
      rows = rows.filter(function (r) {
        return (r.name + ' ' + r.phone).toLowerCase().indexOf(q) > -1;
      });
    }
    var inp = 'flex:1;min-width:0;padding:9px 11px;border:1.5px solid ' +
      'rgba(201,162,75,.8);border-radius:12px;font-size:14px;background:#fff';
    return '<div style="display:flex;gap:7px;margin-bottom:9px">' +
      '<input id="ooCustSearch" value="' + esc(ooCustSearch) +
      '" placeholder="' + ooT('Search name / phone', 'بحث بالاسم / الجوال') +
      '" style="' + inp + '"></div>' +
      '<div style="display:flex;gap:7px;margin-bottom:12px">' +
      '<input id="ooBlkName" placeholder="' +
      ooT('Customer name (optional)', 'اسم العميل (اختياري)') +
      '" style="' + inp + '">' +
      '<input id="ooBlkPhone" inputmode="tel" placeholder="05xxxxxxxx" style="' +
      inp + '">' +
      '<button type="button" class="admBtn small" id="ooBlkAdd" ' +
      'style="flex:none;color:#b3261e;border-color:rgba(179,38,30,.5)">' +
      ooT('Block number', 'حظر الرقم') + '</button></div>' +
      (rows.length ? rows.map(function (r) {
        return '<div style="display:flex;align-items:center;gap:8px;' +
          'padding:7px 10px;margin-bottom:6px;border-radius:12px;' +
          'background:' + (r.blocked ? '#fdf1f1' : 'rgba(255,255,255,.92)') +
          ';border:1px solid rgba(201,162,75,.45);' +
          'border-inline-start:5px solid ' +
          (r.blocked ? '#b3261e' : '#c9a24b') + '">' +
          '<div style="flex:1;min-width:0;white-space:nowrap;overflow:hidden;' +
          'text-overflow:ellipsis"><b>' +
          esc(r.name || ooT('Customer', 'عميل')) + '</b> ' +
          '<small style="color:#7a6a6e;font-weight:800" dir="ltr">' +
          esc(r.phone) + '</small></div>' +
          (r.blocked
            ? '<span style="flex:none;background:#b3261e;color:#fff;' +
              'border-radius:999px;padding:4px 11px;font-size:11px;' +
              'font-weight:900">' + ooT('BLOCKED', 'محظور') + '</span>'
            : '') +
          '<button type="button" class="admBtn small" data-oo-blk="' +
          esc(r.phone) + '" data-oo-blkname="' + esc(r.name || '') +
          '" data-oo-blkto="' + (r.blocked ? '0' : '1') +
          '" style="flex:none;color:' +
          (r.blocked ? '#0a7a55' : '#b3261e') + '">' +
          (r.blocked ? ooT('Unblock', 'إلغاء الحظر')
                     : ooT('Block', 'حظر')) + '</button></div>';
      }).join('')
      : '<p class="muted">' + ooT(
          'No customers yet. Online order customers (name + number only) will appear here.',
          'لا عملاء بعد. سيظهر هنا عملاء الطلبات الإلكترونية (الاسم والرقم فقط).') +
        '</p>');
  }
  function ooBindCustomers(el, redraw) {
    var si = el.querySelector('#ooCustSearch');
    if (si) si.oninput = function () {
      ooCustSearch = this.value;
      var pos = this.selectionStart; redraw();
      var n = el.querySelector('#ooCustSearch');
      if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch (e) {} }
    };
    var add = el.querySelector('#ooBlkAdd');
    if (add) add.onclick = function () {
      ooSetBlocked(el.querySelector('#ooBlkPhone').value,
        el.querySelector('#ooBlkName').value.trim(), true, redraw);
    };
    el.querySelectorAll('[data-oo-blk]').forEach(function (b) {
      b.onclick = function () {
        ooSetBlocked(b.dataset.ooBlk, b.dataset.ooBlkname,
          b.dataset.ooBlkto === '1', redraw);
      };
    });
  }
  function ooReportPage(el) {
    /* Default day = latest day with online orders (never a future
       business day): after Day Close the report keeps showing the
       just-closed day's totals instead of zero. Once Admin searches
       a date, nothing moves it. */
    function syncDefault() {
      if (ooReportTouched) return;
      var todayKey = OO.dayKey(Date.now()), latest = '';
      ooCache.forEach(function (o) {
        var d = OO.orderDay(o, null);
        if (d && d <= todayKey && d > latest) latest = d;
      });
      ooDay = latest || todayKey;
      ooMonth = ooDay.slice(0, 7);
    }
    function draw() {
      /* Customers = its own page (Mohammed 2026-12-15 17:32):
         compact small rows + own search, never mixed into the
         Online Report totals below. Back returns to the report. */
      if (ooCustView && isAdmin()) {
        el.innerHTML = '<div class="admMsg" id="admMsg"></div>' +
          '<div class="admBtns"><button class="admBtn" id="ooCustBack">' +
          ooT('\u2039 Online Report', '\u2039 تقرير الطلبات') +
          '</button></div><h3 style="margin:4px 0 10px">' +
          ooT('Customers', 'العملاء') + '</h3>' + ooCustomersHtml();
        el.querySelector('#ooCustBack').onclick = function () {
          ooCustView = false; draw();
        };
        ooBindCustomers(el, draw);
        return;
      }
      syncDefault();
      var list = ooReportMode === 'day'
        ? OO.filterRange(ooCache, ooDay, ooDay)
        : OO.filterRange(ooCache, ooMonth + '-01', ooMonth + '-31');
      var agg = OO.aggregate(list);
      function stat(label, val) {
        return '<div style="' + ooCardStyle + 'margin:0;padding:12px">' +
          '<span style="display:block;font-size:11px;font-weight:900;color:#7a6a6e">' +
          label + '</span><b style="font-size:22px">' + val + '</b></div>';
      }
      var itemRows = agg.itemRows.map(function (r) {
        return '<tr><td>' + esc(r.name) + '</td><td>' + r.price.toFixed(2) +
          '</td><td>' + r.qty + '</td><td>' + r.amount.toFixed(2) + '</td></tr>';
      }).join('') || '<tr><td colspan="4">' + t('noData') + '</td></tr>';
      /* Compact phone rows (Mohammed 2026-12-15): the 7-column table
         pushed View off-screen. Dot + order/customer + SAR + View,
         everything inside the phone width, nothing squeezed out. */
      var orderRows = list.map(function (o) {
        return '<div style="display:flex;align-items:center;gap:9px;' +
          'padding:10px 2px;border-bottom:1px solid #f0dde2">' +
          ooStatusDot(o) +
          '<div style="flex:1;min-width:0"><b style="display:block;' +
          'white-space:nowrap;overflow:hidden;text-overflow:ellipsis">#' +
          OO.shortId(o) + ' \u2022 ' + esc(o.customerName || '—') + '</b>' +
          '<small style="color:#7a6a6e;font-weight:700">' +
          (o.invoice ? '#' + o.invoice + ' \u2022 ' : '') +
          o.paymentMethod + ' \u2022 ' +
          esc(new Date(o.ts).toLocaleString(
            ui.getLang() === 'ar' ? 'ar-SA' : 'en-GB',
            { day: '2-digit', month: 'short', hour: 'numeric',
              minute: '2-digit', hour12: true })) + '</small></div>' +
          '<b style="flex:none">' + o.total.toFixed(2) + '</b>' +
          '<button type="button" class="admBtn small" style="flex:none" ' +
          'data-oo-view="' + esc(o.key) + '">' +
          ooT('View', 'عرض') + '</button></div>';
      }).join('') || '<p class="muted">' + t('noData') + '</p>';
      el.innerHTML = '<div class="admMsg" id="admMsg"></div>' +
        '<p class="muted">' + ooT('Report only — orders are accepted, printed and made Ready on the shop computer.',
          'تقرير فقط — قبول وطباعة وتجهيز الطلبات على كمبيوتر المحل.') + '<br><b>' +
        ooT('Online delivery', 'التوصيل الإلكتروني') + ': ' +
        (ooDeliveryOn ? ooT('ON', 'مفتوح')
          : ooT('OFF — closed message showing to customers', 'مغلق — تظهر رسالة الإغلاق للعملاء')) +
        '</b></p>' +
        (isAdmin()
          ? '<div class="admBtns one"><button class="admBtn" id="ooCustBtn" style="' +
            (ooCustView ? 'background:#7a1226;color:#fff' : '') + '">' +
            ooT('Customers', 'العملاء') +
            (Object.keys(ooBlocked).filter(function (k) {
              return OO.isBlockedPhone(ooBlocked, k); }).length
              ? ' • ' + Object.keys(ooBlocked).filter(function (k) {
                  return OO.isBlockedPhone(ooBlocked, k); }).length +
                ' ' + ooT('blocked', 'محظور')
              : '') + '</button></div>'
          : '') +
        '<div class="admBtns"><button class="admBtn" id="ooModeDay" style="' +
        (ooReportMode === 'day' ? 'background:#f7ecd2;color:#3a0d15' : '') + '">' +
        ooT('Daily', 'يومي') + '</button><button class="admBtn" id="ooModeMonth" style="' +
        (ooReportMode === 'month' ? 'background:#f7ecd2;color:#3a0d15' : '') + '">' +
        ooT('Monthly', 'شهري') + '</button></div>' +
        '<div style="margin:10px 0;display:flex;gap:8px"><input type="' +
        (ooReportMode === 'day' ? 'date' : 'month') + '" id="ooReportInput" value="' +
        (ooReportMode === 'day' ? ooDay : ooMonth) +
        '" style="flex:1;min-width:0;padding:12px;border:1.5px solid rgba(201,162,75,.8);' +
        'border-radius:12px;font-size:15px;background:#fff">' +
        '<button type="button" class="admBtn" id="ooReportView" ' +
        'style="flex:none;background:linear-gradient(135deg,#0a7a55,#065f43);color:#fff;border:0">' +
        ooT('View', 'عرض') + '</button></div>' +
        '<div style="display:grid;grid-template-columns:1fr 1fr;gap:9px;margin-bottom:12px">' +
        stat(ooT('ONLINE ORDERS', 'الطلبات'), agg.orders) +
        stat(ooT('ACCEPTED', 'المقبولة'), agg.accepted) +
        stat(ooT('TOTAL SAR', 'المجموع'), agg.total.toFixed(2)) +
        stat(ooT('ITEMS', 'الأصناف'), agg.itemsQty) +
        stat(ooT('CASH SAR', 'نقداً'), agg.cash.toFixed(2)) +
        stat(ooT('CARD SAR', 'بطاقة'), agg.card.toFixed(2)) +
        stat(ooT('WAITING', 'بانتظار'), agg.waiting) +
        stat(ooT('ON THE WAY', 'في الطريق'), agg.onTheWay || 0) +
        stat(ooT('DELIVERED', 'تم التوصيل'), agg.delivered || 0) +
        stat(ooT('REJECTED', 'المرفوضة'), agg.cancelled) +
        stat(ooT('DELIVERY ITEMS SAR', 'أصناف التوصيل'), (agg.deliveryItems || 0).toFixed(2)) +
        stat(ooT('DELIVERY CHARGE SAR', 'رسوم التوصيل'), (agg.deliveryCharge || 0).toFixed(2)) +
        stat(ooT('PICKUP SAR', 'استلام من المتجر'), (agg.pickupTotal || 0).toFixed(2)) + '</div>' +
        '<h3>' + ooT('Items sold online', 'الأصناف المباعة إلكترونياً') + '</h3>' +
        '<table class="admTable"><tr><th>' + ooT('Name', 'الصنف') + '</th><th>' +
        ooT('Price', 'السعر') + '</th><th>' + ooT('Qty', 'الكمية') + '</th><th>' +
        ooT('Amount', 'المبلغ') + '</th></tr>' + itemRows + '</table>' +
        '<h3 style="margin-top:16px">' + ooT('All online invoices', 'كل الفواتير الإلكترونية') + '</h3>' +
        orderRows;
      var cb = el.querySelector('#ooCustBtn');
      if (cb) cb.onclick = function () { ooCustView = true; draw(); };
      el.querySelector('#ooModeDay').onclick = function () { ooReportMode = 'day'; draw(); };
      el.querySelector('#ooModeMonth').onclick = function () { ooReportMode = 'month'; draw(); };
      function applySearch(silent) {
        var inp = el.querySelector('#ooReportInput');
        var v = inp ? String(inp.value || '') : '';
        if (ooReportMode === 'day') {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) {
            if (!silent) msg(ooT('Pick a date first', 'اختر التاريخ أولاً'), 'err');
            return;
          }
          ooDay = v; ooMonth = v.slice(0, 7);
        } else {
          if (!/^\d{4}-\d{2}$/.test(v)) {
            if (!silent) msg(ooT('Pick a month first', 'اختر الشهر أولاً'), 'err');
            return;
          }
          ooMonth = v;
        }
        ooReportTouched = true; ooReportViewKey = null; draw();
      }
      el.querySelector('#ooReportInput').onchange = function () { applySearch(false); };
      el.querySelector('#ooReportInput').oninput = function () { applySearch(true); };
      el.querySelector('#ooReportView').onclick = function () { applySearch(false); };
      el.querySelectorAll('[data-oo-view]').forEach(function (b) {
        b.onclick = function () {
          var o = ooCache.find(function (x) {
            return x.key === b.dataset.ooView; });
          if (o) ooOpenReceipt(o);
        };
      });
    }
    el.innerHTML = '<p class="muted">' + t('searching') + '</p>';
    ooFetch().then(draw);
  }
  /* Driver alert (Mohammed 2026-12-15 03:31): computer Ready on
     a DELIVERY order -> popup on this phone with the order card
     (details / location / call) and On the way only. New and
     Preparing orders never alert here; pickup never alerts here.
     Later hides the popup, the pill stays until On the way. */
  var ooPill = document.createElement('button');
  ooPill.id = 'ooPill';
  ooPill.style.cssText = 'position:fixed;inset-inline-end:14px;bottom:96px;z-index:80;' +
    'display:none;align-items:center;gap:8px;cursor:pointer;border-radius:999px;' +
    'background-color:#fff;background-image:repeating-linear-gradient(90deg,rgba(122,18,38,.045) 0 1px,transparent 1px 26px);' +
    'color:#3a0d15;border:1.5px solid rgba(201,162,75,.9);font-weight:900;font-size:14px;' +
    'padding:13px 18px;box-shadow:0 14px 36px rgba(58,13,21,.25)';
  ooPill.onclick = function () {
    ooFilter = 'ready';
    ui.sectorTitle(ooT('Online Orders', 'الطلبات الإلكترونية'),
      ooT('Ready • On the way • Delivered', 'جاهز • في الطريق • تم التوصيل'));
    document.getElementById('cartBar').style.display = 'none';
    ui.show('sectorScreen');
    if (window.CNG_ADMIN) window.CNG_ADMIN.open('online-orders');
  };
  document.body.appendChild(ooPill);
  /* Driver voice (Mohammed 2026-12-15 06:09 + 18:20): a MALE
     English voice on the driver phone, simple clear words.
     APK: native Android TextToSpeech through CupGoApp.speakEnglish
     (WebView speechSynthesis was silent on the real phone — that
     was the bug). PWA/browser: speechSynthesis fallback, primed on
     the first tap, cancel-then-speak delayed (same-tick cancel
     drops the utterance on Android Chrome) and retried once if it
     never starts. */
  var ooVoicePrimed = false, ooUtterance = null;
  function ooPrimeVoice() {
    try {
      if (window.CupGoApp && CupGoApp.primeSpeech) CupGoApp.primeSpeech();
    } catch (e) {}
    if (ooVoicePrimed) return;
    try {
      if ('speechSynthesis' in window) {
        window.speechSynthesis.getVoices();
        window.speechSynthesis.resume();
        var warm = new SpeechSynthesisUtterance('Ready');
        warm.lang = 'en-US'; warm.volume = 0; warm.rate = 1;
        ooUtterance = warm;
        window.speechSynthesis.speak(warm);
        ooVoicePrimed = true;
      }
    } catch (e) {}
  }
  document.addEventListener('pointerdown', ooPrimeVoice, true);
  document.addEventListener('touchstart', ooPrimeVoice, true);
  document.addEventListener('click', ooPrimeVoice, true);
  function ooMaleVoice() {
    var vs = (window.speechSynthesis.getVoices() || []).filter(function (v) {
      return /^en/i.test(v.lang || '');
    });
    if (!vs.length) return null;
    var male = /(male|david|mark|daniel|alex|fred|thomas|george|james|brian|matthew|justin|christopher|eric|guy|microsoft david|microsoft mark|google uk english male)/i;
    var female = /(female|samantha|zira|aria|jenny|susan|karen|moira|fiona|tessa|veena|serena|allison|ava|catherine|joanna|salli|kendra|kimberly|amy|emma|nicole)/i;
    return vs.filter(function (v) {
        return male.test(v.name || '') && !/female/i.test(v.name || ''); })[0] ||
      vs.filter(function (v) { return !female.test(v.name || ''); })[0] || vs[0];
  }
  function ooSpeakDriver(o, early) {
    try {
      var text = early
        ? 'New order. Order number ' + OO.shortId(o) +
          '. Please come to the shop now. The shop is making it. ' +
          'When it is ready, take it to the customer.'
        : 'Order ready. Take the order. Go quickly. ' +
          'Give it to the customer. Order number ' +
          OO.shortId(o) + '. ' +
          (o.items || []).map(function (i) {
            return i.qty + ' ' + i.name; }).join(', ') +
          '. Go now, please.';
      /* APK first: native Android voice, no tap/autoplay gate. */
      if (window.CupGoApp && CupGoApp.speakEnglish) {
        CupGoApp.speakEnglish(text);
        return;
      }
      if (!('speechSynthesis' in window)) return;
      var attempt = function (retry) {
        var say = new SpeechSynthesisUtterance(text);
        say.lang = 'en-US'; say.rate = 0.9; say.pitch = 0.95; say.volume = 1;
        var mv = ooMaleVoice();
        if (mv) say.voice = mv;
        var started = false;
        say.onstart = function () { started = true; };
        say.onerror = function () {
          if (!retry) setTimeout(function () { attempt(true); }, 250);
        };
        ooUtterance = say; /* keep alive: GC eats queued utterances */
        try { window.speechSynthesis.resume(); } catch (e) {}
        window.speechSynthesis.speak(say);
        setTimeout(function () {
          if (!started && !retry &&
              !window.speechSynthesis.speaking &&
              !window.speechSynthesis.pending) attempt(true);
        }, 1100);
      };
      var speakNow = function () {
        if (window.speechSynthesis.speaking ||
            window.speechSynthesis.pending) {
          window.speechSynthesis.cancel();
          setTimeout(function () { attempt(false); }, 180);
        } else attempt(false);
      };
      if ((window.speechSynthesis.getVoices() || []).length) speakNow();
      else {
        var done = false;
        var go = function () { if (!done) { done = true; speakNow(); } };
        if (window.speechSynthesis.addEventListener)
          window.speechSynthesis.addEventListener('voiceschanged', go,
            { once: true });
        else window.speechSynthesis.onvoiceschanged = go;
        setTimeout(go, 700);
      }
    } catch (e) {}
  }
  function ooDriverPopup(o) {
    var old = document.getElementById('ooDriverPopup');
    if (!o) { if (old) old.remove(); ooPopupKey = null; return; }
    if (ooPopupKey === o.key && old) return;
    ooPopupKey = o.key;
    if (old) old.remove();
    var back = document.createElement('div');
    back.id = 'ooDriverPopup';
    back.style.cssText = 'position:fixed;inset:0;z-index:99998;display:flex;' +
      'align-items:center;justify-content:center;background:rgba(58,13,21,.45);' +
      'padding:16px;overflow:auto';
    back.innerHTML = '<div style="width:min(460px,96vw)">' +
      '<div style="' + ooCardStyle + 'margin:0 0 10px;text-align:center">' +
      '<b style="font-size:19px">' +
      ooT('Ready for delivery', 'جاهز للتوصيل') + '</b><br>' +
      '<small style="color:#7a6a6e;font-weight:700">' +
      ooT('Tap On the way when you leave with the order.',
          'اضغط في الطريق عند مغادرتك بالطلب.') + '</small></div>' +
      ooCard(o, false) +
      '<button type="button" class="admBtn" data-oo-later="1" ' +
      'style="display:block;width:100%">' + ooT('Later', 'لاحقاً') +
      '</button></div>';
    document.body.appendChild(back);
    back.querySelector('[data-oo-later]').onclick = function () {
      ooPopupLater[o.key] = Date.now();
      ooPopupKey = null; back.remove();
    };
    ooBind(back, function () { ooDriverPopup(null); ooAlertRender(); });
  }

  /* Early driver alert (Mohammed 2026-12-15 17:46): the moment a
     DELIVERY order arrives (New/Preparing, before computer Ready),
     driver phone shows a glass popup + male English voice telling
     him to come to the shop, so if he is outside he returns fast.
     No Accept/Reject/Ready here — shop computer only. When the
     computer presses Ready, the Ready popup takes over with the
     only button: On the way. Pickup never alerts. Once per order
     (remembered on this phone), recent orders only. */
  var ooEarlySeen = {};
  try { ooEarlySeen = JSON.parse(
    localStorage.getItem('cngDriverEarlySeen') || '{}') || {}; } catch (e) {}
  var ooEarlyPopupKey = null, ooEarlyLater = {};
  function ooEarlyMark(key) {
    ooEarlySeen[key] = Date.now();
    var keys = Object.keys(ooEarlySeen);
    if (keys.length > 200) keys.sort(function (a, b) {
      return ooEarlySeen[a] - ooEarlySeen[b];
    }).slice(0, keys.length - 200).forEach(function (k) {
      delete ooEarlySeen[k]; });
    try { localStorage.setItem('cngDriverEarlySeen',
      JSON.stringify(ooEarlySeen)); } catch (e) {}
  }
  function ooEarlyOrders() {
    return ooCache.filter(function (o) {
      return o.fulfillment !== 'pickup' &&
        (o.status === 'new' || o.status === 'preparing') &&
        Date.now() - o.ts < 2 * 3600 * 1000;
    }).sort(function (a, b) { return a.ts - b.ts; });
  }
  function ooEarlyPopup(o) {
    var old = document.getElementById('ooEarlyPopup');
    if (!o) { if (old) old.remove(); ooEarlyPopupKey = null; return; }
    if (ooEarlyPopupKey === o.key && old) return;
    ooEarlyPopupKey = o.key;
    if (old) old.remove();
    var back = document.createElement('div');
    back.id = 'ooEarlyPopup';
    back.style.cssText = 'position:fixed;inset:0;z-index:99997;display:flex;' +
      'align-items:center;justify-content:center;padding:16px;overflow:auto;' +
      'background:rgba(58,13,21,.38);backdrop-filter:blur(10px);' +
      '-webkit-backdrop-filter:blur(10px)';
    var items = (o.items || []).map(function (i) {
      return '<div style="display:flex;justify-content:space-between;gap:12px;' +
        'padding:7px 0;border-bottom:1px solid rgba(58,13,21,.10)">' +
        '<span><b>' + i.qty + ' ×</b> ' + esc(i.name) + '</span></div>';
    }).join('');
    back.innerHTML = '<div style="width:min(440px,96vw);border-radius:26px;' +
      'padding:22px 20px;text-align:center;color:#3a0d15;' +
      'background:rgba(255,255,255,.82);border:1.5px solid rgba(201,162,75,.85);' +
      'box-shadow:0 24px 60px rgba(58,13,21,.35);' +
      'backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px)">' +
      '<div style="font-size:40px;line-height:1">🛵</div>' +
      '<b style="font-size:22px;display:block;margin-top:8px">' +
      ooT('New order — come to the shop', 'طلب جديد — تعال إلى المتجر') + '</b>' +
      '<div style="font-size:17px;font-weight:900;color:#a31636;margin:6px 0">' +
      ooT('Order', 'طلب') + ' #' + OO.shortId(o) + '</div>' +
      '<small style="color:#7a6a6e;font-weight:700;display:block;margin-bottom:10px">' +
      ooT('The shop is making it now. When it is ready, you will get the On the way button.',
          'المتجر يجهّزه الآن. عندما يكون جاهزاً سيصلك زر في الطريق.') + '</small>' +
      '<div style="text-align:start">' + items + '</div>' +
      '<button type="button" data-oo-early-ok="1" style="display:block;width:100%;' +
      'margin-top:16px;padding:14px;border:0;border-radius:16px;cursor:pointer;' +
      'background:linear-gradient(135deg,#0a7a55,#065f43);color:#fff;' +
      'font-size:16px;font-weight:900">' +
      ooT('OK — coming', 'حسناً — قادم') + '</button></div>';
    document.body.appendChild(back);
    back.querySelector('[data-oo-early-ok]').onclick = function () {
      ooEarlyLater[o.key] = Date.now();
      ooEarlyPopupKey = null; back.remove(); ooAlertRender();
    };
  }
  function ooAlertRender() {
    var u = ui.getUser();
    if (!OO || !u || u.role !== 'employee' ||
        document.body.classList.contains('authMode')) {
      ooPill.style.display = 'none'; ooDriverPopup(null);
      if (typeof ooEarlyPopup === 'function') ooEarlyPopup(null);
      return;
    }
    var ready = ooCache.filter(function (o) {
      return o.fulfillment !== 'pickup' && o.status === 'ready' &&
        !o.sentToDriver && Date.now() - o.ts < 12 * 3600 * 1000;
    });
    var early = ooEarlyOrders();
    var earlyNew = early.filter(function (o) { return !ooEarlySeen[o.key]; });
    if (earlyNew.length) {
      earlyNew.forEach(function (o) { ooEarlyMark(o.key); });
      try { if (navigator.vibrate) navigator.vibrate([200, 100, 200]); } catch (e) {}
      if (!ready.length) ooSpeakDriver(earlyNew[0], true);
    }
    if (!ready.length) {
      ooDriverPopup(null);
      var earlyPop = early.filter(function (o) {
        return !(ooEarlyLater[o.key] &&
          Date.now() - ooEarlyLater[o.key] < 10 * 60 * 1000);
      })[0] || null;
      ooEarlyPopup(earlyPop);
      if (early.length) {
        ooPill.style.display = 'inline-flex';
        ooPill.innerHTML = ooT('New order — come to the shop',
          'طلب جديد — تعال إلى المتجر') +
          ' <span style="background:#a31636;color:#fff;border-radius:999px;' +
          'min-width:22px;height:22px;display:inline-flex;align-items:center;' +
          'justify-content:center;font-size:12px;padding:0 6px">' +
          early.length + '</span>';
      } else ooPill.style.display = 'none';
      return;
    }
    ooEarlyPopup(null);
    ooPill.style.display = 'inline-flex';
    ooPill.innerHTML = ooT('Ready for delivery', 'جاهز للتوصيل') +
      ' <span style="background:#a31636;color:#fff;border-radius:999px;' +
      'min-width:22px;height:22px;display:inline-flex;align-items:center;' +
      'justify-content:center;font-size:12px;padding:0 6px">' + ready.length + '</span>';
    var unseen = ready.filter(function (o) { return !ooSeen[o.key]; });
    if (unseen.length) {
      unseen.forEach(function (o) { ooSeen[o.key] = 1; });
      try { if (navigator.vibrate) navigator.vibrate([200, 100, 200]); } catch (e) {}
      ooSpeakDriver(unseen[0]);
      try {
        var AC = window.AudioContext || window.webkitAudioContext;
        if (AC) {
          var ctx = ooAlertRender._ctx || (ooAlertRender._ctx = new AC());
          [0, 0.28].forEach(function (off) {
            var osc = ctx.createOscillator(), g = ctx.createGain();
            osc.frequency.value = 1175;
            g.gain.setValueAtTime(0.0001, ctx.currentTime + off);
            g.gain.exponentialRampToValueAtTime(0.2, ctx.currentTime + off + 0.02);
            g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + off + 0.22);
            osc.connect(g); g.connect(ctx.destination);
            osc.start(ctx.currentTime + off); osc.stop(ctx.currentTime + off + 0.24);
          });
        }
      } catch (e) {}
    }
    var pop = OO.driverPopupOrder(ready.filter(function (o) {
      return !(ooPopupLater[o.key] &&
        Date.now() - ooPopupLater[o.key] < 10 * 60 * 1000);
    }));
    ooDriverPopup(pop);
  }
  /* INSTANT (Mohammed 2026-12-15 06:20): computer Ready must reach
     this phone with no delay. Firebase SSE stream pushes the
     change the moment it lands -> popup + male voice at once.
     The old 8s poll of 40 days is now only a light 20s safety
     check (3 days) in case the stream drops. */
  var ooStreamClose = null;
  function ooOnStreamEvent(ev) {
    var parts = String(ev.path || '/').split('/').filter(Boolean);
    var changed = false;
    function one(k, raw) { var m = {}; m[k] = raw; return ooMergeRaw(m); }
    if (!parts.length) {
      if (ev.type === 'patch') {
        Object.keys(ev.data || {}).forEach(function (k) {
          changed = one(k, Object.assign({}, ooRaw[k] || {},
            ev.data[k] || {})) || changed;
        });
      } else if (ev.data) changed = ooMergeRaw(ev.data);
    } else if (parts.length === 1) {
      if (ev.data && typeof ev.data === 'object') {
        changed = one(parts[0], ev.type === 'patch'
          ? Object.assign({}, ooRaw[parts[0]] || {}, ev.data) : ev.data);
      }
    } else {
      var raw = Object.assign({}, ooRaw[parts[0]] || {});
      raw[parts[1]] = ev.data;
      changed = one(parts[0], raw);
    }
    if (changed) ooAlertRender();
  }
  function ooEnsureStream() {
    if (ooStreamClose || !OO || !live.transport || !live.transport.stream)
      return;
    var start = function () {
      if (ooStreamClose) return;
      ooStreamClose = live.transport.stream('customerOrders',
        { orderBy: 'timestamp', startAt: Date.now() - 3 * 24 * 3600 * 1000 },
        ooOnStreamEvent);
    };
    if (live.ensureStaffSession)
      live.ensureStaffSession().then(start).catch(start);
    else start();
  }
  function ooAlertPoll() {
    ooEnsureStream();
    ooAlertRender();
    ooFetch(3).then(ooAlertRender);
  }
  ooEnsureStream();
  setInterval(ooEnsureStream, 5000);
  setInterval(ooAlertPoll, 20000);
  setTimeout(ooAlertPoll, 500);

  /* ---------- sector renderers ---------- */
  var RENDER = {
    'online-orders': function (el) { ooCashierPage(el); },
    'online-report': function (el) { ooReportPage(el); },
    'print-status': function (el) {
      /* Queued / not-yet-printed orders + Retry (Admin + employee).
         Drawer opens the status page directly; this renderer is the
         same list inside the sector page. */
      function draw() {
        var list = live.queuedOrders ? live.queuedOrders() : [];
        el.innerHTML = list.length ? list.map(function (o) {
          return '<div class="admRow"><div class="admGrow"><b>' + money(o.total) +
            ' · ' + esc(o.payment) + '</b><small>' + esc(statusLabel(o)) +
            '</small></div>' +
            '<button class="admBtn small" data-retry="' + esc(o.idempotencyKey) + '">Retry</button></div>';
        }).join('') : '<p class="muted">' + t('noData') + '</p>';
        el.querySelectorAll('[data-retry]').forEach(function (b) {
          b.onclick = function () {
            live.retryByKey(b.dataset.retry).then(draw);
          };
        });
      }
      draw();
      if (live.refreshStatuses) live.refreshStatuses().then(draw);
    },
    'receipts': function (el) {
      el.insertAdjacentHTML('beforeend',
        field(t('search'), 'admReceiptSearch', '', 'search', 'placeholder="Order number"') +
        (isAdmin() ? '<div class="admBtns one"><button class="admBtn" id="admOldSearch">' +
          'Search History — بحث في السجل</button></div>' : '') +
        '<div id="admReceiptList"></div>');
      function draw(list) {
        /* Date serial order: newest date first, highest invoice first. */
        list = OO ? OO.sortReceipts(list) : list;
        /* Clean row (Mohammed 2026-12-15 06:38): order number,
           bill amount, type badge and View/Save only — no date,
           cashier, payment or printed-status clutter. Type is
           ONLINE / PICKUP / REJECTED / SHOP. */
        document.getElementById('admReceiptList').innerHTML = list.length ? list.map(function (o, i) {
          var ch = OO ? OO.saleChannel(o) : 'shop';
          var chTxt = ch === 'rejected' ? 'REJECTED' : ch === 'pickup' ? 'PICKUP'
            : (ch === 'delivery' || ch === 'online') ? 'ONLINE' : 'SHOP';
          var chBg = ch === 'rejected' ? '#b3261e' : ch === 'pickup' ? '#1d6fb8'
            : (ch === 'delivery' || ch === 'online') ? '#0a7a55' : '#e8dde0';
          var chFg = ch === 'shop' ? '#3a0d15' : '#fff';
          var num = o.invoice || (OO && o.key ? OO.shortId(o) : '—');
          return '<div class="admRow"><div class="admGrow"><b>#' + esc(num) + ' · ' + money(o.total) +
            ' <span style="background:' + chBg + ';color:' + chFg + ';border-radius:999px;' +
            'padding:2px 9px;font-size:11px;font-weight:900">' + chTxt + '</span></b></div>' +
            '<button class="admBtn small" data-view="' + i + '">' + t('view') + '</button>' +
            '<button class="admBtn small" data-save="' + i + '">' + t('savePdf') + '</button></div>';
        }).join('') : '<p class="muted">' + t('noData') + '</p>';
        document.getElementById('admReceiptList').onclick = function (e) {
          var sv = e.target.closest('[data-save]');
          if (sv) { saveReceiptPdf(list[Number(sv.dataset.save)]); return; }
          var b = e.target.closest('[data-view]');
          if (!b) return;
          var order = list[Number(b.dataset.view)];
          openSub('Receipt #' + (order.invoice || '—'), order.payment, function (el2) {
            var sale = order.invoice ? Object.assign({}, order, { invoice: order.invoice }) : null;
            /* Credit note / refund: Admin only, never for employees,
               never on an unpaid slip or another credit note. */
            var isOld = order.source === 'old-import';
            var canCredit = isAdmin() && order.invoice && order.paid !== false &&
              order.type !== 'credit-note' && !isOld;
            /* Live top banner: Waiting (amber) -> Printed inside
               successfully (green) / Print failed (red), updated while
               this page stays open — order status for a not-yet-printed
               order, reprint-command status after Reprint inside. */
            var bannerState = null; /* {kind:'wait'|'ok'|'err', text} */
            function setBanner(kind, text) {
              bannerState = { kind: kind, text: text };
              var b = document.getElementById('admReceiptStatus');
              if (!b) return;
              b.className = 'admMsg on ' + (kind === 'ok' ? 'ok' : kind === 'err' ? 'err' : '');
              b.textContent = text;
            }
            function bannerFromOrder() {
              if (order.status === 'printed_inside' || (!order.status && order.invoice))
                setBanner('ok', t('printedOk'));
              else if (order.noPrintFinal ||
                  (order.status === 'received_by_shop' &&
                   live.autoPrintOff && live.autoPrintOff()))
                setBanner('ok', t('savedNoPrint'));
              else if (order.status === 'received_print_failed' || order.status === 'rejected')
                setBanner('err', statusLabel(order));
              else setBanner('wait', statusLabel(order));
            }
            var reprintKey = null, bannerTimer = null, bannerTries = 0;
            function bannerDone() {
              return bannerState && bannerState.kind !== 'wait';
            }
            function pollBanner() {
              var b = document.getElementById('admReceiptStatus');
              if (!b || !b.isConnected || bannerDone() || ++bannerTries > 60) {
                if (bannerTimer) { clearInterval(bannerTimer); bannerTimer = null; }
                return;
              }
              if (reprintKey && live.refreshCommands) {
                live.refreshCommands().then(function () {
                  var r = live.commandResult(reprintKey);
                  if (!r) return;
                  var printed = r.result && (r.result.printed === true ||
                    String(r.result).indexOf('"printed":true') > -1);
                  if (r.status === 'applied' && printed) setBanner('ok', t('printedOk'));
                  else if (r.status === 'rejected' ||
                           (r.status === 'applied' && r.result && !printed &&
                            String(r.result).indexOf('printed') > -1))
                    setBanner('err', t('printFailed'));
                  else if (r.status === 'applied') setBanner('ok', t('printedOk'));
                  if (bannerDone() && bannerTimer) {
                    clearInterval(bannerTimer); bannerTimer = null;
                  }
                });
              } else if (live.refreshStatuses) {
                live.refreshStatuses().then(function () {
                  var fresh = live.history().find(function (o) {
                    return (order.idempotencyKey && o.idempotencyKey === order.idempotencyKey) ||
                      (order.invoice && o.invoice === order.invoice);
                  });
                  if (fresh) {
                    order.status = fresh.status; order.error = fresh.error;
                    if (fresh.invoice) order.invoice = fresh.invoice;
                    if (fresh.noPrintFinal) order.noPrintFinal = true;
                  }
                  bannerFromOrder();
                  if (bannerDone() && bannerTimer) {
                    clearInterval(bannerTimer); bannerTimer = null;
                  }
                });
              }
            }
            function startBannerPoll() {
              bannerTries = 0;
              if (bannerTimer) clearInterval(bannerTimer);
              bannerTimer = setInterval(pollBanner, 3000);
              pollBanner();
            }
            var receiptHtml = Q.receiptHTML(order, sale, live.receiptSettings());
            if (isOld) {
              /* Old invoice: no ZATCA QR with today's legal details,
                 no reprint/credit from phone (computer archive only). */
              receiptHtml = receiptHtml.replace(/<div class="qr">[\s\S]*?<\/div>/, '');
            }
            el2.insertAdjacentHTML('beforeend',
              '<div class="admMsg on" id="admReceiptStatus"></div>' +
              (isOld ? '<p class="muted">Old / imported history — view only on phone. Reprint on the shop computer.</p>' : '') +
              '<div class="receiptWrap">' + receiptHtml + '</div>' +
              /* Mobile Admin/history: View, inside Save only —
                 no Print/Reprint inside, no Share (Mohammed
                 2026-12-15). Cashier Receipts reprint-inside is
                 a separate cashier feature and stays. */
              (isAdmin()
                ? '<div class="admBtns one"><button class="admBtn primary" id="admReceiptSave">' +
                  t('saveDownload') + '</button></div>'
                : '<div class="admBtns"><button class="admBtn primary" id="admReceiptSave">' +
                  t('saveDownload') + '</button>' +
                  '<button class="admBtn" id="admReceiptShare">' + t('share') +
                  '</button></div>' +
                  (isOld ? '' :
                  '<div class="admBtns one"><button class="admBtn primary" id="admReprint">' + t('reprint') + '</button></div>')) +
              (canCredit
                ? '<div class="admBtns one"><button class="admBtn danger" id="admCreditNote">' +
                  'Credit Note / Refund إشعار دائن</button></div>'
                : ''));
            if (isOld) setBanner('ok', 'Printed inside — تمت الطباعة بالداخل');
            else bannerFromOrder();
            if (!isOld && !bannerDone()) startBannerPoll();
            var saveBtn = document.getElementById('admReceiptSave');
            if (saveBtn) saveBtn.onclick = function () { saveReceiptPdf(order); };
            var shareBtn = document.getElementById('admReceiptShare');
            if (shareBtn) shareBtn.onclick = function () { saveReceiptPdf(order, true); };
            var reprintBtn = document.getElementById('admReprint');
            if (reprintBtn) reprintBtn.onclick = function () {
              setBanner('wait', t('waiting'));
              live.reprint(order).then(function (r) {
                if (!r || !r.ok) { setBanner('err', t('printFailed')); return; }
                if (r.commandKey) reprintKey = r.commandKey;
                startBannerPoll();
              }).catch(function () { setBanner('err', t('printFailed')); });
            };
            var creditBtn = document.getElementById('admCreditNote');
            if (creditBtn) creditBtn.onclick = function () {
              openSub('Credit Note / Refund إشعار دائن',
                'Original invoice #' + order.invoice, function (el3) {
                el3.insertAdjacentHTML('beforeend',
                  field(t('amount') + ' (SAR)', 'admCreditAmount',
                    Q.round2(Math.abs(order.total || 0)).toFixed(2), 'number',
                    'inputmode="decimal" step="0.01" min="0"') +
                  field('Reason السبب', 'admCreditReason', '') +
                  '<p class="muted">A credit note is a new negative document linked to ' +
                  'invoice #' + esc(order.invoice) + '. The original invoice and reports ' +
                  'are never deleted. Admin PIN again + shop computer confirmation required.</p>' +
                  '<div class="admBtns one"><button class="admBtn danger" id="admCreditSend">' +
                  'Request credit note</button></div>');
                document.getElementById('admCreditSend').onclick = function () {
                  var amount = Q.round2(num('admCreditAmount'));
                  var reason = val('admCreditReason');
                  if (!(amount > 0) || amount > Math.abs(order.total || 0)) {
                    msg(t('amount') + ': 0 – ' + money(Math.abs(order.total || 0)), 'err');
                    return;
                  }
                  if (!reason) { msg('Reason السبب', 'err'); return; }
                  destructive('Credit Note / Refund', function () {
                    send('credit-note.create', { kind: 'credit-note',
                      originalInvoice: order.invoice, amount: amount,
                      reason: reason, date: today(), ts: Date.now() },
                      { pinConfirmed: true });
                    addAudit('credit-note.request', { originalInvoice: order.invoice,
                      amount: amount, reason: reason });
                  });
                };
              });
            };
          });
        };
      }
      var all = live.history();
      draw(all);
      var oldBtn = document.getElementById('admOldSearch');
      if (oldBtn) oldBtn.onclick = function () {
        var q = val('admReceiptSearch').trim();
        if (!/^\d+$/.test(q)) { msg('Invoice number — رقم الفاتورة', 'err'); return; }
        var cmd = send('archive.lookup', { kind: 'archive-lookup', invoice: Number(q) });
        if (!cmd) return;
        msg('Searching history…', 'ok');
        var tries = 0;
        var iv = setInterval(function () {
          tries++;
          var done = function (found) {
            clearInterval(iv);
            if (found) {
              all = [found].concat(all.filter(function (o) {
                return o.invoice !== found.invoice;
              }));
              draw(all);
              msg('Receipt #' + found.invoice + ' found', 'ok');
            } else if (tries > 20) {
              msg('Receipt not found — shop computer must be online', 'err');
            }
          };
          var fetchIt = function () {
            if (live.transport.getReceipt)
              live.transport.getReceipt(Number(q)).then(function (row) {
                if (row) done(row); else if (tries > 20) done(null);
              }).catch(function () { if (tries > 20) done(null); });
            else if (tries > 20) done(null);
          };
          if (live.refreshCommands) {
            live.refreshCommands().then(function () {
              var r = live.commandResult(cmd.commandKey);
              if (r && r.status === 'applied') fetchIt();
              else if (r && r.status === 'rejected') { clearInterval(iv); msg('Receipt not found', 'err'); }
              else if (tries > 20) fetchIt();
            });
          } else fetchIt();
        }, 3000);
      };
      document.getElementById('admReceiptSearch').oninput = function () {
        var q = val('admReceiptSearch').toLowerCase();
        draw(all.filter(function (o) {
          return JSON.stringify(o).toLowerCase().indexOf(q) > -1;
        }));
      };
      var receiptSource = (live.adapter && live.adapter.getReceipts)
        ? live.adapter.getReceipts({})
        : (live.transport.listReceipts ? live.transport.listReceipts(100) : null);
      if (receiptSource && receiptSource.then) {
        receiptSource.then(function (rows) {
          if (Array.isArray(rows) && rows.length) {
            /* Published receipt rows carry no print status; keep the
               phone history row's status / no-print final stamp /
               idempotency key so the banner never claims Printed
               for a saved-no-print (or print-failed) receipt. */
            var histByInvoice = {};
            all.forEach(function (o) {
              if (o.invoice) histByInvoice[o.invoice] = o;
            });
            rows.forEach(function (o) {
              var h = o.invoice && histByInvoice[o.invoice];
              if (h) {
                if (h.status) o.status = h.status;
                if (h.noPrintFinal) o.noPrintFinal = true;
                if (h.idempotencyKey) o.idempotencyKey = h.idempotencyKey;
              }
            });
            var seen = {};
            all = rows.concat(all).filter(function (o) {
              var k = o.invoice || o.idempotencyKey;
              if (seen[k]) return false;
              seen[k] = true;
              return true;
            });
            draw(all);
          }
        }).catch(function () {});
      }
    },
    'hold': function (el) {
      var items = ui.cartItems();
      el.insertAdjacentHTML('beforeend',
        '<p class="muted">' + t('orders') + ': ' + items.reduce(function (a, i) { return a + i.qty; }, 0) +
        ' · ' + money(ui.cartTotal()) + '</p>' +
        '<div class="admBtns one"><button class="admBtn primary" id="admHoldNow" ' +
        (items.length ? '' : 'disabled') + '>' + t('holdNow') + '</button></div><div id="admHoldList"></div>');
      function draw() {
        var holds = local().holds;
        document.getElementById('admHoldList').innerHTML = holds.length ? holds.map(function (h, i) {
          return '<div class="admRow"><div class="admGrow"><b>' + esc(h.name) + ' · ' + money(h.total) +
            '</b><small>' + esc(new Date(h.ts).toLocaleString()) + ' · ' + h.items.length + ' items</small></div>' +
            '<button class="admBtn small" data-restore="' + i + '">' + t('restore') + '</button>' +
            '<button class="admBtn small danger" data-delhold="' + i + '">' + t('del') + '</button></div>';
        }).join('') : '<p class="muted">' + t('noData') + '</p>';
      }
      draw();
      if (live.transport.listHoldBills) {
        live.transport.listHoldBills().then(function (rows) {
          if (!Array.isArray(rows) || !rows.length) return;
          var state2 = local();
          rows.forEach(function (h) {
            if (h && h.id && !state2.holds.some(function (x) { return x.id === h.id; })) {
              state2.holds.push(h);
            }
          });
          saveLocal(state2);
          draw();
        }).catch(function () {});
      }
      document.getElementById('admHoldNow').onclick = function () {
        var state = local();
        var hold = { name: 'Hold ' + new Date().toLocaleTimeString(), ts: Date.now(),
          cart: Object.assign({}, ui.getCart()), items: ui.cartItems(), total: ui.cartTotal() };
        hold.id = 'hold-' + Date.now();
        hold.status = 'held';
        state.holds.unshift(hold);
        saveLocal(state);
        if (live.transport.upsertHoldBill) {
          live.transport.upsertHoldBill(hold).catch(function () {});
        } else if (isAdmin()) send('hold.upsert', hold);
        ui.setCart({});
        draw();
        msg(t('localOnly'), 'ok');
      };
      document.getElementById('admHoldList').onclick = function (e) {
        var state = local();
        var r = e.target.closest('[data-restore]');
        var d = e.target.closest('[data-delhold]');
        if (r) {
          var hold = state.holds[Number(r.dataset.restore)];
          state.holds.splice(Number(r.dataset.restore), 1);
          saveLocal(state);
          ui.setCart(hold.cart);
          if (live.transport.deleteHoldBill && hold.id) {
            live.transport.deleteHoldBill(hold.id).catch(function () {});
          } else if (isAdmin()) send('hold.delete', { name: hold.name });
          ui.goSale();
        }
        if (d) {
          var gone = state.holds.splice(Number(d.dataset.delhold), 1)[0];
          saveLocal(state);
          if (live.transport.deleteHoldBill && gone && gone.id) {
            live.transport.deleteHoldBill(gone.id).catch(function () {});
          } else if (isAdmin()) send('hold.delete', { name: gone && gone.name });
          draw();
        }
      };
    },
    'today-count': function (el) {
      var orders = live.history().filter(function (o) {
        return o.type !== 'credit-note' &&
          (o.date || new Date(o.ts).toISOString().slice(0, 10)) === today();
      });
      el.insertAdjacentHTML('beforeend',
        '<div class="admBig" id="admTodayCount">' + orders.length + '</div>' +
        '<p class="admCenter">' + t('orders') + ' · ' + today() + '</p>' +
        '<p class="admCenter" id="admTodayNote">' + t('phoneOnly') + '</p>');
      /* Live Analysis lives inside Admin Today Sales only
         (Mohammed 2026-12-14): no separate drawer sector, and a
         cashier's Today Sales stays count-only, never amounts. */
      if (isAdmin()) RENDER.mountLiveAnalysis(el);
      if (live.transport.getTodayCount) {
        live.transport.getTodayCount().then(function (r) {
          var count = r && (r.count != null ? r.count : r.orders);
          if (count != null && (!r.date || r.date === today())) {
            document.getElementById('admTodayCount').textContent = count;
            document.getElementById('admTodayNote').textContent = 'Shop computer';
          }
        }).catch(function () {});
      }
    },
    mountLiveAnalysis: function (el) {
      /* Live Sales Analysis (Mohammed 2026-12-14, approved thin-bar
         sample): inside Admin Today Sales only (no drawer sector),
         Daily/Monthly/Yearly live chart from
         the shop computer reports blob + history, editable targets
         synced to the computer (catalog settings win after sync). */
      var A = window.CNGAnalysis;
      var host = document.createElement('div');
      el.appendChild(host);
      if (!A) { host.innerHTML = '<p class="muted">' + t('noData') + '</p>'; return; }
      var businessDay = null;
      function riyadhToday() {
        try {
          return new Date().toLocaleDateString('en-CA',
            { timeZone: 'Asia/Riyadh' });
        } catch (e) { return today(); }
      }
      function targetsNow() {
        var cat = live.client.cachedCatalog();
        var cs = (cat && cat.settings) || {};
        var ls = local().settings || {};
        /* Computer-synced target wins; phone-local is the fallback
           before the computer republishes the catalog. */
        return A.targetsFromSettings({
          analysisSalesTarget: cs.analysisSalesTarget != null
            ? cs.analysisSalesTarget : ls.analysisSalesTarget,
          analysisTxnTarget: cs.analysisTxnTarget != null
            ? cs.analysisTxnTarget : ls.analysisTxnTarget });
      }
      A.mount(host, {
        compact: true,
        refreshMs: 15000,
        today: function () { return businessDay || riyadhToday(); },
        lang: function () { return ui.getLang(); },
        getData: function () {
          var src = (live.transport && live.transport.getReports)
            ? live.transport.getReports() : Promise.resolve(null);
          return Promise.resolve(src).then(function (r) {
            if (r && r.businessDay) businessDay = r.businessDay;
            return { series: A.fromReports(r, paidOrders(),
                           (r && r.businessDay) || riyadhToday()),
                     targets: targetsNow() };
          }).catch(function () {
            return { series: A.fromSales(paidOrders(), riyadhToday()),
                     targets: targetsNow() };
          });
        },
        onSaveTargets: function (targets) {
          var state = local();
          state.settings = Object.assign({}, state.settings || {}, {
            analysisSalesTarget: targets.sales,
            analysisTxnTarget: targets.txns });
          saveLocal(state);
          addAudit('settings.update',
            { analysisSalesTarget: targets.sales,
              analysisTxnTarget: targets.txns });
          send('settings.update',
            { analysisSalesTarget: targets.sales,
              analysisTxnTarget: targets.txns });
        },
        onSaved: function () {
          msg(ui.getLang() === 'ar' ? 'تم حفظ الهدف' : 'Target saved', 'ok');
        }
      });
    },
    'daily-report': reportPage('daily'),
    'monthly-report': reportPage('monthly'),
    'yearly-report': reportPage('yearly'),
    'more-reports': function (el) {
      var orders = paidOrders();
      function itemRows() {
        var g = {};
        orders.forEach(function (o) { (o.items || []).forEach(function (i) {
          var r = g[i.name] || (g[i.name] = { label: i.name, itemRow: true, price: i.price || 0, orders: 0, cash: 0, card: 0, delivery: 0, vat: 0, total: 0 });
          var sign = o.type === 'credit-note' ? -1 : 1;
          r.orders += sign * Math.abs(i.qty || 0);
          r.total = Q.round2(r.total + sign * Math.abs((i.price || 0) * (i.qty || 0)));
          if (i.price) r.price = i.price;
        }); });
        return Object.keys(g).sort().map(function (k) { return g[k]; });
      }
      function groupBy(fn) {
        var groups = {};
        orders.forEach(function (o) { var k = fn(o); (groups[k] = groups[k] || []).push(o); });
        return Object.keys(groups).sort().map(function (k) {
          return Object.assign({ label: k }, summarize(groups[k]));
        });
      }
      el.insertAdjacentHTML('beforeend',
        field(t('search'), 'admMoreSearch', '', 'search',
          'placeholder="Item / cashier / payment"') +
        '<p class="muted" id="admMoreNote">' + t('phoneOnly') + '</p><div id="admMoreBody">' +
        '<h2>Item</h2>' + reportList(itemRows(), 'Item') +
        '<h2 style="margin-top:16px">Cashier</h2>' + reportList(groupBy(function (o) { return o.cashier || '-'; }), 'Cashier') +
        '<h2 style="margin-top:16px">Payment</h2>' + reportList(groupBy(function (o) { return o.payment || '-'; }), 'Payment') +
        '<h2 style="margin-top:16px">Tax / Profit</h2>' + reportList([Object.assign({ label: 'VAT' }, summarize(orders))], 'Tax / Profit') +
        '</div>' +
        '<h2 style="margin-top:16px">VAT Period (ZATCA)</h2><div id="admVatBody">' +
        vatPeriodHtml(phoneVatPeriod(), t('phoneOnly')) + '</div>' +
        '<h2 style="margin-top:16px">Audit Log</h2><div id="admAuditBody">' +
        auditHtml(null) + '</div>' +
        '<div id="admBackupReminder">' + backupReminderHtml(null) + '</div>' +
        '<div class="admBtns one"><button class="admBtn primary" id="admMoreSave">' + t('saveDownload') + '</button></div>' +
        '<p class="muted">Locked: reports and order history are never deleted. ' +
        'Corrections are made with a credit note, not by resetting reports.</p>');
      document.getElementById('admMoreSearch').oninput = function () {
        var q = this.value.trim().toLowerCase();
        document.querySelectorAll('#admMoreBody .admRow').forEach(function (r) {
          r.style.display = !q ||
            r.textContent.toLowerCase().indexOf(q) > -1 ? '' : 'none';
        });
      };
      var moreClosing = closingOfOrders(orders);
      document.getElementById('admMoreSave').onclick = function () {
        saveReportPdf('More Reports',
          [{ title: 'More Reports', closing: moreClosing }]);
      };
      if (live.transport.getReports) {
        live.transport.getReports().then(function (r) {
          if (!r) return;
          var vatBox = document.getElementById('admVatBody');
          if (vatBox && r.vatPeriod) {
            vatBox.innerHTML = vatPeriodHtml(r.vatPeriod, 'Shop computer');
          }
          var auditBox = document.getElementById('admAuditBody');
          if (auditBox && (r.audit || r.auditRecent)) {
            auditBox.innerHTML = auditHtml(r.audit || r.auditRecent);
          }
          var backupBox = document.getElementById('admBackupReminder');
          if (backupBox && r.backup) {
            backupBox.innerHTML = backupReminderHtml(
              r.backup.lastBackupAt || r.backup.posAutoBackupAt || null);
          }
          var m = r.more;
          if (!m || !m.cashier) return;
          var archItemRows = archItems(r.archive, '', '').map(function (i) {
            return { label: i.name, itemRow: true, price: i.price,
                     orders: i.qty, cash: 0, card: 0, delivery: 0, vat: 0,
                     total: i.total };
          });
          function mergeItemRows(rows) {
            var g = {};
            (rows || []).concat(archItemRows).forEach(function (x) {
              var o = g[x.label] || (g[x.label] = { label: x.label,
                itemRow: true, price: x.price || 0, orders: 0, cash: 0,
                card: 0, delivery: 0, vat: 0, total: 0 });
              o.orders += x.orders || 0;
              o.total = Q.round2(o.total + (x.total || 0));
              if (x.price) o.price = x.price;
            });
            return Object.keys(g).map(function (k) { return g[k]; })
              .sort(function (a, b) { return b.total - a.total; });
          }
          document.getElementById('admMoreNote').textContent = 'Shop computer';
          moreClosing = mergeClosing(closingOfOrders(orders),
            archClosing(r.archive, '', ''));
          document.getElementById('admMoreBody').innerHTML =
            '<h2>Item</h2>' + reportList(mergeItemRows((m.item && m.item.rows) || itemRows()), 'Item') +
            '<h2 style="margin-top:16px">Cashier</h2>' + reportList(m.cashier.rows || [], 'Cashier') +
            '<h2 style="margin-top:16px">Payment</h2>' + reportList((m.payment && m.payment.rows) || [], 'Payment') +
            '<h2 style="margin-top:16px">Tax / Profit</h2>' + reportList((m.vat && m.vat.rows) || [], 'Tax / Profit');
        }).catch(function () {});
      }
    },
    'stock-report': function (el) {
      /* Stock Receive — same-to-same as existing admin stock system
         (cup-and-go-menu-clone/admin): daily entries by date over
         stockItemHeaders, Monthly Stock Sheet, big A4-landscape PDF
         in admin design. ALL cashiers view + add/save stock; it
         syncs through stock.add to the shop computer (master) and
         back in the catalog to the Admin stock report. +New item,
         Save PDF, Share, WhatsApp: Admin only. */
      var SR = window.CNGStockReceive;
      var admin = isAdmin();
      function stockState() {
        var cat = live.client.cachedCatalog();
        var fromCat = SR.unpack(cat && cat.stock && cat.stock.receive);
        var cached = local().legacyStock;
        if (cached && cached.records) {
          var merged = Object.assign({}, cached.records, fromCat.records);
          var unionH = fromCat.headers.slice();
          (cached.headers || []).forEach(function (h) {
            h = String(h || '').trim();
            if (h && unionH.indexOf(h) < 0) unionH.push(h);
          });
          fromCat = { headers: unionH,
            records: merged, threshold: fromCat.threshold };
        }
        var st = local();
        var pend = st.stockReceive || null;
        if (pend && pend.pendingDates &&
            Object.keys(pend.pendingDates).length) {
          /* No catalog yet (first sync pending): local state is the
             only copy. With a catalog, master wins except pending
             dates edited on this phone. */
          var records = Object.assign({},
            (cat && cat.stock && cat.stock.receive)
              ? fromCat.records : (pend.records || {}));
          Object.keys(pend.pendingDates).forEach(function (d) {
            if (pend.records && pend.records[d]) records[d] = pend.records[d];
            else delete records[d];
          });
          var pendH = (pend.headers || []).slice();
          fromCat.headers.forEach(function (h) {
            if (pendH.indexOf(h) < 0) pendH.push(h);
          });
          return { headers: pendH.length ? pendH : fromCat.headers,
            records: records, threshold: fromCat.threshold };
        }
        return fromCat;
      }
      function saveLocalStock(state, pendingDate) {
        var st = local();
        var pend = st.stockReceive || { pendingDates: {} };
        pend.headers = state.headers; pend.records = state.records;
        pend.threshold = state.threshold;
        pend.pendingDates = pend.pendingDates || {};
        if (pendingDate) pend.pendingDates[pendingDate] = 1;
        st.stockReceive = pend; saveLocal(st);
      }
      function shopName() {
        var cat = live.client.cachedCatalog();
        var s = (cat && cat.settings) || local().settings || {};
        return s.name || s.receiptName || 'CUP AND GO';
      }
      function todayLocal() {
        var n = new Date();
        return n.getFullYear() + '-' + String(n.getMonth() + 1).padStart(2, '0') +
          '-' + String(n.getDate()).padStart(2, '0');
      }
      var ar = ui.getLang() === 'ar';
      /* v1.0.60: Admin = Monthly Stock Sheet view/PDF only, NO
         item entry rows. Cashier keeps Stock Receive entry. */
      el.insertAdjacentHTML('beforeend', admin ?
        '<div class="admBtns one"><button class="admBtn primary" ' +
        'id="admStockSheet">' + (ar ? 'الجدول الشهري' : 'Monthly Stock Sheet') +
        '</button></div>' :
        '<div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:7px;">' +
        '<input type="date" id="admStockDate" value="' + todayLocal() +
        '" style="flex:1;min-width:130px;">' +
        '<input type="text" id="admStockSearch" placeholder="' +
        (ar ? 'بحث' : 'Search') + '" style="flex:1;min-width:100px;">' +
        '' +
        '<button class="admBtn primary" id="admStockSheet" ' +
        'style="min-height:40px;padding:0 13px;">' +
        (ar ? 'الجدول الشهري' : 'Sheet') + '</button></div>' +
        '<div id="admStockRows"></div>' +
        '<div id="admStockSummary" style="margin-top:6px;padding:7px 9px;' +
        'background:#fdf3f5;border:1px solid #f0dde2;border-radius:12px;' +
        'font-size:13px;"></div>' +
        '<div class="admBtns one"><button class="admBtn primary" ' +
            'id="admStockSave">' + (ar ? 'حفظ' : 'Save') + '</button></div>' +
        ('<p class="muted">' +
          (ar ? 'إضافة المخزون تتزامن مع تقرير مخزون المدير. تنزيل PDF للمدير فقط.'
              : 'Added stock syncs to the Admin stock report. PDF download is Admin only.') +
          '</p>'));
      function draw() {
        var state = stockState();
        var date = val('admStockDate') || todayLocal();
        var dayData = state.records[date] || {};
        var q = (val('admStockSearch') || '').toLowerCase();
        var threshold = state.threshold || 5;
        var totalItems = 0, lowCount = 0;
        document.getElementById('admStockRows').innerHTML =
          state.headers.filter(function (item) {
            return item.toLowerCase().indexOf(q) > -1;
          }).map(function (item) {
            var idx = state.headers.indexOf(item);
            var v = dayData[item] !== undefined ? dayData[item] : '';
            if (v !== '' && parseInt(v, 10) > 0) totalItems++;
            var low = v !== '' && parseInt(v, 10) <= threshold &&
              parseInt(v, 10) > 0;
            if (low) lowCount++;
            return '<div style="display:flex;justify-content:space-between;' +
              'align-items:center;margin-bottom:5px;padding:5px 9px;' +
              'border-radius:12px;background:#fff;' +
              (low ? 'border:2px solid #c0392b;background:#fdecea;'
                   : 'border:1px solid #f0dde2;') + '">' +
              '<span style="font-size:14px;font-weight:700;flex:1;">' +
              esc(item) + (low ? ' ⚠' : '') + '</span>' +
              '<input type="number" data-stock-input="1" data-stock-index="' +
              idx + '" value="' + (v !== '' ? esc(v) : '') +
              '" placeholder="0" min="0" step="1" inputmode="numeric" ' +
              '' +
              'style="width:82px;padding:8px;text-align:center;font-weight:900;' +
              'color:#7a1226;"></div>';
          }).join('');
        document.getElementById('admStockSummary').innerHTML =
          'Items: <b>' + totalItems + '</b>' +
          '<span style="margin-left:15px;">Low: <b style="color:#c0392b;">' +
          lowCount + '</b></span>';
      }
      if (!admin) draw();
      legacyReports().then(function (legacy) {
        if (!legacy || !legacy.stockRecords) return;
        var st = local();
        st.legacyStock = { headers: SR.headersOf(legacy.stockItemHeaders),
          records: SR.recordsOf(legacy.stockRecords) };
        saveLocal(st); if (!admin) draw();
      });
      var _d = document.getElementById('admStockDate');
      if (_d) _d.onchange = draw;
      var _s = document.getElementById('admStockSearch');
      if (_s) _s.oninput = draw;
      var _save = document.getElementById('admStockSave');
      if (_save) _save.onclick = function () {
        var date = val('admStockDate');
        if (!date) { msg(ar ? 'اختر التاريخ أولاً' : 'Select Date first!', 'err'); return; }
        var state = stockState();
        var nextDay = Object.assign({}, state.records[date] || {});
        var errors = [];
        el.querySelectorAll('[data-stock-input="1"]').forEach(function (inp) {
          var item = state.headers[Number(inp.dataset.stockIndex)];
          if (!item) return;
          var raw = inp.value.trim();
          if (raw !== '' && !/^\d+$/.test(raw)) { errors.push(item); return; }
          if (raw !== '' && Number(raw) > 0) nextDay[item] = Number(raw);
          else delete nextDay[item];
        });
        if (errors.length) {
          msg('Invalid: ' + errors.join(', '), 'err'); return;
        }
        var hasAny = Object.values(nextDay).some(function (v) {
          return Number(v) > 0;
        });
        if (hasAny) state.records[date] = nextDay;
        else delete state.records[date];
        saveLocalStock(state, date);
        addAudit('stock.receive', { date: date });
        send('stock.add', { kind: 'stock-receive', date: date,
          entries: hasAny ? nextDay : {} });
        msg((ar ? 'حُفظ لتاريخ ' : 'Saved for ') + date +
          (ar ? '. يمكنك تعديل هذا التاريخ في أي وقت.'
              : '. You can edit this date anytime.'), 'ok');
        draw();
      };
      if (false) document.getElementById('admStockNew').onclick = function () {
        openSub(ar ? 'إضافة صنف مخزون' : 'Add Stock Item', '', function (el2) {
          var state = stockState();
          el2.insertAdjacentHTML('beforeend',
            field(ar ? 'اسم الصنف' : 'Item Name', 'admStockNewName', '',
              'text', 'placeholder="Item Name"') +
            '<div class="admBtns one"><button class="admBtn primary" ' +
            'id="admStockNewAdd">' + (ar ? 'إضافة صنف' : 'Add Item') +
            '</button></div><div id="admStockHeaderList" ' +
            'style="margin-top:14px;"></div>');
          function drawHeaders() {
            var st2 = stockState();
            document.getElementById('admStockHeaderList').innerHTML =
              st2.headers.map(function (h, i) {
                return '<div class="admRow"><div class="admGrow"><b>' +
                  esc(h) + '</b></div>' +
                  '<button class="admBtn small danger" data-stock-del="' + i +
                  '">' + t('del') + '</button></div>';
              }).join('');
            el2.querySelectorAll('[data-stock-del]').forEach(function (b) {
              b.onclick = function () {
                var st3 = stockState();
                var removed = st3.headers.splice(Number(b.dataset.stockDel), 1)[0];
                saveLocalStock(st3, null);
                send('stock.add', { kind: 'stock-header-delete',
                  name: removed });
                drawHeaders();
              };
            });
          }
          drawHeaders();
          document.getElementById('admStockNewAdd').onclick = function () {
            var name = val('admStockNewName').trim();
            var st4 = stockState();
            if (name && st4.headers.indexOf(name) < 0) {
              st4.headers.push(name);
              saveLocalStock(st4, null);
              send('stock.add', { kind: 'stock-header-add', name: name });
              msg(ar ? 'أُضيف الصنف' : 'Item Added!', 'ok');
              drawHeaders();
            }
          };
        });
      };
      document.getElementById('admStockSheet').onclick = function () {
        openSub(ar ? 'جدول المخزون الشهري' : 'Monthly Stock Sheet', '',
          function (el2) {
            var now = new Date();
            var month = now.getFullYear() + '-' +
              String(now.getMonth() + 1).padStart(2, '0');
            el2.insertAdjacentHTML('beforeend',
              '<input type="month" id="admStockMonth" value="' + month +
              '" style="width:100%;margin-bottom:10px;">' +
              '<div style="margin:-2px 0 10px;padding:8px 10px;border:1px ' +
              'solid rgba(229,193,88,.5);border-radius:10px;color:#7a5a00;' +
              'background:rgba(229,193,88,.12);font-size:12px;">' +
              'Lifetime archive: choose any month to view all saved ' +
              'stock entries for that month.</div>' +
              '<div style="overflow-x:auto;background:#fff;border-radius:10px;' +
              'padding:6px;" id="admStockSheetBody"></div>' +
              (admin
                ? '<div class="admBtns">' +
                  '<button class="admBtn primary" id="admStockPdf">PDF</button>' +
                  '<button class="admBtn" id="admStockShare">' +
                  t('share') + '</button>' +
                  '<button class="admBtn" id="admStockWhatsApp">WhatsApp</button>' +
                  '<button class="admBtn" id="admStockCopy">Copy</button>' +
                  '</div><p class="muted">' +
                  (ar ? 'نهاية الشهر: اضغط مشاركة وأرسل PDF إلى المالك.'
                      : 'Month-end: tap Share and send the PDF to the owner.') +
                  '</p>'
                : '<p class="muted">' +
                  (ar ? 'تنزيل PDF للمدير فقط.'
                      : 'PDF download is Admin only.') + '</p>'));
            function drawSheet() {
              var state = stockState();
              document.getElementById('admStockSheetBody').innerHTML =
                SR.sheetHTML(state.headers, state.records,
                  val('admStockMonth') || month, shopName());
            }
            drawSheet();
            document.getElementById('admStockMonth').onchange = drawSheet;
            if (!admin) return;
            function savePdf(share) {
              try {
                var state = stockState();
                var mVal = val('admStockMonth') || month;
                var bytes = SR.monthlyPdfBytes(state.headers, state.records,
                  mVal, shopName());
                var name = 'Monthly_Stock_' + mVal + '.pdf';
                live.savePdfFile(name, bytes, !!share);
                addAudit('stock.pdf', { month: mVal, share: !!share });
                msg(t('savedPdf') + ': ' + name, 'ok');
              } catch (e) { msg(t('sendFailed'), 'err'); }
            }
            document.getElementById('admStockPdf').onclick = function () {
              savePdf(false);
            };
            document.getElementById('admStockShare').onclick = function () {
              savePdf(true);
            };
            document.getElementById('admStockCopy').onclick = function () {
              var state = stockState();
              copyText(SR.whatsappText(state.headers, state.records,
                val('admStockMonth') || month, shopName()),
                'Stock report copied!');
            };
            document.getElementById('admStockWhatsApp').onclick = function () {
              var state = stockState();
              var text = SR.whatsappText(state.headers, state.records,
                val('admStockMonth') || month, shopName());
              window.open('https://wa.me/?text=' +
                encodeURIComponent(text), '_blank');
            };
          });
      };
    },
    'owner-report': function (el) {
      /* Owner Report — exact website-admin design (modal-owner):
         Sale Today / ATM, Expenses Water/Lemon/Nana, Extra & Cup
         Sales More Today/Cup Plastic/Cup Small/Cup Big, Total
         Expenses, Total Cash, Save Daily / PDF / Monthly. Separate
         cashier sector: ALL cashiers enter + save daily; it syncs
         via stock.add kind:'owner-report' to the shop computer
         (master) and back in the catalog. Mobile Admin view + Save/Download PDF; cashier entry + PDF. Reports are never deleted. */
      var OR = window.CNGOwnerReport;
      var admin = isAdmin();
      function ownerRows() {
        var cat = live.client.cachedCatalog();
        var fromCat = OR.unpack(cat && cat.stock && cat.stock.ownerReports);
        var cached = local().legacyOwner;
        if (cached) fromCat = OR.mergeImport(fromCat, cached).rows;
        /* Union merge: catalog + Legacy Dec 1-13 + every local cashier
           row. A local day (e.g. Dec 14) must never hide old reports;
           local row wins only its own date. Nothing is deleted. */
        var rows = fromCat.slice();
        var pend = local().ownerReport || null;
        ((pend && pend.rows) || []).forEach(function (localRow) {
          if (localRow && localRow.date) rows = OR.upsert(rows, localRow);
        });
        return rows;
      }
      function saveLocalOwner(rows, pendingDate) {
        var st = local();
        var pend = st.ownerReport || { pendingDates: {} };
        pend.rows = rows;
        pend.pendingDates = pend.pendingDates || {};
        if (pendingDate) pend.pendingDates[pendingDate] = 1;
        st.ownerReport = pend; saveLocal(st);
      }
      function shopName() {
        var cat = live.client.cachedCatalog();
        var s = (cat && cat.settings) || local().settings || {};
        return s.name || s.receiptName || 'CUP AND GO';
      }
      el.insertAdjacentHTML('beforeend', OR.formHTML('admOwner', admin, { adminPdf: true }));
      function fieldEl(key) {
        return document.getElementById('admOwner-' + key);
      }
      var adminRow = null;
      var redrawMonth = null;
      function formValues() {
        if (admin) return adminRow || {};
        var v = {};
        OR.FIELDS.forEach(function (k) {
          v[k] = parseFloat(fieldEl(k).value) || 0;
        });
        return v;
      }
      function recalc() {
        var c = OR.calc(formValues());
        if (admin) {
          document.getElementById('admOwner-sum-sale').textContent = OR.money(c.sale);
          document.getElementById('admOwner-sum-atm').textContent = OR.money(c.atm);
          document.getElementById('admOwner-sum-extra').textContent =
            OR.money(c.more + c.plastic + c.cupSmall + c.cupBig);
        }
        document.getElementById('admOwner-exp-total').textContent =
          OR.money(c.totalExp);
        document.getElementById('admOwner-total-cash').textContent =
          OR.money(c.totalCash);
        return c;
      }
      function loadDate(date) {
        var row = ownerRows().find(function (r) { return r.date === date; });
        adminRow = row || null;
        if (!admin) OR.FIELDS.forEach(function (k) {
          fieldEl(k).value = row && row[k] != null ? row[k] : '';
        });
        document.getElementById('admOwner-note').textContent = row
          ? 'Saved report loaded: ' + date
          : 'No saved report for ' + date + (admin
            ? '. Cashiers enter the daily report.'
            : '. Enter figures and tap Save Daily.');
        var listEl = document.getElementById('admOwner-daily-list');
        if (listEl) {
          listEl.innerHTML = OR.dailyListHTML(ownerRows(), date);
          listEl.querySelectorAll('[data-owner-list-day]').forEach(function (b) {
            b.onclick = function () {
              dateEl.value = b.dataset.ownerListDay;
              loadDate(dateEl.value);
            };
          });
        }
        recalc();
      }
      var dateEl = document.getElementById('admOwner-date');
      dateEl.value = OR.todayRiyadh();
      loadDate(dateEl.value);
      legacyReports().then(function (legacy) {
        if (!legacy || !legacy.ownerReportsByDate) return;
        var st = local(); st.legacyOwner = legacy.ownerReportsByDate;
        saveLocal(st); loadDate(dateEl.value);
        if (redrawMonth && document.getElementById('admOwnerMonthBody')) redrawMonth();
      });
      dateEl.onchange = function () { loadDate(dateEl.value); };
      if (!admin) OR.FIELDS.forEach(function (k) { fieldEl(k).oninput = recalc; });
      if (!admin) document.getElementById('admOwnerSave').onclick = function () {
        var date = dateEl.value || OR.todayRiyadh();
        if (!OR.validDate(date)) { msg('Select Date first!', 'err'); return; }
        var old = ownerRows().find(function (r) { return r.date === date; });
        var now = Date.now();
        var user = ui.getUser() || {};
        var row = OR.normalize(Object.assign({}, formValues(), {
          date: date, createdAt: (old && old.createdAt) || now,
          updatedAt: now, timestamp: now, savedBy: user.name || '' }));
        saveLocalOwner(OR.upsert(ownerRows(), row), date);
        addAudit('owner-report.save', { date: date });
        send('stock.add', { kind: 'owner-report', date: date, report: row });
        document.getElementById('admOwner-note').textContent =
          'Saved report: ' + date;
        msg('Daily report saved: ' + date, 'ok');
      };
      function dailyRow() {
        return OR.normalize(Object.assign({}, formValues(),
          { date: dateEl.value || OR.todayRiyadh() }));
      }
      if (document.getElementById('admOwnerCopy')) document.getElementById('admOwnerCopy').onclick = function () {
        copyText(OR.dailyText(dailyRow()), 'Report copied!');
      };
      if (document.getElementById('admOwnerWhatsApp')) document.getElementById('admOwnerWhatsApp').onclick = function () {
        var text = OR.dailyText(dailyRow()); /* exact screenshot format + emoji */
        window.open('https://wa.me/?text=' + encodeURIComponent(text),
          '_blank');
      };
      if (document.getElementById('admOwnerPdf')) document.getElementById('admOwnerPdf').onclick = function () {
        try {
          var date = dateEl.value || OR.todayRiyadh();
          var row = OR.normalize(Object.assign({}, formValues(),
            { date: date }));
          var bytes = OR.pdfBytes([row], date, false, shopName());
          var name = 'Owner-Daily-' + date + '.pdf';
          live.savePdfFile(name, bytes, false);
          addAudit('owner-report.pdf', { date: date });
          msg(t('savedPdf') + ': ' + name, 'ok');
        } catch (e) { msg(t('sendFailed'), 'err'); }
      };
      document.getElementById('admOwnerMonthly').onclick = function () {
        openSub('Monthly Owner Report', '', function (el2) {
          var month = OR.todayRiyadh().slice(0, 7);
          el2.insertAdjacentHTML('beforeend',
            '<input type="month" id="admOwnerMonth" value="' + month +
            '" style="width:100%;margin-bottom:10px;">' +
            '<div id="admOwnerMonthStatus" role="status" ' +
            'style="font-size:12px;margin-bottom:10px;"></div>' +
            '<div id="admOwnerMonthBody" style="background:#fff;' +
            'border-radius:12px;padding:8px;overflow-x:auto;"></div>' +
            ('<div class="admBtns">' +
            '<button class="admBtn primary" id="admOwnerMonthPdf">PDF</button>' +
            '<button class="admBtn" id="admOwnerMonthShare">' +
            t('share') + '</button>' +
            '<button class="admBtn" id="admOwnerMonthWhatsApp">WhatsApp</button>' +
            '<button class="admBtn" id="admOwnerMonthCopy">Copy</button>' +
            '</div><p class="muted">Month-end: tap Share and send the ' +
            'PDF to the owner. Print is on the shop computer ' +
            '(Admin &gt; Owner Report).</p>'));
          function drawMonth() {
            var mVal = val('admOwnerMonth') || month;
            var rows = OR.monthRows(ownerRows(), mVal);
            document.getElementById('admOwnerMonthStatus').textContent =
              rows.length
                ? 'Saved days: ' + rows.length + ' · ' + mVal +
                  '. Reports are never deleted.'
                : 'No saved reports for ' + mVal + '.';
            var body = document.getElementById('admOwnerMonthBody');
            body.innerHTML = OR.monthlyHTML(ownerRows(), mVal);
            body.querySelectorAll('[data-owner-day]').forEach(function (b) {
              b.onclick = function () {
                back();
                dateEl.value = b.dataset.ownerDay;
                loadDate(dateEl.value);
              };
            });
          }
          redrawMonth = drawMonth;
          drawMonth();
          legacyReports().then(function () {
            if (document.getElementById('admOwnerMonthBody')) drawMonth();
          });
          document.getElementById('admOwnerMonth').onchange = drawMonth;
          function saveMonthPdf(share) {
            try {
              var mVal = val('admOwnerMonth') || month;
              var rows = OR.monthRows(ownerRows(), mVal);
              if (!rows.length) { msg('No saved reports for ' + mVal, 'err'); return; }
              var bytes = OR.pdfBytes(rows, mVal, true, shopName());
              var name = 'Owner-Monthly-' + mVal + '.pdf';
              live.savePdfFile(name, bytes, !!share);
              addAudit('owner-report.pdf', { month: mVal, share: !!share });
              msg(t('savedPdf') + ': ' + name, 'ok');
            } catch (e) { msg(t('sendFailed'), 'err'); }
          }
          if (document.getElementById('admOwnerMonthPdf')) document.getElementById('admOwnerMonthPdf').onclick = function () {
            saveMonthPdf(false);
          };
          if (document.getElementById('admOwnerMonthShare')) document.getElementById('admOwnerMonthShare').onclick = function () {
            saveMonthPdf(true);
          };
          if (document.getElementById('admOwnerMonthCopy')) document.getElementById('admOwnerMonthCopy').onclick = function () {
            var mVal = val('admOwnerMonth') || month;
            copyText(OR.monthlyText(ownerRows(), mVal), 'Monthly report copied!');
          };
          if (document.getElementById('admOwnerMonthWhatsApp')) document.getElementById('admOwnerMonthWhatsApp').onclick = function () {
            var mVal = val('admOwnerMonth') || month;
            window.open('https://wa.me/?text=' +
              encodeURIComponent(OR.monthlyText(ownerRows(), mVal)), '_blank');
          };
        });
      };
    },
    'close-day': function (el) {
      var orders = paidOrders().filter(function (o) {
        return (o.date || new Date(o.ts).toISOString().slice(0, 10)) === today();
      });
      var shop = orders.filter(function (o) { return o.payment !== 'Delivery'; });
      var del = orders.filter(function (o) { return o.payment === 'Delivery'; });
      el.insertAdjacentHTML('beforeend',
        '<p class="muted">' + t('phoneOnly') + '</p>' +
        reportList([Object.assign({ label: 'Shop', closing: closingOfOrders(shop) }, summarize(shop)),
                     Object.assign({ label: 'Delivery', closing: closingOfOrders(del) }, summarize(del)),
                     Object.assign({ label: 'Grand', closing: closingOfOrders(orders) }, summarize(orders))], 'Close Day') +
        '<div class="admBtns one"><button class="admBtn primary" id="admCloseDay">Close Day</button></div>' +
        '<p class="muted">' + t('confirmPin') + ' · ' + t('awaitingPc') + '</p>');
      document.getElementById('admCloseDay').onclick = function () {
        destructive('Close Day', function () {
          send('close-day', { date: today() }, { pinConfirmed: true });
        });
      };
    },
    'products': function (el) {
      el.insertAdjacentHTML('beforeend',
        field(t('search'), 'admProdSearch', '', 'search') +
        '<div class="admBtns"><button class="admBtn primary" id="admProdAdd">+ ' + t('add') + '</button>' +
        '<button class="admBtn" id="admCatAdd">+ ' + t('category') + '</button></div>' +
        '<div id="admProdList"></div>');
      function draw(list) {
        document.getElementById('admProdList').innerHTML = list.map(function (p) {
          return '<div class="admRow"><img src="' + p.img + '" alt=""><div class="admGrow"><b>' + esc(p.name) +
            '</b><small>' + esc(p.cat) + ' · ' + money(p.price) + '</small></div>' +
            '<button class="admBtn small" data-editprod="' + p.id + '">' + t('edit') + '</button></div>';
        }).join('') || '<p class="muted">' + t('noData') + '</p>';
      }
      draw(ui.products);
      document.getElementById('admProdSearch').oninput = function () {
        var q = val('admProdSearch').toLowerCase();
        draw(ui.products.filter(function (p) {
          return (p.name + ' ' + p.cat).toLowerCase().indexOf(q) > -1;
        }));
      };
      function productForm(p) {
        var isNew = !p;
        p = p || { id: Math.max.apply(null, ui.products.map(function (x) { return Number(x.id) || 0; }).concat([0])) + 1,
          name: '', price: '', cat: 'Coffee', img: '' };
        var cats = Array.from(new Set(ui.products.map(function (x) { return x.cat; })));
        openSub(isNew ? t('add') : t('edit'), p.name, function (el2) {
          el2.insertAdjacentHTML('beforeend',
            field(t('name'), 'admPName', p.name) +
            field(t('price'), 'admPPrice', p.price, 'number', 'inputmode="decimal" step="0.25"') +
            '<label>' + t('category') + '</label><select id="admPCat">' +
            cats.map(function (c) {
              return '<option ' + (c === p.cat ? 'selected' : '') + '>' + esc(c) + '</option>';
            }).join('') + '</select>' +
            photoField(p.img) +
            '<div class="admBtns"><button class="admBtn primary" id="admPSave">' + t('save') + '</button>' +
            (isNew ? '<button class="admBtn" id="admPBack">' + t('back') + '</button>'
                   : '<button class="admBtn danger" id="admPDelete">' + t('del') + '</button>') + '</div>');
          bindPhoto();
          document.getElementById('admPSave').onclick = function () {
            var payload = { id: p.id, name: val('admPName'), price: num('admPPrice'),
              cat: val('admPCat') };
            if (!payload.name || !(payload.price > 0)) { msg(t('name') + ' / ' + t('price'), 'err'); return; }
            if (pendingPhoto) payload.img = pendingPhoto;
            var existing = ui.products.find(function (x) { return String(x.id) === String(p.id); });
            if (existing) Object.assign(existing, payload);
            else ui.products.push(Object.assign({ img: pendingPhoto || '' }, payload));
            ui.refreshSale();
            send('product.upsert', payload);
            back();
          };
          var backBtn = document.getElementById('admPBack');
          if (backBtn) backBtn.onclick = function () { back(); };
          var delBtn = document.getElementById('admPDelete');
          if (delBtn) delBtn.onclick = function () {
            destructive(t('del') + ': ' + p.name, function () {
              send('product.delete', { id: p.id }, { pinConfirmed: true });
            });
          };
        });
      }
      document.getElementById('admProdAdd').onclick = function () { productForm(null); };
      document.getElementById('admProdList').onclick = function (e) {
        var b = e.target.closest('[data-editprod]');
        if (!b) return;
        productForm(ui.products.find(function (p) { return String(p.id) === b.dataset.editprod; }));
      };
      document.getElementById('admCatAdd').onclick = function () {
        openSub(t('category'), '', function (el2) {
          el2.insertAdjacentHTML('beforeend',
            field(t('name'), 'admCatName', '') + photoField('') +
            '<div class="admBtns one"><button class="admBtn primary" id="admCatSave">' + t('save') + '</button></div>' +
            '<p class="muted">Category editor applies on the shop computer after sync.</p>');
          bindPhoto();
          document.getElementById('admCatSave').onclick = function () {
            var name = val('admCatName');
            if (!name) { msg(t('name'), 'err'); return; }
            if (pendingPhoto) ui.catImgs[name] = pendingPhoto;
            ui.refreshSale();
            send('category.upsert', { name: name, img: pendingPhoto || undefined });
            back();
          };
        });
      };
    },
    'customers': function (el) {
      el.insertAdjacentHTML('beforeend',
        '<div class="admBtns one"><button class="admBtn primary" id="admCustAdd">+ ' + t('add') + '</button></div>' +
        '<div id="admCustList"></div>');
      function draw() {
        var list = local().customers;
        document.getElementById('admCustList').innerHTML = list.length ? list.map(function (c, i) {
          return '<div class="admRow"><div class="admGrow"><b>' + esc(c.name) + '</b><small>' +
            esc(c.phone || '') + ' · ' + t('points') + ': ' + (c.points || 0) + '</small></div>' +
            '<button class="admBtn small" data-editcust="' + i + '">' + t('edit') + '</button></div>';
        }).join('') : '<p class="muted">' + t('noData') + '</p>';
      }
      draw();
      function form(c, idx) {
        c = c || { id: 'cust-' + Date.now(), name: '', phone: '', points: 0 };
        openSub(t('edit'), c.name, function (el2) {
          el2.insertAdjacentHTML('beforeend',
            field(t('name'), 'admCName', c.name) + field(t('phone'), 'admCPhone', c.phone, 'tel') +
            field(t('points'), 'admCPoints', c.points, 'number', 'inputmode="numeric"') +
            '<div class="admBtns"><button class="admBtn primary" id="admCSave">' + t('save') + '</button>' +
            '<button class="admBtn danger" id="admCDelete">' + t('del') + '</button></div>');
          document.getElementById('admCSave').onclick = function () {
            var payload = { id: c.id, name: val('admCName'), phone: val('admCPhone'), points: num('admCPoints') };
            if (!payload.name) { msg(t('name'), 'err'); return; }
            var state = local();
            if (idx == null) state.customers.unshift(payload);
            else state.customers[idx] = payload;
            saveLocal(state);
            send('customer.upsert', payload);
            back();
          };
          document.getElementById('admCDelete').onclick = function () {
            var state = local();
            if (idx != null) state.customers.splice(idx, 1);
            saveLocal(state);
            if (c && c.id) send('customer.delete', { id: c.id, name: c.name });
            back();
          };
        });
      }
      document.getElementById('admCustAdd').onclick = function () { form(null, null); };
      document.getElementById('admCustList').onclick = function (e) {
        var b = e.target.closest('[data-editcust]');
        if (b) form(local().customers[Number(b.dataset.editcust)], Number(b.dataset.editcust));
      };
    },
    'expenses': function (el) {
      el.insertAdjacentHTML('beforeend',
        field(t('vendor'), 'admExpName', '') +
        field(t('amount'), 'admExpAmount', '', 'number', 'inputmode="decimal"') +
        field(t('date'), 'admExpDate', today(), 'date') +
        '<div class="admBtns one"><button class="admBtn primary" id="admExpAdd">+ ' + t('add') + '</button></div>' +
        '<div id="admExpList"></div>');
      function draw() {
        var list = local().expenses;
        var total = list.reduce(function (a, x) { return a + (x.amount || 0); }, 0);
        document.getElementById('admExpList').innerHTML =
          '<p class="muted">' + t('total') + ': <b>' + money(total) + '</b></p>' +
          (list.length ? list.map(function (x) {
            return '<div class="admRow"><div class="admGrow"><b>' + esc(x.name) + '</b><small>' +
              esc(x.date) + '</small></div><b>' + money(x.amount) + '</b></div>';
          }).join('') : '<p class="muted">' + t('noData') + '</p>');
      }
      draw();
      document.getElementById('admExpAdd').onclick = function () {
        var payload = { name: val('admExpName'), amount: num('admExpAmount'),
          date: val('admExpDate') || today(), ts: Date.now() };
        if (!payload.name || !(payload.amount > 0)) { msg(t('vendor') + ' / ' + t('amount'), 'err'); return; }
        var state = local();
        state.expenses.unshift(payload);
        saveLocal(state);
        send('expense.add', payload);
        draw();
      };
    },
    'users': function (el) {
      var cat = live.client.cachedCatalog();
      var synced = (live.verifiers ? live.verifiers() : ((cat && cat.pinVerifiers) || [])).map(function (v) {
        return { name: v.name, role: v.role, active: v.active !== false, synced: true };
      });
      var merged = synced.concat(local().users.filter(function (u) {
        return !synced.some(function (s) { return s.name === u.name; });
      }));
      el.insertAdjacentHTML('beforeend',
        '<div class="admBtns"><button class="admBtn primary" id="admUserAdd">+ ' + t('add') + '</button>' +
        '<button class="admBtn" id="admAdminPin">Admin PIN</button></div><div id="admUserList"></div>' +
        '<p class="muted">PINs never travel as plain text — only a salted hash is sent to the shop computer.</p>');
      document.getElementById('admUserList').innerHTML = merged.length ? merged.map(function (u, i) {
        return '<div class="admRow"><div class="admGrow"><b>' + esc(u.name) + '</b><small>' +
          esc(u.role) + (u.active === false ? ' · off' : '') + (u.synced ? ' · computer' : '') +
          '</small></div><button class="admBtn small" data-edituser="' + i + '">' + t('edit') + '</button></div>';
      }).join('') : '<p class="muted">' + t('noData') + '</p>';
      function pinVerifier(pin, name, role) {
        /* Shared PBKDF2 verifier format (shared/auth.js); plain PIN
           never leaves the phone. Computer applier accepts pinVerifier only. */
        return window.CNGPosAuth.createPinVerifier({
          pin: pin, name: name, role: role || 'employee',
          staffId: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
          version: Date.now()
        });
      }
      function form(u) {
        u = u || { name: '', role: 'employee', active: true };
        openSub(t('edit'), u.name, function (el2) {
          el2.insertAdjacentHTML('beforeend',
            field(t('name'), 'admUName', u.name) +
            '<label>' + t('role') + '</label><select id="admURole">' +
            '<option value="employee" ' + (u.role === 'employee' ? 'selected' : '') + '>Employee</option>' +
            '<option value="admin" ' + (u.role === 'admin' ? 'selected' : '') + '>Admin</option></select>' +
            '<div class="admCheck"><span>' + t('active') + '</span><input type="checkbox" id="admUActive" ' +
            (u.active === false ? '' : 'checked') + '></div>' +
            field(t('newPin'), 'admUPin', '', 'password', 'inputmode="numeric" maxlength="4"') +
            '<div class="admBtns"><button class="admBtn primary" id="admUSave">' + t('save') + '</button>' +
            '<button class="admBtn danger" id="admUDelete">' + t('del') + '</button></div>');
          document.getElementById('admUSave').onclick = function () {
            var payload = { name: val('admUName'), role: val('admURole'),
              active: document.getElementById('admUActive').checked };
            if (!payload.name) { msg(t('name'), 'err'); return; }
            var pin = val('admUPin');
            function finish() {
              var state = local();
              var i = state.users.findIndex(function (x) { return x.name === payload.name; });
              if (i > -1) state.users[i] = payload; else state.users.unshift(payload);
              saveLocal(state);
              send('user.upsert', payload);
              back();
            }
            if (pin) {
              if (!/^\d{4}$/.test(pin)) { msg(t('newPin'), 'err'); return; }
              pinVerifier(pin, payload.name, payload.role).then(function (v) {
                payload.pinVerifier = v;
                finish();
              });
            } else finish();
          };
          document.getElementById('admUDelete').onclick = function () {
            destructive(t('del') + ': ' + u.name, function () {
              send('user.delete', { name: u.name }, { pinConfirmed: true });
              var state = local();
              state.users = state.users.filter(function (x) { return x.name !== u.name; });
              saveLocal(state);
            });
          };
        });
      }
      document.getElementById('admUserAdd').onclick = function () { form(null); };
      document.getElementById('admUserList').onclick = function (e) {
        var b = e.target.closest('[data-edituser]');
        if (b) form(merged[Number(b.dataset.edituser)]);
      };
      document.getElementById('admAdminPin').onclick = function () {
        openSub('Admin PIN', '', function (el2) {
          el2.insertAdjacentHTML('beforeend',
            field(t('newPin'), 'admNewAdminPin', '', 'password', 'inputmode="numeric" maxlength="4"') +
            '<div class="admBtns one"><button class="admBtn primary" id="admAdminPinSave">' + t('save') + '</button></div>');
          document.getElementById('admAdminPinSave').onclick = function () {
            var pin = val('admNewAdminPin');
            if (!/^\d{4}$/.test(pin)) { msg(t('newPin'), 'err'); return; }
            destructive('Admin PIN', function () {
              pinVerifier(pin, 'Admin', 'admin').then(function (v) {
                send('change-admin-pin', { pinVerifier: v }, { pinConfirmed: true });
              });
            });
          };
        });
      };
    },
    'settings': function (el) {
      var cat = live.client.cachedCatalog();
      var s = Object.assign({}, (cat && cat.settings) || {}, local().settings);
      /* Printer/drawer ticks are ONE setting with the shop computer:
         the synced computer value wins over any stale phone-local
         copy, so both places always agree after sync. */
      var cs = (cat && cat.settings) || {};
      if (cs.autoPrint !== undefined) s.autoPrint = cs.autoPrint;
      if (cs.drawerOnCash !== undefined) s.drawerOnCash = cs.drawerOnCash;
      var pairing = live.client.pairing();
      el.insertAdjacentHTML('beforeend',
        '<div style="border:2px solid #8c1730;border-radius:16px;padding:12px 14px;margin-bottom:14px;background:#fff8f0">' +
        '<h2 style="margin:2px 0 4px">ZATCA / VAT — فاتورة ضريبية</h2>' +
        '<p class="muted">Printed on every tax invoice and inside the QR code. ' +
        'VAT number must be 15 digits.</p>' +
        field('Arabic legal name الاسم القانوني بالعربية', 'admSetLegalNameAr', s.legalNameAr || '') +
        field('VAT number الرقم الضريبي (15 digits)', 'admSetVatNo', s.vatNo || '', 'text',
          'inputmode="numeric" maxlength="15" autocomplete="off"') +
        field('CR number السجل التجاري', 'admSetCrNo', s.crNo || '', 'text',
          'inputmode="numeric" autocomplete="off"') +
        '</div>' +
        field('Shop name', 'admSetName', s.name || s.receiptName || 'CUP AND GO') +
        field('Address', 'admSetAddress', s.address || s.receiptAddress || '') +
        field(t('phone'), 'admSetPhone', s.phone || s.receiptPhone || '', 'tel') +
        field('VAT %', 'admSetVat', s.vatRate == null ? 15 : s.vatRate, 'number', 'inputmode="decimal"') +
        field('Receipt footer', 'admSetFooter', s.footer || s.receiptFooter || '') +
        '<div class="admCheck"><span>Auto-print inside</span><input type="checkbox" id="admSetAutoPrint" ' +
        (s.autoPrint === false ? '' : 'checked') + '></div>' +
        '<div class="admCheck"><span>Cash drawer (counter only)</span><input type="checkbox" id="admSetDrawer" ' +
        ((s.drawerOnCash !== undefined ? s.drawerOnCash : s.drawer) === false ? '' : 'checked') + '></div>' +
        '<div class="admBtns"><button class="admBtn primary" id="admSetSave">' + t('save') + '</button>' +
        '<button class="admBtn" id="admPrinterTest">Printer test</button></div>' +
        '<div class="admBtns"><button class="admBtn" id="admDrawerOpen">Open drawer</button>' +
        '<button class="admBtn" id="admSyncNow">Sync now</button></div>' +
        '<h2 style="margin-top:18px">Pairing</h2>' +
        '<p class="muted">Device: ' + esc(live.client.deviceId) + '<br>' +
        (pairing ? 'Paired with shop computer (' + esc(pairing.shopId) + ')'
                 : 'Not paired yet — pairing opens with the Firebase deployment (Admin setup, one time).') +
        '<br>Catalog: ' + (cat ? 'v' + cat.version + ' from shop computer' : 'bundled sample until first sync') +
        '<br>Pending orders: ' + live.client.outbox().length +
        ' · Pending Admin changes: ' + live.client.commandOutbox().length +
        '<br>App version: ' + esc(live.config.appVersion || '') +
        ' · Transport: ' + esc(live.config.transport || 'mock') + '</p>' +
        field('Pairing code', 'admPairCode', '') +
        '<div class="admBtns one"><button class="admBtn" id="admPairBtn">Pair with shop computer</button></div>');
      document.getElementById('admSetSave').onclick = function () {
        var vatNo = val('admSetVatNo').replace(/\s+/g, '');
        if (vatNo && !/^\d{15}$/.test(vatNo)) {
          msg('VAT number الرقم الضريبي must be exactly 15 digits — check it before saving.', 'err');
          return;
        }
        var payload = { name: val('admSetName'), address: val('admSetAddress'),
          phone: val('admSetPhone'), vatRate: num('admSetVat'), footer: val('admSetFooter'),
          legalNameAr: val('admSetLegalNameAr'), vatNo: vatNo, crNo: val('admSetCrNo'),
          receiptName: val('admSetName'), receiptAddress: val('admSetAddress'),
          receiptPhone: val('admSetPhone'), receiptFooter: val('admSetFooter'),
          autoPrint: document.getElementById('admSetAutoPrint').checked,
          drawerOnCash: document.getElementById('admSetDrawer').checked,
          analysisSalesTarget: s.analysisSalesTarget,
          analysisTxnTarget: s.analysisTxnTarget };
        var state = local();
        state.settings = payload;
        saveLocal(state);
        addAudit('settings.update', { legalNameAr: !!payload.legalNameAr,
          vatNoSet: !!payload.vatNo, crNoSet: !!payload.crNo,
          vatRate: payload.vatRate });
        send('settings.update', payload);
        if (!vatNo) {
          msg('Saved — warning: VAT number is empty, ZATCA invoices need the 15-digit VAT number.', 'err');
        }
      };
      document.getElementById('admPrinterTest').onclick = function () { send('printer.test', {}); };
      document.getElementById('admDrawerOpen').onclick = function () { send('drawer.open', {}); };
      document.getElementById('admSyncNow').onclick = function () {
        live.syncCatalog().then(function () { return live.flushAll(); }).then(function () {
          msg('Sync done', 'ok');
          renderPage(RENDER.settings);
        });
      };
      document.getElementById('admPairBtn').onclick = function () {
        live.pair(val('admPairCode')).then(function (r) {
          if (r.ok) { msg('Paired', 'ok'); renderPage(RENDER.settings); }
          else msg('Pairing is not wired yet — it opens with the Firebase deployment.', 'err');
        });
      };
    },
    'backup-restore': function (el) {
      var drv = driveState();
      el.insertAdjacentHTML('beforeend',
        '<div style="border:2px solid #8c1730;border-radius:16px;padding:12px 14px;margin-bottom:14px;background:#fff">' +
        '<h2 style="margin:2px 0 4px">Google Drive Backup</h2>' +
        '<p class="muted">Mobile/PWA Admin also connects to Google Drive. ' +
        'The shop computer Drive backup stays exactly as it is — this does not replace it.</p>' +
        '<p class="muted" id="admDriveStatus">' +
        (drv.email ? 'Connected: ' + esc(drv.email) +
          (drv.lastBackupAt ? '<br>Last mobile Drive backup: ' +
            esc(new Date(drv.lastBackupAt).toLocaleString()) : '')
          : 'Not connected on this phone yet.') + '</p>' +
        '<div class="admBtns"><button class="admBtn primary" id="admDriveConnect">Connect Google Drive</button>' +
        '<button class="admBtn" id="admDriveBackup">Backup to Drive now</button></div>' +
        '<div class="admBtns one"><button class="admBtn" id="admDriveDisconnect">Disconnect</button></div></div>' +
        '<div id="admBackupStatus">' + backupReminderHtml(null) + '</div>' +
        '<p class="muted">Download a backup every day and keep the file safe. ' +
        'The backup includes orders, settings and the audit log.</p>' +
        '<div class="admBtns one"><button class="admBtn primary" id="admBackup">Download backup</button></div>' +
        '<label>Restore file</label><input id="admRestoreFile" type="file" accept="application/json,.json">' +
        '<div class="admBtns"><button class="admBtn danger" id="admRestorePhone">Restore phone data</button>' +
        '<button class="admBtn danger" id="admRestoreShop">Restore shop</button></div>' +
        '<p class="muted">Shop restore runs only on the shop computer screen after Admin confirmation there. ' +
        'Reports and order history are never deleted by a restore.</p>');
      document.getElementById('admBackup').onclick = function () {
        addAudit('backup.download', { date: today() });
        var backup = { app: 'cup-and-go-mobile-pos', version: live.config.appVersion,
          exportedAt: new Date().toISOString(), deviceId: live.client.deviceId,
          pairing: live.client.pairing(), catalog: live.client.cachedCatalog(),
          local: local(), history: live.history(), audit: auditLog(),
          outbox: live.client.outbox(), commandOutbox: live.client.commandOutbox() };
        live.saveTextFile('cup-and-go-mobile-backup-' + today() + '.json',
          JSON.stringify(backup, null, 2));
        var state = local();
        state.lastBackupAt = backup.exportedAt;
        saveLocal(state);
        live.storage.save('cng_mobile_last_backup_at', backup.exportedAt);
        var status = document.getElementById('admBackupStatus');
        if (status) status.innerHTML = backupReminderHtml(null);
        msg('Backup saved to Downloads', 'ok');
      };
      document.getElementById('admDriveConnect').onclick = function () {
        msg('Opening Google sign-in…', 'ok');
        driveConnect().then(function (email) {
          msg('Google Drive connected: ' + email, 'ok');
          renderPage(RENDER['backup-restore']);
        }).catch(function (e) { msg(e.message, 'err'); });
      };
      document.getElementById('admDriveBackup').onclick = function () {
        var run = driveToken ? Promise.resolve() : driveConnect();
        run.then(function () { return driveBackupNow(); })
          .then(function () {
            msg('Backup saved to Google Drive', 'ok');
            renderPage(RENDER['backup-restore']);
          }).catch(function (e) { msg(e.message, 'err'); });
      };
      document.getElementById('admDriveDisconnect').onclick = function () {
        if (driveToken && window.google && google.accounts &&
            google.accounts.oauth2) {
          try { google.accounts.oauth2.revoke(driveToken, function () {}); }
          catch (e) {}
        }
        driveToken = '';
        saveDriveState({ email: '', folderId: '', latestId: '' });
        msg('Google Drive disconnected on this phone', 'ok');
        renderPage(RENDER['backup-restore']);
      };
      function readFile(cb) {
        var input = document.getElementById('admRestoreFile');
        var file = input.files && input.files[0];
        if (!file) { msg('Choose a backup file first', 'err'); return; }
        file.text().then(function (text) {
          try { cb(JSON.parse(text), file.name); }
          catch (e) { msg('Backup file is not valid', 'err'); }
        });
      }
      document.getElementById('admRestorePhone').onclick = function () {
        readFile(function (data) {
          destructive('Restore phone data', function () {
            if (data.local) saveLocal(data.local);
            if (Array.isArray(data.history)) {
              var merged = live.history();
              data.history.forEach(function (o) {
                if (!merged.some(function (x) { return x.idempotencyKey === o.idempotencyKey; })) merged.push(o);
              });
              live.storage.save('cng_mobile_history', merged.slice(0, 300));
            }
            msg('Phone data restored (merged, nothing deleted)', 'ok');
          });
        });
      };
      document.getElementById('admRestoreShop').onclick = function () {
        readFile(function (data, name) {
          destructive('Restore shop', function () {
            send('restore-backup', { fileName: name, exportedAt: data.exportedAt || null },
              { pinConfirmed: true });
          });
        });
      };
    },
    'update': function (el) {
      var current = (window.CupGoApp && CupGoApp.version && CupGoApp.version()) || live.config.appVersion;
      var ar = ui.getLang() === 'ar';
      el.insertAdjacentHTML('beforeend',
        '<div class="admBig">v' + esc(current) + '</div>' +
        '<p class="admCenter">Cup and Go Mobile POS</p>' +
        '<div class="admBtns one"><button class="admBtn primary" id="admUpdateCheck">' +
        (ar ? 'التحقق من التحديث' : 'Check update') + '</button></div>' +
        '<div id="admUpdateResult"></div>');
      document.getElementById('admUpdateCheck').onclick = function () {
        var box = document.getElementById('admUpdateResult');
        box.innerHTML = '<p class="muted">' + (ar ? 'جارٍ التحقق…' : 'Checking…') + '</p>';
        live.checkUpdate().then(function (r) {
          if (!r.ok) {
            box.innerHTML = '<p class="muted">' +
              (ar ? 'تعذر التحقق: ' : 'Could not check: ') + esc(r.reason || '') +
              '<br>' + (ar ? 'الإصدار الحالي ' : 'Current version ') + esc(r.current) + '.</p>';
            return;
          }
          if (!r.newer) {
            box.innerHTML = '<p class="muted">' +
              (ar ? 'أنت على أحدث إصدار ' : 'Already latest version ') + esc(r.current) + '.</p>';
            return;
          }
          /* Web/PWA (no native installer bridge): the service worker
             is network-first, so Reload gets the latest — never
             offer an APK download on iPhone/web. */
          var canInstall = !!(window.CupGoApp && CupGoApp.downloadAndInstall);
          box.innerHTML = '<p class="muted">' +
            (ar ? 'إصدار جديد ' : 'New version ') + esc(r.version) +
            (ar ? ' متاح. ' : ' available. ') + esc(r.notes) + '</p>' +
            '<div class="admBtns one">' +
            '<button class="admBtn primary" id="admUpdateInstall">' +
            (canInstall ? (ar ? 'تنزيل وتثبيت' : 'Download &amp; install')
                        : (ar ? 'إعادة تحميل الأحدث' : 'Reload latest')) +
            '</button></div>' +
            '<div id="admUpdateProgress"></div>';
          document.getElementById('admUpdateInstall').onclick = function () {
            if (!(window.CupGoApp && CupGoApp.downloadAndInstall)) {
              location.reload(); return;
            }
            var btn = document.getElementById('admUpdateInstall');
            var prog = document.getElementById('admUpdateProgress');
            btn.disabled = true;
            prog.innerHTML = '<div class="updPct" id="updPct">0%</div>' +
              '<div class="updBar"><div class="updFill" id="updFill"></div></div>' +
              '<p class="muted admCenter" id="updMsg">' +
              (ar ? 'جارٍ التنزيل…' : 'Downloading…') + '</p>';
            live.installUpdate(r.apkUrl, function (d) {
              var pct = document.getElementById('updPct');
              var fill = document.getElementById('updFill');
              var msg = document.getElementById('updMsg');
              if (!pct) return;
              if (d.state === 'downloading') {
                var p = d.percent >= 0 ? d.percent : 0;
                pct.textContent = p + '%';
                fill.style.width = p + '%';
                msg.textContent = (ar ? 'جارٍ التنزيل… ' : 'Downloading… ') +
                  (d.total > 0
                    ? (d.downloaded / 1048576).toFixed(1) + ' / ' +
                      (d.total / 1048576).toFixed(1) + ' MB'
                    : (d.downloaded / 1048576).toFixed(1) + ' MB');
              } else if (d.state === 'installing') {
                pct.textContent = '100%';
                fill.style.width = '100%';
                msg.textContent = ar ? 'جارٍ فتح المثبّت…' : 'Opening installer…';
              } else if (d.state === 'error') {
                btn.disabled = false;
                msg.textContent = (ar ? 'فشل التنزيل: ' : 'Download failed: ') +
                  (d.message || '');
              }
            });
          };
        });
      };
    },
    'language': function (el) {
      el.insertAdjacentHTML('beforeend',
        '<div class="admBtns"><button class="admBtn ' + (ui.getLang() === 'en' ? 'primary' : '') +
        '" id="admLangEn">English</button><button class="admBtn ' +
        (ui.getLang() === 'ar' ? 'primary' : '') + '" id="admLangAr">العربية</button></div>');
      document.getElementById('admLangEn').onclick = function () { ui.setLang('en'); renderPage(RENDER.language); };
      document.getElementById('admLangAr').onclick = function () { ui.setLang('ar'); renderPage(RENDER.language); };
    }
  };

  function open(sec) {
    if (sec === 'sale') { ui.goSale(); return; }
    if (sec === 'logout') { ui.logout(); return; }
    if (sec === 'close') { ui.closeApp(); return; }
    var user = ui.getUser();
    if (!Q.canAccess(user, sec) || !RENDER[sec]) {
      currentSector = sec;
      stack = [];
      currentRender = function (el) {
        el.insertAdjacentHTML('beforeend', '<p class="muted">Admin PIN required for this sector.</p>');
      };
      renderPage(currentRender);
      return;
    }
    currentSector = sec;
    stack = [];
    currentRender = RENDER[sec];
    renderPage(currentRender);
  }

  window.CNG_ADMIN = { open: open, back: back, refreshLang: refreshLang, toast: toast };

  /* Screenshot/demo state: ?screen=sector&sector=products (not in APK use) */
  var params = new URLSearchParams(location.search);
  /* Local-only demo (file/localhost): never skip PIN on live https. */
  var demoAllowed = (location.protocol === 'file:' ||
      location.hostname === 'localhost' ||
      location.hostname === '127.0.0.1');
  if (demoAllowed && params.get('screen') === 'sector') {
    var sec = params.get('sector') || 'products';
    ui.setUser({ name: 'Admin', role: 'admin', sectors: Q.ADMIN_SECTORS.slice() });
    document.body.classList.remove('authMode');
    var demoItem = null;
    try { SECTORS.forEach(function (g) { g.items.forEach(function (i) { if (i[0] === sec) demoItem = i; }); }); } catch (e) {}
    ui.sectorTitle(demoItem ? demoItem[1] : sec, demoItem ? demoItem[2] : '');
    ui.show('sectorScreen');
    document.getElementById('cartBar').style.display = 'none';
    open(sec);
  }
})();

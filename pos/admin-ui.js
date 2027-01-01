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
      queued: 'Sent to shop computer — waiting to apply', queuedPrint: 'Queued — will print inside', searching: 'Searching…', sendFailed: 'Could not send to shop computer — check internet and try again', waiting: 'Waiting…', sendingBtn: 'Sending…', sentBtn: '✓ Sent', printedBtn: '✓ Printed', failedBtn: '✗ Failed — tap again', retry: 'Retry',
      noInternet: 'No internet — will retry automatically', retrying: 'Retrying — will send automatically', dismiss: 'Clear', dismissConfirm: 'Tap again to clear', clearedBtn: '✓ Cleared', sendingBtn: 'Sending…', received: 'Received by shop',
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
      queued: 'أُرسل إلى كمبيوتر المحل — بانتظار التطبيق', queuedPrint: 'في الانتظار — ستُطبع بالداخل', searching: 'جارٍ البحث…', sendFailed: 'تعذر الإرسال إلى كمبيوتر المحل — تحقق من الإنترنت وحاول مجدداً', waiting: 'جارٍ الانتظار…', sendingBtn: 'جارٍ الإرسال…', sentBtn: '✓ أُرسل', printedBtn: '✓ طُبع', failedBtn: '✗ فشل — اضغط مجدداً', retry: 'إعادة المحاولة',
      noInternet: 'لا يوجد إنترنت — ستتم إعادة المحاولة تلقائياً', retrying: 'جارٍ إعادة المحاولة — سيُرسل تلقائياً', dismiss: 'مسح', dismissConfirm: 'اضغط مجدداً للمسح', clearedBtn: '✓ تم المسح', sendingBtn: 'جارٍ الإرسال…', received: 'استلمه المحل',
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
  /* Tap feedback: spinner + Sending… at once, disabled (no double-send),
     then green tick or red reason on the button itself. */
  function btnFeedback(btn, run) {
    if (!btn || btn.disabled || btn.dataset.busy) return Promise.resolve(false);
    var orig = btn.innerHTML; btn.dataset.busy = '1'; btn.disabled = true;
    btn.style.background = ''; btn.style.color = '';
    btn.innerHTML = '<span style="display:inline-block;width:14px;height:14px;border:3px solid rgba(120,51,68,.25);border-top-color:#783344;border-radius:50%;vertical-align:-2px;margin-inline-end:7px;animation:btnSpin .7s linear infinite"></span>' + t('sendingBtn');
    if (!document.getElementById('btnSpinKf')) {
      var st = document.createElement('style'); st.id = 'btnSpinKf';
      st.textContent = '@keyframes btnSpin{to{transform:rotate(360deg)}}';
      document.head.appendChild(st);
    }
    function done(ok, msg) {
      btn.innerHTML = msg;
      btn.style.background = ok ? '#0a7a55' : '#b3261e'; btn.style.color = '#fff';
      setTimeout(function () {
        if (!btn.isConnected) return;
        btn.innerHTML = orig; btn.style.background = ''; btn.style.color = '';
        delete btn.dataset.busy; btn.disabled = false;
      }, 2600);
    }
    var out; try { out = run(); } catch (e) { done(false, t('failedBtn')); return Promise.resolve(false); }
    return Promise.resolve(out).then(function (r) {
      if (r && r.ok === false) done(false, t('failedBtn'));
      else if (r && r.result && r.result.printed) done(true, t('printedBtn'));
      else if (r && r.result && r.result.printed === false) done(false, t('failedBtn'));
      else done(true, t('sentBtn'));
      return r;
    }, function () { done(false, t('failedBtn')); return false; });
  }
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
    if (status === 'queued_offline' || offline) {
      var online = !(live.isOnline && !live.isOnline());
      return online ? t('retrying') : t('noInternet');
    }
    if (status === 'received_by_shop' || status === 'claimed' || status === 'held_for_admin') return t('received');
    return t('waiting');
  }
  /* Riyadh date (UTC+3), not UTC (bug 2027-01-02 00:32: bare UTC
     today() showed 01/01 until 03:00 local, so Daily Report never
     rolled). Same +3h pattern receipts already uses. */
  function today() {
    return new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10);
  }
  function isAdmin() { var u = ui.getUser(); return u && u.role === 'admin'; }
  /* Truthful sync error (2026-12-16): receipts/reports fetch
     failures were swallowed (catch{}) and the page showed a
     silent empty list after app-data clear. Now the exact kind
     of failure shows in ONE language with a Retry button; the
     phone-local rows stay visible underneath, clearly labelled.
     data-no-i18n: text is already one-language via ooT, the
     dictionary engine must never half-translate it. */
  function syncErrorText(err, kind) {
    var raw = String((err && err.message) || err || '');
    if (/TOO_MANY_ATTEMPTS|auth-rate-limited|please wait/i.test(raw) ||
        (err && err.code === 'auth-rate-limited'))
      return ooT('Please wait a minute, then tap Retry. It will also recover by itself — your receipts and reports are safe on the shop computer.',
                 'يرجى الانتظار دقيقة ثم اضغط إعادة المحاولة. وسيعود وحده أيضاً — إيصالاتك وتقاريرك آمنة على كمبيوتر المحل.');
    var permission = /permission|denied|unauthorized|401|403|not-signed-in|login required/i.test(raw);
    var offline = /offline|network|timeout|timed out|fetch|connection|dns|unknownhost/i.test(raw);
    if (kind === 'reports' && !isAdmin())
      return ooT('Shop reports are Admin-only — showing phone orders only. Log in as Admin to see shop totals.',
                 'تقارير المحل للمدير فقط — تُعرض طلبات الهاتف فقط. سجّل كمدير لرؤية مجاميع المحل.');
    if (permission)
      return ooT('Could not load from the shop computer — this login is not allowed yet. Open the computer POS online, then Retry.',
                 'تعذر التحميل من كمبيوتر المحل — هذا الدخول غير مسموح بعد. افتح نظام الكمبيوتر متصلاً ثم حاول مجدداً.');
    if (offline)
      return ooT('Could not load — no internet or shop computer offline. Open the computer POS online, then Retry.',
                 'تعذر التحميل — لا يوجد إنترنت أو كمبيوتر المحل غير متصل. افتح نظام الكمبيوتر متصلاً ثم حاول مجدداً.');
    return ooT('Could not load from the shop computer. Open the computer POS online, then Retry.',
               'تعذر التحميل من كمبيوتر المحل. افتح نظام الكمبيوتر متصلاً ثم حاول مجدداً.') +
      (raw ? ' (' + raw.slice(0, 80) + ')' : '');
  }
  function showSyncError(boxId, err, kind, retryFn) {
    var box = document.getElementById(boxId);
    if (!box) return;
    box.innerHTML =
      '<div class="admMsg on err" data-no-i18n>' +
      esc(syncErrorText(err, kind)) +
      ' <button class="admBtn small" id="' + boxId + 'Retry">' +
      esc(ooT('Retry', 'إعادة المحاولة')) + '</button></div>';
    var btn = document.getElementById(boxId + 'Retry');
    if (btn) btn.onclick = function () {
      box.innerHTML = '';
      if (retryFn) retryFn();
    };
  }
  function clearSyncError(boxId) {
    var box = document.getElementById(boxId);
    if (box) box.innerHTML = '';
  }
  /* Receipts/Reports redraw when a background history restore
     lands while the page is open (login/reconnect/pairing). */
  var historyRefreshReceipts = null;
  var historyRefreshReports = null;
  ui.onHistoryRestored = function () {
    if (historyRefreshReceipts &&
        document.getElementById('admReceiptList'))
      historyRefreshReceipts();
    if (historyRefreshReports &&
        document.getElementById('admReportBody'))
      historyRefreshReports();
  };


  /* ---------- local state (functional offline, syncs by command) ---------- */
  var KEY = 'cng_mobile_admin_local_v1';
  function local() {
    return live.storage.load(KEY, { customers: [], expenses: [], holds: [], users: [], settings: {}, stock: {} });
  }
  function saveLocal(v) {
    var ok = live.storage.save(KEY, v);
    if (ok === false)
      msg(ooT('Not saved on this phone — storage is full. Free space and save again.',
        'لم يُحفظ على هذا الهاتف — التخزين ممتلئ. حرّر مساحة واحفظ مجدداً.'), 'err');
    return ok;
  }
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
      catch (e) { msg(ooT('Copy failed — use WhatsApp', 'فشل النسخ — استخدم واتساب'), 'err'); }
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
        ? ooT('Daily backup reminder: last backup ', 'تذكير النسخ اليومي: آخر نسخة ') + esc(when === 'never' ? ooT('never', 'أبداً') : when) +
          ooT(' — please download a backup today (Backup / Restore).', ' — نزّل نسخة احتياطية اليوم (النسخ / الاستعادة).')
        : ooT('Backup OK — last backup ', 'النسخ جيد — آخر نسخة ') + esc(when === 'never' ? ooT('never', 'أبداً') : when) + '.') + '</div>';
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
    /* Today Sales: one serial excel-like row of 5 joined cells, never broken (Mohammed 2027-01-01) */
    '.todayStrip{display:grid;grid-template-columns:repeat(5,1fr);margin:14px 0 8px;background:#fff;border:1.5px solid #e3cdd4;border-radius:14px;overflow:hidden;box-shadow:0 2px 10px rgba(74,13,27,.06)}' +
    '.todayCell{border-inline-end:1px solid #ecdfe2;padding:0 2px 12px;text-align:center;min-width:0}' +
    '.todayCell:last-child{border-inline-end:0}' +
    '.todayCell span{display:block;background:#f7eef0;margin:0 -2px 8px;padding:7px 2px;font-size:10px;letter-spacing:.6px;font-weight:900;color:#7a1226;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;border-bottom:1px solid #ecdfe2}' +
    '.todayCell b{display:block;font-size:26px;line-height:1.1;color:#4a0d1b}' +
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
  var pendingMsg = null;
  function msg(text, kind) {
    /* Keep the message across the re-render that follows most
       handlers, so success text is actually seen (audit
       2026-12-16: msg-then-render wiped it in 7 places). */
    pendingMsg = text ? { text: text, kind: kind || '' } : null;
    var el = document.getElementById('admMsg');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'admMsg' + (text ? ' on ' : '') + (kind || '');
  }
  function restoreMsg() {
    if (!pendingMsg) return;
    var el = document.getElementById('admMsg');
    if (el && !el.textContent) {
      el.textContent = pendingMsg.text;
      el.className = 'admMsg on ' + pendingMsg.kind;
    }
  }
  function toast(text) {
    var el = document.getElementById('admMsg');
    if (el && document.getElementById('sectorScreen').classList.contains('on')) { msg(text); return; }
    var help = document.getElementById('statusHelp');
    if (help) help.textContent = text;
  }
  function renderPage(render, keepScroll) {
    var y = window.scrollY || 0;
    body().innerHTML = '<div class="admMsg" id="admMsg"></div>';
    render(body());
    restoreMsg();
    window.scrollTo(0, keepScroll ? y : 0);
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
      /* Preserve typed-but-unsaved inputs across the language
         re-render (audit bug 19): capture by id / stock item,
         restore into the fresh page. */
      var draft = {};
      body().querySelectorAll('input,select,textarea').forEach(
        function (inp) {
          var key = inp.id || (inp.dataset && inp.dataset.stockItem
            ? 'stock:' + inp.dataset.stockItem : '');
          if (key && inp.type !== 'file') draft[key] = inp.type === 'checkbox'
            ? inp.checked : inp.value;
        });
      renderPage(currentRender, true);
      body().querySelectorAll('input,select,textarea').forEach(
        function (inp) {
          var key = inp.id || (inp.dataset && inp.dataset.stockItem
            ? 'stock:' + inp.dataset.stockItem : '');
          if (key && draft[key] !== undefined && inp.type !== 'file') {
            try {
              if (inp.type === 'checkbox') inp.checked = !!draft[key];
              else if (inp.value !== draft[key]) {
                inp.value = draft[key];
                if (inp.id !== 'ooItemSearch' && inp.id !== 'ooCustSearch')
                  inp.dispatchEvent(new Event('input', { bubbles: true }));
              }
            } catch (e) {}
          }
        });
    }
    /* Driver popup/pill switch instantly too (force re-render past
       the same-key guard; seen/voice marks are already set, so no
       repeat voice). */
    try {
      ooPopupKey = null; ooEarlyPopupKey = null;
      ooPopupSig = ''; ooEarlyPopupSig = '';
      if (typeof ooAlertRender === 'function') ooAlertRender();
    } catch (e) {}
    if (window.__cngLangEngine) window.__cngLangEngine.applyAll();
  }

  /* ---------- command helpers ---------- */
  function send(type, payload, opts) {
    if (!isAdmin() && type !== 'stock.add' && type !== 'archive.lookup') { msg(t('localOnly')); return null; }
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
  /* Delivery = manual WhatsApp (payment 'Delivery') AND online
     delivery (payment Cash/Card, mode 'delivery') merged — the
     row split must use mode too or online delivery lands in Shop. */
  function isDeliveryOrder(o) {
    return !!o && (o.payment === 'Delivery' || o.mode === 'delivery');
  }
  function summarize(orders) {
    var s = { orders: orders.filter(function (o) {
        return o.type !== 'credit-note';
      }).length, total: 0, cash: 0, card: 0, other: 0, delivery: 0, vat: 0 };
    orders.forEach(function (o) {
      var isCredit = o.type === 'credit-note';
      var total = isCredit ? -Math.abs(o.total || 0) : (o.total || 0);
      var vat = isCredit ? -Math.abs(o.vat || 0) : (o.vat || 0);
      s.total += total; s.vat += vat;
      if (isDeliveryOrder(o)) s.delivery += total;
      var c = o.cashPart || 0, k = o.cardPart || 0;
      if (o.payment === 'Split' && c && !k) k = Q.round2(total - c);
      if (o.payment === 'Split' && k && !c) c = Q.round2(total - k);
      if (!c && !k) {
        /* Split cash/card parts join Cash/Card totals; plain
           Cash/Card missing parts is its own side. */
        if (o.payment === 'Card') k = total;
        else if (o.payment === 'Cash') c = total;
        else if (isCredit && !isDeliveryOrder(o)) c = total;
      }
      /* Legacy manual delivery (parts 0/0, tender unknown) counts
         as Other — never invented as Cash or Card. New manual
         delivery carries parts = collect total on the chosen
         side, so it lands in Cash/Card exactly. */
      if (!c && !k) s.other += total;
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
  /* ROUND (old system) + DISCOUNT rows read as Discount only. */
  function dispItemName(n) {
    return /^(round|discount)$/i.test(String(n || '').trim())
      ? 'Discount' : n;
  }
  /* Pick Any Two / flavour selections in aggregated reports
     (Mohammed 2027-01-02): main row = base item, small sub-line
     under it per selection combo. Same as computer, every report.
     Display only — qty/money/totals unchanged. */
  function optBase(i) {
    return dispItemName(Q.optionBaseName ? Q.optionBaseName(i)
      : (i && i.name));
  }
  function optSubHTML(row) {
    if (!Q.optSubLines) return '';
    return Q.optSubLines(row).map(function (l) {
      return '<br><span style="font-size:11px;color:#555">\u21b3 ' +
        esc(l.label) + ' \u00d7' + l.qty + '</span>';
    }).join('');
  }
  function optSubPdfLines(row) {
    if (!Q.optSubLines) return [];
    return Q.optSubLines(row).map(function (l) {
      return { text: '\u21b3 ' + l.label + ' \u00d7' + l.qty, size: 20 };
    });
  }
  function mergeItemLists(a, b) {
    var g = {};
    (a || []).concat(b || []).forEach(function (i) {
      if (!i || !i.name) return;
      var nm = optBase(i);
      var r = g[nm] || (g[nm] =
        { name: nm, price: i.price || 0, qty: 0, total: 0 });
      if (Q.mergeOptCounts) Q.mergeOptCounts(r, i);
      if (Q.addOptCount) Q.addOptCount(r, i, i.qty || 0);
      r.qty += i.qty || 0;
      r.total = Q.round2(r.total + (i.total || 0));
      if (i.price) r.price = i.price;
    });
    return Object.keys(g).map(function (k) { return g[k]; })
      .sort(function (x, y) {
        /* Discount last item row, plainly visible (2027-01-01). */
        return (x.name === 'Discount') - (y.name === 'Discount') ||
          y.total - x.total;
      });
  }
  function itemsOfOrders(list) {
    var g = {};
    (list || []).forEach(function (o) { (o.items || []).forEach(function (i) {
      var nm = optBase(i);
      var r = g[nm] || (g[nm] =
        { name: nm, price: i.price || 0, qty: 0, total: 0 });
      var sign = o.type === 'credit-note' ? -1 : 1;
      if (Q.addOptCount) Q.addOptCount(r, i, sign * Math.abs(i.qty || 0));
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
      var isDel = isDeliveryOrder(o);
      var isCredit = o.type === 'credit-note';
      var total = isCredit ? -Math.abs(o.total || 0) : (o.total || 0);
      var c = o.cashPart || 0, k = o.cardPart || 0;
      if (o.payment === 'Split' && c && !k) k = Q.round2(total - c);
      if (o.payment === 'Split' && k && !c) c = Q.round2(total - k);
      if (!c && !k) {
        if (o.payment === 'Card') k = total;
        else if (o.payment === 'Cash') c = total;
        else if (isCredit && !isDel) c = total;
      }
      var other = (!c && !k) ? total : 0;
      var mode = isDel ? 'delivery' : 'shop';
      /* Charge field missing on phone history (receipt rules
         strip it): total = items - discount + extra + charge,
         so the difference IS the delivery charge (Jan 1: items
         42.75 + charge 5 = 47.75, mobile showed items 47.75 /
         charge 0). Repairs already-booked sales in the report. */
      var rawChg = Math.abs(o.deliveryCharge || 0);
      if (isDel && !rawChg && !isCredit) {
        var itemsTotal = (o.items || []).reduce(function (a, i) {
          return a + Math.abs((i.price || 0) * (i.qty || 0));
        }, 0);
        var diff = Q.round2(total - itemsTotal + (o.discount || 0) -
          (o.extra || o.extraCharge || 0));
        if (itemsTotal > 0 && diff > 0.004) rawChg = diff;
      }
      var chg = (isCredit ? -1 : 1) * rawChg;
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
        var nm = optBase(i);
        var io = maps[mode].i[nm] || (maps[mode].i[nm] =
          { name: nm, price: i.price || 0, qty: 0, total: 0 });
        if (Q.addOptCount) Q.addOptCount(io, i, qty);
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
  function mergeNiqati(a, b) {
    if (!a) return b || null;
    if (!b) return a;
    var items = {}, qty = 0, value = 0;
    [a, b].forEach(function (n) {
      qty += n.qty || 0; value = Q.round2(value + (n.value || 0));
      (n.items || []).forEach(function (i) {
        var o = items[i.name] || (items[i.name] =
          { name: i.name, price: i.price || 0, qty: 0, total: 0 });
        o.qty += i.qty || 0;
        o.total = Q.round2(o.total + (i.total || 0));
        if (i.price) o.price = i.price;
      });
    });
    return qty ? { qty: qty, value: value,
      items: Object.keys(items).sort().map(function (k) {
        return items[k]; }) } : null;
  }
  function mergeClosing(a, b) {
    if (!a) return b || null;
    if (!b) return a;
    var out = { shop: emptyClosingSec(), delivery: emptyClosingSec(),
      discount: Q.round2((a.discount || 0) + (b.discount || 0)),
      vat: Q.round2((a.vat || 0) + (b.vat || 0)),
      extra: Q.round2((a.extra || 0) + (b.extra || 0)),
      total: Q.round2((a.total || 0) + (b.total || 0)),
      bd: { shop: 0, deliveryItems: 0, deliveryCharge: 0, pickup: 0 },
      niqatiFree: mergeNiqati(a.niqatiFree, b.niqatiFree) };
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
          var nm = optBase(i);
          var o = im[nm] || (im[nm] =
            { name: nm, price: i.price || 0, qty: 0, total: 0 });
          if (Q.mergeOptCounts) Q.mergeOptCounts(o, i);
          if (Q.addOptCount) Q.addOptCount(o, i, i.qty || 0);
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
    out.niqatiFree = r.niqatiFree || null;
    var dsec = r.label === 'Delivery' ? out.delivery : out.shop;
    dsec.discount = out.discount; dsec.extra = out.extra;
    out.delivery.total = del;
    if (del) out.delivery.cashiers = [{ name: 'Cashier', cash: 0,
      card: 0, other: del, total: del }];
    return out;
  }
  function num2(v) { return (+v || 0).toFixed(2); }
  /* Report design (2027-01-01, Mohammed's monthly PDF): qty is a
     count, not money (863, not 863.00); an aggregated adjustment
     like ROUND/DISCOUNT has no single unit price (price x qty did
     not equal the amount), so Price shows a dash instead of a
     misleading number. Amount and totals never change. */
  function fmtQty(v) {
    var n = +v || 0;
    return Math.abs(n - Math.round(n)) < 0.005
      ? String(Math.round(n)) : num2(n);
  }
  function itemPrice(i) {
    var price = +i.price || 0, qty = +i.qty || 0, total = +i.total || 0;
    return (!price || Math.abs(price * qty - total) > 0.015)
      ? '\u2014' : num2(price);
  }
  function reportStamp() {
    return new Date().toLocaleString('en-GB', { day: '2-digit',
      month: 'short', year: 'numeric', hour: 'numeric',
      minute: '2-digit', hour12: true });
  }
  function simpleClosing(closing, onlyMode, allowNiqati) {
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
        var nm = optBase(i);
        var o = items[nm] || (items[nm] =
          { name: nm, price: i.price || 0, qty: 0, total: 0 });
        if (Q.mergeOptCounts) Q.mergeOptCounts(o, i);
        if (Q.addOptCount) Q.addOptCount(o, i, i.qty || 0);
        o.qty += i.qty || 0;
        o.total = Q.round2(o.total + (i.total || 0));
        if (i.price) o.price = i.price;
      });
    });
    if (!disc && items.Discount) disc = Math.abs(items.Discount.total || 0);
    if (!onlyMode) {
      if (!disc) disc = closing.discount || 0;
      if (!extra) extra = closing.extra || 0;
    }
    return { items: Object.keys(items).sort(function (a, b) {
      return (a === 'Discount') - (b === 'Discount') ||
        (a < b ? -1 : a > b ? 1 : 0);
    }).map(function (n) {
      return items[n];
    }).filter(function (i) {
      /* Zero DISCOUNT-style rows only confuse the report. */
      return (+i.total || 0) !== 0 || (+i.price || 0) !== 0;
    }), cash: cash, card: card, total: total,
      discount: disc, extra: extra,
      bd: onlyMode ? null : (closing.bd || null),
      /* Niqati Free ONLY inside the Day Close receipt (preview /
         stored close receipt PDF), never in Daily/Monthly/Yearly
         report View/PDF (Mohammed 2027-01-02, reversing the
         v1.4.213 mobile report display). Data unchanged. */
      niqatiFree: (onlyMode || !allowNiqati) ? null
        : (closing.niqatiFree || null) };
  }
  function closingLines(title, closing, onlyMode, allowNiqati) {
    var d = simpleClosing(closing, onlyMode, allowNiqati);
    var lines = [
      { center: 'CUP AND GO', size: 42, bold: true, spacing: 6 },
      { center: 'Al Muhammadiyah, Hafar Al-Batin, Saudi Arabia', size: 24 },
      { center: '0554998306', size: 24 },
      { center: '- \u2022 -', size: 22 },
      { center: title, size: 29, bold: true },
      { center: reportStamp(), size: 24 },
      { text: '', size: 12 },
      { cols: ['Name الاسم', 'Price السعر', 'Qty الكمية', 'Amount المبلغ'],
        widths: [0.46, 0.18, 0.14, 0.22], size: 25, bold: true }];
    /* No Total Quantity row (2027-01-01): each item already shows
       its own Qty; the row read like another item (same as the
       computer monthly report). */
    d.items.forEach(function (i) {
      lines.push({ cols: [String(i.name), itemPrice(i),
        fmtQty(i.qty), num2(i.total)],
        widths: [0.46, 0.18, 0.14, 0.22], size: 24 });
      optSubPdfLines(i).forEach(function (l) { lines.push(l); });
    });
    lines.push({ hr: true, size: 16 });
    if (d.discount > 0)
      lines.push({ r: ['Discount الخصم', num2(d.discount)], size: 34, bold: true });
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
    /* Niqati Free: same separate section as computer Day Close,
       after Total, outside the money account. */
    if (d.niqatiFree && d.niqatiFree.qty) {
      lines.push({ hr: true, size: 16 });
      lines.push({ center: 'Niqati Free نقاطي مجاناً', size: 29,
        bold: true, color: '#145c3a' });
      lines.push({ cols: ['Name الاسم', 'Price السعر', 'Qty الكمية',
        'Amount المبلغ'], widths: [0.46, 0.18, 0.14, 0.22],
        size: 25, bold: true });
      (d.niqatiFree.items || []).forEach(function (i) {
        lines.push({ cols: [String(i.name), num2(i.price),
          fmtQty(i.qty), num2(i.total)],
          widths: [0.46, 0.18, 0.14, 0.22], size: 24 });
      });
      lines.push({ r: ['Niqati Free Total مجموع نقاطي مجاناً  ' +
        fmtQty(d.niqatiFree.qty), num2(d.niqatiFree.value)],
        size: 27, bold: true });
    }
    lines.push({ text: '', size: 20 });
    return lines;
  }
  function reportLines(title, sections) {
    var lines = [];
    (sections || []).forEach(function (sec) {
      if (sec.closing) {
        lines = lines.concat(closingLines(sec.title || title,
          sec.closing, sec.onlyMode, sec.allowNiqati));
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
          lines = lines.concat(closingLines(t2, closingFromRow(r), only,
            sec.allowNiqati));
        } else {
          lines.push({ center: 'CUP AND GO', size: 42, bold: true, spacing: 6 });
          lines.push({ center: 'Al Muhammadiyah, Hafar Al-Batin, Saudi Arabia', size: 24 });
          lines.push({ center: '0554998306', size: 24 });
          lines.push({ center: '- \u2022 -', size: 22 });
          lines.push({ center: title, size: 28, bold: true });
          lines.push({ center: reportStamp(), size: 24 });
          lines.push({ text: String(r.label), size: 28, bold: true });
          lines.push({ cols: ['Name الاسم', 'Price السعر', 'Qty الكمية', 'Amount المبلغ'],
            widths: [0.46, 0.18, 0.14, 0.22], size: 25, bold: true });
          lines.push({ cols: [String(r.label),
            itemPrice({ price: r.price, qty: r.orders, total: r.total }),
            fmtQty(r.orders), num2(r.total)],
            widths: [0.46, 0.18, 0.14, 0.22], size: 25 });
          optSubPdfLines(r).forEach(function (l) { lines.push(l); });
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
  function closingHTML(title, closing, onlyMode, allowNiqati) {
    var d = simpleClosing(closing, onlyMode, allowNiqati);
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
    var rows = d.items.map(function (i) {
      return '<tr><td>' + esc(i.name) + optSubHTML(i) + '</td>' +
        '<td style="text-align:right">' + itemPrice(i) + '</td>' +
        '<td style="text-align:right">' + fmtQty(i.qty) + '</td>' +
        '<td style="text-align:right">' + num2(i.total) + '</td></tr>';
    }).join('');
    var now = reportStamp();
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
      rows + '</table>' +
      '<hr style="border:0;border-top:1px dashed #bbb;margin:12px 0">' +
      (d.discount > 0 ? big(bi('Discount','الخصم'), num2(d.discount)) : '') +
      (d.extra > 0 ? rrow(bi('Extra Charge','رسوم إضافية'), num2(d.extra)) : '') +
      (d.bd ? rrow(bi('Shop Sales','مبيعات المحل'), num2(d.bd.shop)) +
        rrow(bi('Delivery Items','أصناف التوصيل'), num2(d.bd.deliveryItems)) +
        rrow(bi('Delivery Charge','رسوم التوصيل'), num2(d.bd.deliveryCharge)) +
        rrow(bi('Pickup','استلام من المتجر'), num2(d.bd.pickup)) +
        '<hr style="border:0;border-top:1px dashed #bbb;margin:8px 0">' : '') +
      rrow(bi('Cash','نقداً'), num2(d.cash)) +
      rrow(bi('Card','بطاقة'), num2(d.card)) +
      big(bi('Total','الإجمالي'), num2(d.total)) +
      (d.niqatiFree && d.niqatiFree.qty
        ? '<hr style="border:0;border-top:3px double #222;margin:10px 0">' +
          '<div style="text-align:center;font-size:15px;font-weight:900;color:#145c3a">' +
          bi('Niqati Free','نقاطي مجاناً') + '</div>' +
          '<table style="width:100%;border-collapse:collapse;table-layout:fixed;border-top:3px double #222;border-bottom:1px solid #222;font-size:12px;font-variant-numeric:tabular-nums">' +
          '<tr><th style="text-align:left">' + bi('Name','الاسم') +
          '</th><th style="text-align:right">' + bi('Price','السعر') +
          '</th><th style="text-align:right">' + bi('Qty','الكمية') +
          '</th><th style="text-align:right">' + bi('Amount','المبلغ') +
          '</th></tr>' +
          (d.niqatiFree.items || []).map(function (i) {
            return '<tr><td>' + esc(i.name) +
              '</td><td style="text-align:right">' + num2(i.price) +
              '</td><td style="text-align:right">' + fmtQty(i.qty) +
              '</td><td style="text-align:right">' + num2(i.total) +
              '</td></tr>';
          }).join('') +
          '<tr><td style="font-weight:900">' +
          bi('Niqati Free Total','مجموع نقاطي مجاناً') +
          '</td><td></td><td style="text-align:right;font-weight:900">' +
          fmtQty(d.niqatiFree.qty) +
          '</td><td style="text-align:right;font-weight:900">' +
          num2(d.niqatiFree.value) + '</td></tr></table>'
        : '') + '</div>';
  }
  function pdfFromLines(lines) {
    var W = 1240, H = 1754, margin = 90, pages = [], page = [], y = margin;
    var lastHeader = null;
    lines.forEach(function (ln) {
      var h = ln.qr ? (ln.qrSize || 280) + 24 : (ln.size || 26) * 1.55;
      if (y + h > H - margin && page.length) {
        pages.push(page); page = []; y = margin;
        /* Table continues on the new page: repeat the column
           header so page 2 rows are not headless. */
        if (ln.cols && !ln.bold && lastHeader) {
          page.push({ ln: lastHeader, y: y });
          y += (lastHeader.size || 26) * 1.55;
        }
      }
      if (ln.cols && ln.bold) lastHeader = ln;
      page.push({ ln: ln, y: y }); y += h;
    });
    if (page.length || !pages.length) pages.push(page);
    var images = pages.map(function (pg, pi) {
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
        } else if (ln.qr && window.qrcode) {
          /* ZATCA QR drawn as real modules (audit bug 17): same
             payload as the receipt QR, quiet zone included. */
          try {
            var qr = window.qrcode(0, 'M');
            qr.addData(ln.qr); qr.make();
            var n = qr.getModuleCount(), box = ln.qrSize || 280;
            var cell = box / (n + 8), x0 = (W - box) / 2;
            x.fillStyle = '#ffffff';
            x.fillRect(x0, y, box, box);
            x.fillStyle = '#000000';
            for (var r2 = 0; r2 < n; r2++)
              for (var c2 = 0; c2 < n; c2++)
                if (qr.isDark(r2, c2))
                  x.fillRect(x0 + (c2 + 4) * cell, y + (r2 + 4) * cell,
                    Math.ceil(cell), Math.ceil(cell));
          } catch (e) {}
        }
        function avail0() { return W - margin * 2; }
      });
      x.fillStyle = '#777777';
      x.font = '400 20px Arial,Helvetica,"Segoe UI",Tahoma,sans-serif';
      x.textAlign = 'center'; x.textBaseline = 'top';
      x.fillText('Cup and Go \u2022 Page ' + (pi + 1) + ' of ' +
        pages.length, W / 2, H - margin + 28);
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
      /* PDF = same fields as the receipt View (audit bug 17):
         real shop settings (not hardcoded), clean online/pickup/
         rejected shape (order no + customer name, NO ticket/cashier),
         REJECTED + reason + NOT PAID, taxable/VAT, and the ZATCA QR
         only with a real 15-digit VAT on a paid invoice. */
      var ch = OO ? OO.saleChannel(order) : 'shop';
      var rejected = ch === 'rejected' || order.rejected ||
        order.status === 'cancelled' || order.status === 'rejected';
      var clean = rejected || ch === 'pickup' || ch === 'delivery' ||
        ch === 'online' || !!order.onlineOrderKey;
      var chTxt = rejected ? 'REJECTED مرفوض'
        : ch === 'pickup' ? 'PICKUP استلام من المتجر'
        : (ch === 'delivery' || ch === 'online') ? 'DELIVERY توصيل'
        : 'SHOP محل';
      var rs = (live.receiptSettings && live.receiptSettings()) || {};
      var shopName = rs.name || rs.receiptName || 'CUP AND GO';
      var address = rs.address != null ? rs.address
        : (rs.receiptAddress != null ? rs.receiptAddress
          : 'Al Muhammadiyah, Hafar Al-Batin, Saudi Arabia');
      var phone = rs.phone != null ? rs.phone
        : (rs.receiptPhone != null ? rs.receiptPhone : '0554998306');
      var vatNo = String(rs.vatNo || '').replace(/[\s-]+/g, '');
      var paid = !rejected && order.paid !== false;
      var total = Number(order.total) || 0;
      var vatRate = Number(order.vatRate == null ? 15 : order.vatRate);
      var vat = (order.vat == null || order.vat === '' ||
          (Number(order.vat) === 0 && vatRate > 0 && total !== 0))
        ? Q.round2(Math.abs(total) -
            Math.abs(total) / (1 + vatRate / 100))
        : Math.abs(Number(order.vat) || 0);
      var lines = [
        { center: shopName, size: 42, bold: true, spacing: 6 }];
      if (rs.legalNameAr)
        lines.push({ center: String(rs.legalNameAr), size: 26, bold: true });
      if (address) lines.push({ center: String(address), size: 24 });
      if (phone) lines.push({ center: String(phone), size: 24 });
      if (/^\d{15}$/.test(vatNo))
        lines.push({ center: 'VAT No الرقم الضريبي: ' + vatNo, size: 24 });
      if (rs.crNo)
        lines.push({ center: 'CR No السجل التجاري: ' + rs.crNo, size: 24 });
      lines.push({ center: '- \u2022 -', size: 22 });
      lines.push({ center: order.type === 'credit-note'
        ? 'Credit Note إشعار دائن'
        : 'Simplified Tax Invoice فاتورة ضريبية مبسطة',
        size: 28, bold: true });
      lines.push({ center: chTxt, size: 30, bold: true });
      if (clean && (order.onlineOrderId || order.onlineOrderKey || order.key))
        lines.push({ center: 'ORDER NO. رقم الطلب #' +
          String(order.onlineOrderId || order.onlineOrderKey ||
            order.key).slice(-6), size: 34, bold: true });
      if (clean && order.customerName)
        lines.push({ center: 'CUSTOMER العميل: ' + order.customerName,
          size: 28, bold: true });
      lines.push({ r: ['Invoice No رقم الفاتورة',
        '#' + (rejected ? '—' : (order.invoice || '—'))],
        size: 26, bold: true });
      if (!clean && order.ticketNo)
        lines.push({ r: ['Ticket No رقم التذكرة', '#' + order.ticketNo],
          size: 26 });
      lines.push({ r: ['Date التاريخ',
        new Date(order.ts).toLocaleString()], size: 24 });
      if (!clean && order.cashier)
        lines.push({ r: ['Cashier الكاشير', String(order.cashier)],
          size: 24 });
      if (rejected) {
        var reason = order.rejectReasonText ||
          (order.rejectReason && OO
            ? OO.rejectReasonLabel(order.rejectReason, 'en') + ' / ' +
              OO.rejectReasonLabel(order.rejectReason, 'ar') : '');
        lines.push({ center: 'REJECTED مرفوض' +
          (reason ? ' • ' + reason : '') + ' — NOT PAID',
          size: 28, bold: true });
      }
      lines.push({ center: paid ? 'Paid' : 'NOT PAID',
        size: 26, bold: true });
      if (clean && order.customerNote)
        lines.push({ text: 'Order note: ' + order.customerNote, size: 24 });
      lines.push({ hr: true, size: 16 });
      lines.push(clean
        ? { cols: ['Qty', 'Items', 'Price (SAR)'],
            widths: [0.14, 0.58, 0.28], size: 25, bold: true }
        : { cols: ['Name الاسم', 'Price السعر', 'Qty الكمية',
              'Amount المبلغ'],
            widths: [0.46, 0.18, 0.14, 0.22], size: 25, bold: true });
      var tq = 0;
      (order.items || []).forEach(function (i) {
        tq += i.qty || 0;
        var nm = String(i.name) +
          ((i.options && i.options.length)
            ? ' (' + i.options.join(' + ') + ')' : '');
        lines.push(clean
          ? { cols: [num2(i.qty) + 'x', nm,
                num2((i.price || 0) * (i.qty || 0))],
              widths: [0.14, 0.58, 0.28], size: 24 }
          : { cols: [nm, num2(i.price), num2(i.qty),
                num2((i.price || 0) * (i.qty || 0))],
              widths: [0.46, 0.18, 0.14, 0.22], size: 24 });
      });
      lines.push({ cols: clean
          ? ['', 'Total items: ' + tq + ' pcs', num2(total)]
          : ['Total Quantity الكمية الكلية', '', num2(tq), num2(total)],
        widths: clean ? [0.14, 0.58, 0.28] : [0.46, 0.18, 0.14, 0.22],
        size: 25, bold: true, tot: true });
      lines.push({ hr: true, size: 16 });
      if (order.discount > 0)
        lines.push({ r: ['Discount الخصم', '-' + num2(order.discount)],
          size: 26, bold: true });
      if ((order.extra || order.extraCharge) > 0)
        lines.push({ r: ['Extra Charge رسوم إضافية',
          num2(order.extra || order.extraCharge)], size: 26, bold: true });
      if (order.deliveryCharge > 0)
        lines.push({ r: ['Delivery Charge رسوم التوصيل',
          num2(order.deliveryCharge)], size: 26, bold: true });
      lines.push({ r: ['Taxable الخاضع للضريبة',
        num2(total / (1 + vatRate / 100))], size: 26 });
      lines.push({ r: ['VAT ' + vatRate + '% ضريبة القيمة المضافة',
        num2(vat)], size: 26 });
      lines.push({ r: ['Payment الدفع', String(order.payment || '') +
        ' — ' + (paid ? 'PAID' : 'NOT PAID')], size: 26, bold: true });
      if (paid && order.received > 0)
        lines.push({ r: ['Received المستلم', num2(order.received)],
          size: 26 });
      if (paid && order.change > 0)
        lines.push({ r: ['Balance / Change الباقي', num2(order.change)],
          size: 26, bold: true });
      lines.push({ r: [rejected ? 'Total الإجمالي'
          : 'Customer paid / Total الإجمالي', num2(total)],
        size: 34, bold: true, big: true });
      if (paid && order.invoice && /^\d{15}$/.test(vatNo) &&
          Q.zatcaQRPayload) {
        var payload = Q.zatcaQRPayload(
          Object.assign({}, order, { vat: vat }), rs);
        if (payload) lines.push({ qr: payload, qrSize: 280 });
      }
      lines.push({ center: 'Thank You شكراً لكم', size: 26, bold: true });
      var footer = rs.footer != null ? rs.footer : rs.receiptFooter;
      if (footer) lines.push({ center: String(footer), size: 24 });
      var name = 'cup-and-go-receipt-' +
        (rejected ? 'rejected-' +
          String(order.onlineOrderId || order.key || 'order').slice(-6)
          : (order.invoice || 'order')) + '.pdf';
      return savePdfBytes(name, pdfFromLines(lines), share);
    } catch (e) { msg(t('sendFailed'), 'err'); return null; }
  }
  function saveReportPdf(title, sections, share) {
    try {
      var bytes = pdfFromLines(reportLines(title, sections));
      var d0 = new Date(), pad = function (n) {
        return String(n).padStart(2, '0'); };
      var stamp = d0.getFullYear() + '-' + pad(d0.getMonth() + 1) +
        '-' + pad(d0.getDate()) + '-' + pad(d0.getHours()) + '-' +
        pad(d0.getMinutes());
      var name = 'cup-and-go-' + title.toLowerCase().replace(/[^a-z0-9]+/g, '-') +
        '-' + stamp + '.pdf';
      return savePdfBytes(name, bytes, share);
    } catch (e) {
      msg(t('sendFailed'), 'err');
      return null;
    }
  }
  function saveReport(title, rows) {
    var allowNiqati = title === 'Close Day';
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
          [{ title: title, closing: merged,
             allowNiqati: allowNiqati }]);
      }
    }
    return saveReportPdf(title,
      [{ rows: rows, allowNiqati: allowNiqati }]);
  }
  function reportDetail(title, rows) {
    openSub(title, '', function (el) {
      el.insertAdjacentHTML('beforeend', rows.map(function (r) {
        if (r.itemRow || r.qtyOnly) {
          return '<h2 style="margin:14px 0 2px">' + esc(r.label) + '</h2>' +
            (Q.optSubLines ? Q.optSubLines(r).map(function (l) {
              return '<div style="font-size:12px;color:#555">\u21b3 ' +
                esc(l.label) + ' \u00d7' + l.qty + '</div>';
            }).join('') : '') +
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
        return closingHTML(t2, closingFromRow(r), only,
          title === 'Close Day');
      }).join('') +
      '<div class="admBtns"><button class="admBtn primary" id="admReportSave">' +
      t('saveDownload') + '</button>' +
      '<button class="admBtn" id="admReportShare">' + t('share') + '</button></div>');
      document.getElementById('admReportSave').onclick = function () { saveReport(title, rows); };
      document.getElementById('admReportShare').onclick = function () {
        saveReportPdf(title, [{ rows: rows,
          allowNiqati: title === 'Close Day' }], true);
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
      var g = groups[key] || (groups[key] = { label: key, orders: 0, cash: 0, card: 0, other: 0, delivery: 0, vat: 0, total: 0, items: [], closing: null });
      ['orders', 'cash', 'card', 'other', 'delivery', 'vat', 'total'].forEach(function (k) { g[k] += r[k] || 0; });
      g.items = mergeItemLists(g.items, r.items);
      g.closing = mergeClosing(g.closing, r.closing || closingFromRow(r));
    });
    var out = Object.keys(groups).sort().reverse().filter(function (k) {
      return k >= from.slice(0, len) && k <= to.slice(0, len);
    }).map(function (k) {
      var g = groups[k];
      ['cash', 'card', 'other', 'delivery', 'vat', 'total'].forEach(function (f) { g[f] = Q.round2(g[f]); });
      return g;
    });
    if (out.length) {
      var tot = { label: t('total'), orders: 0, cash: 0, card: 0, other: 0, delivery: 0, vat: 0, total: 0, items: [], closing: null };
      out.forEach(function (g) { ['orders', 'cash', 'card', 'other', 'delivery', 'vat', 'total'].forEach(function (f) { tot[f] += g[f]; }); tot.items = mergeItemLists(tot.items, g.items); tot.closing = mergeClosing(tot.closing, g.closing); });
      ['cash', 'card', 'other', 'delivery', 'vat', 'total'].forEach(function (f) { tot[f] = Q.round2(tot[f]); });
      out.push(tot);
    }
    return out;
  }
  /* Daily Total cashier frame (yellow/sky, same columns as the
     computer): Cashier / Type Cash-Card / Amount / Received
     Amount / Difference / Total Sum. View only — Close is its
     own button below it in Admin Today Sales. */
  function cashierFrameHTML(closing, dateLabel) {
    var rows = {}, order = [];
    ['shop', 'delivery'].forEach(function (mode) {
      var sec = closing && closing[mode];
      ((sec && sec.cashiers) || []).forEach(function (c) {
        [['Cash', c.cash], ['Card', c.card],
         ['Other', c.other]].forEach(function (kv) {
          if (Math.abs(kv[1] || 0) < 0.005) return;
          var k = c.name + '|' + kv[0];
          if (!rows[k]) {
            rows[k] = { cashier: c.name, type: kv[0], amount: 0 };
            order.push(k);
          }
          rows[k].amount = Q.round2(rows[k].amount + kv[1]);
        });
      });
    });
    var tot = 0;
    var body = order.map(function (k) {
      var r = rows[k]; tot = Q.round2(tot + r.amount);
      return '<tr><td>' + esc(r.cashier) + '</td><td>' +
        ooT(r.type, r.type === 'Cash' ? 'نقداً'
          : r.type === 'Card' ? 'بطاقة' : 'أخرى') +
        '</td><td>' + num2(r.amount) + '</td><td>' + num2(r.amount) +
        '</td><td>0</td></tr>';
    }).join('') || '<tr><td colspan="5" style="text-align:center">' +
      ooT('No sales today yet', 'لا مبيعات اليوم بعد') + '</td></tr>';
    return '<div id="admDailyFrame" style="margin-top:14px;background:#fff;border:1.5px solid #e3cdd4;border-radius:14px;padding:14px">' +
      '<h2 style="margin:0 0 4px">' +
      ooT('Daily Total', 'المجموع اليومي') + '</h2>' +
      '<p class="muted" style="margin:0 0 10px">' +
      ooT('Date', 'التاريخ') + ' ' + esc(dateLabel || today()) + '</p>' +
      '<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:13px">' +
      '<tr>' + [ooT('Cashier', 'الكاشير'), ooT('Type', 'النوع'),
        ooT('Amount', 'المبلغ'),
        ooT('Received Amount', 'المبلغ المستلم'),
        ooT('Difference', 'الفرق')].map(function (h) {
          return '<th style="background:#dcebf7;padding:7px 9px;text-align:left;border:1px solid #c9dcea">' +
            h + '</th>';
        }).join('') + '</tr>' + body +
      '<tr style="background:#fff59d;font-weight:900">' +
      '<td colspan="2" style="text-align:right;padding:6px 9px;border:1px solid #e3e3e3">' +
      ooT('Total Sum', 'المجموع') + '</td>' +
      '<td style="padding:6px 9px;border:1px solid #e3e3e3">' + num2(tot) +
      '</td><td style="padding:6px 9px;border:1px solid #e3e3e3">' +
      num2(tot) + '</td><td style="padding:6px 9px;border:1px solid #e3e3e3">0</td></tr>' +
      '</table></div></div>';
  }
  function reportPage(kind) {
    return function (el) {
      var title = kind.charAt(0).toUpperCase() + kind.slice(1) + ' Report';
      /* Search beside the date, same row (Mohammed 2027-01-02):
         Daily = date + Search; Monthly/Yearly = From, then
         To + Search. Save/Refresh stay below the report. */
      var searchBtn = '<button class="admBtn primary" id="admReportSearch" ' +
        'style="flex:0 0 110px;width:110px;min-width:110px">' +
        t('search') + '</button>';
      var dateRow = function (label, id, value) {
        return '<label>' + esc(label) + '</label>' +
          '<div style="display:flex;gap:8px;align-items:stretch">' +
          '<input id="' + id + '" type="date" value="' + value +
          '" style="flex:1 1 auto;width:auto;min-width:0;height:50px">' +
          searchBtn + '</div>';
      };
      el.insertAdjacentHTML('beforeend',
        (kind === 'daily'
          ? dateRow(t('date'), 'admReportWhen', today())
          : field(ooT('From', 'من'), 'admReportFrom', '2020-01-01', 'date') +
            dateRow(ooT('To', 'إلى'), 'admReportTo', today())) +
        '<p class="muted" id="admReportNote">' + t('phoneOnly') + '</p>' +
        '<div id="admReportSync"></div><div id="admReportBody"></div>' +
        '<div class="admBtns one">' +
        '<button class="admBtn" id="admReportSaveRange">' +
        (kind === 'daily' ? t('saveDownload')
          : t('saveAll')) + '</button></div>' +
        '<div class="admBtns one">' +
        '<button class="admBtn" id="admReportRefresh">Refresh</button></div>');
      var lastRows = [];
      var monthlyOpen = false;
      function draw(rows, note) {
        lastRows = rows;
        var body = document.getElementById('admReportBody');
        if (kind === 'monthly' && rows.length) {
          /* Months under an arrow, same as computer (Mohammed
             2027-01-02): dates stay on top, month rows (each
             View + Save) come below only when the arrow is
             tapped. Open state survives redraws on this page. */
          body.innerHTML =
            '<button class="admBtn" id="admMonthlyArrow" ' +
            'style="width:100%;display:flex;justify-content:space-between;' +
            'font-weight:900;margin-bottom:10px"><span>' +
            ooT('Months', 'الأشهر') + '</span><span>' +
            (monthlyOpen ? '▾' : '▸') + '</span></button>' +
            '<div id="admMonthlyList"' +
            (monthlyOpen ? '' : ' style="display:none"') + '>' +
            reportList(rows, title) + '</div>';
          document.getElementById('admMonthlyArrow').onclick =
            function () { monthlyOpen = !monthlyOpen; draw(lastRows); };
        } else {
          body.innerHTML = reportList(rows, title);
        }
        if (note) document.getElementById('admReportNote').textContent = note;
      }
      function compute() {
        var orders = paidOrders();
        var dateOf = function (o) { return o.date || new Date(o.ts + 3 * 3600 * 1000).toISOString().slice(0, 10); };
        if (kind === 'daily') {
          /* Daily Report = reports only (Mohammed 2027-01-02):
             one row for the searched date, View + Save beside it,
             same style as Monthly/Yearly. Today's selling + the
             cashier frame + Close live in Today Sales. */
          var when = val('admReportWhen') || today();
          var day = orders.filter(function (o) { return dateOf(o) === when; });
          draw([Object.assign({ label: when, items: itemsOfOrders(day),
            closing: closingOfOrders(day) }, summarize(day))]);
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
        /* Shop reports blob is Admin-only in rules and needs the
           staff session (device-account session after pairing is
           denied). Ensure it, and NEVER swallow a failure: the
           page said silent empty after app-data clear. */
        var reportReady = live.ensureStaffSession
          ? live.ensureStaffSession() : Promise.resolve(true);
        var reportSource = reportReady.then(function () {
          return (live.adapter && live.adapter.getReport)
            ? live.adapter.getReport(kind, {})
            : (live.transport.getReports ? live.transport.getReports() : null);
        });
        if (reportSource && reportSource.then) {
          reportSource.then(function (r) {
            clearSyncError('admReportSync');
            if (!r) {
              showSyncError('admReportSync',
                new Error('no shop reports published yet'),
                'reports', compute);
              return;
            }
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
              var grand = null;
              if (Array.isArray(dayRows)) {
                grand = dayRows.filter(function (row) {
                  return row.label === 'Grand';
                })[0] || dayRows[dayRows.length - 1] || null;
              }
              var oldDay = archDay(when2);
              if (oldDay) {
                var base = grand || { label: 'Grand', orders: 0, cash: 0,
                  card: 0, delivery: 0, vat: 0, total: 0 };
                var baseClosing = base.closing || closingFromRow(base);
                grand = Object.assign({}, base);
                ['orders', 'cash', 'card', 'total'].forEach(function (k) {
                  grand[k] = Q.round2((grand[k] || 0) + oldDay[k]);
                });
                grand.items = mergeItemLists(grand.items, oldDay.items);
                grand.closing = mergeClosing(baseClosing, oldDay.closing);
              }
              if (grand) {
                grand = Object.assign({}, grand, { label: when2 });
                draw([grand], ooT('Shop computer', 'كمبيوتر المحل'));
              }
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
              if (crows.length) draw(crows, ooT('Shop computer', 'كمبيوتر المحل'));
            }
          }).catch(function (e) {
            showSyncError('admReportSync', e, 'reports', compute);
          });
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
      historyRefreshReports = compute;
      if (live.restoreHistory) live.restoreHistory();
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
  /* Privacy move (2026-12-19): blockedCustomers + driverControl are
     moving out of world-readable /publicSettings into staff-only
     /privateSettings. Every write below still writes the legacy
     public path (so un-updated phones/computer keep working) and
     ALSO mirrors to the private path as a separate best-effort call
     — never in the same atomic PATCH, so before the new Firebase
     rules are published the mirror simply fails quietly and the
     real save is unaffected. An unblock mirrors a blocked:false
     tombstone (newest 'at' wins on every reader) so a stale private
     copy can never resurrect a block. Reads merge both copies.
     Once every device is updated and the rules are live, the
     public copies can be removed and nothing here changes. */
  function privMirror(method, path, value) {
    try {
      if (!live.transport || !live.transport._db)
        return Promise.resolve(false);
      return live.transport._db(method, path, value)
        .then(function () { return true; })
        .catch(function () { return false; });
    } catch (e) { return Promise.resolve(false); }
  }
  function mergeBlockedMaps(a, b) {
    var out = {}, at = {};
    [a, b].forEach(function (m) {
      if (m && typeof m === 'object')
        Object.keys(m).forEach(function (k) {
          var v = m[k], t = (v && typeof v === 'object')
            ? (Number(v.at) || 0) : 0;
          if (at[k] === undefined || t >= at[k]) {
            at[k] = t;
            if (v && typeof v === 'object' && v.blocked === false)
              delete out[k];
            else out[k] = v;
          }
        });
    });
    return out;
  }
  function newestDriverControl(a, b) {
    var best = null;
    [a, b].forEach(function (v) {
      if (v && typeof v === 'object' && v.flags &&
          typeof v.flags === 'object' &&
          (!best || (Number(v.updatedAt) || 0) >=
            (Number(best.updatedAt) || 0))) best = v;
    });
    return best;
  }
  var ooCache = [], ooRaw = {}, ooBusy = {}, ooFilter = 'on_the_way';
  /* Live driver tracking (2026-12-30): while THIS phone has an
     on-the-way delivery order (max running limit is 2, one watch
     serves both), share GPS as order.driverLoc {lat,lng,at} via
     PATCH customerOrders/<key>, throttled to ~5s or a 15m move.
     Permission denied / no GPS NEVER blocks the order: it still
     goes on the way and the customer side interpolates. Sharing
     stops when no on-the-way order remains (Delivered), and
     resumes by itself if the app is reopened mid-delivery
     (ooGeoSync runs on every order merge / alert render).
     Only a logged-in employee (driver) phone shares — never the
     Admin/owner phone that merely views the same orders, never
     on the PIN screen after logout (authMode), and only for an
     order THIS phone tapped On the way for (device claim below):
     another phone with the same driver ID never adopts it. */
  var ooGeo = { watchId: null, state: 'idle', keys: {},
    lastWriteAt: 0, lastLoc: null, sentKeys: {} };
  /* Device claim (2027-01-01): {orderKey: {by, at}} recorded on
     THIS phone at the On-the-way tap, persisted so reopening the
     app mid-delivery resumes sharing for the same driver. No
     claim = no sharing, however the order got on the way. Logout
     clears every claim (ooGeoLogout). */
  var ooGeoClaims = (function () {
    try {
      var v = JSON.parse(localStorage.getItem('cngGeoClaims') || '{}');
      return (v && typeof v === 'object' && !Array.isArray(v)) ? v : {};
    } catch (e) { return {}; }
  })();
  function ooGeoSaveClaims() {
    try {
      localStorage.setItem('cngGeoClaims', JSON.stringify(ooGeoClaims));
    } catch (e) {}
  }
  function ooGeoStatusText() {
    if (ooGeo.state === 'sharing')
      return ooT('Live location: sharing',
        'الموقع المباشر: تتم المشاركة');
    if (ooGeo.state === 'denied')
      return ooT('Live location: permission off — order still on the way',
        'الموقع المباشر: الإذن متوقف — الطلب في الطريق');
    if (ooGeo.state === 'unavailable')
      return ooT('Live location: not available — order still on the way',
        'الموقع المباشر: غير متاح — الطلب في الطريق');
    return ooT('Live location: waiting for GPS…',
      'الموقع المباشر: بانتظار تحديد الموقع…');
  }
  function ooGeoPaint() {
    var txt = ooGeoStatusText();
    document.querySelectorAll('[data-oo-geo]').forEach(function (el) {
      el.textContent = txt;
    });
  }
  function ooGeoStatusHTML(o) {
    /* Status line only on the claiming phone — another phone
       viewing the same order is not sharing its location. */
    if (!OO.isOnTheWay(o) || !OO.geoClaimKeys ||
        !OO.geoClaimKeys([o], ooGeoClaims, ui.getUser()).length)
      return '';
    return '<div data-oo-geo="' + esc(o.key) + '" style="margin-top:8px;' +
      'text-align:center;font-size:13px;font-weight:800;color:#065f43">' +
      esc(ooGeoStatusText()) + '</div>';
  }
  function ooGeoDriverPhone() {
    var u = ui.getUser();
    /* authMode = PIN/pair screen: after logout (and before the
       first PIN) currentUser still holds an employee, so role
       alone must never start/keep GPS sharing. */
    var authMode = !!(document.body && document.body.classList &&
      document.body.classList.contains('authMode'));
    var enabled = (u && u.role === 'employee' && live.driverEnabled)
      ? live.driverEnabled(u.name, u.role) : undefined;
    if (OO && OO.canShareDriverGeo)
      return OO.canShareDriverGeo(u,
        { authMode: authMode, driverEnabled: enabled });
    return !authMode && !!(u && u.role === 'employee' &&
      enabled !== false);
  }
  function ooGeoStopWatch() {
    if (ooGeo.watchId != null && navigator.geolocation) {
      try { navigator.geolocation.clearWatch(ooGeo.watchId); }
      catch (e) {}
    }
    ooGeo.watchId = null;
  }
  function ooGeoWrite(loc) {
    /* Re-check at write time: a fix landing after logout / Admin
       login must not write this phone's location. */
    if (!ooGeoDriverPhone()) { ooGeoSync(); return; }
    if (!live.transport || !live.transport._db) return;
    var keys = Object.keys(ooGeo.keys);
    if (!keys.length) return;
    ooGeo.lastWriteAt = Date.now(); ooGeo.lastLoc = loc;
    keys.forEach(function (k) { ooGeo.sentKeys[k] = 1; });
    var ok = 0, done = 0;
    keys.forEach(function (k) {
      live.transport._db('PATCH', 'customerOrders/' + k,
        { driverLoc: loc }).then(function (r) {
          if (r && r.ok) ok++;
        }).catch(function () {}).then(function () {
          if (++done === keys.length && Object.keys(ooGeo.keys).length) {
            /* GPS fine but write refused (offline/rules): say
               waiting, keep watching, retry on the next fix. */
            ooGeo.state = ok ? 'sharing' : 'waiting';
            ooGeoPaint();
          }
        });
    });
  }
  function ooGeoOnFix(pos) {
    var c = pos && pos.coords;
    if (!c || !isFinite(c.latitude) || !isFinite(c.longitude)) return;
    if (!Object.keys(ooGeo.keys).length) { ooGeoSync(); return; }
    ooGeo.state = 'sharing'; ooGeoPaint();
    var loc = { lat: c.latitude, lng: c.longitude, at: Date.now() };
    var moved = ooGeo.lastLoc && OO.haversineM
      ? OO.haversineM(ooGeo.lastLoc, loc) : null;
    var newKey = Object.keys(ooGeo.keys).some(function (k) {
      return !ooGeo.sentKeys[k]; });
    if (!newKey && ooGeo.lastLoc &&
        Date.now() - ooGeo.lastWriteAt < 5000 &&
        !(moved != null && moved >= 15)) return;
    ooGeoWrite(loc);
  }
  function ooGeoOnError(err) {
    if (err && err.code === 1) { /* permission denied */
      ooGeo.state = 'denied'; ooGeoStopWatch();
    } else if (ooGeo.state !== 'sharing') {
      ooGeo.state = 'waiting'; /* no fix yet; watch keeps trying */
    }
    ooGeoPaint();
  }
  /* Reconcile sharing keys with the live order cache and start /
     stop the single GPS watch. force=true only on the driver's
     own On-the-way tap, so a denied permission is re-asked then,
     not on every stream event. */
  function ooGeoSync(force) {
    if (!OO) return;
    if (!ooGeoDriverPhone()) {
      ooGeo.keys = {}; ooGeo.sentKeys = {};
      ooGeoStopWatch();
      if (ooGeo.state !== 'denied') ooGeo.state = 'idle';
      return;
    }
    if (OO.pruneGeoClaims) {
      var pruned = OO.pruneGeoClaims(ooGeoClaims, ooCache, Date.now());
      if (JSON.stringify(pruned) !== JSON.stringify(ooGeoClaims)) {
        ooGeoClaims = pruned; ooGeoSaveClaims();
      }
    }
    /* Adopt ONLY orders this phone claimed at its own On-the-way
       tap (same driver) — never every on-the-way order in cache,
       so a second login of the same driver ID cannot hijack. */
    var onWay = {};
    (OO.geoClaimKeys
      ? OO.geoClaimKeys(ooCache, ooGeoClaims, ui.getUser()) : [])
      .forEach(function (k) { onWay[k] = 1; });
    Object.keys(ooGeo.keys).forEach(function (k) {
      if (!onWay[k] && !(ooGeo.keys[k] > Date.now() &&
          ooGeoClaims[k])) {
        delete ooGeo.keys[k]; delete ooGeo.sentKeys[k];
      }
    });
    Object.keys(onWay).forEach(function (k) {
      if (!ooGeo.keys[k]) ooGeo.keys[k] = 1;
    });
    if (!Object.keys(ooGeo.keys).length) {
      ooGeoStopWatch(); ooGeo.state = 'idle';
      ooGeo.lastLoc = null; ooGeo.lastWriteAt = 0;
      ooGeoPaint(); return;
    }
    if (ooGeo.watchId != null) return;
    if (ooGeo.state === 'denied' && !force) { ooGeoPaint(); return; }
    if (!navigator.geolocation || !navigator.geolocation.watchPosition) {
      ooGeo.state = 'unavailable'; ooGeoPaint(); return;
    }
    ooGeo.state = 'waiting'; ooGeoPaint();
    try {
      ooGeo.watchId = navigator.geolocation.watchPosition(
        ooGeoOnFix, ooGeoOnError,
        { enableHighAccuracy: true, maximumAge: 3000, timeout: 20000 });
    } catch (e) {
      ooGeo.watchId = null; ooGeo.state = 'unavailable'; ooGeoPaint();
    }
  }
  /* Driver tapped On the way: start sharing NOW (permission
     prompt in parallel with the status save — never blocks it).
     Pending-until covers the gap before the cache shows the
     order on the way; a failed save removes the key again. */
  function ooGeoStartFor(key) {
    if (!ooGeoDriverPhone()) return;
    ooGeoClaims[key] = { by: ui.getUser().name, at: Date.now() };
    ooGeoSaveClaims();
    ooGeo.keys[key] = Date.now() + 60000;
    ooGeoSync(true);
    /* Second on-the-way order while already sharing: send the
       last known fix to it at once, don't wait for movement. */
    if (ooGeo.watchId != null && ooGeo.lastLoc)
      ooGeoWrite({ lat: ooGeo.lastLoc.lat, lng: ooGeo.lastLoc.lng,
        at: Date.now() });
  }
  function ooGeoStopFor(key) {
    delete ooGeo.keys[key]; delete ooGeo.sentKeys[key];
    delete ooGeoClaims[key]; ooGeoSaveClaims();
    ooGeoSync();
  }
  /* Logout: stop the watch and clear every claim on this phone,
     so a logged-out shop phone never keeps sharing and a later
     login here does not resume another session's orders. */
  function ooGeoLogout() {
    ooGeo.keys = {}; ooGeo.sentKeys = {};
    ooGeoClaims = {}; ooGeoSaveClaims();
    ooGeoStopWatch();
    ooGeo.state = 'idle'; ooGeo.lastLoc = null; ooGeo.lastWriteAt = 0;
    ooGeoPaint();
  }
  /* Ready seen/Later survive reopen (audit bug 15): reopening the
     app must not re-speak / re-pop a Ready order already seen or
     snoozed. Pruned to the newest 200 keys. */
  function ooLoadMarks(key) {
    try {
      var v = JSON.parse(localStorage.getItem(key) || '{}');
      return (v && typeof v === 'object') ? v : {};
    } catch (e) { return {}; }
  }
  function ooSaveMarks(key, map) {
    var keys = Object.keys(map);
    if (keys.length > 200) keys.sort(function (a, b) {
      return (map[a] || 0) - (map[b] || 0);
    }).slice(0, keys.length - 200).forEach(function (k) {
      delete map[k];
    });
    try { localStorage.setItem(key, JSON.stringify(map)); } catch (e) {}
  }
  var ooSeen = ooLoadMarks('cngDriverReadySeen');
  var ooPopupKey = null, ooPopupSig = '';
  var ooPopupLater = ooLoadMarks('cngDriverReadyLater');
  var ooReportMode = 'day';
  var ooDay = OO ? OO.dayKey(Date.now()) : '';
  var ooDeliveryOn = true, ooDeliveryMsg = '';
  var ooDeliveryBusy = false, ooDeliveryLocalAt = 0, ooMsgBusy = false;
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
  /* Member pill beside customer name (approved sample): shared
     helper, current language only, '' for normal/guest/old. */
  function ooMemberBadge(o) {
    return (OO && OO.memberBadge)
      ? OO.memberBadge(o, ui.getLang() === 'ar') : '';
  }
  function ooUserName() { var u = ui.getUser(); return (u && u.name) || 'Cashier'; }
  /* Important-button writes ensure the staff/driver session first
     and are time-boxed, so a tap never dies silently on a dropped
     session or a hung request (computer delivery switch, 2027-01-01). */
  function ooEnsureSession() {
    var f = live.ensureDriverSession || live.ensureStaffSession;
    return f ? f().catch(function () { return false; })
             : Promise.resolve(true);
  }
  function ooTimedWrite(work) {
    return Promise.race([Promise.resolve().then(work),
      new Promise(function (_, rej) {
        setTimeout(function () { rej(new Error('timeout')); }, 12000);
      })]);
  }
  function ooRebuild() {
    ooCache = Object.keys(ooRaw).map(function (k) {
      return OO.normalize(k, ooRaw[k]);
    }).filter(Boolean).sort(function (a, b) { return b.ts - a.ts; });
    return ooCache;
  }
  function ooStatusRank(raw) {
    var st = String((raw && raw.status) || '');
    if (st === 'completed' || st === 'cancelled') return 4;
    if (raw && raw.sentToDriver) return 3;
    if (st === 'ready') return 2;
    if (st === 'preparing') return 1;
    return 0;
  }
  function ooMergeRaw(map) {
    var changed = false;
    Object.keys(map || {}).forEach(function (k) {
      if (!map[k] || typeof map[k] !== 'object') return;
      var cur = ooRaw[k];
      /* No status regression (audit bug 16): a late/stale snapshot
         must never move a delivered/rejected order back to Ready
         (popup + voice again) or overwrite a newer statusAt. */
      if (cur && typeof cur === 'object') {
        var curAt = Number(cur.statusAt || cur.updatedAt || 0);
        var newAt = Number(map[k].statusAt || map[k].updatedAt || 0);
        if (ooStatusRank(cur) > ooStatusRank(map[k]) &&
            !(newAt > curAt && ooStatusRank(map[k]) >= 4)) return;
        if (curAt && newAt && newAt < curAt) return;
      }
      if (JSON.stringify(ooRaw[k]) !== JSON.stringify(map[k])) {
        ooRaw[k] = map[k]; changed = true;
      }
    });
    if (changed) ooRebuild();
    ooGeoSync();
    return changed;
  }
  /* days=40 full report fetch; days=3 light safety check. Merges
     into ooRaw so a light fetch never drops older history. */
  var ooFetchWork = null; /* {full, promise, token} */
  function ooFetch(days) {
    if (!OO || !live.transport || !live.transport._get)
      return Promise.resolve(ooCache);
    /* Single-flight BY RANGE + hard timeout (audit bug 16): a
       40-day report fetch must never be answered by an in-flight
       3-day light fetch (or vice versa); it queues behind it.
       A timed-out fetch is cancelled: its late result must not
       merge over fresher data. Next poll retries fresh. */
    var full = !days || days >= 40;
    if (ooFetchWork) {
      if (ooFetchWork.full || !full) return ooFetchWork.promise;
      return ooFetchWork.promise.then(function () {
        return ooFetch(days);
      });
    }
    var token = { cancelled: false };
    var work = ooFetchNow(days, token);
    var promise = Promise.race([work, new Promise(function (res) {
      setTimeout(function () { token.cancelled = true; res(ooCache); },
        12000);
    })]).then(function (r) {
      if (ooFetchWork && ooFetchWork.promise === promise)
        ooFetchWork = null;
      return r;
    }, function () {
      if (ooFetchWork && ooFetchWork.promise === promise)
        ooFetchWork = null;
      return ooCache;
    });
    ooFetchWork = { full: full, promise: promise, token: token };
    return promise;
  }
  function ooFetchNow(days, token) {
    var full = !days || days >= 40;
    var ready = (live.ensureDriverSession || live.ensureStaffSession)
      ? (live.ensureDriverSession || live.ensureStaffSession)()
          .catch(function () { return false; })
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
        live.transport._get('publicSettings/itemOff').catch(function () { return null; }),
        live.transport._get('privateSettings/blockedCustomers').catch(function () { return null; })
      ]);
    }).then(function (r) {
      if (token && token.cancelled) return ooCache;
      if (r[2] !== null && r[2] !== undefined && !ooDeliveryBusy &&
          Date.now() - ooDeliveryLocalAt > 10000)
        ooDeliveryOn = r[2] !== false;
      if (typeof r[3] === 'string') ooDeliveryMsg = r[3];
      if ((r[4] && typeof r[4] === 'object') ||
          (r[6] && typeof r[6] === 'object'))
        ooBlocked = mergeBlockedMaps(r[4], r[6]);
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
      ready: ooT('ON THE WAY', 'في الطريق'), on_the_way: ooT('ON THE WAY', 'في الطريق'),
      completed: ooT('DELIVERED', 'تم التوصيل'),
      cancelled: ooT('CANCELLED', 'ملغي') }[s] || s;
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
    sale.invoice = rejected ? null : (o.invoice || null);
    sale.ticketNo = o.ticketNo || null;
    sale.paid = !rejected;
    /* Rejected truth on the receipt itself (audit bug 17), plus the
       clean-receipt order number / customer name / note fields. */
    sale.rejected = rejected;
    sale.status = rejected ? 'cancelled' : sale.status;
    sale.rejectReason = o.rejectReason || '';
    sale.rejectReasonText = o.rejectText ? o.rejectText
      : o.rejectReason
      ? (OO.orderRejectLabel ? OO.orderRejectLabel(o, 'en')
          : OO.rejectReasonLabel(o.rejectReason, 'en')) + ' / ' +
        (OO.orderRejectLabel ? OO.orderRejectLabel(o, 'ar')
          : OO.rejectReasonLabel(o.rejectReason, 'ar')) : '';
    sale.onlineOrderKey = o.key;
    sale.onlineOrderId = o.onlineOrderId || o.key;
    sale.customerName = o.customerName || '';
    sale.customerNote = o.customerNote || '';
    sale.fulfillment = o.fulfillment || sale.fulfillment;
    var order = Object.assign({}, sale, { paid: !rejected });
    openSub(ooT('Online Order', 'طلب إلكتروني') + ' #' + OO.shortId(o),
      ooDisplayStatus(o) + ' \u2022 SAR ' + o.total.toFixed(2),
      function (el2) {
        el2.insertAdjacentHTML('beforeend',
          '<div class="admMsg" id="admMsg"></div>' +
          (rejected ? '<p class="muted"><b>' +
            ooT('REJECTED', 'مرفوض') + '</b>' +
            (o.rejectReason ? ' \u2022 ' + esc(OO.orderRejectLabel
              ? OO.orderRejectLabel(o, ui.getLang())
              : OO.rejectReasonLabel(o.rejectReason, ui.getLang())) : '') + '</p>' : '') +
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
  /* Prominent cash-note banner (Mohammed 2026-12-17): total SAR 50,
     customer note SAR 100 -> driver must SEE he takes SAR 50 change
     with him and gives it to the customer. Only when the cash note
     is above the total; exact cash and card show nothing. This card
     is the driver list card AND the driver Ready popup card. */
  function ooChangeBanner(o) {
    if (o.paymentMethod !== 'Cash') return '';
    var due = OO.cashDue(o);
    if (due.exact || !(due.change > 0)) return '';
    var pickup = o.fulfillment === 'pickup';
    return '<div style="margin-top:10px;background:#e9f7ee;' +
      'border:2px solid #0a7a55;border-radius:14px;padding:11px 12px;' +
      'text-align:center;color:#065f43;line-height:1.5">' +
      '<div style="font-size:16px;font-weight:900">' +
      ooT('💵 Customer pays SAR ' + due.received.toFixed(2),
          '💵 العميل يدفع ' + due.received.toFixed(2) + ' ريال') + '</div>' +
      '<div style="font-size:17px;font-weight:900;color:#7a1226">' +
      (pickup
        ? ooT('Give change SAR ' + due.change.toFixed(2) + ' to customer',
              'أعطِ الباقي ' + due.change.toFixed(2) + ' ريال للعميل')
        : ooT('Take change SAR ' + due.change.toFixed(2) +
              ' with you — give to customer',
              'خذ الباقي ' + due.change.toFixed(2) +
              ' ريال معك — أعطه للعميل')) +
      '</div></div>';
  }
  var ooCardStyle = 'background-color:#fff;background-image:repeating-linear-gradient(90deg,rgba(122,18,38,.045) 0 1px,transparent 1px 26px);' +
    'border:1.5px solid rgba(201,162,75,.75);border-radius:18px;padding:14px;margin:0 0 12px;' +
    'box-shadow:0 10px 26px rgba(58,13,21,.10);color:#3a0d15;text-align:start';
  /* House photo (Mohammed 2026-12-16): customer photo link goes
     DIRECTLY to the driver — thumbnail + tap-to-open in the Ready
     popup card, the order list card and the early alert, so the
     driver can recognise the house. https only. */
  function ooHousePhoto(o) {
    var u = String((o && o.housePhotoUrl) || '');
    if (!/^https:\/\//i.test(u)) return '';
    return '<a target="_blank" rel="noopener" href="' + esc(u) + '" ' +
      'style="display:block;margin-top:8px;text-decoration:none">' +
      '<img src="' + esc(u) + '" alt="" loading="lazy" ' +
      'style="display:block;width:100%;max-height:180px;object-fit:cover;' +
      'border-radius:14px;border:1.5px solid rgba(201,162,75,.8)">' +
      '<span style="display:block;margin-top:5px;color:#0a7a55;' +
      'font-weight:900;font-size:14px">📷 ' +
      ooT('House photo — tap to open', 'صورة المنزل — اضغط للفتح') +
      '</span></a>';
  }

 /* Customer-note translation (Mohammed 2026-12-16): Arabic note
    -> Bangla FIRST, then English, under the original note in the
    popup/card. Display-only for the shop; receipt and order data
    keep the customer's original note untouched. Auto-loads when
    the card renders; buttons retry/highlight. data-no-i18n so the
    EN/AR language sweep never rewrites the translation. */
 var ooNoteTr={};
 function ooNoteTrState(o){
  var st=ooNoteTr[o.key];
  if(!st||st.note!==o.customerNote)
   st=ooNoteTr[o.key]={note:o.customerNote,sel:'bn',
    bn:{st:'idle',text:''},en:{st:'idle',text:''}};
  return st;
 }
 function ooNoteTrLine(st,lang){
  var r=st[lang],label=lang==='bn'?'বাংলা':'English';
  if(r.st==='ok')return '<div><b>'+label+':</b> '+esc(r.text)+'</div>';
  if(r.st==='loading')return '<div><b>'+label+':</b> '+
   (lang==='bn'?'অনুবাদ হচ্ছে…':'Translating…')+'</div>';
  if(r.st==='err')return '<div style="color:#b3261e"><b>'+label+':</b> '+
   (lang==='bn'?'অনুবাদ হয়নি — ইন্টারনেট দেখে আবার বাটনে চাপ দিন'
    :'Could not translate — check internet, tap again')+'</div>';
  return '';
 }
 function ooNoteTrInner(o){
  var st=ooNoteTrState(o),langs=OO.noteTranslateLangs(o.customerNote);
  function btn(lang,label){
   var on=st.sel===lang;
   return '<button type="button" data-oo-tr="'+lang+'" data-k="'+esc(o.key)+
    '" style="padding:7px 16px;border-radius:999px;cursor:pointer;'+
    'font-size:14px;font-weight:900;border:1.5px solid '+
    (on?'#7a1226':'rgba(122,18,38,.35)')+';background:'+
    (on?'linear-gradient(135deg,#7a1226,#a31636)':'#fff')+';color:'+
    (on?'#fff':'#7a1226')+'">'+label+'</button>';
  }
  return '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">'+
   '<span style="font-weight:900;font-size:13px">'+
   ooT('Translate:','ترجمة:')+'</span>'+
   btn('bn','বাংলা')+(langs.indexOf('en')>-1?btn('en','English'):'')+'</div>'+
   '<div style="margin-top:7px;font-size:15px;font-weight:800;'+
   'line-height:1.55;color:#065f43">'+ooNoteTrLine(st,'bn')+
   (langs.indexOf('en')>-1?ooNoteTrLine(st,'en'):'')+'</div>';
 }
 function ooNoteTrPaint(key){
  var st=ooNoteTr[key];if(!st)return;
  document.querySelectorAll('[data-note-tr-box]').forEach(function(b){
   if(b.dataset.noteTrBox===key)
    b.innerHTML=ooNoteTrInner({key:key,customerNote:st.note});
  });
 }
 function ooNoteTrLoad(o,lang){
  var st=ooNoteTrState(o);
  if(st[lang].st==='loading'||st[lang].st==='ok')
   return Promise.resolve();
  st[lang].st='loading';ooNoteTrPaint(o.key);
  return OO.translateNote(o.customerNote,lang).then(function(text){
   st[lang]={st:'ok',text:text};
  }).catch(function(){st[lang]={st:'err',text:''};})
   .then(function(){ooNoteTrPaint(o.key);});
 }
 function ooNoteTrHTML(o){
  if(!o.customerNote||!OO.noteTranslateLangs(o.customerNote).length)
   return '';
  var st=ooNoteTrState(o);
  if(st.bn.st==='idle')
   ooNoteTrLoad(o,'bn').then(function(){
    if(OO.noteTranslateLangs(o.customerNote).indexOf('en')>-1)
     ooNoteTrLoad(o,'en');
   });
  return '<div data-no-i18n data-note-tr-box="'+esc(o.key)+
   '" style="flex-basis:100%;width:100%;box-sizing:border-box;'+
   'background:#e9f7ee;border:1.5px solid rgba(10,122,85,.45);'+
   'border-radius:14px;padding:10px 12px;text-align:start">'+
   ooNoteTrInner(o)+'</div>';
 }
 document.addEventListener('click',function(e){
  var b=e.target.closest&&e.target.closest('[data-oo-tr]');if(!b)return;
  var st=ooNoteTr[b.dataset.k];if(!st)return;
  st.sel=b.dataset.ooTr;
  if(st[st.sel].st==='err')st[st.sel]={st:'idle',text:''};
  ooNoteTrPaint(b.dataset.k);
  ooNoteTrLoad({key:b.dataset.k,customerNote:st.note},st.sel);
 });
  function ooCard(o, adminView, hideCountdown) {
    var items = o.items.map(function (i) {
      return '<div class="admKV" style="display:flex;justify-content:space-between;gap:12px;padding:7px 0;border-bottom:1px solid #f0dde2"><span style="flex:1;min-width:0"><b>' + i.qty + ' ×</b> ' + esc(i.name) +
        (i.options.length ? '<br><small>' + esc(i.options.join(' + ')) + '</small>' : '') +
        (i.note ? '<br><small>' + esc(i.note) + '</small>' : '') +
        '</span><b style="flex:none;white-space:nowrap">' + (i.price * i.qty).toFixed(2) + '</b></div>';
    }).join('');
    var meta = '<div style="font-size:13px;color:#4a3438;line-height:1.7">' +
      '<span style="display:inline-flex;align-items:center;flex-wrap:wrap;' +
      'min-width:0;max-width:100%">' + ooT('Customer', 'العميل') +
      ':&nbsp;<b style="min-width:0;overflow:hidden;text-overflow:ellipsis;' +
      'white-space:nowrap;max-width:min(240px,58vw)">' +
      esc(o.customerName || '—') + '</b>' + ooMemberBadge(o) + '</span>' +
      /* Call/Location buttons above already carry phone+location
         (Mohammed 2026-12-31): no duplicate under the name on the
         driver card; Admin card (no buttons) keeps them. */
      (adminView && o.customerPhone ? ' • <a href="tel:' + esc(o.customerPhone) +
        '" style="color:#0a7a55;font-weight:900;text-decoration:none">' +
        esc(o.customerPhone) + '</a>' : '') +
      (o.address ? '<br>' + esc(o.address) : '') +
      (adminView && o.location ? ' • <a target="_blank" href="https://maps.google.com/?q=' +
        o.location.lat + ',' + o.location.lng +
        '" style="color:#0a7a55;font-weight:900;text-decoration:none">' +
        ooT('Location', 'الموقع') + '</a>' : '') +
      (o.customerNote ? '<br>' + ooT('Note', 'ملاحظة') + ': <b>' +
        esc(o.customerNote) + '</b>' + ooNoteTrHTML(o) : '') +
      ooHousePhoto(o) +
      (o.invoice ? '<br>' + ooT('Invoice', 'فاتورة') + ' <b>#' + o.invoice + '</b>' : '') +
      (o.rejectReason ? '<br>' + ooT('Reject reason', 'سبب الرفض') + ': <b>' +
        esc(OO.orderRejectLabel ? OO.orderRejectLabel(o, ui.getLang())
          : OO.rejectReasonLabel(o.rejectReason, ui.getLang())) + '</b>' : '') +
      '</div>';
    var btns = '';
    /* Driver card (Mohammed 2026-12-15 03:31): On the way, then
       Delivered — the ONLY two buttons mobile ever shows for an
       online order. No Accept/Reject/Ready/Collected here; those
       are shop-computer buttons. Pickup never reaches this card
       (driverVisible filter), Admin card has no buttons at all. */
    if (!adminView && OO.driverVisible(o) && o.status !== 'completed') {
      /* Driver minutes (Mohammed 2026-12-31): NO countdown
         before On the way — preparing time is the shop's.
         His 15 + extra starts only at his On-the-way tap;
         before that only the status line shows. */
      var cd0 = OO.driverCountdown(o, Date.now(), 15);
      var stLbl = OO.isOnTheWay(o)
        ? ooT('On the way to customer', 'في الطريق إلى العميل')
        : o.status === 'ready'
          ? ooT('Ready — tap On the way when you leave',
                'جاهز — اضغط في الطريق عند المغادرة')
          : ooT('Shop is preparing — wait for Ready',
                'المتجر يجهّز الطلب — انتظر الجاهزية');
      btns = hideCountdown ? '' : !cd0.started
        ? '<div style="margin-top:10px;text-align:center;background:#fdf6f3;' +
          'border:1.5px solid rgba(201,162,75,.6);border-radius:14px;' +
          'padding:9px 10px"><small style="color:#7a6a6e;font-weight:900;' +
          'font-size:13px">' + stLbl + ' • ' +
          ooT(cd0.totalMin + ' min starts when you tap On the way',
              cd0.totalMin + ' دقيقة تبدأ عند الضغط على في الطريق') +
          '</small></div>'
        : '<div data-oo-countdown="' + cd0.deadline +
        '" data-oo-total="' + (cd0.totalMin * 60000) +
        '" style="margin-top:10px;text-align:center;background:#fdf6f3;' +
        'border:1.5px solid rgba(201,162,75,.6);border-radius:14px;' +
        'padding:8px 10px"><div data-oo-cd-label style="font-size:30px;' +
        'font-weight:900;line-height:1.1;color:#065f43">' +
        OO.countdownLabel(cd0.remainingMs) + '</div>' +
        '<div style="height:7px;border-radius:999px;background:#f0dde2;' +
        'overflow:hidden;margin-top:5px"><div data-oo-cd-bar style="' +
        'height:100%;width:100%;border-radius:999px;background:#0a7a55;' +
        'transition:width 1s linear"></div></div>' +
        '<small style="color:#7a6a6e;font-weight:800">' +
        ooT('minutes left to reach customer',
            'الدقائق المتبقية للوصول إلى العميل') +
        ' • ' + stLbl + '</small></div>';
      if (o.status === 'ready' && !o.sentToDriver)
        btns += '<div class="admBtns one"><button class="admBtn" data-oo="ontheway" data-k="' +
          esc(o.key) + '" style="background:linear-gradient(135deg,#0a7a55,#065f43);color:#fff;border:0">' +
          ooT('On the way', 'في الطريق') + '</button></div>';
      else if (OO.isOnTheWay(o))
        btns += '<div class="admBtns one"><button class="admBtn" data-oo="delivered" data-k="' +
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
      '</div>' +
      /* New vs returning + Call/Location (Mohammed 2026-12-31,
         approved sample): driver card + Ready popup (same card),
         Admin card unchanged. */
      (!adminView && OO.customerKindSmall
        ? '<div style="margin:0 0 8px">' +
          OO.customerKindSmall(o, ui.getLang() === 'ar') + '</div>' +
          OO.callLocationButtons(o, ui.getLang() === 'ar') : '') +
      items +
      (o.discount ? '<div class="admKV" style="display:flex;justify-content:space-between;gap:12px;padding:7px 0"><span style="flex:1;min-width:0">' + ooT('Discount', 'خصم') +
        '</span><b style="flex:none;white-space:nowrap">-' + o.discount.toFixed(2) + '</b></div>' : '') +
      (o.deliveryCharge ? '<div class="admKV" style="display:flex;justify-content:space-between;gap:12px;padding:7px 0"><span style="flex:1;min-width:0">' +
        ooT('Delivery charge', 'رسوم التوصيل') + '</span><b style="flex:none;white-space:nowrap">' +
        o.deliveryCharge.toFixed(2) + '</b></div>' : '') + meta +
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-top:8px">' +
      '<span style="font-weight:900;font-size:13px;background:#f7ecd2;color:#8a6a14;flex:1;min-width:0;' +
      'border-radius:10px;padding:5px 11px">' + ooPay(o) + '</span>' +
      '<b style="font-size:20px;flex:none;white-space:nowrap">SAR ' + o.total.toFixed(2) + '</b></div>' +
      ooChangeBanner(o) + btns +
      (adminView ? '' : ooGeoStatusHTML(o)) + '</div>';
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
        /* GPS sharing starts with the tap, in parallel — the
           status save below never waits for permission/GPS. */
        if (to === 'on_the_way') ooGeoStartFor(o.key);
        ooBusy[o.key] = 1; b.disabled = true;
        ooPatch(o, patch, o.status)
          .then(function () {
            if (to === 'completed') ooGeoStopFor(o.key);
            if (to === 'completed' && OO.releaseDeliverySlot)
              OO.releaseDeliverySlot(live.transport, o, to);
            if (to === 'completed' && window.__memberAutoSyncNow)
              window.__memberAutoSyncNow();
            if (ooPopupKey === o.key) ooPopupKey = null;
            msg(to === 'on_the_way'
              ? ooT('On the way — customer sees it live',
                    'في الطريق — العميل يرى ذلك مباشرة')
              : ooT('Delivered — thank you', 'تم التوصيل — شكراً'), 'ok');
            return ooFetch();
          })
          .catch(function () {
            if (to === 'on_the_way') ooGeoStopFor(o.key);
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
        var req = ooEnsureSession().then(function () { return off
          ? live.transport._db('PUT', 'publicSettings/itemOff/' + key,
              { off: true, name: String(name || '').slice(0, 100),
                at: Date.now(), by: ooUserName() })
          : live.transport._db('DELETE', 'publicSettings/itemOff/' + key); });
        Promise.race([req, new Promise(function (_, rej) {
          setTimeout(function () { rej(new Error('timeout')); }, 12000);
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
      var chips = [['on_the_way', ooT('On the way', 'في الطريق')],
        ['all', ooT('Delivered', 'تم التوصيل')]].map(function (c) {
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
        /* Mohammed 2026-12-31: order is here from arrival,
           Ready or not; Delivered moves it to history tab. */
        return o.status === 'new' || o.status === 'preparing' ||
          o.status === 'ready';
      });
      el.innerHTML = '<div class="admMsg" id="admMsg"></div>' +
        '<div style="' + ooCardStyle + 'display:flex;align-items:center;justify-content:space-between;gap:12px">' +
        '<span><b style="font-size:16px">' + ooT('Online Delivery', 'التوصيل الإلكتروني') + '</b><br>' +
        '<small style="color:#7a6a6e;font-weight:700">' + (ooDeliveryOn
          ? ooT('ON — customers can order online', 'مفتوح — يمكن للعملاء الطلب إلكترونياً')
          : ooT('OFF — customers see the closed message', 'مغلق — يرى العملاء رسالة الإغلاق')) +
        '</small></span>' +
        '<button type="button" id="ooToggleBtn" role="switch" aria-checked="' + ooDeliveryOn +
        '" ' + (ooDeliveryBusy ? 'disabled ' : '') +
        'style="width:84px;height:44px;flex:none;border-radius:999px;border:1.5px solid rgba(201,162,75,.9);cursor:pointer;position:relative;opacity:' +
        (ooDeliveryBusy ? '.55' : '1') + ';background:' +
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
          ? ooT(' • ' + OO.itemOffCount(ooItemOff) + ' OFF', ' • ' + OO.itemOffCount(ooItemOff) + ' مغلق') : '') +
        '</button></div>' +
        (ooItemsView ? ooItemsHtml()
        : '<div style="display:grid;grid-template-columns:repeat(2,1fr);gap:7px;margin-bottom:12px">' +
        chips + '</div>' +
        (list.length ? list.map(function (o) { return ooCard(o, false); }).join('')
          : '<p class="muted">' + ooT('Nothing here yet. A new delivery order appears here at once.',
              'لا شيء هنا بعد. يظهر طلب التوصيل هنا من المتجر.') + '</p>'));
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
        if (ooDeliveryBusy) return;
        var next = !ooDeliveryOn;
        var goToggle = function () {
        /* Optimistic like the item switches: moves at once,
           rolls back if the cloud save fails. */
        var prev = ooDeliveryOn;
        ooDeliveryOn = next; ooDeliveryBusy = true;
        ooDeliveryLocalAt = Date.now(); draw();
        ooTimedWrite(function () {
          return ooEnsureSession().then(function () {
            return live.transport._db('PUT',
              'publicSettings/onlineDeliveryOn', next); });
        }).then(function (r) {
            if (!r.ok) throw new Error('write');
            ooDeliveryBusy = false; ooDeliveryLocalAt = Date.now();
            live.transport._db('PUT', 'publicSettings/onlineDeliveryUpdatedBy', ooUserName()).catch(function () {});
            live.transport._db('PUT', 'publicSettings/onlineDeliveryUpdatedAt', Date.now()).catch(function () {});
            msg(next ? ooT('Online delivery ON', 'التوصيل الإلكتروني مفتوح')
                     : ooT('Online delivery OFF', 'التوصيل الإلكتروني مغلق'), 'ok');
            draw();
          }).catch(function () {
            ooDeliveryOn = prev; ooDeliveryBusy = false;
            ooDeliveryLocalAt = 0;
            msg(ooT('Could not save — check internet', 'تعذر الحفظ — تحقق من الإنترنت'), 'err');
            draw();
          });
        };
        if (!next) ooConfirm(ooT('Turn OFF online delivery? Customers will see the closed message.',
          'إيقاف التوصيل الإلكتروني؟ سيرى العملاء رسالة الإغلاق.'),
          ooT('Turn OFF', 'إيقاف')).then(function (ok) { if (ok) goToggle(); });
        else goToggle();
      };
      var ms = el.querySelector('#ooMsgSave');
      if (ms) ms.onclick = function () {
        if (ooMsgBusy) return;
        var v = el.querySelector('#ooClosedMsg').value.trim().slice(0, 300);
        var prev = ooDeliveryMsg;
        ooDeliveryMsg = v; ooMsgBusy = true; draw();
        ooTimedWrite(function () {
          return ooEnsureSession().then(function () {
            return live.transport._db('PUT',
              'publicSettings/onlineDeliveryMessage', v); });
        }).then(function (r) {
            if (!r.ok) throw new Error('write');
            ooMsgBusy = false;
            msg(ooT('Closed message saved', 'تم حفظ رسالة الإغلاق'), 'ok'); draw();
          }).catch(function () {
            ooDeliveryMsg = prev; ooMsgBusy = false;
            msg(ooT('Could not save — check internet', 'تعذر الحفظ — تحقق من الإنترنت'), 'err');
            draw();
          });
      };
    }
    if (ooCache.length) draw();
    else el.innerHTML = '<p class="muted">' + t('searching') + '</p>';
    ooFetch().then(draw).catch(draw);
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
        return privMirror('PUT',
          'privateSettings/blockedCustomers/' + ph,
          block ? entry
            : { blocked: false, at: Date.now(), by: ooUserName() });
      }).then(function () {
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
        return '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;' +
          'padding:7px 10px;margin-bottom:6px;border-radius:12px;' +
          'background:' + (r.blocked ? '#fdf1f1' : 'rgba(255,255,255,.92)') +
          ';border:1px solid rgba(201,162,75,.45);' +
          'border-inline-start:5px solid ' +
          (r.blocked ? '#b3261e' : '#c9a24b') + '">' +
          '<div style="flex:1;min-width:0;white-space:nowrap;overflow:hidden;' +
          'text-overflow:ellipsis"><b>' +
          esc(r.name || ooT('Customer', 'عميل')) + '</b> ' +
          '<small style="color:#7a6a6e;font-weight:800" dir="ltr">' +
          esc(r.phone) + '</small></div>' + ooMemberBadge(r) +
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
    /* Default day = TODAY, auto-updating after midnight (Mohammed
       2027-01-02, same as computer). Only a manually searched OLD
       date/month stays; searching today keeps auto-roll on. */
    function syncDefault() {
      if (ooReportTouched) return;
      ooDay = OO.dayKey(Date.now());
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
        return '<tr><td>' + esc(r.name) + optSubHTML(r) + '</td><td>' + r.price.toFixed(2) +
          '</td><td>' + r.qty + '</td><td>' + r.amount.toFixed(2) + '</td></tr>';
      }).join('') || '<tr><td colspan="4">' + t('noData') + '</td></tr>';
      /* Compact phone rows (Mohammed 2026-12-17 23:28): tick/cross
         dot + number + View only — NO amount (amount inside View),
         no customer/date/payment clutter, straight aligned columns. */
      var orderRows = list.map(function (o) {
        return '<div style="display:flex;align-items:center;gap:10px;' +
          'padding:10px 2px;border-bottom:1px solid #f0dde2">' +
          ooStatusDot(o) +
          '<b style="flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">#' +
          (o.invoice || OO.shortId(o)) + '</b>' +
          '<button type="button" class="admBtn small" style="flex:none;min-width:74px" ' +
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
        ooT('Search', 'بحث') + '</button></div>' +
        '<div style="display:grid;grid-template-columns:1fr 1fr;gap:9px;margin-bottom:12px">' +
        stat(ooT('ONLINE ORDERS', 'الطلبات'), agg.orders) +
        stat(ooT('ACCEPTED', 'المقبولة'), agg.accepted) +
        stat(ooT('TOTAL SAR', 'المجموع'), agg.total.toFixed(2)) +
        stat(ooT('ITEMS', 'الأصناف'), agg.itemsQty) +
        stat(ooT('CASH', 'نقداً'), agg.cash.toFixed(2)) +
        stat(ooT('CARD', 'بطاقة'), agg.card.toFixed(2)) +
        stat(ooT('WAITING', 'بانتظار'), agg.waiting) +
        stat(ooT('ON THE WAY', 'في الطريق'), agg.onTheWay || 0) +
        stat(ooT('DELIVERED', 'تم التوصيل'), agg.delivered || 0) +
        stat(ooT('CANCELLED', 'الملغية'), agg.cancelled) +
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
        ooReportTouched = (ooReportMode === 'day'
          ? ooDay !== OO.dayKey(Date.now())
          : ooMonth !== OO.dayKey(Date.now()).slice(0, 7));
        ooReportViewKey = null; draw();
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
    if (ooCache.length) draw();
    else el.innerHTML = '<p class="muted">' + t('searching') + '</p>';
    ooFetch().then(draw).catch(draw);
    var ooLastDay = OO.dayKey(Date.now());
    var ooTimer = setInterval(function () {
      if (!el.isConnected) { clearInterval(ooTimer); return; }
      var td = OO.dayKey(Date.now());
      if (td !== ooLastDay) { ooLastDay = td; draw(); }
    }, 20000);
  }
  /* Driver alert (Mohammed 2026-12-15 03:31): computer Ready on
     a DELIVERY order -> popup on this phone with the order card
     (details / location / call) and On the way only. New and
     Preparing orders never alert here; pickup never alerts here.
     Later hides the popup, the pill stays until On the way. */
  var ooPill = document.createElement('button');
  ooPill.id = 'ooPill';
  /* Premium glass (Mohammed 2026-12-15 21:59): maroon-gold frosted
     pill, sheen sweep + gentle pulse so the driver notices it. */
  if (!document.getElementById('ooPillStyle')) {
    var ooSt = document.createElement('style');
    ooSt.id = 'ooPillStyle';
    ooSt.textContent = '@keyframes ooPillIn{from{opacity:0;transform:translateY(16px) scale(.96)}' +
      'to{opacity:1;transform:none}}' +
      '@keyframes ooPillSheen{0%{background-position:180% 0}100%{background-position:-80% 0}}' +
      '#ooPill{animation:ooPillIn .45s cubic-bezier(.2,.9,.3,1.2)}' +
      '#ooPill:active{transform:scale(.97)}';
    document.head.appendChild(ooSt);
  }
  ooPill.style.cssText = 'position:fixed;inset-inline-end:14px;bottom:96px;z-index:80;' +
    'display:none;align-items:center;gap:9px;cursor:pointer;border-radius:999px;' +
    'background:linear-gradient(115deg,rgba(255,255,255,.28) 0%,transparent 42%),' +
    'linear-gradient(145deg,rgba(110,26,46,.92),rgba(56,12,24,.90));' +
    'backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);' +
    'color:#fff7ea;border:1.5px solid rgba(211,168,63,.85);font-weight:900;font-size:14px;' +
    'padding:14px 19px;box-shadow:0 18px 44px rgba(58,13,21,.42),' +
    'inset 0 1px 0 rgba(255,255,255,.35)';
  ooPill.onclick = function () {
    ooFilter = 'on_the_way';
    ui.sectorTitle(ooT('Online Orders', 'الطلبات الإلكترونية'),
      ooT('On the way • Delivered', 'في الطريق • تم التوصيل'));
    document.getElementById('cartBar').style.display = 'none';
    ui.show('sectorScreen');
    if (window.CNG_ADMIN) window.CNG_ADMIN.open('online-orders');
  };
  document.body.appendChild(ooPill);
  function ooPillSet(html) {
    if (ooPill._cngHtml === html) return;
    ooPill._cngHtml = html; ooPill.innerHTML = html;
  }
  /* Driver voice (Mohammed 2026-12-15 06:09 + 18:20): a MALE
     English voice on the driver phone, simple clear words.
     APK: native Android TextToSpeech through CupGoApp.speakEnglish
     (WebView speechSynthesis was silent on the real phone — that
     was the bug). PWA/browser: speechSynthesis fallback, primed on
     the first tap, cancel-then-speak delayed (same-tick cancel
     drops the utterance on Android Chrome) and retried once if it
     never starts. */
  var OO_CLIP_NEW = 'SUQzBAAAAAAIKVRYWFgAAAAWAAADY29tbWVudABBSSBHZW5lcmF0ZWQAUFJJVgAAB1wAAFhNUAA8P3hwYWNrZXQgYmVnaW49JycgaWQ9J1c1TTBNcENlaGlIenJlU3pOVGN6a2M5ZCc/Pgo8eDp4bXBtZXRhIHhtbG5zOng9J2Fkb2JlOm5zOm1ldGEvJz4KPHJkZjpSREYgeG1sbnM6cmRmPSdodHRwOi8vd3d3LnczLm9yZy8xOTk5LzAyLzIyLXJkZi1zeW50YXgtbnMjJz4KPHJkZjpEZXNjcmlwdGlvbiByZGY6YWJvdXQ9JycgeG1sbnM6SXB0YzR4bXBFeHQ9J2h0dHA6Ly9pcHRjLm9yZy9zdGQvSXB0YzR4bXBFeHQvMjAwOC0wMi0yOS8nIHhtbG5zOmRjPSdodHRwOi8vcHVybC5vcmcvZGMvZWxlbWVudHMvMS4xLycgeG1sbnM6eG1wPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvJyB4bWxuczp4bXBNTT0naHR0cDovL25zLmFkb2JlLmNvbS94YXAvMS4wL21tLyc+CjxJcHRjNHhtcEV4dDpEaWdpdGFsU291cmNlVHlwZT5odHRwOi8vY3YuaXB0Yy5vcmcvbmV3c2NvZGVzL2RpZ2l0YWxzb3VyY2V0eXBlL3RyYWluZWRBbGdvcml0aG1pY01lZGlhPC9JcHRjNHhtcEV4dDpEaWdpdGFsU291cmNlVHlwZT4KPGRjOnB1Ymxpc2hlcj48cmRmOkJhZz48cmRmOmxpPk1ldGE8L3JkZjpsaT48L3JkZjpCYWc+PC9kYzpwdWJsaXNoZXI+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+TXVzZTwvSXB0YzR4bXBFeHQ6QUlTeXN0ZW1Vc2VkPgo8SXB0YzR4bXBFeHQ6QUlTeXN0ZW1WZXJzaW9uVXNlZD4xPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPgo8eG1wOkNyZWF0ZURhdGU+MjAyNi0xMi0xNVQxNTo1MjozM1o8L3htcDpDcmVhdGVEYXRlPgo8ZGM6aWRlbnRpZmllcj51cm46dXVpZDplYTU2ZTJjOS1jNWVkLTRiZGQtYjljNC0yNWI1YjVhZjYzN2I8L2RjOmlkZW50aWZpZXI+Cjx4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';
  var OO_CLIP_READY = 'SUQzBAAAAAAIKVRYWFgAAAAWAAADY29tbWVudABBSSBHZW5lcmF0ZWQAUFJJVgAAB1wAAFhNUAA8P3hwYWNrZXQgYmVnaW49JycgaWQ9J1c1TTBNcENlaGlIenJlU3pOVGN6a2M5ZCc/Pgo8eDp4bXBtZXRhIHhtbG5zOng9J2Fkb2JlOm5zOm1ldGEvJz4KPHJkZjpSREYgeG1sbnM6cmRmPSdodHRwOi8vd3d3LnczLm9yZy8xOTk5LzAyLzIyLXJkZi1zeW50YXgtbnMjJz4KPHJkZjpEZXNjcmlwdGlvbiByZGY6YWJvdXQ9JycgeG1sbnM6SXB0YzR4bXBFeHQ9J2h0dHA6Ly9pcHRjLm9yZy9zdGQvSXB0YzR4bXBFeHQvMjAwOC0wMi0yOS8nIHhtbG5zOmRjPSdodHRwOi8vcHVybC5vcmcvZGMvZWxlbWVudHMvMS4xLycgeG1sbnM6eG1wPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvJyB4bWxuczp4bXBNTT0naHR0cDovL25zLmFkb2JlLmNvbS94YXAvMS4wL21tLyc+CjxJcHRjNHhtcEV4dDpEaWdpdGFsU291cmNlVHlwZT5odHRwOi8vY3YuaXB0Yy5vcmcvbmV3c2NvZGVzL2RpZ2l0YWxzb3VyY2V0eXBlL3RyYWluZWRBbGdvcml0aG1pY01lZGlhPC9JcHRjNHhtcEV4dDpEaWdpdGFsU291cmNlVHlwZT4KPGRjOnB1Ymxpc2hlcj48cmRmOkJhZz48cmRmOmxpPk1ldGE8L3JkZjpsaT48L3JkZjpCYWc+PC9kYzpwdWJsaXNoZXI+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+TXVzZTwvSXB0YzR4bXBFeHQ6QUlTeXN0ZW1Vc2VkPgo8SXB0YzR4bXBFeHQ6QUlTeXN0ZW1WZXJzaW9uVXNlZD4xPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPgo8eG1wOkNyZWF0ZURhdGU+MjAyNi0xMi0xNVQxNTo1MjozN1o8L3htcDpDcmVhdGVEYXRlPgo8ZGM6aWRlbnRpZmllcj51cm46dXVpZDoyZDg4YzM3MC1lY2M4LTRjZmItODk5OC0yMDRkZDZlYmY2MDA8L2RjOmlkZW50aWZpZXI+Cjx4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';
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
      /* APK first: bundled male-voice clip + native TTS detail
         (v1.0.82; v1.0.81 native-only was silent on the real phone). */
      if (window.CupGoApp && CupGoApp.speakDriverAlert) {
        var detail = 'Order number ' + OO.shortId(o) + '.' + (early ? '' :
          ' ' + (o.items || []).map(function (i) {
            return i.qty + ' ' + i.name; }).join(', ') + '. Go now, please.');
        CupGoApp.speakDriverAlert(early ? 'new' : 'ready', detail);
        return;
      }
      if (window.CupGoApp && CupGoApp.speakEnglish) {
        CupGoApp.speakEnglish(text);
        return;
      }
      /* PWA/browser: bundled clip first so it is audible even when
         speechSynthesis has no voice, then spoken detail below. */
      try {
        var clip = new Audio('data:audio/mpeg;base64,' +
          (early ? OO_CLIP_NEW : OO_CLIP_READY));
        clip.volume = 1;
        var played = clip.play();
        if (played && played.catch) played.catch(function () {});
      } catch (e) {}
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
  function ooPopupSignature(o) {
    return JSON.stringify([o.status, o.sentToDriver, o.items,
      o.customerName, o.customerPhone, o.address, o.customerNote,
      o.housePhotoUrl, o.total, o.paymentMethod, o.rejectReason,
      o.completedOrders, o.memberLevel, o.extraMinutes, o.location]);
  }
  function ooDriverPopup(o) {
    var old = document.getElementById('ooDriverPopup');
    if (!o) {
      if (old) old.remove(); ooPopupKey = null; ooPopupSig = '';
      return;
    }
    /* Same order, changed content (translation/house photo/items):
       re-render the open popup instead of showing stale (bug 15). */
    var sig = ooPopupSignature(o);
    if (ooPopupKey === o.key && old && ooPopupSig === sig) return;
    ooPopupKey = o.key; ooPopupSig = sig;
    if (old) old.remove();
    var back = document.createElement('div');
    back.id = 'ooDriverPopup';
    back.style.cssText = 'position:fixed;inset:0;z-index:99998;display:flex;' +
      'align-items:center;justify-content:center;background:rgba(58,13,21,.45);' +
      'padding:16px;overflow:auto';
    /* Ready popup (Mohammed 2026-12-31): NO ticking countdown
       here — his 15 + extra starts only at the On-the-way tap.
       Show the minutes he will get, static. */
    var cd = OO.driverCountdown(o, Date.now(), 15);
    back.innerHTML = '<div style="width:min(460px,96vw)">' +
      '<div style="' + ooCardStyle + 'margin:0 0 10px;text-align:center">' +
      '<b style="font-size:19px">' +
      ooT('Order for delivery', 'طلب للتوصيل') + '</b><br>' +
      '<small style="color:#7a6a6e;font-weight:700">' +
      ooT('Tap On the way when you leave with the order.',
          'اضغط في الطريق عند مغادرتك بالطلب.') + '</small>' +
      '<div style="margin-top:8px">' +
      '<div style="font-size:34px;font-weight:900;' +
      'line-height:1.1;color:#065f43">' +
      OO.countdownLabel(cd.totalMin * 60000) + '</div>' +
      '<small style="color:#7a6a6e;font-weight:800">' +
      ooT('starts when you tap On the way',
          'يبدأ عند الضغط على في الطريق') +
      '</small></div></div>' +
      ooCard(o, false, true) +
      '<button type="button" class="admBtn" data-oo-later="1" ' +
      'style="display:block;width:100%">' + ooT('Later', 'لاحقاً') +
      '</button></div>';
    document.body.appendChild(back);
    back.querySelector('[data-oo-later]').onclick = function () {
      ooPopupLater[o.key] = Date.now();
      ooSaveMarks('cngDriverReadyLater', ooPopupLater);
      ooPopupKey = null; ooPopupSig = ''; back.remove();
    };
    ooBind(back, function () { ooDriverPopup(null); ooAlertRender(); });
    ooCountdownTick();
  }
  /* Ticks the driver countdown in place every second — text,
     colour and bar only, never rebuilds the popup (no flicker,
     buttons/scroll untouched). */
  function ooCountdownTick() {
    document.querySelectorAll('[data-oo-countdown]').forEach(
      function (el) {
        var deadline = Number(el.dataset.ooCountdown) || 0;
        var total = Number(el.dataset.ooTotal) || 900000;
        var rem = deadline - Date.now();
        var label = el.querySelector('[data-oo-cd-label]');
        var bar = el.querySelector('[data-oo-cd-bar]');
        var color = rem < 180000 ? '#b3261e'
          : rem < 300000 ? '#d97706' : '#065f43';
        if (label) {
          label.textContent = OO.countdownLabel(rem);
          label.style.color = color;
        }
        if (bar) {
          bar.style.width = Math.max(0, Math.min(100,
            rem / total * 100)) + '%';
          bar.style.background = color;
        }
      });
  }
  setInterval(ooCountdownTick, 1000);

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
  var ooEarlyPopupKey = null, ooEarlyPopupSig = '';
  var ooEarlyLater = ooLoadMarks('cngDriverEarlyLater');
  var ooSpokeAt = {};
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
    if (!o) {
      if (old) old.remove();
      ooEarlyPopupKey = null; ooEarlyPopupSig = ''; return;
    }
    var sig = ooPopupSignature(o);
    if (ooEarlyPopupKey === o.key && old && ooEarlyPopupSig === sig)
      return;
    ooEarlyPopupKey = o.key; ooEarlyPopupSig = sig;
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
    back.innerHTML = '<style>@keyframes ooEarlyIn{from{opacity:0;transform:translateY(26px) scale(.95)}' +
      'to{opacity:1;transform:none}}@keyframes ooScoot{0%,100%{transform:translateX(0) rotate(0)}' +
      '50%{transform:translateX(-7px) rotate(-4deg)}}</style>' +
      '<div style="width:min(440px,96vw);border-radius:28px;animation:ooEarlyIn .5s cubic-bezier(.2,.9,.3,1.15);' +
      'padding:24px 20px;text-align:center;color:#3a0d15;' +
      'background:linear-gradient(150deg,rgba(255,255,255,.94),rgba(255,243,230,.78));' +
      'border:1.5px solid rgba(211,168,63,.9);' +
      'box-shadow:0 28px 70px rgba(58,13,21,.42),inset 0 1px 0 rgba(255,255,255,.9);' +
      'backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px)">' +
      '<div style="font-size:44px;line-height:1;animation:ooScoot 1.1s ease-in-out infinite">🛵</div>' +
      '<b style="font-size:22px;display:block;margin-top:8px">' +
      ooT('New order — come to the shop', 'طلب جديد — تعال إلى المتجر') + '</b>' +
      '<div style="font-size:17px;font-weight:900;color:#a31636;margin:6px 0">' +
      ooT('Order', 'طلب') + ' #' + OO.shortId(o) + '</div>' +
      '<small style="color:#7a6a6e;font-weight:700;display:block;margin-bottom:10px">' +
      ooT('The shop is making it now. When it is ready, you will get the On the way button.',
          'المتجر يجهّزه الآن. سيصلك زر في الطريق بعد قليل.') + '</small>' +
      '<div style="text-align:start">' +
      (OO.customerKindSmall
        ? '<div style="margin-bottom:8px">' +
          OO.customerKindSmall(o, ui.getLang() === 'ar') + '</div>' : '') +
      items +
      (o.customerNote ? '<div style="margin-top:8px;font-size:15px">' +
        ooT('Note', 'ملاحظة') + ': <b>' + esc(o.customerNote) + '</b></div>' +
        ooNoteTrHTML(o) : '') + ooHousePhoto(o) + '</div>' +
      '<button type="button" data-oo-early-ok="1" style="display:block;width:100%;' +
      'margin-top:16px;padding:14px;border:0;border-radius:16px;cursor:pointer;' +
      'background:linear-gradient(135deg,#0a7a55,#065f43);color:#fff;' +
      'font-size:16px;font-weight:900">' +
      ooT('OK — coming', 'حسناً — قادم') + '</button></div>';
    document.body.appendChild(back);
    back.querySelector('[data-oo-early-ok]').onclick = function () {
      ooEarlyLater[o.key] = Date.now();
      ooSaveMarks('cngDriverEarlyLater', ooEarlyLater);
      ooEarlyPopupKey = null; ooEarlyPopupSig = '';
      back.remove(); ooAlertRender();
    };
  }
  function ooAlertRender() {
    ooGeoSync(); /* resume/stop GPS sharing with login state */
    var u = ui.getUser();
    /* Driver ON/OFF per cashier (Admin > Users on computer): OFF for
       this logged-in cashier = no driver popups/pill/voice at all.
       ON (default) = popups come to him. Checked every render, so a
       toggle reaches him on the next bundle/catalog sync. */
    if (!OO || !u || u.role !== 'employee' ||
        (live.driverEnabled && !live.driverEnabled(u.name, u.role)) ||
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
      if (!ready.length) {
        ooSpokeAt[earlyNew[0].key] = Date.now();
        ooSpeakDriver(earlyNew[0], true);
      }
    }
    if (!ready.length) {
      ooDriverPopup(null);
      var earlyPop = early.filter(function (o) {
        return !(ooEarlyLater[o.key] &&
          Date.now() - ooEarlyLater[o.key] < 10 * 60 * 1000);
      })[0] || null;
      ooEarlyPopup(earlyPop);
      /* Voice repeat: popup still unacknowledged after 90s (driver
         may have missed the first voice in background) -> speak
         again, voice only, no music. Stops on OK/Later/Ready. */
      if (earlyPop && Date.now() - (ooSpokeAt[earlyPop.key] || 0) > 90000) {
        ooSpokeAt[earlyPop.key] = Date.now();
        try { if (navigator.vibrate) navigator.vibrate([200, 100, 200]); } catch (e) {}
        ooSpeakDriver(earlyPop, true);
      }
      if (early.length) {
        ooPill.style.display = 'inline-flex';
        ooPillSet(ooT('New order — come to the shop',
          'طلب جديد — تعال إلى المتجر') +
          ' <span style="background:#a31636;color:#fff;border-radius:999px;' +
          'min-width:22px;height:22px;display:inline-flex;align-items:center;' +
          'justify-content:center;font-size:12px;padding:0 6px">' +
          early.length + '</span>');
      } else ooPill.style.display = 'none';
      return;
    }
    ooEarlyPopup(null);
    ooPill.style.display = 'inline-flex';
    ooPillSet(ooT('Order for delivery', 'طلب للتوصيل') +
      ' <span style="background:#a31636;color:#fff;border-radius:999px;' +
      'min-width:22px;height:22px;display:inline-flex;align-items:center;' +
      'justify-content:center;font-size:12px;padding:0 6px">' + ready.length + '</span>');
    var unseen = ready.filter(function (o) { return !ooSeen[o.key]; });
    if (unseen.length) {
      unseen.forEach(function (o) { ooSeen[o.key] = Date.now(); });
      ooSaveMarks('cngDriverReadySeen', ooSeen);
      ooSpokeAt[unseen[0].key] = Date.now();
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
    if (pop && Date.now() - (ooSpokeAt[pop.key] || 0) > 90000) {
      ooSpokeAt[pop.key] = Date.now();
      try { if (navigator.vibrate) navigator.vibrate([200, 100, 200]); } catch (e) {}
      ooSpeakDriver(pop);
    }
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
    function drop(k) {
      if (ooRaw[k] !== undefined) {
        delete ooRaw[k]; ooRebuild(); return true;
      }
      return false;
    }
    /* Deletions are real (audit bug 43): a cloud-deleted order
       leaves the list/popup at once, not at the next poll; a
       deleted field (e.g. house photo link) is removed, and a
       patch field set to null deletes that field. */
    if (!parts.length) {
      if (ev.type === 'patch') {
        Object.keys(ev.data || {}).forEach(function (k) {
          if (ev.data[k] === null) { changed = drop(k) || changed; return; }
          var merged = Object.assign({}, ooRaw[k] || {});
          Object.keys(ev.data[k] || {}).forEach(function (f) {
            if (ev.data[k][f] === null) delete merged[f];
            else merged[f] = ev.data[k][f];
          });
          changed = one(k, merged) || changed;
        });
      } else if (ev.data) changed = ooMergeRaw(ev.data);
      else if (ev.data === null) {
        ooRaw = {}; ooRebuild(); changed = true;
      }
    } else if (parts.length === 1) {
      if (ev.data === null) changed = drop(parts[0]);
      else if (ev.data && typeof ev.data === 'object') {
        if (ev.type === 'patch') {
          var merged1 = Object.assign({}, ooRaw[parts[0]] || {});
          Object.keys(ev.data).forEach(function (f) {
            if (ev.data[f] === null) delete merged1[f];
            else merged1[f] = ev.data[f];
          });
          changed = one(parts[0], merged1);
        } else changed = one(parts[0], ev.data);
      }
    } else {
      var raw = Object.assign({}, ooRaw[parts[0]] || {});
      if (ev.data === null) delete raw[parts[1]];
      else raw[parts[1]] = ev.data;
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
    if (live.ensureDriverSession || live.ensureStaffSession)
      (live.ensureDriverSession || live.ensureStaffSession)()
        .then(start).catch(start);
    else start();
  }
  var ooBundleRefreshAt = 0;
  function ooAlertPoll() {
    ooEnsureStream();
    ooAlertRender();
    ooFetch(3).then(ooAlertRender);
    /* Driver toggle sync: refresh the small pairing bundle about
       once a minute while a cashier is logged in, then re-render —
       Admin turning Driver OFF/ON reaches this phone without
       logout. Catalog syncs on the same cadence too, so its
       driverFlags can never sit stale for hours (live 2026-12-17
       18:36: stale catalog flags inverted Jewel/Ashiq popups). */
    var u = ui.getUser();
    if (u && u.role === 'employee' && live.refreshBundle &&
        Date.now() - ooBundleRefreshAt > 60000) {
      ooBundleRefreshAt = Date.now();
      live.refreshBundle().then(ooAlertRender).catch(function () {});
      if (live.refreshDriverControl)
        live.refreshDriverControl().then(ooAlertRender)
          .catch(function () {});
      if (live.syncCatalog)
        live.syncCatalog().then(ooAlertRender).catch(function () {});
    }
  }
  ooEnsureStream();
  setInterval(ooEnsureStream, 5000);
  setInterval(ooAlertPoll, 20000);
  setTimeout(ooAlertPoll, 500);

  /* ---------- Delivery Control (Admin only, 2026-12-17) ----------
     Same settings the old website admin controls, now in mobile/PWA
     Admin Settings as small boxes, each opening its own page.
     Reads /publicSettings; every save writes BOTH /settings/<k> and
     /publicSettings/<k> in ONE atomic root PATCH (multi-path update),
     exactly like the old admin, so customer app + website admin +
     POS never disagree. Online-delivery ON/OFF + closed message and
     blocked customers keep their existing publicSettings PUT/DELETE
     paths. Nothing is faked: a failed write says so. */
  var dcCache = null; /* last fetched /publicSettings object */
  var dcGiftProducts = null; /* menu list for the gift picker */
  function dcEnsure() {
    if (!isAdmin()) return Promise.reject(new Error('admin-only'));
    if (!live.transport || !live.transport._get || !live.transport._db)
      return Promise.reject(new Error('no-transport'));
    var ready = live.ensureStaffSession
      ? live.ensureStaffSession().catch(function () { return false; })
      : Promise.resolve(true);
    return ready;
  }
  function dcFetch() {
    return dcEnsure().then(function () {
      /* Rules deny whole-node /privateSettings read: read its
         children separately and merge (no Rules change). */
      return Promise.all([
        live.transport._get('publicSettings'),
        live.transport._get('privateSettings/blockedCustomers')
          .catch(function () { return null; }),
        live.transport._get('privateSettings/driverControl')
          .catch(function () { return null; })
      ]);
    }).then(function (r) {
      var ps = r[0];
      dcCache = (ps && typeof ps === 'object') ? ps : {};
      if (r[1] && typeof r[1] === 'object')
        dcCache.blockedCustomers = mergeBlockedMaps(
          dcCache.blockedCustomers, r[1]);
      var dc = newestDriverControl(dcCache.driverControl, r[2]);
      if (dc) dcCache.driverControl = dc;
      return dcCache;
    });
  }
  function dcNum(v, def) { var n = Number(v); return isFinite(n) ? n : def; }
  function dcTime(v, def) {
    var m = String(v || '').match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return def;
    var h = parseInt(m[1], 10), mi = parseInt(m[2], 10);
    if (h > 23 || mi > 59) return def;
    return (h < 10 ? '0' : '') + h + ':' + m[2];
  }
  function dcPhone05(raw) {
    if (typeof OO !== 'undefined' && OO && OO.normPhone)
      return OO.normPhone(raw);
    var d = String(raw || '').replace(/[٠-٩]/g, function (c) {
      return String('٠١٢٣٤٥٦٧٨٩'.indexOf(c));
    }).replace(/[^0-9]/g, '');
    if (/^009665\d{8}$/.test(d)) d = '0' + d.slice(5);
    else if (/^9665\d{8}$/.test(d)) d = '0' + d.slice(3);
    return /^05\d{8}$/.test(d) ? d : '';
  }
  /* WhatsApp stored like the old admin: 9665xxxxxxxx ('' = not set,
     null = typed but invalid). */
  function dcWa(raw) {
    if (!String(raw || '').trim()) return '';
    var p = dcPhone05(raw);
    return p ? '966' + p.slice(1) : null;
  }
  function dcDefaults(ps) {
    ps = ps || {};
    var days = ['sunday', 'monday', 'tuesday', 'wednesday',
      'thursday', 'friday', 'saturday'];
    var oh = {}, src = (ps.openingHours && typeof ps.openingHours === 'object')
      ? ps.openingHours : {};
    days.forEach(function (k) {
      var e = (src[k] && typeof src[k] === 'object') ? src[k] : {};
      oh[k] = { open: dcTime(e.open, dcTime(ps.openTime, '05:30')),
        close: dcTime(e.close, dcTime(ps.closeTime, '03:30')),
        closed: !!e.closed };
    });
    var fb = ps.fridayPrayerBreak || {}, dh = ps.deliveryHours || {};
    var ml = ps.memberLevels || {}, mg = ps.memberGift || {};
    return {
      driverName: ps.driverName || '',
      driverControl: (ps.driverControl &&
        typeof ps.driverControl === 'object' &&
        ps.driverControl.flags &&
        typeof ps.driverControl.flags === 'object')
        ? { flags: ps.driverControl.flags,
            updatedAt: Number(ps.driverControl.updatedAt) || 0 }
        : { flags: {}, updatedAt: 0 },
      driverWhatsApp: ps.driverWhatsApp || '',
      shopWhatsApp: ps.shopWhatsApp || ps.ownerPhone || '',
      openingHours: oh,
      fridayPrayerBreak: { from: dcTime(fb.from, '10:00'),
        to: dcTime(fb.to, '13:00') },
      onlineOn: ps.onlineDeliveryOn !== false,
      onlineMsg: typeof ps.onlineDeliveryMessage === 'string'
        ? ps.onlineDeliveryMessage : '',
      onlineMsgEn: typeof ps.onlineDeliveryMessageEn === 'string'
        ? ps.onlineDeliveryMessageEn : '',
      onlineMsgAr: typeof ps.onlineDeliveryMessageAr === 'string'
        ? ps.onlineDeliveryMessageAr : '',
      deliveryScheduleOn: ps.deliveryScheduleOn !== false,
      deliveryHours: { from: dcTime(dh.from, '13:00'),
        to: dcTime(dh.to, '01:00') },
      deliveryExtraKm: Math.min(50, Math.max(0, dcNum(ps.deliveryExtraKm, 0))),
      maxRunningDeliveryOrders: (OO && OO.clampMaxRunningDeliveryOrders)
        ? OO.clampMaxRunningDeliveryOrders(ps.maxRunningDeliveryOrders) : 2,
      deliveryRunningCount: Math.max(0,
        Math.floor(dcNum(ps.deliveryRunningCount, 0))),
      offerFreeDelivery: ps.offerFreeDelivery !== false,
      offerFreeThreshold: dcNum(ps.offerFreeThreshold, 50),
      offerDeliveryCharge: dcNum(ps.offerDeliveryCharge, 5),
      offerDiscount: ps.offerDiscount !== false,
      offerDiscountThreshold: dcNum(ps.offerDiscountThreshold, 100),
      offerDiscountPercent: dcNum(ps.offerDiscountPercent, 10),
      memberLevels: { on: ml.on !== false,
        silver: parseInt(ml.silver, 10) || 5,
        gold: parseInt(ml.gold, 10) || 15,
        premium: parseInt(ml.premium, 10) || 30 },
      memberGift: { on: !!mg.on,
        target: parseInt(mg.target, 10) || 10,
        giftEn: mg.giftEn || '', giftAr: mg.giftAr || '',
        giftImg: mg.giftImg || '' },
      headlineOn: ps.headlineOn !== false,
      headlineAr: ps.headlineAr || '', headlineEn: ps.headlineEn || '',
      waitTime: parseInt(ps.waitTime, 10) || 15,
      autoCancelMinutes: (OO && OO.clampAutoCancelMinutes)
        ? OO.clampAutoCancelMinutes(ps.autoCancelMinutes) : 4,
      location: ps.location || '',
      blockedCustomers: (ps.blockedCustomers &&
        typeof ps.blockedCustomers === 'object') ? ps.blockedCustomers : {}
    };
  }
  /* Atomic root PATCH: settings/<k> + publicSettings/<k> together. */
  function dcPatchRoot(map) {
    return dcEnsure().then(function () {
      var patch = {};
      Object.keys(map).forEach(function (k) {
        patch['settings/' + k] = map[k];
        patch['publicSettings/' + k] = map[k];
      });
      return live.transport._db('PATCH', '', patch);
    }).then(function (r) {
      if (!r || !r.ok) throw new Error('write ' + (r && r.status));
      if (!dcCache) dcCache = {};
      Object.keys(map).forEach(function (k) { dcCache[k] = map[k]; });
      if (map.driverControl)
        return privMirror('PUT', 'privateSettings/driverControl',
          map.driverControl).then(function () { return true; });
      return true;
    });
  }
  function dcPut(path, value) {
    return dcEnsure().then(function () {
      return live.transport._db('PUT', path, value);
    }).then(function (r) {
      if (!r || !r.ok) throw new Error('write ' + (r && r.status));
      return true;
    });
  }
  /* Save button feedback + honest message; never claims success
     unless the cloud write actually returned ok. */
  function dcWrite(btn, work, okText) {
    return btnFeedback(btn, function () {
      return Promise.resolve().then(work).then(function () {
        msg(okText || ooT('Saved', 'تم الحفظ'), 'ok');
        return { ok: true };
      }).catch(function () {
        msg(ooT('Could not save — check internet and try again',
          'تعذر الحفظ — تحقق من الإنترنت وحاول مجدداً'), 'err');
        return { ok: false };
      });
    });
  }
  function dcCheck(label, id, checked) {
    return '<div class="admCheck" data-no-i18n><span>' + esc(label) +
      '</span><input type="checkbox" id="' + id + '"' +
      (checked ? ' checked' : '') + '></div>';
  }
  function dcChecked(id) {
    var e = document.getElementById(id); return !!(e && e.checked);
  }
  function dcSaveBtn() {
    return '<div class="admBtns one" data-no-i18n>' +
      '<button type="button" class="admBtn primary" id="dcSave">' +
      ooT('Save', 'حفظ') + '</button></div>';
  }
  function dcErr(text) { msg(text, 'err'); }
  /* One Delivery Control page: fetch fresh publicSettings, populate
     with old-admin defaults, render. Cached copy renders instantly;
     the fresh fetch re-renders only if nothing was typed yet. */
  function dcPage(titleEn, titleAr, descEn, descAr, renderBody) {
    openSub(ooT(titleEn, titleAr), ooT(descEn, descAr), function (el) {
      if (!isAdmin()) {
        el.insertAdjacentHTML('beforeend', '<p class="muted" data-no-i18n>' +
          ooT('Admin only.', 'للمدير فقط.') + '</p>');
        return;
      }
      el.insertAdjacentHTML('beforeend',
        '<div id="dcBody" data-no-i18n></div>');
      var bodyEl = document.getElementById('dcBody');
      var dirty = false, rendered = false, snapshot = null;
      bodyEl.addEventListener('input', function () { dirty = true; });
      bodyEl.addEventListener('change', function () { dirty = true; });
      bodyEl.addEventListener('click', function () { dirty = true; });
      function takeSnapshot() {
        snapshot = {};
        bodyEl.querySelectorAll('input,select,textarea').forEach(
          function (inp) {
            if (inp.id) snapshot[inp.id] = inp.type === 'checkbox'
              ? inp.checked : inp.value;
          });
      }
      function changedSinceDraw() {
        /* Language switch restores typed drafts into the fresh page
           after render; never let the async refetch wipe them. */
        if (dirty) return true;
        if (!snapshot) return false;
        var changed = false;
        bodyEl.querySelectorAll('input,select,textarea').forEach(
          function (inp) {
            if (inp.id && snapshot[inp.id] !== undefined &&
                snapshot[inp.id] !== (inp.type === 'checkbox'
                  ? inp.checked : inp.value)) changed = true;
          });
        return changed;
      }
      function draw(ps) {
        rendered = true;
        renderBody(bodyEl, dcDefaults(ps));
        takeSnapshot();
      }
      if (dcCache) draw(dcCache);
      else bodyEl.innerHTML = '<p class="muted">' +
        ooT('Loading…', 'جارٍ التحميل…') + '</p>';
      dcFetch().then(function (ps) {
        if (!bodyEl.isConnected) return;
        if (!rendered || !changedSinceDraw()) draw(ps);
      }).catch(function () {
        if (!bodyEl.isConnected || rendered) {
          if (rendered) msg(ooT(
            'Could not load the latest settings — showing the last loaded copy. Check internet before saving.',
            'تعذر تحميل أحدث الإعدادات — تُعرض آخر نسخة محمّلة. تحقق من الإنترنت قبل الحفظ.'), 'err');
          return;
        }
        bodyEl.innerHTML = '<p class="muted">' + ooT(
          'Could not load settings — check internet, then go back and open this page again.',
          'تعذر تحميل الإعدادات — تحقق من الإنترنت ثم ارجع وافتح هذه الصفحة مجدداً.') + '</p>';
      });
    });
  }
  function dcDriverPage() {
    dcPage('Driver & WhatsApp', 'السائق والواتساب',
      'Shown to customers in order tracking',
      'يظهر للعملاء في تتبع الطلب', function (el, d) {
      el.innerHTML =
        field(ooT('Driver Name', 'اسم السائق'), 'dcDriverName', d.driverName) +
        field(ooT('Driver WhatsApp', 'واتساب السائق'), 'dcDriverWa',
          d.driverWhatsApp, 'tel', 'inputmode="tel" placeholder="9665xxxxxxxx"') +
        field(ooT('Shop WhatsApp', 'واتساب المتجر'), 'dcShopWa',
          d.shopWhatsApp, 'tel', 'inputmode="tel" placeholder="9665xxxxxxxx"') +
        dcSaveBtn();
      document.getElementById('dcSave').onclick = function () {
        var driver = dcWa(val('dcDriverWa')), shop = dcWa(val('dcShopWa'));
        if (driver === null || shop === null) {
          dcErr(ooT('Enter a valid Saudi WhatsApp number',
            'أدخل رقم واتساب سعودي صحيح')); return;
        }
        var btn = this;
        dcWrite(btn, function () {
          return dcPatchRoot({ driverName: val('dcDriverName'),
            driverWhatsApp: driver, shopWhatsApp: shop });
        }).then(function (r) {
          if (r && r.ok) {
            document.getElementById('dcDriverWa').value = driver;
            document.getElementById('dcShopWa').value = shop;
          }
        });
      };
    });
  }

  /* Driver ON/OFF per cashier in mobile Admin (Mohammed
     2026-12-17 night): emergency control from the phone even
     while the shop computer is offline. Writes the cloud
     driverControl object; driver phones read it every minute
     (cloud wins over bundle/catalog), and the computer syncs
     its employee list from it when it returns. */
  function dcDriverTogglePage() {
    dcPage('Driver ON / OFF', 'تشغيل / إيقاف السائق',
      'Driver popups per cashier', 'تنبيهات السائق لكل كاشير',
      function (el, d) {
      var names = [];
      try {
        (live.verifiers ? live.verifiers() : []).forEach(function (v) {
          if (v && v.role === 'employee' && v.name &&
              names.indexOf(v.name) < 0) names.push(v.name);
        });
      } catch (e) {}
      Object.keys(d.driverControl.flags || {}).forEach(function (n) {
        if (names.indexOf(n) < 0) names.push(n);
      });
      if (!names.length) {
        el.innerHTML = '<p class="muted" data-no-i18n>' + ooT(
          'No cashiers found yet — open once while the shop computer is online.',
          'لا يوجد كاشير بعد — افتح مرة واحدة أثناء اتصال كمبيوتر المحل.') +
          '</p>';
        return;
      }
      function isOn(n) {
        var f = d.driverControl.flags || {};
        var keys = Object.keys(f);
        for (var i = 0; i < keys.length; i++)
          if (keys[i].trim().toLowerCase() === n.trim().toLowerCase())
            return f[keys[i]] !== false;
        return live.driverEnabled ? live.driverEnabled(n, 'employee') : true;
      }
      function draw() {
        el.innerHTML = '<p class="muted" data-no-i18n>' + ooT(
          'ON = new-order and ready driver popups come to that cashier mobile. OFF = no driver popups for him.',
          'يعمل = تنبيهات الطلبات الجديدة والجاهزة تصل إلى جوال هذا الكاشير. متوقف = لا تنبيهات سائق له.') +
          '</p>' + names.map(function (n) {
          var on = isOn(n);
          return '<div class="admRow" data-no-i18n>' +
            '<div class="admGrow"><b>🛵 ' + esc(n) + '</b></div>' +
            '<button type="button" class="admBtn small" data-dc-driver="' +
            esc(n) + '" style="' + (on
              ? 'background:linear-gradient(135deg,#0a7a55,#065f43);color:#fff;border-color:#0a7a55'
              : 'background:#f3e9ec;color:#8a7a7e') + '">' +
            (on ? 'ON' : 'OFF') + '</button></div>';
        }).join('');
        el.querySelectorAll('[data-dc-driver]').forEach(function (btn) {
          btn.onclick = function () {
            var name = btn.dataset.dcDriver;
            var next = !isOn(name);
            var flags = Object.assign({}, d.driverControl.flags || {});
            flags[name] = next;
            var control = { flags: flags, updatedAt: Date.now() };
            dcWrite(btn, function () {
              return dcPatchRoot({ driverControl: control });
            }, '🛵 ' + name + (next
              ? ooT(' — Driver ON', ' — السائق يعمل')
              : ooT(' — Driver OFF', ' — السائق متوقف')))
            .then(function (r) {
              if (r && r.ok) {
                d.driverControl = control;
                if (live.setCloudDriverControl)
                  live.setCloudDriverControl(control);
                draw();
              }
            });
          };
        });
      }
      draw();
    });
  }
  function dcHoursPage() {
    var days = [['sunday', 'Sunday', 'الأحد'], ['monday', 'Monday', 'الاثنين'],
      ['tuesday', 'Tuesday', 'الثلاثاء'], ['wednesday', 'Wednesday', 'الأربعاء'],
      ['thursday', 'Thursday', 'الخميس'], ['friday', 'Friday', 'الجمعة'],
      ['saturday', 'Saturday', 'السبت']];
    dcPage('Opening Hours', 'ساعات العمل',
      'Shop open / close for every day', 'فتح وإغلاق المتجر لكل يوم',
      function (el, d) {
      el.innerHTML = days.map(function (day) {
        var e = d.openingHours[day[0]];
        return '<div style="padding:10px 0;border-bottom:1px solid #f0dde2">' +
          '<b style="font-size:14px">' + esc(ooT(day[1], day[2])) + '</b>' +
          '<div style="display:grid;grid-template-columns:1fr 1fr auto;gap:8px;align-items:end;margin-top:6px">' +
          '<span><label>' + ooT('Open', 'يفتح') + '</label>' +
          '<input type="time" id="dcOH_' + day[0] + '_open" value="' +
          esc(e.open) + '"' + (e.closed ? ' disabled' : '') + '></span>' +
          '<span><label>' + ooT('Close', 'يغلق') + '</label>' +
          '<input type="time" id="dcOH_' + day[0] + '_close" value="' +
          esc(e.close) + '"' + (e.closed ? ' disabled' : '') + '></span>' +
          '<label style="display:flex;align-items:center;gap:6px;font-weight:800;font-size:13px;padding-bottom:12px">' +
          '<input type="checkbox" id="dcOH_' + day[0] + '_closed" ' +
          'style="width:22px;height:22px"' + (e.closed ? ' checked' : '') +
          '>' + ooT('Closed', 'مغلق') + '</label></div></div>';
      }).join('') +
        '<h2 style="margin:16px 0 4px;font-size:16px">' +
        ooT('Friday Prayer Break', 'استراحة صلاة الجمعة') + '</h2>' +
        '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">' +
        '<span>' + field(ooT('From', 'من'), 'dcFriFrom',
          d.fridayPrayerBreak.from, 'time') + '</span>' +
        '<span>' + field(ooT('To', 'إلى'), 'dcFriTo',
          d.fridayPrayerBreak.to, 'time') + '</span></div>' +
        dcSaveBtn();
      days.forEach(function (day) {
        var cb = document.getElementById('dcOH_' + day[0] + '_closed');
        cb.onchange = function () {
          document.getElementById('dcOH_' + day[0] + '_open').disabled = cb.checked;
          document.getElementById('dcOH_' + day[0] + '_close').disabled = cb.checked;
        };
      });
      document.getElementById('dcSave').onclick = function () {
        var oh = {};
        days.forEach(function (day) {
          oh[day[0]] = {
            open: dcTime(val('dcOH_' + day[0] + '_open'), '05:30'),
            close: dcTime(val('dcOH_' + day[0] + '_close'), '03:30'),
            closed: dcChecked('dcOH_' + day[0] + '_closed') };
        });
        var from = dcTime(val('dcFriFrom'), ''), to = dcTime(val('dcFriTo'), '');
        if (!from || !to || from >= to) {
          dcErr(ooT('Friday prayer break: From must be before To',
            'استراحة صلاة الجمعة: وقت البداية قبل وقت النهاية')); return;
        }
        dcWrite(this, function () {
          return dcPatchRoot({ openingHours: oh,
            fridayPrayerBreak: { from: from, to: to } });
        });
      };
    });
  }
  function dcDeliveryPage() {
    dcPage('Online Delivery', 'التوصيل الإلكتروني',
      'Delivery on/off, hours and area',
      'تشغيل التوصيل وساعاته ومنطقته', function (el, d) {
      el.innerHTML =
        dcCheck(ooT('Online delivery ON', 'التوصيل الإلكتروني مفتوح'),
          'dcOnlineOn', d.onlineOn) +
        field(ooT('Message when OFF — English (customers see this)',
            'رسالة الإغلاق — بالإنجليزية (يراها العملاء)'),
          'dcOnlineMsgEn', d.onlineMsgEn || d.onlineMsg) +
        field(ooT('Message when OFF — Arabic (customers see this)',
            'رسالة الإغلاق — بالعربية (يراها العملاء)'),
          'dcOnlineMsgAr', d.onlineMsgAr) +
        dcCheck(ooT('Use delivery schedule', 'استخدام جدول التوصيل'),
          'dcSchedOn', d.deliveryScheduleOn) +
        '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">' +
        '<span>' + field(ooT('Delivery from', 'التوصيل من'), 'dcDelFrom',
          d.deliveryHours.from, 'time') + '</span>' +
        '<span>' + field(ooT('Delivery to', 'التوصيل إلى'), 'dcDelTo',
          d.deliveryHours.to, 'time') + '</span></div>' +
        field(ooT('Extra delivery range outside Al-Muhammadiyah (km) — 0 = Al-Muhammadiyah only',
            'نطاق توصيل إضافي خارج المحمدية (كم) — 0 = المحمدية فقط'), 'dcRadius',
          d.deliveryExtraKm, 'number',
          'inputmode="decimal" step="0.5" min="0" max="50"') +
        field(ooT('Max running delivery orders — 0 = no limit',
            'الحد الأقصى لطلبات التوصيل الجارية — 0 = بلا حد'), 'dcMaxRunning',
          d.maxRunningDeliveryOrders, 'number',
          'inputmode="numeric" step="1" min="0" max="20"') +
        '<p data-no-i18n style="margin:2px 0 10px;font-weight:900;font-size:13px;' +
        'border-radius:999px;padding:7px 13px;display:inline-block;' +
        (d.maxRunningDeliveryOrders > 0 &&
          d.deliveryRunningCount >= d.maxRunningDeliveryOrders
          ? 'background:#fdf1f1;color:#8c2b2b'
          : 'background:#e9f7ee;color:#15803d') + '">' +
        esc(d.maxRunningDeliveryOrders > 0
          ? ooT('Delivery ' + d.deliveryRunningCount + '/' +
              d.maxRunningDeliveryOrders +
              (d.deliveryRunningCount >= d.maxRunningDeliveryOrders
                ? ' — new delivery paused' : ' — open'),
              'التوصيل ' + d.deliveryRunningCount + '/' +
              d.maxRunningDeliveryOrders +
              (d.deliveryRunningCount >= d.maxRunningDeliveryOrders
                ? ' — التوصيل الجديد متوقف مؤقتاً' : ' — مفتوح'))
          : ooT('Delivery — no limit', 'التوصيل — بلا حد')) + '</p>' +
        dcSaveBtn();
      document.getElementById('dcSave').onclick = function () {
        var btn = this;
        var onlineOn = dcChecked('dcOnlineOn');
        var onlineMsgEn = val('dcOnlineMsgEn').trim().slice(0, 300);
        var onlineMsgAr = val('dcOnlineMsgAr').trim().slice(0, 300);
        var onlineMsg = onlineMsgEn || onlineMsgAr;
        var extraKm = Math.min(50, Math.max(0, num('dcRadius') || 0));
        var maxRunning = (OO && OO.clampMaxRunningDeliveryOrders)
          ? OO.clampMaxRunningDeliveryOrders(val('dcMaxRunning')) : 2;
        var map = { onlineDeliveryOn: onlineOn,
          onlineDeliveryMessage: onlineMsg,
          onlineDeliveryMessageEn: onlineMsgEn,
          onlineDeliveryMessageAr: onlineMsgAr,
          deliveryScheduleOn: dcChecked('dcSchedOn'),
          deliveryHours: { from: dcTime(val('dcDelFrom'), '13:00'),
            to: dcTime(val('dcDelTo'), '01:00') },
          deliveryExtraKm: extraKm,
          maxRunningDeliveryOrders: maxRunning };
        function save() {
          return dcWrite(btn, function () {
            return dcPatchRoot(map).then(function () {
              return Promise.all([
                dcPut('publicSettings/onlineDeliveryUpdatedBy', ooUserName()),
                dcPut('publicSettings/onlineDeliveryUpdatedAt', Date.now())
              ]);
            }).then(function () {
              ooDeliveryOn = onlineOn; ooDeliveryMsg = onlineMsg;
              if (dcCache) {
                dcCache.onlineDeliveryOn = onlineOn;
                dcCache.onlineDeliveryMessage = onlineMsg;
              }
              var r = document.getElementById('dcRadius');
              if (r) r.value = extraKm;
              var mr = document.getElementById('dcMaxRunning');
              if (mr) mr.value = maxRunning;
            });
          });
        }
        if (!onlineOn && d.onlineOn) {
          ooConfirm(ooT('Turn OFF online delivery? Customers will see the closed message.',
            'إيقاف التوصيل الإلكتروني؟ سيرى العملاء رسالة الإغلاق.'),
            ooT('Turn OFF', 'إيقاف')).then(function (ok) { if (ok) save(); });
        } else save();
      };
    });
  }
  function dcOffersPage() {
    dcPage('Offers', 'العروض', 'Free delivery and discount',
      'التوصيل المجاني والخصم', function (el, d) {
      el.innerHTML =
        dcCheck(ooT('Free delivery ON', 'التوصيل المجاني مفتوح'),
          'dcFreeOn', d.offerFreeDelivery) +
        field(ooT('Free delivery from (SAR)', 'توصيل مجاني من (ر.س)'),
          'dcFreeThreshold', d.offerFreeThreshold, 'number',
          'inputmode="decimal" min="0"') +
        field(ooT('Delivery charge (SAR)', 'رسوم التوصيل (ر.س)'),
          'dcCharge', d.offerDeliveryCharge, 'number',
          'inputmode="decimal" min="0"') +
        dcCheck(ooT('Discount ON', 'الخصم مفتوح'),
          'dcDiscOn', d.offerDiscount) +
        field(ooT('Discount from (SAR)', 'الخصم من (ر.س)'),
          'dcDiscThreshold', d.offerDiscountThreshold, 'number',
          'inputmode="decimal" min="0"') +
        field(ooT('Discount percent (%)', 'نسبة الخصم (%)'),
          'dcDiscPercent', d.offerDiscountPercent, 'number',
          'inputmode="decimal" min="0" max="100"') +
        dcSaveBtn();
      document.getElementById('dcSave').onclick = function () {
        var percent = Math.min(100, Math.max(0, num('dcDiscPercent')));
        dcWrite(this, function () {
          return dcPatchRoot({
            offerFreeDelivery: dcChecked('dcFreeOn'),
            offerFreeThreshold: Math.max(0, num('dcFreeThreshold')),
            offerDeliveryCharge: Math.max(0, num('dcCharge')),
            offerDiscount: dcChecked('dcDiscOn'),
            offerDiscountThreshold: Math.max(0, num('dcDiscThreshold')),
            offerDiscountPercent: percent });
        }).then(function (r) {
          if (r && r.ok) document.getElementById('dcDiscPercent').value = percent;
        });
      };
    });
  }
  function dcGiftImg(p) {
    var cand = [p && p.imageHD, p && p.imageHd, p && p.hdImage,
      p && p.icon, p && p.image, p && p.photo, p && p.imageUrl, p && p.img];
    for (var i = 0; i < cand.length; i++) {
      var v = String(cand[i] || '').trim();
      if (/^(https?:\/\/|data:image\/|\/)/i.test(v)) return v;
    }
    return '';
  }
  function dcGiftName(p) {
    return String((p && (p.nameEn || p.name)) || '').trim();
  }
  function dcMemberPage() {
    dcPage('Member & Gift', 'العضوية والهدية',
      'Member levels and free gift', 'مستويات العضوية والهدية المجانية',
      function (el, d) {
      var ml = d.memberLevels, mg = d.memberGift;
      el.innerHTML =
        dcCheck(ooT('Member badge ON', 'شارة العضوية مفتوحة'),
          'dcMemberOn', ml.on) +
        field(ooT('Silver from (orders)', 'الفضي من (طلبات)'),
          'dcSilver', ml.silver, 'number', 'inputmode="numeric" min="1"') +
        field(ooT('Gold from (orders)', 'الذهبي من (طلبات)'),
          'dcGold', ml.gold, 'number', 'inputmode="numeric" min="2"') +
        field(ooT('Premium from (orders)', 'المميز من (طلبات)'),
          'dcPremium', ml.premium, 'number', 'inputmode="numeric" min="3"') +
        '<h2 style="margin:16px 0 4px;font-size:16px">' +
        ooT('Free Gift', 'الهدية المجانية') + '</h2>' +
        dcCheck(ooT('Gift ON', 'الهدية مفتوحة'), 'dcGiftOn', mg.on) +
        field(ooT('After Premium, gift every (orders)', 'بعد المميز، هدية كل (طلبات)'),
          'dcGiftTarget', mg.target, 'number', 'inputmode="numeric" min="1"') +
        '<div id="dcGiftPreview"></div>' +
        '<div class="admBtns one"><button type="button" class="admBtn" ' +
        'id="dcGiftPickBtn">🎁 ' +
        ooT('Select free item', 'اختر الهدية المجانية') + ' ›</button></div>' +
        '<div id="dcGiftPickWrap" hidden>' +
        field(ooT('Search menu', 'بحث في القائمة'), 'dcGiftSearch', '',
          'search') +
        '<div id="dcGiftList" style="max-height:360px;overflow-y:auto;' +
        'margin:8px 0"><p class="muted">' +
        ooT('Loading menu…', 'جارٍ تحميل القائمة…') + '</p></div></div>' +
        '<input type="hidden" id="dcGiftEn" value="' + esc(mg.giftEn) + '">' +
        '<input type="hidden" id="dcGiftAr" value="' + esc(mg.giftAr) + '">' +
        '<input type="hidden" id="dcGiftImg" value="' + esc(mg.giftImg) + '">' +
        dcSaveBtn();
      var products = dcGiftProducts;
      function preview() {
        var box = document.getElementById('dcGiftPreview');
        if (!box) return;
        var img = val('dcGiftImg'), en = val('dcGiftEn'), ar = val('dcGiftAr');
        if (!img && !en && !ar) { box.innerHTML = ''; return; }
        var name = ui.getLang() === 'ar' ? (ar || en) : (en || ar);
        box.innerHTML = '<div class="admRow">' +
          (img ? '<img src="' + esc(img) + '" alt="" ' +
            'style="width:46px;height:46px;border-radius:11px;object-fit:cover;flex:none" ' +
            'onerror="this.style.display=\'none\'">' : '') +
          '<div class="admGrow"><small>' +
          ooT('Selected gift', 'الهدية المختارة') + '</small><b>' +
          esc(name) + '</b></div></div>';
      }
      function selected(p) {
        var en = val('dcGiftEn'), img = val('dcGiftImg'), pi = dcGiftImg(p);
        return (!!img && !!pi && img === pi) ||
          (!!en && dcGiftName(p).toLowerCase() === en.toLowerCase());
      }
      function drawList() {
        var list = document.getElementById('dcGiftList');
        if (!list) return;
        if (!products) return;
        var q = val('dcGiftSearch').toLowerCase();
        var items = products.filter(function (p) {
          return !q || (dcGiftName(p) + ' ' + (p.nameAr || ''))
            .toLowerCase().indexOf(q) > -1;
        });
        if (!items.length) {
          list.innerHTML = '<p class="muted">' +
            ooT('No menu items found.', 'لا توجد أصناف.') + '</p>';
          return;
        }
        list.innerHTML = items.map(function (p, i) {
          var img = dcGiftImg(p), sel = selected(p);
          var name = ui.getLang() === 'ar'
            ? (String(p.nameAr || '').trim() || dcGiftName(p))
            : dcGiftName(p);
          var price = parseFloat(p.price);
          return '<button type="button" data-dc-gift="' + i + '" ' +
            'aria-pressed="' + sel + '" style="display:flex;align-items:center;' +
            'gap:10px;width:100%;text-align:start;padding:7px 10px;' +
            'margin-bottom:6px;border-radius:12px;cursor:pointer;' +
            'font-family:inherit;background:' +
            (sel ? '#f7ecd2' : 'rgba(255,255,255,.92)') +
            ';border:' + (sel ? '2px solid #c9a24b'
              : '1px solid rgba(201,162,75,.45)') + '">' +
            (img ? '<img src="' + esc(img) + '" alt="" loading="lazy" ' +
              'style="width:46px;height:46px;border-radius:11px;' +
              'object-fit:cover;flex:none;background:#f6ece7" ' +
              'onerror="this.style.display=\'none\'">'
              : '<span style="width:46px;height:46px;border-radius:11px;' +
                'flex:none;background:#f6ece7"></span>') +
            '<span style="flex:1;min-width:0"><b style="display:block;' +
            'font-size:14px;white-space:normal;overflow-wrap:normal;word-break:normal;line-height:1.3">' + esc(name) + '</b>' +
            (isFinite(price) ? '<small style="color:#7a6870;font-weight:800">' +
              price.toFixed(2) + ooT(' SAR', ' ر.س') + '</small>' : '') +
            '</span>' +
            (sel ? '<span style="flex:none;background:#0a7a55;color:#fff;' +
              'border-radius:999px;width:26px;height:26px;display:flex;' +
              'align-items:center;justify-content:center;font-weight:900">' +
              '✓</span>' : '') +
            '</button>';
        }).join('');
        list.querySelectorAll('[data-dc-gift]').forEach(function (row) {
          row.onclick = function () {
            var p = items[parseInt(row.dataset.dcGift, 10)];
            if (!p) return;
            document.getElementById('dcGiftEn').value = dcGiftName(p);
            document.getElementById('dcGiftAr').value =
              String(p.nameAr || '').trim() || dcGiftName(p);
            document.getElementById('dcGiftImg').value = dcGiftImg(p);
            preview(); drawList();
            var pw = document.getElementById('dcGiftPickWrap');
            if (pw) pw.hidden = true;
          };
        });
      }
      function loadProducts() {
        var list = document.getElementById('dcGiftList');
        if (list) list.innerHTML = '<p class="muted">' +
          ooT('Loading menu…', 'جارٍ تحميل القائمة…') + '</p>';
        dcEnsure().then(function () {
          return live.transport._get('products');
        }).catch(function () {
          return fetch('https://cup-and-go-pos-e0ad1-default-rtdb.firebaseio.com/products.json',
            { cache: 'no-store' }).then(function (r) {
              if (!r.ok) throw new Error('http ' + r.status);
              return r.json();
            });
        }).then(function (raw) {
          var arr = Array.isArray(raw) ? raw
            : (raw && typeof raw === 'object'
              ? Object.keys(raw).map(function (k) { return raw[k]; }) : []);
          products = arr.filter(function (p) {
            return p && typeof p === 'object' && dcGiftName(p);
          }).sort(function (a, b) {
            return dcGiftName(a).localeCompare(dcGiftName(b));
          });
          if (!products.length) throw new Error('empty');
          dcGiftProducts = products;
          drawList();
        }).catch(function () {
          if (products && products.length) { drawList(); return; }
          products = null;
          var l = document.getElementById('dcGiftList');
          if (!l) return;
          l.innerHTML = '<p class="muted">' + ooT(
            'Menu items could not load — check internet and retry.',
            'تعذر تحميل أصناف القائمة — تحقق من الإنترنت وحاول مجدداً.') +
            '</p><div class="admBtns one"><button type="button" ' +
            'class="admBtn" id="dcGiftRetry">' +
            ooT('Retry', 'إعادة المحاولة') + '</button></div>';
          document.getElementById('dcGiftRetry').onclick = loadProducts;
        });
      }
      preview();
      var pickBtn = document.getElementById('dcGiftPickBtn');
      if (pickBtn) pickBtn.onclick = function () {
        var pw = document.getElementById('dcGiftPickWrap');
        if (pw) { pw.hidden = !pw.hidden; if (!pw.hidden) loadProducts(); }
      };
      if (products) drawList();
      loadProducts();
      document.getElementById('dcGiftSearch').oninput = drawList;
      ['dcGiftEn', 'dcGiftAr', 'dcGiftImg'].forEach(function (id) {
        document.getElementById(id).addEventListener('input', preview);
        document.getElementById(id).addEventListener('change', drawList);
      });
      document.getElementById('dcSave').onclick = function () {
        /* Same as old admin: levels always increasing. */
        var silver = Math.max(1, parseInt(val('dcSilver'), 10) || 5);
        var gold = Math.max(silver + 1, parseInt(val('dcGold'), 10) || 15);
        var premium = Math.max(gold + 1, parseInt(val('dcPremium'), 10) || 30);
        var levels = { on: dcChecked('dcMemberOn'), silver: silver,
          gold: gold, premium: premium };
        var gift = { on: dcChecked('dcGiftOn'),
          target: Math.max(1, parseInt(val('dcGiftTarget'), 10) || 10),
          giftEn: val('dcGiftEn'), giftAr: val('dcGiftAr'),
          giftImg: val('dcGiftImg') };
        dcWrite(this, function () {
          return dcPatchRoot({ memberLevels: levels, memberGift: gift });
        }).then(function (r) {
          if (r && r.ok) {
            document.getElementById('dcSilver').value = silver;
            document.getElementById('dcGold').value = gold;
            document.getElementById('dcPremium').value = premium;
          }
        });
      };
    });
  }
  function dcHeadlinePage() {
    dcPage('Headline', 'الشريط الإعلاني',
      'Scrolling headline in the customer app',
      'الشريط المتحرك في تطبيق العملاء', function (el, d) {
      el.innerHTML =
        dcCheck(ooT('Show headline', 'إظهار الشريط'),
          'dcHeadlineOn', d.headlineOn) +
        field(ooT('Headline (Arabic)', 'الشريط (عربي)'),
          'dcHeadlineAr', d.headlineAr) +
        field(ooT('Headline (English)', 'الشريط (إنجليزي)'),
          'dcHeadlineEn', d.headlineEn) +
        dcSaveBtn();
      document.getElementById('dcSave').onclick = function () {
        dcWrite(this, function () {
          return dcPatchRoot({ headlineOn: dcChecked('dcHeadlineOn'),
            headlineAr: val('dcHeadlineAr'),
            headlineEn: val('dcHeadlineEn') });
        });
      };
    });
  }
  function dcWaitPage() {
    dcPage('Wait & Location', 'الانتظار والموقع',
      'Order waiting time and shop location',
      'وقت انتظار الطلب وموقع المتجر', function (el, d) {
      el.innerHTML =
        field(ooT('Wait time (minutes)', 'وقت الانتظار (دقائق)'),
          'dcWait', d.waitTime, 'number',
          'inputmode="numeric" min="1" max="180"') +
        field(ooT('Auto-cancel if not accepted (minutes) — default 4',
            'الإلغاء التلقائي إذا لم يُقبل (دقائق) — الافتراضي 4'),
          'dcAutoCancel', d.autoCancelMinutes, 'number',
          'inputmode="numeric" min="1" max="30" step="1"') +
        '<p style="margin:2px 0 10px;color:#7a6a6e;font-weight:700;font-size:13px">' +
        esc(ooT('If an online order is not Accepted within this time, it auto-cancels and the customer gets a polite sorry message. Applies to waiting orders too.',
          'إذا لم يُقبل طلب إلكتروني خلال هذا الوقت، يُلغى تلقائياً ويصل العميل اعتذار لطيف. ينطبق على الطلبات المنتظرة أيضاً.')) +
        '</p>' +
        field(ooT('Shop location', 'موقع المتجر'), 'dcLocation', d.location) +
        dcSaveBtn();
      document.getElementById('dcSave').onclick = function () {
        var wait = Math.min(180, Math.max(1,
          parseInt(val('dcWait'), 10) || 15));
        var autoCancel = (OO && OO.clampAutoCancelMinutes)
          ? OO.clampAutoCancelMinutes(val('dcAutoCancel')) : 4;
        dcWrite(this, function () {
          return dcPatchRoot({ waitTime: wait,
            autoCancelMinutes: autoCancel,
            location: val('dcLocation') });
        }).then(function (r) {
          if (r && r.ok) {
            document.getElementById('dcWait').value = wait;
            document.getElementById('dcAutoCancel').value = autoCancel;
          }
        });
      };
    });
  }
  function dcBlockedPage() {
    dcPage('Blocked Customers', 'العملاء المحظورون',
      'Blocked numbers cannot order delivery — pickup still allowed',
      'الأرقام المحظورة لا تطلب توصيلاً — والاستلام من المتجر متاح',
      function (el, d) {
      function draw() {
        var blocked = d.blockedCustomers || {};
        var phones = Object.keys(blocked).filter(function (ph) {
          var e = blocked[ph];
          return e && (typeof e !== 'object' || e.blocked !== false);
        }).sort();
        el.innerHTML =
          field(ooT('Customer name (optional)', 'اسم العميل (اختياري)'),
            'dcBlkName', '') +
          field(ooT('Phone number', 'رقم الجوال'), 'dcBlkPhone', '', 'tel',
            'inputmode="tel" placeholder="05xxxxxxxx"') +
          '<div class="admBtns one"><button type="button" ' +
          'class="admBtn danger" id="dcBlkAdd">' +
          ooT('Block', 'حظر') + '</button></div>' +
          '<h2 style="margin:16px 0 4px;font-size:16px">' +
          ooT('Blocked', 'المحظورون') + ' (' + phones.length + ')</h2>' +
          (phones.length ? phones.map(function (ph) {
            var e = blocked[ph];
            var name = (e && typeof e === 'object' && e.name) || '';
            return '<div class="admRow"><div class="admGrow"><b>' +
              esc(name || ooT('Customer', 'عميل')) + '</b><small dir="ltr">' +
              esc(ph) + '</small></div>' +
              '<button type="button" class="admBtn small" ' +
              'data-dc-unblock="' + esc(ph) + '" ' +
              'data-dc-name="' + esc(name) + '" style="color:#0a7a55">' +
              ooT('Unblock', 'إلغاء الحظر') + '</button></div>';
          }).join('')
          : '<p class="muted">' +
            ooT('No blocked customers.', 'لا يوجد عملاء محظورون.') + '</p>');
        document.getElementById('dcBlkAdd').onclick = function () {
          var btn = this, name = val('dcBlkName');
          var ph = dcPhone05(val('dcBlkPhone'));
          if (!ph) {
            dcErr(ooT('Enter a valid Saudi mobile number',
              'أدخل رقم جوال سعودي صحيح')); return;
          }
          var label = (name || ph) + ' • ' + ph;
          ooConfirm(ooT('Block ' + label +
              '? This number will not be able to order delivery.',
              'حظر ' + label + '؟ لن يتمكن هذا الرقم من طلب التوصيل.'),
            ooT('Block', 'حظر')).then(function (ok) {
            if (!ok) return;
            var entry = { name: name.slice(0, 100), blocked: true,
              at: Date.now(), by: ooUserName() };
            dcWrite(btn, function () {
              return dcPut('publicSettings/blockedCustomers/' + ph, entry)
                .then(function () {
                  d.blockedCustomers[ph] = entry;
                  ooBlocked[ph] = entry;
                  if (dcCache) {
                    if (!dcCache.blockedCustomers) dcCache.blockedCustomers = {};
                    dcCache.blockedCustomers[ph] = entry;
                  }
                  return privMirror('PUT',
                    'privateSettings/blockedCustomers/' + ph, entry);
                });
            }, ooT('Blocked — delivery off for this number, pickup still allowed',
              'تم الحظر — التوصيل متوقف لهذا الرقم، والاستلام من المتجر متاح'))
              .then(function (r) { if (r && r.ok) draw(); });
          });
        };
        el.querySelectorAll('[data-dc-unblock]').forEach(function (btn) {
          btn.onclick = function () {
            var ph = btn.dataset.dcUnblock, name = btn.dataset.dcName || '';
            var label = (name || ph) + ' • ' + ph;
            ooConfirm(ooT('Unblock ' + label +
                '? This number can order delivery again.',
                'إلغاء حظر ' + label + '؟ يمكن لهذا الرقم طلب التوصيل مجدداً.'),
              ooT('Unblock', 'إلغاء الحظر')).then(function (ok) {
              if (!ok) return;
              dcWrite(btn, function () {
                return dcEnsure().then(function () {
                  return live.transport._db('DELETE',
                    'publicSettings/blockedCustomers/' + ph);
                }).then(function (r) {
                  if (!r || !r.ok) throw new Error('write');
                  delete d.blockedCustomers[ph];
                  delete ooBlocked[ph];
                  if (dcCache && dcCache.blockedCustomers)
                    delete dcCache.blockedCustomers[ph];
                  return privMirror('PUT',
                    'privateSettings/blockedCustomers/' + ph,
                    { blocked: false, at: Date.now(),
                      by: ooUserName() });
                });
              }, ooT('Unblocked — this number can order delivery again',
                'تم إلغاء الحظر — يمكن لهذا الرقم طلب التوصيل مجدداً'))
                .then(function (r) { if (r && r.ok) draw(); });
            });
          };
        });
      }
      draw();
    });
  }
  /* Delivery Control section appended to Admin Settings: small
     boxes, each opens its own separate page (back = one page). */
  function dcAppendSettings(el) {
    if (!isAdmin()) return;
    var boxes = [
      ['driver', 'Driver & WhatsApp', 'السائق والواتساب', dcDriverPage, '🛵', 'Driver name & numbers', 'اسم السائق والأرقام'],
      ['drivertoggle', 'Driver ON / OFF', 'تشغيل / إيقاف السائق', dcDriverTogglePage, '🔔', 'Driver popups per cashier', 'تنبيهات السائق لكل كاشير'],
      ['hours', 'Opening Hours', 'ساعات العمل', dcHoursPage, '🕐', 'Hours & Friday break', 'الأوقات واستراحة الجمعة'],
      ['delivery', 'Online Delivery', 'التوصيل الإلكتروني', dcDeliveryPage, '🚚', 'On/off, schedule, radius', 'التشغيل والجدول والنطاق'],
      ['offers', 'Offers', 'العروض', dcOffersPage, '🏷️', 'Free delivery & discount', 'توصيل مجاني وخصم'],
      ['member', 'Member & Gift', 'العضوية والهدية', dcMemberPage, '🎁', 'Levels & free gift', 'المستويات والهدية'],
      ['headline', 'Headline', 'الشريط الإعلاني', dcHeadlinePage, '📣', 'Top app message', 'رسالة أعلى التطبيق'],
      ['wait', 'Wait & Location', 'الانتظار والموقع', dcWaitPage, '⏱️', 'Wait time & location', 'وقت الانتظار والموقع'],
      ['blocked', 'Blocked Customers', 'العملاء المحظورون', dcBlockedPage, '🚫', 'Blocked numbers', 'الأرقام المحظورة']
    ];
    el.insertAdjacentHTML('beforeend',
      '<div data-no-i18n>' +
      '<p class="muted">' + ooT(
        'Customer app delivery settings — tap a box to open its page.',
        'إعدادات توصيل تطبيق العملاء — اضغط أي مربع لفتح صفحته.') + '</p>' +
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:9px;width:100%">' +
      boxes.map(function (b) {
        return '<button type="button" data-dc-box="' + b[0] +
          '" style="position:relative;text-align:start;width:100%;min-height:0;' +
          'padding:12px 13px;border:1.5px solid #ecd9ae;border-radius:15px;cursor:pointer;' +
          'background:linear-gradient(165deg,#fff,#fdf8f3);font-family:inherit;' +
          'box-shadow:0 3px 12px rgba(93,18,32,.06)">' +
          '<span aria-hidden="true" style="display:flex;align-items:center;justify-content:center;' +
          'width:30px;height:30px;border-radius:9px;margin-bottom:7px;font-size:15px;' +
          'background:linear-gradient(135deg,#8c1730,#5d1220)">' + b[4] + '</span>' +
          '<span aria-hidden="true" style="position:absolute;top:13px;inset-inline-end:14px;' +
          'color:#c9a24b;font-size:19px;font-weight:900">' +
          (document.documentElement.lang === 'ar' ? '‹' : '›') + '</span>' +
          '<b style="display:block;font-size:14px;color:#5d1220;line-height:1.3">' +
          esc(ooT(b[1], b[2])) + '</b>' +
          '<small style="display:block;margin-top:4px;font-size:11.5px;color:#8a7378;' +
          'font-weight:600;line-height:1.45">' + esc(ooT(b[5], b[6])) + '</small></button>';
      }).join('') + '</div></div>');
    el.querySelectorAll('[data-dc-box]').forEach(function (btn) {
      btn.onclick = function () {
        if (!isAdmin()) {
          msg(ooT('Admin only.', 'للمدير فقط.'), 'err'); return;
        }
        var box = boxes.filter(function (b) {
          return b[0] === btn.dataset.dcBox;
        })[0];
        if (box) box[3]();
      };
    });
  }

  /* ---------- sector renderers ---------- */
  var RENDER = {
    'online-orders': function (el) { ooCashierPage(el); },
    'online-report': function (el) { ooReportPage(el); },
    'delivery-control': function (el) { dcAppendSettings(el); },
    'gift-redeem': function (el) {
      el.insertAdjacentHTML('beforeend',
        '<div id="giftRedeemHost" data-no-i18n></div>');
    },
    'print-status': function (el) {
      /* Queued / not-yet-printed orders + Retry (Admin + employee).
         Drawer opens the status page directly; this renderer is the
         same list inside the sector page. */
      function draw() {
        var list = live.visibleQueuedOrders ? live.visibleQueuedOrders() : [];
        el.innerHTML = list.length ? list.map(function (o) {
          return '<div class="admRow"><div class="admGrow"><b>' + money(o.total) +
            ' · ' + esc(o.payment) + '</b><small>' + esc(statusLabel(o)) + (o.cashier ? ' · ' + esc(o.cashier) : '') +
            '</small></div>' +
            '<button class="admBtn small" data-retry="' + esc(o.idempotencyKey) + '">' + t('retry') + '</button>' +
            '<button class="admBtn small" data-dismiss="' + esc(o.idempotencyKey) + '">' + t('dismiss') + '</button></div>';
        }).join('') : '<p class="muted">' + t('noData') + '</p>';
        el.querySelectorAll('[data-retry]').forEach(function (b) {
          b.onclick = function () {
            btnFeedback(b, function () { return live.retryByKey(b.dataset.retry); })
              .then(function () { setTimeout(draw, 2700); });
          };
        });
        el.querySelectorAll('[data-dismiss]').forEach(function (b) {
          b.onclick = function () {
            if (!live.dismissByKey || b.dataset.busy) return;
            var force = b.dataset.confirm === '1'; var orig = b.innerHTML;
            b.dataset.busy = '1'; b.disabled = true;
            b.innerHTML = t('sendingBtn');
            live.dismissByKey(b.dataset.dismiss, force).then(function (r) {
              delete b.dataset.busy; b.disabled = false;
              if (r && r.ok) { b.innerHTML = t('clearedBtn'); setTimeout(draw, 900); }
              else {
                b.dataset.confirm = '1'; b.innerHTML = t('dismissConfirm');
                setTimeout(function () {
                  if (b.isConnected) { b.innerHTML = orig; delete b.dataset.confirm; }
                }, 6000);
              }
            }, function () { delete b.dataset.busy; b.disabled = false; b.innerHTML = orig; });
          };
        });
      }
      draw();
      if (live.refreshStatuses) live.refreshStatuses().then(draw);
    },
    'receipts': function (el) {
      /* Date + Search beside it, same as computer Receipts
         (Mohammed 2027-01-01): pick a date, tap Search, that
         day's receipts come — old imported history included.
         Order number above still filters / finds one invoice. */
      var receiptToday = new Date(Date.now() + 3 * 3600 * 1000)
        .toISOString().slice(0, 10);
      el.insertAdjacentHTML('beforeend',
        field(t('search'), 'admReceiptSearch', '', 'search', 'placeholder="' + ooT('Order number', 'رقم الطلب') + '"') +
        '<div style="display:flex;gap:8px;align-items:stretch;margin-top:8px">' +
        /* Global .primary{width:100%} squeezed the date box tiny
           beside Search (live 2027-01-01): pin both widths here. */
        '<input id="admReceiptDate" type="date" value="' + receiptToday +
        '" style="flex:1 1 auto;width:auto;min-width:0;height:50px">' +
        '<button class="admBtn primary" id="admReceiptDateSearch" data-no-i18n ' +
        'style="flex:0 0 110px;width:110px;min-width:110px">' + ooT('Search', 'بحث') + '</button></div>' +
        '<div id="admReceiptSync"></div><div id="admReceiptList"></div>');
      function draw(list) {
        /* Date serial order: newest date first, highest invoice first. */
        list = OO ? OO.sortReceipts(list) : list;
        /* Clean row (Mohammed 2026-12-17 23:28): order number,
           type badge and View/Save only — NO amount (amount is
           inside View), no date/cashier/payment clutter. Number,
           badge and buttons in straight aligned columns. Type is
           ONLINE / PICKUP / REJECTED / SHOP. */
        document.getElementById('admReceiptList').innerHTML = list.length ? list.map(function (o, i) {
          var ch = OO ? OO.saleChannel(o) : 'shop';
          var chTxt = ch === 'rejected' ? 'REJECTED' : ch === 'pickup' ? 'PICKUP'
            : (ch === 'delivery' || ch === 'online') ? 'ONLINE' : 'SHOP';
          var chBg = ch === 'rejected' ? '#b3261e' : ch === 'pickup' ? '#1d6fb8'
            : (ch === 'delivery' || ch === 'online') ? '#0a7a55' : '#e8dde0';
          var chFg = ch === 'shop' ? '#3a0d15' : '#fff';
          var num = o.invoice || (OO && o.key ? OO.shortId(o) : '—');
          return '<div class="admRow"><div class="admGrow"><b style="display:flex;align-items:center;gap:10px">' +
            '<span style="min-width:86px">#' + esc(num) + '</span>' +
            '<span style="background:' + chBg + ';color:' + chFg + ';border-radius:999px;' +
            'padding:2px 9px;font-size:11px;font-weight:900;min-width:76px;text-align:center;box-sizing:border-box">' + chTxt + '</span></b></div>' +
            '<button class="admBtn small" style="min-width:74px" data-view="' + i + '">' + t('view') + '</button>' +
            '<button class="admBtn small" style="min-width:74px" data-save="' + i + '">' + t('savePdf') + '</button></div>';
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
              /* Printed-inside only on a true ack (audit bug 42):
                 an invoice / restored row alone never claims paper. */
              if (order.status === 'printed_inside')
                setBanner('ok', t('printedOk'));
              else if (!order.status && order.invoice)
                setBanner('ok', ooT('Saved in shop', 'محفوظ في المتجر'));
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
                           (r.status === 'applied' && r.result &&
                            (r.result.printed === false ||
                             String(r.result).indexOf('"printed":false') > -1)))
                    setBanner('err', t('printFailed'));
                  /* applied without a printed ack: keep waiting,
                     never claim Printed inside (bugs 26/42). */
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
              (isOld ? '<p class="muted">' +
                ooT('History — view only on phone. Reprint on the shop computer.',
                  'السجل — عرض فقط على الهاتف. أعد الطباعة على كمبيوتر المحل.') +
                '</p>' : '') +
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
                  ooT('Credit Note / Refund', 'إشعار دائن / استرداد') +
                  '</button></div>'
                : ''));
            if (isOld) setBanner('ok', ooT('Saved in shop history',
              'محفوظ في سجل المحل'));
            else bannerFromOrder();
            if (!isOld && !bannerDone()) startBannerPoll();
            var saveBtn = document.getElementById('admReceiptSave');
            if (saveBtn) saveBtn.onclick = function () { saveReceiptPdf(order); };
            var shareBtn = document.getElementById('admReceiptShare');
            if (shareBtn) shareBtn.onclick = function () { saveReceiptPdf(order, true); };
            var reprintBtn = document.getElementById('admReprint');
            if (reprintBtn) reprintBtn.onclick = function () {
              setBanner('wait', t('waiting'));
              btnFeedback(reprintBtn, function () { return live.reprint(order); }).then(function (r) {
                if (!r || !r.ok) { setBanner('err', t('printFailed')); return; }
                if (r.commandKey) reprintKey = r.commandKey;
                startBannerPoll();
              }).catch(function () { setBanner('err', t('printFailed')); });
            };
            var creditBtn = document.getElementById('admCreditNote');
            if (creditBtn) creditBtn.onclick = function () {
              openSub(ooT('Credit Note / Refund', 'إشعار دائن / استرداد'),
                'Original invoice #' + order.invoice, function (el3) {
                el3.insertAdjacentHTML('beforeend',
                  field(t('amount') + ' (SAR)', 'admCreditAmount',
                    Q.round2(Math.abs(order.total || 0)).toFixed(2), 'number',
                    'inputmode="decimal" step="0.01" min="0"') +
                  field(ooT('Reason', 'السبب'), 'admCreditReason', '') +
                  '<p class="muted">' + ooT(
                    'A credit note is a new negative document linked to invoice #',
                    'الإشعار الدائن مستند سالب جديد مرتبط بالفاتورة #') +
                  esc(order.invoice) + ooT(
                    '. The original invoice and reports are never deleted. Admin PIN again + shop computer confirmation required.',
                    '. الفاتورة الأصلية والتقارير لا تُحذف أبداً. يلزم رقم المدير مجدداً وتأكيد كمبيوتر المحل.') +
                  '</p>' +
                  '<div class="admBtns one"><button class="admBtn danger" id="admCreditSend">' +
                  ooT('Request credit note', 'طلب إشعار دائن') +
                  '</button></div>');
                document.getElementById('admCreditSend').onclick = function () {
                  var amount = Q.round2(num('admCreditAmount'));
                  var reason = val('admCreditReason');
                  if (!(amount > 0) || amount > Math.abs(order.total || 0)) {
                    msg(t('amount') + ': 0 – ' + money(Math.abs(order.total || 0)), 'err');
                    return;
                  }
                  if (!reason) { msg(ooT('Reason', 'السبب'), 'err'); return; }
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
      var dateSearchActive = false;
      function localForDate(date) {
        return all.filter(function (o) {
          if (o.date) return o.date === date;
          return o.ts && new Date(o.ts + 3 * 3600 * 1000)
            .toISOString().slice(0, 10) === date;
        });
      }
      /* Display-only merge for a date search: fetched old rows are
         NOT saved into phone history, so the 300-row history cap
         can never evict new sales. Local row wins on status. */
      function drawDateRows(rows, date) {
        var byInvoice = {}, out = [];
        (rows || []).forEach(function (r) {
          if (!r || r.invoice == null) return;
          byInvoice[r.invoice] = r; out.push(r);
        });
        localForDate(date).forEach(function (o) {
          if (o.invoice != null && byInvoice[o.invoice]) {
            var merged = Object.assign({}, byInvoice[o.invoice], o);
            out[out.indexOf(byInvoice[o.invoice])] = merged;
            byInvoice[o.invoice] = merged;
          } else out.push(o);
        });
        draw(out);
        return out.length;
      }
      function fetchDate(date) {
        if (!live.transport || !live.transport.listReceiptsByDate)
          return Promise.resolve(drawDateRows([], date));
        return live.transport.listReceiptsByDate(date)
          .then(function (rows) { return drawDateRows(rows, date); })
          .catch(function () { return drawDateRows([], date); });
      }
      function pollArchive(cmd, done) {
        var tries = 0;
        var iv = setInterval(function () {
          tries++;
          var finish = function (state) {
            clearInterval(iv); done(state);
          };
          if (!document.getElementById('admReceiptList')) {
            clearInterval(iv); return;
          }
          var check = function () {
            var r = live.commandResult && live.commandResult(cmd.commandKey);
            if (r && r.status === 'applied') finish('applied');
            else if (r && r.status === 'rejected') finish('rejected');
            else if (tries > 45) finish('timeout');
          };
          if (live.refreshCommands) live.refreshCommands().then(check);
          else check();
        }, 2000);
      }
      document.getElementById('admReceiptDateSearch').onclick = function () {
        var q = val('admReceiptSearch').trim();
        if (/^\d+$/.test(q)) {
          /* One invoice from history (old or new). */
          dateSearchActive = true;
          var cmd1 = send('archive.lookup',
            { kind: 'archive-lookup', invoice: Number(q) });
          if (!cmd1) return;
          msg(ooT('Searching history…', 'جارٍ البحث في السجل…'), 'ok');
          pollArchive(cmd1, function () {
            var show = function (row) {
              if (row) {
                draw([row]);
                msg(ooT('Receipt #', 'تم العثور على الإيصال #') +
                  row.invoice + ooT(' found', ''), 'ok');
              } else {
                draw([]);
                msg(ooT('Receipt not found — shop computer must be online',
                  'الإيصال غير موجود — يجب أن يكون كمبيوتر المحل متصلاً'), 'err');
              }
            };
            if (live.transport && live.transport.getReceipt)
              live.transport.getReceipt(Number(q)).then(show)
                .catch(function () { show(null); });
            else show(null);
          });
          return;
        }
        var date = val('admReceiptDate');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
          msg(ooT('Pick a date', 'اختر التاريخ'), 'err'); return;
        }
        dateSearchActive = true;
        /* Already-published rows show at once; the computer then
           publishes that day from its archive and we fetch again. */
        fetchDate(date);
        var cmd = send('archive.lookup',
          { kind: 'archive-lookup', date: date });
        if (!cmd) return;
        /* After send(): its generic queued text must not replace
           the Searching message. */
        msg(ooT('Searching history…', 'جارٍ البحث في السجل…'), 'ok');
        var fetchIv = setInterval(function () {
          if (!document.getElementById('admReceiptList')) {
            clearInterval(fetchIv); return;
          }
          fetchDate(date).then(function (c) {
            if (c) clearInterval(fetchIv);
          });
        }, 6000);
        pollArchive(cmd, function (state) {
          clearInterval(fetchIv);
          fetchDate(date).then(function (count) {
            if (count) {
              msg(count + ooT(' receipts — ', ' إيصال — ') + date, 'ok');
            } else if (state === 'applied') {
              msg(ooT('No receipts on ', 'لا إيصالات في ') + date, 'err');
            } else {
              msg(ooT('No receipts yet — shop computer must be online, then Search again',
                'لا إيصالات بعد — يجب أن يكون كمبيوتر المحل متصلاً ثم ابحث مجدداً'), 'err');
            }
          });
        });
      };
      document.getElementById('admReceiptSearch').oninput = function () {
        dateSearchActive = false;
        var q = val('admReceiptSearch').toLowerCase();
        draw(all.filter(function (o) {
          return JSON.stringify(o).toLowerCase().indexOf(q) > -1;
        }));
      };
      /* Restore from the shop computer (last 300 receipts merged
         into phone history, deduped, print status kept). A failure
         shows a truthful one-language message + Retry above the
         phone-local rows — never a silent 'No data yet'. */
      function loadReceipts() {
        if (!live.restoreHistory) return;
        live.restoreHistory({ force: true }).then(function (r) {
          if (!document.getElementById('admReceiptList')) return;
          all = live.history();
          if (dateSearchActive) return;
          var q = val('admReceiptSearch').toLowerCase();
          draw(q ? all.filter(function (o) {
            return JSON.stringify(o).toLowerCase().indexOf(q) > -1;
          }) : all);
          if (r && r.ok) clearSyncError('admReceiptSync');
          else showSyncError('admReceiptSync',
            new Error((r && r.error) || 'receipt restore failed'),
            'receipts', loadReceipts);
        });
      }
      historyRefreshReceipts = function () {
        if (!document.getElementById('admReceiptList')) return;
        all = live.history();
        if (dateSearchActive) return;
        draw(all);
        clearSyncError('admReceiptSync');
      };
      loadReceipts();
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
          (o.date || new Date(o.ts + 3 * 3600 * 1000).toISOString().slice(0, 10)) === today();
      });
      var shopN = orders.filter(function (o) { return o.mode !== 'delivery'; }).length;
      var delN = orders.filter(function (o) { return o.mode === 'delivery'; }).length;
      var onlN = orders.filter(function (o) {
        return o.onlineOrderKey || o.source === 'Online Order';
      }).length;
      var itemN = orders.reduce(function (a, o) {
        return a + (o.items || []).reduce(function (x, i) {
          return x + (Number(i.qty) || 0);
        }, 0);
      }, 0);
      function cell(label, val, id) {
        return '<div class="todayCell"><span>' + label + '</span><b' +
          (id ? ' id="' + id + '"' : '') + '>' + val + '</b></div>';
      }
      el.insertAdjacentHTML('beforeend',
        '<div class="todayStrip">' +
        cell(ooT('Invoices', 'الفواتير'), orders.length, 'admTodayCount') +
        cell(ooT('Shop', 'المحل'), shopN) +
        cell(ooT('Delivery', 'التوصيل'), delN) +
        cell(ooT('Online', 'إلكتروني'), onlN) +
        cell(ooT('Items', 'الأصناف'), itemN) +
        '</div>' +
        '<p class="admCenter">' + t('orders') + ' · ' + today() + '</p>' +
        '<p class="admCenter" id="admTodayNote">' + t('phoneOnly') + '</p>');
      /* Live Analysis lives inside Admin Today Sales only
         (Mohammed 2026-12-14): no separate drawer sector, and a
         cashier's Today Sales stays count-only, never amounts. */
      if (isAdmin()) {
        RENDER.mountLiveAnalysis(el);
        /* Admin Today Sales (Mohammed 2027-01-02): counts +
           analysis graph, then BELOW the graph the Daily Total
           cashier frame and a Close button (Close Day moved here
           from Daily Report; same existing close-day page/power,
           computer closes + prints the close receipt). Stored
           closing receipts (with Niqati Free) under Closed Days.
           Employee stays count-only. */
        var closeHost = document.createElement('div');
        closeHost.id = 'admTodayClose';
        el.appendChild(closeHost);
        function drawTodayClose(closing, dateLabel, closings, days) {
          if (!document.getElementById('admTodayClose')) return;
          var closedHtml = '';
          if (closings && closings.length) {
            closedHtml = '<h2 style="margin:16px 0 6px">' +
              ooT('Closed Days', 'الأيام المغلقة') + '</h2>' +
              '<div id="admClosedDays"></div>';
          }
          closeHost.innerHTML =
            cashierFrameHTML(closing, dateLabel) +
            '<div class="admBtns one"><button class="admBtn primary" ' +
            'id="admTodayCloseBtn">' + ooT('Close', 'إغلاق') +
            '</button></div>' + closedHtml;
          document.getElementById('admTodayCloseBtn').onclick =
            function () { open('close-day'); };
          if (closings && closings.length) {
            var rows = closings.slice().reverse().map(function (c) {
              var dayRows = days && days[c.date];
              var grand = dayRows && dayRows.filter(function (r) {
                return r.label === 'Grand';
              })[0];
              return grand
                ? Object.assign({}, grand, { label: c.date })
                : { label: c.date, orders: c.invoices || 0,
                    cash: c.cash || 0, card: c.card || 0, other: 0,
                    delivery: c.delivery || 0, vat: 0,
                    total: c.grand || 0, items: [],
                    closing: null };
            });
            document.getElementById('admClosedDays').innerHTML =
              reportList(rows, 'Close Day');
          }
        }
        drawTodayClose(closingOfOrders(orders), today(), null, null);
        if (live.transport.getReports) {
          var ready2 = live.ensureStaffSession
            ? live.ensureStaffSession() : Promise.resolve(true);
          ready2.then(function () {
            return live.transport.getReports();
          }).then(function (r) {
            if (!r) return;
            var grand = r.daily && r.daily.rows &&
              r.daily.rows.filter(function (x) {
                return x.label === 'Grand';
              })[0];
            drawTodayClose(
              (grand && grand.closing) || closingOfOrders(orders),
              r.businessDay || today(), r.closings || null,
              r.days || null);
          }).catch(function () {});
        }
      }
      if (live.transport.getTodayCount) {
        live.transport.getTodayCount().then(function (r) {
          var count = r && (r.count != null ? r.count : r.orders);
          /* Computer count is for its open business day, which
             can be ahead of the calendar after Day Close
             (Mohammed 2027-01-01) — accept it and label its
             date instead of falling back to a calendar count
             that disagrees with the computer. */
          if (count != null) {
            document.getElementById('admTodayCount').textContent = count;
            var note = document.getElementById('admTodayNote');
            if (note) note.textContent = ooT('Shop computer', 'كمبيوتر المحل') +
              (r.date ? ' · ' + r.date : '');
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
      var lastCatalogSync = 0;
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
        /* One target, same on computer + mobile (Mohammed
           2027-01-02: changed on mobile, computer still showed
           2,000/200). Clock stamps alone cannot decide: phone
           and computer clocks differ, so an explicit Set Target
           save is marked pending with the catalog stamp it was
           based on. While pending, the phone keeps its saved
           values; once the catalog reflects them, the catalog
           is the source again. If the catalog stamp moves to a
           different value meanwhile, the computer changed it
           after — catalog wins. No pending save: catalog wins,
           phone-local only as fallback. */
        function pick(src, alt) {
          return A.targetsFromSettings({
            analysisSalesTarget: src.analysisSalesTarget != null
              ? src.analysisSalesTarget : alt.analysisSalesTarget,
            analysisTxnTarget: src.analysisTxnTarget != null
              ? src.analysisTxnTarget : alt.analysisTxnTarget });
        }
        if (ls.analysisTargetPending) {
          var same = +cs.analysisSalesTarget ===
              +ls.analysisSalesTarget &&
            +cs.analysisTxnTarget === +ls.analysisTxnTarget;
          var computerMoved = (+cs.analysisTargetAt || 0) !==
            (+ls.analysisTargetBaseAt || 0);
          if (same || computerMoved) {
            var state = local();
            state.settings = Object.assign({}, state.settings || {},
              { analysisTargetPending: false });
            saveLocal(state);
            return pick(cs, ls);
          }
          return pick(ls, cs);
        }
        return pick(cs, ls);
      }
      A.mount(host, {
        compact: true,
        refreshMs: 15000,
        businessDay: function () { return businessDay; },
        today: function () { return riyadhToday(); },
        lang: function () { return ui.getLang(); },
        getData: function () {
          /* Keep the catalog fresh while analysis is open so a
             target changed on the computer shows here too. */
          if (Date.now() - lastCatalogSync > 20000 && live.syncCatalog) {
            lastCatalogSync = Date.now();
            live.syncCatalog().catch(function () {});
          }
          var src = (live.transport && live.transport.getReports)
            ? live.transport.getReports() : Promise.resolve(null);
          return Promise.resolve(src).then(function (r) {
            if (r && r.businessDay) businessDay = r.businessDay;
            return { series: A.fromReports(r, paidOrders(),
                           A.clampToday(r && r.businessDay, riyadhToday())),
                     targets: targetsNow() };
          }).catch(function () {
            return { series: A.fromSales(paidOrders(), riyadhToday()),
                     targets: targetsNow() };
          });
        },
        onSaveTargets: function (targets) {
          var at = Date.now();
          var cat = live.client.cachedCatalog();
          var cs = (cat && cat.settings) || {};
          var state = local();
          state.settings = Object.assign({}, state.settings || {}, {
            analysisSalesTarget: targets.sales,
            analysisTxnTarget: targets.txns,
            analysisTargetAt: at,
            analysisTargetPending: true,
            analysisTargetBaseAt: +cs.analysisTargetAt || 0 });
          saveLocal(state);
          addAudit('settings.update',
            { analysisSalesTarget: targets.sales,
              analysisTxnTarget: targets.txns,
              analysisTargetAt: at });
          /* kind marks an explicit Set Target tap: the computer
             accepts it on arrival (never rejected by a clock
             stamp) and republishes, so both screens agree. */
          send('settings.update',
            { kind: 'analysis-target',
              analysisSalesTarget: targets.sales,
              analysisTxnTarget: targets.txns,
              analysisTargetAt: at });
          setTimeout(function () {
            if (live.syncCatalog) live.syncCatalog().catch(function () {});
          }, 3000);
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
          var nm = optBase(i);
          var r = g[nm] || (g[nm] = { label: nm, itemRow: true, price: i.price || 0, orders: 0, cash: 0, card: 0, delivery: 0, vat: 0, total: 0 });
          var sign = o.type === 'credit-note' ? -1 : 1;
          if (Q.addOptCount) Q.addOptCount(r, i, sign * Math.abs(i.qty || 0));
          r.orders += sign * Math.abs(i.qty || 0);
          r.total = Q.round2(r.total + sign * Math.abs((i.price || 0) * (i.qty || 0)));
          if (i.price) r.price = i.price;
        }); });
        return Object.keys(g).sort().map(function (k) { return g[k]; });
      }
      /* No Split label: split cash part -> Cash, card part ->
         Card, so ATM/cash reconcile (Mohammed 2027-01-01). */
      function paymentRows() {
        var s = summarize(orders);
        var rows = [
          { label: 'Cash', orders: 0, cash: s.cash, card: 0,
            delivery: 0, vat: 0, total: s.cash },
          { label: 'Card', orders: 0, cash: 0, card: s.card,
            delivery: 0, vat: 0, total: s.card }];
        if (s.other) rows.push({ label: 'Other', orders: 0, cash: 0,
          card: 0, delivery: 0, vat: 0, total: s.other });
        return rows;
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
        '<p class="muted" id="admMoreNote">' + t('phoneOnly') + '</p>' +
        '<div id="admMoreSync"></div><div id="admMoreBody">' +
        '<h2>Item</h2>' + reportList(itemRows(), 'Item') +
        '<h2 style="margin-top:16px">Cashier</h2>' + reportList(groupBy(function (o) { return o.cashier || '-'; }), 'Cashier') +
        '<h2 style="margin-top:16px">Payment</h2>' + reportList(paymentRows(), 'Payment') +
        '<h2 style="margin-top:16px">Tax / Profit</h2>' + reportList([Object.assign({ label: 'VAT' }, summarize(orders))], 'Tax / Profit') +
        '</div>' +
        '<h2 style="margin-top:16px">VAT Period (ZATCA)</h2><div id="admVatBody">' +
        vatPeriodHtml(phoneVatPeriod(), t('phoneOnly')) + '</div>' +
        '<h2 style="margin-top:16px">Audit Log</h2><div id="admAuditBody">' +
        auditHtml(null) + '</div>' +
        '<div id="admBackupReminder">' + backupReminderHtml(null) + '</div>' +
        '<div class="admBtns one"><button class="admBtn primary" id="admMoreSave">' + t('saveDownload') + '</button></div>' +
        '<p class="muted">' + ooT('Locked: reports and order history are never deleted. Corrections are made with a credit note, not by resetting reports.', 'مقفل: التقارير وسجل الطلبات لا تُحذف أبداً. التصحيح يتم بإشعار دائن، وليس بتصفير التقارير.') + '</p>');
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
      function loadMoreReports() {
        if (!live.transport.getReports) return;
        var ready = live.ensureStaffSession
          ? live.ensureStaffSession() : Promise.resolve(true);
        ready.then(function () {
          return live.transport.getReports();
        }).then(function (r) {
          clearSyncError('admMoreSync');
          if (!r) {
            showSyncError('admMoreSync',
              new Error('no shop reports published yet'),
              'reports', loadMoreReports);
            return;
          }
          var vatBox = document.getElementById('admVatBody');
          if (vatBox && r.vatPeriod) {
            vatBox.innerHTML = vatPeriodHtml(r.vatPeriod, ooT('Shop computer', 'كمبيوتر المحل'));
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
              var lbl = optBase({ name: x.label, options: x.options });
              var o = g[lbl] || (g[lbl] = { label: lbl,
                itemRow: true, price: x.price || 0, orders: 0, cash: 0,
                card: 0, delivery: 0, vat: 0, total: 0 });
              if (Q.mergeOptCounts) Q.mergeOptCounts(o, x);
              if (Q.addOptCount) Q.addOptCount(o,
                { name: x.label, options: x.options }, x.orders || 0);
              o.orders += x.orders || 0;
              o.total = Q.round2(o.total + (x.total || 0));
              if (x.price) o.price = x.price;
            });
            return Object.keys(g).map(function (k) { return g[k]; })
              .sort(function (a, b) { return b.total - a.total; });
          }
          document.getElementById('admMoreNote').textContent = ooT('Shop computer', 'كمبيوتر المحل');
          moreClosing = mergeClosing(closingOfOrders(orders),
            archClosing(r.archive, '', ''));
          document.getElementById('admMoreBody').innerHTML =
            '<h2>Item</h2>' + reportList(mergeItemRows((m.item && m.item.rows) || itemRows()), 'Item') +
            '<h2 style="margin-top:16px">Cashier</h2>' + reportList(m.cashier.rows || [], 'Cashier') +
            '<h2 style="margin-top:16px">Payment</h2>' + reportList((m.payment && m.payment.rows) || [], 'Payment') +
            '<h2 style="margin-top:16px">Tax / Profit</h2>' + reportList((m.vat && m.vat.rows) || [], 'Tax / Profit');
        }).catch(function (e) {
          showSyncError('admMoreSync', e, 'reports', loadMoreReports);
        });
      }
      loadMoreReports();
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
      function stockSig(entries) {
        var o = {};
        Object.keys(entries || {}).sort().forEach(function (k) {
          if (Number(entries[k]) > 0) o[k] = Number(entries[k]);
        });
        return JSON.stringify(o);
      }
      /* Reconcile pending (audit bug 10): catalog entries exactly
         matching the pending date = computer confirmed, clear
         pending so the catalog (incl. later corrections) wins.
         Unconfirmed dates stay pending and resend. */
      function reconcileStockPending() {
        var st = local();
        var pend = st.stockReceive || {};
        var dates = Object.keys(pend.pendingDates || {});
        if (!dates.length) return;
        var cat = live.client.cachedCatalog();
        if (!cat || !cat.stock || !cat.stock.receive) return;
        var catRecords = SR.unpack(cat.stock.receive).records;
        var changed = false;
        dates.forEach(function (d) {
          var localEntries = (pend.records || {})[d] || {};
          if (stockSig(catRecords[d]) === stockSig(localEntries)) {
            delete pend.pendingDates[d];
            if (pend.pendingMeta) delete pend.pendingMeta[d];
            if (pend.records) delete pend.records[d];
            changed = true;
          }
        });
        if (changed) { st.stockReceive = pend; saveLocal(st); }
      }
      function resendStockPending() {
        if (admin) return;
        reconcileStockPending();
        if (live.resendStockPending) live.resendStockPending();
      }
      function stockState() {
        reconcileStockPending();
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
        pend.headers = state.headers;
        pend.threshold = state.threshold;
        pend.pendingDates = pend.pendingDates || {};
        pend.pendingMeta = pend.pendingMeta || {};
        if (pendingDate) {
          pend.pendingDates[pendingDate] = 1;
          pend.pendingMeta[pendingDate] = { at: Date.now(),
            sig: stockSig(state.records[pendingDate]) };
        }
        /* Store ONLY pending dates locally (audit bug 10): the
           whole union used to shadow catalog corrections forever. */
        var keep = {};
        Object.keys(pend.pendingDates).forEach(function (d) {
          if (state.records[d]) keep[d] = state.records[d];
          else if (pend.records && pend.records[d])
            keep[d] = pend.records[d];
        });
        pend.records = keep;
        st.stockReceive = pend;
        return saveLocal(st);
      }
      function watchStockConfirm(date, cmd) {
        var tries = 0;
        (function check() {
          reconcileStockPending();
          var pend = (local().stockReceive || {}).pendingDates || {};
          if (!pend[date]) {
            msg(ooT('Stock saved and confirmed by shop computer: ',
              'تم حفظ المخزون وتأكيده من كمبيوتر المحل: ') + date, 'ok');
            return;
          }
          var r = (cmd && live.commandResult)
            ? live.commandResult(cmd.commandKey) : null;
          if (r && r.status === 'applied') {
            var st = local();
            if (st.stockReceive && st.stockReceive.pendingDates) {
              delete st.stockReceive.pendingDates[date];
              if (st.stockReceive.pendingMeta)
                delete st.stockReceive.pendingMeta[date];
              saveLocal(st);
            }
            msg(ooT('Stock saved and confirmed by shop computer: ',
              'تم حفظ المخزون وتأكيده من كمبيوتر المحل: ') + date, 'ok');
            return;
          }
          if (r && r.status === 'rejected') {
            msg(ooT('Saved on this phone — shop computer has not accepted it yet. It will retry automatically; do not clear app data.',
              'تم الحفظ على هذا الهاتف — لم يقبله كمبيوتر المحل بعد. ستتم إعادة المحاولة تلقائياً؛ لا تمسح بيانات التطبيق.'), 'err');
            return;
          }
          if (++tries > 20) return;
          setTimeout(function () {
            var p = live.refreshCommands ? live.refreshCommands()
              : Promise.resolve();
            p.then(function () {
              return live.syncCatalog ? live.syncCatalog() : null;
            }).then(check, check);
          }, 3000);
        })();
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
      /* Unsaved typed quantities survive redraws (audit bug 19):
         search / date / legacy-load / language rebuild the rows,
         so capture inputs into a per-date draft first. */
      var stockDrafts = {}, stockRenderedDate = null;
      function captureStockDraft() {
        if (!stockRenderedDate) return;
        var rowsEl = document.getElementById('admStockRows');
        if (!rowsEl) return;
        var draft = stockDrafts[stockRenderedDate] ||
          (stockDrafts[stockRenderedDate] = {});
        rowsEl.querySelectorAll('[data-stock-input="1"]').forEach(
          function (inp) {
            if (inp.dataset.stockItem)
              draft[inp.dataset.stockItem] = inp.value;
          });
      }
      function draw() {
        captureStockDraft();
        var state = stockState();
        var date = val('admStockDate') || todayLocal();
        stockRenderedDate = date;
        var dayData = Object.assign({}, state.records[date] || {});
        var draft = stockDrafts[date] || {};
        Object.keys(draft).forEach(function (item) {
          if (draft[item] === '') delete dayData[item];
          else dayData[item] = draft[item];
        });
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
              idx + '" data-stock-item="' + esc(item) + '" value="' +
              (v !== '' ? esc(v) : '') +
              '" placeholder="0" min="0" step="1" inputmode="numeric" ' +
              '' +
              'style="width:82px;padding:8px;text-align:center;font-weight:900;' +
              'color:#7a1226;"></div>';
          }).join('');
        document.getElementById('admStockSummary').innerHTML =
          ooT('Items: ', 'الأصناف: ') + '<b>' + totalItems + '</b>' +
          '<span style="margin-left:15px;">' + ooT('Low: ', 'منخفض: ') +
          '<b style="color:#c0392b;">' + lowCount + '</b></span>';
      }
      if (!admin) draw();
      resendStockPending();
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
        captureStockDraft();
        var state = stockState();
        var nextDay = Object.assign({}, state.records[date] || {});
        var errors = [];
        var draft = stockDrafts[date] || {};
        Object.keys(draft).forEach(function (item) {
          var raw = String(draft[item]).trim();
          if (raw !== '' && !/^\d+$/.test(raw)) { errors.push(item); return; }
          if (raw !== '' && Number(raw) > 0) nextDay[item] = Number(raw);
          else delete nextDay[item];
        });
        if (errors.length) {
          msg(ooT('Invalid: ', 'غير صالح: ') + errors.join(', '), 'err'); return;
        }
        var hasAny = Object.values(nextDay).some(function (v) {
          return Number(v) > 0;
        });
        if (hasAny) state.records[date] = nextDay;
        else delete state.records[date];
        var stored = saveLocalStock(state, date);
        addAudit('stock.receive', { date: date });
        var cmd = send('stock.add', { kind: 'stock-receive', date: date,
          entries: hasAny ? nextDay : {} });
        delete stockDrafts[date];
        if (stored === false) {
          /* saveLocal already warned plainly; command still sent. */
        } else if (!cmd) {
          msg(ooT('Saved on this phone — sending to the shop computer…',
            'تم الحفظ على هذا الهاتف — جارٍ الإرسال إلى كمبيوتر المحل…'), 'err');
        } else {
          msg(ooT('Saved on this phone — sending to the shop computer…',
            'تم الحفظ على هذا الهاتف — جارٍ الإرسال إلى كمبيوتر المحل…'), 'ok');
          watchStockConfirm(date, cmd);
        }
        draw();
      };
      document.getElementById('admStockSheet').onclick = function () {
        openSub(ar ? 'جدول المخزون الشهري' : 'Monthly Stock Sheet', '',
          function (el2) {
            var now = new Date();
            var month = now.getFullYear() + '-' +
              String(now.getMonth() + 1).padStart(2, '0');
            el2.insertAdjacentHTML('beforeend',
              '<div style="display:flex;gap:8px;margin-bottom:10px;">' +
              '<input type="month" id="admStockMonth" value="' + month +
              '" style="flex:1;min-width:0;">' +
              '<button class="admBtn primary" id="admStockMonthSearch" ' +
              'style="flex:0 0 110px;width:110px;min-width:110px">' +
              ooT('Search', 'بحث') + '</button></div>' +
              '<div style="margin:-2px 0 10px;padding:8px 10px;border:1px ' +
              'solid rgba(229,193,88,.5);border-radius:10px;color:#7a5a00;' +
              'background:rgba(229,193,88,.12);font-size:12px;">' +
              ooT('Lifetime archive: choose any month to view all saved stock entries for that month.',
                'أرشيف دائم: اختر أي شهر لعرض كل إدخالات المخزون المحفوظة لذلك الشهر.') +
              '</div>' +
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
            document.getElementById('admStockMonthSearch').onclick =
              drawSheet;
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
                ooT('Stock report copied!', 'تم نسخ تقرير المخزون!'));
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
        /* Newer wins (audit bug 9): a local row shadows the catalog
           ONLY while it is pending on this phone or strictly newer
           (updatedAt) than the catalog row. A correction saved on
           the computer / another phone therefore shows here instead
           of stale local figures forever. Nothing is deleted. */
        var rows = fromCat.slice();
        var pend = local().ownerReport || null;
        var pendDates = (pend && pend.pendingDates) || {};
        ((pend && pend.rows) || []).forEach(function (localRow) {
          if (!localRow || !localRow.date) return;
          var catRow = rows.find(function (r) {
            return r.date === localRow.date;
          });
          if (!catRow || pendDates[localRow.date] ||
              (Number(localRow.updatedAt) || 0) >
                (Number(catRow.updatedAt) || 0))
            rows = OR.upsert(rows, localRow);
        });
        return rows;
      }
      function saveLocalOwner(rows, pendingDate) {
        var st = local();
        var pend = st.ownerReport || { pendingDates: {} };
        pend.pendingDates = pend.pendingDates || {};
        if (pendingDate) pend.pendingDates[pendingDate] = 1;
        /* Store only pending / newer-than-catalog rows locally
           (audit bug 9): the whole union shadowed corrections. */
        var catRows = [];
        try {
          catRows = OR.unpack(
            (live.client.cachedCatalog() || {}).stock &&
            live.client.cachedCatalog().stock.ownerReports);
        } catch (e) {}
        pend.rows = (rows || []).filter(function (r) {
          if (!r || !r.date || OR.isZeroRow(r)) return false;
          if (pend.pendingDates[r.date]) return true;
          var catRow = catRows.find(function (x) {
            return x.date === r.date;
          });
          return !catRow ||
            (Number(r.updatedAt) || 0) > (Number(catRow.updatedAt) || 0);
        });
        st.ownerReport = pend;
        return saveLocal(st);
      }
      function shopName() {
        var cat = live.client.cachedCatalog();
        var s = (cat && cat.settings) || local().settings || {};
        return s.name || s.receiptName || 'CUP AND GO';
      }
      /* Save reliability (Mohammed 2026-12-16: Dec 14-15 missing
         from monthly print). A tapped Save only proved a LOCAL
         save + queued command; the UI still said 'saved', Copy /
         WhatsApp saved nothing at all, a rejected command was
         dropped with no retry, and app-data clear wiped the only
         pending copy. Now: Copy/WhatsApp/PDF save first (cashier),
         the note says 'sending' until the shop computer confirms
         (command applied or the date returns in the catalog),
         pending dates resend automatically on sector open / login
         / online (live-client flushAll), and a rejection keeps
         the pending row for retry instead of vanishing. */
      function catalogOwnerRows() {
        var cat = live.client.cachedCatalog();
        return OR.unpack(cat && cat.stock && cat.stock.ownerReports);
      }
      function ownerPending() {
        var pend = local().ownerReport || {};
        return pend.pendingDates || {};
      }
      /* Direct-to-cloud Owner save (Mohammed 2026-12-19: Dec
         17-18 never reached the computer). The report goes to
         cloud ownerReportsByDate/<date> at once — computer off
         or closed no longer traps it; the computer imports it
         within 60s / on Owner-page open, newer-wins merge-only.
         The stock.add command to the computer stays as a second
         path. Cloud-confirmed (or a newer cloud row) clears
         pending; any failure keeps the pending row for retry.
         Nothing is ever deleted. */
      var ownerDirectInflight = {};
      function ownerCloudMark(date, updatedAt, superseded) {
        var st = local();
        st.ownerReport = st.ownerReport || {};
        st.ownerReport.pendingDates = st.ownerReport.pendingDates || {};
        delete st.ownerReport.pendingDates[date];
        var key = superseded ? 'supersededDates' : 'cloudDates';
        st.ownerReport[key] = st.ownerReport[key] || {};
        st.ownerReport[key][date] = Number(updatedAt) || 0;
        saveLocal(st);
      }
      function ownerCloudDone(row) {
        var pend = local().ownerReport || {};
        var at = Number(row && row.updatedAt) || 0;
        return !!at && (((pend.cloudDates || {})[row.date] === at) ||
          ((pend.supersededDates || {})[row.date] === at));
      }
      function pushOwnerDirect(row) {
        if (!row || !row.date || OR.isZeroRow(row) ||
            ownerCloudDone(row) || ownerDirectInflight[row.date] ||
            !live.transport || !live.transport.saveOwnerReportDirect)
          return Promise.resolve(false);
        ownerDirectInflight[row.date] = 1;
        var ready = live.ensureStaffSession
          ? live.ensureStaffSession() : Promise.resolve(true);
        return ready.then(function () {
          return live.transport.saveOwnerReportDirect(row.date, row);
        }).then(function (r) {
          delete ownerDirectInflight[row.date];
          if (r && r.saved) {
            ownerCloudMark(row.date, row.updatedAt, false);
            var note = document.getElementById('admOwner-note');
            if (note && dateEl.value === row.date) note.textContent =
              ooT('Saved in cloud — shop computer will get it automatically: ',
                'تم الحفظ في السحابة — سيصل إلى كمبيوتر المحل تلقائياً: ') +
              row.date;
            return true;
          }
          if (r && r.reason === 'newer-exists') {
            /* A newer correction is already in cloud; this older
               local copy must never replace it. */
            ownerCloudMark(row.date, row.updatedAt, true);
            legacyReports().then(function (legacy) {
              if (!legacy || !legacy.ownerReportsByDate) return;
              var st = local();
              st.legacyOwner = legacy.ownerReportsByDate;
              saveLocal(st); loadDate(dateEl.value, true);
            });
            return true;
          }
          return false;
        }).catch(function () {
          delete ownerDirectInflight[row.date];
          return false; /* pending kept; command path + retry remain */
        });
      }
      function reconcileOwnerPending() {
        var pendDates = ownerPending();
        var dates = Object.keys(pendDates);
        var catRows = catalogOwnerRows();
        var localRows = (local().ownerReport || {}).rows || [];
        var changed = false;
        dates.forEach(function (d) {
          var catRow = catRows.find(function (r) { return r.date === d; });
          var localRow = localRows.find(function (r) { return r.date === d; });
          if (localRow && ownerCloudDone(localRow)) {
            delete pendDates[d]; changed = true; return;
          }
          if (catRow && (!localRow || !localRow.updatedAt ||
              !catRow.updatedAt || catRow.updatedAt >= localRow.updatedAt)) {
            delete pendDates[d]; changed = true;
          }
        });
        /* Prune stored local rows the catalog has caught up with
           (old whole-union saves), keeping pending/newer rows. */
        var kept = localRows.filter(function (r) {
          if (!r || !r.date) return false;
          if (pendDates[r.date]) return true;
          var catRow = catRows.find(function (x) {
            return x.date === r.date;
          });
          return !catRow ||
            (Number(r.updatedAt) || 0) > (Number(catRow.updatedAt) || 0);
        });
        if (kept.length !== localRows.length) changed = true;
        if (changed) {
          var st = local();
          st.ownerReport = st.ownerReport || {};
          st.ownerReport.pendingDates = pendDates;
          st.ownerReport.rows = kept;
          saveLocal(st);
        }
      }
      function resendOwnerPending() {
        /* Opening this page (cashier or Admin relay) resends EVERY
           local row the catalog has not caught up with — not only
           pendingDates — and replaces a stale stuck command with a
           fresh one (live 2026-12-17: Dec 14-16 on mobile only).
           Entry itself stays cashier-only; upsert is idempotent. */
        reconcileOwnerPending();
        var pend = local().ownerReport || {};
        var rows = pend.rows || [];
        var catRows = catalogOwnerRows();
        var dates = {};
        Object.keys(pend.pendingDates || {}).forEach(function (d) {
          dates[d] = 1; });
        rows.forEach(function (r) {
          if (!r || !r.date) return;
          var catRow = catRows.find(function (x) {
            return x.date === r.date; });
          if (!catRow || (Number(r.updatedAt) || 0) >
              (Number(catRow.updatedAt) || 0)) dates[r.date] = 1;
        });
        Object.keys(dates).forEach(function (d) {
          var row = rows.find(function (r) { return r.date === d; });
          if (!row || OR.isZeroRow(row)) return; /* zero never syncs */
          if (ownerCloudDone(row)) return; /* already safe in cloud */
          pushOwnerDirect(row); /* direct cloud first, command below */
          var outbox = (live.client.commandOutbox
            ? live.client.commandOutbox() : []) || [];
          var mine = outbox.filter(function (c) {
            return c.type === 'stock.add' && c.payload &&
              c.payload.kind === 'owner-report' && c.payload.date === d;
          });
          var fresh = mine.some(function (c) {
            return Date.now() - (Number(c.ts) || 0) < 120000; });
          if (fresh) return;
          if (mine.length && live.storage) live.storage.save(
            'cng_mobile_command_outbox', outbox.filter(function (c) {
              return mine.indexOf(c) < 0; }));
          send('stock.add',
            { kind: 'owner-report', date: d, report: row,
              relay: !!admin });
        });
      }
      el.insertAdjacentHTML('beforeend', OR.formHTML('admOwner', admin,
        { adminPdf: true, mobile: true, lang: ui.getLang(),
          adminClear: admin }));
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
        var nameEl = fieldEl('othersName');
        v.othersName = nameEl ? nameEl.value : '';
        /* Old day (ATM only, no split): keep its ATM total until
           Mada/Visa are typed — editing other figures must not
           erase the card total. */
        if (!v.mada && !v.visa) {
          var saved = ownerRows().find(function (r) {
            return r.date === ownerRenderedDate; });
          if (saved && !(Number(saved.mada) || 0) &&
              !(Number(saved.visa) || 0)) v.atm = Number(saved.atm) || 0;
        }
        return v;
      }
      function recalc() {
        var c = OR.calc(formValues());
        if (admin) {
          document.getElementById('admOwner-sum-sale').textContent = OR.money(c.sale);
          document.getElementById('admOwner-sum-mada').textContent = OR.money(c.mada);
          document.getElementById('admOwner-sum-visa').textContent = OR.money(c.visa);
          document.getElementById('admOwner-sum-atm').textContent = OR.money(c.atm);
          document.getElementById('admOwner-sum-extra').textContent =
            OR.money(c.more + c.plastic + c.cupSmall + c.cupBig);
          var othersRow = document.getElementById('admOwner-sum-others-row');
          if (othersRow) {
            othersRow.style.display = c.others ? 'flex' : 'none';
            document.getElementById('admOwner-sum-others-label').textContent =
              ooT('Others', 'أخرى') +
              (c.othersName ? ' (' + c.othersName + ')' : '');
            document.getElementById('admOwner-sum-others').textContent =
              OR.money(c.others);
          }
        }
        if (!admin) {
          var atmEl = document.getElementById('admOwner-sum-atm');
          if (atmEl) atmEl.textContent = OR.money(c.atm);
        }
        document.getElementById('admOwner-exp-total').textContent =
          OR.money(c.totalExp);
        document.getElementById('admOwner-total-cash').textContent =
          OR.money(c.totalCash);
        return c;
      }
      /* Unsaved typed figures survive redraws (audit bug 19):
         per-date draft captured on input / date change, restored
         when the date is shown again; legacy-load never wipes. */
      var ownerDrafts = {}, ownerRenderedDate = null;
      function captureOwnerDraft() {
        if (admin || !ownerRenderedDate) return;
        var draft = {};
        OR.FIELDS.forEach(function (k) {
          var f = fieldEl(k);
          if (f) draft[k] = f.value;
        });
        var nameEl = fieldEl('othersName');
        if (nameEl) draft.othersName = nameEl.value;
        ownerDrafts[ownerRenderedDate] = draft;
      }
      function ownerDirty() {
        if (admin || !ownerRenderedDate) return false;
        var row = ownerRows().find(function (r) {
          return r.date === ownerRenderedDate;
        });
        if (OR.FIELDS.some(function (k) {
          var f = fieldEl(k);
          var typed = f ? (parseFloat(f.value) || 0) : 0;
          var saved = row ? (Number(row[k]) || 0) : 0;
          return typed !== saved;
        })) return true;
        var nameEl = fieldEl('othersName');
        return ((nameEl && nameEl.value.trim()) || '') !==
          ((row && row.othersName) || '');
      }
      function loadDate(date, preserveTyped) {
        if (!preserveTyped) captureOwnerDraft();
        var row = ownerRows().find(function (r) { return r.date === date; });
        adminRow = row || null;
        ownerRenderedDate = date;
        if (!admin) {
          /* A typed draft for this date wins over the saved row
             until Save; otherwise the saved row loads. */
          var draft = ownerDrafts[date];
          OR.FIELDS.forEach(function (k) {
            fieldEl(k).value = draft && draft[k] !== undefined
              ? draft[k]
              : (row && row[k] != null ? row[k] : '');
          });
          var nameEl = fieldEl('othersName');
          if (nameEl) nameEl.value = draft && draft.othersName !== undefined
            ? draft.othersName : ((row && row.othersName) || '');
        }
        reconcileOwnerPending();
        document.getElementById('admOwner-note').textContent =
          ownerPending()[date]
            ? ooT('Saved on this phone — sending to cloud and shop computer…',
                'تم الحفظ على هذا الهاتف — جارٍ الإرسال إلى السحابة وكمبيوتر المحل…')
            : (row && ownerCloudDone(row))
              ? ooT('Saved in cloud — shop computer will get it automatically: ',
                  'تم الحفظ في السحابة — سيصل إلى كمبيوتر المحل تلقائياً: ') + date
            : row
              ? ooT('Saved report loaded: ', 'تم تحميل التقرير المحفوظ: ') + date
              : ooT('No saved report for ', 'لا تقرير محفوظ لـ ') + date +
                (admin
                  ? ooT('. Cashiers enter the daily report.',
                      '. الكاشير يدخل التقرير اليومي.')
                  : ooT('. Enter figures and tap Save.',
                      '. أدخل الأرقام واضغط حفظ.'));
        var listEl = document.getElementById('admOwner-daily-list');
        if (listEl) {
          listEl.innerHTML = OR.dailyListHTML(ownerRows(), date, ui.getLang());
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
        saveLocal(st);
        captureOwnerDraft();
        loadDate(dateEl.value, true);
        if (redrawMonth && document.getElementById('admOwnerMonthBody')) redrawMonth();
      });
      dateEl.onchange = function () { loadDate(dateEl.value); };
      if (!admin) {
        OR.FIELDS.forEach(function (k) {
          fieldEl(k).oninput = function () {
            captureOwnerDraft(); recalc();
          };
        });
        var othersNameEl = fieldEl('othersName');
        if (othersNameEl) othersNameEl.oninput = function () {
          captureOwnerDraft(); recalc();
        };
      }
      function watchOwnerConfirm(date, cmd) {
        var tries = 0;
        (function check() {
          reconcileOwnerPending();
          if (!ownerPending()[date]) {
            var note = document.getElementById('admOwner-note');
            var localRow2 = ((local().ownerReport || {}).rows || [])
              .find(function (r) { return r.date === date; });
            if (note && dateEl.value === date) note.textContent =
              (localRow2 && ownerCloudDone(localRow2))
                ? ooT('Saved in cloud — shop computer will get it automatically: ',
                    'تم الحفظ في السحابة — سيصل إلى كمبيوتر المحل تلقائياً: ') + date
                : ooT('Saved report confirmed by shop computer: ',
                    'تم تأكيد التقرير من كمبيوتر المحل: ') + date;
            msg(ooT('Daily report saved: ', 'تم حفظ التقرير اليومي: ') +
              date, 'ok');
            return;
          }
          var r = (cmd && live.commandResult)
            ? live.commandResult(cmd.commandKey) : null;
          if (r && r.status === 'applied') {
            /* Computer applied = confirmed (audit bug 18): clear
               pending now instead of 'sending…' for 60s+ waiting
               for the catalog round trip. The local row stays
               (newer than catalog) until the catalog catches up. */
            var st = local();
            if (st.ownerReport && st.ownerReport.pendingDates) {
              delete st.ownerReport.pendingDates[date];
              saveLocal(st);
            }
            var noteA = document.getElementById('admOwner-note');
            if (noteA && dateEl.value === date) noteA.textContent =
              ooT('Saved report confirmed by shop computer: ',
                'تم تأكيد التقرير من كمبيوتر المحل: ') + date;
            msg(ooT('Daily report saved: ', 'تم حفظ التقرير اليومي: ') +
              date, 'ok');
            return;
          }
          if (r && r.status === 'rejected') {
            var note2 = document.getElementById('admOwner-note');
            if (note2 && dateEl.value === date) note2.textContent =
              ooT('Saved on this phone — shop computer has not accepted it yet. It will retry automatically; do not clear app data.',
                'تم الحفظ على هذا الهاتف — لم يقبله كمبيوتر المحل بعد. ستتم إعادة المحاولة تلقائياً؛ لا تمسح بيانات التطبيق.');
            return; /* pending row kept; resend on open/login/online */
          }
          if (++tries > 20) return; /* pending stays visible + retries */
          setTimeout(function () {
            var p = live.refreshCommands ? live.refreshCommands()
              : Promise.resolve();
            p.then(function () {
              return live.syncCatalog ? live.syncCatalog() : null;
            }).then(check, check);
          }, 3000);
        })();
      }
      function saveDaily() {
        var date = ownerRenderedDate || dateEl.value || OR.todayRiyadh();
        if (OR.validDate(date)) dateEl.value = date;
        if (!OR.validDate(date)) {
          msg(ooT('Select Date first!', 'اختر التاريخ أولاً!'), 'err');
          return null;
        }
        /* Others money must carry its item name (Mohammed
           2026-12-19) so the owner report says what was bought. */
        var fv = formValues();
        if (!admin && fv.others && !String(fv.othersName || '').trim()) {
          msg(ooT('Write the Others item name first.',
            'اكتب اسم بند أخرى أولاً.'), 'err');
          var nameEl2 = fieldEl('othersName');
          if (nameEl2) nameEl2.focus();
          return null;
        }
        /* No money = no report (Mohammed 2026-12-17: Dec 17 saved
           itself at zero). An all-zero form never saves/syncs. */
        if (OR.isZeroRow(formValues())) {
          msg(ooT('Enter the figures first — an empty report is not saved.',
            'أدخل الأرقام أولاً — التقرير الفارغ لا يُحفظ.'), 'err');
          return null;
        }
        var old = ownerRows().find(function (r) { return r.date === date; });
        var now = Date.now();
        var user = ui.getUser() || {};
        var row = OR.normalize(Object.assign({}, formValues(), {
          date: date, createdAt: (old && old.createdAt) || now,
          updatedAt: now, timestamp: now, savedBy: user.name || '' }));
        var stored = saveLocalOwner(OR.upsert(ownerRows(), row), date);
        delete ownerDrafts[date];
        addAudit('owner-report.save', { date: date });
        var cmd = send('stock.add',
          { kind: 'owner-report', date: date, report: row });
        pushOwnerDirect(row); /* cloud at once; command is backup */
        var note = document.getElementById('admOwner-note');
        if (note) note.textContent = stored === false
          ? ooT('Not saved on this phone — storage is full. Sending to the shop computer…',
              'لم يُحفظ على هذا الهاتف — التخزين ممتلئ. جارٍ الإرسال إلى كمبيوتر المحل…')
          : ooT('Saved on this phone — sending to cloud and shop computer…',
              'تم الحفظ على هذا الهاتف — جارٍ الإرسال إلى السحابة وكمبيوتر المحل…');
        loadDate(date, true); /* Daily Reports list shows it at once */
        watchOwnerConfirm(date, cmd);
        return row;
      }
      if (!admin) document.getElementById('admOwnerSave').onclick = function () {
        saveDaily();
      };
      resendOwnerPending();
      function selectedOwnerDate() {
        /* The rendered/selected day is authoritative (live
           2026-12-17: Admin had Dec 16 selected but Download
           complained about empty Dec 17). Never fall back to
           today when a saved day is selected. */
        var d = ownerRenderedDate || dateEl.value || OR.todayRiyadh();
        if (OR.validDate(d)) dateEl.value = d;
        return d;
      }
      function dailyRow() {
        /* Copy / Download PDF (cashier): typed figures save first
           so Copy/PDF always match the saved+synced report — but
           an all-zero form never saves (Mohammed 2026-12-17).
           Clean form with a saved row copies that row as-is.
           Admin view-only copies the saved row; no saved row =
           nothing to copy. Returns null = do not proceed. */
        var selDate = selectedOwnerDate();
        if (!OR.validDate(selDate)) {
          msg(ooT('Select Date first!', 'اختر التاريخ أولاً!'), 'err');
          return null;
        }
        var row = ownerRows().find(function (r) {
          return r.date === selDate;
        });
        if (!admin) {
          if (row && !ownerDirty()) return row;
          return saveDaily();
        }
        if (!row) {
          msg(ooT('No saved report for ', 'لا تقرير محفوظ لـ ') +
            selDate, 'err');
          return null;
        }
        return row;
      }
      function saveFirstIfDirty() {
        /* Monthly outputs include today's typed figures only after
           saving them first (cashier); clean form = no new save. */
        if (admin || !ownerDirty()) return true;
        return !!saveDaily();
      }
      if (document.getElementById('admOwnerCopy')) document.getElementById('admOwnerCopy').onclick = function () {
        var row = dailyRow();
        if (row) copyText(OR.dailyText(row),
          ooT('Report copied!', 'تم نسخ التقرير!'));
      };
      function downloadOwnerPdf(rows, period, monthly) {
        var bytes = OR.pdfBytes(rows, period, monthly, shopName(), null, ui.getLang());
        if (!bytes || bytes.length < 1000 ||
            String.fromCharCode.apply(null, bytes.subarray(0, 5)) !== '%PDF-')
          throw new Error('empty-pdf');
        var name = (monthly ? 'Owner-Monthly-' : 'Owner-Daily-') +
          period + '.pdf';
        live.savePdfFile(name, bytes, false);
        addAudit('owner-report.pdf',
          monthly ? { month: period } : { date: period });
        msg(t('savedPdf') + ': ' + name, 'ok');
      }
      if (document.getElementById('admOwnerPdf')) document.getElementById('admOwnerPdf').onclick = function () {
        /* Download asks Daily or Monthly (Mohammed 2026-12-17).
           Daily = the selected day (not today); Monthly = the
           selected day's month unless another month is picked.
           Works for Admin and cashier; cashier typed figures
           save first so the PDF matches the synced report. */
        var selDate = selectedOwnerDate();
        var selMonth = selDate.slice(0, 7);
        var oldChoice = document.getElementById('admOwnerPdfChoice');
        if (oldChoice) { oldChoice.remove(); return; }
        var pdfBtn = document.getElementById('admOwnerPdf');
        pdfBtn.parentNode.insertAdjacentHTML('afterend',
          '<div id="admOwnerPdfChoice" style="margin-top:9px;' +
          'background:#fff;border:1px solid #e8d3d8;border-radius:12px;' +
          'padding:10px;">' +
            '<p class="muted">' + ooT(
              'Daily downloads the selected day. Monthly downloads the whole month.',
              'اليومي ينزّل اليوم المحدد. الشهري ينزّل الشهر كاملاً.') + '</p>' +
            '<label>' + ooT('Month', 'الشهر') + '</label>' +
            (admin
              ? '<div style="display:flex;gap:8px;margin-bottom:10px;">' +
                '<input type="month" id="admOwnerPdfMonth" value="' +
                selMonth + '" style="flex:1;min-width:0;">' +
                '<button class="admBtn primary" id="admOwnerPdfMonthSearch" ' +
                'style="flex:0 0 110px;width:110px;min-width:110px">' +
                ooT('Search', 'بحث') + '</button></div>'
              : '<input type="month" id="admOwnerPdfMonth" value="' +
                selMonth + '" style="width:100%;margin-bottom:10px;">') +
            '<div id="admOwnerPdfStatus" role="status" ' +
            'style="font-size:12px;margin-bottom:10px;"></div>' +
            '<div class="admBtns">' +
            '<button class="admBtn primary" id="admOwnerPdfDaily">' +
            ooT('Daily', 'يومي') + ' · ' + selDate + '</button>' +
            '<button class="admBtn" id="admOwnerPdfMonthly">' +
            ooT('Monthly', 'شهري') + '</button></div></div>');
          function pdfMonth() {
            return val('admOwnerPdfMonth') || selMonth;
          }
          function drawPdfStatus() {
            var mVal = pdfMonth();
            var n = OR.monthRows(ownerRows(), mVal).length;
            document.getElementById('admOwnerPdfStatus').textContent =
              ooT('Saved days in ', 'الأيام المحفوظة في ') + mVal +
              ': ' + n;
          }
          drawPdfStatus();
          document.getElementById('admOwnerPdfMonth').onchange = drawPdfStatus;
          var pdfMonthSearch =
            document.getElementById('admOwnerPdfMonthSearch');
          if (pdfMonthSearch) pdfMonthSearch.onclick = drawPdfStatus;
          document.getElementById('admOwnerPdfDaily').onclick = function () {
            try {
              var row = dailyRow(); /* selected day; cashier saves first */
              if (!row) return;
              downloadOwnerPdf([row], row.date, false);
            } catch (e) { msg(t('sendFailed'), 'err'); }
          };
          document.getElementById('admOwnerPdfMonthly').onclick = function () {
            try {
              if (!saveFirstIfDirty()) return;
              var mVal = pdfMonth();
              var rows = OR.monthRows(ownerRows(), mVal);
              if (!rows.length) {
                msg(ooT('No saved reports for ', 'لا تقارير محفوظة لـ ') +
                  mVal, 'err');
                return;
              }
              downloadOwnerPdf(rows, mVal, true);
            } catch (e) { msg(t('sendFailed'), 'err'); }
          };
      };
      /* Monthly button removed on mobile (2026-12-17); handler
         kept guarded so nothing breaks if the button returns. */
      if (document.getElementById('admOwnerMonthly')) document.getElementById('admOwnerMonthly').onclick = function () {
        openSub(ooT('Monthly Owner Report', 'تقرير المالك الشهري'), '', function (el2) {
          var month = OR.todayRiyadh().slice(0, 7);
          el2.insertAdjacentHTML('beforeend',
            '<div style="display:flex;gap:8px;margin-bottom:10px;">' +
            '<input type="month" id="admOwnerMonth" value="' + month +
            '" style="flex:1;min-width:0;">' +
            '<button class="admBtn primary" id="admOwnerMonthSearch" ' +
            'style="flex:0 0 110px;width:110px;min-width:110px">' +
            ooT('Search', 'بحث') + '</button></div>' +
            '<div id="admOwnerMonthStatus" role="status" ' +
            'style="font-size:12px;margin-bottom:10px;"></div>' +
            '<div id="admOwnerMonthBody" style="background:#fff;' +
            'border-radius:12px;padding:8px;overflow-x:auto;"></div>' +
            ('<div class="admBtns">' +
            '<button class="admBtn primary" id="admOwnerMonthPdf">PDF</button>' +
            '<button class="admBtn" id="admOwnerMonthShare">' +
            t('share') + '</button>' +
            '<button class="admBtn" id="admOwnerMonthWhatsApp">WhatsApp</button>' +
            '<button class="admBtn" id="admOwnerMonthCopy">' +
            ooT('Copy', 'نسخ') + '</button>' +
            '</div><p class="muted">' + ooT(
              'Month-end: tap Share and send the PDF to the owner. Print is on the shop computer (Admin > Owner Report).',
              'نهاية الشهر: اضغط مشاركة وأرسل PDF إلى المالك. الطباعة على كمبيوتر المحل (المدير > تقرير المالك).') +
            '</p>'));
          function drawMonth() {
            var mVal = val('admOwnerMonth') || month;
            var rows = OR.monthRows(ownerRows(), mVal);
            document.getElementById('admOwnerMonthStatus').textContent =
              rows.length
                ? ooT('Saved days: ', 'الأيام المحفوظة: ') + rows.length +
                  ' · ' + mVal + ooT('. Reports are never deleted.',
                    '. التقارير لا تُحذف أبداً.')
                : ooT('No saved reports for ', 'لا تقارير محفوظة لـ ') +
                  mVal + '.';
            var body = document.getElementById('admOwnerMonthBody');
            body.innerHTML = OR.monthlyHTML(ownerRows(), mVal,
              ui.getLang(), admin ? { adminClear: true } : null);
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
          document.getElementById('admOwnerMonthSearch').onclick =
            drawMonth;
          function saveMonthPdf(share) {
            if (!saveFirstIfDirty()) return;
            try {
              var mVal = val('admOwnerMonth') || month;
              var rows = OR.monthRows(ownerRows(), mVal);
              if (!rows.length) { msg(ooT('No saved reports for ', 'لا تقارير محفوظة لـ ') + mVal, 'err'); return; }
              var bytes = OR.pdfBytes(rows, mVal, true, shopName(), null, ui.getLang());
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
            if (!saveFirstIfDirty()) return;
            var mVal = val('admOwnerMonth') || month;
            copyText(OR.monthlyText(ownerRows(), mVal),
              ooT('Monthly report copied!', 'تم نسخ التقرير الشهري!'));
          };
          if (document.getElementById('admOwnerMonthWhatsApp')) document.getElementById('admOwnerMonthWhatsApp').onclick = function () {
            if (!saveFirstIfDirty()) return;
            var mVal = val('admOwnerMonth') || month;
            window.open('https://wa.me/?text=' +
              encodeURIComponent(OR.monthlyText(ownerRows(), mVal)), '_blank');
          };
        });
      };
    },
    'close-day': function (el) {
      var orders = paidOrders().filter(function (o) {
        return (o.date || new Date(o.ts + 3 * 3600 * 1000).toISOString().slice(0, 10)) === today();
      });
      var shop = orders.filter(function (o) { return !isDeliveryOrder(o); });
      var del = orders.filter(function (o) { return isDeliveryOrder(o); });
      function closeRows(niqatiFree) {
        var grandClosing = closingOfOrders(orders);
        if (niqatiFree) grandClosing.niqatiFree = niqatiFree;
        return [Object.assign({ label: 'Shop', closing: closingOfOrders(shop) }, summarize(shop)),
                     Object.assign({ label: 'Delivery', closing: closingOfOrders(del) }, summarize(del)),
                     Object.assign({ label: 'Grand', closing: grandClosing }, summarize(orders))];
      }
      el.insertAdjacentHTML('beforeend',
        '<p class="muted">' + t('phoneOnly') + '</p>' +
        '<div id="admCloseRows">' + reportList(closeRows(null), 'Close Day') + '</div>' +
        '<div class="admBtns one"><button class="admBtn primary" id="admCloseDay">Close Day</button></div>' +
        '<p class="muted">' + t('confirmPin') + ' \u00b7 ' + t('awaitingPc') + '</p>');
      /* Niqati Free lives only in this close receipt: entries are
         entered on the computer, so attach today's summary from
         the published reports to the Grand row View/Save. */
      if (live.transport.getReports) {
        var ready3 = live.ensureStaffSession
          ? live.ensureStaffSession() : Promise.resolve(true);
        ready3.then(function () {
          return live.transport.getReports();
        }).then(function (r) {
          if (!r) return;
          var rows = (r.daily && r.daily.rows) ||
            (r.days && r.days[today()]) || [];
          var grand = rows.filter(function (x) {
            return x.label === 'Grand';
          })[0];
          var nf = grand && grand.closing && grand.closing.niqatiFree;
          var box = document.getElementById('admCloseRows');
          if (nf && box) box.innerHTML =
            reportList(closeRows(nf), 'Close Day');
        }).catch(function () {});
      }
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
              }).catch(function () {
                msg(ooT('PIN could not be saved — try again.',
                  'تعذر حفظ الرقم السري — حاول مجدداً.'), 'err');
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
              }).catch(function () {
                msg(ooT('PIN could not be saved — try again.',
                  'تعذر حفظ الرقم السري — حاول مجدداً.'), 'err');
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
        '<h2 style="margin:2px 0 4px">' + ooT('ZATCA / VAT', 'هيئة الزكاة / الضريبة') + '</h2>' +
        '<p class="muted">' + ooT('Printed on every tax invoice and inside the QR code. VAT number must be 15 digits.', 'يُطبع على كل فاتورة ضريبية وداخل رمز QR. الرقم الضريبي يجب أن يكون 15 رقماً.') + '</p>' +
        field(ooT('Arabic legal name', 'الاسم القانوني بالعربية'), 'admSetLegalNameAr', s.legalNameAr || '') +
        field(ooT('VAT number (15 digits)', 'الرقم الضريبي (15 رقماً)'), 'admSetVatNo', s.vatNo || '', 'text',
          'inputmode="numeric" maxlength="15" autocomplete="off"') +
        field(ooT('CR number', 'رقم السجل التجاري'), 'admSetCrNo', s.crNo || '', 'text',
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
        (pairing ? ooT('Paired with shop computer (', 'مرتبط بكمبيوتر المحل (') +
            esc(pairing.shopId) + ')'
                 : ooT('Not paired yet — enter the pairing code from the shop computer (Admin setup, one time).',
                     'غير مرتبط بعد — أدخل رمز الربط من كمبيوتر المحل (إعداد المدير، مرة واحدة).')) +
        '<br>Catalog: ' + (cat ? 'v' + cat.version + ' from shop computer' : 'bundled sample until first sync') +
        '<br>Pending orders: ' + live.client.outbox().length +
        ' · Pending Admin changes: ' + live.client.commandOutbox().length +
        '<br>App version: ' + esc(live.config.appVersion || '') +
        ' · Transport: ' + esc(live.config.transport || 'mock') + '</p>' +
        field('Pairing code', 'admPairCode', '') +
        '<div class="admBtns one"><button class="admBtn" id="admPairBtn">Pair with shop computer</button></div>');
      document.getElementById('admSetSave').onclick = function () {
        var vatNo = val('admSetVatNo').replace(/[\s-]+/g, '');
        if (vatNo && !/^\d{15}$/.test(vatNo)) {
          msg(ooT('VAT number must be exactly 15 digits — check it before saving.', 'الرقم الضريبي يجب أن يكون 15 رقماً بالضبط — تحقق منه قبل الحفظ.'), 'err');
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
          analysisTxnTarget: s.analysisTxnTarget,
          analysisTargetAt: s.analysisTargetAt };
        var state = local();
        state.settings = payload;
        saveLocal(state);
        addAudit('settings.update', { legalNameAr: !!payload.legalNameAr,
          vatNoSet: !!payload.vatNo, crNoSet: !!payload.crNo,
          vatRate: payload.vatRate });
        send('settings.update', payload);
        if (!vatNo) {
          msg(ooT('Saved — warning: VAT number is empty, ZATCA invoices need the 15-digit VAT number.', 'تم الحفظ — تحذير: الرقم الضريبي فارغ، فواتير هيئة الزكاة تحتاج الرقم الضريبي من 15 رقماً.'), 'err');
        }
      };
      document.getElementById('admPrinterTest').onclick = function () { send('printer.test', {}); };
      document.getElementById('admDrawerOpen').onclick = function () { send('drawer.open', {}); };
      document.getElementById('admSyncNow').onclick = function () {
        live.syncCatalog().then(function () { return live.flushAll(); }).then(function (r) {
          if (r && r.ok === false) msg(ooT('Sync did not finish — check internet and try again', 'لم تكتمل المزامنة — تحقق من الإنترنت وحاول مجدداً'), 'err');
          else msg(ooT('Sync done', 'تمت المزامنة'), 'ok');
          renderPage(RENDER.settings);
        });
      };
      document.getElementById('admPairBtn').onclick = function () {
        var btn = document.getElementById('admPairBtn');
        if (btn.disabled) return;
        var code = val('admPairCode').trim();
        if (!/^\d{8}$/.test(code)) {
          msg(ooT('Enter the 8-digit pairing code from the shop computer.',
            'أدخل رمز الربط من 8 أرقام من كمبيوتر المحل.'), 'err');
          return;
        }
        btn.disabled = true;
        live.pair(code).then(function (r) {
          btn.disabled = false;
          if (r && r.ok) {
            msg(ooT('Paired', 'تم الربط'), 'ok');
            renderPage(RENDER.settings);
          } else {
            var reason = (r && r.reason) || '';
            msg(reason === 'rejected'
              ? ooT('Pairing rejected on the shop computer.',
                  'رُفض الربط على كمبيوتر المحل.')
              : reason === 'pairing-timeout'
                ? ooT('Pairing timed out — approve it on the shop computer, then try again.',
                    'انتهت مهلة الربط — وافق عليه على كمبيوتر المحل ثم حاول مجدداً.')
                : reason === 'storage-full'
                  ? ooT('Not saved on this phone — storage is full.',
                      'لم يُحفظ على هذا الهاتف — التخزين ممتلئ.')
                  : ooT('Pairing failed', 'فشل الربط') +
                    (reason ? ' (' + reason + ')' : ''), 'err');
          }
        }).catch(function (e) {
          btn.disabled = false;
          msg(ooT('Pairing failed', 'فشل الربط') +
            (e && e.message ? ' (' + e.message + ')' : ''), 'err');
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
        msg(ooT('Backup saved to Downloads', 'تم حفظ النسخة في التنزيلات'), 'ok');
      };
      document.getElementById('admDriveConnect').onclick = function () {
        msg(ooT('Opening Google sign-in…', 'جارٍ فتح تسجيل دخول Google…'), 'ok');
        driveConnect().then(function (email) {
          msg(ooT('Google Drive connected: ', 'تم ربط Google Drive: ') + email, 'ok');
          renderPage(RENDER['backup-restore']);
        }).catch(function (e) { msg(e.message, 'err'); });
      };
      document.getElementById('admDriveBackup').onclick = function () {
        var run = driveToken ? Promise.resolve() : driveConnect();
        run.then(function () { return driveBackupNow(); })
          .then(function () {
            msg(ooT('Backup saved to Google Drive', 'تم حفظ النسخة على Google Drive'), 'ok');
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
        msg(ooT('Google Drive disconnected on this phone', 'تم قطع Google Drive على هذا الهاتف'), 'ok');
        renderPage(RENDER['backup-restore']);
      };
      function readFile(cb) {
        var input = document.getElementById('admRestoreFile');
        var file = input.files && input.files[0];
        if (!file) { msg(ooT('Choose a backup file first', 'اختر ملف نسخة احتياطية أولاً'), 'err'); return; }
        file.text().then(function (text) {
          try { cb(JSON.parse(text), file.name); }
          catch (e) { msg(ooT('Backup file is not valid', 'ملف النسخة غير صالح'), 'err'); }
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
            msg(ooT('Phone data restored (merged, nothing deleted)', 'تمت استعادة بيانات الهاتف (دمج، لا شيء حُذف)'), 'ok');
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
        el.insertAdjacentHTML('beforeend', '<p class="muted">' + ooT('Admin PIN required for this sector.', 'يلزم الرقم السري للمدير لهذا القسم.') + '</p>');
      };
      renderPage(currentRender);
      return;
    }
    currentSector = sec;
    stack = [];
    currentRender = RENDER[sec];
    renderPage(currentRender);
  }

  /* ---- one-language dictionary + instant observer (2026-12-16) ---- */
  /* One-language engine (2026-12-16): exact dictionary + patterns for
     interpolated strings, applied instantly to new DOM (toasts, popups,
     rotating status, re-rendered sectors) via MutationObserver.
     Receipt/print areas are skipped: receipts stay bilingual. */
  function cngLangEngine(dict, getLang) {
    var SKIP = '#printArea,.receipt,.receiptWrap,.cngrep,#rcPaper,#ohReceipt,#clock,#shopStatusText,script,style,[data-no-i18n]';
    function norm(s) { return String(s).replace(/\s+/g, ' ').trim(); }
    var fwd = {}, rev = {};
    Object.keys(dict).forEach(function (k) {
      fwd[norm(k)] = dict[k];
      var a = norm(dict[k]);
      /* Bilingual/mixed keys translate to clean Arabic only; reverse
         must come from the clean English key, never back to mixed. */
      if (!(a in rev) && !/[\u0600-\u06FF]/.test(k)) rev[a] = norm(k);
    });
    var WX = { 'Clear': 'صافٍ', 'Partly cloudy': 'غائم جزئياً', 'Cloudy': 'غائم', 'Fog': 'ضباب',
      'Thunderstorm': 'عاصفة رعدية', 'Snow': 'ثلج', 'Rain': 'مطر' };
    var WXr = {}; Object.keys(WX).forEach(function (k) { WXr[WX[k]] = k; });
    /* [EN regex, AR replacement, AR regex, EN replacement] */
    var PAT = [
      [/^Ticket #(\d+) • Invoice #(\d+)$/, 'تذكرة #$1 • فاتورة #$2', /^تذكرة #(\d+) • فاتورة #(\d+)$/, 'Ticket #$1 • Invoice #$2'],
      [/^Version ([\d.]+) — tap to check$/, 'الإصدار $1 — اضغط للتحقق', /^الإصدار ([\d.]+) — اضغط للتحقق$/, 'Version $1 — tap to check'],
      [/^Employee List \((\d+)\)$/, 'قائمة الموظفين ($1)', /^قائمة الموظفين \((\d+)\)$/, 'Employee List ($1)'],
      [/^Audit Log \((\d+)\)$/, 'سجل التدقيق ($1)', /^سجل التدقيق \((\d+)\)$/, 'Audit Log ($1)'],
      [/^No saved report for (.+)\. Cashiers enter it on mobile\.$/, 'لا تقرير محفوظ لـ $1. الكاشير يدخله على الجوال.', /^لا تقرير محفوظ لـ (.+)\. الكاشير يدخله على الجوال\.$/, 'No saved report for $1. Cashiers enter it on mobile.'],
      [/^No saved report for (.+)\. Cashiers enter the daily report\.$/, 'لا تقرير محفوظ لـ $1. الكاشير يدخل التقرير اليومي.', /^لا تقرير محفوظ لـ (.+)\. الكاشير يدخل التقرير اليومي\.$/, 'No saved report for $1. Cashiers enter the daily report.'],
      [/^Saved report loaded: (.+)$/, 'تم تحميل التقرير المحفوظ: $1', /^تم تحميل التقرير المحفوظ: (.+)$/, 'Saved report loaded: $1'],
      [/^No saved reports for (.+)$/, 'لا تقارير محفوظة لـ $1', /^لا تقارير محفوظة لـ (.+)$/, 'No saved reports for $1'],
      [/^Daily report saved: (.+)$/, 'تم حفظ التقرير اليومي: $1', /^تم حفظ التقرير اليومي: (.+)$/, 'Daily report saved: $1'],
      [/^Saved report: (.+)$/, 'التقرير المحفوظ: $1', /^التقرير المحفوظ: (.+)$/, 'Saved report: $1'],
      [/^Saved for (.+)$/, 'تم الحفظ لـ $1', /^تم الحفظ لـ (.+)$/, 'Saved for $1'],
      [/^Saved days: (.+)$/, 'الأيام المحفوظة: $1', /^الأيام المحفوظة: (.+)$/, 'Saved days: $1'],
      [/^Date (.+) • Open$/, 'التاريخ $1 • مفتوح', /^التاريخ (.+) • مفتوح$/, 'Date $1 • Open'],
      [/^Date (.+) • Closed$/, 'التاريخ $1 • مغلق', /^التاريخ (.+) • مغلق$/, 'Date $1 • Closed'],
      [/^Shop SAR ([\d,.]+) • Delivery SAR ([\d,.]+) • Grand SAR ([\d,.]+) • (\d+) invoices$/, 'المحل ر.س $1 • التوصيل ر.س $2 • المجموع ر.س $3 • $4 فاتورة', /^المحل ر\.س ([\d,.]+) • التوصيل ر\.س ([\d,.]+) • المجموع ر\.س ([\d,.]+) • (\d+) فاتورة$/, 'Shop SAR $1 • Delivery SAR $2 • Grand SAR $3 • $4 invoices'],
      [/^(\d+) low$/, '$1 منخفض', /^(\d+) منخفض$/, '$1 low'],
      [/^(\d+) units$/, '$1 وحدة', /^(\d+) وحدة$/, '$1 units'],
      [/^(\d+) pcs$/, '$1 حبة', /^(\d+) حبة$/, '$1 pcs'],
      [/^GRAND TOTAL: (\d+) units$/, 'المجموع الكلي: $1 وحدة', /^المجموع الكلي: (\d+) وحدة$/, 'GRAND TOTAL: $1 units'],
      [/^(\d+) items$/, '$1 صنف', /^(\d+) صنف$/, '$1 items'],
      [/^Last auto backup: (.+) • Last manual download: never$/, 'آخر نسخ تلقائي: $1 • آخر تنزيل يدوي: أبداً', /^آخر نسخ تلقائي: (.+) • آخر تنزيل يدوي: أبداً$/, 'Last auto backup: $1 • Last manual download: never'],
      [/^Last auto backup: (.+) • Last manual download: (.+)$/, 'آخر نسخ تلقائي: $1 • آخر تنزيل يدوي: $2', /^آخر نسخ تلقائي: (.+) • آخر تنزيل يدوي: (.+)$/, 'Last auto backup: $1 • Last manual download: $2'],
      [/^Auto backup: ON — last saved (.+)$/, 'النسخ التلقائي: مفتوح — آخر حفظ $1', /^النسخ التلقائي: مفتوح — آخر حفظ (.+)$/, 'Auto backup: ON — last saved $1'],
      [/^ON — every day at (.+) the Day Close account prints automatically and the day closes\. Keep the computer and printer ON\.$/, 'مفتوح — كل يوم الساعة $1 يُطبع حساب إغلاق اليوم تلقائياً ويُغلق اليوم. أبقِ الكمبيوتر والطابعة مشغلين.', /^مفتوح — كل يوم الساعة (.+) يُطبع حساب إغلاق اليوم تلقائياً ويُغلق اليوم\. أبقِ الكمبيوتر والطابعة مشغلين\.$/, 'ON — every day at $1 the Day Close account prints automatically and the day closes. Keep the computer and printer ON.'],
      [/^Auto Day Close ON — (.+)$/, 'إغلاق اليوم التلقائي مفتوح — $1', /^إغلاق اليوم التلقائي مفتوح — (.+)$/, 'Auto Day Close ON — $1'],
      [/^Day closed: (.+)$/, 'تم إغلاق اليوم: $1', /^تم إغلاق اليوم: (.+)$/, 'Day closed: $1'],
      [/^Auto Day Close printed: (.+)$/, 'تمت طباعة إغلاق اليوم تلقائياً: $1', /^تمت طباعة إغلاق اليوم تلقائياً: (.+)$/, 'Auto Day Close printed: $1'],
      [/^Employee created: (.+) — give him his PIN$/, 'تم إنشاء الموظف: $1 — أعطه رقمه', /^تم إنشاء الموظف: (.+) — أعطه رقمه$/, 'Employee created: $1 — give him his PIN'],
      [/^PIN changed for (.+)$/, 'تم تغيير رقم $1', /^تم تغيير رقم (.+)$/, 'PIN changed for $1'],
      [/^Employee deleted: (.+)$/, 'تم حذف الموظف: $1', /^تم حذف الموظف: (.+)$/, 'Employee deleted: $1'],
      [/^Admin name saved: (.+)$/, 'تم حفظ اسم المدير: $1', /^تم حفظ اسم المدير: (.+)$/, 'Admin name saved: $1'],
      [/^Discount saved: (.+)$/, 'تم حفظ الخصم: $1', /^تم حفظ الخصم: (.+)$/, 'Discount saved: $1'],
      [/^Stock added: (.+)$/, 'تمت إضافة المخزون: $1', /^تمت إضافة المخزون: (.+)$/, 'Stock added: $1'],
      [/^Accepted \+ printed — Invoice #(\d+)$/, 'تم القبول والطباعة — فاتورة #$1', /^تم القبول والطباعة — فاتورة #(\d+)$/, 'Accepted + printed — Invoice #$1'],
      [/^Customer updated: \+(\d+) min$/, 'تم تحديث العميل: +$1 دقيقة', /^تم تحديث العميل: \+(\d+) دقيقة$/, 'Customer updated: +$1 min'],
      [/^OFF — customer cannot order: (.+)$/, 'متوقف — لا يمكن للعميل طلب: $1', /^متوقف — لا يمكن للعميل طلب: (.+)$/, 'OFF — customer cannot order: $1'],
      [/^ON — customer can order again: (.+)$/, 'مفتوح — يمكن للعميل الطلب مجدداً: $1', /^مفتوح — يمكن للعميل الطلب مجدداً: (.+)$/, 'ON — customer can order again: $1'],
      [/^Invoice (\d+)$/, 'فاتورة $1', /^فاتورة (\d+)$/, 'Invoice $1'],
      [/^Receipt #(\d+) found$/, 'تم العثور على الإيصال #$1', /^تم العثور على الإيصال #(\d+)$/, 'Receipt #$1 found'],
      [/^Last error: (.+)$/, 'آخر خطأ: $1', /^آخر خطأ: (.+)$/, 'Last error: $1'],
      [/^Last check: (.+)$/, 'آخر تحقق: $1', /^آخر تحقق: (.+)$/, 'Last check: $1'],
      [/^Device: (.+)$/, 'الجهاز: $1', /^الجهاز: (.+)$/, 'Device: $1'],
      [/^Catalog: (.+)$/, 'الكتالوج: $1', /^الكتالوج: (.+)$/, 'Catalog: $1'],
      [/^Pending orders: (\d+) · Pending Admin changes: (\d+)$/, 'طلبات بانتظار: $1 · تغييرات مدير بانتظار: $2', /^طلبات بانتظار: (\d+) · تغييرات مدير بانتظار: (\d+)$/, 'Pending orders: $1 · Pending Admin changes: $2'],
      [/^App version: (.+) · Transport: (.+)$/, 'إصدار التطبيق: $1 · النقل: $2', /^إصدار التطبيق: (.+) · النقل: (.+)$/, 'App version: $1 · Transport: $2'],
      [/^Connected: (.+)$/, 'متصل: $1', /^متصل: (.+)$/, 'Connected: $1'],
      [/^Last mobile Drive backup: (.+)$/, 'آخر نسخة Drive على الجوال: $1', /^آخر نسخة Drive على الجوال: (.+)$/, 'Last mobile Drive backup: $1'],
      [/^Google Drive connected: (.+)$/, 'تم ربط Google Drive: $1', /^تم ربط Google Drive: (.+)$/, 'Google Drive connected: $1'],
      [/^Paired with shop computer \((.+)\)$/, 'مرتبط بكمبيوتر المحل ($1)', /^مرتبط بكمبيوتر المحل \((.+)\)$/, 'Paired with shop computer ($1)'],
      [/^Daily backup reminder: last backup never — please download a backup today \(Backup \/ Restore\)\.$/, 'تذكير النسخ اليومي: آخر نسخة أبداً — نزّل نسخة احتياطية اليوم (النسخ / الاستعادة).', /^تذكير النسخ اليومي: آخر نسخة أبداً — نزّل نسخة احتياطية اليوم \(النسخ \/ الاستعادة\)\.$/, 'Daily backup reminder: last backup never — please download a backup today (Backup / Restore).'],
      [/^Daily backup reminder: last backup (.+) — please download a backup today \(Backup \/ Restore\)\.$/, 'تذكير النسخ اليومي: آخر نسخة $1 — نزّل نسخة احتياطية اليوم (النسخ / الاستعادة).', /^تذكير النسخ اليومي: آخر نسخة (.+) — نزّل نسخة احتياطية اليوم \(النسخ \/ الاستعادة\)\.$/, 'Daily backup reminder: last backup $1 — please download a backup today (Backup / Restore).'],
      [/^Backup OK — last backup (.+)$/, 'النسخ جيد — آخر نسخة $1', /^النسخ جيد — آخر نسخة (.+)$/, 'Backup OK — last backup $1'],
      [/^(Monthly|Yearly|Daily|Day|Closing) Report — (.+)$/, null, null, null],
      [/^(.+) · Cash$/, '$1 · نقداً', /^(.+) · نقداً$/, '$1 · Cash'],
      [/^(.+) · Card$/, '$1 · بطاقة', /^(.+) · بطاقة$/, '$1 · Card'],
      [/^(.+) · Delivery$/, '$1 · توصيل', /^(.+) · توصيل$/, '$1 · Delivery'],
      [/^(Coffee|Sweet|Coffee Box|Cold Drinks|Sweet Box|Special Offer) · (.+)$/, null, null, null],
      [/^(.+) · VAT (.+)$/, '$1 · ضريبة $2', /^(.+) · ضريبة (.+)$/, '$1 · VAT $2'],
      [/^(\d+) · No\. (.+)$/, '$1 · رقم $2', /^(\d+) · رقم (.+)$/, '$1 · No. $2'],
      [/^Delete employee (.+)\? His past sales stay in reports\.$/, 'حذف الموظف $1؟ مبيعاته السابقة تبقى في التقارير.', /^حذف الموظف (.+)؟ مبيعاته السابقة تبقى في التقارير\.$/, 'Delete employee $1? His past sales stay in reports.'],
      [/^No saved report for (.+)\. Enter figures and tap Save Daily\.$/, 'لا تقرير محفوظ لـ $1. أدخل الأرقام واضغط حفظ اليومي.', /^لا تقرير محفوظ لـ (.+)\. أدخل الأرقام واضغط حفظ اليومي\.$/, 'No saved report for $1. Enter figures and tap Save Daily.'],
      [/^Cup and Go POS System • Counter 1 • (.+)$/, 'نظام كوب أند جو • كاشير ١ • $1', /^نظام كوب أند جو • كاشير ١ • (.+)$/, 'Cup and Go POS System • Counter 1 • $1'],
      [/^Employee • Sale, Stock & Delivery • (.+)$/, 'موظف • بيع ومخزون وتوصيل • $1', /^موظف • بيع ومخزون وتوصيل • (.+)$/, 'Employee • Sale, Stock & Delivery • $1'],
      [/^Add (.+)$/, 'إضافة $1', /^إضافة (.+)$/, 'Add $1'],
      [/^(.+) • Mobile POS$/, '$1 • نقطة بيع متنقلة', /^(.+) • نقطة بيع متنقلة$/, '$1 • Mobile POS'],
      [/^Cup and Go POS System • Counter 1 • Admin$/, 'نظام كوب أند جو • كاشير ١ • المدير', /^نظام كوب أند جو • كاشير ١ • المدير$/, 'Cup and Go POS System • Counter 1 • Admin'],
      [/^Cup and Go POS System • Counter 1 • Employee$/, 'نظام كوب أند جو • كاشير ١ • الموظف', /^نظام كوب أند جو • كاشير ١ • الموظف$/, 'Cup and Go POS System • Counter 1 • Employee'],
      [/^MODERN POS • Counter 1 • Admin$/, 'نقطة بيع حديثة • كاشير ١ • المدير', /^نقطة بيع حديثة • كاشير ١ • المدير$/, 'MODERN POS • Counter 1 • Admin'],
      [/^MODERN POS • Counter 1 • Employee$/, 'نقطة بيع حديثة • كاشير ١ • الموظف', /^نقطة بيع حديثة • كاشير ١ • الموظف$/, 'MODERN POS • Counter 1 • Employee']
    ];
    var REPORT_AR = { Monthly: 'التقرير الشهري', Yearly: 'التقرير السنوي', Daily: 'التقرير اليومي', Day: 'تقرير اليوم', Closing: 'تقرير الإغلاق' };
    var REPORT_EN = {}; Object.keys(REPORT_AR).forEach(function (k) { REPORT_EN[REPORT_AR[k]] = k; });
    var PREFIX = [
      ['Copy failed: ', 'فشل النسخ: '], ['Approve failed: ', 'فشل القبول: '],
      ['Pairing failed: ', 'فشل الربط: '], ['Reject failed: ', 'فشل الرفض: '],
      ['Revoke failed: ', 'فشل إلغاء الربط: '], ['Pairing code failed: ', 'فشل رمز الربط: '],
      ['Could not release: ', 'تعذر الحجز: '], ['Could not reject: ', 'تعذر الرفض: '],
      ['Publish failed: ', 'فشل النشر: '], ['Could not check: ', 'تعذر التحقق: '],
      ['Download failed: ', 'فشل التنزيل: '], ['Credit note failed: ', 'فشل الإشعار الدائن: '],
      ['Phone revoked. Password rotation needs attention: ', 'تم إلغاء ربط الهاتف. تدوير كلمة المرور يحتاج انتباه: '],
      ['History imported: ', 'تم استيراد السجل: '], ['Invalid: ', 'غير صالح: ']
    ];
    function translate(s, ar) {
      var t = norm(s);
      if (!t) return s;
      var out = null;
      if (ar && fwd[t]) out = fwd[t];
      else if (!ar && rev[t]) out = rev[t];
      if (!out) {
        var m;
        if (ar && (m = t.match(/^(Monthly|Yearly|Daily|Day|Closing) Report — (.+)$/)))
          out = REPORT_AR[m[1]] + ' — ' + m[2];
        else if (!ar && (m = t.match(/^(التقرير الشهري|التقرير السنوي|التقرير اليومي|تقرير اليوم|تقرير الإغلاق) — (.+)$/)))
          out = REPORT_EN[m[1]] + ' Report — ' + m[2];
        else if (ar && (m = t.match(/^(.+) • Hafar Al-Batin$/)) && WX[m[1]])
          out = WX[m[1]] + ' • حفر الباطن';
        else if (!ar && (m = t.match(/^(.+) • حفر الباطن$/)) && WXr[m[1]])
          out = WXr[m[1]] + ' • Hafar Al-Batin';
        else if (ar && (m = t.match(/^(Coffee|Sweet|Coffee Box|Cold Drinks|Sweet Box|Special Offer) · (.+)$/)))
          out = ({ Coffee: 'قهوة', Sweet: 'حلويات', 'Coffee Box': 'بوكس قهوة',
            'Cold Drinks': 'مشروبات باردة', 'Sweet Box': 'بوكس حلويات',
            'Special Offer': 'عرض خاص' })[m[1]] + ' · ' + m[2];
        else if (!ar && (m = t.match(/^(قهوة|حلويات|بوكس قهوة|مشروبات باردة|بوكس حلويات|عرض خاص) · (.+)$/)))
          out = ({ 'قهوة': 'Coffee', 'حلويات': 'Sweet', 'بوكس قهوة': 'Coffee Box',
            'مشروبات باردة': 'Cold Drinks', 'بوكس حلويات': 'Sweet Box',
            'عرض خاص': 'Special Offer' })[m[1]] + ' · ' + m[2];

      }
      if (!out) {
        for (var i = 0; i < PAT.length; i++) {
          var re = ar ? PAT[i][0] : PAT[i][2], tpl = ar ? PAT[i][1] : PAT[i][3];
          if (re && tpl && re.test(t)) { out = t.replace(re, tpl); break; }
        }
      }
      if (!out) {
        for (var j = 0; j < PREFIX.length; j++) {
          var a = ar ? PREFIX[j][0] : PREFIX[j][1], b = ar ? PREFIX[j][1] : PREFIX[j][0];
          if (t.indexOf(a) === 0) { out = b + t.slice(a.length); break; }
        }
      }
      if (!out) out = t;
      /* Currency label follows the one language (receipts are skipped). */
      if (ar) out = out.replace(/\bSAR\b/g, 'ر.س');
      else out = out.replace(/ر\.س/g, 'SAR');
      return out;
    }
    function skipped(el) { return !el || (el.closest && el.closest(SKIP)); }
    function applyNode(n, ar) {
      if (n.nodeType === 3) {
        if (skipped(n.parentElement)) return;
        var raw = n.nodeValue, core = raw.trim();
        if (!core) return;
        var v = translate(core, ar);
        if (v !== core) n.nodeValue = raw.replace(core, v);
      } else if (n.nodeType === 1) {
        if (skipped(n)) return;
        ['placeholder', 'title', 'aria-label'].forEach(function (attr) {
          var v = n.getAttribute && n.getAttribute(attr);
          if (v) { var nv = translate(v, ar); if (nv !== norm(v)) n.setAttribute(attr, nv); }
        });
        var w = document.createTreeWalker(n, NodeFilter.SHOW_TEXT), x, nodes = [];
        while (x = w.nextNode()) nodes.push(x);
        nodes.forEach(function (tn) { applyNode(tn, ar); });
        if (n.querySelectorAll) n.querySelectorAll('[placeholder],[title],[aria-label]').forEach(function (e) {
          if (skipped(e)) return;
          ['placeholder', 'title', 'aria-label'].forEach(function (attr) {
            var v = e.getAttribute(attr);
            if (v) { var nv = translate(v, ar); if (nv !== norm(v)) e.setAttribute(attr, nv); }
          });
        });
      }
    }
    var obs = null, queued = false, pending = [];
    function observe() {
      if (obs && document.body) obs.observe(document.body,
        { childList: true, subtree: true, characterData: true, attributes: true,
          attributeFilter: ['placeholder', 'title', 'aria-label'] });
    }
    function applyAll() {
      var ar = getLang() === 'ar';
      if (obs) obs.disconnect();
      try { applyNode(document.body, ar); } catch (e) {}
      observe();
    }
    function flush() {
      queued = false;
      /* Dedupe + time-slice (freeze fix 2026-12-16): a big render
         queued hundreds of nodes and one synchronous walk locked
         the main thread (screen stood still, close/reopen only).
         Process ~8ms slices, yielding between, so taps/scroll
         always get through; remaining nodes re-queue. */
      var seen = new Set(), nodes = [];
      pending.forEach(function (n) {
        if (n && !seen.has(n)) { seen.add(n); nodes.push(n); }
      });
      /* Drop descendants of a queued ancestor: applyNode(ancestor)
         already walks its whole subtree, so re-walking every child
         was the same big render paid many times over. */
      nodes = nodes.filter(function (n) {
        var a = n.parentNode;
        while (a) { if (seen.has(a)) return false; a = a.parentNode; }
        return true;
      });
      pending = [];
      var ar = getLang() === 'ar';
      if (obs) obs.disconnect();
      var i = 0, t0 = Date.now();
      try {
        while (i < nodes.length) {
          var n = nodes[i++];
          if (n.isConnected !== false) applyNode(n, ar);
          if (i < nodes.length && Date.now() - t0 > 8) break;
        }
      } catch (e) {}
      observe();
      if (i < nodes.length) {
        pending = nodes.slice(i).concat(pending);
        if (!queued) { queued = true; setTimeout(flush, 16); }
      }
    }
    if (window.MutationObserver && document.body) {
      obs = new MutationObserver(function (muts) {
        muts.forEach(function (m) {
          /* Huge render: coalesce to one body walk instead of
             dropping nodes (audit bug 35 — dropped nodes left
             mixed EN/AR on screen). */
          if (pending.length > 4000) {
            pending = document.body ? [document.body] : pending;
            return;
          }
          if (m.type === 'childList') m.addedNodes.forEach(function (n) { pending.push(n); });
          else pending.push(m.target);
        });
        if (!queued) { queued = true; setTimeout(flush, 0); }
      });
      observe();
    }
    return { applyAll: applyAll, translate: translate };
  }
  window.__cngLangEngine = cngLangEngine({"Cup and Go POS System":"نظام نقاط بيع كوب أند جو","Coffee starts with a small seed.":"تبدأ القهوة بحبة صغيرة.","— Then it is made into a cup.":"— ثم تُصنع كوباً.","— Accompanying you all the time.":"— ترافقك طوال الوقت.","— From Cup And Go.":"— من كوب أند جو.","— Since 2025 · Saudi Arabia.":"— منذ 2025 · السعودية.","Developer by Mohammad Ashik":"تطوير محمد عاشق","Coffee starts with a small seed":"تبدأ القهوة بحبة صغيرة","Then it is made into a cup · Accompanying you all the time.":"ثم تُصنع كوباً · ترافقك طوال الوقت.","From Cup And Go · Since 2025 · Saudi Arabia.":"من كوب أند جو · منذ 2025 · السعودية.","Employee password = Sale, Stock & Delivery  •  Admin password = Full access":"كلمة مرور الموظف = بيع ومخزون وتوصيل  •  كلمة مرور المدير = صلاحية كاملة","Sample only — Employee: 1111  •  Admin: 1234  (Admin will set the real passwords)":"تجريبي فقط — الموظف: 1111  •  المدير: 1234  (المدير سيحدد كلمات المرور الحقيقية)","Mobile":"الجوال","Online orders":"الطلبات الإلكترونية","Online Orders":"الطلبات الإلكترونية","● Online • Local saved":"● متصل • محفوظ محلياً","● Offline • Sale continues":"● غير متصل • البيع مستمر","Accept + Print • Ready":"قبول + طباعة • جاهز","Receipt by number / date — print again":"إيصال بالرقم / التاريخ — طباعة مجدداً","Monthly Stock Sheet":"جدول المخزون الشهري","Stock Receive — add sweets":"استلام المخزون — إضافة حلويات","Stock Receive — sweets only":"استلام المخزون — حلويات فقط","Owner Report":"تقرير المالك","View, print, monthly":"عرض وطباعة وشهري","Date / Day Close":"التاريخ / إغلاق اليوم","OPEN":"مفتوح","LOCKED":"مقفل","Orders, money, invoices — report only":"الطلبات والمبالغ والفواتير — تقرير فقط","Online Report":"تقرير الطلبات الإلكترونية","Last Receipt":"آخر إيصال","Admin":"المدير","Search":"بحث","Print Shop":"طباعة المحل","Print Delivery":"طباعة التوصيل","Print Shop + Delivery":"طباعة المحل + التوصيل","Business day:":"يوم العمل:","• Status:":"• الحالة:","Close Day":"إغلاق اليوم","Language":"اللغة","Menu":"القائمة","Close":"إغلاق","Back":"رجوع","Hafar Al-Batin":"حفر الباطن","Items ON / OFF":"تشغيل / إيقاف الأصناف","On-screen keyboard":"لوحة المفاتيح","History date":"تاريخ السجل","Wrong password":"كلمة مرور خاطئة","Owner Unlocked — Tap to Lock":"تم فتح منطقة المالك — اضغط للقفل","Lock Owner Area":"قفل منطقة المالك","Logged in as":"مسجل الدخول باسم","Welcome":"مرحباً","Welcome Back":"مرحباً بعودتك","OPENING SALE PAGE":"جارٍ فتح صفحة البيع","No items":"لا توجد أصناف","Cash covers the total — tap CASH":"النقد يغطي المجموع — اضغط نقداً","Bill held — tap Hold again to bring back":"تم تعليق الفاتورة — اضغط تعليق مجدداً لإرجاعها","Drawer kick sent to printer hook — opens on shop computer":"تم إرسال أمر فتح الدرج — يفتح على كمبيوتر المحل","Raw Stock":"المخزون الخام","Cups, coffee, 7Up, Mojito and other raw materials. Write quantity, tap Add. Low stock only warns — sale never stops.":"الأكواب والقهوة و7Up والموهيتو ومواد خام أخرى. اكتب الكمية واضغط إضافة. النقص تنبيه فقط — البيع لا يتوقف أبداً.","Add Stock":"إضافة مخزون","Low at":"الحد الأدنى","pcs":"حبة","+ Add":"+ إضافة","Out — order soon":"نفد — اطلب قريباً","Paper Cups":"أكواب ورقية","Cup Lids":"أغطية أكواب","Straws":"مصاصات","Milk":"حليب","Sugar":"سكر","Mojito Mix":"خلطة موهيتو","bottle":"قارورة","Ice":"ثلج","Chocolate":"شوكولاتة","Add New Raw Item":"إضافة مادة خام جديدة","Unit":"الوحدة","kg":"كجم","ml":"مل","box":"علبة","pack":"عبوة","carton":"كرتون","Custom unit (optional)":"وحدة مخصصة (اختياري)","Quantity":"الكمية","Cups":"أكواب","Cleaning":"تنظيف","Delivery fuel":"وقود التوصيل","Coffee":"قهوة","Lifetime archive: choose any month to view all saved stock entries for that month.":"أرشيف دائم: اختر أي شهر لعرض كل إدخالات المخزون المحفوظة لذلك الشهر.","Monthly Stock Report -":"تقرير المخزون الشهري -","Day":"اليوم","TOTAL":"المجموع","ITEM WISE TOTAL:":"مجموع كل صنف:","Total Days:":"مجموع الأيام:","Total Items:":"مجموع الأصناف:","Save":"حفظ","Add stock: write quantity, tap Add — stock increases and saves on this computer.":"إضافة مخزون: اكتب الكمية واضغط إضافة — يزيد المخزون ويُحفظ على هذا الكمبيوتر.","Stock added:":"تمت إضافة المخزون:","Summary":"الملخص","Items:":"الأصناف:","Low:":"منخفض:","Add stock — syncs to the Admin stock report. PDF is Admin only.":"أضف المخزون — يتزامن مع تقرير مخزون المدير. PDF للمدير فقط.","Item Name":"اسم الصنف","Add Stock Item":"إضافة صنف مخزون","Add Item":"إضافة صنف","Item Added!":"تمت إضافة الصنف!","Lifetime archive: choose any month to view all saved":"أرشيف دائم: اختر أي شهر لعرض كل المحفوظ","stock entries for that month.":"إدخالات المخزون لذلك الشهر.","Month-end: tap Share and send the PDF to the owner.":"نهاية الشهر: اضغط مشاركة وأرسل PDF إلى المالك.","PDF download is Admin only.":"تنزيل PDF للمدير فقط.","Stock report copied!":"تم نسخ تقرير المخزون!","Added stock syncs to the Admin stock report. PDF download is Admin only.":"المخزون المضاف يتزامن مع تقرير مخزون المدير. تنزيل PDF للمدير فقط.","Sale Today":"مبيعات اليوم","Extra & Cup Sales":"المبيعات الإضافية والأكواب","Total Expenses:":"مجموع المصروفات:","Total Cash:":"مجموع النقد:","Daily Reports":"التقارير اليومية","No saved daily reports yet.":"لا توجد تقارير يومية محفوظة بعد.","View only — cashiers enter and save the daily report.":"عرض فقط — الكاشير يدخل ويحفظ التقرير اليومي.","Monthly Owner Report":"تقرير المالك الشهري","Print Daily":"طباعة اليومي","Print Monthly":"طباعة الشهري","VAT 15%":"ضريبة 15٪","Expenses":"المصروفات","Sales − Expenses":"المبيعات − المصروفات","View and print only. Daily entry is on mobile cashier.":"عرض وطباعة فقط. الإدخال اليومي على كاشير الجوال.","Select Date first!":"اختر التاريخ أولاً!","Report copied!":"تم نسخ التقرير!","Monthly report copied!":"تم نسخ التقرير الشهري!","Month-end: tap Share and send the":"نهاية الشهر: اضغط مشاركة وأرسل","PDF to the owner. Print is on the shop computer":"PDF إلى المالك. الطباعة على كمبيوتر المحل","(Admin > Owner Report).":"(المدير > تقرير المالك).","Admin: add / edit item with photo — appears same on sale screen.":"المدير: إضافة / تعديل صنف بصورة — يظهر نفسه على شاشة البيع.","+ New category":"+ فئة جديدة","Supplier VAT No (optional)":"الرقم الضريبي للمورد (اختياري)","Input VAT SAR (optional)":"ضريبة المدخلات ر.س (اختياري)","Input VAT":"ضريبة المدخلات","Admin creates every employee password here and gives it to the employee. Employee = Sale, Stock & Delivery, reports stay locked. Admin = everything.":"المدير ينشئ كلمة مرور كل موظف هنا ويعطيها للموظف. الموظف = بيع ومخزون وتوصيل، والتقارير مقفلة. المدير = كل شيء.","New employee gets his own PIN. His sales record under his name.":"الموظف الجديد له رقمه الخاص. مبيعاته تُسجل باسمه.","Employee PIN (4 digit)":"رقم الموظف (4 أرقام)","Owner only. New password works from next login and for Day Closing.":"للمالك فقط. كلمة المرور الجديدة تعمل من الدخول التالي ولإغلاق اليوم.","New Admin password (4 digit)":"كلمة مرور مدير جديدة (4 أرقام)","Admin Name":"اسم المدير","Admin name shows on Admin sales/receipts.":"اسم المدير يظهر على مبيعات وإيصالات المدير.","Admin name":"اسم المدير","Save Admin Name":"حفظ اسم المدير","Employee":"موظف","PIN":"الرقم السري","Turn Off or Delete stops that PIN immediately. Past sales and reports stay saved, never deleted.":"الإيقاف أو الحذف يوقف الرقم فوراً. المبيعات والتقارير السابقة تبقى محفوظة ولا تُحذف أبداً.","This PIN is already used — choose another":"هذا الرقم مستخدم — اختر غيره","An employee uses this PIN — choose another":"موظف يستخدم هذا الرقم — اختر غيره","Admin PIN":"رقم المدير","PINs never travel as plain text — only a salted hash is sent to the shop computer.":"الأرقام السرية لا تُرسل كنص — يُرسل تشفيرها فقط إلى كمبيوتر المحل.","Admin PIN required for this sector.":"يلزم رقم المدير لهذا القسم.","Edit Item:":"تعديل صنف:","Item saved — now on sale screen":"تم حفظ الصنف — الآن على شاشة البيع","is Active":"نشط","is Off — PIN stopped":"متوقف — تم إيقاف الرقم","Delete employee":"حذف موظف","Employee deleted:":"تم حذف الموظف:","Category editor applies on the shop computer after sync.":"محرر الفئات يطبق على كمبيوتر المحل بعد المزامنة.","Target saved":"تم حفظ الهدف","ZATCA / Legal":"هيئة الزكاة / القانوني","Printer & Drawer":"الطابعة والدرج","Auto Day Close Print":"طباعة إغلاق اليوم تلقائياً","Backup & Restore":"النسخ والاستعادة","All data stays in this computer local storage, offline.":"كل البيانات تبقى في تخزين هذا الكمبيوتر، بدون إنترنت.","E-Invoice / VAT":"الفاتورة الإلكترونية / الضريبة","VAT 15% included • Simplified Tax Invoice • 80mm":"ضريبة 15٪ شاملة • فاتورة ضريبية مبسطة • 80مم","Reset Reports":"تصفير التقارير","Receipt Settings":"إعدادات الإيصال","Start Fresh (Cutover)":"بداية جديدة (التحول)","‹ Settings":"‹ الإعدادات","‹ Online Report":"‹ تقرير الطلبات الإلكترونية","← Back":"← رجوع","Printed on every tax invoice and inside the ZATCA QR. Enter exactly as on the VAT certificate.":"يُطبع على كل فاتورة ضريبية وداخل رمز هيئة الزكاة. أدخله كما في شهادة الضريبة تماماً.","Printed on every tax invoice and inside the QR code.":"يُطبع على كل فاتورة ضريبية وداخل رمز QR.","VAT number must be 15 digits.":"الرقم الضريبي يجب أن يكون 15 رقماً.","Arabic legal name":"الاسم القانوني بالعربية","VAT number (15 digits)":"الرقم الضريبي (15 رقماً)","CR number":"رقم السجل التجاري","Save Legal Settings":"حفظ الإعدادات القانونية","Print receipt after every sale":"طباعة الإيصال بعد كل عملية بيع","Open cash drawer on Cash sale":"فتح درج النقد عند البيع نقداً","Test Printer Sound":"اختبار صوت الطابعة","Print Day Close automatically every day":"طباعة إغلاق اليوم تلقائياً كل يوم","Time":"الوقت","ON — every day at 12:00 AM the Day Close account prints automatically and the day closes. Keep the computer and printer ON.":"مفتوح — كل يوم الساعة 12:00 ص يُطبع حساب إغلاق اليوم تلقائياً ويُغلق اليوم. أبقِ الكمبيوتر والطابعة مشغلين.","Print Day Close Now (test)":"طباعة إغلاق اليوم الآن (تجربة)","Download Backup":"تنزيل نسخة احتياطية","Restore Backup":"استعادة نسخة احتياطية","Only for an empty / test state with no real sales yet. Once real invoices exist, Reset locks forever and invoices are never deleted — use Credit Note for corrections.":"فقط لحالة فارغة / تجريبية بدون مبيعات حقيقية. بعد وجود فواتير حقيقية يُقفل التصفير للأبد ولا تُحذف الفواتير أبداً — استخدم إشعار دائن للتصحيح.","Admin password (confirm)":"كلمة مرور المدير (تأكيد)","Reset All Reports":"تصفير كل التقارير","Admin can edit the shop name, address, phone and footer printed on the receipt. Invoice no, date, cashier, items, total and QR come automatically. Receipt stays short — empty lines are not printed.":"المدير يمكنه تعديل اسم المحل والعنوان والجوال والتذييل المطبوع على الإيصال. رقم الفاتورة والتاريخ والكاشير والأصناف والمجموع والرمز تأتي تلقائياً. الإيصال يبقى قصيراً — الأسطر الفارغة لا تُطبع.","Shop name":"اسم المحل","Receipt address":"عنوان الإيصال","Footer (under Thank You)":"التذييل (تحت شكراً لكم)","Save Receipt Settings":"حفظ إعدادات الإيصال","Append-only record of logins, sales, credit notes, reprints, settings, backups, restores, resets and day close. Latest 50 shown.":"سجل لا يُعدل: الدخول والمبيعات والإشعارات الدائنة وإعادة الطباعة والإعدادات والنسخ والاستعادة والتصفير وإغلاق اليوم. يعرض أحدث 50.","Download Audit CSV":"تنزيل سجل التدقيق CSV","No entries yet.":"لا توجد إدخالات بعد.","Select the backup file (.bak). All invoices and reports come into this system in Cup and Go design. Importing again replaces the imported history — nothing doubles.":"اختر ملف النسخة الاحتياطية (.bak). تأتي كل الفواتير والتقارير إلى هذا النظام بتصميم كوب أند جو. الاستيراد مجدداً يستبدل السجل المستورد — لا شيء يتضاعف.","No history imported yet.":"لم يُستورد سجل بعد.","Select File":"اختر ملف","Import History":"استيراد السجل","Launch day only: clear test sales and reports, then import the fresh backup — history and invoice numbering start from that backup. Products, settings, users, printer and phone pairing stay.":"يوم الإطلاق فقط: امسح مبيعات وتقارير التجربة ثم استورد النسخة الجديدة — يبدأ السجل وترقيم الفواتير من تلك النسخة. المنتجات والإعدادات والمستخدمون والطابعة وربط الجوال تبقى.","Start Fresh…":"بداية جديدة…","Start Fresh — are you sure?":"بداية جديدة — هل أنت متأكد؟","This clears ONLY:":"هذا يمسح فقط:","test invoices,":"فواتير التجربة،","day closings,":"إغلاقات اليوم،","After restart: Admin → Settings → History Import → select the fresh backup → Import. The first new invoice then continues from that backup’s last number.":"بعد إعادة التشغيل: المدير → الإعدادات → استيراد السجل → اختر النسخة الجديدة → استيراد. أول فاتورة جديدة تكمل من آخر رقم في تلك النسخة.","Wrong Admin PIN — nothing cleared.":"رقم مدير خاطئ — لم يُمسح شيء.","Restart the system now. After restart, import the fresh backup (Admin → Settings → History Import) before the first sale — invoice numbering continues from that backup.":"أعد تشغيل النظام الآن. بعد إعادة التشغيل استورد النسخة الجديدة (المدير → الإعدادات → استيراد السجل) قبل أول عملية بيع — ترقيم الفواتير يكمل من تلك النسخة.","No history imported yet. Use History Import on this Settings page: Select File (.bak) → Import History. Import once; it stays saved on this computer.":"لم يُستورد سجل بعد. استخدم استيراد السجل في صفحة الإعدادات: اختر ملف (.bak) → استيراد السجل. استورد مرة واحدة؛ يبقى محفوظاً على هذا الكمبيوتر.","Search Day":"بحث يوم","Search Month":"بحث شهر","Search Year":"بحث سنة","All Months":"كل الأشهر","All Years":"كل السنوات","Search Receipt":"بحث إيصال","Admin sets the default discount % here. The Discount button on the sale page can change it for the current bill.":"المدير يحدد نسبة الخصم الافتراضية هنا. زر الخصم في صفحة البيع يمكنه تغييرها للفاتورة الحالية.","Discount % (0 = no discount)":"نسبة الخصم ٪ (0 = بدون خصم)","Save Discount":"حفظ الخصم","Held bill — bring it back to Sale.":"فاتورة معلقة — أرجعها إلى البيع.","Reset Reports — Locked":"تصفير التقارير — مقفل","Real invoices exist, so Reset is locked forever: invoices and reports are never deleted (ZATCA record keeping). For a wrong sale or refund, open Receipts and use Credit Note on that invoice — the original stays and the credit note corrects it.":"توجد فواتير حقيقية، لذا التصفير مقفل للأبد: الفواتير والتقارير لا تُحذف أبداً (حفظ سجلات هيئة الزكاة). لبيع خاطئ أو استرداد، افتح الإيصالات واستخدم إشعار دائن على تلك الفاتورة — الأصل يبقى والإشعار يصححه.","Reports reset — fresh start from today":"تم تصفير التقارير — بداية جديدة من اليوم","Reset locked — real invoices are never deleted. Use Credit Note in Receipts.":"التصفير مقفل — الفواتير الحقيقية لا تُحذف أبداً. استخدم إشعار دائن في الإيصالات.","Wrong Admin password — nothing deleted":"كلمة مرور مدير خاطئة — لم يُحذف شيء","Auto backup: ON — saved automatically to Documents / Cup and Go POS Backup":"النسخ التلقائي: مفتوح — يُحفظ تلقائياً في المستندات / Cup and Go POS Backup","Backup":"نسخة احتياطية","History Import":"استيراد السجل","History Search":"بحث السجل","Audit Log":"سجل التدقيق","E-Invoice":"فاتورة إلكترونية","Printer test":"اختبار الطابعة","Old version: install the FULL ZIP v1.4.70 once — small update cannot add printer sound.":"إصدار قديم: ثبّت الملف الكامل v1.4.70 مرة واحدة — التحديث الصغير لا يضيف صوت الطابعة.","Sending sound to printer…":"جارٍ إرسال الصوت إلى الطابعة…","Sound sent to:":"تم إرسال الصوت إلى:","Auto Day Close time:":"وقت إغلاق اليوم التلقائي:","Day Close printed (test) — day not closed":"تمت طباعة إغلاق اليوم (تجربة) — اليوم لم يُغلق","OFF — Day Close will not print automatically.":"مغلق — إغلاق اليوم لن يُطبع تلقائياً.","This day is already closed — next day is clean":"هذا اليوم مغلق — اليوم التالي نظيف","Enter Admin password to close":"أدخل كلمة مرور المدير للإغلاق","and print the Night Total Receipt.":"وطباعة إيصال مجموع الليل.","Cancel — do not close":"إلغاء — لا تغلق","Wrong Admin password — day NOT closed":"كلمة مرور مدير خاطئة — اليوم لم يُغلق","Google Drive backup":"نسخة Google Drive الاحتياطية","Connected:":"متصل:","Last Drive backup:":"آخر نسخة على Drive:","Connect once with the shop Google account. After that, backup goes to Google Drive automatically — nothing to do.":"اتصل مرة واحدة بحساب Google الخاص بالمحل. بعد ذلك تذهب النسخة الاحتياطية إلى Google Drive تلقائياً — لا شيء عليك.","Drive backup did not go — will retry automatically.":"لم تصل نسخة Drive — ستتم إعادة المحاولة تلقائياً.","Loading Drive backups…":"جارٍ تحميل نسخ Drive…","Downloading backup…":"جارٍ تنزيل النسخة…","Restoring…":"جارٍ الاستعادة…","Restore failed":"فشلت الاستعادة","Download failed":"فشل التنزيل","Drive list failed":"فشل تحميل قائمة Drive","Google sign-in opened in the browser…":"فُتح تسجيل دخول Google في المتصفح…","Connect failed":"فشل الاتصال","This backup replaces the imported history. Invoices in this system are merged — nothing is deleted, nothing doubles.":"هذه النسخة تستبدل السجل المستورد. فواتير هذا النظام تُدمج — لا شيء يُحذف ولا يتضاعف.","Saved:":"تم الحفظ:","Invoices:":"الفواتير:","Expenses:":"المصروفات:","Day closings:":"إغلاقات اليوم:","History:":"السجل:","Last invoice":"آخر فاتورة","next new invoice":"الفاتورة الجديدة التالية","Last ticket":"آخر تذكرة","next ticket":"التذكرة التالية","Saved on this computer — import once, no need to import again. Search it in Reports and Receipts.":"محفوظ على هذا الكمبيوتر — استورد مرة واحدة، لا حاجة للاستيراد مجدداً. ابحث عنه في التقارير والإيصالات.","Warning:":"تحذير:","Current invoice number is already":"رقم الفاتورة الحالي بالفعل","— sequence will not go back.":"— التسلسل لن يرجع.","Reading file…":"جارٍ قراءة الملف…","Downloading helper (one time)…":"جارٍ تنزيل المساعد (مرة واحدة)…","Reading backup…":"جارٍ قراءة النسخة…","Importing…":"جارٍ الاستيراد…","History imported:":"تم استيراد السجل:","Import failed — nothing was changed.":"فشل الاستيراد — لم يتغير شيء.","Searching…":"جارٍ البحث…","Checking…":"جارٍ التحقق…","No sales on this date. History:":"لا مبيعات في هذا التاريخ. السجل:","No sales in this period. History:":"لا مبيعات في هذه الفترة. السجل:","No receipt found for this search. History:":"لا إيصال لهذا البحث. السجل:","No receipt found for this date / search.":"لا إيصال لهذا التاريخ / البحث.","Backup merged —":"تم دمج النسخة —","new invoices added, nothing deleted":"فواتير جديدة أُضيفت، لا شيء حُذف","Update paused — tap Update to resume where it stopped":"توقف التحديث — اضغط التحديث للمتابعة من حيث توقف","Close Cup and Go POS System?":"إغلاق نظام نقاط بيع كوب أند جو؟","Update done — restarting":"اكتمل التحديث — إعادة التشغيل","Type here":"اكتب هنا","Keyboard":"لوحة المفاتيح","Next":"التالي","Space":"مسافة","Event":"حدث","Choose 1 flavor":"اختر نكهة واحدة","Choose any 2":"اختر أي اثنين","Saved — but VAT number is not 15 digits, please check":"تم الحفظ — لكن الرقم الضريبي ليس 15 رقماً، تحقق منه","Input VAT can only be claimed with valid supplier tax invoices showing their VAT number — keep those invoices.":"ضريبة المدخلات تُطالب فقط بفواتير ضريبية صحيحة من المورد يظهر فيها رقمه الضريبي — احتفظ بتلك الفواتير.","Amount must be more than 0 and not more than SAR":"المبلغ يجب أن يكون أكثر من 0 ولا يزيد عن ر.س","Credit note failed:":"فشل الإشعار الدائن:","Credit Note":"إشعار دائن","created and printed":"تم إنشاؤه وطباعته","Remaining SAR":"المتبقي ر.س","Refund — Invoice #":"استرداد — فاتورة #","Discount:":"الخصم:","Split Pay — Cash + Card":"دفع مقسم — نقداً + بطاقة","Half":"النصف","Card (rest — auto)":"بطاقة (الباقي — تلقائي)","PAY & PRINT":"ادفع واطبع","Employee can use Sale, Stock & Delivery.":"الموظف يستخدم البيع والمخزون والتوصيل.","Add one":"أضف واحداً","Customer app orders — Accept + Print, then Ready here. Delivery: driver taps On the way, then Delivered, on mobile. Pickup: Collected here at the counter.":"طلبات تطبيق العميل — قبول + طباعة، ثم جاهز هنا. التوصيل: السائق يضغط في الطريق ثم تم التوصيل على الجوال. الاستلام: يُستلم هنا عند الكاشير.","Online Delivery":"التوصيل الإلكتروني","ON — customers can order online":"مفتوح — يمكن للعملاء الطلب إلكترونياً","ON":"مفتوح","OFF":"مغلق","New":"جديد","Preparing":"قيد التحضير","Ready":"جاهز","On the way":"في الطريق","History":"السجل","No online orders here yet. New customer orders will appear with a popup and printer beep.":"لا توجد طلبات إلكترونية هنا بعد. طلبات العملاء الجديدة ستظهر بنافذة وصوت الطابعة.","Report only — orders are accepted and printed from the cashier side.":"تقرير فقط — الطلبات تُقبل وتُطبع من جهة الكاشير.","Report only — orders are accepted, printed and made Ready on the shop computer.":"تقرير فقط — الطلبات تُقبل وتُطبع وتُجهز على كمبيوتر المحل.","ONLINE ORDERS":"الطلبات الإلكترونية","ACCEPTED":"المقبولة","TOTAL SAR":"المجموع","CASH":"نقداً","CARD":"بطاقة","ITEMS":"الأصناف","WAITING":"بانتظار","ON THE WAY":"في الطريق","DELIVERED":"تم التوصيل","REJECTED":"المرفوضة","DELIVERY ITEMS SAR":"أصناف التوصيل","DELIVERY CHARGE SAR":"رسوم التوصيل","PICKUP SAR":"الاستلام من المتجر","Items sold online":"الأصناف المباعة إلكترونياً","No accepted online orders":"لا طلبات مقبولة","All online invoices":"كل الفواتير الإلكترونية","Order":"طلب","Pay":"الدفع","No online orders":"لا طلبات إلكترونية","New online order":"طلب إلكتروني جديد","New Online Order!":"طلب إلكتروني جديد!","Later":"لاحقاً","Accept + Print":"قبول + طباعة","Reject":"رفض","Print again":"طباعة مجدداً","Print receipt":"طباعة الإيصال","Collected by customer":"استلمها العميل","Driver on the way — Delivered from driver mobile":"السائق في الطريق — التسليم من جوال السائق","Ready — driver taps On the way on mobile":"جاهز — السائق يضغط في الطريق من الجوال","Online Order":"طلب إلكتروني","PICKUP":"استلام من المتجر","DELIVERY":"توصيل","SHOP":"المحل","ONLINE":"إلكتروني","Discount":"الخصم","Delivery charge":"رسوم التوصيل","Customer":"العميل","Location":"الموقع","House photo":"صورة المنزل","Note":"ملاحظة","Reject reason":"سبب الرفض","Invoice":"فاتورة","Ticket":"تذكرة","View":"عرض","Print":"طباعة","Extra time":"وقت إضافي","Normal":"عادي","min":"دقيقة","Reject this online order?":"رفض هذا الطلب الإلكتروني؟","Choose the reason — the customer sees it at once.":"اختر السبب — العميل يراه فوراً.","Cancel":"إلغاء","OFF — customers see the closed message":"مغلق — يرى العملاء رسالة الإغلاق","OFF — closed message showing to customers":"مغلق — تظهر رسالة الإغلاق للعملاء","Closed message for customers (optional)":"رسالة الإغلاق للعملاء (اختياري)","Admin only — blocking is done from Admin":"للمدير فقط — الحظر يتم من المدير","Blocked — delivery off for this number, pickup still allowed":"تم الحظر — التوصيل متوقف لهذا الرقم، الاستلام مسموح","Blocked on this computer. Cloud save needs the rules update — delivery orders from this number are auto-rejected here.":"تم الحظر على هذا الكمبيوتر. الحفظ السحابي يحتاج تحديث القواعد — طلبات التوصيل من هذا الرقم تُرفض تلقائياً هنا.","Unblocked — this number can order delivery again":"تم إلغاء الحظر — هذا الرقم يمكنه طلب التوصيل مجدداً","Name + number only. Block / Unblock is Admin only (Admin → Online Report → Customers).":"الاسم + الرقم فقط. الحظر / إلغاء الحظر للمدير فقط (المدير ← تقرير الطلبات الإلكترونية ← العملاء).","Loading items…":"جارٍ تحميل الأصناف…","No items found.":"لا توجد أصناف.","Could not load items — check internet, then tap Items ON / OFF again.":"تعذر تحميل الأصناف — تحقق من الإنترنت ثم اضغط تشغيل / إيقاف الأصناف مجدداً.","Order for delivery":"طلب للتوصيل","Tap On the way when you leave with the order.":"اضغط في الطريق عند مغادرتك بالطلب.","New order — come to the shop":"طلب جديد — تعال إلى المتجر","The shop is making it now. When it is ready, you will get the On the way button.":"المتجر يجهّزه الآن. سيصلك زر في الطريق بعد قليل.","OK — coming":"حسناً — قادم","On the way • Delivered":"في الطريق • تم التوصيل","On the way — customer sees it live":"في الطريق — العميل يراه مباشرة","Delivered — thank you":"تم التوصيل — شكراً لك","Could not save — check internet":"تعذر الحفظ — تحقق من الإنترنت","Could not save — check internet (cloud rules update may be needed)":"تعذر الحفظ — تحقق من الإنترنت (قد يلزم تحديث قواعد السحابة)","Could not accept — check internet and try again":"تعذر القبول — تحقق من الإنترنت وحاول مجدداً","Delivered":"تم التوصيل","Cashier":"الكاشير","Online":"إلكتروني","Mobile → online queue":"الجوال ← قائمة الانتظار","Saved once in master report":"حُفظ مرة واحدة في التقرير الرئيسي","Staff can start work":"يمكن للموظفين بدء العمل","Auto-print off":"الطباعة التلقائية متوقفة","Waiting…":"جارٍ الانتظار…","Shop computer online":"كمبيوتر المحل متصل","Shop computer offline":"كمبيوتر المحل غير متصل","No internet":"لا يوجد إنترنت","Mobile POS":"نقطة بيع متنقلة","Cup and Go Mobile POS":"نقطة بيع كوب أند جو المتنقلة","Payment successful":"تم الدفع بنجاح","Receipt ready":"الإيصال جاهز","Checking print status…":"جارٍ التحقق من حالة الطباعة…","Sending…":"جارٍ الإرسال…","Sending to shop…":"جارٍ الإرسال إلى المحل…","Shop":"المحل","Delivery":"توصيل","Grand":"المجموع الكلي","From":"من","To":"إلى","Refresh":"تحديث","Gross incl. VAT":"الإجمالي شامل الضريبة","Taxable (ex VAT)":"الخاضع للضريبة (بدون ضريبة)","Output VAT":"ضريبة المخرجات","Discounts":"الخصومات","Credit notes":"إشعارات دائنة","Invoices":"الفواتير","Cash / Card / Delivery":"نقداً / بطاقة / توصيل","Purchases":"المشتريات","Net VAT payable":"صافي الضريبة المستحقة","Item":"الصنف","Payment":"الدفع","Tax / Profit":"الضريبة / الربح","VAT":"الضريبة","VAT Period (ZATCA)":"فترة الضريبة (هيئة الزكاة)","More Reports":"تقارير أخرى","Locked: reports and order history are never deleted.":"مقفل: التقارير وسجل الطلبات لا تُحذف أبداً.","Corrections are made with a credit note, not by resetting reports.":"التصحيح يتم بإشعار دائن، وليس بتصفير التقارير.","Daily backup reminder: last backup":"تذكير النسخ اليومي: آخر نسخة","— please download a backup today (Backup / Restore).":"— نزّل نسخة احتياطية اليوم (النسخ / الاستعادة).","Backup OK — last backup":"النسخ جيد — آخر نسخة","never":"أبداً","ZATCA / VAT — فاتورة ضريبية":"هيئة الزكاة / الضريبة","Arabic legal name الاسم القانوني بالعربية":"الاسم القانوني بالعربية","VAT number الرقم الضريبي (15 digits)":"الرقم الضريبي (15 رقماً)","CR number السجل التجاري":"رقم السجل التجاري","Address":"العنوان","VAT %":"نسبة الضريبة ٪","Receipt footer":"تذييل الإيصال","Auto-print inside":"طباعة تلقائية بالداخل","Cash drawer (counter only)":"درج النقد (الكاشير فقط)","Open drawer":"فتح الدرج","Sync now":"مزامنة الآن","Pairing":"الربط","Device:":"الجهاز:","Not paired yet — pairing opens with the Firebase deployment (Admin setup, one time).":"غير مرتبط بعد — الربط يفتح مع نشر Firebase (إعداد المدير، مرة واحدة).","Catalog:":"الكتالوج:","bundled sample until first sync":"عينة مدمجة حتى أول مزامنة","from shop computer":"من كمبيوتر المحل","Pending orders:":"طلبات بانتظار:","· Pending Admin changes:":"· تغييرات مدير بانتظار:","App version:":"إصدار التطبيق:","· Transport:":"· النقل:","Pairing code":"رمز الربط","Pair with shop computer":"اربط بكمبيوتر المحل","VAT number الرقم الضريبي must be exactly 15 digits — check it before saving.":"الرقم الضريبي يجب أن يكون 15 رقماً بالضبط — تحقق منه قبل الحفظ.","Saved — warning: VAT number is empty, ZATCA invoices need the 15-digit VAT number.":"تم الحفظ — تحذير: الرقم الضريبي فارغ، فواتير هيئة الزكاة تحتاج الرقم الضريبي من 15 رقماً.","Sync done":"تمت المزامنة","Paired":"تم الربط","Google Drive Backup":"نسخة Google Drive الاحتياطية","Mobile/PWA Admin also connects to Google Drive.":"مدير الجوال/PWA يتصل أيضاً بـ Google Drive.","The shop computer Drive backup stays exactly as it is — this does not replace it.":"نسخة Drive على كمبيوتر المحل تبقى كما هي — هذه لا تستبدلها.","Computer Drive backup stays as it is.":"نسخة Drive على الكمبيوتر تبقى كما هي.","Not connected on this phone yet.":"غير متصل على هذا الهاتف بعد.","Connect Google Drive":"ربط Google Drive","Backup to Drive now":"انسخ إلى Drive الآن","Disconnect":"قطع الاتصال","Download a backup every day and keep the file safe.":"نزّل نسخة احتياطية كل يوم واحفظ الملف بأمان.","The backup includes orders, settings and the audit log.":"النسخة تشمل الطلبات والإعدادات وسجل التدقيق.","Download backup":"تنزيل نسخة احتياطية","Restore file":"ملف الاستعادة","Restore phone data":"استعادة بيانات الهاتف","Restore shop":"استعادة المحل","Shop restore runs only on the shop computer screen after Admin confirmation there.":"استعادة المحل تتم فقط على شاشة كمبيوتر المحل بعد تأكيد المدير هناك.","Reports and order history are never deleted by a restore.":"التقارير وسجل الطلبات لا تُحذف أبداً بالاستعادة.","Backup saved to Downloads":"تم حفظ النسخة في التنزيلات","Opening Google sign-in…":"جارٍ فتح تسجيل دخول Google…","Backup saved to Google Drive":"تم حفظ النسخة على Google Drive","Google Drive disconnected on this phone":"تم قطع Google Drive على هذا الهاتف","Choose a backup file first":"اختر ملف نسخة احتياطية أولاً","Backup file is not valid":"ملف النسخة غير صالح","Phone data restored (merged, nothing deleted)":"تمت استعادة بيانات الهاتف (دمج، لا شيء حُذف)","Google sign-in could not load — check internet.":"تعذر تحميل تسجيل دخول Google — تحقق من الإنترنت.","Open cupandgoksa.com/pos/ in the browser to connect Google Drive.":"افتح cupandgoksa.com/pos/ في المتصفح لربط Google Drive.","Google Drive setup for mobile/PWA is not finished yet":"إعداد Google Drive للجوال/PWA لم يكتمل بعد","(Web sign-in client needed). Computer Drive backup stays as it is.":"(يلزم عميل تسجيل ويب). نسخة Drive على الكمبيوتر تبقى كما هي.","Google sign-in cancelled.":"تم إلغاء تسجيل دخول Google.","Connect Google Drive first.":"اربط Google Drive أولاً.","Google Drive error":"خطأ Google Drive","Check update":"التحقق من تحديث","Current version":"الإصدار الحالي","Already latest version":"لديك أحدث إصدار","New version":"إصدار جديد","Download & install":"تنزيل وتثبيت","Reload latest":"إعادة تحميل الأحدث","Downloading…":"جارٍ التنزيل…","Opening installer…":"جارٍ فتح المثبّت…","Search History — بحث في السجل":"بحث في السجل","Credit Note / Refund إشعار دائن":"إشعار دائن / استرداد","Credit Note / Refund":"إشعار دائن / استرداد","Printed inside — تمت الطباعة بالداخل":"تمت الطباعة بالداخل","Original invoice #":"الفاتورة الأصلية #","Reason السبب":"السبب","Request credit note":"طلب إشعار دائن","Invoice number — رقم الفاتورة":"رقم الفاتورة","Searching history…":"جارٍ البحث في السجل…","Receipt not found — shop computer must be online":"الإيصال غير موجود — يجب أن يكون كمبيوتر المحل متصلاً","Receipt not found":"الإيصال غير موجود","Hold":"تعليق","Sheet":"جدول","Copy":"نسخ","Copied!":"تم النسخ!","Copy failed — use WhatsApp":"فشل النسخ — استخدم واتساب","Shop computer":"كمبيوتر المحل","Total Quantity":"الكمية الكلية","Extra Charge":"رسوم إضافية","Shop Sales":"مبيعات المحل","Delivery Items":"أصناف التوصيل","Delivery Charge":"رسوم التوصيل","Pickup":"استلام من المتجر","Cash":"نقداً","Card":"بطاقة","Total":"المجموع","Date":"التاريخ","Phone":"الجوال","Points":"النقاط","Role":"الدور","Active":"نشط","Category":"الفئة","Photo (gallery)":"الصورة","Vendor / note":"المورد / ملاحظة","Name":"الاسم","Price":"السعر","Amount":"المبلغ","New PIN (4 digits, optional)":"رقم جديد (4 أرقام، اختياري)","Order number":"رقم الطلب","Item / cashier / payment":"صنف / كاشير / دفع","Cups / Coffee / 7Up":"أكواب / قهوة / 7Up","Coffee ...":"قهوة ...","Milk / cups":"حليب / أكواب","e.g. Raju":"مثال: راجو","Enter 4-digit PIN":"أدخل الرقم من 4 أرقام","e.g. Ahmed":"مثال: أحمد","Search name / phone":"بحث بالاسم / الجوال","Search name / phone / order #":"بحث بالاسم / الجوال / رقم الطلب","Mobile POS status — tap for pairing code (Admin)":"حالة نقطة بيع الجوال — اضغط لرمز الربط (المدير)","Add":"إضافة","Printed on every tax invoice and inside the ZATCA QR. Enter exactly as o…":"يُطبع على كل فاتورة ضريبية وداخل رمز هيئة الزكاة. أدخله كما في…","Only for an empty / test state with no real sales yet. Once real invoice…":"فقط لحالة فارغة / تجريبية بدون مبيعات حقيقية. بعد وجود فواتير…","Admin can edit the shop name, address, phone and footer printed on the r…":"المدير يمكنه تعديل اسم المحل والعنوان والجوال والتذييل المطبوع على…","Append-only record of logins, sales, credit notes, reprints, settings, b…":"سجل لا يُعدل: الدخول والمبيعات والإشعارات الدائنة وإعادة الطباعة والإعدادات…","Select the backup file (.bak). All invoices and reports come into this s…":"اختر ملف النسخة الاحتياطية (.bak). تأتي كل الفواتير والتقارير إلى هذا…","Launch day only: clear test sales and reports, then import the fresh bac…":"يوم الإطلاق فقط: امسح مبيعات وتقارير التجربة ثم استورد النسخة الجديدة…","No history imported yet. Use History Import on this Settings page: Selec…":"لم يُستورد سجل بعد. استخدم استيراد السجل في صفحة الإعدادات: اختر…","Admin sets the default discount % here. The Discount button on the sale …":"المدير يحدد نسبة الخصم الافتراضية هنا. زر الخصم في صفحة البيع…","Cup and Go POS System • نقطة بيع":"نظام كوب أند جو • كاشير ١","Cup and Go POS System • Counter 1":"نظام كوب أند جو • كاشير ١","MODERN POS • Counter 1":"نقطة بيع حديثة • كاشير ١","Counter 1":"كاشير ١","Waiting orders (book + print automatically)":"طلبات بانتظار (تُحجز وتُطبع تلقائياً)","Book today":"احجز اليوم","Print failed (same invoice)":"فشلت الطباعة (نفس الفاتورة)","Retry print":"إعادة الطباعة","Computer activation code":"رمز تفعيل الكمبيوتر","Connect mobile POS":"ربط نقطة بيع الجوال","Send this code to Lallu to finish activation":"أرسل هذا الرمز إلى لالو لإنهاء التفعيل","✓ Connected":"✓ متصل","✗ Failed — tap again":"✗ فشل — اضغط مجدداً","✗ No internet — tap again":"✗ لا يوجد إنترنت — اضغط مجدداً","✗ Mobile offline — tap again":"✗ الجوال غير متصل — اضغط مجدداً","✓ Code ready — send to Lallu":"✓ الرمز جاهز — أرسله إلى لالو","✓ Connected — restart POS":"✓ متصل — أعد تشغيل النظام","✗ Not activated yet — tap again":"✗ غير مفعّل بعد — اضغط مجدداً","Retry now":"حاول الآن","Retry":"إعادة المحاولة","✓ Phone paired:":"✓ تم ربط الهاتف:","Enter on the phone — pairs automatically. Expires in 10 minutes.":"أدخله على الهاتف — يرتبط تلقائياً. ينتهي بعد 10 دقائق.","Generate pairing code":"إنشاء رمز الربط","Paired phones":"الهواتف المرتبطة","Advanced":"متقدم","Transport":"النقل","Off (dormant)":"متوقف","Mock (local test only)":"تجريبي (محلي فقط)","Firebase (live)":"Firebase (مباشر)","Firebase apiKey (public)":"مفتاح Firebase (عام)","Firebase databaseURL":"رابط قاعدة Firebase","Computer account email":"بريد حساب الكمبيوتر","Computer account password (leave blank to keep)":"كلمة مرور حساب الكمبيوتر (اتركها فارغة للإبقاء)","Save & restart POS":"حفظ وإعادة تشغيل النظام","No paired phones yet.":"لا توجد هواتف مرتبطة بعد.","Mobile phone":"هاتف جوال","pairing…":"جارٍ الربط…","paired ✓":"مرتبط ✓","Revoke":"إلغاء الربط","Activation code copied":"تم نسخ رمز التفعيل","Phone paired":"تم ربط الهاتف","Held order booked into today":"تم حجز الطلب المعلق في اليوم","Saved — restart the POS to apply":"تم الحفظ — أعد تشغيل النظام للتطبيق","Catalog + reports published to phones":"تم نشر الكتالوج والتقارير إلى الهواتف","Admin login required":"يلزم دخول المدير","Check Advanced setup before connecting.":"تحقق من إعدادات متقدم قبل الاتصال.","No activation code yet":"لا يوجد رمز تفعيل بعد","Unknown device":"جهاز غير معروف","Mobile online":"الجوال متصل","Mobile offline":"الجوال غير متصل","Online orders connected":"الطلبات الإلكترونية متصلة","Online orders offline":"الطلبات الإلكترونية غير متصلة","offline":"غير متصل","online":"متصل","reconnecting":"جارٍ إعادة الاتصال","waiting for internet":"بانتظار الإنترنت","starting":"جارٍ البدء","activation code ready":"رمز التفعيل جاهز","restart POS":"أعد تشغيل النظام","config needed":"يلزم الإعداد","off":"متوقف","Allow this on the shop computer?":"السماح بهذا على كمبيوتر المحل؟","From:":"من:","Mobile Admin request:":"طلب مدير الجوال:","Print failed — check printer":"فشلت الطباعة — تحقق من الطابعة","Printed inside":"تمت الطباعة بالداخل","Received by shop":"تم الاستلام في المحل","Mobile order":"طلب من الجوال","Clear":"صافٍ","Partly cloudy":"غائم جزئياً","Cloudy":"غائم","Fog":"ضباب","Thunderstorm":"عاصفة رعدية","Snow":"ثلج","Rain":"مطر","Employee • Sale, Stock & Delivery":"موظف • بيع ومخزون وتوصيل","Admin • Full access":"مدير • صلاحية كاملة","Wrong password — try again":"كلمة مرور خاطئة — حاول مجدداً","Yes":"نعم","No":"لا","Confirm":"تأكيد","SAR":"ر.س","Done":"تم","Check internet":"تحقق من الإنترنت","Online delivery ON":"التوصيل الإلكتروني مفتوح","Online delivery OFF":"التوصيل الإلكتروني مغلق","Closed message saved":"تم حفظ رسالة الإغلاق","Enter a valid Saudi mobile number":"أدخل رقم جوال سعودي صحيح","Block number":"حظر الرقم","BLOCKED":"محظور","Unblock":"إلغاء الحظر","Block":"حظر","No customers yet. Online order customers (name + number only) will appear here.":"لا عملاء بعد. عملاء الطلبات الإلكترونية (الاسم + الرقم فقط) سيظهرون هنا.","Customer name (optional)":"اسم العميل (اختياري)","Mobile number 05xxxxxxxx":"رقم الجوال 05xxxxxxxx","Daily":"يومي","Monthly":"شهري","Customers":"العملاء","Items":"الأصناف","Online orders are on the cashier side. Admin: Online Report only.":"الطلبات الإلكترونية على جهة الكاشير. المدير: تقرير الطلبات الإلكترونية فقط.","Admin only":"للمدير فقط","Pick a date first":"اختر التاريخ أولاً","Pick a month first":"اختر الشهر أولاً","Customer updated: normal time":"تم تحديث العميل: الوقت العادي","Turn OFF":"إيقاف","Turn ON":"تشغيل","Invoice number":"رقم الفاتورة","Search History":"بحث في السجل","ZATCA / VAT":"هيئة الزكاة / الضريبة","Admin • Mobile POS":"المدير • نقطة بيع متنقلة","Save / Download PDF":"حفظ / تنزيل PDF","View + Save / Download PDF — cashiers enter the daily report.":"عرض + حفظ / تنزيل PDF — الكاشير يدخل التقرير اليومي.","Locked: reports and order history are never deleted. Corrections are made with a credit note, not by resetting reports.":"مقفل: التقارير وسجل الطلبات لا تُحذف أبداً. التصحيح يتم بإشعار دائن، وليس بتصفير التقارير.","Printed on every tax invoice and inside the QR code. VAT number must be 15 digits.":"يُطبع على كل فاتورة ضريبية وداخل رمز QR. الرقم الضريبي يجب أن يكون 15 رقماً.","Mobile/PWA Admin also connects to Google Drive. The shop computer Drive backup stays exactly as it is — this does not replace it.":"مدير الجوال/PWA يتصل أيضاً بـ Google Drive. نسخة Drive على كمبيوتر المحل تبقى كما هي — هذه لا تستبدلها.","Download a backup every day and keep the file safe. The backup includes orders, settings and the audit log.":"نزّل نسخة احتياطية كل يوم واحفظ الملف بأمان. النسخة تشمل الطلبات والإعدادات وسجل التدقيق.","Shop restore runs only on the shop computer screen after Admin confirmation there. Reports and order history are never deleted by a restore.":"استعادة المحل تتم فقط على شاشة كمبيوتر المحل بعد تأكيد المدير هناك. التقارير وسجل الطلبات لا تُحذف أبداً بالاستعادة.","VAT 15% شاملة • Simplified Tax Invoice • 80mm":"ضريبة 15٪ شاملة • فاتورة ضريبية مبسطة • 80مم","Water":"ماء","Lemon":"ليمون","Nana":"نعناع","More Today":"المزيد اليوم","Cup Plastic":"أكواب بلاستيك","Cup Small":"كوب صغير","Cup Big":"كوب كبير","Save Daily":"حفظ اليومي","Download PDF":"تنزيل PDF","Calculate, Save Daily, view daily / monthly, Copy, WhatsApp or PDF.":"احسب، احفظ اليومي، اعرض اليومي / الشهري، انسخ، واتساب أو PDF.","No saved reports for this month":"لا تقارير محفوظة لهذا الشهر","Final Cash":"النقد النهائي","Final cash:":"النقد النهائي:","Live Sales Analysis":"تحليل المبيعات المباشر","LIVE · updates with every sale":"مباشر · يتحدث مع كل عملية بيع","Invoices today":"فواتير اليوم","Items sold today":"أصناف بيعت اليوم","Sales target":"هدف المبيعات","Transactions target":"هدف العمليات","Transactions":"العمليات","Set Target":"تحديد الهدف","Save Target":"حفظ الهدف","TARGET":"الهدف","Your Insights":"رؤيتك","Today Sales":"مبيعات اليوم","Daily: this month, day 1 to today · scroll back for earlier days · tap a bar to see its amount.":"يومي: هذا الشهر، من اليوم 1 إلى اليوم · مرر للخلف للأيام السابقة · اضغط عموداً لرؤية مبلغه.","Active Days:":"الأيام النشطة:","No entries":"لا إدخالات","No stock items configured":"لا أصناف مخزون مُعدة","Quantities received during the selected month":"الكميات المستلمة خلال الشهر المختار","Invalid stock report month":"شهر تقرير مخزون غير صالح","DAY":"اليوم","MONTHLY STOCK REPORT":"تقرير المخزون الشهري","Admin • نقطة بيع متنقلة":"المدير • نقطة بيع متنقلة","Catalog: bundled sample until first sync":"الكتالوج: عينة مدمجة حتى أول مزامنة","الكتالوج: bundled sample until first sync":"الكتالوج: عينة مدمجة حتى أول مزامنة","Catalog: from shop computer":"الكتالوج: من كمبيوتر المحل","الكتالوج: from shop computer":"الكتالوج: من كمبيوتر المحل"},
    function () { return ui.getLang(); });
  window.__cngLangEngine.applyAll();

  window.CNG_ADMIN = { open: open, back: back, refreshLang: refreshLang, toast: toast, geoLogout: ooGeoLogout };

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

/* Gift claim redeem + history (2026-12-17): one-time code ledger
   memberGiftClaims / memberGiftCodes. Rules allow unused->used
   exactly once, so a second Mark Collected is denied server-side. */
(function () {
  'use strict';
  function ar() { return document.documentElement.lang === 'ar'; }
  function t(en, a) { return ar() ? a : en; }
  function esc(x) { return String(x == null ? '' : x).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function transport() {
    var L = window.CNG_LIVE || window.CNG_MOBILE_LISTENER;
    return (L && L.transport && L.transport._get && L.transport._db) ? L.transport : null;
  }
  function ensure() {
    var L = window.CNG_LIVE;
    if (L && L.ensureStaffSession) return L.ensureStaffSession().catch(function () { return false; });
    return Promise.resolve(true);
  }
  function normCode(v) {
    var s = String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (/^[0-9]{6}$/.test(s)) s = 'CNG' + s;
    if (/^CNG[0-9]{6}$/.test(s)) return 'CNG-' + s.slice(3);
    return '';
  }
  function fmtDate(ms) {
    if (!ms) return '';
    try { return new Date(ms).toLocaleString(ar() ? 'ar-SA' : 'en-GB',
      { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }); }
    catch (e) { return ''; }
  }
  function statusLabel(st) {
    if (st === 'unused') return t('Valid gift', 'هدية صالحة');
    if (st === 'used') return t('Already used', 'تم استخدامها');
    if (st === 'cancelled') return t('Cancelled', 'ملغاة');
    return st || '';
  }
  function giftName(c) { return ar() ? (c.giftAr || c.giftEn || '') : (c.giftEn || c.giftAr || ''); }

  function inject() {
    var cashierHost = document.getElementById('giftRedeemHost');
    var anchor = document.getElementById('dcGiftOn') || document.getElementById('dc42_giftOn');
    var existingBox = document.getElementById('giftRedeemBox');
    if (existingBox) {
      if (cashierHost && existingBox.parentNode !== cashierHost &&
          !anchor) cashierHost.appendChild(existingBox);
      return;
    }
    if (!anchor && !cashierHost) return;
    var host = (!anchor && cashierHost) ? cashierHost
      : (anchor.closest ? (anchor.closest('#dcBody') || anchor.closest('.dc42page') || anchor.parentNode)
      : anchor.parentNode);
    if (!host) return;
    var box = document.createElement('div');
    box.id = 'giftRedeemBox';
    box.setAttribute('data-no-i18n', '');
    box.style.cssText = 'margin-top:22px;padding:16px;border:1.5px solid #ecd9ae;border-radius:16px;background:#fffdf7';
    box.innerHTML =
      '<h2 style="margin:0 0 4px;font-size:16px;color:#5d1220">🎁 ' +
        esc(t('Redeem Gift', 'استبدال الهدية')) + '</h2>' +
      '<p style="margin:0 0 12px;font-size:12.5px;color:#7a6a6e;font-weight:600">' +
        esc(t('Customer shows the code from their Account. One code works only once.',
              'يعرض العميل الرمز من حسابه. الرمز يعمل مرة واحدة فقط.')) + '</p>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
      '<input id="giftCodeInput" type="text" inputmode="text" autocomplete="off" ' +
        'placeholder="CNG-000000" dir="ltr" style="flex:1;min-width:160px;padding:12px;' +
        'border:1.5px solid #e7d8dc;border-radius:12px;font-size:16px;font-weight:900;' +
        'letter-spacing:.08em;text-transform:uppercase;font-family:inherit">' +
      '<button type="button" id="giftCheckBtn" style="padding:12px 20px;border:0;' +
        'border-radius:12px;background:linear-gradient(135deg,#8c1730,#5d1220);color:#fff;' +
        'font-size:14.5px;font-weight:900;font-family:inherit;cursor:pointer">' +
        esc(t('Check', 'تحقق')) + '</button></div>' +
      '<div id="giftCheckResult" style="margin-top:12px"></div>' +
      '<h2 style="margin:20px 0 4px;font-size:16px;color:#5d1220">' +
        esc(t('Gift History', 'سجل الهدايا')) + '</h2>' +
      '<div id="giftHistoryCounts" style="font-size:13.5px;font-weight:800;color:#3a1a22"></div>' +
      '<div id="giftHistoryList" style="margin-top:8px"></div>' +
      '<button type="button" id="giftHistoryRefresh" style="margin-top:10px;padding:10px 18px;' +
        'border:1.5px solid #8c1730;border-radius:12px;background:#fff;color:#8c1730;' +
        'font-size:13.5px;font-weight:900;font-family:inherit;cursor:pointer">' +
        esc(t('Refresh', 'تحديث')) + '</button>';
    host.appendChild(box);

    var resultEl = box.querySelector('#giftCheckResult');
    var currentKey = null, currentClaim = null;

    function showResult(html) { resultEl.innerHTML = html; }
    function errHtml(m) {
      return '<div style="padding:12px;border-radius:12px;background:#fdecec;' +
        'border:1.5px solid #f0b4b4;color:#8c2b2b;font-weight:800;font-size:14px">' +
        esc(m) + '</div>';
    }
    function renderClaim(key, c) {
      currentKey = key; currentClaim = c;
      var valid = c.status === 'unused';
      var html = '<div style="padding:14px;border-radius:14px;border:1.5px solid ' +
        (valid ? '#9fd8b4;background:#eafaf0' : '#f0b4b4;background:#fdecec') + '">' +
        '<div style="font-size:17px;font-weight:950;color:' + (valid ? '#0a7a55' : '#8c2b2b') + '">' +
        (valid ? '✅ ' : '⛔ ') + esc(statusLabel(c.status)) + '</div>' +
        '<div style="margin-top:6px;font-size:14.5px;font-weight:800;color:#3a1a22">' +
        esc(c.customerName || t('Customer', 'عميل')) +
        (c.customerPhone ? ' · <span dir="ltr">' + esc(c.customerPhone) + '</span>' : '') + '</div>' +
        '<div style="font-size:14px;color:#5f4a50;font-weight:700">🎁 ' + esc(giftName(c)) +
        ' · <span dir="ltr">' + esc(c.code || '') + '</span></div>' +
        (c.status === 'used' && c.collectedAt
          ? '<div style="font-size:12.5px;color:#7a6a6e;font-weight:700">' +
            esc(t('Collected', 'تم الاستلام')) + ': ' + esc(fmtDate(c.collectedAt)) + '</div>' : '') +
        (valid
          ? '<button type="button" id="giftCollectBtn" style="margin-top:12px;width:100%;' +
            'padding:14px;border:0;border-radius:13px;background:linear-gradient(145deg,#25d366,#128c4b);' +
            'color:#fff;font-size:15.5px;font-weight:950;font-family:inherit;cursor:pointer">' +
            esc(t('Mark Collected', 'تأكيد الاستلام')) + '</button>' : '') +
        '</div>';
      showResult(html);
      var btn = box.querySelector('#giftCollectBtn');
      if (btn) btn.onclick = function () {
        btn.disabled = true;
        btn.textContent = t('Saving…', 'جارٍ الحفظ…');
        ensure().then(function () {
          var tr = transport(); if (!tr) throw new Error('no-transport');
          return tr._db('PATCH', 'memberGiftClaims/' + currentKey, {
            status: 'used', collectedAt: Date.now(), collectedBy: 'POS Admin' });
        }).then(function (r) {
          if (!r || !r.ok) throw new Error('denied');
          currentClaim.status = 'used'; currentClaim.collectedAt = Date.now();
          renderClaim(currentKey, currentClaim);
          loadHistory();
        }).catch(function () {
          /* Rules deny a second use — re-read and show the truth. */
          var tr = transport();
          if (!tr) { showResult(errHtml(t('Could not save — check internet.', 'تعذر الحفظ — تحقق من الإنترنت.'))); return; }
          tr._get('memberGiftClaims/' + currentKey).then(function (fresh) {
            if (fresh) renderClaim(currentKey, fresh);
            else showResult(errHtml(t('Could not save — check internet.', 'تعذر الحفظ — تحقق من الإنترنت.')));
            loadHistory();
          }).catch(function () {
            showResult(errHtml(t('Could not save — check internet.', 'تعذر الحفظ — تحقق من الإنترنت.')));
          });
        });
      };
    }
    function check() {
      var code = normCode(box.querySelector('#giftCodeInput').value);
      if (!code) {
        showResult(errHtml(t('Type the full code, like CNG-482913.', 'اكتب الرمز كاملاً مثل CNG-482913.')));
        return;
      }
      showResult('<p style="font-weight:800;color:#7a6a6e">' + esc(t('Checking…', 'جارٍ التحقق…')) + '</p>');
      ensure().then(function () {
        var tr = transport(); if (!tr) throw new Error('no-transport');
        return tr._get('memberGiftCodes/' + code).then(function (key) {
          if (!key) { showResult(errHtml(t('Code not found.', 'الرمز غير موجود.'))); return null; }
          return tr._get('memberGiftClaims/' + key).then(function (c) {
            if (!c) { showResult(errHtml(t('Code not found.', 'الرمز غير موجود.'))); return; }
            renderClaim(String(key), c);
          });
        });
      }).catch(function () {
        showResult(errHtml(t('Could not check — check internet and try again.',
          'تعذر التحقق — تحقق من الإنترنت وحاول مجدداً.')));
      });
    }
    box.querySelector('#giftCheckBtn').onclick = check;
    box.querySelector('#giftCodeInput').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') check();
    });

    function loadHistory() {
      var countsEl = box.querySelector('#giftHistoryCounts');
      var listEl = box.querySelector('#giftHistoryList');
      if (!countsEl || !listEl) return;
      countsEl.textContent = t('Loading…', 'جارٍ التحميل…');
      ensure().then(function () {
        var tr = transport(); if (!tr) throw new Error('no-transport');
        return tr._get('memberGiftClaims');
      }).then(function (all) {
        var rows = [];
        if (all && typeof all === 'object')
          Object.keys(all).forEach(function (k) {
            if (all[k] && typeof all[k] === 'object') { all[k]._key = k; rows.push(all[k]); }
          });
        rows.sort(function (a, b) { return (b.claimedAt || 0) - (a.claimedAt || 0); });
        var unused = rows.filter(function (r) { return r.status === 'unused'; }).length;
        var used = rows.filter(function (r) { return r.status === 'used'; }).length;
        var cancelled = rows.filter(function (r) { return r.status === 'cancelled'; }).length;
        countsEl.textContent =
          t('Total', 'المجموع') + ': ' + rows.length + ' · ' +
          t('Waiting', 'بانتظار الاستلام') + ': ' + unused + ' · ' +
          t('Collected', 'تم استلامها') + ': ' + used +
          (cancelled ? ' · ' + t('Cancelled', 'ملغاة') + ': ' + cancelled : '');
        if (!rows.length) {
          listEl.innerHTML = '<p style="color:#7a6a6e;font-weight:700;font-size:13px">' +
            esc(t('No gifts claimed yet.', 'لا توجد هدايا بعد.')) + '</p>';
          return;
        }
        listEl.innerHTML = rows.slice(0, 20).map(function (r) {
          var col = r.status === 'unused' ? '#0a7a55' : (r.status === 'used' ? '#8a7378' : '#8c2b2b');
          return '<div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;' +
            'padding:10px 12px;margin-bottom:7px;border:1.5px solid #e7d8dc;border-radius:12px;background:#fff">' +
            '<div style="flex:1;min-width:170px"><b style="display:block;font-size:13.5px;color:#3a1a22">' +
            esc(r.customerName || t('Customer', 'عميل')) + ' · 🎁 ' + esc(giftName(r)) + '</b>' +
            '<small style="color:#7a6a6e;font-weight:700"><span dir="ltr">' + esc(r.code || '') +
            '</span> · ' + esc(fmtDate(r.claimedAt)) + '</small></div>' +
            '<span style="font-weight:950;font-size:12.5px;color:' + col + '">' +
            esc(statusLabel(r.status)) + '</span>' +
            (r.status === 'unused'
              ? '<button type="button" data-gift-cancel="' + esc(r._key) + '" style="padding:8px 14px;' +
                'border:1.5px solid #8c1730;border-radius:10px;background:#fff;color:#8c1730;' +
                'font-size:12.5px;font-weight:900;font-family:inherit;cursor:pointer">' +
                esc(t('Cancel', 'إلغاء')) + '</button>' : '') +
            '</div>';
        }).join('');
        listEl.querySelectorAll('[data-gift-cancel]').forEach(function (b) {
          b.onclick = function () {
            if (!window.confirm(t('Cancel this unused gift code?', 'إلغاء رمز الهدية غير المستخدم؟'))) return;
            b.disabled = true;
            ensure().then(function () {
              var tr = transport(); if (!tr) throw new Error('no-transport');
              return tr._db('PATCH', 'memberGiftClaims/' + b.getAttribute('data-gift-cancel'), {
                status: 'cancelled', collectedAt: Date.now(), collectedBy: 'POS Admin' });
            }).then(function (r) {
              if (!r || !r.ok) throw new Error('denied');
              loadHistory();
            }).catch(function () { b.disabled = false; loadHistory(); });
          };
        });
      }).catch(function () {
        countsEl.textContent = t('History could not load — check internet.',
          'تعذر تحميل السجل — تحقق من الإنترنت.');
        listEl.innerHTML = '';
      });
    }
    box.querySelector('#giftHistoryRefresh').onclick = loadHistory;
    loadHistory();
  }
  setInterval(inject, 800);
  inject();
})();

/* Auto membership restore (2026-12-28): Admin Member & Gift only.
   Syncs /memberAuto index grouped by phone number only.
   Customer saving same mobile auto-returns badge/gift/history.
   No request, no approve. Needs Rules 35 published. */
(function () {
  'use strict';
  function ar() { return document.documentElement.lang === 'ar'; }
  function t(en, a) { return ar() ? a : en; }
  function esc(x) { return String(x == null ? '' : x).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function transport() {
    var L = window.CNG_LIVE || window.CNG_MOBILE_LISTENER;
    return (L && L.transport && L.transport._get && L.transport._db) ? L.transport : null;
  }
  function ensure() {
    var L = window.CNG_LIVE || window.CNG_MOBILE_LISTENER;
    if (L && L.ensureStaffSession) return L.ensureStaffSession().catch(function () { return false; });
    return Promise.resolve(true);
  }
  /* Saudi mobile -> 05xxxxxxxx, else ''. Handles +966 / 966 / 00966,
     bare 5xxxxxxxx, spaces, and Arabic-Indic digits. */
  function normPhone(v) {
    var s = String(v == null ? '' : v)
      .replace(/[٠-٩]/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'.indexOf(d); })
      .replace(/[۰-۹]/g, function (d) { return '۰۱۲۳۴۵۶۷۸۹'.indexOf(d); })
      .replace(/[^0-9]/g, '');
    if (s.indexOf('00966') === 0) s = '0' + s.slice(5);
    else if (s.indexOf('966') === 0 && s.length === 12) s = '0' + s.slice(3);
    else if (s.length === 9 && s.charAt(0) === '5') s = '0' + s;
    return /^05[0-9]{8}$/.test(s) ? s : '';
  }
  function normName(v){return String(v==null?'':v).normalize('NFKD').replace(/[\u0300-\u036f\u064b-\u0652\u0640]/g,'').replace(/[أإآ]/g,'ا').replace(/ى/g,'ي').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim().replace(/\s+/g,' ');}
  function autoKey(name,phone){var ph=normPhone(phone);return ph?ph+'_phone':'';}
  var DONE = { delivered: 1, collected: 1, completed: 1, received: 1 };
  function isDone(o) {
    return !!(o && DONE[String(o.status || '').toLowerCase()]);
  }
  function thresholds(ml) {
    ml = ml || {};
    var silver = Math.max(1, parseInt(ml.silver, 10) || 5);
    var gold = Math.max(silver + 1, parseInt(ml.gold, 10) || 15);
    var premium = Math.max(gold + 1, parseInt(ml.premium, 10) || 30);
    return { silver: silver, gold: gold, premium: premium };
  }
  function levelName(n, th) {
    if (n >= th.premium) return t('Premium', 'مميز');
    if (n >= th.gold) return t('Gold', 'ذهبي');
    if (n >= th.silver) return t('Silver', 'فضي');
    return t('Normal', 'عادي');
  }
  /* Same gift-cycle math as the customer app: one gift at each badge,
     then one every `target` orders after Premium. */
  function giftEarned(n, th, target) {
    target = Math.max(1, parseInt(target, 10) || 10);
    var e = (n >= th.silver ? 1 : 0) + (n >= th.gold ? 1 : 0) +
      (n >= th.premium ? 1 : 0);
    if (n > th.premium) e += Math.floor((n - th.premium) / target);
    return e;
  }
  function objValues(o) {
    if (!o || typeof o !== 'object') return [];
    return Object.keys(o).map(function (k) { return o[k]; });
  }
  function sanitizeItems(items) {
    return objValues(items).filter(function (it) {
      return it && typeof it === 'object';
    }).slice(0, 50).map(function (it) {
      return {
        name: String(it.name || it.nameEn || it.nameAr || '').slice(0, 100),
        qty: Math.max(0, Math.min(1000, parseFloat(it.qty) || 0)),
        price: Math.max(0, Math.min(100000, parseFloat(it.price) || 0))
      };
    });
  }
  function sanitizeOrder(key, o) {
    return {
      id: (typeof o.id === 'number' || typeof o.id === 'string')
        ? o.id : String(key),
      timestamp: Math.max(0, parseFloat(o.timestamp) || 0),
      total: Math.max(0, Math.min(1000000, parseFloat(o.total) || 0)),
      status: String(o.status || '').slice(0, 30),
      items: sanitizeItems(o.items),
      customerName: String(o.customerName || '').slice(0, 100),
      customerPhone: String(o.customerPhone || '').slice(0, 20),
      fulfillment: String(o.fulfillment || '').slice(0, 30)
    };
  }
  /* Merge live + history orders, one row per node key. When the same
     order sits in both, a completed copy wins over a stale one. */
  function mergeOrders(live, history) {
    var byKey = {};
    [history, live].forEach(function (src) {
      if (!src || typeof src !== 'object') return;
      Object.keys(src).forEach(function (k) {
        var o = src[k];
        if (!o || typeof o !== 'object') return;
        var prev = byKey[k];
        if (!prev || (isDone(o) && !isDone(prev)) ||
            (isDone(o) === isDone(prev) &&
             (parseFloat(o.timestamp) || 0) >= (parseFloat(prev.timestamp) || 0)))
          byKey[k] = o;
      });
    });
    return Object.keys(byKey).map(function (k) {
      var o = byKey[k]; o._key = k; return o;
    });
  }
  function computeAutoIndex(data){
    var orders=mergeOrders(data.orders,data.history),links=data.links||{},claims=data.claims||{},groups={};
    orders.forEach(function(o){if(!o.ownerUid)return;var ph=normPhone(o.customerPhone),key=autoKey(o.customerName,ph);if(!key)return;
      var g=groups[key+'|'+o.ownerUid]||(groups[key+'|'+o.ownerUid]={key:key,uid:o.ownerUid,phone:ph,orders:[],completed:0,last:0});
      g.orders.push(o);if(isDone(o))g.completed++;g.last=Math.max(g.last,parseFloat(o.timestamp)||0);});

    /* Fallback seeds: even if Customers list / old order phone was
       overwritten or stripped, gift claims + prior links carry
       phone+ownerUid, so phone-only restore still finds them. */
    Object.keys(claims).forEach(function(c){var cl=claims[c];if(!cl||!cl.ownerUid)return;var ph=normPhone(cl.customerPhone),key=autoKey('',ph);if(!key)return;
      var g=groups[key+'|'+cl.ownerUid]||(groups[key+'|'+cl.ownerUid]={key:key,uid:cl.ownerUid,phone:ph,orders:[],completed:0,last:0});
      /* cl.target is the after-Premium gift interval (default 10),
         NOT completed orders: seeding from it inflated a Silver
         (5) member to 10. Completed comes from orders/links only. */
      g.last=Math.max(g.last,parseFloat(cl.claimedAt)||0);});
    Object.keys(links).forEach(function(u){var li=links[u];if(!li||!li.linkedUid)return;var ph=normPhone(li.phone),key=autoKey('',ph);if(!key)return;
      var g=groups[key+'|'+li.linkedUid]||(groups[key+'|'+li.linkedUid]={key:key,uid:li.linkedUid,phone:ph,orders:[],completed:0,last:0});
      g.completed=Math.max(g.completed,parseInt(li.completedBase,10)||0);
      if(Array.isArray(li.history)&&!g.orders.length)g.orders=li.history.slice();});
    var out={};
    Object.keys(groups).forEach(function(k){var g=groups[k],link=links[g.uid]||{};
      g.total=g.completed+Math.max(0,parseInt(link.completedBase,10)||0);
      if(g.total<=0)return;
      g.claimed=Object.keys(claims).filter(function(c){return claims[c]&&claims[c].ownerUid===g.uid;}).length+Math.max(0,parseInt(link.claimedCycles,10)||0);
      var prev=out[g.key];
      if(!prev||g.total>prev.completedBase||(g.total===prev.completedBase&&g.last>prev._last)){
        out[g.key]={linkedUid:g.uid,completedBase:g.total,claimedCycles:g.claimed,phone:g.phone,updatedAt:Date.now(),
          history:g.orders.slice().sort(function(a,b){return (parseFloat(b.timestamp)||0)-(parseFloat(a.timestamp)||0);}).slice(0,20).map(function(o){return sanitizeOrder(o._key,o);}),_last:g.last};}
    });
    Object.keys(out).forEach(function(k){delete out[k]._last;});
    return out;
  }

  /* Never regress: once a per-phone record exists, a later sync that
     can no longer see the phone on old orders (24h strip) must not
     lower completedBase/claimed or drop history. Union by order id. */
  function mergeExisting(idx, existing){
    if(!existing||typeof existing!=='object')return idx;
    Object.keys(existing).forEach(function(k){
      var e=existing[k];if(!e||typeof e!=='object'||!e.linkedUid)return;
      var ph=normPhone(e.phone);if(!ph||k!==ph+'_phone')return;
      var cur=idx[k];
      if(!cur){idx[k]={linkedUid:e.linkedUid,completedBase:Math.max(0,parseInt(e.completedBase,10)||0),
        claimedCycles:Math.max(0,parseInt(e.claimedCycles,10)||0),phone:ph,
        updatedAt:Math.max(0,parseInt(e.updatedAt,10)||0),
        history:Array.isArray(e.history)?e.history.slice(0,20):[]};return;}
      if(String(cur.linkedUid)===String(e.linkedUid)){
        cur.completedBase=Math.max(cur.completedBase,parseInt(e.completedBase,10)||0);
        cur.claimedCycles=Math.max(cur.claimedCycles,parseInt(e.claimedCycles,10)||0);
        var seen={},merged=[];
        (cur.history||[]).concat(Array.isArray(e.history)?e.history:[]).forEach(function(h){
          if(!h)return;var id=String(h.id!=null?h.id:h.timestamp);
          if(seen[id])return;seen[id]=1;merged.push(h);});
        merged.sort(function(a,b){return (parseFloat(b.timestamp)||0)-(parseFloat(a.timestamp)||0);});
        cur.history=merged.slice(0,20);
      }else if((parseInt(e.completedBase,10)||0)>cur.completedBase){
        idx[k]={linkedUid:e.linkedUid,completedBase:parseInt(e.completedBase,10)||0,
          claimedCycles:Math.max(0,parseInt(e.claimedCycles,10)||0),phone:ph,
          updatedAt:Date.now(),history:Array.isArray(e.history)?e.history.slice(0,20):[]};
      }
    });
    return idx;
  }
  window.__memberRestoreTest = { normPhone: normPhone, normName: normName, autoKey: autoKey, computeAutoIndex: computeAutoIndex, mergeExisting: mergeExisting };

  function inject() {
    if (document.getElementById('memberRestoreBox')) return;
    /* Admin Member & Gift page only: the gift anchor must sit inside
       the Delivery Control body. The cashier Redeem Gift page has no
       such anchor, so this box can never land there. */
    var anchor = document.getElementById('dcGiftOn') ||
      document.getElementById('dc42_giftOn');
    if (!anchor || !anchor.closest) return;
    var host = anchor.closest('#dcBody') || anchor.closest('.dc42page');
    if (!host) return;
    if (document.body.classList.contains('role-employee')) return;
    var box = document.createElement('div');
    box.id = 'memberRestoreBox';
    box.setAttribute('data-no-i18n', '');
    box.style.cssText = 'margin-top:22px;padding:16px;border:1.5px solid #ecd9ae;' +
      'border-radius:16px;background:#fffdf7';
    box.innerHTML =
      '<h2 style="margin:0 0 4px;font-size:16px;color:#5d1220">↩ ' +
        esc(t('Auto Membership Restore', 'استعادة العضوية تلقائياً')) + '</h2>' +
      '<p style="margin:0 0 12px;font-size:12.5px;color:#7a6a6e;font-weight:600">' +
        esc(t('Same mobile number returns badge, gift and history automatically. This syncs the member list.',
              'نفس رقم الجوال يعيد المستوى والهدية والسجل تلقائياً.')) + '</p>' +
      '<div id="memberRestoreList"></div>' +
      '<button type="button" id="memberRestoreRefresh" style="margin-top:10px;padding:10px 18px;' +
        'border:1.5px solid #8c1730;border-radius:12px;background:#fff;color:#8c1730;' +
        'font-size:13.5px;font-weight:900;font-family:inherit;cursor:pointer">' +
        esc(t('Sync now', 'مزامنة الآن')) + '</button>';
    host.appendChild(box);
    var listEl = box.querySelector('#memberRestoreList');

    function load() {
      listEl.innerHTML = '<p style="font-weight:800;color:#7a6a6e">' + esc(t('Syncing…', 'جارٍ المزامنة…')) + '</p>';
      ensure().then(function () {
        var tr = transport(); if (!tr) throw new Error('no-transport');
        return Promise.all([tr._get('customerOrders'),tr._get('customerOrderHistory'),tr._get('memberLinks'),tr._get('memberGiftClaims'),tr._get('memberAuto')])
        .then(function(r){
          var idx=mergeExisting(computeAutoIndex({orders:r[0],history:r[1],links:r[2],claims:r[3]}),r[4]);
          var n=Object.keys(idx).length;
          if(!n)return 0;
          return tr._db('PATCH','memberAuto',idx).then(function(res){if(!res||!res.ok)throw new Error('denied');return n;});
        });
      }).then(function(n){
        listEl.innerHTML='<p style="color:#0a7a55;font-weight:900;font-size:13.5px">✓ '+esc(t('Auto restore ready','الاستعادة التلقائية جاهزة'))+' · '+n+' '+esc(t('members','عضو'))+'</p>';
      }).catch(function(){
        listEl.innerHTML='<p style="color:#8c2b2b;font-weight:800;font-size:13.5px">'+esc(t('Could not sync — check internet and try again.','تعذرت المزامنة — تحقق من الإنترنت وحاول مجدداً.'))+'</p>';
      });
    }
    box.querySelector('#memberRestoreRefresh').onclick = load;
    load();
  }
  
  /* Background auto-sync: every login / coming online, no need to open
     Member & Gift. Throttled, silent, never blocks selling. */
  var _bgSyncAt=0,_bgSyncBusy=false,_bgSyncQueued=false;
  function backgroundSync(force){
    if(_bgSyncBusy){if(force)_bgSyncQueued=true;return;}
    var now=Date.now();if(!force&&now-_bgSyncAt<60000)return;
    var tr=transport();if(!tr)return;
    _bgSyncBusy=true;_bgSyncAt=now;
    ensure().then(function(){
      var t2=transport();if(!t2)throw new Error('no-transport');
      return Promise.all([t2._get('customerOrders'),t2._get('customerOrderHistory'),t2._get('memberLinks'),t2._get('memberGiftClaims'),t2._get('memberAuto')])
      .then(function(r){
        var idx=mergeExisting(computeAutoIndex({orders:r[0],history:r[1],links:r[2],claims:r[3]}),r[4]);
        if(!Object.keys(idx).length)return;
        return t2._db('PATCH','memberAuto',idx);
      });
    }).catch(function(){
      /* Completion sync must not be lost to one network blip. */
      if(force)setTimeout(function(){backgroundSync(true);},8000);
    }).then(function(){_bgSyncBusy=false;
      if(_bgSyncQueued){_bgSyncQueued=false;backgroundSync(true);}});
  }
  window.__memberAutoSync=backgroundSync;
  /* Called the moment an order completes (pickup Collected on
     computer, Delivered on driver mobile) so the per-phone record
     is saved at completion, before any phone-strip, even if no
     Admin ever opens the app afterwards. */
  window.__memberAutoSyncNow=function(){backgroundSync(true);};
  setTimeout(function(){backgroundSync(true);},3000);
  setTimeout(function(){backgroundSync(true);},15000);
  try{window.addEventListener('online',function(){backgroundSync(true);});}catch(e){}
  try{document.addEventListener('visibilitychange',function(){if(!document.hidden)backgroundSync(false);});}catch(e){}
  setInterval(function(){backgroundSync(false);},300000);
  /* Date auto-roll (Mohammed 2027-01-02): date/month boxes still
     showing their automatic value (today / this month) move to the
     new date by themselves after midnight, even left open. A date
     changed by hand to an old day stays until changed back.
     Online Report box handled by syncDefault. */
  (function () {
    if (window.__cngDateRoll) return; window.__cngDateRoll = 1;
    function pad(n) { return (n < 10 ? '0' : '') + n; }
    /* Riyadh +3, same as defaults, even if phone TZ differs. */
    function today() {
      return new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10);
    }
    function autoVal(el) {
      return el.type === 'month' ? today().slice(0, 7) : today();
    }
    function scan() {
      document.querySelectorAll('input[type="date"],input[type="month"]')
        .forEach(function (el) {
          if (el.id === 'ooReportInput') return;
          var av = autoVal(el);
          if (el.dataset.cngAuto == null) {
            if (el.value === av) el.dataset.cngAuto = av;
            return;
          }
          if (el.value !== el.dataset.cngAuto) {
            if (el.value === av) el.dataset.cngAuto = av;
            else delete el.dataset.cngAuto;
            return;
          }
          if (av !== el.dataset.cngAuto &&
              document.activeElement !== el) {
            el.value = av; el.dataset.cngAuto = av;
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
          }
        });
    }
    document.addEventListener('change', function (e) {
      var el = e.target;
      if (!el || (el.type !== 'date' && el.type !== 'month')) return;
      if (el.id === 'ooReportInput') return;
      if (el.value === autoVal(el)) el.dataset.cngAuto = el.value;
      else delete el.dataset.cngAuto;
    }, true);
    setInterval(scan, 20000); scan();
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) scan();
    });
  })();
  setInterval(inject, 1500);
  inject();
})();

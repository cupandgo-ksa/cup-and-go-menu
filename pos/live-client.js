/* Cup and Go Mobile POS — live layer over the approved final UI.
 *
 * Responsibilities (mobile/www only; shared interfaces used as-is):
 *  - Persistent storage: pairing, session (name/role only, never a PIN),
 *    PIN verifier, catalog cache, order outbox, command outbox, local
 *    order history (localStorage in the APK WebView survives app close
 *    and in-place updates with the same signing key).
 *  - PIN login: same computer PINs/roles. Verified against the synced
 *    catalog pinVerifiers (salted SHA-256 hashes, salt+':'+pin — the
 *    format computer-pos mobile-listener publishes). Admin PIN = full
 *    Admin sectors, employee PIN = employee sectors, Welcome Back shows
 *    that person's own name (inline UI). Before first catalog sync there
 *    are no verifiers: in mock transport the build is a test build and
 *    any 4 digits enter as the sample employee (Admin sectors are then
 *    reachable only after a real catalog sync / pairing — never by a
 *    hard-coded PIN). With transport='firebase' and no verifiers, login
 *    is refused until pairing + first sync.
 *  - Orders: created via MobileClient.createAndQueue (persistent outbox,
 *    idempotency key), flushed through the transport, status polled from
 *    the shop computer. The phone never invents printed/invoice state.
 *  - Catalog sync: computer categories/products/prices/settings replace
 *    the bundled sample when a newer catalog arrives.
 *  - Admin commands: queued via MobileClient.queueAdminCommand (Admin
 *    role enforced there; destructive PIN+online guard in admin-ui.js),
 *    flushed + status refreshed. Employee reprint is a staff command
 *    (receipt.reprint only); all other commands stay Admin-only.
 *  - In-app update: drawer > Update (admin-ui page) checks the manifest;
 *    Android bridge downloads + opens the installer (same package + same
 *    signing key = update in place, data kept).
 *
 * Firebase wiring: see adapter.js for the exact integration points.
 */
(function () {
  'use strict';
  /* Storage failures surface (audit bug 27): save() returns
     true/false and remembers the last failure so the UI can say
     'not saved on this phone' instead of a false Saved/Paired.
     Selling never stops on a storage failure. */
  var lastStorageError = '';
  /* Pairing vault (v1.0.194, মালিক iPhone browser): pairing lived
     ONLY in localStorage, so one evicted/cleared localStorage (iOS
     browser tab / Google in-app browser) asked for the pairing code
     again after close/reopen. The same connection records now also
     live in IndexedDB (same origin, same exposure as the PWA
     localStorage they mirror — never a cookie, which would send
     credentials to the server, never the URL). On startup any
     record missing from localStorage is restored from the vault
     and pairing self-heals to the PIN screen. APK is untouched:
     native secure store already persists there. Cross-browser
     transfer (Safari <-> Chrome/Google) is impossible by browser
     design; this makes pairing stick inside the SAME browser. */
  var VAULT_KEYS = ['cng_mobile_pairing', 'cng_mobile_pairing_mirror',
    'cng_mobile_device_id', 'cng_mobile_device_id_mirror',
    'cng_mobile_bundle', 'cng_mobile_bundle_mirror',
    'cng_mobile_device_account', 'cng_mobile_device_account_mirror',
    'cng_shop_id'];
  function vaultEnabled() {
    try {
      return !(window.CupGoApp && CupGoApp.secureSave) &&
        typeof indexedDB !== 'undefined' &&
        (location.protocol === 'https:' || location.protocol === 'http:');
    } catch (e) { return false; }
  }
  function vaultDb() {
    return new Promise(function (resolve, reject) {
      var rq;
      try { rq = indexedDB.open('cng_pos_vault', 1); }
      catch (e) { reject(e); return; }
      rq.onupgradeneeded = function () {
        try { rq.result.createObjectStore('kv'); } catch (e) {}
      };
      rq.onsuccess = function () { resolve(rq.result); };
      rq.onerror = function () { reject(rq.error); };
      rq.onblocked = function () { reject(new Error('vault-blocked')); };
    });
  }
  function vaultPutAll(entries) {
    if (!vaultEnabled()) return Promise.resolve(false);
    return vaultDb().then(function (db) {
      return new Promise(function (resolve) {
        var done = function (ok) { try { db.close(); } catch (e) {} resolve(ok); };
        try {
          var tx = db.transaction('kv', 'readwrite');
          var st = tx.objectStore('kv');
          Object.keys(entries).forEach(function (k) {
            if (entries[k] != null) st.put(entries[k], k);
          });
          tx.oncomplete = function () { done(true); };
          tx.onerror = function () { done(false); };
          tx.onabort = function () { done(false); };
        } catch (e) { done(false); }
      });
    }).catch(function () { return false; });
  }
  function vaultGetAll() {
    if (!vaultEnabled()) return Promise.resolve({});
    return vaultDb().then(function (db) {
      return new Promise(function (resolve) {
        var out = {};
        try {
          var tx = db.transaction('kv', 'readonly');
          var st = tx.objectStore('kv');
          var keysReq = st.getAllKeys();
          var valsReq = st.getAll();
          tx.oncomplete = function () {
            try {
              (keysReq.result || []).forEach(function (k, i) {
                out[k] = (valsReq.result || [])[i];
              });
            } catch (e) {}
            try { db.close(); } catch (e) {}
            resolve(out);
          };
          tx.onerror = function () { try { db.close(); } catch (e) {} resolve({}); };
          tx.onabort = function () { try { db.close(); } catch (e) {} resolve({}); };
        } catch (e) { try { db.close(); } catch (e2) {} resolve({}); }
      });
    }).catch(function () { return {}; });
  }
  function vaultSnapshot() {
    var entries = {};
    VAULT_KEYS.forEach(function (k) {
      try {
        var v = localStorage.getItem(k);
        if (v != null) entries[k] = v;
      } catch (e) {}
    });
    return entries;
  }
  var vaultWriteTimer = null;
  function vaultSaveSoon() {
    if (!vaultEnabled()) return;
    if (vaultWriteTimer) clearTimeout(vaultWriteTimer);
    vaultWriteTimer = setTimeout(function () {
      vaultWriteTimer = null;
      vaultPutAll(vaultSnapshot());
    }, 50);
  }
  /* Pairing success waits for the vault write (capped, so a hung
     IndexedDB can never hang pairing): close immediately after
     pairing and the connection is already in both stores. */
  function vaultSaveVerified() {
    return Promise.race([
      vaultPutAll(vaultSnapshot()),
      new Promise(function (resolve) {
        setTimeout(function () { resolve(false); }, 2500);
      })
    ]);
  }
  var storage = {
    load: function (k, d) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    save: function (k, v) {
      try {
        localStorage.setItem(k, JSON.stringify(v));
        lastStorageError = '';
        if (VAULT_KEYS.indexOf(k) > -1) vaultSaveSoon();
        return true;
      } catch (e) {
        lastStorageError = String((e && e.name) || e || 'storage-full');
        return false;
      }
    },
    remove: function (k) { try { localStorage.removeItem(k); } catch (e) {} }
  };
  function storageError() { return lastStorageError; }
  var cfg = window.CNG_CONFIG || {};
  /* One language at a time (2026-12-16) for user-visible errors. */
  function lt(en, ar) {
    /* Guarded (re-audit N7): harness/no-DOM contexts may lack
       document.documentElement or a working CNG_UI.getLang. */
    try {
      var lang = (window.CNG_UI && window.CNG_UI.getLang)
        ? window.CNG_UI.getLang()
        : (typeof document !== 'undefined' && document.documentElement
            ? document.documentElement.lang : '');
      return lang === 'ar' ? ar : en;
    } catch (e) { return en; }
  }
  var adapter = window.CNG_ADAPTER || null;
  /* Secure store: Android Keystore-backed bridge in the APK
     (CupGoApp.secureSave/secureLoad); localStorage fallback in a browser.
     Bundle staff credentials + Firebase refresh token live only here. */
  /* Mirror keys (v1.0.193): bundle + device account also live under
     a second key in the SAME store (native secure store in the APK,
     same-origin localStorage in the PWA — no wider exposure), so one
     evicted/lost key cannot unpair the phone. Load falls back to the
     mirror and restores the primary; save writes both. */
  var SECURE_MIRROR = {
    cng_mobile_bundle: 'cng_mobile_bundle_mirror',
    cng_mobile_device_account: 'cng_mobile_device_account_mirror'
  };
  function secureRawLoad(k) {
    try {
      if (window.CupGoApp && CupGoApp.secureLoad) {
        var v = CupGoApp.secureLoad(k);
        return v ? JSON.parse(v) : null;
      }
    } catch (e) {}
    return storage.load(k, null);
  }
  function secureRawSave(k, v) {
    try {
      if (window.CupGoApp && CupGoApp.secureSave) {
        CupGoApp.secureSave(k, JSON.stringify(v));
        return true;
      }
    } catch (e) { lastStorageError = String((e && e.name) || e); }
    /* Browser/PWA fallback is plain localStorage (no Keystore in a
       browser — audit bug 27, uncertain severity): pairing + PIN
       still gate the UI, and the APK keeps the secure bridge. */
    return storage.save(k, v);
  }
  var secureStore = {
    load: function (k) {
      var v = secureRawLoad(k);
      if (v == null && SECURE_MIRROR[k]) {
        var m = secureRawLoad(SECURE_MIRROR[k]);
        if (m != null) { try { secureRawSave(k, m); } catch (e) {} return m; }
      }
      return v;
    },
    save: function (k, v) {
      var ok = secureRawSave(k, v);
      if (ok !== false && SECURE_MIRROR[k]) {
        try { secureRawSave(SECURE_MIRROR[k], v); } catch (e) {}
      }
      return ok;
    }
  };
  var transport;
  if (adapter && adapter.createTransport) transport = adapter.createTransport(cfg);
  else if (cfg.transport === 'firebase') {
    /* APK: route Firebase HTTPS through the native bridge — WebView
       fetch() from file:// throws on some phones even with WiFi on
       ("phone offline" pairing failure). Browser keeps normal fetch. */
    var nativeFetch = (window.CNGNativeHttp && CNGNativeHttp.isAvailable())
      ? CNGNativeHttp.createFetch(window.CupGoApp) : null;
    transport = new window.CNGPosTransport.FirebaseTransport(Object.assign(
      { shopId: cfg.shopId || 'cup-and-go', side: 'phone', secureStore: secureStore,
        /* Paired to a new shop? cng_shop_id (written at pairing)
           namespaces every path; old pairing = Shop 1 legacy. */
        namespaceShopId: (function () {
          try { return localStorage.getItem('cng_shop_id') || undefined; }
          catch (e) { return undefined; }
        })() },
      cfg.firebase || {},
      nativeFetch ? { fetchFn: nativeFetch } : {}));
  } else transport = new window.CNGPosTransport.MockTransport();
  var client = new window.CNGMobileClient.MobileClient({ storage: storage, transport: transport });
  /* Self-heal pairing (v1.0.193, iPhone): pairing record lost but
     bundle + device account survived -> rebuild it and go straight
     to the PIN screen. Also restore a lost shop namespace key.
     Fresh phone (no bundle/account) stays on the pair screen. */
  function healPairing() {
    try {
      if (client.isPaired()) {
        var rec = client.pairing();
        var savedShop = null;
        try { savedShop = localStorage.getItem('cng_shop_id'); } catch (e) {}
        if (!savedShop && rec && rec.shopId) applyShopNamespace(rec.shopId);
        return true;
      }
      var b = secureStore.load('cng_mobile_bundle');
      var a = secureStore.load('cng_mobile_device_account');
      if (client.healPairing && client.healPairing(b, a)) {
        applyShopNamespace((b && b.shopId) || cfg.shopId);
        return true;
      }
    } catch (e) {}
    return client.isPaired();
  }
  healPairing();
  /* Vault restore (v1.0.194): localStorage lost but IndexedDB
     survived -> put every missing record back, restore the SAME
     deviceId (the constructor may have minted a fresh one over the
     empty localStorage), heal pairing and go to the PIN screen.
     Already-paired browsers seed the vault on first v194 open. */
  function vaultRestore() {
    return vaultGetAll().then(function (entries) {
      var restored = false;
      try {
        var lsPairing = localStorage.getItem('cng_mobile_pairing') ||
          localStorage.getItem('cng_mobile_pairing_mirror');
        var vaultPairing = entries.cng_mobile_pairing ||
          entries.cng_mobile_pairing_mirror;
        VAULT_KEYS.forEach(function (k) {
          if (entries[k] == null) return;
          var cur = null;
          try { cur = localStorage.getItem(k); } catch (e) {}
          var forceDeviceId = !lsPairing && vaultPairing &&
            (k === 'cng_mobile_device_id' ||
             k === 'cng_mobile_device_id_mirror');
          if (cur == null || forceDeviceId) {
            try { localStorage.setItem(k, entries[k]); restored = true; }
            catch (e) {}
          }
        });
        if (!lsPairing && vaultPairing && entries.cng_mobile_device_id) {
          try {
            var vid = JSON.parse(entries.cng_mobile_device_id);
            if (vid) client.deviceId = vid;
          } catch (e) {}
        }
      } catch (e) {}
      return restored;
    }).catch(function () { return false; });
  }
  vaultRestore().then(function (restored) {
    if (restored) {
      healPairing();
      applyComputerUid();
      try {
        var pairEl = document.getElementById('pairScreen');
        if (client.isPaired() && pairEl &&
            pairEl.classList.contains('on') &&
            window.CNG_UI && window.CNG_UI.showLogin) {
          window.CNG_UI.showLogin();
        }
      } catch (e) {}
    }
    if (client.isPaired()) vaultSaveSoon();
  });
  /* Close/background re-save (v1.0.194): mirror pairs healed and
     the vault snapshot refreshed as the page goes away, so an
     immediate close after pairing/login loses nothing. */
  function resaveConnection() {
    try {
      [['cng_mobile_pairing', 'cng_mobile_pairing_mirror'],
       ['cng_mobile_device_id', 'cng_mobile_device_id_mirror'],
       ['cng_mobile_bundle', 'cng_mobile_bundle_mirror'],
       ['cng_mobile_device_account', 'cng_mobile_device_account_mirror']
      ].forEach(function (pair) {
        var a = localStorage.getItem(pair[0]);
        var b = localStorage.getItem(pair[1]);
        if (a && !b) localStorage.setItem(pair[1], a);
        if (b && !a) localStorage.setItem(pair[0], b);
      });
    } catch (e) {}
    vaultSaveSoon();
  }
  try {
    window.addEventListener('pagehide', resaveConnection);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) resaveConnection();
    });
  } catch (e) {}
  var Q = window.CNGMobileQueue;

  function sha256Hex(text) {
    if (window.crypto && crypto.subtle && crypto.subtle.digest) {
      return crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)).then(function (buf) {
        return Array.prototype.map.call(new Uint8Array(buf), function (b) {
          return b.toString(16).padStart(2, '0');
        }).join('');
      });
    }
    return Promise.reject(new Error('crypto.subtle unavailable'));
  }

  /* ---------- session / PIN login ---------- */
  function sectorsFor(name, role) {
    /* All cashiers: employee sectors incl. Stock (add/view list;
       PDF/share Admin-only in admin-ui). */
    if (role === undefined) { role = name; name = ''; }
    return Q.sectorsForUser(name, role);
  }
  /* PIN verifiers live in the encrypted pairing bundle (never in the
     published catalog); legacy/mock catalogs may still carry them. */
  function bundle() { return secureStore.load('cng_mobile_bundle'); }
  /* The computer heartbeat lives at posComputerStatus/{computerUid}
     and the phone learns that uid ONLY from the pairing bundle.
     It was never copied into the transport, so every status read
     threw 'computerUid config required' and the header showed
     'Shop computer offline' forever while the computer was online
     and printing (live 2026-12-14). Apply it from the saved bundle
     at startup and after every bundle refresh / pairing. */
  function applyComputerUid() {
    var b = bundle();
    if (b && b.computerUid && transport) transport.computerUid = b.computerUid;
    return !!(transport && transport.computerUid);
  }
  applyComputerUid();
  function verifiers() {
    var b = bundle();
    if (b && b.pinVerifiers) return b.pinVerifiers;
    var cat = client.cachedCatalog();
    return (cat && cat.pinVerifiers) || [];
  }
  /* Cloud Driver ON/OFF override (mobile Admin, Mohammed
     2026-12-17 night): publicSettings/driverControl {flags,
     updatedAt} is written by mobile Admin (and by the computer
     toggle), so it works even while the shop computer is offline.
     It wins over the bundle/catalog copies, which the computer
     re-syncs from it when it returns. Cached on the phone so a
     restart keeps the last known state. */
  var cloudDriverControl = storage.load('cng_driver_control_v1', null);
  function setCloudDriverControl(v) {
    if (!v || typeof v !== 'object' || !v.flags ||
        typeof v.flags !== 'object' || Array.isArray(v.flags))
      return false;
    cloudDriverControl = { flags: v.flags,
      updatedAt: Number(v.updatedAt) || 0 };
    storage.save('cng_driver_control_v1', cloudDriverControl);
    return true;
  }
  function refreshDriverControl() {
    if (!transport || !transport._get) return Promise.resolve(false);
    /* Privacy move (2026-12-19): driverControl is moving from the
       world-readable /publicSettings to staff-only /privateSettings.
       Read both and keep the newest by updatedAt, so routing works
       before, during and after the move. */
    return Promise.all([
      transport._get('privateSettings/driverControl')
        .catch(function () { return null; }),
      transport._get('publicSettings/driverControl')
        .catch(function () { return null; })
    ]).then(function (r) {
      var best = null;
      r.forEach(function (v) {
        if (v && typeof v === 'object' && v.flags &&
            typeof v.flags === 'object' &&
            (!best || (Number(v.updatedAt) || 0) >=
              (Number(best.updatedAt) || 0))) best = v;
      });
      return best ? setCloudDriverControl(best) : false;
    }).catch(function () { return false; });
  }
  /* Per-cashier Driver ON/OFF (Admin > Users on computer, Mohammed
     2026-12-16): ON = driver popups come to this cashier, OFF = none.
     Source order: cloud driverControl FIRST, then bundle verifier
     driver flag, then catalog settings.driverFlags. The bundle is the freshest source — the
     computer republishes it the moment the toggle is tapped and the
     phone re-fetches it every minute while a cashier is logged in.
     The catalog used to win, but the cached catalog can be hours old
     (it only synced at login), so after Mohammed swapped Jewel ON /
     Ashiq OFF the STALE catalog flags kept answering: Ashiq (OFF)
     still got the popup and Jewel (ON) got none (live 2026-12-17
     18:36). Name matching is trim + case-insensitive on both sources
     so a name typed with different case/spacing still matches.
     Default ON — only explicit OFF stops popups. */
  function driverEnabled(name, role) {
    if (role && role !== 'employee') return false;
    var want = String(name == null ? '' : name).trim().toLowerCase();
    var cloud = cloudDriverControl && cloudDriverControl.flags;
    if (cloud) {
      var ck = Object.keys(cloud);
      for (var ci = 0; ci < ck.length; ci++) {
        if (ck[ci].trim().toLowerCase() === want)
          return cloud[ck[ci]] !== false;
      }
    }
    var v = verifiers().find(function (x) {
      return x && x.role === 'employee' &&
        String(x.name == null ? '' : x.name).trim().toLowerCase() === want;
    });
    if (v && v.driver !== undefined) return v.driver !== false;
    var cat = client.cachedCatalog();
    var flags = cat && cat.settings && cat.settings.driverFlags;
    if (flags) {
      var keys = Object.keys(flags);
      for (var i = 0; i < keys.length; i++) {
        if (keys[i].trim().toLowerCase() === want)
          return flags[keys[i]] !== false;
      }
    }
    return true;
  }
  /* Re-fetch the encrypted bundle (computer republishes it when PINs/
     names change or on restart). Without this the phone kept the
     pairing-day verifiers forever, so a changed/omitted Admin PIN
     never synced. Failure is NEVER silent: exact reason kept in
     lastBundleError and shown on the PIN pad / status page. */
  var lastBundleError = '';
  var lastLoginError = '';
  var bundleRefreshWork = null;
  var bundleRefreshAt = 0, bundleRefreshOkAt = 0;
  /* Auth rate-limit (TOO_MANY_ATTEMPTS, live 2026-12-16): plain
     wait message, never the raw Firebase code, and ONE scheduled
     auto-recovery when the backoff expires — no retry loops from
     header (3s) / presence (5s) / restore hammering sign-in. */
  var authRecoveryTimer = null;
  function isAuthWait(e) {
    return !!(e && (e.code === 'auth-rate-limited' ||
      /TOO_MANY_ATTEMPTS/i.test(String(e.message || e))));
  }
  function authWaitText(e) {
    var mins = Math.max(1, Math.ceil(((e && e.retryAfterMs) || 60000) / 60000));
    return lt('Please wait ' + mins + (mins === 1 ? ' minute' : ' minutes') +
      ', then tap Retry. It will also recover by itself.',
      'يرجى الانتظار ' + mins + ' دقيقة ثم اضغط إعادة المحاولة. وسيعود وحده أيضاً.');
  }
  function scheduleAuthRecovery(e) {
    if (!isAuthWait(e) || authRecoveryTimer) return;
    var wait = Math.min(Math.max((e && e.retryAfterMs) || 60000, 5000),
      15 * 60000) + 1000;
    authRecoveryTimer = setTimeout(function () {
      authRecoveryTimer = null;
      bundleRefreshAt = 0; staffSessionFailAt = 0; headerSessionTriedAt = 0;
      refreshBundle().then(function () { refreshHeaderStatus(); });
      restoreHistory({ force: true });
      refreshHeaderStatus();
      if (authRecoveryExtra) { try { authRecoveryExtra(); } catch (e) {} }
    }, wait);
  }
  var authRecoveryExtra = null;
  /* Paired DEVICE account session (separate from staff account):
     after data-clear/re-pair the staff account can be rate-locked
     (TOO_MANY_ATTEMPTS) with no cached token on the phone, which
     silently killed BOTH presence write and computer-status read
     — computer said Mobile offline, phone said Shop computer
     offline, both online + paired (live 2026-12-16 01:47).
     The device account is not locked; Rules 19 lets it write its
     own presence and read computer status, so status stays true
     while staff sign-in waits out the lock. Cached/refresh-token
     sign-in: no password POST loop. */
  var deviceSessionWork = null;
  function deviceSession() {
    if (cfg.transport !== 'firebase' || !transport.signIn ||
        !client.isPaired())
      return Promise.reject(new Error('device-session-not-ready'));
    if (deviceSessionWork) return deviceSessionWork;
    var acct = secureStore.load('cng_mobile_device_account') || {};
    if (!acct.email || !acct.password)
      return Promise.reject(new Error('device-account-incomplete'));
    var work = transport.signIn(acct.email, acct.password)
      .then(function (r) { deviceSessionWork = null; return r; },
        function (e) { deviceSessionWork = null; throw e; });
    deviceSessionWork = work;
    return work;
  }
  /* Driver popup session (live 2026-12-16 02:04: order reached
     computer, driver phone got NO popup): customerOrders read was
     staff-only, so while staff sign-in is rate-locked the phone
     could not read/stream orders at all and the popup+voice never
     fired. Rules 19 now lets the paired DEVICE account READ
     customerOrders (status writes stay staff-only), so driver
     alert fetch/stream falls back to the device session. */
  function ensureDriverSession() {
    return ensureStaffSession().catch(function () {
      return deviceSession();
    });
  }
  function refreshBundle() {
    if (cfg.transport !== 'firebase' || !transport.getBundle ||
        !transport.signIn || !client.isPaired()) {
      lastBundleError = lt('bundle sync not ready (paired=', 'مزامنة الحزمة غير جاهزة (مرتبط=') + client.isPaired() + ')';
      return Promise.resolve(false);
    }
    var acct = secureStore.load('cng_mobile_device_account') || {};
    if (!acct.email || !acct.password || !acct.privateKeyJwk) {
      lastBundleError = lt('device account incomplete on phone — pair again', 'حساب الجهاز غير مكتمل على الهاتف — اربط مجدداً');
      return Promise.resolve(false);
    }
    if (bundleRefreshWork) return bundleRefreshWork;
    /* Throttle: login + onLogin + online + startup all called
       this, each a device password sign-in alternating with the
       staff session — the loop that tripped Firebase's lock.
       Fresh bundle <30s old is reused; failures wait 60s. */
    if (bundle() && Date.now() - bundleRefreshOkAt < 30000)
      return Promise.resolve(true);
    if (Date.now() - bundleRefreshAt < 60000 && lastBundleError)
      return Promise.resolve(false);
    bundleRefreshAt = Date.now();
    var work = transport.signIn(acct.email, acct.password)
      .then(function () { return transport.getBundle(client.deviceId); })
      .then(function (enc) {
        if (!enc) throw new Error(lt('no bundle on server for this phone yet', 'لا توجد حزمة على الخادم لهذا الهاتف بعد'));
        return window.CNGPosAuth.decryptBundle(enc, acct.privateKeyJwk);
      })
      .then(function (data) {
        if (!data || !data.pinVerifiers || !data.pinVerifiers.length)
          throw new Error(lt('bundle has no PIN verifiers', 'الحزمة لا تحتوي أرقاماً سرية'));
        secureStore.save('cng_mobile_bundle', data);
        applyComputerUid();
        bundleRefreshOkAt = Date.now();
        lastBundleError = '';
        return true;
      })
      .catch(function (e) {
        scheduleAuthRecovery(e);
        lastBundleError = isAuthWait(e) ? authWaitText(e)
          : lt('bundle sync: ', 'مزامنة الحزمة: ') + String((e && e.message) || e);
        return false;
      })
      .then(function (r) { bundleRefreshWork = null;
        /* Bundle fetch signs in as the DEVICE account, replacing the
           staff token. Restore staff immediately when logged in, or
           the next order poll/submit runs as device -> Permission
           denied on posOrders (live 2026-12-17 00:08, 28.25). */
        if (client.session) ensureStaffSession().catch(function () {});
        return r; });
    bundleRefreshWork = work;
    return work;
  }
  /* Fast path: fresh bundle if it lands within 6s; saved bundle
     otherwise (offline login still works). If the PIN then fails, the
     caller waits for the in-flight refresh to settle and retries once
     before counting a lockout failure — a slow sync must not reject
     the correct Admin PIN. */
  function refreshBundleFast() {
    return Promise.race([refreshBundle(), new Promise(function (resolve) {
      setTimeout(function () { resolve(false); }, 6000);
    })]);
  }
  var lastStaffError = '';
  /* Rules require auth.uid === createdBy === staff registry uid and
     device staff[uid]. Session restore (name/role only) and a failed
     staff sign-in both break that silently, so re-establish identity +
     staff session from the bundle before submitting. Throws exact. */
  var staffSessionWork = null, staffSessionFailAt = 0, staffSessionFailError = null;
  function ensureStaffSession() {
    if (cfg.transport !== 'firebase') return Promise.resolve(true);
    if (staffSessionWork) return staffSessionWork;
    if (transport.session && transport.session.uid &&
        transport.session.expiresAt > Date.now())
      staffSessionFailError = null;
    if (staffSessionFailError && Date.now() - staffSessionFailAt < 8000)
      return Promise.reject(staffSessionFailError);
    var work = ensureStaffSessionNow().then(function (r) {
      staffSessionWork = null; staffSessionFailError = null;
      return r;
    }, function (e) {
      staffSessionWork = null;
      staffSessionFailAt = Date.now(); staffSessionFailError = e;
      scheduleAuthRecovery(e);
      throw e;
    });
    staffSessionWork = work;
    return work;
  }
  function ensureStaffSessionNow() {
    var sess = client.session;
    if (!sess) {
      var saved = savedSession();
      if (saved) sess = client.session =
        { role: saved.role, name: saved.name, sectors: sectorsFor(saved.name, saved.role) };
    }
    if (!sess) return Promise.reject(new Error(lt('Login required', 'يلزم تسجيل الدخول')));
    var b = bundle();
    var staff = b && (b.staff || []).find(function (x) {
      return (sess.uid && x.uid === sess.uid) ||
        (sess.staffId && x.staffId === sess.staffId) ||
        (x.name === sess.name && x.role === sess.role);
    });
    if (!staff || !staff.uid)
      return Promise.reject(new Error(
        lt('Staff account missing in bundle for ', 'حساب الموظف غير موجود في الحزمة لـ ') + sess.name +
        lt(' — open computer POS online, then Retry', ' — افتح نظام الكمبيوتر متصلاً ثم حاول مجدداً')));
    var verifier = (b.pinVerifiers || []).find(function (v) {
      return v.uid === staff.uid || v.staffId === staff.staffId;
    });
    sess.uid = staff.uid; sess.staffId = staff.staffId;
    if (transport.setIdentity) transport.setIdentity({
      uid: staff.uid, staffId: staff.staffId, deviceId: client.deviceId,
      role: sess.role,
      verifierVersion: (verifier && verifier.version) || sess.verifierVersion || 1 });
    if (transport.session && transport.session.uid === staff.uid &&
        transport.session.expiresAt > Date.now())
      return Promise.resolve(true);
    return transport.signIn(staff.email, staff.password).then(function (r) {
      var uid = (r && (r.uid || r.localId)) ||
        (transport.session && transport.session.uid);
      if (uid !== staff.uid)
        throw new Error(lt('Staff sign-in uid mismatch for ', 'عدم تطابق حساب الموظف لـ ') + sess.name);
      lastStaffError = '';
      return true;
    });
  }
  /* Truthful queued label for a staff-session failure: auth-wait
     (queued_auth, auto-retry) vs real offline. Never fake
     'No internet' while the header is green. */
  function queuedStatusFor(e) {
    if (client.classifyError) return client.classifyError(e) === 'offline'
      ? 'queued_offline' : 'queued_auth';
    return 'queued_auth';
  }
  function restoreSavedSession() {
    if (!client.session) {
      var saved = savedSession();
      if (saved) client.session = { role: saved.role, name: saved.name,
        sectors: sectorsFor(saved.name, saved.role),
        pinVerifiedAt: Date.now() };
    }
    return client.session;
  }
  /* Returns Promise<user|null>. user = {name, role, sectors, uid...}.
     On failure lastLoginError carries the exact reason (lockout,
     bundle sync error) for the PIN pad — never a bare "wrong PIN"
     when sync is the real cause. */
  var loginWork = null;
  function loginWithPin(pin) {
    /* Busy guard (audit bug 29): a double tap / held key must not
       race two logins (double welcome, double flush). */
    if (loginWork) return loginWork;
    lastLoginError = '';
    loginWork = loginWithPinInner(pin).then(function (u) {
      loginWork = null; return u;
    }, function (e) { loginWork = null; throw e; });
    return loginWork;
  }
  function loginWithPinInner(pin) {
    return refreshBundleFast().then(function () {
      return pinMatches(pin).then(function (hit) {
        if (hit) return loginWithPinNow(pin);
        if (!bundleRefreshWork) return loginWithPinNow(pin);
        /* PIN failed on saved bundle while a refresh is in flight:
           wait for it (bounded), then retry once with fresh verifiers. */
        return Promise.race([bundleRefreshWork, new Promise(function (r) {
          setTimeout(function () { r(false); }, 25000);
        })]).then(function () { return loginWithPinNow(pin); });
      });
    });
  }
  function pinMatches(pin) {
    var list = verifiers().filter(function (v) { return v.active !== false; });
    if (!list.length || !window.CNGPosAuth) return Promise.resolve(false);
    return window.CNGPosAuth.verifyPin(pin, list)
      .then(function (v) { return !!v; }).catch(function () { return false; });
  }
  function loginWithPinNow(pin) {
    var list = verifiers().filter(function (v) { return v.active !== false; });
    if (!list.length) {
      if (cfg.transport === 'firebase') {
        lastLoginError = lastBundleError || lt('no PIN data synced yet — pair / open computer POS online', 'لم تُزامن بيانات الرقم السري بعد — اربط / افتح نظام الكمبيوتر متصلاً');
        return Promise.resolve(null);
      }
      return Promise.resolve({ name: 'Ashiq', role: 'employee', sectors: sectorsFor('Ashiq', 'employee'), mock: true });
    }
    return client.loginWithPinAsync(pin, list).then(function (r) {
      if (!r.ok) {
        lastLoginError = r.locked
          ? lt('locked — wait ', 'مقفل — انتظر ') + Math.ceil((r.retryAfterMs || 0) / 1000) + lt('s', ' ثانية')
          : (lastBundleError || '');
        return null;
      }
      var done = function () {
        return { name: r.session.name, role: r.session.role, sectors: r.session.sectors,
          uid: r.session.uid, staffId: r.session.staffId,
          verifierVersion: r.session.verifierVersion, pinVerifiedAt: r.session.pinVerifiedAt };
      };
      return ensureStaffSession().then(done).catch(function (e) {
        lastStaffError = String((e && e.message) || e);
        return done();
      });
    }).catch(function (e) {
      lastLoginError = String((e && e.message) || e);
      return null;
    });
  }
  /* Re-check the Admin PIN (destructive-action guard): shared
     confirmAdminPin refreshes the 15-minute PIN freshness gate. In mock
     mode with no verifiers, any 4 digits pass the UI guard — the command
     still needs computer confirmation and is never finalized offline. */
  function verifyPin(pin) {
    var list = verifiers();
    if (!list.length) {
      return Promise.resolve(cfg.transport !== 'firebase' && /^\d{4}$/.test(String(pin)));
    }
    if (!client.session) {
      var s = savedSession();
      if (s) client.session = { role: s.role, name: s.name, sectors: sectorsFor(s.name, s.role) };
    }
    return client.confirmAdminPin(pin, list)
      .then(function (r) { return !!r.ok; })
      .catch(function () { return false; });
  }
  function onLogin(user) {
    client.session = { role: user.role, name: user.name, sectors: user.sectors.slice(),
      uid: user.uid, staffId: user.staffId, verifierVersion: user.verifierVersion,
      pinVerifiedAt: user.pinVerifiedAt || Date.now() };
    storage.save('cng_mobile_session', { name: user.name, role: user.role });
    syncCatalog();
    refreshDriverControl();
    flushAll();
    refreshBundle().then(function () { refreshHeaderStatus(); });
    restoreHistory({ force: true });
    refreshHeaderStatus();
  }
  function onLogout() {
    /* Stop + clear driver GPS sharing on this phone first. */
    try {
      if (window.CNG_ADMIN && CNG_ADMIN.geoLogout)
        CNG_ADMIN.geoLogout();
    } catch (e) {}
    client.logout();
    storage.remove('cng_mobile_session');
    try {
      if (window.CupGoApp && CupGoApp.stopBackgroundPresence)
        CupGoApp.stopBackgroundPresence();
    } catch (e) {}
  }
  function savedSession() { return storage.load('cng_mobile_session', null); }

  /* ---------- catalog sync -> sale grid ---------- */
  function applyCatalog(cat) {
    if (!cat || !window.CNG_UI) return;
    var ui = window.CNG_UI;
    if (Array.isArray(cat.products) && cat.products.length) {
      ui.products.length = 0;
      cat.products.forEach(function (p) { ui.products.push(p); });
    }
    if (Array.isArray(cat.categories)) {
      cat.categories.forEach(function (c) {
        if (c && c.name && c.img) ui.catImgs[c.name] = c.img;
      });
    }
    ui.refreshSale();
  }
  function syncCatalog() {
    var prev = client.cachedCatalog();
    return client.syncCatalog().then(function (r) {
      if (r && r.catalog) {
        if (r.catalog.settings)
          applyCutover(r.catalog.settings.cutoverAt);
        /* Settings-only change (driverFlags, autoPrint tick): the
           cached catalog already carries it for driverEnabled() —
           do NOT re-render the sale grid for it. The per-minute
           driver sync would otherwise rebuild products/cart under
           the cashier's fingers every minute. */
        var sameGrid = prev &&
          JSON.stringify(prev.products || []) ===
            JSON.stringify(r.catalog.products || []) &&
          JSON.stringify(prev.categories || []) ===
            JSON.stringify(r.catalog.categories || []);
        if (!sameGrid) applyCatalog(r.catalog);
      }
      return r;
    }).catch(function () { return { ok: false, reason: 'transport-error' }; });
  }
  function receiptSettings() {
    var cat = client.cachedCatalog();
    var fromComputer = (cat && cat.settings) || {};
    /* Phone-saved ZATCA/settings fields show on the receipt preview
       immediately, before the computer republishes the catalog. */
    var localAdmin = storage.load('cng_mobile_admin_local_v1', {}) || {};
    var merged = Object.assign({}, fromComputer, localAdmin.settings || {});
    return Object.keys(merged).length ? merged : undefined;
  }

  /* Manual delivery charge offer (Admin Delivery Control setting):
     publicSettings/offerDeliveryCharge (default 5),
     offerFreeThreshold (50), offerFreeDelivery (on). The three
     leaves are public-read, so the cashier sale screen can read
     them without Admin. Cached on the phone (last known wins over
     the defaults); a failed/absent read NEVER blocks selling —
     the getter always answers synchronously and the refresh
     always resolves. */
  var OFFER_DEFAULTS = { charge: 5, freeThreshold: 50, freeDelivery: true };
  function offerNum(v, fallback, max) {
    if (v === null || v === undefined || v === '') return fallback;
    var n = Number(v);
    return isFinite(n) && n >= 0 && n <= max ? Math.round(n * 100) / 100
      : fallback;
  }
  function normalizeOfferSettings(v, base) {
    var out = Object.assign({}, OFFER_DEFAULTS, base || {});
    if (!v || typeof v !== 'object') return out;
    out.charge = offerNum(
      v.charge !== undefined ? v.charge : v.offerDeliveryCharge,
      out.charge, 10000);
    out.freeThreshold = offerNum(
      v.freeThreshold !== undefined ? v.freeThreshold
        : v.offerFreeThreshold,
      out.freeThreshold, 100000);
    var free = v.freeDelivery !== undefined ? v.freeDelivery
      : v.offerFreeDelivery;
    if (free !== undefined && free !== null)
      out.freeDelivery = !(free === false || free === 'false' ||
        free === 0);
    return out;
  }
  var offerSettingsCache = normalizeOfferSettings(
    storage.load('cng_offer_settings_v1', null));
  function offerSettings() {
    return Object.assign({}, offerSettingsCache);
  }
  function refreshOfferSettings() {
    if (!transport || !transport._get)
      return Promise.resolve(offerSettings());
    return Promise.all([
      transport._get('publicSettings/offerDeliveryCharge')
        .catch(function () { return null; }),
      transport._get('publicSettings/offerFreeThreshold')
        .catch(function () { return null; }),
      transport._get('publicSettings/offerFreeDelivery')
        .catch(function () { return null; })
    ]).then(function (r) {
      /* Only leaves that actually answered override the cache;
         an unset leaf (null) keeps last known / default. */
      var patch = {};
      if (r[0] !== null && r[0] !== undefined)
        patch.offerDeliveryCharge = r[0];
      if (r[1] !== null && r[1] !== undefined)
        patch.offerFreeThreshold = r[1];
      if (r[2] !== null && r[2] !== undefined)
        patch.offerFreeDelivery = r[2];
      if (Object.keys(patch).length) {
        offerSettingsCache = normalizeOfferSettings(
          patch, offerSettingsCache);
        storage.save('cng_offer_settings_v1', offerSettingsCache);
      }
      return offerSettings();
    }).catch(function () { return offerSettings(); });
  }

  /* Auto-print tick: ONE setting synced from the shop computer
     (catalog settings win; phone-local save is only a fallback before
     first sync). Default ON. When OFF, received_by_shop is FINAL —
     sale saved in the shop, no inside print wanted — never Waiting,
     never Print failed. The noPrintFinal stamp on the history row
     keeps it final even if the tick is turned back ON later. */
  function autoPrintOff() {
    var cat = client.cachedCatalog();
    var cs = (cat && cat.settings) || {};
    if (cs.autoPrint !== undefined) return cs.autoPrint === false;
    var localAdmin = storage.load('cng_mobile_admin_local_v1', {}) || {};
    return !!localAdmin.settings && localAdmin.settings.autoPrint === false;
  }
  function isFinalStatus(status, order) {
    if (order && order.printStatusDismissed) return true;
    if (status === 'printed_inside' || status === 'rejected') return true;
    if (order && order.noPrintFinal) return true;
    /* Receipt animation: No Thanks + received = final saved-no-print.
       Print / still-choosing keeps polling until printed inside. */
    if (status === 'received_by_shop' && order &&
        order.printChoice === 'no') return true;
    return status === 'received_by_shop' && autoPrintOff();
  }
  function setPrintChoice(order, choice) {
    if (!order) return order;
    order.printChoice = choice;
    saveHistory(order);
    /* The choice must also ride the queued outbox copy: chosen
       while offline, it decides finality when the sale lands
       (No Thanks + received = saved, never printed/waiting). */
    if (client._saveOutbox) {
      var changed = false;
      var list = client.outbox().map(function (o) {
        if (o.idempotencyKey === order.idempotencyKey &&
            o.printChoice !== choice) {
          o.printChoice = choice; changed = true;
        }
        return o;
      });
      if (changed) client._saveOutbox(list);
    }
    if (choice === 'no' && order.status === 'received_by_shop')
      emitStatus(order, 'received_by_shop', order.invoice, '');
    return order;
  }

  /* ---------- orders ---------- */
  /* Cutover cutoff (2027-01-01): computer Start Fresh cleared test
     sales, but phone local history kept merging them back (old
     test #34466, wrong-number 33454). The computer now publishes
     settings.cutoverAt in the catalog; rows before it (except
     imported old history, source old-import, and still-pending
     orders with no invoice) are dropped here and never re-merged
     from the cloud. */
  function cutoverAt() {
    return Number(storage.load('cng_mobile_cutover_at_v1', 0)) || 0;
  }
  function beforeCutover(o, cutoff) {
    if (!cutoff || !o || o.source === 'old-import') return false;
    if (!o.invoice && !isFinalStatus(o.status, o)) return false;
    var ts = Number(o.ts) || Date.parse(String(o.date || '') +
      'T12:00:00') || 0;
    return ts > 0 && ts < cutoff;
  }
  function applyCutover(cutoff) {
    cutoff = Number(cutoff) || 0;
    if (!cutoff || cutoff <= cutoverAt()) return 0;
    storage.save('cng_mobile_cutover_at_v1', cutoff);
    var list = storage.load('cng_mobile_history', []);
    var kept = (Array.isArray(list) ? list : []).filter(function (o) {
      return !beforeCutover(o, cutoff);
    });
    if (kept.length !== list.length)
      storage.save('cng_mobile_history', kept);
    try {
      if (window.CNG_UI && window.CNG_UI.onHistoryRestored)
        window.CNG_UI.onHistoryRestored(
          { at: Date.now(), ok: true, added: 0, count: kept.length });
    } catch (e) {}
    return list.length - kept.length;
  }
  function history() {
    var list = storage.load('cng_mobile_history', []);
    var cutoff = cutoverAt();
    if (cutoff && Array.isArray(list)) {
      var kept = list.filter(function (o) {
        return !beforeCutover(o, cutoff);
      });
      if (kept.length !== list.length) {
        storage.save('cng_mobile_history', kept);
        return kept;
      }
    }
    return list;
  }
  function saveHistory(order) {
    var list = history().filter(function (o) { return o.idempotencyKey !== order.idempotencyKey; });
    list.unshift(JSON.parse(JSON.stringify(order)));
    storage.save('cng_mobile_history', list.slice(0, 300));
  }
  /* History restore (Mohammed 2026-12-16: cleared app data ->
     Receipts 'No data yet'). Phone history was localStorage-only,
     so clearing app data emptied it even though every sale was
     safe on the shop computer. The computer now backfills
     posReceipts; this merges them back into cng_mobile_history on
     login / reconnect / pairing / Receipts+Reports open. Dedupe
     by invoice + idempotencyKey; local print status / print
     choice / dismissed stamp always win over the server row
     (server rows carry no print state). Cap 300, pending local
     orders are never dropped by the cap. Failure is recorded in
     lastHistoryRestore and returned — never a silent empty list. */
  function mergeRestoredHistory(localList, rows, cap, cutoff) {
    cap = cap || 300;
    var byInvoice = {}, byKey = {}, out = [];
    (Array.isArray(localList) ? localList : []).forEach(function (o) {
      if (!o || typeof o !== 'object') return;
      if (beforeCutover(o, cutoff)) return;
      out.push(o);
      if (o.invoice != null) byInvoice[o.invoice] = o;
      if (o.idempotencyKey) byKey[o.idempotencyKey] = o;
    });
    var added = 0;
    (Array.isArray(rows) ? rows : []).forEach(function (row) {
      if (!row || typeof row !== 'object') return;
      if (beforeCutover(row, cutoff)) return;
      var invoice = Number(row.invoice);
      if (!isFinite(invoice) || invoice < 1) return;
      if (!isFinite(Number(row.total))) return;
      var local = byInvoice[invoice] ||
        (row.idempotencyKey && byKey[row.idempotencyKey]) || null;
      if (local) {
        var keep = {};
        ['status', 'printChoice', 'noPrintFinal',
         'printStatusDismissed', 'idempotencyKey', 'error']
          .forEach(function (k) {
            if (local[k] !== undefined) keep[k] = local[k];
          });
        Object.assign(local, row, keep, { invoice: invoice });
      } else {
        var fresh = Object.assign({ restored: true }, row,
          { invoice: invoice });
        out.push(fresh);
        byInvoice[invoice] = fresh;
        if (fresh.idempotencyKey) byKey[fresh.idempotencyKey] = fresh;
        added++;
      }
    });
    out.sort(function (a, b) {
      return ((b.ts || 0) - (a.ts || 0)) ||
        ((b.invoice || 0) - (a.invoice || 0));
    });
    if (out.length > cap) {
      var pending = out.filter(function (o) {
        return !o.invoice && !isFinalStatus(o.status, o); });
      var rest = out.filter(function (o) {
        return o.invoice || isFinalStatus(o.status, o); });
      out = pending.concat(rest.slice(0, Math.max(0, cap - pending.length)))
        .sort(function (a, b) {
          return ((b.ts || 0) - (a.ts || 0)) ||
            ((b.invoice || 0) - (a.invoice || 0));
        });
    }
    return { list: out, added: added };
  }
  var lastHistoryRestore = { at: 0, ok: false, added: 0,
    count: 0, error: '' };
  var historyRestoreWork = null;
  var historyRestoreAt = 0;
  function restoreHistory(opts) {
    opts = opts || {};
    if (historyRestoreWork) return historyRestoreWork;
    if (!opts.force && Date.now() - historyRestoreAt < 45000 &&
        lastHistoryRestore.ok)
      return Promise.resolve(lastHistoryRestore);
    var fetchRows = function () {
      if (transport && transport.listReceipts)
        return transport.listReceipts(300);
      if (adapter && adapter.getReceipts)
        return adapter.getReceipts({});
      return Promise.reject(new Error(
        lt('receipt sync not available on this phone',
           'مزامنة الإيصالات غير متاحة على هذا الهاتف')));
    };
    var work = ensureStaffSession().catch(function (e) {
      /* No staff session yet (just paired, before PIN login):
         still try the read — live rules deny it truthfully and
         the error is shown; login then restores for real. With a
         saved login, a staff-session failure is the real error. */
      if (client.session || savedSession()) throw e;
      return false;
    }).then(function () {
      return syncCatalog().catch(function () { return null; });
    }).then(fetchRows).then(function (rows) {
      var merged = mergeRestoredHistory(history(), rows, 300,
        cutoverAt());
      storage.save('cng_mobile_history', merged.list);
      historyRestoreAt = Date.now();
      lastHistoryRestore = { at: historyRestoreAt, ok: true,
        added: merged.added, count: merged.list.length, error: '' };
      try {
        if (window.CNG_UI && window.CNG_UI.onHistoryRestored)
          window.CNG_UI.onHistoryRestored(lastHistoryRestore);
      } catch (e) {}
      return lastHistoryRestore;
    }).catch(function (e) {
      historyRestoreAt = Date.now();
      lastHistoryRestore = { at: historyRestoreAt, ok: false,
        added: 0, count: history().length,
        error: String((e && e.message) || e) };
      return lastHistoryRestore;
    }).then(function (r) { historyRestoreWork = null; return r; });
    historyRestoreWork = work;
    return work;
  }

  function submitOrder(input) {
    if (!client.session) {
      var s = savedSession();
      if (s) client.session = { role: s.role, name: s.name, sectors: sectorsFor(s.name, s.role) };
    }
    /* Stamp the computer master VAT from the synced catalog (default
       15, same as computer when unset) so the order never drifts. */
    var catSettings = receiptSettings() || {};
    if (input.vatRate == null)
      input.vatRate = catSettings.vatRate != null ? Number(catSettings.vatRate) : 15;
    /* Hold-print: sale saves in the shop at once, prints inside
       only if staff tap Print on the receipt animation screen. */
    input.note = 'cng:hold-print';
    input.printChoice = 'pending';
    var order = client.createAndQueue(input);
    saveHistory(order);
    return order;
  }
  function emitStatus(order, status, invoice, error) {
    var list = history();
    var rec = list.find(function (o) { return o.idempotencyKey === order.idempotencyKey; });
    if (rec && rec.printChoice && !order.printChoice)
      order.printChoice = rec.printChoice;
    var noPrintFinal = status === 'received_by_shop' &&
      (autoPrintOff() || order.printChoice === 'no');
    if (rec) {
      rec.status = status;
      if (invoice) rec.invoice = invoice;
      rec.error = error || '';
      if (noPrintFinal) rec.noPrintFinal = true;
      if (status === 'printed_inside') delete rec.noPrintFinal;
      storage.save('cng_mobile_history', list);
    }
    order.status = status;
    if (invoice) order.invoice = invoice;
    order.error = error || '';
    if (noPrintFinal) order.noPrintFinal = true;
    if (status === 'printed_inside') delete order.noPrintFinal;
    if (client._saveOutbox) {
      if (isFinalStatus(status, order)) {
        client._saveOutbox(client.outbox().filter(function (o) {
          return o.idempotencyKey !== order.idempotencyKey;
        }));
      } else {
        /* Keep the outbox copy's status/invoice in step with
           history: a received hold-print order must be poll-only
           on the next flush, never resubmitted blocking the queue
           behind its duplicate write. */
        var changed = false;
        var list2 = client.outbox().map(function (o) {
          if (o.idempotencyKey === order.idempotencyKey &&
              (o.status !== status ||
               (invoice && o.invoice !== invoice))) {
            o.status = status;
            if (invoice) o.invoice = invoice;
            changed = true;
          }
          return o;
        });
        if (changed) client._saveOutbox(list2);
      }
    }
    if (window.CNG_UI && window.CNG_UI.getOrder()
        && window.CNG_UI.getOrder().idempotencyKey === order.idempotencyKey) {
      window.CNG_UI.liveStatus(status, invoice, error || '');
    }
  }
  var pollTimer = null;
  function pollOrder(order) {
    return client.orderStatus(order.idempotencyKey).then(function (r) {
      if (r && r.status && r.status !== 'unknown') emitStatus(order, r.status, r.invoice, r.error || r.errorCode || '');
      else if (r && r.status === 'unknown' &&
          !client.outbox().some(function (o) { return o.idempotencyKey === order.idempotencyKey; })) {
        /* Server ack gone + outbox copy gone = sale already finished
           in the shop (printed/received, ack swept). Auto-clear the
           stale Print-status entry; history/sale/report untouched. */
        dismissEntry(order);
      }
      return r;
    }).catch(function (e) {
      /* Never silent: a denied/failed status read shows its exact
         reason on the Print Status list instead of fake 'queued'. */
      if (!isFinalStatus(order.status, order))
        emitStatus(order, order.status || 'queued', order.invoice,
          String((e && e.message) || e));
      return null;
    });
  }
  /* Instant status push: stream THIS order's record; the moment
     the computer writes received/printed the phone shows it —
     no 4s poll wait (Mohammed 2026-12-15 23:09). Poll below
     stays as safety net at a fast cadence while pending. */
  var orderStreams = {};
  function watchOrder(order) {
    if (!order || cfg.transport !== 'firebase' || !transport.stream)
      return;
    var key = order.idempotencyKey;
    if (!key || orderStreams[key]) return;
    try {
      orderStreams[key] = transport.stream('posOrders/' + key, null,
        function (ev) {
          var d = ev && ev.data;
          /* Stream deletion (audit bug 43): a removed ack record
             must not linger as a live status — re-poll once so the
             truthful state (finished/unknown) replaces it. */
          if (d === null || d === undefined) { pollOrder(order); return; }
          if (typeof d !== 'object') return;
          if (ev.path && ev.path !== '/') { pollOrder(order); return; }
          if (d.status) emitStatus(order, d.status, d.invoice,
            d.errorCode || '');
          if (isFinalStatus(order.status, order)) {
            try { orderStreams[key](); } catch (e) {}
            delete orderStreams[key];
          }
        });
    } catch (e) {}
  }
  /* Refresh EVERY not-yet-printed order, not just the current one:
     resubmit duplicates (create-only, never a second sale), then read
     each status back and update history/outbox. Opening Print Status,
     login, reconnect and a 20s timer all run this, so an order that
     printed inside can never sit as 'queued' on the phone. */
  var refreshWork = null;
  function refreshStatuses() {
    if (refreshWork) return refreshWork;
    var staffReady = true, staffError = null;
    var work = ensureStaffSession().catch(function (e) {
      /* Staff session failed: do NOT submit under the device
         token (permission-denied mislabelled 'No internet').
         Keep everything queued as auth-wait; the 10s timer /
         auth recovery retries with zero taps. */
      staffReady = false; staffError = e;
      lastStaffError = String((e && e.message) || e); return false;
    }).then(function () {
      if (!staffReady) {
        queuedOrders().forEach(function (o) {
          if (o.status === 'received_by_shop' ||
              o.status === 'received_print_failed' ||
              o.status === 'claimed' || o.status === 'held_for_admin')
            emitStatus(o, o.status, o.invoice, lastStaffError);
          else emitStatus(o, queuedStatusFor(staffError), o.invoice,
            lastStaffError);
        });
        return [];
      }
      /* Sync merged history status into outbox copies first, so
         received orders flush poll-only. */
      try {
        var merged = {};
        queuedOrders().forEach(function (o) {
          merged[o.idempotencyKey] = o; });
        var changed2 = false;
        var synced = client.outbox().map(function (o) {
          var m = merged[o.idempotencyKey];
          if (m && (o.status !== m.status ||
              (m.invoice && o.invoice !== m.invoice))) {
            o.status = m.status;
            if (m.invoice) o.invoice = m.invoice;
            changed2 = true;
          }
          return o;
        });
        if (changed2 && client._saveOutbox) client._saveOutbox(synced);
      } catch (e) {}
      return client.flushOrders();
    })
    .then(function (results) {
      (results || []).forEach(function (r) {
        var o = queuedOrders().find(function (x) { return x.idempotencyKey === r.key; })
          || history().find(function (x) { return x.idempotencyKey === r.key; })
          || { idempotencyKey: r.key };
        emitStatus(o, r.status, r.invoice, r.error);
      });
      if (!staffReady) return [];
      var rest = queuedOrders();
      return Promise.all(rest.map(function (o) { return pollOrder(o); }));
    }).then(function () {
      /* Pending-print recovery (live 2026-12-15, 2 receipts stuck
         Received by shop / No internet): periodic refresh never
         flushed the reprint command outbox, and a resubmit duplicate
         heals the ack only — print never happened. Now: orders the
         shop received where Print was chosen get ONE reprint command
         queued (deduped against the outbox) and commands flush on
         every refresh, so connection returning prints once, same
         invoice, no duplicate sale. */
      try {
        var pendingCmds = client.commandOutbox ? client.commandOutbox() : [];
        queuedOrders().forEach(function (o) {
          if (o.printChoice !== 'print') return;
          if (o.status !== 'received_by_shop' &&
              o.status !== 'received_print_failed') return;
          var exists = pendingCmds.some(function (c) {
            return c.type === 'receipt.reprint' && c.payload &&
              c.payload.idempotencyKey === o.idempotencyKey;
          });
          if (!exists && restoreSavedSession()) {
            try { client.queueReprint(o.invoice, o.idempotencyKey); } catch (e) {}
          }
        });
      } catch (e) {}
      return flushCommands();
    }).then(function () { return queuedOrders(); })
    .catch(function () { return queuedOrders(); })
    .then(function (r) { refreshWork = null; return r; });
    refreshWork = work;
    /* Watchdog: a hung refresh must never be joined forever by
       the 20s timer / login / Print Status (live 20:37). After
       55s the slot frees and the next trigger retries for real
       (transport retry alone can take ~31s). */
    setTimeout(function () {
      if (refreshWork === work) refreshWork = null;
    }, 55000);
    return work;
  }
  function flushCurrent(order) {
    watchOrder(order);
    return ensureStaffSession().then(function () {
      return client.flushOrders(order.idempotencyKey);
    }).then(function (results) {
      var r = results.find(function (x) { return x.key === order.idempotencyKey; });
      if (r) emitStatus(order, r.status, r.invoice, r.error);
      /* Keep polling until the computer reports a final state. */
      var finalStates = ['printed_inside', 'rejected',
        'received_by_shop']; /* + auto-print off = final, see queuedOrders */
      if (pollTimer) clearInterval(pollTimer);
      var tries = 0;
      pollTimer = setInterval(function () {
        tries += 1;
        var pending = queuedOrders();
        if (!pending.length || tries > 240) {
          clearInterval(pollTimer); pollTimer = null;
          if (pending.length) refreshStatuses();
          return;
        }
        pending.forEach(function (o) { pollOrder(o); });
      }, 800);
      return results;
    }).catch(function (e) {
      emitStatus(order, queuedStatusFor(e), order.invoice,
        String((e && e.message) || e) || lastStaffError);
      return [];
    });
  }
  /* Queued / not-yet-printed orders for the drawer Print Status page
     (Admin + employee): outbox merged with local history. */
  function queuedOrders() {
    var byKey = {};
    history().forEach(function (o) { byKey[o.idempotencyKey] = o; });
    client.outbox().forEach(function (o) {
      var prev = byKey[o.idempotencyKey] || {};
      var merged = Object.assign({}, prev, o);
      /* A final status in EITHER store wins over a stale queued copy
         in the other — printed orders leave the list for good. */
      if (isFinalStatus(prev.status, prev) &&
          !isFinalStatus(o.status, o)) {
        merged.status = prev.status;
        if (prev.invoice) merged.invoice = prev.invoice;
        if (prev.noPrintFinal) merged.noPrintFinal = true;
      }
      /* History print choice wins over a stale 'pending' outbox
         copy even before the status is final. */
      if (prev.printChoice && prev.printChoice !== 'pending')
        merged.printChoice = prev.printChoice;
      byKey[o.idempotencyKey] = merged;
    });
    return Object.keys(byKey).map(function (k) { return byKey[k]; })
      .filter(function (o) {
        return !isFinalStatus(o.status, o);
      })
      .sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); });
  }
  /* Per-cashier Print Status isolation (Mohammed 2027-01-01
     23:55): a cashier sees / retries / clears ONLY their own
     stuck entries — Ashiq's entry must never sit in Jewel's
     list for Jewel to tap. Admin sees all (to clear stuck
     entries). Background sync (queuedOrders/refresh/flush)
     still processes EVERY cashier's orders, so isolation
     never stops a sale reaching the shop. Entries with no
     cashier stamp are Admin-only, never guessed to a cashier. */
  function printEntryOwner(order) {
    return String((order && (order.cashier || order.cashierName ||
      order.handledBy)) || '').trim().toLowerCase();
  }
  function canSeePrintEntry(order) {
    var sess = client.session || savedSession();
    if (!sess) return false;
    if (sess.role === 'admin') return true;
    var me = String(sess.name || '').trim().toLowerCase();
    return !!me && printEntryOwner(order) === me;
  }
  function visibleQueuedOrders() {
    return queuedOrders().filter(canSeePrintEntry);
  }
  function retryByKey(key) {
    var order = queuedOrders().find(function (o) { return o.idempotencyKey === key; })
      || history().find(function (o) { return o.idempotencyKey === key; });
    if (!order || !canSeePrintEntry(order)) return Promise.resolve([]);
    if (window.CNG_UI && window.CNG_UI.setCurrentOrder) window.CNG_UI.setCurrentOrder(order);
    return retry(order);
  }
  /* Safe Dismiss/Clear for a stuck Print-status entry (Mohammed
     2026-12-15 23:07): clears ONLY the phone tracking entry — the
     sale, invoice and report in the shop are never cancelled.
     First tap checks the shop: received/printed/invoice/server
     record/ack-gone clears at once. A sale never confirmed in the
     shop is kept safe and needs an explicit second (force) tap;
     even then history keeps the sale record on the phone. */
  function dismissEntry(order) {
    var list = history();
    var rec = list.find(function (o) { return o.idempotencyKey === order.idempotencyKey; });
    if (rec) { rec.printStatusDismissed = true; storage.save('cng_mobile_history', list); }
    order.printStatusDismissed = true;
    if (client._saveOutbox)
      client._saveOutbox(client.outbox().filter(function (o) {
        return o.idempotencyKey !== order.idempotencyKey;
      }));
    if (window.CNG_UI && window.CNG_UI.getOrder &&
        window.CNG_UI.getOrder() &&
        window.CNG_UI.getOrder().idempotencyKey === order.idempotencyKey &&
        window.CNG_UI.liveStatus)
      window.CNG_UI.liveStatus(order.status || 'received_by_shop', order.invoice, '');
  }
  function dismissByKey(key, force) {
    var order = queuedOrders().find(function (o) { return o.idempotencyKey === key; })
      || history().find(function (o) { return o.idempotencyKey === key; });
    if (!order) return Promise.resolve({ ok: true, cleared: true });
    if (!canSeePrintEntry(order))
      return Promise.resolve({ ok: false, reason: 'other-cashier' });
    var inOutbox = client.outbox().some(function (o) { return o.idempotencyKey === key; });
    var confirmed = !!order.invoice ||
      ['claimed','received_by_shop','held_for_admin','received_print_failed','printed_inside','rejected'].indexOf(order.status) > -1;
    /* Stuck-clear safety: confirmed-in-shop entries clear the
       phone tracking entry only — sale/invoice/report in the
       shop are never touched. A sale NEVER confirmed in the
       shop is never cleared away by a cashier (that would lose
       the money from reports); Retry sends it with the same
       key, no duplicate. Only Admin's explicit second tap
       (force) may clear an unconfirmed entry. */
    var sess = client.session || savedSession();
    var adminForce = !!force && !!sess && sess.role === 'admin';
    if (confirmed || !inOutbox || adminForce) {
      dismissEntry(order);
      return Promise.resolve({ ok: true, cleared: true });
    }
    return ensureStaffSession().catch(function () { return false; })
      .then(function () { return client.orderStatus(key); })
      .then(function (r) {
        if (r && r.status && r.status !== 'unknown' &&
            r.status !== 'queued_offline') {
          emitStatus(order, r.status, r.invoice, r.error || '');
          dismissEntry(order);
          return { ok: true, cleared: true };
        }
        return { ok: false, reason: 'not-confirmed-in-shop' };
      }).catch(function () { return { ok: false, reason: 'not-confirmed-in-shop' }; });
  }
  function retry(order) {
    /* Same idempotency key: resubmit is a duplicate on the computer,
       never a second sale/invoice. Print-failed orders retry print of
       the same invoice computer-side. */
    return flushCurrent(order);
  }
  var reprintInflight = {};
  function reprint(order) {
    /* One print entry, one ack wait (audit bug 26): while a print
       command for this order is still being acknowledged (the
       computer print itself can take up to its 10s bridge window),
       a second tap joins the same wait instead of queueing a
       second print that lands as a duplicate copy. The ack wait
       below (~29s) is deliberately longer than the computer
       bridge timeout, so the phone never declares failure while
       paper may still be coming. Printed-inside is shown only on
       a true applied+printed ack. */
    var rk = String(order.idempotencyKey || order.invoice || '');
    if (rk && reprintInflight[rk]) return reprintInflight[rk];
    /* Register the in-flight entry BEFORE the inner work runs, so a
       second tap (or any re-entry) joins this wait instead of
       queueing a duplicate print. */
    var work = Promise.resolve().then(function () {
      return reprintInner(order);
    });
    if (rk) {
      reprintInflight[rk] = work;
      work.then(function () { delete reprintInflight[rk]; },
        function () { delete reprintInflight[rk]; });
    }
    return work;
  }
  function reprintInner(order) {
    /* Persist Print intent FIRST: if this tap lands before the
       shop receives the order and the wait times out, the
       refresh recovery still queues the print command when the
       order is received — the tap is never consumed silently. */
    try { setPrintChoice(order, 'print'); } catch (e) {}
    var user = window.CNG_UI && window.CNG_UI.getUser();
    if (adapter && adapter.employeeReprint && (!user || user.role !== 'admin')) {
      return adapter.employeeReprint(order.invoice || order.idempotencyKey)
        .then(function () { emitStatus(order, order.status, order.invoice); });
    }
    if (!order.invoice && !order.noPrintFinal &&
        order.status !== 'received_by_shop' &&
        order.status !== 'received_print_failed') {
      /* Queued/claimed, not received yet (live 2026-12-15: Print tap
         was consumed here, retry only resubmitted, and the UI's
         printSentFor guard then blocked the real print command
         forever — mobile print never printed). Wait for the shop to
         receive/book it, THEN queue the real print command once. */
      return retry(order).then(function () {
        return new Promise(function (resolve) {
          var tries = 0;
          (function wait() {
            if (order.invoice || order.noPrintFinal ||
                order.status === 'received_by_shop' ||
                order.status === 'received_print_failed' ||
                order.status === 'printed_inside' || tries >= 45) {
              if (order.status === 'printed_inside')
                return resolve({ ok: true, status: 'printed_inside' });
              if (tries >= 45 && !order.invoice && !order.noPrintFinal &&
                  order.status !== 'received_by_shop' &&
                  order.status !== 'received_print_failed') {
                /* Still queued/claimed after the wait: honest pending,
                   nothing queued, in-flight entry clears so the next
                   tap retries cleanly (never a duplicate, never a
                   chaining cycle). Banner/status polling keeps
                   watching the order itself. */
                return resolve({ ok: true, pending: true,
                  status: order.status || 'queued' });
              }
              /* Queue the real print command via the INNER path:
                 this tap is already the registered in-flight entry,
                 so calling reprint() here returned this very promise
                 (chaining-cycle rejection, re-audit N1). */
              return resolve(reprintInner(order));
            }
            tries += 1;
            setTimeout(function () { pollOrder(order).then(wait, wait); }, 500);
          })();
        });
      });
    }
    /* Employee + Admin alike: receipt.reprint is a staff command; the
       shop computer authorizes device + staff and audits the reprint.
       Banner polls refreshCommands()/commandResult() until the computer
       reports applied+printed (green) or rejected/printed:false (red). */
    try {
      if (!client.session && user) {
        client.session = { role: user.role, name: user.name,
          sectors: sectorsFor(user.name, user.role), pinVerifiedAt: Date.now() };
      }
      /* Manual Reprint inside always prints — tick on or off. The
         key rides along so an unpaid / no-print slip (no invoice)
         prints too. */
      var cmd = client.queueReprint(order.invoice, order.idempotencyKey);
      watchOrder(order);
      /* Printed-inside ack: keep polling the command + order status
         until the computer answers (applied+printed / printed:false
         / rejected), up to ~2 min. One flush + one status read was
         not enough — the computer polls commands on its own tick, so
         the phone sat on 'Checking print status' after it printed. */
      return flushCommands(cmd.commandKey, true).then(function () {
        return new Promise(function (resolve) {
          var tries = 0;
          function check() {
            var r = lastCommandResults[cmd.commandKey] || {};
            var res = r.result || {};
            if (r.status === 'applied' && res.printed) {
              emitStatus(order, 'printed_inside',
                res.invoice || order.invoice, '');
              resolve({ ok: true, commandKey: cmd.commandKey,
                status: r.status, result: r.result });
              return;
            }
            if ((r.status === 'applied' && res.printed === false) ||
                r.status === 'rejected') {
              emitStatus(order, 'received_print_failed', order.invoice, '');
              resolve({ ok: true, commandKey: cmd.commandKey,
                status: r.status, result: r.result });
              return;
            }
            if (order.status === 'printed_inside') {
              resolve({ ok: true, commandKey: cmd.commandKey,
                status: r.status, result: r.result });
              return;
            }
            if (tries >= 48) {
              /* No ack yet is NOT a failure and NOT printed: report
                 pending; banner/status polling keeps watching. */
              resolve({ ok: true, pending: true,
                commandKey: cmd.commandKey,
                status: r.status, result: r.result });
              return;
            }
            tries += 1;
            setTimeout(function () {
              flushCommands(cmd.commandKey).then(function () {
                return pollOrder(order);
              }).then(check, check);
            }, 600);
          }
          check();
        });
      });
    } catch (e) {
      return Promise.resolve({ ok: false, reason: String(e.message || e) });
    }
  }

  /* ---------- admin commands ---------- */
  function queueCommand(type, payload, opts) {
    /* stock.add: ALL cashiers + Admin (syncs to Admin stock report);
       every other command stays Admin-only. */
    if (type === 'stock.add' || type === 'archive.lookup') {
      var user = window.CNG_UI && window.CNG_UI.getUser();
      if (!client.session && user) {
        client.session = { role: user.role, name: user.name,
          sectors: sectorsFor(user.name, user.role), pinVerifiedAt: Date.now() };
      }
      var scmd = type === 'archive.lookup'
        ? client.queueArchiveLookup(payload)
        : client.queueStockAdd(payload);
      flushCommands().then(function () { syncCatalog(); });
      return scmd;
    }
    var cmd = client.queueAdminCommand(type, payload, opts || {});
    flushCommands();
    return cmd;
  }
  var lastCommandResults = {};
  function flushCommands(priorityKey, skipRefresh) {
    /* Print command must go out under the STAFF identity: after
       update/reopen the transport session can be the device
       account (presence fallback), and a device-token command
       write is denied while the header stays green. */
    var staffReady = true, staffError = null;
    return ensureStaffSession().catch(function (e) {
      /* Never submit a staff command under the device token. */
      staffReady = false; staffError = e;
      lastStaffError = String((e && e.message) || e); return false;
    }).then(function () {
      if (!staffReady) {
        var rows = (client.commandOutbox ? client.commandOutbox() : [])
          .map(function (c) {
            return { key: c.commandKey, type: c.type,
              status: queuedStatusFor(staffError), error: lastStaffError };
          });
        rows.forEach(function (r) { lastCommandResults[r.key] = r; });
        return rows;
      }
      return client.flushCommands(priorityKey);
    })
      .then(function (rows) {
        if (!staffReady) return rows;
        /* Submit result already carries status; the extra refresh
           round trip only delays the Print-tap answer. */
        if (skipRefresh) {
          (rows || []).forEach(function (r) {
            lastCommandResults[r.key] = r; });
          return rows;
        }
        return client.refreshCommandStatuses();
      })
      .then(function (rows) {
        (rows || []).forEach(function (r) { lastCommandResults[r.key] = r; });
        return rows;
      })
      .catch(function () { return []; });
  }
  /* Live reprint banner: re-read command states; applied/rejected are
     remembered even after they leave the outbox. */
  function refreshCommands() {
    return flushCommands().then(function () {
      return Object.assign({}, lastCommandResults);
    });
  }
  function commandResult(key) { return lastCommandResults[key] || null; }
  /* Owner Report pending resend (Mohammed 2026-12-16: Dec 14-15
     missing). A saved-but-unconfirmed daily report lives in the
     admin local store; if its command was rejected (device not
     approved / auth lock) it used to vanish from the outbox and
     never retry. On every login / online / flush, reconcile
     against the catalog and re-queue any pending date that has
     no command in flight. Cashier session only (Admin view-only).
     Never deletes a row; catalog confirmation clears pending. */
  /* Direct-to-cloud Owner push (2026-12-19): pending rows go to
     cloud ownerReportsByDate/<date> on login/online/flush/60s,
     so Dec 17-18 style rows reach the computer's 60s import
     even if the computer was off at save time. Newer cloud row
     wins; failure keeps pending; nothing deleted. */
  var ownerDirectInflight = {};
  function pushOwnerDirect(row) {
    if (!row || !row.date || ownerDirectInflight[row.date] ||
        !transport || !transport.saveOwnerReportDirect) return;
    if (window.CNGOwnerReport &&
        window.CNGOwnerReport.isZeroRow(row)) return;
    ownerDirectInflight[row.date] = 1;
    ensureStaffSession().then(function () {
      return transport.saveOwnerReportDirect(row.date, row);
    }).then(function (r) {
      delete ownerDirectInflight[row.date];
      if (!r || (!r.saved && r.reason !== 'newer-exists')) return;
      var st = storage.load('cng_mobile_admin_local_v1', null) || {};
      st.ownerReport = st.ownerReport || {};
      st.ownerReport.pendingDates = st.ownerReport.pendingDates || {};
      delete st.ownerReport.pendingDates[row.date];
      var key = r.saved ? 'cloudDates' : 'supersededDates';
      st.ownerReport[key] = st.ownerReport[key] || {};
      st.ownerReport[key][row.date] = Number(row.updatedAt) || 0;
      storage.save('cng_mobile_admin_local_v1', st);
    }).catch(function () {
      delete ownerDirectInflight[row.date];
    });
  }
  function resendOwnerPending() {
    try {
      var sess = client.session || savedSession();
      if (!sess) return; /* Admin session relays cashier-saved rows */
      var st = storage.load('cng_mobile_admin_local_v1', null) || {};
      var pend = st.ownerReport || {};
      pend.pendingDates = pend.pendingDates || {};
      var cat = client.cachedCatalog();
      var catRows = [];
      try {
        catRows = window.CNGOwnerReport
          ? window.CNGOwnerReport.unpack(cat && cat.stock &&
              cat.stock.ownerReports) : [];
      } catch (e) {}
      var rows = pend.rows || [];
      /* EVERY local row the catalog has not caught up with is
         (re)sent — not only pendingDates. Live 2026-12-17: Dec
         14-16 showed on mobile, computer empty; a row whose
         pending flag was cleared/lost, or whose command sat stale
         in the outbox, never moved again. Owner upsert by date is
         idempotent, so a resend can never double a report. */
      var dates = {};
      Object.keys(pend.pendingDates).forEach(function (d) { dates[d] = 1; });
      rows.forEach(function (r) {
        if (!r || !r.date) return;
        var catRow = catRows.find(function (x) { return x.date === r.date; });
        if (!catRow || (Number(r.updatedAt) || 0) >
            (Number(catRow.updatedAt) || 0)) dates[r.date] = 1;
      });
      var changed = false, queued = false;
      Object.keys(dates).forEach(function (d) {
        var catRow = catRows.find(function (r) { return r.date === d; });
        var localRow = rows.find(function (r) { return r.date === d; });
        if (catRow && (!localRow || !localRow.updatedAt ||
            !catRow.updatedAt || catRow.updatedAt >= localRow.updatedAt)) {
          if (pend.pendingDates[d]) { delete pend.pendingDates[d]; changed = true; }
          return;
        }
        if (!localRow) return;
        /* Zero row = no report (2026-12-17 Dec 17): never resend,
           drop its pending flag so it cannot sync anywhere. */
        if (window.CNGOwnerReport &&
            window.CNGOwnerReport.isZeroRow(localRow)) {
          if (pend.pendingDates[d]) {
            delete pend.pendingDates[d]; changed = true;
          }
          return;
        }
        var cloudAt = Number(localRow.updatedAt) || 0;
        if (cloudAt && (((pend.cloudDates || {})[d] === cloudAt) ||
            ((pend.supersededDates || {})[d] === cloudAt))) {
          if (pend.pendingDates[d]) {
            delete pend.pendingDates[d]; changed = true;
          }
          return; /* already safe in cloud */
        }
        pushOwnerDirect(localRow);
        if (!pend.pendingDates[d]) { pend.pendingDates[d] = 1; changed = true; }
        var outbox = client.commandOutbox() || [];
        var mine = outbox.filter(function (c) {
          return c.type === 'stock.add' && c.payload &&
            c.payload.kind === 'owner-report' && c.payload.date === d;
        });
        var fresh = mine.some(function (c) {
          return Date.now() - (Number(c.ts) || 0) < 120000; });
        if (fresh) return;
        if (mine.length) {
          /* Stale stuck command(s): drop from outbox, send fresh.
             The old queued copy may still apply later — same date
             upsert, never a duplicate report. */
          storage.save('cng_mobile_command_outbox', outbox.filter(
            function (c) { return mine.indexOf(c) < 0; }));
        }
        if (!client.session) client.session = {
          role: sess.role, name: sess.name,
          sectors: sectorsFor(sess.name, sess.role),
          pinVerifiedAt: Date.now() };
        client.queueStockAdd({ kind: 'owner-report', date: d,
          report: localRow, relay: sess.role === 'admin' });
        queued = true;
      });
      if (changed) { st.ownerReport = pend;
        storage.save('cng_mobile_admin_local_v1', st); }
      if (queued) flushCommands().then(function () { syncCatalog(); });
    } catch (e) {}
  }
  /* Stock pending resend (audit bug 10, mirror of Owner): a saved
     stock date whose command was rejected used to sit pending
     forever, overriding the catalog and never resending while the
     UI said Saved. Reconcile against the catalog (exact entries =
     confirmed, clear pending) and re-queue the rest on login /
     online / flush. Cashier entry only; never deletes a record. */
  function stockSig(entries) {
    var o = {};
    Object.keys(entries || {}).sort().forEach(function (k) {
      if (Number(entries[k]) > 0) o[k] = Number(entries[k]);
    });
    return JSON.stringify(o);
  }
  function resendStockPending() {
    try {
      var sess = client.session || savedSession();
      if (!sess || sess.role === 'admin') return;
      var st = storage.load('cng_mobile_admin_local_v1', null) || {};
      var pend = st.stockReceive || {};
      var dates = Object.keys(pend.pendingDates || {});
      if (!dates.length) return;
      var cat = client.cachedCatalog();
      var catRecords = {};
      try {
        catRecords = window.CNGStockReceive
          ? window.CNGStockReceive.unpack(cat && cat.stock &&
              cat.stock.receive).records : {};
      } catch (e) {}
      var changed = false, queued = false;
      dates.forEach(function (d) {
        var localEntries = (pend.records || {})[d] || {};
        if (cat && cat.stock && cat.stock.receive &&
            stockSig(catRecords[d]) === stockSig(localEntries)) {
          delete pend.pendingDates[d];
          if (pend.pendingMeta) delete pend.pendingMeta[d];
          changed = true; return;
        }
        var already = (client.commandOutbox() || []).some(function (c) {
          return c.type === 'stock.add' && c.payload &&
            c.payload.kind === 'stock-receive' && c.payload.date === d;
        });
        if (!already) {
          if (!client.session) client.session = {
            role: sess.role, name: sess.name,
            sectors: sectorsFor(sess.name, sess.role),
            pinVerifiedAt: Date.now() };
          client.queueStockAdd({ kind: 'stock-receive', date: d,
            entries: localEntries });
          queued = true;
        }
      });
      if (changed) { st.stockReceive = pend;
        storage.save('cng_mobile_admin_local_v1', st); }
      if (queued) flushCommands().then(function () { syncCatalog(); });
    } catch (e) {}
  }
  function flushAll() {
    /* Zero-tap resume on reopen: refresh (orders + pending-print
       recovery + commands) gates on the staff session itself and
       retries on the timer/auth-recovery until it lands. */
    return refreshStatuses()
      .catch(function () { return []; })
      .then(function () { return flushCommands(); })
      .then(function (rows) {
        resendOwnerPending(); resendStockPending(); return rows;
      });
  }
  function isOnline() {
    if (navigator && navigator.onLine === false) return false;
    if (transport && transport.phoneOnline === false) return false;
    return true;
  }

  /* ---------- pairing (one-time Admin setup, shared/README sequence) ----------
     Phone: device account + keypair -> pairing request with code hash ->
     Admin approves on the shop computer -> encrypted bundle (PIN
     verifiers + staff credentials) -> secure store. Daily login is PIN
     only. Runs only with transport='firebase' + config; in mock builds
     it reports honestly that pairing opens at deployment. */
  /* Pairing payload / bundle shopId -> namespace. Legacy
     'cup-and-go' (old pairing, no shopId) = Shop 1, paths exactly
     as before; shop_* = shops/{id}/... for every path. */
  function applyShopNamespace(shopId) {
    var id = (!shopId || shopId === 'cup-and-go') ? 'shop1' : String(shopId);
    try { localStorage.setItem('cng_shop_id', id); } catch (e) {}
    vaultSaveSoon();
    if (transport && transport.setNamespaceShopId)
      transport.setNamespaceShopId(id);
    return id;
  }
  function pair(codeText, opts) {
    /* Cancel really cancels (audit bug 29): opts.isCancelled() is
       checked before anything is saved, so a cancelled attempt can
       never pair the phone behind the user's back. */
    var cancelled = function () {
      return !!(opts && opts.isCancelled && opts.isCancelled());
    };
    if (adapter && adapter.pair) {
      return adapter.pair(codeText, client.deviceId).then(function (r) {
        if (cancelled()) return { ok: false, reason: 'cancelled' };
        if (r && r.shopId && r.uid) {
          applyShopNamespace(r.shopId);
          try { client.savePairing(r); }
          catch (e) { return { ok: false, reason: 'storage-full' }; }
          var rbA = client.pairing();
          if (!rbA || rbA.uid !== r.uid)
            return { ok: false, reason: 'storage-full' };
          return vaultSaveVerified().then(function () {
            return syncCatalog();
          }).then(function () {
            applyComputerUid();
            refreshHeaderStatus();
            restoreHistory({ force: true });
            return { ok: true, pairing: client.pairing() };
          });
        }
        return { ok: false, reason: 'pairing-refused' };
      });
    }
    if (cfg.transport !== 'firebase' || !transport.createAccount) {
      return Promise.resolve({ ok: false, reason: 'pairing-not-wired' });
    }
    var Auth = window.CNGPosAuth;
    var parsed = Auth.parsePairingQr ? Auth.parsePairingQr(codeText) : null;
    /* QR carries the shop: namespace BEFORE the pairing request so
       it lands under that shop's posPairingRequests only. A typed
       8-digit code carries no shop = Shop 1 (legacy). */
    applyShopNamespace(parsed && parsed.shopId);
    var code = parsed && parsed.code ? parsed.code : String(codeText || '').trim();
    var expiresAt = parsed && parsed.expiresAt ? parsed.expiresAt : Date.now() + 10 * 60 * 1000;
    if (!code) return Promise.resolve({ ok: false, reason: 'code-required' });
    /* Retry-safe: reuse the saved device account + keypair. A fresh
       random password per attempt would hit EMAIL_EXISTS after any
       timeout/reject and pairing could never be retried. Credentials
       are saved BEFORE signUp so an interrupted attempt recovers. */
    var savedAcct = secureStore.load('cng_mobile_device_account') || {};
    var deviceEmail = savedAcct.email || (client.deviceId + '@device.cupandgo.local');
    var devicePassword = savedAcct.password || Auth.generateSecret(40);
    if (!savedAcct.password) {
      secureStore.save('cng_mobile_device_account',
        { email: deviceEmail, password: devicePassword });
    }
    var signInDevice = function () { return transport.signIn(deviceEmail, devicePassword); };
    var createOrSignIn = savedAcct.uid ? signInDevice()
      : transport.createAccount(deviceEmail, devicePassword, true)
          .catch(function (e) {
            if (String(e && e.message || e).indexOf('EMAIL_EXISTS') > -1) return signInDevice();
            throw e;
          });
    return createOrSignIn
      .then(function (session) {
        if (cancelled()) return { ok: false, reason: 'cancelled' };
        var deviceUid = session.uid || session.localId;
        var keysReady = (savedAcct.privateKeyJwk && savedAcct.publicKeyJwk)
          ? Promise.resolve({ privateKeyJwk: savedAcct.privateKeyJwk,
              publicKeyJwk: savedAcct.publicKeyJwk })
          : Auth.generateDeviceKeyPair();
        return keysReady.then(function (keys) {
          secureStore.save('cng_mobile_device_account',
            { email: deviceEmail, password: devicePassword, uid: deviceUid,
              privateKeyJwk: keys.privateKeyJwk, publicKeyJwk: keys.publicKeyJwk });
          return Auth.pairingCodeHash(code).then(function (codeHash) {
            return Auth.fingerprint(keys.publicKeyJwk).then(function (fp) {
              return transport.submitPairingRequest({
                codeHash: codeHash, label: 'Mobile POS ' + client.deviceId,
                deviceUid: deviceUid, deviceId: client.deviceId, fingerprint: fp,
                publicKey: JSON.stringify(keys.publicKeyJwk), expiresAt: expiresAt
              });
            });
          }).then(function (req) {
            var requestId = req.id;
            /* Wait for the code's whole life (10 min), not 2 min:
               live 2026-12-17 the computer was slow to approve and
               the phone gave up at 2 min showing "(pending)" while
               the request was still valid. */
            var deadline = Math.min(expiresAt,
              Date.now() + 9 * 60 * 1000);
            return new Promise(function (resolve) {
              (function poll() {
                if (cancelled()) {
                  resolve({ ok: false, reason: 'cancelled' }); return;
                }
                transport.getPairingRequest(requestId).then(function (r) {
                  var status = r && (r.status || (r.request && r.request.status));
                  if (status === 'approved') {
                    transport.getBundle(client.deviceId).then(function (enc) {
                      return Auth.decryptBundle(enc, keys.privateKeyJwk);
                    }).then(function (bundleData) {
                      if (cancelled()) {
                        resolve({ ok: false, reason: 'cancelled' });
                        return null;
                      }
                      if (secureStore.save('cng_mobile_bundle',
                            bundleData) === false) {
                        resolve({ ok: false, reason: 'storage-full' });
                        return null;
                      }
                      applyComputerUid();
                      applyShopNamespace(bundleData.shopId || cfg.shopId);
                      try {
                        client.savePairing({
                          shopId: bundleData.shopId || cfg.shopId,
                          uid: deviceUid, approvedBy: 'Admin' });
                      } catch (e) {
                        resolve({ ok: false, reason: 'storage-full' });
                        return null;
                      }
                      if (!bundleData) return;
                      /* Verified save (v1.0.194): pairing, bundle
                         and device account must read back from
                         storage, and the IndexedDB vault write
                         must land, BEFORE success is shown — an
                         immediate close after pairing can no
                         longer lose the connection. */
                      var rbPair = client.pairing();
                      var rbBundle = secureStore.load('cng_mobile_bundle');
                      var rbAcct = secureStore.load(
                        'cng_mobile_device_account');
                      if (!rbPair || rbPair.uid !== deviceUid ||
                          !rbBundle || !rbAcct ||
                          rbAcct.uid !== deviceUid) {
                        resolve({ ok: false, reason: 'storage-full' });
                        return null;
                      }
                      resolve(vaultSaveVerified().then(function () {
                        return syncCatalog();
                      }).then(function () {
                        applyComputerUid();
                        refreshHeaderStatus();
                        restoreHistory({ force: true });
                        return { ok: true, pairing: client.pairing() };
                      }));
                    }).catch(function (e) {
                      resolve({ ok: false, reason: String(e.message || e) });
                    });
                  } else if (status === 'rejected' || Date.now() > deadline) {
                    resolve({ ok: false, reason: status === 'rejected'
                      ? 'rejected' : 'pairing-timeout' });
                  } else setTimeout(poll, 3000);
                }).catch(function () {
                  if (Date.now() > deadline) resolve({ ok: false, reason: 'pairing-timeout' });
                  else setTimeout(poll, 3000);
                });
              })();
            });
          });
        });
      })
      .catch(function (e) { return { ok: false, reason: String(e.message || e) }; });
  }

  /* ---------- header shop-computer status: truly live, never fake.
     Computer heartbeat writes every ~4s. Green ONLY on a fresh
     heartbeat (updatedAt age <12s, or updatedAt seen changing within
     12s local time — clock-skew safe). Polled every 3s. Stale/off heartbeat = red
     offline. Phone cannot reach server = amber No internet. A failed
     read never leaves a stale green behind. ---------- */
  var lastHeartbeatAt = null, lastHeartbeatSeenLocal = 0;
  var headerSeq = 0, headerWork = null, headerStateNow = '';
  var lastFreshOnlineAt = 0;
  function headerState(state) {
    var pill = document.getElementById('shopStatusText');
    var dot = document.querySelector('.statusline .dot');
    if (!pill) return;
    var ar = window.CNG_UI && window.CNG_UI.getLang() === 'ar';
    var text = state === 'online' ? (ar ? 'كمبيوتر المحل متصل' : 'Shop computer online')
      : state === 'no-internet' ? (ar ? 'لا يوجد إنترنت' : 'No internet')
      : state === 'wait' ? (ar ? 'يرجى الانتظار دقيقة…' : 'Please wait a minute…')
      : (ar ? 'كمبيوتر المحل غير متصل' : 'Shop computer offline');
    /* Same colours + 1.6s pulse ring as the computer Mobile pill. */
    var color = state === 'online' ? '#22b573'
      : (state === 'no-internet' || state === 'wait') ? '#e08a00' : '#d93a2b';
    var ring = state === 'online' ? 'rgba(34,181,115,.45)'
      : (state === 'no-internet' || state === 'wait')
        ? 'rgba(224,138,0,.45)' : 'rgba(217,58,43,.45)';
    headerStateNow = state;
    /* Change-only writes: same-value textContent/style writes every
       3s poll fed the language MutationObserver + repaint churn
       (freeze reports, mobile + iPhone PWA 2026-12-16). */
    if (pill.textContent !== text) pill.textContent = text;
    if (dot && dot.dataset.cngState !== state) {
      dot.dataset.cngState = state;
      dot.style.background = color;
      dot.style.setProperty('--dot-ring', ring);
    }
  }
  var headerSessionWork = null, headerSessionTriedAt = 0;
  /* Staff uid this phone should be signed in as (bundle + login).
     After pairing the transport session is the DEVICE account:
     heartbeat/receipt reads are staff-only, so that session read
     'permission denied' and the header stayed red 'Shop computer
     offline' while the computer was online (2026-12-16). Any
     session that is not the expected staff uid re-signs-in. */
  function expectedStaffUid() {
    var sess = client.session || savedSession();
    if (!sess) return null;
    var b = bundle();
    var staff = b && (b.staff || []).find(function (x) {
      return (sess.uid && x.uid === sess.uid) ||
        (x.name === sess.name && x.role === sess.role);
    });
    return (staff && staff.uid) || sess.uid || null;
  }
  /* Anti-flicker (Mohammed 2026-12-15: online/offline/online):
     one slow/failed poll on weak shop internet must not flip the
     pill. If a fresh heartbeat was seen moments ago, keep showing
     online through a short grace; only a sustained silence
     (no fresh heartbeat for ~27s incl. freshness window) turns it offline/no-internet.
     navigator offline is real and shows at once. */
  function headerStateGrace(state) {
    if (state !== 'online' && headerStateNow === 'online' &&
        Date.now() - lastFreshOnlineAt < 20000) return;
    headerState(state);
  }
  function refreshHeaderLang() { if (headerStateNow) headerState(headerStateNow); }
  function refreshHeaderStatus() {
    if (headerWork) return headerWork;   // no overlapping polls
    var work = refreshHeaderStatusNow();
    headerWork = work.then(function (r) { headerWork = null; return r; },
      function (e) { headerWork = null; throw e; });
    return headerWork;
  }
  function refreshHeaderStatusNow() {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      headerState('no-internet');
      return Promise.resolve(null);
    }
    applyComputerUid();
    /* Rules let only active staff read the heartbeat, and the
       transport session is memory-only: after an app restart it is
       gone until some other flow signs in, so the status read died
       with 'not-signed-in'. Re-establish the staff session from the
       saved login first (throttled, shared in-flight), then read. */
    var wantUid = expectedStaffUid();
    if (cfg.transport === 'firebase' &&
        (client.session || savedSession()) &&
        (!transport.session ||
         (wantUid && transport.session.uid !== wantUid))) {
      if (!headerSessionWork &&
          Date.now() - headerSessionTriedAt > 60000) {
        headerSessionTriedAt = Date.now();
        headerSessionWork = ensureStaffSession()
          .then(function () { return { ok: true }; })
          .catch(function (e) {
            scheduleAuthRecovery(e);
            return { ok: false, wait: isAuthWait(e),
              offline: !!(e && (e.code === 'offline' ||
                /offline|timeout|network/i.test(String(e.message || e)))) };
          })
          .then(function (r) { headerSessionWork = null; return r; });
      }
      if (headerSessionWork)
        return headerSessionWork.then(function (r) {
          if (r && r.ok) return refreshHeaderStatusNow();
          /* Staff session failed (e.g. rate-locked after data
             clear): the paired device account can still read the
             computer heartbeat under Rules 19. Only if that also
             fails do we show wait/no-internet — never a false
             'Shop computer offline' for an auth lock. */
          return deviceSession().then(function () {
            return readComputerStatus();
          }).catch(function () {
            headerStateGrace(r && r.offline ? 'no-internet'
              : r && r.wait ? 'wait' : 'offline');
            return null;
          });
        });
    }
    return readComputerStatus();
  }
  function readComputerStatus() {
    var seq = ++headerSeq;
    var timed = Promise.race([client.computerStatus(),
      new Promise(function (_, rej) {
        setTimeout(function () {
          var e = new Error('status-timeout'); e.code = 'offline'; rej(e);
        }, 10000);
      })]);
    return timed.then(function (s) {
      if (seq !== headerSeq) return s; /* newer check already won */
      var now = Date.now();
      var upd = s && Number(s.updatedAt) || 0;
      /* Count distinct heartbeats BEFORE judging freshness: the old
         order set _seenTwice after the check, so a clock-skewed but
         live computer showed offline on the first polls. A heartbeat
         seen changing within 15s local time is proof of life even
         when the computer clock differs; a single old heartbeat
         (first sight, age >15s) is never trusted as online. */
      if (upd && upd !== lastHeartbeatAt) {
        if (lastHeartbeatAt) headerState._seenTwice = true;
        lastHeartbeatAt = upd; lastHeartbeatSeenLocal = now;
      }
      var fresh = !!(s && s.online && upd &&
        ((now - upd) < 25000 && (now - upd) > -25000 ||
         (headerState._seenTwice &&
          (now - lastHeartbeatSeenLocal) < 25000)));
      if (fresh) lastFreshOnlineAt = now;
      if (fresh) headerState('online'); else headerStateGrace('offline');
      return s;
    }).catch(function (e) {
      if (seq !== headerSeq) return null;
      var msg = String((e && (e.code || e.message)) || e).toLowerCase();
      /* No pairing/computerUid yet = computer not reachable as paired:
         offline, not a fake online. Network failure = no internet. */
      if (/permission|unauthorized|not-signed-in/.test(msg) &&
          (client.session || savedSession())) {
        /* Wrong/expired identity (e.g. device account from
           pairing): clear it so the next poll signs in as staff
           instead of showing offline forever. */
        transport.session = null;
        /* Do NOT reset headerSessionTriedAt: that made the 3s
           header poll re-sign-in every cycle (rate-limit loop).
           The 60s throttle + auth backoff govern retries now. */
      }
      scheduleAuthRecovery(e);
      if (isAuthWait(e)) { headerStateGrace('wait'); return null; }
      headerStateGrace(/computeruid|pairing|permission|unauthorized|not-signed-in|login required/.test(msg)
        ? 'offline' : 'no-internet');
      return null;
    });
  }

  /* ---------- in-app update ---------- */
  function cmpVer(a, b) {
    var pa = String(a || '0').split('.').map(Number);
    var pb = String(b || '0').split('.').map(Number);
    for (var i = 0; i < 3; i++) {
      if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
    }
    return 0;
  }
  function parseManifest(m, current) {
    m = m || {};
    var version = m.mobileVersion || (m.apkUrl ? m.version : null);
    var apkUrl = m.mobileApkUrl || m.apkUrl || null;
    var notes = m.mobileNotes || m.notes || '';
    return { ok: true, current: current, version: version, apkUrl: apkUrl,
      notes: notes, newer: !!version && cmpVer(version, current) > 0 && !!apkUrl };
  }
  function checkUpdate() {
    var current = (window.CupGoApp && CupGoApp.version && CupGoApp.version()) || cfg.appVersion;
    if (!cfg.updateManifestUrl) {
      return Promise.resolve({ ok: false, reason: 'update-server-not-set-yet', current: current });
    }
    var url = cfg.updateManifestUrl + (cfg.updateManifestUrl.indexOf('?') > -1 ? '&' : '?') + 't=' + Date.now();
    /* Native bridge in the APK (WebView fetch from file:// fails);
       plain fetch in a browser. */
    var doFetch = (window.CNGNativeHttp && CNGNativeHttp.isAvailable())
      ? CNGNativeHttp.createFetch(window.CupGoApp) : fetch;
    return doFetch(url)
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (m) { return parseManifest(m, current); })
      .catch(function (e) { return { ok: false, reason: String(e && e.message || e), current: current }; });
  }
  var updateProgressCb = null;
  window.__cngUpdateProgress = function (json) {
    var d; try { d = JSON.parse(json); } catch (e) { return; }
    if (updateProgressCb) updateProgressCb(d);
  };
  function installUpdate(apkUrl, onProgress) {
    updateProgressCb = onProgress || null;
    if (window.CupGoApp && window.CupGoApp.downloadAndInstall) {
      window.CupGoApp.downloadAndInstall(apkUrl);
      return true;
    }
    window.open(apkUrl, '_blank');
    return false;
  }
  function savePdfFile(name, bytes, share) {
    if (window.CupGoApp && window.CupGoApp.savePdfFile) {
      var bin = '';
      for (var i = 0; i < bytes.length; i += 32768)
        bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768));
      if (share && window.CupGoApp.sharePdfFile)
        window.CupGoApp.sharePdfFile(name, btoa(bin));
      else window.CupGoApp.savePdfFile(name, btoa(bin));
      return 'downloads';
    }
    var blob = new Blob([bytes], { type: 'application/pdf' });
    if (share && navigator.share && navigator.canShare) {
      var file = new File([blob], name, { type: 'application/pdf' });
      if (navigator.canShare({ files: [file] })) {
        navigator.share({ files: [file], title: name }).catch(function () {});
        return 'share';
      }
    }
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    return 'browser-download';
  }
  function saveTextFile(name, text) {
    if (window.CupGoApp && window.CupGoApp.saveTextFile) {
      window.CupGoApp.saveTextFile(name, text);
      return 'downloads';
    }
    var blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    return 'browser-download';
  }

  /* Restore persistent session (pairing/login/outbox/catalog survive
     close + in-place update). Demo/screenshot states skip restore. */
  var params = new URLSearchParams(location.search);
  /* Local-only demo (file/localhost): on live https a ?screen=
     link must not skip session restore / pairing / PIN. */
  var demoSkip = !!params.get('screen') && (location.protocol === 'file:' ||
      location.hostname === 'localhost' ||
      location.hostname === '127.0.0.1');
  if (!demoSkip) {
    /* PIN required on EVERY fresh launch (Mohammed decision,
       audit bug 28): a paired phone with a saved session still
       opens on the PIN pad, never straight into Sale. The saved
       session only helps background work (queued orders/commands
       flush, presence) — it grants no screen access. */
    /* Unpaired first launch: Pair page, never the PIN pad.
       Paired: PIN pad on every fresh launch. */
    if (cfg.transport === 'firebase' && !client.isPaired() && window.CNG_UI) {
      window.CNG_UI.showPair();
    } else if (window.CNG_UI) {
      window.CNG_UI.showLogin();
    }
    syncCatalog();
    /* Queued sales/commands from before close still flush behind
       the PIN pad — selling/sync never waits for login. */
    flushAll();
    refreshBundle().then(function () { refreshHeaderStatus(); });
    refreshHeaderStatus();
    setInterval(refreshHeaderStatus, 3000);
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) refreshHeaderStatus();
    });
    window.addEventListener('focus', refreshHeaderStatus);
    setInterval(function () {
      if ((client.session || savedSession()) &&
          (queuedOrders().length ||
           (client.commandOutbox && client.commandOutbox().length)))
        refreshStatuses();
    }, 10000);
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && (queuedOrders().length ||
          (client.commandOutbox && client.commandOutbox().length)))
        flushAll();
    });
    /* Phone presence heartbeat (15s): computer pill shows Mobile
       online ONLY while this is fresh — never fake green. */
    var presenceBusy = false;
    var bgPresenceKey = '';
    /* Background presence (v1.0.89, Mohammed 2026-12-15 23:21):
       leaving the app stopped this heartbeat, so the computer
       showed Mobile offline. In the APK, hand config + staff
       refresh token to the native foreground service once per
       staff/token; it heartbeats + alerts while backgrounded.
       PWA/browser has no service — foreground heartbeat only,
       honestly (browser cannot run background). */
    function startBackgroundPresence() {
      try {
        if (!window.CupGoApp || !CupGoApp.startBackgroundPresence) return;
        var sess = transport.session;
        if (!sess || !sess.refreshToken || !cfg.firebase) return;
        var key = client.deviceId + '|' + (sess.uid || '') + '|' +
          String(sess.refreshToken).slice(-12);
        if (key === bgPresenceKey) return;
        bgPresenceKey = key;
        CupGoApp.startBackgroundPresence(JSON.stringify({
          databaseURL: cfg.firebase.databaseURL,
          apiKey: cfg.firebase.apiKey,
          deviceId: client.deviceId,
          staffId: (client.session && client.session.staffId) || '',
          refreshToken: sess.refreshToken
        }));
      } catch (e) {}
    }
    var presenceDeviceFailAt = 0;
    function sendPresence() {
      if (presenceBusy || cfg.transport !== 'firebase' ||
          !transport.setMobilePresence || document.hidden) return;
      /* Paired phone is online even before PIN login, and even
         while the staff account is rate-locked: presence must not
         depend on staff sign-in alone (live 2026-12-16: paired +
         online, computer still said Mobile offline). Staff path
         first when logged in; device-account path (Rules 19) as
         fallback / pre-login. */
      if (!client.isPaired() && !(client.session || savedSession())) return;
      presenceBusy = true;
      var staffId = (client.session && client.session.staffId) || '';
      var viaDevice = function () {
        if (Date.now() - presenceDeviceFailAt < 60000)
          return Promise.reject(new Error('presence-device-throttled'));
        return deviceSession().then(function () {
          startBackgroundPresence();
          return transport.setMobilePresence(client.deviceId, staffId);
        }).catch(function (e) {
          /* Pre-Rules-19 permission-denied: retry at most 1/min,
             never an auth/PUT hammer. */
          if (/permission/i.test(String(e && e.message || e)))
            presenceDeviceFailAt = Date.now();
          throw e;
        });
      };
      var work = (client.session || savedSession())
        ? ensureStaffSession().then(function () {
            startBackgroundPresence();
            return transport.setMobilePresence(client.deviceId, staffId);
          }).catch(function () { return viaDevice(); })
        : viaDevice();
      /* A hung staff/device sign-in must not wedge presenceBusy:
         computer pill flickered offline while the phone was online
         (2026-12-17). 9s cap, next 5s tick retries. */
      Promise.race([work, new Promise(function (resolve) {
        setTimeout(resolve, 9000);
      })]).catch(function () {})
        .then(function () { presenceBusy = false; });
    }
    authRecoveryExtra = function () { sendPresence(); flushAll(); };
    sendPresence();
    setInterval(sendPresence, 5000);
    /* Owner rows stuck on this phone retry every minute while the
       app is open, not only on login/online (2026-12-17). */
    setInterval(function () { resendOwnerPending(); }, 60000);
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) sendPresence();
    });
    window.addEventListener('online', function () {
      flushAll(); syncCatalog(); sendPresence();
      refreshBundle().then(function () { refreshHeaderStatus(); });
      restoreHistory();
      refreshHeaderStatus();
    });
    window.addEventListener('offline', function () { headerState('no-internet'); });
  }

  window.CNG_LIVE = {
    client: client, transport: transport, storage: storage, adapter: adapter,
    config: cfg, loginWithPin: loginWithPin, verifyPin: verifyPin, refreshBundle: refreshBundle, ensureStaffSession: ensureStaffSession, ensureDriverSession: ensureDriverSession,
    onLogin: onLogin, onLogout: onLogout, savedSession: savedSession,
    submitOrder: submitOrder, flushCurrent: flushCurrent, retry: retry,
    queuedOrders: queuedOrders, visibleQueuedOrders: visibleQueuedOrders,
    canSeePrintEntry: canSeePrintEntry, retryByKey: retryByKey, dismissByKey: dismissByKey, refreshStatuses: refreshStatuses,
    reprint: reprint, history: history, saveHistory: saveHistory,
    restoreHistory: restoreHistory,
    mergeRestoredHistory: mergeRestoredHistory,
    get lastHistoryRestore() { return lastHistoryRestore; },
    queueCommand: queueCommand, flushCommands: flushCommands, flushAll: flushAll,
    refreshCommands: refreshCommands, commandResult: commandResult,
    syncCatalog: syncCatalog, receiptSettings: receiptSettings,
    offerSettings: offerSettings,
    refreshOfferSettings: refreshOfferSettings,
    autoPrintOff: autoPrintOff, isFinalStatus: isFinalStatus,
    setPrintChoice: setPrintChoice,
    isOnline: isOnline, pair: pair, isPaired: function () { healPairing(); return client.isPaired(); }, checkUpdate: checkUpdate,
    installUpdate: installUpdate, saveTextFile: saveTextFile, savePdfFile: savePdfFile,
    refreshHeaderStatus: refreshHeaderStatus, refreshHeaderLang: refreshHeaderLang, sha256Hex: sha256Hex,
    secureStore: secureStore, bundle: bundle, verifiers: verifiers,
    storageError: storageError,
    resendStockPending: resendStockPending,
    resendOwnerPending: resendOwnerPending,
    driverEnabled: driverEnabled,
    refreshDriverControl: refreshDriverControl,
    setCloudDriverControl: setCloudDriverControl,
    cloudDriverControl: function () { return cloudDriverControl; },
    get lastLoginError() { return lastLoginError; },
    get lastBundleError() { return lastBundleError; },
    get lastStaffError() { return lastStaffError; }
  };
})();

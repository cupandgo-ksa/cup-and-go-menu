/* Batch 21G (domain copy) — Cup And Go customer PWA service worker.
   Caches ONLY the app shell (page, manifest, icons) so the installed app opens
   offline. NEVER intercepts Firebase, wa.me, Cloudinary or any other origin —
   orders still save to Firebase and open WhatsApp exactly as before.
   Cache bumped v19l -> v21g so phones holding the pre-Batch-22 shell purge it
   on activate and fetch the fresh app (admin category pictures).
   Batch imgcache — ImgBB product images: i.ibb.co sends
   `Cache-Control: public, no-cache, must-revalidate`, so the browser re-asks
   for EVERY product picture on EVERY load (slow on his connection). The SW now
   caches i.ibb.co images cache-first (cng-img-v21n): first load downloads and
   stores them, later loads serve from cache instantly with NO network request.
   Cache bumped v21m -> v21n.
   Cache bumped v21n -> v22n (2026-12-08, transparent icon-192 fix: the old
   shell cache kept serving the white-square icon-192.png to the splash
   screen, so the new transparent icon never showed on his phone). */
/* Cache bumped v25-timerstop -> v26-langaddr (2026-12-15, instant
   Delivery/Pickup language switch + full-address autofill fix).
   Cache bumped v26-langaddr -> v28-tickanim (2026-12-15, tracking
   WhatsApp only after ETA expiry + driver name/tap-to-call card).
   Cache bumped v27-waexpiry -> v28-tickanim (2026-12-15, order tick
   animation before tracking popup). */
/* Cache bumped v29-glasstick -> v30-statusfix (2026-12-15, status popups:
   counter text pickup-ready only, delivery driver-coming, delivered/
   collected glass tick + View History, no timer after received).
   Cache bumped v30-statusfix -> v31-pickupready (2026-12-15, pickup ready:
   NO timer anywhere once ready — success/history stop+hide, tracking is
   delivery-only — big order code to show at the counter in popup/success/
   history, Arabic voice speaks collect-at-counter + code; preparing timer
   stays until ready; collected glass tick + View History only). */
/* Cache bumped v31-pickupready -> v32-glasspopups (2026-12-15, ALL customer popups glassy frosted premium). */
/* Cache bumped v33 -> v34-noetapopup-activity (2026-12-15, estimated-wait popup removed, animated cashier-activity line in tracking, pin labels readable). */
/* Cache bumped v70-popup-queue -> v71-langfix (2026-12-16, AR/EN instant
   language sweep: no mixed strings; rejected popup fully bilingual).
   Cache bumped v71-langfix -> v72-popup-smooth (2026-12-16, popup
   glitch/flicker fix, design unchanged: idempotent popup renders,
   queue observer filtered + frame-coalesced, open/close sequence
   guards, fade-matched hides, one blur layer on extra-time popup).
   Cache bumped v72-popup-smooth -> v73-tick-once (2026-12-16,
   order-placed popup once only at order time, never on refresh).
   Cache bumped v73-tick-once -> v74-round-x (2026-12-16, every
   popup close X round in the top side corner, glass maroon-gold). */
const CNG_SW_CACHE = 'cng-shell-v76-tracking-freezefix';
const CNG_IMG_CACHE = 'cng-img-v21n';
const CNG_SHELL = ['./', './index.html', './manifest.json', './icon-192.png', './icon-512.png', './icon-512-maskable.png', './cag-logo-circle.png', './cag-badge-circle.png', './assistant-character.png'];
const CNG_STATIC = ['manifest.json', 'icon-192.png', 'icon-512.png', 'icon-512-maskable.png', 'assistant-character.png'];

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(CNG_SW_CACHE).then(function (c) { return c.addAll(CNG_SHELL); }).catch(function () {})
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k.indexOf('cng-shell-') === 0 && k !== CNG_SW_CACHE; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url;
  try { url = new URL(req.url); } catch (err) { return; }
  // ImgBB product images (icon / imageHD / logo / banners): cache-first.
  // i.ibb.co answers `no-cache`, so without this the browser re-asks the
  // server for every picture on every load. First load downloads + stores,
  // later loads serve from this cache with NO network request. Only i.ibb.co
  // is touched here — Firebase / wa.me / Cloudinary go through untouched.
  if (url.hostname === 'i.ibb.co' && req.destination === 'image') {
    e.respondWith(
      caches.open(CNG_IMG_CACHE).then(function (c) {
        return c.match(req, { ignoreVary: true }).then(function (hit) {
          if (hit) return hit;
          return fetch(req).then(function (res) {
            if (res && (res.ok || res.type === 'opaque')) { var copy = res.clone(); c.put(req, copy).catch(function () {}); }
            return res;
          });
        });
      })
    );
    return;
  }
  // Firebase compat scripts (gstatic): cache-first so the cached shell
  // also opens fully offline (language toggle + popups need no internet;
  // index.html also has a local stub if these were never cached).
  // Only the versioned firebasejs scripts — database/auth traffic,
  // wa.me and Cloudinary are never touched.
  if (url.hostname === 'www.gstatic.com' && url.pathname.indexOf('/firebasejs/') === 0) {
    e.respondWith(
      caches.open(CNG_SW_CACHE).then(function (c) {
        return c.match(req, { ignoreVary: true }).then(function (hit) {
          if (hit) return hit;
          return fetch(req).then(function (res) {
            if (res && (res.ok || res.type === 'opaque')) { var copy = res.clone(); c.put(req, copy).catch(function () {}); }
            return res;
          });
        });
      })
    );
    return;
  }
  if (url.origin !== self.location.origin) return; // Firebase data / wa.me / Cloudinary: never touch
  if (req.mode === 'navigate') {
    // App page: fresh from the network when possible (so updates show), cached shell offline.
    e.respondWith(
      fetch(req).then(function (res) {
        var copy = res.clone();
        caches.open(CNG_SW_CACHE).then(function (c) { c.put('./index.html', copy); }).catch(function () {});
        return res;
      }).catch(function () { return caches.match('./index.html'); })
    );
    return;
  }
  var name = url.pathname.split('/').pop();
  if (CNG_STATIC.indexOf(name) !== -1) {
    // Manifest + icons: cache first, refresh in the background.
    e.respondWith(
      caches.match(req).then(function (hit) {
        var net = fetch(req).then(function (res) {
          var copy = res.clone();
          caches.open(CNG_SW_CACHE).then(function (c) { c.put(req, copy); }).catch(function () {});
          return res;
        }).catch(function () { return hit; });
        return hit || net;
      })
    );
  }
  // Everything else same-origin: let the browser handle it (no interception).
});

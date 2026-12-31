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
/* Cache bumped v86-itemchanged -> v88-rejectedglass (2026-12-16, Order Now press +
   spinner/Sending; rejected popup one glass, no inner white box). */
/* Cache bumped v92-processing -> v93-ackwait (2026-12-16, Processing
   stays until the shop computer acks the order — handledBy/statusAt —
   then tick popup + timing/tracking; ~8s timeout tick fallback,
   cancelled during wait shows no tick). */
/* Cache bumped v118-assistant-glassnav -> v119-fresh-home-force (2026-12-17,
   closing the app and reopening lands on Home, never back in Account;
   in-session refresh/app-switch resume unchanged). */
/* Cache bumped v119-fresh-home-force -> v120-account4 (2026-12-17,
   Account 4 boxes one row, WhatsApp Help popup, History + Favourites pages). */
/* Cache bumped v120-account4 -> v121-carthead (2026-12-17, Cart +
   Checkout header with side back button + items pill, totals in one
   aligned card, round back chevrons centred History/Favourites/Cart). */
/* Cache bumped v123-member-gift -> v124-customer-autocancel
   (2026-12-17, customer phone cancels its own still-new order at
   15 minutes when the shop is offline; Rules 20 CAS vs Accept). */
/* Cache bumped v135-gift-progress -> v136-acct-loc-compact (2026-12-17,
   Account delivery location compact row authoritative — legacy big
   frame with long address + Change/Remove can never repaint it). */
/* Cache bumped v134-badge-gift -> v135-gift-progress (2026-12-17,
   gift count before Premium shows the next badge target, e.g. 0/5
   Silver, 10/15 Gold, 20/30 Premium; the after-Premium repeat
   target, e.g. 5/10, starts only after Premium). */
/* Cache bumped v138-member-range -> v139-badge-count (2026-12-17,
   member badge/gift counts only delivered/collected completed orders;
   cancelled/rejected never count). */
/* Cache bumped v139-badge-count -> v143-extra-track (2026-12-17,
   checkout cash-note change line: you pay / change back). */
/* Cache bumped v156-speed -> v157-blankfix (2026-12-18, white blank page on slow/Brave: navigate 3s timeout to cached shell; page moved Firebase scripts after intro paint + fonts non-blocking + intro 8s watchdog).
   Cache bumped v155-premium-batch -> v156-speed (2026-12-18,
   Cloudinary product images cache-first in SW like ImgBB: resized
   w560/w900 URLs are new cache keys, without this every load/tap
   re-downloaded them; transform-only preview morph in page).
   Cache bumped v144-refresh-intro -> v145-search-clear (2026-12-18,
   clearing the menu search now stays cleared across refresh; the old
   resume copy no longer resurrects the cleared word). */
/* v158-slim (2026-12-18): page 1.47MB->0.99MB, gzip 602KB->257KB. Three inline base64 images (421KB) moved to cached webp files; CSS minified. Slow-net first paint. */
/* Cache bumped v204-glass-light -> v205-multi-shop-routing (2026-12-18, staging: nearest-open-shop order routing; design/glass unchanged). */
/* v243-live-driver-tracking: customer live driver map (OSM tiles + OSRM route, driverLoc/interpolation). */
const CNG_SW_CACHE = 'cng-shell-v252-map-smooth-no-buttons';
const CNG_IMG_CACHE = 'cng-img-v21n';
const CNG_SHELL = ['./', './index.html', './manifest.json', './icon-192.png', './icon-512.png', './icon-512-maskable.png', './cag-logo-circle.png', './cag-badge-circle.png', './assistant-character.png', './intro-name.svg', './track-logo.svg', './track-scooter.svg'];
const CNG_STATIC = ['manifest.json', 'icon-192.png', 'icon-512.png', 'icon-512-maskable.png', 'assistant-character.png'];
/* Audit fix 2026-12-16 (bug 24): cache ONLY ok responses (an error page must
   never become the offline shell), image cache expires (30 days) and is
   capped, old image caches are purged on activate.
   Re-audit fix 2026-12-16 (bug 24/N4): cache bumped v82-auditfix ->
   v83-reauditfix. Opaque no-cors ImgBB responses carry no readable
   headers/status, so the x-cng-cached-at stamp cannot be written into
   them and they used to look expired on every load (refetch every time).
   Their cache time now lives in a tiny sidecar meta cache keyed by image
   URL; freshness checks the stamp header first, then the sidecar, and
   the same 30-day expiry is enforced either way. */
const CNG_IMG_META_CACHE = 'cng-img-meta-v1';
const CNG_IMG_MAX_ENTRIES = 220;
const CNG_IMG_MAX_AGE_MS = 30 * 24 * 3600 * 1000;
function cngStamped(res) {
  try {
    var headers = new Headers(res.headers);
    headers.set('x-cng-cached-at', String(Date.now()));
    return new Response(res.clone().body, { status: res.status, statusText: res.statusText, headers: headers });
  } catch (e) { return res.clone(); }
}
function cngImgFresh(res) {
  try {
    var at = Number(res.headers.get('x-cng-cached-at') || 0);
    return !!at && (Date.now() - at) < CNG_IMG_MAX_AGE_MS;
  } catch (e) { return false; }
}
/* Sidecar timestamp for opaque responses (and a backup for stamped
   ones): one tiny text entry per image URL in CNG_IMG_META_CACHE. */
function cngImgMetaFresh(req) {
  return caches.open(CNG_IMG_META_CACHE).then(function (mc) {
    return mc.match(req.url);
  }).then(function (hit) {
    if (!hit) return false;
    return hit.text().then(function (t) {
      var at = Number(t || 0);
      return !!at && (Date.now() - at) < CNG_IMG_MAX_AGE_MS;
    });
  }).catch(function () { return false; });
}
function cngImgMetaPut(req) {
  return caches.open(CNG_IMG_META_CACHE).then(function (mc) {
    return mc.put(req.url, new Response(String(Date.now())));
  }).catch(function () {});
}
function cngImgMetaDelete(url) {
  return caches.open(CNG_IMG_META_CACHE).then(function (mc) {
    return mc.delete(url);
  }).catch(function () {});
}
function cngTrimImgCache(c) {
  return c.keys().then(function (keys) {
    var excess = keys.length - CNG_IMG_MAX_ENTRIES;
    if (excess <= 0) return;
    return Promise.all(keys.slice(0, excess).map(function (k) {
      return c.delete(k).then(function () { return cngImgMetaDelete(k.url); });
    }));
  }).catch(function () {});
}
function cngPutImg(c, req, res) {
  return c.delete(req).catch(function () {}).then(function () {
    return c.put(req, cngStamped(res));
  }).then(function () {
    /* Stamp the sidecar only after the image itself is stored, so a
       failed put never leaves a fresh timestamp for a missing image.
       For opaque responses this sidecar is the only timestamp. */
    return cngImgMetaPut(req);
  }).then(function () { return cngTrimImgCache(c); }).catch(function () {});
}

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(CNG_SW_CACHE).then(function (c) {
      /* Cache each shell file on its own and only when ok; the page itself
         is required — if it cannot be fetched ok, fail the install and
         keep the previous worker/cache instead of activating an empty or
         error-page shell. */
      return Promise.all(CNG_SHELL.map(function (url) {
        return fetch(url,{cache:'reload'}).then(function (res) {
          if (!res || !res.ok) {
            if (url === './index.html' || url === './') throw new Error('shell fetch not ok: ' + url);
            return;
          }
          return c.put(url, res);
        }).catch(function (err) {
          if (url === './index.html' || url === './') throw err;
        });
      }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) {
        return (k.indexOf('cng-shell-') === 0 && k !== CNG_SW_CACHE) ||
               (k.indexOf('cng-img-') === 0 && k !== CNG_IMG_CACHE && k !== CNG_IMG_META_CACHE);
      }).map(function (k) { return caches.delete(k); }));
    }).then(function () {
      return caches.open(CNG_IMG_CACHE).then(cngTrimImgCache).catch(function () {});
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
  if ((url.hostname === 'i.ibb.co' || url.hostname === 'res.cloudinary.com') && req.destination === 'image') {
    e.respondWith(
      caches.open(CNG_IMG_CACHE).then(function (c) {
        return c.match(req, { ignoreVary: true }).then(function (hit) {
          if (hit && cngImgFresh(hit)) return hit;
          /* Opaque hit has no stamp header: fall back to its sidecar
             timestamp before deciding it is expired. Entries cached
             before v83 have no sidecar, so they refetch once, get one,
             and are cache-served from then on until the 30-day expiry. */
          var metaCheck = hit ? cngImgMetaFresh(req) : Promise.resolve(false);
          return metaCheck.then(function (metaFresh) {
            if (hit && metaFresh) return hit;
            return fetch(req).then(function (res) {
              if (res && (res.ok || res.type === 'opaque')) cngPutImg(c, req, res);
              return (res && (res.ok || res.type === 'opaque')) ? res : (hit || res);
            }).catch(function () {
              if (hit) return hit; /* expired copy beats no picture offline */
              throw new Error('image fetch failed');
            });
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
            if (res && res.ok) { var copy = res.clone(); c.put(req, copy).catch(function () {}); }
            return res;
          });
        });
      })
    );
    return;
  }
  if (url.origin !== self.location.origin) return; // Firebase data / wa.me / Cloudinary: never touch
  if (req.mode === 'navigate') {
    // App page: fresh from network when possible (updates show), but NEVER
    // sit on a white blank page waiting for a slow network (v157: Mohammed
    // Brave 2026-12-18 white page, progress bar crawling). If the network
    // page has not answered in 3s and a cached shell exists, open the cached
    // shell at once and refresh the cache in the background.
    var netFetch = fetch(req,{cache:'reload'}).then(function (res) {
      if (res && res.ok) {
        var copy = res.clone();
        caches.open(CNG_SW_CACHE).then(function (c) { c.put('./index.html', copy); }).catch(function () {});
        return res;
      }
      return caches.match('./index.html').then(function (hit) { return hit || res; });
    }).catch(function () { return caches.match('./index.html'); });
    e.respondWith(
      Promise.race([
        netFetch,
        new Promise(function (resolve) {
          setTimeout(function () {
            caches.match('./index.html').then(function (hit) { if (hit) resolve(hit); });
          }, 1500);
        })
      ])
    );
    return;
  }
  var name = url.pathname.split('/').pop();
  if (CNG_STATIC.indexOf(name) !== -1) {
    // Manifest + icons: cache first, refresh in the background.
    e.respondWith(
      caches.match(req).then(function (hit) {
        var net = fetch(req).then(function (res) {
          if (res && res.ok) {
            var copy = res.clone();
            caches.open(CNG_SW_CACHE).then(function (c) { c.put(req, copy); }).catch(function () {});
            return res;
          }
          return hit || res;
        }).catch(function () { return hit; });
        return hit || net;
      })
    );
  }
  // Everything else same-origin: let the browser handle it (no interception).
});

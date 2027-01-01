/* Batch imgcache — Cup And Go MENU service worker (scope /menu/).
   Caches the menu page (network-first, so updates show; cached shell offline)
   and the ImgBB product images (cache-first). i.ibb.co answers
   `Cache-Control: public, no-cache, must-revalidate`, so without this the
   browser re-asks the server for EVERY menu picture on EVERY load. First load
   downloads + stores the pictures, later loads serve them from this cache
   instantly with NO network request.
   NEVER intercepts Firebase, wa.me, Cloudinary or any other origin — the menu
   still reads products/settings from Firebase exactly as before.
   NOTE: the repo-root sw.js also caches images for the site; this menu SW wins
   for /menu/ pages (more specific scope) and uses its own cache cng-menu-v24-auditfix. */
const CNG_MENU_CACHE = 'cng-menu-v24-auditfix';
const CNG_MENU_SHELL = ['./', './index.html'];

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(CNG_MENU_CACHE).then(function (c) { return c.addAll(CNG_MENU_SHELL); }).catch(function () {})
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k.indexOf('cng-menu-') === 0 && k !== CNG_MENU_CACHE; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url;
  try { url = new URL(req.url); } catch (err) { return; }
  // ImgBB product images (icon / imageHD / logo / banners): cache-first.
  if ((url.hostname === 'i.ibb.co' || url.hostname === 'res.cloudinary.com') && req.destination === 'image') {
    e.respondWith(
      caches.open(CNG_MENU_CACHE).then(function (c) {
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
  if (url.origin !== self.location.origin) return; // Firebase / wa.me / Cloudinary: never touch
  if (req.mode === 'navigate') {
    // Menu page: fresh from the network when possible (so updates show), cached shell offline.
    e.respondWith(
      fetch(req).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(CNG_MENU_CACHE).then(function (c) { c.put('./index.html', copy); }).catch(function () {});
        }
        return res;
      }).catch(function () { return caches.match('./index.html'); })
    );
    return;
  }
  // Everything else same-origin: let the browser handle it (no interception).
});

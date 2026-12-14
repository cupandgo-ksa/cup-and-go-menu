/* Cup and Go Mobile POS — PWA service worker (preview build, v1.0.41 shell).
 *
 * Caches ONLY the static app shell listed below, same-origin.
 * NEVER caches Firebase / API / live data:
 *  - every cross-origin request (Firebase RTDB, identitytoolkit,
 *    securetoken, Drive, ...) bypasses this worker entirely;
 *  - non-GET requests are never intercepted;
 *  - requests with an Authorization header are never intercepted;
 *  - no-store / private / non-200 responses are never stored.
 * HTML + JS + manifest are network-first so a new deploy is picked up
 * on the next launch/reload; the cached copy is only the offline
 * fallback. Images/icons are cache-first (they change rarely).
 * Bump CACHE_VERSION on every PWA deploy so old shells are dropped.
 */
'use strict';

var CACHE_VERSION = 'cng-pos-pwa-v1.0.41-1';

var APP_SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './pwa.js',
  './adapter.js',
  './admin-ui.js',
  './config.js',
  './live-client.js',
  './native-http.js',
  './payment-core.js',
  './products.js',
  './assets/categories.js',
  './assets/qrcode.js',
  './assets/header-logo.png',
  './assets/intro-building.webp',
  './assets/login-logo.webp',
  './shared/auth.js',
  './shared/firebase-transport.js',
  './shared/master.js',
  './shared/mobile-client.js',
  './shared/queue-core.js',
  './shared/schema.js',
  './shared/stock-receive.js',
  './shared/owner-report.js',
  './shared/transport.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_VERSION)
      .then(function (cache) { return cache.addAll(APP_SHELL); })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (key) {
        if (key !== CACHE_VERSION) return caches.delete(key);
        return null;
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

function isCacheableResponse(response) {
  if (!response || response.status !== 200 || response.type === 'opaque') return false;
  var cc = (response.headers.get('Cache-Control') || '').toLowerCase();
  return cc.indexOf('no-store') === -1 && cc.indexOf('private') === -1;
}

function putInCache(request, response) {
  if (!isCacheableResponse(response)) return Promise.resolve();
  var copy = response.clone();
  return caches.open(CACHE_VERSION).then(function (cache) {
    return cache.put(request, copy);
  }).catch(function () { /* quota etc. — offline shell is best-effort */ });
}

/* Network-first: fresh HTML/JS whenever online (updates arrive),
   cached shell only when the network fails (offline launch). */
function networkFirst(event) {
  var request = event.request;
  return fetch(request, { cache: 'no-cache' }).then(function (response) {
    event.waitUntil(putInCache(request, response));
    return response;
  }).catch(function () {
    return caches.match(request, { ignoreSearch: true }).then(function (cached) {
      if (cached) return cached;
      if (request.mode === 'navigate') {
        return caches.match('./index.html', { ignoreSearch: true });
      }
      return Response.error();
    });
  });
}

/* Cache-first for images/icons, refreshed in the background. */
function cacheFirst(event) {
  var request = event.request;
  return caches.match(request, { ignoreSearch: true }).then(function (cached) {
    var network = fetch(request).then(function (response) {
      event.waitUntil(putInCache(request, response));
      return response;
    }).catch(function () { return cached || Response.error(); });
    return cached || network;
  });
}

self.addEventListener('fetch', function (event) {
  var request = event.request;

  /* Live data is never intercepted: writes, auth'd calls, and every
     cross-origin request (Firebase/API) go straight to the network. */
  if (request.method !== 'GET') return;
  if (request.headers.has('Authorization')) return;

  var url;
  try { url = new URL(request.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return;

  /* Only this app's scope (/pos/ in production) is handled; the rest
     of cupandgoksa.com (website, menu, customer app, admin) is not. */
  var scopePath = new URL(self.registration.scope).pathname;
  if (url.pathname.indexOf(scopePath) !== 0) return;

  var isImage = /\.(?:png|jpe?g|webp|gif|svg|ico)$/i.test(url.pathname);
  event.respondWith(isImage ? cacheFirst(event) : networkFirst(event));
});

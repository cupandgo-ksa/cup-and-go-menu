/* Cup and Go Mobile POS — native HTTP bridge adapter (Android APK only).
 *
 * Why: inside the APK the page runs from file:///android_asset, and on
 * Mohammed's phone WebView fetch() to Firebase throws even with WiFi on
 * (pairing showed "phone offline", no request ever reached Firebase).
 * The Android side (MainActivity AppBridge.httpRequest) does the HTTPS
 * request with HttpURLConnection instead — no CORS, no file:// origin —
 * and calls window.__cngHttpCallback(id, json) with the result.
 *
 * This adapter turns that bridge into a fetch-compatible function for
 * FirebaseTransport's fetchFn: same (url, {method, headers, body}) in,
 * Promise of {ok, status, headers:{get(name)}, text(), json()} out.
 * Headers (incl. X-Firebase-ETag / if-match), status and body are
 * preserved exactly, so ETag create-only writes keep working.
 *
 * Safety: only Firebase hosts over HTTPS are allowed, here and again in
 * native code. Anything else rejects immediately with a clear reason.
 * In a plain browser / on the shop computer there is no bridge, so
 * live-client keeps using the normal fetch unchanged.
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.CNGNativeHttp = api;
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
  'use strict';

  /* Identity Toolkit, securetoken refresh, RTDB. Nothing else. */
  var ALLOWED_HOSTS = [
    'identitytoolkit.googleapis.com',
    'securetoken.googleapis.com',
    'drive.usercontent.google.com',
    'drive.google.com'
  ];
  function hostAllowed(host) {
    host = String(host || '').toLowerCase();
    if (ALLOWED_HOSTS.indexOf(host) > -1) return true;
    return /\.firebaseio\.com$/.test(host) ||
           /\.firebasedatabase\.app$/.test(host);
  }
  function parseUrl(url) {
    var m = String(url || '').match(/^https:\/\/([^\/:?#]+)(?::\d+)?(?:[\/?#]|$)/i);
    return m ? { host: m[1].toLowerCase() } : null;
  }

  var seq = 0;
  var pending = {};   // id -> {resolve, reject, timer}

  /* Native side calls this (evaluateJavascript) with a JSON string:
     {status, headers:{name:value,...}, body} or {error:"..."}. */
  function onCallback(id, json) {
    var p = pending[id];
    if (!p) return;               // timed out already; ignore late reply
    delete pending[id];
    clearTimeout(p.timer);
    var data;
    try { data = JSON.parse(json); }
    catch (e) { p.reject(new Error('native-http: bad bridge reply')); return; }
    if (data && data.error) {
      var err = new Error(String(data.error));
      err.code = 'native-http';
      p.reject(err);
      return;
    }
    var headers = {};
    Object.keys((data && data.headers) || {}).forEach(function (k) {
      headers[k.toLowerCase()] = data.headers[k];
    });
    var body = (data && data.body != null) ? String(data.body) : '';
    var status = Number(data && data.status) || 0;
    p.resolve({
      ok: status >= 200 && status < 300,
      status: status,
      headers: { get: function (name) {
        var v = headers[String(name || '').toLowerCase()];
        return v === undefined ? null : v;
      } },
      text: function () { return Promise.resolve(body); },
      json: function () {
        try { return Promise.resolve(JSON.parse(body)); }
        catch (e) { return Promise.reject(e); }
      }
    });
  }
  root.__cngHttpCallback = onCallback;

  function isAvailable(bridge) {
    bridge = bridge || root.CupGoApp;
    return !!(bridge && typeof bridge.httpRequest === 'function');
  }

  /* bridge: CupGoApp (or a mock in tests). opts.timeoutMs default 30s —
     native connect/read timeouts are shorter, this is the outer guard so
     a lost callback can never hang pairing/orders forever. */
  function createFetch(bridge, opts) {
    opts = opts || {};
    var timeoutMs = opts.timeoutMs || 30000;
    return function nativeFetch(url, init) {
      init = init || {};
      var parsed = parseUrl(url);
      if (!parsed || !hostAllowed(parsed.host)) {
        var e = new Error('native-http: host not allowed: ' +
          (parsed ? parsed.host : String(url).slice(0, 60)));
        e.code = 'native-http';
        return Promise.reject(e);
      }
      var id = 'h' + (++seq) + '-' + Date.now();
      return new Promise(function (resolve, reject) {
        var timer = setTimeout(function () {
          delete pending[id];
          var err = new Error('native-http: timeout after ' +
            Math.round(timeoutMs / 1000) + 's (' + parsed.host + ')');
          err.code = 'native-http';
          reject(err);
        }, timeoutMs);
        pending[id] = { resolve: resolve, reject: reject, timer: timer };
        try {
          bridge.httpRequest(id, String(init.method || 'GET').toUpperCase(),
            String(url), JSON.stringify(init.headers || {}),
            init.body == null ? null : String(init.body));
        } catch (e2) {
          delete pending[id];
          clearTimeout(timer);
          var err2 = new Error('native-http: bridge call failed: ' +
            (e2 && e2.message || e2));
          err2.code = 'native-http';
          reject(err2);
        }
      });
    };
  }

  return { createFetch: createFetch, isAvailable: isAvailable,
           hostAllowed: hostAllowed, _onCallback: onCallback };
});

/* Cup and Go Mobile POS — PWA layer (web build only).
 * Loaded after live-client.js / admin-ui.js. In the Android APK the
 * native bridge (window.CupGoApp) exists and this file does nothing.
 * Jobs: register the service worker, and show a small dismissible
 * "Add to Home Screen" hint on iPhone/iPad Safari only (iOS has no
 * install prompt). Pairing + PIN are unchanged: this layer grants
 * no access and holds no shop data.
 */
(function () {
  'use strict';
  if (window.CupGoApp) return; /* native APK — not a PWA */
  window.CNG_PWA = { isPwa: true };

  /* ---- service worker: app shell only, see sw.js ---- */
  if ('serviceWorker' in navigator &&
      (location.protocol === 'https:' ||
       location.hostname === 'localhost' ||
       location.hostname === '127.0.0.1')) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js', { scope: './' })
        .catch(function () { /* offline shell is best-effort */ });
    });
  }

  /* ---- iOS Safari install hint ---- */
  var DISMISS_KEY = 'cng_pwa_install_dismissed';
  function isIos() {
    var ua = navigator.userAgent || '';
    return /iPhone|iPad|iPod/i.test(ua) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }
  function isSafari() {
    var ua = navigator.userAgent || '';
    /* Chrome/Firefox/Edge/Opera on iOS cannot Add to Home Screen
       as a standalone app the same way — hint is Safari-only. */
    return /Safari/i.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|OPT\//i.test(ua);
  }
  function isStandalone() {
    return navigator.standalone === true ||
      (window.matchMedia &&
       window.matchMedia('(display-mode: standalone)').matches);
  }
  function dismissed() {
    try { return localStorage.getItem(DISMISS_KEY) === '1'; }
    catch (e) { return false; }
  }

  function showHint() {
    if (!isIos() || !isSafari() || isStandalone() || dismissed()) return;
    if (document.getElementById('cngPwaHint')) return;
    var ar = document.documentElement.lang === 'ar' ||
      document.documentElement.dir === 'rtl';
    var bar = document.createElement('div');
    bar.id = 'cngPwaHint';
    bar.setAttribute('role', 'note');
    bar.style.cssText =
      'position:fixed;left:12px;right:12px;z-index:500;' +
      'bottom:calc(12px + env(safe-area-inset-bottom));' +
      'max-width:406px;margin:0 auto;display:flex;align-items:center;gap:10px;' +
      'background:#4a0d1b;color:#fff;border:1px solid #c9a227;border-radius:16px;' +
      'padding:11px 13px;box-shadow:0 14px 34px rgba(58,13,21,.4);' +
      'font:600 13px/1.45 Arial,Helvetica,sans-serif';
    var text = document.createElement('span');
    text.style.flex = '1';
    text.textContent = ar
      ? 'لتثبيت التطبيق: اضغط زر المشاركة ثم «إضافة إلى الشاشة الرئيسية»، ثم افتح الأيقونة واربط الهاتف داخلها.'
      : 'Install: tap Share, then “Add to Home Screen”, then open the icon and pair inside it.';
    var close = document.createElement('button');
    close.type = 'button';
    close.textContent = '✕';
    close.setAttribute('aria-label', ar ? 'إغلاق' : 'Dismiss');
    close.style.cssText =
      'flex:0 0 auto;width:32px;height:32px;border-radius:50%;' +
      'border:1px solid rgba(255,255,255,.4);background:transparent;' +
      'color:#fff;font-size:14px;font-weight:900;cursor:pointer';
    close.onclick = function () {
      try { localStorage.setItem(DISMISS_KEY, '1'); } catch (e) {}
      bar.remove();
    };
    bar.appendChild(text);
    bar.appendChild(close);
    document.body.appendChild(bar);
  }

  /* After the intro (3.2s) so the hint never covers it. */
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      setTimeout(showHint, 3600);
    });
  } else {
    setTimeout(showHint, 3600);
  }
})();

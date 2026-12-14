/* Cup and Go Mobile POS — PIN verifiers, lockout, pairing codes, device bundle.
   Browser + Node (WebCrypto). Raw PINs are NEVER stored or sent: only salted
   PBKDF2 verifiers exist, delivered to a paired phone inside an ECDH+AES-GCM
   encrypted bundle (posDeviceBundles), never in the readable catalog.
   The PIN is a local role gate; online authorization is Firebase Auth
   (staff/device/computer identities) + RTDB rules registry. See
   firebase/01-ARCHITECTURE-AUTH-PAIRING.md (Spark Path B, hardened). */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.CNGPosAuth = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const subtle = () => {
    const c = (typeof crypto !== 'undefined') ? crypto : null;
    if (!c || !c.subtle) throw new Error('WebCrypto unavailable on this device');
    return c;
  };
  const enc = new TextEncoder(), dec = new TextDecoder();
  const b64 = buf => {
    const bytes = new Uint8Array(buf); let s = '';
    bytes.forEach(x => { s += String.fromCharCode(x); });
    return (typeof btoa === 'function') ? btoa(s) : Buffer.from(s, 'binary').toString('base64');
  };
  const unb64 = s => {
    const bin = (typeof atob === 'function') ? atob(s) : Buffer.from(s, 'base64').toString('binary');
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  };
  const hex = buf => [...new Uint8Array(buf)].map(x => x.toString(16).padStart(2, '0')).join('');
  function randomBytes(n) { const a = new Uint8Array(n); subtle().getRandomValues(a); return a; }
  /* Long random credential for staff/device/computer Auth accounts.
     Generated at setup, stored only in secure storage, never typed daily. */
  function generateSecret(chars) {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
    const a = randomBytes(chars || 40);
    return [...a].map(x => alphabet[x % alphabet.length]).join('');
  }
  function timingSafeEqual(a, b) {
    a = String(a); b = String(b);
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return diff === 0;
  }
  async function sha256Hex(text) {
    return hex(await subtle().subtle.digest('SHA-256', enc.encode(String(text))));
  }

  /* ---- PIN verifiers: {staffId,uid,name,role,algo,salt,hash,iterations,version,active}
     Computer creates these from the master Users/PINs; phone only verifies. */
  const DEFAULT_ITERATIONS = 310000;
  async function derivePin(pin, saltB64, iterations) {
    const key = await subtle().subtle.importKey('raw', enc.encode(String(pin)), 'PBKDF2', false, ['deriveBits']);
    const bits = await subtle().subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-256', salt: unb64(saltB64), iterations }, key, 256);
    return b64(bits);
  }
  async function createPinVerifier(input) {
    const salt = b64(randomBytes(16));
    const iterations = input.iterations || DEFAULT_ITERATIONS;
    return {
      staffId: input.staffId, uid: input.uid, name: input.name, role: input.role,
      algo: 'PBKDF2-HMAC-SHA256', salt, iterations,
      hash: await derivePin(input.pin, salt, iterations),
      version: input.version || 1, active: input.active !== false
    };
  }
  async function verifyPin(pin, verifiers) {
    for (const v of (verifiers || [])) {
      if (!v || v.active === false) continue;
      const hash = await derivePin(pin, v.salt, v.iterations || DEFAULT_ITERATIONS);
      if (timingSafeEqual(hash, v.hash)) return v;
    }
    return null;
  }
  /* Duplicate active PINs break role resolution — computer must reject. */
  async function assertNoDuplicatePins(entries) { // [{name,pin,active}]
    const seen = [];
    for (const e of entries) {
      if (e.active === false) continue;
      if (seen.some(s => timingSafeEqual(s.pin, e.pin)))
        throw new Error('Duplicate PIN for ' + e.name + ' — every active user needs a different PIN');
      seen.push(e);
    }
    return true;
  }

  /* ---- Lockout ladder: 5 wrong -> 30s, doubling; 10 wrong -> 15min.
     State must live in secure/Keystore-backed storage on the phone. ---- */
  function lockoutCheck(state, now) {
    now = now || Date.now();
    if (state && state.lockedUntil && now < state.lockedUntil)
      return { locked: true, retryAfterMs: state.lockedUntil - now };
    return { locked: false, retryAfterMs: 0 };
  }
  function lockoutFailure(state, now) {
    now = now || Date.now();
    const fails = ((state && state.fails) || 0) + 1;
    let lockedUntil = 0;
    if (fails >= 10) lockedUntil = now + 15 * 60 * 1000;
    else if (fails >= 5) lockedUntil = now + Math.min(30 * 1000 * Math.pow(2, fails - 5), 15 * 60 * 1000);
    return { fails, lockedUntil, lastFailAt: now };
  }
  const lockoutSuccess = () => ({ fails: 0, lockedUntil: 0, lastFailAt: 0 });

  /* ---- One-time pairing code (computer generates, Admin approves) ----
     Plain code is shown once as QR + 8 digits, never stored in RTDB.
     Phone proves knowledge by sending sha256('cng-pair:'+code); computer
     compares against its local hash before approval. 10-min, single use. */
  function generatePairingCode() {
    const a = randomBytes(4);
    const n = ((a[0] << 24) >>> 0) + (a[1] << 16) + (a[2] << 8) + a[3];
    return String(n % 100000000).padStart(8, '0');
  }
  const pairingCodeHash = code => sha256Hex('cng-pair:' + String(code).replace(/\D/g, ''));
  function pairingQrPayload(input) {
    return JSON.stringify({ v: 1, kind: 'cupandgo-mobile-pos-pairing', shopId: input.shopId,
      code: input.code, expiresAt: input.expiresAt, computerUid: input.computerUid || null });
  }
  function parsePairingQr(text) {
    try {
      const o = JSON.parse(text);
      if (o && o.kind === 'cupandgo-mobile-pos-pairing' && /^\d{8}$/.test(o.code)) return o;
    } catch (e) { /* fall through */ }
    const digits = String(text || '').replace(/\D/g, '');
    return digits.length === 8 ? { v: 1, kind: 'cupandgo-mobile-pos-pairing', code: digits } : null;
  }

  /* ---- Encrypted device bundle (ECDH P-256 + AES-GCM-256) ----
     Phone generates keypair at pairing; private key stays in secure storage.
     Computer encrypts {pinVerifiers, staff credentials, computerUid,...} to
     the phone public key. RTDB holds ciphertext only. */
  async function generateDeviceKeyPair() {
    const kp = await subtle().subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey']);
    return {
      publicKeyJwk: await subtle().subtle.exportKey('jwk', kp.publicKey),
      privateKeyJwk: await subtle().subtle.exportKey('jwk', kp.privateKey)
    };
  }
  async function fingerprint(publicKeyJwk) {
    const h = await sha256Hex(JSON.stringify({ x: publicKeyJwk.x, y: publicKeyJwk.y }));
    return h.slice(0, 8).toUpperCase();
  }
  async function bundleKey(privateOrPublic, peerJwk, usages) {
    const mine = privateOrPublic;
    const peer = await subtle().subtle.importKey('jwk', peerJwk,
      { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    return subtle().subtle.deriveKey({ name: 'ECDH', public: peer }, mine,
      { name: 'AES-GCM', length: 256 }, false, usages);
  }
  async function encryptBundle(plainObject, phonePublicKeyJwk) {
    const eph = await subtle().subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey']);
    const key = await bundleKey(eph.privateKey, phonePublicKeyJwk, ['encrypt']);
    const iv = randomBytes(12);
    const ct = await subtle().subtle.encrypt({ name: 'AES-GCM', iv }, key,
      enc.encode(JSON.stringify(plainObject)));
    return {
      ciphertext: b64(ct), iv: b64(iv),
      epk: JSON.stringify(await subtle().subtle.exportKey('jwk', eph.publicKey))
    };
  }
  async function decryptBundle(bundle, phonePrivateKeyJwk) {
    const priv = await subtle().subtle.importKey('jwk', phonePrivateKeyJwk,
      { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveKey']);
    const key = await bundleKey(priv, JSON.parse(bundle.epk), ['decrypt']);
    const pt = await subtle().subtle.decrypt(
      { name: 'AES-GCM', iv: unb64(bundle.iv) }, key, unb64(bundle.ciphertext));
    return JSON.parse(dec.decode(pt));
  }

  return { generateSecret, sha256Hex, timingSafeEqual, createPinVerifier, verifyPin,
    assertNoDuplicatePins, lockoutCheck, lockoutFailure, lockoutSuccess,
    generatePairingCode, pairingCodeHash, pairingQrPayload, parsePairingQr,
    generateDeviceKeyPair, fingerprint, encryptBundle, decryptBundle,
    DEFAULT_ITERATIONS };
});

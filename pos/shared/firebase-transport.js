/* Cup and Go Mobile POS — Firebase transport (Spark-compatible, no SDK).
   Plain HTTPS REST: Identity Toolkit for Auth, RTDB REST for data, ETag
   conditional writes for create-only submit + claim-once. Works in the APK
   WebView, Electron shop computer and Node tests (inject fetchFn).
   No Cloud Functions, no Blaze. Authorization is RTDB rules + registry;
   this client only stamps identity fields the rules verify.
   Config (public identifiers only, no secrets):
     { apiKey, databaseURL, shopId, computerUid?, fetchFn?,
       secureStore?: {load(k),save(k,v)}  // Keystore/safeStorage wrapper;
                                          // refresh token lives here only
       identity?: {uid, staffId, deviceId, role, verifierVersion} }
   Daily PIN is never sent here. Staff/device/computer sign in with long
   random passwords generated at setup (shared/auth.js generateSecret). */
(function (root, factory) {
  const deps = (typeof module === 'object' && module.exports)
    ? [require('./schema.js'), require('./auth.js')]
    : [root.CNGPosSchema, root.CNGPosAuth];
  const api = factory(deps[0], deps[1]);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.CNGPosFirebase = api;
})(typeof self !== 'undefined' ? self : this, function (Schema, Auth) {
  'use strict';
  const P = Schema.PATHS;
  const clone = o => JSON.parse(JSON.stringify(o));
  const SERVER_TS = { '.sv': 'timestamp' };

  class OfflineError extends Error {
    /* Keep the real cause in the message (e.g. native bridge
       UnknownHostException / timeout) so the pair screen shows why,
       not just "phone offline". code stays 'offline': queue retry
       behaviour is unchanged. */
    constructor(side, cause) {
      super((side || 'firebase') + ' offline' +
        (cause && cause.message ? ': ' + cause.message : ''));
      this.code = 'offline'; this.side = side; this.cause = cause || null;
    }
  }
  class PermissionError extends Error {
    constructor(path) { super('Permission denied: ' + path); this.code = 'permission-denied'; this.path = path; }
  }

  function stripNulls(o) {
    if (Array.isArray(o)) return o.map(stripNulls);
    if (o && typeof o === 'object') {
      const out = {};
      Object.keys(o).forEach(k => { if (o[k] !== null && o[k] !== undefined) out[k] = stripNulls(o[k]); });
      return out;
    }
    return o;
  }
  function canonical(o) {
    if (Array.isArray(o)) return '[' + o.map(canonical).join(',') + ']';
    if (o && typeof o === 'object')
      return '{' + Object.keys(o).sort().map(k => JSON.stringify(k) + ':' + canonical(o[k])).join(',') + '}';
    return JSON.stringify(o);
  }
  const payloadHash = obj => Auth.sha256Hex(canonical(stripNulls(obj)));

  class FirebaseTransport {
    constructor(config) {
      config = config || {};
      if (!config.apiKey || !config.databaseURL)
        throw new Error('FirebaseTransport config required: {apiKey, databaseURL} (public identifiers, set at deployment)');
      this.apiKey = config.apiKey;
      this.databaseURL = String(config.databaseURL).replace(/\/$/, '');
      this.shopId = config.shopId || 'cup-and-go';
      /* Multi-shop namespace: explicit config wins, then a shop_*
         pairing/bundle id, then localStorage cng_shop_id. Shop 1
         ('cup-and-go' legacy / absent) = every path unchanged. */
      this.namespaceShopId = Schema.normalizeShopId(
        config.namespaceShopId ||
        (config.shopId && config.shopId !== 'cup-and-go'
          ? config.shopId : Schema.currentShopId()));
      this.computerUid = config.computerUid || null;
      this.fetchFn = config.fetchFn || ((...a) => fetch(...a));
      this.secureStore = config.secureStore || null;
      this.identity = config.identity || null;   // {uid,staffId,deviceId,role,verifierVersion}
      this.session = null;                        // {uid,email,idToken,refreshToken,expiresAt}
      this._sessionsByEmail = {};                 // alternating device/staff reuse, no re-sign-in
      this._authInflight = {};                    // single-flight per account+endpoint
      this._refreshInflight = {};
      this._authFail = {};                        // email -> {at,error} loop breaker
      this._pwBackoffUntil = 0; this._pwBackoffMs = 0;
      this._tokenBackoffUntil = 0; this._tokenBackoffMs = 0;
      try {
        const saved = this.secureStore && this.secureStore.load('cng_auth_backoff');
        if (saved) {
          this._pwBackoffUntil = Number(saved.pwUntil) || 0;
          this._pwBackoffMs = Number(saved.pwMs) || 0;
          this._tokenBackoffUntil = Number(saved.tokenUntil) || 0;
          this._tokenBackoffMs = Number(saved.tokenMs) || 0;
        }
      } catch (e) {}
      this.side = config.side || 'phone';
      this.timeoutMs = config.timeoutMs || 10000;
    }
    /* Rules cap resultCode at 60 chars. A JSON result like
       {"printed":true,"invoice":12345,"actorName":"..."} was
       truncated mid-string and never parsed on the phone, so the
       reprint ack (printed:true) was invisible and the phone sat
       on 'Received by shop' (live 2026-12-15). Encode the fields
       the phone actually reads, compactly, and parse them back. */
    static _encodeResultCode(result) {
      if (typeof result === 'string') return result.slice(0, 60);
      if (result && typeof result === 'object' &&
          result.printed !== undefined) {
        let out = 'printed=' + (result.printed ? '1' : '0');
        if (result.invoice != null) out += ';invoice=' + result.invoice;
        return out.slice(0, 60);
      }
      return String(JSON.stringify(result)).slice(0, 60);
    }
    static _parseResultCode(code) {
      if (typeof code !== 'string') return code;
      const m = code.match(/^printed=([01])(?:;invoice=(\d+))?$/);
      if (m) return { printed: m[1] === '1',
        invoice: m[2] ? Number(m[2]) : null };
      try { return JSON.parse(code); } catch (e) { return code; }
    }
    setIdentity(identity) { this.identity = identity; return this; }
    /* Single choke point for namespacing: _db + stream route every
       RTDB path (Schema.PATHS and every hardcoded pos-nodes/customerOrders/
       ownerReportsByDate/publicSettings/... literal in app, listener
       and mobile) through _ns. Shop 1 returns the path untouched. */
    _ns(path) { return Schema.nsPath(path, this.namespaceShopId); }
    setNamespaceShopId(id) {
      this.namespaceShopId = Schema.normalizeShopId(id);
      try {
        if (typeof localStorage !== 'undefined')
          localStorage.setItem('cng_shop_id', this.namespaceShopId);
      } catch (e) {}
      return this.namespaceShopId;
    }
    /* Live RTDB rules validate verifierVersion <= 100000, but computer
       verifiers historically carried Date.now() as version — every
       order/command write was permission-denied and stuck queued.
       Clamp deterministically into 1..100000 on the wire. */
    _wireVerifierVersion(v) {
      v = Math.floor(Number(v) || 1);
      if (v < 1) v = 1;
      return ((v - 1) % 100000) + 1;
    }
    _requireIdentity() {
      if (!this.identity || !this.identity.uid) throw new Error('identity-required: sign in + setIdentity first');
      return this.identity;
    }
    /* Staff-stamped writes must run under the STAFF token, never the
       paired-device token (live 2026-12-16 20:55: header green on the
       device session, order/command writes permission-denied and
       mislabelled 'No internet'). transport.session is global and
       presence/bundle work alternates device<->staff, so before a
       submit adopt the cached session whose uid === identity.uid
       (memory cache first, then the secure-store legacy slot);
       refresh it if expired. No matching staff session = distinct
       auth error, NEVER a device-token write. */
    async _requireIdentitySession() {
      const id = this._requireIdentity();
      const candidates = [this.session]
        .concat(Object.values(this._sessionsByEmail || {}));
      let sess = candidates.find(x => x && x.uid === id.uid &&
        (x.idToken || x.refreshToken)) || null;
      if (!sess && this.secureStore) {
        const saved = this.secureStore.load('cng_firebase_session');
        if (saved && saved.uid === id.uid &&
            (saved.idToken || saved.refreshToken))
          sess = { uid: saved.uid, email: saved.email || null,
            idToken: saved.idToken || null,
            refreshToken: saved.refreshToken || null,
            expiresAt: Number(saved.expiresAt) || 0 };
      }
      if (!sess) {
        const e = new Error('staff-session-required: staff sign-in ' +
          'not ready for ' + id.uid + ' (device session not used)');
        e.code = 'auth-identity-mismatch'; throw e;
      }
      this.session = sess;
      if (sess.email) this._sessionsByEmail[sess.email] = sess;
      if (!sess.idToken || Date.now() >= (sess.expiresAt || 0)) {
        if (!sess.refreshToken) {
          const e = new Error('staff-session-required: staff token ' +
            'expired for ' + id.uid);
          e.code = 'auth-identity-mismatch'; throw e;
        }
        await this._refreshWith(sess);
        if (!this.session || this.session.uid !== id.uid) {
          const e = new Error('staff-session-required: refreshed ' +
            'session uid mismatch for ' + id.uid);
          e.code = 'auth-identity-mismatch'; throw e;
        }
      }
      return this.session;
    }

    /* Every request is time-boxed: a hung fetch (dead Wi-Fi, captive
       portal, stalled socket) must surface as offline within seconds,
       never freeze the computer tick / heartbeat forever. */
    async _fetch(url, opts, timeoutMs) {
      opts = opts || {};
      const limit = timeoutMs || this.timeoutMs;
      let timer = null, raceTimer = null;
      if (typeof AbortController !== 'undefined' && !opts.signal) {
        const ctl = new AbortController();
        opts = Object.assign({}, opts, { signal: ctl.signal });
        timer = setTimeout(() => ctl.abort(), limit);
      }
      try {
        return await Promise.race([
          this.fetchFn(url, opts),
          new Promise((_, rej) => {
            raceTimer = setTimeout(() => {
              const e = new Error('request-timeout-' + limit + 'ms');
              e.code = 'timeout'; rej(e);
            }, limit + 2000);
          })
        ]);
      } finally {
        if (timer) clearTimeout(timer);
        if (raceTimer) clearTimeout(raceTimer);
      }
    }
    /* One slow/aborted request on weak shop internet must not declare
       the computer offline (live 2026-12-15 22:16: update downloaded
       fine, yet panel said waiting for internet / signal aborted).
       Retry ONCE after a short pause with a longer timeout; only a
       second failure is offline. All RTDB writes here are idempotent
       PUT/PATCH/DELETE or create-only, and auth POSTs are safe to
       repeat, so the retry can never duplicate a sale/print. */
    async _fetchRetry(url, opts, timeoutMs) {
      const limit = timeoutMs || this.timeoutMs;
      try {
        return await this._fetch(url, opts, limit);
      } catch (e) {
        const msg = String(e && e.message || e);
        if (!/abort|timeout|network|fetch|socket|ECONN|ETIMEDOUT/i.test(msg) &&
            !(e && (e.code === 'timeout' || e.name === 'AbortError')))
          throw e;
        await new Promise(r => setTimeout(r, 700));
        return this._fetch(url, opts, Math.max(limit * 2, 20000));
      }
    }

    /* ---------- Auth (Identity Toolkit REST) ---------- */
    /* Rate-limit guard (live 2026-12-16 01:26: TOO_MANY_ATTEMPTS_
       TRY_LATER, Shop computer offline, No data). Device<->staff
       session alternation + header/presence/restore retries each
       did a fresh password sign-in; Firebase locked the account.
       Now: valid session cached per account (memory + secure
       store, idToken included), refresh-token exchange instead of
       password sign-in, single-flight everywhere, failure loop
       breaker, and a persisted exponential backoff after a real
       TOO_MANY_ATTEMPTS — during backoff NO auth request leaves
       the phone, callers get a plain wait error with retryAfterMs
       and auto-recover when it expires. A brand-new device has no
       backoff/failure recorded, so first connect works first time. */
    _waitError(until) {
      const waitMs = Math.max(1000, until - Date.now());
      const mins = Math.max(1, Math.ceil(waitMs / 60000));
      const err = new Error('Please wait ' + mins +
        (mins === 1 ? ' minute' : ' minutes') + ', then tap Retry.');
      err.code = 'auth-rate-limited'; err.retryAfterMs = waitMs;
      return err;
    }
    _saveBackoff() {
      try {
        if (this.secureStore) this.secureStore.save('cng_auth_backoff', {
          pwUntil: this._pwBackoffUntil, pwMs: this._pwBackoffMs,
          tokenUntil: this._tokenBackoffUntil, tokenMs: this._tokenBackoffMs });
      } catch (e) {}
    }
    _noteRateLimit(kind) {
      if (kind === 'token') {
        this._tokenBackoffMs = Math.min(
          Math.max(this._tokenBackoffMs * 2, 60000), 15 * 60000);
        this._tokenBackoffUntil = Date.now() + this._tokenBackoffMs;
      } else {
        this._pwBackoffMs = Math.min(
          Math.max(this._pwBackoffMs * 2, 60000), 15 * 60000);
        this._pwBackoffUntil = Date.now() + this._pwBackoffMs;
      }
      this._saveBackoff();
      return this._waitError(kind === 'token'
        ? this._tokenBackoffUntil : this._pwBackoffUntil);
    }
    async _authPost(url, body) {
      const kind = url.includes('securetoken') ? 'token' : 'password';
      const until = kind === 'token' ? this._tokenBackoffUntil
        : this._pwBackoffUntil;
      if (Date.now() < until) throw this._waitError(until);
      let res;
      try {
        /* _fetchRetry: ONE retry on abort/timeout only (weak shop
           internet must not declare offline). Loops are stopped
           by cache/single-flight/backoff above, not here. */
        res = await this._fetchRetry(url + '?key=' + encodeURIComponent(this.apiKey), {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        });
      } catch (e) { throw new OfflineError(this.side, e); }
      const data = await Promise.race([res.json().catch(() => ({})),
        new Promise(r => setTimeout(() => r({}), this.timeoutMs + 2000))]);
      if (!res.ok) {
        const msg = (data.error && data.error.message) || ('auth-' + res.status);
        if (res.status === 429 || /TOO_MANY_ATTEMPTS/i.test(msg))
          throw this._noteRateLimit(kind);
        const err = new Error(msg); err.code = 'auth'; throw err;
      }
      if (kind === 'token') { this._tokenBackoffMs = 0; this._tokenBackoffUntil = 0; }
      else { this._pwBackoffMs = 0; this._pwBackoffUntil = 0; }
      this._saveBackoff();
      return data;
    }
    _saveSession(data, email) {
      this.session = {
        uid: data.localId || data.user_id, email: email || data.email || null,
        idToken: data.idToken || data.id_token,
        refreshToken: data.refreshToken || data.refresh_token,
        expiresAt: Date.now() + (Number(data.expiresIn || data.expires_in || 3600) - 60) * 1000
      };
      if (this.session.email)
        this._sessionsByEmail[this.session.email] = this.session;
      if (this.secureStore) {
        const saved = { uid: this.session.uid, email: this.session.email,
          idToken: this.session.idToken, expiresAt: this.session.expiresAt,
          refreshToken: this.session.refreshToken };
        this.secureStore.save('cng_firebase_session', saved);
        if (this.session.email)
          this.secureStore.save('cng_firebase_session:' + this.session.email, saved);
      }
      return { uid: this.session.uid, email: this.session.email };
    }
    _cachedSession(email) {
      let sess = (email && this._sessionsByEmail[email]) ||
        (this.session && (!email || this.session.email === email)
          ? this.session : null);
      if (!sess && this.secureStore) {
        let saved = email
          ? this.secureStore.load('cng_firebase_session:' + email) : null;
        if (!saved) {
          const legacy = this.secureStore.load('cng_firebase_session');
          if (legacy && (!email || legacy.email === email)) saved = legacy;
        }
        if (saved && (saved.refreshToken || saved.idToken))
          sess = { uid: saved.uid, email: saved.email || email,
            idToken: saved.idToken || null,
            refreshToken: saved.refreshToken || null,
            expiresAt: Number(saved.expiresAt) || 0 };
      }
      if (sess && sess.email) this._sessionsByEmail[sess.email] = sess;
      return sess;
    }
    async _refreshWith(sess) {
      const rkey = (sess && sess.email) || 'default';
      if (this._refreshInflight[rkey]) return this._refreshInflight[rkey];
      const work = (async () => {
        const d = await this._authPost('https://securetoken.googleapis.com/v1/token',
          { grant_type: 'refresh_token', refresh_token: sess.refreshToken });
        return this._saveSession(d, sess.email);
      })();
      this._refreshInflight[rkey] = work.then(
        r => { delete this._refreshInflight[rkey]; return r; },
        e => { delete this._refreshInflight[rkey]; throw e; });
      return this._refreshInflight[rkey];
    }
    async signIn(email, password) {
      const key = 'signIn:' + email;
      if (this._authInflight[key]) return this._authInflight[key];
      const work = (async () => {
        /* Valid cached session: zero network. Alternating device/
           staff accounts reuse each other's cached token instead
           of a fresh password sign-in every switch. */
        const cached = this._cachedSession(email);
        if (cached && cached.idToken &&
            cached.expiresAt > Date.now() + 60000) {
          this.session = cached;
          return { uid: cached.uid, email: cached.email, cached: true };
        }
        /* Refresh-token exchange (not password sign-in) when we
           have one: survives app restart / data-clear reconnect
           with the saved account, and still works while password
           sign-in is rate-locked. Only a dead refresh token falls
           through to ONE password attempt. */
        if (cached && cached.refreshToken) {
          try { return await this._refreshWith(cached); }
          catch (e) {
            if (e && (e.code === 'offline' ||
                e.code === 'auth-rate-limited')) throw e;
            /* invalid/expired refresh token: password path below */
          }
        }
        const fail = this._authFail[email];
        if (fail && Date.now() - fail.at < 10000) throw fail.error;
        try {
          const d = await this._authPost(
            'https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword',
            { email, password, returnSecureToken: true });
          delete this._authFail[email];
          return this._saveSession(d, email);
        } catch (e) {
          this._authFail[email] = { at: Date.now(), error: e };
          throw e;
        }
      })();
      this._authInflight[key] = work.then(
        r => { delete this._authInflight[key]; return r; },
        e => { delete this._authInflight[key]; throw e; });
      return this._authInflight[key];
    }
    /* Create an account (device account on phone; staff account from computer
       setup). Does NOT replace this transport's own session unless adopt. */
    async createAccount(email, password, adopt) {
      const key = 'signUp:' + email;
      if (this._authInflight[key]) return this._authInflight[key];
      const work = (async () => {
        const fail = this._authFail[email];
        if (fail && Date.now() - fail.at < 10000 &&
            !/EMAIL_EXISTS/i.test(String(fail.error.message || '')))
          throw fail.error;
        try {
          const d = await this._authPost(
            'https://identitytoolkit.googleapis.com/v1/accounts:signUp',
            { email, password, returnSecureToken: true });
          delete this._authFail[email];
          if (adopt) return this._saveSession(d, email);
          return { uid: d.localId, email };
        } catch (e) {
          this._authFail[email] = { at: Date.now(), error: e };
          throw e;
        }
      })();
      this._authInflight[key] = work.then(
        r => { delete this._authInflight[key]; return r; },
        e => { delete this._authInflight[key]; throw e; });
      return this._authInflight[key];
    }
    async restoreSession(email) {
      const cached = this._cachedSession(email || null);
      if (!cached) return null;
      if (cached.idToken && cached.expiresAt > Date.now() + 60000) {
        this.session = cached;
        return { uid: cached.uid, email: cached.email, cached: true };
      }
      if (!cached.refreshToken) return null;
      this.session = cached;
      return this._refreshWith(cached);
    }
    async _refresh() {
      if (!this.session || !this.session.refreshToken)
        throw new Error('not-signed-in');
      return this._refreshWith(this.session);
    }
    async _token() {
      if (!this.session) throw new Error('not-signed-in');
      if (Date.now() >= this.session.expiresAt) await this._refresh();
      return this.session.idToken;
    }
    signOut() {
      const emails = Object.keys(this._sessionsByEmail);
      this.session = null;
      this._sessionsByEmail = {};
      if (this.secureStore) {
        this.secureStore.save('cng_firebase_session', null);
        emails.forEach(e =>
          this.secureStore.save('cng_firebase_session:' + e, null));
      }
    }
    /* Computer-side staff password rotation (revoke/leaver): sign in as the
       staff account with the computer-held password, set a new one. The new
       password is then re-bundled to remaining paired phones only. */
    async rotateAccountPassword(email, oldPassword, newPassword) {
      const d = await this._authPost(
        'https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword',
        { email, password: oldPassword, returnSecureToken: true });
      await this._authPost('https://identitytoolkit.googleapis.com/v1/accounts:update',
        { idToken: d.idToken, password: newPassword, returnSecureToken: true });
      return { uid: d.localId, email };
    }

    /* ---------- RTDB REST ---------- */
    async _db(method, path, body, opts) {
      opts = opts || {};
      path = this._ns(path);
      /* Root multi-path PATCH (settings/<k> + publicSettings/<k>,
         shops/{id}/info + shopCodes/{hash}): rewrite each key the
         same way; shared/global keys stay exactly as written. */
      if (method === 'PATCH' && path === '' && body &&
          typeof body === 'object' && !Array.isArray(body)) {
        const rewritten = {};
        Object.keys(body).forEach(k => { rewritten[this._ns(k)] = body[k]; });
        body = rewritten;
      }
      const token = await this._token();
      let url = this.databaseURL + '/' + path + '.json?auth=' + encodeURIComponent(token);
      if (opts.query) Object.keys(opts.query).forEach(k => {
        url += '&' + k + '=' + encodeURIComponent(JSON.stringify(opts.query[k]));
      });
      const headers = { 'Content-Type': 'application/json' };
      if (opts.etag) headers['X-Firebase-ETag'] = 'true';
      if (opts.ifMatch) headers['if-match'] = opts.ifMatch;
      let res;
      try {
        res = await this._fetchRetry(url, { method, headers,
          body: body === undefined ? undefined : JSON.stringify(body) },
          opts.timeoutMs);
      } catch (e) { throw new OfflineError(this.side, e); }
      const text = await Promise.race([res.text(),
        new Promise((_, rej) => setTimeout(() => {
          const e = new Error('request-timeout-body');
          e.code = 'timeout'; rej(e);
        }, (opts.timeoutMs || this.timeoutMs) + 2000))]);
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
      if (res.status === 401 || res.status === 403) throw new PermissionError(path);
      return { status: res.status, ok: res.ok, data,
        etag: res.headers && res.headers.get ? res.headers.get('ETag') : null };
    }
    async _get(path, query) {
      const r = await this._db('GET', path, undefined, { query });
      if (!r.ok) throw new Error('GET ' + path + ' failed ' + r.status);
      return r.data;
    }
    /* Live RTDB stream (REST Server-Sent Events): Firebase pushes
       every change the moment it lands — no polling delay. Events:
       {type:'put'|'patch', path, data} where path is relative to the
       streamed node ('/' = whole node, '/<key>' = one record,
       '/<key>/<field>' = one field). Reconnects by itself with a
       fresh token (also before token expiry, so there is no gap);
       returns a close() function. Callers keep a slow poll as the
       safety net if streaming is unavailable. */
    stream(path, query, onEvent) {
      path = this._ns(path);
      let closed = false, es = null, retry = 0, timer = null;
      const schedule = ms => {
        if (closed) return;
        clearTimeout(timer);
        timer = setTimeout(connect, ms);
      };
      const connect = async () => {
        if (closed) return;
        if (typeof EventSource === 'undefined') return;
        let token;
        try { token = await this._token(); }
        catch (e) { schedule(2000); return; }
        if (closed) return;
        if (es) try { es.close(); } catch (e) {}
        let url = this.databaseURL + '/' + path +
          '.json?auth=' + encodeURIComponent(token);
        if (query) Object.keys(query).forEach(k => {
          url += '&' + k + '=' + encodeURIComponent(JSON.stringify(query[k]));
        });
        try { es = new EventSource(url); }
        catch (e) { schedule(2000); return; }
        ['put', 'patch'].forEach(type => {
          es.addEventListener(type, e => {
            retry = 0;
            try {
              const d = JSON.parse(e.data);
              onEvent({ type, path: d.path || '/', data: d.data });
            } catch (err) {
              /* Never swallow silently (audit bug 43): a throwing
                 handler used to vanish with no trace and the list
                 quietly went stale. Log it; the stream stays up and
                 the slow poll remains the safety net. */
              if (typeof console !== 'undefined' && console.error)
                console.error('CNG stream event failed', type, err);
            }
          });
        });
        es.addEventListener('auth_revoked', () => {
          if (this.session) this.session.expiresAt = 0;
          try { es.close(); } catch (e) {}
          schedule(100);
        });
        es.addEventListener('cancel', () => {
          try { es.close(); } catch (e) {}
          schedule(3000);
        });
        es.onerror = () => {
          if (closed) return;
          try { es.close(); } catch (e) {}
          schedule(Math.min(5000, 300 * Math.pow(2, retry++)));
        };
        /* Reconnect with a fresh token shortly before this one
           expires, so the stream never drops on auth. */
        if (this.session && this.session.expiresAt) {
          const left = this.session.expiresAt - Date.now() - 60000;
          if (left > 5000) schedule(left);
        }
      };
      connect();
      return () => {
        closed = true;
        clearTimeout(timer);
        if (es) try { es.close(); } catch (e) {}
      };
    }
    /* Create-only write: duplicate key returns existing, never overwrites.
       Rules for own-record nodes (pairing requests, orders, commands,
       admin queue, security events) grant read only when data already
       exists and belongs to the caller, so the pre-read of a not-yet-
       created record is permission-denied. A conditional PUT
       (if-match: null_etag) ALSO needs read permission at the path to
       evaluate the ETag, so Firebase answers it 401 Permission denied
       even though the write itself is allowed (verified live
       2026-12-12: same wire PUT 200 without if-match, 401 with it).
       So when the pre-read is denied, PUT unconditionally: every
       create rule still requires !data.exists(), so the write remains
       create-only and can never overwrite. If that PUT is denied
       because the record already exists (retry after a lost response),
       it is readable now, so return it as the duplicate. */
    async _createOnly(path, record) {
      /* PUT first (instant happy path): create rules require
         !data.exists(), so an unconditional PUT can never
         overwrite; the old GET-then-PUT cost an extra round trip
         on every order/Print tap. Existing record -> denied ->
         read it back as the duplicate. */
      let r;
      try {
        r = await this._db('PUT', path, record);
      } catch (e) {
        if (e instanceof PermissionError) {
          const existing = await this._get(path).catch(() => null);
          if (existing !== null && existing !== undefined)
            return { duplicate: true, record: existing };
        }
        throw e;
      }
      if (r.status === 412) {  // someone created it between GET and PUT
        return { duplicate: true, record: await this._get(path) };
      }
      if (!r.ok) throw new Error('PUT ' + path + ' failed ' + r.status);
      return { duplicate: false, record };
    }
    /* Claim-once CAS: queued -> claimed via ETag conditional PUT. */
    async _claim(path, computerId) {
      const cur = await this._db('GET', path, undefined, { etag: true });
      const rec = cur.data;
      if (!rec) return { claimed: false, reason: 'missing', record: null };
      if (rec.status === 'claimed' && rec.claimedBy === computerId)
        return { claimed: true, resumed: true, record: rec };  // crash recovery
      /* Stale claim takeover: claimed by a previous computerId /
         dead session >60s ago. Rules allow claimed->claimed, and
         the ETag CAS below keeps it single-winner. Without this
         the record was invisible to every poll forever. */
      const staleClaim = rec.status === 'claimed' &&
        Date.now() - (rec.claimedAt || rec.updatedAt || 0) > 60000;
      if (rec.status !== 'queued' && !staleClaim)
        return { claimed: false, reason: rec.status, record: rec };
      const next = Object.assign({}, rec, { status: 'claimed', claimedBy: computerId,
        claimedAt: Date.now(), updatedAt: Date.now() });
      const r = await this._db('PUT', path, next, { ifMatch: cur.etag });
      if (r.status === 412) {
        const now = await this._get(path);
        /* Our own claim landed but its response was lost and the
           transport retry re-sent the conditional PUT (412): that
           is a successful claim by THIS computer, not a race loss.
           Returning claimed:false left the print command claimed
           but never executed (live 2026-12-15). Resume it now. */
        if (now && now.status === 'claimed' && now.claimedBy === computerId)
          return { claimed: true, resumed: true, record: now };
        return { claimed: false, reason: now ? now.status : 'race', record: now };
      }
      if (!r.ok) throw new Error('claim ' + path + ' failed ' + r.status);
      return { claimed: true, record: next };
    }
    async _patch(path, patch) {
      /* No read-back GET: it doubled every status/command ack
         round trip (phone sat on Checking after paper was out).
         Callers only read the fields they just wrote. */
      const clean = stripNulls(patch);
      const r = await this._db('PATCH', path, clean);
      if (!r.ok) throw new Error('PATCH ' + path + ' failed ' + r.status);
      return (r.data && typeof r.data === 'object')
        ? Object.assign({}, clean, r.data) : clean;
    }
    async _listByStatus(node, status) {
      const data = await this._get(node, { orderBy: 'status', equalTo: status });
      if (!data) return [];
      return Object.keys(data).map(k => data[k]).sort((a, b) => (a.ts || 0) - (b.ts || 0));
    }

    /* ---------- wire conversion ---------- */
    async _orderWire(order) {
      const id = this._requireIdentity();
      const wire = stripNulls({
        schema: 1, idempotencyKey: order.idempotencyKey,
        createdBy: id.uid, staffId: id.staffId, deviceId: order.deviceId || id.deviceId,
        cashier: order.cashier, source: order.source, mode: order.mode,
        payment: order.payment, paid: order.paid, items: order.items,
        gross: order.gross, discount: order.discount, total: order.total,
        vat: order.vat, vatRate: order.vatRate, cashPart: order.cashPart,
        cardPart: order.cardPart, received: order.received, change: order.change,
        cashNote: !!order.cashNote, showBalance: !!order.showBalance, note: order.note || '',
        /* Manual WhatsApp delivery: all three or none (legacy
           orders omit them and stay valid under Rules 33). */
        channel: (order.channel != null || order.deliveryCharge != null ||
          order.deliveryFree != null) ? 'WhatsApp/Manual' : undefined,
        deliveryCharge: (order.channel != null ||
          order.deliveryCharge != null || order.deliveryFree != null)
          ? Number(order.deliveryCharge || 0) : undefined,
        deliveryFree: (order.channel != null ||
          order.deliveryCharge != null || order.deliveryFree != null)
          ? !!order.deliveryFree : undefined,
        createdOffline: !!order.createdOffline,
        verifierVersion: this._wireVerifierVersion(id.verifierVersion),
        ts: order.ts, date: order.date, status: 'queued',
        attempts: Math.min(order.attempts || 0, 20), serverReceivedAt: SERVER_TS
      });
      wire.payloadHash = await payloadHash(wire);
      return wire;
    }
    _orderLocal(wire) {
      if (!wire) return null;
      const o = clone(wire);
      o.invoice = wire.invoice == null ? null : wire.invoice;
      o.items = Array.isArray(wire.items) ? wire.items
        : Object.keys(wire.items || {}).sort((a, b) => a - b).map(k => wire.items[k]);
      return o;
    }
    async _commandWire(cmd) {
      const id = this._requireIdentity();
      const hardware = Schema.HARDWARE.indexOf(cmd.type) > -1;
      this._cmdNode = this._cmdNode || {};
      this._cmdNode[cmd.commandKey] =
        Schema.HARDWARE.indexOf(cmd.type) > -1
          ? P.hardwareCommands : P.adminCommands;
      const wire = stripNulls({
        schema: 1, idempotencyKey: cmd.commandKey,
        type: Schema.WIRE_COMMAND_TYPE[cmd.type], destructive: !!cmd.destructive,
        payload: (cmd.payload && Object.keys(cmd.payload).length) ? cmd.payload : { none: true },
        createdBy: id.uid, staffId: id.staffId, deviceId: cmd.deviceId || id.deviceId,
        actorName: cmd.actorName, actorRole: cmd.actorRole || 'admin',
        pinConfirmed: !!cmd.pinConfirmed,
        status: cmd.destructive ? 'awaiting_computer_confirmation' : 'queued',
        ts: cmd.ts, verifierVersion: this._wireVerifierVersion(id.verifierVersion),
        pinVerifiedAt: cmd.pinVerifiedAt || Date.now(),
        attempts: Math.min(cmd.attempts || 0, 20), serverReceivedAt: SERVER_TS
      });
      wire.payloadHash = await payloadHash(wire);
      return { wire, node: hardware ? P.hardwareCommands : P.adminCommands };
    }
    _commandLocal(wire) {
      if (!wire) return null;
      const c = clone(wire);
      c.commandKey = wire.idempotencyKey;
      c.type = Schema.INTERNAL_COMMAND_TYPE[wire.type] || wire.type;
      c.hardware = Schema.HARDWARE.indexOf(c.type) > -1;
      if (wire.status === 'awaiting_computer_confirmation') c.status = 'awaiting_computer_confirm';
      if (wire.status === 'done') c.status = 'applied';
      if (wire.status === 'failed') c.status = 'rejected';
      c.result = wire.resultCode == null ? null
        : FirebaseTransport._parseResultCode(wire.resultCode);
      return c;
    }
    _commandNodeForType(type) {
      return Schema.HARDWARE.indexOf(type) > -1 ? P.hardwareCommands : P.adminCommands;
    }

    /* ---------- orders ---------- */
    async submitOrder(order) {
      await this._requireIdentitySession();
      const wire = await this._orderWire(order);
      const r = await this._createOnly(P.orders + '/' + wire.idempotencyKey, wire);
      return { duplicate: r.duplicate, order: this._orderLocal(r.record) };
    }
    async getOrder(key) { return this._orderLocal(await this._get(P.orders + '/' + key)); }
    async listQueuedOrders() {
      return (await this._listByStatus(P.orders, 'queued')).map(o => this._orderLocal(o));
    }
    async listClaimedOrders() {
      return (await this._listByStatus(P.orders, 'claimed')).map(o => this._orderLocal(o));
    }
    async claimOrder(key, computerId) {
      const r = await this._claim(P.orders + '/' + key, computerId);
      return { claimed: r.claimed, resumed: !!r.resumed, reason: r.reason,
        order: this._orderLocal(r.record) };
    }
    async writeOrderStatus(key, patch) {
      const wire = {};
      ['status', 'invoice', 'claimedBy', 'completedAt', 'businessDate',
        'heldReleasedAt', 'acceptPaidTotal'].forEach(k => {
        if (patch[k] !== undefined && patch[k] !== null) wire[k] = patch[k];
      });
      if (patch.errors) wire.errorCode = patch.errors.join(',').slice(0, 60);
      if (patch.errorCode) wire.errorCode = String(patch.errorCode).slice(0, 60);
      wire.updatedAt = Date.now();
      return this._orderLocal(await this._patch(P.orders + '/' + key, wire));
    }

    /* ---------- admin + hardware commands ---------- */
    async submitCommand(cmd) {
      await this._requireIdentitySession();
      const { wire, node } = await this._commandWire(cmd);
      const r = await this._createOnly(node + '/' + wire.idempotencyKey, wire);
      return { duplicate: r.duplicate, command: this._commandLocal(r.record) };
    }
    async _listCommands(status) {
      /* Isolate per node: one slow/denied list must never kill the
         hardware print commands from the other node. Throw only
         when BOTH fail (offline), so the caller can back off. */
      const settled = await Promise.all([
        this._listByStatus(P.adminCommands, status)
          .then(v => ({ v }), e => ({ e })),
        this._listByStatus(P.hardwareCommands, status)
          .then(v => ({ v }), e => ({ e }))]);
      if (settled.every(s => s.e)) throw settled[0].e;
      return settled.flatMap(s => s.v || [])
        .map(c => this._commandLocal(c)).sort((x, y) => x.ts - y.ts);
    }
    listQueuedCommands() { return this._listCommands('queued'); }
    listAwaitingCommands() { return this._listCommands('awaiting_computer_confirmation'); }
    listClaimedCommands() { return this._listCommands('claimed'); }
    async _findCommand(key) {
      this._cmdNode = this._cmdNode || {};
      const known = this._cmdNode[key];
      if (known) {
        const rec = await this._get(known + '/' + key).catch(() => null);
        if (rec) return { node: known, rec };
      }
      const [adm, hw] = await Promise.all([
        this._get(P.adminCommands + '/' + key).catch(() => null),
        this._get(P.hardwareCommands + '/' + key).catch(() => null)]);
      if (hw) { this._cmdNode[key] = P.hardwareCommands;
        return { node: P.hardwareCommands, rec: hw }; }
      if (adm) { this._cmdNode[key] = P.adminCommands;
        return { node: P.adminCommands, rec: adm }; }
      return { node: null, rec: null };
    }
    async getCommand(key) {
      const { rec } = await this._findCommand(key);
      return this._commandLocal(rec);
    }
    async claimCommand(key, computerId, commandType) {
      /* Type known from the queued list: node is known, skip the
         two find-GETs that sat in front of every Print tap. */
      if (commandType && Schema.INTERNAL_COMMAND_TYPE) {
        const node = this._commandNodeForType(commandType);
        this._cmdNode = this._cmdNode || {};
        this._cmdNode[key] = node;
        const r = await this._claim(node + '/' + key, computerId);
        if (r.claimed || (r.reason !== 'missing' &&
            r.reason !== 'awaiting_computer_confirmation'))
          return { claimed: r.claimed, resumed: !!r.resumed,
            reason: r.reason, command: this._commandLocal(r.record) };
        /* Missing in the expected node: fall through to the find. */
      }
      const { node, rec } = await this._findCommand(key);
      if (!rec) return { claimed: false, reason: 'missing', command: null };
      if (rec.status === 'awaiting_computer_confirmation') {
        /* Destructive: computer confirmation is the claim gate. Master calls
           claimCommand, then confirmDestructive(); transport first moves it
           to 'confirmed' only via writeCommandStatus after human tap. Here we
           report it claimable without changing state. */
        return { claimed: true, awaitingConfirm: true, command: this._commandLocal(rec) };
      }
      const r = await this._claim(node + '/' + key, computerId);
      return { claimed: r.claimed, resumed: !!r.resumed, reason: r.reason,
        command: this._commandLocal(r.record) };
    }
    async writeCommandStatus(key, patch) {
      /* Known node (claimed/submitted this session): patch at
         once, no find-GET before the ack. */
      this._cmdNode = this._cmdNode || {};
      let node = this._cmdNode[key], rec = node ? { status: 'claimed' } : null;
      if (!node) {
        const found = await this._findCommand(key);
        node = found.node; rec = found.rec;
      }
      if (!rec) throw new Error('Unknown command ' + key);
      const hardware = node === P.hardwareCommands;
      let status = patch.status;
      if (status === 'awaiting_computer_confirm') status = 'awaiting_computer_confirmation';
      if (hardware && status === 'applied') status = 'done';
      if (hardware && status === 'rejected') status = 'failed';
      const wire = { status, updatedAt: Date.now() };
      if (status === 'applied' || status === 'done') wire.appliedAt = Date.now();
      if (status === 'confirmed') wire.confirmedBy = this._requireIdentity().uid;
      if (patch.result !== undefined)
        wire.resultCode = FirebaseTransport._encodeResultCode(patch.result);
      return this._commandLocal(await this._patch(node + '/' + key, wire));
    }

    /* ---------- catalog / computer status / reports / receipts ---------- */
    async publishCatalog(cat) {
      const cur = await this._get(P.catalog).catch(() => null);
      if (cur && cat.version <= cur.version)
        return { published: false, reason: 'stale-version', catalog: this._catalogLocal(cur) };
      const wire = stripNulls({ version: cat.version, updatedAt: Date.now(),
        categories: cat.categories, items: cat.products || cat.items,
        stock: cat.stock || {},
        settings: cat.settings || { vatRate: 15 } });
      // pinVerifiers deliberately never published (encrypted bundle only).
      const r = await this._db('PUT', P.catalog, wire);
      if (!r.ok) throw new Error('publishCatalog failed ' + r.status);
      return { published: true, catalog: this._catalogLocal(wire) };
    }
    _catalogLocal(wire) {
      if (!wire) return null;
      const arr = v => Array.isArray(v) ? v
        : Object.keys(v || {}).sort((a, b) => a - b).map(k => v[k]);
      return { schema: 1, version: wire.version, publishedAt: wire.updatedAt,
        categories: arr(wire.categories), products: arr(wire.items),
        stock: wire.stock || {},
        settings: wire.settings || {} };
    }
    async getCatalog() { return this._catalogLocal(await this._get(P.catalog)); }
    /* Previous website-admin reports, read-only direct from same
       Firebase (rules: active staff stock + owner (any role)).
       Lets phone/PWA show old reports without waiting for computer. */
    async getLegacyReports() {
      const one = async path => { try { return await this._get(path); }
        catch (e) { return null; } };
      const [stockRecords, stockItemHeaders, ownerReportsByDate] =
        await Promise.all([one('stockRecords'), one('stockItemHeaders'),
          one('ownerReportsByDate')]);
      return { stockRecords, stockItemHeaders, ownerReportsByDate };
    }
    /* Owner Report direct-to-cloud (Mohammed 2026-12-19: Dec 17-18
       stuck because mobile save waited for the shop computer).
       One date only, staff session only, ETag-conditional so a
       race can never overwrite a newer cloud row; a newer cloud
       row always wins and is reported back, never replaced.
       Rules 28 grants active staff/computer this child write
       (no delete, no whole-node write). Until Rules 28 is
       published this rejects and the computer command path
       remains the fallback — pending row is kept either way. */
    async saveOwnerReportDirect(date, row) {
      await this._requireIdentitySession();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) ||
          !row || typeof row !== 'object' ||
          row.date !== date || !(Number(row.updatedAt) > 0))
        throw new Error('owner-report-direct-invalid');
      const path = 'ownerReportsByDate/' + date;
      const cur = await this._db('GET', path, undefined, { etag: true });
      if (!cur.ok) throw new Error('GET ' + path + ' failed ' + cur.status);
      const existing = cur.data;
      const existingAt = existing
        ? Number(existing.updatedAt || existing.timestamp || 0) : 0;
      if (existing && existingAt > Number(row.updatedAt))
        return { saved: false, reason: 'newer-exists', existing };
      if (existing && existingAt === Number(row.updatedAt) &&
          canonical(stripNulls(existing)) === canonical(stripNulls(row)))
        return { saved: true, duplicate: true, existing };
      const put = await this._db('PUT', path, stripNulls(row),
        cur.etag ? { ifMatch: cur.etag } : {});
      if (put.status === 412) {
        const now = await this._get(path).catch(() => null);
        const nowAt = now ? Number(now.updatedAt || now.timestamp || 0) : 0;
        if (now && nowAt >= Number(row.updatedAt))
          return { saved: nowAt === Number(row.updatedAt) &&
              canonical(stripNulls(now)) === canonical(stripNulls(row)),
            reason: nowAt > Number(row.updatedAt) ? 'newer-exists' : 'conflict',
            existing: now };
        throw new Error('owner-report-direct-conflict');
      }
      if (!put.ok) throw new Error('PUT ' + path + ' failed ' + put.status);
      const back = await this._get(path);
      if (!back || Number(back.updatedAt || 0) !== Number(row.updatedAt))
        throw new Error('owner-report-direct-verify-failed');
      return { saved: true, existing: back };
    }
    async setComputerStatus(s) {
      const uid = this._requireIdentity().uid;
      const wire = stripNulls({ online: s.online !== false, printerOk: s.printerOk !== false,
        waiting: s.waiting || 0, businessDay: s.businessDay || null,
        lastInvoice: s.lastInvoice == null ? null : s.lastInvoice, updatedAt: Date.now() });
      const r = await this._db('PUT', P.computerStatus + '/' + uid, wire);
      if (!r.ok) throw new Error('setComputerStatus failed ' + r.status);
      return wire;
    }
    async setMobilePresence(deviceId, staffId) {
      /* No identity requirement: after data-clear/re-pair the staff
         account may be rate-locked with no cached token, yet the
         paired DEVICE account session is valid — Rules 19 lets the
         device account write its own presence, so the computer
         pill tells the truth instead of false Mobile offline. */
      const wire = { online: true, updatedAt: Date.now(),
        staffId: staffId || (this.identity && this.identity.staffId) || '' };
      const r = await this._db('PUT', P.mobilePresence + '/' + deviceId, wire);
      if (!r.ok) throw new Error('setMobilePresence failed ' + r.status);
      return wire;
    }
    async getMobilePresence(deviceIds) {
      /* Rules 18 grants .read only at posMobilePresence/{deviceId},
         NOT at the parent — a parent list read is permission-denied
         (live 22:26: phone online, computer Mobile offline).
         Read each paired device child instead. */
      if (!Array.isArray(deviceIds) || !deviceIds.length)
        return this._get(P.mobilePresence);
      const out = {};
      let errors = 0, lastError = null;
      await Promise.all(deviceIds.map(async id => {
        try { const r = await this._get(P.mobilePresence + '/' + id);
          if (r) out[id] = r; } catch (e) { errors++; lastError = e; }
      }));
      /* Every read failed (auth lock / permission / network): that
         is UNKNOWN, never proof the phone is offline. Throw so the
         caller keeps the last true pill / reconnecting instead of
         false Mobile offline (live 2026-12-16, paired + online). */
      if (errors && errors === deviceIds.length) throw lastError;
      return out;
    }
    async getComputerStatus() {
      if (!this.computerUid) throw new Error('computerUid config required (from pairing bundle)');
      return this._get(P.computerStatus + '/' + this.computerUid);
    }
    async publishReports(reports, todayCount) {
      if (reports) await this._db('PUT', P.reports + '/current',
        { updatedAt: Date.now(), data: reports });
      if (todayCount) await this._db('PUT', P.reports + '/todayCount',
        { date: todayCount.date, count: todayCount.count, updatedAt: Date.now() });
      return { ok: true };
    }
    async getReports() {
      const r = await this._get(P.reports + '/current');
      return r ? r.data : null;
    }
    async getTodayCount() { return this._get(P.reports + '/todayCount'); }
    async publishReceipt(sale) {
      /* customerNo is NOT in the posReceipts rules allowlist ($other:false);
         sending it silently rejected every publish. Never send it.
         Rules also cap cashier/source/mode/date lengths and allow
         only Cash/Card/Split/Delivery: normalize here so every
         publish path (mobile sale, counter backfill, archive
         lookup) passes instead of failing silently. Invalid
         invoice/total/payment throws — callers record it. */
      const invoice = Number(sale && sale.invoice);
      const total = Number(sale && sale.total);
      const rawPay = String((sale && sale.payment) || '').trim().toLowerCase();
      const payment = rawPay === 'cash' ? 'Cash'
        : rawPay === 'card' || rawPay === 'atm' ? 'Card'
        : rawPay === 'split' ? 'Split'
        : rawPay === 'delivery' ? 'Delivery' : null;
      if (!isFinite(invoice) || invoice < 1 ||
          Math.floor(invoice) !== invoice ||
          !isFinite(total) || total < 0 || total > 100000 || !payment ||
          !Array.isArray(sale.items) || !sale.items.length)
        throw new Error('publishReceipt invalid sale invoice=' +
          (sale && sale.invoice) + ' payment=' + (sale && sale.payment));
      const num = v => (v != null && isFinite(Number(v)) ? Number(v) : undefined);
      const wire = stripNulls({ invoice, ts: num(sale.ts) || Date.now(), total,
        vat: num(sale.vat), vatRate: num(sale.vatRate),
        discount: num(sale.discount) || 0,
        payment,
        cashier: String(sale.cashier || 'Cashier').trim().slice(0, 60) || 'Cashier',
        items: sale.items,
        received: num(sale.received), change: num(sale.change),
        cashPart: num(sale.cashPart), cardPart: num(sale.cardPart),
        cashNote: !!sale.cashNote, showBalance: !!sale.showBalance,
        date: /^\d{4}-\d{2}-\d{2}$/.test(String(sale.date || ''))
          ? String(sale.date) : undefined,
        mode: sale.mode ? String(sale.mode).slice(0, 20) : undefined,
        source: String(sale.source || '').slice(0, 40),
        /* Charge split travels to phone history/reprint (online
           charge too); FREE manual delivery sends charge 0 +
           deliveryFree true + channel. Legacy sales omit all. */
        deliveryCharge: sale.deliveryCharge != null
          ? num(sale.deliveryCharge) : undefined,
        deliveryFree: sale.deliveryFree != null
          ? !!sale.deliveryFree : undefined,
        channel: (sale.channel === 'WhatsApp/Manual' ||
          sale.source === 'WhatsApp/Manual')
          ? 'WhatsApp/Manual' : undefined });
      let r = await this._db('PUT', P.receipts + '/' + invoice, wire);
      if (!r.ok && (wire.deliveryCharge != null ||
          wire.deliveryFree != null || wire.channel != null)) {
        /* Live posReceipts rules ($other:false) do not allow the
           charge-split fields yet: retry without them so the
           receipt itself still reaches the phone (mobile derives
           the charge from total - items). Never lose the sale. */
        const slim = Object.assign({}, wire);
        delete slim.deliveryCharge; delete slim.deliveryFree;
        delete slim.channel;
        r = await this._db('PUT', P.receipts + '/' + invoice, slim);
        if (r.ok) return slim;
      }
      if (!r.ok) throw new Error('publishReceipt failed ' + r.status);
      return wire;
    }
    async getReceipt(invoice) {
      return this._get(P.receipts + '/' + encodeURIComponent(String(invoice)));
    }
    async listReceipts(limit) {
      const data = await this._get(P.receipts,
        { orderBy: 'ts', limitToLast: limit || 100 });
      if (!data) return [];
      return Object.keys(data).map(k => data[k]).sort((a, b) => b.ts - a.ts);
    }
    /* One day's receipts (Mohammed 2027-01-01: mobile Receipts
       date-by-date like computer). ts is the only indexed field,
       so query a ts window (Riyadh day + business-night spill to
       next noon) and keep rows whose business date matches; rows
       with no date must fall inside the calendar day itself. */
    async listReceiptsByDate(date) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) return [];
      const start = Date.parse(date + 'T00:00:00+03:00');
      let data = await this._get(P.receipts,
        { orderBy: 'ts', startAt: start - 12 * 3600 * 1000,
          endAt: start + 48 * 3600 * 1000, limitToFirst: 500 })
        .catch(() => null);
      if (!data) data = await this._get(P.receipts,
        { orderBy: 'ts', limitToLast: 500 }).catch(() => null);
      if (!data) return [];
      return Object.keys(data).map(k => data[k]).filter(r => r &&
        (r.date === date ||
          (!r.date && r.ts >= start && r.ts < start + 86400000)))
        .sort((a, b) => (b.ts - a.ts) || (b.invoice - a.invoice));
    }

    /* ---------- hold bills ---------- */
    async upsertHoldBill(bill) {
      const id = this._requireIdentity();
      const wire = stripNulls({ createdBy: id.uid, staffId: id.staffId,
        deviceId: bill.deviceId || id.deviceId, items: bill.items,
        total: bill.total, status: bill.status || 'held', ts: bill.ts || Date.now(),
        note: bill.note || '' });
      const r = await this._db('PUT', P.holdBills + '/' + bill.id, wire);
      if (!r.ok) throw new Error('upsertHoldBill failed ' + r.status);
      return Object.assign({ id: bill.id }, wire);
    }
    async listHoldBills() {
      const data = await this._get(P.holdBills, { orderBy: 'status', equalTo: 'held' });
      if (!data) return [];
      return Object.keys(data).map(k => Object.assign({ id: k }, data[k]));
    }
    async deleteHoldBill(id) {
      const r = await this._db('DELETE', P.holdBills + '/' + id);
      if (!r.ok) throw new Error('deleteHoldBill failed ' + r.status);
      return { ok: true };
    }

    /* ---------- pairing / registry / bundle / revoke (computer + phone) ---------- */
    async submitPairingRequest(req) {
      const id = req.id || ('pair-' + Date.now() + '-' + Auth.generateSecret(12).toLowerCase());
      const wire = stripNulls({ codeHash: req.codeHash, label: req.label,
        deviceUid: req.deviceUid, deviceId: req.deviceId, fingerprint: req.fingerprint,
        publicKey: req.publicKey, status: 'pending',
        createdAt: SERVER_TS, expiresAt: req.expiresAt });
      const r = await this._createOnly(P.pairingRequests + '/' + id, wire);
      return { id, duplicate: r.duplicate, request: r.record };
    }
    async getPairingRequest(id) { return this._get(P.pairingRequests + '/' + id); }
    async listPairingRequests() {
      const data = await this._get(P.pairingRequests, { orderBy: 'status', equalTo: 'pending' });
      if (!data) return [];
      return Object.keys(data).map(k => Object.assign({ id: k }, data[k]));
    }
    async setPairingRequestStatus(id, status) {
      return this._patch(P.pairingRequests + '/' + id, { status });
    }
    /* Computer only (rules): registry writes. */
    async upsertStaffRegistry(uid, entry, timeoutMs) {
      const wire = stripNulls({ name: entry.name, role: entry.role,
        active: entry.active !== false, staffId: entry.staffId, updatedAt: Date.now() });
      const r = await this._db('PUT', P.security + '/staff/' + uid, wire, { timeoutMs });
      if (!r.ok) throw new Error('upsertStaffRegistry failed ' + r.status);
      return wire;
    }
    async approveDevice(device) {
      const staff = {};
      (device.staffUids || []).forEach(u => { staff[u] = true; });
      const wire = stripNulls({ label: device.label, active: true,
        pairedAt: Date.now(), pairedBy: this._requireIdentity().uid,
        deviceUid: device.deviceUid, staff });
      const r = await this._db('PUT', P.security + '/devices/' + device.deviceId, wire);
      if (!r.ok) throw new Error('approveDevice failed ' + r.status);
      /* Rules 19 index: deviceUid -> deviceId/active, so the paired
         device account itself may write presence + read computer
         status while the staff account is rate-locked. Failure is
         non-fatal here (older rules reject the path); the computer
         backfills on every start until it lands. */
      if (device.deviceUid) {
        try {
          await this._db('PUT', P.security + '/deviceUids/' + device.deviceUid,
            { deviceId: device.deviceId, active: true, updatedAt: Date.now() });
        } catch (e) { /* rules 19 not live yet */ }
      }
      return wire;
    }
    async revokeDevice(deviceId) {
      const cur = await this._get(P.security + '/devices/' + deviceId);
      if (!cur) throw new Error('Unknown device ' + deviceId);
      const wire = Object.assign({}, cur, { active: false, revokedAt: Date.now() });
      const r = await this._db('PUT', P.security + '/devices/' + deviceId, wire);
      if (!r.ok) throw new Error('revokeDevice failed ' + r.status);
      if (cur.deviceUid) {
        try {
          await this._db('PUT', P.security + '/deviceUids/' + cur.deviceUid,
            { deviceId, active: false, updatedAt: Date.now() });
        } catch (e) { /* rules 19 not live yet */ }
      }
      await this._db('DELETE', P.deviceBundles + '/' + deviceId).catch(() => null);
      return wire;
    }
    async publishBundle(deviceId, deviceUid, encrypted, verifierVersion, timeoutMs) {
      const wire = { deviceUid, ciphertext: encrypted.ciphertext, iv: encrypted.iv,
        epk: encrypted.epk, verifierVersion, updatedAt: Date.now() };
      const r = await this._db('PUT', P.deviceBundles + '/' + deviceId, wire, { timeoutMs: timeoutMs || 30000 });
      if (!r.ok) throw new Error('publishBundle failed ' + r.status);
      return wire;
    }
    async getBundle(deviceId) { return this._get(P.deviceBundles + '/' + deviceId); }
    async logSecurityEvent(type, extra) {
      const id = this._requireIdentity();
      const key = 'ev-' + Date.now() + '-' + Auth.generateSecret(10).toLowerCase();
      const wire = stripNulls(Object.assign({ type, actorUid: id.uid,
        deviceId: id.deviceId || '', staffId: id.staffId || '',
        ts: Date.now(), serverTs: SERVER_TS }, extra || {}));
      const r = await this._createOnly(P.securityEvents + '/' + key, wire);
      return { id: key, duplicate: r.duplicate };
    }
  }

  return { FirebaseTransport, OfflineError, PermissionError, stripNulls, canonical, payloadHash };
});

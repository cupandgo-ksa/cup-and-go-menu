/* Phone-side client: persistent outbox (orders + admin commands survive
   app close / phone restart), role lock, catalog cache, pairing record.
   Storage adapter: {load(key, fallback), save(key, value)} — localStorage
   in the APK WebView (persistent), a Map in tests.
   Money is collected FIRST (cash in hand / card machine), then the order
   is queued; the phone never claims "printed" until the computer says so. */
(function (root, factory) {
  const api = factory(
    (typeof module === 'object' && module.exports) ? require('./schema.js') : root.CNGPosSchema,
    (typeof module === 'object' && module.exports) ? require('./queue-core.js') : root.CNGMobileQueue,
    (typeof module === 'object' && module.exports) ? require('./auth.js') : root.CNGPosAuth);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.CNGMobileClient = api;
})(typeof self !== 'undefined' ? self : this, function (Schema, Q, Auth) {
  'use strict';

  class MobileClient {
    constructor(opts) {
      opts = opts || {};
      if (!opts.storage || !opts.transport) throw new Error('storage + transport required');
      this.storage = opts.storage;
      this.transport = opts.transport;
      /* Self-heal identity (v1.0.193, iPhone pairing loss): if the
         device-id key alone was evicted, restore the SAME id from
         its mirror or the pairing record instead of minting a new
         one that orphans the bundle/presence. Same for a lost
         pairing record with a surviving mirror. */
      const savedPairing = this._load('cng_mobile_pairing', null) ||
        this._load('cng_mobile_pairing_mirror', null);
      this.deviceId = opts.deviceId ||
        this._load('cng_mobile_device_id', null) ||
        this._load('cng_mobile_device_id_mirror', null) ||
        (savedPairing && savedPairing.deviceId) ||
        ('phone-' + Math.random().toString(36).slice(2, 10));
      this.storage.save('cng_mobile_device_id', this.deviceId);
      try { this.storage.save('cng_mobile_device_id_mirror', this.deviceId); } catch (e) {}
      if (savedPairing && savedPairing.shopId && savedPairing.uid &&
          !this._load('cng_mobile_pairing', null)) {
        try { this.storage.save('cng_mobile_pairing', savedPairing); } catch (e) {}
      }
      this.session = null;   // {role, name, sectors} after PIN login
    }
    _load(k, d) { const v = this.storage.load(k, d); return v == null ? d : v; }
    /* One hung request must never freeze the queue forever, but the
       race must OUTLAST the transport's own retry (~31s: 10s +
       retry 20s + body windows) — the old 10s race labelled a
       still-retrying submit 'No internet' while the header was
       green (live 2026-12-16 20:55). 45s: only a truly dead
       request times out here, and per-order parallel attempts
       below mean one slow order never starves the next. */
    _timed(promise, ms) {
      let timer = null;
      const timeout = new Promise((_, rej) => {
        timer = setTimeout(() => { const e = new Error('request-timeout');
          e.code = 'timeout'; rej(e); }, ms || 45000);
        if (timer && timer.unref) timer.unref();
      });
      return Promise.race([promise, timeout]).then(
        r => { clearTimeout(timer); return r; },
        e => { clearTimeout(timer); throw e; });
    }
    /* Error classification: ONLY network/timeout is offline.
       Permission/auth/identity failures are auth-wait (queued,
       auto-retry when staff sign-in lands) — never 'No internet'
       while online. Anything else is plain queued/retrying. */
    classifyError(e) {
      const code = String((e && e.code) || '');
      const msg = String((e && e.message) || e || '');
      if (code === 'permission-denied' || code === 'auth' ||
          code === 'auth-rate-limited' ||
          code === 'auth-identity-mismatch' ||
          /permission denied|identity-required|staff-session|auth-|unauthor|login required|uid mismatch|TOO_MANY_ATTEMPTS/i.test(msg))
        return 'auth';
      if (code === 'offline' || code === 'timeout' ||
          /offline|timed? ?out|unknownhost|unable to resolve|no address|network|failed to fetch|socket|ECONN|ETIMEDOUT|dns|abort/i.test(msg))
        return 'offline';
      return 'other';
    }
    queuedStatusFor(e) {
      const kind = this.classifyError(e);
      return kind === 'offline' ? 'queued_offline'
        : kind === 'auth' ? 'queued_auth' : 'queued';
    }
    /* Flushes coalesce: concurrent callers (startup, 20s timer,
       Print Status, online event) share ONE in-flight flush
       instead of chaining serial duplicates behind each other.
       The flush loop re-checks the outbox, so work queued
       mid-flush is picked up by the same run. */
    _coalesce(kind, fn) {
      const slot = '_flushPromise_' + kind;
      if (this[slot]) return this[slot];
      const run = Promise.resolve().then(fn);
      this[slot] = run.then(
        r => { this[slot] = null; return r; },
        e => { this[slot] = null; throw e; });
      return this[slot];
    }

    /* ---- pairing (one-time, Admin setup; daily login is PIN only) ---- */
    pairing() {
      const p = this._load('cng_mobile_pairing', null);
      if (p && p.shopId && p.uid) return p;
      const m = this._load('cng_mobile_pairing_mirror', null);
      if (m && m.shopId && m.uid) {
        try { this.storage.save('cng_mobile_pairing', m); } catch (e) {}
        return m;
      }
      return p;
    }
    /* Reconstruct a lost pairing record from the surviving device
       bundle (shopId) + device account (uid) — v1.0.193. Both must
       be present; a fresh/unpaired phone stays unpaired. No secret
       is created or logged: shopId+uid only, as savePairing stores. */
    healPairing(bundle, account) {
      if (this.isPaired()) return true;
      const shopId = bundle && bundle.shopId;
      const uid = account && account.uid;
      if (!shopId || !uid) return false;
      try {
        this.savePairing({ shopId: shopId, uid: uid, approvedBy: 'Admin' });
      } catch (e) { return false; }
      return this.isPaired();
    }
    savePairing(p) {  // {shopId, uid, pairedAt, approvedBy} — no PIN, no secret
      const rec = { deviceId: this.deviceId, shopId: p.shopId, uid: p.uid,
        pairedAt: p.pairedAt || Date.now(), approvedBy: p.approvedBy || 'Admin' };
      /* Truthful save (audit bug 27): quota failure must surface,
         never report paired when nothing was stored. */
      if (this.storage.save('cng_mobile_pairing', rec) === false ||
          !this.isPaired())
        throw new Error('storage-full');
      /* Mirror in the same store (v1.0.193): one evicted key must
         not unpair the phone. Best-effort, never blocks pairing. */
      try { this.storage.save('cng_mobile_pairing_mirror', rec); } catch (e) {}
      return rec;
    }
    isPaired() { const p = this.pairing(); return !!(p && p.shopId && p.uid); }

    /* ---- PIN login against computer-synced verifiers (hashes, not PINs).
       hasher(pin, salt) -> string; injected (SHA-256 in app/tests). ---- */
    loginWithPin(pin, catalog, hasher) {
      const verifiers = (catalog && catalog.pinVerifiers) || [];
      for (const v of verifiers) {
        if (v.active === false) continue;
        if (hasher(String(pin), v.salt) === v.hash) {
          this.session = { role: v.role, name: v.name,
            sectors: Q.sectorsForUser(v.name, v.role) };
          return { ok: true, session: this.session };
        }
      }
      this.session = null;
      return { ok: false };
    }
    logout() { this.session = null; }
    /* Live login: PIN verified locally against bundle verifiers (PBKDF2,
       shared/auth.js), lockout ladder persisted, raw PIN never sent/stored.
       verifiers come from the decrypted device bundle, NOT the catalog.
       On success the transport identity is set so rules can verify
       createdBy/device/staff on every write. */
    async loginWithPinAsync(pin, verifiers) {
      const lockState = this._load('cng_mobile_lockout', null);
      const lock = Auth.lockoutCheck(lockState);
      if (lock.locked) return { ok: false, locked: true, retryAfterMs: lock.retryAfterMs };
      const v = await Auth.verifyPin(pin, verifiers);
      if (!v) {
        const next = Auth.lockoutFailure(lockState);
        this.storage.save('cng_mobile_lockout', next);
        if (this.transport.logSecurityEvent)
          this.transport.logSecurityEvent(next.lockedUntil ? 'pin_lockout' : 'pin_fail',
            { deviceId: this.deviceId, staffId: '' }).catch(() => {});
        return { ok: false, locked: !!next.lockedUntil,
          retryAfterMs: next.lockedUntil ? next.lockedUntil - Date.now() : 0 };
      }
      this.storage.save('cng_mobile_lockout', Auth.lockoutSuccess());
      this.session = { role: v.role, name: v.name, uid: v.uid, staffId: v.staffId,
        verifierVersion: v.version || 1, pinVerifiedAt: Date.now(),
        sectors: Q.sectorsForUser(v.name, v.role) };
      if (this.transport.setIdentity) this.transport.setIdentity({
        uid: v.uid, staffId: v.staffId, deviceId: this.deviceId,
        role: v.role, verifierVersion: v.version || 1 });
      return { ok: true, session: this.session };
    }
    /* Re-verify Admin PIN for destructive actions (freshness gate). */
    async confirmAdminPin(pin, verifiers) {
      this.requireAdmin();
      const v = await Auth.verifyPin(pin, (verifiers || []).filter(x => x.role === 'admin'));
      if (!v) return { ok: false };
      this.session.pinVerifiedAt = Date.now();
      return { ok: true, pinVerifiedAt: this.session.pinVerifiedAt };
    }
    canAccess(sector) { return Q.canAccess(this.session, sector); }
    requireAdmin() {
      if (!this.session || this.session.role !== 'admin') throw new Error('Admin PIN required');
    }

    /* ---- catalog cache: categories/products/prices/settings from PC ---- */
    cachedCatalog() { return this._load('cng_mobile_catalog', null); }
    async syncCatalog() {
      try {
        const cat = await this.transport.getCatalog('phone');
        if (!cat) return { ok: false, reason: 'no-catalog-yet', catalog: this.cachedCatalog() };
        const v = Schema.validateCatalog(cat);
        if (!v.ok) return { ok: false, reason: v.errors.join(','), catalog: this.cachedCatalog() };
        const cached = this.cachedCatalog();
        if (!cached || cat.version > cached.version) this.storage.save('cng_mobile_catalog', cat);
        return { ok: true, catalog: this.cachedCatalog() };
      } catch (e) {
        if (e.code === 'offline') return { ok: false, reason: 'offline', catalog: this.cachedCatalog() };
        throw e;
      }
    }

    /* Auto-print tick as synced from the shop computer (catalog
       settings). Default ON; only explicit false is off. When OFF, a
       received_by_shop order is FINAL: sale saved in the shop, no
       inside print wanted — it leaves the outbox and never waits. */
    autoPrintOff() {
      const cat = this.cachedCatalog();
      return !!(cat && cat.settings && cat.settings.autoPrint === false);
    }
    isFinalOrder(status) {
      return ['printed_inside', 'rejected'].indexOf(status) > -1 ||
        (status === 'received_by_shop' && this.autoPrintOff());
    }
    /* ---- order outbox ---- */
    outbox() { return this._load('cng_mobile_outbox', []); }
    _saveOutbox(list) { return this.storage.save('cng_mobile_outbox', list); }
    createAndQueue(input) {
      if (!this.session) throw new Error('Login required');
      const order = Q.createOrder(Object.assign({}, input, {
        deviceId: this.deviceId, cashier: input.cashier || this.session.name }));
      order.createdOffline = !!input.createdOffline;
      if (this.session.uid) { order.createdBy = this.session.uid; order.staffId = this.session.staffId; }
      const v = Schema.validateOrder(order);
      if (!v.ok) throw new Error('Invalid order: ' + v.errors.join(','));
      const list = this.outbox();
      if (!list.some(o => o.idempotencyKey === order.idempotencyKey)) list.push(order);
      /* Selling never stops: if the outbox could not persist
         (storage full), keep the order in memory and flag it so the
         UI can warn plainly instead of claiming it is saved. */
      if (this._saveOutbox(list) === false ||
          !this.outbox().some(o => o.idempotencyKey === order.idempotencyKey))
        order.storageError = true;
      return order;
    }
    /* Flush queued orders; offline keeps them queued with visible status.
       Returns per-order {key, status, invoice} as last known. */
    flushOrders(priorityKey) {
      return this._coalesce('orders', () => this._flushOrders(priorityKey));
    }
    async _flushOrders(priorityKey) {
      const results = [];
      const attempted = new Set();
      /* Rounds: pick up orders queued while this flush ran
         (coalesced callers rely on it), bounded. */
      for (let round = 0; round < 4; round++) {
        const list = this.outbox();
        const ordered = [...list]
          .filter(o => !attempted.has(o.idempotencyKey))
          .sort((a, b) =>
            (b.idempotencyKey === priorityKey) -
            (a.idempotencyKey === priorityKey));
        if (!ordered.length) break;
        ordered.forEach(o => attempted.add(o.idempotencyKey));
        /* Per-order attempts IN PARALLEL: a slow/failing first
           order (28.25 Retrying) can never starve the second
           (32.25 Waiting) behind a serial chain. */
        const outcomes = await Promise.all(ordered.map(order =>
          this._attemptOrder(order)));
        /* Merge into the LATEST outbox: orders queued mid-flush
           survive; attempted ones update/remove in place. */
        let latest = this.outbox();
        for (const out of outcomes) {
          results.push(out.result);
          if (out.remove)
            latest = latest.filter(o =>
              o.idempotencyKey !== out.order.idempotencyKey);
          else {
            const idx = latest.findIndex(o =>
              o.idempotencyKey === out.order.idempotencyKey);
            if (idx > -1) latest[idx] = out.order;
            else latest.push(out.order);
          }
        }
        this._saveOutbox(latest);
      }
      return results;
    }
    async _attemptOrder(order) {
      order.attempts = (order.attempts || 0) + 1;
      /* Already received by the shop (hold-print / print-failed /
         claimed): POLL ONLY, never resubmit. Resubmitting a
         received order blocked the queue behind its duplicate
         write + read-back while fresh orders waited. */
      if (order.invoice ||
          ['received_by_shop', 'received_print_failed', 'claimed',
           'held_for_admin'].indexOf(order.status) > -1) {
        try {
          const rec = await this._timed(
            this.transport.getOrder(order.idempotencyKey, 'phone'));
          if (rec && rec.status) {
            order.status = rec.status; order.invoice = rec.invoice;
            order.error = rec.errorCode || rec.error || '';
          }
        } catch (e) {
          /* Keep the received status; record why the poll failed
             without downgrading to fake offline. */
          order.error = String((e && e.message) || e);
        }
        return { order, remove: this.isFinalOrder(order.status),
          result: { key: order.idempotencyKey, status: order.status,
            invoice: order.invoice, duplicate: true,
            error: order.error || '' } };
      }
      try {
        const sent = await this._timed(this.transport.submitOrder(order));
        order.status = sent.order.status; order.invoice = sent.order.invoice;
        order.error = sent.order.errorCode || '';
        return { order, remove: this.isFinalOrder(order.status),
          result: { key: order.idempotencyKey, status: order.status,
            invoice: order.invoice, duplicate: sent.duplicate,
            error: order.error } };
      } catch (e) {
        /* Submit failed but the shop may already HAVE this sale
           (received/printed, ack swept): read the real record
           back and adopt it instead of a stale queued label. */
        let rec = null;
        try { rec = await this._timed(
          this.transport.getOrder(order.idempotencyKey, 'phone')); }
        catch (e2) {}
        if (rec && rec.status) {
          order.status = rec.status; order.invoice = rec.invoice;
          order.error = rec.errorCode || rec.error || '';
          return { order, remove: this.isFinalOrder(order.status),
            result: { key: order.idempotencyKey, status: order.status,
              invoice: order.invoice, duplicate: true,
              error: order.error } };
        }
        order.status = this.queuedStatusFor(e);
        order.error = String((e && e.message) || e);
        return { order, remove: false,
          result: { key: order.idempotencyKey, status: order.status,
            invoice: null, error: order.error } };
      }
    }
    async orderStatus(key) {
      try {
        const rec = await this.transport.getOrder(key, 'phone');
        if (rec) {
          let list = this.outbox();
          if (this.isFinalOrder(rec.status)) {
            list = list.filter(o => o.idempotencyKey !== key); this._saveOutbox(list);
          }
          return { status: rec.status, invoice: rec.invoice, error: rec.errorCode || rec.error || '' };
        }
      } catch (e) { /* read failed: fall through to local/unknown */ }
      const local = this.outbox().find(o => o.idempotencyKey === key);
      return local ? { status: local.status, invoice: local.invoice } : { status: 'unknown', invoice: null };
    }

    /* ---- admin commands (Admin role only; destructive needs PIN again) ---- */
    commandOutbox() { return this._load('cng_mobile_command_outbox', []); }
    queueAdminCommand(type, payload, opts) {
      this.requireAdmin();
      opts = opts || {};
      const guard = Q.adminActionGuard(
        type === 'close-day' ? 'close-day' : type === 'reset-reports' ? 'reset-reports'
        : type === 'restore-backup' ? 'restore-backup' : type === 'product.delete' ? 'delete-product'
        : type === 'user.delete' ? 'delete-employee' : type === 'change-admin-pin' ? 'change-admin-pin' : type,
        this.session, { pinConfirmed: !!opts.pinConfirmed, online: true, computerConfirmed: true });
      if (!guard.ok && guard.reason === 'admin-pin-confirmation-required')
        throw new Error('Admin PIN confirmation required for ' + type);
      if (!opts.pinConfirmed && this.session.pinVerifiedAt &&
          Date.now() - this.session.pinVerifiedAt > 15 * 60 * 1000)
        throw new Error('Admin PIN again required (15-minute freshness) for ' + type);
      const cmd = Schema.makeCommand({ type, payload, deviceId: this.deviceId,
        actor: this.session, pinConfirmed: !!opts.pinConfirmed,
        pinVerifiedAt: this.session.pinVerifiedAt || Date.now() });
      const list = this.commandOutbox();
      if (!list.some(c => c.commandKey === cmd.commandKey)) list.push(cmd);
      if (this.storage.save('cng_mobile_command_outbox', list) === false ||
          !this.commandOutbox().some(c => c.commandKey === cmd.commandKey))
        throw new Error('storage-full');
      return cmd;
    }
    /* Staff commands: cashiers (non-Admin) enter stock + daily
       Owner Report; Admin is view/PDF/print/WhatsApp only for both.
       Receipt reprint: any staff. Other commands Admin-only. */
    queueStockAdd(payload) {
      if (!this.session) throw new Error('Login required');
      const isReceive = payload && payload.kind === 'stock-receive' &&
        /^\d{4}-\d{2}-\d{2}$/.test(String(payload.date || '')) &&
        payload.entries && typeof payload.entries === 'object';
      const isHeader = payload &&
        (payload.kind === 'stock-header-add' ||
         payload.kind === 'stock-header-delete') &&
        String(payload.name || '').trim();
      const qty = Number(payload && payload.qty);
      const isRaw = payload && payload.raw && payload.raw.id && qty > 0;
      const isOwner = payload && payload.kind === 'owner-report' &&
        /^\d{4}-\d{2}-\d{2}$/.test(String(payload.date || '')) &&
        payload.report && typeof payload.report === 'object';
      if (!isReceive && !isHeader && !isRaw && !isOwner)
        throw new Error('stock-add-invalid');
      /* Owner entry stays cashier-only; an Admin session may only
         RELAY a pending row a cashier already saved (savedBy set,
         relay flag from the pending resend) so Dec 14-16 style
         rows never sit stuck on the phone (2026-12-17). */
      /* Relay must never die on a savedBy name mismatch/blank
         (live 2026-12-17: Dec 14-16 stuck on phone, computer
         empty). The row was already saved on this approved phone;
         relay only carries it. Entry form stays cashier-only. */
      const ownerRelay = isOwner && payload.relay === true;
      if ((isOwner && !ownerRelay || isRaw) && this.session.role === 'admin')
        throw new Error('Cashier entry only — Admin view only');
      if (isHeader && (!this.session || this.session.role !== 'admin'))
        throw new Error('Admin PIN required');
      const cmd = Schema.makeCommand({ type: 'stock.add',
        payload, deviceId: this.deviceId,
        actor: this.session, pinVerifiedAt: this.session.pinVerifiedAt || Date.now() });
      const list = this.commandOutbox();
      if (!list.some(c => c.commandKey === cmd.commandKey)) list.push(cmd);
      if (this.storage.save('cng_mobile_command_outbox', list) === false ||
          !this.commandOutbox().some(c => c.commandKey === cmd.commandKey))
        throw new Error('storage-full');
      return cmd;
    }
    /* Receipts history search (date or invoice): any staff, like
       the computer Receipts page. Read-only on the computer — it
       only publishes that day's receipts for this phone to fetch. */
    queueArchiveLookup(payload) {
      if (!this.session) throw new Error('Login required');
      const okDate = payload && payload.kind === 'archive-lookup' &&
        /^\d{4}-\d{2}-\d{2}$/.test(String(payload.date || ''));
      const okInvoice = payload && payload.kind === 'archive-lookup' &&
        Number(payload.invoice) >= 1;
      if (!okDate && !okInvoice) throw new Error('archive-lookup-invalid');
      const cmd = Schema.makeCommand({ type: 'archive.lookup',
        payload, deviceId: this.deviceId,
        actor: this.session, pinVerifiedAt: this.session.pinVerifiedAt || Date.now() });
      const list = this.commandOutbox();
      if (!list.some(c => c.commandKey === cmd.commandKey)) list.push(cmd);
      if (this.storage.save('cng_mobile_command_outbox', list) === false ||
          !this.commandOutbox().some(c => c.commandKey === cmd.commandKey))
        throw new Error('storage-full');
      return cmd;
    }
    queueReprint(invoice, idempotencyKey) {
      if (!this.session) throw new Error('Login required');
      if (!invoice && !idempotencyKey) throw new Error('invoice-required');
      const payload = {};
      if (invoice) payload.invoice = Number(invoice);
      if (idempotencyKey) payload.idempotencyKey = String(idempotencyKey);
      const cmd = Schema.makeCommand({ type: 'receipt.reprint',
        payload, deviceId: this.deviceId,
        actor: this.session, pinVerifiedAt: this.session.pinVerifiedAt || Date.now() });
      /* One pending reprint per order, REUSED (live 2026-12-16
         19:56: every repeated Print tap / refresh replaced the
         pending command with a NEW key, so Firebase piled up stale
         duplicate reprint commands and fresh queued orders sat
         Waiting behind their serial claim/ack chain). A pending
         command for this order is the same print request: return
         it, never mint another. */
      let list = this.commandOutbox();
      const existing = list.find(c =>
        c.type === 'receipt.reprint' && c.payload &&
        ((idempotencyKey && c.payload.idempotencyKey === String(idempotencyKey)) ||
         (invoice && Number(c.payload.invoice) === Number(invoice))));
      /* Reuse only a FRESH pending command. A stale/failed one
         (submitted during a broken-listener period, ack lost,
         computer dedupes the claimed key) pinned every later
         Print tap to a dead key — replace it with a new key.
         Duplicate paper is still impossible: computer printCount
         proof + applied index dedupe by order. */
      if (existing && (existing.status === 'queued_auth' ||
          existing.status === 'queued' ||
          (existing.status !== 'queued_offline' &&
           Date.now() - (existing.ts || 0) < 90000))) return existing;
      if (existing) list = list.filter(c => c !== existing);
      list.push(cmd);
      if (this.storage.save('cng_mobile_command_outbox', list) === false ||
          !this.commandOutbox().some(c => c.commandKey === cmd.commandKey))
        throw new Error('storage-full');
      return cmd;
    }
    flushCommands(priorityKey) {
      return this._coalesce('commands',
        () => this._flushCommands(priorityKey));
    }
    async _flushCommands(priorityKey) {
      const results = [];
      const attempted = new Set();
      for (let round = 0; round < 4; round++) {
        const list = this.commandOutbox();
        const ordered = [...list]
          .filter(c => !attempted.has(c.commandKey))
          .sort((a, b) =>
            (b.commandKey === priorityKey) - (a.commandKey === priorityKey));
        if (!ordered.length) break;
        ordered.forEach(c => attempted.add(c.commandKey));
        /* Parallel per-command attempts: one slow command never
           starves the print command behind it. */
        const outcomes = await Promise.all(ordered.map(async cmd => {
          cmd.attempts = (cmd.attempts || 0) + 1;
          try {
            const sent = await this._timed(
              this.transport.submitCommand(cmd));
            cmd.status = sent.command.status; cmd.error = '';
            return { cmd,
              remove: ['applied', 'rejected'].indexOf(cmd.status) > -1,
              result: { key: cmd.commandKey, type: cmd.type,
                status: cmd.status, result: sent.command.result } };
          } catch (e) {
            cmd.status = this.queuedStatusFor(e);
            cmd.error = String((e && e.message) || e);
            return { cmd, remove: false,
              result: { key: cmd.commandKey, type: cmd.type,
                status: cmd.status, error: cmd.error } };
          }
        }));
        let latest = this.commandOutbox();
        for (const out of outcomes) {
          results.push(out.result);
          if (out.remove)
            latest = latest.filter(c => c.commandKey !== out.cmd.commandKey);
          else {
            const idx = latest.findIndex(c =>
              c.commandKey === out.cmd.commandKey);
            if (idx > -1) latest[idx] = out.cmd; else latest.push(out.cmd);
          }
        }
        this.storage.save('cng_mobile_command_outbox', latest);
      }
      return results;
    }
    /* Refresh command states from the queue; applied/rejected leave outbox. */
    async refreshCommandStatuses() {
      let list = this.commandOutbox(); const out = [];
      for (const cmd of [...list]) {
        try {
          const rec = await this.transport.getCommand(cmd.commandKey);
          if (rec) {
            cmd.status = rec.status; cmd.result = rec.result;
            if (['applied', 'rejected'].indexOf(cmd.status) > -1)
              list = list.filter(c => c.commandKey !== cmd.commandKey);
          }
        } catch (e) { cmd.error = String(e && e.message || e); }
        const idx = list.findIndex(c => c.commandKey === cmd.commandKey);
        if (idx > -1) list[idx] = cmd;
        out.push({ key: cmd.commandKey, type: cmd.type, status: cmd.status, result: cmd.result });
      }
      this.storage.save('cng_mobile_command_outbox', list);
      return out;
    }
    async computerStatus() {
      /* Offline/network failure must surface (header shows amber
         No internet), never null — null means no heartbeat record
         (computer offline, red). */
      return this.transport.getComputerStatus();
    }
  }
  return { MobileClient };
});

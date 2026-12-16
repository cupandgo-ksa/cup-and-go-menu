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
      this.deviceId = opts.deviceId || this._load('cng_mobile_device_id', null) ||
        ('phone-' + Math.random().toString(36).slice(2, 10));
      this.storage.save('cng_mobile_device_id', this.deviceId);
      this.session = null;   // {role, name, sectors} after PIN login
    }
    _load(k, d) { const v = this.storage.load(k, d); return v == null ? d : v; }
    /* One hung request must never freeze the queue as Sending
       forever (live 2026-12-16 20:37: refresh joined a dead
       promise, received order never printed, next stayed Waiting).
       Every submit/read races a 10s timeout; the record stays
       queued and the next flush retries the same key. */
    _timed(promise, ms) {
      return Promise.race([promise, new Promise((_, rej) =>
        setTimeout(() => { const e = new Error('request-timeout');
          e.code = 'timeout'; rej(e); }, ms || 10000))]);
    }
    /* Flushes never overlap: concurrent flushes each saved a whole
       outbox snapshot and deleted/resurrected each other's records
       (a Print command queued mid-flush vanished). Chain them. */
    _chain(kind, fn) {
      const prev = this['_flushChain_' + kind] || Promise.resolve();
      const run = prev.catch(() => {}).then(fn);
      this['_flushChain_' + kind] = run.catch(() => {});
      return run;
    }

    /* ---- pairing (one-time, Admin setup; daily login is PIN only) ---- */
    pairing() { return this._load('cng_mobile_pairing', null); }
    savePairing(p) {  // {shopId, uid, pairedAt, approvedBy} — no PIN, no secret
      const rec = { deviceId: this.deviceId, shopId: p.shopId, uid: p.uid,
        pairedAt: p.pairedAt || Date.now(), approvedBy: p.approvedBy || 'Admin' };
      /* Truthful save (audit bug 27): quota failure must surface,
         never report paired when nothing was stored. */
      if (this.storage.save('cng_mobile_pairing', rec) === false ||
          !this.isPaired())
        throw new Error('storage-full');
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
      return this._chain('orders', () => this._flushOrders(priorityKey));
    }
    async _flushOrders(priorityKey) {
      const results = [];
      let list = this.outbox();
      const ordered = [...list].sort((a, b) =>
        (b.idempotencyKey === priorityKey) - (a.idempotencyKey === priorityKey));
      for (const order of ordered) {
        order.attempts = (order.attempts || 0) + 1;
        try {
          const sent = await this._timed(this.transport.submitOrder(order));
          order.status = sent.order.status; order.invoice = sent.order.invoice;
          if (this.isFinalOrder(order.status))
            list = list.filter(o => o.idempotencyKey !== order.idempotencyKey);
          results.push({ key: order.idempotencyKey, status: order.status, invoice: order.invoice, duplicate: sent.duplicate, error: sent.order.errorCode || '' });
        } catch (e) {
          /* Submit failed but the shop may already HAVE this sale
             (received/printed, ack swept — live 2026-12-15 Print
             status (3) stuck 'No internet' while online): read the
             real record back and adopt it instead of stale offline. */
          let rec = null;
          try { rec = await this._timed(this.transport.getOrder(order.idempotencyKey, 'phone')); } catch (e2) {}
          if (rec && rec.status) {
            order.status = rec.status; order.invoice = rec.invoice;
            order.error = rec.errorCode || rec.error || '';
            if (this.isFinalOrder(order.status))
              list = list.filter(o => o.idempotencyKey !== order.idempotencyKey);
            results.push({ key: order.idempotencyKey, status: order.status,
              invoice: order.invoice, duplicate: true, error: order.error });
            const idx2 = list.findIndex(o => o.idempotencyKey === order.idempotencyKey);
            if (idx2 > -1) list[idx2] = order;
            this._saveOutbox(list);
            continue;
          }
          /* Keep queued + surface the EXACT error (permission/identity/
             rules) instead of hiding it as generic offline. */
          order.status = 'queued_offline';
          order.error = String((e && e.message) || e);
          results.push({ key: order.idempotencyKey, status: 'queued_offline',
            invoice: null, error: order.error });
        }
        const idx = list.findIndex(o => o.idempotencyKey === order.idempotencyKey);
        if (idx > -1) list[idx] = order;
        this._saveOutbox(list);
      }
      return results;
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
      if ((isOwner || isRaw) && this.session.role === 'admin') /* Stock submit allowed for Admin on mobile/PWA */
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
      if (existing && existing.status !== 'queued_offline' &&
          Date.now() - (existing.ts || 0) < 90000) return existing;
      if (existing) list = list.filter(c => c !== existing);
      list.push(cmd);
      if (this.storage.save('cng_mobile_command_outbox', list) === false ||
          !this.commandOutbox().some(c => c.commandKey === cmd.commandKey))
        throw new Error('storage-full');
      return cmd;
    }
    flushCommands(priorityKey) {
      return this._chain('commands', () => this._flushCommands(priorityKey));
    }
    async _flushCommands(priorityKey) {
      const results = [];
      let list = this.commandOutbox();
      const ordered = [...list].sort((a, b) =>
        (b.commandKey === priorityKey) - (a.commandKey === priorityKey));
      for (const cmd of ordered) {
        cmd.attempts = (cmd.attempts || 0) + 1;
        try {
          const sent = await this._timed(this.transport.submitCommand(cmd));
          cmd.status = sent.command.status;
          if (['applied', 'rejected'].indexOf(cmd.status) > -1)
            list = list.filter(c => c.commandKey !== cmd.commandKey);
          results.push({ key: cmd.commandKey, type: cmd.type, status: cmd.status,
            result: sent.command.result });
        } catch (e) {
          /* Never throw away the whole flush (phone sat on
             'Checking print status' forever): keep this command
             queued with its reason, continue the rest, retry on
             the next refresh. */
          cmd.status = 'queued_offline';
          cmd.error = String(e && e.message || e);
          results.push({ key: cmd.commandKey, type: cmd.type,
            status: 'queued_offline', error: cmd.error });
        }
        const idx = list.findIndex(c => c.commandKey === cmd.commandKey);
        if (idx > -1) list[idx] = cmd;
        this.storage.save('cng_mobile_command_outbox', list);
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

/* Transport interface between phone, online queue and shop computer.
   MockTransport is the local/test implementation with the same semantics
   the Firebase implementation must provide (see docs/FIREBASE-CONTRACT.md):
     submitOrder(order)            create-only; same key returns existing
     claimOrder(key, computerId)   compare-and-set queued -> claimed, once
     writeOrderStatus(key, patch)  computer only
     getOrder(key) / listQueued()
     submitCommand(cmd) / claimCommand / writeCommandStatus
     publishCatalog(cat) / getCatalog()
     setComputerStatus(s) / getComputerStatus()
   Online flags are per side so tests can drop phone or computer link. */
(function (root, factory) {
  const fb = (typeof module === 'object' && module.exports)
    ? require('./firebase-transport.js') : root.CNGPosFirebase;
  const api = factory(fb);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.CNGPosTransport = api;
})(typeof self !== 'undefined' ? self : this, function (Fb) {
  'use strict';
  const clone = o => JSON.parse(JSON.stringify(o));

  class OfflineError extends Error {
    constructor(side) { super(side + ' offline'); this.code = 'offline'; this.side = side; }
  }

  class MockTransport {
    constructor() {
      this.phoneOnline = true;      // phone -> queue link
      this.computerOnline = true;   // computer -> queue link
      this.orders = new Map();      // idempotencyKey -> order record
      this.commands = new Map();    // commandKey -> command record
      this.catalog = null;
      this.computerStatus = null;
      this.pairingRequests = new Map();
      this.devices = new Map();
      this.bundles = new Map();
      this.reports = null; this.todayCount = null;
      this.receipts = new Map(); this.holdBills = new Map();
      this.securityEvents = []; this.staffRegistry = new Map();
      this._listeners = [];
    }
    onChange(fn) { this._listeners.push(fn); }
    _emit(kind, key) { this._listeners.forEach(f => { try { f(kind, key); } catch (e) {} }); }
    _phone() { if (!this.phoneOnline) throw new OfflineError('phone'); }
    _computer() { if (!this.computerOnline) throw new OfflineError('computer'); }

    async submitOrder(order) {
      this._phone();
      const existing = this.orders.get(order.idempotencyKey);
      if (existing) return { duplicate: true, order: clone(existing) };
      const rec = clone(order); rec.status = 'queued'; rec.updatedAt = Date.now();
      this.orders.set(rec.idempotencyKey, rec);
      this._emit('order', rec.idempotencyKey);
      return { duplicate: false, order: clone(rec) };
    }
    async getOrder(key, side) {
      if (side === 'computer') this._computer(); else this._phone();
      const r = this.orders.get(key); return r ? clone(r) : null;
    }
    async listQueuedOrders() {
      this._computer();
      return [...this.orders.values()].filter(o => o.status === 'queued')
        .sort((a, b) => a.ts - b.ts).map(clone);
    }
    /* Claim once: only the first computer to CAS queued->claimed wins;
       a second claim (duplicate listener / second PC) gets claimed:false. */
    async claimOrder(key, computerId) {
      this._computer();
      const r = this.orders.get(key);
      if (!r) return { claimed: false, reason: 'missing', order: null };
      if (r.status === 'claimed' && r.claimedBy === computerId)
        return { claimed: true, resumed: true, order: clone(r) };
      const stale = r.status === 'claimed' &&
        Date.now() - (r.claimedAt || r.updatedAt || 0) > 60000;
      if (r.status !== 'queued' && !stale)
        return { claimed: false, reason: r.status, order: clone(r) };
      r.status = 'claimed'; r.claimedBy = computerId;
      r.claimedAt = Date.now(); r.updatedAt = Date.now();
      this._emit('order', key);
      return { claimed: true, order: clone(r) };
    }
    async writeOrderStatus(key, patch) {
      this._computer();
      const r = this.orders.get(key); if (!r) throw new Error('Unknown order ' + key);
      Object.assign(r, clone(patch), { updatedAt: Date.now() });
      this._emit('order', key);
      return clone(r);
    }

    async submitCommand(cmd) {
      this._phone();
      const existing = this.commands.get(cmd.commandKey);
      if (existing) return { duplicate: true, command: clone(existing) };
      const rec = clone(cmd); rec.status = 'queued'; rec.updatedAt = Date.now();
      this.commands.set(rec.commandKey, rec);
      this._emit('command', rec.commandKey);
      return { duplicate: false, command: clone(rec) };
    }
    async listQueuedCommands() {
      this._computer();
      return [...this.commands.values()].filter(c => c.status === 'queued')
        .sort((a, b) => a.ts - b.ts).map(clone);
    }
    async claimCommand(key, computerId) {
      this._computer();
      const r = this.commands.get(key);
      if (!r) return { claimed: false, reason: 'missing', command: null };
      if (r.status === 'claimed' && r.claimedBy === computerId)
        return { claimed: true, resumed: true, command: clone(r) };
      const stale = r.status === 'claimed' &&
        Date.now() - (r.claimedAt || r.updatedAt || 0) > 60000;
      if (r.status !== 'queued' && !stale)
        return { claimed: false, reason: r.status, command: clone(r) };
      r.status = 'claimed'; r.claimedBy = computerId;
      r.claimedAt = Date.now(); r.updatedAt = Date.now();
      return { claimed: true, command: clone(r) };
    }
    async writeCommandStatus(key, patch) {
      this._computer();
      const r = this.commands.get(key); if (!r) throw new Error('Unknown command ' + key);
      Object.assign(r, clone(patch), { updatedAt: Date.now() });
      this._emit('command', key);
      return clone(r);
    }
    async getCommand(key) {
      this._phone();
      const r = this.commands.get(key); return r ? clone(r) : null;
    }

    async listClaimedOrders() {
      this._computer();
      return [...this.orders.values()].filter(o => o.status === 'claimed').map(clone);
    }
    async listClaimedCommands() {
      this._computer();
      return [...this.commands.values()].filter(c => c.status === 'claimed').map(clone);
    }
    async listAwaitingCommands() {
      this._computer();
      return [...this.commands.values()]
        .filter(c => c.status === 'awaiting_computer_confirm').map(clone);
    }
    /* Pairing/registry/bundle mirrors of FirebaseTransport (mock semantics). */
    async submitPairingRequest(req) {
      this._phone();
      const id = req.id || ('pair-' + Date.now());
      if (this.pairingRequests.has(id)) return { id, duplicate: true, request: clone(this.pairingRequests.get(id)) };
      const rec = Object.assign({}, clone(req), { id, status: 'pending', createdAt: Date.now() });
      this.pairingRequests.set(id, rec);
      return { id, duplicate: false, request: clone(rec) };
    }
    async getPairingRequest(id) {
      const r = this.pairingRequests.get(id); return r ? clone(r) : null;
    }
    async listPairingRequests() {
      this._computer();
      return [...this.pairingRequests.values()].filter(r => r.status === 'pending').map(clone);
    }
    async setPairingRequestStatus(id, status) {
      this._computer();
      const r = this.pairingRequests.get(id); if (!r) throw new Error('Unknown pairing request');
      r.status = status; return clone(r);
    }
    async upsertStaffRegistry(uid, entry) {
      this._computer(); this.staffRegistry.set(uid, clone(entry)); return clone(entry);
    }
    async approveDevice(device) {
      this._computer();
      const rec = Object.assign({}, clone(device), { active: true, pairedAt: Date.now() });
      this.devices.set(device.deviceId, rec); return clone(rec);
    }
    async revokeDevice(deviceId) {
      this._computer();
      const rec = this.devices.get(deviceId); if (!rec) throw new Error('Unknown device');
      rec.active = false; rec.revokedAt = Date.now();
      this.bundles.delete(deviceId);
      return clone(rec);
    }
    async publishBundle(deviceId, deviceUid, encrypted, verifierVersion) {
      this._computer();
      const rec = Object.assign({ deviceUid, verifierVersion, updatedAt: Date.now() }, clone(encrypted));
      this.bundles.set(deviceId, rec); return clone(rec);
    }
    async getBundle(deviceId) {
      this._phone();
      const b = this.bundles.get(deviceId); return b ? clone(b) : null;
    }
    async publishReports(reports, todayCount) {
      this._computer();
      if (reports) this.reports = clone(reports);
      if (todayCount) this.todayCount = clone(todayCount);
      return { ok: true };
    }
    async getReports() { this._phone(); return this.reports ? clone(this.reports) : null; }
    async getTodayCount() { this._phone(); return this.todayCount ? clone(this.todayCount) : null; }
    async publishReceipt(sale) {
      this._computer(); this.receipts.set(sale.invoice, clone(sale)); return clone(sale);
    }
    async listReceipts() {
      this._phone();
      return [...this.receipts.values()].sort((a, b) => b.ts - a.ts).map(clone);
    }
    async upsertHoldBill(bill) {
      this._phone(); this.holdBills.set(bill.id, clone(bill)); return clone(bill);
    }
    async listHoldBills() {
      this._phone();
      return [...this.holdBills.values()].filter(b => b.status === 'held').map(clone);
    }
    async deleteHoldBill(id) { this._phone(); this.holdBills.delete(id); return { ok: true }; }
    async logSecurityEvent(type, extra) {
      const ev = Object.assign({ type, ts: Date.now() }, extra || {});
      this.securityEvents.push(ev); return { id: 'ev-' + this.securityEvents.length };
    }
    async publishCatalog(cat) {
      this._computer();
      if (this.catalog && cat.version <= this.catalog.version)
        return { published: false, reason: 'stale-version', catalog: clone(this.catalog) };
      this.catalog = clone(cat); this._emit('catalog', null);
      return { published: true, catalog: clone(cat) };
    }
    async getCatalog(side) {
      if (side === 'computer') this._computer(); else this._phone();
      return this.catalog ? clone(this.catalog) : null;
    }
    async setComputerStatus(s) {
      this._computer();
      this.computerStatus = Object.assign({}, clone(s), { at: Date.now() });
      return clone(this.computerStatus);
    }
    async getComputerStatus() {
      this._phone();
      return this.computerStatus ? clone(this.computerStatus) : null;
    }
  }

  /* Firebase implementation: shared/firebase-transport.js (REST, Spark).
     Load order in browser: schema.js, auth.js, firebase-transport.js,
     transport.js. Config is public identifiers only; deployment sets it. */
  const FirebaseTransport = Fb.FirebaseTransport;

  return { MockTransport, FirebaseTransport, OfflineError };
});

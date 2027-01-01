/* Shop-computer master (ONE logic for shared/, mobile bundle and the
   computer POS copy — do not edit copies separately): the ONLY place
   invoice numbers, sales, stock,
   day-close and reports are decided. Counter selling stays fully offline;
   this module only adds the mobile queue listener on top of the same
   master data (sales / seq / stock / closings / businessDay).
   Storage adapter: {load(key, fallback), save(key, value)} — in the real
   POS this wraps the existing localStorage keys; in tests, a Map.
   Printer adapter: async print(html) -> true/false — in the real POS this
   is the existing Electron posBridge.printReceipt (exact same receipt). */
(function (root, factory) {
  const api = factory(
    (typeof module === 'object' && module.exports) ? require('./schema.js') : root.CNGPosSchema,
    (typeof module === 'object' && module.exports) ? require('./queue-core.js') : root.CNGMobileQueue);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.CNGPosMaster = api;
})(typeof self !== 'undefined' ? self : this, function (Schema, Q) {
  'use strict';

  class ComputerMaster {
    constructor(opts) {
      opts = opts || {};
      if (!opts.storage || !opts.transport) throw new Error('storage + transport required');
      this.storage = opts.storage;
      this.transport = opts.transport;
      this.computerId = opts.computerId || 'shop-computer';
      this.printer = opts.printer || { print: async () => false, openDrawer: async () => false };
      this.receiptHTML = opts.receiptHTML || ((order, sale, settings) => Q.receiptHTML(order, sale, settings));
      this.getSettings = opts.getSettings || (() => ({}));
      this.getCatalogData = opts.getCatalogData || (() => ({ categories: [], products: [] }));
      this.applyAdmin = opts.applyAdmin || {};   // type -> fn(payload, master, cmd) (real POS editors)
      this.confirmDestructive = opts.confirmDestructive || (async () => false); // human tap on PC
      /* Authorization hooks (listener wires the device/staff registries).
         Return {ok:false, errors:[...]} to reject before any master write.
         Absent hooks = allow (mock/unit use only; the real listener
         always provides them). Employee receipt.reprint is authorized
         here too (approved device + known staff), never Admin-only. */
      this.authorizeOrder = opts.authorizeOrder || null;
      this.authorizeCommand = opts.authorizeCommand || null;
      this.audit = opts.audit || null;  // fn(event) local audit sink (reprint etc.)
      this.getReportsData = opts.getReportsData || null; // optional override
      this.keys = Object.assign({
        sales: 'cng_pos_sales_v1', seq: 'cng_pos_seq_v1', ticketSeq: 'cng_pos_ticket_seq_v1', stock: 'cng_pos_stock_v1',
        closings: 'cng_pos_closings_v1', businessDay: 'cng_pos_business_day_v1',
        processed: 'cng_pos_mobile_processed_v1', appliedCommands: 'cng_pos_mobile_commands_v1',
        expenses: 'cng_pos_expenses_v1', audit: 'cng_pos_audit_log_v1',
        backup: 'posAutoBackupAt', archiveCompact: 'cng_pos_archive_compact_v1',
        niqatiFree: 'cng_pos_niqati_free_v1'
      }, opts.keys || {});
      this.online = true;
      this._ackResyncDone = false; // one legacy printed-ack sweep per start
      this._printInFlight = {}; // key -> promise: one paper per order
    }
    _load(k, d) { const v = this.storage.load(k, d); return v == null ? d : v; }
    sales() { return this._load(this.keys.sales, []); }
    seq() { return this._load(this.keys.seq, 0); }
    ticketSeq() { return this._load(this.keys.ticketSeq, 0); }
    stock() { return this._load(this.keys.stock, {}); }
    closings() { return this._load(this.keys.closings, []); }
    businessDay() { return this._load(this.keys.businessDay, null); }
    processed() { return this._load(this.keys.processed, {}); }
    reportTotal(date) {
      return Schema.round2(this.sales().filter(s => !date || s.date === date)
        .reduce((a, s) => a + s.total, 0));
    }
    dayClosed(date) { return this.closings().some(c => c.date === date); }

    /* Process every queued mobile order + admin command once. Safe to call
       repeatedly / on reconnect: claim CAS + local processed index make
       duplicates no-ops even if status write-back failed last time. */
    /* Single-flight poll (live 2026-12-16 19:56): the listener
       watchdog starts a fresh tick after 12s while a slow poll is
       still running, so overlapping polls raced the same claims /
       ack chains and fresh queued orders sat Waiting while
       heartbeat + presence stayed green. One poll at a time; a
       call during a poll queues exactly one rerun after it. */
    pollOnce() {
      if (this._pollRunning) {
        this._pollAgain = true;
        return this._pollRunning;
      }
      const run = (async () => {
        let results;
        do {
          this._pollAgain = false;
          results = await this._pollOnceInner();
        } while (this._pollAgain);
        return results;
      })();
      this._pollRunning = run.then(
        r => { this._pollRunning = null; return r; },
        e => { this._pollRunning = null; throw e; });
      return this._pollRunning;
    }
    async _pollOnceInner() {
      const results = { orders: [], commands: [] };
      /* Instant happy path (Mohammed 2026-12-15 23:09: print used
         to be instant, now slow): fetch queued orders + every
         command list IN PARALLEL — the old serial chain put 4-5
         network round trips before a Print tap could print. */
      /* PRINT DELAY (Mohammed 2026-12-16 03:06, FULL v1.4.98 still
         3-4s): the happy path waited for the SLOWEST of four list
         queries. Awaiting-confirmation + claimed-command lists are
         recovery work — fetch them beside the print, collect them
         after queued orders/reprints have printed. */
      const lateListsP = Promise.all([
        (this.transport.listAwaitingCommands
          ? this.transport.listAwaitingCommands() : [])
          .then(v => ({ v }), e => ({ e })),
        (this.transport.listClaimedCommands
          ? this.transport.listClaimedCommands()
              .then(list => list.filter(c => c.claimedBy === this.computerId ||
                Date.now() - (c.claimedAt || c.updatedAt || 0) > 60000))
          : []).then(v => ({ v }), e => ({ e }))]);
      const fetched = await Promise.all([
        this.transport.listQueuedOrders()
          .then(v => ({ v }), e => ({ e })),
        this.transport.listQueuedCommands()
          .then(v => ({ v }), e => ({ e }))]);
      /* Orders-list failure is ISOLATED (live 2026-12-16 20:55:
         a fatal orders-list error before commands meant a waiting
         Print command never ran). Queued orders retry next poll;
         print commands, claimed/unfinished resume and ack sweeps
         below still run this poll. */
      const queued = fetched[0].e ? [] : fetched[0].v;
      if (fetched[0].e) {
        results.ordersError =
          String((fetched[0].e && fetched[0].e.message) || fetched[0].e);
        this.online = fetched[0].e.code !== 'offline' ||
          !!(fetched[1] && fetched[1].v);
      } else this.online = true;
      /* Legacy held orders auto-release on the next poll (no Admin
         permission hold): they book today at master prices/VAT and
         print once, even though their remote status is held_for_admin
         and they appear in neither the queued nor claimed list. */
      /* Resume EVERY unfinished local order first (held legacy,
         received-but-never-printed after a crash/hang between the
         received write and the print, print-failed): remote status
         received_by_shop is in neither queued nor claimed list, so
         without this those orders sat unprinted forever. One bad
         order must never kill the poll for the rest. */
      const seen = new Set();
      const run = async key => {
        if (!key || seen.has(key)) return;
        seen.add(key);
        try { results.orders.push(await this.processOrder(key)); }
        catch (e) { results.orders.push({ idempotencyKey: key, status: 'error',
          errors: [String(e && e.message || e)] }); }
      };
      /* Print commands FIRST (live 2026-12-15 22:47: new mobile sale
         Received + side toast, phone Print tap never printed): a
         human Print tap must never wait behind queued/claimed orders,
         backlog retries (each can hang 20s on the printer dialog) or
         the ack sweep. A reprint for a not-yet-booked order books
         that order first inside processCommand, so command-first is
         safe. Each command list is isolated: one failing list (slow
         node, denied query) never kills the print commands. */
      /* Delay stack removed (Mohammed 2026-12-15 23:24: print came
         after 2 minutes): every queued command used to run serially
         in one poll — duplicate auto-queued reprints for the same
         stuck orders, admin commands, a destructive confirm dialog —
         each print attempt hanging up to 20s, so a fresh Print tap
         waited minutes behind old work. Now: reprint commands FIRST
         (newest tap first), duplicates for the same order in the
         same poll resolve without printing again, and non-print
         commands run in the background chain below, never in front
         of a receipt. */
      const cmdSeen = new Set();
      const allCmds = [];
      for (const f of fetched.slice(1))
        for (const c of f.v || []) {
          if (!c || !c.commandKey || cmdSeen.has(c.commandKey)) continue;
          cmdSeen.add(c.commandKey); allCmds.push(c);
        }
      const reprints = allCmds.filter(c => c.type === 'receipt.reprint')
        .sort((a, b) => (b.ts || 0) - (a.ts || 0));
      const otherCmds = allCmds.filter(c => c.type !== 'receipt.reprint');
      const printSeen = new Set();
      const dupReprints = [];
      /* Group duplicates per order, newest first. Only the newest
         tap prints in the foreground; duplicates resolve applied
         (skipPrint, no second paper) in the background — UNLESS
         the newest did NOT print (rejected / printed:false /
         error, e.g. its ack was lost or it raced the booking):
         then the next duplicate is PROMOTED to a real print
         attempt in this same poll instead of being skipPrint-
         resolved while no paper ever came out. At most one
         promotion per order per poll (printer-down must not
         serial-hang on every duplicate). */
      const reprintGroups = new Map();
      for (const c of reprints) {
        const pk = (c.payload && (c.payload.idempotencyKey ||
          ('inv:' + c.payload.invoice))) || c.commandKey;
        if (!reprintGroups.has(pk)) reprintGroups.set(pk, []);
        reprintGroups.get(pk).push(c);
      }
      const cmdPrinted = r => !!(r && r.status === 'applied' &&
        r.result && r.result.printed);
      for (const [pk, group] of reprintGroups) {
        printSeen.add(pk);
        let printed = false, attempts = 0;
        for (const c of group) {
          if (printed || attempts >= 2) { dupReprints.push(c); continue; }
          attempts++;
          try {
            const r = await this.processCommand(c.commandKey,
              { commandType: c.type });
            results.commands.push(r);
            if (cmdPrinted(r)) printed = true;
          } catch (e) { results.commands.push(
            { commandKey: c.commandKey, status: 'error',
              errors: [String(e && e.message || e)] }); }
        }
      }
      for (const o of queued) await run(o.idempotencyKey);
      // Crash recovery: orders claimed by this computer but not
      // finished (printer/power cut) resume; processed index prevents doubles.
      if (this.transport.listClaimedOrders) {
        const claimed = await this.transport.listClaimedOrders().catch(() => []);
        for (const o of claimed)
          /* Own claims resume at once; a claim left by a previous
             computerId / crashed session older than 60s is taken
             over (transport claim CAS reassigns it) instead of
             sitting invisible forever while the phone waits. */
          if (o.claimedBy === this.computerId ||
              Date.now() - (o.claimedAt || o.updatedAt || 0) > 60000)
            await run(o.idempotencyKey);
      }
      /* Recovery command lists, collected only now that the fresh
         Print tap / queued order has printed. */
      for (const f of await lateListsP)
        for (const c of f.v || []) {
          if (!c || !c.commandKey || cmdSeen.has(c.commandKey)) continue;
          cmdSeen.add(c.commandKey);
          if (c.type === 'receipt.reprint') {
            const pk = (c.payload && (c.payload.idempotencyKey ||
              ('inv:' + c.payload.invoice))) || c.commandKey;
            /* Promote a late duplicate when the foreground tap
               never printed this order (printCount proof). */
            const rkey = c.payload && c.payload.idempotencyKey;
            const alreadyPrinted = rkey &&
              (((this.processed()[rkey] || {}).printCount > 0) ||
               (this._printedKeys && this._printedKeys.has(rkey)));
            if (printSeen.has(pk) && alreadyPrinted) {
              dupReprints.push(c); continue;
            }
            if (printSeen.has(pk) && !rkey) {
              dupReprints.push(c); continue;
            }
            printSeen.add(pk);
            try { results.commands.push(
              await this.processCommand(c.commandKey,
                { commandType: c.type })); }
            catch (e) { results.commands.push({ commandKey: c.commandKey,
              status: 'error', errors: [String(e && e.message || e)] }); }
          } else otherCmds.push(c);
        }
      /* Audit 6 (re-audit): held / crash-recovery resume runs
         in the FOREGROUND, after fresh Print taps,
         queued and claimed orders — never in the background chain
         behind admin commands or a confirm dialog, where the
         printed ack lagged the paper and a phone re-tap could
         print a second copy. _printOnce awaits its ack flush, so
         when this poll returns the phone already sees
         printed_inside. The in-flight print guard keeps a
         watchdog-overlapping tick from printing the same order
         twice. Print-failed BACKLOG stays background below
         (Mohammed 2026-12-15 print-delay rule: a hanging backlog
         retry must never block the poll / next Print tap; its
         failed status is already acked, and its retry ack
         flushes awaited inside _printOnce when it runs). */
      for (const u of this.unfinishedOrders())
        if (u.status === 'held_for_admin' ||
            u.status === 'received_by_shop')
          await run(u.idempotencyKey);
      /* Ack sweep + non-print commands run in a guarded
         BACKGROUND chain, never awaited by the poll: the tick
         finishes in seconds, so the next Print tap's stream tick
         is never stuck behind 12 ack writes or an admin confirm
         dialog. Claim CAS + processed index + the in-flight
         print guard keep background vs foreground from ever
         double-booking/double-printing. */
      /* Audit 6: printed-ack must not lag paper in a background
         chain — phone re-tap printed a second copy while the ack
         waited. Flush ackPending acks (parallel, bounded) in the
         foreground BEFORE starting the background chain, so a
         backlog retry can never interleave ahead of the ack or
         the next Print command. Legacy sweep + backlog retries
         stay background; a failed flush keeps ackPending. */
      await this._resyncAcks({ pendingOnly: true }).catch(() => {});
      await this._resyncCommandAcks().catch(() => {});
      this._bgCmds = (this._bgCmds || []).concat(otherCmds);
      this._bgDupReprints = (this._bgDupReprints || []).concat(dupReprints);
      if (!this._bgRunning) {
        this._bgRunning = true;
        this._bgPromise = (async () => {
          try {
            do {
              this._bgAgain = false;
              const cmds = this._bgCmds || []; this._bgCmds = [];
              /* Print-failed retries before admin commands: paper
                 + its ack never wait behind a confirm dialog. */
              /* Rotating backlog window: slice(0,2) forever starved
                 every print-failed order past the first two. Each
                 background pass takes the next 2 (wrapping), so
                 all of them retry in turn, zero taps. */
              const backlog = this.unfinishedOrders()
                .filter(x => x.status === 'received_print_failed');
              if (backlog.length) {
                const off = (this._backlogOffset || 0) % backlog.length;
                const window2 = backlog.slice(off, off + 2)
                  .concat(backlog.slice(0,
                    Math.max(0, off + 2 - backlog.length)));
                this._backlogOffset = off + window2.length;
                for (const u of window2) {
                  try { await this.processOrder(u.idempotencyKey); }
                  catch (e) {}
                }
              }
              for (const c of cmds) {
                try { await this.processCommand(c.commandKey); } catch (e) {}
              }
              /* Stale duplicate reprints: resolve applied in
                 parallel batches, skipPrint — the newest tap already
                 printed (or print-failed truthfully); never a
                 second paper, never in front of a fresh order. */
              const dups = this._bgDupReprints || [];
              this._bgDupReprints = [];
              /* Background dup promotion: skipPrint only when the
                 order's paper is proven (printCount > 0). If it
                 never printed, the first duplicate per order runs
                 for real; the rest skip. One paper, never zero. */
              const bgSeen = new Set();
              const bgJobs = dups.map(c => {
                const rkey = c.payload && c.payload.idempotencyKey;
                const pk = rkey || ('inv:' +
                  (c.payload && c.payload.invoice)) || c.commandKey;
                const proven = rkey &&
                  (((this.processed()[rkey] || {}).printCount > 0) ||
                   (this._printedKeys && this._printedKeys.has(rkey)));
                const promote = !proven && rkey && !bgSeen.has(pk);
                if (promote) bgSeen.add(pk);
                return { c, skipPrint: !promote };
              });
              for (const job of bgJobs.filter(j => !j.skipPrint))
                await this.processCommand(job.c.commandKey,
                  { commandType: job.c.type }).catch(() => {});
              const skips = bgJobs.filter(j => j.skipPrint);
              for (let i = 0; i < skips.length; i += 6)
                await Promise.all(skips.slice(i, i + 6).map(j =>
                  this.processCommand(j.c.commandKey,
                    { skipPrint: true, commandType: j.c.type })
                    .catch(() => {})));
              await this._resyncAcks().catch(() => {});
              await this._resyncCommandAcks().catch(() => {});
            } while (this._bgAgain);
          } finally { this._bgRunning = false; }
        })();
      } else this._bgAgain = true;
      return results;
    }

    async processOrder(key) {
      const processed = this.processed();
      if (processed[key]) {  // already saved locally: never save/print twice
        const rec = processed[key];
        if (rec.status === 'held_for_admin') {
          /* Legacy hold (pre-v1.4.4 VAT/price/day-close): Mohammed's rule
             is NO Admin permission hold — release automatically, book
             today at master prices/VAT and print. Cashier and Admin
             orders alike print straight inside. */
          return this.releaseHeldOrder(key, { acceptPaidTotal: true });
        }
        if (rec.noPrint && !rec.printWanted) {
          /* Auto-print tick OFF when this order booked: sale is saved,
             no inside print was wanted. A duplicate/resubmit (phone
             auto-refresh, Retry) must NEVER print it later — only an
             explicit Reprint-inside command prints. Heal the ack only. */
          await this._writeStatusChain(key,
            { status: 'received_by_shop', invoice: rec.invoice }).catch(() => {});
          return Object.assign({ duplicate: true }, rec);
        }
        if (rec.status === 'received_by_shop' && !(rec.printCount > 0)) {
          /* Sale saved + received written, print never finished
             (crash, hang, update restart): resume the print now,
             same invoice, no second sale. */
          const retried = await this.retryPrint(key, { automatic: true });
          return Object.assign({ duplicate: true, resumed: true }, retried);
        }
        if (rec.status === 'received_print_failed') {
          const retried = await this.retryPrint(key, { automatic: true });
          return Object.assign({ duplicate: true }, retried);
        }
        await this._flushAck(key);
        return Object.assign({ duplicate: true }, rec);
      }
      const claim = await this.transport.claimOrder(key, this.computerId);
      if (!claim.claimed) return { duplicate: true, status: claim.reason, invoice: claim.order && claim.order.invoice };
      const order = claim.order;
      const v = Schema.validateOrder(order);
      if (!v.ok) {
        await this._writeStatus(key, { status: 'rejected', errors: v.errors });
        return { status: 'rejected', errors: v.errors, invoice: null };
      }
      /* Recompute against the MASTER catalog: the phone's prices/names
         are never trusted, but there is NO Admin permission hold
         (Mohammed's rule): a VAT/price drift is corrected to the
         computer master prices + VAT rate and the order books + prints
         straight inside, cashier PIN and Admin PIN alike. Unknown
         items keep the phone name/price so the slip still prints. */
      const catErr = this._catalogErrors(order);
      if (catErr.length) this._recomputeFromMaster(order);
      if (this.authorizeOrder) {
        const auth = this.authorizeOrder(order) || {};
        if (!auth.ok) {
          const errors = auth.errors || ['not-authorized'];
          await this._writeStatus(key, { status: 'rejected', errors });
          return { status: 'rejected', errors, invoice: null };
        }
      }
      /* Day-close: a paid order for a closed / other business day books
         into the CURRENT business day automatically — never back-dated
         into a closed report, never held for Admin permission. */
      const bDay = this.businessDay();
      if (order.paid && bDay) order.businessDate = bDay;
      let sale = null;
      if (order.paid) {
        const invoice = this.seq() + 1;
        const ticketNo = this.ticketSeq() + 1;
        sale = {
          invoice, ticketNo, ts: order.ts, date: order.businessDate || order.date, mode: order.mode,
          payment: order.payment, cashier: order.cashier, items: order.items,
          total: order.total, vat: order.vat, vatRate: order.vatRate,
          discount: order.discount, received: order.received, change: order.change,
          cashNote: !!order.cashNote, showBalance: Q.computeShowBalance(order),
          cashPart: order.cashPart, cardPart: order.cardPart,
          source: Q.sourceLabel(order), sourceCode: order.source,
          idempotencyKey: key, deviceId: order.deviceId
        };
        /* Manual WhatsApp delivery: master sale source is
           'WhatsApp/Manual' (sourceLabel) and the charge split
           travels with it; legacy sales keep their exact shape. */
        if (order.channel === 'WhatsApp/Manual')
          sale.channel = 'WhatsApp/Manual';
        /* Charge split travels for EVERY delivery sale (online
           too), or phone reports fold the charge into items. */
        if (order.deliveryCharge != null || order.deliveryFree != null) {
          sale.deliveryCharge = Schema.round2(order.deliveryCharge || 0);
          sale.deliveryFree = !!order.deliveryFree;
        }
        if (order.fulfillment) sale.fulfillment = order.fulfillment;
        const sales = this.sales(); sales.push(sale);
        const stock = this.stock();
        order.items.forEach(i => { if (stock[i.id] != null) stock[i.id] = Math.max(0, stock[i.id] - i.qty); });
        /* Persist master + processed index BEFORE printing/status, so a
           crash or write-back failure can never double-save or re-invoice. */
        this.storage.save(this.keys.sales, sales);
        this.storage.save(this.keys.seq, invoice);
        this.storage.save(this.keys.ticketSeq, ticketNo);
        this.storage.save(this.keys.stock, stock);
      }
      const rec = { status: 'received_by_shop', invoice: sale ? sale.invoice : null, printCount: 0, sale };
      processed[key] = { status: rec.status, invoice: rec.invoice, printCount: 0 };
      this.storage.save(this.keys.processed, processed);
      /* Paper must not wait for the received_by_shop round trip
         (weak shop net: that write alone could hold the receipt
         1s+). Print starts now, beside the write; the printed
         ack inside _printOnce waits on ackGate so status can
         never regress printed_inside -> received_by_shop. Local
         processed index above already prevents any double sale. */
      let releaseAck;
      const ackGate = new Promise(r => { releaseAck = r; });
      const printP = this._printOnce(key, order, sale, { ackGate });
      printP.catch(() => {});
      try {
        await this._writeStatus(key,
          { status: 'received_by_shop', invoice: rec.invoice });
      } catch (e) { /* ack chain walks the steps itself */ }
      releaseAck();
      return printP;
    }

    /* One setting, two places: computer Settings tick = mobile Admin
       'Auto-print inside'. Default ON when never touched; only an
       explicit stored false turns it off. */
    _autoPrintOn() {
      let gs = {};
      try { gs = this.getSettings() || {}; } catch (e) { gs = {}; }
      if (gs.autoPrint !== undefined) return gs.autoPrint !== false;
      let data = null;
      try { data = this.getCatalogData(); } catch (e) { data = null; }
      const cs = (data && data.settings) || {};
      return cs.autoPrint !== false;
    }
    /* One paper per order (audit 6): a watchdog-overlapping tick,
       a background ack sweep or a phone re-tap racing a
       crash-recovery resume joins the in-flight print instead of
       starting a second copy. The joined caller gets the same
       result — including its awaited ack flush. A manual tap that
       joined an automatic backoff (no paper attempted) or a
       failed automatic attempt retries for real once that answer
       lands — the human tap is never silently swallowed. */
    async _printOnce(key, order, sale, opts) {
      const existing = this._printInFlight[key];
      if (existing) {
        const joined = await existing.catch(() => null);
        if (joined && opts && opts.manual &&
            (joined.backoff || joined.status === 'received_print_failed'))
          return this._printOnce(key, order, sale, opts);
        return joined;
      }
      const p = this._printOnceInner(key, order, sale, opts);
      this._printInFlight[key] = p;
      try { return await p; }
      finally {
        if (this._printInFlight[key] === p) delete this._printInFlight[key];
      }
    }
    async _printOnceInner(key, order, sale, opts) {
      const processed = this.processed();
      const rec = processed[key] || { status: 'received_by_shop', invoice: sale ? sale.invoice : null, printCount: 0 };
      if (rec.printCount > 0) {
        /* Paper already out (printCount is the proof): status is
           printed_inside, and the ack goes out NOW awaited —
           never return a printed claim with the ack still lagging
           in a background chain (audit 6/42). */
        rec.status = 'printed_inside';
        processed[key] = rec; this.storage.save(this.keys.processed, processed);
        await this._flushAck(key);
        return Object.assign({ sale: sale || null }, this.processed()[key] || rec);
      }
      const holdPrint = !!(order && order.note === 'cng:hold-print');
      /* A human Print tap (reprint command) sets printWanted: from
         then on automatic retries print even with the auto-print
         tick OFF / hold-print note, until it actually prints. */
      if (!(opts && opts.manual) && !rec.printWanted &&
          (holdPrint || !this._autoPrintOn())) {
        /* Mobile receipt animation: the sale is submitted/saved at
           once with a hold-print flag; it prints inside ONLY when
           staff tap Print on the phone (manual reprint command).
           No Thanks = saved, never printed. Same safe no-print path
           as the auto-print tick below.
           Selling never stops, print or no print: the sale above is
           already saved once (invoice/customer count/reports). With
           the tick OFF we book it WITHOUT printing inside and finish
           cleanly — wire status stays received_by_shop (the only
           final no-print state live Firebase rules allow), the local
           noPrint flag stops every auto-retry/poll/duplicate from
           printing it later, and the phone shows Saved-in-shop
           (auto-print off) from the synced tick. Manual Reprint
           inside still prints this exact receipt. */
        rec.noPrint = true;
        if (holdPrint) rec.holdPrint = true;
        rec.status = 'received_by_shop';
        rec.ackPending = true;
        processed[key] = rec; this.storage.save(this.keys.processed, processed);
        try {
          await this._writeStatusChain(key, { status: rec.status, invoice: rec.invoice },
            'received_by_shop');
          delete rec.ackPending;
          const fresh = this.processed();
          if (fresh[key]) delete fresh[key].ackPending; else fresh[key] = rec;
          this.storage.save(this.keys.processed, fresh);
        } catch (e) { /* ackPending stays; _resyncAcks retries next poll */ }
        if (sale && this.transport.publishReceipt)
          this.transport.publishReceipt(sale).catch(e => {
            this.lastReceiptPublishError =
              String((e && e.message) || e); });
        return Object.assign({ sale: sale || null }, rec);
      }
      /* Auto-retry backoff: a print-failed order was retried on
         EVERY 4s poll forever, each attempt hanging up to 20s —
         tick/heartbeat starved, badge flickered online/offline,
         and new print commands queued behind it. Automatic
         retries wait 10s between attempts after the first quick retry; a human tap
         (manual:true) always prints at once. */
      if (!(opts && opts.manual) && (rec.printAttempts || 0) >= 2 &&
          rec.lastPrintAttemptAt &&
          Date.now() - rec.lastPrintAttemptAt < 10000 &&
          (rec.status === 'received_print_failed' ||
           rec.status === 'received_by_shop'))
        return Object.assign({ sale: sale || null, backoff: true }, rec);
      rec.lastPrintAttemptAt = Date.now();
      rec.printAttempts = (rec.printAttempts || 0) + 1;
      processed[key] = rec; this.storage.save(this.keys.processed, processed);
      const html = this._receiptHTMLSafe(order, sale);
      let ok = false;
      try { ok = !!(await this.printer.print(html,
        { priority: !!(opts && opts.manual) || !!rec.printWanted, key })); }
      catch (e) { ok = false; }
      if (ok) { rec.printCount += 1; rec.status = 'printed_inside';
        delete rec.noPrint; delete rec.printWanted; }
      else rec.status = 'received_print_failed';   // sale stays saved; retry same invoice
      rec.ackPending = true;
      processed[key] = rec; this.storage.save(this.keys.processed, processed);
      if (opts && opts.ackGate) await opts.ackGate.catch(() => {});
      await this._flushAck(key, 'received_by_shop');
      if (sale && this.transport.publishReceipt)
        this.transport.publishReceipt(sale).catch(e => {
            this.lastReceiptPublishError =
              String((e && e.message) || e); });
      return Object.assign({ sale: sale || null, receiptHTML: html },
        this.processed()[key] || rec);
    }
    /* Exact receipt template first; if it ever throws for one sale,
       a plain fallback receipt still prints (invoice/items/total)
       instead of the command dying rejected and no paper coming
       out. Selling never stops, print or no print. */
    _receiptHTMLSafe(order, sale) {
      try { return this.receiptHTML(order, sale, this.getSettings()); }
      catch (e) {
        const s = sale || order || {};
        const esc = x => String(x == null ? '' : x)
          .replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;',
            '>': '&gt;', '"': '&quot;' }[c]));
        const rows = (s.items || []).map(i =>
          '<div style="display:flex;justify-content:space-between"><span>' +
          esc(i.name) + ' x' + esc(i.qty) + '</span><b>' +
          (Math.round((i.price || 0) * (i.qty || 0) * 100) / 100).toFixed(2) +
          '</b></div>').join('');
        return '<div style="font-family:Arial,sans-serif;width:72mm;color:#000">' +
          '<h2 style="text-align:center;margin:4px 0">CUP AND GO</h2>' +
          (s.invoice ? '<div style="text-align:center">Invoice #' +
            esc(s.invoice) + '</div>' : '') + rows +
          '<div style="display:flex;justify-content:space-between;' +
          'border-top:1px dashed #000;margin-top:6px;padding-top:6px">' +
          '<b>TOTAL</b><b>SAR ' +
          (Math.round((s.total || 0) * 100) / 100).toFixed(2) +
          '</b></div><div style="text-align:center">THANK YOU</div></div>';
      }
    }
    /* Retry print after printer failure: same invoice, no second sale. */
    async retryPrint(key, opts) {
      const order = await this.transport.getOrder(key, 'computer');
      if (!order) throw new Error('Unknown order ' + key);
      const sale = this.sales().find(s => s.idempotencyKey === key) || null;
      /* Automatic resume respects the auto-print tick + backoff;
         a direct retryPrint call is a human tap and must never
         sit behind the automatic-retry backoff (background retry
         could otherwise consume the attempts and block the tap). */
      const o = Object.assign({}, opts);
      if (!o.automatic && o.manual === undefined) o.manual = true;
      return this._printOnce(key, order, sale, o);
    }
    /* A manual reprint of a no-print / print-failed order finishes it:
       processed record + wire status move to printed_inside (allowed
       received_by_shop -> printed_inside transition), no second sale. */
    /* Awaited ack flush (audit 6): write the local status to the
       wire now and clear ackPending only on success. Failure
       keeps ackPending — _resyncAcks retries, paper never
       reprints for an ack. Returns true only when ack landed. */
    async _flushAck(key, knownStatus) {
      const rec = this.processed()[key];
      if (!rec || !rec.status) return false;
      try {
        await this._writeStatusChain(key,
          { status: rec.status, invoice: rec.invoice }, knownStatus);
      } catch (e) { return false; }
      const fresh = this.processed();
      if (fresh[key]) { delete fresh[key].ackPending;
        this.storage.save(this.keys.processed, fresh); }
      return true;
    }
    async _markPrinted(key, sale) {
      const processed = this.processed();
      const rec = processed[key];
      if (!rec) return;
      rec.printCount = (rec.printCount || 0) + 1;
      rec.status = 'printed_inside';
      delete rec.noPrint;
      delete rec.printWanted;
      rec.ackPending = true;
      processed[key] = rec; this.storage.save(this.keys.processed, processed);
      await this._flushAck(key, 'received_by_shop');
    }
    async _writeStatus(key, patch) {
      try { await this.transport.writeOrderStatus(key, patch); }
      catch (e) { if (e.code !== 'offline') throw e; /* local index protects us */ }
    }

    /* Rules only allow step-by-step status transitions
       (queued->claimed->received_by_shop->printed_inside). If the
       received write-back was lost, a direct printed_inside write is
       permission-denied forever — walk the chain instead. */
    async _writeStatusChain(key, patch, knownStatus) {
      /* Happy path: caller just wrote received_by_shop itself, so
         the ack goes straight out — no extra GET round trip before
         the phone sees Printed inside. Denied (stale knowledge)
         falls back to the full chain walk below. */
      if (knownStatus) {
        try { return await this.transport.writeOrderStatus(key, patch); }
        catch (e) { if (e.code === 'offline') throw e; }
      }
      let remote = null;
      try { remote = this.transport.getOrder
        ? await this.transport.getOrder(key, 'computer') : null; } catch (e) {}
      const chain = ['queued', 'claimed', 'received_by_shop'];
      const cur = remote && remote.status;
      if (cur && cur !== patch.status && chain.indexOf(cur) > -1 &&
          ['printed_inside', 'received_print_failed', 'received_by_shop'].indexOf(patch.status) > -1) {
        for (const step of chain.slice(chain.indexOf(cur) + 1)) {
          if (step === patch.status) break;
          await this.transport.writeOrderStatus(key,
            { status: step, invoice: patch.invoice });
        }
      }
      return this.transport.writeOrderStatus(key, patch);
    }
    async _resyncAcks(opts) {
      /* Coalesce concurrent sweeps (foreground flush + background
         chain): one sweep at a time, callers share its promise. */
      if (this._ackSweep) return this._ackSweep;
      const pendingOnly = !!(opts && opts.pendingOnly);
      this._ackSweep = (async () => {
        const processed = this.processed();
        const keys = Object.keys(processed);
        const pending = keys.filter(k => processed[k].ackPending);
        const legacy = (pendingOnly || this._ackResyncDone) ? []
          : keys.filter(k => processed[k].status === 'printed_inside').slice(-100);
        /* Bounded per poll (legacy rewrote up to 100 acks and
           starved print commands, live 2026-12-15): at most 12
           writes, now in PARALLEL so a foreground ack flush
           (audit 6) costs one round trip, not twelve serial. */
        const targets = [...new Set(pending.concat(legacy))].slice(0, 12);
        if (legacy.length) this._ackResyncDone = true;
        let allOk = true;
        await Promise.all(targets.map(async key => {
          const rec = this.processed()[key];
          if (!rec) return;
          try {
            if (!rec.ackPending) {
              const remote = this.transport.getOrder
                ? await this.transport.getOrder(key, 'computer') : null;
              if (!remote || remote.status === rec.status) return;
            }
            const ok = await this._flushAck(key);
            if (!ok) allOk = false;
          } catch (e) { allOk = false; /* retry next poll */ }
        }));
        if (allOk && !pendingOnly) this._ackResyncDone = true;
      })().finally(() => { this._ackSweep = null; });
      return this._ackSweep;
    }

    /* Command ack healing (live 2026-12-16 20:55 deadlock): the
       applied record was saved locally BEFORE the ack write, an
       ack failure was swallowed/thrown, and the applied[key]
       short-circuit then never re-wrote the ack — the command
       stayed 'claimed' forever and the phone waited with zero
       taps able to fix it. Now every final record carries
       ackPending until the ack lands; an applied hit re-writes
       the ack (idempotent, never re-executes / re-prints), and
       a bounded sweep retries pending acks every poll. */
    async _ackCommand(key, rec) {
      try {
        await this.transport.writeCommandStatus(key,
          { status: rec.status, result: rec.result });
      } catch (e) { return false; }
      const applied = this._load(this.keys.appliedCommands, {});
      if (applied[key] && applied[key].ackPending) {
        delete applied[key].ackPending;
        this.storage.save(this.keys.appliedCommands, applied);
      }
      return true;
    }
    async _finalizeCommand(key, rec) {
      rec.ackPending = true;
      const applied = this._load(this.keys.appliedCommands, {});
      applied[key] = rec;
      this.storage.save(this.keys.appliedCommands, applied);
      await this._ackCommand(key, rec);
      const fresh = this._load(this.keys.appliedCommands, {})[key];
      return fresh || rec;
    }
    async _resyncCommandAcks() {
      if (this._cmdAckSweep) return this._cmdAckSweep;
      this._cmdAckSweep = (async () => {
        const applied = this._load(this.keys.appliedCommands, {});
        const pending = Object.keys(applied)
          .filter(k => applied[k] && applied[k].ackPending);
        if (!pending.length) return;
        const off = (this._cmdAckOffset || 0) % pending.length;
        const targets = pending.slice(off, off + 12)
          .concat(pending.slice(0,
            Math.max(0, off + 12 - pending.length)));
        this._cmdAckOffset = off + targets.length;
        await Promise.all(targets.map(k =>
          this._ackCommand(k, applied[k]).catch(() => false)));
      })().finally(() => { this._cmdAckSweep = null; });
      return this._cmdAckSweep;
    }
    async processCommand(key, opts) {
      const applied = this._load(this.keys.appliedCommands, {});
      if (applied[key]) {
        /* Heal a lost ack; NEVER re-execute (one paper / one
           admin action). Legacy records without ackPending heal
           too — a claimed-forever command reaches here via the
           claimed list. */
        await this._ackCommand(key, applied[key]);
        const fresh = this._load(this.keys.appliedCommands, {})[key] ||
          applied[key];
        return Object.assign({ duplicate: true }, fresh);
      }
      const claim = await this.transport.claimCommand(key, this.computerId,
        opts && opts.commandType);
      if (!claim.claimed) return { duplicate: true, status: claim.reason };
      const cmd = claim.command;
      const v = Schema.validateCommand(cmd);
      if (!v.ok) {
        await this._finalizeCommand(key,
          { status: 'rejected', result: v.errors.join(',') });
        return { status: 'rejected', errors: v.errors };
      }
      /* Raw PINs never travel from the phone: user.upsert /
         change-admin-pin carry a PBKDF2 pinVerifier only. */
      if (this._payloadHasRawPin(cmd.payload)) {
        await this._finalizeCommand(key,
          { status: 'rejected', result: 'raw-pin-not-accepted' });
        return { status: 'rejected', errors: ['raw-pin-not-accepted'] };
      }
      if (this.authorizeCommand) {
        const auth = this.authorizeCommand(cmd) || {};
        if (!auth.ok) {
          const errors = auth.errors || ['not-authorized'];
          await this._finalizeCommand(key,
            { status: 'rejected', result: errors.join(',') });
          return { status: 'rejected', errors };
        }
      }
      if (cmd.destructive) {
        const confirmed = await this.confirmDestructive(cmd);  // human tap on shop PC
        if (!confirmed) {
          await this._writeCommand(key, { status: 'awaiting_computer_confirm' });
          return { status: 'awaiting_computer_confirm' };
        }
        cmd.computerConfirmed = true;
        // Rules require awaiting -> confirmed -> applied; record human tap.
        await this._writeCommand(key, { status: 'confirmed' });
      }
      let result;
      try {
        if (cmd.type === 'printer.test') result = { printed: !!(await this.printer.print(this.receiptHTML(
          { paid: false, payment: 'Cash', items: [{ name: 'PRINTER TEST', price: 0, qty: 1 }], total: 0, vat: 0, cashier: cmd.actorName, ts: Date.now(), mode: 'shop' }, null, this.getSettings()))) };
        else if (cmd.type === 'drawer.open') result = { opened: !!(await this.printer.openDrawer()) };
        else if (cmd.type === 'receipt.reprint') {
          /* Manual Reprint inside ALWAYS prints, auto-print tick on
             or off. Paid sale by invoice; an unpaid / no-print slip
             has no invoice, so it reprints by idempotencyKey. */
          let sale = cmd.payload.invoice
            ? this.sales().find(s => s.invoice === Number(cmd.payload.invoice)) : null;
          const rkey = cmd.payload.idempotencyKey ||
            (sale && sale.idempotencyKey) || null;
          if (!sale && rkey)
            sale = this.sales().find(s => s.idempotencyKey === rkey) || null;
          let order = sale;
          let justPrinted = false;
          /* No getOrder round trip in front of the paper (03:06
             delay stack): book+print the queued order directly.
             If that print already put the receipt out (not a
             hold-print), the manual print below is skipped — one
             paper, never two. Rare unbooked/rejected slips fall
             back to the fetch only then. */
          if (!sale && rkey) {
            const res = await this.processOrder(rkey).catch(() => null);
            sale = this.sales().find(s => s.idempotencyKey === rkey) || sale;
            if (sale) order = sale;
            if (res && !res.duplicate && res.printCount > 0)
              justPrinted = true;
            if (!order && this.transport.getOrder)
              order = await this.transport.getOrder(rkey, 'computer')
                .catch(() => null);
          }
          if (!order) throw new Error('invoice-not-found');
          /* Human Print tap: remember print is wanted so automatic
             retries keep trying (tick off / hold-print included)
             until paper actually comes out. */
          if (rkey) {
            const proc = this.processed();
            if (proc[rkey]) { proc[rkey].printWanted = true;
              this.storage.save(this.keys.processed, proc); }
          }
          /* Duplicate reprint for the same order in the same poll:
             resolve applied without a second serial print attempt.
             A re-tap racing an in-flight crash-recovery/manual
             print for the same order joins it (audit 6) — paper
             already coming out is never duplicated; the ack flush
             below then lands awaited. A fresh manual print is
             registered in-flight through its _markPrinted ack so
             a racing resume cannot slip a second copy between
             paper-out and printCount being saved. */
          let printed, manualMarked = false;
          if ((opts && opts.skipPrint) || justPrinted) printed = true;
          else if (rkey && this._printInFlight[rkey]) {
            await this._printInFlight[rkey].catch(() => {});
            printed = ((this.processed()[rkey] || {}).printCount > 0);
            /* Joined attempt failed: this human tap still gets
               its own attempt below, never silently swallowed. */
          }
          if (!printed && !((opts && opts.skipPrint) || justPrinted) && rkey) {
            const p = (async () => {
              const ok = !!(await this.printer.print(
                this._receiptHTMLSafe(order, sale),
                { priority: true, key: rkey }));
              if (ok) { manualMarked = true; await this._markPrinted(rkey, sale); }
              return ok;
            })();
            this._printInFlight[rkey] = p;
            try { printed = await p; } catch (e) { printed = false; }
            finally {
              if (this._printInFlight[rkey] === p)
                delete this._printInFlight[rkey];
            }
          } else if (!printed && !((opts && opts.skipPrint) || justPrinted))
            printed = !!(await this.printer.print(
              this._receiptHTMLSafe(order, sale),
              { priority: true, key: rkey }));
          if (printed && rkey && !manualMarked &&
              !(opts && opts.skipPrint) && !justPrinted &&
              !((this.processed()[rkey] || {}).printCount > 0))
            await this._markPrinted(rkey, sale);
          else if (printed && rkey &&
              ((this.processed()[rkey] || {}).printCount > 0)) {
            /* Duplicate/just-printed reprint: paper is already out
               (printCount proof) — flush the ack awaited so the
               phone sees Printed inside now, not after a
               background sweep, and never prints a second copy. */
            const proc0 = this.processed();
            if (proc0[rkey] && proc0[rkey].status !== 'printed_inside') {
              proc0[rkey].status = 'printed_inside';
              proc0[rkey].ackPending = true;
              this.storage.save(this.keys.processed, proc0);
            }
            await this._flushAck(rkey);
          }
          else if (rkey) {
            /* Print failed: move to print-failed so the computer
               itself auto-retries with backoff (phone may close);
               sale stays saved, same invoice, no duplicate. */
            const proc = this.processed();
            if (proc[rkey] && !(proc[rkey].printCount > 0)) {
              proc[rkey].status = 'received_print_failed';
              proc[rkey].printWanted = true;
              delete proc[rkey].noPrint;
              proc[rkey].printAttempts = (proc[rkey].printAttempts || 0) + 1;
              proc[rkey].lastPrintAttemptAt = Date.now();
              this.storage.save(this.keys.processed, proc);
              await this._writeStatusChain(rkey,
                { status: 'received_print_failed',
                  invoice: proc[rkey].invoice }).catch(() => {});
            }
          }
          result = { printed: (opts && opts.skipPrint)
              ? !!((this.processed()[rkey] || {}).printCount > 0)
              : printed,
            invoice: sale ? sale.invoice : null,
            actorName: cmd.actorName,
            actorRole: cmd.actorRole || 'admin', deviceId: cmd.deviceId };
          if (this.audit) { try { this.audit(Object.assign(
            { type: 'receipt.reprint', ts: Date.now() }, result)); } catch (e) {} }
        } else if (this.applyAdmin[cmd.type]) result = await this.applyAdmin[cmd.type](cmd.payload, this, cmd);
        else throw new Error('no-applier-for-' + cmd.type);
      } catch (e) {
        await this._finalizeCommand(key,
          { status: 'rejected', result: String(e.message || e) });
        return { status: 'rejected', errors: [String(e.message || e)] };
      }
      /* Remember proven paper for background dup promotion. */
      if (cmd.type === 'receipt.reprint' && result && result.printed &&
          cmd.payload && cmd.payload.idempotencyKey) {
        this._printedKeys = this._printedKeys || new Set();
        this._printedKeys.add(cmd.payload.idempotencyKey);
      }
      const rec = await this._finalizeCommand(key,
        { status: 'applied', result: result == null ? 'ok' : result });
      /* Catalog publish is background work: time-box it so a slow
         publish can never block the tick / next print command.
         The listener background chain republishes on change. */
      if (['receipt.reprint', 'printer.test', 'drawer.open']
          .indexOf(cmd.type) < 0)
        await Promise.race([
          this.publishCatalog().catch(() => {}),
          new Promise(r => setTimeout(r, 5000))]);
      return rec;
    }
    async _writeCommand(key, patch) {
      /* Non-final status writes (awaiting/confirmed): failure is
         retried by the next poll's claimed/awaiting lists; never
         throw and kill the poll. Final acks use _ackCommand. */
      try { await this.transport.writeCommandStatus(key, patch); return true; }
      catch (e) { return false; }
    }

    _masterVatRate() {
      let data = null;
      try { data = this.getCatalogData(); } catch (e) { data = null; }
      const settings = (data && data.settings) || {};
      if (settings.vatRate != null && isFinite(Number(settings.vatRate)))
        return Number(settings.vatRate);
      const gs = this.getSettings() || {};
      if (gs.vatRate != null && isFinite(Number(gs.vatRate))) return Number(gs.vatRate);
      return 15; // computer unset -> same default the phone uses
    }
    _catalogErrors(order) {
      const errors = [];
      let data = null;
      try { data = this.getCatalogData(); } catch (e) { data = null; }
      const products = (data && data.products) || [];
      if (products.length) {
        const byId = {};
        products.forEach(p => { byId[p.id] = p; });
        (order.items || []).forEach(i => {
          const master = byId[i.id];
          if (!master) errors.push('unknown-item-' + i.id);
          else if (Schema.round2(master.price) !== Schema.round2(i.price))
            errors.push('catalog-price-mismatch-' + i.id);
        });
      }
      if (Number(order.vatRate == null ? 15 : order.vatRate) !== this._masterVatRate())
        errors.push('vat-rate-mismatch');
      return errors;
    }
    /* Correct an order to computer master prices/VAT in place. Receipt,
       sale and report all read these fields, so they agree exactly.
       Discount amount is kept (clamped); split keeps the cash part
       (clamped to the new total), card takes the rest; tendered cash
       and change are recomputed. */
    _recomputeFromMaster(order) {
      let data = null;
      try { data = this.getCatalogData(); } catch (e) { data = null; }
      const byId = {};
      ((data && data.products) || []).forEach(p => { byId[p.id] = p; });
      order.items = (order.items || []).map(i => {
        const m = byId[i.id];
        if (!m) return i;
        /* Keep the customer's flavor/box selection: it travels encoded in
           the item name ("Mojito — Strawberry"); master name replaces
           only the base part, never the selection suffix. */
        const sel = Q.splitOptionName(i).options;
        const name = sel.length ? m.name + ' — ' + sel.join(' + ') : m.name;
        return Object.assign({}, i, { name, cat: m.cat || i.cat,
          price: Schema.round2(m.price) });
      });
      order.gross = Schema.round2(order.items.reduce((a, i) => a + i.price * i.qty, 0));
      order.discount = Math.min(order.gross, Math.max(0, Schema.round2(order.discount || 0)));
      /* Manual delivery charge is kept as booked (override/free
         included); only the items side is recomputed. */
      const charge = order.channel === 'WhatsApp/Manual'
        ? Schema.round2(Math.max(0, order.deliveryCharge || 0)) : 0;
      if (order.channel === 'WhatsApp/Manual')
        order.deliveryCharge = order.deliveryFree ? 0 : charge;
      order.total = Schema.round2(order.gross - order.discount +
        (order.deliveryFree ? 0 : charge));
      order.vatRate = this._masterVatRate();
      order.vat = Schema.round2(order.total - order.total / (1 + order.vatRate / 100));
      if (!order.paid) { order.cashPart = 0; order.cardPart = 0; return order; }
      if (order.payment === 'Cash') {
        order.cashPart = order.total; order.cardPart = 0;
        order.received = Math.max(order.total, Schema.round2(order.received || 0));
        order.change = Schema.round2(order.received - order.total);
      } else if (order.payment === 'Split') {
        order.cashPart = Math.min(order.total, Math.max(0, Schema.round2(order.cashPart || 0)));
        order.cardPart = Schema.round2(order.total - order.cashPart);
        order.received = Math.max(order.cashPart, Schema.round2(order.received || 0));
        order.change = Schema.round2(order.received - order.cashPart);
      } else if (order.payment === 'Delivery') {
        /* Preserve the chosen Cash/Card side on the new collect
           total; legacy manual delivery (0/0) stays 0/0 = Other,
           never flipped to card. */
        const cash = Schema.round2(order.cashPart || 0);
        const card = Schema.round2(order.cardPart || 0);
        if (cash > 0 && card > 0) {
          order.cashPart = Math.min(order.total, cash);
          order.cardPart = Schema.round2(order.total - order.cashPart);
        } else if (cash > 0) {
          order.cashPart = order.total; order.cardPart = 0;
        } else if (card > 0) {
          order.cashPart = 0; order.cardPart = order.total;
        } else { order.cashPart = 0; order.cardPart = 0; }
        order.received = order.total; order.change = 0;
      } else { // Card mirrors the computer sale
        order.cashPart = 0; order.cardPart = order.total;
        order.received = order.total; order.change = 0;
      }
      order.showBalance = Q.computeShowBalance(order);
      return order;
    }
    _payloadHasRawPin(payload) {
      const PIN_KEYS = ['pin', 'newPin', 'oldPin', 'password', 'adminPin', 'employeePin'];
      if (!payload || typeof payload !== 'object') return false;
      return Object.keys(payload).some(k =>
        PIN_KEYS.indexOf(k) > -1 ||
        (payload[k] && typeof payload[k] === 'object' && this._payloadHasRawPin(payload[k])));
    }
    /* Legacy held orders (pre-v1.4.4) only: release books into the
       CURRENT business day at master prices/VAT via the normal claim
       path. Key lookup is tolerant — the panel, the toast and the
       processed index have shown the same key with and without the
       device prefix, so match exact, then suffix. If the processed
       index lost the row but the transport order is still held, the
       release still proceeds. No permission prompt anywhere. */
    _heldKey(key) {
      const processed = this.processed();
      if (processed[key] && processed[key].status === 'held_for_admin') return key;
      const hit = Object.keys(processed).find(k =>
        processed[k].status === 'held_for_admin' &&
        (k.endsWith('-' + key) || key.endsWith('-' + k)));
      return hit || null;
    }
    async releaseHeldOrder(key, opts) {
      const heldKey = this._heldKey(key) || key;
      const processed = this.processed();
      if (!processed[heldKey] || processed[heldKey].status !== 'held_for_admin') {
        const remote = this.transport.getOrder
          ? await this.transport.getOrder(heldKey, 'computer').catch(() => null) : null;
        if (!remote || remote.status !== 'held_for_admin')
          throw new Error('Order is not held: ' + key);
      }
      const bDay = this.businessDay();
      if (!bDay) throw new Error('No current business day');
      const patch = { status: 'queued', businessDate: bDay, heldReleasedAt: Date.now() };
      if (opts && opts.acceptPaidTotal) patch.acceptPaidTotal = true;
      await this.transport.writeOrderStatus(heldKey, patch);
      const fresh = this.processed();
      delete fresh[heldKey];
      this.storage.save(this.keys.processed, fresh);
      return this.processOrder(heldKey);
    }
    async rejectHeldOrder(key) {
      const heldKey = this._heldKey(key);
      if (!heldKey) throw new Error('Order is not held: ' + key);
      const processed = this.processed();
      processed[heldKey] = { status: 'rejected', invoice: null, printCount: 0 };
      this.storage.save(this.keys.processed, processed);
      await this._writeStatus(heldKey, { status: 'rejected', errors: ['held-order-rejected-by-admin'] });
      return processed[heldKey];
    }
    heldOrders() {
      const processed = this.processed();
      return Object.keys(processed)
        .filter(k => processed[k].status === 'held_for_admin')
        .map(k => ({ idempotencyKey: k, status: 'held_for_admin', invoice: null,
          errors: processed[k].errors || [] }));
    }
    unfinishedOrders() {
      const processed = this.processed();
      return Object.keys(processed)
        .filter(k => (!processed[k].noPrint || processed[k].printWanted) &&
          (['held_for_admin', 'received_print_failed'].includes(processed[k].status) ||
          (processed[k].status === 'received_by_shop' && !(processed[k].printCount > 0))))
        .map(k => ({ idempotencyKey: k, status: processed[k].status, invoice: processed[k].invoice }));
    }
    printFailedOrders() {
      const processed = this.processed();
      return Object.keys(processed)
        .filter(k => processed[k].status === 'received_print_failed')
        .map(k => ({ idempotencyKey: k, status: 'received_print_failed', invoice: processed[k].invoice }));
    }

    /* Reports shape mobile Admin expects (admin-ui reportPage/more/stock):
       {daily:{when,rows}, monthly:{when,rows}, yearly:{when,rows},
        more:{when,rows,cashier:{rows},payment:{rows},vat:{rows}},
        stock:[{id,name,qty}]} with rows {label,orders,cash,card,
       delivery,vat,total}. Parity with computer reports: Daily = one
       date Shop/Delivery/Grand (days map for any date); Monthly =
       grouped by MONTH; Yearly = grouped by YEAR. */
    reportsData() {
      if (this.getReportsData) return this.getReportsData(this);
      const sales = this.sales();
      const bDay = this.businessDay() || new Date().toISOString().slice(0, 10);
      const sum = list => {
        /* Credit notes net into every money total but are not orders. */
        const r = { orders: list.filter(s2 => s2.type !== 'credit-note').length,
          cash: 0, card: 0, delivery: 0, vat: 0, total: 0 };
        list.forEach(s2 => {
          const isCredit = s2.type === 'credit-note';
          const total = isCredit ? -Math.abs(s2.total || 0) : (s2.total || 0);
          const vat = isCredit ? -Math.abs(s2.vat || 0) : (s2.vat || 0);
          r.total += total; r.vat += vat;
          if (s2.payment === 'Delivery' || s2.mode === 'delivery') r.delivery += total;
          let c = s2.cashPart || 0, k = s2.cardPart || 0;
          if (s2.payment === 'Split' && c && !k) k = Schema.round2(total - c);
          if (s2.payment === 'Split' && k && !c) c = Schema.round2(total - k);
          if (!c && !k) {
            if (s2.payment === 'Card') k = total;
            else if (s2.payment === 'Cash') c = total;
            else if (isCredit && s2.payment !== 'Delivery' &&
                     s2.mode !== 'delivery') c = total;
          }
          r.cash += c; r.card += k;
        });
        ['cash', 'card', 'delivery', 'vat', 'total'].forEach(k => { r[k] = Schema.round2(r[k]); });
        return r;
      };
      const dispName = n =>
        /^(round|discount)$/i.test(String(n || '').trim())
          ? 'Discount' : n;
      const itemsOf = list => {
        const g = {};
        list.forEach(s2 => (s2.items || []).forEach(i => {
          const nm = dispName(Q.optionBaseName(i));
          const r = g[nm] || (g[nm] =
            { name: nm, price: i.price || 0, qty: 0, total: 0 });
          const sign = s2.type === 'credit-note' ? -1 : 1;
          Q.addOptCount(r, i, sign * Math.abs(i.qty || 0));
          r.qty += sign * Math.abs(i.qty || 0);
          r.total = Schema.round2(r.total +
            sign * Math.abs((i.price || 0) * (i.qty || 0)));
          if (i.price) r.price = i.price;
        }));
        return Object.values(g).sort((a, b) => b.total - a.total);
      };
      /* Exact original closing-receipt data per row: SHOP/DELIVERY
         sections with cashier Cash/Card/Other + item-wise, so the
         phone View/PDF renders the Day Close format unchanged. */
      const closingOf = list => {
        const sec = () => ({ total: 0, qty: 0, cashiers: {}, items: {},
          discount: 0, extra: 0 });
        const out = { shop: sec(), delivery: sec(), discount: 0,
          vat: 0, extra: 0, total: 0,
          bd: { shop: 0, deliveryItems: 0, deliveryCharge: 0, pickup: 0 } };
        list.forEach(s2 => {
          const isDel = s2.payment === 'Delivery' || s2.mode === 'delivery';
          const isCredit = s2.type === 'credit-note';
          const total = isCredit ? -Math.abs(s2.total || 0) : (s2.total || 0);
          let c = s2.cashPart || 0, k = s2.cardPart || 0;
          if (s2.payment === 'Split' && c && !k) k = Schema.round2(total - c);
          if (s2.payment === 'Split' && k && !c) c = Schema.round2(total - k);
          if (!c && !k) {
            if (s2.payment === 'Card') k = total;
            else if (s2.payment === 'Cash') c = total;
            else if (isCredit && !isDel) c = total;
          }
          const other = (!c && !k) ? total : 0;
          const target = isDel ? out.delivery : out.shop;
          /* Charge missing on the stored sale (receipt wire/rules
             stripped it): total = items - discount + extra +
             charge, so the difference IS the charge. Repairs
             already-booked delivery sales in every report. */
          let rawChg = Math.abs(s2.deliveryCharge || 0);
          if (isDel && !rawChg && !isCredit) {
            const itemsTotal = (s2.items || []).reduce((a, i) =>
              a + Math.abs((i.price || 0) * (i.qty || 0)), 0);
            const diff = Schema.round2(total - itemsTotal +
              (s2.discount || 0) - (s2.extra || s2.extraCharge || 0));
            if (itemsTotal > 0 && diff > 0.004) rawChg = diff;
          }
          const chg = (isCredit ? -1 : 1) * rawChg;
          if (isDel) {
            out.bd.deliveryCharge = Schema.round2(
              out.bd.deliveryCharge + chg);
            out.bd.deliveryItems = Schema.round2(
              out.bd.deliveryItems + total - chg);
          } else {
            out.bd.shop = Schema.round2(out.bd.shop + total);
            if (s2.fulfillment === 'pickup')
              out.bd.pickup = Schema.round2(out.bd.pickup + total);
          }
          target.total = Schema.round2(target.total + total);
          out.total = Schema.round2(out.total + total);
          if (!isCredit) {
            out.discount = Schema.round2(out.discount + (s2.discount || 0));
            out.extra = Schema.round2(out.extra +
              (s2.extra || s2.extraCharge || 0));
            target.discount = Schema.round2((target.discount || 0) +
              (s2.discount || 0));
            target.extra = Schema.round2((target.extra || 0) +
              (s2.extra || s2.extraCharge || 0));
          }
          out.vat = Schema.round2(out.vat +
            (isCredit ? -Math.abs(s2.vat || 0) : (s2.vat || 0)));
          const name = s2.cashier || 'Cashier';
          const co = target.cashiers[name] || (target.cashiers[name] =
            { name, cash: 0, card: 0, other: 0, total: 0 });
          co.cash = Schema.round2(co.cash + c);
          co.card = Schema.round2(co.card + k);
          co.other = Schema.round2(co.other + other);
          co.total = Schema.round2(co.total + total);
          (s2.items || []).forEach(i => {
            const sign = isCredit ? -1 : 1;
            const qty = sign * Math.abs(i.qty || 0);
            target.qty += qty;
            const nm = dispName(Q.optionBaseName(i));
            const io = target.items[nm] || (target.items[nm] =
              { name: nm, price: i.price || 0, qty: 0, total: 0 });
            Q.addOptCount(io, i, qty);
            io.qty += qty;
            io.total = Schema.round2(io.total +
              sign * Math.abs((i.price || 0) * (i.qty || 0)));
            if (i.price) io.price = i.price;
          });
        });
        ['shop', 'delivery'].forEach(m => {
          out[m].cashiers = Object.values(out[m].cashiers)
            .sort((a, b) => b.total - a.total);
          out[m].items = Object.values(out[m].items)
            .sort((a, b) => a.name < b.name ? -1 : 1);
        });
        return out;
      };
      /* Niqati Free (computer-only entry, Mohammed 2027-01-01;
         display rule reversed 2027-01-02): summary rides ONLY
         the daily/days Grand row so the mobile Day Close preview
         and stored close receipt show it — never Daily/Monthly/
         Yearly report View/PDF. Never in any money total. */
      const niqatiEntries = this._load(this.keys.niqatiFree, []);
      const niqatiFor = dates => {
        const set = {}; (dates || []).forEach(d => { set[d] = 1; });
        const items = {}; let qty = 0, value = 0;
        (Array.isArray(niqatiEntries) ? niqatiEntries : [])
          .forEach(e => {
            if (!e || !set[e.date]) return;
            (e.items || []).forEach(i => {
              const o = items[i.name] || (items[i.name] =
                { name: i.name, price: +i.price || 0, qty: 0, total: 0 });
              o.qty += +i.qty || 0;
              o.total = Schema.round2(o.total +
                (+i.price || 0) * (+i.qty || 0));
              if (i.price) o.price = +i.price;
              qty += +i.qty || 0;
              value = Schema.round2(value +
                (+i.price || 0) * (+i.qty || 0));
            });
          });
        return qty ? { qty, value,
          items: Object.keys(items).sort().map(k => items[k]) } : null;
      };
      const row = (label, list, dates, keepNiqati) => {
        const r = Object.assign({ label, items: itemsOf(list),
          closing: closingOf(list) }, sum(list));
        const ds = dates || [...new Set(list.map(s2 => s2.date)
          .filter(Boolean))];
        r.closing.niqatiFree = keepNiqati ? niqatiFor(ds) : null;
        return r;
      };
      const byDate = d => sales.filter(s2 => s2.date === d);
      const groupRows = (list, keyFn) => {
        const groups = {};
        list.forEach(s2 => { const k = keyFn(s2); (groups[k] = groups[k] || []).push(s2); });
        return Object.keys(groups).sort().map(k => row(k, groups[k]));
      };
      const day = byDate(bDay);
      const month = bDay.slice(0, 7), year = bDay.slice(0, 4);
      const days = {};
      [...new Set(sales.map(s2 => s2.date).filter(Boolean)
        .concat((Array.isArray(niqatiEntries) ? niqatiEntries : [])
          .map(e => e && e.date).filter(Boolean)))].sort().forEach(d => {
        const list = byDate(d);
        days[d] = [row('Shop', list.filter(s2 => s2.payment !== 'Delivery' && s2.mode !== 'delivery'), [d]),
          row('Delivery', list.filter(s2 => s2.payment === 'Delivery' || s2.mode === 'delivery'), [d]),
          row('Grand', list, [d], true)];
      });
      const itemGroups = {};
      sales.forEach(s2 => (s2.items || []).forEach(i => {
        const nm = dispName(Q.optionBaseName(i));
        const r = itemGroups[nm] || (itemGroups[nm] =
          { label: nm, itemRow: true, price: i.price || 0,
            orders: 0, cash: 0, card: 0, delivery: 0, vat: 0, total: 0 });
        const sign = s2.type === 'credit-note' ? -1 : 1;
        Q.addOptCount(r, i, sign * Math.abs(i.qty || 0));
        r.orders += sign * Math.abs(i.qty || 0);
        r.total = Schema.round2(r.total + sign * Math.abs((i.price || 0) * (i.qty || 0)));
        if (i.price) r.price = i.price;
      }));
      /* ZATCA VAT period: calendar quarter containing the business day,
         output VAT from sales net of credit notes, input VAT from
         expense rows that carry it. Audit = last 50 computer events;
         backup = last auto-backup stamp (posAutoBackupAt). */
      const qStartMonth = Math.floor((Number(bDay.slice(5, 7)) - 1) / 3) * 3 + 1;
      const qFrom = bDay.slice(0, 4) + '-' + String(qStartMonth).padStart(2, '0') + '-01';
      const qEnd = new Date(Date.UTC(Number(bDay.slice(0, 4)), qStartMonth + 2, 0));
      const qTo = qEnd.toISOString().slice(0, 10);
      const expensesRaw = this._load(this.keys.expenses, []);
      const vatPeriod = Q.vatPeriodReport(sales,
        Array.isArray(expensesRaw) ? expensesRaw : [], qFrom, qTo);
      const creditList = sales.filter(s2 => s2.type === 'credit-note');
      const creditNotes = {
        count: creditList.length,
        total: Schema.round2(creditList.reduce((a, s2) => a - Math.abs(s2.total || 0), 0)),
        vat: Schema.round2(creditList.reduce((a, s2) => a - Math.abs(s2.vat || 0), 0)),
        recent: creditList.slice(-20).reverse().map(s2 => ({
          invoice: s2.invoice, originalInvoice: s2.originalInvoice,
          total: -Math.abs(s2.total || 0), vat: -Math.abs(s2.vat || 0),
          reason: s2.reason || '', cashier: s2.cashier || '',
          date: s2.date || null, ts: s2.ts || null }))
      };
      const auditRaw = this._load(this.keys.audit, []);
      const audit = (Array.isArray(auditRaw) ? auditRaw : []).slice(-50).reverse();
      const backupRaw = this._load(this.keys.backup, null);
      const lastBackupAt = backupRaw && typeof backupRaw === 'object'
        ? (backupRaw.at || backupRaw.ts || backupRaw.lastBackupAt || null)
        : (backupRaw || null);
      const backup = { lastBackupAt, posAutoBackupAt: lastBackupAt };
      const stockMap = this.stock();
      const products = (this.getCatalogData().products || []);
      const stock = products.map(p => ({ id: p.id, name: p.name,
        qty: stockMap[p.id] == null ? null : stockMap[p.id] }));
      return {
        generatedAt: Date.now(), businessDay: bDay,
        /* Stored Day Close receipts (date + totals; the full
           receipt incl. Niqati Free is the days[date] Grand row).
           Mobile Today Sales lists these under Closed Days. */
        closings: this.closings().map(c => ({
          date: c.date, shop: c.shop || 0,
          delivery: c.delivery || 0, grand: c.grand || 0,
          cash: c.cash || 0, card: c.card || 0,
          invoices: c.invoices || 0 })),
        daily: { when: bDay, rows: [
          row('Shop', day.filter(s2 => s2.payment !== 'Delivery' && s2.mode !== 'delivery'), [bDay]),
          row('Delivery', day.filter(s2 => s2.payment === 'Delivery' || s2.mode === 'delivery'), [bDay]),
          row('Grand', day, [bDay], true)] },
        days,
        monthly: { when: month, rows: groupRows(sales, s2 => String(s2.date).slice(0, 7)).concat([row('Total', sales)]) },
        yearly: { when: year, rows: groupRows(sales, s2 => String(s2.date).slice(0, 4)).concat([row('Total', sales)]) },
        more: { when: bDay, rows: [row('Grand', day)],
          item: { rows: Object.keys(itemGroups).sort().map(k => itemGroups[k]) },
          cashier: { rows: groupRows(day, s2 => s2.cashier || '-') },
          /* No Split label: split cash part joins Cash total,
             card part joins Card total (ATM/cash reconcile). */
          payment: { rows: (() => {
              const s = sum(day);
              const other = Schema.round2(s.total - s.cash - s.card);
              const rows = [
                { label: 'Cash', orders: 0, cash: s.cash, card: 0,
                  delivery: 0, vat: 0, total: s.cash, items: [],
                  closing: closingOf(day) },
                { label: 'Card', orders: 0, cash: 0, card: s.card,
                  delivery: 0, vat: 0, total: s.card, items: [],
                  closing: closingOf(day) }];
              if (other) rows.push({ label: 'Other', orders: 0,
                cash: 0, card: 0, delivery: 0, vat: 0, total: other,
                items: [], closing: closingOf(day) });
              return rows;
            })()
            .concat((() => {
              const bd = closingOf(day).bd;
              const mk = (label, total) => ({ label, orders: 0, cash: 0,
                card: 0, delivery: 0, vat: 0, total,
                items: [], closing: closingOf(day) });
              return [mk('Shop Sales', bd.shop),
                mk('Delivery Items', bd.deliveryItems),
                mk('Delivery Charge', bd.deliveryCharge),
                mk('Pickup', bd.pickup)];
            })()) },
          vat: { rows: [row('VAT', day)] } },
        vatPeriod, creditNotes, audit, auditRecent: audit, backup,
        stock,
        /* History aggregates (compact, ~30 KB) ride the
           Admin-only reports blob; the full archive stays on the
           computer and old invoices are fetched on demand. */
        archive: this._load(this.keys.archiveCompact, null)
      };
    }
    async publishReports() {
      if (!this.transport.publishReports) return null;
      const reports = this.reportsData();
      const todayCount = { date: reports.businessDay,
        count: this.sales().filter(s2 => s2.date === reports.businessDay
          && s2.type !== 'credit-note').length };
      await this.transport.publishReports(reports, todayCount);
      return { reports, todayCount };
    }

    async publishCatalog() {
      const data = Object.assign({}, this.getCatalogData());
      /* PIN verifiers travel ONLY in the encrypted device bundle, never
         in the staff-readable catalog. Stock rides the catalog so the
         phone stock report shows computer quantities. */
      delete data.pinVerifiers;
      if (!data.stock) data.stock = this.stock();
      const prev = await this.transport.getCatalog('computer').catch(() => null);
      const cat = Object.assign({ schema: Schema.SCHEMA, version: (prev ? prev.version : 0) + 1,
        publishedAt: Date.now(), computerId: this.computerId }, data);
      const v = Schema.validateCatalog(cat);
      if (!v.ok) throw new Error('Invalid catalog: ' + v.errors.join(','));
      return this.transport.publishCatalog(cat);
    }
    async heartbeat(printerOk) {
      try {
        return await this.transport.setComputerStatus({
          computerId: this.computerId, online: true, printerOk: printerOk !== false,
          businessDay: this.businessDay(), lastInvoice: this.seq(),
          waiting: this.unfinishedOrders().length });
      } catch (e) { if (e.code === 'offline') { this.online = false; return null; } throw e; }
    }
  }
  return { ComputerMaster };
});

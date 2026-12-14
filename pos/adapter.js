/* Cup and Go Mobile POS — transport adapter interface (mobile/www only).
 *
 * The UI and live-client.js talk ONLY to the shared interfaces
 * (shared/transport.js incl. FirebaseTransport, shared/mobile-client.js,
 * shared/schema.js, shared/auth.js, shared/queue-core.js +
 * payment-core.js). No Firebase config, credential or rules publish is
 * part of this build; transport stays 'mock' in config.js until Mohammed
 * approves deployment.
 *
 * TO GO LIVE (exact integration points):
 *  1. config.js: transport:'firebase', firebase:{ apiKey (public web
 *     key), databaseURL, computerUid } — computerUid comes from the
 *     pairing QR/bundle. live-client constructs
 *     FirebaseTransport({shopId, side:'phone', secureStore, ...firebase}).
 *     Secure store = Android Keystore bridge in the APK
 *     (CupGoApp.secureSave/secureLoad), localStorage fallback in browser.
 *  2. Pairing: Settings > Pairing code (QR text or code from the shop
 *     computer) runs the shared/README sequence in live-client.pair():
 *     device account + keypair -> submitPairingRequest -> Admin approves
 *     on computer -> encrypted bundle -> secure store. PIN verifiers and
 *     staff credentials live only in that bundle/secure store.
 *  3. Daily login: MobileClient.loginWithPinAsync(pin, bundle
 *     pinVerifiers) — same computer PINs/roles, PBKDF2, lockout; then
 *     transport.signIn(staff email/password from bundle). Destructive
 *     actions: confirmAdminPin + online guard in admin-ui.js, then the
 *     computer still confirms on its own screen.
 *  4. Read models already used when the computer publishes them:
 *     transport.getReports() ({rows:[{label,orders,cash,card,delivery,
 *     vat,total}]} or {daily:{rows},monthly:{rows},yearly:{rows}}),
 *     listReceipts(limit), getTodayCount() ({date,count}),
 *     listHoldBills/upsertHoldBill/deleteHoldBill. Computer publishReports
 *     shape: {daily:{when,rows},monthly:{when,rows},yearly:{when,rows},
 *     more:{cashier/payment/vat rows},stock:[{id,name,qty}]} (master.js).
 *     Without them Admin pages compute from phone-local history and label
 *     themselves "phone orders only".
 *  5. Optional override: window.CNG_ADAPTER = { createTransport(cfg),
 *     pair(code, deviceId), getReport(kind,params), getReceipts(params),
 *     getStock(), employeeReprint(invoiceOrKey) } — live-client/admin-ui
 *     prefer adapter methods when present. Employee reprint is a staff
 *     command (receipt.reprint only, computer authorizes + audits).
 *  6. User PIN changes send {pinVerifier} in shared/auth.js PBKDF2
 *     format; plain PINs never travel. Computer appliers accept
 *     pinVerifier only for user.upsert / change-admin-pin.
 */
(function (root) {
  'use strict';
  root.CNG_ADAPTER = root.CNG_ADAPTER || null;
})(typeof self !== 'undefined' ? self : this);

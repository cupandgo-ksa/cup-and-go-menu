/* Cup and Go Mobile POS — approved final payment behaviour.
 * The rules now live in shared/queue-core.js (one logic everywhere):
 * resolvePaymentAction + paymentParts(cash,card) + createOrder with
 * received/change/showBalance + receiptHTML Received/Balance rows.
 * This file only re-exports them for the mobile UI/tests and fails
 * loudly if the shared copy bundled in www/shared is stale. */
(function (root) {
  'use strict';
  var Q = root.CNGMobileQueue;
  if (!Q) throw new Error('payment-core.js must load after shared/queue-core.js');
  ['resolvePaymentAction', 'paymentParts', 'computeShowBalance'].forEach(function (k) {
    if (typeof Q[k] !== 'function')
      throw new Error('shared/queue-core.js is stale: missing ' + k + ' — re-sync shared/');
  });
  root.CNGPaymentCore = { paymentParts: Q.paymentParts, resolvePaymentAction: Q.resolvePaymentAction };
  if (typeof module === 'object' && module.exports) module.exports = root.CNGPaymentCore;
})(typeof self !== 'undefined' ? self : globalThis);

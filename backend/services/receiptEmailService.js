'use strict';

const path = require('path');
const { sendEmail: defaultSendEmail } = require('./emailService');
const { renderReceiptEmail } = require(path.join(__dirname, '..', '..', 'emails', 'receipt'));

// Best-effort receipt email for any completed purchase doc that has a
// payerEmail (Bank QR, Stripe subscription/one-time checkout, and promo
// redemption all populate it from req.auth.email at creation time — see
// bankQrCheckout.js, stripeSubscriptionCheckout.js, checkout.js,
// promoCheckout.js). Purchases created before payerEmail was captured, or by
// a still-anonymous session, silently no-op here rather than throwing.
// Must never throw into the caller (webhook handler or promo redeem route) —
// a failed/misconfigured send is not a reason to fail a webhook the payment
// provider would otherwise retry (re-running completePurchase's now-idempotent
// path for no reason), nor a reason to fail an otherwise-successful redeem.
async function sendReceiptIfEligible(db, purchaseId, opts = {}) {
  const sendEmail = opts.sendEmail ?? defaultSendEmail;
  try {
    const snap = await db.collection('purchases').doc(purchaseId).get();
    if (!snap.exists) return;
    const purchase = snap.data();
    if (!purchase.payerEmail) return;

    const { subject, html, text } = renderReceiptEmail({
      productName: purchase.productName || purchase.productId,
      amountMinor: purchase.priceSnapshot.amountMinor,
      currency:    purchase.priceSnapshot.currency,
      purchaseId,
      paidAt:      purchase.paidAt || new Date(),
    });
    await sendEmail({ to: purchase.payerEmail, subject, html, text });
  } catch (err) {
    console.error('[receiptEmailService] receipt email failed:', err.message);
  }
}

module.exports = { sendReceiptIfEligible };

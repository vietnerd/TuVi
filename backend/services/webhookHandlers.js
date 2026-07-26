'use strict';

const {
  completePurchase: defaultCompletePurchase,
  completeStripeRenewal: defaultCompleteStripeRenewal,
} = require('./purchaseService');
const { sendReceiptIfEligible } = require('./receiptEmailService');

const FLOW_VERSION = 'entitlements_v1';

function webhookError(code) {
  return Object.assign(new Error(code), { code });
}

async function handleStripeEvent(db, event, opts = {}) {
  const completePurchase = opts.completePurchase ?? defaultCompletePurchase;

  if (!event || event.type !== 'checkout.session.completed') {
    return { handled: false };
  }

  const session = event.data && event.data.object;
  const meta    = (session && session.metadata) || {};
  if (meta.flowVersion !== FLOW_VERSION) {
    return { handled: false };
  }
  if (!meta.purchaseId) throw webhookError('MISSING_PURCHASE_ID');

  const result = await completePurchase(db, {
    purchaseId:            meta.purchaseId,
    providerEventId:       event.id,
    gatewayEventId:        event.id,
    providerPaymentId:     session.payment_intent ?? null,
    providerTransactionId: session.id,
  });
  if (!result.idempotent) await sendReceiptIfEligible(db, meta.purchaseId, opts);

  return { handled: true };
}

async function handleZaloPayCallback(db, dataJson, opts = {}) {
  const completePurchase = opts.completePurchase ?? defaultCompletePurchase;
  const embedData = JSON.parse((dataJson && dataJson.embed_data) || '{}');

  if (embedData.flowVersion !== FLOW_VERSION) {
    return { handled: false };
  }
  if (!embedData.purchaseId) throw webhookError('MISSING_PURCHASE_ID');

  const result = await completePurchase(db, {
    purchaseId:            embedData.purchaseId,
    providerEventId:       dataJson.app_trans_id,
    gatewayEventId:        dataJson.app_trans_id,
    providerPaymentId:     null,
    providerTransactionId: dataJson.zp_trans_id ?? dataJson.app_trans_id,
  });
  if (!result.idempotent) await sendReceiptIfEligible(db, embedData.purchaseId, opts);

  return { handled: true };
}

/**
 * Handles Stripe's recurring-renewal webhook (period 2+ of a real Stripe
 * Subscription — Stripe auto-charged the saved card, not our own
 * createPendingPurchase flow). Skips the FIRST invoice
 * (billing_reason:'subscription_create') since that period is already
 * activated by handleStripeEvent's checkout.session.completed handling —
 * processing both would double-renew period 1.
 *
 * Reads the subscription metadata snapshot from
 * invoice.parent.subscription_details.metadata — the current (non-deprecated)
 * nested location in the Stripe API, not the old flat invoice.subscription/
 * invoice.metadata fields.
 */
async function handleStripeInvoicePaid(db, event, opts = {}) {
  const completeStripeRenewal = opts.completeStripeRenewal ?? defaultCompleteStripeRenewal;

  const invoice = event.data && event.data.object;
  if (!invoice || invoice.billing_reason !== 'subscription_cycle') {
    return { handled: false };
  }

  const details  = invoice.parent && invoice.parent.subscription_details;
  const metadata = (details && details.metadata) || {};
  // Bundle subscriptions (stripeSubscriptionCheckout.js) snapshot `quotas` as
  // a JSON string instead of a single subscriptionKey — either metadata.quotas
  // OR metadata.subscriptionKey must be present, not neither.
  if (!metadata.uid || !metadata.productId || (!metadata.subscriptionKey && !metadata.quotas)) {
    throw webhookError('MISSING_SUBSCRIPTION_METADATA');
  }

  let renewalQuotas = metadata.quotas ? JSON.parse(metadata.quotas) : null;
  if (metadata.productId === 'tuviai.bundle.monthly' && renewalQuotas?.tuvi_answers && !renewalQuotas.tuvi) {
    renewalQuotas = { tuvi:10, phongthuy:renewalQuotas.phongthuy || 4 };
  }
  await completeStripeRenewal(db, {
    invoiceId:   invoice.id,
    uid:         metadata.uid,
    productId:   metadata.productId,
    periodDays:  Number(metadata.periodDays),
    amountMinor: invoice.amount_paid,
    currency:    invoice.currency,
    ...(renewalQuotas
      ? { quotas: renewalQuotas }
      : { subscriptionKey: metadata.subscriptionKey, quotaLimit: Number(metadata.quotaLimit) }),
  });

  return { handled: true };
}

/**
 * Handles subscription cancellation (user canceled, or all retries for a
 * failed renewal charge were exhausted). Marks the subscription doc
 * 'canceled' — getSubscription/consumeQuota's existing status==='active'
 * check already treats this as inactive, no other code path needs to change.
 */
async function handleStripeSubscriptionDeleted(db, event, opts = {}) {
  const subscription = event.data && event.data.object;
  const metadata = (subscription && subscription.metadata) || {};
  if (!metadata.uid || !metadata.subscriptionKey) {
    return { handled: false };
  }

  await db
    .collection('users').doc(metadata.uid)
    .collection('subscriptions').doc(metadata.subscriptionKey)
    .update({ status: 'canceled', canceledAt: new Date() });

  return { handled: true };
}

function extractCodeFromContent(content) {
  const match = String(content || '').match(/DH[0-9A-F]{12}/);
  return match ? match[0] : null;
}

async function handleSePayCallback(db, payload, opts = {}) {
  const completePurchase = opts.completePurchase ?? defaultCompletePurchase;
  const code = (payload && payload.code) || extractCodeFromContent(payload && payload.content);
  if (!code) return { handled: false };

  const refSnap = await db.collection('purchases_by_bank_ref').doc(code).get();
  if (!refSnap.exists) return { handled: false };

  const { purchaseId } = refSnap.data();
  const purchaseRef = db.collection('purchases').doc(purchaseId);
  const purchaseSnap = await purchaseRef.get();
  if (!purchaseSnap.exists) return { handled: false };

  const purchase = purchaseSnap.data();
  const transferAmount = Number(payload.transferAmount);
  if (!Number.isFinite(transferAmount) || transferAmount < purchase.priceSnapshot.amountMinor) {
    await purchaseRef.update({
      underpaidAt: new Date(),
      underpaidAmount: Number.isFinite(transferAmount) ? transferAmount : null,
    });
    return { handled: true, underpaid: true };
  }

  const result = await completePurchase(db, {
    purchaseId,
    providerEventId:       payload.id ?? payload.referenceCode,
    gatewayEventId:        payload.id ?? payload.referenceCode,
    providerPaymentId:     null,
    providerTransactionId: payload.referenceCode ?? payload.id,
  });
  if (!result.idempotent) await sendReceiptIfEligible(db, purchaseId, opts);

  return { handled: true };
}

module.exports = {
  handleStripeEvent,
  handleStripeInvoicePaid,
  handleStripeSubscriptionDeleted,
  handleZaloPayCallback,
  handleSePayCallback,
  extractCodeFromContent,
  FLOW_VERSION,
};

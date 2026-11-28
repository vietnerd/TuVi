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

  const stripeSubId = typeof session.subscription === 'string'
    ? session.subscription
    : (session.subscription && typeof session.subscription.id === 'string' ? session.subscription.id : null);

  const result = await completePurchase(db, {
    purchaseId:            meta.purchaseId,
    providerEventId:       event.id,
    gatewayEventId:        event.id,
    providerPaymentId:     session.payment_intent ?? null,
    providerTransactionId: session.id,
    ...(stripeSubId ? { stripeSubscriptionId: stripeSubId } : {}),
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

function extractSubscriptionKeysFromMetadata(metadata) {
  const keys = new Set();
  if (metadata.subscriptionKey) {
    keys.add(String(metadata.subscriptionKey));
  }
  if (metadata.quotas) {
    try {
      const parsed = typeof metadata.quotas === 'string'
        ? JSON.parse(metadata.quotas)
        : metadata.quotas;
      if (parsed && typeof parsed === 'object') {
        for (const key of Object.keys(parsed)) keys.add(key);
        // Legacy bundle subscriptions created with tuvi_answers may have been
        // migrated to `tuvi` on renewal; update both if present.
        if (parsed.tuvi_answers) keys.add('tuvi');
      }
    } catch (_) {
      // ignore malformed quotas JSON
    }
  }
  return keys;
}

/**
 * Syncs cancel_at_period_end changes from Stripe (e.g. customer or operator
 * scheduled cancellation at period end in Stripe Dashboard or via our API).
 * Keeps status='active' until currentPeriodEnd — actual termination happens
 * when Stripe later sends customer.subscription.deleted.
 */
async function handleStripeSubscriptionUpdated(db, event, opts = {}) {
  const subscription = event.data && event.data.object;
  const metadata = (subscription && subscription.metadata) || {};
  if (!metadata.uid || (!metadata.subscriptionKey && !metadata.quotas)) {
    return { handled: false };
  }
  const keys = extractSubscriptionKeysFromMetadata(metadata);
  if (keys.size === 0) return { handled: false };

  const now = new Date();
  const cancelAtPeriodEnd = Boolean(subscription.cancel_at_period_end);
  const subsCol = db.collection('users').doc(metadata.uid).collection('subscriptions');
  await Promise.all([...keys].map(async (key) => {
    const ref = subsCol.doc(key);
    const snap = await ref.get();
    if (snap.exists) {
      await ref.update({
        cancelAtPeriodEnd,
        ...(subscription.id ? { stripeSubscriptionId: subscription.id } : {}),
        updatedAt: now,
      });
    }
  }));

  return { handled: true, cancelAtPeriodEnd };
}

/**
 * Handles subscription cancellation (user canceled, or all retries for a
 * failed renewal charge were exhausted). Marks every subscription doc
 * associated with this Stripe subscription (bundle `metadata.quotas` OR
 * legacy single-key `metadata.subscriptionKey`) as 'canceled' —
 * getSubscription/consumeQuota's status==='active' check treats this as
 * inactive immediately.
 */
async function handleStripeSubscriptionDeleted(db, event, opts = {}) {
  const subscription = event.data && event.data.object;
  const metadata = (subscription && subscription.metadata) || {};
  if (!metadata.uid || (!metadata.subscriptionKey && !metadata.quotas)) {
    return { handled: false };
  }

  const keys = extractSubscriptionKeysFromMetadata(metadata);
  if (keys.size === 0) return { handled: false };

  const now = new Date();
  const subsCol = db.collection('users').doc(metadata.uid).collection('subscriptions');
  await Promise.all([...keys].map(async (key) => {
    const ref = subsCol.doc(key);
    const snap = await ref.get();
    if (snap.exists) {
      await ref.update({ status: 'canceled', cancelAtPeriodEnd: false, canceledAt: now });
    }
  }));

  return { handled: true };
}

function extractCodeFromContent(content) {
  const match = String(content || '').match(/DH[0-9A-F]{12}/);
  return match ? match[0] : null;
}

async function handleSePayCallback(db, payload, opts = {}) {
  const completePurchase = opts.completePurchase ?? defaultCompletePurchase;
  // SePay sends webhooks for both incoming ('in') and outgoing ('out') bank
  // transfers. Never complete a purchase on an outgoing transfer.
  if (payload && payload.transferType !== undefined && String(payload.transferType).toLowerCase() !== 'in') {
    return { handled: false };
  }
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

  // Real SePay webhooks send numeric `id` (e.g. 92704), whereas Firestore's
  // .doc(id) throws on non-string IDs. Always coerce to non-empty string.
  const rawEventId = payload.id ?? payload.referenceCode;
  if (rawEventId == null || String(rawEventId).trim() === '') {
    return { handled: false };
  }
  const eventId = String(rawEventId);
  const rawTxnId = payload.referenceCode ?? payload.id;
  const txnId = rawTxnId != null ? String(rawTxnId) : eventId;

  const result = await completePurchase(db, {
    purchaseId,
    providerEventId:       eventId,
    gatewayEventId:        eventId,
    providerPaymentId:     null,
    providerTransactionId: txnId,
  });
  if (!result.idempotent) await sendReceiptIfEligible(db, purchaseId, opts);

  return { handled: true };
}

module.exports = {
  handleStripeEvent,
  handleStripeInvoicePaid,
  handleStripeSubscriptionUpdated,
  handleStripeSubscriptionDeleted,
  handleZaloPayCallback,
  handleSePayCallback,
  extractCodeFromContent,
  FLOW_VERSION,
};

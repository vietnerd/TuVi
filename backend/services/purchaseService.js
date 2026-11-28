'use strict';

const { randomUUID } = require('node:crypto');
const { writeGrants } = require('./grantService');
const { getSubscription, renewPeriod, renewBundlePeriod, priceForNextPeriod } = require('./subscriptionService');

function purchaseError(code) {
  return Object.assign(new Error(code), { code });
}

async function createPendingPurchase(db, {
  uid,
  profileId,
  productId,
  gateway,
  currency,
  payerEmail = null,
  now = new Date(),
}) {
  const productSnap = await db.collection('products').doc(productId).get();
  if (!productSnap.exists) throw purchaseError('PRODUCT_NOT_FOUND');

  const product       = productSnap.data();
  const billingModel  = product.billingModel || 'one_time';
  const { grants: grantsSnapshot } = product;

  // Subscription products (e.g. phongthuy.monthly) intentionally have no
  // permanent grants — access is governed by subscriptionService quota, not
  // an entitlement doc — so the "must have grants" rule only applies to
  // one-time products.
  if (billingModel !== 'subscription' && (!grantsSnapshot || grantsSnapshot.length === 0)) {
    throw purchaseError('PRODUCT_HAS_NO_GRANTS');
  }

  // Subscription purchases are always account-level (buying the subscription
  // itself, not creating a specific profile) regardless of what the
  // per-profile grant shape looks like — so this check only applies to
  // one-time, profile-scoped products (e.g. tuvi.questions.full).
  const requiresProfileId = billingModel !== 'subscription'
    && grantsSnapshot.some(g => g.scopeType === 'profile');
  if (requiresProfileId && (!profileId || typeof profileId !== 'string' || !profileId.trim())) {
    throw purchaseError('PROFILE_ID_REQUIRED');
  }

  const normalizedCurrency = String(currency || '').toLowerCase();

  // Bundle products (product.quotas — one subscription covering several
  // independent quota keys, e.g. tuvi + phongthuy) intentionally don't use
  // the per-key renewalDiscount/priceForNextPeriod mechanism: a renewal
  // incentive for these is delivered as a Stripe Promotion Code the
  // customer enters at checkout (RENEW20OFF), not a silent automatic
  // discount on a specific period number — so pricing is just the flat rate.
  const isBundle = billingModel === 'subscription' && product.quotas && typeof product.quotas === 'object';

  let priceEntry;
  if (billingModel === 'subscription' && !isBundle) {
    // Price the UPCOMING period, applying the renewal discount if this
    // purchase would land on the discounted period number (e.g. 2nd month).
    const sub = await getSubscription(db, uid, product.subscriptionKey, now);
    const adjustedPricing = priceForNextPeriod(product, sub.data);
    priceEntry = adjustedPricing[normalizedCurrency];
  } else {
    priceEntry = product.pricing && product.pricing[normalizedCurrency];
  }
  if (!priceEntry || priceEntry.enabled !== true) {
    throw purchaseError('PRODUCT_NOT_PURCHASABLE');
  }

  const purchaseId  = randomUUID();
  const purchaseRef = db.collection('purchases').doc(purchaseId);
  const priceSnapshot = {
    amountMinor: priceEntry.amountMinor,
    currency:    normalizedCurrency,
  };

  await purchaseRef.set({
    purchaseId,
    gatewayEventId:        null,
    providerCheckoutId:    null,
    providerPaymentId:     null,
    providerTransactionId: null,
    uid,
    profileId: profileId ?? null,
    productId,
    // Snapshotted alongside grantsSnapshot/priceSnapshot so a receipt email
    // can be built from the purchase doc alone, no extra product read.
    productName: product.name || productId,
    gateway,
    // Snapshot of the verified email at purchase time. Every paid checkout is
    // identity-gated so receipts and support recovery do not depend on a
    // browser-local anonymous session surviving after payment.
    payerEmail,
    status:        'pending',
    promoCodeHash: null,
    grantsSnapshot: grantsSnapshot || [],
    priceSnapshot,
    // Snapshotted at creation time (same philosophy as grantsSnapshot/priceSnapshot)
    // so completePurchase never needs to re-read the product doc.
    billingModel,
    subscriptionKey: isBundle ? null : (product.subscriptionKey || null),
    periodDays:      product.periodDays || null,
    quotaLimit:      isBundle ? null : (product.quota?.limit ?? null),
    // Bundle-only: { [subscriptionKey]: limit } — read back by
    // completePurchase to fan the renewal out across each independent key.
    quotas:          isBundle ? { ...product.quotas } : null,
    createdAt: now,
    paidAt:    null,
  });

  return { purchaseId, priceSnapshot };
}

async function completePurchase(db, {
  purchaseId,
  providerEventId,
  gatewayEventId,
  providerPaymentId = null,
  providerTransactionId = null,
  stripeSubscriptionId = null,
  now = new Date(),
}) {
  const purchaseRef = db.collection('purchases').doc(purchaseId);
  const eventRef    = db.collection('processed_webhook_events').doc(providerEventId);

  return db.runTransaction(async (tx) => {
    const [purchaseSnap, eventSnap] = await Promise.all([
      tx.get(purchaseRef),
      tx.get(eventRef),
    ]);

    if (!purchaseSnap.exists) throw purchaseError('PURCHASE_NOT_FOUND');

    if (eventSnap.exists) {
      return { idempotent: true, purchaseId: eventSnap.data().purchaseId };
    }

    const purchase = purchaseSnap.data();

    if (purchase.status === 'paid') {
      tx.set(eventRef, { processedAt: now, purchaseId });
      return { idempotent: true, purchaseId };
    }

    if (purchase.status !== 'pending') {
      throw purchaseError('PURCHASE_NOT_PENDING');
    }

    // Subscription vs one-time branch must run BEFORE any writes below —
    // renewPeriod()/renewBundlePeriod() do their own tx.get() internally, and
    // Firestore transactions require all reads to precede all writes.
    if (purchase.billingModel === 'subscription' && purchase.quotas) {
      await renewBundlePeriod(tx, db, purchase.uid, {
        productId: purchase.productId,
        periodDays: purchase.periodDays,
        quotas: purchase.quotas,
        ...(stripeSubscriptionId ? { stripeSubscriptionId } : {}),
      }, now);
    } else if (purchase.billingModel === 'subscription') {
      await renewPeriod(tx, db, purchase.uid, purchase.subscriptionKey, {
        productId:  purchase.productId,
        periodDays: purchase.periodDays,
        quota:      { limit: purchase.quotaLimit },
        ...(stripeSubscriptionId ? { stripeSubscriptionId } : {}),
      }, now);
    } else {
      writeGrants(
        tx,
        db,
        purchase.uid,
        purchaseId,
        purchase.gateway,
        purchase.grantsSnapshot,
        { profileId: purchase.profileId, uid: purchase.uid },
        now,
      );
    }

    tx.update(purchaseRef, {
      status: 'paid',
      gatewayEventId,
      providerPaymentId,
      providerTransactionId,
      ...(stripeSubscriptionId ? { stripeSubscriptionId } : {}),
      paidAt: now,
    });

    tx.set(eventRef, { processedAt: now, purchaseId });

    return { idempotent: false, purchaseId };
  });
}

/**
 * Completes a Stripe-auto-charged subscription renewal (period 2+). Unlike
 * completePurchase, there is no pre-existing pending `purchases` doc here —
 * Stripe initiated this charge itself (invoice.paid, billing_reason:
 * 'subscription_cycle'), not our own createPendingPurchase flow — so this
 * writes a new 'paid' purchase doc directly, purely for audit-trail
 * consistency with every other payment path.
 *
 * Idempotency keyed by the Stripe invoice id (reuses the same
 * processed_webhook_events collection as completePurchase).
 *
 * @param {object} db
 * @param {object} opts
 * @param {string} opts.invoiceId       - Stripe invoice id, used as the idempotency key
 * @param {string} opts.uid
 * @param {string} [opts.subscriptionKey] - 'tuvi' | 'phongthuy' — single-key products only
 * @param {object} [opts.quotas]          - bundle products only: { [subscriptionKey]: limit }
 * @param {string} opts.productId
 * @param {number} opts.periodDays
 * @param {number} [opts.quotaLimit]      - single-key products only
 * @param {number} opts.amountMinor
 * @param {string} opts.currency
 * @param {Date}   [opts.now]
 * @returns {Promise<{ idempotent: boolean, purchaseId?: string }>}
 */
async function completeStripeRenewal(db, {
  invoiceId,
  uid,
  subscriptionKey,
  quotas,
  productId,
  periodDays,
  quotaLimit,
  amountMinor,
  currency,
  now = new Date(),
}) {
  const eventRef = db.collection('processed_webhook_events').doc(invoiceId);

  return db.runTransaction(async (tx) => {
    const eventSnap = await tx.get(eventRef);
    if (eventSnap.exists) {
      return { idempotent: true, purchaseId: eventSnap.data().purchaseId };
    }

    // renewPeriod/renewBundlePeriod do their own tx.get() internally — must
    // run before any writes below (same read-before-write ordering rule as
    // completePurchase).
    if (quotas) {
      await renewBundlePeriod(tx, db, uid, { productId, periodDays, quotas }, now);
    } else {
      await renewPeriod(tx, db, uid, subscriptionKey, { productId, periodDays, quota: { limit: quotaLimit } }, now);
    }

    const purchaseId  = randomUUID();
    const purchaseRef = db.collection('purchases').doc(purchaseId);
    tx.set(purchaseRef, {
      purchaseId,
      gatewayEventId:        invoiceId,
      providerCheckoutId:    null,
      providerPaymentId:     null,
      providerTransactionId: invoiceId,
      uid,
      profileId:      null,
      productId,
      gateway:        'stripe',
      status:         'paid',
      promoCodeHash:  null,
      grantsSnapshot: [],
      priceSnapshot:  { amountMinor, currency },
      billingModel:    'subscription',
      subscriptionKey: quotas ? null : subscriptionKey,
      periodDays,
      quotaLimit:      quotas ? null : quotaLimit,
      quotas:          quotas || null,
      createdAt: now,
      paidAt:    now,
    });

    tx.set(eventRef, { processedAt: now, purchaseId });

    return { idempotent: false, purchaseId };
  });
}

module.exports = { createPendingPurchase, completePurchase, completeStripeRenewal };

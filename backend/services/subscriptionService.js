'use strict';

const DEFAULT_PERIOD_DAYS = 30;

function toMs(val) {
  if (val == null) return null;
  if (typeof val.toMillis === 'function') return val.toMillis();
  if (val instanceof Date) return val.getTime();
  return Number(val);
}

function subRef(db, uid, subscriptionKey) {
  return db.collection('users').doc(uid).collection('subscriptions').doc(subscriptionKey);
}

/**
 * Reads a user's subscription doc for one subscriptionKey ('tuvi' | 'phongthuy').
 * @returns {Promise<{ exists: boolean, isActive: boolean, data: object|null }>}
 */
async function getSubscription(db, uid, subscriptionKey, now = new Date()) {
  const snap = await subRef(db, uid, subscriptionKey).get();
  if (!snap.exists) return { exists: false, isActive: false, data: null };

  const data  = snap.data();
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  const endMs = toMs(data.currentPeriodEnd);
  const isActive = data.status === 'active' && endMs !== null && endMs > nowMs;

  return { exists: true, isActive, data };
}

/**
 * Starts/extends a subscription period. Must be called with a `tx` already
 * open in the caller's transaction (purchaseService.completePurchase) — no
 * separate transaction is opened here, so this write is atomic with whatever
 * else that transaction is doing.
 *
 * @param {object} tx             - Firestore transaction (already open)
 * @param {object} db
 * @param {string} uid
 * @param {string} subscriptionKey - 'tuvi' | 'phongthuy'
 * @param {object} product         - product doc (for periodDays, quota.limit, productId)
 * @param {Date}   now
 * @returns {Promise<{ periodNumber: number, currentPeriodEnd: Date }>}
 */
async function renewPeriod(tx, db, uid, subscriptionKey, product, now) {
  const ref  = subRef(db, uid, subscriptionKey);
  const snap = await tx.get(ref);
  const prev = snap.exists ? snap.data() : null;

  const periodDays   = product.periodDays || DEFAULT_PERIOD_DAYS;
  const periodEnd    = new Date(now.getTime() + periodDays * 24 * 60 * 60 * 1000);
  const periodNumber = (prev?.periodNumber || 0) + 1;

  tx.set(ref, {
    subscriptionKey,
    productId:          product.productId,
    status:             'active',
    currentPeriodStart: now,
    currentPeriodEnd:   periodEnd,
    periodNumber,
    usageThisPeriod:    0,
    quotaLimit:         product.quota?.limit ?? 0,
    cancelAtPeriodEnd:  false,
    ...(product.stripeSubscriptionId ? { stripeSubscriptionId: product.stripeSubscriptionId } : {}),
    updatedAt:          now,
  }, { merge: true });

  return { periodNumber, currentPeriodEnd: periodEnd };
}

/**
 * Renews SEVERAL independent subscriptionKey docs together from ONE bundle
 * product/purchase (e.g. one $9.99/mo Stripe subscription covering both
 * 'tuvi' and 'phongthuy'). Each key keeps the exact existing single-metric
 * doc shape — consumeQuota/releaseQuota/getSubscription, the
 * /api/subscriptions/:key/status route, and every frontend polling call
 * (pollTuviSubscription, phongthuynha's startQuotaPolling) already read
 * 'tuvi'/'phongthuy' independently and need no changes. Only the bundle
 * PURCHASE is new: one payment now renews both keys at once instead of
 * requiring two separate subscription purchases.
 *
 * @param {object} tx   - Firestore transaction (already open)
 * @param {object} db
 * @param {string} uid
 * @param {object} product - bundle product doc; product.quotas is
 *   { [subscriptionKey]: limit }, e.g. { tuvi: 10, phongthuy: 4 }
 * @param {Date}   now
 * @returns {Promise<object>} { [subscriptionKey]: { periodNumber, currentPeriodEnd } }
 */
async function renewBundlePeriod(tx, db, uid, product, now) {
  const entries = Object.entries(product.quotas || {});
  const refs    = entries.map(([subscriptionKey]) => subRef(db, uid, subscriptionKey));

  // Firestore transactions require every read to happen before any write —
  // renewPeriod() itself does one get() then one set(), so calling it
  // per-key in a loop would interleave get/set/get/set and throw at runtime.
  // Read all docs first, then write all docs, exactly like
  // promoService.redeemPromo's transaction does for its own multi-doc writes.
  const snaps = await Promise.all(refs.map((ref) => tx.get(ref)));

  const periodDays = product.periodDays || DEFAULT_PERIOD_DAYS;
  const periodEnd  = new Date(now.getTime() + periodDays * 24 * 60 * 60 * 1000);
  const results    = {};

  entries.forEach(([subscriptionKey, limit], i) => {
    const prev         = snaps[i].exists ? snaps[i].data() : null;
    const periodNumber = (prev?.periodNumber || 0) + 1;

    tx.set(refs[i], {
      subscriptionKey,
      productId:          product.productId,
      status:             'active',
      currentPeriodStart: now,
      currentPeriodEnd:   periodEnd,
      periodNumber,
      usageThisPeriod:    0,
      quotaLimit:         limit,
      cancelAtPeriodEnd:  false,
      ...(product.stripeSubscriptionId ? { stripeSubscriptionId: product.stripeSubscriptionId } : {}),
      updatedAt:          now,
    }, { merge: true });

    results[subscriptionKey] = { periodNumber, currentPeriodEnd: periodEnd };
  });

  return results;
}

/**
 * Atomically consumes 1 unit of quota for the current period.
 * @returns {Promise<{ allowed: boolean, reason?: 'NOT_SUBSCRIBED'|'EXPIRED'|'QUOTA_EXCEEDED', usageThisPeriod?: number, quotaLimit?: number }>}
 */
async function consumeQuota(db, uid, subscriptionKey, now = new Date()) {
  const ref = subRef(db, uid, subscriptionKey);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { allowed: false, reason: 'NOT_SUBSCRIBED' };

    const data  = snap.data();
    const nowMs = now instanceof Date ? now.getTime() : Number(now);
    const endMs = toMs(data.currentPeriodEnd);
    if (data.status !== 'active' || endMs === null || endMs <= nowMs) {
      return { allowed: false, reason: 'EXPIRED' };
    }

    const used  = data.usageThisPeriod || 0;
    const limit = data.quotaLimit || 0;
    if (used >= limit) {
      return { allowed: false, reason: 'QUOTA_EXCEEDED' };
    }

    tx.update(ref, { usageThisPeriod: used + 1, updatedAt: now });
    return { allowed: true, usageThisPeriod: used + 1, quotaLimit: limit };
  });
}

/**
 * Releases 1 unit of quota previously consumed by consumeQuota(), for when
 * the action it was gating (e.g. a DeepSeek call) failed after the quota was
 * already spent — mirrors the same "claim before, release on failure"
 * pattern already used by routes/iching.js's daily-limit doc.
 */
async function releaseQuota(db, uid, subscriptionKey, now = new Date()) {
  const ref = subRef(db, uid, subscriptionKey);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return;
    const used = Math.max(0, (snap.data().usageThisPeriod || 0) - 1);
    tx.update(ref, { usageThisPeriod: used, updatedAt: now });
  });
}

/**
 * Pure function — computes the price to charge for the UPCOMING renewal,
 * applying product.renewalDiscount only when the next period number matches
 * exactly (e.g. { onPeriodNumber: 2, percentOff: 20 } → only period 2 is discounted).
 *
 * @param {object}      product          - product doc (pricing, renewalDiscount)
 * @param {object|null} subscriptionData - current subscription doc data, or null if none yet
 * @returns {object} pricing object shaped like product.pricing, with amountMinor adjusted
 */
function priceForNextPeriod(product, subscriptionData) {
  const pricing          = product.pricing || {};
  const nextPeriodNumber = (subscriptionData?.periodNumber ?? 0) + 1;
  const discount         = product.renewalDiscount;
  const applyDiscount    = !!discount && nextPeriodNumber === discount.onPeriodNumber;

  const result = {};
  for (const [currency, p] of Object.entries(pricing)) {
    const amountMinor = applyDiscount
      ? Math.round(p.amountMinor * (1 - discount.percentOff / 100))
      : p.amountMinor;
    result[currency] = { ...p, amountMinor };
  }
  return result;
}

module.exports = { getSubscription, renewPeriod, renewBundlePeriod, consumeQuota, releaseQuota, priceForNextPeriod };

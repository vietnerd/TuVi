'use strict';

const { randomUUID } = require('node:crypto');
const crypto         = require('node:crypto');
const { writeGrants } = require('./grantService');
const { renewPeriod, renewBundlePeriod } = require('./subscriptionService');
const { sendReceiptIfEligible } = require('./receiptEmailService');

// ── Normalization + hashing ───────────────────────────────────────────────────

/** Normalizes a raw promo code: trim whitespace + uppercase. */
function normalizeCode(raw) {
  return String(raw).trim().toUpperCase();
}

/**
 * Hashes a normalized promo code for use as a Firestore doc ID.
 * The raw (or normalized) code is NEVER stored in Firestore docs.
 */
function hashCode(normalized) {
  return crypto.createHash('sha256').update(normalized, 'utf8').digest('hex');
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function toMs(val) {
  if (val == null) return null;
  if (typeof val.toMillis === 'function') return val.toMillis();
  if (val instanceof Date) return val.getTime();
  return Number(val);
}

function promoError(code) {
  return Object.assign(new Error(code), { code });
}

/**
 * Validates all time/status eligibility conditions for a promo doc.
 * Pure function — throws a coded error on the first failed condition.
 * Called both pre-flight (outside tx) and inside the transaction.
 */
function validatePromoEligibility(promo, nowMs) {
  if (promo.status === 'disabled')  throw promoError('PROMO_DISABLED');
  if (promo.status === 'exhausted') throw promoError('PROMO_EXHAUSTED');

  const expMs = toMs(promo.expiresAt);
  if (expMs !== null && expMs < nowMs) throw promoError('PROMO_EXPIRED');

  const vfMs = toMs(promo.validFrom);
  if (vfMs !== null && vfMs > nowMs)  throw promoError('PROMO_NOT_YET_VALID');

  if (promo.maxUses != null && (promo.usedCount || 0) >= promo.maxUses) {
    throw promoError('PROMO_EXHAUSTED');
  }
}

// ── Main redeem function ──────────────────────────────────────────────────────

/**
 * Redeems a promotion code for a user's profile.
 *
 * Phase 1 (outside transaction):
 *   - Normalize + hash code
 *   - Pre-flight promo eligibility (fail-fast)
 *   - Resolve grantsSnapshot from product (outside tx, per design)
 *
 * Phase 2 (Firestore transaction):
 *   - Revalidate ALL promo conditions against fresh doc
 *   - Idempotency check: same (uid, profileId) already redeemed → return cached purchaseId
 *   - Per-user counter check
 *   - Atomic write: purchase + entitlements (via grantService) + redemption + counter
 *
 * @param {object} db
 * @param {object} opts
 * @param {string} opts.rawCode    - Code as typed by user
 * @param {string} opts.uid        - Firebase user ID
 * @param {string} [opts.profileId] - Profile the entitlement is scoped to.
 *   Required only if the product's grants include a 'profile'-scoped grant
 *   (throws PROFILE_ID_REQUIRED otherwise). Ignored/optional for products
 *   whose grants are entirely 'account'-scoped, e.g. phongthuy.*.full.
 * @param {Date}   [opts.now]      - Injected clock for testing
 * @param {string} [opts.payerEmail] - Verified email of the redeeming account
 *   (req.auth.email), if any — stored on the purchase doc and used to send a
 *   best-effort receipt, same as every other gateway (Bank QR, Stripe).
 *   Anonymous sessions have none; redemption still succeeds either way.
 * @param {Function} [opts.sendEmail] - Injected for testability
 * @returns {Promise<{ idempotent: boolean, purchaseId: string }>}
 */
async function redeemPromo(db, { rawCode, uid, profileId, now = new Date(), payerEmail = null, sendEmail }) {
  const nowMs      = now instanceof Date ? now.getTime() : Number(now);
  const normalized = normalizeCode(rawCode);
  const codeHash   = hashCode(normalized);

  // ── Phase 1a: pre-flight promo eligibility ────────────────────────────────
  const promoSnap = await db.collection('promo_codes').doc(codeHash).get();
  if (!promoSnap.exists) throw promoError('PROMO_NOT_FOUND');
  validatePromoEligibility(promoSnap.data(), nowMs);

  // ── Phase 1b: resolve grants from product (outside transaction) ───────────
  const promo       = promoSnap.data();
  const productSnap = await db.collection('products').doc(promo.productId).get();
  if (!productSnap.exists) throw promoError('PRODUCT_NOT_FOUND');

  const product      = productSnap.data();
  const billingModel = product.billingModel || 'one_time';
  const { grants: grantsSnapshot } = product;
  // Bundle products (e.g. tuviai.bundle.monthly) renew SEVERAL independent
  // quota keys from one redemption — mirrors purchaseService.createPendingPurchase's
  // same isBundle branch.
  const isBundle = billingModel === 'subscription' && product.quotas && typeof product.quotas === 'object';

  // Subscription products (e.g. tuvi.monthly, phongthuy.monthly) intentionally
  // have no permanent grants to write — redeeming activates a subscription
  // period via subscriptionService.renewPeriod instead (see write phase
  // below), mirroring purchaseService.createPendingPurchase's same exemption.
  if (billingModel !== 'subscription' && (!grantsSnapshot || grantsSnapshot.length === 0)) {
    throw promoError('PRODUCT_HAS_NO_GRANTS');
  }

  // A product needs profileId only if it's a one-time product with at least
  // one profile-scoped grant. Subscription redemption is always account-level
  // (activating the subscription itself, not creating/unlocking a specific
  // profile) regardless of what its grants array looks like.
  const requiresProfileId = billingModel !== 'subscription'
    && grantsSnapshot.some(g => g.scopeType === 'profile');
  if (requiresProfileId && (!profileId || typeof profileId !== 'string' || !profileId.trim())) {
    throw promoError('PROFILE_ID_REQUIRED');
  }
  // Stored/scoping value: real profileId when required, otherwise a fixed
  // 'account' sentinel so idempotency is per-uid regardless of whatever
  // (irrelevant) profileId a caller may still have sent.
  const storedProfileId = requiresProfileId ? profileId : null;
  const scopeKey         = requiresProfileId ? profileId : 'account';

  // ── Phase 2: atomic transaction ───────────────────────────────────────────
  const promoRef      = db.collection('promo_codes').doc(codeHash);
  const redemptionRef = db.collection('promo_codes').doc(codeHash)
    .collection('redemptions').doc(`${uid}--${scopeKey}`);
  const counterRef    = db.collection('promo_codes').doc(codeHash)
    .collection('user_counters').doc(uid);

  const result = await db.runTransaction(async (tx) => {
    // All reads first
    const [freshPromoSnap, redemptionSnap, counterSnap] = await Promise.all([
      tx.get(promoRef),
      tx.get(redemptionRef),
      tx.get(counterRef),
    ]);

    // Revalidate all conditions against fresh promo state
    if (!freshPromoSnap.exists) throw promoError('PROMO_NOT_FOUND');
    validatePromoEligibility(freshPromoSnap.data(), nowMs);

    const freshPromo   = freshPromoSnap.data();
    const userCount    = counterSnap.exists ? (counterSnap.data().count || 0) : 0;
    const perUserLimit = freshPromo.perUserLimit != null ? freshPromo.perUserLimit : 1;

    // Idempotency — one-time products and single-use promos never re-grant the
    // same (uid, scopeKey). Multi-use subscription promos (perUserLimit > 1,
    // e.g. internal bypass code NOPAY9) remain idempotent across double-clicks
    // within 60 s, but allow re-redemption afterward so expired/exhausted
    // periods renew EVERY quota key in the bundle (both Tử Vi and Phong Thủy).
    if (redemptionSnap.exists) {
      const prevData = redemptionSnap.data() || {};
      const prevRedeemedMs = toMs(prevData.redeemedAt);
      const isRecentRetry = prevRedeemedMs !== null && Math.abs(nowMs - prevRedeemedMs) < 60_000;
      if (billingModel !== 'subscription' || perUserLimit <= 1 || isRecentRetry) {
        return { idempotent: true, purchaseId: prevData.purchaseId };
      }
    }

    // Per-user limit check
    if (userCount >= perUserLimit) throw promoError('PROMO_USER_LIMIT_EXCEEDED');

    // ── Write phase (all within same transaction) ─────────────────────────
    const purchaseId  = randomUUID();
    const purchaseRef = db.collection('purchases').doc(purchaseId);

    // Subscription vs one-time branch must run BEFORE any writes below —
    // renewPeriod()/renewBundlePeriod() do their own tx.get() internally, and
    // Firestore transactions require all reads to precede all writes (same
    // rule already handled in purchaseService.completePurchase).
    if (isBundle) {
      await renewBundlePeriod(tx, db, uid, product, now);
    } else if (billingModel === 'subscription') {
      await renewPeriod(tx, db, uid, product.subscriptionKey, product, now);
    }

    tx.set(purchaseRef, {
      purchaseId,
      gatewayEventId:        null,
      providerCheckoutId:    null,
      providerPaymentId:     null,
      providerTransactionId: null,
      uid,
      profileId: storedProfileId,
      productId:     freshPromo.productId,
      // Snapshotted at redeem time (same philosophy as every paid gateway) so
      // a receipt email can be built/sent from the purchase doc alone.
      productName:   product.name || freshPromo.productId,
      payerEmail,
      gateway:       'promotion',
      status:        'paid',
      promoCodeHash: codeHash,          // hash only — raw code never stored
      grantsSnapshot,
      priceSnapshot: { amountMinor: 0, currency: 'USD' },
      billingModel,
      subscriptionKey: isBundle ? null : (product.subscriptionKey || null),
      periodDays:      product.periodDays || null,
      quotaLimit:      isBundle ? null : (product.quota?.limit ?? null),
      quotas:          isBundle ? { ...product.quotas } : null,
      createdAt:     now,
      paidAt:        now,
    });

    if (billingModel !== 'subscription') {
      writeGrants(tx, db, uid, purchaseId, 'promotion', grantsSnapshot, { profileId: storedProfileId, uid }, now);
    }

    tx.set(redemptionRef, {
      uid,
      profileId: storedProfileId,
      purchaseId,
      redeemedAt: now,
    });

    tx.set(counterRef, {
      count:          userCount + 1,
      lastRedeemedAt: now,
    });

    const currentUsedCount = freshPromo.usedCount || 0;
    const newUsedCount     = currentUsedCount + 1;
    const promoUpdate      = { usedCount: newUsedCount };
    if (freshPromo.maxUses != null && newUsedCount >= freshPromo.maxUses) {
      promoUpdate.status = 'exhausted';
    }
    tx.update(promoRef, promoUpdate);

    return { idempotent: false, purchaseId };
  });

  // Outside the transaction — sending email is an external I/O side effect,
  // must not run inside a block Firestore may retry. Only on an actual new
  // redemption, never on an idempotent replay (which would re-send the same
  // receipt every time the client retries the request).
  if (!result.idempotent) {
    await sendReceiptIfEligible(db, result.purchaseId, { sendEmail });
  }

  return result;
}

module.exports = { normalizeCode, hashCode, redeemPromo };

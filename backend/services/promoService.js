'use strict';

const { randomUUID } = require('node:crypto');
const crypto         = require('node:crypto');
const { writeGrants } = require('./grantService');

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
 * @param {string} opts.profileId  - Profile the entitlement is scoped to
 * @param {Date}   [opts.now]      - Injected clock for testing
 * @returns {Promise<{ idempotent: boolean, purchaseId: string }>}
 */
async function redeemPromo(db, { rawCode, uid, profileId, now = new Date() }) {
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

  const { grants: grantsSnapshot } = productSnap.data();
  if (!grantsSnapshot || grantsSnapshot.length === 0) {
    throw promoError('PRODUCT_HAS_NO_GRANTS');
  }

  // ── Phase 2: atomic transaction ───────────────────────────────────────────
  const promoRef      = db.collection('promo_codes').doc(codeHash);
  const redemptionRef = db.collection('promo_codes').doc(codeHash)
    .collection('redemptions').doc(`${uid}--${profileId}`);
  const counterRef    = db.collection('promo_codes').doc(codeHash)
    .collection('user_counters').doc(uid);

  return db.runTransaction(async (tx) => {
    // All reads first
    const [freshPromoSnap, redemptionSnap, counterSnap] = await Promise.all([
      tx.get(promoRef),
      tx.get(redemptionRef),
      tx.get(counterRef),
    ]);

    // Revalidate all conditions against fresh promo state
    if (!freshPromoSnap.exists) throw promoError('PROMO_NOT_FOUND');
    validatePromoEligibility(freshPromoSnap.data(), nowMs);

    // Idempotency — same (uid, profileId) pair already redeemed this code
    if (redemptionSnap.exists) {
      return { idempotent: true, purchaseId: redemptionSnap.data().purchaseId };
    }

    // Per-user limit check
    const freshPromo   = freshPromoSnap.data();
    const userCount    = counterSnap.exists ? (counterSnap.data().count || 0) : 0;
    const perUserLimit = freshPromo.perUserLimit != null ? freshPromo.perUserLimit : 1;
    if (userCount >= perUserLimit) throw promoError('PROMO_USER_LIMIT_EXCEEDED');

    // ── Write phase (all within same transaction) ─────────────────────────
    const purchaseId  = randomUUID();
    const purchaseRef = db.collection('purchases').doc(purchaseId);

    tx.set(purchaseRef, {
      purchaseId,
      gatewayEventId:        null,
      providerCheckoutId:    null,
      providerPaymentId:     null,
      providerTransactionId: null,
      uid,
      profileId,
      productId:     freshPromo.productId,
      gateway:       'promotion',
      status:        'paid',
      promoCodeHash: codeHash,          // hash only — raw code never stored
      grantsSnapshot,
      priceSnapshot: { amountMinor: 0, currency: 'USD' },
      createdAt:     now,
      paidAt:        now,
    });

    writeGrants(tx, db, uid, purchaseId, 'promotion', grantsSnapshot, { profileId, uid }, now);

    tx.set(redemptionRef, {
      uid,
      profileId,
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
}

module.exports = { normalizeCode, hashCode, redeemPromo };

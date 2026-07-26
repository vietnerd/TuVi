'use strict';

// Firestore-backed fixed-window rate limiter — the counter lives in
// Firestore instead of process memory. Cloud Run for this service scales to
// maxScale=20; an in-memory counter only limits per-instance, so an attacker
// spread across instances sees up to ~20x the configured ceiling (this is why
// middleware/rateLimit.js's old in-memory makeRateLimiter was retired
// 2026-07-16 — every caller now uses this module instead). Mirrors the same
// atomic get-then-set transaction pattern already used for iching's
// daily-limit doc (routes/iching.js).
//
// keyFn(req) selects the bucket (e.g. IP, uid). Requests without a resolvable
// key (keyFn returns falsy) are never limited.
//
// Fails OPEN on Firestore errors (logs and calls next()) — rate limiting here
// is defense-in-depth on top of sessionAuth/appCheckGuard, not the primary
// access gate, so an infra hiccup shouldn't take down the whole route.
function makeDistributedRateLimiter({ db, windowMs, max, keyFn, errorCode = 'RATE_LIMITED', collection = 'rate_limits', log = console }) {
  return async function distributedRateLimitMiddleware(req, res, next) {
    const rawKey = keyFn(req);
    if (!rawKey) return next();

    // Firestore doc IDs can't contain '/'; keep this defensive even though
    // IPs/uids don't normally produce one.
    const docId = String(rawKey).replace(/\//g, '_').slice(0, 1500);
    const ref   = db.collection(collection).doc(docId);
    const now   = Date.now();

    try {
      const result = await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const data = snap.exists ? snap.data() : null;

        if (!data || data.resetAt <= now) {
          tx.set(ref, { count: 1, resetAt: now + windowMs });
          return { allowed: true };
        }

        if (data.count >= max) {
          return { allowed: false, retryAfterSec: Math.ceil((data.resetAt - now) / 1000) };
        }

        tx.update(ref, { count: data.count + 1 });
        return { allowed: true };
      });

      if (!result.allowed) {
        res.set('Retry-After', String(result.retryAfterSec));
        return res.status(429).json({ error: errorCode, retryAfterSeconds: result.retryAfterSec });
      }
      return next();
    } catch (err) {
      log.warn(`[distributedRateLimit] Firestore error, failing open: ${err.message}`);
      return next();
    }
  };
}

module.exports = { makeDistributedRateLimiter };

'use strict';

const express = require('express');
const { makeSessionAuthMiddleware } = require('../middleware/sessionAuth');
const { getSubscription } = require('../services/subscriptionService');

// 'tuvi' = old profile-creation quota (tuvi.monthly); 'tuvi_answers' = the
// bundle's per-answer quota (tuviai.bundle.monthly) — distinct keys, distinct
// features, see paidAnswer.js's TUVI_SUBSCRIPTION_KEY comment.
const VALID_KEYS = new Set(['tuvi', 'tuvi_answers', 'phongthuy']); // tuvi_answers kept for active legacy periods

function toIso(val) {
  if (val == null) return null;
  if (typeof val.toDate === 'function') return val.toDate().toISOString();
  if (val instanceof Date) return val.toISOString();
  return new Date(val).toISOString();
}

/**
 * Factory — injects db, firebaseAuth (kept for symmetry with other route factories).
 *
 * Thin read-only wrapper around subscriptionService.getSubscription so the
 * frontend can poll for "has my Bank QR payment been confirmed yet" after a
 * POST /checkout/bank-qr/order call — Bank QR has no redirect-back, unlike
 * Stripe/ZaloPay's `?payment=success`, so polling is the only way to detect
 * the SePay webhook firing.
 *
 * Routes:
 *   GET /subscriptions/:subscriptionKey/status
 *     200 { isActive, periodNumber, usageThisPeriod, quotaLimit, currentPeriodEnd }
 *     400 { error:'INVALID_SUBSCRIPTION_KEY' }
 *     401 { error:'MISSING_TOKEN'|'INVALID_TOKEN'|... }   ← sessionAuth
 */
function makeRouter({ db, firebaseAuth, opts = {} }) {
  const router      = express.Router();
  const sessionAuth = opts.sessionAuth ?? makeSessionAuthMiddleware(db, opts);

  router.get('/subscriptions/:subscriptionKey/status', sessionAuth, async (req, res) => {
    const { subscriptionKey } = req.params;
    if (!VALID_KEYS.has(subscriptionKey)) {
      return res.status(400).json({ error: 'INVALID_SUBSCRIPTION_KEY' });
    }

    try {
      const sub  = await getSubscription(db, req.auth.uid, subscriptionKey);
      const data = sub.data || {};
      res.json({
        isActive:         sub.isActive,
        periodNumber:     data.periodNumber ?? 0,
        usageThisPeriod:  data.usageThisPeriod ?? 0,
        quotaLimit:       data.quotaLimit ?? 0,
        currentPeriodEnd: toIso(data.currentPeriodEnd),
      });
    } catch (err) {
      console.error('[subscriptionStatus]', err.message);
      res.status(500).json({ error: 'INTERNAL_ERROR' });
    }
  });

  return router;
}

module.exports = { makeRouter };

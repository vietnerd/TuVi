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
async function resolveStripeSubscriptionId(db, stripe, uid, subs) {
  for (const sub of subs) {
    if (sub.data && sub.data.stripeSubscriptionId) return sub.data.stripeSubscriptionId;
  }
  if (!stripe || !stripe.checkout || !stripe.checkout.sessions) return null;
  try {
    const snap = await db.collection('purchases').where('uid', '==', uid).limit(50).get();
    const paidStripe = snap.docs
      .map(d => d.data())
      .filter(p => p && p.gateway === 'stripe' && p.status === 'paid' && p.billingModel === 'subscription')
      .sort((a, b) => {
        const at = a.paidAt?.toMillis?.() || new Date(a.paidAt || a.createdAt || 0).getTime();
        const bt = b.paidAt?.toMillis?.() || new Date(b.paidAt || b.createdAt || 0).getTime();
        return bt - at;
      });
    for (const p of paidStripe) {
      if (p.stripeSubscriptionId) return p.stripeSubscriptionId;
      const checkoutId = p.providerCheckoutId || p.providerTransactionId;
      if (!checkoutId || !String(checkoutId).startsWith('cs_')) continue;
      const session = await stripe.checkout.sessions.retrieve(checkoutId);
      const subId = typeof session?.subscription === 'string'
        ? session.subscription
        : (session?.subscription?.id || null);
      if (subId) return subId;
    }
  } catch (err) {
    console.warn('[subscriptions/cancel] stripe sub lookup failed:', err.message);
  }
  return null;
}

function makeRouter({ db, firebaseAuth, stripe = null, opts = {} }) {
  const router      = express.Router();
  const sessionAuth = opts.sessionAuth ?? makeSessionAuthMiddleware(db, opts);

  router.get('/subscriptions/summary', sessionAuth, async (req, res) => {
    try {
      const uid = req.auth.uid;
      const [tuvi, tuviAnswers, phongthuy, userSnap] = await Promise.all([
        getSubscription(db, uid, 'tuvi'),
        getSubscription(db, uid, 'tuvi_answers'),
        getSubscription(db, uid, 'phongthuy'),
        db.collection('users').doc(uid).get(),
      ]);
      const activeList = [tuvi, tuviAnswers, phongthuy].filter(s => s.isActive);
      const primary = activeList[0] || null;
      const isPaid = activeList.length > 0;
      const cancelAtPeriodEnd = activeList.some(s => Boolean(s.data?.cancelAtPeriodEnd));
      const stripeSubId = activeList.find(s => s.data?.stripeSubscriptionId)?.data?.stripeSubscriptionId || null;
      const rawFreeAnswer = userSnap?.exists ? (userSnap.data()?.freeAnswer || null) : null;
      const freeAnswer = rawFreeAnswer && rawFreeAnswer.qId
        ? { profileId: rawFreeAnswer.profileId || 'current', qId: rawFreeAnswer.qId }
        : null;

      res.json({
        isPaid,
        currentPeriodEnd: primary ? toIso(primary.data?.currentPeriodEnd) : null,
        cancelAtPeriodEnd,
        // Users with an active subscription may schedule cancel-at-period-end;
        // Stripe subscriptions cancel via Stripe API, and even if a legacy
        // subscription doc doesn't yet have stripeSubscriptionId cached, the
        // cancel route resolves it from the paid Stripe checkout session.
        canCancel: isPaid && !cancelAtPeriodEnd,
        hasStripeSubscription: Boolean(stripeSubId),
        freeAnswer,
        tuvi: {
          isActive: tuvi.isActive || tuviAnswers.isActive,
          usageThisPeriod: (tuvi.isActive ? tuvi.data?.usageThisPeriod : tuviAnswers.data?.usageThisPeriod) ?? 0,
          quotaLimit: (tuvi.isActive ? tuvi.data?.quotaLimit : tuviAnswers.data?.quotaLimit) ?? 0,
          currentPeriodEnd: toIso((tuvi.isActive ? tuvi.data?.currentPeriodEnd : tuviAnswers.data?.currentPeriodEnd)),
        },
        phongthuy: {
          isActive: phongthuy.isActive,
          usageThisPeriod: phongthuy.data?.usageThisPeriod ?? 0,
          quotaLimit: phongthuy.data?.quotaLimit ?? 0,
          currentPeriodEnd: toIso(phongthuy.data?.currentPeriodEnd),
        },
      });
    } catch (err) {
      console.error('[subscriptions/summary]', err.message);
      res.status(500).json({ error: 'INTERNAL_ERROR' });
    }
  });

  // Schedules cancellation AT THE END of the current paid period (never
  // immediate). The user keeps 100% of remaining access & quota until
  // currentPeriodEnd, and Stripe will not auto-bill the next cycle.
  router.post('/subscriptions/cancel', sessionAuth, async (req, res) => {
    try {
      const uid = req.auth.uid;
      const [tuvi, tuviAnswers, phongthuy] = await Promise.all([
        getSubscription(db, uid, 'tuvi'),
        getSubscription(db, uid, 'tuvi_answers'),
        getSubscription(db, uid, 'phongthuy'),
      ]);
      const activePairs = [
        ['tuvi', tuvi],
        ['tuvi_answers', tuviAnswers],
        ['phongthuy', phongthuy],
      ].filter(([, s]) => s.isActive);

      if (activePairs.length === 0) {
        return res.status(404).json({ error: 'NO_ACTIVE_SUBSCRIPTION' });
      }
      if (activePairs.every(([, s]) => s.data?.cancelAtPeriodEnd === true)) {
        return res.json({
          canceled: true,
          cancelAtPeriodEnd: true,
          currentPeriodEnd: toIso(activePairs[0][1].data?.currentPeriodEnd),
        });
      }

      const stripeSubId = await resolveStripeSubscriptionId(db, stripe, uid, activePairs.map(([, s]) => s));
      if (stripeSubId) {
        if (!stripe || !stripe.subscriptions) {
          return res.status(503).json({ error: 'STRIPE_NOT_CONFIGURED' });
        }
        await stripe.subscriptions.update(stripeSubId, { cancel_at_period_end: true });
      }

      const now = new Date();
      const subsCol = db.collection('users').doc(uid).collection('subscriptions');
      await Promise.all(activePairs.map(([key]) => (
        subsCol.doc(key).update({
          cancelAtPeriodEnd: true,
          cancelRequestedAt: now,
          ...(stripeSubId ? { stripeSubscriptionId: stripeSubId } : {}),
          updatedAt: now,
        })
      )));

      return res.json({
        canceled: true,
        cancelAtPeriodEnd: true,
        currentPeriodEnd: toIso(activePairs[0][1].data?.currentPeriodEnd),
      });
    } catch (err) {
      console.error('[subscriptions/cancel]', err.code || err.message);
      return res.status(502).json({ error: 'CANCEL_SUBSCRIPTION_ERROR' });
    }
  });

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

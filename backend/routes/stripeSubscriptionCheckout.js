'use strict';

const express = require('express');
const { makeSessionAuthMiddleware } = require('../middleware/sessionAuth');
const { makeRequireVerifiedIdentityMiddleware } = require('../middleware/requireVerifiedIdentity');
const purchaseService = require('../services/purchaseService');

const FLOW_VERSION = 'entitlements_v1';

function mapPurchaseError(err) {
  const statusMap = {
    PRODUCT_NOT_FOUND:       [500, 'INTERNAL_ERROR'],
    PRODUCT_HAS_NO_GRANTS:   [500, 'INTERNAL_ERROR'],
    PROFILE_ID_REQUIRED:     [400, 'MISSING_FIELDS'],
    PRODUCT_NOT_PURCHASABLE: [409, 'PRODUCT_NOT_PURCHASABLE'],
  };
  return err.code && statusMap[err.code];
}

/**
 * Factory — injects db, stripe client, for testability.
 *
 * Real Stripe Subscriptions checkout (auto-renewing, card-on-file) for
 * subscription products (tuvi.monthly, phongthuy.monthly) — distinct from
 * checkout.js's one-time `mode:'payment'` flow for tuvi.questions.full.
 *
 * Everything subscriptionService.renewPeriod needs on renewal is snapshotted
 * directly into the Stripe Subscription's own metadata at creation time
 * (subscription_data.metadata) so later webhook events (invoice.paid,
 * customer.subscription.deleted) never need to re-read the product doc —
 * same "snapshot once, never re-read" philosophy as grantsSnapshot/priceSnapshot
 * on purchases.
 *
 * Routes:
 *   POST /checkout/stripe/subscription
 *     Body: { productId, promoCode? }   promoCode is a Stripe Promotion Code
 *       (e.g. 'RENEW20OFF', from the renewal-reminder email) — looked up by
 *       its code string and applied as a Stripe-native discount on the
 *       resulting subscription. An invalid/inactive code is silently ignored
 *       (checkout still proceeds at full price) rather than blocking payment.
 *     200 { clientSecret, purchaseId }
 *     400 { error:'MISSING_FIELDS' }              ← productId missing, or not a subscription product
 *     503 { error:'STRIPE_NOT_CONFIGURED' }
 *     409 { error:'PRODUCT_NOT_PURCHASABLE' }
 *     500 { error:'INTERNAL_ERROR' }
 */
function makeRouter({ db, firebaseAuth, stripe, opts = {} }) {
  const router                = express.Router();
  const sessionAuth           = opts.sessionAuth ?? makeSessionAuthMiddleware(db, opts);
  const requireVerifiedIdentity = opts.requireVerifiedIdentity
    ?? makeRequireVerifiedIdentityMiddleware(firebaseAuth);
  const createPendingPurchase = opts.createPendingPurchase ?? purchaseService.createPendingPurchase;

  router.post('/checkout/stripe/subscription', sessionAuth, requireVerifiedIdentity, async (req, res) => {
    const { productId, promoCode } = req.body || {};
    const uid = req.auth.uid;

    try {
      if (!productId || typeof productId !== 'string' || !productId.trim()) {
        return res.status(400).json({ error: 'MISSING_FIELDS' });
      }
      if (!stripe) {
        return res.status(503).json({ error: 'STRIPE_NOT_CONFIGURED' });
      }

      const productSnap = await db.collection('products').doc(productId).get();
      const product     = productSnap.exists ? productSnap.data() : null;
      if (!product || product.billingModel !== 'subscription') {
        return res.status(400).json({ error: 'MISSING_FIELDS' });
      }

      const { purchaseId, priceSnapshot } = await createPendingPurchase(db, {
        uid,
        productId,
        gateway:  'stripe',
        currency: 'usd',
        payerEmail: req.auth.email,
      });

      // Bundle products (one subscription covering several independent quota
      // keys, e.g. tuvi + phongthuy) snapshot `quotas` as a JSON string
      // instead of a single subscriptionKey/quotaLimit pair — Stripe metadata
      // values must be strings, and this stays small enough to fit its limit.
      const isBundle = product.quotas && typeof product.quotas === 'object';
      const subscriptionMetadata = {
        uid,
        productId,
        periodDays:  String(product.periodDays),
        purchaseId,
        flowVersion: FLOW_VERSION,
        ...(isBundle
          ? { quotas: JSON.stringify(product.quotas) }
          : { subscriptionKey: product.subscriptionKey, quotaLimit: String(product.quota?.limit ?? 0) }),
      };

      let discounts;
      if (promoCode && typeof promoCode === 'string' && promoCode.trim()) {
        try {
          const found = await stripe.promotionCodes.list({ code: promoCode.trim(), active: true, limit: 1 });
          if (found.data[0]) discounts = [{ promotion_code: found.data[0].id }];
        } catch (_) {
          // Lookup failure must not block checkout — proceed at full price.
        }
      }

      // Fixed server-config value, never the request's Origin header — see
      // checkout.js's identical comment for why (spoofable outside a real
      // browser, would otherwise allow an arbitrary post-checkout redirect).
      const origin = process.env.APP_BASE_URL || 'https://tuviai.net';
      const session = await stripe.checkout.sessions.create({
        // Stripe API 2026-04-22.dahlia renamed the embedded Checkout value
        // from `embedded` to `embedded_page`.
        ui_mode: 'embedded_page',
        mode: 'subscription',
        line_items: [{
          price_data: {
            currency:   priceSnapshot.currency,
            unit_amount: priceSnapshot.amountMinor,
            recurring:  { interval: 'month' },
            product_data: { name: product.name },
          },
          quantity: 1,
        }],
        ...(discounts ? { discounts } : {}),
        return_url: `${origin}/app?payment=success&session_id={CHECKOUT_SESSION_ID}`,
        metadata:    { purchaseId, flowVersion: FLOW_VERSION },
        subscription_data: { metadata: subscriptionMetadata },
      });

      await db.collection('purchases').doc(purchaseId).update({ providerCheckoutId: session.id });

      if (!session.client_secret) {
        console.error('[checkout/stripe/subscription] Stripe embedded session missing client_secret');
        return res.status(502).json({ error: 'STRIPE_SESSION_ERROR' });
      }
      return res.json({ clientSecret: session.client_secret, purchaseId });
    } catch (err) {
      const mapped = mapPurchaseError(err);
      if (mapped) return res.status(mapped[0]).json({ error: mapped[1] });

      console.error('[checkout/stripe/subscription]', err);
      if (!res.headersSent) res.status(500).json({ error: 'INTERNAL_ERROR' });
    }
  });

  return router;
}

module.exports = { makeRouter };

'use strict';

const express = require('express');
const crypto  = require('node:crypto');
const axios   = require('axios');
const { makeSessionAuthMiddleware } = require('../middleware/sessionAuth');
const { makeRequireVerifiedIdentityMiddleware } = require('../middleware/requireVerifiedIdentity');
const { makeOwnershipChecker } = require('../middleware/ownership');
const purchaseService = require('../services/purchaseService');

const PRODUCT_ID    = 'tuvi.questions.full';
const FLOW_VERSION  = 'entitlements_v1';

function makeAppTransId(now = new Date()) {
  return `${now.toISOString().slice(0, 10).replace(/-/g, '')}_${Date.now()}`;
}

async function defaultCreateZaloPayOrder({
  uid,
  purchaseId,
  amountMinor,
  appId,
  key1,
  now = new Date(),
}) {
  const appTransId = makeAppTransId(now);
  const embedData  = JSON.stringify({ purchaseId, flowVersion: FLOW_VERSION });
  const items      = JSON.stringify([
    {
      itemid:       PRODUCT_ID,
      itemname:     'Tuvi Questions Full',
      itemprice:    amountMinor,
      itemquantity: 1,
    },
  ]);
  const appTime = Date.now();
  const rawMac  = `${appId}|${appTransId}|${uid}|${amountMinor}|${appTime}|${embedData}|${items}`;
  const mac     = crypto.createHmac('sha256', key1).update(rawMac).digest('hex');

  const r = await axios.post(process.env.ZALOPAY_API_URL || 'https://openapi.zalopay.vn/v2/create', {
    app_id:       appId,
    app_user:     uid,
    app_time:     appTime,
    app_trans_id: appTransId,
    amount:       amountMinor,
    item:         items,
    embed_data:   embedData,
    description:  'Tuvi Questions Full',
    bank_code:    '',
    mac,
  });

  return {
    appTransId,
    orderUrl: r.data && r.data.order_url,
    raw:      r.data,
  };
}

function mapPurchaseError(err) {
  const statusMap = {
    PRODUCT_NOT_FOUND:       [500, 'INTERNAL_ERROR'],
    PRODUCT_HAS_NO_GRANTS:   [500, 'INTERNAL_ERROR'],
    PRODUCT_NOT_PURCHASABLE: [409, 'PRODUCT_NOT_PURCHASABLE'],
  };
  return err.code && statusMap[err.code];
}

function makeRouter({ db, firebaseAuth, stripe, opts = {} }) {
  const router                = express.Router();
  const sessionAuth           = opts.sessionAuth ?? makeSessionAuthMiddleware(db, opts);
  const requireVerifiedIdentity = opts.requireVerifiedIdentity
    ?? makeRequireVerifiedIdentityMiddleware(firebaseAuth);
  const checkOwnership        = makeOwnershipChecker(db);
  const createPendingPurchase = opts.createPendingPurchase ?? purchaseService.createPendingPurchase;
  const createZaloPayOrder    = opts.createZaloPayOrder ?? defaultCreateZaloPayOrder;

  router.post('/checkout/stripe/session', sessionAuth, requireVerifiedIdentity, async (req, res) => {
    const { profileId } = req.body || {};
    const uid = req.auth.uid;

    try {
      if (!profileId || typeof profileId !== 'string' || !profileId.trim()) {
        return res.status(400).json({ error: 'MISSING_FIELDS' });
      }
      if (!stripe) {
        return res.status(503).json({ error: 'STRIPE_NOT_CONFIGURED' });
      }

      const owns = await checkOwnership(uid, profileId);
      if (!owns) return res.status(404).json({ error: 'NOT_FOUND' });

      const { purchaseId, priceSnapshot } = await createPendingPurchase(db, {
        uid,
        profileId,
        productId: PRODUCT_ID,
        gateway:   'stripe',
        currency:  'usd',
        payerEmail: req.auth.email,
      });

      // Fixed server-config value, never the request's Origin header — that
      // header is trivially spoofable outside a real browser (curl/script),
      // which would otherwise let a caller redirect Stripe's success/cancel
      // to an arbitrary domain post-checkout.
      const origin  = process.env.APP_BASE_URL || 'https://tuviai.net';
      const session = await stripe.checkout.sessions.create({
        mode: 'payment',
        line_items: [{
          price_data: {
            currency:     priceSnapshot.currency,
            unit_amount:  priceSnapshot.amountMinor,
            product_data: { name: 'Tuvi Questions Full' },
          },
          quantity: 1,
        }],
        success_url: `${origin}/app?payment=success`,
        cancel_url:  `${origin}/app`,
        metadata:    { purchaseId, flowVersion: FLOW_VERSION },
      });

      await db.collection('purchases').doc(purchaseId).update({ providerCheckoutId: session.id });

      return res.json({ url: session.url, purchaseId });
    } catch (err) {
      const mapped = mapPurchaseError(err);
      if (mapped) return res.status(mapped[0]).json({ error: mapped[1] });

      console.error('[checkout/stripe/session]', err);
      if (!res.headersSent) res.status(500).json({ error: 'INTERNAL_ERROR' });
    }
  });

  router.post('/checkout/zalopay/order', sessionAuth, requireVerifiedIdentity, async (req, res) => {
    const { profileId } = req.body || {};
    const uid = req.auth.uid;

    try {
      if (!profileId || typeof profileId !== 'string' || !profileId.trim()) {
        return res.status(400).json({ error: 'MISSING_FIELDS' });
      }

      const appId = process.env.ZALOPAY_APP_ID;
      const key1  = process.env.ZALOPAY_KEY1;
      if (!appId || !key1) {
        return res.status(503).json({ error: 'ZALOPAY_NOT_CONFIGURED' });
      }

      const owns = await checkOwnership(uid, profileId);
      if (!owns) return res.status(404).json({ error: 'NOT_FOUND' });

      const { purchaseId, priceSnapshot } = await createPendingPurchase(db, {
        uid,
        profileId,
        productId: PRODUCT_ID,
        gateway:   'zalopay',
        currency:  'vnd',
        payerEmail: req.auth.email,
      });

      const order = await createZaloPayOrder({
        uid,
        purchaseId,
        amountMinor: priceSnapshot.amountMinor,
        appId,
        key1,
      });

      await db.collection('purchases').doc(purchaseId).update({ providerCheckoutId: order.appTransId });

      return res.json({ orderUrl: order.orderUrl, purchaseId });
    } catch (err) {
      const mapped = mapPurchaseError(err);
      if (mapped) return res.status(mapped[0]).json({ error: mapped[1] });

      console.error('[checkout/zalopay/order]', err);
      if (!res.headersSent) res.status(500).json({ error: 'INTERNAL_ERROR' });
    }
  });

  return router;
}

module.exports = { makeRouter, defaultCreateZaloPayOrder, FLOW_VERSION };

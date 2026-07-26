'use strict';

const express = require('express');
const { makeSessionAuthMiddleware } = require('../middleware/sessionAuth');
const { makeOwnershipChecker } = require('../middleware/ownership');
const { redeemPromo }          = require('../services/promoService');

/**
 * Factory — injects db and firebaseAuth for testability.
 *
 * Routes:
 *   POST /api/checkout/promo
 *     Body: { code, profileId }
 *     200 { status:'redeemed', purchaseId, alreadyRedeemed:false|true }
 *     400 { error:'MISSING_FIELDS' }
 *     401 { error:'MISSING_TOKEN'|'INVALID_TOKEN' }
 *     404 { error:'NOT_FOUND' }                      ← profile not owned (hides existence)
 *     404 { error:'PROMO_NOT_FOUND' }
 *     409 { error:'PROMO_DISABLED'|'PROMO_EXHAUSTED'|'PROMO_USER_LIMIT_EXCEEDED' }
 *     410 { error:'PROMO_EXPIRED'|'PROMO_NOT_YET_VALID' }
 *     500 { error:'INTERNAL_ERROR' }
 */
function makeRouter({ db, firebaseAuth, opts = {} }) {
  const router         = express.Router();
  const sessionAuth     = opts.sessionAuth ?? makeSessionAuthMiddleware(db, opts);
  const checkOwnership = makeOwnershipChecker(db);

  router.post('/checkout/promo', sessionAuth, async (req, res) => {
    const { code, profileId } = req.body || {};
    const uid = req.auth.uid;

    try {
      // Input validation
      if (!code || typeof code !== 'string' || !code.trim()) {
        return res.status(400).json({ error: 'MISSING_FIELDS' });
      }
      if (!profileId || typeof profileId !== 'string' || !profileId.trim()) {
        return res.status(400).json({ error: 'MISSING_FIELDS' });
      }

      // Ownership → 404 to avoid leaking whether profile belongs to another user
      const owns = await checkOwnership(uid, profileId);
      if (!owns) return res.status(404).json({ error: 'NOT_FOUND' });

      const result = await redeemPromo(db, { rawCode: code, uid, profileId });

      return res.json({
        status:          'redeemed',
        purchaseId:      result.purchaseId,
        alreadyRedeemed: result.idempotent,
      });

    } catch (err) {
      const statusMap = {
        PROMO_NOT_FOUND:           [404, 'PROMO_NOT_FOUND'],
        PROMO_DISABLED:            [409, 'PROMO_DISABLED'],
        PROMO_EXHAUSTED:           [409, 'PROMO_EXHAUSTED'],
        PROMO_USER_LIMIT_EXCEEDED: [409, 'PROMO_USER_LIMIT_EXCEEDED'],
        PROMO_EXPIRED:             [410, 'PROMO_EXPIRED'],
        PROMO_NOT_YET_VALID:       [410, 'PROMO_NOT_YET_VALID'],
        PRODUCT_NOT_FOUND:         [500, 'INTERNAL_ERROR'],
        PRODUCT_HAS_NO_GRANTS:     [500, 'INTERNAL_ERROR'],
      };
      const mapped = err.code && statusMap[err.code];
      if (mapped) return res.status(mapped[0]).json({ error: mapped[1] });

      console.error('[checkout/promo]', err);
      if (!res.headersSent) res.status(500).json({ error: 'INTERNAL_ERROR' });
    }
  });

  return router;
}

module.exports = { makeRouter };

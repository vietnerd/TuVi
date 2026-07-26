'use strict';

const express = require('express');
const { makeSessionAuthMiddleware } = require('../middleware/sessionAuth');
const { makeRequireVerifiedIdentityMiddleware } = require('../middleware/requireVerifiedIdentity');
const { makeOwnershipChecker } = require('../middleware/ownership');
const { redeemPromo }          = require('../services/promoService');

/**
 * Factory — injects db and firebaseAuth for testability.
 *
 * Routes:
 *   POST /api/checkout/promo
 *     Body: { code, profileId? }
 *       profileId is required only when the promo's product has a
 *       profile-scoped grant (e.g. tuvi.questions.full). Products with only
 *       account-scoped grants (e.g. phongthuy.nha.full / phongthuy.dat.full)
 *       don't need it — omit it entirely for those.
 *     200 { status:'redeemed', purchaseId, alreadyRedeemed:false|true }
 *     400 { error:'MISSING_FIELDS' }                  ← code missing, or profileId missing when required
 *     401 { error:'MISSING_TOKEN'|'INVALID_TOKEN' }
 *     404 { error:'NOT_FOUND' }                      ← profile not owned (hides existence)
 *     404 { error:'PROMO_NOT_FOUND' }
 *     409 { error:'PROMO_DISABLED'|'PROMO_EXHAUSTED'|'PROMO_USER_LIMIT_EXCEEDED' }
 *     410 { error:'PROMO_EXPIRED'|'PROMO_NOT_YET_VALID' }
 *     500 { error:'INTERNAL_ERROR' }
 */
// Receipt lookup. The route itself now requires a verified identity so every
// $0 purchase remains recoverable on another browser/device and has a receipt
// destination; this helper snapshots that verified address on the purchase.
async function getVerifiedEmailIfAny(firebaseAuth, uid) {
  try {
    const user = await firebaseAuth.getUser(uid);
    return (user.email && user.emailVerified) ? user.email : null;
  } catch (_) {
    return null;
  }
}

function makeRouter({ db, firebaseAuth, opts = {} }) {
  const router         = express.Router();
  const sessionAuth     = opts.sessionAuth ?? makeSessionAuthMiddleware(db, opts);
  const requireVerifiedIdentity = opts.requireVerifiedIdentity
    ?? makeRequireVerifiedIdentityMiddleware(firebaseAuth);
  const checkOwnership = makeOwnershipChecker(db);
  const getPayerEmail  = opts.getVerifiedEmailIfAny ?? ((uid) => getVerifiedEmailIfAny(firebaseAuth, uid));

  router.post('/checkout/promo', sessionAuth, requireVerifiedIdentity, async (req, res) => {
    const { code, profileId } = req.body || {};
    const uid = req.auth.uid;
    const hasProfileId = typeof profileId === 'string' && profileId.trim().length > 0;

    try {
      // Input validation — profileId presence is validated later by
      // redeemPromo, which knows whether the product actually needs one.
      if (!code || typeof code !== 'string' || !code.trim()) {
        return res.status(400).json({ error: 'MISSING_FIELDS' });
      }

      // Ownership → 404 to avoid leaking whether profile belongs to another
      // user. Only checked when a profileId was actually given — account-
      // scoped products have no profile to own.
      if (hasProfileId) {
        const owns = await checkOwnership(uid, profileId);
        if (!owns) return res.status(404).json({ error: 'NOT_FOUND' });
      }

      const payerEmail = await getPayerEmail(uid);
      const result = await redeemPromo(db, {
        rawCode: code,
        uid,
        profileId: hasProfileId ? profileId : undefined,
        payerEmail,
        sendEmail: opts.sendEmail,
      });

      return res.json({
        status:          'redeemed',
        purchaseId:      result.purchaseId,
        alreadyRedeemed: result.idempotent,
      });

    } catch (err) {
      const statusMap = {
        PROFILE_ID_REQUIRED:       [400, 'MISSING_FIELDS'],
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

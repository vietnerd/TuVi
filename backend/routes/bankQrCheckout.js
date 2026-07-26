'use strict';

const express = require('express');
const { makeSessionAuthMiddleware } = require('../middleware/sessionAuth');
const { makeOwnershipChecker } = require('../middleware/ownership');
const { makeRequireVerifiedIdentityMiddleware } = require('../middleware/requireVerifiedIdentity');
const purchaseService = require('../services/purchaseService');

const PRODUCT_ID = 'tuvi.questions.full';

function makeBankRefCode(purchaseId) {
  return 'DH' + String(purchaseId).replace(/-/g, '').slice(0, 12).toUpperCase();
}

function mapPurchaseError(err) {
  const statusMap = {
    PRODUCT_NOT_FOUND:       [500, 'INTERNAL_ERROR'],
    PRODUCT_HAS_NO_GRANTS:   [500, 'INTERNAL_ERROR'],
    PROFILE_ID_REQUIRED:     [400, 'MISSING_FIELDS'],
    PRODUCT_NOT_PURCHASABLE: [409, 'PRODUCT_NOT_PURCHASABLE'],
  };
  return err.code && statusMap[err.code];
}

function buildQrImageUrl({ accountNumber, bankCode, amountMinor, bankRefCode }) {
  const params = new URLSearchParams({
    acc:    accountNumber,
    bank:   bankCode,
    amount: String(amountMinor),
    des:    bankRefCode,
  });
  return `https://qr.sepay.vn/img?${params.toString()}`;
}

function makeRouter({ db, firebaseAuth, opts = {} }) {
  const router                 = express.Router();
  const sessionAuth            = opts.sessionAuth ?? makeSessionAuthMiddleware(db, opts);
  const requireVerifiedIdentity = opts.requireVerifiedIdentity ?? makeRequireVerifiedIdentityMiddleware(firebaseAuth);
  const checkOwnership         = makeOwnershipChecker(db);
  const createPendingPurchase  = opts.createPendingPurchase ?? purchaseService.createPendingPurchase;

  router.post('/checkout/bank-qr/order', sessionAuth, requireVerifiedIdentity, async (req, res) => {
    const { profileId, productId } = req.body || {};
    const uid = req.auth.uid;
    const hasProfileId = typeof profileId === 'string' && profileId.trim().length > 0;

    try {
      const accountNumber = process.env.SEPAY_ACCOUNT_NUMBER;
      const bankCode      = process.env.SEPAY_BANK_CODE;
      const accountName   = process.env.SEPAY_ACCOUNT_NAME;
      if (!accountNumber || !bankCode) {
        return res.status(503).json({ error: 'BANK_QR_NOT_CONFIGURED' });
      }

      // Ownership only checked when profileId is actually given — subscription
      // products (tuvi.monthly, phongthuy.monthly) are account-scoped and have
      // no profile to own. createPendingPurchase itself rejects with
      // PROFILE_ID_REQUIRED if the resolved product turns out to need one.
      if (hasProfileId) {
        const owns = await checkOwnership(uid, profileId);
        if (!owns) return res.status(404).json({ error: 'NOT_FOUND' });
      }

      const { purchaseId, priceSnapshot } = await createPendingPurchase(db, {
        uid,
        profileId: hasProfileId ? profileId : undefined,
        productId: productId || PRODUCT_ID,
        gateway:   'bank_qr',
        currency:  'vnd',
        payerEmail: req.auth.email,
      });

      const bankRefCode = makeBankRefCode(purchaseId);
      await db.collection('purchases').doc(purchaseId).update({ bankRefCode });
      await db.collection('purchases_by_bank_ref').doc(bankRefCode).set({ purchaseId });

      const qrImageUrl = buildQrImageUrl({
        accountNumber,
        bankCode,
        amountMinor: priceSnapshot.amountMinor,
        bankRefCode,
      });

      return res.json({
        qrImageUrl,
        bankRefCode,
        purchaseId,
        bank: {
          accountNumber,
          bankCode,
          accountName,
        },
      });
    } catch (err) {
      const mapped = mapPurchaseError(err);
      if (mapped) return res.status(mapped[0]).json({ error: mapped[1] });

      console.error('[checkout/bank-qr/order]', err);
      if (!res.headersSent) res.status(500).json({ error: 'INTERNAL_ERROR' });
    }
  });

  return router;
}

module.exports = { makeRouter, makeBankRefCode, buildQrImageUrl };

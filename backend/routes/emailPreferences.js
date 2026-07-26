'use strict';

const express = require('express');
const {
  verifyUnsubscribeToken,
  suppressMarketingEmail,
} = require('../services/emailPreferences');

function makeRouter({ db, opts = {} }) {
  const router = express.Router();
  const verifyToken = opts.verifyUnsubscribeToken ?? verifyUnsubscribeToken;
  const suppress = opts.suppressMarketingEmail ?? suppressMarketingEmail;

  // Supports both the confirmation page and RFC 8058-style one-click POSTs.
  // Only the signed token is accepted; callers never submit a bare email
  // address, so one user cannot suppress another address by guessing it.
  router.post('/email/unsubscribe', async (req, res) => {
    let verified;
    try {
      verified = verifyToken(req.query.token || req.body?.token);
    } catch (err) {
      console.error('[email/unsubscribe] token configuration error:', err.message);
      return res.status(503).json({ error: 'UNSUBSCRIBE_NOT_CONFIGURED' });
    }
    if (!verified) return res.status(400).json({ error: 'INVALID_UNSUBSCRIBE_TOKEN' });

    try {
      await suppress(db, verified.email, { source: 'unsubscribe_link' });
      return res.status(200).json({ unsubscribed: true });
    } catch (err) {
      console.error('[email/unsubscribe]', err.message);
      return res.status(500).json({ error: 'INTERNAL_ERROR' });
    }
  });

  return router;
}

module.exports = { makeRouter };

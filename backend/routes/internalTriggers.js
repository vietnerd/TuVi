'use strict';

const express = require('express');
const crypto  = require('node:crypto');
const { sendRenewalReminders } = require('../services/renewalReminderService');
const { renderRenewalReminderEmail } = require('../../emails/renewalReminder');
const emailService = require('../services/emailService');

/**
 * Constant-time secret comparison — avoids leaking how many leading
 * characters matched via response-time differences. Returns false (not a
 * throw) on any length mismatch, since timingSafeEqual itself requires
 * equal-length buffers.
 */
function secretsMatch(provided, expected) {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Factory — injects db, firebaseAuth (to resolve uid → email) for testability.
 *
 * Intended trigger: a Cloud Scheduler HTTP job hitting this endpoint once a
 * day with the shared secret, not a user-facing route. Not mounted behind
 * sessionAuth — the secret header IS the auth.
 *
 * Routes:
 *   POST /internal/send-renewal-reminders
 *     Headers: X-Internal-Secret: <CRON_SECRET>
 *     Body: { daysAhead? }  (optional override, default 5)
 *     200 { sent, skipped, failed }
 *     401 { error:'UNAUTHORIZED' }               — missing/wrong secret, or CRON_SECRET unset
 *     503 { error:'EMAIL_NOT_CONFIGURED' }
 */
function makeRouter({ db, firebaseAuth, opts = {} }) {
  const router = express.Router();
  const sendEmail = opts.sendEmail ?? emailService.sendEmail;
  const isEmailConfigured = opts.isEmailConfigured ?? emailService.isConfigured;
  const getPayerEmail = opts.getPayerEmail ?? (async (uid) => {
    const user = await firebaseAuth.getUser(uid);
    return user.email || null;
  });

  router.post('/internal/send-renewal-reminders', async (req, res) => {
    const secret = process.env.CRON_SECRET;
    if (!secret || !secretsMatch(req.get('X-Internal-Secret'), secret)) {
      return res.status(401).json({ error: 'UNAUTHORIZED' });
    }
    if (!isEmailConfigured()) {
      return res.status(503).json({ error: 'EMAIL_NOT_CONFIGURED' });
    }

    try {
      const daysAhead = Number(req.body?.daysAhead) || 5;
      const result = await sendRenewalReminders(db, {
        daysAhead,
        ...(opts.findCandidates ? { findCandidates: opts.findCandidates } : {}),
        getPayerEmail,
        sendEmail,
        renderEmail: renderRenewalReminderEmail,
        promoCode: 'RENEW20OFF',
        renewLinkBase: 'https://tuviai.net/app',
      });
      return res.json(result);
    } catch (err) {
      console.error('[internal/send-renewal-reminders]', err);
      return res.status(500).json({ error: 'INTERNAL_ERROR' });
    }
  });

  return router;
}

module.exports = { makeRouter, secretsMatch };

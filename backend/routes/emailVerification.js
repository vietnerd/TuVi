'use strict';

const express = require('express');
const { makeSessionAuthMiddleware } = require('../middleware/sessionAuth');
const emailService = require('../services/emailService');
const { renderVerificationEmail } = require('../../emails/verification');

// Server-sent verification email: same Firebase verification mechanism the
// client SDK's sendEmailVerification() uses (the link flips user.emailVerified,
// which requireVerifiedIdentity gates on), but the email itself goes out
// through SendGrid with our own template instead of Firebase's unbrandable
// default sender. The client intentionally does not fall back to the Firebase
// SDK sender: configuration failures stay visible instead of silently sending
// an unbranded Firebase template.

const DEFAULT_COOLDOWN_MS = 60 * 1000;

// Firebase Admin generates a link to Firebase's hosted action page. That page
// asks the user to confirm, then leaves them there until they find the original
// app tab and click "I verified". Keep Firebase's one-time oobCode, but send it
// to our own handler so one click verifies the address and returns to the app.
function buildAppVerificationLink(rawLink, appBaseUrl) {
  const firebaseLink = new URL(rawLink);
  const oobCode = firebaseLink.searchParams.get('oobCode');
  if (!oobCode) throw new Error('VERIFICATION_LINK_MISSING_OOB_CODE');

  const handler = new URL('/verify-email/', appBaseUrl || 'https://tuviai.net');
  handler.searchParams.set('mode', 'verifyEmail');
  handler.searchParams.set('oobCode', oobCode);
  handler.searchParams.set('lang', 'vi');
  return handler.toString();
}

// Firestore Timestamp vs JS Date trap (see CLAUDE.md): normalize before
// comparing. Real Firestore returns a Timestamp here; test doubles return the
// Date that was written.
function toMillis(value) {
  if (!value) return 0;
  if (typeof value.toMillis === 'function') return value.toMillis();
  return new Date(value).getTime();
}

function makeRouter({ db, firebaseAuth, opts = {} }) {
  const router      = express.Router();
  const sessionAuth = opts.sessionAuth ?? makeSessionAuthMiddleware(db, opts);
  const sendEmail   = opts.sendEmail   ?? emailService.sendEmail;
  const render      = opts.renderVerificationEmail ?? renderVerificationEmail;
  const getNow      = opts.getNow      ?? (() => new Date());
  const cooldownMs  = opts.cooldownMs  ?? DEFAULT_COOLDOWN_MS;

  router.post('/auth/send-verification', sessionAuth, async (req, res) => {
    const uid = req.auth.uid;

    try {
      let user;
      try {
        user = await firebaseAuth.getUser(uid);
      } catch (err) {
        if (err.code === 'auth/user-not-found') {
          return res.status(401).json({ error: 'INVALID_SESSION' });
        }
        throw err;
      }

      // Client links the email/password credential first, then asks for the
      // verification email — an account with no email yet has skipped a step.
      if (!user.email) {
        return res.status(409).json({ error: 'NO_EMAIL' });
      }
      if (user.emailVerified) {
        return res.status(200).json({ sent: false, alreadyVerified: true });
      }

      // Best-effort per-uid cooldown (read-check-write, not a transaction: a
      // race just sends one duplicate email — this guards against resend
      // hammering, not adversarial concurrency). Written only after a
      // successful send so a SendGrid failure never locks the user out of an
      // immediate retry.
      const now      = getNow();
      const stateRef = db.collection('users').doc(uid).collection('email_verification').doc('state');
      const state    = await stateRef.get();
      if (state.exists) {
        const elapsedMs = now.getTime() - toMillis(state.data().lastSentAt);
        if (elapsedMs < cooldownMs) {
          return res.status(429).json({
            error: 'COOLDOWN',
            retryAfterSeconds: Math.ceil((cooldownMs - elapsedMs) / 1000),
          });
        }
      }

      // Generate Firebase's one-time action code, then route it through Tử Vi
      // AI's handler. The handler calls applyActionCode and returns the user to
      // /app; no second confirmation button is needed.
      const continueUrl = process.env.EMAIL_VERIFICATION_CONTINUE_URL;
      const rawLink = await firebaseAuth.generateEmailVerificationLink(
        user.email,
        continueUrl ? { url: continueUrl } : undefined,
      );
      const verifyLink = buildAppVerificationLink(
        rawLink,
        opts.verificationAppBaseUrl || process.env.APP_BASE_URL || 'https://tuviai.net',
      );

      const result = await sendEmail({ to: user.email, ...render({ verifyLink }) });
      if (!result.sent) {
        // NOT_CONFIGURED or SEND_FAILED — tell the client that delivery failed.
        // The link itself must never appear
        // in a response or log: it is a live credential for flipping
        // emailVerified on this account.
        return res.status(502).json({ error: 'EMAIL_SEND_FAILED' });
      }

      await stateRef.set({ lastSentAt: now, email: user.email });
      return res.status(200).json({ sent: true });
    } catch (err) {
      console.error('[auth/send-verification]', err.code || err.message);
      if (!res.headersSent) res.status(500).json({ error: 'INTERNAL_ERROR' });
    }
  });

  return router;
}

module.exports = { makeRouter, buildAppVerificationLink };

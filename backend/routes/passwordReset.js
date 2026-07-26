'use strict';

const express = require('express');
const emailService = require('../services/emailService');
const { renderPasswordResetEmail } = require('../../emails/passwordReset');

function makeRouter({ firebaseAuth, opts = {} }) {
  const router = express.Router();
  const sendEmail = opts.sendEmail ?? emailService.sendEmail;
  const render = opts.renderPasswordResetEmail ?? renderPasswordResetEmail;

  router.post('/auth/send-password-reset', async (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!email || !email.includes('@') || email.length > 320) {
      return res.status(400).json({ error: 'INVALID_EMAIL' });
    }

    try {
      const continueUrl = process.env.PASSWORD_RESET_CONTINUE_URL
        || `${String(process.env.APP_BASE_URL || 'https://tuviai.net').replace(/\/$/, '')}/app/`;
      const rawLink = await firebaseAuth.generatePasswordResetLink(email, { url: continueUrl });
      const linkUrl = new URL(rawLink);
      linkUrl.searchParams.set('lang', 'vi');

      const result = await sendEmail({ to: email, ...render({ resetLink: linkUrl.toString() }) });
      if (!result.sent) return res.status(502).json({ error: 'EMAIL_SEND_FAILED' });
      return res.status(200).json({ sent: true });
    } catch (err) {
      // Do not disclose whether an address has a Firebase account.
      if (err.code === 'auth/user-not-found' || err.code === 'auth/invalid-email') {
        return res.status(200).json({ sent: true });
      }
      console.error('[auth/send-password-reset]', err.code || err.message);
      return res.status(500).json({ error: 'INTERNAL_ERROR' });
    }
  });

  return router;
}

module.exports = { makeRouter };

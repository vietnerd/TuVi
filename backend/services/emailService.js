'use strict';

const axios = require('axios');

const SENDGRID_URL = 'https://api.sendgrid.com/v3/mail/send';

function isConfigured() {
  return Boolean(process.env.SENDGRID_API_KEY && process.env.SENDGRID_FROM_EMAIL);
}

// Non-critical side effect (a receipt email failing to send must never fail
// the purchase/webhook flow it's attached to) — callers should not need to
// try/catch this; it resolves { sent: false, reason } instead of throwing,
// same not-configured-stub shape used by ttsService/visionService for other
// optional external APIs.
async function sendEmail({ to, subject, html, text, headers }) {
  if (!isConfigured()) {
    console.warn('[emailService] SENDGRID_API_KEY/SENDGRID_FROM_EMAIL not set — skipping send to', to);
    return { sent: false, reason: 'NOT_CONFIGURED' };
  }
  if (!to || typeof to !== 'string') {
    console.error('[emailService] missing "to" address — skipping send');
    return { sent: false, reason: 'MISSING_TO' };
  }

  try {
    await axios.post(SENDGRID_URL, {
      personalizations: [{
        to: [{ email: to }],
        ...(headers && Object.keys(headers).length ? { headers } : {}),
      }],
      from: {
        email: process.env.SENDGRID_FROM_EMAIL,
        name:  process.env.SENDGRID_FROM_NAME || 'Tử Vi AI',
      },
      subject,
      content: [
        { type: 'text/plain', value: text },
        { type: 'text/html',  value: html },
      ],
    }, {
      headers: {
        Authorization: `Bearer ${process.env.SENDGRID_API_KEY}`,
        'Content-Type': 'application/json',
      },
      timeout: 15000,
    });
    return { sent: true };
  } catch (err) {
    console.error('[emailService] send failed:', err.response?.data || err.message);
    return { sent: false, reason: 'SEND_FAILED' };
  }
}

module.exports = { sendEmail, isConfigured };

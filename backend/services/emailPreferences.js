'use strict';

const crypto = require('node:crypto');

const TOKEN_VERSION = 'v1';
const KEY_CONTEXT = 'tuviai-email-unsubscribe-v1';

function normalizeEmail(email) {
  if (typeof email !== 'string') return '';
  return email.trim().toLowerCase();
}

function emailHash(email) {
  const normalized = normalizeEmail(email);
  if (!normalized) throw new Error('INVALID_EMAIL');
  return crypto.createHash('sha256').update(normalized, 'utf8').digest('hex');
}

function resolveSigningKey(opts = {}) {
  const rootSecret = opts.secret
    ?? process.env.EMAIL_UNSUBSCRIBE_SECRET
    ?? process.env.SESSION_HASH_KEY;
  if (!rootSecret) throw new Error('MISSING_EMAIL_UNSUBSCRIBE_SECRET');

  // Derive a purpose-specific key when SESSION_HASH_KEY is used as the
  // backwards-compatible fallback. The preferred production configuration is
  // a dedicated EMAIL_UNSUBSCRIBE_SECRET so session-key rotation does not
  // invalidate unsubscribe links that are still present in old emails.
  return crypto.createHmac('sha256', rootSecret).update(KEY_CONTEXT, 'utf8').digest();
}

function createUnsubscribeToken(email, opts = {}) {
  const normalized = normalizeEmail(email);
  if (!normalized || !normalized.includes('@')) throw new Error('INVALID_EMAIL');
  const payload = Buffer.from(JSON.stringify({ v: TOKEN_VERSION, e: normalized }), 'utf8').toString('base64url');
  const signature = crypto.createHmac('sha256', resolveSigningKey(opts)).update(payload, 'utf8').digest('base64url');
  return `${payload}.${signature}`;
}

function verifyUnsubscribeToken(token, opts = {}) {
  if (typeof token !== 'string') return null;
  const [payload, signature, extra] = token.split('.');
  if (!payload || !signature || extra !== undefined) return null;

  const expected = crypto.createHmac('sha256', resolveSigningKey(opts)).update(payload, 'utf8').digest();
  let provided;
  try { provided = Buffer.from(signature, 'base64url'); } catch (_) { return null; }
  if (provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    const email = normalizeEmail(parsed.e);
    if (parsed.v !== TOKEN_VERSION || !email || !email.includes('@')) return null;
    return { email };
  } catch (_) {
    return null;
  }
}

function suppressionRef(db, email) {
  return db.collection('email_suppressions').doc(emailHash(email));
}

async function suppressMarketingEmail(db, email, opts = {}) {
  const now = opts.now ?? new Date();
  await suppressionRef(db, email).set({
    emailHash: emailHash(email),
    marketing: true,
    source: opts.source ?? 'unsubscribe_link',
    updatedAt: now,
  }, { merge: true });
}

async function isMarketingSuppressed(db, email) {
  const doc = await suppressionRef(db, email).get();
  return doc.exists && doc.data().marketing === true;
}

function buildUnsubscribeUrls(email, opts = {}) {
  const baseUrl = String(opts.baseUrl ?? process.env.APP_BASE_URL ?? 'https://tuviai.net').replace(/\/$/, '');
  const token = createUnsubscribeToken(email, opts);
  return {
    pageUrl: `${baseUrl}/unsubscribe/?token=${encodeURIComponent(token)}`,
    oneClickUrl: `${baseUrl}/api/email/unsubscribe?token=${encodeURIComponent(token)}`,
  };
}

module.exports = {
  normalizeEmail,
  emailHash,
  createUnsubscribeToken,
  verifyUnsubscribeToken,
  suppressMarketingEmail,
  isMarketingSuppressed,
  buildUnsubscribeUrls,
};

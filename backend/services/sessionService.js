'use strict';

const crypto = require('node:crypto');

// ── Constants ─────────────────────────────────────────────────────────────────

const DEBOUNCE_MS = 5 * 60 * 1000;

const VALID_REVOKE_REASONS = new Set(['logout', 'rotation', 'link_event', 'admin', 'security']);

// ── Errors ────────────────────────────────────────────────────────────────────

function sessionError(code) {
  return Object.assign(new Error(code), { code });
}

// Firestore Admin SDK returns stored Dates as Timestamp instances on read, not
// plain Date objects. Comparing a Timestamp directly against a Date with
// <=/>= coerces both to primitives independently and silently produces wrong
// results (e.g. a session created 1 hour in the future reads as already
// expired) — always go through toMs() before comparing.
function toMs(val) {
  if (val == null) return null;
  if (typeof val.toMillis === 'function') return val.toMillis();
  if (val instanceof Date) return val.getTime();
  return Number(val);
}

// ── Session lifetime resolution ───────────────────────────────────────────────

function resolveLifetime(opts) {
  if (opts.sessionLifetimeMs !== undefined) {
    const v = opts.sessionLifetimeMs;
    if (!Number.isFinite(v) || !Number.isInteger(v) || v <= 0) {
      throw sessionError('INVALID_SESSION_LIFETIME');
    }
    return v;
  }
  if (process.env.SESSION_LIFETIME_MS !== undefined) {
    const v = parseInt(process.env.SESSION_LIFETIME_MS, 10);
    if (!Number.isFinite(v) || !Number.isInteger(v) || v <= 0) {
      throw sessionError('INVALID_SESSION_LIFETIME');
    }
    return v;
  }
  return 30 * 24 * 60 * 60 * 1000;
}

// ── Key validation helper ─────────────────────────────────────────────────────

function validateBothKeys(opts) {
  const sKey = opts.sessionHashKey ?? process.env.SESSION_HASH_KEY;
  const aKey = opts.auditHmacKey ?? process.env.AUDIT_HMAC_KEY;
  if (!sKey) throw sessionError('MISSING_SESSION_HASH_KEY');
  if (!aKey) throw sessionError('MISSING_AUDIT_HMAC_KEY');
  if (sKey === aKey) throw sessionError('KEY_REUSE');
}

// ── Pure helpers ──────────────────────────────────────────────────────────────

function makeRawToken(opts = {}) {
  const generateBytes = opts.generateBytes ?? (() => crypto.randomBytes(32));
  return generateBytes().toString('base64url');
}

function makeSessionId(rawToken, opts = {}) {
  if (typeof rawToken !== 'string' || rawToken === '') throw sessionError('INVALID_RAW_TOKEN');
  const key = opts.sessionHashKey ?? process.env.SESSION_HASH_KEY;
  if (!key) throw sessionError('MISSING_SESSION_HASH_KEY');
  return crypto.createHmac('sha256', key).update(rawToken, 'utf8').digest('hex');
}

function hashIp(ip, opts = {}) {
  if (!ip) return null;
  const key = opts.auditHmacKey ?? process.env.AUDIT_HMAC_KEY;
  if (!key) throw sessionError('MISSING_AUDIT_HMAC_KEY');
  return crypto.createHmac('sha256', key).update(ip, 'utf8').digest('hex');
}

// ── createSession ─────────────────────────────────────────────────────────────

async function createSession(db, claims, opts = {}) {
  validateBothKeys(opts);
  const sessionLifetimeMs = resolveLifetime(opts);

  const generateRawToken = opts.generateRawToken ?? makeRawToken;
  const rawToken  = generateRawToken();
  const sessionId = makeSessionId(rawToken, opts);
  const { firebase_uid, app_user_id, ip, userAgent, now } = claims;
  const expiresAt = new Date(now.getTime() + sessionLifetimeMs);

  await db.collection('sessions').doc(sessionId).set({
    session_id:     sessionId,
    app_user_id,
    firebase_uid,
    created_at:     now,
    expires_at:     expiresAt,
    last_active_at: now,
    rotated_from:   null,
    rotated_to:     null,
    revoked:        false,
    revoked_at:     null,
    revoke_reason:  null,
    ip_hmac:        ip ? hashIp(ip, opts) : null,
    user_agent:     userAgent ?? null,
  });

  return { rawToken, sessionId };
}

// ── getSession ────────────────────────────────────────────────────────────────

async function getSession(db, rawCookie, now, opts = {}) {
  if (typeof rawCookie !== 'string' || rawCookie === '') throw sessionError('INVALID_RAW_TOKEN');
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) throw sessionError('INVALID_NOW');
  const key = opts.sessionHashKey ?? process.env.SESSION_HASH_KEY;
  if (!key) throw sessionError('MISSING_SESSION_HASH_KEY');

  const sessionId = makeSessionId(rawCookie, opts);
  const doc = await db.collection('sessions').doc(sessionId).get();

  if (!doc.exists) throw sessionError('INVALID_SESSION');
  const data = doc.data();
  if (data.revoked) throw sessionError('SESSION_REVOKED');
  if (toMs(data.expires_at) <= now.getTime()) throw sessionError('SESSION_EXPIRED');

  return data;
}

// ── revokeSession ─────────────────────────────────────────────────────────────

async function revokeSession(db, rawCookie, opts = {}) {
  if (typeof rawCookie !== 'string' || rawCookie === '') throw sessionError('INVALID_RAW_TOKEN');
  if (!VALID_REVOKE_REASONS.has(opts.reason)) throw sessionError('INVALID_REVOKE_REASON');
  if (!(opts.now instanceof Date) || Number.isNaN(opts.now.getTime())) throw sessionError('INVALID_NOW');
  const key = opts.sessionHashKey ?? process.env.SESSION_HASH_KEY;
  if (!key) throw sessionError('MISSING_SESSION_HASH_KEY');

  const sessionId = makeSessionId(rawCookie, opts);
  try {
    await db.collection('sessions').doc(sessionId).update({
      revoked:       true,
      revoked_at:    opts.now,
      revoke_reason: opts.reason,
    });
  } catch (err) {
    // NOT_FOUND: doc absent = already unreachable = idempotent success
    if (err.code !== 'not-found' && err.code !== 5) throw err;
  }
}

// ── rotateSession ─────────────────────────────────────────────────────────────

async function rotateSession(db, rawCookie, claims, opts = {}) {
  if (typeof rawCookie !== 'string' || rawCookie === '') throw sessionError('INVALID_RAW_TOKEN');
  validateBothKeys(opts);
  const sessionLifetimeMs = resolveLifetime(opts);

  const generateRawToken = opts.generateRawToken ?? makeRawToken;
  const newRawToken  = generateRawToken();           // generated ONCE — before runTransaction
  const newSessionId = makeSessionId(newRawToken, opts);  // derived ONCE — before runTransaction
  const oldSessionId = makeSessionId(rawCookie, opts);
  const oldRef       = db.collection('sessions').doc(oldSessionId);
  const { ip, userAgent, now } = claims;

  return db.runTransaction(async (tx) => {
    const oldDoc = await tx.get(oldRef);

    // Pre-write guards — no writes scheduled yet; safe to throw:
    if (!oldDoc.exists) throw sessionError('INVALID_SESSION');
    if (oldDoc.data().revoked) throw sessionError('SESSION_REVOKED');
    if (toMs(oldDoc.data().expires_at) <= now.getTime()) throw sessionError('SESSION_EXPIRED');

    const expiresAt = new Date(now.getTime() + sessionLifetimeMs);
    const newRef    = db.collection('sessions').doc(newSessionId);

    tx.update(oldRef, {
      revoked:       true,
      revoked_at:    now,
      revoke_reason: 'rotation',
      rotated_to:    newSessionId,
    });

    tx.set(newRef, {
      session_id:     newSessionId,
      app_user_id:    oldDoc.data().app_user_id,
      firebase_uid:   oldDoc.data().firebase_uid,
      created_at:     now,
      expires_at:     expiresAt,
      last_active_at: now,
      rotated_from:   oldSessionId,
      rotated_to:     null,
      revoked:        false,
      revoked_at:     null,
      revoke_reason:  null,
      ip_hmac:        ip ? hashIp(ip, opts) : null,
      user_agent:     userAgent ?? null,
    });

    return { rawToken: newRawToken, sessionId: newSessionId };
  });
}

// ── touchSession ──────────────────────────────────────────────────────────────

/**
 * Non-security, best-effort audit update.
 *
 * Design commitments (enforced by caller contract, not by this function):
 *   - Must only be called AFTER getSession has already validated the session.
 *   - Does NOT re-check revoked or expires_at status. That is getSession's job.
 *   - A failed or skipped touchSession must not fail the calling request.
 *     Callers wrap in try/catch and proceed regardless.
 *   - The boolean return value is informational only. No authorization
 *     decision may depend on it.
 */
async function touchSession(db, rawCookie, now, opts = {}) {
  if (typeof rawCookie !== 'string' || rawCookie === '') throw sessionError('INVALID_RAW_TOKEN');
  const key = opts.sessionHashKey ?? process.env.SESSION_HASH_KEY;
  if (!key) throw sessionError('MISSING_SESSION_HASH_KEY');

  const sessionId = makeSessionId(rawCookie, opts);
  const doc = await db.collection('sessions').doc(sessionId).get();

  if (!doc.exists) return false;

  const data = doc.data();
  const staleness = now.getTime() - toMs(data.last_active_at);
  if (staleness <= (opts.debounceMs ?? DEBOUNCE_MS)) return false;

  await db.collection('sessions').doc(sessionId).update({ last_active_at: now });
  return true;
}

// ── revokeAllSessions ─────────────────────────────────────────────────────────

/**
 * Race semantics: sessions created after the query snapshot is taken are not
 * included. Callers may retry — the where('revoked','==',false) filter
 * excludes already-revoked sessions from the next snapshot.
 *
 * Partial-batch failure: if batch.commit() succeeds for batch N but fails for
 * batch N+1, sessions in batch N are permanently revoked and N+1 are not.
 * revokedCount reflects the snapshot count; it is not guaranteed to equal
 * committed writes.
 */
async function revokeAllSessions(db, app_user_id, opts = {}) {
  if (typeof app_user_id !== 'string' || app_user_id === '') throw sessionError('INVALID_APP_USER_ID');
  if (!VALID_REVOKE_REASONS.has(opts.reason)) throw sessionError('INVALID_REVOKE_REASON');
  if (!(opts.now instanceof Date) || Number.isNaN(opts.now.getTime())) throw sessionError('INVALID_NOW');

  const snapshot = await db.collection('sessions')
    .where('app_user_id', '==', app_user_id)
    .where('revoked', '==', false)
    .get();

  const docs = snapshot.docs;
  let revokedCount = 0;

  for (let i = 0; i < docs.length; i += 500) {
    const chunk = docs.slice(i, i + 500);
    const batch = db.batch();
    for (const doc of chunk) {
      batch.update(doc.ref, { revoked: true, revoked_at: opts.now, revoke_reason: opts.reason });
    }
    await batch.commit();
    revokedCount += chunk.length;
  }

  return { revokedCount };
}

// ── Exports ───────────────────────────────────────────────────────────────────

module.exports = {
  DEBOUNCE_MS,
  makeRawToken,
  makeSessionId,
  hashIp,
  resolveLifetime,
  createSession,
  getSession,
  revokeSession,
  rotateSession,
  touchSession,
  revokeAllSessions,
};

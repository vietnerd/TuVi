'use strict';

const { randomUUID } = require('node:crypto');

const LEASE_SECONDS    = 120;
const PAID_MAX_ATTEMPTS = 5;

// ── Helpers ───────────────────────────────────────────────────────────────────

function toDate(val) {
  if (!val) return new Date(0);
  if (val instanceof Date) return val;
  if (typeof val.toDate === 'function') return val.toDate();
  return new Date(val);
}

function answerRef(db, uid, profileId, qId) {
  return db
    .collection('users').doc(uid)
    .collection('profiles').doc(profileId)
    .collection('answers').doc(qId);
}

// ── Pure state evaluator ──────────────────────────────────────────────────────

/**
 * Evaluates the state of a paid answer slot without side effects.
 *
 * Paid answer doc lives at:
 *   users/{uid}/profiles/{profileId}/answers/{qId}   (no 'free_' prefix)
 *
 * @param {object|null} paidAnswerDoc  - current doc data, or null if not yet created
 * @param {Date}        now
 * @returns {{ state: 'UNCLAIMED'|'DONE'|'PROCESSING'|'RETRY'|'EXHAUSTED', lastError?: string }}
 */
function evaluatePaidState(paidAnswerDoc, now) {
  if (!paidAnswerDoc) return { state: 'UNCLAIMED' };

  const d = paidAnswerDoc;

  if (d.status === 'done') return { state: 'DONE' };

  const expired = d.expiresAt && toDate(d.expiresAt) <= now;

  if (d.status === 'processing') {
    if (!expired) return { state: 'PROCESSING' };
    if (d.attemptCount >= PAID_MAX_ATTEMPTS) return { state: 'EXHAUSTED', lastError: d.lastError };
    return { state: 'RETRY' };
  }

  if (d.status === 'failed') {
    if (d.attemptCount >= PAID_MAX_ATTEMPTS) return { state: 'EXHAUSTED', lastError: d.lastError };
    return { state: 'RETRY' };
  }

  return { state: 'UNCLAIMED' };
}

// ── Firestore transactions ────────────────────────────────────────────────────

/**
 * Atomically claim the paid answer slot.
 * Only claims when current state is UNCLAIMED or RETRY.
 *
 * @returns {{ claimed: boolean, claimId?: string }}
 */
async function claimPaidSlot(db, uid, profileId, qId) {
  const ref     = answerRef(db, uid, profileId, qId);
  const claimId = randomUUID();
  const now     = new Date();
  const expires = new Date(now.getTime() + LEASE_SECONDS * 1000);

  let claimed = false;

  await db.runTransaction(async (t) => {
    const snap = await t.get(ref);
    const data = snap.exists ? snap.data() : null;
    const { state } = evaluatePaidState(data, now);

    if (state !== 'UNCLAIMED' && state !== 'RETRY') return;

    const attemptCount = (data?.attemptCount ?? 0) + 1;
    const update = {
      qId,
      status:       'processing',
      claimId,
      claimedAt:    now,
      expiresAt:    expires,
      attemptCount,
      lastError:    null,
    };

    if (!snap.exists) {
      t.set(ref, { ...update, source: 'paid', createdAt: now });
    } else {
      t.update(ref, update);
    }

    claimed = true;
  });

  return claimed ? { claimed: true, claimId } : { claimed: false };
}

/**
 * Write AI answer and mark slot done.
 * Skips silently if claimId changed (stale-write fencing).
 *
 * @returns {{ written: boolean }}
 */
async function finalizePaidAnswer(db, uid, profileId, claimId, qId, text) {
  const ref    = answerRef(db, uid, profileId, qId);
  let written  = false;

  await db.runTransaction(async (t) => {
    const snap = await t.get(ref);
    if (!snap.exists) return;
    const d = snap.data();
    if (d.claimId !== claimId || d.status !== 'processing') return;

    t.update(ref, { status: 'done', text, analysisAsOf: new Date() });
    written = true;
  });

  return { written };
}

/**
 * Mark slot as failed.
 * Skips silently if claimId changed (stale-failure fencing).
 *
 * @returns {{ written: boolean }}
 */
async function failPaidAnswer(db, uid, profileId, claimId, qId, errorCode) {
  const ref   = answerRef(db, uid, profileId, qId);
  let written = false;

  await db.runTransaction(async (t) => {
    const snap = await t.get(ref);
    if (!snap.exists) return;
    const d = snap.data();
    if (d.claimId !== claimId || d.status !== 'processing') return;

    t.update(ref, { status: 'failed', lastError: errorCode });
    written = true;
  });

  return { written };
}

module.exports = {
  evaluatePaidState,
  claimPaidSlot,
  finalizePaidAnswer,
  failPaidAnswer,
  LEASE_SECONDS,
  PAID_MAX_ATTEMPTS,
};

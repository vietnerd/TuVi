'use strict';

const { randomUUID } = require('node:crypto');

const MAX_ATTEMPTS  = 3;
const LEASE_SECONDS = 120;
const IP_CLAIM_MS   = 24 * 60 * 60 * 1000;

// ── Pure state evaluator ──────────────────────────────────────────────────────

/**
 * Evaluates the current state of the free-question slot without side effects.
 *
 * @param {object|null} freeSlot     - current freeSlot from profile doc (or null)
 * @param {boolean}     answerExists - whether free_{qId} answer doc exists
 * @param {Date}        now
 * @param {string}      requestedQId
 * @returns {'UNCLAIMED'|'WRONG_QUESTION'|'DONE'|'PROCESSING'|'SELF_HEAL'|'RETRY'|'EXHAUSTED'}
 */
function evaluateClaimState(freeSlot, answerExists, now, requestedQId) {
  if (!freeSlot) return 'UNCLAIMED';
  if (freeSlot.qId !== requestedQId) return 'WRONG_QUESTION';
  if (freeSlot.status === 'done') return 'DONE';

  const expired = toDate(freeSlot.expiresAt) <= now;

  if (freeSlot.status === 'processing') {
    if (!expired) return 'PROCESSING';
    if (answerExists) return 'SELF_HEAL';
    if (freeSlot.attemptCount < MAX_ATTEMPTS) return 'RETRY';
    return 'EXHAUSTED';
  }

  if (freeSlot.status === 'failed') {
    if (freeSlot.attemptCount < MAX_ATTEMPTS) return 'RETRY';
    return 'EXHAUSTED';
  }

  return 'UNCLAIMED';
}

function toDate(val) {
  if (!val) return new Date(0);
  if (val instanceof Date) return val;
  if (typeof val.toDate === 'function') return val.toDate();
  return new Date(val);
}

// ── Firestore transactions ────────────────────────────────────────────────────

/**
 * Claim the free slot (or read existing state).
 * Handles UNCLAIMED, DONE, PROCESSING, SELF_HEAL, RETRY, EXHAUSTED, WRONG_QUESTION.
 *
 * @returns {{ outcome: string, claimId?: string, freeSlot?: object, answer?: object }}
 *   outcome: 'PROCESSING' | 'DONE' | 'WRONG_QUESTION' | 'EXHAUSTED'
 *   claimId: set only when a NEW claim is written (undefined when reading existing state)
 */
async function claimFreeSlot(db, uid, profileId, qId, opts = {}) {
  const userRef    = db.collection('users').doc(uid);
  const profileRef = userRef.collection('profiles').doc(profileId);
  const answerId   = `free_${qId}`;
  const answerRef  = profileRef.collection('answers').doc(answerId);
  const ipClaimRef = opts.ipClaimId
    ? db.collection('free_answer_ip_claims').doc(opts.ipClaimId)
    : null;

  let outcome, newClaimId, returnedFreeSlot, returnedAnswer;

  await db.runTransaction(async (t) => {
    const reads = [t.get(userRef), t.get(profileRef), t.get(answerRef)];
    if (ipClaimRef) reads.push(t.get(ipClaimRef));
    const [userSnap, profileSnap, answerSnap, ipClaimSnap] = await Promise.all(reads);

    const now = new Date();
    const ipClaim = ipClaimSnap?.exists ? ipClaimSnap.data() : null;
    const ipClaimActive = ipClaim && toDate(ipClaim.expiresAt) > now;
    const sameIpClaim = ipClaimActive
      && ipClaim.uid === uid
      && ipClaim.profileId === profileId
      && ipClaim.qId === qId;
    if (ipClaimActive && !sameIpClaim) {
      outcome = 'IP_LIMIT';
      return;
    }

    // Account-level history: one free answer per uid, ever. The per-profile
    // freeSlot alone lets a user farm free answers across profiles (or by
    // resetting profiles/current), so the claim is also recorded on the user
    // doc. Any later claim for a different profile OR a different question
    // is refused outright — matching both fields means even a wiped/reset
    // profile freeSlot can only ever re-produce the same single answer.
    const accountClaim = userSnap.exists ? (userSnap.data().freeAnswer || null) : null;
    if (accountClaim && (accountClaim.profileId !== profileId || accountClaim.qId !== qId)) {
      outcome = 'ACCOUNT_LIMIT';
      return;
    }

    const freeSlot   = profileSnap.exists ? (profileSnap.data().freeSlot || null) : null;
    const answerData = answerSnap.exists ? answerSnap.data() : null;
    const state      = evaluateClaimState(freeSlot, !!answerData, now, qId);

    if (state === 'WRONG_QUESTION') {
      outcome = 'WRONG_QUESTION';
      returnedFreeSlot = freeSlot;
      return;
    }
    if (state === 'DONE') {
      outcome = 'DONE';
      returnedAnswer = answerData;
      return;
    }
    if (state === 'PROCESSING') {
      outcome = 'PROCESSING';
      returnedFreeSlot = freeSlot;
      return;
    }
    if (state === 'SELF_HEAL') {
      const healed = { ...freeSlot, status: 'done', answerId, updatedAt: now };
      t.update(profileRef, { freeSlot: healed });
      outcome = 'DONE';
      returnedAnswer = answerData;
      return;
    }
    if (state === 'EXHAUSTED') {
      outcome = 'EXHAUSTED';
      returnedFreeSlot = freeSlot;
      return;
    }

    // UNCLAIMED or RETRY — write new claim
    newClaimId = randomUUID();
    const prevAttempts = freeSlot ? freeSlot.attemptCount : 0;
    const claimedAt    = now;
    const expiresAt    = new Date(now.getTime() + LEASE_SECONDS * 1000);
    const newSlot = {
      claimId:      newClaimId,
      qId,
      status:       'processing',
      claimedAt,
      expiresAt,
      answerId:     null,
      attemptCount: prevAttempts + 1,
      failedAt:     null,
      lastError:    null,
    };
    t.update(profileRef, { freeSlot: newSlot });
    t.set(userRef, { freeAnswer: { profileId, qId, claimedAt } }, { merge: true });
    if (ipClaimRef) {
      t.set(ipClaimRef, {
        uid,
        profileId,
        qId,
        claimedAt,
        expiresAt: new Date(now.getTime() + IP_CLAIM_MS),
      });
    }
    outcome = 'PROCESSING';
    returnedFreeSlot = newSlot;
  });

  return { outcome, claimId: newClaimId, freeSlot: returnedFreeSlot, answer: returnedAnswer };
}

/**
 * Write the AI answer and mark freeSlot as done.
 * Skips silently if claimId has changed (stale write fencing).
 *
 * @returns {{ written: boolean }}
 */
async function finalizeFreeAnswer(db, uid, profileId, claimId, qId, text) {
  const profileRef = db.collection('users').doc(uid).collection('profiles').doc(profileId);
  const answerId   = `free_${qId}`;
  const answerRef  = profileRef.collection('answers').doc(answerId);

  let written = false;

  await db.runTransaction(async (t) => {
    const profileSnap = await t.get(profileRef);
    const freeSlot    = profileSnap.exists ? (profileSnap.data().freeSlot || null) : null;

    if (!freeSlot || freeSlot.claimId !== claimId || freeSlot.status !== 'processing') {
      return; // stale write — claimId changed or slot already resolved
    }

    const now = new Date();
    t.set(answerRef, { qId, text, analysisAsOf: now, createdAt: now });
    t.update(profileRef, { freeSlot: { ...freeSlot, status: 'done', answerId, updatedAt: now } });
    written = true;
  });

  return { written };
}

/**
 * Mark freeSlot as failed.
 * Skips silently if claimId has changed (stale failure fencing).
 *
 * @returns {{ written: boolean }}
 */
async function failFreeAnswer(db, uid, profileId, claimId, errorCode) {
  const profileRef = db.collection('users').doc(uid).collection('profiles').doc(profileId);

  let written = false;

  await db.runTransaction(async (t) => {
    const profileSnap = await t.get(profileRef);
    const freeSlot    = profileSnap.exists ? (profileSnap.data().freeSlot || null) : null;

    if (!freeSlot || freeSlot.claimId !== claimId || freeSlot.status !== 'processing') {
      return; // stale write
    }

    const now = new Date();
    t.update(profileRef, {
      freeSlot: { ...freeSlot, status: 'failed', failedAt: now, lastError: errorCode, updatedAt: now },
    });
    written = true;
  });

  return { written };
}

module.exports = {
  evaluateClaimState,
  claimFreeSlot,
  finalizeFreeAnswer,
  failFreeAnswer,
  MAX_ATTEMPTS,
  LEASE_SECONDS,
  IP_CLAIM_MS,
};

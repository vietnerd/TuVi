'use strict';

const crypto = require('node:crypto');

// Tunable via env — these are cost/abuse knobs, not correctness knobs, so
// sensible defaults are used but the owner should adjust TTS_DAILY_GLOBAL_CHAR_LIMIT
// against real OpenAI TTS billing rather than trust the placeholder blindly.
const DEFAULT_DAILY_USER_LIMIT       = Number(process.env.TTS_DAILY_USER_LIMIT || 20);
const DEFAULT_DAILY_GLOBAL_CHAR_LIMIT = Number(process.env.TTS_DAILY_GLOBAL_CHAR_LIMIT || 2_000_000);
const GENERATING_STALE_MS = 90 * 1000; // reclaim a lock if the holder crashed mid-generation
const POLL_INTERVAL_MS    = 700;
const POLL_MAX_WAIT_MS    = 8000;

function ttsError(code) {
  return Object.assign(new Error(code), { code });
}

function textHash(text) {
  return crypto.createHash('sha256').update(String(text)).digest('hex').slice(0, 24);
}

/** UTC calendar day string — matches routes/iching.js's todayStr() convention. */
function todayStr(now) {
  return now.toISOString().slice(0, 10);
}

function cacheRef(db, uid, profileId, answerKey) {
  return db.collection('users').doc(uid).collection('profiles').doc(profileId).collection('ttsCache').doc(answerKey);
}
function userDailyRef(db, uid, now) {
  return db.collection('users').doc(uid).collection('ttsDaily').doc(todayStr(now));
}
function globalDailyRef(db, now) {
  return db.collection('system_counters').doc(`tts_daily_${todayStr(now)}`);
}

/**
 * Atomically checks + consumes today's per-user and global-system TTS
 * budget. Throws TTS_DAILY_LIMIT_REACHED / TTS_GLOBAL_DAILY_CAP_REACHED
 * without incrementing anything if either cap would be exceeded. Only called
 * on an actual cache-miss generation — cache hits never touch this.
 */
async function consumeDailyTtsBudget(db, uid, charCount, now) {
  const uRef = userDailyRef(db, uid, now);
  const gRef = globalDailyRef(db, now);

  await db.runTransaction(async (tx) => {
    const [uSnap, gSnap] = await Promise.all([tx.get(uRef), tx.get(gRef)]);
    const uCount  = uSnap.exists ? (uSnap.data().count || 0) : 0;
    const gChars  = gSnap.exists ? (gSnap.data().chars || 0) : 0;
    const gReqs   = gSnap.exists ? (gSnap.data().requests || 0) : 0;

    if (uCount >= DEFAULT_DAILY_USER_LIMIT) throw ttsError('TTS_DAILY_LIMIT_REACHED');
    if (gChars + charCount > DEFAULT_DAILY_GLOBAL_CHAR_LIMIT) throw ttsError('TTS_GLOBAL_DAILY_CAP_REACHED');

    tx.set(uRef, { count: uCount + 1, updatedAt: now }, { merge: true });
    tx.set(gRef, { chars: gChars + charCount, requests: gReqs + 1, updatedAt: now }, { merge: true });
  });
}

/**
 * Returns cached audio for (uid, profileId, answerKey, text) if one already
 * exists for this EXACT text (content-hash keyed, so an answer whose text
 * ever changes is correctly treated as a cache miss rather than serving
 * stale/mismatched audio). Otherwise generates via synthesizeFn, uploads to
 * Cloud Storage, and caches — with a Firestore-transaction single-flight
 * lock so concurrent requests for the same answer never trigger duplicate
 * OpenAI calls; a losing concurrent request polls briefly for the winner's
 * result instead.
 *
 * @param {object} db
 * @param {object} bucket           - Firebase Storage bucket (admin.storage().bucket())
 * @param {Function} synthesizeFn   - (text) => Promise<Buffer>, injected for testability
 * @param {object} opts
 * @param {string} opts.uid
 * @param {string} opts.profileId
 * @param {string} opts.answerKey   - qId or free_{qId}, matches the answer doc's own ID
 * @param {string} opts.text
 * @param {Date}   [opts.now]
 * @param {number} [opts.pollIntervalMs] - override for tests
 * @param {number} [opts.pollMaxWaitMs]  - override for tests
 * @returns {Promise<Buffer>}
 */
async function getOrGenerateTtsAudio(db, bucket, synthesizeFn, {
  uid, profileId, answerKey, text, now = new Date(),
  pollIntervalMs = POLL_INTERVAL_MS, pollMaxWaitMs = POLL_MAX_WAIT_MS,
}) {
  const hash = textHash(text);
  const ref  = cacheRef(db, uid, profileId, answerKey);

  // Fast path — already generated for this exact text, no transaction needed.
  const existing = await ref.get();
  if (existing.exists && existing.data().status === 'done' && existing.data().textHash === hash) {
    const [buf] = await bucket.file(existing.data().storagePath).download();
    return buf;
  }

  // Claim the generation slot atomically. All reads before all writes.
  const claim = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const data = snap.exists ? snap.data() : null;
    const isStale = data?.status === 'generating' && (now.getTime() - (data.updatedAtMs || 0)) > GENERATING_STALE_MS;

    if (data?.status === 'done' && data.textHash === hash) {
      return { outcome: 'already-done', storagePath: data.storagePath };
    }
    if (data?.status === 'generating' && data.textHash === hash && !isStale) {
      return { outcome: 'in-progress' };
    }
    tx.set(ref, { textHash: hash, status: 'generating', updatedAtMs: now.getTime() }, { merge: true });
    return { outcome: 'claimed' };
  });

  if (claim.outcome === 'already-done') {
    const [buf] = await bucket.file(claim.storagePath).download();
    return buf;
  }

  if (claim.outcome === 'in-progress') {
    const deadline = Date.now() + pollMaxWaitMs;
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
      const snap = await ref.get();
      const data = snap.exists ? snap.data() : null;
      if (data?.textHash === hash && data.status === 'done') {
        const [buf] = await bucket.file(data.storagePath).download();
        return buf;
      }
      if (data?.textHash === hash && data.status === 'failed') break;
    }
    throw ttsError('TTS_GENERATION_IN_PROGRESS');
  }

  // We own the generation.
  try {
    await consumeDailyTtsBudget(db, uid, text.length, now);
    const audio = await synthesizeFn(text);
    const storagePath = `tts-cache/${uid}/${profileId}/${answerKey}/${hash}.mp3`;
    await bucket.file(storagePath).save(audio, { contentType: 'audio/mpeg' });
    await ref.set({ textHash: hash, status: 'done', storagePath, updatedAtMs: now.getTime() }, { merge: true });
    return audio;
  } catch (err) {
    await ref.set({ textHash: hash, status: 'failed', updatedAtMs: now.getTime() }, { merge: true }).catch(() => {});
    throw err;
  }
}

module.exports = { getOrGenerateTtsAudio, consumeDailyTtsBudget, textHash, todayStr };

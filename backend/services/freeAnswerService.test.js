'use strict';

const { test } = require('node:test');
const assert   = require('node:assert/strict');
const {
  evaluateClaimState,
  claimFreeSlot,
  finalizeFreeAnswer,
  failFreeAnswer,
  MAX_ATTEMPTS,
  LEASE_SECONDS,
} = require('./freeAnswerService');

// ── In-memory Firestore double ────────────────────────────────────────────────

function makeMemoryDb() {
  const store = new Map();

  function docRef(path) {
    return {
      _path: path,
      collection: (subCol) => ({ doc: (subId) => docRef(`${path}/${subCol}/${subId}`) }),
      get: async () => {
        const data = store.get(path);
        return { exists: data !== undefined, data: () => data !== undefined ? { ...data } : undefined };
      },
      set: async (data, opts) => {
        const base = (opts && opts.merge) ? (store.get(path) || {}) : {};
        store.set(path, { ...base, ...data });
      },
      update: async (data) => {
        store.set(path, { ...(store.get(path) || {}), ...data });
      },
    };
  }

  return {
    collection: (col) => ({ doc: (id) => docRef(`${col}/${id}`) }),
    runTransaction: async (fn) => {
      const writes = [];
      const t = {
        get:    async (ref) => ref.get(),
        set:    (ref, data, opts) => { writes.push({ type: 'set', ref, data, opts }); },
        update: (ref, data)      => { writes.push({ type: 'update', ref, data }); },
      };
      await fn(t);
      for (const w of writes) {
        if (w.type === 'set')    await w.ref.set(w.data, w.opts);
        else                     await w.ref.update(w.data);
      }
    },
    _get:   (key) => store.get(key),
    _store: store,
  };
}

// ── Fixtures ─────────────────────────────────────────────────────────────────

const UID   = 'user_abc';
const PID   = 'profile_xyz';
const QID   = 'q_overview';
const CLAIM = 'test-claim-uuid-1';

const T0      = new Date('2025-01-01T12:00:00Z');
const EXPIRED = new Date(T0.getTime() + LEASE_SECONDS * 1000 + 1000);
const FRESH   = new Date(T0.getTime() + 30_000);

function makeSlot(overrides = {}) {
  return {
    claimId:      CLAIM,
    qId:          QID,
    status:       'processing',
    claimedAt:    T0,
    expiresAt:    new Date(T0.getTime() + LEASE_SECONDS * 1000),
    answerId:     null,
    attemptCount: 1,
    failedAt:     null,
    lastError:    null,
    ...overrides,
  };
}

const profilePath = () => `users/${UID}/profiles/${PID}`;
const answerPath  = () => `users/${UID}/profiles/${PID}/answers/free_${QID}`;

function seedProfile(db, freeSlot) {
  const doc = { birthday: '1990-01-01', gender: 'male' };
  if (freeSlot !== undefined) doc.freeSlot = freeSlot;
  db._store.set(profilePath(), doc);
}

// ── evaluateClaimState ────────────────────────────────────────────────────────

test('evaluateClaimState: no freeSlot → UNCLAIMED', () => {
  assert.equal(evaluateClaimState(null, false, T0, QID), 'UNCLAIMED');
});

test('evaluateClaimState: different qId → WRONG_QUESTION', () => {
  const slot = makeSlot({ status: 'done', qId: 'q_career' });
  assert.equal(evaluateClaimState(slot, false, T0, QID), 'WRONG_QUESTION');
});

test('evaluateClaimState: status=done → DONE', () => {
  const slot = makeSlot({ status: 'done', answerId: `free_${QID}` });
  assert.equal(evaluateClaimState(slot, true, T0, QID), 'DONE');
});

test('evaluateClaimState: processing, not expired → PROCESSING', () => {
  const slot = makeSlot({ expiresAt: FRESH });
  assert.equal(evaluateClaimState(slot, false, T0, QID), 'PROCESSING');
});

test('evaluateClaimState: processing, expired, answer exists → SELF_HEAL', () => {
  const slot = makeSlot({ expiresAt: new Date(T0.getTime() - 1000) });
  assert.equal(evaluateClaimState(slot, true, T0, QID), 'SELF_HEAL');
});

test('evaluateClaimState: processing, expired, no answer, attemptCount < MAX → RETRY', () => {
  const slot = makeSlot({ expiresAt: new Date(T0.getTime() - 1000), attemptCount: MAX_ATTEMPTS - 1 });
  assert.equal(evaluateClaimState(slot, false, T0, QID), 'RETRY');
});

test('evaluateClaimState: processing, expired, no answer, attemptCount >= MAX → EXHAUSTED', () => {
  const slot = makeSlot({ expiresAt: new Date(T0.getTime() - 1000), attemptCount: MAX_ATTEMPTS });
  assert.equal(evaluateClaimState(slot, false, T0, QID), 'EXHAUSTED');
});

test('evaluateClaimState: failed, attemptCount < MAX → RETRY', () => {
  const slot = makeSlot({ status: 'failed', attemptCount: 1 });
  assert.equal(evaluateClaimState(slot, false, T0, QID), 'RETRY');
});

test('evaluateClaimState: failed, attemptCount >= MAX → EXHAUSTED', () => {
  const slot = makeSlot({ status: 'failed', attemptCount: MAX_ATTEMPTS });
  assert.equal(evaluateClaimState(slot, false, T0, QID), 'EXHAUSTED');
});

// ── claimFreeSlot ─────────────────────────────────────────────────────────────

test('claimFreeSlot: first claim → PROCESSING, attemptCount=1, claimId written', async () => {
  const db = makeMemoryDb();
  seedProfile(db);

  const result = await claimFreeSlot(db, UID, PID, QID);

  assert.equal(result.outcome, 'PROCESSING');
  assert.ok(result.claimId, 'claimId must be set for new claim');
  const stored = db._get(profilePath());
  assert.equal(stored.freeSlot.status, 'processing');
  assert.equal(stored.freeSlot.qId, QID);
  assert.equal(stored.freeSlot.attemptCount, 1);
  assert.equal(stored.freeSlot.claimId, result.claimId);
});

test('claimFreeSlot: already done → DONE, cached answer returned, no write', async () => {
  const db = makeMemoryDb();
  seedProfile(db, makeSlot({ status: 'done', answerId: `free_${QID}` }));
  db._store.set(answerPath(), { qId: QID, text: 'Cached', analysisAsOf: T0 });

  const result = await claimFreeSlot(db, UID, PID, QID);

  assert.equal(result.outcome, 'DONE');
  assert.equal(result.answer.text, 'Cached');
  assert.equal(result.claimId, undefined, 'no new claim should be issued');
});

test('claimFreeSlot: processing not expired → PROCESSING, no write', async () => {
  const db = makeMemoryDb();
  seedProfile(db, makeSlot({ expiresAt: new Date(Date.now() + 60_000) }));

  const snapBefore = JSON.stringify([...db._store]);
  const result = await claimFreeSlot(db, UID, PID, QID);

  assert.equal(result.outcome, 'PROCESSING');
  assert.equal(result.claimId, undefined);
  assert.equal(JSON.stringify([...db._store]), snapBefore, 'store must not change');
});

test('claimFreeSlot: wrong question → WRONG_QUESTION, lockedQId returned', async () => {
  const db = makeMemoryDb();
  seedProfile(db, makeSlot({ qId: 'q_career', status: 'done' }));

  const result = await claimFreeSlot(db, UID, PID, QID);

  assert.equal(result.outcome, 'WRONG_QUESTION');
  assert.equal(result.freeSlot.qId, 'q_career');
});

test('claimFreeSlot: self-heal — expired + answer exists → DONE, slot healed in DB', async () => {
  const db = makeMemoryDb();
  seedProfile(db, makeSlot({ expiresAt: new Date(Date.now() - 5000) }));
  db._store.set(answerPath(), { qId: QID, text: 'Old answer', analysisAsOf: T0 });

  const result = await claimFreeSlot(db, UID, PID, QID);

  assert.equal(result.outcome, 'DONE');
  assert.equal(result.answer.text, 'Old answer');
  assert.equal(db._get(profilePath()).freeSlot.status, 'done');
});

test('claimFreeSlot: retry after failed → new claimId, attemptCount incremented', async () => {
  const db = makeMemoryDb();
  seedProfile(db, makeSlot({ status: 'failed', claimId: 'old-claim', attemptCount: 1 }));

  const result = await claimFreeSlot(db, UID, PID, QID);

  assert.equal(result.outcome, 'PROCESSING');
  assert.ok(result.claimId);
  assert.notEqual(result.claimId, 'old-claim');
  assert.equal(db._get(profilePath()).freeSlot.attemptCount, 2);
});

test('claimFreeSlot: exhausted → EXHAUSTED, no write', async () => {
  const db = makeMemoryDb();
  seedProfile(db, makeSlot({ status: 'failed', attemptCount: MAX_ATTEMPTS }));

  const snapBefore = JSON.stringify([...db._store]);
  const result = await claimFreeSlot(db, UID, PID, QID);

  assert.equal(result.outcome, 'EXHAUSTED');
  assert.equal(JSON.stringify([...db._store]), snapBefore, 'store must not change');
});

test('claimFreeSlot: active IP claim blocks a different anonymous uid', async () => {
  const db = makeMemoryDb();
  seedProfile(db);
  const ipClaimId = 'hashed-ip-1';

  const first = await claimFreeSlot(db, UID, PID, QID, { ipClaimId });
  assert.equal(first.outcome, 'PROCESSING');

  const otherUid = 'other-anonymous-user';
  const otherPid = 'current';
  db._store.set(`users/${otherUid}/profiles/${otherPid}`, { birthday: '1992-02-02' });
  const second = await claimFreeSlot(db, otherUid, otherPid, QID, { ipClaimId });

  assert.equal(second.outcome, 'IP_LIMIT');
  assert.equal(db._get(`users/${otherUid}`), undefined);
});

test('claimFreeSlot: same uid/profile/question may retry its own IP claim', async () => {
  const db = makeMemoryDb();
  seedProfile(db);
  const ipClaimId = 'hashed-ip-2';

  const first = await claimFreeSlot(db, UID, PID, QID, { ipClaimId });
  const second = await claimFreeSlot(db, UID, PID, QID, { ipClaimId });

  assert.ok(first.claimId);
  assert.equal(second.outcome, 'PROCESSING');
  assert.equal(second.claimId, undefined);
});

// ── finalizeFreeAnswer ────────────────────────────────────────────────────────

test('finalizeFreeAnswer: claimId matches → answer written, freeSlot=done, written=true', async () => {
  const db = makeMemoryDb();
  seedProfile(db, makeSlot({ claimId: CLAIM }));

  const { written } = await finalizeFreeAnswer(db, UID, PID, CLAIM, QID, 'Great answer');

  assert.equal(written, true);
  assert.equal(db._get(answerPath()).text, 'Great answer');
  assert.equal(db._get(profilePath()).freeSlot.status, 'done');
  assert.equal(db._get(profilePath()).freeSlot.answerId, `free_${QID}`);
});

test('finalizeFreeAnswer: stale success — claimId mismatch → written=false, no answer doc', async () => {
  const db = makeMemoryDb();
  seedProfile(db, makeSlot({ claimId: 'new-claim', attemptCount: 2 }));

  const { written } = await finalizeFreeAnswer(db, UID, PID, 'old-claim', QID, 'Stale');

  assert.equal(written, false);
  assert.equal(db._get(answerPath()), undefined, 'stale write must not create answer doc');
  assert.equal(db._get(profilePath()).freeSlot.claimId, 'new-claim', 'new claim must survive');
});

test('finalizeFreeAnswer: stale success — slot already done → written=false, existing answer preserved', async () => {
  const db = makeMemoryDb();
  seedProfile(db, makeSlot({ status: 'done', claimId: 'some-claim', answerId: `free_${QID}` }));
  db._store.set(answerPath(), { qId: QID, text: 'Original', analysisAsOf: T0 });

  const { written } = await finalizeFreeAnswer(db, UID, PID, CLAIM, QID, 'Replacement');

  assert.equal(written, false);
  assert.equal(db._get(answerPath()).text, 'Original');
});

// ── failFreeAnswer ────────────────────────────────────────────────────────────

test('failFreeAnswer: claimId matches → freeSlot=failed, errorCode stored, written=true', async () => {
  const db = makeMemoryDb();
  seedProfile(db, makeSlot({ claimId: CLAIM }));

  const { written } = await failFreeAnswer(db, UID, PID, CLAIM, 'AI_TIMEOUT');

  assert.equal(written, true);
  const stored = db._get(profilePath()).freeSlot;
  assert.equal(stored.status, 'failed');
  assert.equal(stored.lastError, 'AI_TIMEOUT');
  assert.ok(stored.failedAt instanceof Date);
});

test('failFreeAnswer: stale failure — claimId mismatch → written=false, new claim unaffected', async () => {
  const db = makeMemoryDb();
  seedProfile(db, makeSlot({ claimId: 'new-claim', attemptCount: 2 }));

  const { written } = await failFreeAnswer(db, UID, PID, 'old-claim', 'AI_ERROR');

  assert.equal(written, false);
  const stored = db._get(profilePath()).freeSlot;
  assert.equal(stored.claimId, 'new-claim');
  assert.equal(stored.status, 'processing');
});

'use strict';

const { test } = require('node:test');
const assert   = require('node:assert/strict');
const {
  evaluatePaidState,
  claimPaidSlot,
  finalizePaidAnswer,
  failPaidAnswer,
  LEASE_SECONDS,
  PAID_MAX_ATTEMPTS,
} = require('./paidAnswerService');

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
        if (w.type === 'set') await w.ref.set(w.data, w.opts);
        else                  await w.ref.update(w.data);
      }
    },
    _get:   (key) => store.get(key),
    _store: store,
  };
}

// ── Fixtures ──────────────────────────────────────────────────────────────────

const UID   = 'user_abc';
const PID   = 'profile_xyz';
const QID   = 'q_career';
const CLAIM = 'test-claim-uuid-1';

const T0    = new Date('2025-01-01T12:00:00Z');
const FRESH = new Date(T0.getTime() + 30_000);

const answerKey = () => `users/${UID}/profiles/${PID}/answers/${QID}`;

function makeDoc(overrides = {}) {
  return {
    qId:          QID,
    status:       'processing',
    claimId:      CLAIM,
    claimedAt:    T0,
    expiresAt:    new Date(T0.getTime() + LEASE_SECONDS * 1000),
    attemptCount: 1,
    lastError:    null,
    source:       'paid',
    ...overrides,
  };
}

function seed(db, doc) { db._store.set(answerKey(), doc); }

// ── evaluatePaidState ─────────────────────────────────────────────────────────

test('evaluatePaidState: null → UNCLAIMED', () => {
  assert.deepEqual(evaluatePaidState(null, T0), { state: 'UNCLAIMED' });
});

test('evaluatePaidState: status=done → DONE', () => {
  assert.deepEqual(evaluatePaidState(makeDoc({ status: 'done', text: 'x' }), T0), { state: 'DONE' });
});

test('evaluatePaidState: processing, not expired → PROCESSING', () => {
  assert.deepEqual(evaluatePaidState(makeDoc({ expiresAt: FRESH }), T0), { state: 'PROCESSING' });
});

test('evaluatePaidState: processing, expired, attemptCount < MAX → RETRY', () => {
  const d = makeDoc({ expiresAt: new Date(T0.getTime() - 1), attemptCount: PAID_MAX_ATTEMPTS - 1 });
  assert.deepEqual(evaluatePaidState(d, T0), { state: 'RETRY' });
});

test('evaluatePaidState: processing, expired, attemptCount >= MAX → EXHAUSTED', () => {
  const d = makeDoc({ expiresAt: new Date(T0.getTime() - 1), attemptCount: PAID_MAX_ATTEMPTS, lastError: 'AI_TIMEOUT' });
  assert.deepEqual(evaluatePaidState(d, T0), { state: 'EXHAUSTED', lastError: 'AI_TIMEOUT' });
});

test('evaluatePaidState: failed, attemptCount < MAX → RETRY', () => {
  const d = makeDoc({ status: 'failed', attemptCount: 2, lastError: 'AI_ERROR' });
  assert.deepEqual(evaluatePaidState(d, T0), { state: 'RETRY' });
});

test('evaluatePaidState: failed, attemptCount >= MAX → EXHAUSTED', () => {
  const d = makeDoc({ status: 'failed', attemptCount: PAID_MAX_ATTEMPTS, lastError: 'AI_TIMEOUT' });
  assert.deepEqual(evaluatePaidState(d, T0), { state: 'EXHAUSTED', lastError: 'AI_TIMEOUT' });
});

// ── claimPaidSlot ─────────────────────────────────────────────────────────────

test('claimPaidSlot: no doc → claimed=true, source=paid, attemptCount=1', async () => {
  const db = makeMemoryDb();

  const r = await claimPaidSlot(db, UID, PID, QID);

  assert.equal(r.claimed, true);
  assert.ok(r.claimId, 'claimId must be set');
  const stored = db._get(answerKey());
  assert.equal(stored.status, 'processing');
  assert.equal(stored.source, 'paid');
  assert.equal(stored.attemptCount, 1);
  assert.equal(stored.claimId, r.claimId);
  assert.ok(stored.createdAt instanceof Date, 'createdAt must be set for new doc');
});

test('claimPaidSlot: failed doc, attemptCount < MAX → retry, attemptCount incremented', async () => {
  const db = makeMemoryDb();
  seed(db, makeDoc({ status: 'failed', claimId: 'old-claim', attemptCount: 2 }));

  const r = await claimPaidSlot(db, UID, PID, QID);

  assert.equal(r.claimed, true);
  assert.notEqual(r.claimId, 'old-claim', 'must issue new claimId');
  const stored = db._get(answerKey());
  assert.equal(stored.attemptCount, 3);
  assert.equal(stored.claimId, r.claimId);
});

test('claimPaidSlot: processing, not expired → claimed=false, no write', async () => {
  const db = makeMemoryDb();
  seed(db, makeDoc({ expiresAt: new Date(Date.now() + 60_000) }));

  const snapBefore = JSON.stringify([...db._store]);
  const r = await claimPaidSlot(db, UID, PID, QID);

  assert.equal(r.claimed, false);
  assert.equal(JSON.stringify([...db._store]), snapBefore, 'store must not change');
});

// ── finalizePaidAnswer ────────────────────────────────────────────────────────

test('finalizePaidAnswer: claimId match → written=true, status=done, text saved', async () => {
  const db = makeMemoryDb();
  seed(db, makeDoc({ claimId: CLAIM }));

  const { written } = await finalizePaidAnswer(db, UID, PID, CLAIM, QID, 'Great answer');

  assert.equal(written, true);
  const stored = db._get(answerKey());
  assert.equal(stored.status, 'done');
  assert.equal(stored.text, 'Great answer');
  assert.ok(stored.analysisAsOf instanceof Date || stored.analysisAsOf);
});

test('finalizePaidAnswer: stale claimId → written=false, new claim unaffected', async () => {
  const db = makeMemoryDb();
  seed(db, makeDoc({ claimId: 'new-claim', attemptCount: 2 }));

  const { written } = await finalizePaidAnswer(db, UID, PID, 'old-claim', QID, 'Stale');

  assert.equal(written, false);
  const stored = db._get(answerKey());
  assert.equal(stored.claimId, 'new-claim', 'new claim must survive');
  assert.equal(stored.text, undefined, 'stale text must not be written');
});

// ── failPaidAnswer ─────────────────────────────────────────────────────────────

test('failPaidAnswer: claimId match → written=true, status=failed, errorCode stored', async () => {
  const db = makeMemoryDb();
  seed(db, makeDoc({ claimId: CLAIM }));

  const { written } = await failPaidAnswer(db, UID, PID, CLAIM, QID, 'AI_TIMEOUT');

  assert.equal(written, true);
  const stored = db._get(answerKey());
  assert.equal(stored.status, 'failed');
  assert.equal(stored.lastError, 'AI_TIMEOUT');
});

test('failPaidAnswer: stale claimId → written=false, new claim unaffected', async () => {
  const db = makeMemoryDb();
  seed(db, makeDoc({ claimId: 'new-claim' }));

  const { written } = await failPaidAnswer(db, UID, PID, 'old-claim', QID, 'AI_ERROR');

  assert.equal(written, false);
  assert.equal(db._get(answerKey()).claimId, 'new-claim');
  assert.equal(db._get(answerKey()).status, 'processing');
});

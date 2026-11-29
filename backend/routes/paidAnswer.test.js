'use strict';

const { test }       = require('node:test');
const assert         = require('node:assert/strict');
const http           = require('node:http');
const express        = require('express');
const { makeRouter } = require('./paidAnswer');
const { PAID_MAX_ATTEMPTS, LEASE_SECONDS } = require('../services/paidAnswerService');

// ── Extended in-memory Firestore double ───────────────────────────────────────
// Supports both chained doc-ref access (ownership, answers, questions)
// and collection-level queries with where() filtering (entitlement check).

function makeMemoryDb() {
  const store = new Map();

  function makeCollRef(colPath, filters = []) {
    return {
      // Doc-ref access (chained pattern)
      doc: (id) => docRef(`${colPath}/${id}`),

      // Query builder: each where() returns a new collRef with accumulated filters
      where(field, op, val) {
        return makeCollRef(colPath, [...filters, { field, op, val }]);
      },

      // Query execution: scan store for direct children, apply == filters
      async get() {
        const prefix = colPath + '/';
        const docs   = [];
        for (const [k, v] of store) {
          if (!k.startsWith(prefix)) continue;
          if (k.slice(prefix.length).includes('/')) continue; // skip subcollection docs
          let ok = true;
          for (const f of filters) {
            if (f.op === '==' && v[f.field] !== f.val) { ok = false; break; }
          }
          if (ok) docs.push({ id: k.slice(prefix.length), data: () => ({ ...v }) });
        }
        return { docs };
      },
    };
  }

  function docRef(path) {
    return {
      _path: path,
      collection: (subCol) => makeCollRef(`${path}/${subCol}`),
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
    collection: (col) => makeCollRef(col),
    runTransaction: async (fn) => {
      const writes = [];
      const t = {
        get:    async (ref) => ref.get(),
        set:    (ref, data, opts) => { writes.push({ type: 'set', ref, data, opts }); },
        update: (ref, data)      => { writes.push({ type: 'update', ref, data }); },
      };
      const result = await fn(t);
      for (const w of writes) {
        if (w.type === 'set') await w.ref.set(w.data, w.opts);
        else                  await w.ref.update(w.data);
      }
      return result;
    },
    _get:   (key) => store.get(key),
    _store: store,
  };
}

// ── Constants ─────────────────────────────────────────────────────────────────

const UID = 'test_user';
const PID = 'profile1';
const QID = 'q_career';

const PROFILE_KEY      = `users/${UID}/profiles/${PID}`;
const QUESTION_KEY     = `preset_questions/${QID}`;
const ENT_KEY          = `users/${UID}/entitlements/pur1--0`;
const FREE_ANSWER_KEY  = `users/${UID}/profiles/${PID}/answers/free_${QID}`;
const PAID_ANSWER_KEY  = `users/${UID}/profiles/${PID}/answers/${QID}`;

const stubSessionAuth = (req, _res, next) => {
  req.auth = { uid: UID, app_user_id: 'app-' + UID, session_id: 'sess-test' };
  next();
};

// ── Seed helpers ──────────────────────────────────────────────────────────────

function seedBase(db) {
  db._store.set(PROFILE_KEY, { birthday: '1990-01-01', gender: 'male' });
  db._store.set(QUESTION_KEY, {
    qId: QID, active: true, version: 1, order: 2,
    text: 'Sự nghiệp của tôi như thế nào?',
    promptHint: 'Phân tích cung Quan Lộc.',
    category: 'sự_nghiệp',
  });
}

function seedEntitlement(db, overrides = {}) {
  db._store.set(ENT_KEY, {
    capability:    'tuvi.questions.full',
    scopeType:     'profile',
    scopeId:       PID,
    status:        'active',
    purchaseId:    'pur1',
    grantIndex:    0,
    grantedAt:     new Date(),
    validFrom:     null,
    expiresAt:     null,
    revokedReason: null,
    ...overrides,
  });
}

// ── Server helper ─────────────────────────────────────────────────────────────

function makeTestApp(db, callAI) {
  const app = express();
  app.use(express.json());
  app.use('/api', makeRouter({ db, callDeepSeekForQuestion: callAI, opts: { sessionAuth: stubSessionAuth } }));
  return app;
}

function startServer(app) {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      const close = () => new Promise(r => server.close(r));

      function req(method, path, body) {
        return new Promise((res, rej) => {
          const headers = { 'Content-Type': 'application/json' };
          const r = http.request(
            { hostname: '127.0.0.1', port, path, method, headers },
            (resp) => {
              let raw = '';
              resp.on('data', c => (raw += c));
              resp.on('end', () =>
                res({ status: resp.statusCode, headers: resp.headers, body: JSON.parse(raw || '{}') })
              );
            }
          );
          r.on('error', rej);
          if (body) r.write(JSON.stringify(body));
          r.end();
        });
      }

      resolve({ req, close });
    });
  });
}

const ROUTE = `/api/profiles/${PID}/question-answer`;

// ── Tests ─────────────────────────────────────────────────────────────────────

test('missing __session cookie → 401 MISSING_SESSION', async () => {
  const db  = makeMemoryDb();
  const app = express();
  app.use(express.json());
  app.use('/api', makeRouter({
    db,
    callDeepSeekForQuestion: async () => '',
    opts: {
      getSession: async () => { throw Object.assign(new Error(), { code: 'SESSION_REVOKED' }); },
      touchSession: async () => {},
    },
  }));

  const { req, close } = await startServer(app);
  const r = await req('POST', ROUTE, { qId: QID }); // no cookie sent

  assert.equal(r.status, 401);
  assert.equal(r.body.error, 'MISSING_SESSION');
  await close();
});

test('wrong profileId (not owned) → 404 PROFILE_NOT_FOUND', async () => {
  const db = makeMemoryDb();
  // profile NOT seeded → ownership check returns false
  seedEntitlement(db);
  db._store.set(QUESTION_KEY, { qId: QID, active: true, text: 'x', promptHint: 'y', category: 'z' });
  const { req, close } = await startServer(makeTestApp(db, async () => ''));

  const r = await req('POST', ROUTE, { qId: QID });

  assert.equal(r.status, 404);
  assert.equal(r.body.error, 'PROFILE_NOT_FOUND');
  await close();
});

test('missing qId → 400 MISSING_QID', async () => {
  const db = makeMemoryDb();
  seedBase(db);
  const { req, close } = await startServer(makeTestApp(db, async () => ''));

  const r = await req('POST', ROUTE, {}); // no qId

  assert.equal(r.status, 400);
  assert.equal(r.body.error, 'MISSING_QID');
  await close();
});

test('inactive / missing question → 404 QUESTION_NOT_FOUND', async () => {
  const db = makeMemoryDb();
  seedBase(db);
  seedEntitlement(db);
  db._store.set(QUESTION_KEY, { qId: QID, active: false, text: 'x', promptHint: 'y', category: 'z' }); // inactive

  const { req, close } = await startServer(makeTestApp(db, async () => ''));

  const r = await req('POST', ROUTE, { qId: QID });

  assert.equal(r.status, 404);
  assert.equal(r.body.error, 'QUESTION_NOT_FOUND');
  await close();
});

test('no entitlement → 403 ENTITLEMENT_REQUIRED', async () => {
  const db = makeMemoryDb();
  seedBase(db);
  // entitlement NOT seeded

  const { req, close } = await startServer(makeTestApp(db, async () => ''));

  const r = await req('POST', ROUTE, { qId: QID });

  assert.equal(r.status, 403);
  assert.equal(r.body.error, 'ENTITLEMENT_REQUIRED');
  await close();
});

test('expired entitlement → 403 ENTITLEMENT_EXPIRED', async () => {
  const db = makeMemoryDb();
  seedBase(db);
  seedEntitlement(db, { expiresAt: new Date(Date.now() - 10_000) });

  const { req, close } = await startServer(makeTestApp(db, async () => ''));

  const r = await req('POST', ROUTE, { qId: QID });

  assert.equal(r.status, 403);
  assert.equal(r.body.error, 'ENTITLEMENT_EXPIRED');
  await close();
});

test('revoked entitlement → 403 ENTITLEMENT_REQUIRED', async () => {
  const db = makeMemoryDb();
  seedBase(db);
  seedEntitlement(db, { status: 'revoked', revokedReason: 'refund' });

  const { req, close } = await startServer(makeTestApp(db, async () => ''));

  const r = await req('POST', ROUTE, { qId: QID });

  assert.equal(r.status, 403);
  assert.equal(r.body.error, 'ENTITLEMENT_REQUIRED');
  await close();
});

// ── Subscription-quota fallback (no permanent grant, active tuvi bundle
// subscription instead) ─────────────────────────────────────────────────────

function seedTuviSubscription(db, overrides = {}) {
  db._store.set(`users/${UID}/subscriptions/tuvi_answers`, {
    status: 'active', periodNumber: 1, usageThisPeriod: 0, quotaLimit: 10,
    currentPeriodStart: new Date(),
    currentPeriodEnd: new Date(Date.now() + 10_000),
    ...overrides,
  });
}

test('no entitlement but active tuvi subscription with quota → 200, consumes 1 unit', async () => {
  const db = makeMemoryDb();
  seedBase(db);
  seedTuviSubscription(db);

  const callAI = async () => 'Câu trả lời từ gói bundle.';
  const { req, close } = await startServer(makeTestApp(db, callAI));

  const r = await req('POST', ROUTE, { qId: QID });

  assert.equal(r.status, 200);
  assert.equal(r.body.source, 'paid');
  assert.equal(r.body.answer.text, 'Câu trả lời từ gói bundle.');

  const sub = db._get(`users/${UID}/subscriptions/tuvi_answers`);
  assert.equal(sub.usageThisPeriod, 1, 'one quota unit consumed for the new answer');
  await close();
});

test('no entitlement, subscription quota already exhausted → 403 QUOTA_EXCEEDED, no AI call', async () => {
  const db = makeMemoryDb();
  seedBase(db);
  seedTuviSubscription(db, { usageThisPeriod: 10, quotaLimit: 10 });

  let aiCalled = false;
  const { req, close } = await startServer(makeTestApp(db, async () => { aiCalled = true; return 'x'; }));

  const r = await req('POST', ROUTE, { qId: QID });

  assert.equal(r.status, 403);
  assert.equal(r.body.error, 'QUOTA_EXCEEDED');
  assert.equal(aiCalled, false);
  await close();
});

test('no entitlement, subscription expired → 403 ENTITLEMENT_REQUIRED (falls back to legacy error)', async () => {
  const db = makeMemoryDb();
  seedBase(db);
  seedTuviSubscription(db, { currentPeriodEnd: new Date(Date.now() - 10_000) });

  const { req, close } = await startServer(makeTestApp(db, async () => ''));
  const r = await req('POST', ROUTE, { qId: QID });

  assert.equal(r.status, 403);
  assert.equal(r.body.error, 'ENTITLEMENT_REQUIRED');
  await close();
});

test('subscription quota: cached (already-answered) question costs no quota', async () => {
  const db = makeMemoryDb();
  seedBase(db);
  seedTuviSubscription(db, { usageThisPeriod: 9, quotaLimit: 10 });
  db._store.set(PAID_ANSWER_KEY, {
    qId: QID, text: 'Đã trả lời từ trước.', status: 'done', analysisAsOf: new Date(),
  });

  let aiCalled = false;
  const { req, close } = await startServer(makeTestApp(db, async () => { aiCalled = true; return 'x'; }));

  const r = await req('POST', ROUTE, { qId: QID });

  assert.equal(r.status, 200);
  assert.equal(r.body.source, 'paid');
  assert.equal(aiCalled, false);

  const sub = db._get(`users/${UID}/subscriptions/tuvi_answers`);
  assert.equal(sub.usageThisPeriod, 9, 'cache hit must not touch quota');
  await close();
});

test('AI failure with subscription quota releases the consumed unit', async () => {
  const db = makeMemoryDb();
  seedBase(db);
  seedTuviSubscription(db, { usageThisPeriod: 3, quotaLimit: 10 });

  const callAI = async () => { throw new Error('boom'); };
  const { req, close } = await startServer(makeTestApp(db, callAI));

  const r = await req('POST', ROUTE, { qId: QID });

  assert.equal(r.status, 502);
  const sub = db._get(`users/${UID}/subscriptions/tuvi_answers`);
  assert.equal(sub.usageThisPeriod, 3, 'quota unit released after AI failure');
  await close();
});

test('permanent entitlement takes priority — never touches subscription quota even if present', async () => {
  const db = makeMemoryDb();
  seedBase(db);
  seedEntitlement(db);
  seedTuviSubscription(db, { usageThisPeriod: 0, quotaLimit: 10 });

  const callAI = async () => 'Câu trả lời.';
  const { req, close } = await startServer(makeTestApp(db, callAI));

  const r = await req('POST', ROUTE, { qId: QID });

  assert.equal(r.status, 200);
  const sub = db._get(`users/${UID}/subscriptions/tuvi_answers`);
  assert.equal(sub.usageThisPeriod, 0, 'legacy grant path must not consume subscription quota');
  await close();
});

test('bundle: first grant expired, second grant active → 200 source:paid', async () => {
  const db = makeMemoryDb();
  seedBase(db);
  // grantIndex 0: expired
  db._store.set(`users/${UID}/entitlements/pur1--0`, {
    capability: 'tuvi.questions.full', scopeType: 'profile', scopeId: PID,
    status: 'active', purchaseId: 'pur1', grantIndex: 0,
    grantedAt: new Date(), validFrom: null,
    expiresAt: new Date(Date.now() - 10_000), revokedReason: null,
  });
  // grantIndex 1: active, no expiry
  db._store.set(`users/${UID}/entitlements/pur1--1`, {
    capability: 'tuvi.questions.full', scopeType: 'profile', scopeId: PID,
    status: 'active', purchaseId: 'pur1', grantIndex: 1,
    grantedAt: new Date(), validFrom: null, expiresAt: null, revokedReason: null,
  });

  const callAI = async () => 'Bundle answer text.';
  const { req, close } = await startServer(makeTestApp(db, callAI));

  const r = await req('POST', ROUTE, { qId: QID });

  assert.equal(r.status, 200);
  assert.equal(r.body.status, 'done');
  assert.equal(r.body.source, 'paid');
  assert.equal(r.body.answer.text, 'Bundle answer text.');
  await close();
});

test('free-answer cache exists → 200 source:free, no AI call', async () => {
  const db = makeMemoryDb();
  seedBase(db);
  seedEntitlement(db);
  db._store.set(FREE_ANSWER_KEY, {
    qId: QID, text: 'Câu trả lời miễn phí.', analysisAsOf: new Date(), createdAt: new Date(),
  });

  let aiCalled = false;
  const callAI = async () => { aiCalled = true; return 'Should not be called.'; };
  const { req, close } = await startServer(makeTestApp(db, callAI));

  const r = await req('POST', ROUTE, { qId: QID });

  assert.equal(r.status, 200);
  assert.equal(r.body.status, 'done');
  assert.equal(r.body.source, 'free');
  assert.equal(r.body.answer.text, 'Câu trả lời miễn phí.');
  assert.equal(aiCalled, false, 'AI must not be called for cached free answer');
  await close();
});

test('paid-answer cache exists (status=done) → 200 source:paid, no AI call', async () => {
  const db = makeMemoryDb();
  seedBase(db);
  seedEntitlement(db);
  db._store.set(PAID_ANSWER_KEY, {
    qId: QID, status: 'done', text: 'Câu trả lời đã lưu.', analysisAsOf: new Date(),
    claimId: 'x', claimedAt: new Date(), expiresAt: new Date(),
    attemptCount: 1, source: 'paid', createdAt: new Date(), lastError: null,
  });

  let aiCalled = false;
  const callAI = async () => { aiCalled = true; return 'Should not be called.'; };
  const { req, close } = await startServer(makeTestApp(db, callAI));

  const r = await req('POST', ROUTE, { qId: QID });

  assert.equal(r.status, 200);
  assert.equal(r.body.status, 'done');
  assert.equal(r.body.source, 'paid');
  assert.equal(r.body.answer.text, 'Câu trả lời đã lưu.');
  assert.equal(aiCalled, false, 'AI must not be called for cached paid answer');
  await close();
});

test('lang omitted → defaults to "vi" passed to callDeepSeekForQuestion', async () => {
  const db = makeMemoryDb();
  seedBase(db);
  seedEntitlement(db);
  let capturedLang;
  const callAI = async (_q, _p, lang) => { capturedLang = lang; return 'text'; };
  const { req, close } = await startServer(makeTestApp(db, callAI));

  await req('POST', ROUTE, { qId: QID });
  assert.equal(capturedLang, 'vi');
  await close();
});

test('lang:"en" is passed through to callDeepSeekForQuestion', async () => {
  const db = makeMemoryDb();
  seedBase(db);
  seedEntitlement(db);
  let capturedLang;
  const callAI = async (_q, _p, lang) => { capturedLang = lang; return 'text'; };
  const { req, close } = await startServer(makeTestApp(db, callAI));

  await req('POST', ROUTE, { qId: QID, lang: 'en' });
  assert.equal(capturedLang, 'en');
  await close();
});

test('lang: unrecognized value falls back to "vi" (not passed through raw)', async () => {
  const db = makeMemoryDb();
  seedBase(db);
  seedEntitlement(db);
  let capturedLang;
  const callAI = async (_q, _p, lang) => { capturedLang = lang; return 'text'; };
  const { req, close } = await startServer(makeTestApp(db, callAI));

  await req('POST', ROUTE, { qId: QID, lang: 'fr' });
  assert.equal(capturedLang, 'vi');
  await close();
});

test('first paid call, AI succeeds → 200 source:paid, answer saved', async () => {
  const db = makeMemoryDb();
  seedBase(db);
  seedEntitlement(db);

  const callAI = async () => 'Đây là câu trả lời từ AI về sự nghiệp.';
  const { req, close } = await startServer(makeTestApp(db, callAI));

  const r = await req('POST', ROUTE, { qId: QID });

  assert.equal(r.status, 200);
  assert.equal(r.body.status, 'done');
  assert.equal(r.body.source, 'paid');
  assert.equal(r.body.answer.text, 'Đây là câu trả lời từ AI về sự nghiệp.');
  assert.equal(r.body.answer.qId, QID);

  const stored = db._get(PAID_ANSWER_KEY);
  assert.ok(stored, 'paid answer doc must exist');
  assert.equal(stored.status, 'done');
  assert.equal(stored.text, 'Đây là câu trả lời từ AI về sự nghiệp.');
  await close();
});

test('concurrent paid request while first is in flight → 202 + Retry-After: 3', async () => {
  const db = makeMemoryDb();
  seedBase(db);
  seedEntitlement(db);

  let signalAICalled;
  const aiCalledGate = new Promise(r => { signalAICalled = r; });
  let resolveAI;
  const aiGate = new Promise(r => { resolveAI = r; });
  const callAI = async () => { signalAICalled(); return aiGate; };

  const { req, close } = await startServer(makeTestApp(db, callAI));

  const p1 = req('POST', ROUTE, { qId: QID });
  await aiCalledGate; // wait until slot is claimed and AI is in flight

  const r2 = await req('POST', ROUTE, { qId: QID });

  assert.equal(r2.status, 202);
  assert.equal(r2.headers['retry-after'], '3');
  assert.equal(r2.body.status, 'processing');
  assert.equal(r2.body.retryAfter, 3);

  resolveAI('Câu trả lời đầy đủ.');
  const r1 = await p1;
  assert.equal(r1.status, 200);
  assert.equal(r1.body.answer.text, 'Câu trả lời đầy đủ.');

  await close();
});

test('AI timeout → 502 AI_TIMEOUT, slot marked failed', async () => {
  const db = makeMemoryDb();
  seedBase(db);
  seedEntitlement(db);

  const callAI = async () => {
    const err = new Error('timeout of 45000ms exceeded');
    err.code = 'ECONNABORTED';
    throw err;
  };
  const { req, close } = await startServer(makeTestApp(db, callAI));

  const r = await req('POST', ROUTE, { qId: QID });

  assert.equal(r.status, 502);
  assert.equal(r.body.error, 'AI_TIMEOUT');

  const stored = db._get(PAID_ANSWER_KEY);
  assert.equal(stored.status, 'failed');
  assert.equal(stored.lastError, 'AI_TIMEOUT');
  await close();
});

test('stale AI result — claimId stolen during AI call → 202', async () => {
  const db = makeMemoryDb();
  seedBase(db);
  seedEntitlement(db);

  const callAI = async () => {
    // Another process overwrites the claimId while AI is running
    const current = db._get(PAID_ANSWER_KEY);
    db._store.set(PAID_ANSWER_KEY, {
      ...current,
      claimId:      'stolen-claim',
      attemptCount: 2,
    });
    return 'Stale answer that must not be written.';
  };
  const { req, close } = await startServer(makeTestApp(db, callAI));

  const r = await req('POST', ROUTE, { qId: QID });

  assert.equal(r.status, 202, 'finalizePaidAnswer sees mismatch → 202');
  assert.equal(r.body.status, 'processing');

  const stored = db._get(PAID_ANSWER_KEY);
  assert.equal(stored.claimId, 'stolen-claim', 'new claim must survive');
  assert.equal(stored.attemptCount, 2);
  assert.equal(stored.text, undefined, 'stale text must not be written');
  await close();
});

test('exhausted: slot failed at MAX_ATTEMPTS → 409 AI_RETRY_EXHAUSTED', async () => {
  const db = makeMemoryDb();
  seedBase(db);
  seedEntitlement(db);
  // Pre-seed slot at max attempts
  db._store.set(PAID_ANSWER_KEY, {
    qId: QID, status: 'failed', attemptCount: PAID_MAX_ATTEMPTS,
    claimId: 'x', claimedAt: new Date(),
    expiresAt: new Date(Date.now() - 1000),
    lastError: 'AI_TIMEOUT', source: 'paid', createdAt: new Date(),
  });

  let aiCalled = false;
  const callAI = async () => { aiCalled = true; return 'Should not reach AI.'; };
  const { req, close } = await startServer(makeTestApp(db, callAI));

  const r = await req('POST', ROUTE, { qId: QID });

  assert.equal(r.status, 409);
  assert.equal(r.body.error, 'AI_RETRY_EXHAUSTED');
  assert.equal(r.body.lastError, 'AI_TIMEOUT');
  assert.equal(aiCalled, false, 'AI must not be called when exhausted');
  await close();
});

test('legacy subscription-derived entitlement (expiresAt: null) is rejected once subscription expires', async () => {
  const db = makeMemoryDb();
  seedBase(db);
  // Subscription expired in the past
  db._store.set(`users/${UID}/subscriptions/tuvi`, {
    status: 'active', periodNumber: 1, usageThisPeriod: 1, quotaLimit: 10,
    currentPeriodStart: new Date(Date.now() - 60 * 86400 * 1000),
    currentPeriodEnd: new Date(Date.now() - 10 * 86400 * 1000),
  });
  // Legacy subscription grant written with expiresAt: null
  seedEntitlement(db, { source: 'subscription', purchaseId: `bundle-profile-${PID}`, expiresAt: null });

  let aiCalled = false;
  const { req, close } = await startServer(makeTestApp(db, async () => { aiCalled = true; return 'secret'; }));

  const qRes = await req('POST', ROUTE, { qId: QID });
  assert.equal(qRes.status, 403);
  assert.equal(qRes.body.error, 'ENTITLEMENT_EXPIRED');
  assert.equal(aiCalled, false);

  const bRes = await req('GET', `/api/profiles/${PID}/reading-bundle`);
  assert.equal(bRes.status, 403);
  assert.equal(bRes.body.error, 'ENTITLEMENT_EXPIRED');
  await close();
});

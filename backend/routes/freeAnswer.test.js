'use strict';

const { test }   = require('node:test');
const assert     = require('node:assert/strict');
const http       = require('node:http');
const express    = require('express');
const { makeRouter } = require('./freeAnswer');

// ── In-memory Firestore double (same pattern as freeAnswerService.test.js) ────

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

// ── Test server factory ───────────────────────────────────────────────────────

const UID        = 'test_user';
const PID        = 'profile1';
const QID        = 'q_overview';
const PROFILE_KEY = `users/${UID}/profiles/${PID}`;
const ANSWER_KEY  = `users/${UID}/profiles/${PID}/answers/free_${QID}`;
const QUESTION_KEY = `preset_questions/${QID}`;

const stubSessionAuth = (req, _res, next) => {
  req.auth = { uid: UID, app_user_id: 'app-' + UID, session_id: 'sess-test' };
  next();
};

// Most tests exercise the answer state machine, not the identity gate, so
// they stub the gate open. Gate behavior itself is covered below with a real
// middleware instance ("identity gate" tests).
const stubVerifiedIdentity = (_req, _res, next) => next();

function seedDeps(db) {
  db._store.set(PROFILE_KEY, { birthday: '1990-01-01', gender: 'male' });
  db._store.set(QUESTION_KEY, {
    qId: QID, active: true, version: 1, order: 1,
    text: 'Điểm mạnh là gì?', promptHint: 'Phân tích cung Mệnh.',
    category: 'tổng_quan',
  });
}

function makeTestApp(db, callAI) {
  const app = express();
  app.use(express.json());
  const router = makeRouter({ db, callDeepSeekForQuestion: callAI, opts: { sessionAuth: stubSessionAuth, requireVerifiedIdentity: stubVerifiedIdentity } });
  app.use('/api', router);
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
          const options = {
            hostname: '127.0.0.1', port, path, method,
            headers: {
              'Content-Type': 'application/json',
            },
          };
          const r = http.request(options, (resp) => {
            let raw = '';
            resp.on('data', c => (raw += c));
            resp.on('end', () => {
              res({ status: resp.statusCode, headers: resp.headers, body: JSON.parse(raw || '{}') });
            });
          });
          r.on('error', rej);
          if (body) r.write(JSON.stringify(body));
          r.end();
        });
      }

      resolve({ req, close });
    });
  });
}

// ── Tests ─────────────────────────────────────────────────────────────────────

test('lang omitted → defaults to "vi" passed to callDeepSeekForQuestion', async () => {
  const db = makeMemoryDb();
  seedDeps(db);
  let capturedLang;
  const callAI = async (_q, _p, lang) => { capturedLang = lang; return 'text'; };
  const { req, close } = await startServer(makeTestApp(db, callAI));

  await req('POST', `/api/profiles/${PID}/free-answer`, { qId: QID });
  assert.equal(capturedLang, 'vi');
  await close();
});

test('lang:"en" is passed through to callDeepSeekForQuestion', async () => {
  const db = makeMemoryDb();
  seedDeps(db);
  let capturedLang;
  const callAI = async (_q, _p, lang) => { capturedLang = lang; return 'text'; };
  const { req, close } = await startServer(makeTestApp(db, callAI));

  await req('POST', `/api/profiles/${PID}/free-answer`, { qId: QID, lang: 'en' });
  assert.equal(capturedLang, 'en');
  await close();
});

test('first request: AI succeeds → 200 with done answer (not 202)', async () => {
  const db = makeMemoryDb();
  seedDeps(db);

  const callAI = async () => 'Đây là câu trả lời từ AI.';
  const { req, close } = await startServer(makeTestApp(db, callAI));

  const r = await req('POST', `/api/profiles/${PID}/free-answer`, { qId: QID });

  assert.equal(r.status, 200);
  assert.equal(r.body.status, 'done');
  assert.equal(r.body.answer.text, 'Đây là câu trả lời từ AI.');
  assert.equal(r.body.answer.qId, QID);

  // Slot must be done in db
  const stored = db._get(PROFILE_KEY);
  assert.equal(stored.freeSlot.status, 'done');
  assert.ok(db._get(ANSWER_KEY), 'answer doc must exist');

  await close();
});

test('idempotent: second request after done → 200 with cached answer', async () => {
  const db = makeMemoryDb();
  seedDeps(db);

  let callCount = 0;
  const callAI = async () => { callCount++; return 'Câu trả lời.'; };
  const { req, close } = await startServer(makeTestApp(db, callAI));

  await req('POST', `/api/profiles/${PID}/free-answer`, { qId: QID });
  const r = await req('POST', `/api/profiles/${PID}/free-answer`, { qId: QID });

  assert.equal(r.status, 200);
  assert.equal(r.body.status, 'done');
  assert.equal(callCount, 1, 'AI must only be called once');

  await close();
});

test('concurrent request while first is in flight → 202 + Retry-After: 3', async () => {
  const db = makeMemoryDb();
  seedDeps(db);

  // AI gate: signal when called, block until released
  let signalAICalled;
  const aiCalledGate = new Promise(r => { signalAICalled = r; });
  let resolveAI;
  const aiGate = new Promise(r => { resolveAI = r; });
  const callAI = async () => { signalAICalled(); return aiGate; };

  const { req, close } = await startServer(makeTestApp(db, callAI));

  // Request 1 — will hold connection while AI runs
  const p1 = req('POST', `/api/profiles/${PID}/free-answer`, { qId: QID });

  // Wait until AI has been invoked (slot is claimed and AI is awaited)
  await aiCalledGate;

  // Request 2 — arrives while slot is PROCESSING
  const r2 = await req('POST', `/api/profiles/${PID}/free-answer`, { qId: QID });

  assert.equal(r2.status, 202);
  assert.equal(r2.headers['retry-after'], '3');
  assert.equal(r2.body.status, 'processing');
  assert.equal(r2.body.retryAfter, 3);

  // Unblock AI, let request 1 finish
  resolveAI('Câu trả lời đầy đủ.');
  const r1 = await p1;

  assert.equal(r1.status, 200);
  assert.equal(r1.body.status, 'done');
  assert.equal(r1.body.answer.text, 'Câu trả lời đầy đủ.');

  await close();
});

test('AI timeout → 502 AI_TIMEOUT, slot marked failed', async () => {
  const db = makeMemoryDb();
  seedDeps(db);

  const callAI = async () => {
    const err = new Error('timeout of 45000ms exceeded');
    err.code = 'ECONNABORTED';
    throw err;
  };
  const { req, close } = await startServer(makeTestApp(db, callAI));

  const r = await req('POST', `/api/profiles/${PID}/free-answer`, { qId: QID });

  assert.equal(r.status, 502);
  assert.equal(r.body.error, 'AI_TIMEOUT');

  const stored = db._get(PROFILE_KEY);
  assert.equal(stored.freeSlot.status, 'failed');
  assert.equal(stored.freeSlot.lastError, 'AI_TIMEOUT');
  assert.ok(stored.freeSlot.failedAt instanceof Date || stored.freeSlot.failedAt);

  await close();
});

test('AI generic error → 502 AI_ERROR, slot marked failed', async () => {
  const db = makeMemoryDb();
  seedDeps(db);

  const callAI = async () => { throw new Error('DeepSeek returned 500'); };
  const { req, close } = await startServer(makeTestApp(db, callAI));

  const r = await req('POST', `/api/profiles/${PID}/free-answer`, { qId: QID });

  assert.equal(r.status, 502);
  assert.equal(r.body.error, 'AI_ERROR');
  assert.equal(db._get(PROFILE_KEY).freeSlot.status, 'failed');

  await close();
});

test('stale AI result — claimId stolen during AI call → 202, new claim unaffected', async () => {
  const db = makeMemoryDb();
  seedDeps(db);

  const callAI = async () => {
    // Simulate another claim overtaking the slot while AI runs
    const current = db._get(PROFILE_KEY);
    db._store.set(PROFILE_KEY, {
      ...current,
      freeSlot: { ...current.freeSlot, claimId: 'stolen-claim', attemptCount: 2 },
    });
    return 'Stale answer that must not be written';
  };
  const { req, close } = await startServer(makeTestApp(db, callAI));

  const r = await req('POST', `/api/profiles/${PID}/free-answer`, { qId: QID });

  // finalizeFreeAnswer sees claimId mismatch → written=false → route returns 202
  assert.equal(r.status, 202);
  assert.equal(r.body.status, 'processing');

  // New claim and its attemptCount must be intact
  const stored = db._get(PROFILE_KEY);
  assert.equal(stored.freeSlot.claimId, 'stolen-claim');
  assert.equal(stored.freeSlot.attemptCount, 2);

  // No answer doc must exist
  assert.equal(db._get(ANSWER_KEY), undefined);

  await close();
});

test('missing __session cookie → 401 MISSING_SESSION', async () => {
  const db = makeMemoryDb();
  seedDeps(db);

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
  const r = await req('POST', `/api/profiles/${PID}/free-answer`, { qId: QID });

  assert.equal(r.status, 401);
  assert.equal(r.body.error, 'MISSING_SESSION');

  await close();
});

test('wrong question → 409 WRONG_QUESTION with lockedQId', async () => {
  const db = makeMemoryDb();
  seedDeps(db);
  // Pre-seed a done slot locked to q_career
  db._store.set(PROFILE_KEY, {
    birthday: '1990-01-01', gender: 'male',
    freeSlot: {
      claimId: 'x', qId: 'q_career', status: 'done',
      claimedAt: new Date(), expiresAt: new Date(), answerId: 'free_q_career',
      attemptCount: 1, failedAt: null, lastError: null,
    },
  });

  const { req, close } = await startServer(makeTestApp(db, async () => ''));

  const r = await req('POST', `/api/profiles/${PID}/free-answer`, { qId: QID });

  assert.equal(r.status, 409);
  assert.equal(r.body.error, 'WRONG_QUESTION');
  assert.equal(r.body.lockedQId, 'q_career');

  await close();
});

test('account already used its free answer on another profile → 409 FREE_ANSWER_ALREADY_USED, no AI call', async () => {
  const db = makeMemoryDb();
  seedDeps(db);
  // Account-level claim recorded against a DIFFERENT profile
  db._store.set(`users/${UID}`, { freeAnswer: { profileId: 'other-profile', qId: 'q_career', claimedAt: new Date() } });

  let aiCalled = false;
  const { req, close } = await startServer(makeTestApp(db, async () => { aiCalled = true; return 'x'; }));
  const r = await req('POST', `/api/profiles/${PID}/free-answer`, { qId: QID });

  assert.equal(r.status, 409);
  assert.equal(r.body.error, 'FREE_ANSWER_ALREADY_USED');
  assert.equal(aiCalled, false);
  assert.equal(db._get(ANSWER_KEY), undefined);

  await close();
});

test('same profile but different qId after freeSlot wipe → 409 FREE_ANSWER_ALREADY_USED (reset attack)', async () => {
  const db = makeMemoryDb();
  seedDeps(db);
  // Attacker already claimed q_career on THIS profile, then wiped the
  // profile's freeSlot (e.g. direct Firestore write before rules lockdown).
  // The account-level marker must still refuse a different question.
  db._store.set(`users/${UID}`, { freeAnswer: { profileId: PID, qId: 'q_career', claimedAt: new Date() } });
  db._store.set(PROFILE_KEY, { birthday: '1990-01-01', gender: 'male' }); // freeSlot gone

  let aiCalled = false;
  const { req, close } = await startServer(makeTestApp(db, async () => { aiCalled = true; return 'x'; }));
  const r = await req('POST', `/api/profiles/${PID}/free-answer`, { qId: QID });

  assert.equal(r.status, 409);
  assert.equal(r.body.error, 'FREE_ANSWER_ALREADY_USED');
  assert.equal(aiCalled, false);

  await close();
});

test('successful claim records the account-level freeAnswer marker on the user doc', async () => {
  const db = makeMemoryDb();
  seedDeps(db);

  const { req, close } = await startServer(makeTestApp(db, async () => 'Luận giải.'));
  const r = await req('POST', `/api/profiles/${PID}/free-answer`, { qId: QID });

  assert.equal(r.status, 200);
  const userDoc = db._get(`users/${UID}`);
  assert.equal(userDoc.freeAnswer.profileId, PID);
  assert.equal(userDoc.freeAnswer.qId, QID);

  await close();
});

test('anonymous account receives the free answer without a Google/email gate', async () => {
  const db = makeMemoryDb();
  seedDeps(db);
  let aiCalled = false;
  const app = express();
  app.use(express.json());
  app.use('/api', makeRouter({
    db,
    firebaseAuth: { getUser: async () => { throw new Error('must not be called'); } },
    callDeepSeekForQuestion: async () => { aiCalled = true; return 'x'; },
    opts: { sessionAuth: stubSessionAuth },
  }));

  const { req, close } = await startServer(app);
  const r = await req('POST', `/api/profiles/${PID}/free-answer`, { qId: QID });

  assert.equal(r.status, 200);
  assert.equal(r.body.status, 'done');
  assert.equal(aiCalled, true);
  assert.equal(db._get(ANSWER_KEY).text, 'x');

  await close();
});

test('free-answer route does not require firebaseAuth', async () => {
  const db = makeMemoryDb();
  seedDeps(db);
  const app = express();
  app.use(express.json());
  app.use('/api', makeRouter({
    db,
    callDeepSeekForQuestion: async () => 'Luận giải đầy đủ.',
    opts: { sessionAuth: stubSessionAuth },
  }));

  const { req, close } = await startServer(app);
  const r = await req('POST', `/api/profiles/${PID}/free-answer`, { qId: QID });

  assert.equal(r.status, 200);
  assert.equal(r.body.status, 'done');

  await close();
});

test('two-call flow generates one complete 8-section bundle and returns the selected free section', async () => {
  const db = makeMemoryDb();
  seedDeps(db);
  const ids = ['q_overview','q_career','q_wealth','q_romance','q_fortune','q_growth','q_relations','q_action'];
  let bundleCalls = 0;
  const app = express();
  app.use(express.json());
  app.use('/api', makeRouter({
    db,
    callDeepSeekForQuestion:async () => { throw new Error('single-question AI must not run'); },
    callDeepSeekForReadingBundle:async () => {
      bundleCalls += 1;
      return Object.fromEntries(ids.map(id => [id, `Full bundle text for ${id}`]));
    },
    opts:{ sessionAuth:stubSessionAuth, requireVerifiedIdentity:stubVerifiedIdentity },
  }));
  const { req, close } = await startServer(app);
  const r = await req('POST', `/api/profiles/${PID}/free-answer`, { qId:QID });
  assert.equal(r.status, 200);
  assert.equal(r.body.answer.text, 'Full bundle text for q_overview');
  assert.equal(bundleCalls, 1);
  assert.equal(db._get(PROFILE_KEY).readingBundle.status, 'done');
  assert.equal(Object.keys(db._get(PROFILE_KEY).readingBundle.answers).length, 8);
  await close();
});

test('router does not intercept unrelated routes — GET /api/health falls through', async () => {
  const db = makeMemoryDb();
  const app = express();
  app.use(express.json());
  // health route mounted BEFORE our router
  app.get('/api/health', (_, res) => res.json({ ok: true }));
  app.use('/api', makeRouter({ db, callDeepSeekForQuestion: async () => '', opts: { sessionAuth: stubSessionAuth } }));

  const { req, close } = await startServer(app);
  const r = await req('GET', '/api/health', null);

  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);

  await close();
});

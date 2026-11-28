'use strict';

const { test } = require('node:test');
const assert   = require('node:assert/strict');
const http     = require('node:http');
const express  = require('express');
const { makeRouter } = require('./phongThuyAnalyze');

// ── In-memory Firestore double (same shape as subscriptionService.test.js) ───

function makeMemoryDb() {
  const store = new Map();

  function makeDocRef(path) {
    return {
      _path: path,
      get: async () => {
        const d = store.get(path);
        return { exists: d !== undefined, data: () => (d !== undefined ? { ...d } : undefined) };
      },
      set: async (data, opts) => {
        const base = (opts && opts.merge) ? (store.get(path) || {}) : {};
        store.set(path, { ...base, ...data });
      },
      update: async (data) => {
        store.set(path, { ...(store.get(path) || {}), ...data });
      },
      collection: (sub) => ({ doc: (id) => makeDocRef(`${path}/${sub}/${id}`) }),
    };
  }

  return {
    collection: (col) => ({ doc: (id) => makeDocRef(`${col}/${id}`) }),
    runTransaction: async (fn) => {
      const writes = [];
      const tx = {
        get:    async (ref) => ref.get(),
        set:    (ref, data, opts) => { writes.push({ type: 'set', ref, data, opts }); },
        update: (ref, data)       => { writes.push({ type: 'update', ref, data }); },
      };
      const result = await fn(tx);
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

const UID = 'test_user';
const SUB_PATH = `users/${UID}/subscriptions/phongthuy`;

function seedActiveSub(db, overrides = {}) {
  db._store.set(SUB_PATH, {
    status: 'active',
    periodNumber: 1,
    usageThisPeriod: 0,
    quotaLimit: 4,
    currentPeriodEnd: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000),
    ...overrides,
  });
}

const stubSessionAuth = (req, _res, next) => {
  req.auth = { uid: UID };
  next();
};

const POLYGON = [[10.0, 106.0], [10.001, 106.0], [10.001, 106.001]];

function makeTestApp(db, { analyzeLandGeometry, callDeepSeekLand, callDeepSeekHouse } = {}) {
  const app = express();
  app.use(express.json());
  const router = makeRouter({
    db,
    analyzeLandGeometry: analyzeLandGeometry ?? (() => ({ geometry: {}, score: 80, grade: 'A', gradeLabel: 'Tốt', rawScores: {} })),
    callDeepSeekLand: callDeepSeekLand ?? (async () => 'land reading'),
    DIRECTION_MEANINGS: { 'BẮC': { meaning: 'test' }, 'ĐÔNG': { meaning: 'test2' } },
    callDeepSeekHouse: callDeepSeekHouse ?? (async () => 'house reading'),
    headingToDirection: () => 'BẮC',
    DIRECTION_INFO: { 'BẮC': { trigram: '☵ Khảm' } },
    opts: { sessionAuth: stubSessionAuth },
  });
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
          const options = { hostname: '127.0.0.1', port, path, method, headers: { 'Content-Type': 'application/json' } };
          const r = http.request(options, (resp) => {
            let raw = '';
            resp.on('data', c => (raw += c));
            resp.on('end', () => res({ status: resp.statusCode, body: JSON.parse(raw || '{}') }));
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

// ── /api/land/analyze ─────────────────────────────────────────────────────

test('land/analyze: no subscription → 403 SUBSCRIPTION_REQUIRED, AI never called', async () => {
  let aiCalled = false;
  const db = makeMemoryDb();
  const { req, close } = await startServer(makeTestApp(db, { callDeepSeekLand: async () => { aiCalled = true; return 'x'; } }));

  const r = await req('POST', '/api/land/analyze', { polygon: POLYGON, heading: 90 });

  assert.equal(r.status, 403);
  assert.equal(r.body.error, 'SUBSCRIPTION_REQUIRED');
  assert.equal(aiCalled, false);
  await close();
});

test('land/analyze: active subscription with quota available → 200 with reading, usage incremented', async () => {
  const db = makeMemoryDb();
  seedActiveSub(db);
  const { req, close } = await startServer(makeTestApp(db));

  const r = await req('POST', '/api/land/analyze', { polygon: POLYGON, heading: 90 });

  assert.equal(r.status, 200);
  assert.equal(r.body.success, true);
  assert.equal(r.body.data.reading, 'land reading');
  assert.equal(db._get(SUB_PATH).usageThisPeriod, 1);
  await close();
});

test('land/analyze: quota already exhausted → 403 QUOTA_EXCEEDED', async () => {
  const db = makeMemoryDb();
  seedActiveSub(db, { usageThisPeriod: 4, quotaLimit: 4 });
  const { req, close } = await startServer(makeTestApp(db));

  const r = await req('POST', '/api/land/analyze', { polygon: POLYGON, heading: 90 });

  assert.equal(r.status, 403);
  assert.equal(r.body.error, 'QUOTA_EXCEEDED');
  assert.equal(db._get(SUB_PATH).usageThisPeriod, 4, 'must not increment past limit');
  await close();
});

test('land/analyze: expired period → 403 SUBSCRIPTION_REQUIRED', async () => {
  const db = makeMemoryDb();
  seedActiveSub(db, { currentPeriodEnd: new Date(Date.now() - 1000) });
  const { req, close } = await startServer(makeTestApp(db));

  const r = await req('POST', '/api/land/analyze', { polygon: POLYGON, heading: 90 });

  assert.equal(r.status, 403);
  assert.equal(r.body.error, 'SUBSCRIPTION_REQUIRED');
  await close();
});

test('land/analyze: missing polygon → 400 before quota is consumed', async () => {
  let aiCalled = false;
  const db = makeMemoryDb();
  seedActiveSub(db);
  const { req, close } = await startServer(makeTestApp(db, { callDeepSeekLand: async () => { aiCalled = true; return 'x'; } }));

  const r = await req('POST', '/api/land/analyze', { heading: 90 });

  assert.equal(r.status, 400);
  assert.equal(aiCalled, false);
  assert.equal(db._get(SUB_PATH).usageThisPeriod, 0, 'quota must not be spent on a validation failure');
  await close();
});

test('land/analyze: AI failure releases the consumed quota back', async () => {
  const db = makeMemoryDb();
  seedActiveSub(db, { usageThisPeriod: 2 });
  const failingAI = async () => { throw new Error('DeepSeek boom'); };
  const { req, close } = await startServer(makeTestApp(db, { callDeepSeekLand: failingAI }));

  const r = await req('POST', '/api/land/analyze', { polygon: POLYGON, heading: 90 });

  assert.equal(r.status, 500);
  assert.equal(db._get(SUB_PATH).usageThisPeriod, 2, 'usage must be released back to pre-call value');
  await close();
});

// ── /api/house/analyze ────────────────────────────────────────────────────

test('house/analyze: no subscription → 403 SUBSCRIPTION_REQUIRED, AI never called', async () => {
  let aiCalled = false;
  const db = makeMemoryDb();
  const { req, close } = await startServer(makeTestApp(db, { callDeepSeekHouse: async () => { aiCalled = true; return 'x'; } }));

  const r = await req('POST', '/api/house/analyze', { heading: 90, buildingType: 'nha_pho' });

  assert.equal(r.status, 403);
  assert.equal(r.body.error, 'SUBSCRIPTION_REQUIRED');
  assert.equal(aiCalled, false);
  await close();
});

test('house/analyze: active subscription with quota available → 200 with analysis, usage incremented', async () => {
  const db = makeMemoryDb();
  seedActiveSub(db);
  const { req, close } = await startServer(makeTestApp(db));

  const r = await req('POST', '/api/house/analyze', { heading: 90, buildingType: 'nha_pho' });

  assert.equal(r.status, 200);
  assert.equal(r.body.success, true);
  assert.equal(r.body.analysis, 'house reading');
  assert.equal(db._get(SUB_PATH).usageThisPeriod, 1);
  await close();
});

test('house/analyze: entitled but missing buildingType → 400, before quota is consumed', async () => {
  let aiCalled = false;
  const db = makeMemoryDb();
  seedActiveSub(db);
  const { req, close } = await startServer(makeTestApp(db, { callDeepSeekHouse: async () => { aiCalled = true; return 'x'; } }));

  const r = await req('POST', '/api/house/analyze', { heading: 90 });

  assert.equal(r.status, 400);
  assert.equal(aiCalled, false);
  assert.equal(db._get(SUB_PATH).usageThisPeriod, 0);
  await close();
});

test('house/analyze: AI failure releases the consumed quota back', async () => {
  const db = makeMemoryDb();
  seedActiveSub(db, { usageThisPeriod: 1 });
  const failingAI = async () => { throw new Error('DeepSeek boom'); };
  const { req, close } = await startServer(makeTestApp(db, { callDeepSeekHouse: failingAI }));

  const r = await req('POST', '/api/house/analyze', { heading: 90, buildingType: 'nha_pho' });

  assert.equal(r.status, 500);
  assert.equal(db._get(SUB_PATH).usageThisPeriod, 1, 'usage must be released back to pre-call value');
  await close();
});

// ── Nhà + Đất share one combined pool ──────────────────────────────────────

test('land/analyze and house/analyze consume from the SAME shared quota pool', async () => {
  const db = makeMemoryDb();
  seedActiveSub(db, { usageThisPeriod: 3, quotaLimit: 4 }); // 1 slot left, shared
  const { req, close } = await startServer(makeTestApp(db));

  const r1 = await req('POST', '/api/land/analyze', { polygon: POLYGON, heading: 90 });
  assert.equal(r1.status, 200, 'the last shared slot should still work for Đất');

  const r2 = await req('POST', '/api/house/analyze', { heading: 90, buildingType: 'nha_pho' });
  assert.equal(r2.status, 403, 'pool is now exhausted, so Nhà must be blocked too');
  assert.equal(r2.body.error, 'QUOTA_EXCEEDED');

  await close();
});

test('house/analyze: rejects non-numeric heading with 400 before consuming quota, accepts negative/string heading', async () => {
  const { headingToDirection } = require('../housePhongThuService');
  assert.equal(headingToDirection(-10), 'BẮC');
  assert.equal(headingToDirection('180'), 'NAM');
  assert.equal(headingToDirection(720), 'BẮC');

  const db = makeMemoryDb();
  seedActiveSub(db);
  let capturedHeading;
  const { req, close } = await startServer(makeTestApp(db, {
    callDeepSeekHouse: async (arg) => { capturedHeading = arg.heading; return 'ok'; },
  }));

  const bad = await req('POST', '/api/house/analyze', { heading: 'not-a-number', buildingType: 'single' });
  assert.equal(bad.status, 400);
  assert.equal(db._get(SUB_PATH).usageThisPeriod, 0, 'bad heading must not burn quota');

  const good = await req('POST', '/api/house/analyze', { heading: '-15', buildingType: 'single' });
  assert.equal(good.status, 200);
  assert.strictEqual(capturedHeading, -15);
  await close();
});

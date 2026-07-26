'use strict';

const { test }   = require('node:test');
const assert     = require('node:assert/strict');
const http       = require('node:http');
const express    = require('express');
const { makeRouter } = require('./subscriptionStatus');

function makeMemoryDb() {
  const store = new Map();

  function makeDocRef(path) {
    return {
      collection: (sub) => ({ doc: (id) => makeDocRef(`${path}/${sub}/${id}`) }),
      get: async () => {
        const d = store.get(path);
        return { exists: d !== undefined, data: () => (d !== undefined ? { ...d } : undefined) };
      },
    };
  }

  return {
    collection: (col) => ({ doc: (id) => makeDocRef(`${col}/${id}`) }),
    _store: store,
  };
}

const UID = 'test_uid';

const stubSessionAuth = (req, _res, next) => {
  req.auth = { uid: UID };
  next();
};

function makeTestApp(db) {
  const app = express();
  app.use(express.json());
  app.use('/api', makeRouter({ db, opts: { sessionAuth: stubSessionAuth } }));
  return app;
}

function startServer(app) {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      const close = () => new Promise(r => server.close(r));
      function get(path) {
        return new Promise((res, rej) => {
          http.get({ hostname: '127.0.0.1', port, path }, (resp) => {
            let raw = '';
            resp.on('data', c => (raw += c));
            resp.on('end', () => res({ status: resp.statusCode, body: JSON.parse(raw || '{}') }));
          }).on('error', rej);
        });
      }
      resolve({ get, close });
    });
  });
}

test('GET /subscriptions/:key/status: invalid key -> 400', async () => {
  const db = makeMemoryDb();
  const { get, close } = await startServer(makeTestApp(db));
  const r = await get('/api/subscriptions/bogus/status');
  assert.equal(r.status, 400);
  assert.equal(r.body.error, 'INVALID_SUBSCRIPTION_KEY');
  await close();
});

test('GET /subscriptions/:key/status: no subscription doc -> isActive false, zeroed fields', async () => {
  const db = makeMemoryDb();
  const { get, close } = await startServer(makeTestApp(db));
  const r = await get('/api/subscriptions/tuvi/status');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, {
    isActive: false, periodNumber: 0, usageThisPeriod: 0, quotaLimit: 0, currentPeriodEnd: null,
  });
  await close();
});

test('GET /subscriptions/:key/status: active subscription -> reflects stored fields', async () => {
  const db = makeMemoryDb();
  const periodEnd = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000);
  db._store.set(`users/${UID}/subscriptions/phongthuy`, {
    status: 'active', periodNumber: 2, usageThisPeriod: 3, quotaLimit: 4, currentPeriodEnd: periodEnd,
  });
  const { get, close } = await startServer(makeTestApp(db));
  const r = await get('/api/subscriptions/phongthuy/status');
  assert.equal(r.status, 200);
  assert.equal(r.body.isActive, true);
  assert.equal(r.body.periodNumber, 2);
  assert.equal(r.body.usageThisPeriod, 3);
  assert.equal(r.body.quotaLimit, 4);
  assert.equal(r.body.currentPeriodEnd, periodEnd.toISOString());
  await close();
});

test('GET /subscriptions/:key/status: expired period -> isActive false', async () => {
  const db = makeMemoryDb();
  db._store.set(`users/${UID}/subscriptions/tuvi`, {
    status: 'active', periodNumber: 1, usageThisPeriod: 4, quotaLimit: 4,
    currentPeriodEnd: new Date(Date.now() - 1000),
  });
  const { get, close } = await startServer(makeTestApp(db));
  const r = await get('/api/subscriptions/tuvi/status');
  assert.equal(r.status, 200);
  assert.equal(r.body.isActive, false);
  await close();
});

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
      update: async (patch) => {
        store.set(path, { ...(store.get(path) || {}), ...patch });
      },
    };
  }

  return {
    collection: (col) => ({
      doc: (id) => makeDocRef(`${col}/${id}`),
      where: () => ({ limit: () => ({ get: async () => ({ docs: [] }) }) }),
    }),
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

test('GET /subscriptions/summary and POST /subscriptions/cancel schedule cancel_at_period_end without immediate revocation', async () => {
  const db = makeMemoryDb();
  const periodEnd = new Date(Date.now() + 20 * 24 * 60 * 60 * 1000);
  db._store.set(`users/${UID}/subscriptions/tuvi`, {
    status: 'active', periodNumber: 1, usageThisPeriod: 2, quotaLimit: 10,
    currentPeriodEnd: periodEnd, stripeSubscriptionId: 'sub_live_123', cancelAtPeriodEnd: false,
  });
  db._store.set(`users/${UID}/subscriptions/phongthuy`, {
    status: 'active', periodNumber: 1, usageThisPeriod: 1, quotaLimit: 4,
    currentPeriodEnd: periodEnd, stripeSubscriptionId: 'sub_live_123', cancelAtPeriodEnd: false,
  });

  const stripeCalls = [];
  const fakeStripe = {
    subscriptions: {
      update: async (id, body) => { stripeCalls.push({ id, body }); return { id, cancel_at_period_end: true }; },
    },
  };

  const app = express();
  app.use(express.json());
  app.use('/api', makeRouter({ db, stripe: fakeStripe, opts: { sessionAuth: stubSessionAuth } }));
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const req = (method, path) => new Promise((res, rej) => {
    const r = http.request({ hostname: '127.0.0.1', port, path, method, headers: { 'Content-Type': 'application/json' } }, resp => {
      let raw = ''; resp.on('data', c => raw += c); resp.on('end', () => res({ status: resp.statusCode, body: JSON.parse(raw || '{}') }));
    });
    r.on('error', rej);
    r.end();
  });

  try {
    const before = await req('GET', '/api/subscriptions/summary');
    assert.equal(before.status, 200);
    assert.equal(before.body.isPaid, true);
    assert.equal(before.body.cancelAtPeriodEnd, false);
    assert.equal(before.body.canCancel, true);
    assert.equal(before.body.tuvi.quotaLimit, 10);
    assert.equal(before.body.phongthuy.quotaLimit, 4);

    const cancel = await req('POST', '/api/subscriptions/cancel');
    assert.equal(cancel.status, 200);
    assert.equal(cancel.body.cancelAtPeriodEnd, true);
    assert.deepEqual(stripeCalls, [{ id: 'sub_live_123', body: { cancel_at_period_end: true } }]);

    // Both docs MUST stay status: 'active' until periodEnd
    assert.equal(db._store.get(`users/${UID}/subscriptions/tuvi`).status, 'active');
    assert.equal(db._store.get(`users/${UID}/subscriptions/tuvi`).cancelAtPeriodEnd, true);
    assert.equal(db._store.get(`users/${UID}/subscriptions/phongthuy`).status, 'active');
    assert.equal(db._store.get(`users/${UID}/subscriptions/phongthuy`).cancelAtPeriodEnd, true);

    const after = await req('GET', '/api/subscriptions/summary');
    assert.equal(after.body.isPaid, true, 'user retains access until end of paid period');
    assert.equal(after.body.cancelAtPeriodEnd, true);
    assert.equal(after.body.canCancel, false);
    assert.equal(after.body.freeAnswer, null);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('GET /subscriptions/summary returns freeAnswer { profileId, qId } when claimed', async () => {
  const db = makeMemoryDb();
  db._store.set(`users/${UID}`, {
    freeAnswer: { profileId: 'current', qId: 'q_overview', claimedAt: new Date() },
  });
  const { get, close } = await startServer(makeTestApp(db));
  const r = await get('/api/subscriptions/summary');
  assert.equal(r.status, 200);
  assert.equal(r.body.isPaid, false);
  assert.deepEqual(r.body.freeAnswer, { profileId: 'current', qId: 'q_overview' });
  await close();
});

'use strict';

const { test }   = require('node:test');
const assert     = require('node:assert/strict');
const { makeDistributedRateLimiter } = require('./distributedRateLimit');

// ── In-memory Firestore double (transaction-capable) ──────────────────────────

function makeMemoryDb() {
  const store = new Map();

  function makeDocRef(path) {
    return {
      _path: path,
      get: async () => {
        const d = store.get(path);
        return { exists: d !== undefined, data: () => (d !== undefined ? { ...d } : undefined) };
      },
    };
  }

  return {
    collection: (col) => ({ doc: (id) => makeDocRef(`${col}/${id}`) }),
    runTransaction: async (fn) => {
      const writes = [];
      const tx = {
        get: async (ref) => ref.get(),
        set:    (ref, data) => { writes.push({ path: ref._path, data }); },
        update: (ref, data) => { writes.push({ path: ref._path, data, merge: true }); },
      };
      const result = await fn(tx);
      for (const w of writes) {
        const base = w.merge ? (store.get(w.path) || {}) : {};
        store.set(w.path, { ...base, ...w.data });
      }
      return result;
    },
    _store: store,
  };
}

function makeReqRes(key) {
  const req = { headers: {} };
  const res = {
    _status: null, _json: null, _headers: {},
    status(code) { this._status = code; return this; },
    json(body)   { this._json = body; return this; },
    set(name, val) { this._headers[name] = val; },
  };
  return { req, res };
}

test('distributedRateLimiter: allows requests under the limit', async () => {
  const db = makeMemoryDb();
  const limiter = makeDistributedRateLimiter({ db, windowMs: 60000, max: 3, keyFn: () => 'ip1' });
  const { req, res } = makeReqRes();

  let nextCalled = 0;
  for (let i = 0; i < 3; i++) {
    await limiter(req, res, () => { nextCalled++; });
  }
  assert.equal(nextCalled, 3);
  assert.equal(res._status, null);
});

test('distributedRateLimiter: blocks the request that exceeds max, returns 429 + Retry-After', async () => {
  const db = makeMemoryDb();
  const limiter = makeDistributedRateLimiter({ db, windowMs: 60000, max: 2, keyFn: () => 'ip1', errorCode: 'FOO_LIMITED' });

  const calls = [];
  for (let i = 0; i < 3; i++) {
    const { req, res } = makeReqRes();
    await limiter(req, res, () => calls.push('next'));
    calls.push(res._status || 'ok');
  }

  assert.deepEqual(calls, ['next', 'ok', 'next', 'ok', 429]);
});

test('distributedRateLimiter: 429 response body has the configured errorCode', async () => {
  const db = makeMemoryDb();
  const limiter = makeDistributedRateLimiter({ db, windowMs: 60000, max: 1, keyFn: () => 'ip1', errorCode: 'FOO_LIMITED' });

  await limiter(makeReqRes().req, makeReqRes().res, () => {});
  const { req, res } = makeReqRes();
  await limiter(req, res, () => {});

  assert.equal(res._status, 429);
  assert.equal(res._json.error, 'FOO_LIMITED');
  assert.ok(res._headers['Retry-After']);
});

test('distributedRateLimiter: different keys are tracked independently', async () => {
  const db = makeMemoryDb();
  const limiter = makeDistributedRateLimiter({ db, windowMs: 60000, max: 1, keyFn: (req) => req.ip });

  const { req: req1, res: res1 } = makeReqRes();
  req1.ip = 'ip1';
  await limiter(req1, res1, () => {});
  await limiter(req1, res1, () => {}); // 2nd call for ip1 — should block
  assert.equal(res1._status, 429);

  const { req: req2, res: res2 } = makeReqRes();
  req2.ip = 'ip2';
  let nextCalled = false;
  await limiter(req2, res2, () => { nextCalled = true; });
  assert.equal(nextCalled, true, 'a different key must not be affected by ip1 hitting its limit');
});

test('distributedRateLimiter: keyFn returning falsy skips limiting entirely', async () => {
  const db = makeMemoryDb();
  const limiter = makeDistributedRateLimiter({ db, windowMs: 60000, max: 1, keyFn: () => null });

  let nextCalled = 0;
  for (let i = 0; i < 5; i++) {
    const { req, res } = makeReqRes();
    await limiter(req, res, () => { nextCalled++; });
  }
  assert.equal(nextCalled, 5);
});

test('distributedRateLimiter: window resets after resetAt has passed', async () => {
  const db = makeMemoryDb();
  const limiter = makeDistributedRateLimiter({ db, windowMs: 10, max: 1, keyFn: () => 'ip1' });

  const { req: r1, res: s1 } = makeReqRes();
  await limiter(r1, s1, () => {});
  const { req: r2, res: s2 } = makeReqRes();
  await limiter(r2, s2, () => {});
  assert.equal(s2._status, 429, 'second immediate call within window is blocked');

  await new Promise((resolve) => setTimeout(resolve, 20));

  const { req: r3, res: s3 } = makeReqRes();
  let nextCalled = false;
  await limiter(r3, s3, () => { nextCalled = true; });
  assert.equal(nextCalled, true, 'call after window expiry must be allowed again');
});

test('distributedRateLimiter: Firestore transaction throwing fails open (calls next)', async () => {
  const db = {
    collection: () => ({ doc: () => ({}) }),
    runTransaction: async () => { throw new Error('Firestore unavailable'); },
  };
  const limiter = makeDistributedRateLimiter({ db, windowMs: 60000, max: 1, keyFn: () => 'ip1', log: { warn: () => {} } });

  const { req, res } = makeReqRes();
  let nextCalled = false;
  await limiter(req, res, () => { nextCalled = true; });
  assert.equal(nextCalled, true, 'a Firestore error must not block the request');
  assert.equal(res._status, null);
});

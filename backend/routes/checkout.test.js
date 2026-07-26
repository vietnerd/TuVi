'use strict';

const { test }       = require('node:test');
const assert         = require('node:assert/strict');
const http           = require('node:http');
const express        = require('express');
const bodyParser     = require('body-parser');
const { makeRouter, FLOW_VERSION } = require('./checkout');

function makeMemoryDb() {
  const store = new Map();

  function makeColRef(colPath, filters = []) {
    return {
      doc: (id) => makeDocRef(`${colPath}/${id}`),
      where(field, op, val) { return makeColRef(colPath, [...filters, { field, op, val }]); },
      async get() {
        const prefix = colPath + '/';
        const docs = [];
        for (const [k, v] of store) {
          if (!k.startsWith(prefix)) continue;
          if (k.slice(prefix.length).includes('/')) continue;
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

  function makeDocRef(path) {
    return {
      _path:      path,
      collection: (sub) => makeColRef(`${path}/${sub}`),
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
    };
  }

  return {
    collection: (col) => makeColRef(col),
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

const UID     = 'uid_checkout';
const PID     = 'profile_checkout';
const PRODUCT = 'tuvi.questions.full';
const GRANTS  = [{ capability: 'tuvi.questions.full', scopeType: 'profile', scopeParam: 'profileId' }];

const stubSessionAuth = (req, _res, next) => {
  req.auth = { uid: UID, app_user_id: 'app-' + UID, session_id: 'sess-test' };
  next();
};
const stubVerifiedIdentity = (req, _res, next) => {
  req.auth.email = 'payer@example.com';
  next();
};

function seedProfile(db) {
  db._store.set(`users/${UID}/profiles/${PID}`, { birthday: '1990-01-01' });
}

function seedProduct(db, overrides = {}) {
  db._store.set(`products/${PRODUCT}`, {
    productId: PRODUCT,
    status:    'active',
    grants:    GRANTS,
    pricing: {
      usd: { enabled: true, amountMinor: 999 },
      vnd: { enabled: true, amountMinor: 99000 },
    },
    ...overrides,
  });
}

function makeStripeStub(capture) {
  return {
    checkout: {
      sessions: {
        create: async (args) => {
          capture.args = args;
          return { id: 'cs_test_123', url: 'https://stripe.test/session' };
        },
      },
    },
  };
}

function startServer({ db, stripe, opts = {}, realAuth = false }) {
  const app = express();
  app.use(bodyParser.json());
  app.use('/api', makeRouter({
    db,
    firebaseAuth: {},
    stripe,
    opts: realAuth
      ? {
          getSession: async () => { throw Object.assign(new Error(), { code: 'SESSION_REVOKED' }); },
          touchSession: async () => {},
          ...opts,
        }
      : { sessionAuth: stubSessionAuth, requireVerifiedIdentity: stubVerifiedIdentity, ...opts },
  }));
  const server = http.createServer(app);
  server.listen(0);
  return server;
}

function closeServer(server) {
  return new Promise(resolve => server.close(resolve));
}

function post(server, path, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const addr = server.address();
    const data = JSON.stringify(body);
    const req = http.request({
      hostname: '127.0.0.1',
      port:     addr.port,
      path,
      method:   'POST',
      headers: {
        'Content-Type':   'application/json',
        'Content-Length': Buffer.byteLength(data),
        ...headers,
      },
    }, (res) => {
      let raw = '';
      res.on('data', c => { raw += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(raw || '{}') }));
    });
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

async function withZaloEnv(fn) {
  const oldAppId = process.env.ZALOPAY_APP_ID;
  const oldKey1  = process.env.ZALOPAY_KEY1;
  process.env.ZALOPAY_APP_ID = 'app-test';
  process.env.ZALOPAY_KEY1   = 'key-test';
  try {
    return await fn();
  } finally {
    if (oldAppId === undefined) delete process.env.ZALOPAY_APP_ID;
    else process.env.ZALOPAY_APP_ID = oldAppId;
    if (oldKey1 === undefined) delete process.env.ZALOPAY_KEY1;
    else process.env.ZALOPAY_KEY1 = oldKey1;
  }
}

test('POST /checkout/stripe/session: happy path returns url and updates providerCheckoutId', async () => {
  const db = makeMemoryDb();
  seedProfile(db);
  seedProduct(db);
  const capture = {};
  const server = startServer({ db, stripe: makeStripeStub(capture) });
  try {
    // Origin header is spoofed here on purpose — the redirect URL must come
    // from a fixed server config value (APP_BASE_URL), never reflect this.
    const res = await post(server, '/api/checkout/stripe/session', { profileId: PID }, { Origin: 'https://attacker.example' });

    assert.equal(res.status, 200);
    assert.equal(res.body.url, 'https://stripe.test/session');
    assert.ok(typeof res.body.purchaseId === 'string');

    const purchase = db._get(`purchases/${res.body.purchaseId}`);
    assert.equal(purchase.status, 'pending');
    assert.equal(purchase.gateway, 'stripe');
    assert.equal(purchase.uid, UID);
    assert.equal(purchase.profileId, PID);
    assert.equal(purchase.payerEmail, 'payer@example.com');
    assert.equal(purchase.providerCheckoutId, 'cs_test_123');

    assert.deepEqual(capture.args.metadata, {
      purchaseId: res.body.purchaseId,
      flowVersion: FLOW_VERSION,
    });
    assert.equal(capture.args.metadata.uid, undefined);
    assert.equal(capture.args.metadata.profileId, undefined);
    assert.equal(capture.args.metadata.amountMinor, undefined);
    assert.equal(capture.args.metadata.grantsSnapshot, undefined);
    assert.equal(capture.args.success_url, 'https://tuviai.net/app?payment=success', 'must use the fixed server config value, not the spoofed Origin header');
    assert.equal(capture.args.cancel_url, 'https://tuviai.net/app');
  } finally {
    await closeServer(server);
  }
});

test('POST /checkout/stripe/session: unverified identity -> 403 and creates no purchase', async () => {
  const db = makeMemoryDb();
  seedProfile(db);
  seedProduct(db);
  const server = startServer({
    db,
    stripe: makeStripeStub({}),
    opts: { requireVerifiedIdentity: (_req, res) => res.status(403).json({ error: 'EMAIL_VERIFICATION_REQUIRED' }) },
  });
  try {
    const res = await post(server, '/api/checkout/stripe/session', { profileId: PID });
    assert.equal(res.status, 403);
    assert.equal(res.body.error, 'EMAIL_VERIFICATION_REQUIRED');
    assert.equal([...db._store.keys()].some(k => k.startsWith('purchases/')), false);
  } finally {
    await closeServer(server);
  }
});

test('POST /checkout/stripe/session: missing profileId -> 400 MISSING_FIELDS', async () => {
  const db = makeMemoryDb();
  const server = startServer({ db, stripe: makeStripeStub({}) });
  try {
    const res = await post(server, '/api/checkout/stripe/session', {});
    assert.equal(res.status, 400);
    assert.equal(res.body.error, 'MISSING_FIELDS');
  } finally {
    await closeServer(server);
  }
});

test('POST /checkout/stripe/session: profile not owned -> 404 NOT_FOUND', async () => {
  const db = makeMemoryDb();
  seedProduct(db);
  const server = startServer({ db, stripe: makeStripeStub({}) });
  try {
    const res = await post(server, '/api/checkout/stripe/session', { profileId: PID });
    assert.equal(res.status, 404);
    assert.equal(res.body.error, 'NOT_FOUND');
  } finally {
    await closeServer(server);
  }
});

test('POST /checkout/stripe/session: product not purchasable -> 409 PRODUCT_NOT_PURCHASABLE', async () => {
  const db = makeMemoryDb();
  seedProfile(db);
  seedProduct(db, { pricing: { usd: { enabled: false, amountMinor: 999 } } });
  const server = startServer({ db, stripe: makeStripeStub({}) });
  try {
    const res = await post(server, '/api/checkout/stripe/session', { profileId: PID });
    assert.equal(res.status, 409);
    assert.equal(res.body.error, 'PRODUCT_NOT_PURCHASABLE');
  } finally {
    await closeServer(server);
  }
});

test('POST /checkout/stripe/session: missing Stripe config -> 503 STRIPE_NOT_CONFIGURED', async () => {
  const db = makeMemoryDb();
  const server = startServer({ db, stripe: null });
  try {
    const res = await post(server, '/api/checkout/stripe/session', { profileId: PID });
    assert.equal(res.status, 503);
    assert.equal(res.body.error, 'STRIPE_NOT_CONFIGURED');
  } finally {
    await closeServer(server);
  }
});

test('POST /checkout/stripe/session: missing __session cookie -> 401 MISSING_SESSION', async () => {
  const db = makeMemoryDb();
  const server = startServer({ db, stripe: makeStripeStub({}), realAuth: true });
  try {
    const res = await post(server, '/api/checkout/stripe/session', { profileId: PID });
    assert.equal(res.status, 401);
    assert.equal(res.body.error, 'MISSING_SESSION');
  } finally {
    await closeServer(server);
  }
});

test('POST /checkout/zalopay/order: happy path returns orderUrl and updates providerCheckoutId', async () => {
  await withZaloEnv(async () => {
    const db = makeMemoryDb();
    seedProfile(db);
    seedProduct(db);
    let captured;
    const server = startServer({
      db,
      stripe: null,
      opts: {
        createZaloPayOrder: async (args) => {
          captured = args;
          return { appTransId: '20260702_abc', orderUrl: 'https://zalopay.test/order' };
        },
      },
    });
    try {
      const res = await post(server, '/api/checkout/zalopay/order', { profileId: PID });

      assert.equal(res.status, 200);
      assert.equal(res.body.orderUrl, 'https://zalopay.test/order');
      assert.ok(typeof res.body.purchaseId === 'string');

      const purchase = db._get(`purchases/${res.body.purchaseId}`);
      assert.equal(purchase.gateway, 'zalopay');
      assert.equal(purchase.priceSnapshot.currency, 'vnd');
      assert.equal(purchase.payerEmail, 'payer@example.com');
      assert.equal(purchase.providerCheckoutId, '20260702_abc');

      assert.equal(captured.uid, UID);
      assert.equal(captured.purchaseId, res.body.purchaseId);
      assert.equal(captured.amountMinor, 99000);
      assert.equal(captured.appId, 'app-test');
      assert.equal(captured.key1, 'key-test');
    } finally {
      await closeServer(server);
    }
  });
});

test('POST /checkout/zalopay/order: unverified identity -> 403 and creates no purchase', async () => {
  await withZaloEnv(async () => {
    const db = makeMemoryDb();
    seedProfile(db);
    seedProduct(db);
    const server = startServer({
      db,
      stripe: null,
      opts: {
        requireVerifiedIdentity: (_req, res) => res.status(403).json({ error: 'EMAIL_VERIFICATION_REQUIRED' }),
        createZaloPayOrder: async () => ({}),
      },
    });
    try {
      const res = await post(server, '/api/checkout/zalopay/order', { profileId: PID });
      assert.equal(res.status, 403);
      assert.equal(res.body.error, 'EMAIL_VERIFICATION_REQUIRED');
      assert.equal([...db._store.keys()].some(k => k.startsWith('purchases/')), false);
    } finally {
      await closeServer(server);
    }
  });
});

test('POST /checkout/zalopay/order: missing profileId -> 400 MISSING_FIELDS', async () => {
  await withZaloEnv(async () => {
    const db = makeMemoryDb();
    const server = startServer({ db, stripe: null, opts: { createZaloPayOrder: async () => ({}) } });
    try {
      const res = await post(server, '/api/checkout/zalopay/order', {});
      assert.equal(res.status, 400);
      assert.equal(res.body.error, 'MISSING_FIELDS');
    } finally {
      await closeServer(server);
    }
  });
});

test('POST /checkout/zalopay/order: profile not owned -> 404 NOT_FOUND', async () => {
  await withZaloEnv(async () => {
    const db = makeMemoryDb();
    seedProduct(db);
    const server = startServer({ db, stripe: null, opts: { createZaloPayOrder: async () => ({}) } });
    try {
      const res = await post(server, '/api/checkout/zalopay/order', { profileId: PID });
      assert.equal(res.status, 404);
      assert.equal(res.body.error, 'NOT_FOUND');
    } finally {
      await closeServer(server);
    }
  });
});

test('POST /checkout/zalopay/order: product not purchasable -> 409 PRODUCT_NOT_PURCHASABLE', async () => {
  await withZaloEnv(async () => {
    const db = makeMemoryDb();
    seedProfile(db);
    seedProduct(db, { pricing: { vnd: { enabled: false, amountMinor: 99000 } } });
    const server = startServer({ db, stripe: null, opts: { createZaloPayOrder: async () => ({}) } });
    try {
      const res = await post(server, '/api/checkout/zalopay/order', { profileId: PID });
      assert.equal(res.status, 409);
      assert.equal(res.body.error, 'PRODUCT_NOT_PURCHASABLE');
    } finally {
      await closeServer(server);
    }
  });
});

test('POST /checkout/zalopay/order: missing ZaloPay config -> 503 ZALOPAY_NOT_CONFIGURED', async () => {
  const oldAppId = process.env.ZALOPAY_APP_ID;
  const oldKey1  = process.env.ZALOPAY_KEY1;
  delete process.env.ZALOPAY_APP_ID;
  delete process.env.ZALOPAY_KEY1;
  const db = makeMemoryDb();
  const server = startServer({ db, stripe: null, opts: { createZaloPayOrder: async () => ({}) } });
  try {
    const res = await post(server, '/api/checkout/zalopay/order', { profileId: PID });
    assert.equal(res.status, 503);
    assert.equal(res.body.error, 'ZALOPAY_NOT_CONFIGURED');
  } finally {
    if (oldAppId === undefined) delete process.env.ZALOPAY_APP_ID;
    else process.env.ZALOPAY_APP_ID = oldAppId;
    if (oldKey1 === undefined) delete process.env.ZALOPAY_KEY1;
    else process.env.ZALOPAY_KEY1 = oldKey1;
    await closeServer(server);
  }
});

test('POST /checkout/zalopay/order: missing __session cookie -> 401 MISSING_SESSION', async () => {
  await withZaloEnv(async () => {
    const db = makeMemoryDb();
    const server = startServer({
      db,
      stripe: null,
      realAuth: true,
      opts: { createZaloPayOrder: async () => ({}) },
    });
    try {
      const res = await post(server, '/api/checkout/zalopay/order', { profileId: PID });
      assert.equal(res.status, 401);
      assert.equal(res.body.error, 'MISSING_SESSION');
    } finally {
      await closeServer(server);
    }
  });
});

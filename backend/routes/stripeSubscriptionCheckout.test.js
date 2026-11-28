'use strict';

const { test }   = require('node:test');
const assert     = require('node:assert/strict');
const http       = require('node:http');
const express    = require('express');
const bodyParser = require('body-parser');
const { makeRouter } = require('./stripeSubscriptionCheckout');

function makeMemoryDb() {
  const store = new Map();

  function makeDocRef(path) {
    return {
      _path: path,
      collection: (sub) => ({ doc: (id) => makeDocRef(`${path}/${sub}/${id}`) }),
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
    collection: (col) => ({ doc: (id) => makeDocRef(`${col}/${id}`) }),
    _get:   (key) => store.get(key),
    _store: store,
  };
}

const UID = 'uid_stripe_sub';

const stubSessionAuth = (req, _res, next) => {
  req.auth = { uid: UID };
  next();
};
const stubVerifiedIdentity = (req, _res, next) => {
  req.auth.email = 'payer@example.com';
  next();
};

function seedSubProduct(db, overrides = {}) {
  db._store.set('products/tuvi.monthly', {
    productId: 'tuvi.monthly',
    name: 'Tử Vi — Gói Tháng',
    status: 'active',
    billingModel: 'subscription',
    subscriptionKey: 'tuvi',
    periodDays: 30,
    quota: { metric: 'profiles', limit: 4 },
    renewalDiscount: { onPeriodNumber: 2, percentOff: 20 },
    grants: [{ capability: 'tuvi.questions.full', scopeType: 'profile', scopeParam: 'profileId' }],
    pricing: { usd: { enabled: true, amountMinor: 500 } },
    ...overrides,
  });
}

function seedBundleProduct(db, overrides = {}) {
  db._store.set('products/tuviai.bundle.monthly', {
    productId: 'tuviai.bundle.monthly',
    name: 'AI Tử Vi - Phong Thủy Nhà - Phong Thủy Đất Đai',
    status: 'active',
    billingModel: 'subscription',
    periodDays: 30,
    quotas: { tuvi_answers: 10, phongthuy: 4 },
    grants: [],
    pricing: { usd: { enabled: true, amountMinor: 999 } },
    ...overrides,
  });
}

function seedOneTimeProduct(db) {
  db._store.set('products/tuvi.questions.full', {
    productId: 'tuvi.questions.full',
    name: 'Tuvi Questions Full',
    status: 'active',
    grants: [{ capability: 'tuvi.questions.full', scopeType: 'profile', scopeParam: 'profileId' }],
    pricing: { usd: { enabled: true, amountMinor: 999 } },
  });
}

function fakeStripe(sessionCreateImpl, promotionCodesListImpl) {
  return {
    checkout: {
      sessions: {
        create: sessionCreateImpl ?? (async () => ({ id: 'cs_test_123', client_secret: 'cs_test_secret_123' })),
      },
    },
    promotionCodes: {
      list: promotionCodesListImpl ?? (async () => ({ data: [] })),
    },
  };
}

function makeTestApp(db, stripe, opts = {}) {
  const app = express();
  app.use(bodyParser.json());
  app.use('/api', makeRouter({
    db,
    firebaseAuth: {},
    stripe,
    opts: { sessionAuth: stubSessionAuth, requireVerifiedIdentity: stubVerifiedIdentity, ...opts },
  }));
  return app;
}

function startServer(app) {
  const server = http.createServer(app);
  server.listen(0);
  return server;
}
function closeServer(server) { return new Promise(r => server.close(r)); }

function post(server, path, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const addr = server.address();
    const data = JSON.stringify(body);
    const req = http.request({
      hostname: '127.0.0.1', port: addr.port, path, method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data), ...headers },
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

test('POST /checkout/stripe/subscription: happy path returns embedded client secret + purchaseId', async () => {
  const db = makeMemoryDb();
  seedSubProduct(db);
  const stripe = fakeStripe();
  const server = startServer(makeTestApp(db, stripe));
  try {
    const res = await post(server, '/api/checkout/stripe/subscription', { productId: 'tuvi.monthly' });
    assert.equal(res.status, 200);
    assert.equal(res.body.clientSecret, 'cs_test_secret_123');
    assert.ok(typeof res.body.purchaseId === 'string');

    const purchase = db._get(`purchases/${res.body.purchaseId}`);
    assert.equal(purchase.providerCheckoutId, 'cs_test_123');
    assert.equal(purchase.billingModel, 'subscription');
    assert.equal(purchase.payerEmail, 'payer@example.com');
  } finally { await closeServer(server); }
});

test('POST /checkout/stripe/subscription: embedded return URL uses the fixed server config value, not a spoofed Origin header', async () => {
  const db = makeMemoryDb();
  seedSubProduct(db);
  let capturedParams = null;
  const stripe = fakeStripe(async (params) => { capturedParams = params; return { id: 'cs_test_789', client_secret: 'cs_test_secret_789' }; });
  const server = startServer(makeTestApp(db, stripe));
  try {
    const res = await post(server, '/api/checkout/stripe/subscription', { productId: 'tuvi.monthly' }, { Origin: 'https://attacker.example' });
    assert.equal(res.status, 200);
    assert.equal(capturedParams.ui_mode, 'embedded_page');
    assert.equal(capturedParams.return_url, 'https://tuviai.net/app?payment=success&session_id={CHECKOUT_SESSION_ID}');
    assert.equal(capturedParams.success_url, undefined);
    assert.equal(capturedParams.cancel_url, undefined);
  } finally { await closeServer(server); }
});

test('POST /checkout/stripe/subscription: unverified identity -> 403 and creates no purchase', async () => {
  const db = makeMemoryDb();
  seedSubProduct(db);
  const server = startServer(makeTestApp(db, fakeStripe(), {
    requireVerifiedIdentity: (_req, res) => res.status(403).json({ error: 'EMAIL_VERIFICATION_REQUIRED' }),
  }));
  try {
    const res = await post(server, '/api/checkout/stripe/subscription', { productId: 'tuvi.monthly' });
    assert.equal(res.status, 403);
    assert.equal(res.body.error, 'EMAIL_VERIFICATION_REQUIRED');
    assert.equal([...db._store.keys()].some(k => k.startsWith('purchases/')), false);
  } finally { await closeServer(server); }
});

test('POST /checkout/stripe/subscription: sends recurring price_data, subscription_data.metadata, and session metadata', async () => {
  const db = makeMemoryDb();
  seedSubProduct(db);
  let capturedParams = null;
  const stripe = fakeStripe(async (params) => { capturedParams = params; return { id: 'cs_test_456', client_secret: 'cs_test_secret_456' }; });
  const server = startServer(makeTestApp(db, stripe));
  try {
    const res = await post(server, '/api/checkout/stripe/subscription', { productId: 'tuvi.monthly' });
    assert.equal(res.status, 200);

    assert.equal(capturedParams.mode, 'subscription');
    assert.equal(capturedParams.line_items[0].price_data.recurring.interval, 'month');
    assert.equal(capturedParams.line_items[0].price_data.unit_amount, 500);
    assert.equal(capturedParams.metadata.purchaseId, res.body.purchaseId);
    assert.equal(capturedParams.metadata.flowVersion, 'entitlements_v1');

    const subMeta = capturedParams.subscription_data.metadata;
    assert.equal(subMeta.uid, UID);
    assert.equal(subMeta.subscriptionKey, 'tuvi');
    assert.equal(subMeta.productId, 'tuvi.monthly');
    assert.equal(subMeta.periodDays, '30');
    assert.equal(subMeta.quotaLimit, '4');
    assert.equal(subMeta.purchaseId, res.body.purchaseId);
    // Stripe metadata values must be strings
    for (const v of Object.values(subMeta)) assert.equal(typeof v, 'string');
  } finally { await closeServer(server); }
});

test('POST /checkout/stripe/subscription: bundle product sends quotas JSON instead of subscriptionKey/quotaLimit', async () => {
  const db = makeMemoryDb();
  seedBundleProduct(db);
  let capturedParams = null;
  const stripe = fakeStripe(async (params) => { capturedParams = params; return { id: 'cs_test_bundle', client_secret: 'cs_test_secret_bundle' }; });
  const server = startServer(makeTestApp(db, stripe));
  try {
    const res = await post(server, '/api/checkout/stripe/subscription', { productId: 'tuviai.bundle.monthly' });
    assert.equal(res.status, 200);
    assert.equal(capturedParams.line_items[0].price_data.unit_amount, 999);

    const subMeta = capturedParams.subscription_data.metadata;
    assert.equal(subMeta.uid, UID);
    assert.equal(subMeta.productId, 'tuviai.bundle.monthly');
    assert.equal(subMeta.subscriptionKey, undefined, 'bundle products must not send a single subscriptionKey');
    assert.equal(subMeta.quotaLimit, undefined, 'bundle products must not send a single quotaLimit');
    assert.deepEqual(JSON.parse(subMeta.quotas), { tuvi_answers: 10, phongthuy: 4 });
    for (const v of Object.values(subMeta)) assert.equal(typeof v, 'string');
  } finally { await closeServer(server); }
});

test('POST /checkout/stripe/subscription: valid promoCode resolves to Stripe promotion_code id and applies as a discount', async () => {
  const db = makeMemoryDb();
  seedBundleProduct(db);
  let capturedParams = null;
  let capturedListArgs = null;
  const stripe = fakeStripe(
    async (params) => { capturedParams = params; return { id: 'cs_test_promo', client_secret: 'cs_test_secret_promo' }; },
    async (args) => { capturedListArgs = args; return { data: [{ id: 'promo_abc123' }] }; },
  );
  const server = startServer(makeTestApp(db, stripe));
  try {
    const res = await post(server, '/api/checkout/stripe/subscription', { productId: 'tuviai.bundle.monthly', promoCode: 'renew20off' });
    assert.equal(res.status, 200);
    assert.equal(capturedListArgs.code, 'renew20off');
    assert.equal(capturedListArgs.active, true);
    assert.deepEqual(capturedParams.discounts, [{ promotion_code: 'promo_abc123' }]);
  } finally { await closeServer(server); }
});

test('POST /checkout/stripe/subscription: unknown/inactive promoCode is ignored, checkout still succeeds at full price', async () => {
  const db = makeMemoryDb();
  seedBundleProduct(db);
  let capturedParams = null;
  const stripe = fakeStripe(
    async (params) => { capturedParams = params; return { id: 'cs_test_bad_promo', client_secret: 'cs_test_secret_bad_promo' }; },
    async () => ({ data: [] }),
  );
  const server = startServer(makeTestApp(db, stripe));
  try {
    const res = await post(server, '/api/checkout/stripe/subscription', { productId: 'tuviai.bundle.monthly', promoCode: 'NOTREAL' });
    assert.equal(res.status, 200);
    assert.equal(capturedParams.discounts, undefined);
  } finally { await closeServer(server); }
});

test('POST /checkout/stripe/subscription: no promoCode sent -> no discounts param, no promotionCodes.list call', async () => {
  const db = makeMemoryDb();
  seedBundleProduct(db);
  let listCalled = false;
  let capturedParams = null;
  const stripe = fakeStripe(
    async (params) => { capturedParams = params; return { id: 'cs_test_no_promo', client_secret: 'cs_test_secret_no_promo' }; },
    async () => { listCalled = true; return { data: [] }; },
  );
  const server = startServer(makeTestApp(db, stripe));
  try {
    const res = await post(server, '/api/checkout/stripe/subscription', { productId: 'tuviai.bundle.monthly' });
    assert.equal(res.status, 200);
    assert.equal(listCalled, false);
    assert.equal(capturedParams.discounts, undefined);
  } finally { await closeServer(server); }
});

test('POST /checkout/stripe/subscription: discounted price on period 2', async () => {
  const db = makeMemoryDb();
  seedSubProduct(db);
  db._store.set(`users/${UID}/subscriptions/tuvi`, {
    status: 'active', periodNumber: 1, usageThisPeriod: 0, quotaLimit: 4,
    currentPeriodEnd: new Date(Date.now() + 1000),
  });
  let capturedParams = null;
  const stripe = fakeStripe(async (params) => { capturedParams = params; return { id: 'cs_test_789', client_secret: 'cs_test_secret_789' }; });
  const server = startServer(makeTestApp(db, stripe));
  try {
    await post(server, '/api/checkout/stripe/subscription', { productId: 'tuvi.monthly' });
    assert.equal(capturedParams.line_items[0].price_data.unit_amount, 400); // 500 * 0.8
  } finally { await closeServer(server); }
});

test('POST /checkout/stripe/subscription: missing productId -> 400', async () => {
  const db = makeMemoryDb();
  const server = startServer(makeTestApp(db, fakeStripe()));
  try {
    const res = await post(server, '/api/checkout/stripe/subscription', {});
    assert.equal(res.status, 400);
    assert.equal(res.body.error, 'MISSING_FIELDS');
  } finally { await closeServer(server); }
});

test('POST /checkout/stripe/subscription: rejects a one-time (non-subscription) product', async () => {
  const db = makeMemoryDb();
  seedOneTimeProduct(db);
  const server = startServer(makeTestApp(db, fakeStripe()));
  try {
    const res = await post(server, '/api/checkout/stripe/subscription', { productId: 'tuvi.questions.full' });
    assert.equal(res.status, 400);
    assert.equal(res.body.error, 'MISSING_FIELDS');
  } finally { await closeServer(server); }
});

test('POST /checkout/stripe/subscription: unknown product -> 400', async () => {
  const db = makeMemoryDb();
  const server = startServer(makeTestApp(db, fakeStripe()));
  try {
    const res = await post(server, '/api/checkout/stripe/subscription', { productId: 'does.not.exist' });
    assert.equal(res.status, 400);
    assert.equal(res.body.error, 'MISSING_FIELDS');
  } finally { await closeServer(server); }
});

test('POST /checkout/stripe/subscription: Stripe not configured -> 503', async () => {
  const db = makeMemoryDb();
  seedSubProduct(db);
  const server = startServer(makeTestApp(db, null));
  try {
    const res = await post(server, '/api/checkout/stripe/subscription', { productId: 'tuvi.monthly' });
    assert.equal(res.status, 503);
    assert.equal(res.body.error, 'STRIPE_NOT_CONFIGURED');
  } finally { await closeServer(server); }
});

test('POST /checkout/stripe/subscription: missing embedded client secret -> 502', async () => {
  const db = makeMemoryDb();
  seedSubProduct(db);
  const stripe = fakeStripe(async () => ({ id: 'cs_test_without_secret' }));
  const server = startServer(makeTestApp(db, stripe));
  try {
    const res = await post(server, '/api/checkout/stripe/subscription', { productId: 'tuvi.monthly' });
    assert.equal(res.status, 502);
    assert.equal(res.body.error, 'STRIPE_SESSION_ERROR');
  } finally { await closeServer(server); }
});

test('POST /checkout/stripe/subscription: pricing disabled -> 409 PRODUCT_NOT_PURCHASABLE', async () => {
  const db = makeMemoryDb();
  seedSubProduct(db, { pricing: { usd: { enabled: false, amountMinor: 500 } } });
  const server = startServer(makeTestApp(db, fakeStripe()));
  try {
    const res = await post(server, '/api/checkout/stripe/subscription', { productId: 'tuvi.monthly' });
    assert.equal(res.status, 409);
    assert.equal(res.body.error, 'PRODUCT_NOT_PURCHASABLE');
  } finally { await closeServer(server); }
});

test('POST /checkout/stripe/confirm: completes paid owned session idempotently and blocks non-owner', async () => {
  const db = makeMemoryDb();
  db._store.set('purchases/pur_owned', { uid: UID, status: 'pending', productId: 'tuviai.bundle.monthly' });
  db._store.set('purchases/pur_other', { uid: 'someone_else', status: 'pending', productId: 'tuviai.bundle.monthly' });

  const completed = [];
  const stripe = {
    checkout: {
      sessions: {
        retrieve: async (id) => {
          if (id === 'cs_live_owned_paid') {
            return { id, status: 'complete', payment_status: 'paid', payment_intent: 'pi_1', metadata: { purchaseId: 'pur_owned', flowVersion: 'entitlements_v1' } };
          }
          if (id === 'cs_live_other_paid') {
            return { id, status: 'complete', payment_status: 'paid', metadata: { purchaseId: 'pur_other', flowVersion: 'entitlements_v1' } };
          }
          return { id, status: 'open', payment_status: 'unpaid', metadata: { purchaseId: 'pur_owned', flowVersion: 'entitlements_v1' } };
        },
      },
    },
  };
  const app = express();
  app.use(express.json());
  app.use('/api', makeRouter({
    db,
    firebaseAuth: {},
    stripe,
    opts: {
      sessionAuth: stubSessionAuth,
      completePurchase: async (_db, args) => { completed.push(args); return { idempotent: false, purchaseId: args.purchaseId }; },
      sendEmail: async () => ({ sent: true }),
    },
  }));
  const server = startServer(app);
  try {
    assert.equal((await post(server, '/api/checkout/stripe/confirm', { sessionId: 'bad' })).status, 400);
    assert.equal((await post(server, '/api/checkout/stripe/confirm', { sessionId: 'cs_live_other_paid' })).status, 403);
    assert.equal((await post(server, '/api/checkout/stripe/confirm', { sessionId: 'cs_live_unpaid' })).status, 202);
    const ok = await post(server, '/api/checkout/stripe/confirm', { sessionId: 'cs_live_owned_paid' });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.confirmed, true);
    assert.equal(completed.length, 1);
    assert.equal(completed[0].purchaseId, 'pur_owned');
    assert.equal(completed[0].providerEventId, 'confirm_cs_live_owned_paid');
  } finally { await closeServer(server); }
});

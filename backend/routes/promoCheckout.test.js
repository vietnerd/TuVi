'use strict';

const { test }       = require('node:test');
const assert         = require('node:assert/strict');
const http           = require('node:http');
const express        = require('express');
const bodyParser     = require('body-parser');
const { makeRouter } = require('./promoCheckout');
const { hashCode, normalizeCode } = require('../services/promoService');

// ── In-memory Firestore double ────────────────────────────────────────────────

function makeMemoryDb() {
  const store = new Map();

  function makeColRef(colPath, filters = []) {
    return {
      doc: (id) => makeDocRef(`${colPath}/${id}`),
      where(field, op, val) { return makeColRef(colPath, [...filters, { field, op, val }]); },
      async get() {
        const prefix = colPath + '/';
        const docs   = [];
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
        set:    (ref, data, opts) => { writes.push({ type: 'set',    ref, data, opts }); },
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

// ── HTTP test helpers ─────────────────────────────────────────────────────────

const UID      = 'test_uid';
const PID      = 'profile_1';
const HASH_KEY = hashCode(normalizeCode('TUVI2026'));
const HASH_KEY_ACCOUNT = hashCode(normalizeCode('DATVIP2026'));

const stubSessionAuth = (req, _res, next) => {
  req.auth = { uid: UID, app_user_id: 'app-' + UID, session_id: 'sess-test' };
  next();
};

function startServer(db) {
  const app = express();
  app.use(bodyParser.json());
  app.use('/api', makeRouter({ db, opts: {
    sessionAuth: stubSessionAuth,
    requireVerifiedIdentity: (_req, _res, next) => next(),
  } }));
  const server = http.createServer(app);
  server.listen(0);
  return server;
}

// Real sessionAuth middleware (no stub) — for auth-failure tests only.
function startServerRealAuth(db) {
  const app = express();
  app.use(bodyParser.json());
  app.use('/api', makeRouter({
    db,
    opts: {
      getSession: async () => { throw Object.assign(new Error(), { code: 'SESSION_REVOKED' }); },
      touchSession: async () => {},
    },
  }));
  const server = http.createServer(app);
  server.listen(0);
  return server;
}

function post(server, path, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const addr  = server.address();
    const data  = JSON.stringify(body);
    const options = {
      hostname: '127.0.0.1',
      port:     addr.port,
      path,
      method:   'POST',
      headers: {
        'Content-Type':   'application/json',
        'Content-Length': Buffer.byteLength(data),
        ...headers,
      },
    };
    const req = http.request(options, (res) => {
      let raw = '';
      res.on('data', (c) => { raw += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(raw) }));
    });
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

function seedAll(db) {
  db._store.set(`users/${UID}/profiles/${PID}`, { birthday: '1990-01-01' });
  db._store.set(`promo_codes/${HASH_KEY}`, {
    codeHash:     HASH_KEY,
    status:       'active',
    productId:    'tuvi.questions.full',
    maxUses:      100,
    usedCount:    0,
    perUserLimit: 1,
    validFrom:    null,
    expiresAt:    null,
  });
  db._store.set('products/tuvi.questions.full', {
    productId: 'tuvi.questions.full',
    version:   1,
    status:    'active',
    grants:    [{ capability: 'tuvi.questions.full', scopeType: 'profile', scopeParam: 'profileId' }],
  });
}

function seedAccountProduct(db) {
  db._store.set(`promo_codes/${HASH_KEY_ACCOUNT}`, {
    codeHash:     HASH_KEY_ACCOUNT,
    status:       'active',
    productId:    'phongthuy.dat.full',
    maxUses:      100,
    usedCount:    0,
    perUserLimit: 1,
    validFrom:    null,
    expiresAt:    null,
  });
  db._store.set('products/phongthuy.dat.full', {
    productId: 'phongthuy.dat.full',
    version:   1,
    status:    'active',
    grants:    [{ capability: 'phongthuy.dat.full', scopeType: 'account', scopeParam: 'uid' }],
  });
}

// ── Tests ─────────────────────────────────────────────────────────────────────

test('POST /checkout/promo: happy path returns 200 with redeemed status', async () => {
  const db     = makeMemoryDb();
  seedAll(db);
  const server = startServer(db);
  try {
    const res = await post(server, '/api/checkout/promo', { code: 'TUVI2026', profileId: PID });
    assert.equal(res.status,              200);
    assert.equal(res.body.status,         'redeemed');
    assert.equal(res.body.alreadyRedeemed, false);
    assert.ok(typeof res.body.purchaseId === 'string');
  } finally { server.close(); }
});

test('POST /checkout/promo: normalizes code — lowercase is accepted', async () => {
  const db     = makeMemoryDb();
  seedAll(db);
  const server = startServer(db);
  try {
    const res = await post(server, '/api/checkout/promo', { code: 'tuvi2026', profileId: PID });
    assert.equal(res.status,      200);
    assert.equal(res.body.status, 'redeemed');
  } finally { server.close(); }
});

test('POST /checkout/promo: normalizes code — mixed case + spaces accepted', async () => {
  const db     = makeMemoryDb();
  seedAll(db);
  const server = startServer(db);
  try {
    const res = await post(server, '/api/checkout/promo', { code: '  Tuvi2026  ', profileId: PID });
    assert.equal(res.status,      200);
    assert.equal(res.body.status, 'redeemed');
  } finally { server.close(); }
});

test('POST /checkout/promo: idempotent — second call returns alreadyRedeemed:true', async () => {
  const db     = makeMemoryDb();
  seedAll(db);
  db._store.set(`promo_codes/${HASH_KEY}`, {
    ...db._store.get(`promo_codes/${HASH_KEY}`),
    perUserLimit: 10,
  });
  const server = startServer(db);
  try {
    const r1 = await post(server, '/api/checkout/promo', { code: 'TUVI2026', profileId: PID });
    const r2 = await post(server, '/api/checkout/promo', { code: 'TUVI2026', profileId: PID });
    assert.equal(r1.status,              200);
    assert.equal(r2.status,              200);
    assert.equal(r2.body.alreadyRedeemed, true);
    assert.equal(r1.body.purchaseId,     r2.body.purchaseId);
  } finally { server.close(); }
});

test('POST /checkout/promo: 401 when no __session cookie', async () => {
  const db     = makeMemoryDb();
  seedAll(db);
  const server = startServerRealAuth(db);
  try {
    const res = await post(server, '/api/checkout/promo', { code: 'TUVI2026', profileId: PID });
    assert.equal(res.status,     401);
    assert.equal(res.body.error, 'MISSING_SESSION');
  } finally { server.close(); }
});

test('POST /checkout/promo: 401 when duplicate __session cookie', async () => {
  const db     = makeMemoryDb();
  seedAll(db);
  const server = startServerRealAuth(db);
  try {
    const res = await post(server, '/api/checkout/promo', { code: 'TUVI2026', profileId: PID },
      { Cookie: '__session=tok-a; __session=tok-b' });
    assert.equal(res.status,     401);
    assert.equal(res.body.error, 'INVALID_SESSION_COOKIE');
  } finally { server.close(); }
});

test('POST /checkout/promo: 404 when profileId not owned by uid (not 403)', async () => {
  const db     = makeMemoryDb();
  seedAll(db);
  const server = startServer(db);
  try {
    const res = await post(server, '/api/checkout/promo', { code: 'TUVI2026', profileId: 'other_profile' });
    assert.equal(res.status,      404);
    assert.equal(res.body.error,  'NOT_FOUND');
  } finally { server.close(); }
});

test('POST /checkout/promo: 400 when code is missing', async () => {
  const db     = makeMemoryDb();
  seedAll(db);
  const server = startServer(db);
  try {
    const res = await post(server, '/api/checkout/promo', { profileId: PID });
    assert.equal(res.status,     400);
    assert.equal(res.body.error, 'MISSING_FIELDS');
  } finally { server.close(); }
});

test('POST /checkout/promo: 400 when profileId is missing', async () => {
  const db     = makeMemoryDb();
  seedAll(db);
  const server = startServer(db);
  try {
    const res = await post(server, '/api/checkout/promo', { code: 'TUVI2026' });
    assert.equal(res.status,     400);
    assert.equal(res.body.error, 'MISSING_FIELDS');
  } finally { server.close(); }
});

test('POST /checkout/promo: 404 when code does not exist', async () => {
  const db     = makeMemoryDb();
  seedAll(db);
  const server = startServer(db);
  try {
    const res = await post(server, '/api/checkout/promo', { code: 'BADCODE99', profileId: PID });
    assert.equal(res.status,     404);
    assert.equal(res.body.error, 'PROMO_NOT_FOUND');
  } finally { server.close(); }
});

test('POST /checkout/promo: 409 when code is disabled', async () => {
  const db     = makeMemoryDb();
  seedAll(db);
  db._store.set(`promo_codes/${HASH_KEY}`, { ...db._store.get(`promo_codes/${HASH_KEY}`), status: 'disabled' });
  const server = startServer(db);
  try {
    const res = await post(server, '/api/checkout/promo', { code: 'TUVI2026', profileId: PID });
    assert.equal(res.status,     409);
    assert.equal(res.body.error, 'PROMO_DISABLED');
  } finally { server.close(); }
});

test('POST /checkout/promo: 409 when code is exhausted', async () => {
  const db     = makeMemoryDb();
  seedAll(db);
  db._store.set(`promo_codes/${HASH_KEY}`, { ...db._store.get(`promo_codes/${HASH_KEY}`), status: 'exhausted', usedCount: 100, maxUses: 100 });
  const server = startServer(db);
  try {
    const res = await post(server, '/api/checkout/promo', { code: 'TUVI2026', profileId: PID });
    assert.equal(res.status,     409);
    assert.equal(res.body.error, 'PROMO_EXHAUSTED');
  } finally { server.close(); }
});

test('POST /checkout/promo: 409 when user limit exceeded', async () => {
  const db     = makeMemoryDb();
  seedAll(db);
  db._store.set(`promo_codes/${HASH_KEY}/user_counters/${UID}`, { count: 1 });
  const server = startServer(db);
  try {
    const res = await post(server, '/api/checkout/promo', { code: 'TUVI2026', profileId: PID });
    assert.equal(res.status,     409);
    assert.equal(res.body.error, 'PROMO_USER_LIMIT_EXCEEDED');
  } finally { server.close(); }
});

test('POST /checkout/promo: 410 when code is expired', async () => {
  const db     = makeMemoryDb();
  seedAll(db);
  db._store.set(`promo_codes/${HASH_KEY}`, { ...db._store.get(`promo_codes/${HASH_KEY}`), expiresAt: new Date('2020-01-01') });
  const server = startServer(db);
  try {
    const res = await post(server, '/api/checkout/promo', { code: 'TUVI2026', profileId: PID });
    assert.equal(res.status,     410);
    assert.equal(res.body.error, 'PROMO_EXPIRED');
  } finally { server.close(); }
});

test('POST /checkout/promo: account-scoped product redeems fine with no profileId in body', async () => {
  const db     = makeMemoryDb();
  seedAccountProduct(db); // note: no users/{UID}/profiles/* doc seeded at all — none needed
  const server = startServer(db);
  try {
    const res = await post(server, '/api/checkout/promo', { code: 'DATVIP2026' });
    assert.equal(res.status,              200);
    assert.equal(res.body.status,         'redeemed');
    assert.equal(res.body.alreadyRedeemed, false);
  } finally { server.close(); }
});

test('POST /checkout/promo: account-scoped product still 404s if caller sends a profileId they do not own', async () => {
  // Ownership is checked whenever profileId is present in the body, regardless
  // of whether the product actually needs one — the contract is: omit
  // profileId entirely for account-scoped products, don't send a stray one.
  const db     = makeMemoryDb();
  seedAccountProduct(db);
  const server = startServer(db);
  try {
    const res = await post(server, '/api/checkout/promo', { code: 'DATVIP2026', profileId: 'not_a_real_profile' });
    assert.equal(res.status,     404);
    assert.equal(res.body.error, 'NOT_FOUND');
  } finally { server.close(); }
});

// ── Receipt email on redemption ────────────────────────────────────────────────

function startServerWithEmail(db, { getVerifiedEmailIfAny, sendEmail } = {}) {
  const app = express();
  app.use(bodyParser.json());
  app.use('/api', makeRouter({ db, opts: {
    sessionAuth: stubSessionAuth,
    requireVerifiedIdentity: (_req, _res, next) => next(),
    getVerifiedEmailIfAny,
    sendEmail,
  } }));
  const server = http.createServer(app);
  server.listen(0);
  return server;
}

test('POST /checkout/promo: verified account gets payerEmail on the purchase doc and a receipt sent', async () => {
  const db = makeMemoryDb();
  seedAll(db);
  const sent = [];
  const server = startServerWithEmail(db, {
    getVerifiedEmailIfAny: async () => 'owner@example.com',
    sendEmail: async (msg) => { sent.push(msg); },
  });
  try {
    const res = await post(server, '/api/checkout/promo', { code: 'TUVI2026', profileId: PID });
    assert.equal(res.status, 200);

    const purchase = db._get(`purchases/${res.body.purchaseId}`);
    assert.equal(purchase.payerEmail, 'owner@example.com');
    assert.equal(sent.length, 1, 'a receipt must be sent for a redemption with a known payer email');
    assert.equal(sent[0].to, 'owner@example.com');
  } finally { server.close(); }
});

test('POST /checkout/promo: anonymous account is blocked before redemption so a $0 purchase stays recoverable', async () => {
  const db = makeMemoryDb();
  seedAll(db);
  const sent = [];
  const app = express();
  app.use(bodyParser.json());
  app.use('/api', makeRouter({ db, opts: {
    sessionAuth: stubSessionAuth,
    requireVerifiedIdentity: (_req, res) => res.status(403).json({ error:'EMAIL_VERIFICATION_REQUIRED' }),
    getVerifiedEmailIfAny: async () => null,
    sendEmail: async (msg) => { sent.push(msg); },
  } }));
  const server = http.createServer(app);
  server.listen(0);
  try {
    const res = await post(server, '/api/checkout/promo', { code: 'TUVI2026', profileId: PID });
    assert.equal(res.status, 403);
    assert.equal(res.body.error, 'EMAIL_VERIFICATION_REQUIRED');
    assert.equal([...db._store.keys()].some(k => k.startsWith('purchases/')), false);
    assert.equal(sent.length, 0);
  } finally { server.close(); }
});

test('POST /checkout/promo: an idempotent replay does not send a second receipt', async () => {
  const db = makeMemoryDb();
  seedAll(db);
  db._store.set(`promo_codes/${HASH_KEY}`, { ...db._store.get(`promo_codes/${HASH_KEY}`), perUserLimit: 10 });
  const sent = [];
  const server = startServerWithEmail(db, {
    getVerifiedEmailIfAny: async () => 'owner@example.com',
    sendEmail: async (msg) => { sent.push(msg); },
  });
  try {
    await post(server, '/api/checkout/promo', { code: 'TUVI2026', profileId: PID });
    const r2 = await post(server, '/api/checkout/promo', { code: 'TUVI2026', profileId: PID });
    assert.equal(r2.body.alreadyRedeemed, true);
    assert.equal(sent.length, 1, 'a replayed/idempotent redemption must not re-send the receipt');
  } finally { server.close(); }
});

test('POST /checkout/promo: real firebaseAuth.getUser wiring captures a verified email (not just the test override)', async () => {
  const db = makeMemoryDb();
  seedAll(db);
  const sent = [];
  const app = express();
  app.use(bodyParser.json());
  app.use('/api', makeRouter({
    db,
    firebaseAuth: { getUser: async () => ({ email: 'real-wiring@example.com', emailVerified: true }) },
    opts: { sessionAuth: stubSessionAuth, sendEmail: async (msg) => { sent.push(msg); } },
  }));
  const server = http.createServer(app);
  server.listen(0);
  try {
    const res = await post(server, '/api/checkout/promo', { code: 'TUVI2026', profileId: PID });
    assert.equal(res.status, 200);
    const purchase = db._get(`purchases/${res.body.purchaseId}`);
    assert.equal(purchase.payerEmail, 'real-wiring@example.com');
    assert.equal(sent.length, 1);
  } finally { server.close(); }
});

test('POST /checkout/promo: real firebaseAuth.getUser wiring blocks an unverified email', async () => {
  const db = makeMemoryDb();
  seedAll(db);
  const app = express();
  app.use(bodyParser.json());
  app.use('/api', makeRouter({
    db,
    firebaseAuth: { getUser: async () => ({ email: 'not-verified@example.com', emailVerified: false }) },
    opts: { sessionAuth: stubSessionAuth },
  }));
  const server = http.createServer(app);
  server.listen(0);
  try {
    const res = await post(server, '/api/checkout/promo', { code: 'TUVI2026', profileId: PID });
    assert.equal(res.status, 403);
    assert.equal(res.body.error, 'EMAIL_VERIFICATION_REQUIRED');
    assert.equal([...db._store.keys()].some(k => k.startsWith('purchases/')), false);
  } finally { server.close(); }
});

test('POST /checkout/promo: 410 when code not yet valid', async () => {
  const db     = makeMemoryDb();
  seedAll(db);
  db._store.set(`promo_codes/${HASH_KEY}`, { ...db._store.get(`promo_codes/${HASH_KEY}`), validFrom: new Date('2099-01-01') });
  const server = startServer(db);
  try {
    const res = await post(server, '/api/checkout/promo', { code: 'TUVI2026', profileId: PID });
    assert.equal(res.status,     410);
    assert.equal(res.body.error, 'PROMO_NOT_YET_VALID');
  } finally { server.close(); }
});

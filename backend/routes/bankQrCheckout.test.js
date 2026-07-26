'use strict';

const { test }       = require('node:test');
const assert         = require('node:assert/strict');
const http           = require('node:http');
const express        = require('express');
const bodyParser     = require('body-parser');
const { makeRouter, makeBankRefCode } = require('./bankQrCheckout');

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
    _get:   (key) => store.get(key),
    _store: store,
  };
}

const UID     = 'uid_bank_qr';
const PID     = 'profile_bank_qr';
const PRODUCT = 'tuvi.questions.full';
const GRANTS  = [{ capability: 'tuvi.questions.full', scopeType: 'profile', scopeParam: 'profileId' }];

const stubSessionAuth = (req, _res, next) => {
  req.auth = { uid: UID, app_user_id: 'app-' + UID, session_id: 'sess-test' };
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
      vnd: { enabled: true, amountMinor: 99000 },
    },
    ...overrides,
  });
}

const verifiedFirebaseAuth = {
  getUser: async () => ({ email: 'payer@example.com', emailVerified: true }),
};

function startServer({ db, opts = {}, realAuth = false, firebaseAuth = verifiedFirebaseAuth }) {
  const app = express();
  app.use(bodyParser.json());
  app.use('/api', makeRouter({
    db,
    firebaseAuth,
    opts: realAuth
      ? {
          getSession: async () => { throw Object.assign(new Error(), { code: 'SESSION_REVOKED' }); },
          touchSession: async () => {},
          ...opts,
        }
      : { sessionAuth: stubSessionAuth, ...opts },
  }));
  const server = http.createServer(app);
  server.listen(0);
  return server;
}

function closeServer(server) {
  return new Promise(resolve => server.close(resolve));
}

function post(server, body) {
  return new Promise((resolve, reject) => {
    const addr = server.address();
    const data = JSON.stringify(body);
    const req = http.request({
      hostname: '127.0.0.1',
      port:     addr.port,
      path:     '/api/checkout/bank-qr/order',
      method:   'POST',
      headers: {
        'Content-Type':   'application/json',
        'Content-Length': Buffer.byteLength(data),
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

async function withSePayEnv(fn, values = {}) {
  const oldAccountNumber = process.env.SEPAY_ACCOUNT_NUMBER;
  const oldBankCode      = process.env.SEPAY_BANK_CODE;
  const oldAccountName   = process.env.SEPAY_ACCOUNT_NAME;
  if (Object.prototype.hasOwnProperty.call(values, 'accountNumber')) process.env.SEPAY_ACCOUNT_NUMBER = values.accountNumber;
  else process.env.SEPAY_ACCOUNT_NUMBER = '123456789';
  if (Object.prototype.hasOwnProperty.call(values, 'bankCode')) process.env.SEPAY_BANK_CODE = values.bankCode;
  else process.env.SEPAY_BANK_CODE = 'MBBank';
  if (Object.prototype.hasOwnProperty.call(values, 'accountName')) process.env.SEPAY_ACCOUNT_NAME = values.accountName;
  else process.env.SEPAY_ACCOUNT_NAME = 'TUVI AI';

  try {
    return await fn();
  } finally {
    if (oldAccountNumber === undefined) delete process.env.SEPAY_ACCOUNT_NUMBER;
    else process.env.SEPAY_ACCOUNT_NUMBER = oldAccountNumber;
    if (oldBankCode === undefined) delete process.env.SEPAY_BANK_CODE;
    else process.env.SEPAY_BANK_CODE = oldBankCode;
    if (oldAccountName === undefined) delete process.env.SEPAY_ACCOUNT_NAME;
    else process.env.SEPAY_ACCOUNT_NAME = oldAccountName;
  }
}

test('makeBankRefCode derives deterministic DH reference from purchaseId', () => {
  assert.equal(makeBankRefCode('a1b2c3d4-e5f6-4789-abcd-123456789abc'), 'DHA1B2C3D4E5F6');
});

test('POST /checkout/bank-qr/order: happy path returns QR and writes bank reference index', async () => {
  await withSePayEnv(async () => {
    const db = makeMemoryDb();
    seedProfile(db);
    seedProduct(db);
    const server = startServer({ db });
    try {
      const res = await post(server, { profileId: PID });

      assert.equal(res.status, 200);
      assert.ok(typeof res.body.purchaseId === 'string');
      assert.equal(res.body.bankRefCode, makeBankRefCode(res.body.purchaseId));
      assert.equal(res.body.bank.accountNumber, '123456789');
      assert.equal(res.body.bank.bankCode, 'MBBank');
      assert.equal(res.body.bank.accountName, 'TUVI AI');

      const qrUrl = new URL(res.body.qrImageUrl);
      assert.equal(qrUrl.origin + qrUrl.pathname, 'https://qr.sepay.vn/img');
      assert.equal(qrUrl.searchParams.get('acc'), '123456789');
      assert.equal(qrUrl.searchParams.get('bank'), 'MBBank');
      assert.equal(qrUrl.searchParams.get('amount'), '99000');
      assert.equal(qrUrl.searchParams.get('des'), res.body.bankRefCode);

      const purchase = db._get(`purchases/${res.body.purchaseId}`);
      assert.equal(purchase.gateway, 'bank_qr');
      assert.equal(purchase.priceSnapshot.currency, 'vnd');
      assert.equal(purchase.bankRefCode, res.body.bankRefCode);
      assert.equal(purchase.payerEmail, 'payer@example.com');

      assert.deepEqual(
        db._get(`purchases_by_bank_ref/${res.body.bankRefCode}`),
        { purchaseId: res.body.purchaseId },
      );
    } finally {
      await closeServer(server);
    }
  });
});

test('POST /checkout/bank-qr/order: missing profileId for a profile-scoped product -> 400 MISSING_FIELDS', async () => {
  await withSePayEnv(async () => {
    const db = makeMemoryDb();
    seedProduct(db); // tuvi.questions.full — profile-scoped, so profileId is actually required
    const server = startServer({ db });
    try {
      const res = await post(server, {});
      assert.equal(res.status, 400);
      assert.equal(res.body.error, 'MISSING_FIELDS');
    } finally {
      await closeServer(server);
    }
  });
});

test('POST /checkout/bank-qr/order: subscription product succeeds with no profileId at all', async () => {
  await withSePayEnv(async () => {
    const db = makeMemoryDb();
    db._store.set('products/tuvi.monthly', {
      productId: 'tuvi.monthly',
      status: 'active',
      billingModel: 'subscription',
      subscriptionKey: 'tuvi',
      periodDays: 30,
      quota: { metric: 'profiles', limit: 4 },
      grants: [{ capability: 'tuvi.questions.full', scopeType: 'profile', scopeParam: 'profileId' }],
      pricing: { vnd: { enabled: true, amountMinor: 100000 } },
    });
    const server = startServer({ db });
    try {
      const res = await post(server, { productId: 'tuvi.monthly' });
      assert.equal(res.status, 200);
      assert.ok(typeof res.body.purchaseId === 'string');
      const purchase = db._get(`purchases/${res.body.purchaseId}`);
      assert.equal(purchase.profileId, null);
      assert.equal(purchase.billingModel, 'subscription');
    } finally {
      await closeServer(server);
    }
  });
});

test('POST /checkout/bank-qr/order: subscription product still 404s if caller sends a profileId they do not own', async () => {
  await withSePayEnv(async () => {
    const db = makeMemoryDb();
    db._store.set('products/tuvi.monthly', {
      productId: 'tuvi.monthly',
      status: 'active',
      billingModel: 'subscription',
      subscriptionKey: 'tuvi',
      periodDays: 30,
      quota: { metric: 'profiles', limit: 4 },
      grants: [],
      pricing: { vnd: { enabled: true, amountMinor: 100000 } },
    });
    const server = startServer({ db });
    try {
      const res = await post(server, { productId: 'tuvi.monthly', profileId: 'not_a_real_profile' });
      assert.equal(res.status, 404);
      assert.equal(res.body.error, 'NOT_FOUND');
    } finally {
      await closeServer(server);
    }
  });
});

test('POST /checkout/bank-qr/order: missing bank config -> 503 BANK_QR_NOT_CONFIGURED', async () => {
  await withSePayEnv(async () => {
    delete process.env.SEPAY_ACCOUNT_NUMBER;
    delete process.env.SEPAY_BANK_CODE;
    const db = makeMemoryDb();
    const server = startServer({ db });
    try {
      const res = await post(server, { profileId: PID });
      assert.equal(res.status, 503);
      assert.equal(res.body.error, 'BANK_QR_NOT_CONFIGURED');
    } finally {
      await closeServer(server);
    }
  });
});

test('POST /checkout/bank-qr/order: profile not owned -> 404 NOT_FOUND', async () => {
  await withSePayEnv(async () => {
    const db = makeMemoryDb();
    seedProduct(db);
    const server = startServer({ db });
    try {
      const res = await post(server, { profileId: PID });
      assert.equal(res.status, 404);
      assert.equal(res.body.error, 'NOT_FOUND');
    } finally {
      await closeServer(server);
    }
  });
});

test('POST /checkout/bank-qr/order: product not purchasable -> 409 PRODUCT_NOT_PURCHASABLE', async () => {
  await withSePayEnv(async () => {
    const db = makeMemoryDb();
    seedProfile(db);
    seedProduct(db, { pricing: { vnd: { enabled: false, amountMinor: 99000 } } });
    const server = startServer({ db });
    try {
      const res = await post(server, { profileId: PID });
      assert.equal(res.status, 409);
      assert.equal(res.body.error, 'PRODUCT_NOT_PURCHASABLE');
    } finally {
      await closeServer(server);
    }
  });
});

test('POST /checkout/bank-qr/order: unverified email -> 403 EMAIL_VERIFICATION_REQUIRED, no purchase created', async () => {
  await withSePayEnv(async () => {
    const db = makeMemoryDb();
    seedProfile(db);
    seedProduct(db);
    const server = startServer({
      db,
      firebaseAuth: { getUser: async () => ({ email: null, emailVerified: false }) },
    });
    try {
      const res = await post(server, { profileId: PID });
      assert.equal(res.status, 403);
      assert.equal(res.body.error, 'EMAIL_VERIFICATION_REQUIRED');
      assert.equal(db._store.size, 2); // only the seeded profile + product docs — no purchase, no bank-ref index
    } finally {
      await closeServer(server);
    }
  });
});

test('POST /checkout/bank-qr/order: email present but not yet verified -> 403 EMAIL_VERIFICATION_REQUIRED', async () => {
  await withSePayEnv(async () => {
    const db = makeMemoryDb();
    seedProfile(db);
    seedProduct(db);
    const server = startServer({
      db,
      firebaseAuth: { getUser: async () => ({ email: 'unverified@example.com', emailVerified: false }) },
    });
    try {
      const res = await post(server, { profileId: PID });
      assert.equal(res.status, 403);
      assert.equal(res.body.error, 'EMAIL_VERIFICATION_REQUIRED');
    } finally {
      await closeServer(server);
    }
  });
});

test('POST /checkout/bank-qr/order: firebaseAuth.getUser throws user-not-found -> 401 INVALID_SESSION', async () => {
  await withSePayEnv(async () => {
    const db = makeMemoryDb();
    seedProfile(db);
    seedProduct(db);
    const server = startServer({
      db,
      firebaseAuth: { getUser: async () => { throw Object.assign(new Error('no user'), { code: 'auth/user-not-found' }); } },
    });
    try {
      const res = await post(server, { profileId: PID });
      assert.equal(res.status, 401);
      assert.equal(res.body.error, 'INVALID_SESSION');
    } finally {
      await closeServer(server);
    }
  });
});

test('POST /checkout/bank-qr/order: missing __session cookie -> 401 MISSING_SESSION', async () => {
  await withSePayEnv(async () => {
    const db = makeMemoryDb();
    const server = startServer({ db, realAuth: true });
    try {
      const res = await post(server, { profileId: PID });
      assert.equal(res.status, 401);
      assert.equal(res.body.error, 'MISSING_SESSION');
    } finally {
      await closeServer(server);
    }
  });
});

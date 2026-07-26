'use strict';

const { test }   = require('node:test');
const assert     = require('node:assert/strict');
const {
  createPendingPurchase,
  completePurchase,
} = require('./purchaseService');

function makeMemoryDb() {
  const store = new Map();

  function makeColRef(colPath, filters = []) {
    return {
      doc: (id) => makeDocRef(`${colPath}/${id}`),
      where(field, op, val) {
        return makeColRef(colPath, [...filters, { field, op, val }]);
      },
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

const NOW       = new Date('2026-07-02T10:00:00Z');
const UID       = 'uid_1';
const PID       = 'profile_1';
const PRODUCT   = 'tuvi.questions.full';
const GRANTS    = [{ capability: 'tuvi.questions.full', scopeType: 'profile', scopeParam: 'profileId' }];
const BUNDLE    = [
  { capability: 'tuvi.questions.full', scopeType: 'profile', scopeParam: 'profileId' },
  { capability: 'tuvi.reading.premium', scopeType: 'account', scopeParam: 'uid' },
];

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

function seedPendingPurchase(db, purchaseId = 'pur_pending', overrides = {}) {
  db._store.set(`purchases/${purchaseId}`, {
    purchaseId,
    gatewayEventId:        null,
    providerCheckoutId:    null,
    providerPaymentId:     null,
    providerTransactionId: null,
    uid:                   UID,
    profileId:             PID,
    productId:             PRODUCT,
    gateway:               'stripe',
    status:                'pending',
    promoCodeHash:         null,
    grantsSnapshot:        GRANTS,
    priceSnapshot:         { amountMinor: 999, currency: 'usd' },
    createdAt:             NOW,
    paidAt:                null,
    ...overrides,
  });
}

test('createPendingPurchase: happy path writes pending purchase schema', async () => {
  const db = makeMemoryDb();
  seedProduct(db);

  const result = await createPendingPurchase(db, {
    uid: UID, profileId: PID, productId: PRODUCT, gateway: 'stripe', currency: 'usd', now: NOW,
  });

  assert.ok(typeof result.purchaseId === 'string' && result.purchaseId.length > 0);
  assert.deepEqual(result.priceSnapshot, { amountMinor: 999, currency: 'usd' });

  const purchase = db._get(`purchases/${result.purchaseId}`);
  assert.equal(purchase.purchaseId, result.purchaseId);
  assert.equal(purchase.uid, UID);
  assert.equal(purchase.profileId, PID);
  assert.equal(purchase.productId, PRODUCT);
  assert.equal(purchase.gateway, 'stripe');
  assert.equal(purchase.status, 'pending');
  assert.equal(purchase.promoCodeHash, null);
  assert.deepEqual(purchase.grantsSnapshot, GRANTS);
  assert.deepEqual(purchase.priceSnapshot, result.priceSnapshot);
  assert.equal(purchase.gatewayEventId, null);
  assert.equal(purchase.providerCheckoutId, null);
  assert.equal(purchase.providerPaymentId, null);
  assert.equal(purchase.providerTransactionId, null);
  assert.deepEqual(purchase.createdAt, NOW);
  assert.equal(purchase.paidAt, null);
});

test('createPendingPurchase: PRODUCT_NOT_FOUND when product doc missing', async () => {
  const db = makeMemoryDb();
  await assert.rejects(
    () => createPendingPurchase(db, { uid: UID, profileId: PID, productId: PRODUCT, gateway: 'stripe', currency: 'usd', now: NOW }),
    { code: 'PRODUCT_NOT_FOUND' },
  );
});

test('createPendingPurchase: PRODUCT_HAS_NO_GRANTS when grants empty', async () => {
  const db = makeMemoryDb();
  seedProduct(db, { grants: [] });
  await assert.rejects(
    () => createPendingPurchase(db, { uid: UID, profileId: PID, productId: PRODUCT, gateway: 'stripe', currency: 'usd', now: NOW }),
    { code: 'PRODUCT_HAS_NO_GRANTS' },
  );
});

test('createPendingPurchase: PRODUCT_HAS_NO_GRANTS when grants missing', async () => {
  const db = makeMemoryDb();
  seedProduct(db, { grants: undefined });
  await assert.rejects(
    () => createPendingPurchase(db, { uid: UID, profileId: PID, productId: PRODUCT, gateway: 'stripe', currency: 'usd', now: NOW }),
    { code: 'PRODUCT_HAS_NO_GRANTS' },
  );
});

test('createPendingPurchase: PRODUCT_NOT_PURCHASABLE when currency disabled', async () => {
  const db = makeMemoryDb();
  seedProduct(db, { pricing: { usd: { enabled: false, amountMinor: 999 } } });
  await assert.rejects(
    () => createPendingPurchase(db, { uid: UID, profileId: PID, productId: PRODUCT, gateway: 'stripe', currency: 'usd', now: NOW }),
    { code: 'PRODUCT_NOT_PURCHASABLE' },
  );
});

test('createPendingPurchase: PRODUCT_NOT_PURCHASABLE when currency key missing', async () => {
  const db = makeMemoryDb();
  seedProduct(db, { pricing: { vnd: { enabled: true, amountMinor: 99000 } } });
  await assert.rejects(
    () => createPendingPurchase(db, { uid: UID, profileId: PID, productId: PRODUCT, gateway: 'stripe', currency: 'usd', now: NOW }),
    { code: 'PRODUCT_NOT_PURCHASABLE' },
  );
});

test('completePurchase: happy path marks purchase paid, writes grant and event docs', async () => {
  const db = makeMemoryDb();
  seedPendingPurchase(db, 'pur_1');

  const result = await completePurchase(db, {
    purchaseId: 'pur_1',
    providerEventId: 'evt_1',
    gatewayEventId: 'evt_1',
    providerPaymentId: 'pi_1',
    providerTransactionId: 'cs_1',
    now: NOW,
  });

  assert.deepEqual(result, { idempotent: false, purchaseId: 'pur_1' });
  const purchase = db._get('purchases/pur_1');
  assert.equal(purchase.status, 'paid');
  assert.equal(purchase.gatewayEventId, 'evt_1');
  assert.equal(purchase.providerPaymentId, 'pi_1');
  assert.equal(purchase.providerTransactionId, 'cs_1');
  assert.deepEqual(purchase.paidAt, NOW);

  const ent = db._get(`users/${UID}/entitlements/pur_1--0`);
  assert.ok(ent, 'entitlement must be written');
  assert.equal(ent.source, 'stripe');
  assert.equal(ent.scopeId, PID);
  assert.equal(ent.status, 'active');

  const event = db._get('processed_webhook_events/evt_1');
  assert.deepEqual(event, { processedAt: NOW, purchaseId: 'pur_1' });
});

test('completePurchase: bundle grants writes multiple entitlement docs', async () => {
  const db = makeMemoryDb();
  seedPendingPurchase(db, 'pur_bundle', { grantsSnapshot: BUNDLE, gateway: 'zalopay' });

  await completePurchase(db, {
    purchaseId: 'pur_bundle',
    providerEventId: 'zp_evt',
    gatewayEventId: 'zp_evt',
    providerTransactionId: 'zp_txn',
    now: NOW,
  });

  const ent0 = db._get(`users/${UID}/entitlements/pur_bundle--0`);
  const ent1 = db._get(`users/${UID}/entitlements/pur_bundle--1`);
  assert.equal(ent0.source, 'zalopay');
  assert.equal(ent0.scopeId, PID);
  assert.equal(ent1.scopeId, 'account');
});

test('completePurchase: same providerEventId is idempotent and does not double grant', async () => {
  const db = makeMemoryDb();
  seedPendingPurchase(db, 'pur_2');

  await completePurchase(db, {
    purchaseId: 'pur_2',
    providerEventId: 'evt_same',
    gatewayEventId: 'evt_same',
    providerPaymentId: 'pi_2',
    providerTransactionId: 'cs_2',
    now: NOW,
  });
  const retry = await completePurchase(db, {
    purchaseId: 'pur_2',
    providerEventId: 'evt_same',
    gatewayEventId: 'evt_same',
    providerPaymentId: 'pi_2',
    providerTransactionId: 'cs_2',
    now: NOW,
  });

  assert.deepEqual(retry, { idempotent: true, purchaseId: 'pur_2' });
  let entitlementCount = 0;
  for (const k of db._store.keys()) {
    if (k.startsWith(`users/${UID}/entitlements/pur_2--`)) entitlementCount++;
  }
  assert.equal(entitlementCount, 1);
});

test('completePurchase: already paid purchase with different eventId writes event and skips grants', async () => {
  const db = makeMemoryDb();
  seedPendingPurchase(db, 'pur_paid', { status: 'paid', paidAt: NOW });
  db._store.set(`users/${UID}/entitlements/pur_paid--0`, { purchaseId: 'pur_paid', grantIndex: 0 });

  const result = await completePurchase(db, {
    purchaseId: 'pur_paid',
    providerEventId: 'evt_different',
    gatewayEventId: 'evt_different',
    providerPaymentId: 'pi_new',
    providerTransactionId: 'cs_new',
    now: NOW,
  });

  assert.deepEqual(result, { idempotent: true, purchaseId: 'pur_paid' });
  assert.deepEqual(db._get('processed_webhook_events/evt_different'), { processedAt: NOW, purchaseId: 'pur_paid' });
  let entitlementCount = 0;
  for (const k of db._store.keys()) {
    if (k.startsWith(`users/${UID}/entitlements/pur_paid--`)) entitlementCount++;
  }
  assert.equal(entitlementCount, 1);
});

test('completePurchase: PURCHASE_NOT_FOUND when purchase missing', async () => {
  const db = makeMemoryDb();
  await assert.rejects(
    () => completePurchase(db, { purchaseId: 'missing', providerEventId: 'evt_x', gatewayEventId: 'evt_x', now: NOW }),
    { code: 'PURCHASE_NOT_FOUND' },
  );
});

test('completePurchase: PURCHASE_NOT_PENDING when purchase is refunded', async () => {
  const db = makeMemoryDb();
  seedPendingPurchase(db, 'pur_refunded', { status: 'refunded' });
  await assert.rejects(
    () => completePurchase(db, { purchaseId: 'pur_refunded', providerEventId: 'evt_r', gatewayEventId: 'evt_r', now: NOW }),
    { code: 'PURCHASE_NOT_PENDING' },
  );
});

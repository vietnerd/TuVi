'use strict';

const { test }   = require('node:test');
const assert     = require('node:assert/strict');
const {
  createPendingPurchase,
  completePurchase,
  completeStripeRenewal,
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

const SUB_PRODUCT = 'tuvi.monthly';
const SUB_KEY      = 'tuvi';

function seedSubProduct(db, overrides = {}) {
  db._store.set(`products/${SUB_PRODUCT}`, {
    productId:       SUB_PRODUCT,
    status:          'active',
    billingModel:    'subscription',
    subscriptionKey: SUB_KEY,
    periodDays:      30,
    quota:           { metric: 'profiles', limit: 4 },
    renewalDiscount: { onPeriodNumber: 2, percentOff: 20 },
    grants:          [],
    pricing: {
      usd: { enabled: true, amountMinor: 500 },
      vnd: { enabled: true, amountMinor: 100000 },
    },
    ...overrides,
  });
}

function seedPendingSubPurchase(db, purchaseId, overrides = {}) {
  db._store.set(`purchases/${purchaseId}`, {
    purchaseId,
    gatewayEventId:        null,
    providerCheckoutId:    null,
    providerPaymentId:     null,
    providerTransactionId: null,
    uid:                   UID,
    profileId:             null,
    productId:             SUB_PRODUCT,
    gateway:               'bank_qr',
    status:                'pending',
    promoCodeHash:         null,
    grantsSnapshot:        [],
    priceSnapshot:         { amountMinor: 500, currency: 'usd' },
    billingModel:          'subscription',
    subscriptionKey:       SUB_KEY,
    periodDays:            30,
    quotaLimit:            4,
    createdAt:             NOW,
    paidAt:                null,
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

test('createPendingPurchase: PROFILE_ID_REQUIRED when profile-scoped one-time product called without profileId', async () => {
  const db = makeMemoryDb();
  seedProduct(db);
  await assert.rejects(
    () => createPendingPurchase(db, { uid: UID, productId: PRODUCT, gateway: 'stripe', currency: 'usd', now: NOW }),
    { code: 'PROFILE_ID_REQUIRED' },
  );
});

test('createPendingPurchase: subscription product with profile-scoped grants still works without profileId', async () => {
  // tuvi.monthly's grants array is profile-scoped metadata (reused later when
  // a profile is created under quota) — buying the subscription itself must
  // not require a profileId regardless of that grants shape.
  const db = makeMemoryDb();
  seedSubProduct(db, { grants: [{ capability: 'tuvi.questions.full', scopeType: 'profile', scopeParam: 'profileId' }] });
  const result = await createPendingPurchase(db, {
    uid: UID, productId: SUB_PRODUCT, gateway: 'bank_qr', currency: 'usd', now: NOW,
  });
  assert.ok(typeof result.purchaseId === 'string');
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

// ── Subscription products ─────────────────────────────────────────────────────

test('createPendingPurchase: subscription product with empty grants does NOT throw PRODUCT_HAS_NO_GRANTS', async () => {
  const db = makeMemoryDb();
  seedSubProduct(db);
  const result = await createPendingPurchase(db, {
    uid: UID, productId: SUB_PRODUCT, gateway: 'bank_qr', currency: 'usd', now: NOW,
  });
  assert.ok(typeof result.purchaseId === 'string');
});

test('createPendingPurchase: subscription product works without profileId', async () => {
  const db = makeMemoryDb();
  seedSubProduct(db);
  const result = await createPendingPurchase(db, {
    uid: UID, productId: SUB_PRODUCT, gateway: 'bank_qr', currency: 'usd', now: NOW,
  });
  const purchase = db._get(`purchases/${result.purchaseId}`);
  assert.equal(purchase.profileId, null);
  assert.equal(purchase.billingModel, 'subscription');
  assert.equal(purchase.subscriptionKey, SUB_KEY);
  assert.equal(purchase.periodDays, 30);
  assert.equal(purchase.quotaLimit, 4);
});

test('createPendingPurchase: subscription product, no prior subscription → full price (period 1, no discount)', async () => {
  const db = makeMemoryDb();
  seedSubProduct(db);
  const result = await createPendingPurchase(db, {
    uid: UID, productId: SUB_PRODUCT, gateway: 'bank_qr', currency: 'usd', now: NOW,
  });
  assert.equal(result.priceSnapshot.amountMinor, 500);
});

test('createPendingPurchase: subscription product, existing periodNumber 1 → discounted price for period 2', async () => {
  const db = makeMemoryDb();
  seedSubProduct(db);
  db._store.set(`users/${UID}/subscriptions/${SUB_KEY}`, {
    status: 'active', periodNumber: 1, usageThisPeriod: 2, quotaLimit: 4,
    currentPeriodEnd: new Date(NOW.getTime() + 1000),
  });
  const result = await createPendingPurchase(db, {
    uid: UID, productId: SUB_PRODUCT, gateway: 'bank_qr', currency: 'usd', now: NOW,
  });
  assert.equal(result.priceSnapshot.amountMinor, 400); // 500 * 0.8
});

test('completePurchase: subscription product activates a new subscription doc, writes NO entitlement docs', async () => {
  const db = makeMemoryDb();
  seedPendingSubPurchase(db, 'pur_sub_1');

  const result = await completePurchase(db, {
    purchaseId: 'pur_sub_1',
    providerEventId: 'sepay_evt_1',
    gatewayEventId: 'sepay_evt_1',
    now: NOW,
  });

  assert.deepEqual(result, { idempotent: false, purchaseId: 'pur_sub_1' });

  const purchase = db._get('purchases/pur_sub_1');
  assert.equal(purchase.status, 'paid');

  const sub = db._get(`users/${UID}/subscriptions/${SUB_KEY}`);
  assert.ok(sub, 'subscription doc must be created');
  assert.equal(sub.status, 'active');
  assert.equal(sub.periodNumber, 1);
  assert.equal(sub.usageThisPeriod, 0);
  assert.equal(sub.quotaLimit, 4);

  let entitlementCount = 0;
  for (const k of db._store.keys()) {
    if (k.startsWith(`users/${UID}/entitlements/`)) entitlementCount++;
  }
  assert.equal(entitlementCount, 0, 'subscription purchases must not write boolean entitlements');
});

test('completePurchase: subscription renewal increments periodNumber and resets usage', async () => {
  const db = makeMemoryDb();
  db._store.set(`users/${UID}/subscriptions/${SUB_KEY}`, {
    status: 'active', periodNumber: 1, usageThisPeriod: 4, quotaLimit: 4,
    currentPeriodStart: NOW, currentPeriodEnd: new Date(NOW.getTime() + 1000),
  });
  seedPendingSubPurchase(db, 'pur_sub_2', { priceSnapshot: { amountMinor: 400, currency: 'usd' } });

  await completePurchase(db, {
    purchaseId: 'pur_sub_2',
    providerEventId: 'sepay_evt_2',
    gatewayEventId: 'sepay_evt_2',
    now: NOW,
  });

  const sub = db._get(`users/${UID}/subscriptions/${SUB_KEY}`);
  assert.equal(sub.periodNumber, 2);
  assert.equal(sub.usageThisPeriod, 0, 'usage resets on renewal even though prior period was exhausted');
});

// ── bundle products (product.quotas — one subscription, several quota keys) ────

const BUNDLE_PRODUCT = 'tuviai.bundle.monthly';

function seedBundleProduct(db, overrides = {}) {
  db._store.set(`products/${BUNDLE_PRODUCT}`, {
    productId:    BUNDLE_PRODUCT,
    status:       'active',
    billingModel: 'subscription',
    periodDays:   30,
    // 'tuvi_answers' is deliberately NOT the pre-existing 'tuvi' key
    // (tuviProfiles.js uses 'tuvi' for a different quota: new PROFILE
    // creation, 4/month, under the old tuvi.monthly product).
    quotas:       { tuvi_answers: 10, phongthuy: 4 },
    grants:       [],
    pricing: {
      usd: { enabled: true, amountMinor: 999 },
      vnd: { enabled: true, amountMinor: 249000 },
    },
    ...overrides,
  });
}

test('createPendingPurchase: bundle product snapshots quotas, uses flat price (no renewal-discount lookup)', async () => {
  const db = makeMemoryDb();
  seedBundleProduct(db);
  // Even with prior period history that WOULD trigger a legacy renewalDiscount
  // on a single-key product, the bundle must ignore it and charge full price —
  // its renewal incentive is a Stripe Promotion Code, not this mechanism.
  db._store.set(`users/${UID}/subscriptions/tuvi_answers`, {
    status: 'active', periodNumber: 1, usageThisPeriod: 2, quotaLimit: 10,
    currentPeriodEnd: new Date(NOW.getTime() + 1000),
  });

  const result = await createPendingPurchase(db, {
    uid: UID, productId: BUNDLE_PRODUCT, gateway: 'stripe', currency: 'usd', now: NOW,
  });
  assert.equal(result.priceSnapshot.amountMinor, 999);

  const purchase = db._get(`purchases/${result.purchaseId}`);
  assert.deepEqual(purchase.quotas, { tuvi_answers: 10, phongthuy: 4 });
  assert.equal(purchase.subscriptionKey, null);
  assert.equal(purchase.quotaLimit, null);
});

test('completePurchase: bundle purchase renews BOTH tuvi_answers and phongthuy docs, writes no entitlements', async () => {
  const db = makeMemoryDb();
  seedBundleProduct(db);
  db._store.set('purchases/pur_bundle_1', {
    purchaseId: 'pur_bundle_1', uid: UID, profileId: null, productId: BUNDLE_PRODUCT,
    gateway: 'stripe', status: 'pending', promoCodeHash: null, grantsSnapshot: [],
    priceSnapshot: { amountMinor: 999, currency: 'usd' },
    billingModel: 'subscription', subscriptionKey: null, quotaLimit: null,
    quotas: { tuvi_answers: 10, phongthuy: 4 }, periodDays: 30,
    createdAt: NOW, paidAt: null,
  });

  const result = await completePurchase(db, {
    purchaseId: 'pur_bundle_1', providerEventId: 'stripe_evt_1', gatewayEventId: 'stripe_evt_1', now: NOW,
  });
  assert.deepEqual(result, { idempotent: false, purchaseId: 'pur_bundle_1' });

  const tuviSub = db._get(`users/${UID}/subscriptions/tuvi_answers`);
  assert.equal(tuviSub.quotaLimit, 10);
  assert.equal(tuviSub.periodNumber, 1);

  const phongthuySub = db._get(`users/${UID}/subscriptions/phongthuy`);
  assert.equal(phongthuySub.quotaLimit, 4);
  assert.equal(phongthuySub.periodNumber, 1);

  let entitlementCount = 0;
  for (const k of db._store.keys()) {
    if (k.startsWith(`users/${UID}/entitlements/`)) entitlementCount++;
  }
  assert.equal(entitlementCount, 0);
});

test('completeStripeRenewal: bundle auto-renewal (period 2+) fans out to both keys', async () => {
  const db = makeMemoryDb();
  db._store.set(`users/${UID}/subscriptions/tuvi_answers`, {
    status: 'active', periodNumber: 1, usageThisPeriod: 10, quotaLimit: 10,
    currentPeriodEnd: new Date(NOW.getTime() + 1000),
  });
  db._store.set(`users/${UID}/subscriptions/phongthuy`, {
    status: 'active', periodNumber: 1, usageThisPeriod: 3, quotaLimit: 4,
    currentPeriodEnd: new Date(NOW.getTime() + 1000),
  });

  const result = await completeStripeRenewal(db, {
    invoiceId: 'in_bundle_1',
    uid: UID,
    quotas: { tuvi_answers: 10, phongthuy: 4 },
    productId: BUNDLE_PRODUCT,
    periodDays: 30,
    amountMinor: 999,
    currency: 'usd',
    now: NOW,
  });
  assert.equal(result.idempotent, false);

  const tuviSub = db._get(`users/${UID}/subscriptions/tuvi_answers`);
  assert.equal(tuviSub.periodNumber, 2);
  assert.equal(tuviSub.usageThisPeriod, 0);

  const phongthuySub = db._get(`users/${UID}/subscriptions/phongthuy`);
  assert.equal(phongthuySub.periodNumber, 2);
  assert.equal(phongthuySub.usageThisPeriod, 0);

  const purchase = db._get(`purchases/${result.purchaseId}`);
  assert.deepEqual(purchase.quotas, { tuvi_answers: 10, phongthuy: 4 });
  assert.equal(purchase.subscriptionKey, null);
});

// ── completeStripeRenewal ──────────────────────────────────────────────────────

test('completeStripeRenewal: first renewal creates subscription doc, writes purchase, no entitlements', async () => {
  const db = makeMemoryDb();

  const result = await completeStripeRenewal(db, {
    invoiceId: 'in_test_1',
    uid: UID,
    subscriptionKey: SUB_KEY,
    productId: SUB_PRODUCT,
    periodDays: 30,
    quotaLimit: 4,
    amountMinor: 500,
    currency: 'usd',
    now: NOW,
  });

  assert.equal(result.idempotent, false);
  assert.ok(typeof result.purchaseId === 'string');

  const sub = db._get(`users/${UID}/subscriptions/${SUB_KEY}`);
  assert.equal(sub.status, 'active');
  assert.equal(sub.periodNumber, 1);
  assert.equal(sub.usageThisPeriod, 0);

  const purchase = db._get(`purchases/${result.purchaseId}`);
  assert.equal(purchase.gateway, 'stripe');
  assert.equal(purchase.status, 'paid');
  assert.equal(purchase.billingModel, 'subscription');
  assert.equal(purchase.priceSnapshot.amountMinor, 500);
  assert.equal(purchase.gatewayEventId, 'in_test_1');

  let entitlementCount = 0;
  for (const k of db._store.keys()) if (k.startsWith(`users/${UID}/entitlements/`)) entitlementCount++;
  assert.equal(entitlementCount, 0, 'Stripe subscription renewal must not write boolean entitlements');
});

test('completeStripeRenewal: second call with a different invoiceId renews again (periodNumber increments)', async () => {
  const db = makeMemoryDb();

  await completeStripeRenewal(db, {
    invoiceId: 'in_period_1', uid: UID, subscriptionKey: SUB_KEY, productId: SUB_PRODUCT,
    periodDays: 30, quotaLimit: 4, amountMinor: 500, currency: 'usd', now: NOW,
  });
  await completeStripeRenewal(db, {
    invoiceId: 'in_period_2', uid: UID, subscriptionKey: SUB_KEY, productId: SUB_PRODUCT,
    periodDays: 30, quotaLimit: 4, amountMinor: 500, currency: 'usd', now: NOW,
  });

  const sub = db._get(`users/${UID}/subscriptions/${SUB_KEY}`);
  assert.equal(sub.periodNumber, 2);
});

test('completeStripeRenewal: same invoiceId twice is idempotent, does not double-renew', async () => {
  const db = makeMemoryDb();

  const r1 = await completeStripeRenewal(db, {
    invoiceId: 'in_dup', uid: UID, subscriptionKey: SUB_KEY, productId: SUB_PRODUCT,
    periodDays: 30, quotaLimit: 4, amountMinor: 500, currency: 'usd', now: NOW,
  });
  const r2 = await completeStripeRenewal(db, {
    invoiceId: 'in_dup', uid: UID, subscriptionKey: SUB_KEY, productId: SUB_PRODUCT,
    periodDays: 30, quotaLimit: 4, amountMinor: 500, currency: 'usd', now: NOW,
  });

  assert.equal(r2.idempotent, true);
  assert.equal(r2.purchaseId, r1.purchaseId);

  const sub = db._get(`users/${UID}/subscriptions/${SUB_KEY}`);
  assert.equal(sub.periodNumber, 1, 'must not renew twice for the same invoice');
});

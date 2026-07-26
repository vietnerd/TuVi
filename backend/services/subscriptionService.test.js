'use strict';

const { test } = require('node:test');
const assert   = require('node:assert/strict');
const {
  getSubscription,
  renewPeriod,
  renewBundlePeriod,
  consumeQuota,
  releaseQuota,
  priceForNextPeriod,
} = require('./subscriptionService');

// ── In-memory Firestore double (same shape as promoService.test.js) ──────────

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
      collection: (sub) => ({
        doc: (id) => makeDocRef(`${path}/${sub}/${id}`),
      }),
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

const UID = 'user_1';
const KEY = 'tuvi';
const NOW = new Date('2026-07-01T00:00:00Z');

const PRODUCT = {
  productId: 'tuvi.monthly',
  periodDays: 30,
  quota: { metric: 'profiles', limit: 4 },
  renewalDiscount: { onPeriodNumber: 2, percentOff: 20 },
  pricing: {
    usd: { amountMinor: 500, currency: 'USD', enabled: true },
    vnd: { amountMinor: 100000, currency: 'VND', enabled: true },
  },
};

// ── getSubscription ───────────────────────────────────────────────────────────

test('getSubscription: no doc → not active, exists false', async () => {
  const db = makeMemoryDb();
  const r = await getSubscription(db, UID, KEY, NOW);
  assert.deepEqual(r, { exists: false, isActive: false, data: null });
});

test('getSubscription: active status + future period end → isActive true', async () => {
  const db = makeMemoryDb();
  db._store.set(`users/${UID}/subscriptions/${KEY}`, {
    status: 'active',
    currentPeriodEnd: new Date(NOW.getTime() + 10_000),
  });
  const r = await getSubscription(db, UID, KEY, NOW);
  assert.equal(r.exists, true);
  assert.equal(r.isActive, true);
});

test('getSubscription: active status but period already ended → isActive false', async () => {
  const db = makeMemoryDb();
  db._store.set(`users/${UID}/subscriptions/${KEY}`, {
    status: 'active',
    currentPeriodEnd: new Date(NOW.getTime() - 10_000),
  });
  const r = await getSubscription(db, UID, KEY, NOW);
  assert.equal(r.isActive, false);
});

test('getSubscription: status expired → isActive false even if period end is future', async () => {
  const db = makeMemoryDb();
  db._store.set(`users/${UID}/subscriptions/${KEY}`, {
    status: 'expired',
    currentPeriodEnd: new Date(NOW.getTime() + 10_000),
  });
  const r = await getSubscription(db, UID, KEY, NOW);
  assert.equal(r.isActive, false);
});

// ── renewPeriod ───────────────────────────────────────────────────────────────

test('renewPeriod: first ever renewal → periodNumber 1, usage reset to 0', async () => {
  const db = makeMemoryDb();
  await db.runTransaction(async (tx) => {
    const r = await renewPeriod(tx, db, UID, KEY, PRODUCT, NOW);
    assert.equal(r.periodNumber, 1);
  });
  const stored = db._get(`users/${UID}/subscriptions/${KEY}`);
  assert.equal(stored.status, 'active');
  assert.equal(stored.periodNumber, 1);
  assert.equal(stored.usageThisPeriod, 0);
  assert.equal(stored.quotaLimit, 4);
  assert.equal(stored.currentPeriodEnd.getTime(), NOW.getTime() + 30 * 24 * 60 * 60 * 1000);
});

test('renewPeriod: second renewal increments periodNumber and resets usage', async () => {
  const db = makeMemoryDb();
  db._store.set(`users/${UID}/subscriptions/${KEY}`, {
    status: 'active', periodNumber: 1, usageThisPeriod: 3, quotaLimit: 4,
    currentPeriodStart: NOW, currentPeriodEnd: new Date(NOW.getTime() + 1000),
  });
  const later = new Date(NOW.getTime() + 31 * 24 * 60 * 60 * 1000);
  await db.runTransaction(async (tx) => {
    const r = await renewPeriod(tx, db, UID, KEY, PRODUCT, later);
    assert.equal(r.periodNumber, 2);
  });
  const stored = db._get(`users/${UID}/subscriptions/${KEY}`);
  assert.equal(stored.periodNumber, 2);
  assert.equal(stored.usageThisPeriod, 0, 'usage must reset on renewal even if not exhausted');
});

// ── renewBundlePeriod ─────────────────────────────────────────────────────────

// 'tuvi_answers' is deliberately NOT the same key as the pre-existing 'tuvi'
// subscriptionKey (tuviProfiles.js uses 'tuvi' to limit new PROFILE creation
// to 4/month under the old tuvi.monthly product) — a different action with a
// different quota, so it must not share a counter with the bundle's answer quota.
const BUNDLE_PRODUCT = {
  productId: 'tuviai.bundle.monthly',
  periodDays: 30,
  quotas: { tuvi_answers: 10, phongthuy: 4 },
};

test('renewBundlePeriod: first purchase → creates BOTH keyed docs, period 1, correct per-key limits', async () => {
  const db = makeMemoryDb();
  let result;
  await db.runTransaction(async (tx) => {
    result = await renewBundlePeriod(tx, db, UID, BUNDLE_PRODUCT, NOW);
  });
  assert.equal(result.tuvi_answers.periodNumber, 1);
  assert.equal(result.phongthuy.periodNumber, 1);

  const tuviDoc = db._get(`users/${UID}/subscriptions/tuvi_answers`);
  assert.equal(tuviDoc.quotaLimit, 10);
  assert.equal(tuviDoc.usageThisPeriod, 0);
  assert.equal(tuviDoc.productId, 'tuviai.bundle.monthly');

  const phongthuyDoc = db._get(`users/${UID}/subscriptions/phongthuy`);
  assert.equal(phongthuyDoc.quotaLimit, 4);
  assert.equal(phongthuyDoc.usageThisPeriod, 0);

  // Same period window on both — one Stripe subscription, one renewal event.
  assert.equal(tuviDoc.currentPeriodEnd.getTime(), phongthuyDoc.currentPeriodEnd.getTime());
});

test('renewBundlePeriod: does not touch or collide with the unrelated old tuvi (profile-quota) doc', async () => {
  const db = makeMemoryDb();
  // Simulate a customer who already has the OLD standalone tuvi.monthly
  // profile-creation quota active under key 'tuvi' — a different feature
  // entirely, must be left completely untouched by the bundle renewal.
  db._store.set(`users/${UID}/subscriptions/tuvi`, {
    status: 'active', periodNumber: 5, usageThisPeriod: 3, quotaLimit: 4,
    currentPeriodStart: NOW, currentPeriodEnd: new Date(NOW.getTime() + 1000),
  });
  await db.runTransaction(async (tx) => {
    await renewBundlePeriod(tx, db, UID, BUNDLE_PRODUCT, NOW);
  });

  const oldProfileQuotaDoc = db._get(`users/${UID}/subscriptions/tuvi`);
  assert.equal(oldProfileQuotaDoc.periodNumber, 5, 'untouched — different key, different feature');
  assert.equal(oldProfileQuotaDoc.usageThisPeriod, 3, 'untouched');

  const tuviAnswersDoc = db._get(`users/${UID}/subscriptions/tuvi_answers`);
  assert.equal(tuviAnswersDoc.periodNumber, 1, 'brand new counter for the bundle, no shared history');

  const phongthuyDoc = db._get(`users/${UID}/subscriptions/phongthuy`);
  assert.equal(phongthuyDoc.periodNumber, 1);
});

test('renewBundlePeriod: renewed docs are independently consumable via the existing consumeQuota', async () => {
  const db = makeMemoryDb();
  await db.runTransaction(async (tx) => {
    await renewBundlePeriod(tx, db, UID, BUNDLE_PRODUCT, NOW);
  });
  const tuviResult = await consumeQuota(db, UID, 'tuvi_answers', NOW);
  assert.equal(tuviResult.allowed, true);
  assert.equal(tuviResult.quotaLimit, 10);

  const phongthuyResult = await consumeQuota(db, UID, 'phongthuy', NOW);
  assert.equal(phongthuyResult.allowed, true);
  assert.equal(phongthuyResult.quotaLimit, 4);
});

// ── consumeQuota ──────────────────────────────────────────────────────────────

test('consumeQuota: no subscription doc → NOT_SUBSCRIBED', async () => {
  const db = makeMemoryDb();
  const r = await consumeQuota(db, UID, KEY, NOW);
  assert.deepEqual(r, { allowed: false, reason: 'NOT_SUBSCRIBED' });
});

test('consumeQuota: expired period → EXPIRED', async () => {
  const db = makeMemoryDb();
  db._store.set(`users/${UID}/subscriptions/${KEY}`, {
    status: 'active', usageThisPeriod: 0, quotaLimit: 4,
    currentPeriodEnd: new Date(NOW.getTime() - 1000),
  });
  const r = await consumeQuota(db, UID, KEY, NOW);
  assert.deepEqual(r, { allowed: false, reason: 'EXPIRED' });
});

test('consumeQuota: under limit → allowed, usage incremented', async () => {
  const db = makeMemoryDb();
  db._store.set(`users/${UID}/subscriptions/${KEY}`, {
    status: 'active', usageThisPeriod: 1, quotaLimit: 4,
    currentPeriodEnd: new Date(NOW.getTime() + 10_000),
  });
  const r = await consumeQuota(db, UID, KEY, NOW);
  assert.equal(r.allowed, true);
  assert.equal(r.usageThisPeriod, 2);
  const stored = db._get(`users/${UID}/subscriptions/${KEY}`);
  assert.equal(stored.usageThisPeriod, 2);
});

test('consumeQuota: at limit → QUOTA_EXCEEDED, no increment', async () => {
  const db = makeMemoryDb();
  db._store.set(`users/${UID}/subscriptions/${KEY}`, {
    status: 'active', usageThisPeriod: 4, quotaLimit: 4,
    currentPeriodEnd: new Date(NOW.getTime() + 10_000),
  });
  const r = await consumeQuota(db, UID, KEY, NOW);
  assert.deepEqual(r, { allowed: false, reason: 'QUOTA_EXCEEDED' });
  const stored = db._get(`users/${UID}/subscriptions/${KEY}`);
  assert.equal(stored.usageThisPeriod, 4, 'must not increment past limit');
});

test('consumeQuota: 4 sequential calls succeed, 5th is blocked (limit=4)', async () => {
  const db = makeMemoryDb();
  db._store.set(`users/${UID}/subscriptions/${KEY}`, {
    status: 'active', usageThisPeriod: 0, quotaLimit: 4,
    currentPeriodEnd: new Date(NOW.getTime() + 10_000),
  });
  for (let i = 1; i <= 4; i++) {
    const r = await consumeQuota(db, UID, KEY, NOW);
    assert.equal(r.allowed, true, `call ${i} should be allowed`);
  }
  const r5 = await consumeQuota(db, UID, KEY, NOW);
  assert.equal(r5.allowed, false);
  assert.equal(r5.reason, 'QUOTA_EXCEEDED');
});

// ── releaseQuota ──────────────────────────────────────────────────────────────

test('releaseQuota: decrements usageThisPeriod by 1', async () => {
  const db = makeMemoryDb();
  db._store.set(`users/${UID}/subscriptions/${KEY}`, {
    status: 'active', usageThisPeriod: 2, quotaLimit: 4,
    currentPeriodEnd: new Date(NOW.getTime() + 10_000),
  });
  await releaseQuota(db, UID, KEY, NOW);
  const stored = db._get(`users/${UID}/subscriptions/${KEY}`);
  assert.equal(stored.usageThisPeriod, 1);
});

test('releaseQuota: never goes below 0', async () => {
  const db = makeMemoryDb();
  db._store.set(`users/${UID}/subscriptions/${KEY}`, {
    status: 'active', usageThisPeriod: 0, quotaLimit: 4,
    currentPeriodEnd: new Date(NOW.getTime() + 10_000),
  });
  await releaseQuota(db, UID, KEY, NOW);
  const stored = db._get(`users/${UID}/subscriptions/${KEY}`);
  assert.equal(stored.usageThisPeriod, 0);
});

test('releaseQuota: no-op when no subscription doc exists', async () => {
  const db = makeMemoryDb();
  await releaseQuota(db, UID, KEY, NOW); // must not throw
  assert.equal(db._get(`users/${UID}/subscriptions/${KEY}`), undefined);
});

test('consumeQuota then releaseQuota round-trips back to original usage', async () => {
  const db = makeMemoryDb();
  db._store.set(`users/${UID}/subscriptions/${KEY}`, {
    status: 'active', usageThisPeriod: 1, quotaLimit: 4,
    currentPeriodEnd: new Date(NOW.getTime() + 10_000),
  });
  const claim = await consumeQuota(db, UID, KEY, NOW);
  assert.equal(claim.allowed, true);
  assert.equal(db._get(`users/${UID}/subscriptions/${KEY}`).usageThisPeriod, 2);

  await releaseQuota(db, UID, KEY, NOW);
  assert.equal(db._get(`users/${UID}/subscriptions/${KEY}`).usageThisPeriod, 1);
});

// ── priceForNextPeriod ────────────────────────────────────────────────────────

test('priceForNextPeriod: no subscription yet (first purchase, period 1) → full price', () => {
  const r = priceForNextPeriod(PRODUCT, null);
  assert.equal(r.usd.amountMinor, 500);
  assert.equal(r.vnd.amountMinor, 100000);
});

test('priceForNextPeriod: current periodNumber 1 → next is 2 → discount applied', () => {
  const r = priceForNextPeriod(PRODUCT, { periodNumber: 1 });
  assert.equal(r.usd.amountMinor, 400);   // 500 * 0.8
  assert.equal(r.vnd.amountMinor, 80000); // 100000 * 0.8
});

test('priceForNextPeriod: current periodNumber 2 → next is 3 → full price again', () => {
  const r = priceForNextPeriod(PRODUCT, { periodNumber: 2 });
  assert.equal(r.usd.amountMinor, 500);
  assert.equal(r.vnd.amountMinor, 100000);
});

test('priceForNextPeriod: product with no renewalDiscount → always full price', () => {
  const productNoDiscount = { ...PRODUCT, renewalDiscount: undefined };
  const r = priceForNextPeriod(productNoDiscount, { periodNumber: 1 });
  assert.equal(r.usd.amountMinor, 500);
});

test('priceForNextPeriod: preserves other pricing fields (currency, enabled)', () => {
  const r = priceForNextPeriod(PRODUCT, { periodNumber: 1 });
  assert.equal(r.usd.currency, 'USD');
  assert.equal(r.usd.enabled, true);
});

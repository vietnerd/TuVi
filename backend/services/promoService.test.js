'use strict';

const { test }                         = require('node:test');
const assert                           = require('node:assert/strict');
const { normalizeCode, hashCode, redeemPromo } = require('./promoService');

// ── In-memory Firestore double ────────────────────────────────────────────────
// Supports chained subcollections, where() queries, and runTransaction.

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

// ── Seed helpers ──────────────────────────────────────────────────────────────

const NOW      = new Date('2026-06-20T10:00:00Z');
const UID      = 'user_abc';
const PID      = 'profile_xyz';
const HASH_KEY = hashCode(normalizeCode('TUVI2026'));

const SINGLE_GRANT = [{ capability: 'tuvi.questions.full', scopeType: 'profile', scopeParam: 'profileId' }];
const BUNDLE_GRANTS = [
  { capability: 'tuvi.questions.full',  scopeType: 'profile', scopeParam: 'profileId' },
  { capability: 'tuvi.reading.premium', scopeType: 'account', scopeParam: 'uid' },
];
const ACCOUNT_GRANT = [{ capability: 'phongthuy.dat.full', scopeType: 'account', scopeParam: 'uid' }];
const HASH_KEY_ACCOUNT = hashCode(normalizeCode('DATVIP2026'));

const SUB_TUVI_GRANTS = [{ capability: 'tuvi.questions.full', scopeType: 'profile', scopeParam: 'profileId' }];
const HASH_KEY_SUB_TUVI  = hashCode(normalizeCode('TUVIMONTHLY2026'));
const HASH_KEY_SUB_TUVI2 = hashCode(normalizeCode('TUVIMONTHLY2026B')); // 2nd code, same product — for renewal test

function seedSubProduct(db, overrides = {}) {
  const doc = {
    productId:       'tuvi.monthly',
    version:         1,
    status:          'active',
    billingModel:    'subscription',
    subscriptionKey: 'tuvi',
    periodDays:      30,
    quota:           { metric: 'profiles', limit: 4 },
    grants:          SUB_TUVI_GRANTS, // profile-scoped metadata, reused later at profile-creation time — NOT written directly
    ...overrides,
  };
  db._store.set(`products/${doc.productId}`, doc);
}

function seedSubPromo(db, hashKey, overrides = {}) {
  db._store.set(`promo_codes/${hashKey}`, {
    codeHash:     hashKey,
    status:       'active',
    productId:    'tuvi.monthly',
    maxUses:      100,
    usedCount:    0,
    perUserLimit: 1,
    validFrom:    null,
    expiresAt:    null,
    ...overrides,
  });
}

function seedPromo(db, overrides = {}) {
  db._store.set(`promo_codes/${HASH_KEY}`, {
    codeHash:     HASH_KEY,
    status:       'active',
    productId:    'tuvi.questions.full',
    maxUses:      100,
    usedCount:    0,
    perUserLimit: 1,
    validFrom:    null,
    expiresAt:    null,
    ...overrides,
  });
}

function seedProduct(db, grants = SINGLE_GRANT) {
  db._store.set('products/tuvi.questions.full', {
    productId:  'tuvi.questions.full',
    version:    1,
    status:     'active',
    grants,
  });
}

function seedAccountPromo(db, overrides = {}) {
  db._store.set(`promo_codes/${HASH_KEY_ACCOUNT}`, {
    codeHash:     HASH_KEY_ACCOUNT,
    status:       'active',
    productId:    'phongthuy.dat.full',
    maxUses:      100,
    usedCount:    0,
    perUserLimit: 1,
    validFrom:    null,
    expiresAt:    null,
    ...overrides,
  });
}

function seedAccountProduct(db) {
  db._store.set('products/phongthuy.dat.full', {
    productId: 'phongthuy.dat.full',
    version:   1,
    status:    'active',
    grants:    ACCOUNT_GRANT,
  });
}

// ── normalizeCode ─────────────────────────────────────────────────────────────

test('normalizeCode: uppercases lowercase input', () => {
  assert.equal(normalizeCode('tuvi2026'), 'TUVI2026');
});

test('normalizeCode: trims leading and trailing whitespace', () => {
  assert.equal(normalizeCode('  TUVI2026  '), 'TUVI2026');
});

test('normalizeCode: mixed case + whitespace → canonical form', () => {
  assert.equal(normalizeCode(' Tuvi2026 '), 'TUVI2026');
});

test('normalizeCode: already normalized is idempotent', () => {
  assert.equal(normalizeCode('TUVI2026'), 'TUVI2026');
});

// ── hashCode ──────────────────────────────────────────────────────────────────

test('hashCode: same input always produces same hash', () => {
  assert.equal(hashCode('TUVI2026'), hashCode('TUVI2026'));
});

test('hashCode: different inputs produce different hashes', () => {
  assert.notEqual(hashCode('TUVI2026'), hashCode('OTHER9999'));
});

test('hashCode: returns 64-char hex string (SHA-256)', () => {
  const h = hashCode('TUVI2026');
  assert.match(h, /^[0-9a-f]{64}$/);
});

// ── redeemPromo — happy path ──────────────────────────────────────────────────

test('redeemPromo: happy path returns purchaseId, idempotent=false', async () => {
  const db = makeMemoryDb();
  seedPromo(db);
  seedProduct(db);

  const result = await redeemPromo(db, { rawCode: 'TUVI2026', uid: UID, profileId: PID, now: NOW });
  assert.equal(result.idempotent, false);
  assert.ok(typeof result.purchaseId === 'string' && result.purchaseId.length > 0);
});

test('redeemPromo: normalizes raw code — lowercase matches uppercase', async () => {
  const db = makeMemoryDb();
  seedPromo(db);
  seedProduct(db);

  const r1 = await redeemPromo(db, { rawCode: 'tuvi2026', uid: UID, profileId: PID, now: NOW });
  assert.equal(r1.idempotent, false, 'first call should not be idempotent');
});

test('redeemPromo: purchase doc has gateway=promotion, status=paid, amountMinor=0', async () => {
  const db = makeMemoryDb();
  seedPromo(db);
  seedProduct(db);

  const { purchaseId } = await redeemPromo(db, { rawCode: 'TUVI2026', uid: UID, profileId: PID, now: NOW });
  const purchase = db._get(`purchases/${purchaseId}`);

  assert.equal(purchase.gateway,                    'promotion');
  assert.equal(purchase.status,                     'paid');
  assert.equal(purchase.priceSnapshot.amountMinor,  0);
  assert.equal(purchase.priceSnapshot.currency,     'USD');
  assert.equal(purchase.uid,                        UID);
  assert.equal(purchase.profileId,                  PID);
});

test('redeemPromo: no raw code stored in purchase doc', async () => {
  const db = makeMemoryDb();
  seedPromo(db);
  seedProduct(db);

  const { purchaseId } = await redeemPromo(db, { rawCode: 'TUVI2026', uid: UID, profileId: PID, now: NOW });
  const purchase = db._get(`purchases/${purchaseId}`);

  assert.equal(purchase.code,             undefined, 'raw code must not appear in purchase');
  assert.equal(purchase.normalizedCode,   undefined);
  assert.equal(purchase.promoCode,        undefined);
  assert.ok(purchase.promoCodeHash,       'hash must be stored');
  assert.equal(purchase.promoCodeHash,    HASH_KEY);
});

test('redeemPromo: entitlement doc written for single grant', async () => {
  const db = makeMemoryDb();
  seedPromo(db);
  seedProduct(db);

  const { purchaseId } = await redeemPromo(db, { rawCode: 'TUVI2026', uid: UID, profileId: PID, now: NOW });
  const ent = db._get(`users/${UID}/entitlements/${purchaseId}--0`);

  assert.ok(ent,                                   'entitlement must exist');
  assert.equal(ent.capability,   'tuvi.questions.full');
  assert.equal(ent.scopeType,    'profile');
  assert.equal(ent.scopeId,      PID);
  assert.equal(ent.source,       'promotion');
  assert.equal(ent.status,       'active');
});

test('redeemPromo: bundle grants — 2 entitlement docs written', async () => {
  const db = makeMemoryDb();
  seedPromo(db);
  seedProduct(db, BUNDLE_GRANTS);

  const { purchaseId } = await redeemPromo(db, { rawCode: 'TUVI2026', uid: UID, profileId: PID, now: NOW });

  const ent0 = db._get(`users/${UID}/entitlements/${purchaseId}--0`);
  const ent1 = db._get(`users/${UID}/entitlements/${purchaseId}--1`);
  assert.ok(ent0, 'grant 0 must exist');
  assert.ok(ent1, 'grant 1 must exist');
  assert.equal(ent0.scopeId,   PID);
  assert.equal(ent1.scopeId,   'account');
  assert.equal(ent1.scopeType, 'account');
});

test('redeemPromo: redemption doc written (no raw code)', async () => {
  const db = makeMemoryDb();
  seedPromo(db);
  seedProduct(db);

  await redeemPromo(db, { rawCode: 'TUVI2026', uid: UID, profileId: PID, now: NOW });
  const redemption = db._get(`promo_codes/${HASH_KEY}/redemptions/${UID}--${PID}`);

  assert.ok(redemption, 'redemption doc must exist');
  assert.equal(redemption.uid,       UID);
  assert.equal(redemption.profileId, PID);
  assert.equal(redemption.code,      undefined, 'raw code must not appear in redemption');
});

test('redeemPromo: usedCount incremented on promo doc', async () => {
  const db = makeMemoryDb();
  seedPromo(db, { usedCount: 5 });
  seedProduct(db);

  await redeemPromo(db, { rawCode: 'TUVI2026', uid: UID, profileId: PID, now: NOW });

  const promo = db._get(`promo_codes/${HASH_KEY}`);
  assert.equal(promo.usedCount, 6);
});

test('redeemPromo: promo status becomes exhausted when maxUses reached', async () => {
  const db = makeMemoryDb();
  seedPromo(db, { usedCount: 99, maxUses: 100 });
  seedProduct(db);

  await redeemPromo(db, { rawCode: 'TUVI2026', uid: UID, profileId: PID, now: NOW });

  const promo = db._get(`promo_codes/${HASH_KEY}`);
  assert.equal(promo.usedCount, 100);
  assert.equal(promo.status,    'exhausted');
});

// ── redeemPromo — idempotency ─────────────────────────────────────────────────

test('redeemPromo: same (uid, profileId) twice returns same purchaseId', async () => {
  const db = makeMemoryDb();
  seedPromo(db, { perUserLimit: 10 }); // high limit so per-user doesn't block
  seedProduct(db);

  const r1 = await redeemPromo(db, { rawCode: 'TUVI2026', uid: UID, profileId: PID, now: NOW });
  const r2 = await redeemPromo(db, { rawCode: 'TUVI2026', uid: UID, profileId: PID, now: NOW });

  assert.equal(r1.purchaseId,  r2.purchaseId);
  assert.equal(r2.idempotent,  true);
});

test('redeemPromo: idempotent retry does not create duplicate purchase docs', async () => {
  const db = makeMemoryDb();
  seedPromo(db, { perUserLimit: 10 });
  seedProduct(db);

  const r1 = await redeemPromo(db, { rawCode: 'TUVI2026', uid: UID, profileId: PID, now: NOW });
  await redeemPromo(db, { rawCode: 'TUVI2026', uid: UID, profileId: PID, now: NOW });

  let purchaseCount = 0;
  for (const k of db._store.keys()) {
    if (k.startsWith('purchases/')) purchaseCount++;
  }
  assert.equal(purchaseCount, 1);
  assert.ok(db._get(`purchases/${r1.purchaseId}`), 'original purchase must still exist');
});

// ── redeemPromo — promo eligibility errors ────────────────────────────────────

test('redeemPromo: PROMO_NOT_FOUND when code does not exist', async () => {
  const db = makeMemoryDb();
  await assert.rejects(
    () => redeemPromo(db, { rawCode: 'BADCODE', uid: UID, profileId: PID, now: NOW }),
    { code: 'PROMO_NOT_FOUND' },
  );
});

test('redeemPromo: PROMO_DISABLED when status is disabled', async () => {
  const db = makeMemoryDb();
  seedPromo(db, { status: 'disabled' });
  seedProduct(db);
  await assert.rejects(
    () => redeemPromo(db, { rawCode: 'TUVI2026', uid: UID, profileId: PID, now: NOW }),
    { code: 'PROMO_DISABLED' },
  );
});

test('redeemPromo: PROMO_EXPIRED when expiresAt is in the past', async () => {
  const db = makeMemoryDb();
  seedPromo(db, { expiresAt: new Date('2020-01-01') });
  seedProduct(db);
  await assert.rejects(
    () => redeemPromo(db, { rawCode: 'TUVI2026', uid: UID, profileId: PID, now: NOW }),
    { code: 'PROMO_EXPIRED' },
  );
});

test('redeemPromo: PROMO_NOT_YET_VALID when validFrom is in the future', async () => {
  const db = makeMemoryDb();
  seedPromo(db, { validFrom: new Date('2099-01-01') });
  seedProduct(db);
  await assert.rejects(
    () => redeemPromo(db, { rawCode: 'TUVI2026', uid: UID, profileId: PID, now: NOW }),
    { code: 'PROMO_NOT_YET_VALID' },
  );
});

test('redeemPromo: PROMO_EXHAUSTED when usedCount >= maxUses', async () => {
  const db = makeMemoryDb();
  seedPromo(db, { usedCount: 100, maxUses: 100 });
  seedProduct(db);
  await assert.rejects(
    () => redeemPromo(db, { rawCode: 'TUVI2026', uid: UID, profileId: PID, now: NOW }),
    { code: 'PROMO_EXHAUSTED' },
  );
});

test('redeemPromo: PROMO_EXHAUSTED when status already exhausted', async () => {
  const db = makeMemoryDb();
  seedPromo(db, { status: 'exhausted', usedCount: 100, maxUses: 100 });
  seedProduct(db);
  await assert.rejects(
    () => redeemPromo(db, { rawCode: 'TUVI2026', uid: UID, profileId: PID, now: NOW }),
    { code: 'PROMO_EXHAUSTED' },
  );
});

test('redeemPromo: maxUses=null means unlimited — no global limit error', async () => {
  const db = makeMemoryDb();
  seedPromo(db, { maxUses: null, usedCount: 9999 });
  seedProduct(db);
  const result = await redeemPromo(db, { rawCode: 'TUVI2026', uid: UID, profileId: PID, now: NOW });
  assert.equal(result.idempotent, false);
});

test('redeemPromo: PROMO_USER_LIMIT_EXCEEDED when perUserLimit reached', async () => {
  const db = makeMemoryDb();
  seedPromo(db, { perUserLimit: 1 });
  seedProduct(db);

  // Simulate counter at limit for this uid
  db._store.set(`promo_codes/${HASH_KEY}/user_counters/${UID}`, { count: 1 });

  await assert.rejects(
    () => redeemPromo(db, { rawCode: 'TUVI2026', uid: UID, profileId: PID, now: NOW }),
    { code: 'PROMO_USER_LIMIT_EXCEEDED' },
  );
});

test('redeemPromo: perUserLimit=2 allows second profileId, blocks third', async () => {
  const db = makeMemoryDb();
  seedPromo(db, { perUserLimit: 2 });
  seedProduct(db);

  // First redemption
  await redeemPromo(db, { rawCode: 'TUVI2026', uid: UID, profileId: 'pid_a', now: NOW });
  // Second redemption (different profileId)
  await redeemPromo(db, { rawCode: 'TUVI2026', uid: UID, profileId: 'pid_b', now: NOW });
  // Third redemption should fail
  await assert.rejects(
    () => redeemPromo(db, { rawCode: 'TUVI2026', uid: UID, profileId: 'pid_c', now: NOW }),
    { code: 'PROMO_USER_LIMIT_EXCEEDED' },
  );
});

// ── redeemPromo — product / grant errors ──────────────────────────────────────

test('redeemPromo: PRODUCT_NOT_FOUND when product doc missing', async () => {
  const db = makeMemoryDb();
  seedPromo(db);
  // product not seeded

  await assert.rejects(
    () => redeemPromo(db, { rawCode: 'TUVI2026', uid: UID, profileId: PID, now: NOW }),
    { code: 'PRODUCT_NOT_FOUND' },
  );
});

test('redeemPromo: PRODUCT_HAS_NO_GRANTS when product grants array is empty', async () => {
  const db = makeMemoryDb();
  seedPromo(db);
  seedProduct(db, []); // empty grants

  await assert.rejects(
    () => redeemPromo(db, { rawCode: 'TUVI2026', uid: UID, profileId: PID, now: NOW }),
    { code: 'PRODUCT_HAS_NO_GRANTS' },
  );
});

test('redeemPromo: PRODUCT_HAS_NO_GRANTS when product grants field missing', async () => {
  const db = makeMemoryDb();
  seedPromo(db);
  db._store.set('products/tuvi.questions.full', { productId: 'tuvi.questions.full', version: 1 });

  await assert.rejects(
    () => redeemPromo(db, { rawCode: 'TUVI2026', uid: UID, profileId: PID, now: NOW }),
    { code: 'PRODUCT_HAS_NO_GRANTS' },
  );
});

// ── redeemPromo — account-scoped products (no profileId needed) ──────────────

test('redeemPromo: PROFILE_ID_REQUIRED when a profile-scoped product is redeemed without profileId', async () => {
  const db = makeMemoryDb();
  seedPromo(db);
  seedProduct(db);
  await assert.rejects(
    () => redeemPromo(db, { rawCode: 'TUVI2026', uid: UID, now: NOW }),
    { code: 'PROFILE_ID_REQUIRED' },
  );
});

test('redeemPromo: account-scoped product succeeds without profileId', async () => {
  const db = makeMemoryDb();
  seedAccountPromo(db);
  seedAccountProduct(db);

  const result = await redeemPromo(db, { rawCode: 'DATVIP2026', uid: UID, now: NOW });
  assert.equal(result.idempotent, false);
  assert.ok(typeof result.purchaseId === 'string' && result.purchaseId.length > 0);
});

test('redeemPromo: account-scoped product — purchase.profileId is null', async () => {
  const db = makeMemoryDb();
  seedAccountPromo(db);
  seedAccountProduct(db);

  const { purchaseId } = await redeemPromo(db, { rawCode: 'DATVIP2026', uid: UID, now: NOW });
  const purchase = db._get(`purchases/${purchaseId}`);
  assert.equal(purchase.profileId, null);
});

test('redeemPromo: account-scoped product — entitlement scoped to account, not a profile', async () => {
  const db = makeMemoryDb();
  seedAccountPromo(db);
  seedAccountProduct(db);

  const { purchaseId } = await redeemPromo(db, { rawCode: 'DATVIP2026', uid: UID, now: NOW });
  const ent = db._get(`users/${UID}/entitlements/${purchaseId}--0`);
  assert.equal(ent.capability, 'phongthuy.dat.full');
  assert.equal(ent.scopeType,  'account');
  assert.equal(ent.scopeId,    'account');
});

test('redeemPromo: account-scoped product — redemption doc keyed by uid--account sentinel', async () => {
  const db = makeMemoryDb();
  seedAccountPromo(db);
  seedAccountProduct(db);

  await redeemPromo(db, { rawCode: 'DATVIP2026', uid: UID, now: NOW });
  const redemption = db._get(`promo_codes/${HASH_KEY_ACCOUNT}/redemptions/${UID}--account`);
  assert.ok(redemption, 'redemption doc must exist at uid--account');
  assert.equal(redemption.profileId, null);
});

test('redeemPromo: account-scoped product — idempotent per uid regardless of profileId passed on retry', async () => {
  const db = makeMemoryDb();
  seedAccountPromo(db, { perUserLimit: 10 });
  seedAccountProduct(db);

  const r1 = await redeemPromo(db, { rawCode: 'DATVIP2026', uid: UID, now: NOW });
  // A stray profileId on the retry must not create a second redemption —
  // account-scoped grants always resolve to the same 'account' sentinel.
  const r2 = await redeemPromo(db, { rawCode: 'DATVIP2026', uid: UID, profileId: 'some_other_profile', now: NOW });

  assert.equal(r2.idempotent,  true);
  assert.equal(r1.purchaseId,  r2.purchaseId);
});

// ── redeemPromo — subscription products (activates a period, not a grant) ────
// Regression coverage for the bug found in session review: redeemPromo used
// to always call writeGrants regardless of billingModel, which either threw
// PRODUCT_HAS_NO_GRANTS (empty-grants subscription products like
// phongthuy.monthly) or silently granted a permanent single-profile
// entitlement instead of activating a subscription period (tuvi.monthly).

test('redeemPromo: subscription product does not require profileId even though its grants are profile-scoped', async () => {
  const db = makeMemoryDb();
  seedSubPromo(db, HASH_KEY_SUB_TUVI);
  seedSubProduct(db);

  const result = await redeemPromo(db, { rawCode: 'TUVIMONTHLY2026', uid: UID, now: NOW });
  assert.equal(result.idempotent, false);
});

test('redeemPromo: subscription product with empty grants does not throw PRODUCT_HAS_NO_GRANTS', async () => {
  const db = makeMemoryDb();
  seedSubPromo(db, HASH_KEY_SUB_TUVI, { productId: 'phongthuy.monthly' });
  seedSubProduct(db, {
    productId: 'phongthuy.monthly', subscriptionKey: 'phongthuy', grants: [],
    quota: { metric: 'analyses', limit: 4 },
  });

  const result = await redeemPromo(db, { rawCode: 'TUVIMONTHLY2026', uid: UID, now: NOW });
  assert.equal(result.idempotent, false);
});

test('redeemPromo: subscription product activates a subscription doc, writes NO entitlement docs', async () => {
  const db = makeMemoryDb();
  seedSubPromo(db, HASH_KEY_SUB_TUVI);
  seedSubProduct(db);

  const { purchaseId } = await redeemPromo(db, { rawCode: 'TUVIMONTHLY2026', uid: UID, now: NOW });

  const sub = db._get(`users/${UID}/subscriptions/tuvi`);
  assert.ok(sub, 'subscription doc must be created');
  assert.equal(sub.status, 'active');
  assert.equal(sub.periodNumber, 1);
  assert.equal(sub.usageThisPeriod, 0);
  assert.equal(sub.quotaLimit, 4);

  let entitlementCount = 0;
  for (const k of db._store.keys()) {
    if (k.startsWith(`users/${UID}/entitlements/`)) entitlementCount++;
  }
  assert.equal(entitlementCount, 0, 'promo redemption of a subscription product must not write boolean entitlements');

  const purchase = db._get(`purchases/${purchaseId}`);
  assert.equal(purchase.billingModel, 'subscription');
  assert.equal(purchase.gateway, 'promotion');
});

test('redeemPromo: a second promo code for the same subscription renews (periodNumber increments, usage resets)', async () => {
  const db = makeMemoryDb();
  seedSubPromo(db, HASH_KEY_SUB_TUVI);
  seedSubPromo(db, HASH_KEY_SUB_TUVI2);
  seedSubProduct(db);

  await redeemPromo(db, { rawCode: 'TUVIMONTHLY2026', uid: UID, now: NOW });
  // Simulate some quota usage during period 1 before the "renewal" code is redeemed.
  db._store.set(`users/${UID}/subscriptions/tuvi`, {
    ...db._get(`users/${UID}/subscriptions/tuvi`),
    usageThisPeriod: 3,
  });

  await redeemPromo(db, { rawCode: 'TUVIMONTHLY2026B', uid: UID, now: NOW });

  const sub = db._get(`users/${UID}/subscriptions/tuvi`);
  assert.equal(sub.periodNumber, 2);
  assert.equal(sub.usageThisPeriod, 0, 'usage must reset on renewal');
});

// ── Bundle products (e.g. tuviai.bundle.monthly, product.quotas) ──────────────

const HASH_KEY_BUNDLE = hashCode(normalizeCode('BUNDLETEST2026'));

function seedBundleProduct(db, overrides = {}) {
  db._store.set('products/tuviai.bundle.monthly', {
    productId:    'tuviai.bundle.monthly',
    version:      1,
    status:       'active',
    billingModel: 'subscription',
    periodDays:   30,
    quotas:       { tuvi_answers: 10, phongthuy: 4 },
    grants:       [],
    ...overrides,
  });
}

function seedBundlePromo(db, hashKey = HASH_KEY_BUNDLE, overrides = {}) {
  db._store.set(`promo_codes/${hashKey}`, {
    codeHash:     hashKey,
    status:       'active',
    productId:    'tuviai.bundle.monthly',
    maxUses:      null,
    usedCount:    0,
    perUserLimit: 999,
    validFrom:    null,
    expiresAt:    null,
    ...overrides,
  });
}

test('redeemPromo: bundle product renews every quota key, writes no entitlement docs', async () => {
  const db = makeMemoryDb();
  seedBundlePromo(db);
  seedBundleProduct(db);

  const { purchaseId } = await redeemPromo(db, { rawCode: 'BUNDLETEST2026', uid: UID, now: NOW });

  const tuviSub = db._get(`users/${UID}/subscriptions/tuvi_answers`);
  const ptSub   = db._get(`users/${UID}/subscriptions/phongthuy`);
  assert.ok(tuviSub, 'tuvi_answers subscription doc must be created');
  assert.ok(ptSub, 'phongthuy subscription doc must be created');
  assert.equal(tuviSub.quotaLimit, 10);
  assert.equal(ptSub.quotaLimit, 4);
  assert.equal(tuviSub.status, 'active');
  assert.equal(ptSub.status, 'active');

  let entitlementCount = 0;
  for (const k of db._store.keys()) {
    if (k.startsWith(`users/${UID}/entitlements/`)) entitlementCount++;
  }
  assert.equal(entitlementCount, 0, 'promo redemption of a bundle product must not write boolean entitlements');

  const purchase = db._get(`purchases/${purchaseId}`);
  assert.equal(purchase.billingModel, 'subscription');
  assert.deepEqual(purchase.quotas, { tuvi_answers: 10, phongthuy: 4 });
  assert.equal(purchase.subscriptionKey, null);
  assert.equal(purchase.quotaLimit, null);
});

test('redeemPromo: bundle product does not require profileId', async () => {
  const db = makeMemoryDb();
  seedBundlePromo(db);
  seedBundleProduct(db);

  const result = await redeemPromo(db, { rawCode: 'BUNDLETEST2026', uid: UID, now: NOW });
  assert.equal(result.idempotent, false);
});

test('redeemPromo: multi-use bundle promo (e.g. NOPAY9) renews both Tu Vi and Phong Thuy on later re-redemption', async () => {
  const db = makeMemoryDb();
  seedBundlePromo(db, HASH_KEY_BUNDLE, { perUserLimit: 999 });
  seedBundleProduct(db, { quotas: { tuvi: 10, phongthuy: 4 } });

  const first = await redeemPromo(db, { rawCode: 'BUNDLETEST2026', uid: UID, now: NOW });
  assert.equal(first.idempotent, false);

  // Immediate double-submit (within 60s) stays idempotent
  const dup = await redeemPromo(db, {
    rawCode: 'BUNDLETEST2026', uid: UID, now: new Date(NOW.getTime() + 10_000),
  });
  assert.equal(dup.idempotent, true);
  assert.equal(dup.purchaseId, first.purchaseId);

  // Simulate expired period + exhausted Phong Thuy quota, then redeem again later
  db._store.set(`users/${UID}/subscriptions/phongthuy`, {
    ...db._get(`users/${UID}/subscriptions/phongthuy`),
    usageThisPeriod: 4,
    currentPeriodEnd: new Date(NOW.getTime() + 30 * 86400 * 1000),
  });
  const later = new Date(NOW.getTime() + 35 * 86400 * 1000);
  const renewed = await redeemPromo(db, { rawCode: 'BUNDLETEST2026', uid: UID, now: later });
  assert.equal(renewed.idempotent, false);
  assert.notEqual(renewed.purchaseId, first.purchaseId);

  const tuviSub = db._get(`users/${UID}/subscriptions/tuvi`);
  const ptSub   = db._get(`users/${UID}/subscriptions/phongthuy`);
  assert.equal(tuviSub.periodNumber, 2);
  assert.equal(tuviSub.usageThisPeriod, 0);
  assert.equal(ptSub.periodNumber, 2);
  assert.equal(ptSub.usageThisPeriod, 0);
  assert.equal(ptSub.quotaLimit, 4);
  assert.equal(ptSub.status, 'active');
});

// ── Receipt email ─────────────────────────────────────────────────────────────

test('redeemPromo: payerEmail is stored on the purchase doc and a receipt is sent when given', async () => {
  const db = makeMemoryDb();
  seedPromo(db);
  seedProduct(db);
  const sent = [];

  const { purchaseId } = await redeemPromo(db, {
    rawCode: 'TUVI2026', uid: UID, profileId: PID, now: NOW,
    payerEmail: 'owner@example.com',
    sendEmail: async (msg) => { sent.push(msg); },
  });

  const purchase = db._get(`purchases/${purchaseId}`);
  assert.equal(purchase.payerEmail, 'owner@example.com');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'owner@example.com');
});

test('redeemPromo: no payerEmail given -> purchase doc has payerEmail:null, no receipt attempted', async () => {
  const db = makeMemoryDb();
  seedPromo(db);
  seedProduct(db);
  const sent = [];

  const { purchaseId } = await redeemPromo(db, {
    rawCode: 'TUVI2026', uid: UID, profileId: PID, now: NOW,
    sendEmail: async (msg) => { sent.push(msg); },
  });

  const purchase = db._get(`purchases/${purchaseId}`);
  assert.equal(purchase.payerEmail, null);
  assert.equal(sent.length, 0);
});

test('redeemPromo: idempotent replay (already redeemed) does not re-send the receipt', async () => {
  const db = makeMemoryDb();
  seedPromo(db, { perUserLimit: 10 });
  seedProduct(db);
  const sent = [];
  const opts = {
    rawCode: 'TUVI2026', uid: UID, profileId: PID, now: NOW,
    payerEmail: 'owner@example.com',
    sendEmail: async (msg) => { sent.push(msg); },
  };

  await redeemPromo(db, opts);
  const second = await redeemPromo(db, opts);

  assert.equal(second.idempotent, true);
  assert.equal(sent.length, 1, 'a replayed redemption must not send a second receipt');
});

test('redeemPromo: a failing sendEmail does not fail the redemption itself', async () => {
  const db = makeMemoryDb();
  seedPromo(db);
  seedProduct(db);

  const result = await redeemPromo(db, {
    rawCode: 'TUVI2026', uid: UID, profileId: PID, now: NOW,
    payerEmail: 'owner@example.com',
    sendEmail: async () => { throw new Error('SendGrid down'); },
  });

  assert.equal(result.idempotent, false);
  assert.ok(db._get(`purchases/${result.purchaseId}`), 'the purchase must still be recorded even if the receipt send fails');
});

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

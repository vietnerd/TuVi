'use strict';

const { test }   = require('node:test');
const assert     = require('node:assert/strict');
const { seedPromos, normalizeCode, hashCode, validatePromo } = require('./seed-promos');

// ── In-memory Firestore double ────────────────────────────────────────────────

function makeMemoryDb() {
  const store = new Map();
  return {
    collection: (col) => ({
      doc: (id) => {
        const path = `${col}/${id}`;
        return {
          get:    async () => { const d = store.get(path); return { exists: d !== undefined, data: () => (d !== undefined ? { ...d } : undefined) }; },
          set:    async (data) => { store.set(path, { ...data }); },
          update: async (data) => { store.set(path, { ...(store.get(path) || {}), ...data }); },
        };
      },
    }),
    _get:   (key) => store.get(key),
    _store: store,
  };
}

// ── normalizeCode / hashCode (seed-promos.js standalone copies) ───────────────

test('normalizeCode: trims and uppercases', () => {
  assert.equal(normalizeCode(' tuvi2026 '), 'TUVI2026');
  assert.equal(normalizeCode('TUVI2026'),   'TUVI2026');
  assert.equal(normalizeCode('Tuvi2026'),   'TUVI2026');
});

test('hashCode: consistent and 64-char hex', () => {
  const h = hashCode('TUVI2026');
  assert.match(h, /^[0-9a-f]{64}$/);
  assert.equal(h, hashCode('TUVI2026'));
});

test('normalizeCode + hashCode: matches promoService.js output', () => {
  const { normalizeCode: svcNorm, hashCode: svcHash } = require('../backend/services/promoService');
  assert.equal(normalizeCode('tuvi2026'), svcNorm('tuvi2026'));
  assert.equal(hashCode(normalizeCode('tuvi2026')), svcHash(svcNorm('tuvi2026')));
});

// ── validatePromo ─────────────────────────────────────────────────────────────

test('validatePromo: valid definition passes', () => {
  assert.doesNotThrow(() => validatePromo({
    code: 'TEST01', version: 1, productId: 'tuvi.questions.full',
    maxUses: 50, perUserLimit: 1, validFrom: null, expiresAt: null,
  }));
});

test('validatePromo: missing code throws', () => {
  assert.throws(() => validatePromo({ version: 1, productId: 'p', perUserLimit: 1 }), /code/);
});

test('validatePromo: version < 1 throws', () => {
  assert.throws(() => validatePromo({ code: 'X', version: 0, productId: 'p', perUserLimit: 1 }), /version/);
});

test('validatePromo: missing productId throws', () => {
  assert.throws(() => validatePromo({ code: 'X', version: 1, perUserLimit: 1 }), /productId/);
});

test('validatePromo: maxUses=0 throws', () => {
  assert.throws(() => validatePromo({ code: 'X', version: 1, productId: 'p', maxUses: 0, perUserLimit: 1 }), /maxUses/);
});

test('validatePromo: maxUses=null is valid (unlimited)', () => {
  assert.doesNotThrow(() => validatePromo({ code: 'X', version: 1, productId: 'p', maxUses: null, perUserLimit: 1 }));
});

test('validatePromo: perUserLimit=0 throws', () => {
  assert.throws(() => validatePromo({ code: 'X', version: 1, productId: 'p', perUserLimit: 0 }), /perUserLimit/);
});

// ── seedPromos ────────────────────────────────────────────────────────────────

const PROMO_V1 = {
  code: 'LAUNCH01', version: 1, productId: 'tuvi.questions.full',
  maxUses: 50, perUserLimit: 1, validFrom: null, expiresAt: null,
};
const HASH_LAUNCH01 = hashCode(normalizeCode('LAUNCH01'));

test('seedPromos: new code is seeded — doc ID is hash, raw code absent', async () => {
  const db   = makeMemoryDb();
  const logs = [];
  const r    = await seedPromos(db, [PROMO_V1], { log: (m) => logs.push(m) });

  assert.equal(r.seeded,  1);
  assert.equal(r.updated, 0);
  assert.equal(r.skipped, 0);

  const doc = db._get(`promo_codes/${HASH_LAUNCH01}`);
  assert.ok(doc,                         'doc must exist');
  assert.equal(doc.codeHash, HASH_LAUNCH01);
  assert.equal(doc.code,     undefined,  'raw code must NOT be in Firestore doc');
  assert.equal(doc.version,  1);
  assert.equal(doc.status,   'active');
  assert.equal(doc.usedCount, 0);
  assert.equal(doc.productId, 'tuvi.questions.full');
});

test('seedPromos: same code seeded twice is idempotent', async () => {
  const db = makeMemoryDb();
  await seedPromos(db, [PROMO_V1]);
  const r  = await seedPromos(db, [PROMO_V1]);

  assert.equal(r.seeded,  0);
  assert.equal(r.skipped, 1);
});

test('seedPromos: higher version triggers update, preserves usedCount + status', async () => {
  const db = makeMemoryDb();
  await seedPromos(db, [PROMO_V1]);

  // Simulate runtime state
  db._store.set(`promo_codes/${HASH_LAUNCH01}`, {
    ...db._get(`promo_codes/${HASH_LAUNCH01}`),
    usedCount: 12,
    status:    'active',
  });

  const v2 = { ...PROMO_V1, version: 2, maxUses: 200 };
  const r  = await seedPromos(db, [v2]);

  assert.equal(r.updated, 1);
  const doc = db._get(`promo_codes/${HASH_LAUNCH01}`);
  assert.equal(doc.version,   2);
  assert.equal(doc.maxUses,   200);
  assert.equal(doc.usedCount, 12,     'usedCount preserved on update');
  assert.equal(doc.status,   'active', 'status preserved on update');
  assert.equal(doc.code,     undefined, 'raw code still absent after update');
});

test('seedPromos: dry-run does not write to db', async () => {
  const db = makeMemoryDb();
  const r  = await seedPromos(db, [PROMO_V1], { dryRun: true });

  assert.equal(r.seeded, 1);
  assert.equal(db._store.size, 0, 'no writes in dry-run');
});

test('seedPromos: multiple codes in one batch', async () => {
  const db = makeMemoryDb();
  const r  = await seedPromos(db, [
    { code: 'CODE_A', version: 1, productId: 'tuvi.questions.full', maxUses: 10, perUserLimit: 1, validFrom: null, expiresAt: null },
    { code: 'CODE_B', version: 1, productId: 'tuvi.questions.full', maxUses: 20, perUserLimit: 2, validFrom: null, expiresAt: null },
  ]);

  assert.equal(r.seeded, 2);
  assert.equal(db._store.size, 2);
});

test('seedPromos: invalid promo definition throws before any writes', async () => {
  const db = makeMemoryDb();
  await assert.rejects(
    () => seedPromos(db, [{ code: '', version: 1, productId: 'tuvi.questions.full', perUserLimit: 1 }]),
    /code/,
  );
  assert.equal(db._store.size, 0, 'no writes when validation fails');
});

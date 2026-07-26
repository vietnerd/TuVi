'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { seedProducts } = require('./seed-products');

// ── In-memory Firestore test double ──────────────────────────────────────────

function makeMemoryDb() {
  const store = new Map(); // "collection/docId" → plain object

  function docRef(colName, docId) {
    const key = `${colName}/${docId}`;
    return {
      get: async () => {
        const data = store.get(key);
        return { exists: data !== undefined, data: () => (data ? { ...data } : undefined) };
      },
      set: async (data) => {
        store.set(key, { ...data });
      },
    };
  }

  return {
    collection: (colName) => ({
      doc: (docId) => docRef(colName, docId),
    }),
    // Test helper: inspect stored data directly
    _get: (key) => store.get(key),
    _store: store,
  };
}

// ── Fixtures ─────────────────────────────────────────────────────────────────

const PRODUCT_V1 = {
  productId: 'tuvi.questions.full',
  type: 'single',
  name: 'Gói Luận Giải Tử Vi Toàn Diện',
  description: 'test',
  status: 'draft',
  version: 1,
  pricing: {
    usd: { amountMinor: 0, currency: 'USD', enabled: false },
    vnd: { amountMinor: 0, currency: 'VND', enabled: false },
  },
  grants: [{ capability: 'tuvi.questions.full', scopeType: 'profile', scopeParam: 'profileId' }],
};

const PRODUCT_V2 = { ...PRODUCT_V1, version: 2, name: 'Updated Name' };

function nolog() {}

// ── Tests ─────────────────────────────────────────────────────────────────────

test('first run: seeds new product', async () => {
  const db = makeMemoryDb();
  const result = await seedProducts(db, [PRODUCT_V1], { log: nolog });

  assert.equal(result.seeded,  1);
  assert.equal(result.updated, 0);
  assert.equal(result.skipped, 0);

  const stored = db._get('products/tuvi.questions.full');
  assert.ok(stored, 'product should be written');
  assert.equal(stored.version, 1);
  assert.equal(stored.productId, 'tuvi.questions.full');
  assert.ok(stored.createdAt instanceof Date);
  assert.ok(stored.updatedAt instanceof Date);
});

test('idempotent: second run with same version → skips', async () => {
  const db = makeMemoryDb();
  await seedProducts(db, [PRODUCT_V1], { log: nolog });
  const result = await seedProducts(db, [PRODUCT_V1], { log: nolog });

  assert.equal(result.seeded,  0);
  assert.equal(result.updated, 0);
  assert.equal(result.skipped, 1);
});

test('idempotent: stored version higher than incoming → skips', async () => {
  const db = makeMemoryDb();
  await seedProducts(db, [PRODUCT_V2], { log: nolog }); // seed v2 first
  const result = await seedProducts(db, [PRODUCT_V1], { log: nolog }); // try v1

  assert.equal(result.skipped, 1);
  const stored = db._get('products/tuvi.questions.full');
  assert.equal(stored.version, 2, 'v2 must not be downgraded to v1');
});

test('version bump: updates document, preserves createdAt', async () => {
  const db = makeMemoryDb();
  await seedProducts(db, [PRODUCT_V1], { log: nolog });
  const afterFirst = db._get('products/tuvi.questions.full');
  const originalCreatedAt = afterFirst.createdAt;

  const result = await seedProducts(db, [PRODUCT_V2], { log: nolog });

  assert.equal(result.seeded,  0);
  assert.equal(result.updated, 1);
  assert.equal(result.skipped, 0);

  const stored = db._get('products/tuvi.questions.full');
  assert.equal(stored.version, 2);
  assert.equal(stored.name, 'Updated Name');
  assert.deepEqual(stored.createdAt, originalCreatedAt, 'createdAt must be preserved on update');
});

test('dry-run: reports changes but writes nothing', async () => {
  const db = makeMemoryDb();
  const result = await seedProducts(db, [PRODUCT_V1], { dryRun: true, log: nolog });

  assert.equal(result.seeded, 1, 'dry-run should still count as seeded');
  assert.equal(db._store.size, 0, 'nothing must be written in dry-run mode');
});

test('dry-run on second run: reports skip, still no writes', async () => {
  const db = makeMemoryDb();
  await seedProducts(db, [PRODUCT_V1], { log: nolog }); // real first run
  const result = await seedProducts(db, [PRODUCT_V1], { dryRun: true, log: nolog });

  assert.equal(result.skipped, 1);
  // Only the first run should have written; size is still 1, unchanged by dry-run
  assert.equal(db._store.size, 1);
});

test('multiple products: each handled independently', async () => {
  const db = makeMemoryDb();
  const PRODUCT_B = { ...PRODUCT_V1, productId: 'fengshui.home.full', version: 1 };

  await seedProducts(db, [PRODUCT_V1], { log: nolog });       // seed A
  const result = await seedProducts(db, [PRODUCT_V1, PRODUCT_B], { log: nolog }); // A skip, B new

  assert.equal(result.seeded,  1, 'B is new');
  assert.equal(result.skipped, 1, 'A is skipped');
  assert.equal(db._store.size, 2);
});

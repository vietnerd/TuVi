'use strict';

const { test }                    = require('node:test');
const assert                      = require('node:assert/strict');
const { writeGrants, resolveScopeId } = require('./grantService');

// ── Minimal in-memory tx + db double ─────────────────────────────────────────

function makeMemoryTxDb() {
  const store  = new Map();
  const writes = [];

  function docRef(path) {
    return {
      _path:      path,
      collection: (sub) => colRef(`${path}/${sub}`),
      get:    async () => {
        const d = store.get(path);
        return { exists: d !== undefined, data: () => (d !== undefined ? { ...d } : undefined) };
      },
      set:    async (data) => { store.set(path, { ...data }); },
      update: async (data) => { store.set(path, { ...(store.get(path) || {}), ...data }); },
    };
  }

  function colRef(path) {
    return { doc: (id) => docRef(`${path}/${id}`) };
  }

  const tx = {
    get:    async (ref) => ref.get(),
    set:    (ref, data)         => { writes.push({ ref, data, update: false }); },
    update: (ref, data)         => { writes.push({ ref, data, update: true  }); },
  };

  async function commit() {
    for (const w of writes) {
      if (w.update) await w.ref.update(w.data);
      else          await w.ref.set(w.data);
    }
  }

  const db = { collection: (col) => colRef(col) };
  return { tx, db, store, commit };
}

const NOW = new Date('2026-01-01T00:00:00Z');

// ── resolveScopeId ────────────────────────────────────────────────────────────

test('resolveScopeId: account-scoped always returns "account"', () => {
  const result = resolveScopeId(
    { scopeType: 'account', scopeParam: 'anything' },
    { profileId: 'pid1' },
  );
  assert.equal(result, 'account');
});

test('resolveScopeId: profile-scoped reads scopeParam key from context', () => {
  const result = resolveScopeId(
    { scopeType: 'profile', scopeParam: 'profileId' },
    { profileId: 'pid1', uid: 'uid1' },
  );
  assert.equal(result, 'pid1');
});

test('resolveScopeId: missing scopeParam in context throws', () => {
  assert.throws(
    () => resolveScopeId({ scopeType: 'profile', scopeParam: 'profileId' }, { uid: 'uid1' }),
    /scopeParam/,
  );
});

test('resolveScopeId: empty-string scopeParam value throws', () => {
  assert.throws(
    () => resolveScopeId({ scopeType: 'profile', scopeParam: 'profileId' }, { profileId: '' }),
    /scopeParam/,
  );
});

// ── writeGrants ───────────────────────────────────────────────────────────────

test('writeGrants: single grant writes correct entitlement doc', async () => {
  const { tx, db, store, commit } = makeMemoryTxDb();

  writeGrants(tx, db, 'uid1', 'pur1', 'promotion',
    [{ capability: 'tuvi.questions.full', scopeType: 'profile', scopeParam: 'profileId' }],
    { profileId: 'pid1' },
    NOW,
  );
  await commit();

  const doc = store.get('users/uid1/entitlements/pur1--0');
  assert.ok(doc, 'entitlement doc must exist');
  assert.equal(doc.capability,    'tuvi.questions.full');
  assert.equal(doc.scopeType,     'profile');
  assert.equal(doc.scopeId,       'pid1');
  assert.equal(doc.source,        'promotion');
  assert.equal(doc.purchaseId,    'pur1');
  assert.equal(doc.grantIndex,    0);
  assert.equal(doc.status,        'active');
  assert.equal(doc.revokedReason, null);
  assert.deepEqual(doc.grantedAt, NOW);
  assert.equal(doc.validFrom,     null);
  assert.equal(doc.expiresAt,     null);
});

test('writeGrants: bundle (2 grants) writes 2 docs with correct grantIndex', async () => {
  const { tx, db, store, commit } = makeMemoryTxDb();

  writeGrants(tx, db, 'uid1', 'pur2', 'promotion',
    [
      { capability: 'tuvi.questions.full',  scopeType: 'profile', scopeParam: 'profileId' },
      { capability: 'tuvi.reading.premium', scopeType: 'account', scopeParam: 'uid' },
    ],
    { profileId: 'pid1', uid: 'uid1' },
    NOW,
  );
  await commit();

  const doc0 = store.get('users/uid1/entitlements/pur2--0');
  const doc1 = store.get('users/uid1/entitlements/pur2--1');
  assert.ok(doc0, 'grant 0 must exist');
  assert.ok(doc1, 'grant 1 must exist');

  assert.equal(doc0.grantIndex, 0);
  assert.equal(doc0.scopeId,    'pid1');
  assert.equal(doc0.scopeType,  'profile');

  assert.equal(doc1.grantIndex, 1);
  assert.equal(doc1.scopeId,    'account');
  assert.equal(doc1.scopeType,  'account');
});

test('writeGrants: doc IDs follow {purchaseId}--{grantIndex} convention', async () => {
  const { tx, db, store, commit } = makeMemoryTxDb();

  writeGrants(tx, db, 'u1', 'purchase-uuid-abc', 'stripe',
    [
      { capability: 'cap.a', scopeType: 'profile', scopeParam: 'profileId' },
      { capability: 'cap.b', scopeType: 'profile', scopeParam: 'profileId' },
    ],
    { profileId: 'p1' },
    NOW,
  );
  await commit();

  assert.ok(store.has('users/u1/entitlements/purchase-uuid-abc--0'), 'doc --0 must exist');
  assert.ok(store.has('users/u1/entitlements/purchase-uuid-abc--1'), 'doc --1 must exist');
  assert.equal(store.size, 2);
});

test('writeGrants: source field is preserved correctly', async () => {
  const { tx, db, store, commit } = makeMemoryTxDb();

  writeGrants(tx, db, 'u1', 'pur3', 'stripe',
    [{ capability: 'cap.x', scopeType: 'profile', scopeParam: 'profileId' }],
    { profileId: 'p1' },
    NOW,
  );
  await commit();

  const doc = store.get('users/u1/entitlements/pur3--0');
  assert.equal(doc.source, 'stripe');
});

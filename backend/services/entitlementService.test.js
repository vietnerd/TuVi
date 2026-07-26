'use strict';

const { test } = require('node:test');
const assert   = require('node:assert/strict');
const { checkEntitlement } = require('./entitlementService');

// ── Mock db ───────────────────────────────────────────────────────────────────
// where() calls are intentionally ignored — the in-code belt-and-suspenders
// check (status !== 'active') is exercised by the 'revoked' test.

function makeDb(docs) {
  return {
    collection: () => ({
      where() { return this; },
      async get() {
        return { docs: docs.map(d => ({ data: () => ({ ...d }) })) };
      },
    }),
  };
}

// ── Fixtures ──────────────────────────────────────────────────────────────────

const UID        = 'u1';
const CAPABILITY = 'tuvi.questions.full';
const SCOPE_TYPE = 'profile';
const SCOPE_ID   = 'p1';

const T_PAST   = new Date(Date.now() - 10_000);
const T_FUTURE = new Date(Date.now() + 10_000);

function grant(overrides = {}) {
  return {
    capability:    CAPABILITY,
    scopeType:     SCOPE_TYPE,
    scopeId:       SCOPE_ID,
    status:        'active',
    purchaseId:    'pur1',
    grantIndex:    0,
    grantedAt:     new Date(),
    validFrom:     null,
    expiresAt:     null,
    revokedReason: null,
    ...overrides,
  };
}

// ── Basic ──────────────────────────────────────────────────────────────────────

test('no docs → NOT_FOUND', async () => {
  const r = await checkEntitlement(makeDb([]), UID, CAPABILITY, SCOPE_TYPE, SCOPE_ID);
  assert.deepEqual(r, { granted: false, reason: 'NOT_FOUND' });
});

test('active grant, no time bounds → granted', async () => {
  const r = await checkEntitlement(makeDb([grant()]), UID, CAPABILITY, SCOPE_TYPE, SCOPE_ID);
  assert.deepEqual(r, { granted: true });
});

// ── Status ─────────────────────────────────────────────────────────────────────

test('revoked grant (belt-and-suspenders) → NOT_FOUND', async () => {
  const db = makeDb([grant({ status: 'revoked', revokedReason: 'refund' })]);
  const r  = await checkEntitlement(db, UID, CAPABILITY, SCOPE_TYPE, SCOPE_ID);
  assert.deepEqual(r, { granted: false, reason: 'NOT_FOUND' });
});

// ── validFrom ─────────────────────────────────────────────────────────────────

test('validFrom in past → granted', async () => {
  const r = await checkEntitlement(makeDb([grant({ validFrom: T_PAST })]), UID, CAPABILITY, SCOPE_TYPE, SCOPE_ID);
  assert.deepEqual(r, { granted: true });
});

test('validFrom in future → NOT_YET_VALID', async () => {
  const r = await checkEntitlement(makeDb([grant({ validFrom: T_FUTURE })]), UID, CAPABILITY, SCOPE_TYPE, SCOPE_ID);
  assert.deepEqual(r, { granted: false, reason: 'NOT_YET_VALID' });
});

// ── expiresAt ─────────────────────────────────────────────────────────────────

test('expiresAt in future → granted', async () => {
  const r = await checkEntitlement(makeDb([grant({ expiresAt: T_FUTURE })]), UID, CAPABILITY, SCOPE_TYPE, SCOPE_ID);
  assert.deepEqual(r, { granted: true });
});

test('expiresAt in past → EXPIRED', async () => {
  const r = await checkEntitlement(makeDb([grant({ expiresAt: T_PAST })]), UID, CAPABILITY, SCOPE_TYPE, SCOPE_ID);
  assert.deepEqual(r, { granted: false, reason: 'EXPIRED' });
});

// ── Bundle: multiple grants from same purchase ─────────────────────────────────

test('bundle: grantIndex 0 expired + grantIndex 1 active → granted', async () => {
  const db = makeDb([
    grant({ purchaseId: 'pur1', grantIndex: 0, expiresAt: T_PAST }),
    grant({ purchaseId: 'pur1', grantIndex: 1, expiresAt: null }),
  ]);
  const r = await checkEntitlement(db, UID, CAPABILITY, SCOPE_TYPE, SCOPE_ID);
  assert.deepEqual(r, { granted: true });
});

test('two separate purchases, both expired → EXPIRED', async () => {
  const db = makeDb([
    grant({ purchaseId: 'pur1', grantIndex: 0, expiresAt: T_PAST }),
    grant({ purchaseId: 'pur2', grantIndex: 0, expiresAt: T_PAST }),
  ]);
  const r = await checkEntitlement(db, UID, CAPABILITY, SCOPE_TYPE, SCOPE_ID);
  assert.deepEqual(r, { granted: false, reason: 'EXPIRED' });
});

// ── Account scope ──────────────────────────────────────────────────────────────

test('account-scoped grant (scopeId="account") → granted', async () => {
  const acctGrant = grant({ scopeType: 'account', scopeId: 'account', capability: 'kinh_dich.daily' });
  const r = await checkEntitlement(makeDb([acctGrant]), UID, 'kinh_dich.daily', 'account', 'account');
  assert.deepEqual(r, { granted: true });
});

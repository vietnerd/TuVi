'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { nextClaims, changeAdminClaim, parseArgs } = require('./admin-claim');

function makeAuth() {
  const calls = [];
  return {
    calls,
    setCustomUserClaims: async (uid, claims) => calls.push({ uid, claims }),
  };
}

function makeUser(overrides = {}) {
  return {
    uid: 'owner-uid',
    email: 'support@tuviai.net',
    emailVerified: true,
    disabled: false,
    customClaims: {},
    ...overrides,
  };
}

test('nextClaims grants admin while preserving unrelated claims', () => {
  assert.deepEqual(nextClaims({ supportTier: 'owner' }, true), { supportTier: 'owner', isAdmin: true });
});

test('nextClaims revokes admin without deleting unrelated claims', () => {
  assert.deepEqual(nextClaims({ isAdmin: true, supportTier: 'owner' }, false), { supportTier: 'owner' });
});

test('grant writes the merged claim object exactly once', async () => {
  const auth = makeAuth();
  const result = await changeAdminClaim(auth, makeUser({ customClaims: { supportTier: 'owner' } }), { grant: true });
  assert.equal(result.changed, true);
  assert.deepEqual(auth.calls, [{ uid: 'owner-uid', claims: { supportTier: 'owner', isAdmin: true } }]);
});

test('grant is idempotent when isAdmin is already true', async () => {
  const auth = makeAuth();
  const result = await changeAdminClaim(auth, makeUser({ customClaims: { isAdmin: true } }), { grant: true });
  assert.equal(result.changed, false);
  assert.equal(auth.calls.length, 0);
});

test('revoke removes only isAdmin', async () => {
  const auth = makeAuth();
  await changeAdminClaim(auth, makeUser({ customClaims: { isAdmin: true, supportTier: 'owner' } }), { grant: false });
  assert.deepEqual(auth.calls[0].claims, { supportTier: 'owner' });
});

test('dry-run reports the transition but never writes', async () => {
  const auth = makeAuth();
  const result = await changeAdminClaim(auth, makeUser(), { grant: true, dryRun: true });
  assert.equal(result.changed, true);
  assert.equal(result.willBeAdmin, true);
  assert.equal(auth.calls.length, 0);
});

test('grant refuses an unverified or disabled account', async () => {
  await assert.rejects(() => changeAdminClaim(makeAuth(), makeUser({ emailVerified: false }), { grant: true }), /ADMIN_EMAIL_NOT_VERIFIED/);
  await assert.rejects(() => changeAdminClaim(makeAuth(), makeUser({ disabled: true }), { grant: true }), /ADMIN_ACCOUNT_DISABLED/);
});

test('parseArgs requires one identity, one action, and production confirmation for writes', () => {
  assert.deepEqual(
    parseArgs(['--email', 'support@tuviai.net', '--grant', '--dry-run']),
    { email: 'support@tuviai.net', uid: undefined, grant: true, dryRun: true, confirmProduction: false },
  );
  assert.throws(() => parseArgs(['--email', 'support@tuviai.net', '--grant']), /confirm-production/);
  assert.throws(() => parseArgs(['--email', 'a@example.com', '--uid', 'uid', '--grant', '--dry-run']), /exactly one/);
  assert.throws(() => parseArgs(['--uid', 'uid', '--grant', '--revoke', '--dry-run']), /exactly one/);
});

test('super admin flag grants and revokes isSuperAdmin cleanly', async () => {
  assert.deepEqual(nextClaims({}, true, { superAdmin: true }), { isAdmin: true, isSuperAdmin: true });
  assert.deepEqual(nextClaims({ isAdmin: true, isSuperAdmin: true }, false, { superAdmin: true }), { isAdmin: true });
  assert.deepEqual(nextClaims({ isAdmin: true, isSuperAdmin: true }, false), {});
  const auth = makeAuth();
  const res = await changeAdminClaim(auth, makeUser({ customClaims: { isAdmin: true } }), { grant: true, superAdmin: true });
  assert.equal(res.changed, true);
  assert.equal(res.willBeSuperAdmin, true);
  assert.deepEqual(auth.calls[0].claims, { isAdmin: true, isSuperAdmin: true });
});

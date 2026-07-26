'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { makeRequireAdminMiddleware } = require('./requireAdmin');

function response() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

test('requireAdmin admits an enabled account with isAdmin true', async () => {
  const user = { uid: 'admin-1', customClaims: { isAdmin: true }, disabled: false };
  const firebaseAuth = { getUser: async uid => { assert.equal(uid, 'admin-1'); return user; } };
  const req = { auth: { uid: 'admin-1' } };
  const res = response();
  let nextCalled = false;

  await makeRequireAdminMiddleware(firebaseAuth)(req, res, () => { nextCalled = true; });

  assert.equal(nextCalled, true);
  assert.equal(req.adminUser, user);
});

test('requireAdmin rejects a normal account', async () => {
  const firebaseAuth = { getUser: async () => ({ uid: 'u1', customClaims: {} }) };
  const res = response();
  await makeRequireAdminMiddleware(firebaseAuth)({ auth: { uid: 'u1' } }, res, () => assert.fail());
  assert.equal(res.statusCode, 403);
  assert.deepEqual(res.body, { error: 'ADMIN_REQUIRED' });
});

test('requireAdmin rejects a disabled admin account', async () => {
  const firebaseAuth = { getUser: async () => ({ uid: 'u1', customClaims: { isAdmin: true }, disabled: true }) };
  const res = response();
  await makeRequireAdminMiddleware(firebaseAuth)({ auth: { uid: 'u1' } }, res, () => assert.fail());
  assert.equal(res.statusCode, 403);
  assert.deepEqual(res.body, { error: 'ADMIN_ACCOUNT_DISABLED' });
});

test('requireAdmin converts a deleted Firebase user to an invalid session', async () => {
  const firebaseAuth = { getUser: async () => { throw Object.assign(new Error('gone'), { code: 'auth/user-not-found' }); } };
  const res = response();
  await makeRequireAdminMiddleware(firebaseAuth)({ auth: { uid: 'u1' } }, res, () => assert.fail());
  assert.equal(res.statusCode, 401);
  assert.deepEqual(res.body, { error: 'INVALID_SESSION' });
});

test('requireAdmin fails closed on an unexpected Firebase error', async () => {
  const originalError = console.error;
  console.error = () => {};
  try {
    const firebaseAuth = { getUser: async () => { throw new Error('network'); } };
    const res = response();
    await makeRequireAdminMiddleware(firebaseAuth)({ auth: { uid: 'u1' } }, res, () => assert.fail());
    assert.equal(res.statusCode, 500);
    assert.deepEqual(res.body, { error: 'INTERNAL_ERROR' });
  } finally {
    console.error = originalError;
  }
});

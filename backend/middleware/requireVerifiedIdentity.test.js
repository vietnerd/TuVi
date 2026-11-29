'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { makeRequireVerifiedIdentityMiddleware } = require('./requireVerifiedIdentity');

function fakeReqRes(uid = 'uid-1') {
  const req = { auth: { uid } };
  const res = {
    statusCode: null,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  return { req, res };
}

test('verified email → calls next() and attaches req.auth.email', async () => {
  const firebaseAuth = { getUser: async () => ({ email: 'a@b.com', emailVerified: true }) };
  const middleware = makeRequireVerifiedIdentityMiddleware(firebaseAuth);
  const { req, res } = fakeReqRes();
  let nextCalled = false;

  await middleware(req, res, () => { nextCalled = true; });

  assert.equal(nextCalled, true);
  assert.equal(res.statusCode, null);
  assert.equal(req.auth.email, 'a@b.com');
});

test('emailVerified: false → 403 EMAIL_VERIFICATION_REQUIRED, next() not called', async () => {
  const firebaseAuth = { getUser: async () => ({ email: 'a@b.com', emailVerified: false }) };
  const middleware = makeRequireVerifiedIdentityMiddleware(firebaseAuth);
  const { req, res } = fakeReqRes();
  let nextCalled = false;

  await middleware(req, res, () => { nextCalled = true; });

  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.error, 'EMAIL_VERIFICATION_REQUIRED');
});

test('no email at all (still-anonymous account) → 403 EMAIL_VERIFICATION_REQUIRED', async () => {
  const firebaseAuth = { getUser: async () => ({ email: null, emailVerified: false }) };
  const middleware = makeRequireVerifiedIdentityMiddleware(firebaseAuth);
  const { req, res } = fakeReqRes();
  let nextCalled = false;

  await middleware(req, res, () => { nextCalled = true; });

  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 403);
});

test('custom errorCode is used in the 403 body', async () => {
  const firebaseAuth = { getUser: async () => ({ email: null, emailVerified: false }) };
  const middleware = makeRequireVerifiedIdentityMiddleware(firebaseAuth, 'CUSTOM_CODE');
  const { req, res } = fakeReqRes();

  await middleware(req, res, () => {});

  assert.equal(res.body.error, 'CUSTOM_CODE');
});

test('firebaseAuth.getUser throws auth/user-not-found → 401 INVALID_SESSION', async () => {
  const firebaseAuth = { getUser: async () => { throw Object.assign(new Error('gone'), { code: 'auth/user-not-found' }); } };
  const middleware = makeRequireVerifiedIdentityMiddleware(firebaseAuth);
  const { req, res } = fakeReqRes();
  let nextCalled = false;

  await middleware(req, res, () => { nextCalled = true; });

  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 401);
  assert.equal(res.body.error, 'INVALID_SESSION');
});

test('firebaseAuth.getUser throws an unexpected error → 500 INTERNAL_ERROR', async () => {
  const firebaseAuth = { getUser: async () => { throw new Error('boom'); } };
  const middleware = makeRequireVerifiedIdentityMiddleware(firebaseAuth);
  const { req, res } = fakeReqRes();
  let nextCalled = false;

  await middleware(req, res, () => { nextCalled = true; });

  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 500);
  assert.equal(res.body.error, 'INTERNAL_ERROR');
});

test('Facebook OAuth provider → calls next() even when emailVerified is false', async () => {
  const firebaseAuth = {
    getUser: async () => ({
      email: 'fbuser@example.com',
      emailVerified: false,
      providerData: [{ providerId: 'facebook.com' }],
    }),
  };
  const middleware = makeRequireVerifiedIdentityMiddleware(firebaseAuth);
  const { req, res } = fakeReqRes();
  let nextCalled = false;

  await middleware(req, res, () => { nextCalled = true; });

  assert.equal(nextCalled, true);
  assert.equal(res.statusCode, null);
  assert.equal(req.auth.email, 'fbuser@example.com');
});

test('unverified password provider → 403 EMAIL_VERIFICATION_REQUIRED', async () => {
  const firebaseAuth = {
    getUser: async () => ({
      email: 'pw@example.com',
      emailVerified: false,
      providerData: [{ providerId: 'password' }],
    }),
  };
  const middleware = makeRequireVerifiedIdentityMiddleware(firebaseAuth);
  const { req, res } = fakeReqRes();
  let nextCalled = false;

  await middleware(req, res, () => { nextCalled = true; });

  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.error, 'EMAIL_VERIFICATION_REQUIRED');
});

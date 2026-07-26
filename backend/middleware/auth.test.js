'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { makeVerifyToken } = require('./auth');

// ── helpers ──────────────────────────────────────────────────────────────────

function mockRes() {
  const r = {};
  r.status = (s) => { r._status = s; return r; };
  r.json   = (b) => { r._body  = b; };
  return r;
}

function makeReq(authHeader, body = {}) {
  const headers = authHeader !== undefined ? { authorization: authHeader } : {};
  return { headers, body };
}

function noop() {}

// ── tests ─────────────────────────────────────────────────────────────────────

test('missing Authorization header → 401 MISSING_TOKEN', async () => {
  const verifyToken = makeVerifyToken({ verifyIdToken: async () => { throw new Error('should not call'); } });
  const req = makeReq(undefined);
  const res = mockRes();
  let nextCalled = false;

  await verifyToken(req, res, () => { nextCalled = true; });

  assert.equal(res._status, 401);
  assert.equal(res._body.error, 'MISSING_TOKEN');
  assert.equal(nextCalled, false);
});

test('non-Bearer Authorization header → 401 MISSING_TOKEN', async () => {
  const verifyToken = makeVerifyToken({ verifyIdToken: async () => {} });
  const res = mockRes();

  await verifyToken(makeReq('Basic abc123'), res, noop);

  assert.equal(res._status, 401);
  assert.equal(res._body.error, 'MISSING_TOKEN');
});

test('Bearer with empty token → 401 MISSING_TOKEN', async () => {
  const verifyToken = makeVerifyToken({ verifyIdToken: async () => {} });
  const res = mockRes();

  await verifyToken(makeReq('Bearer '), res, noop);

  assert.equal(res._status, 401);
  assert.equal(res._body.error, 'MISSING_TOKEN');
});

test('valid token → sets req.auth.uid and calls next()', async () => {
  const mockAuth = {
    verifyIdToken: async (token) => {
      assert.equal(token, 'valid-token-xyz');
      return { uid: 'user-abc' };
    }
  };
  const verifyToken = makeVerifyToken(mockAuth);
  const req = makeReq('Bearer valid-token-xyz');
  const res = mockRes();
  let nextCalled = false;

  await verifyToken(req, res, () => { nextCalled = true; });

  assert.equal(nextCalled, true);
  assert.equal(req.auth.uid, 'user-abc');
  assert.equal(res._status, undefined, 'no response should be sent');
});

test('expired token (auth/id-token-expired) → 401 INVALID_TOKEN', async () => {
  const err = Object.assign(new Error('Token expired'), { code: 'auth/id-token-expired' });
  const verifyToken = makeVerifyToken({ verifyIdToken: async () => { throw err; } });
  const res = mockRes();

  await verifyToken(makeReq('Bearer expired'), res, noop);

  assert.equal(res._status, 401);
  assert.equal(res._body.error, 'INVALID_TOKEN');
  assert.equal(res._body.code, 'auth/id-token-expired');
});

test('invalid token (auth/invalid-id-token) → 401 INVALID_TOKEN', async () => {
  const err = Object.assign(new Error('Invalid'), { code: 'auth/invalid-id-token' });
  const verifyToken = makeVerifyToken({ verifyIdToken: async () => { throw err; } });
  const res = mockRes();

  await verifyToken(makeReq('Bearer garbage'), res, noop);

  assert.equal(res._status, 401);
  assert.equal(res._body.error, 'INVALID_TOKEN');
});

test('revoked token (auth/id-token-revoked) → 401 INVALID_TOKEN', async () => {
  const err = Object.assign(new Error('Revoked'), { code: 'auth/id-token-revoked' });
  const verifyToken = makeVerifyToken({ verifyIdToken: async () => { throw err; } });
  const res = mockRes();

  await verifyToken(makeReq('Bearer revoked'), res, noop);

  assert.equal(res._status, 401);
  assert.equal(res._body.error, 'INVALID_TOKEN');
});

test('Firebase internal error (no auth/ code) → 500 AUTH_SERVICE_ERROR', async () => {
  const err = new Error('Network timeout'); // no .code property
  const verifyToken = makeVerifyToken({ verifyIdToken: async () => { throw err; } });
  const res = mockRes();

  await verifyToken(makeReq('Bearer some-token'), res, noop);

  assert.equal(res._status, 500);
  assert.equal(res._body.error, 'AUTH_SERVICE_ERROR');
});

test('body uid is ignored — only decoded token uid is used', async () => {
  const mockAuth = { verifyIdToken: async () => ({ uid: 'real-uid' }) };
  const verifyToken = makeVerifyToken(mockAuth);
  const req = makeReq('Bearer real-token', { uid: 'attacker-uid' });
  const res = mockRes();
  let nextCalled = false;

  await verifyToken(req, res, () => { nextCalled = true; });

  assert.equal(nextCalled, true);
  assert.equal(req.auth.uid, 'real-uid');
  assert.notEqual(req.auth.uid, req.body.uid);
});

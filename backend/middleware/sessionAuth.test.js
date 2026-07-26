'use strict';

const { test } = require('node:test');
const assert   = require('node:assert/strict');

const { makeSessionAuthMiddleware } = require('./sessionAuth');

// ── Fixtures ──────────────────────────────────────────────────────────────────

const NOW   = new Date('2026-06-21T09:00:00Z');
const S_KEY = 'test-session-key';

const SESSION_DOC = {
  session_id:   'session-id-abc',
  firebase_uid: 'firebase-uid-A',
  app_user_id:  'app-user-uuid-1',
  revoked:      false,
  expires_at:   new Date(NOW.getTime() + 30 * 24 * 60 * 60 * 1000),
};

function makeOpts(overrides = {}) {
  return {
    sessionHashKey: S_KEY,
    getNow:         () => NOW,
    getSession:     async () => SESSION_DOC,
    touchSession:   async () => true,
    ...overrides,
  };
}

function makeReqRes(cookieHeader) {
  const req = { headers: { cookie: cookieHeader } };
  const res = {
    _status: null,
    _body:   null,
    status(n) { this._status = n; return this; },
    json(b)   { this._body   = b; return this; },
  };
  return { req, res };
}

async function run(cookieHeader, optsOverrides = {}) {
  const opts = makeOpts(optsOverrides);
  const mw   = makeSessionAuthMiddleware(null, opts);
  const { req, res } = makeReqRes(cookieHeader);
  let nextCalled = false;
  await mw(req, res, () => { nextCalled = true; });
  return { req, res, nextCalled };
}

// ── Group 1: Happy path (3 tests) ────────────────────────────────────────────

test('sessionAuth: next() called for valid session cookie', async () => {
  const { nextCalled, res } = await run('__session=valid-token');
  assert.ok(nextCalled);
  assert.equal(res._status, null, 'res.status must not be called on success');
});

test('sessionAuth: req.auth.uid equals session.firebase_uid', async () => {
  const { req } = await run('__session=valid-token');
  assert.equal(req.auth.uid, SESSION_DOC.firebase_uid);
});

test('sessionAuth: req.auth has correct app_user_id and session_id', async () => {
  const { req } = await run('__session=valid-token');
  assert.equal(req.auth.app_user_id, SESSION_DOC.app_user_id);
  assert.equal(req.auth.session_id,  SESSION_DOC.session_id);
});

// ── Group 2: Cookie extraction (5 tests) ─────────────────────────────────────

test('sessionAuth: 401 MISSING_SESSION when Cookie header absent', async () => {
  const { res, nextCalled } = await run(undefined);
  assert.equal(res._status,    401);
  assert.equal(res._body.error, 'MISSING_SESSION');
  assert.ok(!nextCalled);
});

test('sessionAuth: 401 MISSING_SESSION when __session not in Cookie header', async () => {
  const { res, nextCalled } = await run('other=abc; ga=GA1');
  assert.equal(res._status,    401);
  assert.equal(res._body.error, 'MISSING_SESSION');
  assert.ok(!nextCalled);
});

test('sessionAuth: 401 MISSING_SESSION when __session value is empty', async () => {
  const { res, nextCalled } = await run('__session=');
  assert.equal(res._status,    401);
  assert.equal(res._body.error, 'MISSING_SESSION');
  assert.ok(!nextCalled);
});

test('sessionAuth: 401 MISSING_SESSION when __session value is whitespace-only', async () => {
  const { res, nextCalled } = await run('__session=   ');
  assert.equal(res._status,    401);
  assert.equal(res._body.error, 'MISSING_SESSION');
  assert.ok(!nextCalled);
});

test('sessionAuth: 401 INVALID_SESSION_COOKIE when __session appears twice', async () => {
  let getSessionCalled = false;
  const { res, nextCalled } = await run('__session=abc; __session=xyz', {
    getSession: async () => { getSessionCalled = true; return SESSION_DOC; },
  });
  assert.equal(res._status,    401);
  assert.equal(res._body.error, 'INVALID_SESSION_COOKIE');
  assert.ok(!nextCalled);
  assert.ok(!getSessionCalled, 'getSession must not be called when duplicate is detected');
});

// ── Group 3: Error mapping (6 tests) ─────────────────────────────────────────

test('sessionAuth: 401 INVALID_SESSION when getSession throws INVALID_SESSION', async () => {
  const { res, nextCalled } = await run('__session=token', {
    getSession: async () => { throw Object.assign(new Error(), { code: 'INVALID_SESSION' }); },
  });
  assert.equal(res._status,    401);
  assert.equal(res._body.error, 'INVALID_SESSION');
  assert.ok(!nextCalled);
});

test('sessionAuth: 401 SESSION_REVOKED when getSession throws SESSION_REVOKED', async () => {
  const { res, nextCalled } = await run('__session=token', {
    getSession: async () => { throw Object.assign(new Error(), { code: 'SESSION_REVOKED' }); },
  });
  assert.equal(res._status,    401);
  assert.equal(res._body.error, 'SESSION_REVOKED');
  assert.ok(!nextCalled);
});

test('sessionAuth: 401 SESSION_EXPIRED when getSession throws SESSION_EXPIRED', async () => {
  const { res, nextCalled } = await run('__session=token', {
    getSession: async () => { throw Object.assign(new Error(), { code: 'SESSION_EXPIRED' }); },
  });
  assert.equal(res._status,    401);
  assert.equal(res._body.error, 'SESSION_EXPIRED');
  assert.ok(!nextCalled);
});

test('sessionAuth: 401 INVALID_RAW_TOKEN when getSession throws INVALID_RAW_TOKEN', async () => {
  const { res, nextCalled } = await run('__session=token', {
    getSession: async () => { throw Object.assign(new Error(), { code: 'INVALID_RAW_TOKEN' }); },
  });
  assert.equal(res._status,    401);
  assert.equal(res._body.error, 'INVALID_RAW_TOKEN');
  assert.ok(!nextCalled);
});

test('sessionAuth: 500 INTERNAL_ERROR when getSession throws unexpected error', async () => {
  const { res, nextCalled } = await run('__session=token', {
    getSession: async () => { throw new Error('db down'); },
  });
  assert.equal(res._status,    500);
  assert.equal(res._body.error, 'INTERNAL_ERROR');
  assert.ok(!nextCalled);
});

test('sessionAuth: 500 INTERNAL_ERROR when getNow throws synchronously', async () => {
  const { res, nextCalled } = await run('__session=token', {
    getNow: () => { throw new Error('clock error'); },
  });
  assert.equal(res._status,    500);
  assert.equal(res._body.error, 'INTERNAL_ERROR');
  assert.ok(!nextCalled);
});

// ── Group 4: touchSession best-effort (3 tests) ───────────────────────────────

test('sessionAuth: touchSession rejection does not fail the request', async () => {
  const { nextCalled, res } = await run('__session=token', {
    touchSession: () => Promise.reject(new Error('write failed')),
  });
  assert.ok(nextCalled, 'next() must be called despite touchSession rejection');
  assert.equal(res._status, null, 'res.status must not be called');
});

test('sessionAuth: touchSession not called when getSession fails', async () => {
  let touchCalled = false;
  await run('__session=token', {
    getSession:   async () => { throw Object.assign(new Error(), { code: 'INVALID_SESSION' }); },
    touchSession: async () => { touchCalled = true; },
  });
  assert.ok(!touchCalled, 'touchSession must not be invoked when auth fails');
});

test('sessionAuth: unresolved touchSession does not delay next()', async () => {
  const { nextCalled } = await run('__session=token', {
    touchSession: () => new Promise(() => {}),  // never resolves
  });
  assert.ok(nextCalled, 'next() must be called without awaiting touchSession resolution');
});

// ── Group 5: Cookie parsing and getNow injection (2 tests) ────────────────────

test('sessionAuth: extracts __session from multi-value Cookie header', async () => {
  let capturedRawCookie;
  const { nextCalled } = await run('_ga=GA1; __session=abc123; csrftoken=xyz', {
    getSession: async (db, rawCookie) => { capturedRawCookie = rawCookie; return SESSION_DOC; },
  });
  assert.ok(nextCalled);
  assert.equal(capturedRawCookie, 'abc123');
});

test('sessionAuth: injected getNow is used — not Date.now() internally', async () => {
  let capturedNow;
  await run('__session=token', {
    getSession: async (db, rawCookie, now) => { capturedNow = now; return SESSION_DOC; },
  });
  assert.deepEqual(capturedNow, NOW);
});

// ── Group 6: Session data validation (1 table-driven test) ────────────────────

test('sessionAuth: 500 SESSION_DATA_INVALID when session doc has corrupt identity fields', async () => {
  const corruptCases = [
    { label: 'missing firebase_uid', doc: { ...SESSION_DOC, firebase_uid: undefined } },
    { label: 'empty firebase_uid',   doc: { ...SESSION_DOC, firebase_uid: '' } },
    { label: 'missing app_user_id',  doc: { ...SESSION_DOC, app_user_id: undefined } },
    { label: 'empty app_user_id',    doc: { ...SESSION_DOC, app_user_id: '' } },
    { label: 'missing session_id',   doc: { ...SESSION_DOC, session_id: undefined } },
    { label: 'empty session_id',     doc: { ...SESSION_DOC, session_id: '' } },
  ];

  for (const { label, doc } of corruptCases) {
    const { req, res, nextCalled } = await run('__session=valid-token', {
      getSession: async () => doc,
    });
    assert.equal(res._status,         500,                    `${label}: expected 500`);
    assert.equal(res._body.error, 'SESSION_DATA_INVALID',     `${label}: expected SESSION_DATA_INVALID`);
    assert.ok(!nextCalled,                                     `${label}: next must not be called`);
    assert.equal(req.auth, undefined,                          `${label}: req.auth must not be assigned`);
  }
});

'use strict';

const { test } = require('node:test');
const assert   = require('node:assert/strict');
const supertest = require('supertest');
const express   = require('express');
const cors      = require('cors');

const { makeRouter, makeAuthSessionGate, parseAllowedOrigins } = require('./authSession');

// ── Fixtures ─────────────────────────────────────────────────────────────────

const NOW         = new Date('2026-06-22T09:00:00Z');
const RAW_TOKEN   = 'fake-raw-token-abc123';
const APP_USER_ID   = 'app-user-uuid-1';
const NEW_RAW_TOKEN = 'new-raw-token-xyz789';

const TOKEN_CLAIMS = {
  uid:            'firebase-uid-A',
  email:          'user@example.com',
  email_verified: true,
};

const ALLOWED = new Set(['http://localhost:3005']);

function makeFirebaseAuth(overrides = {}) {
  return { verifyIdToken: async () => TOKEN_CLAIMS, ...overrides };
}

function makeOpts(overrides = {}) {
  return {
    getNow:            () => NOW,
    sessionHashKey:    'test-session-key',
    auditHmacKey:      'test-audit-key',
    provisionIdentity: async () => ({ app_user_id: APP_USER_ID, is_new: true }),
    createSession:     async () => ({ rawToken: RAW_TOKEN, sessionId: 'session-id-abc' }),
    revokeSession:     async () => {},
    rotateSession:     async () => ({ rawToken: NEW_RAW_TOKEN, sessionId: 'new-session-id-xyz' }),
    revokeTimeoutMs:   2000,
    ...overrides,
  };
}

// `resOptions.throwOnCookie` makes res.cookie() throw synchronously (Group 12 tests).
function makeReqRes(body = { idToken: 'valid-token' }, headers = {}, resOptions = {}) {
  const req = {
    body,
    headers: { 'content-type': 'application/json', 'user-agent': 'TestAgent/1.0', ...headers },
  };
  const { throwOnCookie = false } = resOptions;
  const res = {
    _status: null, _body: null, _cookies: [], _headers: {},
    status(n)   { this._status = n; return this; },
    json(b)     { this._body   = b; return this; },
    cookie(name, val, cookieOpts) {
      if (throwOnCookie) throw new Error('cookie write failed');
      this._cookies.push({ name, val, cookieOpts });
      return this;
    },
    setHeader(k, v) { this._headers[k] = v; },
    getHeader(k)    { return this._headers[k]; },
  };
  return { req, res };
}

// Unit-test runner — exercises the router only (no gate, no cors wrapper).
// Origin enforcement is the gate's responsibility, not the handler's, so
// origin headers are irrelevant in unit tests.
async function run(body, optsOverrides = {}, authOverrides = {}, headerOverrides = {}, resOptions = {}) {
  const opts   = makeOpts(optsOverrides);
  const auth   = makeFirebaseAuth(authOverrides);
  const router = makeRouter({ db: null, firebaseAuth: auth, opts });
  const { req, res } = makeReqRes(body, headerOverrides, resOptions);
  req.method = 'POST';
  req.url    = '/auth/session';
  await new Promise((resolve, reject) => {
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    // Intercept res.json so the promise resolves when the handler sends its response.
    const origJson = res.json.bind(res);
    res.json = function(b) { origJson(b); finish(); return this; };
    router(req, res, (err) => { err ? reject(err) : finish(); });
  });
  return { req, res };
}

// Integration app — gate + cors wrapper + router, mirrors the two-layer
// structure of server.js. Used for CORS and preflight tests (Groups 2–3).
function makeFullIntegrationApp(optsOverrides = {}) {
  const app = express();
  app.use('/api/auth/session', makeAuthSessionGate(ALLOWED));
  const corsMiddleware = cors();  // instantiated once (not inside the per-request wrapper)
  app.use((req, res, next) => {
    if (req._authSessionCorsHandled) return next();
    return corsMiddleware(req, res, next);
  });
  app.use(express.json());
  app.use('/api', makeRouter({
    db: null,
    firebaseAuth: makeFirebaseAuth(),
    opts: makeOpts(optsOverrides),
  }));
  return app;
}

// ── DELETE / rotate test helpers ──────────────────────────────────────────────

function makeDeleteReqRes(cookieHeader) {
  const req = {
    method:  'DELETE',
    url:     '/auth/session',
    headers: cookieHeader !== undefined ? { cookie: cookieHeader } : {},
  };
  const res = {
    _status: null, _body: null, _clearedCookies: [], _headers: {},
    status(n)             { this._status = n; return this; },
    json(b)               { this._body   = b; return this; },
    clearCookie(name, o)  { this._clearedCookies.push({ name, opts: o }); return this; },
    setHeader(k, v)       { this._headers[k] = v; },
    getHeader(k)          { return this._headers[k]; },
  };
  return { req, res };
}

async function runDelete(cookieHeader, optsOverrides = {}) {
  const opts   = makeOpts(optsOverrides);
  const router = makeRouter({ db: null, firebaseAuth: makeFirebaseAuth(), opts });
  const { req, res } = makeDeleteReqRes(cookieHeader);
  await new Promise((resolve, reject) => {
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    const origJson = res.json.bind(res);
    res.json = function(b) { origJson(b); finish(); return this; };
    router(req, res, (err) => { err ? reject(err) : finish(); });
  });
  return { req, res };
}

function makeRotateReqRes(cookieHeader, { throwOnCookie = false } = {}) {
  const req = {
    method:  'POST',
    url:     '/auth/session/rotate',
    headers: {
      'user-agent': 'TestAgent/1.0',
      ...(cookieHeader !== undefined ? { cookie: cookieHeader } : {}),
    },
  };
  const res = {
    _status: null, _body: null, _cookies: [], _headers: {},
    status(n)   { this._status = n; return this; },
    json(b)     { this._body   = b; return this; },
    cookie(name, val, cookieOpts) {
      if (throwOnCookie) throw new Error('cookie write failed');
      this._cookies.push({ name, val, cookieOpts });
      return this;
    },
    setHeader(k, v) { this._headers[k] = v; },
    getHeader(k)    { return this._headers[k]; },
  };
  return { req, res };
}

async function runRotate(cookieHeader, optsOverrides = {}, resOptions = {}) {
  const opts   = makeOpts(optsOverrides);
  const router = makeRouter({ db: null, firebaseAuth: makeFirebaseAuth(), opts });
  const { req, res } = makeRotateReqRes(cookieHeader, resOptions);
  await new Promise((resolve, reject) => {
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    const origJson = res.json.bind(res);
    res.json = function(b) { origJson(b); finish(); return this; };
    router(req, res, (err) => { err ? reject(err) : finish(); });
  });
  return { req, res };
}

// ── Group 1: Content-Type gate (4 tests) ─────────────────────────────────────

test('authSession: 415 UNSUPPORTED_MEDIA_TYPE when Content-Type absent', async () => {
  let verifyIdTokenCalled = false;
  const { res } = await run(
    { idToken: 'valid-token' },
    {},
    { verifyIdToken: async () => { verifyIdTokenCalled = true; return TOKEN_CLAIMS; } },
    { 'content-type': undefined },
  );
  assert.equal(res._status, 415);
  assert.equal(res._body.error, 'UNSUPPORTED_MEDIA_TYPE');
  assert.ok(!verifyIdTokenCalled, 'verifyIdToken must not be called');
});

test('authSession: 415 UNSUPPORTED_MEDIA_TYPE when Content-Type is application/x-www-form-urlencoded', async () => {
  const { res } = await run(
    { idToken: 'valid-token' },
    {},
    {},
    { 'content-type': 'application/x-www-form-urlencoded' },
  );
  assert.equal(res._status, 415);
  assert.equal(res._body.error, 'UNSUPPORTED_MEDIA_TYPE');
});

test('authSession: 415 UNSUPPORTED_MEDIA_TYPE when Content-Type is application/jsonp', async () => {
  const { res } = await run(
    { idToken: 'valid-token' },
    {},
    {},
    { 'content-type': 'application/jsonp' },
  );
  assert.equal(res._status, 415);
  assert.equal(res._body.error, 'UNSUPPORTED_MEDIA_TYPE');
});

test('authSession: accepts application/json; charset=utf-8', async () => {
  const { res } = await run(
    { idToken: 'valid-token' },
    {},
    {},
    { 'content-type': 'application/json; charset=utf-8' },
  );
  assert.equal(res._status, 200, 'charset parameter must not cause 415');
});

// ── Group 2: Origin enforcement gate (3 tests via supertest POST) ─────────────

test('authSession: 403 ORIGIN_REJECTED when POST from origin not in allowedOrigins', async () => {
  const resp = await supertest(makeFullIntegrationApp())
    .post('/api/auth/session')
    .set('Origin', 'https://evil.example')
    .send({ idToken: 'valid-token' });
  assert.equal(resp.status, 403);
  assert.equal(resp.body.error, 'ORIGIN_REJECTED');
  assert.ok(!resp.headers['set-cookie'], 'Set-Cookie must not be present');
});

test('authSession: POST allowed and processed when Origin header absent', async () => {
  const resp = await supertest(makeFullIntegrationApp())
    .post('/api/auth/session')
    .send({ idToken: 'valid-token' });
  assert.equal(resp.status, 200);
});

test('authSession: POST response has specific-origin ACAO header, not wildcard, for trusted origin', async () => {
  const resp = await supertest(makeFullIntegrationApp())
    .post('/api/auth/session')
    .set('Origin', 'http://localhost:3005')
    .send({ idToken: 'valid-token' });
  assert.equal(resp.status, 200);
  assert.equal(resp.headers['access-control-allow-origin'], 'http://localhost:3005');
  assert.notEqual(resp.headers['access-control-allow-origin'], '*');
});

// ── Group 3: CORS preflight integration tests (5 tests via supertest) ────────

test('authSession: OPTIONS from untrusted origin returns 403 ORIGIN_REJECTED', async () => {
  const resp = await supertest(makeFullIntegrationApp())
    .options('/api/auth/session')
    .set('Origin', 'https://evil.example')
    .set('Access-Control-Request-Method', 'POST');
  assert.equal(resp.status, 403);
  assert.equal(resp.body.error, 'ORIGIN_REJECTED');
});

test('authSession: OPTIONS from trusted origin with ACRM=POST returns 204 with CORS headers', async () => {
  const resp = await supertest(makeFullIntegrationApp())
    .options('/api/auth/session')
    .set('Origin', 'http://localhost:3005')
    .set('Access-Control-Request-Method', 'POST');
  assert.equal(resp.status, 204);
  assert.equal(resp.headers['access-control-allow-methods'], 'POST, DELETE, OPTIONS');
  assert.equal(resp.headers['access-control-allow-headers'], 'Content-Type');
  assert.equal(resp.headers['access-control-allow-origin'], 'http://localhost:3005');
});

test('authSession: OPTIONS with ACRM=GET returns 405 METHOD_NOT_ALLOWED', async () => {
  const resp = await supertest(makeFullIntegrationApp())
    .options('/api/auth/session')
    .set('Origin', 'http://localhost:3005')
    .set('Access-Control-Request-Method', 'GET');
  assert.equal(resp.status, 405);
  assert.equal(resp.body.error, 'METHOD_NOT_ALLOWED');
});

test('authSession: OPTIONS with disallowed request header returns 403 HEADER_NOT_ALLOWED', async () => {
  const resp = await supertest(makeFullIntegrationApp())
    .options('/api/auth/session')
    .set('Origin', 'http://localhost:3005')
    .set('Access-Control-Request-Method', 'POST')
    .set('Access-Control-Request-Headers', 'authorization');
  assert.equal(resp.status, 403);
  assert.equal(resp.body.error, 'HEADER_NOT_ALLOWED');
});

test('authSession: OPTIONS without ACRM passes through to global cors() (not treated as preflight)', async () => {
  const resp = await supertest(makeFullIntegrationApp())
    .options('/api/auth/session')
    .set('Origin', 'http://localhost:3005');
  // Gate does not intercept (no ACRM); global cors() handles it and sends 204.
  assert.equal(resp.status, 204);
  assert.ok(!resp.body.error, 'response must not contain a gate error code');
});

// ── Group 4: parseAllowedOrigins startup validation (9 tests) ─────────────────

test('parseAllowedOrigins: throws when env var is not set', () => {
  assert.throws(
    () => parseAllowedOrigins(undefined),
    (e) => e.message.includes('ALLOWED_ORIGINS'),
  );
});

test('parseAllowedOrigins: throws when env var is empty string', () => {
  assert.throws(() => parseAllowedOrigins(''));
});

test('parseAllowedOrigins: throws when entry has path component', () => {
  assert.throws(
    () => parseAllowedOrigins('https://tuviai.net/path'),
    (e) => e.message.includes('canonical'),
  );
});

test('parseAllowedOrigins: throws when entry is not a valid URL', () => {
  assert.throws(
    () => parseAllowedOrigins('not-a-url'),
    (e) => e.message.includes('valid URL'),
  );
});

test('parseAllowedOrigins: throws when entry contains credentials', () => {
  assert.throws(
    () => parseAllowedOrigins('https://user:pass@tuviai.net'),
    (e) => e.message.includes('credentials'),
  );
});

test('parseAllowedOrigins: throws when duplicate entries present', () => {
  assert.throws(
    () => parseAllowedOrigins('https://tuviai.net,https://tuviai.net'),
    (e) => e.message.includes('duplicate'),
  );
});

test('parseAllowedOrigins: throws when HTTP used for non-loopback host', () => {
  assert.throws(() => parseAllowedOrigins('http://tuviai.net'));
});

test('parseAllowedOrigins: throws when HTTP loopback used in production environment', () => {
  assert.throws(
    () => parseAllowedOrigins('http://localhost:3005', { nodeEnv: 'production' }),
    (e) => e.message.includes('production requires HTTPS'),
  );
});

test('parseAllowedOrigins: accepts HTTP loopback in development environment', () => {
  const result = parseAllowedOrigins('http://localhost:3005', { nodeEnv: 'development' });
  assert.ok(result instanceof Set);
  assert.ok(result.has('http://localhost:3005'));
});

// ── Group 5: Happy path (3 tests) ─────────────────────────────────────────────

test('authSession: 200 response and Set-Cookie on valid new-user login', async () => {
  const { res } = await run({ idToken: 'valid-token' });
  assert.equal(res._status, 200);
  assert.equal(res._body.is_new, true);
  assert.equal(res._body.app_user_id, APP_USER_ID);
  assert.equal(res._cookies.length, 1);
});

test('authSession: is_new:false for returning user', async () => {
  const { res } = await run(
    { idToken: 'valid-token' },
    { provisionIdentity: async () => ({ app_user_id: APP_USER_ID, is_new: false }) },
  );
  assert.equal(res._body.is_new, false);
});

test('authSession: app_user_id in response body comes from provisionIdentity', async () => {
  const CUSTOM_UUID = 'custom-uuid-from-provision-9999';
  const { res } = await run(
    { idToken: 'valid-token' },
    { provisionIdentity: async () => ({ app_user_id: CUSTOM_UUID, is_new: false }) },
  );
  assert.equal(res._body.app_user_id, CUSTOM_UUID);
});

// ── Group 6: Input validation (3 tests) ──────────────────────────────────────

test('authSession: 400 MISSING_ID_TOKEN when idToken absent from body', async () => {
  let verifyIdTokenCalled = false;
  const { res } = await run(
    {},
    {},
    { verifyIdToken: async () => { verifyIdTokenCalled = true; return TOKEN_CLAIMS; } },
  );
  assert.equal(res._status, 400);
  assert.equal(res._body.error, 'MISSING_ID_TOKEN');
  assert.ok(!verifyIdTokenCalled, 'verifyIdToken must not be called');
});

test('authSession: 400 MISSING_ID_TOKEN when idToken is empty string', async () => {
  const { res } = await run({ idToken: '' });
  assert.equal(res._status, 400);
  assert.equal(res._body.error, 'MISSING_ID_TOKEN');
});

test('authSession: 400 MISSING_ID_TOKEN when idToken is not a string', async () => {
  const { res } = await run({ idToken: 99999 });
  assert.equal(res._status, 400);
  assert.equal(res._body.error, 'MISSING_ID_TOKEN');
});

// ── Group 7: Internal errors — clock and lifetime (2 tests) ──────────────────

test('authSession: 500 INTERNAL_ERROR when getNow throws', async () => {
  let verifyIdTokenCalled = false;
  const { res } = await run(
    { idToken: 'valid-token' },
    { getNow: () => { throw new Error('clock error'); } },
    { verifyIdToken: async () => { verifyIdTokenCalled = true; return TOKEN_CLAIMS; } },
  );
  assert.equal(res._status, 500);
  assert.equal(res._body.error, 'INTERNAL_ERROR');
  assert.ok(!verifyIdTokenCalled, 'verifyIdToken must not be called');
});

test('authSession: 500 INTERNAL_ERROR when sessionLifetimeMs is invalid', async () => {
  let verifyIdTokenCalled = false;
  const { res } = await run(
    { idToken: 'valid-token' },
    { sessionLifetimeMs: -1 },
    { verifyIdToken: async () => { verifyIdTokenCalled = true; return TOKEN_CLAIMS; } },
  );
  assert.equal(res._status, 500);
  assert.equal(res._body.error, 'INTERNAL_ERROR');
  assert.ok(!verifyIdTokenCalled, 'verifyIdToken must not be called');
});

// ── Group 8: Firebase verification (3 tests) ─────────────────────────────────

test('authSession: 401 INVALID_ID_TOKEN when verifyIdToken throws; no Set-Cookie', async () => {
  const { res } = await run(
    { idToken: 'valid-token' },
    {},
    { verifyIdToken: async () => { throw new Error('bad token'); } },
  );
  assert.equal(res._status, 401);
  assert.equal(res._body.error, 'INVALID_ID_TOKEN');
  assert.equal(res._cookies.length, 0);
});

test('authSession: 401 INVALID_ID_TOKEN on revoked token', async () => {
  const { res } = await run(
    { idToken: 'valid-token' },
    {},
    { verifyIdToken: async () => { throw Object.assign(new Error(), { code: 'auth/id-token-revoked' }); } },
  );
  assert.equal(res._status, 401);
  assert.equal(res._body.error, 'INVALID_ID_TOKEN');
});

test('authSession: verifyIdToken called with checkRevoked=true', async () => {
  let capturedCheckRevoked;
  await run(
    { idToken: 'valid-token' },
    {},
    { verifyIdToken: async (token, checkRevoked) => { capturedCheckRevoked = checkRevoked; return TOKEN_CLAIMS; } },
  );
  assert.equal(capturedCheckRevoked, true);
});

// ── Group 9: Service errors (2 tests) ────────────────────────────────────────

test('authSession: 500 PROVISIONING_ERROR when provisionIdentity throws; no Set-Cookie', async () => {
  const { res } = await run(
    { idToken: 'valid-token' },
    { provisionIdentity: async () => { throw new Error('db error'); } },
  );
  assert.equal(res._status, 500);
  assert.equal(res._body.error, 'PROVISIONING_ERROR');
  assert.equal(res._cookies.length, 0);
});

test('authSession: 500 SESSION_CREATE_ERROR when createSession throws; no Set-Cookie', async () => {
  const { res } = await run(
    { idToken: 'valid-token' },
    { createSession: async () => { throw new Error('session error'); } },
  );
  assert.equal(res._status, 500);
  assert.equal(res._body.error, 'SESSION_CREATE_ERROR');
  assert.equal(res._cookies.length, 0);
});

// ── Group 10: Set-Cookie attributes and lifetime alignment (3 tests) ──────────

test('authSession: Set-Cookie name is __session and value equals rawToken', async () => {
  const { res } = await run({ idToken: 'valid-token' });
  assert.equal(res._cookies[0].name, '__session');
  assert.equal(res._cookies[0].val,  RAW_TOKEN);
});

test('authSession: Set-Cookie has HttpOnly Secure SameSite=Strict Path=/', async () => {
  const { res } = await run({ idToken: 'valid-token' });
  const { cookieOpts } = res._cookies[0];
  assert.equal(cookieOpts.httpOnly,  true);
  assert.equal(cookieOpts.secure,    true);
  assert.equal(cookieOpts.sameSite, 'strict');
  assert.equal(cookieOpts.path,     '/');
});

test('authSession: local HTTP may explicitly issue a non-Secure development cookie', async () => {
  const { res } = await run({ idToken: 'valid-token' }, { cookieSecure: false });
  const { cookieOpts } = res._cookies[0];
  assert.equal(cookieOpts.httpOnly, true);
  assert.equal(cookieOpts.secure, false);
  assert.equal(cookieOpts.sameSite, 'strict');
});

test('authSession: cookie maxAge equals sessionLifetimeMs resolved from opts', async () => {
  const SEVEN_DAYS = 7 * 24 * 60 * 60 * 1000;
  let capturedCreateOpts;
  const { res } = await run(
    { idToken: 'valid-token' },
    {
      sessionLifetimeMs: SEVEN_DAYS,
      createSession: async (db, claims, o) => {
        capturedCreateOpts = o;
        return { rawToken: RAW_TOKEN, sessionId: 'session-id-abc' };
      },
    },
  );
  assert.equal(res._cookies[0].cookieOpts.maxAge, SEVEN_DAYS,
    'cookie maxAge must equal sessionLifetimeMs');
  assert.equal(capturedCreateOpts.sessionLifetimeMs, SEVEN_DAYS,
    'createSession must receive the same sessionLifetimeMs');
});

// ── Group 11: Data flow (3 tests) ────────────────────────────────────────────

test('authSession: firebase_uid from tokenClaims passed to createSession claims', async () => {
  let capturedClaims;
  await run(
    { idToken: 'valid-token' },
    {
      createSession: async (db, claims) => {
        capturedClaims = claims;
        return { rawToken: RAW_TOKEN, sessionId: 'session-id-abc' };
      },
    },
  );
  assert.equal(capturedClaims.firebase_uid, TOKEN_CLAIMS.uid);
});

test('authSession: ip:null passed to createSession regardless of req header presence', async () => {
  let capturedClaims;
  await run(
    { idToken: 'valid-token' },
    {
      createSession: async (db, claims) => {
        capturedClaims = claims;
        return { rawToken: RAW_TOKEN, sessionId: 'session-id-abc' };
      },
    },
    {},
    { 'x-forwarded-for': '1.2.3.4' },  // must not be used; ip must remain null
  );
  assert.equal(capturedClaims.ip, null);
});

test('authSession: same now value passed to both provisionIdentity and createSession', async () => {
  let capturedProvisionNow, capturedCreateNow;
  await run(
    { idToken: 'valid-token' },
    {
      provisionIdentity: async (db, claims, now) => {
        capturedProvisionNow = now;
        return { app_user_id: APP_USER_ID, is_new: true };
      },
      createSession: async (db, claims) => {
        capturedCreateNow = claims.now;
        return { rawToken: RAW_TOKEN, sessionId: 'session-id-abc' };
      },
    },
  );
  assert.deepEqual(capturedProvisionNow, NOW);
  assert.deepEqual(capturedCreateNow,    NOW);
});

// ── Group 12: Cookie failure and cleanup (5 tests) ────────────────────────────
// All tests in this group use resOptions: { throwOnCookie: true }.
// Because Step 6 awaits the cleanup race, all stub invocations are observable
// synchronously after run() resolves — no setImmediate needed.

test('authSession: 500 COOKIE_SET_FAILED if res.cookie throws after createSession succeeds', async () => {
  let createSessionCalled = false;
  const { res } = await run(
    { idToken: 'valid-token' },
    {
      createSession: async () => {
        createSessionCalled = true;
        return { rawToken: RAW_TOKEN, sessionId: 'session-id-abc' };
      },
    },
    {},
    {},
    { throwOnCookie: true },
  );
  assert.ok(createSessionCalled, 'createSession must be called');
  assert.equal(res._status, 500);
  assert.equal(res._body.error, 'COOKIE_SET_FAILED');
});

test('authSession: revokeSession called with rawToken and reason:security when cookie fails', async () => {
  let capturedRevokeArgs;
  const { res } = await run(
    { idToken: 'valid-token' },
    {
      revokeSession: async (db, rawToken, o) => {
        capturedRevokeArgs = { rawToken, reason: o.reason };
      },
    },
    {},
    {},
    { throwOnCookie: true },
  );
  assert.equal(res._status, 500);
  assert.equal(res._body.error, 'COOKIE_SET_FAILED');
  assert.equal(capturedRevokeArgs.rawToken, RAW_TOKEN);
  assert.equal(capturedRevokeArgs.reason,   'security');
});

test('authSession: revokeSession async rejection absorbed; response still COOKIE_SET_FAILED', async () => {
  const { res } = await run(
    { idToken: 'valid-token' },
    { revokeSession: async () => { throw new Error('db write failed'); } },
    {},
    {},
    { throwOnCookie: true },
  );
  assert.equal(res._status, 500);
  assert.equal(res._body.error, 'COOKIE_SET_FAILED');
});

test('authSession: revokeSession timeout fires when cleanup never resolves; still COOKIE_SET_FAILED', async () => {
  const start = Date.now();
  const { res } = await run(
    { idToken: 'valid-token' },
    {
      revokeSession:   () => new Promise(() => {}),  // never resolves
      revokeTimeoutMs: 10,
    },
    {},
    {},
    { throwOnCookie: true },
  );
  const elapsed = Date.now() - start;
  assert.equal(res._status, 500);
  assert.equal(res._body.error, 'COOKIE_SET_FAILED');
  assert.ok(elapsed < 500, `should complete within 500 ms, took ${elapsed} ms`);
});

test('authSession: revokeSession called before response is sent (cleanup is awaited)', async () => {
  let revokeCallCount = 0;
  const { res } = await run(
    { idToken: 'valid-token' },
    { revokeSession: async () => { revokeCallCount++; } },
    {},
    {},
    { throwOnCookie: true },
  );
  // Fire-and-forget cleanup would leave revokeCallCount === 0 here (microtask not yet drained).
  // Because cleanup is awaited, count is guaranteed to be 1 when run() resolves.
  assert.equal(revokeCallCount, 1, 'revokeSession must be awaited before run() resolves');
  assert.equal(res._status, 500);
  assert.equal(res._body.error, 'COOKIE_SET_FAILED');
});

// ── Group 13: Idempotency (2 tests) ──────────────────────────────────────────

test('authSession: repeated login with same UID returns same app_user_id and is_new:false', async () => {
  const { res } = await run(
    { idToken: 'valid-token' },
    { provisionIdentity: async () => ({ app_user_id: APP_USER_ID, is_new: false }) },
  );
  assert.equal(res._status, 200);
  assert.equal(res._body.is_new, false);
  assert.equal(res._body.app_user_id, APP_USER_ID);
});

test('authSession: createSession called exactly once per request', async () => {
  let callCount = 0;
  const createSession = async () => {
    callCount++;
    return { rawToken: RAW_TOKEN, sessionId: 'session-id-abc' };
  };

  await run({ idToken: 'valid-token' }, { createSession });
  assert.equal(callCount, 1, 'first call: createSession called once');

  await run({ idToken: 'valid-token' }, { createSession });
  assert.equal(callCount, 2, 'second call: createSession called once more (2 total)');
});

// ── Group 14: Gate — DELETE preflight (3 tests) ───────────────────────────────

test('gate: OPTIONS with ACRM=DELETE from trusted origin returns 204 with CORS headers', async () => {
  const resp = await supertest(makeFullIntegrationApp())
    .options('/api/auth/session')
    .set('Origin', 'http://localhost:3005')
    .set('Access-Control-Request-Method', 'DELETE');
  assert.equal(resp.status, 204);
  assert.equal(resp.headers['access-control-allow-methods'], 'POST, DELETE, OPTIONS');
  assert.equal(resp.headers['access-control-allow-origin'], 'http://localhost:3005');
  assert.equal(resp.headers['access-control-allow-headers'], 'Content-Type');
});

test('gate: OPTIONS with ACRM=DELETE and no Origin returns 204 without CORS headers', async () => {
  const resp = await supertest(makeFullIntegrationApp())
    .options('/api/auth/session')
    .set('Access-Control-Request-Method', 'DELETE');
  assert.equal(resp.status, 204);
  assert.ok(!resp.headers['access-control-allow-origin'],  'ACAO must not be set when Origin absent');
  assert.ok(!resp.headers['access-control-allow-methods'], 'ACAM must not be set when Origin absent');
});

test('gate: OPTIONS with ACRM=DELETE from disallowed origin returns 403 ORIGIN_REJECTED', async () => {
  const resp = await supertest(makeFullIntegrationApp())
    .options('/api/auth/session')
    .set('Origin', 'https://evil.example')
    .set('Access-Control-Request-Method', 'DELETE');
  assert.equal(resp.status, 403);
  assert.equal(resp.body.error, 'ORIGIN_REJECTED');
});

// ── Group 15: DELETE — cookie extraction errors (3 tests) ────────────────────

test('logout: 401 MISSING_SESSION when Cookie header absent', async () => {
  const { res } = await runDelete(undefined);
  assert.equal(res._status, 401);
  assert.equal(res._body.error, 'MISSING_SESSION');
});

test('logout: 401 MISSING_SESSION when Cookie header has no __session', async () => {
  const { res } = await runDelete('other=value');
  assert.equal(res._status, 401);
  assert.equal(res._body.error, 'MISSING_SESSION');
});

test('logout: 401 INVALID_SESSION_COOKIE when __session appears twice in Cookie header', async () => {
  const { res } = await runDelete('__session=tok1; __session=tok2');
  assert.equal(res._status, 401);
  assert.equal(res._body.error, 'INVALID_SESSION_COOKIE');
});

// ── Group 16: DELETE — revoke and clear (5 tests) ─────────────────────────────

test('logout: 200 { revoked: true } when revokeSession succeeds', async () => {
  const { res } = await runDelete('__session=valid-token');
  assert.equal(res._status, 200);
  assert.deepEqual(res._body, { revoked: true });
});

test('logout: clearCookie called with correct options on success', async () => {
  const { res } = await runDelete('__session=valid-token');
  assert.equal(res._clearedCookies.length, 1);
  const { name, opts } = res._clearedCookies[0];
  assert.equal(name,          '__session');
  assert.equal(opts.httpOnly,  true);
  assert.equal(opts.secure,    true);
  assert.equal(opts.sameSite, 'strict');
  assert.equal(opts.path,     '/');
});

test('logout: 200 idempotent when revokeSession throws not-found (code "not-found")', async () => {
  const err = Object.assign(new Error('not found'), { code: 'not-found' });
  const { res } = await runDelete('__session=valid-token', {
    revokeSession: async () => { throw err; },
  });
  assert.equal(res._status, 200);
  assert.deepEqual(res._body, { revoked: true });
});

test('logout: 200 idempotent when revokeSession throws not-found (code 5)', async () => {
  const err = Object.assign(new Error('not found'), { code: 5 });
  const { res } = await runDelete('__session=valid-token', {
    revokeSession: async () => { throw err; },
  });
  assert.equal(res._status, 200);
  assert.deepEqual(res._body, { revoked: true });
});

test('logout: 500 REVOKE_ERROR when revokeSession throws unknown error', async () => {
  const { res } = await runDelete('__session=valid-token', {
    revokeSession: async () => { throw new Error('firestore failure'); },
  });
  assert.equal(res._status, 500);
  assert.equal(res._body.error, 'REVOKE_ERROR');
});

// ── Group 17: POST /rotate — cookie extraction errors (3 tests) ──────────────

test('rotate: 401 MISSING_SESSION when Cookie header absent', async () => {
  const { res } = await runRotate(undefined);
  assert.equal(res._status, 401);
  assert.equal(res._body.error, 'MISSING_SESSION');
});

test('rotate: 401 MISSING_SESSION when Cookie header has no __session', async () => {
  const { res } = await runRotate('other=value');
  assert.equal(res._status, 401);
  assert.equal(res._body.error, 'MISSING_SESSION');
});

test('rotate: 401 INVALID_SESSION_COOKIE when __session appears twice', async () => {
  const { res } = await runRotate('__session=tok1; __session=tok2');
  assert.equal(res._status, 401);
  assert.equal(res._body.error, 'INVALID_SESSION_COOKIE');
});

// ── Group 18: POST /rotate — config errors (1 test) ──────────────────────────

test('rotate: 500 INTERNAL_ERROR when sessionLifetimeMs is invalid', async () => {
  let rotateSessionCalled = false;
  const { res } = await runRotate('__session=valid-token', {
    sessionLifetimeMs: -1,
    rotateSession: async () => {
      rotateSessionCalled = true;
      return { rawToken: NEW_RAW_TOKEN, sessionId: 'x' };
    },
  });
  assert.equal(res._status, 500);
  assert.equal(res._body.error, 'INTERNAL_ERROR');
  assert.ok(!rotateSessionCalled, 'rotateSession must not be called');
});

// ── Group 19: POST /rotate — rotateSession auth errors (3 tests) ─────────────

test('rotate: 401 INVALID_SESSION when rotateSession throws INVALID_SESSION', async () => {
  const { res } = await runRotate('__session=valid-token', {
    rotateSession: async () => { throw Object.assign(new Error(), { code: 'INVALID_SESSION' }); },
  });
  assert.equal(res._status, 401);
  assert.equal(res._body.error, 'INVALID_SESSION');
});

test('rotate: 401 SESSION_REVOKED when rotateSession throws SESSION_REVOKED', async () => {
  const { res } = await runRotate('__session=valid-token', {
    rotateSession: async () => { throw Object.assign(new Error(), { code: 'SESSION_REVOKED' }); },
  });
  assert.equal(res._status, 401);
  assert.equal(res._body.error, 'SESSION_REVOKED');
});

test('rotate: 401 SESSION_EXPIRED when rotateSession throws SESSION_EXPIRED', async () => {
  const { res } = await runRotate('__session=valid-token', {
    rotateSession: async () => { throw Object.assign(new Error(), { code: 'SESSION_EXPIRED' }); },
  });
  assert.equal(res._status, 401);
  assert.equal(res._body.error, 'SESSION_EXPIRED');
});

// ── Group 20: POST /rotate — unknown service error (1 test) ──────────────────

test('rotate: 500 ROTATION_ERROR when rotateSession throws unknown error', async () => {
  const { res } = await runRotate('__session=valid-token', {
    rotateSession: async () => { throw new Error('db timeout'); },
  });
  assert.equal(res._status, 500);
  assert.equal(res._body.error, 'ROTATION_ERROR');
});

// ── Group 21: POST /rotate — success (3 tests) ───────────────────────────────

test('rotate: 200 { rotated: true } and new Set-Cookie on success', async () => {
  const { res } = await runRotate('__session=old-token');
  assert.equal(res._status, 200);
  assert.deepEqual(res._body, { rotated: true });
  assert.equal(res._cookies.length, 1);
  assert.equal(res._cookies[0].name, '__session');
  assert.equal(res._cookies[0].val,  NEW_RAW_TOKEN);
});

test('rotate: new cookie has httpOnly Secure SameSite=Strict Path=/ and maxAge=sessionLifetimeMs', async () => {
  const LIFETIME = 7 * 24 * 60 * 60 * 1000;
  const { res } = await runRotate('__session=old-token', { sessionLifetimeMs: LIFETIME });
  const { cookieOpts } = res._cookies[0];
  assert.equal(cookieOpts.httpOnly,  true);
  assert.equal(cookieOpts.secure,    true);
  assert.equal(cookieOpts.sameSite, 'strict');
  assert.equal(cookieOpts.path,     '/');
  assert.equal(cookieOpts.maxAge,   LIFETIME);
});

test('rotate: User-Agent and ip:null forwarded to rotateSession claims', async () => {
  let capturedClaims;
  const { res } = await runRotate('__session=old-token', {
    rotateSession: async (db, rawCookie, claims) => {
      capturedClaims = claims;
      return { rawToken: NEW_RAW_TOKEN, sessionId: 'new-sid' };
    },
  });
  assert.equal(res._status, 200);
  assert.equal(capturedClaims.userAgent, 'TestAgent/1.0');
  assert.equal(capturedClaims.ip, null);
});

// ── Group 22: POST /rotate — cookie-set-fail recovery (5 tests) ──────────────

test('rotate: 500 COOKIE_SET_FAILED if res.cookie throws after rotateSession succeeds', async () => {
  const { res } = await runRotate('__session=old-token', {}, { throwOnCookie: true });
  assert.equal(res._status, 500);
  assert.equal(res._body.error, 'COOKIE_SET_FAILED');
});

test('rotate: revokeSession called with newRawToken and reason:security when cookie fails', async () => {
  let capturedArgs;
  const { res } = await runRotate('__session=old-token', {
    revokeSession: async (db, rawToken, o) => {
      capturedArgs = { rawToken, reason: o.reason };
    },
  }, { throwOnCookie: true });
  assert.equal(res._status, 500);
  assert.equal(res._body.error, 'COOKIE_SET_FAILED');
  assert.equal(capturedArgs.rawToken, NEW_RAW_TOKEN);
  assert.equal(capturedArgs.reason,   'security');
});

test('rotate: revokeSession async rejection absorbed; response still COOKIE_SET_FAILED', async () => {
  const { res } = await runRotate('__session=old-token', {
    revokeSession: async () => { throw new Error('db write failed'); },
  }, { throwOnCookie: true });
  assert.equal(res._status, 500);
  assert.equal(res._body.error, 'COOKIE_SET_FAILED');
});

test('rotate: timeout fires when cleanup never resolves; response still COOKIE_SET_FAILED', async () => {
  const start = Date.now();
  const { res } = await runRotate('__session=old-token', {
    revokeSession:   () => new Promise(() => {}),
    revokeTimeoutMs: 10,
  }, { throwOnCookie: true });
  const elapsed = Date.now() - start;
  assert.equal(res._status, 500);
  assert.equal(res._body.error, 'COOKIE_SET_FAILED');
  assert.ok(elapsed < 500, `should complete within 500 ms, took ${elapsed} ms`);
});

test('rotate: revokeSession awaited before response is sent (cleanup is not fire-and-forget)', async () => {
  let revokeCallCount = 0;
  const { res } = await runRotate('__session=old-token', {
    revokeSession: async () => { revokeCallCount++; },
  }, { throwOnCookie: true });
  assert.equal(revokeCallCount, 1, 'revokeSession must be awaited before runRotate() resolves');
  assert.equal(res._status, 500);
  assert.equal(res._body.error, 'COOKIE_SET_FAILED');
});

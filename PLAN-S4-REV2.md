# PLAN-S4-REV2 — Revision Addressing 6 Corrections
**Based on:** PLAN-S4-REV1.md (2026-06-21)  
**Status:** AWAITING APPROVAL — Do not write code until approved  
**Scope:** Revised passages only. All PLAN-S4-REV1.md content not mentioned here carries forward unchanged.

---

## Corrected §1 — Router Mount Order: Before cors(), Not Path-Based Bypass

**Problem in PLAN-S4-REV1 §3:** The server.js change used a path check to skip the global
`cors()` for the auth-session route:

```javascript
app.use((req, res, next) => {
  if (req.path === '/api/auth/session') return next();
  return cors()(req, res, next);
});
```

This is fragile: the correct comparison depends on whether `req.path` includes the `/api`
prefix at the point the middleware runs (it does when registered on `app`, not on a
sub-router). It is also harder to test and reason about than registration order.

**Correct approach: register before, not bypass.**

Express processes middleware in registration order. If the auth-session router is mounted
on `app` before `app.use(cors())`, requests to `/api/auth/session` are handled by the
router (which applies its own cors middleware and sends a response) before the global
`cors()` ever fires. All other routes continue to receive global cors because the
auth-session router only matches `/api/auth/session` paths and calls `next()` for
everything else.

### Current server.js initialization order (from source)

```
line 32:  app.use(cors());
line 59:  admin.initializeApp({ credential, storageBucket });
line 61:  const db = admin.firestore();
line 79:  app.use(bodyParser.json({ limit: '10mb' }));
lines 528-530: app.use('/api', makeFreeAnswerRouter(...));
               app.use('/api', makePaidAnswerRouter(...));
               app.use('/api', makePromoCheckoutRouter(...));
```

`db` is not available until line 61. The auth-session router requires `db` at construction
time (`makeAuthSessionRouter({ db, ... })`). Therefore mounting it before line 32 requires
Firebase initialization to also move before line 32.

### Required server.js changes (replace §server.js Modification in PLAN-S4-REV1)

```javascript
// 1. Move Firebase initialization block (currently lines 56-61) to before
//    the existing app.use(cors()) call. No code changes to the init block itself —
//    only position changes.

// 2. Immediately after Firebase init and before app.use(cors()):
const { makeRouter: makeAuthSessionRouter, parseAllowedOrigins } = require('./routes/authSession');
const ALLOWED_ORIGINS = parseAllowedOrigins(process.env.ALLOWED_ORIGINS);   // throws and crashes on invalid input; see §4
app.use('/api', makeAuthSessionRouter({ db, firebaseAuth: admin.auth(), allowedOrigins: ALLOWED_ORIGINS }));

// 3. app.use(cors()) stays at its current position (line 32 relative to original).
//    It now fires for all routes EXCEPT those already handled by the auth-session
//    router above.

// No path-based bypass wrapper. No conditional. No re-ordering of other routes.
```

**Why this works for other routes:** For `POST /api/profiles/:id/free-answer`, the
auth-session router is tried first but has no matching route — it calls `next()`, and the
global `cors()` fires as before. Only `/api/auth/session` requests are captured early.

---

## Corrected §2 — Deterministic 403 for Rejected Preflight via Custom cors Middleware

**Problem in PLAN-S4-REV1 §3:** The plan used the `cors` npm package with an `origin`
callback that called `cb(new Error())` for rejected origins. When the `cors` npm package's
origin callback calls back with an error, it invokes `next(err)` — Express routes this to
the error handler, which typically sends 500 or whatever the error handler decides. For
OPTIONS preflight, `cb(null, false)` causes `cors` to send a response without
`Access-Control-Allow-Origin`, which the browser treats as a CORS failure but the server
sends status 204 — ambiguous and not explicitly 403.

**Fix: write a small custom cors middleware (`makeAuthCors`) instead of using the npm
package.** This gives deterministic, explicit 403 for both OPTIONS preflight and POST
requests from rejected origins, and is directly testable via an Express HTTP integration
path.

### `makeAuthCors(allowedOrigins)` — module-private to `authSession.js`

```javascript
// Returns an Express middleware that enforces origin policy and handles OPTIONS.
// Used on router.use('/auth/session', makeAuthCors(allowedOrigins)).
function makeAuthCors(allowedOrigins) {
  return (req, res, next) => {
    const origin = req.headers['origin'];

    // Rejected origin → 403 for both OPTIONS preflight and actual requests.
    // This is the same 403 the handler returns for POST — consistent status.
    if (origin !== undefined && !allowedOrigins.has(origin)) {
      return res.status(403).json({ error: 'ORIGIN_REJECTED' });
    }

    // Absent Origin → no CORS headers. Non-browser clients proceed to handler.
    // Allowed origin → narrow CORS headers (not wildcard).
    if (origin !== undefined) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'POST');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    }

    // OPTIONS preflight: send 204 after setting headers (or 403 above for rejected).
    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }

    next();
  };
}
```

**Applied in `makeRouter`:**

```javascript
router.use('/auth/session', makeAuthCors(allowedOrigins));   // OPTIONS + origin enforcement
router.post('/auth/session', handler);
```

With `makeAuthCors` in place as the first middleware on `/auth/session`, origin
enforcement is handled entirely in one place. The handler no longer needs a separate
origin check (the application-level origin check from PLAN-S4-REV1 §2 is removed from
the handler). The handler's first step is now the Content-Type check.

### Why test OPTIONS via an Express HTTP integration path

The behavior of the `router.use` → `makeAuthCors` → OPTIONS method detection chain can
only be verified correctly through an actual Express dispatch cycle — calling the handler
function directly does not exercise `router.use` middleware application, method matching,
or the `req.method` check. The OPTIONS rejection test must use `supertest` (or Node's
`http.createServer` with a callback) to make a real HTTP request to a minimal Express
app constructed in the test.

```javascript
// Example integration harness (test file, not production code):
const supertest = require('supertest');
const express   = require('express');

test('authSession: OPTIONS from untrusted origin returns 403 ORIGIN_REJECTED', async () => {
  const app = express();
  app.use(express.json());
  app.use('/api', makeRouter({
    db: null, firebaseAuth: makeFirebaseAuth(), allowedOrigins: ALLOWED, opts: makeOpts(),
  }));
  const res = await supertest(app)
    .options('/api/auth/session')
    .set('Origin', 'https://evil.example')
    .set('Access-Control-Request-Method', 'POST');
  assert.equal(res.status, 403);
  assert.equal(res.body.error, 'ORIGIN_REJECTED');
});
```

`supertest` may not already be a project dependency; add it as a `devDependency` if
absent.

---

## Corrected §3 — Content-Type: Exact Media Type, Allow Parameters, Reject Lookalikes

**Problem in PLAN-S4-REV1 §2:** The check `ct.includes('application/json')` would accept
`application/jsonp`, `application/json-patch+json`, and any string containing the
substring. It relied on substring matching rather than media-type parsing.

**Fix: parse the media type before comparing.**

```javascript
// Correct: split at ';', take first token, trim and lowercase.
// 'application/json'              → mediaType = 'application/json'  ✓ accept
// 'application/json; charset=utf-8' → mediaType = 'application/json'  ✓ accept
// 'application/jsonp'             → mediaType = 'application/jsonp' ✗ reject
// 'application/json-patch+json'   → mediaType = 'application/json-patch+json' ✗ reject
// '' or absent                    → mediaType = ''                   ✗ reject

const mediaType = (req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
if (mediaType !== 'application/json') {
  return res.status(415).json({ error: 'UNSUPPORTED_MEDIA_TYPE' });
}
```

This is the standard approach for media-type comparison (RFC 7231 §3.1.1.1). Parameters
such as `charset=utf-8` appear after the first `;` and are intentionally stripped before
comparison. The `trim()` handles surrounding whitespace; `toLowerCase()` normalizes
case-insensitive comparisons.

---

## Corrected §4 — ALLOWED_ORIGINS: Mandatory, Startup-Validated, Canonical Form

**Problem in PLAN-S4-REV1 §3:** The plan used:

```javascript
(process.env.ALLOWED_ORIGINS ?? 'http://localhost:3005').split(',')...
```

An implicit `http://localhost:3005` fallback is dangerous: if `ALLOWED_ORIGINS` is unset
in a production deployment, the login CSRF mitigation silently degrades to allowing only
localhost — a misleading outcome that may go unnoticed. Additionally, no validation
was performed on individual origin strings (non-canonical forms like
`https://tuviai.net/` or `https://tuviai.net/path` would silently pass through and never
match a browser-sent `Origin` header, rendering the allowlist ineffective).

**Fix: export `parseAllowedOrigins` from `authSession.js`; crash on invalid input.**

### `parseAllowedOrigins(rawEnvVar)` — exported from `authSession.js`

```javascript
// Parses and validates the ALLOWED_ORIGINS env var. Called at startup in server.js.
// Throws a descriptive Error if the input is missing, empty, or contains
// non-canonical origins. Never returns a partial or default result.
function parseAllowedOrigins(rawEnvVar) {
  if (!rawEnvVar || rawEnvVar.trim() === '') {
    throw new Error(
      'ALLOWED_ORIGINS is not set. Set it to a comma-separated list of exact origins ' +
      '(e.g., ALLOWED_ORIGINS=https://tuviai.net,http://localhost:3005).'
    );
  }

  const entries = rawEnvVar.split(',').map(s => s.trim()).filter(Boolean);
  if (entries.length === 0) {
    throw new Error('ALLOWED_ORIGINS contains no valid entries after parsing.');
  }

  const set = new Set();
  for (const entry of entries) {
    let parsed;
    try {
      parsed = new URL(entry);
    } catch (_) {
      throw new Error(
        `ALLOWED_ORIGINS entry "${entry}" is not a valid URL. ` +
        'Each entry must be a canonical origin (e.g., https://tuviai.net).'
      );
    }
    // A canonical origin has no path (other than the implicit /), no query, no hash,
    // and matches its own .origin property exactly.
    // new URL('https://tuviai.net').origin  === 'https://tuviai.net'   ✓
    // new URL('https://tuviai.net/').origin === 'https://tuviai.net'   ✗ (entry has /)
    // new URL('https://tuviai.net/p').origin === 'https://tuviai.net'  ✗ (entry has path)
    if (entry !== parsed.origin) {
      throw new Error(
        `ALLOWED_ORIGINS entry "${entry}" is not a canonical origin. ` +
        `Expected "${parsed.origin}" (no path, query, or hash, no trailing slash).`
      );
    }
    if (parsed.origin === 'null') {
      throw new Error(`ALLOWED_ORIGINS entry "${entry}" resolves to a null origin.`);
    }
    set.add(entry);
  }

  return set;
}
```

**Startup behavior:** `server.js` calls `parseAllowedOrigins(process.env.ALLOWED_ORIGINS)`
during initialization. If it throws, the process crashes with a descriptive error message
before binding any port. This is correct fail-closed behavior for a missing security
configuration.

**No implicit fallback of any kind.** There is no default value. A developer who forgets
to set `ALLOWED_ORIGINS` in any environment (development, staging, production) gets an
immediate crash, not a silently permissive or silently broken allowlist.

**`.env.example` entry (updated):**

```
# Required. Comma-separated canonical origins (scheme + host + optional port, no path).
# Example: ALLOWED_ORIGINS=https://tuviai.net,http://localhost:3005
ALLOWED_ORIGINS=
```

The value is intentionally blank in `.env.example` — it is a required field with no
default that is safe to show.

---

## Corrected §5 — Cookie Failure: Best-Effort Revoke; Never Log rawToken; Cleanup Absorbed

**Problem in PLAN-S4-REV1 §8:** The `res.cookie()` catch block returned
`500 COOKIE_SET_FAILED` but left the newly committed session permanently orphaned. No
cleanup was attempted. Additionally, no explicit constraint was placed on rawToken logging.

**Fix: best-effort revoke in a detached Promise; rawToken must never appear in logs;
cleanup failure must not change the response.**

### Updated Step 6 (replace Step 6 in PLAN-S4-REV1 §Updated Full Algorithm)

```javascript
// ── Step 6: Set session cookie ─────────────────────────────────────────────────
// Session is committed in Firestore. If res.cookie() throws, the session is
// orphaned (exists in Firestore; no client holds the cookie).
try {
  res.cookie('__session', rawToken, {
    httpOnly: true,
    secure:   true,
    sameSite: 'strict',
    path:     '/',
    maxAge:   sessionLifetimeMs,
  });
} catch (_) {
  // Best-effort revoke the orphaned session.
  // INVARIANT: rawToken MUST NOT appear in any log output, error message, or
  // console.* call — neither here nor in the revokeSession stub used by tests.
  // Cleanup failure is silently absorbed; COOKIE_SET_FAILED is the only response.
  Promise.resolve()
    .then(() => _revokeSession(db, rawToken, { reason: 'security', now, ...opts }))
    .catch(() => {});
  return res.status(500).json({ error: 'COOKIE_SET_FAILED' });
}

return res.status(200).json({ is_new, app_user_id });
```

**`_revokeSession`:** injectable via `opts.revokeSession`, default
`require('../services/sessionService').revokeSession`. The cleanup uses `reason: 'security'`
(a member of `VALID_REVOKE_REASONS`) and passes the same `now` and `opts` (including
`sessionHashKey`) used during session creation.

**`opts` additions for S4 (add to factory opts table):**

```
revokeSession — default: require('../services/sessionService').revokeSession
```

**rawToken logging constraint:** The raw session token is a secret equivalent to a
password. It must not be emitted to logs, error messages, `console.*`, structured log
fields, or test assertion failure messages. Assertions in tests that capture `rawToken`
only compare it by value; they do not log or print it in failure paths.

**Recovery path (unchanged from REV1):** If the orphaned session is not successfully
revoked (cleanup fails silently), the session exists in Firestore but has no client.
Client retry calls `provisionIdentity` (idempotent) and `createSession` (new session,
new cookie). The orphaned document expires at `expires_at`. `revokeAllSessions` covers
it on security events.

---

## Updated Full Algorithm (replace §Updated Full Algorithm in PLAN-S4-REV1)

Origin enforcement is now entirely in `makeAuthCors` (applied via `router.use`). The
handler no longer contains an explicit origin check.

```
// Router setup in makeRouter:
router.use('/auth/session', makeAuthCors(allowedOrigins));   // OPTIONS handling + origin enforcement
router.post('/auth/session', handler);

// Handler:
async (req, res) => {

  // ── Step 0: Content-Type gate ─────────────────────────────────────────
  // Parse media type; allow parameters (e.g., charset=utf-8); reject lookalikes.
  const mediaType = (req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
  if (mediaType !== 'application/json') {
    return res.status(415).json({ error: 'UNSUPPORTED_MEDIA_TYPE' });
  }

  // ── Step 1: Input validation ──────────────────────────────────────────
  const { idToken } = req.body ?? {};
  if (!idToken || typeof idToken !== 'string' || !idToken.trim()) {
    return res.status(400).json({ error: 'MISSING_ID_TOKEN' });
  }

  // ── Step 2: Clock + lifetime ──────────────────────────────────────────
  let now, sessionLifetimeMs;
  try {
    now               = _getNow();
    sessionLifetimeMs = resolveLifetime(opts);
  } catch (_) {
    return res.status(500).json({ error: 'INTERNAL_ERROR' });
  }

  // ── Step 3: Firebase verification ─────────────────────────────────────
  let tokenClaims;
  try {
    tokenClaims = await firebaseAuth.verifyIdToken(idToken, true);   // checkRevoked=true
  } catch (_) {
    return res.status(401).json({ error: 'INVALID_ID_TOKEN' });
  }

  // ── Step 4: Identity provisioning ─────────────────────────────────────
  let app_user_id, is_new;
  try {
    ({ app_user_id, is_new } = await _provisionIdentity(db, tokenClaims, now, opts));
  } catch (_) {
    return res.status(500).json({ error: 'PROVISIONING_ERROR' });
  }

  // ── Step 5: Session creation ───────────────────────────────────────────
  let rawToken;
  try {
    ({ rawToken } = await _createSession(db, {
      firebase_uid: tokenClaims.uid,
      app_user_id,
      ip:        null,
      userAgent: req.headers['user-agent'] ?? null,
      now,
    }, { ...opts, sessionLifetimeMs }));
  } catch (_) {
    return res.status(500).json({ error: 'SESSION_CREATE_ERROR' });
  }

  // ── Step 6: Set session cookie ─────────────────────────────────────────
  try {
    res.cookie('__session', rawToken, {
      httpOnly: true,
      secure:   true,
      sameSite: 'strict',
      path:     '/',
      maxAge:   sessionLifetimeMs,
    });
  } catch (_) {
    // rawToken MUST NOT be logged.
    Promise.resolve()
      .then(() => _revokeSession(db, rawToken, { reason: 'security', now, ...opts }))
      .catch(() => {});
    return res.status(500).json({ error: 'COOKIE_SET_FAILED' });
  }

  return res.status(200).json({ is_new, app_user_id });
}
```

---

## Updated Files Modified (replace §Updated Files Modified in PLAN-S4-REV1)

**New files (2):**
- `backend/routes/authSession.js`
- `backend/routes/authSession.test.js`

**Modified files (3):**
- `backend/server.js` — move Firebase init block before `app.use(cors())`; add `parseAllowedOrigins` import and ALLOWED_ORIGINS construction; add router mount before cors(); remove path-based bypass wrapper (never existed in REV1 after all — this revision replaces it)
- `backend/services/sessionService.js` — export `resolveLifetime` (one-line addition to `module.exports`)
- `.env.example` — add `ALLOWED_ORIGINS=` (blank, required, no default)

**Possible new devDependency:**
- `supertest` — required for OPTIONS integration test (Group 2, test 4); add to `package.json` `devDependencies` if not already present

**Files NOT touched in S4:**
- `backend/middleware/sessionAuth.js` / `auth.js` / `ownership.js` — unchanged
- `backend/services/authIdentityService.js` — unchanged
- All existing 287-test files — must pass unchanged

---

## Updated Fixtures (replace §Updated Fixtures in PLAN-S4-REV1)

```javascript
'use strict';

const { test } = require('node:test');
const assert   = require('node:assert/strict');
const supertest = require('supertest');
const express   = require('express');

const { makeRouter, parseAllowedOrigins } = require('./authSession');

const NOW         = new Date('2026-06-21T09:00:00Z');
const RAW_TOKEN   = 'fake-raw-token-abc123';
const APP_USER_ID = 'app-user-uuid-1';
const LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

const TOKEN_CLAIMS = {
  uid:            'firebase-uid-A',
  email:          'user@example.com',
  email_verified: true,
};

const ALLOWED = new Set(['http://localhost:3005']);

function makeFirebaseAuth(overrides = {}) {
  return {
    verifyIdToken: async () => TOKEN_CLAIMS,
    ...overrides,
  };
}

function makeOpts(overrides = {}) {
  return {
    getNow:            () => NOW,
    sessionHashKey:    'test-session-key',
    auditHmacKey:      'test-audit-key',
    provisionIdentity: async () => ({ app_user_id: APP_USER_ID, is_new: true }),
    createSession:     async () => ({ rawToken: RAW_TOKEN, sessionId: 'session-id-abc' }),
    revokeSession:     async () => {},           // no-op default; override in cleanup tests
    ...overrides,
  };
}

// Unit-test req/res mock — cookie() does NOT throw by default.
// Includes Content-Type: application/json as default (tests that check CT must override).
function makeReqRes(body = { idToken: 'valid-token' }, headers = {}) {
  const req = {
    body,
    headers: {
      'content-type': 'application/json',
      'user-agent':   'TestAgent/1.0',
      ...headers,
    },
  };
  const res = {
    _status:  null,
    _body:    null,
    _cookies: [],
    status(n)                       { this._status = n; return this; },
    json(b)                         { this._body   = b; return this; },
    cookie(name, val, cookieOpts)   { this._cookies.push({ name, val, cookieOpts }); return this; },
  };
  return { req, res };
}

// Unit-test runner — exercises handler + makeAuthCors via Express dispatch.
async function run(body, optsOverrides = {}, authOverrides = {}, headerOverrides = {}) {
  const opts   = makeOpts(optsOverrides);
  const auth   = makeFirebaseAuth(authOverrides);
  const router = makeRouter({ db: null, firebaseAuth: auth, allowedOrigins: ALLOWED, opts });
  const { req, res } = makeReqRes(body, headerOverrides);
  await invokeRoute(router, 'POST', '/auth/session', req, res);
  return { req, res };
}

// Integration app — used only for OPTIONS test (Group 2, test 4).
function makeIntegrationApp(opts = {}) {
  const app = express();
  app.use(express.json());
  app.use('/api', makeRouter({
    db: null,
    firebaseAuth: makeFirebaseAuth(),
    allowedOrigins: ALLOWED,
    opts: makeOpts(opts),
  }));
  return app;
}
```

---

## Updated Test List (35 tests)

All tests from PLAN-S4-REV1.md are replaced by the groups below.

---

### Group 1 — Content-Type gate (4 tests)

| Test name | Assertion |
|---|---|
| `authSession: 415 UNSUPPORTED_MEDIA_TYPE when Content-Type absent` | `headers = {}` (override default) → 415 UNSUPPORTED_MEDIA_TYPE; verifyIdToken not called |
| `authSession: 415 UNSUPPORTED_MEDIA_TYPE when Content-Type is application/x-www-form-urlencoded` | `headers = { 'content-type': 'application/x-www-form-urlencoded' }` → 415 |
| `authSession: 415 UNSUPPORTED_MEDIA_TYPE when Content-Type is application/jsonp` | `headers = { 'content-type': 'application/jsonp' }` → 415; substring check would wrongly pass this |
| `authSession: accepts application/json; charset=utf-8` | `headers = { 'content-type': 'application/json; charset=utf-8' }` → not 415; proceeds to next check |

---

### Group 2 — Origin gate and CORS (4 tests)

Unit tests (tests 1–3): use `run()` helper.  
Integration test (test 4): uses `supertest` + `makeIntegrationApp()`.

| Test name | Assertion / approach |
|---|---|
| `authSession: 403 ORIGIN_REJECTED when Origin not in allowedOrigins` | `headers = { origin: 'https://evil.example' }` → 403 ORIGIN_REJECTED; verifyIdToken not called |
| `authSession: request allowed when Origin header is absent` | No `origin` header → not rejected; response is not 403 |
| `authSession: request allowed when Origin is in allowedOrigins` | `headers = { origin: 'http://localhost:3005' }` → not rejected |
| `authSession: OPTIONS from untrusted origin returns 403 ORIGIN_REJECTED` | `supertest(makeIntegrationApp()).options('/api/auth/session').set('Origin','https://evil.example').set('Access-Control-Request-Method','POST')` → status 403; body.error === 'ORIGIN_REJECTED' |

---

### Group 3 — ALLOWED_ORIGINS startup validation (3 tests)

Tests call `parseAllowedOrigins` directly.

| Test name | Assertion |
|---|---|
| `authSession: parseAllowedOrigins throws when env var is not set` | `assert.throws(() => parseAllowedOrigins(undefined), /ALLOWED_ORIGINS/)` |
| `authSession: parseAllowedOrigins throws when origin has a path component` | `assert.throws(() => parseAllowedOrigins('https://tuviai.net/path'), /canonical/)` |
| `authSession: parseAllowedOrigins throws when entry is not a valid URL` | `assert.throws(() => parseAllowedOrigins('not-a-url'), /valid URL/)` |

---

### Group 4 — Happy path (3 tests)

| Test name | Assertion |
|---|---|
| `authSession: 200 response and Set-Cookie on valid new-user login` | All stubs succeed → 200; `res._body.is_new === true`; `res._body.app_user_id === APP_USER_ID`; `res._cookies.length === 1` |
| `authSession: is_new:false for returning user` | `provisionIdentity` stub returns `is_new: false` → `res._body.is_new === false` |
| `authSession: app_user_id in response body comes from provisionIdentity` | Stub returns custom UUID → `res._body.app_user_id` equals that UUID |

---

### Group 5 — Input validation (3 tests)

| Test name | Assertion |
|---|---|
| `authSession: 400 MISSING_ID_TOKEN when idToken absent from body` | `body = {}` → 400 MISSING_ID_TOKEN; verifyIdToken not called |
| `authSession: 400 MISSING_ID_TOKEN when idToken is empty string` | `body = { idToken: '' }` → 400 MISSING_ID_TOKEN |
| `authSession: 400 MISSING_ID_TOKEN when idToken is not a string` | `body = { idToken: 99999 }` → 400 MISSING_ID_TOKEN |

---

### Group 6 — Internal errors: clock and lifetime (2 tests)

| Test name | Assertion |
|---|---|
| `authSession: 500 INTERNAL_ERROR when getNow throws` | `opts.getNow = () => { throw new Error('clock'); }` → 500 INTERNAL_ERROR; verifyIdToken not called |
| `authSession: 500 INTERNAL_ERROR when sessionLifetimeMs is invalid` | `opts.sessionLifetimeMs = -1` → `resolveLifetime` throws → 500 INTERNAL_ERROR; verifyIdToken not called |

---

### Group 7 — Firebase verification (3 tests)

| Test name | Assertion |
|---|---|
| `authSession: 401 INVALID_ID_TOKEN when verifyIdToken throws; no Set-Cookie` | Stub throws any error → 401 INVALID_ID_TOKEN; `res._cookies.length === 0` |
| `authSession: 401 INVALID_ID_TOKEN on revoked token` | Stub throws `Object.assign(new Error(), { code: 'auth/id-token-revoked' })` → 401 INVALID_ID_TOKEN |
| `authSession: verifyIdToken called with checkRevoked=true` | Capture second argument passed to stub; assert it is `true` |

---

### Group 8 — Service errors (2 tests)

| Test name | Assertion |
|---|---|
| `authSession: 500 PROVISIONING_ERROR when provisionIdentity throws; no Set-Cookie` | Stub throws → 500 PROVISIONING_ERROR; `res._cookies.length === 0` |
| `authSession: 500 SESSION_CREATE_ERROR when createSession throws; no Set-Cookie` | Stub throws → 500 SESSION_CREATE_ERROR; `res._cookies.length === 0` |

---

### Group 9 — Set-Cookie attributes and lifetime alignment (3 tests)

| Test name | Assertion |
|---|---|
| `authSession: Set-Cookie name is __session and value equals rawToken` | `res._cookies[0].name === '__session'`; `res._cookies[0].val === RAW_TOKEN` |
| `authSession: Set-Cookie has HttpOnly Secure SameSite=Strict Path=/` | `cookieOpts.httpOnly === true`; `cookieOpts.secure === true`; `cookieOpts.sameSite === 'strict'`; `cookieOpts.path === '/'` |
| `authSession: cookie maxAge equals sessionLifetimeMs resolved from opts` | Inject `opts.sessionLifetimeMs = 7 * 24 * 60 * 60 * 1000`; capture `maxAge` from cookie and the `sessionLifetimeMs` value received by `createSession` stub; assert both equal 7 days in ms |

---

### Group 10 — Data flow (3 tests)

| Test name | Assertion |
|---|---|
| `authSession: firebase_uid from tokenClaims passed to createSession claims` | Capture `claims.firebase_uid` inside stub; assert equals `TOKEN_CLAIMS.uid` |
| `authSession: ip:null passed to createSession regardless of req.ip presence` | Set a custom ip on req; capture `claims.ip`; assert `claims.ip === null` |
| `authSession: same now value passed to both provisionIdentity and createSession` | Capture `now` from both stubs; assert `deepEqual(nowA, nowB)`; both equal `NOW` |

---

### Group 11 — Cookie failure and cleanup (3 tests)

Override `res.cookie` to throw in the mock for all three tests.

| Test name | Assertion |
|---|---|
| `authSession: 500 COOKIE_SET_FAILED if res.cookie throws after createSession succeeds` | `res.cookie` throws; assert createSession was called; assert 500 COOKIE_SET_FAILED |
| `authSession: revokeSession called with rawToken when cookie fails` | `res.cookie` throws; stub captures args; `await new Promise(r => setImmediate(r))` to drain microtasks; assert `revokeSession` was called with `rawToken` and `reason: 'security'`; assert 500 COOKIE_SET_FAILED |
| `authSession: revokeSession failure does not change COOKIE_SET_FAILED` | `res.cookie` throws; `revokeSession` stub rejects; `await new Promise(r => setImmediate(r))`; assert response is still 500 COOKIE_SET_FAILED (not replaced by revoke error) |

**Note on `setImmediate`:** `_revokeSession` is called inside a detached `Promise.resolve().then(...)`, making it a queued microtask. After `run()` resolves, the cleanup microtask has been scheduled but may not have run. `await new Promise(r => setImmediate(r))` yields control through the microtask and macrotask queues, ensuring the cleanup callback has executed before the assertion.

**rawToken in tests:** The stubs may capture `rawToken` to verify it was passed correctly, but must not log or print it (even in test assertion failure messages). Use `assert.ok(capturedRawToken === RAW_TOKEN)` not `assert.equal(capturedRawToken, RAW_TOKEN)` if the framework prints the raw value on failure — or suppress the value explicitly.

---

### Group 12 — Idempotency (2 tests)

| Test name | Assertion |
|---|---|
| `authSession: repeated login with same UID returns same app_user_id and is_new:false` | `provisionIdentity` stub returns `{ app_user_id: APP_USER_ID, is_new: false }`; assert `res._body.app_user_id === APP_USER_ID`; `res._body.is_new === false` |
| `authSession: createSession called exactly once per request` | Two independent `run()` calls; each increments a counter in the stub exactly once per call |

---

### Updated total: 35 tests (287 regression + 35 S4)

```powershell
node --test backend/routes/authSession.test.js
# → 35 tests, 35 pass, 0 fail
```

**Grand total after S4:** 287 + 35 = **322 tests**

---

*Awaiting approval to write code.*

# PLAN-S4-REV3 — Revision Addressing 6 Corrections
**Based on:** PLAN-S4-REV2.md (2026-06-21)  
**Status:** AWAITING APPROVAL — Do not write code until approved  
**Scope:** Revised passages only. All PLAN-S4-REV2.md content not mentioned here carries forward unchanged.

---

## Corrected §1 — Two-Layer Architecture: Gate Before cors(), Router After db

**Problem in PLAN-S4-REV2 §1:** The solution moved Firebase initialization (`admin.initializeApp`,
`const db`) before `app.use(cors())` so that the full router could be mounted there. Firebase
initialization must stay in its current position (lines 53-61, after line 32).

**Correct approach: split into two components with different registration points.**

`makeAuthSessionGate(allowedOrigins)` — a plain Express middleware factory that needs no `db`.
It handles origin enforcement and OPTIONS preflight responses. Registered on `app` before
`app.use(cors())`.

`makeRouter({ db, firebaseAuth, opts })` — the route handler. Needs `db`. Registered in its
natural position after `const db = admin.firestore()` at line 61, alongside the other routers.
The router contains NO cors or origin logic — that is entirely the gate's responsibility.

The global `app.use(cors())` is replaced with a request-state-aware wrapper that skips cors
for requests the gate has already processed. This prevents duplicate or conflicting headers
on POST responses.

### Exact server.js changes (replace §server.js Modification in PLAN-S4-REV2)

```javascript
// ── Position: immediately before the existing app.use(cors()) call (line 32 area) ──

const {
  makeRouter:          makeAuthSessionRouter,
  makeAuthSessionGate,
  parseAllowedOrigins,
} = require('./routes/authSession');

const ALLOWED_ORIGINS = parseAllowedOrigins(process.env.ALLOWED_ORIGINS); // crashes on invalid; see §3

// Narrow gate: handles OPTIONS preflight and origin rejection for this path only.
// No db dependency. Must be registered before the cors() wrapper below.
app.use('/api/auth/session', makeAuthSessionGate(ALLOWED_ORIGINS));

// Modified cors() wrapper: skip if the gate already handled CORS for this request.
// req._authSessionCorsHandled is set by the gate on non-OPTIONS requests it approves.
// For OPTIONS the gate responds directly; req._authSessionCorsHandled is never set.
app.use((req, res, next) => {
  if (req._authSessionCorsHandled) return next();
  return cors()(req, res, next);
});

// ── Firebase initialization stays in its current position (lines 53-61) ──
// ── bodyParser.json stays at line 79 ──

// ── Position: alongside other makeRouter calls (lines 528-530 area) ──
app.use('/api', makeAuthSessionRouter({ db, firebaseAuth: admin.auth() }));
// (no allowedOrigins — origin enforcement is the gate's sole responsibility)
```

### How POST and OPTIONS pass through both layers

**POST request — request flow:**

| Origin | Gate | `req._authSessionCorsHandled` | cors() wrapper | Router handler |
|---|---|---|---|---|
| Absent | Sets flag, `next()` | `true` | Skips | Runs |
| Allowed | Sets `ACAO` header + `Vary`, flag, `next()` | `true` | Skips | Runs |
| Rejected | `403 ORIGIN_REJECTED`, no `next()` | not set | Never fires | Never fires |

No request reaches cors() with `_authSessionCorsHandled = true`; no wildcard header overrides
the gate's specific-origin header. No response is sent twice.

**OPTIONS request — request flow:**

| Origin | ACRM present | Gate decision | cors() wrapper | Router |
|---|---|---|---|---|
| Rejected | any | `403 ORIGIN_REJECTED`, no `next()` | Never fires | Never fires |
| Absent | absent | `next()`, no flag | Fires (cors() sends 204) | Never fires |
| Absent | present | `next()`, no flag | Fires (cors() sends 204) | Never fires |
| Allowed | absent | `next()`, no flag | Fires (cors() sends 204) | Never fires |
| Allowed | present, valid | `204` with CORS headers, no `next()` | Never fires | Never fires |
| Allowed | present, invalid method | `405 METHOD_NOT_ALLOWED`, no `next()` | Never fires | Never fires |
| Allowed | present, invalid headers | `403 HEADER_NOT_ALLOWED`, no `next()` | Never fires | Never fires |

OPTIONS requests are never flagged: the gate either responds directly (returns) or calls
`next()` without setting `_authSessionCorsHandled`. The global cors() therefore always
fires for OPTIONS that the gate did not terminate.

**No duplicate responses:** The gate either terminates the request (OPTIONS valid preflight,
OPTIONS/POST from rejected origin) or calls `next()`. It never sends a response AND calls
`next()`. The cors() wrapper either skips (flag set) or fires — it is never reached after
a gate response.

---

## Corrected §2 — OPTIONS Preflight: Only When Origin + ACRM Both Present; Validate Method and Headers

**Problem in PLAN-S4-REV2 §2:** The gate's OPTIONS handling did not condition on the presence
of `Access-Control-Request-Method`. A bare `OPTIONS /api/auth/session` (e.g., from a health
check or proxy) would have been incorrectly intercepted as a preflight.

**Rule:** The gate treats an OPTIONS request as a CORS preflight only if **both** `origin`
and `access-control-request-method` headers are present. If either is absent, the gate
calls `next()` without responding — global cors() handles it.

### `makeAuthSessionGate(allowedOrigins)` — full specification

```
makeAuthSessionGate(allowedOrigins: Set<string>) → Express middleware

Behaviour:

  origin = req.headers['origin']       // undefined if absent

  // Step A — Origin gate: applies to ALL methods and ALL OPTIONS variants
  if origin is defined AND NOT in allowedOrigins:
    return res.status(403).json({ error: 'ORIGIN_REJECTED' })

  // Step B — OPTIONS: only handle as preflight when BOTH origin AND ACRM are present
  if req.method === 'OPTIONS':
    acrm = req.headers['access-control-request-method']

    if origin is defined AND acrm is defined:
      // Validate requested method
      if acrm.trim().toUpperCase() !== 'POST':
        return res.status(405).json({ error: 'METHOD_NOT_ALLOWED' })

      // Validate requested headers (Access-Control-Request-Headers)
      // ALLOWED_REQUEST_HEADERS = new Set(['content-type'])
      acrh = req.headers['access-control-request-headers'] ?? ''
      for each header in acrh.split(',').map(h => h.trim().toLowerCase()).filter(Boolean):
        if NOT in ALLOWED_REQUEST_HEADERS:
          return res.status(403).json({ error: 'HEADER_NOT_ALLOWED' })

      // Valid preflight — set CORS headers and respond
      if origin is defined:
        res.setHeader('Access-Control-Allow-Origin',   origin)
        res.setHeader('Vary',                          'Origin')
        res.setHeader('Access-Control-Allow-Methods',  'POST')
        res.setHeader('Access-Control-Allow-Headers',  'Content-Type')
        res.setHeader('Access-Control-Max-Age',        '86400')
      return res.status(204).end()    // gate terminates — no next()

    // OPTIONS without origin or without ACRM: not a CORS preflight
    return next()                     // no flag — cors() handles it

  // Step C — Non-OPTIONS: set specific-origin CORS header and mark as handled
  if origin is defined:
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Vary', 'Origin')
  req._authSessionCorsHandled = true
  next()
```

**`ALLOWED_REQUEST_HEADERS`:** `new Set(['content-type'])`. Only `content-type` is needed for
this route's JSON body. Additional headers (e.g., `authorization`) are not needed and must
not be added without a reviewed justification.

**Method validation:** `ACRM.trim().toUpperCase() !== 'POST'` — the trim handles
implementations that send `POST ` with trailing whitespace. Case-normalised comparison.

**Header validation:** the `acrh` value is comma-separated. Empty strings after splitting
are filtered before checking against the allowlist.

---

## Corrected §3 — parseAllowedOrigins: Environment Policy, Credentials, Duplicates, Ports

**Problem in PLAN-S4-REV2 §4:** `parseAllowedOrigins` validated URL structure but did not
enforce: (a) protocol requirements per environment, (b) credentials in URL, (c) duplicate
entries, (d) port 0 or disallowed port patterns.

### Updated `parseAllowedOrigins(rawEnvVar, options)` — full specification

```javascript
// Exported from authSession.js.
// options.nodeEnv defaults to process.env.NODE_ENV; inject for testing.
parseAllowedOrigins(rawEnvVar, { nodeEnv = process.env.NODE_ENV } = {})
```

**Validation sequence (each entry in the comma-separated list):**

```
for each entry:

  1. URL parse
     let parsed = new URL(entry)   // throws → 'not a valid URL'

  2. Canonical form: entry must equal its own .origin property
     if entry !== parsed.origin:
       throw: 'not canonical — expected "<parsed.origin>"'
     // Rejects: trailing slash, path, query, hash
     // new URL('https://example.com').origin   === 'https://example.com'  ✓
     // new URL('https://example.com/').origin  === 'https://example.com'  ✗ (entry has /)
     // new URL('https://example.com/p').origin === 'https://example.com'  ✗ (has path)

  3. Null-origin guard
     if parsed.origin === 'null':
       throw: 'resolves to null origin'

  4. Credentials
     if parsed.username !== '' OR parsed.password !== '':
       throw: 'contains credentials (user:password in URL)'

  5. Duplicate detection
     if entry is already in seen set:
       throw: 'duplicate entry'
     add entry to seen

  6. Port 0 (reserved, not a valid listening port)
     if parsed.port === '0':
       throw: 'port 0 is not a valid listening port'

  7. Protocol and loopback policy
     LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]']
     isLoopback = parsed.hostname is in LOOPBACK_HOSTS

     if parsed.protocol === 'https:':
       // HTTPS accepted in any environment for any host
       pass

     else if parsed.protocol === 'http:':
       if NOT isLoopback:
         throw: 'HTTP is only permitted for loopback origins (localhost, 127.0.0.1, [::1])'
       if nodeEnv === 'production':
         throw: 'production requires HTTPS for all origins, including loopback'
       // Non-production loopback HTTP: accepted (dev servers on :3005, :8080, etc.)

     else:
       throw: 'unsupported protocol "<parsed.protocol>"'

add entry to result Set
```

**No fallback of any kind.** Missing, empty, or invalid `ALLOWED_ORIGINS` crashes the
process at startup with a descriptive error message. There is no default.

**`nodeEnv` injection:** the second parameter allows tests to set `nodeEnv: 'production'` or
`nodeEnv: 'development'` without modifying `process.env.NODE_ENV`.

**Loopback scope:** Only the three hostname strings above are recognized as loopback. `127.x.x.x`
addresses other than `127.0.0.1` and IPv6 representations other than `[::1]` are treated as
non-loopback. This is intentionally conservative.

### Updated `.env.example` entry (replace REV2 entry)

```
# Required. Comma-separated canonical origins (scheme + host + optional port, no path).
# Development: ALLOWED_ORIGINS=http://localhost:3005
# Staging:     ALLOWED_ORIGINS=https://staging.tuviai.net
# Production:  ALLOWED_ORIGINS=https://tuviai.net
# (Production: HTTPS required; HTTP not accepted even for loopback.)
ALLOWED_ORIGINS=
```

---

## Corrected §4 — Cookie Failure: Await Best-Effort Revoke With Bounded Timeout

**Problem in PLAN-S4-REV2 §5:** The cleanup used `Promise.resolve().then(...).catch(() => {})`
— fire-and-forget. The response was sent before the cleanup could run or fail. This made the
cleanup result unobservable in tests (required `setImmediate` to drain the microtask queue)
and provided no control over how long the revoke could block request resources in flight.

**Fix: `await Promise.race([revokeWithSyncThrowGuard, timeoutPromise])` with a bounded
timeout; both resolution and rejection paths are absorbed; `COOKIE_SET_FAILED` is invariant.**

### Injectable timeout

Add to the `opts` table (alongside `revokeSession`):

```
revokeTimeoutMs — default: 2000  (ms to wait for revoke before giving up)
                  inject a short value (e.g., 10) in tests
```

### Updated Step 6 (replace Step 6 in PLAN-S4-REV2 §Updated Full Algorithm)

```javascript
// ── Step 6: Set session cookie ─────────────────────────────────────────────────
try {
  res.cookie('__session', rawToken, {
    httpOnly: true,
    secure:   true,
    sameSite: 'strict',
    path:     '/',
    maxAge:   sessionLifetimeMs,
  });
} catch (_) {
  // Session committed to Firestore; cookie not issued.
  // Best-effort revoke with bounded timeout.
  // INVARIANT: rawToken MUST NOT appear in any log, console.*, or error message.
  const timeoutMs = opts.revokeTimeoutMs ?? 2000;
  try {
    await Promise.race([
      Promise.resolve()
        .then(() => _revokeSession(db, rawToken, { reason: 'security', now, ...opts })),
      new Promise(resolve => setTimeout(resolve, timeoutMs)),
    ]);
  } catch (_) {
    // Revoke rejected or threw synchronously (converted to rejection by .then()).
    // Timeout is a normal resolve — never reaches this catch.
    // Either way: absorbed. Response is still COOKIE_SET_FAILED.
  }
  return res.status(500).json({ error: 'COOKIE_SET_FAILED' });
}

return res.status(200).json({ is_new, app_user_id });
```

**Why `Promise.resolve().then(() => _revokeSession(...))` not `_revokeSession(...).catch(...)`:**
`_revokeSession` validates inputs synchronously before returning a Promise. A synchronous
throw (e.g., `MISSING_SESSION_HASH_KEY`) would propagate before the `.catch()` could run.
Wrapping in `.then()` converts any synchronous throw into a rejected Promise — the same
pattern used for `touchSession` in S3 and for the REV2 fire-and-forget revoke.

**Why `await` not fire-and-forget:**
1. Deterministic in tests — no `setImmediate` needed; cleanup has run by the time `run()` resolves.
2. Bounded latency — the 2 s timeout prevents the response from hanging indefinitely.
3. Observable — test stubs can capture arguments without a separate microtask drain.

**Timeout race semantics:**
- `revokeSession` resolves/rejects before timeout: race settles with revoke outcome; timeout
  `setTimeout` is still pending but unreferenced (GC-eligible after response is sent).
- Timeout fires first: race resolves with `undefined`; `revokeSession` continues running but
  its outcome is no longer observed. This is acceptable: the session is orphaned and will
  expire naturally.

---

## Updated Full Algorithm (replace §Updated Full Algorithm in PLAN-S4-REV2)

Origin enforcement is in `makeAuthSessionGate`. The router handler contains no origin check.
`makeRouter` signature removes `allowedOrigins` (compare to REV2).

```
// Router setup (makeRouter — no makeAuthCors, no allowedOrigins):
router.post('/auth/session', handler);

// Handler:
async (req, res) => {

  // ── Step 0: Content-Type gate ─────────────────────────────────────────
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

  // ── Step 6: Set session cookie — see Corrected §4 for full text ────────
  try {
    res.cookie('__session', rawToken, {
      httpOnly: true,
      secure:   true,
      sameSite: 'strict',
      path:     '/',
      maxAge:   sessionLifetimeMs,
    });
  } catch (_) {
    const timeoutMs = opts.revokeTimeoutMs ?? 2000;
    try {
      await Promise.race([
        Promise.resolve().then(() => _revokeSession(db, rawToken, { reason: 'security', now, ...opts })),
        new Promise(resolve => setTimeout(resolve, timeoutMs)),
      ]);
    } catch (_) { /* absorbed */ }
    return res.status(500).json({ error: 'COOKIE_SET_FAILED' });
  }

  return res.status(200).json({ is_new, app_user_id });
}
```

---

## Updated Exports from `authSession.js` (replace §Updated Files Modified in PLAN-S4-REV2)

```javascript
module.exports = { makeRouter, makeAuthSessionGate, parseAllowedOrigins };
```

`makeRouter` no longer accepts or uses `allowedOrigins`. `makeAuthSessionGate` and
`parseAllowedOrigins` are new exports required by `server.js` and the test file.

---

## Updated Files Modified (replace §Updated Files Modified in PLAN-S4-REV2)

**New files (2):**
- `backend/routes/authSession.js`
- `backend/routes/authSession.test.js`

**Modified files (3):**
- `backend/server.js` — add gate + ALLOWED_ORIGINS before cors(); replace `app.use(cors())` with request-state-aware wrapper; add router mount alongside existing routers; Firebase init block stays in place
- `backend/services/sessionService.js` — export `resolveLifetime` (one-line addition)
- `.env.example` — add `ALLOWED_ORIGINS=` (blank, required, no default)

**Possible new devDependency:**
- `supertest` — for CORS preflight integration tests (Group 3); add to `devDependencies` if absent

**Files NOT touched in S4:**
- `backend/middleware/sessionAuth.js` / `auth.js` / `ownership.js` — unchanged
- `backend/services/authIdentityService.js` — unchanged
- All existing 287-test files — must pass unchanged

---

## Updated Fixtures (replace §Updated Fixtures in PLAN-S4-REV2)

```javascript
'use strict';

const { test }  = require('node:test');
const assert    = require('node:assert/strict');
const supertest = require('supertest');
const express   = require('express');
const cors      = require('cors');

const { makeRouter, makeAuthSessionGate, parseAllowedOrigins } = require('./authSession');

const NOW         = new Date('2026-06-21T09:00:00Z');
const RAW_TOKEN   = 'fake-raw-token-abc123';
const APP_USER_ID = 'app-user-uuid-1';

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
    revokeTimeoutMs:   2000,
    ...overrides,
  };
}

// Unit-test mock — includes default Content-Type header.
function makeReqRes(body = { idToken: 'valid-token' }, headers = {}) {
  const req = {
    body,
    headers: { 'content-type': 'application/json', 'user-agent': 'TestAgent/1.0', ...headers },
  };
  const res = {
    _status: null, _body: null, _cookies: [], _headers: {},
    status(n)                     { this._status = n; return this; },
    json(b)                       { this._body   = b; return this; },
    cookie(name, val, cookieOpts) { this._cookies.push({ name, val, cookieOpts }); return this; },
    setHeader(k, v)               { this._headers[k] = v; },
    getHeader(k)                  { return this._headers[k]; },
  };
  return { req, res };
}

// Unit-test runner — router only (no gate, no cors wrapper).
// Origin headers are irrelevant in unit tests because origin enforcement
// is the gate's responsibility, not the handler's.
async function run(body, optsOverrides = {}, authOverrides = {}, headerOverrides = {}) {
  const opts   = makeOpts(optsOverrides);
  const auth   = makeFirebaseAuth(authOverrides);
  const router = makeRouter({ db: null, firebaseAuth: auth, opts });
  const { req, res } = makeReqRes(body, headerOverrides);
  await invokeRoute(router, 'POST', '/auth/session', req, res);
  return { req, res };
}

// Integration app — gate + cors wrapper + router, mirroring server.js structure.
// Used for CORS preflight tests and middleware-order verification.
function makeFullIntegrationApp(optsOverrides = {}) {
  const app = express();
  app.use('/api/auth/session', makeAuthSessionGate(ALLOWED));
  app.use((req, res, next) => {
    if (req._authSessionCorsHandled) return next();
    return cors()(req, res, next);
  });
  app.use(express.json());
  app.use('/api', makeRouter({
    db: null, firebaseAuth: makeFirebaseAuth(), opts: makeOpts(optsOverrides),
  }));
  return app;
}
```

---

## Updated Test List (47 tests)

---

### Group 1 — Content-Type gate (4 tests) — unchanged from REV2

| Test name | Assertion |
|---|---|
| `authSession: 415 UNSUPPORTED_MEDIA_TYPE when Content-Type absent` | Override default `content-type` header → 415; verifyIdToken not called |
| `authSession: 415 UNSUPPORTED_MEDIA_TYPE when Content-Type is application/x-www-form-urlencoded` | Same → 415 |
| `authSession: 415 UNSUPPORTED_MEDIA_TYPE when Content-Type is application/jsonp` | Lookalike → 415; substring check would wrongly pass this |
| `authSession: accepts application/json; charset=utf-8` | With charset parameter → not 415 |

---

### Group 2 — Origin enforcement gate (3 unit tests)

These test the gate directly via `makeFullIntegrationApp` using supertest POST.

| Test name | Assertion |
|---|---|
| `authSession: 403 ORIGIN_REJECTED when POST from origin not in allowedOrigins` | `Origin: https://evil.example` → 403 ORIGIN_REJECTED; no Set-Cookie |
| `authSession: POST allowed and processed when Origin header absent` | No origin header → not rejected; response is 200 |
| `authSession: POST response has specific-origin ACAO header, not wildcard, for trusted origin` | `Origin: http://localhost:3005` → 200; `Access-Control-Allow-Origin: http://localhost:3005` (not `*`) in response |

---

### Group 3 — CORS preflight integration tests (5 tests via supertest)

All use `supertest(makeFullIntegrationApp())`.

| Test name | Assertion |
|---|---|
| `authSession: OPTIONS from untrusted origin returns 403 ORIGIN_REJECTED` | `Origin: https://evil.example` + `ACRM: POST` → status 403, body.error `ORIGIN_REJECTED` |
| `authSession: OPTIONS from trusted origin with ACRM=POST returns 204 with CORS headers` | `Origin: http://localhost:3005` + `ACRM: POST` → 204; `Access-Control-Allow-Methods: POST`; `Access-Control-Allow-Headers: Content-Type`; `Access-Control-Allow-Origin: http://localhost:3005` |
| `authSession: OPTIONS with ACRM=GET returns 405 METHOD_NOT_ALLOWED` | `Origin: http://localhost:3005` + `ACRM: GET` → 405, body.error `METHOD_NOT_ALLOWED` |
| `authSession: OPTIONS with disallowed request header returns 403 HEADER_NOT_ALLOWED` | `Origin: http://localhost:3005` + `ACRM: POST` + `ACRH: authorization` → 403, body.error `HEADER_NOT_ALLOWED` |
| `authSession: OPTIONS without ACRM passes through to global cors() (not treated as preflight)` | `Origin: http://localhost:3005`, no `ACRM` → gate does not respond; global cors() responds 204; body does not contain gate error |

---

### Group 4 — parseAllowedOrigins startup validation (9 tests)

Direct calls to `parseAllowedOrigins`. No HTTP requests.

| Test name | Assertion |
|---|---|
| `parseAllowedOrigins: throws when env var is not set` | `parseAllowedOrigins(undefined)` → throws containing `'ALLOWED_ORIGINS'` |
| `parseAllowedOrigins: throws when env var is empty string` | `parseAllowedOrigins('')` → throws |
| `parseAllowedOrigins: throws when entry has path component` | `'https://tuviai.net/path'` → throws containing `'canonical'` |
| `parseAllowedOrigins: throws when entry is not a valid URL` | `'not-a-url'` → throws containing `'valid URL'` |
| `parseAllowedOrigins: throws when entry contains credentials` | `'https://user:pass@tuviai.net'` → throws containing `'credentials'` |
| `parseAllowedOrigins: throws when duplicate entries present` | `'https://tuviai.net,https://tuviai.net'` → throws containing `'duplicate'` |
| `parseAllowedOrigins: throws when HTTP used for non-loopback host` | `'http://tuviai.net'` → throws (non-loopback HTTP not allowed) |
| `parseAllowedOrigins: throws when HTTP loopback used in production environment` | `'http://localhost:3005'` with `{ nodeEnv: 'production' }` → throws containing `'production requires HTTPS'` |
| `parseAllowedOrigins: accepts HTTP loopback in development environment` | `'http://localhost:3005'` with `{ nodeEnv: 'development' }` → returns `Set(['http://localhost:3005'])`; no throw |

---

### Group 5 — Happy path (3 tests) — unchanged from REV2

| Test name | Assertion |
|---|---|
| `authSession: 200 response and Set-Cookie on valid new-user login` | All stubs succeed → 200; `is_new: true`; `app_user_id` present; one cookie |
| `authSession: is_new:false for returning user` | `provisionIdentity` returns `is_new: false` → body `is_new === false` |
| `authSession: app_user_id in response body comes from provisionIdentity` | Stub returns custom UUID → body.app_user_id equals that UUID |

---

### Group 6 — Input validation (3 tests) — unchanged from REV2

| Test name | Assertion |
|---|---|
| `authSession: 400 MISSING_ID_TOKEN when idToken absent from body` | `body = {}` → 400 MISSING_ID_TOKEN; verifyIdToken not called |
| `authSession: 400 MISSING_ID_TOKEN when idToken is empty string` | `body = { idToken: '' }` → 400 MISSING_ID_TOKEN |
| `authSession: 400 MISSING_ID_TOKEN when idToken is not a string` | `body = { idToken: 99999 }` → 400 MISSING_ID_TOKEN |

---

### Group 7 — Internal errors: clock and lifetime (2 tests) — unchanged from REV2

| Test name | Assertion |
|---|---|
| `authSession: 500 INTERNAL_ERROR when getNow throws` | `opts.getNow = () => { throw new Error(); }` → 500 INTERNAL_ERROR; verifyIdToken not called |
| `authSession: 500 INTERNAL_ERROR when sessionLifetimeMs is invalid` | `opts.sessionLifetimeMs = -1` → 500 INTERNAL_ERROR; verifyIdToken not called |

---

### Group 8 — Firebase verification (3 tests) — unchanged from REV2

| Test name | Assertion |
|---|---|
| `authSession: 401 INVALID_ID_TOKEN when verifyIdToken throws; no Set-Cookie` | Stub throws → 401 INVALID_ID_TOKEN; `res._cookies.length === 0` |
| `authSession: 401 INVALID_ID_TOKEN on revoked token` | Stub throws `{ code: 'auth/id-token-revoked' }` → 401 INVALID_ID_TOKEN |
| `authSession: verifyIdToken called with checkRevoked=true` | Capture second argument; assert it is `true` |

---

### Group 9 — Service errors (2 tests) — unchanged from REV2

| Test name | Assertion |
|---|---|
| `authSession: 500 PROVISIONING_ERROR when provisionIdentity throws; no Set-Cookie` | Stub throws → 500 PROVISIONING_ERROR; `res._cookies.length === 0` |
| `authSession: 500 SESSION_CREATE_ERROR when createSession throws; no Set-Cookie` | Stub throws → 500 SESSION_CREATE_ERROR; `res._cookies.length === 0` |

---

### Group 10 — Set-Cookie attributes and lifetime alignment (3 tests) — unchanged from REV2

| Test name | Assertion |
|---|---|
| `authSession: Set-Cookie name is __session and value equals rawToken` | `res._cookies[0].name === '__session'`; `.val === RAW_TOKEN` |
| `authSession: Set-Cookie has HttpOnly Secure SameSite=Strict Path=/` | `cookieOpts.httpOnly === true`; `secure === true`; `sameSite === 'strict'`; `path === '/'` |
| `authSession: cookie maxAge equals sessionLifetimeMs resolved from opts` | Inject `opts.sessionLifetimeMs = 7 * 24 * 60 * 60 * 1000`; assert cookie `maxAge` and `createSession` opts both equal 7 days in ms |

---

### Group 11 — Data flow (3 tests) — unchanged from REV2

| Test name | Assertion |
|---|---|
| `authSession: firebase_uid from tokenClaims passed to createSession claims` | Capture `claims.firebase_uid`; assert equals `TOKEN_CLAIMS.uid` |
| `authSession: ip:null passed to createSession regardless of req header presence` | Capture `claims.ip`; assert `=== null` |
| `authSession: same now value passed to both provisionIdentity and createSession` | Capture from both stubs; assert `deepEqual`; both equal `NOW` |

---

### Group 12 — Cookie failure and cleanup (5 tests)

Override `res.cookie` to throw synchronously in all tests of this group.

| Test name | Assertion |
|---|---|
| `authSession: 500 COOKIE_SET_FAILED if res.cookie throws after createSession succeeds` | `res.cookie` throws; assert createSession was called; assert 500 COOKIE_SET_FAILED |
| `authSession: revokeSession called with rawToken and reason:security when cookie fails` | Capture args from `revokeSession` stub; assert `rawToken === RAW_TOKEN`; `opts.reason === 'security'`; response is still 500 COOKIE_SET_FAILED |
| `authSession: revokeSession async rejection absorbed; response still COOKIE_SET_FAILED` | `opts.revokeSession = () => Promise.reject(new Error('db'))` → response is 500 COOKIE_SET_FAILED (rejection not propagated) |
| `authSession: revokeSession timeout fires when cleanup never resolves; still COOKIE_SET_FAILED` | `opts.revokeSession = () => new Promise(() => {})`; `opts.revokeTimeoutMs = 10` → response is 500 COOKIE_SET_FAILED; test completes within ~50 ms |
| `authSession: revokeSession called before response is sent (cleanup is awaited)` | Stub captures invocation order: verify revokeSession was called before status 500 was set; no `setImmediate` needed |

**Note on setImmediate:** Because Step 6 now `await`s the race, the cleanup stub has run
(or the timeout has fired) before `run()` resolves. All Group 12 assertions are safe
without `setImmediate`. The timeout test uses `opts.revokeTimeoutMs = 10` to keep the test
fast; the never-resolving stub combined with a 10 ms timeout means `run()` completes in
approximately 10 ms.

---

### Group 13 — Idempotency (2 tests) — unchanged from REV2

| Test name | Assertion |
|---|---|
| `authSession: repeated login with same UID returns same app_user_id and is_new:false` | `provisionIdentity` stub returns `is_new: false`; response body matches |
| `authSession: createSession called exactly once per request` | Two independent `run()` calls; each increments a counter in the stub exactly once |

---

### Updated total: 47 tests (287 regression + 47 S4)

```powershell
node --test backend/routes/authSession.test.js
# → 47 tests, 47 pass, 0 fail
```

**Grand total after S4:** 287 + 47 = **334 tests**

---

*Awaiting approval to write code.*

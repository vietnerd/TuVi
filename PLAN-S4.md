# PLAN-S4 — `POST /api/auth/session`
**Status:** AWAITING APPROVAL — Do not write code until approved  
**Date:** 2026-06-21  
**Scope:** S4 only. S5 (session rotation), S6 (email-link), and beyond are explicitly out of scope.  
**Dependencies:** S1 (`authIdentityService.provisionIdentity`), S2 (`sessionService.createSession`), S3 (`sessionAuth` middleware)

---

## What S4 Does

Accepts a Firebase ID token from the client, verifies it with Firebase Admin SDK, provisions or
fetches the app-level identity (S1), creates a backend session (S2), and sets the `__session`
session cookie. On success the client holds a `__session` cookie that S3's middleware validates
on every subsequent authenticated request.

This is the only route that creates session cookies. It does not read or validate existing
cookies — that is S3's responsibility.

---

## S4 Scope

**New files (2):**
- `backend/routes/authSession.js`
- `backend/routes/authSession.test.js`

**Modified files (1):**
- `backend/server.js` — add `makeAuthSessionRouter` import and `app.use('/api', ...)` mount line

**Files NOT touched in S4:**
- `backend/middleware/sessionAuth.js` / `auth.js` / `ownership.js` — unchanged
- `backend/services/sessionService.js` — unchanged
- `backend/services/authIdentityService.js` — unchanged
- All existing 287-test files — must pass unchanged

---

## Route Specification

### Endpoint

```
POST /api/auth/session
Content-Type: application/json

Body: { idToken: string }   // Firebase ID token from client SDK

200 { is_new: boolean, app_user_id: string }   + Set-Cookie: __session=...
400 { error: 'MISSING_ID_TOKEN' }              // missing, empty, or non-string idToken
401 { error: 'INVALID_ID_TOKEN' }              // verifyIdToken rejected
500 { error: 'PROVISIONING_ERROR' }            // provisionIdentity threw
500 { error: 'SESSION_CREATE_ERROR' }          // createSession threw; no cookie is set
```

### `makeRouter` factory

```javascript
makeRouter({ db, firebaseAuth, opts = {} })  // → Express Router
```

**`opts` fields (injectable for testing):**

```
getNow            — default: () => new Date()
provisionIdentity — default: require('../services/authIdentityService').provisionIdentity
createSession     — default: require('../services/sessionService').createSession
sessionHashKey    — default: process.env.SESSION_HASH_KEY (forwarded to createSession)
auditHmacKey      — default: process.env.AUDIT_HMAC_KEY   (forwarded to createSession)
```

`firebaseAuth` is the live `admin.auth()` instance. Tests inject a stub. This is the same
injection pattern used by `makeFreeAnswerRouter` and `makePromoCheckoutRouter`.

---

## Algorithm

```
router.post('/auth/session', async (req, res) => {

  // Step 1 — Input validation (before any service call)
  const { idToken } = req.body ?? {};
  if (!idToken || typeof idToken !== 'string' || !idToken.trim()) {
    return res.status(400).json({ error: 'MISSING_ID_TOKEN' });
  }

  const now = _getNow();

  // Step 2 — Firebase token verification
  //   Any throw from verifyIdToken (expired, revoked, malformed, service error) → 401.
  //   Error details are intentionally suppressed — error.message is never forwarded.
  let tokenClaims;
  try {
    tokenClaims = await firebaseAuth.verifyIdToken(idToken);
  } catch (_) {
    return res.status(401).json({ error: 'INVALID_ID_TOKEN' });
  }

  // Step 3 — Identity provisioning
  //   Idempotent: same firebase_uid → same app_user_id, is_new=false.
  //   Any throw → 500. No partial state visible to client.
  let app_user_id, is_new;
  try {
    ({ app_user_id, is_new } = await _provisionIdentity(db, tokenClaims, now, opts));
  } catch (_) {
    return res.status(500).json({ error: 'PROVISIONING_ERROR' });
  }

  // Step 4 — Session creation
  //   createSession writes to Firestore before returning rawToken.
  //   Any throw → 500; no cookie is set (rawToken is unknown on failure).
  let rawToken;
  try {
    ({ rawToken } = await _createSession(db, {
      firebase_uid: tokenClaims.uid,
      app_user_id,
      ip:        req.ip ?? null,
      userAgent: req.headers['user-agent'] ?? null,
      now,
    }, opts));
  } catch (_) {
    return res.status(500).json({ error: 'SESSION_CREATE_ERROR' });
  }

  // Step 5 — Set session cookie
  //   Only reached after createSession has committed to Firestore.
  res.cookie('__session', rawToken, {
    httpOnly: true,
    secure:   true,
    sameSite: 'strict',
    path:     '/',
    maxAge:   30 * 24 * 60 * 60 * 1000,  // Express maxAge is in ms; header Max-Age will be 2592000
  });

  return res.status(200).json({ is_new, app_user_id });
});
```

---

## Firebase ID-Token Extraction and Verification

**Extraction:** `req.body.idToken` — the route expects a plain JSON body with a single
string field. `bodyParser.json({ limit: '10mb' })` is already applied globally in
`server.js`, so `req.body` is always a parsed object by the time the handler runs.

**Verification:** `firebaseAuth.verifyIdToken(idToken)` performs:
- JWT signature verification (Firebase public key)
- Expiry check (`exp` claim)
- Audience check (`aud` must match Firebase project ID)
- Revocation check (if `checkRevoked` option is later added)

**Error suppression policy:** All `verifyIdToken` errors map to `401 INVALID_ID_TOKEN`.
The Firebase SDK throws errors with `.code` values like `auth/id-token-expired`,
`auth/id-token-revoked`, `auth/argument-error`, etc. These codes are not forwarded
to the client. The client receives only `'INVALID_ID_TOKEN'`, which is sufficient
to know it must re-authenticate. Forwarding SDK error codes would leak internal
structure and might assist token-probing attacks.

---

## Identity Provisioning

`provisionIdentity(db, tokenClaims, now, opts)` (S1) is idempotent:
- First call for a given `firebase_uid`: creates `auth_identities` and `app_users` records → returns `{ app_user_id: <new UUID>, is_new: true }`.
- Subsequent calls: updates mutable fields only → returns `{ app_user_id: <existing UUID>, is_new: false }`.

**Repeated-login behavior:** Every login with the same Firebase UID returns the same
`app_user_id` and creates a fresh session. Multiple valid sessions for the same user
may coexist. The old session is not revoked by S4 — session rotation (S5) handles that
explicitly when requested.

**Failure isolation:** If `provisionIdentity` throws, the route returns 500 and sets no
cookie. The Firebase token was valid, but the app cannot safely determine or create the
app-level identity. No partial state is exposed.

---

## Session Creation

`createSession(db, claims, opts)` (S2) generates a new `rawToken`, derives `session_id =
HMAC-SHA256(rawToken, SESSION_HASH_KEY)`, and writes a new document to `sessions/`.
It returns `{ rawToken, sessionId }`.

**`claims` passed to `createSession`:**

| Field | Source |
|---|---|
| `firebase_uid` | `tokenClaims.uid` |
| `app_user_id` | from `provisionIdentity` result |
| `ip` | `req.ip ?? null` |
| `userAgent` | `req.headers['user-agent'] ?? null` |
| `now` | from `_getNow()` — same value passed to `provisionIdentity` |

**`ip` note:** Express sets `req.ip` from the socket remote address. If the application
is deployed behind a reverse proxy (e.g., Cloud Run → load balancer), `app.set('trust
proxy', ...)` must be configured in `server.js` for `req.ip` to reflect the real client
IP. This is a deployment concern outside S4's scope. S4 passes `req.ip ?? null`
unconditionally; `null` is a valid value in the session document.

**Failure isolation:** If `createSession` throws, the route returns 500 and does NOT set
the cookie. `rawToken` is not known on failure; there is nothing to put in the cookie. No
partial observable state is exposed.

---

## Secure Set-Cookie Construction

```
Set-Cookie: __session=<rawToken>; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=2592000
```

| Attribute | Value | Rationale |
|---|---|---|
| Name | `__session` | Phase-A application choice. See PLAN-S3-REV1.md §Corrected §1 for Firebase Hosting forwarding note. |
| Value | `rawToken` | 32-byte CSPRNG output, base64url-encoded. Never stored server-side; HMAC digest is stored instead. |
| `HttpOnly` | set | Cookie is inaccessible to JavaScript. Prevents XSS from reading the token. |
| `Secure` | set | Cookie transmitted over HTTPS only. Production must be HTTPS. |
| `SameSite=Strict` | set | Cookie not sent on cross-site navigations. Prevents CSRF on routes that use the cookie (S3 middleware). |
| `Path=/` | set | Cookie scoped to the entire origin. |
| `Max-Age=2592000` | 30 days in seconds | Aligns with `SESSION_LIFETIME_MS` default (30 × 24 × 60 × 60 × 1000 ms). |

**Cookie is set only after `createSession` returns successfully.** The order within
Step 5 is: Firestore commit (inside `createSession`) → `res.cookie()` → `res.json()`.
A failure inside `createSession` after the Firestore write but before returning
`rawToken` is not possible (it is an atomic operation from the caller's view).

---

## CSRF and Content-Type Policy

### Why no explicit CSRF token is required for this route

S4's login endpoint cannot be meaningfully attacked via CSRF:

1. **JSON body requirement:** The route expects `Content-Type: application/json`. A
   cross-origin HTML form submits `application/x-www-form-urlencoded` or
   `multipart/form-data`. If a cross-origin request sends JSON, the browser issues a
   preflight OPTIONS request, which is gated by the server's CORS policy.

2. **Firebase ID token is unforgeable:** The `idToken` field must be a live, signed
   Firebase JWS obtained from the Firebase Auth SDK (JavaScript). A cross-site attacker
   cannot forge or replay a valid ID token without possessing the client's private
   credentials.

3. **`SameSite=Strict` on the resulting cookie:** Even if an attacker could somehow
   trigger this endpoint from a cross-site context, the resulting `__session` cookie
   would not be sent in subsequent cross-site requests (SameSite=Strict is enforced by
   the browser on the routes that consume the cookie).

### CORS open policy — documented as an open issue for S4

`server.js` currently includes `app.use(cors())` without origin restriction, which
allows all origins. S4 does not modify this configuration. This means:
- Cross-origin requests to `POST /api/auth/session` are not blocked at the CORS layer.
- The Firebase ID token requirement and SameSite=Strict prevent practical exploitation.
- Restricting CORS to known origins is deferred and must be addressed before production
  deployment. It is not gated on S4 completion.

### Content-Type enforcement

`bodyParser.json()` only populates `req.body` when the request has `Content-Type:
application/json`. Requests with other Content-Types receive an empty or absent `req.body`,
causing the `idToken` validation check to return 400 MISSING_ID_TOKEN. No explicit
Content-Type check is added — the existing middleware handles this implicitly.

---

## Token and Error Mapping

| Source | HTTP status | Error code |
|---|---|---|
| `idToken` missing / empty / non-string | 400 | `MISSING_ID_TOKEN` |
| `firebaseAuth.verifyIdToken` throws (any) | 401 | `INVALID_ID_TOKEN` |
| `provisionIdentity` throws (any) | 500 | `PROVISIONING_ERROR` |
| `createSession` throws (any) | 500 | `SESSION_CREATE_ERROR` |

**Suppression policy:** No `err.message`, `err.code`, or stack trace is forwarded to the
client in any error response. Each error case maps to exactly one opaque code.
Firebase Admin SDK error codes (`auth/id-token-expired`, `auth/id-token-revoked`,
`auth/argument-error`, etc.) are intentionally absorbed — forwarding them would leak
internal SDK behavior and assist enumeration of token states.

---

## Idempotency and Repeated-Login Behavior

| Scenario | `provisionIdentity` result | `createSession` result | Response |
|---|---|---|---|
| First login with UID | `{ app_user_id: <new>, is_new: true }` | New session created | `200 { is_new: true, app_user_id }` |
| Subsequent login, same UID | `{ app_user_id: <same>, is_new: false }` | New session created | `200 { is_new: false, app_user_id }` |
| Same UID, concurrent requests | Both see existing identity → same `app_user_id` (transaction-safe in S1) | Each creates an independent session | Both return `200`; two valid sessions coexist |

**Multiple sessions per user are allowed.** The old session created in a previous login
remains valid until it expires (`expires_at`) or is explicitly revoked. Session rotation
(S5) revokes the old session atomically when a new one is created.

**Client behavior:** The browser replaces the `__session` cookie with the new value on
each successful login. Only the most recently issued cookie is in use. Prior sessions
remain server-side until they expire.

---

## `server.js` Modification

Two changes — both in the existing pattern of the three `makeRouter` calls:

```javascript
// New import (alongside existing makeRouter imports):
const { makeRouter: makeAuthSessionRouter } = require('./routes/authSession');

// New mount (alongside existing app.use('/api', ...) calls):
app.use('/api', makeAuthSessionRouter({ db, firebaseAuth: admin.auth() }));
```

No other changes to `server.js`. The route is added; nothing is removed or reordered.

---

## Test Specification

**Test runner:** `node --test backend/routes/authSession.test.js`  
**Mock approach:** Stub `provisionIdentity`, `createSession`, and `firebaseAuth.verifyIdToken`
via `opts` and the `firebaseAuth` parameter. No real Firestore or Firebase required.

### Fixtures

```javascript
const NOW      = new Date('2026-06-21T09:00:00Z');
const RAW_TOKEN = 'fake-raw-token-abc123';
const APP_USER_ID = 'app-user-uuid-1';

const TOKEN_CLAIMS = {
  uid:            'firebase-uid-A',
  email:          'user@example.com',
  email_verified: true,
};

function makeFirebaseAuth(overrides = {}) {
  return {
    verifyIdToken: async () => TOKEN_CLAIMS,
    ...overrides,
  };
}

function makeOpts(overrides = {}) {
  return {
    getNow:           () => NOW,
    sessionHashKey:   'test-session-key',
    auditHmacKey:     'test-audit-key',
    provisionIdentity: async () => ({ app_user_id: APP_USER_ID, is_new: true }),
    createSession:    async () => ({ rawToken: RAW_TOKEN, sessionId: 'session-id-abc' }),
    ...overrides,
  };
}

// Minimal req/res mock
function makeReqRes(body = { idToken: 'valid-token' }, headers = {}) {
  const req = {
    body,
    ip:      '127.0.0.1',
    headers: { 'user-agent': 'TestAgent/1.0', ...headers },
  };
  const res = {
    _status:  null,
    _body:    null,
    _cookies: [],
    status(n)          { this._status = n; return this; },
    json(b)            { this._body   = b; return this; },
    cookie(name, val, opts) { this._cookies.push({ name, val, opts }); return this; },
  };
  return { req, res };
}

async function run(body, optsOverrides = {}, authOverrides = {}) {
  const opts   = makeOpts(optsOverrides);
  const auth   = makeFirebaseAuth(authOverrides);
  const router = makeRouter({ db: null, firebaseAuth: auth, opts });
  const { req, res } = makeReqRes(body);
  // Extract handler for the POST /auth/session route and invoke directly
  await invokeRoute(router, 'POST', '/auth/session', req, res);
  return { req, res };
}
```

---

### Group 1 — Happy path (3 tests)

| Test name | Assertion |
|---|---|
| `authSession: 200 response on valid login` | verifyIdToken resolves → 200 status; `{ is_new: true, app_user_id }` in body |
| `authSession: is_new:false for returning user` | provisionIdentity returns `is_new:false` → body.is_new === false |
| `authSession: app_user_id in response body comes from provisionIdentity` | Stub returns `APP_USER_ID`; assert `res._body.app_user_id === APP_USER_ID` |

---

### Group 2 — Input validation (3 tests)

| Test name | Assertion |
|---|---|
| `authSession: 400 MISSING_ID_TOKEN when idToken absent from body` | `body = {}` → 400 MISSING_ID_TOKEN; verifyIdToken not called |
| `authSession: 400 MISSING_ID_TOKEN when idToken is empty string` | `body = { idToken: '' }` → 400 MISSING_ID_TOKEN |
| `authSession: 400 MISSING_ID_TOKEN when idToken is not a string` | `body = { idToken: 12345 }` → 400 MISSING_ID_TOKEN |

---

### Group 3 — Firebase verification errors (3 tests)

| Test name | Assertion |
|---|---|
| `authSession: 401 INVALID_ID_TOKEN when verifyIdToken throws` | Stub throws `new Error('auth/id-token-expired')` → 401 INVALID_ID_TOKEN; no cookie set |
| `authSession: verifyIdToken not called when idToken fails validation` | `body = {}` → verifyIdToken stub never invoked (assert call count) |
| `authSession: no Set-Cookie when verifyIdToken fails` | Stub throws → `res._cookies.length === 0` |

---

### Group 4 — Provisioning errors (2 tests)

| Test name | Assertion |
|---|---|
| `authSession: 500 PROVISIONING_ERROR when provisionIdentity throws` | Stub throws any error → 500 PROVISIONING_ERROR |
| `authSession: no Set-Cookie when provisionIdentity fails` | Stub throws → `res._cookies.length === 0` |

---

### Group 5 — Session creation errors (2 tests)

| Test name | Assertion |
|---|---|
| `authSession: 500 SESSION_CREATE_ERROR when createSession throws` | Stub throws any error → 500 SESSION_CREATE_ERROR |
| `authSession: no Set-Cookie when createSession fails` | Stub throws → `res._cookies.length === 0` |

---

### Group 6 — Set-Cookie attributes (3 tests)

| Test name | Assertion |
|---|---|
| `authSession: Set-Cookie cookie name is __session` | `res._cookies[0].name === '__session'` |
| `authSession: Set-Cookie value equals rawToken from createSession` | `res._cookies[0].val === RAW_TOKEN` |
| `authSession: Set-Cookie has HttpOnly Secure SameSite=Strict Path=/ Max-Age=2592000` | `opts.httpOnly === true`; `opts.secure === true`; `opts.sameSite === 'strict'`; `opts.path === '/'`; `opts.maxAge === 30 * 24 * 60 * 60 * 1000` |

---

### Group 7 — Data flow (4 tests)

| Test name | Assertion |
|---|---|
| `authSession: firebase_uid from tokenClaims is passed to createSession` | Capture `claims.firebase_uid`; assert equals `TOKEN_CLAIMS.uid` |
| `authSession: app_user_id from provisionIdentity is passed to createSession` | Capture `claims.app_user_id`; assert equals `APP_USER_ID` |
| `authSession: ip from req.ip is passed to createSession` | `req.ip = '1.2.3.4'`; capture `claims.ip`; assert equals `'1.2.3.4'` |
| `authSession: same now passed to both provisionIdentity and createSession` | Capture `now` arg from both stubs; assert `deepEqual(nowFromProvision, nowFromCreate)` and both equal `NOW` |

---

### Group 8 — Idempotency (2 tests)

| Test name | Assertion |
|---|---|
| `authSession: repeated login returns same app_user_id with is_new:false` | provisionIdentity stub returns `{ app_user_id: APP_USER_ID, is_new: false }` on second call; assert response matches |
| `authSession: createSession called once per request regardless of prior sessions` | Two independent `run()` calls; each invokes createSession exactly once (confirmed by call counter) |

---

### Total: 22 tests

```powershell
node --test backend/routes/authSession.test.js
# → 22 tests, 22 pass, 0 fail
```

---

## Regression Gate

Before S4 is considered complete:

```powershell
# Regression (287 — all existing):
node --test backend/middleware/auth.test.js backend/middleware/ownership.test.js `
  backend/services/freeAnswerService.test.js backend/routes/freeAnswer.test.js `
  scripts/seed-products.test.js scripts/seed-questions.test.js `
  backend/services/entitlementService.test.js backend/services/paidAnswerService.test.js `
  backend/routes/paidAnswer.test.js `
  backend/services/grantService.test.js backend/services/promoService.test.js `
  backend/routes/promoCheckout.test.js scripts/seed-promos.test.js `
  backend/services/authIdentityService.test.js `
  backend/services/sessionService.test.js `
  backend/middleware/sessionAuth.test.js
# → 287 tests, 287 pass, 0 fail

# S4:
node --test backend/routes/authSession.test.js
# → 22 tests, 22 pass, 0 fail

# Grand total after S4: 309 tests
```

---

## What S4 Does NOT Do

- Does not read or validate the `__session` cookie — that is S3 (`sessionAuth` middleware)
- Does not configure Firebase Authentication providers (email, Google, etc.)
- Does not rotate existing sessions — that is S5
- Does not implement logout (`DELETE /api/auth/session`) — that is S5
- Does not configure CORS origin restrictions — open issue deferred to pre-production
- Does not add `app.set('trust proxy', ...)` — deployment concern outside this scope
- Does not begin S5, S6, or any other slice

---

## What Comes After S4

**S5 — Session rotation and logout** (depends on S1+S2+S3+S4):
- `POST /api/auth/session/rotate` — reads `__session` cookie via S3 middleware, calls `rotateSession`, sets new cookie, revokes old
- `DELETE /api/auth/session` — reads `__session` cookie via S3 middleware, calls `revokeSession(reason:'logout')`, clears cookie

---

*Awaiting approval to write code.*

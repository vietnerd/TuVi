# S3 Implementation Plan — sessionAuth middleware
**Status:** AWAITING APPROVAL — Do not write code until approved  
**Date:** 2026-06-21  
**Scope:** S3 only. S4 (`POST /auth/session` route) and beyond are explicitly out of scope.

---

## What S3 Does

Reads the `__session` cookie on every authenticated request, validates it via `getSession`,
attaches `req.auth`, and calls `touchSession` (best-effort). Does **not** replace the existing
`makeVerifyToken` (Bearer token) middleware — the two middlewares serve different auth paths.
New routes that use session auth will use `makeSessionAuthMiddleware`; existing routes remain
on `makeVerifyToken` unchanged.

---

## S3 Scope

**New files (2):**
- `backend/middleware/sessionAuth.js`
- `backend/middleware/sessionAuth.test.js`

**Files NOT touched in S3:**
- `backend/server.js` — S4 wires the new auth route; no route registration in S3
- `backend/middleware/auth.js` / `ownership.js` — unchanged
- `backend/services/sessionService.js` — unchanged
- All existing 267-test files — must pass unchanged

---

## Design Decisions (all carry from DESIGN-STEP-6.5)

| # | Decision | Value |
|---|---|---|
| D15 | Cookie name | `__session` |
| — | Cookie parsing | Manual — no `cookie-parser` dependency added |
| — | Error response shape | `res.status(N).json({ error: CODE })` — matches existing auth.js |
| — | `req.auth` shape | `{ uid: firebase_uid, app_user_id, session_id }` — `uid` preserves backward compat |
| — | `touchSession` call | Fire-and-forget: `.catch(() => {})` — never blocks response |
| — | Injectable dependencies | `opts.getSession`, `opts.touchSession`, `opts.getNow` |

---

## `sessionAuth.js` — Export and Algorithm

### Export

```javascript
makeSessionAuthMiddleware(db, opts = {})  // → Express middleware function (req, res, next)
```

### `opts`

```
sessionHashKey  — default: process.env.SESSION_HASH_KEY
getNow          — default: () => new Date()
getSession      — default: require('../services/sessionService').getSession
touchSession    — default: require('../services/sessionService').touchSession
debounceMs      — passed through to touchSession (default: DEBOUNCE_MS from sessionService)
```

Injectable `getSession` / `touchSession` allow tests to stub responses without touching
the real `sessionService` module.

### Cookie parsing helper (module-private)

```javascript
function extractSessionCookie(cookieHeader) {
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(';')) {
    const trimmed = part.trim();
    if (trimmed.startsWith('__session=')) {
      const value = trimmed.slice('__session='.length);
      return value || undefined;   // '' → undefined (treat empty as absent)
    }
  }
  return undefined;
}
```

Empty string treated as absent — passes `undefined` to the next check, triggering
`MISSING_SESSION` rather than `INVALID_RAW_TOKEN`. Both would produce a 401 but the
error code should reflect the caller's problem (no cookie sent vs. invalid token).

### Algorithm

```
middleware = async (req, res, next) => {

  rawCookie = extractSessionCookie(req.headers.cookie)
  if (!rawCookie):
    return res.status(401).json({ error: 'MISSING_SESSION' })

  now = opts.getNow()

  try:
    session = await opts.getSession(db, rawCookie, now, opts)
  catch (err):
    if err.code in KNOWN_CODES:   // INVALID_SESSION | SESSION_REVOKED | SESSION_EXPIRED | INVALID_RAW_TOKEN
      return res.status(401).json({ error: err.code })
    return res.status(500).json({ error: 'INTERNAL_ERROR' })

  req.auth = {
    uid:          session.firebase_uid,   // preserves req.auth.uid for all existing routes
    app_user_id:  session.app_user_id,
    session_id:   session.session_id,
  }

  opts.touchSession(db, rawCookie, now, opts).catch(() => {})   // fire-and-forget

  next()
}
```

`KNOWN_CODES` = `new Set(['INVALID_SESSION', 'SESSION_REVOKED', 'SESSION_EXPIRED', 'INVALID_RAW_TOKEN'])`

The `catch(() => {})` on `touchSession` is the only place in the codebase where a service
call failure is deliberately swallowed. This is the correct behavior per the non-security
best-effort designation in PLAN-S2-REV1.md §5.

---

## `sessionAuth.test.js` — Test Specification

**Test runner:** `node --test backend/middleware/sessionAuth.test.js`  
**Mock approach:** Stub `getSession` and `touchSession` via `opts`, same as promoService
tests stub Firestore. No real db needed — all db interaction is inside sessionService.

### Fixture helpers

```javascript
const NOW     = new Date('2026-06-21T09:00:00Z');
const S_KEY   = 'test-session-key';

const SESSION_DOC = {
  session_id:   'session-id-abc',
  firebase_uid: 'firebase-uid-A',
  app_user_id:  'app-user-uuid-1',
  revoked:      false,
  expires_at:   new Date(NOW.getTime() + 30 * 24 * 60 * 60 * 1000),
};

// Minimal Express req/res mock
function makeReqRes(cookieHeader) {
  const req = { headers: { cookie: cookieHeader } };
  const res = {
    _status: null, _body: null,
    status(n) { this._status = n; return this; },
    json(b)   { this._body  = b; return this; },
  };
  return { req, res };
}
```

---

### Group 1 — Happy path (3 tests)

| Test name | Assertion |
|---|---|
| `sessionAuth: next() called for valid session cookie` | Cookie present → getSession resolves → `next()` called; `res.status` never called |
| `sessionAuth: req.auth.uid equals session.firebase_uid` | `req.auth.uid === SESSION_DOC.firebase_uid` |
| `sessionAuth: req.auth has app_user_id and session_id` | `req.auth.app_user_id === SESSION_DOC.app_user_id`; `req.auth.session_id === SESSION_DOC.session_id` |

---

### Group 2 — Cookie extraction (3 tests)

| Test name | Assertion |
|---|---|
| `sessionAuth: 401 MISSING_SESSION when Cookie header absent` | `req.headers.cookie` undefined → `res._status === 401`, `res._body.error === 'MISSING_SESSION'`; `next` not called |
| `sessionAuth: 401 MISSING_SESSION when __session not in Cookie header` | `Cookie: other=abc` (no __session) → same 401 |
| `sessionAuth: 401 MISSING_SESSION when __session value is empty` | `Cookie: __session=` → same 401 |

---

### Group 3 — getSession error mapping (4 tests)

| Test name | Assertion |
|---|---|
| `sessionAuth: 401 INVALID_SESSION when getSession throws INVALID_SESSION` | Stub throws `{ code:'INVALID_SESSION' }`; response: 401 INVALID_SESSION; next not called |
| `sessionAuth: 401 SESSION_REVOKED when getSession throws SESSION_REVOKED` | Stub throws `{ code:'SESSION_REVOKED' }`; response: 401 SESSION_REVOKED |
| `sessionAuth: 401 SESSION_EXPIRED when getSession throws SESSION_EXPIRED` | Stub throws `{ code:'SESSION_EXPIRED' }`; response: 401 SESSION_EXPIRED |
| `sessionAuth: 500 INTERNAL_ERROR when getSession throws unexpected error` | Stub throws generic `new Error('db down')`; response: 500 INTERNAL_ERROR; next not called |

---

### Group 4 — touchSession best-effort (2 tests)

| Test name | Assertion |
|---|---|
| `sessionAuth: touchSession error does not fail the request` | Stub `touchSession` to reject; assert `next()` still called and `res.status` never called |
| `sessionAuth: touchSession not called when getSession fails` | Stub `getSession` to throw; assert `touchSession` was never invoked |

---

### Group 5 — Cookie parsing (2 tests)

| Test name | Assertion |
|---|---|
| `sessionAuth: extracts __session from multi-value Cookie header` | `Cookie: _ga=GA1; __session=abc123; csrftoken=xyz` → `getSession` called with `'abc123'` |
| `sessionAuth: injected getNow is used — not Date.now() internally` | Inject `getNow: () => NOW`; stub records the `now` arg passed to `getSession`; assert equals `NOW` |

---

**Total: 14 tests**

---

## Regression Gate

Before S3 is considered complete:

```powershell
# Regression (267 — all existing):
node --test backend/middleware/auth.test.js backend/middleware/ownership.test.js `
  backend/services/freeAnswerService.test.js backend/routes/freeAnswer.test.js `
  scripts/seed-products.test.js scripts/seed-questions.test.js `
  backend/services/entitlementService.test.js backend/services/paidAnswerService.test.js `
  backend/routes/paidAnswer.test.js `
  backend/services/grantService.test.js backend/services/promoService.test.js `
  backend/routes/promoCheckout.test.js scripts/seed-promos.test.js `
  backend/services/authIdentityService.test.js `
  backend/services/sessionService.test.js
# → 267 tests, 267 pass, 0 fail

# S3:
node --test backend/middleware/sessionAuth.test.js
# → 14 tests, 14 pass, 0 fail
```

---

## What S3 Does NOT Do

- Does not register any route in `server.js`
- Does not set, create, or clear cookies — that is S4/S5
- Does not call `provisionIdentity` or `admin.auth().verifyIdToken()`
- Does not write `auth_events`
- Does not modify `firestore.rules` or `firestore.indexes.json`
- Does not begin S4 (`POST /auth/session`)

---

## What Comes After S3

**S4 — `POST /auth/session` route** (~22 tests, depends on S1+S2+S3):
- Reads Firebase ID token from request body
- Calls `admin.auth().verifyIdToken(token)` → `tokenClaims`
- Calls `provisionIdentity(db, tokenClaims, now)` → `{ app_user_id, is_new }`
- Calls `createSession(db, claims, opts)` → `{ rawToken, sessionId }`
- Sets `Set-Cookie: __session=<rawToken>; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=2592000`
- Returns `200 { is_new, app_user_id }`
- 401 on invalid/expired Firebase token

---

*Awaiting approval to write code.*

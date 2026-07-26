# PLAN-S3-REV1 — Revision Addressing 9 Corrections
**Based on:** PLAN-S3.md (2026-06-21)  
**Status:** AWAITING APPROVAL — Do not write code until approved  
**Scope:** Revised passages only. All PLAN-S3.md content not mentioned here carries forward unchanged.

---

## Corrected §1 — Cookie name: Phase-A application choice, not verified Firebase Hosting requirement

**Problem:** The decision table cited `__session` as "D15 — Cookie name" with an implicit reference
to Firebase Hosting's cookie-forwarding behavior. That behavior (Firebase Hosting CDN only forwards
`__session` to Cloud Run) has not been independently verified and must not appear as a confirmed
system requirement in a plan document.

**Corrected decision table row** (replace the D15 row):

| # | Decision | Value |
|---|---|---|
| Phase-A choice | Cookie name | `__session` — application-level choice for Phase A. NOTE: Firebase Hosting is documented to forward only `__session` to Cloud Run backend targets; if this service is served behind Firebase Hosting CDN, other names would be stripped. This behavior has **not** been independently verified for this project's Cloud Run setup. Validate before relying on it in production. D15 (design doc) records this as an open decision. |

---

## Corrected §2 — Cookie parsing helper: first `=`, exact name, duplicate detection, whitespace-only

**Problem:** The original helper uses `startsWith('__session=')` which would incorrectly match a
cookie named `__session_extra=abc`. It also splits on the first occurrence of `=` implicitly via
`slice('__session='.length)` rather than finding the first `=` explicitly, and it does not detect
duplicate `__session` cookies.

**Corrected helper** (replace the full `extractSessionCookie` function):

```javascript
// Returns { value: string|undefined, duplicate: boolean }
// value: the raw cookie value (not URL-decoded); undefined if absent or whitespace-only
// duplicate: true if __session appears more than once in the header
function extractSessionCookie(cookieHeader) {
  if (!cookieHeader) return { value: undefined, duplicate: false };
  let count = 0;
  let found;
  for (const part of cookieHeader.split(';')) {
    const trimmed = part.trim();
    const eqIdx  = trimmed.indexOf('=');
    if (eqIdx === -1) continue;                        // no '=' → skip
    const name  = trimmed.slice(0, eqIdx);
    const value = trimmed.slice(eqIdx + 1).trim();    // trim surrounding whitespace only
    if (name === '__session') {                        // exact name comparison
      count++;
      if (count === 1) found = value || undefined;    // '' or whitespace-only → undefined
    }
  }
  return { value: found, duplicate: count > 1 };
}
```

Design commitments:
- Cookie name matched by **exact equality** (`name === '__session'`), not prefix.
- Value parsed from `eqIdx + 1` onward — `=` characters in base64url values are never split on.
- Base64url values are **not URL-decoded**; the raw string is passed directly to `getSession`.
- Surrounding whitespace trimmed from the value; whitespace-only value → `undefined` → `MISSING_SESSION`.
- Duplicate detection: if `__session` appears more than once, `duplicate: true` is returned and the
  middleware rejects before calling `getSession`.

---

## Corrected §3 — Algorithm: getNow inside try/catch, SESSION_DATA_INVALID guard, detached Promise

**Problem (three sub-issues):**

1. `now = opts.getNow()` was outside the try/catch. A synchronous throw from an injected `getNow`
   (e.g., a misconfigured stub) would propagate as an unhandled exception in an Express async handler.

2. `req.auth` was assigned without validating the returned session fields. A corrupted session
   document (missing or non-string `firebase_uid`, `app_user_id`, `session_id`) would silently
   assign `undefined` values to `req.auth`, which downstream routes would trust.

3. `opts.touchSession(...).catch(() => {})` silences async rejections but not synchronous throws.
   If `touchSession` itself throws synchronously before returning a Promise, the exception escapes.

**Corrected algorithm** (full replacement of the Algorithm section):

```
middleware = async (req, res, next) => {

  // Step 1: Extract and deduplicate cookie — before any async work
  const { value: rawCookie, duplicate } = extractSessionCookie(req.headers.cookie)

  if (duplicate):
    return res.status(401).json({ error: 'INVALID_SESSION_COOKIE' })

  if (!rawCookie):
    return res.status(401).json({ error: 'MISSING_SESSION' })

  // Step 2: Validate session — getNow and getSession both inside try/catch
  let session
  let now
  try:
    now     = (opts.getNow ?? (() => new Date()))()
    session = await opts.getSession(db, rawCookie, now, opts)

    // Fail closed: corrupt session data must not reach req.auth
    if (typeof session.firebase_uid !== 'string' || !session.firebase_uid ||
        typeof session.app_user_id  !== 'string' || !session.app_user_id  ||
        typeof session.session_id   !== 'string' || !session.session_id):
      return res.status(500).json({ error: 'SESSION_DATA_INVALID' })

  catch (err):
    if KNOWN_CODES.has(err.code):
      return res.status(401).json({ error: err.code })
    return res.status(500).json({ error: 'INTERNAL_ERROR' })

  // Step 3: Attach identity — only reachable if getSession resolved and data is valid
  req.auth = {
    uid:         session.firebase_uid,   // preserves req.auth.uid for all existing routes
    app_user_id: session.app_user_id,
    session_id:  session.session_id,
  }

  // Step 4: Audit update — detached Promise, catches both sync throws and async rejections
  Promise.resolve()
    .then(() => opts.touchSession(db, rawCookie, now, opts))
    .catch(() => {})

  next()
}
```

`KNOWN_CODES = new Set(['INVALID_SESSION', 'SESSION_REVOKED', 'SESSION_EXPIRED', 'INVALID_RAW_TOKEN'])`

**Why `Promise.resolve().then(...)` instead of direct call:**
`opts.touchSession(...)` might throw synchronously (e.g., a misconfigured stub that does
`throw new Error()` rather than `return Promise.reject()`). Wrapping in `.then()` converts any
synchronous throw into a rejected Promise that `.catch(() => {})` absorbs. A direct
`.catch(() => {})` on the return value only catches async rejections, not synchronous throws
before the Promise is returned.

**SESSION_DATA_INVALID path:** Returned as 500 (not 401) because this is a server-side
invariant violation — the client's cookie was valid, but the stored session document is corrupt.
The `return` inside the try block skips the catch; the catch only runs on thrown exceptions.

---

## Updated Test List (18 tests)

All test names from PLAN-S3.md carry forward; additions and changes are marked **[NEW]** or
**[REVISED]**.

### Group 1 — Happy path (3 tests, unchanged)

| Test name | Assertion |
|---|---|
| `sessionAuth: next() called for valid session cookie` | Cookie present → getSession resolves → `next()` called; `res.status` never called |
| `sessionAuth: req.auth.uid equals session.firebase_uid` | `req.auth.uid === SESSION_DOC.firebase_uid` |
| `sessionAuth: req.auth has app_user_id and session_id` | `req.auth.app_user_id === SESSION_DOC.app_user_id`; `req.auth.session_id === SESSION_DOC.session_id` |

---

### Group 2 — Cookie extraction (5 tests; +2)

| Test name | Assertion |
|---|---|
| `sessionAuth: 401 MISSING_SESSION when Cookie header absent` | `req.headers.cookie` undefined → 401 MISSING_SESSION; `next` not called |
| `sessionAuth: 401 MISSING_SESSION when __session not in Cookie header` | `Cookie: other=abc` → same 401 |
| `sessionAuth: 401 MISSING_SESSION when __session value is empty` | `Cookie: __session=` → same 401 |
| **[NEW]** `sessionAuth: 401 MISSING_SESSION when __session value is whitespace-only` | `Cookie: __session=   ` → same 401; whitespace-only treated as absent at parse stage |
| **[NEW]** `sessionAuth: 401 INVALID_SESSION_COOKIE when __session appears twice` | `Cookie: __session=abc; __session=xyz` → 401 INVALID_SESSION_COOKIE; `getSession` never called |

---

### Group 3 — getSession error mapping (5 tests; +1)

| Test name | Assertion |
|---|---|
| `sessionAuth: 401 INVALID_SESSION when getSession throws INVALID_SESSION` | Stub throws `{ code:'INVALID_SESSION' }`; response: 401 INVALID_SESSION; next not called |
| `sessionAuth: 401 SESSION_REVOKED when getSession throws SESSION_REVOKED` | Stub throws `{ code:'SESSION_REVOKED' }`; response: 401 SESSION_REVOKED |
| `sessionAuth: 401 SESSION_EXPIRED when getSession throws SESSION_EXPIRED` | Stub throws `{ code:'SESSION_EXPIRED' }`; response: 401 SESSION_EXPIRED |
| **[NEW]** `sessionAuth: 401 INVALID_RAW_TOKEN when getSession throws INVALID_RAW_TOKEN` | Stub throws `{ code:'INVALID_RAW_TOKEN' }`; response: 401 INVALID_RAW_TOKEN; next not called |
| `sessionAuth: 500 INTERNAL_ERROR when getSession throws unexpected error` | Stub throws generic `new Error('db down')`; response: 500 INTERNAL_ERROR; next not called |

---

### Group 4 — touchSession best-effort (3 tests; +1)

| Test name | Assertion |
|---|---|
| `sessionAuth: touchSession error does not fail the request` | Stub `touchSession` to return `Promise.reject(new Error())`; assert `next()` still called and `res.status` never called |
| `sessionAuth: touchSession not called when getSession fails` | Stub `getSession` to throw; assert `touchSession` was never invoked |
| **[NEW]** `sessionAuth: unresolved touchSession does not delay next()` | Stub `touchSession` to return `new Promise(() => {})` (never resolves); assert `next()` is called without awaiting resolution |

---

### Group 5 — Cookie parsing and injection (2 tests, unchanged)

| Test name | Assertion |
|---|---|
| `sessionAuth: extracts __session from multi-value Cookie header` | `Cookie: _ga=GA1; __session=abc123; csrftoken=xyz` → `getSession` called with `'abc123'` |
| `sessionAuth: injected getNow is used — not Date.now() internally` | Inject `getNow: () => NOW`; stub records the `now` arg passed to `getSession`; assert equals `NOW` |

---

### Updated total: 18 tests (267 regression + 18 S3)

**Regression gate line for S3:**

```powershell
node --test backend/middleware/sessionAuth.test.js
# → 18 tests, 18 pass, 0 fail
```

---

*Awaiting approval to write code.*

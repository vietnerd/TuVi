# PLAN-S4-REV1 — Revision Addressing 10 Corrections
**Based on:** PLAN-S4.md (2026-06-21)  
**Status:** AWAITING APPROVAL — Do not write code until approved  
**Scope:** Revised passages only. All PLAN-S4.md content not mentioned here carries forward unchanged.

---

## Corrected §1 — Login CSRF: Real Threat, Correct Model

**Problem in PLAN-S4:** The CSRF section argued that login CSRF is not meaningful because
the Firebase ID token is unforgeable. This confuses two distinct attacks:

- **Standard CSRF**: attacker uses victim's existing credentials (cookie) to take actions.
  `SameSite=Strict` defends this. Not applicable to the login endpoint.
- **Login CSRF (account fixation / account swap)**: attacker causes victim's browser to
  create a session under the *attacker's* account. The attacker does not need to forge
  the victim's token — they use their own valid token.

### Login CSRF Attack Scenario

1. Attacker authenticates with Firebase and obtains a valid Firebase ID token for their
   account.
2. Attacker crafts a page that makes victim's browser POST that ID token to
   `/api/auth/session` (via cross-origin fetch, form, or iframe).
3. If the server accepts, it creates a session for the attacker's account and sets
   `__session` in the victim's browser.
4. Victim is now browsing as the attacker. Data the victim enters (name, address, payment
   info) is visible to the attacker via their own account.

`SameSite=Strict` on the resulting `__session` cookie does **not** prevent this. It
protects routes that *read* the cookie from CSRF. The login route *creates* the cookie
— there is no existing cookie to protect.

### Threat Table

| Threat | Attacker capability | Without mitigations | With mitigations (§2–§3) |
|---|---|---|---|
| Login CSRF via cross-origin form | Victim browser submits HTML form with hidden `idToken` field | Server accepts if `bodyParser.json` rejects non-JSON bodies silently; attacker cookie set | **Content-Type gate (§2)**: form sends `application/x-www-form-urlencoded` → 415, request stopped before any processing |
| Login CSRF via cross-origin fetch | Attacker's JS calls `fetch(url, { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({idToken}) })` | Browser sends preflight; wildcard CORS approves preflight; server processes request; attacker cookie set | **Per-route CORS (§3)**: preflight rejected for untrusted origin; **Origin check (§2)**: actual POST rejected for untrusted origin even if preflight bypassed |
| Login CSRF via same-site subdomain compromise | Attacker controls `evil.tuviai.net`, Origin omitted or matching | Possible if `*.tuviai.net` subdomains are not in allowlist | `allowedOrigins` is an exact-match Set — subdomains must be individually listed |

**`SameSite=Strict` role (clarified):** Protects `GET /api/profile` and similar
session-authenticated routes (where S3 reads the cookie) against standard CSRF.
Does not protect `POST /api/auth/session` against login CSRF because login CSRF
creates the cookie rather than relying on one already in the browser.

---

## Corrected §2 — Pre-Verification Guards: Content-Type and Origin Before Token

**Problem in PLAN-S4:** No explicit Content-Type check was added (relying on
`bodyParser.json()` to implicitly reject non-JSON). The Origin header was not checked at
all. Both checks must be explicit, synchronous, and occur before `verifyIdToken` is
called — any processing before the checks wastes Firebase quota and log entries.

### Content-Type check

```
const ct = req.headers['content-type'] ?? '';
if (!ct.includes('application/json')) {
  return res.status(415).json({ error: 'UNSUPPORTED_MEDIA_TYPE' });
}
```

Why not rely on `bodyParser.json()` implicitly: `bodyParser.json()` leaves `req.body`
as `undefined` when Content-Type is wrong, which causes the `idToken` check to return 400
MISSING_ID_TOKEN. That is the wrong status code and the wrong error signal — 415
Unsupported Media Type correctly describes the problem and stops the request before
any security-relevant path.

### Origin check

```
const origin = req.headers['origin'];   // Express normalizes header names to lowercase
if (origin !== undefined && !allowedOrigins.has(origin)) {
  return res.status(403).json({ error: 'ORIGIN_REJECTED' });
}
// Absent Origin → allowed. See §4 for policy rationale.
```

`allowedOrigins` is a `Set<string>` passed into the `makeRouter` factory (see §3).
The check happens after Content-Type and before input validation. Origin is verified
before the request body is trusted because `verifyIdToken` must not be called for
untrusted request contexts.

### Updated `makeRouter` signature

```javascript
makeRouter({ db, firebaseAuth, allowedOrigins, opts = {} })
//          allowedOrigins: Set<string> — required, no default
```

`allowedOrigins` has no default. If not passed (or empty), the Origin check allows all
absent Origins and rejects all present-but-absent-from-set Origins — which means same-
origin browser requests (where Origin = server's own origin) would be rejected unless
the server's own origin is included. Callers must pass a populated set.

### Updated response-code table (replace table in PLAN-S4 §Token and Error Mapping)

| Source | HTTP status | Error code |
|---|---|---|
| `Content-Type` not `application/json` | 415 | `UNSUPPORTED_MEDIA_TYPE` |
| `Origin` present but not in `allowedOrigins` | 403 | `ORIGIN_REJECTED` |
| `idToken` missing / empty / non-string | 400 | `MISSING_ID_TOKEN` |
| `_getNow()` throws or `resolveLifetime` throws | 500 | `INTERNAL_ERROR` |
| `firebaseAuth.verifyIdToken` throws (any) | 401 | `INVALID_ID_TOKEN` |
| `provisionIdentity` throws (any) | 500 | `PROVISIONING_ERROR` |
| `createSession` throws (any) | 500 | `SESSION_CREATE_ERROR` |
| `res.cookie()` throws (session committed, cookie not issued) | 500 | `COOKIE_SET_FAILED` |

---

## Corrected §3 — CORS: Per-Route Allowlist; Wildcard Not Active for This Route

**Problem in PLAN-S4:** The plan deferred CORS restriction as a pre-production concern.
`server.js` currently contains `app.use(cors())` (wildcard, all origins). For a
credential-issuing route this is not acceptable — the wildcard CORS approves cross-origin
preflight for any origin, enabling the login CSRF fetch attack described in §1.

### CORS layering

CORS operates at two levels:

1. **Preflight (OPTIONS)**: browser sends preflight before cross-origin JSON POST. The
   server's CORS response headers tell the browser whether to proceed. Wildcard CORS
   tells the browser "any origin is fine" → browser sends the actual POST.
2. **Application-level Origin check** (§2): belt-and-suspenders; rejects the actual POST
   even if preflight was incorrectly passed by a proxy or misconfigured middleware.

Both layers must use the same `allowedOrigins` set.

### server.js changes (replace §server.js Modification in PLAN-S4)

```javascript
// 1. New import
const { makeRouter: makeAuthSessionRouter } = require('./routes/authSession');

// 2. Parse allowedOrigins from env — done once at startup, before route registration
const ALLOWED_ORIGINS = new Set(
  (process.env.ALLOWED_ORIGINS ?? 'http://localhost:3005')
    .split(',').map(s => s.trim()).filter(Boolean)
);

// 3. Modify global cors() to skip the credential-issuing route
//    Replace:  app.use(cors());
//    With:
app.use((req, res, next) => {
  if (req.path === '/api/auth/session') return next();   // route handles its own CORS
  return cors()(req, res, next);
});

// 4. Mount auth router — makeRouter creates a per-route cors() using allowedOrigins
app.use('/api', makeAuthSessionRouter({ db, firebaseAuth: admin.auth(), allowedOrigins: ALLOWED_ORIGINS }));
```

The path comparison `req.path === '/api/auth/session'` works because by the time this
middleware runs, Express has not yet stripped the mount prefix. NOTE: if `app.use('/api',
...)` is in place, `req.path` inside middlewares registered on `app` includes `/api/`.
Verify the exact path string during implementation.

### Per-route CORS inside makeRouter

Inside `makeRouter`, create a CORS middleware from `allowedOrigins` and attach it to the
route. The `allowedOrigins` parameter is also used for the application-level Origin check
in the handler (§2) — the same set serves both layers.

```javascript
// Inside makeRouter:
const routeCors = cors({
  origin(origin, cb) {
    if (!origin || allowedOrigins.has(origin)) cb(null, true);
    else cb(Object.assign(new Error(), { status: 403 }));
  },
  methods: ['POST'],
  allowedHeaders: ['Content-Type'],
});

router.options('/auth/session', routeCors);                  // preflight
router.post('/auth/session', routeCors, async (req, res) => { ... });
```

---

## Corrected §4 — Missing Origin: Four-Case Policy

**Problem in PLAN-S4:** The origin policy was "allow if absent" without documenting the
rationale or distinguishing between request contexts.

### Policy: allow if Origin absent; reject if Origin present and not in allowlist

| Context | Origin header | Policy | Rationale |
|---|---|---|---|
| Browser, cross-origin (any domain not in allowlist) | Present, not in `allowedOrigins` | **Reject 403 ORIGIN_REJECTED** | Login CSRF attack surface; browser always sends Origin on cross-origin POST |
| Browser, same-origin | Present, equals server origin (e.g., `https://tuviai.net`) | Allow — server origin must be in `allowedOrigins` | Normal user login |
| Browser, same-origin, older browser | Absent | Allow | Some older browsers omit Origin on same-origin POST; they cannot be used for cross-origin attacks |
| Non-browser client (curl, Postman, server-to-server, test runner) | Absent | Allow | Non-browser clients cannot be weaponized for login CSRF — the attack requires a browser that follows the cookie-setting response |

**Security basis for "allow if absent":** The login CSRF attack requires the victim's
browser to (a) follow the `Set-Cookie` response and (b) store the cookie for the
attacker's domain. A headless HTTP client does neither. An attacker controlling a
non-browser client has their own session — they do not need to fix a victim's browser.
Therefore absent-Origin requests pose no login CSRF risk.

**Test implication:** Tests pass no Origin header (absent) → allowed. Tests that assert
origin rejection must inject `headers: { origin: 'https://evil.example' }`.

**Production note:** `ALLOWED_ORIGINS` must include the actual production domain(s) before
deployment. `http://localhost:3005` should be present in development only. This is a
`.env`-level configuration concern.

---

## Corrected §5 — verifyIdToken: checkRevoked=true; Correct Semantics

**Problem in PLAN-S4:** `verifyIdToken(idToken)` was called without the `checkRevoked`
flag. The existing text contained the comment "Revocation check (if `checkRevoked` option
is later added)" — this deferred a security decision rather than making it.

### Decision: use `checkRevoked: true` at the login endpoint

```javascript
tokenClaims = await firebaseAuth.verifyIdToken(idToken, true);   // second arg: checkRevoked
```

**Rationale:** This is a credential-issuing endpoint. If a Firebase user is suspended or
all tokens are revoked (e.g., account compromise response), new backend sessions must not
be created for that user. `checkRevoked: true` makes an additional network call to
Firebase on each login request. The overhead is acceptable at login time (not on every
request — session validation uses S3's `getSession` which reads Firestore only).

**Error mapping (unchanged):** `auth/id-token-revoked` is one of the error codes thrown
when `checkRevoked: true` and the token is revoked. It maps to `401 INVALID_ID_TOKEN`
— the same as all other `verifyIdToken` errors. The client is not informed which specific
verification step failed.

**What `verifyIdToken(idToken, true)` checks:**
- JWT signature (Firebase public key)
- `exp` claim (token not expired)
- `aud` claim (matches Firebase project ID)
- `iss` claim (issued by Firebase)
- Revocation: queries Firebase whether all tokens for this `uid` have been revoked

Any of these failures throws → caught → `401 INVALID_ID_TOKEN`.

---

## Corrected §6 — `_getNow()` and `resolveLifetime` Inside Guarded Error Handling

**Problem in PLAN-S4:** `const now = _getNow()` was placed before the try/catch for
`verifyIdToken`, outside any error handler. A synchronous throw from an injected `_getNow`
stub (or from a misconfigured clock injection) would propagate as an unhandled exception,
matching the same failure mode that PLAN-S3-REV1 corrected in `sessionAuth` middleware.
`resolveLifetime` was also not guarded.

Both `_getNow()` and `resolveLifetime(opts)` must be inside a single try/catch block:

```javascript
// Inside handler, after Origin + input validation, before verifyIdToken:
let now, sessionLifetimeMs;
try {
  now               = _getNow();
  sessionLifetimeMs = resolveLifetime(opts);   // imported from sessionService; throws INVALID_SESSION_LIFETIME if misconfigured
} catch (_) {
  return res.status(500).json({ error: 'INTERNAL_ERROR' });
}
```

`resolveLifetime` reads `opts.sessionLifetimeMs` (priority 1), `process.env.SESSION_LIFETIME_MS`
(priority 2), or returns the 30-day default. If `SESSION_LIFETIME_MS` is set to a
non-integer or non-positive value it throws `INVALID_SESSION_LIFETIME` — a server
misconfiguration that must be surfaced as 500, not 401.

### Required addition to sessionService.js exports

`resolveLifetime` is currently private. S4 requires it to be exported:

```javascript
// In backend/services/sessionService.js, add to module.exports:
module.exports = { ..., resolveLifetime };
```

This is a non-breaking addition. No existing test is affected.

---

## Corrected §7 — Session Lifetime: One Resolved Value for Both createSession and Cookie

**Problem in PLAN-S4:** The cookie used `maxAge: 30 * 24 * 60 * 60 * 1000` hardcoded.
`createSession` internally calls `resolveLifetime(opts)` with the same `opts`. If
`opts.sessionLifetimeMs` is passed (e.g., for a shorter-lived session), `createSession`
would use the shorter lifetime but the cookie `Max-Age` would still be 30 days — the
cookie would outlive the session it represents.

**Fix:** Resolve the lifetime once in the route handler (§6), then pass `sessionLifetimeMs`
explicitly to `createSession` and use the same value for the cookie:

```javascript
// Session creation — pass resolved lifetime:
({ rawToken } = await _createSession(db, {
  firebase_uid: tokenClaims.uid,
  app_user_id,
  ip:        null,
  userAgent: req.headers['user-agent'] ?? null,
  now,
}, { ...opts, sessionLifetimeMs }));   // resolved value takes opts.sessionLifetimeMs path in resolveLifetime

// Cookie — same value:
res.cookie('__session', rawToken, {
  httpOnly: true,
  secure:   true,
  sameSite: 'strict',
  path:     '/',
  maxAge:   sessionLifetimeMs,   // Express maxAge is in ms; converts to seconds for Max-Age header
});
```

Because `createSession` calls `resolveLifetime(opts)` where `opts.sessionLifetimeMs` is
now the already-resolved integer, it takes the first branch (explicit value, no env var
lookup, no default). The session document's `expires_at` and the cookie's `Max-Age` are
therefore derived from the same integer.

**Replace the Max-Age row in PLAN-S4's Set-Cookie table:**

| Attribute | Value | Rationale |
|---|---|---|
| `Max-Age` | `Math.floor(sessionLifetimeMs / 1000)` seconds | Resolved once via `resolveLifetime(opts)`; same value used for session `expires_at` in Firestore and for cookie `Max-Age`. Express converts `maxAge` (ms) to seconds automatically. |

---

## Corrected §8 — Post-Persistence Cookie Failure: Document and Recover

**Problem in PLAN-S4:** The plan contained the assertion "A failure inside `createSession`
after the Firestore write but before returning `rawToken` is not possible (it is an atomic
operation from the caller's view)." This conflated two separate steps: (a) Firestore commit
inside `createSession`, and (b) `res.cookie()` called after `createSession` returns. If
`res.cookie()` throws after `createSession` has already committed, the session is orphaned
in Firestore with no cookie issued. This outcome is not impossible; it must be documented
and the response path must be defined.

### When does this happen?

`res.cookie()` in Express is synchronous and does not throw in normal operation. However:
- A custom response middleware that wraps `res.cookie` could throw.
- In tests, a throwing stub can simulate this path.
- The TCP write that delivers the response (`res.json()`) can fail at the network level —
  but this is not catchable from the handler; it is a lower-level concern.

### Recovery path

If `res.cookie()` throws:
- The session document exists in Firestore with `revoked: false`.
- The client never received the cookie (the response was not sent or was malformed).
- The orphaned session will never be presented for authentication (no client holds the cookie).
- It expires at `expires_at` and becomes unreachable.
- If the client retries: `provisionIdentity` is idempotent (same `app_user_id`);
  `createSession` creates a new session document; the new cookie is issued. No manual
  cleanup is required.
- `revokeAllSessions(db, app_user_id)` handles cleanup on security events regardless of
  orphaned sessions.

### Updated Step 6 in algorithm

```javascript
// Step 6 — Set session cookie
// Session committed to Firestore. If res.cookie() throws (synchronous),
// the session is orphaned. Client retry is idempotent (provisionIdentity) and
// creates a new session; the orphaned session expires naturally.
try {
  res.cookie('__session', rawToken, {
    httpOnly: true,
    secure:   true,
    sameSite: 'strict',
    path:     '/',
    maxAge:   sessionLifetimeMs,
  });
} catch (_) {
  return res.status(500).json({ error: 'COOKIE_SET_FAILED' });
}

return res.status(200).json({ is_new, app_user_id });
```

---

## Corrected §9 — IP: null Until trust-proxy Policy is Approved

**Problem in PLAN-S4:** The plan passed `ip: req.ip ?? null` to `createSession` with a
note that `app.set('trust proxy', ...)` is "a deployment concern outside S4's scope." This
silently treats `req.ip` as the client IP in the session document, when in a Cloud Run
deployment `req.ip` is the load balancer IP (not the client IP). Logging a proxy IP as
the client's IP in security audit records is incorrect and misleading.

**Fix:** Until a trust-proxy policy is approved and verified in this project's deployment
topology, pass `ip: null`:

```javascript
({ rawToken } = await _createSession(db, {
  firebase_uid: tokenClaims.uid,
  app_user_id,
  ip:        null,        // trust-proxy policy not approved; see note below
  userAgent: req.headers['user-agent'] ?? null,
  now,
}, { ...opts, sessionLifetimeMs }));
```

**Note in §Session Creation (replace the `ip` note):** `ip: null` is passed unconditionally.
`req.ip` in Express reflects the socket remote address unless `app.set('trust proxy', N)`
is configured. Behind Cloud Run's load balancer, `req.ip` is the load balancer's address.
The real client IP is available in `req.headers['x-forwarded-for']` but is untrustworthy
without `trust proxy` configuration. Passing the wrong IP to `ip_hmac` in the session
document is worse than passing null. When trust-proxy policy is agreed and tested, S4 can
be updated to pass `req.ip` or a validated `x-forwarded-for` value.

---

## Updated Files Modified (replace §S4 Scope in PLAN-S4)

**New files (2):**
- `backend/routes/authSession.js`
- `backend/routes/authSession.test.js`

**Modified files (3):**
- `backend/server.js` — import, ALLOWED_ORIGINS parsing, per-path cors() bypass, route mount
- `backend/services/sessionService.js` — add `resolveLifetime` to `module.exports` (one line)
- `.env.example` — add `ALLOWED_ORIGINS=https://tuviai.net,http://localhost:3005`

**Files NOT touched in S4:**
- `backend/middleware/sessionAuth.js` / `auth.js` / `ownership.js` — unchanged
- `backend/services/authIdentityService.js` — unchanged
- All existing 287-test files — must pass unchanged

---

## Updated Full Algorithm (replace §Algorithm in PLAN-S4)

```
router.options('/auth/session', routeCors)
router.post('/auth/session', routeCors, async (req, res) => {

  // ── Step 0a: Content-Type gate ─────────────────────────────────────────
  const ct = req.headers['content-type'] ?? '';
  if (!ct.includes('application/json')) {
    return res.status(415).json({ error: 'UNSUPPORTED_MEDIA_TYPE' });
  }

  // ── Step 0b: Origin gate ───────────────────────────────────────────────
  // Present + not in allowlist → reject. Absent → allow (non-browser client).
  const origin = req.headers['origin'];
  if (origin !== undefined && !allowedOrigins.has(origin)) {
    return res.status(403).json({ error: 'ORIGIN_REJECTED' });
  }

  // ── Step 1: Input validation ───────────────────────────────────────────
  const { idToken } = req.body ?? {};
  if (!idToken || typeof idToken !== 'string' || !idToken.trim()) {
    return res.status(400).json({ error: 'MISSING_ID_TOKEN' });
  }

  // ── Step 2: Clock + lifetime (both inside error handling) ──────────────
  let now, sessionLifetimeMs;
  try {
    now               = _getNow();
    sessionLifetimeMs = resolveLifetime(opts);
  } catch (_) {
    return res.status(500).json({ error: 'INTERNAL_ERROR' });
  }

  // ── Step 3: Firebase token verification ───────────────────────────────
  // checkRevoked:true — rejects suspended/revoked Firebase accounts.
  // All errors → 401; error details not forwarded.
  let tokenClaims;
  try {
    tokenClaims = await firebaseAuth.verifyIdToken(idToken, true);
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
      ip:        null,                              // trust-proxy not approved; see §9
      userAgent: req.headers['user-agent'] ?? null,
      now,
    }, { ...opts, sessionLifetimeMs }));            // pass resolved lifetime
  } catch (_) {
    return res.status(500).json({ error: 'SESSION_CREATE_ERROR' });
  }

  // ── Step 6: Set session cookie ─────────────────────────────────────────
  // If res.cookie() throws, session is orphaned in Firestore; client retry
  // calls provisionIdentity (idempotent) and createSession (new session).
  try {
    res.cookie('__session', rawToken, {
      httpOnly: true,
      secure:   true,
      sameSite: 'strict',
      path:     '/',
      maxAge:   sessionLifetimeMs,   // ms → Express converts to seconds in Max-Age header
    });
  } catch (_) {
    return res.status(500).json({ error: 'COOKIE_SET_FAILED' });
  }

  return res.status(200).json({ is_new, app_user_id });
})
```

---

## Updated Fixtures (replace Fixtures in PLAN-S4 §Test Specification)

```javascript
const NOW            = new Date('2026-06-21T09:00:00Z');
const RAW_TOKEN      = 'fake-raw-token-abc123';
const APP_USER_ID    = 'app-user-uuid-1';
const LIFETIME_MS    = 30 * 24 * 60 * 60 * 1000;   // 30 days default

const TOKEN_CLAIMS = {
  uid:            'firebase-uid-A',
  email:          'user@example.com',
  email_verified: true,
};

const ALLOWED = new Set(['http://localhost:3005']);   // test allowlist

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
    ...overrides,
  };
}

// Minimal req/res mock — cookie() does NOT throw by default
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
    status(n)                   { this._status = n; return this; },
    json(b)                     { this._body   = b; return this; },
    cookie(name, val, cookieOpts) { this._cookies.push({ name, val, cookieOpts }); return this; },
  };
  return { req, res };
}

async function run(body, optsOverrides = {}, authOverrides = {}, headerOverrides = {}) {
  const opts   = makeOpts(optsOverrides);
  const auth   = makeFirebaseAuth(authOverrides);
  const router = makeRouter({ db: null, firebaseAuth: auth, allowedOrigins: ALLOWED, opts });
  const { req, res } = makeReqRes(body, headerOverrides);
  await invokeRoute(router, 'POST', '/auth/session', req, res);
  return { req, res };
}
```

---

## Updated Test List (27 tests)

All tests from PLAN-S4.md not listed here are removed and replaced by the groups below.

---

### Group 1 — Content-Type gate (2 tests)

| Test name | Assertion |
|---|---|
| `authSession: 415 UNSUPPORTED_MEDIA_TYPE when Content-Type absent` | `headers = {}` (no content-type) → 415 UNSUPPORTED_MEDIA_TYPE; verifyIdToken not called |
| `authSession: 415 UNSUPPORTED_MEDIA_TYPE when Content-Type is application/x-www-form-urlencoded` | `headers = { 'content-type': 'application/x-www-form-urlencoded' }` → same 415 |

---

### Group 2 — Origin gate (3 tests)

| Test name | Assertion |
|---|---|
| `authSession: 403 ORIGIN_REJECTED when Origin not in allowedOrigins` | `headers = { origin: 'https://evil.example' }` → 403 ORIGIN_REJECTED; verifyIdToken not called |
| `authSession: request allowed when Origin header is absent` | No `origin` header → proceeds to next step; `res._status` not 403 |
| `authSession: request allowed when Origin is in allowedOrigins` | `headers = { origin: 'http://localhost:3005' }` → proceeds; not rejected |

---

### Group 3 — Happy path (3 tests)

| Test name | Assertion |
|---|---|
| `authSession: 200 response and Set-Cookie on valid new-user login` | All stubs succeed → 200; `res._body.is_new === true`; `res._body.app_user_id === APP_USER_ID`; `res._cookies.length === 1` |
| `authSession: is_new:false for returning user` | provisionIdentity returns `is_new: false` → `res._body.is_new === false` |
| `authSession: app_user_id in response body comes from provisionIdentity` | Stub returns custom UUID → `res._body.app_user_id` equals that UUID |

---

### Group 4 — Input validation (3 tests)

| Test name | Assertion |
|---|---|
| `authSession: 400 MISSING_ID_TOKEN when idToken absent from body` | `body = {}` → 400 MISSING_ID_TOKEN; verifyIdToken not called |
| `authSession: 400 MISSING_ID_TOKEN when idToken is empty string` | `body = { idToken: '' }` → 400 MISSING_ID_TOKEN |
| `authSession: 400 MISSING_ID_TOKEN when idToken is not a string` | `body = { idToken: 99999 }` → 400 MISSING_ID_TOKEN |

---

### Group 5 — Internal errors: clock and lifetime (2 tests)

| Test name | Assertion |
|---|---|
| `authSession: 500 INTERNAL_ERROR when getNow throws` | `opts.getNow = () => { throw new Error('clock'); }` → 500 INTERNAL_ERROR; verifyIdToken not called |
| `authSession: 500 INTERNAL_ERROR when sessionLifetimeMs is invalid` | `opts.sessionLifetimeMs = -1` → `resolveLifetime` throws → 500 INTERNAL_ERROR; verifyIdToken not called |

---

### Group 6 — Firebase verification (3 tests)

| Test name | Assertion |
|---|---|
| `authSession: 401 INVALID_ID_TOKEN when verifyIdToken throws; no Set-Cookie` | Stub throws any error → 401 INVALID_ID_TOKEN; `res._cookies.length === 0` |
| `authSession: 401 INVALID_ID_TOKEN on revoked token (checkRevoked in action)` | Stub throws `Object.assign(new Error(), { code: 'auth/id-token-revoked' })` → 401 INVALID_ID_TOKEN |
| `authSession: verifyIdToken called with checkRevoked=true` | Capture second argument to verifyIdToken stub; assert it is `true` |

---

### Group 7 — Service errors (2 tests)

| Test name | Assertion |
|---|---|
| `authSession: 500 PROVISIONING_ERROR when provisionIdentity throws; no Set-Cookie` | Stub throws → 500 PROVISIONING_ERROR; `res._cookies.length === 0` |
| `authSession: 500 SESSION_CREATE_ERROR when createSession throws; no Set-Cookie` | Stub throws → 500 SESSION_CREATE_ERROR; `res._cookies.length === 0` |

---

### Group 8 — Set-Cookie attributes and lifetime alignment (3 tests)

| Test name | Assertion |
|---|---|
| `authSession: Set-Cookie name is __session and value equals rawToken` | `res._cookies[0].name === '__session'`; `res._cookies[0].val === RAW_TOKEN` |
| `authSession: Set-Cookie has HttpOnly Secure SameSite=Strict Path=/` | `cookieOpts.httpOnly === true`; `cookieOpts.secure === true`; `cookieOpts.sameSite === 'strict'`; `cookieOpts.path === '/'` |
| `authSession: cookie maxAge equals sessionLifetimeMs resolved from opts` | Inject `opts.sessionLifetimeMs = 7 * 24 * 60 * 60 * 1000`; capture `maxAge` in `createSession` opts and cookie opts; assert both equal `7 * 24 * 60 * 60 * 1000` |

---

### Group 9 — Data flow (3 tests)

| Test name | Assertion |
|---|---|
| `authSession: firebase_uid from tokenClaims passed to createSession` | Capture `claims.firebase_uid` inside createSession stub; assert equals `TOKEN_CLAIMS.uid` |
| `authSession: ip:null passed to createSession regardless of req.ip` | `req.ip = '1.2.3.4'`; capture `claims.ip`; assert `claims.ip === null` |
| `authSession: same now value passed to provisionIdentity and createSession` | Capture `now` from both stubs; assert `deepEqual(nowFromProvision, nowFromCreate)`; both equal `NOW` |

---

### Group 10 — Post-persistence cookie failure (1 test)

| Test name | Assertion |
|---|---|
| `authSession: 500 COOKIE_SET_FAILED if res.cookie throws after createSession succeeds` | Override `res.cookie` to throw; assert createSession was called (session committed); assert 500 COOKIE_SET_FAILED |

---

### Group 11 — Idempotency (2 tests)

| Test name | Assertion |
|---|---|
| `authSession: repeated login with same UID returns same app_user_id and is_new:false` | provisionIdentity stub returns `{ app_user_id: APP_USER_ID, is_new: false }`; assert response body matches |
| `authSession: createSession called exactly once per request` | Two independent `run()` calls; each increments a counter in the createSession stub exactly once |

---

### Updated total: 27 tests (287 regression + 27 S4)

**Regression gate line for S4:**

```powershell
node --test backend/routes/authSession.test.js
# → 27 tests, 27 pass, 0 fail
```

**Grand total after S4:** 287 + 27 = **314 tests**

---

*Awaiting approval to write code.*

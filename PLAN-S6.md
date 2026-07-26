# PLAN-S6 — Migrate Protected Routes: Bearer → Session Cookie

**Status:** Plan only. No code, no deploy, no dependency install.  
**Prerequisite:** S1–S5 done, 361/361 tests pass.  
**Date written:** 2026-06-24

---

## 1. Goal

Replace `makeVerifyToken` (Bearer/Firebase ID token middleware) with `makeSessionAuthMiddleware` (S3 `__session` cookie middleware) in all three protected route factories. After S6, callers must hold a valid `__session` cookie obtained via `POST /api/auth/session` (S4). Bearer tokens are no longer accepted by these routes.

---

## 2. Current protected routes using Bearer auth

### 2.1 Route inventory

| Route | File | Middleware | Sets |
|---|---|---|---|
| `POST /profiles/:profileId/free-answer` | `backend/routes/freeAnswer.js` | `makeVerifyToken(firebaseAuth)` | `req.auth = { uid }` |
| `POST /profiles/:profileId/question-answer` | `backend/routes/paidAnswer.js` | `makeVerifyToken(firebaseAuth)` | `req.auth = { uid }` |
| `POST /checkout/promo` | `backend/routes/promoCheckout.js` | `makeVerifyToken(firebaseAuth)` | `req.auth = { uid }` |

### 2.2 Current `makeVerifyToken` behavior

```
Authorization: Bearer <idToken>
  → missing/non-Bearer → 401 { error: 'MISSING_TOKEN' }
  → verifyIdToken fails (auth/* code) → 401 { error: 'INVALID_TOKEN', code: '<firebase-code>' }
  → verifyIdToken fails (other) → 500 { error: 'AUTH_SERVICE_ERROR' }
  → success → req.auth = { uid: decoded.uid }, next()
```

The `code` field in `INVALID_TOKEN` responses leaks Firebase internal error codes to clients. Session auth does not have this leak.

### 2.3 Routes NOT using Bearer (no change in S6)

All other routes in `server.js` are unauthenticated (`/api/astro/ziwei`, `/api/reading/generate`, `/api/janova/face-read`, `/api/land/*`, `/api/house/*`, `/api/almanac/*`, webhooks, etc.). These are out of scope.

---

## 3. Target: `makeSessionAuthMiddleware` interface

From `backend/middleware/sessionAuth.js` (S3):

```
Cookie: __session=<rawToken>
  → missing cookie → 401 { error: 'MISSING_SESSION' }
  → duplicate __session cookie → 401 { error: 'INVALID_SESSION_COOKIE' }
  → getSession throws INVALID_SESSION → 401 { error: 'INVALID_SESSION' }
  → getSession throws SESSION_REVOKED → 401 { error: 'SESSION_REVOKED' }
  → getSession throws SESSION_EXPIRED → 401 { error: 'SESSION_EXPIRED' }
  → session data corrupt → 500 { error: 'SESSION_DATA_INVALID' }
  → other error → 500 { error: 'INTERNAL_ERROR' }
  → success → req.auth = { uid: firebase_uid, app_user_id, session_id }
               touchSession fire-and-forget (non-blocking)
               next()
```

`makeSessionAuthMiddleware(db, opts)` — `db` is the Firestore instance. `opts` can inject `getSession`, `touchSession`, `getNow` for testing.

---

## 4. `req.auth.uid` backward compatibility

This is the critical compatibility question. Both middlewares set `req.auth.uid`:

```
makeVerifyToken   → req.auth = { uid: decoded.firebase_uid }
makeSessionAuth   → req.auth = { uid: session.firebase_uid,   ← SAME field, SAME value
                                 app_user_id: ...,
                                 session_id: ... }
```

**All three routes read only `req.auth.uid`:**
- `freeAnswer.js:34`: `const uid = req.auth.uid;`
- `paidAnswer.js:37`: `const uid = req.auth.uid;`
- `promoCheckout.js:30`: `const uid = req.auth.uid;`

**`makeOwnershipChecker(db)`** queries `users/{uid}/profiles/{profileId}` — uses `uid` only. ✓  
**`checkEntitlement(db, uid, ...)`** (paidAnswer) — uses `uid` only. ✓  
**`redeemPromo(db, { uid, profileId })`** (promoCheckout) — uses `uid` only. ✓

The `uid` value is the Firebase UID in both cases (Bearer: from the decoded ID token; cookie: `session.firebase_uid` written at login by `provisionIdentity`). They are the same value for the same user. **No route logic changes needed beyond the middleware swap.**

---

## 5. Files that change

### 5.1 Route files (3 files modified)

**`backend/routes/freeAnswer.js`**  
**`backend/routes/paidAnswer.js`**  
**`backend/routes/promoCheckout.js`**

Each file needs:

1. **Import change:** remove `makeVerifyToken` from `'../middleware/auth'`; add `makeSessionAuthMiddleware` from `'../middleware/sessionAuth'`

2. **Factory signature change:** add `opts = {}` parameter to `makeRouter`; `firebaseAuth` is still accepted (server.js passes it) but no longer used:
   ```js
   // Before:
   function makeRouter({ db, firebaseAuth, callDeepSeekForQuestion }) {
     const verifyToken = makeVerifyToken(firebaseAuth);
   
   // After:
   function makeRouter({ db, firebaseAuth, callDeepSeekForQuestion, opts = {} }) {
     const sessionAuth = opts.sessionAuth ?? makeSessionAuthMiddleware(db, opts);
   ```
   `firebaseAuth` is kept in the destructure for server.js compatibility (no server.js change). It is simply unused.

3. **Route handler change:** replace `verifyToken` with `sessionAuth` as the middleware argument:
   ```js
   // Before:
   router.post('/profiles/:profileId/free-answer', verifyToken, async (req, res) => {
   
   // After:
   router.post('/profiles/:profileId/free-answer', sessionAuth, async (req, res) => {
   ```

4. **`opts.sessionAuth` injection point** allows tests to pass a stub middleware directly, bypassing the real session lookup. This is the same factory injection pattern used throughout the codebase.

### 5.2 Test files (3 files modified)

**`backend/routes/freeAnswer.test.js`**  
**`backend/routes/paidAnswer.test.js`**  
**`backend/routes/promoCheckout.test.js`**

For each file:

**a) Test app construction:** inject a stub sessionAuth so happy-path tests don't need a session in the db:
```js
// Before:
const mockAuth = { verifyIdToken: async () => ({ uid: UID }) };
function makeTestApp(db, ...) {
  const router = makeRouter({ db, firebaseAuth: mockAuth, ... });
  ...
}

// After:
const stubSessionAuth = (req, _res, next) => {
  req.auth = { uid: UID, app_user_id: 'app-' + UID, session_id: 'sess-test' };
  next();
};
function makeTestApp(db, ...) {
  const router = makeRouter({ db, opts: { sessionAuth: stubSessionAuth }, ... });
  ...
}
```

`mockAuth` is removed. `Authorization: Bearer test-token` header in the test request helper is removed (no longer needed; the stub bypasses auth entirely). All existing happy-path tests continue to pass unchanged since `req.auth.uid === UID` in both cases.

**b) Auth failure test(s):** updated to use session cookie semantics, using the REAL middleware (no stub). These tests call `makeRouter` without `opts.sessionAuth` and omit the cookie:

| Route | Before | After |
|---|---|---|
| freeAnswer | 1 test: `"missing Bearer token → 401"` | 1 test: `"missing __session cookie → 401 MISSING_SESSION"` |
| paidAnswer | 1 test: `"missing Bearer token → 401"` | 1 test: `"missing __session cookie → 401 MISSING_SESSION"` |
| promoCheckout | 2 tests: `"no auth token → 401"`, `"invalid token → 401"` | 2 tests: `"no __session cookie → 401 MISSING_SESSION"`, `"duplicate __session cookie → 401 INVALID_SESSION_COOKIE"` |

For the real-middleware tests, `makeRouter` needs a real `db` with `SESSION_HASH_KEY` set — OR inject `getSession` via `opts` directly:
```js
// Option: use opts to inject getSession that throws INVALID_SESSION:
makeRouter({ db, opts: {
  sessionHashKey: 'test-key',
  getSession: async () => { throw Object.assign(new Error(), { code: 'SESSION_REVOKED' }); },
  touchSession: async () => {},
}, ... })
```

This avoids needing a real session doc in the db for error-path tests, consistent with the pattern established in `sessionAuth.test.js` and `authSession.test.js`.

### 5.3 Files that do NOT change

| File | Reason |
|---|---|
| `backend/middleware/auth.js` | Kept unchanged — `makeVerifyToken` may be needed for server-to-server, admin tools, or future internal routes. Do NOT delete. |
| `backend/middleware/auth.test.js` | 9 tests unchanged — they test `makeVerifyToken` in isolation, which still ships as code. |
| `backend/middleware/sessionAuth.js` | Already updated in S5 (exports `extractSessionCookie`). No change. |
| `backend/middleware/sessionAuth.test.js` | 20 tests unchanged. |
| `backend/server.js` | No change. Still passes `{ db, firebaseAuth: admin.auth() }` to all route factories — `firebaseAuth` is accepted but unused for auth after S6. |
| `backend/services/*` | All unchanged. |
| `backend/routes/authSession.js` | Unchanged. |
| `backend/routes/authSession.test.js` | Unchanged. |

---

## 6. Error mapping / client contract risks

### 6.1 Error code delta (breaking change for API clients)

| Scenario | Bearer response (before S6) | Session response (after S6) |
|---|---|---|
| No credential sent | `401 { error: 'MISSING_TOKEN' }` | `401 { error: 'MISSING_SESSION' }` |
| Bad/expired credential | `401 { error: 'INVALID_TOKEN', code: 'auth/...' }` | `401 { error: 'INVALID_SESSION' \| 'SESSION_REVOKED' \| 'SESSION_EXPIRED' }` |
| Firebase/session internal error | `500 { error: 'AUTH_SERVICE_ERROR' }` | `500 { error: 'INTERNAL_ERROR' \| 'SESSION_DATA_INVALID' }` |
| Duplicate cookies | N/A | `401 { error: 'INVALID_SESSION_COOKIE' }` |

The `code` field on `INVALID_TOKEN` responses (which leaks Firebase error codes like `auth/id-token-expired`) disappears entirely — this is a security improvement but a contract change if any client checks `body.code`.

### 6.2 Auth mechanism change (breaking change for callers)

After S6, callers must:
1. Call `POST /api/auth/session` with a Firebase ID token → server sets `__session` cookie
2. All subsequent API calls must send the cookie: `credentials: 'include'` in `fetch()`, or automatic cookie handling in native clients
3. Stop sending `Authorization: Bearer` headers to these routes

The current frontend (`frontend/public/index.html`) sends Bearer tokens for these routes. **It will break after S6** until the frontend is updated in Step 8. This is acceptable because:
- The app is not deployed (as documented in SESSION_HANDOFF.md)
- Local dev testing will require completing the session login flow before calling these routes
- Dev mode (`?dev=1`) does not call these routes in its current form

### 6.3 Recommendation: clean cut-over (no dual-auth)

**No dual-auth shim** (no "try cookie, fall back to Bearer") for S6. Reasons:
- App is not in production; no real users affected
- Dual-auth increases code surface and test complexity for a temporary state
- Bearer fallback would need its own test coverage
- The gap (broken frontend) is intentional and documents exactly what Step 8 must fix

If a dual-auth window is needed (e.g., staged rollout), it is a separate decision and can be added as S6.5.

### 6.4 Session expiry semantics change

| Property | Bearer token | `__session` cookie |
|---|---|---|
| Expiry | ~1 hour (Firebase default) | `SESSION_LIFETIME_MS` default = 30 days |
| Revocable before expiry | Yes (Firebase revoke) | Yes (`DELETE /api/auth/session` or `revokeSession`) |
| Server-side state | None | Firestore `sessions/{id}` doc |
| Refresh without re-auth | No | `POST /api/auth/session/rotate` |

Longer sessions reduce re-auth friction but require the revoke/rotate infrastructure (already built in S4–S5).

---

## 7. Rollback strategy

S6 is a 3-file route change with no schema migrations and no new dependencies. Rollback is a 3-file revert:

1. In `freeAnswer.js`, `paidAnswer.js`, `promoCheckout.js`:
   - Re-import `makeVerifyToken` from `'../middleware/auth'`
   - Remove `makeSessionAuthMiddleware` import
   - Replace `sessionAuth` with `verifyToken = makeVerifyToken(firebaseAuth)` in the factory
   - Remove `opts = {}` from the factory signature (or leave it harmlessly)

2. In `freeAnswer.test.js`, `paidAnswer.test.js`, `promoCheckout.test.js`:
   - Restore `mockAuth` and `Authorization: Bearer test-token` in the test request helper
   - Restore the 1–2 Bearer auth failure tests

3. Run regression: 361/361 must pass.

No Firestore schema changes → no data migration to undo.  
No new environment variables → no env cleanup.  
`auth.js` was never deleted → immediately available.

---

## 8. Test count

| File | Current tests | Tests changing | Delta | After S6 |
|---|---|---|---|---|
| `freeAnswer.test.js` | 9 | 1 updated | 0 | 9 |
| `paidAnswer.test.js` | 15 | 1 updated | 0 | 15 |
| `promoCheckout.test.js` | 15 | 2 updated | 0 | 15 |
| All other test files | 322 | 0 | 0 | 322 |
| **Total** | **361** | **4 updated** | **0** | **361** |

No tests are added or removed. Four existing auth failure tests are updated to use cookie semantics instead of Bearer semantics. All happy-path tests are structurally unchanged (stub auth injected; only the test app construction changes).

---

## 9. Regression command

Unchanged from S5:

```powershell
node --test backend/middleware/auth.test.js backend/middleware/ownership.test.js backend/services/freeAnswerService.test.js backend/routes/freeAnswer.test.js scripts/seed-products.test.js scripts/seed-questions.test.js backend/services/entitlementService.test.js backend/services/paidAnswerService.test.js backend/routes/paidAnswer.test.js backend/services/grantService.test.js backend/services/promoService.test.js backend/routes/promoCheckout.test.js scripts/seed-promos.test.js backend/services/authIdentityService.test.js backend/services/sessionService.test.js backend/middleware/sessionAuth.test.js backend/routes/authSession.test.js
# → 361 tests, 361 pass, 0 fail
```

---

## 10. Implementation checklist (for the coding session)

In order, within a single session:

- [ ] `backend/routes/freeAnswer.js` — import swap, factory opts, middleware swap
- [ ] `backend/routes/paidAnswer.js` — same
- [ ] `backend/routes/promoCheckout.js` — same
- [ ] `backend/routes/freeAnswer.test.js` — stub sessionAuth in test app; update 1 auth test
- [ ] `backend/routes/paidAnswer.test.js` — stub sessionAuth in test app; update 1 auth test
- [ ] `backend/routes/promoCheckout.test.js` — stub sessionAuth in test app; update 2 auth tests
- [ ] Run S6 affected tests only (freeAnswer + paidAnswer + promoCheckout) — must pass
- [ ] Run full regression (361 tests) — must pass
- [ ] Update `SESSION_HANDOFF.md` — S6 complete, 361 tests, next = S7 PLAN

---

## 11. What S6 does NOT cover

| Topic | Status |
|---|---|
| Frontend cookie integration (`credentials: 'include'`, drop Bearer) | **Step 8** |
| `DELETE /api/auth/session` call from frontend on logout | **Step 8** |
| Stripe/ZaloPay webhook auth | **Step 7** (webhooks use signature verification, not session cookies) |
| Admin dashboard auth | **Out of scope** |
| `POST /api/users/:userId/profile` (unauthenticated in server.js) | Out of scope — unprotected by design (legacy) |
| `GET /api/users/:userId/latest-reading` (unauthenticated in server.js) | Out of scope — unprotected by design (legacy) |
| `auth.js` deletion | Do NOT delete — keep for possible future use |

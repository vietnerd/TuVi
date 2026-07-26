# S2 Implementation Plan — sessionService
**Status:** AWAITING APPROVAL — Do not write code until approved  
**Date:** 2026-06-20  
**Scope:** S2 only. S3 and beyond are explicitly out of scope.

---

## Gate 1 — Decisions Required Before S2

Both decisions are classified B ("must decide before the slice that first uses the result")
in the design. They must be confirmed before S2 is approved.

| ID | Decision | Proposed default | Why it blocks S2 |
|---|---|---|---|
| **D1** | Session absolute lifetime | 30 days (`2_592_000_000` ms) | Sets `expires_at` in session doc; also `Max-Age` on the cookie (cookie is set in S4, not S2) |
| **D2** | Session inactivity expiry | **Disabled for Phase A** | Determines whether `rotateSession` is also triggered on inactivity; disabling simplifies S2 scope |

**Proposed resolution:**

- **D1:** Inject via `opts.sessionLifetimeMs`; default reads `parseInt(process.env.SESSION_LIFETIME_MS)`, falling back to `30 * 24 * 60 * 60 * 1000`. Tests always inject explicitly.
- **D2:** Phase A does not implement inactivity expiry. `touchSession` updates `last_active_at` for audit purposes only — it does not extend `expires_at`. If D2 is enabled in a future phase, that is an additive change to the middleware (S3), not to S2.

**If no response is received before S2 is approved, the proposed defaults above stand.**

---

## Environment Variables Introduced in S2

| Variable | Purpose | Test treatment |
|---|---|---|
| `SESSION_HASH_KEY` | HMAC-SHA256 key: `rawCookie → session_id` | Inject as `opts.sessionHashKey = 'test-session-key'` |
| `AUDIT_HMAC_KEY` | HMAC-SHA256 key: `ip → ip_hmac` in session doc | Inject as `opts.auditHmacKey = 'test-audit-key'` |
| `SESSION_LIFETIME_MS` | Optional override for session absolute lifetime | Inject as `opts.sessionLifetimeMs = LIFETIME_MS` fixture constant |

Neither key appears as a real value in any test fixture. `.env.example` is updated
with stub entries. No other existing file is touched.

---

## Production Blockers (Carried Forward — None New in S2)

All four blockers from PLAN-S1 carry forward unchanged. S2 adds no new ones.

**Index note (not a blocker for S2):**  
`revokeAllSessions` requires a composite Firestore index (`app_user_id ASC, revoked ASC`)
on the `sessions` collection. This index must be added to `firestore.indexes.json`
and deployed before S9 (admin-revoke route) is called in production. It is not
needed for S2 itself; the in-memory mock does not require it.

---

## S2 Scope

**New files (2):**
- `backend/services/sessionService.js`
- `backend/services/sessionService.test.js`

**One change to an existing file:**
- `.env.example` — add `SESSION_HASH_KEY=` and `AUDIT_HMAC_KEY=` stub lines (no values)

**Files not touched in S2:**
- `backend/server.js` — S4 wires session routes
- `backend/middleware/` — S3 adds session auth middleware
- `backend/services/authIdentityService.js` / `.test.js` — unchanged
- `firestore.rules`, `firestore.indexes.json` — production blockers; reviewed separately
- All 13 existing test files — 182 tests must pass unchanged

---

## Observed Codebase Conventions (Same as S1)

All conventions from PLAN-S1 §Observed Codebase Conventions apply without change.

**Additional HMAC pattern (from `node:crypto`):**
```javascript
crypto.createHmac('sha256', key).update(value, 'utf8').digest('hex')
```

---

## Firestore Paths Used by S2

| Collection | Document ID | Access in S2 |
|---|---|---|
| `sessions` | `HMAC-SHA256(rawCookie, SESSION_HASH_KEY)` | set, get, update, batch update, collection query |

No other collection is read or written.

---

## `sessionService.js` — Exports and Algorithm

### Exported constant

```javascript
const DEBOUNCE_MS = 5 * 60 * 1000;   // 5 minutes; injectable per-call via opts.debounceMs
```

---

### `makeRawToken(opts = {})`

Pure function. Returns `base64url(crypto.randomBytes(32))` — 43-character opaque string.

```
opts.generateBytes   — default: () => crypto.randomBytes(32)
```

Injectable for deterministic tests. The returned string must not resemble a JWT
(no two `.` characters at fixed positions).

---

### `makeSessionId(rawToken, opts = {})`

Pure function. Returns `HMAC-SHA256(rawToken, SESSION_HASH_KEY)` as 64-char hex.
This is the Firestore document ID for `sessions/{session_id}`.

```
opts.sessionHashKey  — default: process.env.SESSION_HASH_KEY
```

---

### `hashIp(ip, opts = {})`

Pure function. Returns `HMAC-SHA256(ip, AUDIT_HMAC_KEY)` as 64-char hex.
Returns `null` if `ip` is falsy.

```
opts.auditHmacKey    — default: process.env.AUDIT_HMAC_KEY
```

HMAC is required (not plain SHA-256): IPv4 has ~4 billion addresses, making
SHA-256 rainbow tables feasible. HMAC with a server secret is not reversible
without the key.

---

### `createSession(db, claims, opts = {})`

Creates a new session document. Uses a direct `set()` — no transaction needed
because the session ID is derived from `crypto.randomBytes(32)`, making collision
probability negligible.

**`claims`:** `{ firebase_uid, app_user_id, ip, userAgent, now }`  
- `ip` — raw IP string; stored as HMAC, never raw; `null` if unknown  
- `userAgent` — raw user-agent; `null` if absent  
- `now` — caller-supplied `Date`

**`opts`:**
- `generateRawToken` — default: `makeRawToken`
- `sessionHashKey`
- `auditHmacKey`
- `sessionLifetimeMs` — default: `parseInt(process.env.SESSION_LIFETIME_MS) || 30*24*60*60*1000`

**Algorithm:**
```
rawToken    = opts.generateRawToken()
sessionId   = makeSessionId(rawToken, opts)
expiresAt   = new Date(now.getTime() + sessionLifetimeMs)

await db.collection('sessions').doc(sessionId).set({
  session_id:     sessionId,
  app_user_id,
  firebase_uid,
  created_at:     now,
  expires_at:     expiresAt,
  last_active_at: now,
  rotated_from:   null,
  rotated_to:     null,
  revoked:        false,
  revoked_at:     null,
  revoke_reason:  null,
  ip_hmac:        ip ? hashIp(ip, opts) : null,
  user_agent:     userAgent ?? null,
})

return { rawToken, sessionId }
```

**Returns:** `{ rawToken: string, sessionId: string }`  
The raw token leaves this function and must not be stored anywhere by the callee
other than setting the HTTP cookie.

---

### `getSession(db, rawCookie, now, opts = {})`

Validates a session from a raw cookie value. Throws a coded error on any failure.
S3 middleware catches these errors and maps them to HTTP 401 responses.

**`opts.sessionHashKey`**

**Algorithm:**
```
sessionId  = makeSessionId(rawCookie, opts)
doc        = await db.collection('sessions').doc(sessionId).get()

if !doc.exists:                     throw sessionError('INVALID_SESSION')
data = doc.data()
if data.revoked:                    throw sessionError('SESSION_REVOKED')
if data.expires_at <= now:          throw sessionError('SESSION_EXPIRED')

return data
```

**Returns:** session document data  
**Throws:** `INVALID_SESSION` | `SESSION_REVOKED` | `SESSION_EXPIRED`

Expiry check uses `<=` (not `<`) so a session whose `expires_at` equals `now`
is treated as expired. Caller supplies `now` — not `Date.now()` called internally.

---

### `revokeSession(db, rawCookie, opts = {})`

Revokes a single session with a non-transactional `update()`.
A single-document update is atomic in Firestore.

**`opts`:**
- `reason` — `'logout' | 'rotation' | 'link_event' | 'admin' | 'security'` (required)
- `now` — caller-supplied `Date` (required)
- `sessionHashKey`

**Algorithm:**
```
sessionId  = makeSessionId(rawCookie, opts)
await db.collection('sessions').doc(sessionId).update({
  revoked:       true,
  revoked_at:    opts.now,
  revoke_reason: opts.reason,
})
```

Idempotent: updating an already-revoked document overwrites the same values.
Does not throw if called twice. Caller is responsible for ensuring the document
exists (S5 logout route first validates via `getSession`).

---

### `rotateSession(db, rawCookie, claims, opts = {})`

Atomically revokes the old session and creates a new one.
Required after account linking, unlinking, or password changes.

**`claims`:** `{ ip, userAgent, now }`  
**`opts`:** `generateRawToken`, `sessionHashKey`, `auditHmacKey`, `sessionLifetimeMs`

**Algorithm:**
```
oldSessionId = makeSessionId(rawCookie, opts)
oldRef       = db.collection('sessions').doc(oldSessionId)

return db.runTransaction(async (tx) => {
  oldDoc = await tx.get(oldRef)

  // Pre-write guards — throw is safe; no writes scheduled yet:
  if !oldDoc.exists:                    throw sessionError('INVALID_SESSION')
  if oldDoc.data().revoked:             throw sessionError('SESSION_REVOKED')
  if oldDoc.data().expires_at <= now:   throw sessionError('SESSION_EXPIRED')

  newRawToken  = opts.generateRawToken()
  newSessionId = makeSessionId(newRawToken, opts)
  newRef       = db.collection('sessions').doc(newSessionId)
  expiresAt    = new Date(now.getTime() + sessionLifetimeMs)

  tx.update(oldRef, {
    revoked:       true,
    revoked_at:    now,
    revoke_reason: 'rotation',
    rotated_to:    newSessionId,
  })

  tx.set(newRef, {
    session_id:     newSessionId,
    app_user_id:    oldDoc.data().app_user_id,
    firebase_uid:   oldDoc.data().firebase_uid,
    created_at:     now,
    expires_at:     expiresAt,
    last_active_at: now,
    rotated_from:   oldSessionId,
    rotated_to:     null,
    revoked:        false,
    revoked_at:     null,
    revoke_reason:  null,
    ip_hmac:        claims.ip ? hashIp(claims.ip, opts) : null,
    user_agent:     claims.userAgent ?? null,
  })

  return { rawToken: newRawToken, sessionId: newSessionId }
})
```

**Returns:** `{ rawToken, sessionId }` — the new session  
**Throws before any write:** `INVALID_SESSION` | `SESSION_REVOKED` | `SESSION_EXPIRED`

---

### `touchSession(db, rawCookie, now, opts = {})`

Debounced `last_active_at` update. Reads the session doc and skips the write
if the doc is fresh. Used by S3 middleware on every authenticated request.

**`opts`:**
- `sessionHashKey`
- `debounceMs` — default: `DEBOUNCE_MS` (5 minutes)

**Algorithm:**
```
sessionId  = makeSessionId(rawCookie, opts)
doc        = await db.collection('sessions').doc(sessionId).get()

if !doc.exists: return false

data       = doc.data()
staleness  = now.getTime() - data.last_active_at.getTime()
if staleness <= (opts.debounceMs ?? DEBOUNCE_MS): return false

await db.collection('sessions').doc(sessionId).update({ last_active_at: now })
return true
```

**Returns:** `boolean` — `true` if write occurred, `false` if skipped or not found.

---

### `revokeAllSessions(db, app_user_id, opts = {})`

Revokes all non-revoked sessions for an `app_user_id`. Uses a batch write.
Multiple batches (for > 500 sessions) are not atomic across each other — this
is explicitly acceptable per the design (§7.5).

**`opts`:**
- `reason` — revoke_reason value (required)
- `now` — caller-supplied `Date` (required)

**Algorithm:**
```
snapshot = await db.collection('sessions')
  .where('app_user_id', '==', app_user_id)
  .where('revoked', '==', false)
  .get()

docs = snapshot.docs
let revokedCount = 0

// Process in chunks of 500 (Firestore batch limit):
for (let i = 0; i < docs.length; i += 500) {
  const chunk = docs.slice(i, i + 500)
  const batch = db.batch()
  for (const doc of chunk) {
    batch.update(doc.ref, { revoked: true, revoked_at: opts.now, revoke_reason: opts.reason })
  }
  await batch.commit()
  revokedCount += chunk.length
}

return { revokedCount }
```

**Returns:** `{ revokedCount: number }`

---

## `sessionService.test.js` — Test Specification

**Test runner:** `node --test backend/services/sessionService.test.js`  
**Mock:** `makeMemoryDb()` — reproduced in this file (not imported from another module).

**Two extensions to the standard mock pattern:**

1. `batch()` method (for `revokeAllSessions`):
```javascript
batch() {
  const ops = [];
  const b = {
    update: (ref, data) => { ops.push({ type: 'update', ref, data }); return b; },
    set:    (ref, data, opts) => { ops.push({ type: 'set', ref, data, opts }); return b; },
    commit: async () => {
      for (const op of ops) {
        if (op.type === 'set') await op.ref.set(op.data, op.opts);
        else                   await op.ref.update(op.data);
      }
    },
  };
  return b;
},
```

2. `ref` field in collection `get()` result docs (for `revokeAllSessions`):
```javascript
// Inside makeColRef.get():
docs.push({
  id:   k.slice(prefix.length),
  ref:  makeDocRef(k),           // ← added for batch.update(doc.ref, ...)
  data: () => ({ ...v }),
});
```

---

### Fixture constants

```javascript
const NOW         = new Date('2026-06-20T12:00:00Z');
const S_KEY       = 'test-session-key';
const A_KEY       = 'test-audit-key';
const LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;   // 30 days
const DEBOUNCE_MS = 5 * 60 * 1000;               // 5 minutes

const BASE_CLAIMS = {
  firebase_uid: 'firebase-uid-A',
  app_user_id:  'app-user-uuid-1',
  ip:           '1.2.3.4',
  userAgent:    'Mozilla/5.0 Test',
  now:          NOW,
};

// Shared opts injected in every call to avoid process.env dependency:
const OPTS = { sessionHashKey: S_KEY, auditHmacKey: A_KEY, sessionLifetimeMs: LIFETIME_MS };
```

---

### Group 1 — Pure helpers (6 tests)

| Test name | Assertion |
|---|---|
| `makeSessionId: same rawToken and key produce same session_id` | Two calls → `===` |
| `makeSessionId: different tokens produce different session_ids` | Different tokens → different ids |
| `makeSessionId: result is 64-char lowercase hex` | `/^[0-9a-f]{64}$/.test(id)` |
| `makeSessionId: HMAC result differs from plain SHA-256 of same token` | Proves key is applied; `makeSessionId(t, opts) !== sha256(t)` |
| `makeRawToken: returns string of exactly 43 characters` | `typeof s === 'string' && s.length === 43` |
| `makeRawToken: successive calls return different values` | `makeRawToken() !== makeRawToken()` |

*Invariant covered: I7 — session_id is HMAC, not plain hash; raw token is not JWT-shaped.*

---

### Group 2 — `createSession` (7 tests)

| Test name | Assertion |
|---|---|
| `createSession: returns rawToken and sessionId` | Both non-empty strings |
| `createSession: session_id in Firestore equals makeSessionId(rawToken)` | `db._store.get('sessions/'+sessionId).session_id === makeSessionId(rawToken, opts)` |
| `createSession: raw token not stored in any Firestore field` | No value in the doc object-spreaded fields equals `rawToken` |
| `createSession: doc has all required schema fields with correct values` | All fields present; `revoked===false`, `rotated_from===null`, `rotated_to===null`, `revoke_reason===null` |
| `createSession: expires_at equals now + sessionLifetimeMs` | `doc.expires_at.getTime() === NOW.getTime() + LIFETIME_MS` |
| `createSession: ip_hmac is HMAC of ip — not the raw ip string` | `doc.ip_hmac === hashIp('1.2.3.4', opts)` AND `doc.ip_hmac !== '1.2.3.4'` |
| `createSession: rawToken is not a JWT` | `rawToken.split('.').length !== 3` |

*Invariants covered: I7 (HMAC stored, opaque), I8 (raw token never in Firestore).*

---

### Group 3 — `getSession` (5 tests)

| Test name | Assertion |
|---|---|
| `getSession: returns session data for valid non-expired non-revoked session` | Returned object deep-equals doc data |
| `getSession: INVALID_SESSION when session not found` | `assert.rejects` → `{ code: 'INVALID_SESSION' }` |
| `getSession: SESSION_REVOKED when doc.revoked is true` | Seed doc with `revoked: true`; assert.rejects → `{ code: 'SESSION_REVOKED' }` |
| `getSession: SESSION_EXPIRED when expires_at <= now` | Seed doc with `expires_at: NOW`; call with `now = NOW`; assert.rejects → `{ code: 'SESSION_EXPIRED' }` |
| `getSession: uses injected now — boundary: one millisecond before expiry succeeds` | `expires_at = NOW`; call with `now = new Date(NOW.getTime() - 1)` → succeeds |

*Invariant covered: I7 (c) — tampered cookie changes the session_id lookup path → INVALID_SESSION.*

---

### Group 4 — `revokeSession` (3 tests)

| Test name | Assertion |
|---|---|
| `revokeSession: sets revoked=true with correct reason and revoked_at` | After call: `doc.revoked===true`, `doc.revoke_reason==='logout'`, `doc.revoked_at===NOW` |
| `revokeSession: idempotent — second call does not throw` | Seed already-revoked doc; call again; no throw; `revoked` still `true` |
| `revokeSession: does not overwrite unrelated fields` | Capture `app_user_id`, `firebase_uid`, `expires_at` before call; same after |

---

### Group 5 — `rotateSession` (8 tests)

| Test name | Assertion |
|---|---|
| `rotateSession: returns new rawToken and sessionId, different from old` | `newRawToken !== oldRawToken`, `newSessionId !== oldSessionId` |
| `rotateSession: old session is marked revoked with reason=rotation` | Old doc: `revoked===true`, `revoke_reason==='rotation'`, `rotated_to===newSessionId` |
| `rotateSession: new session exists in store with correct fields` | All schema fields present; `revoked===false`, `rotated_from===oldSessionId` |
| `rotateSession: new session inherits app_user_id and firebase_uid from old` | `newDoc.app_user_id === oldDoc.app_user_id` |
| `rotateSession: new session expires_at equals now + sessionLifetimeMs` | `newDoc.expires_at.getTime() === NOW.getTime() + LIFETIME_MS` |
| `rotateSession: store has exactly 2 session docs after rotation` | `[...db._store.keys()].filter(k => k.startsWith('sessions/')).length === 2` |
| `rotateSession: INVALID_SESSION (no write) when old session already revoked` | Pre-revoke old; assert.rejects; store unchanged |
| `rotateSession: SESSION_EXPIRED (no write) when old session expired` | Seed expired doc; call with `now > expires_at`; assert.rejects; no new doc |

*Invariants covered: I7 (opaque new token), atomicity of rotation.*

---

### Group 6 — `touchSession` (3 tests)

| Test name | Assertion |
|---|---|
| `touchSession: returns true and updates last_active_at when stale` | Seed session with `last_active_at = new Date(NOW.getTime() - (DEBOUNCE_MS + 1))`; call with `now=NOW`; returns `true`; field updated to `NOW` |
| `touchSession: returns false and does NOT write when within debounce threshold` | Seed session with `last_active_at = NOW`; call with same `now`; returns `false`; field unchanged |
| `touchSession: returns false when session doc not found` | Empty store; returns `false`; no throw |

---

### Group 7 — `revokeAllSessions` (4 tests)

| Test name | Assertion |
|---|---|
| `revokeAllSessions: revokes all non-revoked sessions for app_user` | Seed 3 sessions (same `app_user_id`, `revoked=false`); call; all three have `revoked=true` |
| `revokeAllSessions: returns correct revokedCount` | `result.revokedCount === 3` |
| `revokeAllSessions: does not touch sessions of other app_users` | Seed 1 session for user B; revoke all for user A; user B session: `revoked===false` unchanged |
| `revokeAllSessions: already-revoked sessions excluded from result count` | Seed 2 active + 1 pre-revoked; result.revokedCount === 2; pre-revoked doc unchanged |

---

**Total: 36 tests**

---

## Regression Gate

Before S2 is considered complete:

```powershell
# Regression (182 — all existing tests):
node --test backend/middleware/auth.test.js backend/middleware/ownership.test.js `
  backend/services/freeAnswerService.test.js backend/routes/freeAnswer.test.js `
  scripts/seed-products.test.js scripts/seed-questions.test.js `
  backend/services/entitlementService.test.js backend/services/paidAnswerService.test.js `
  backend/routes/paidAnswer.test.js `
  backend/services/grantService.test.js backend/services/promoService.test.js `
  backend/routes/promoCheckout.test.js scripts/seed-promos.test.js
# → 182 tests, 182 pass, 0 fail

# S2:
node --test backend/services/sessionService.test.js
# → 36 tests, 36 pass, 0 fail
```

---

## What S2 Does NOT Do

- Does not register any route in `server.js`
- Does not add a session middleware (S3)
- Does not set, clear, or read cookies (cookie handling belongs in S4/S5 route layer)
- Does not write `auth_events` (caller responsibility after session commit)
- Does not call `admin.auth()` or `verifyIdToken()` — Firebase token verification is S4
- Does not modify `firestore.rules` or `firestore.indexes.json`
- Does not begin S3 (sessionAuth middleware)

---

*Awaiting approval to write code.*

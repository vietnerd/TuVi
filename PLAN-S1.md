# S1 Implementation Plan — authIdentityService
**Status:** AWAITING APPROVAL — Do not write code until approved  
**Date:** 2026-06-20  
**Scope:** S1 only. S2 and beyond are explicitly out of scope.

---

## D13 Decision Record

**Decision:** Use existing Firebase project `tu-vi-phong-thuy-ee994`.  
**Rationale:** Auth, Firestore, Storage, and Cloud Run already share this project.
No second Admin SDK app. No cross-project identity flow. Future staging may use a
separate project with the same architecture, not a separate auth-only project.  
**Status:** Approved 2026-06-20.

---

## Production Blockers (Recorded — Not Resolved in S1)

These must be resolved before any Step 6.5 code is deployed to production.
S1 does not touch any of them.

| Blocker | Required action before deploy |
|---|---|
| No dev/staging/prod separation | New collections must be developed and tested against the emulator or a non-production project before any production write |
| New collections have no Firestore rules | `firestore.rules` must be extended to cover `app_users`, `auth_identities`, `sessions`, `auth_events`, `link_tokens`, `rate_limits` before any production deployment |
| Firebase Auth providers not configured | OAuth providers (Google, Apple), authorized domains, and email templates must NOT be added to the production Firebase project during S1 |
| `ai-dating-a6513` credential on disk | This file (`ai-dating-a6513-firebase-adminsdk-fbsvc-30dea6c086.json`) must never be referenced in code, never used, never committed. Do not delete or move it as part of this scope. Never print or log its contents. |

---

## Gate 0 — Updated After D13 Approval

- [x] **D13 resolved:** Project confirmed as `tu-vi-phong-thuy-ee994`. Single Admin SDK
  app. No cross-project flow.
- [x] **Architecture approved:** Rev 2.1 accepted.
- [ ] **TTL configuration method confirmed** — before any deployment
- [ ] **Firebase Hosting cookie behavior verified (D15)** — before S3
- [ ] **Deletion obligation acknowledged** — before go-live
- [ ] **Legal review initiated (User-Agent, Firebase UID)** — before go-live
- [ ] **`ALLOWED_REDIRECT_EXACT_PATHS` declared** — Gate B for S6

---

## S1 Scope

**New files (2):**
- `backend/services/authIdentityService.js`
- `backend/services/authIdentityService.test.js`

**Files not touched in S1:**
- `backend/server.js` — S4 wires this service into routes
- `backend/middleware/auth.js` — unchanged
- `backend/middleware/ownership.js` — unchanged
- `firestore.rules` — production blocker; reviewed separately
- `firestore.indexes.json` — currently `{ "indexes": [], "fieldOverrides": [] }`; index
  entries are defined here but the production blocker above applies to deploying them
- All 13 existing test files — 182 tests must pass unchanged

---

## Observed Codebase Conventions (Verified by Reading)

These are not preferences — they are what the existing code does. S1 must match them.

| Convention | Evidence |
|---|---|
| `'use strict';` at top of every JS file | All 6 service/middleware files read |
| CommonJS: `module.exports = { ... }` | All files |
| Factory pattern: dependencies injected as function arguments | `makeVerifyToken(firebaseAuth)`, `makeOwnershipChecker(db)`, `redeemPromo(db, opts)` |
| No external test libraries — `node:test` + `node:assert/strict` only | All test files |
| `const { test } = require('node:test')` + `const assert = require('node:assert/strict')` | All test files |
| UUID from `node:crypto`: `const { randomUUID } = require('node:crypto')` | `freeAnswerService.js:3`, `promoService.js:3` |
| SHA-256 from `node:crypto`: `crypto.createHash('sha256').update(x,'utf8').digest('hex')` | `promoService.js:19` |
| Coded errors: `Object.assign(new Error(code), { code })` | `promoService.js:31` |
| `toMs(val)` helper for Firestore Timestamp / Date / number | `entitlementService.js:51`, `promoService.js:24` |
| In-memory Firestore double: `makeMemoryDb()` with `runTransaction` | `promoService.test.js:10–73` |
| `makeMemoryDb()` stores docs in `Map<path, data>` | `promoService.test.js:11` |
| `db.runTransaction(async (tx) => { ... })` queues writes, commits after callback | `promoService.test.js:56–69` |
| `_store` and `_get` exposed on mock db for assertion | `promoService.test.js:71–72` |
| Test fixtures: `const NOW = new Date(...)` | `grantService.test.js:47`, `promoService.test.js:77` |
| No `console.log` inside service files (only in scripts and server.js) | All service files |
| `now` passed as parameter to service functions (not `Date.now()` called inside) | `writeGrants(tx, db, uid, purchaseId, source, grants, ctx, now)` |

---

## Firestore Paths Used by S1

| Collection | Document ID | Path |
|---|---|---|
| `auth_identities` | `SHA-256('firebase:' + uid)` (64-char hex) | `auth_identities/{identityId}` |
| `app_users` | `randomUUID()` (generated pre-transaction) | `app_users/{app_user_id}` |

These are new top-level collections. No existing collection is read or written.

---

## `authIdentityService.js` — Exports

### `makeIdentityId(uid)`
Pure function. No I/O.  
Returns `SHA-256('firebase:' + uid)` as a 64-char lowercase hex string.  
This is the Firestore document ID for the `auth_identities` collection.

### `provisionIdentity(db, tokenClaims, now)`
Runs a Firestore transaction. Returns `{ app_user_id, is_new }`.

**Parameters:**
- `db` — Firestore instance (injected; matches the `admin.firestore()` instance in server.js)
- `tokenClaims` — object from `admin.auth().verifyIdToken()`. Fields read:
  - `uid` — Firebase UID (string, required)
  - `email` — provider email (string or undefined; stored as `null` if absent)
  - `email_verified` — boolean (required)
  - `name` — display name (string or undefined; stored as `null` if absent)
  - `picture` — avatar URL (string or undefined; stored as `null` if absent)
- `now` — `Date` instance (caller-supplied; not `Date.now()` inside the function)

**Algorithm (no code written until approved):**

```
BEFORE runTransaction:
  identityId = makeIdentityId(tokenClaims.uid)
  app_user_id = randomUUID()          // one UUID per invocation; reused on retry

INSIDE runTransaction callback (may be retried by Firestore; no side effects here):
  identityRef = db.collection('auth_identities').doc(identityId)
  identityDoc = await tx.get(identityRef)

  if identityDoc.exists:
    // Idempotent path — update only mutable fields
    tx.update(identityRef, {
      updated_at:     now,
      email_verified: tokenClaims.email_verified,
      provider_email: tokenClaims.email ?? null,
    })
    return { app_user_id: identityDoc.data().app_user_id, is_new: false }

  // First-time path — create both docs atomically
  appUserRef = db.collection('app_users').doc(app_user_id)
  tx.set(appUserRef, {
    app_user_id,
    display_name:   tokenClaims.name    ?? null,
    avatar_url:     tokenClaims.picture ?? null,
    locale:         null,
    timezone:       null,
    account_status: 'active',
    created_at:     now,
    updated_at:     now,
  })
  tx.set(identityRef, {
    identity_id:      identityId,
    provider:         'firebase',
    provider_subject: tokenClaims.uid,
    app_user_id,
    provider_email:   tokenClaims.email ?? null,
    email_verified:   tokenClaims.email_verified,
    display_name:     tokenClaims.name    ?? null,
    avatar_url:       tokenClaims.picture ?? null,
    created_at:       now,
    updated_at:       now,
  })
  return { app_user_id, is_new: true }

AFTER runTransaction:
  return the result (side effects such as audit events happen here, not inside)
```

**Immutable fields (never updated after creation):**  
`identity_id`, `provider`, `provider_subject`, `app_user_id`, `created_at`,
`display_name` (snapshot at creation time), `avatar_url` (snapshot at creation time).

**Mutable fields (updated on each sign-in):**  
`updated_at`, `email_verified`, `provider_email`.

### `getIdentityByUid(db, uid)`
Non-transactional read. Returns the `auth_identity` document data, or `null` if
not found.  
Used by the linking flow (S8) to check whether a target Firebase UID already has
an `auth_identity` before attempting to link.

```
ref = db.collection('auth_identities').doc(makeIdentityId(uid))
doc = await ref.get()
return doc.exists ? doc.data() : null
```

---

## `authIdentityService.test.js` — Test Specification

**Test runner:** `node --test backend/services/authIdentityService.test.js`  
**Mock:** `makeMemoryDb()` — same pattern as `promoService.test.js`, reproduced in
this file. Not imported from another module; each test file is self-contained.

**Fixture constants (at top of file, following existing convention):**
```
const NOW = new Date('2026-06-20T12:00:00Z')

const CLAIMS_GOOGLE = {
  uid:            'firebase-uid-A',
  email:          'user@gmail.com',
  email_verified: true,
  name:           'Nguyen Van A',
  picture:        'https://lh3.googleusercontent.com/photo.jpg',
}

const CLAIMS_APPLE_RELAY = {
  uid:            'firebase-uid-B',
  email:          'abc123@privaterelay.appleid.com',
  email_verified: true,
  name:           undefined,   // Apple only provides name on first sign-in
  picture:        undefined,
}

const CLAIMS_EMAIL_LINK = {
  uid:            'firebase-uid-C',
  email:          'user@example.com',
  email_verified: true,
  name:           undefined,
  picture:        undefined,
}

const CLAIMS_UNVERIFIED = {
  uid:            'firebase-uid-D',
  email:          'hidden@example.com',
  email_verified: false,
  name:           undefined,
  picture:        undefined,
}
```

---

### Group 1 — `makeIdentityId`

| Test name | Assertion |
|---|---|
| `makeIdentityId: same uid produces same id` | Two calls with same uid return `===` strings |
| `makeIdentityId: different uids produce different ids` | Two calls with different uids return different strings |
| `makeIdentityId: result is 64-char lowercase hex` | `/^[0-9a-f]{64}$/.test(id)` |
| `makeIdentityId: prefixes uid with "firebase:" before hashing` | Verify `SHA-256('firebase:uid-A')` !== `SHA-256('uid-A')`: compute both and assert they differ (documents that `makeIdentityId` is not a plain hash of `uid`) |

*Invariant covered: I6 — provider_subject and its hash are distinct from a naive uid hash.*

---

### Group 2 — `provisionIdentity`: first sign-in (not exists path)

| Test name | Assertion |
|---|---|
| `provisionIdentity: first login returns is_new=true` | `result.is_new === true` |
| `provisionIdentity: first login returns a uuid as app_user_id` | `result.app_user_id` matches UUID v4 pattern |
| `provisionIdentity: creates app_users doc with correct fields` | `db._store.get('app_users/' + result.app_user_id)` has all required fields: `app_user_id`, `display_name`, `avatar_url`, `locale: null`, `timezone: null`, `account_status: 'active'`, `created_at: NOW`, `updated_at: NOW` |
| `provisionIdentity: creates auth_identities doc with correct fields` | `db._store.get('auth_identities/' + identityId)` has: `identity_id`, `provider: 'firebase'`, `provider_subject: uid`, `app_user_id`, `provider_email`, `email_verified`, `display_name`, `avatar_url`, `created_at: NOW`, `updated_at: NOW` |
| `provisionIdentity: identity_id in doc matches makeIdentityId(uid)` | `doc.identity_id === makeIdentityId(CLAIMS_GOOGLE.uid)` |
| `provisionIdentity: provider_subject is the Firebase uid, not the hash` | `doc.provider_subject === 'firebase-uid-A'` (not the 64-char hash) |
| `provisionIdentity: creates exactly 2 documents (app_user + identity)` | `db._store.size === 2` |
| `provisionIdentity: display_name null when tokenClaims.name absent (email-link)` | Using `CLAIMS_EMAIL_LINK`: `doc.display_name === null` |
| `provisionIdentity: avatar_url null when tokenClaims.picture absent` | Using `CLAIMS_EMAIL_LINK`: `doc.avatar_url === null` |

*Invariants covered: I1 (one identity created), I6 (provider_subject immutable as written), I8 (no raw uid used as doc ID).*

---

### Group 3 — `provisionIdentity`: returning user (exists path)

| Test name | Assertion |
|---|---|
| `provisionIdentity: second login returns is_new=false` | `result.is_new === false` |
| `provisionIdentity: second login returns the same app_user_id` | Both results have identical `app_user_id` |
| `provisionIdentity: second login does NOT create new app_user doc` | `db._store.size` unchanged (still 2 docs after second call) |
| `provisionIdentity: second login updates updated_at on identity` | `auth_identity.updated_at` after second call === second `now` argument |
| `provisionIdentity: second login updates email_verified from new claims` | Set up second claims with `email_verified: false`; assert `auth_identity.email_verified === false` |
| `provisionIdentity: second login updates provider_email from new claims` | Set up second claims with different email; assert `auth_identity.provider_email` matches new claims |
| `provisionIdentity: second login does NOT update provider_subject` | `auth_identity.provider_subject` unchanged from first call |
| `provisionIdentity: second login does NOT update display_name (snapshot preserved)` | First call sets `display_name: 'Nguyen Van A'`; second call has no name; `display_name` still `'Nguyen Van A'` |
| `provisionIdentity: second login does NOT modify app_user doc` | `app_users/{id}` fields identical before and after second call (capture before, compare after) |

*Invariants covered: I1 (no new identity created), I6 (provider_subject not updated).*

---

### Group 4 — `provisionIdentity`: sensitive-field handling

| Test name | Assertion |
|---|---|
| `provisionIdentity: Apple relay email stored verbatim` | Using `CLAIMS_APPLE_RELAY`: `auth_identity.provider_email === 'abc123@privaterelay.appleid.com'` |
| `provisionIdentity: email_verified=false stored as-is` | Using `CLAIMS_UNVERIFIED`: `auth_identity.email_verified === false` |
| `provisionIdentity: identity_id is hash of "firebase:uid", not of uid alone` | Assert `auth_identity.identity_id === makeIdentityId(uid)` AND that value !== SHA-256(uid) |

*Invariants covered: I4 (email_verified not altered), I5 (Apple relay stored as-is).*

---

### Group 5 — `provisionIdentity`: idempotent/concurrent outcome

| Test name | Assertion |
|---|---|
| `provisionIdentity: sequential calls for same uid produce one app_user and one identity` | Call twice sequentially on same db; `db._store.size === 2` |
| `provisionIdentity: sequential calls return identical app_user_id` | `result1.app_user_id === result2.app_user_id` |
| `provisionIdentity: UUID generated before runTransaction is reused on exists path` | Inject a UUID factory that counts calls; if second call finds the doc, factory is called once (pre-tx) but the pre-generated UUID is never written; `factory.callCount === 1` after first call, `=== 2` after second call, but `store` has only one app_user with the UUID from call 1 |
| `provisionIdentity: runTransaction failure propagates without partial state` | Make `runTransaction` throw after being called; assert no documents in store |

*Invariant covered: I1 (atomic idempotent outcome under concurrency).*

*Note on concurrency:* The mock `makeMemoryDb().runTransaction` executes callbacks
sequentially in the same process. True concurrent Firestore transaction serialization
is a runtime guarantee not reproducible in process-local tests. The tests above verify
the application-logic branches that produce the idempotent outcome; the runtime
guarantee is documented (not tested) in the code comment.

---

### Group 6 — `getIdentityByUid`

| Test name | Assertion |
|---|---|
| `getIdentityByUid: returns identity data when exists` | Seed store with identity doc; `result` deep-equals doc data |
| `getIdentityByUid: returns null when not found` | Empty store; `result === null` |
| `getIdentityByUid: reads from correct path` | Spy on `db.collection` calls; path used is `auth_identities/{makeIdentityId(uid)}` |

---

## npm Script to Add

```json
"test:auth-identity": "node --test backend/services/authIdentityService.test.js"
```

Added to `package.json` `scripts` block. No other `package.json` changes.

---

## Regression Gate

Before S1 is considered complete:

```powershell
node --test backend/middleware/auth.test.js backend/middleware/ownership.test.js `
  backend/services/freeAnswerService.test.js backend/routes/freeAnswer.test.js `
  scripts/seed-products.test.js scripts/seed-questions.test.js `
  backend/services/entitlementService.test.js backend/services/paidAnswerService.test.js `
  backend/routes/paidAnswer.test.js `
  backend/services/grantService.test.js backend/services/promoService.test.js `
  backend/routes/promoCheckout.test.js scripts/seed-promos.test.js
```
Must report: **182 tests, 182 pass, 0 fail.**

Then:
```powershell
node --test backend/services/authIdentityService.test.js
```
All S1 tests must pass.

---

## What S1 Does NOT Do

- Does not register any route in `server.js`
- Does not initialize a new Firebase Admin SDK app
- Does not read or write `users/{uid}/...` (existing collection)
- Does not modify `firestore.rules` or `firestore.indexes.json`
- Does not configure any Firebase Auth provider
- Does not reference `ai-dating-a6513-firebase-adminsdk-fbsvc-30dea6c086.json`
- Does not begin S2 (sessionService)

---

*Awaiting approval to write code.*

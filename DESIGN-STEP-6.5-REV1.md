# DESIGN — Step 6.5 Revision 1

**Status:** DESIGN ONLY — No code, no Firebase config, no migration, no deploy  
**Date:** 2026-06-20  
**Addresses:** All 10 review points raised against the initial proposal.  
**Format:** Revised sections only. Sections not listed here are unchanged from Rev 0.

---

## Revised §1 — Identity Architecture

### 1A. Firebase UID versus Firebase Sign-In Methods

These are distinct concepts that must not be conflated in the design or the code.

**Firebase UID**  
A stable, opaque identifier assigned by Firebase to a single Firebase user account.
Created on first authentication. Never changes or reused for the lifetime of the
account. This is what `verifyIdToken()` returns as `uid`.

**Firebase sign-in methods (providers)**  
The credentials that may authenticate *to* a given Firebase UID. A single Firebase
UID can have multiple providers linked simultaneously:

```
Firebase UID:  x9Kq2...
  └── Linked providers:
        google.com     ← Google account linked
        apple.com      ← Apple account linked
        emailLink      ← email link enabled
        password       ← password set
```

The claim `firebase.sign_in_provider` in the verified token names which method
was used for *this specific authentication*, not what is permanently linked to
the account. It is ephemeral per-request information, not identity information,
and is NOT stored in `auth_identities`.

**Implication for `auth_identities`:**  
Our collection stores one document per Firebase UID (`provider_subject`). It does
NOT track which Firebase sign-in methods are attached to that UID — Firebase Admin
SDK (`admin.auth().getUser(uid)`) is the authoritative source for that list.
We surface the provider list to the client by calling `getUser` when needed, not
by maintaining a separate copy.

---

### 1B. Firebase-Level vs. Backend-Level Linking — Responsibility Boundary

Two entirely different operations share the word "linking." They must be handled
by different systems.

**Firebase-level linking (Firebase owns; backend is passive)**

A user adds a second sign-in method to their existing Firebase account. The entire
flow occurs in the Firebase SDK.

```
User signs in with Google → Firebase UID A
User runs: linkWithCredential(currentUser, appleCredential)
Result: Firebase UID A now has both google.com and apple.com as providers

Backend effect: on next sign-in via Apple, verifyIdToken still returns uid=A.
The same auth_identity document is found. The same app_user_id is returned.
No backend action is required.
```

Backend must NOT attempt to replicate Firebase-level provider management.
When the client adds or removes a sign-in method via the Firebase SDK,
the backend is unaffected.

**Backend-level linking (backend owns; our link_tokens flow)**

Two separate Firebase UIDs — two separate Firebase accounts — need to be treated
as one application user. This happens when:
- User created an email account (Firebase UID A) then later created a Google
  account (Firebase UID B) without knowing they were separate.
- User lost access to their original provider and re-registered.

```
Firebase UID A → auth_identity → app_user_id X
Firebase UID B → no auth_identity yet
```

After backend linking:

```
Firebase UID A → auth_identity → app_user_id X
Firebase UID B → auth_identity → app_user_id X  (same)
```

The link_tokens flow (§5) handles this case.

**Decision rule for the UI (product decision, not code):**  
Present Firebase-level linking ("Add a sign-in method to this account") for adding
providers to the current Firebase UID. Present backend-level linking ("I have
another account I want to merge") only when the user explicitly reports having
two separate accounts. Do not expose both options in the same flow.

---

## Revised §2 — Schema Confirmation Against Firestore

**Terminology correction applied throughout Rev 1:**  
"Table" → "collection". "Row" → "document". "Unique constraint" → "uniqueness
invariant enforced by Firestore transaction". "Foreign key" → "application-enforced
reference". All schema definitions below use Firestore terminology and capabilities.

**Uniqueness in Firestore:**  
Firestore does not enforce uniqueness. Every uniqueness invariant stated in this
design is enforced by the application using Firestore transactions. A transaction
reads the guard document first; if it already exists, the write is aborted and
the existing value is returned.

**Required Firestore indexes:**  
All indexes must be declared in `firestore.indexes.json` (deployed via `firebase deploy --only firestore:indexes`). None of the new queries below rely on Firestore's
default single-field indexes alone.

---

### Revised §2.2 — `auth_identities/{identity_id}` (Firestore collection)

**Document ID (deterministic):**  
`identity_id = SHA-256('firebase:' + firebase_uid)`, hex-encoded.  
Using a deterministic ID derived from `(provider, provider_subject)` eliminates
the race condition at first-login provisioning (see §4A). Firestore transactions
on this document ID are the sole write-gate.

```
{
  identity_id:      string       // deterministic: SHA-256('firebase:' + uid)
  provider:         'firebase'   // Phase A only value; Phase B may add 'phone'
  provider_subject: string       // Firebase UID — immutable after creation
  app_user_id:      string       // reference to app_users document
  provider_email:   string|null  // from verifyIdToken(); stored verbatim
                                 // may be Apple relay; never used as a lookup key
  email_verified:   boolean      // from verifyIdToken() only; never from client
  display_name:     string|null  // snapshot from token at creation time; not updated
  avatar_url:       string|null  // snapshot from token at creation time; not updated
  created_at:       Timestamp
  updated_at:       Timestamp    // refreshed on each successful sign-in
}
```

**Required Firestore index:**  
Composite: `provider ASC, provider_subject ASC`  
(used in the linking conflict check: "does Firebase UID Y already have an identity?")

**Fields never stored:**  
- Raw Firebase ID token  
- `sign_in_provider` claim (ephemeral; not identity data)  
- Any field from the client request body other than what `verifyIdToken()` returns

**Immutability:**  
`provider`, `provider_subject`, `identity_id`, `app_user_id`, `created_at` are
written once and never updated. `updated_at`, `provider_email`, `email_verified`
are updated on each successful sign-in.

---

### Revised §2.3 — `sessions/{session_id}` (Firestore collection)

**Document ID:**  
`session_id = HMAC-SHA256(raw_cookie_value, SESSION_HASH_KEY)` where
`SESSION_HASH_KEY` is an environment variable distinct from `AUDIT_HMAC_KEY`.
Using HMAC rather than plain SHA-256 prevents precomputation of the session
ID from a stolen raw cookie — an attacker without the server key cannot compute
the Firestore lookup key.

```
{
  session_id:     string          // HMAC-SHA256(raw_cookie, SESSION_HASH_KEY)
  app_user_id:    string
  firebase_uid:   string          // for audit correlation and optional Firebase revocation
  created_at:     Timestamp
  expires_at:     Timestamp       // absolute; D1 decides the duration
  last_active_at: Timestamp       // debounced write (see §7.2)
  rotated_from:   string|null     // previous session_id (audit chain)
  rotated_to:     string|null     // next session_id (set when this session is rotated)
  revoked:        boolean         // default false
  revoked_at:     Timestamp|null
  revoke_reason:  'logout' | 'rotation' | 'link_event' | 'admin' | 'security' | null
  ip_hmac:        string|null     // HMAC-SHA256(raw_ip, AUDIT_HMAC_KEY) — see §2.X
  user_agent:     string|null
}
```

**Raw cookie value:**  
`crypto.randomBytes(32)` → `base64url` encoding → set as cookie value.  
The raw value exists ONLY in the Set-Cookie header and the user's browser.
It is never logged, never stored in Firestore, never appears in any server-side
data structure beyond the transient call frame that hashes it.

**Cookie attributes (non-negotiable):**

```
Set-Cookie: __session=<base64url-value>;
            HttpOnly;
            Secure;
            SameSite=Strict;
            Path=/;
            Max-Age=<D1>
```

`__session` is Firebase Hosting's reserved cookie name — the only cookie name
forwarded through Firebase Hosting's CDN to Cloud Run. See D15 for the scope
of this constraint.

---

### Revised §2.6 — `rate_limits/{key}` (Firestore collection) — Justified

**Why Firestore, not Redis/Memorystore:**

The existing stack is Firestore only. Adding Redis/Memorystore would introduce a
new managed service (billing, VPC, failover configuration) for operations that are
low-frequency by design: email link requests, OTP requests, and login attempts are
user-initiated and conversational, not programmatic hot-path operations.

Firestore rate limiting is viable here because:

1. **Atomic increment via transaction:** Firestore `runTransaction()` guarantees
   the read-then-increment is atomic. There is no TOCTOU gap.
2. **Low contention:** Rate limit documents are keyed by `(email + hash)` or
   `(phone + hash)` — per-user contention, not global. Firestore transactions
   on independent documents do not block each other.
3. **Automatic expiry via TTL policy:** Cloud Firestore's native TTL policy
   (configured in `firestore.indexes.json` on the `expires_at` field) deletes
   expired documents without application code.

```
{
  key:          string       // e.g. 'email_link:HMAC(email)', 'ip_login:HMAC(ip)'
  count:        number
  window_start: Timestamp    // count resets to 0 when now > window_start + window_duration
  last_at:      Timestamp
  expires_at:   Timestamp    // window_start + window_duration + buffer; used by TTL policy
}
```

**Graduation threshold to Redis/Memorystore:**  
If a single rate-limit bucket exceeds 50 concurrent write transactions per second
(Firestore's per-document limit), migrate that bucket to Memorystore. This
threshold is not expected during Phase A or Phase B at current scale.

**Rate limit values:**  
Values are not hardcoded here — they depend on SMS vendor SLA for OTP (see D12)
and baseline traffic measurements. Constants are extracted to environment variables.

---

### New §2.X — `auth_events` Audit Retention and Sensitive-Field Handling

**Retention schedule:**

| Collection | Retention | Mechanism |
|---|---|---|
| `auth_events` | 2 years | Firestore TTL policy on `expires_at` field (set to `created_at + 2yr`) |
| `sessions` (revoked or expired) | 90 days after `revoked_at` or `expires_at` | Firestore TTL policy |
| `link_tokens` (consumed or expired) | 24 hours after `consumed_at` or `expires_at` | Firestore TTL policy |
| `rate_limits` | One window duration after `window_start` | Firestore TTL policy on `expires_at` |
| `app_users`, `auth_identities` | Indefinite (until deletion request) | Manual |

Retention periods are product decisions pending legal/compliance review for the
Vietnamese market. The 2-year figure above is a starting recommendation, not a
final requirement.

**Sensitive-field treatment in `auth_events`:**

| Field | Treatment | Rationale |
|---|---|---|
| IP address | `HMAC-SHA256(raw_ip, AUDIT_HMAC_KEY)` — stored as hex | Plain SHA-256 is reversible for IPv4 (4B-address rainbow table). HMAC with a server secret is not. Allows correlation within our system; prevents external reversal. |
| User agent | Stored as-is | Not PII under current analysis; contains no identifier unique to the user. Review against Vietnamese data protection law before go-live. |
| Email | **Never stored** in auth_events | Available in `auth_identities`; duplicate storage increases exposure surface. |
| Phone | **Never stored** in auth_events | Available in `auth_identities` (Phase B). |
| Firebase UID | Stored as-is | Internal identifier; necessary for revocation correlation; not PII. |
| `app_user_id` | Stored as-is | Internal identifier; necessary for audit correlation. |
| Raw tokens, OTPs, passwords | **Never stored anywhere** in the app database | Firebase owns these representations. |

`AUDIT_HMAC_KEY` and `SESSION_HASH_KEY` are distinct environment variables.
Rotating `AUDIT_HMAC_KEY` invalidates the ability to correlate old IP hashes;
this is acceptable (and desirable after a key compromise).

---

## New §4A — First-Login Provisioning: Atomicity and Idempotency Under Concurrency

**The race condition without protection:**  
Two concurrent requests arrive for the same Firebase UID (e.g., double-submit
or two browser tabs). Both call `verifyIdToken()` successfully, both find no
`auth_identity` document, both attempt to create one → duplicate `app_user`
documents, indeterminate `app_user_id` for this Firebase UID.

**Solution: deterministic document ID + Firestore transaction**

Because `auth_identity_id = SHA-256('firebase:' + firebase_uid)` is deterministic,
both concurrent requests compute the same Firestore document path. Firestore
transactions on the same document are serialized by Firestore automatically.

The provisioning algorithm (conceptual; implementation is S1):

```
function provisionIdentity(uid, tokenClaims):
  identityRef = db.collection('auth_identities')
                  .doc(SHA-256('firebase:' + uid))

  return db.runTransaction(async (tx) => {

    identityDoc = await tx.get(identityRef)

    if identityDoc.exists:
      // Already provisioned — this branch handles the concurrent case.
      // Update updated_at and mutable fields only.
      tx.update(identityRef, {
        updated_at: now(),
        email_verified: tokenClaims.email_verified,
        provider_email: tokenClaims.email ?? null,
      })
      return identityDoc.data().app_user_id   // idempotent return

    // First-ever provisioning path:
    app_user_id = uuid_v4()
    appUserRef = db.collection('app_users').doc(app_user_id)

    tx.set(appUserRef, {
      app_user_id,
      display_name: tokenClaims.name ?? null,
      avatar_url:   tokenClaims.picture ?? null,
      locale:       null,
      timezone:     null,
      account_status: 'active',
      created_at: now(),
      updated_at: now(),
    })

    tx.set(identityRef, {
      identity_id:      SHA-256('firebase:' + uid),
      provider:         'firebase',
      provider_subject: uid,
      app_user_id,
      provider_email:   tokenClaims.email ?? null,
      email_verified:   tokenClaims.email_verified,
      display_name:     tokenClaims.name ?? null,
      avatar_url:       tokenClaims.picture ?? null,
      created_at: now(),
      updated_at: now(),
    })

    return app_user_id
  })
```

**Guarantees provided:**

| Property | How |
|---|---|
| Exactly one `auth_identity` per Firebase UID | Deterministic document ID + transaction serializes concurrent writes |
| Exactly one `app_user` per first login | Both documents created in the same Firestore transaction; either both exist or neither |
| No orphaned `app_user` | `app_user` write is inside the same transaction as the `auth_identity` write |
| Idempotent return | Concurrent losers re-enter the `if exists` branch and get the winning `app_user_id` |
| No duplicate `app_user` | The `app_user_id` UUID is generated inside the transaction only when the `auth_identity` does not yet exist |

**Edge case — transaction max retries exceeded:**  
Firestore transactions retry on contention up to 5 times. If all retries fail
(highly unlikely for a document keyed per-user), return HTTP 503 with
`Retry-After: 1` and log the incident. Do not create a partial record.

---

## Revised §5 — Account Linking

### 5.0 Linking Type Decision (must appear in client UX)

Before entering any linking flow, the client must determine which type of linking
is needed:

```
Q: Does the user want to add a sign-in method to their current Firebase account?
   (e.g., they signed in with Google and want to also use email link)
   → Firebase-level linking via Firebase SDK linkWithCredential()
   → Backend: no action required

Q: Does the user have two separate accounts in this app they want to merge?
   (e.g., email account from 3 months ago + Google account created last week)
   → Backend-level linking via link_tokens flow below
```

The client UI must present these as distinct options with clear language.
Conflating them leads to users inadvertently creating a third Firebase UID.

---

### Revised §5.2 — Link-Token Full Specification

#### Token Properties

| Property | Value |
|---|---|
| Raw token | `crypto.randomBytes(32)`, base64url-encoded, 43 characters |
| Stored in Firestore | `SHA-256(raw_token)` — never the raw value |
| TTL | 15 minutes absolute from `created_at` |
| Binding | `initiator_app_user_id` + `initiator_session_id` (both checked at completion) |
| Use limit | Exactly one successful completion |

#### Updated `link_tokens` Document Schema

```
{
  token_hash:              string     // SHA-256(raw_token)
  initiator_app_user_id:  string     // app_user being linked TO
  initiator_firebase_uid: string     // for audit
  initiator_session_id:   string     // session_id of the session that called /initiate
  created_at:             Timestamp
  expires_at:             Timestamp  // created_at + 15 minutes (absolute)
  consumed:               boolean    // default false
  consumed_at:            Timestamp|null
  consumed_by_uid:        string|null  // Firebase UID of the linked identity (audit)
}
```

#### Atomic One-Time Consumption

Consumption and the linking write occur in a single Firestore transaction:

```
db.runTransaction(async (tx) => {

  tokenRef = db.collection('link_tokens').doc(SHA-256(raw_token))
  tokenDoc = await tx.get(tokenRef)

  // Guard checks (fail fast, no writes):
  if !tokenDoc.exists:           throw NOT_FOUND
  if tokenDoc.consumed:          throw ALREADY_CONSUMED
  if tokenDoc.expires_at < now:  throw EXPIRED
  if tokenDoc.initiator_session_id != current_session.session_id:
                                 throw SESSION_MISMATCH

  // Check target identity is not already linked:
  targetRef = db.collection('auth_identities').doc(SHA-256('firebase:' + target_uid))
  targetDoc = await tx.get(targetRef)
  if targetDoc.exists AND targetDoc.data().app_user_id != initiator_app_user_id:
                                 throw CONFLICT_ALREADY_LINKED

  // All checks passed — write atomically:
  tx.update(tokenRef, {
    consumed: true,
    consumed_at: now(),
    consumed_by_uid: target_uid,
  })
  tx.set(targetRef, {
    identity_id:      SHA-256('firebase:' + target_uid),
    provider:         'firebase',
    provider_subject: target_uid,
    app_user_id:      initiator_app_user_id,
    // ... other fields from target token claims
    created_at: now(),
    updated_at: now(),
  })
})
```

#### Replay Defense Summary

| Attack vector | Defense |
|---|---|
| Intercept raw token, replay before use | `SESSION_MISMATCH`: initiator session must match; attacker has no session |
| Intercept token, replay after use | `ALREADY_CONSUMED` checked atomically; consumed flag set in same transaction as link |
| Enumerate token values | 32 random bytes = 2^256 search space; computationally infeasible |
| Use token after 15 minutes | `EXPIRED` check in transaction |
| Use token from a different session (session fixation) | `SESSION_MISMATCH` check; `initiator_session_id` was embedded at initiate time |
| Race: two concurrent complete requests | Firestore transaction serializes both; second writer sees `consumed=true` and throws `ALREADY_CONSUMED` |
| Initiate link, revoke own session, complete with new session | `SESSION_MISMATCH`: new session has a different `session_id`; link attempt fails; must re-initiate |

---

## Revised §7 — Session & Security

### 7.1 Cookie Specification (Complete)

```
Name:       __session
Value:      base64url(crypto.randomBytes(32))   — 43 characters, opaque
HttpOnly:   true        — not accessible to JavaScript
Secure:     true        — HTTPS only
SameSite:   Strict      — cookie NOT sent on any cross-site request
Path:       /
Max-Age:    <D1 value in seconds>
Domain:     (not set — defaults to exact request host; prevents subdomain sharing)
```

`__session` is the only cookie name forwarded by Firebase Hosting to Cloud Run.
If the app stops using Firebase Hosting as CDN, the cookie name constraint lifts,
but changing the name requires coordinated client + server deployment (see D15).

**What the raw cookie value is and is not:**  
It is an opaque random nonce. It is NOT a JWT, NOT base64-encoded JSON, NOT
a signed token. It has no self-contained claims. Every request that presents it
incurs a Firestore lookup to validate it. That is intentional — revocation is
effective immediately without needing token blocklists.

---

### 7.2 Session Validation — Per-Request (Complete)

```
Middleware (runs before every authenticated route handler):

1. Extract cookie: req.cookies['__session']
   Missing → 401 { error: 'MISSING_SESSION' }

2. Compute: session_id = HMAC-SHA256(cookie_value, SESSION_HASH_KEY)

3. Firestore get: sessions/{session_id}
   Not found → 401 { error: 'INVALID_SESSION' }

4. Check: doc.revoked === false
   Revoked → 401 { error: 'SESSION_REVOKED' }

5. Check: doc.expires_at > now
   Expired → 401 { error: 'SESSION_EXPIRED' }

6. Set: req.auth = {
     uid:          doc.firebase_uid,   // backward-compatible with all existing routes
     app_user_id:  doc.app_user_id,    // new; used only on new routes
     session_id:   doc.session_id,     // used for link-token session binding
   }

7. Debounced last_active_at update:
   if (now - doc.last_active_at) > 5 minutes:
     firestore.doc(sessions/{session_id}).update({ last_active_at: now })
   else:
     skip write (reduces Firestore write cost for active users)
```

**Backward compatibility:** `req.auth.uid` continues to be the Firebase UID.
All 13 existing test files and all 182 tests use `req.auth.uid` for path
resolution and are unaffected. The new `req.auth.app_user_id` is additive.

---

### 7.3 Session Rotation — Complete Specification

**Triggers (mandatory):**
- Account linking completed (`link_event`)
- Identity unlinked (`link_event`)
- Password set or changed

**Triggers (conditional on D2):**
- Inactivity window exceeded (if D2 is resolved to enable this)

**Rotation is atomic:**

```
db.runTransaction(async (tx) => {
  oldRef = db.collection('sessions').doc(old_session_id)
  oldDoc = await tx.get(oldRef)

  // Validate old session is still valid before rotation:
  if oldDoc.revoked OR oldDoc.expires_at < now:
    throw INVALID_SESSION  // race: someone else already rotated/revoked

  new_raw_token = crypto.randomBytes(32)  // outside transaction is acceptable;
                                           // the token only becomes live after commit
  new_session_id = HMAC-SHA256(new_raw_token, SESSION_HASH_KEY)

  tx.update(oldRef, {
    revoked: true,
    revoked_at: now(),
    revoke_reason: 'rotation',
    rotated_to: new_session_id,
  })
  tx.set(db.collection('sessions').doc(new_session_id), {
    session_id:     new_session_id,
    app_user_id:    oldDoc.data().app_user_id,
    firebase_uid:   oldDoc.data().firebase_uid,
    created_at:     now(),
    expires_at:     now() + D1_duration,
    last_active_at: now(),
    rotated_from:   old_session_id,
    rotated_to:     null,
    revoked:        false,
    revoked_at:     null,
    revoke_reason:  null,
    ip_hmac:        HMAC(req.ip, AUDIT_HMAC_KEY),
    user_agent:     req.headers['user-agent'] ?? null,
  })
})

// On transaction success:
// Set new cookie in response; old cookie value is now invalid.
res.cookie('__session', base64url(new_raw_token), { ...cookieOptions })
```

If the transaction fails (old session already revoked): return 401 and require
re-authentication. Do not silently issue a new session.

---

### 7.4 Logout (Complete)

```
POST /auth/logout
Requires: valid __session cookie

1. Extract and hash cookie → session_id
2. Firestore update (non-transactional; single-document update is atomic in Firestore):
     sessions/{session_id}.update({
       revoked: true,
       revoked_at: now(),
       revoke_reason: 'logout',
     })
3. Write auth_event: { event_type: 'logout', ... }
4. Clear cookie:
     Set-Cookie: __session=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0
5. Return 200 {}

If the session was already revoked (idempotent logout): still return 200; still
clear the cookie. Do not reveal whether the session was already gone.
```

**Firebase token:** Logout does NOT revoke the Firebase refresh token. The Firebase
ID token (1h TTL) remains valid for its duration. This is acceptable because our
backend never validates Firebase ID tokens on the authenticated request path — it
only validates the backend session cookie. If a security event requires full
revocation, use `POST /auth/admin/revoke/:app_user_id` which calls
`admin.auth().revokeRefreshTokens(firebase_uid)`.

---

### 7.5 All-Sessions Revocation (Complete)

```
POST /auth/admin/revoke/:app_user_id
Auth: admin bearer token (server-to-server, not user-facing)

1. Query: sessions where app_user_id == X AND revoked == false
   (requires Firestore index on app_user_id + revoked)

2. Collect all session documents.
   If count > 500: process in batches of 500 (Firestore batch limit).
   Note: multiple batches are not atomic across each other. This is acceptable —
   sessions revoked in batch N remain revoked even if batch N+1 fails.
   Re-run the endpoint to catch any batch N+1 failures.

3. For each batch:
     db.batch()
       .update(sessions/id1, { revoked: true, revoked_at: now(), revoke_reason: 'admin' })
       .update(sessions/id2, { ... })
       ...
     .commit()

4. Optionally (for security incidents):
     admin.auth().revokeRefreshTokens(firebase_uid)
   This prevents new Firebase ID tokens from being issued, which matters if
   the attacker might try to create a new session immediately.

5. Write auth_event: session_revoked for each session (can be a single event with
   metadata: { count: N, reason: 'admin' } to avoid N individual writes)

6. Return 200 { revoked_count: N }
```

**Required Firestore index for step 1:**  
Composite: `app_user_id ASC, revoked ASC`  
(add to `firestore.indexes.json`)

---

### 7.6 CSRF Protection (Complete)

**Primary defense: `SameSite=Strict`**  
The browser will not include the `__session` cookie on any cross-site request.
This covers form submissions, navigation redirects, and fetch requests from
foreign origins. No CSRF token is needed on endpoints that rely solely on the
session cookie, because the browser itself prevents cross-site cookie delivery.

**Belt-and-suspenders: `Origin` header check**  
For all state-changing routes (POST, PATCH, DELETE):

```
allowed_origins = [
  'https://tuviai.net',
  'http://localhost:3005',
  'https://tu-vi-phong-thuy-ee994.web.app',  // Firebase Hosting, if applicable
]

if req.method in ['POST', 'PATCH', 'DELETE']:
  if req.headers.origin NOT in allowed_origins:
    return 403 { error: 'FORBIDDEN_ORIGIN' }
```

`GET /auth/me` is read-only and state-safe; no origin check required.  
`POST /auth/logout` is state-changing; origin check applies.

**Additional: `Content-Type` enforcement**  
All JSON endpoints require `Content-Type: application/json`. This prevents
HTML form-based CSRF which bypasses `SameSite` in certain edge-case browser
behaviors with legacy content types.

```
if req.headers['content-type'] does not start with 'application/json':
  return 415 { error: 'UNSUPPORTED_MEDIA_TYPE' }
```

---

### 7.7 Redirect Allowlist

Email link `actionCodeSettings.url` and all OAuth continue URLs are validated
server-side against a static allowlist. The client cannot supply an arbitrary
URL.

```
ALLOWED_REDIRECT_PREFIXES = [
  'https://tuviai.net/',
  'http://localhost:3005/',
]

function validateRedirect(url):
  if not any(url.startsWith(prefix) for prefix in ALLOWED_REDIRECT_PREFIXES):
    throw INVALID_REDIRECT
```

This list is hardcoded or environment-variable-configured; it is never
derived from client input.

---

### New §7.8 — Password Enrollment Requirements

Enrolling a password requires satisfying three independent conditions, all
verified server-side from the Firebase ID token:

| Condition | Check | Error if fails |
|---|---|---|
| Valid backend session | `__session` cookie → valid, non-revoked session | 401 `MISSING_SESSION` or `SESSION_REVOKED` |
| Fresh Firebase ID token | `idToken` in request body, verified via `verifyIdToken()` | 401 `INVALID_TOKEN` |
| Email verified | `tokenClaims.email_verified === true` | 403 `EMAIL_NOT_VERIFIED` |
| Recent authentication | `tokenClaims.iat >= (now - 5 minutes)` | 401 `REAUTH_REQUIRED` |
| Identity match | `tokenClaims.uid === session.firebase_uid` | 403 `IDENTITY_MISMATCH` |

All five must pass. Failure in any one returns the specific error above.

**Why email verification is required:**  
Without it, a user who entered someone else's email (or a typo) could set a
password for an account they do not control. Firebase email-link sign-in
implicitly verifies email ownership; checking `email_verified: true` in the
token confirms this verification occurred.

**Why recent authentication is required:**  
An attacker who steals a long-lived backend session cookie should not be able
to enroll a password and lock out the legitimate owner. Requiring a fresh
Firebase ID token (max 5 minutes old) forces re-authentication.

**Client responsibility:**  
The password is set via the Firebase SDK (`updatePassword(currentUser, newPassword)`)
client-side. The backend endpoint (`POST /auth/set-password`) does NOT receive
the password. It receives only a fresh `idToken` and verifies the conditions above,
then writes an audit event.

**Password recovery:**  
Firebase `sendPasswordResetEmail()` is the only password recovery path.
The backend provides a thin wrapper at `POST /auth/password-reset-link` for:
(a) rate limiting by email + IP, and (b) audit logging.
The backend never receives or handles reset tokens or new passwords.

---

## Revised §12 — Test Plan (Invariant-Mapped)

### 12.0 Principle: Coverage-Derived Count

The test count is NOT a target. Tests are derived from coverage of the 10 identity
invariants and the 22 threat/edge-case entries in §10. Every invariant must have
at least one test that would FAIL if the invariant were violated. The count below
is a lower-bound estimate of the tests needed to achieve this; adding more targeted
tests for edge cases is encouraged and expected.

### 12.1 Invariant → Test Mapping

| Invariant | Test file | Minimum test cases that validate it |
|---|---|---|
| **I1** One Firebase UID → exactly one auth_identity | `authIdentityService.test.js` | (a) 100 concurrent calls with same UID → exactly 1 auth_identity doc, 1 app_user doc in Firestore. (b) Sequential second sign-in → same app_user_id returned, no new document. (c) `POST /auth/session` called twice with same UID → idempotent. |
| **I2** One app_user_id may have multiple auth_identities (linking only) | `accountLink.test.js` | (a) After successful link/complete, query auth_identities for app_user_id → 2 documents. (b) Both Firebase UIDs produce same app_user_id on next sign-in. |
| **I3** Email not a unique identifier; no auto-merge | `authSession.test.js`, `accountLink.test.js` | (a) Two Firebase UIDs with same provider_email → two separate app_users created. (b) No automatic linking occurs when same email appears in two separate tokens. |
| **I4** email_verified from verifyIdToken only | `authSession.test.js`, `setPassword.test.js` | (a) Request body contains `email_verified: true`; mock token returns `email_verified: false` → `auth_identity.email_verified = false`. (b) Set-password with `email_verified: false` in token → 403 `EMAIL_NOT_VERIFIED` regardless of client body. |
| **I5** Apple relay email stored as-is | `authSession.test.js`, `authIdentityService.test.js` | (a) Token with `email: 'abc@privaterelay.appleid.com'` → `auth_identity.provider_email = 'abc@privaterelay.appleid.com'` verbatim. (b) `getByEmail` function does not exist on the service (no email-based lookup). |
| **I6** provider_subject immutable after creation | `authIdentityService.test.js` | (a) Attempt to update `provider_subject` on existing doc → field unchanged in Firestore. (b) Second sign-in with same UID → `provider_subject` field unchanged in Firestore update. |
| **I7** Session token is opaque (not JWT; hash stored) | `sessionService.test.js`, `sessionAuth.test.js` | (a) Create → returned string does not contain exactly two '.' characters (not a JWT). (b) Firestore write: `session_id` field equals `HMAC-SHA256(token, key)`, no raw token field present. (c) Modified cookie (append 'x') → 401 `INVALID_SESSION`. |
| **I8** Raw secrets never in app DB | `sessionService.test.js`, Phase B `phoneOtp.test.js` | (a) Session create → inspect all fields in written Firestore doc → none equals raw cookie value. (b) OTP request → inspect otp_pending doc → no plaintext OTP field. |
| **I9** Linking requires auth with both identities | `accountLink.test.js` | (a) `/link/complete` without valid `idToken` → 401. (b) `/link/complete` without valid `link_token` → 400 or 404. (c) `/link/complete` with link_token from a different session → 401 `SESSION_MISMATCH`. (d) `/link/initiate` without active session → 401. |
| **I10** app_user_id stable after linking | `accountLink.test.js` | (a) After link/complete, sign in with Firebase UID A → app_user_id X. (b) Sign in with Firebase UID B (just linked) → same app_user_id X. (c) app_user X document is unchanged by the linking operation. |

### 12.2 Additional Test Areas (Threat-Table Derived)

These tests correspond to entries in §10 that are not already covered by the
invariant mapping above.

| Coverage area | Test file | Key cases |
|---|---|---|
| Session cookie attributes | `authSession.integration.test.js` | Verify response includes HttpOnly, Secure, SameSite=Strict on Set-Cookie header |
| CSRF origin check | `csrfOrigin.test.js` | POST from non-allowlisted origin → 403. POST from allowlisted origin → proceeds. |
| CSRF Content-Type check | `csrfOrigin.test.js` | POST with `application/x-www-form-urlencoded` → 415. |
| Link-token replay | `accountLink.test.js` | Second `/link/complete` with same token after success → 409 `ALREADY_CONSUMED`. |
| Link-token expiry | `accountLink.test.js` | Token with `expires_at` in the past → 410 `EXPIRED`. |
| Link-token session mismatch | `accountLink.test.js` | Token created in session A, complete request made in session B → 401 `SESSION_MISMATCH`. |
| Rate limit: email-link | `emailLink.test.js` | N+1th request in window → 429. First request after window reset → 200. |
| Password enrollment: all five guards | `setPassword.test.js` | Five separate tests, each failing exactly one of the five conditions (§7.8). |
| Revoked session mid-flight | `sessionAuth.test.js` | Session is valid at request start; revoke it concurrently → 401 on the next call (not the current, since Firestore is consulted per-request). |
| All-sessions revocation | `adminRevoke.test.js` | All non-revoked sessions for user → revoked. Already-revoked sessions → unchanged count. |
| Backfill idempotency | `backfill.test.js` | Run script twice on same dataset → no duplicate documents; counts unchanged after second run. |

### 12.3 Regression Gate

All 182 existing tests must pass without modification after each slice is merged.
New tests are run in a separate suite; they do not modify any existing test file.

---

## Revised §11 — Decisions, Classified A / B / C

**A — Must decide before S1 begins**  
(Blocks the foundation services; without resolution, the wrong architectural
assumption is baked in from the start.)

| ID | Decision | Why it blocks S1 |
|---|---|---|
| **D13** | Firebase project scope: use existing `tu-vi-phong-thuy-ee994` or create a dedicated auth project | `authIdentityService.js` initializes the Firebase Admin SDK and writes to a specific Firestore database. Choosing the wrong project means backfilling or re-creating all documents later. |

---

**B — Must decide before the slice that first uses the result**

| ID | Decision | Blocks |
|---|---|---|
| **D1** | Session absolute lifetime (Max-Age / expires_at value) | S2 — sessionService hardcodes or requires this constant |
| **D2** | Session inactivity expiry (sliding window, or none) | S2 — sessionService rotation trigger; affects debounce logic |
| **D15** | Cookie name: `__session` (Firebase Hosting constraint) vs. custom name | S3 — sessionAuth middleware reads a specific cookie name |
| **D14** | Authorized domains added to Firebase Console (`tuviai.net`, etc.) | S4 integration testing — Firebase rejects tokens from unlisted domains |
| **D5** | Email domain for Firebase sign-in emails (default vs. custom `@tuviai.net`) | S6 — Firebase project configuration required before email-link can be tested end-to-end |
| **D6** | Custom email template for sign-in link | S6 — Firebase Console template configuration |
| **D3** | Password minimum strength policy | S7 — `POST /auth/set-password` may need to enforce a backend rule |
| **D4** | Email link remains available after password creation? | S7 — determines whether `set-password` disables emailLink on the Firebase user |
| **D11** | Anonymous auth deprecation timeline | S10 backfill script — determines whether anonymous UIDs are included in backfill scope |
| **D7** | Phone OTP: Firebase Phone Auth vs. custom vendor | Phase B — determines which endpoint architecture to implement |
| **D8** | Phone OTP: creates new account or links to existing? | Phase B — determines `POST /auth/otp/verify` branching logic |
| **D12** | OTP rate limit values (per-phone, per-IP, resend cooldown) | Phase B — cannot configure constants without vendor SLA data |

---

**C — Safely deferred (no current slice depends on the resolution)**

| ID | Decision | Reason for deferral |
|---|---|---|
| **D9** | Full account merge (two full accounts → one, with data migration) | Phase A explicitly does not support this; conflict returns 409 and stops. Design separately when the need arises. |
| **D10** | Recovery ops process when all providers are lost | An ops/support procedure, not a code feature. Define after launch when support volume is known. |

---

## Final Decision-Gate Checklist

The following must be true before S1 coding begins. Items are ordered by
dependency: an unchecked item blocks all items below it in the same group.

### Gate 0 — Before S1 (Foundation)

- [ ] **D13 resolved:** Firebase project confirmed. Firebase Admin SDK initialization
  target is documented and agreed.
- [ ] Architecture in Rev 1 approved by all reviewers. No open disputes on
  §1 (identity distinction), §4A (atomicity), §5.2 (link-token), or §7 (sessions).

### Gate 1 — Before S2 (Session Service)

- [ ] **D1 resolved:** Session absolute lifetime value confirmed (e.g., 30 days).
- [ ] **D2 resolved:** Inactivity expiry policy confirmed (enabled or disabled
  for Phase A).

### Gate 2 — Before S3 (Session Auth Middleware)

- [ ] **D15 resolved:** Cookie name confirmed (`__session` or alternative).
  Firebase Hosting CDN constraint acknowledged.

### Gate 3 — Before S4 Integration Testing (auth/session route)

- [ ] **D14 action complete:** Authorized domains added to Firebase Console.
  (This is a Firebase Console action, not a code change. It must complete before
  any end-to-end test of the email-link or OAuth flow.)
- [ ] `SESSION_HASH_KEY` and `AUDIT_HMAC_KEY` environment variables defined
  and present in `.env.example`.
- [ ] `firestore.indexes.json` entries drafted for:
  - `auth_identities`: composite `(provider, provider_subject)`
  - `sessions`: composite `(app_user_id, revoked)`
  - TTL policies on `auth_events.expires_at`, `sessions.expires_at`,
    `link_tokens.expires_at`, `rate_limits.expires_at`

### Gate 4 — Before S6 (Email Link Route)

- [ ] **D5 resolved:** Email sender domain confirmed.
- [ ] **D6 resolved:** Email template approach confirmed (default or custom).

### Gate 5 — Before S7 (Set-Password Route)

- [ ] **D3 resolved:** Password strength policy documented.
- [ ] **D4 resolved:** Email-link availability after password enrollment documented.

### Gate 6 — Before S10 (Backfill Script)

- [ ] **D11 resolved:** Anonymous UID backfill scope confirmed.
- [ ] Dry-run of backfill script reviewed and signed off.
- [ ] Migration plan for existing anonymous user sessions documented.

### Gate Phase-B — Before Any Phase B Slice

- [ ] **D7 resolved:** OTP provider selected.
- [ ] **D8 resolved:** Account creation vs. linking behavior for phone OTP confirmed.
- [ ] **D12 resolved:** Rate-limit values confirmed with vendor SLA data.
- [ ] Phase B design review conducted separately (this document covers design only).

### Regression Gate (Every Slice)

- [ ] All 182 existing tests pass without modification before merge.
- [ ] Each slice's new tests cover every invariant listed in §12.1 that the slice
  touches (at minimum; additional edge-case tests are not capped).

---

*End of DESIGN — Step 6.5 Revision 1*

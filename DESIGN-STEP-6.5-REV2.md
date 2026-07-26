# DESIGN — Step 6.5 Revision 2

**Status:** DESIGN ONLY — No code, no Firebase config, no migration, no deploy  
**Date:** 2026-06-20  
**Addresses:** 7 review findings against Rev 1.  
**Format:** Changed sections only. Unchanged sections carry forward from Rev 1.

---

## Revised §2.2 — `auth_identities/{identity_id}` — Remove Spurious Index

**Change:** Composite index `(provider, provider_subject)` removed.

The document ID is `SHA-256('firebase:' + firebase_uid)`, a deterministic function
of `(provider, provider_subject)`. All lookups compute this ID directly and fetch
the document by key. Firestore document-key reads require no composite index.
A field-value query on `provider` / `provider_subject` is never performed by the
application, so no index on those fields is needed.

**Index added instead:**  
`auth_identities`: single-field index on `app_user_id` (ascending)  
— used only to answer "list all identities linked to this app_user," which is
needed by the unlink route (`DELETE /auth/link/:identity_id`) to enforce the
"at least one identity must remain" guard.

All other `auth_identities` fields and the document schema are unchanged from Rev 1.

---

## Revised §2.3 — Sessions — Firebase Hosting Cookie Claim

**Change:** Remove the assertion that `__session` is the only cookie name forwarded
by Firebase Hosting to Cloud Run. That claim is unverified against current
Firebase Hosting documentation and may not reflect the current toolchain.

The cookie name `__session` is retained as the proposal, with `D15` flagging the
need to verify actual forwarding behavior before go-live. Do not depend on this
assertion to make a security argument. The `HttpOnly; Secure; SameSite=Strict`
cookie attributes are the security controls. The name is a deployment-integration
detail only.

Revised note in session schema:

```
Cookie name: __session
  — Proposed name pending D15 verification.
  — Verify current Firebase Hosting cookie-forwarding behavior against
    official documentation before integration testing of S3/S4.
  — Security does not depend on the name; security depends on
    HttpOnly + Secure + SameSite=Strict.
```

All other session schema fields are unchanged from Rev 1.

---

## Revised §2.6 — `rate_limits` — Remove Unverified Throughput Constant

**Change:** Remove the "50 concurrent writes/second per document" graduation
threshold. That figure was not sourced and may not reflect current Firestore
behavior or the application's actual contention characteristics.

**Replacement statement:**

Firestore rate-limiting is acceptable for Phase A because email-link requests,
OTP requests, and login attempts are user-initiated and conversational in
frequency. If per-document write contention becomes observable in production
metrics, profile the specific collection at that time before deciding to migrate
to a different store. Do not migrate preemptively based on an unverified constant.

All other `rate_limits` content is unchanged from Rev 1.

---

## Revised §2.X — Audit Retention, TTL, and Sensitive-Field Classification

### TTL Is Cleanup, Not Expiry

**Change:** Remove all language implying Firestore TTL enforces expiry at read
time. Replace with the correct characterization.

Firestore TTL (Time-to-Live) is a background compaction process. After a document's
TTL timestamp passes, Firestore schedules it for deletion, but the deletion is
**asynchronous and may be delayed by hours or longer**. A document past its TTL
timestamp is fully readable and writable until Firestore actually deletes it.

Consequence: **TTL must never be used as an expiry check in application code.**
All expiry logic must read `expires_at` and compare it to `now` in the
application layer. TTL is a cost-reduction and storage-management tool only.

TTL policy configuration is **separate** from composite index configuration.
Composite indexes are managed via `firestore.indexes.json`. TTL policies are
managed through a different mechanism (Firebase Console, `gcloud` CLI, or
Firebase Admin SDK). Confirm the specific toolchain method against the project's
actual deployment scripts before declaring the configuration approach.

**Revised retention schedule (TTL entries are cleanup triggers, not access
boundaries):**

| Collection | Logical expiry (checked in code) | TTL policy (cleanup, async) |
|---|---|---|
| `auth_events` | None (append-only; application never checks expiry) | `expires_at = created_at + 2yr` — confirm method before deployment |
| `sessions` | `expires_at > now` checked in middleware on every request | `expires_at` + 90-day buffer — confirm method |
| `link_tokens` | `expires_at > now` checked in transaction | `expires_at` + 24hr buffer — confirm method |
| `rate_limits` | `window_start + window_duration > now` checked on every use | `expires_at = window_start + window_duration + buffer` — confirm method |

---

### Revised Sensitive-Field Classification

**Change:** Reclassify Firebase UID and User-Agent as potentially personal or
pseudonymous data pending legal review. Remove the prior assertion that they
are "not PII."

| Field | Revised classification | Storage treatment |
|---|---|---|
| IP address | Potentially personal data | `HMAC-SHA256(raw_ip, AUDIT_HMAC_KEY)` — not raw; not reversible without server key |
| User-Agent | Potentially pseudonymous — pending legal review for Vietnamese PDPA context | Stored as-is for now; legal review may require hashing, aggregation, or omission |
| Firebase UID | Pseudonymous — stable identifier that directly maps to a person in our system | Stored as-is; **must** be included in data-subject deletion procedures; must not be sent to third-party analytics without review |
| `app_user_id` | Pseudonymous — same sensitivity as Firebase UID | Same treatment as Firebase UID |
| Email | Not stored in `auth_events` | Omitted — available in `auth_identities` |
| Phone | Not stored in `auth_events` | Omitted — available in `auth_identities` (Phase B) |
| Raw tokens, OTPs, passwords | Never stored in app database | Firebase owns these |

**Deletion obligation:**  
Firebase UID and `app_user_id` both appear in `auth_events`. Any data-subject
deletion request must include `auth_events` in its scope. The deletion procedure
must be designed before go-live; it is not part of Step 6.5 but must be
acknowledged as a requirement created by this design.

---

## Revised §4A — First-Login Provisioning: Atomic, Idempotent Outcome

**Change:** Replace "exactly-once provisioning" with "atomic, idempotent outcome."
Add the constraint that the transaction callback must contain no external side
effects.

### Correct Atomicity Claim

A Firestore transaction guarantees that its committed writes are atomic — either
all succeed or none do. It does **not** guarantee that the transaction callback
executes exactly once. Firestore retries the callback on contention or transient
failures (up to its internal retry limit). The callback may therefore execute
multiple times before a successful commit, or may execute and then have its
commit rejected.

**Consequence: the transaction callback must contain no external side effects.**

External side effects inside a transaction callback that may be retried:

| Operation | Problem | Resolution |
|---|---|---|
| Sending a welcome email | Sent N times on N retries | Send after transaction commits |
| Writing an audit event to Firestore | Audit event written N times | Write after transaction commits |
| Calling `admin.auth().createUser()` | Firebase user created N times | Do not call from within the transaction |
| Incrementing an external counter | Counted N times | Move outside transaction |
| Generating a UUID for `app_user_id` | Different UUID each retry | Generate before the transaction; the transaction will use it only on the winning attempt |

Generating `app_user_id = uuid_v4()` before the transaction is safe: the UUID
is only committed to Firestore if the transaction succeeds on that iteration. The
losing UUID values are discarded. The winning UUID is the one that persists.

### Revised Provisioning Algorithm

```
// Generate app_user_id BEFORE entering the transaction.
app_user_id = uuid_v4()

// All Firestore writes occur inside the transaction.
// No HTTP calls, no audit writes, no Admin SDK calls inside.
app_user_id_used = await db.runTransaction(async (tx) => {

  identityRef = db.collection('auth_identities')
                  .doc(SHA-256('firebase:' + uid))
  identityDoc  = await tx.get(identityRef)

  if identityDoc.exists:
    // Idempotent path: another request already provisioned this UID.
    // Update mutable fields only; return the persisted app_user_id.
    tx.update(identityRef, {
      updated_at:     now(),
      email_verified: tokenClaims.email_verified,
      provider_email: tokenClaims.email ?? null,
    })
    return identityDoc.data().app_user_id

  // First-time path: create app_user and auth_identity atomically.
  appUserRef = db.collection('app_users').doc(app_user_id)

  tx.set(appUserRef, { app_user_id, display_name, ..., created_at, updated_at })
  tx.set(identityRef, { provider_subject: uid, app_user_id, ..., created_at, updated_at })

  return app_user_id  // the UUID generated before the transaction
})

// Side effects AFTER transaction commits:
writeAuditEvent({ event_type: 'account_created', app_user_id: app_user_id_used, ... })
```

### Idempotent Outcome Guarantees

| Scenario | Outcome |
|---|---|
| Single request, first login | `auth_identity` and `app_user` created atomically; single `app_user_id` returned |
| Concurrent requests for same UID | Firestore serializes transactions on the same document ID; all requests return the same `app_user_id`; exactly one pair of documents is created |
| Retry after transient failure | Second callback execution hits the `identityDoc.exists` branch; existing `app_user_id` returned; no duplicate documents created |
| Transaction max retries exceeded | Return HTTP 503 with `Retry-After: 1`; no partial state written |

The idempotent outcome — one `auth_identity` and one `app_user` per Firebase UID —
is a consequence of document-ID determinism and Firestore's commit atomicity.
It does not require the callback to execute exactly once.

---

## Revised §5 — Account Linking: Scope, Conflict, and Prohibited Operations

### 5.0 Scope of This Design

**Linking** means: a Firebase UID that has no existing backend `auth_identity`
is added to an existing `app_user_id`.

**Full account merge** means: two Firebase UIDs that each already have their own
`app_user_id`, with associated profiles, entitlements, and purchase history,
are collapsed into one. This operation is **entirely out of scope for Phase A**
and is not implemented, planned, or partially supported by this design.

The design explicitly does not define a merge flow, because merge requires:
- Deciding which app_user_id survives
- Moving or re-pointing profiles, entitlements, and purchases
- Handling conflicts within those documents (e.g., two purchased entitlements
  for the same product + profileId)
- Deleting the losing app_user and all its subcollections
- Maintaining referential consistency across all existing documents

None of these are safe to perform without a separately designed and reviewed
migration. Returning a conflict error in Phase A is not a limitation to be worked
around — it is the correct boundary.

---

### 5.1 Firebase-Level vs. Backend-Level Linking (unchanged from Rev 1)

Carry forward from Rev 1 §1B without change.

---

### Revised §5.2 — Link-Token Full Specification and Conflict Handling

**Changes:**
- Clarify that the link flow has exactly two outcomes for the target UID: success
  (no prior identity) or conflict (prior identity to a different app_user).
- Add idempotent case (prior identity points to same app_user — benign).
- Make explicit that on conflict, no data is read, moved, or inspected from the
  conflicting app_user.

#### Outcome Table for the Link Transaction

| State of target UID's `auth_identity` | Action | Response |
|---|---|---|
| Does not exist | Create `auth_identity` pointing to initiator's `app_user_id`. Mark link_token consumed. | 200 `{ linked: true, already_linked: false }` |
| Exists, points to initiator's `app_user_id` | Update `updated_at`. Mark link_token consumed. | 200 `{ linked: true, already_linked: true }` |
| Exists, points to a **different** `app_user_id` | Mark link_token consumed. No other writes. | 409 `CONFLICT_ALREADY_LINKED` |

On `CONFLICT_ALREADY_LINKED`:
- The conflicting app_user's data is not read.
- The conflicting app_user's profiles, entitlements, purchases, or identity are
  not inspected, moved, or modified.
- The response body contains no information about the conflicting app_user.
- The client message is: "This account is already linked to a different profile.
  Sign in to that profile directly."

#### Revised Transaction (Pseudocode)

```
db.runTransaction(async (tx) => {

  // 1. Consume the link token (all guard checks, then mark consumed):
  tokenRef = db.collection('link_tokens').doc(SHA-256(raw_token))
  tokenDoc  = await tx.get(tokenRef)

  if !tokenDoc.exists:                                           throw NOT_FOUND
  if tokenDoc.consumed:                                          throw ALREADY_CONSUMED
  if tokenDoc.expires_at < now:                                  throw EXPIRED
  if tokenDoc.initiator_session_id != current_session.session_id: throw SESSION_MISMATCH

  // 2. Inspect target identity only for conflict/idempotency:
  targetRef = db.collection('auth_identities')
                .doc(SHA-256('firebase:' + target_uid))
  targetDoc = await tx.get(targetRef)

  already_linked = false
  if targetDoc.exists:
    if targetDoc.data().app_user_id == initiator_app_user_id:
      // Benign: already linked to this account.
      already_linked = true
    else:
      // Conflict: belongs to a different app_user.
      // Mark token consumed to prevent replay, then reject.
      tx.update(tokenRef, { consumed: true, consumed_at: now() })
      throw CONFLICT_ALREADY_LINKED  // transaction aborts; consumed update is rolled back
      // NOTE: consuming the token on conflict would require it to not be in the
      // same throw path. Simpler: check conflict BEFORE consuming, abort without
      // consuming so the user may retry with a fresh token if they believe the
      // conflict is an error. See note below.
    }
  }

  // 3. Atomic writes:
  tx.update(tokenRef, { consumed: true, consumed_at: now(), consumed_by_uid: target_uid })

  if !already_linked:
    tx.set(targetRef, {
      identity_id:      SHA-256('firebase:' + target_uid),
      provider:         'firebase',
      provider_subject: target_uid,
      app_user_id:      initiator_app_user_id,
      ... // fields from target token claims
      created_at: now(),
      updated_at: now(),
    })
  else:
    tx.update(targetRef, { updated_at: now() })

  return { already_linked }
})

// Side effect after commit:
writeAuditEvent({ event_type: 'link_account', ... })
```

**Note on token consumption on conflict:** On `CONFLICT_ALREADY_LINKED`, the
link_token is NOT consumed. The transaction aborts without any write. This
allows the initiating user to inspect the situation and, if the conflict was
unexpected, re-initiate with a new token after investigation. Consuming the
token on conflict would unnecessarily punish the user for a state they may
not have expected.

**Link-token properties and replay defense:** Unchanged from Rev 1 §5.2.

---

## Revised §7.7 — Redirect Allowlist: Parsed URL Validation

**Change:** Replace `startsWith` path matching with parsed URL validation against
an explicit origin set and explicit path rules.

`startsWith` on a URL string is not a safe validation strategy because it operates
on the raw string, not on parsed URL components. A string starting with
`https://tuviai.net/` would also match a URL like
`https://tuviai.net/../../../../etc/passwd` or other manipulated paths depending
on the downstream consumer. Hostname matching via `startsWith` can be bypassed if
the scheme or host component is constructed adversarially (though less likely with
the trailing slash).

**Required approach: parse the URL first, then validate components.**

```
ALLOWED_ORIGINS = new Set([
  'https://tuviai.net',
  'http://localhost:3005',
])

ALLOWED_PATH_PREFIXES = [
  '/',          // application root and any sub-path
]
// If continue-URL paths must be more restricted, enumerate them explicitly.
// A wildcard '/' means any path under the origin is accepted.
// Restrict further if the email-link or OAuth callback has a fixed path.

function validateRedirectUrl(rawUrl):
  let parsed
  try:
    parsed = new URL(rawUrl)
  catch:
    throw INVALID_REDIRECT  // malformed URL

  // Reconstruct origin from parsed components.
  // parsed.origin = scheme + '://' + host + (non-default port)
  // This correctly rejects:
  //   'https://tuviai.net.evil.com/'  → origin = 'https://tuviai.net.evil.com'
  //   'https://user@tuviai.net/'      → origin includes no userinfo; safe
  //   'javascript:alert(1)'           → origin = 'null'; rejected
  //   'https://tuviai.net:443/'       → origin = 'https://tuviai.net'; accepted (default port normalized)

  if not ALLOWED_ORIGINS.has(parsed.origin):
    throw INVALID_REDIRECT

  // Validate path against explicit rules:
  if not any(parsed.pathname.startsWith(prefix) for prefix in ALLOWED_PATH_PREFIXES):
    throw INVALID_REDIRECT

  // Reject fragments (fragments are client-side; should not appear in continue URLs):
  if parsed.hash != '':
    throw INVALID_REDIRECT

  return parsed.href  // return the normalized form, not the raw input
```

This validation applies to:
- Email link `actionCodeSettings.url` (the continue URL after clicking the link)
- OAuth `state` parameter redirect target
- Any `redirect_to` or `continue` parameter accepted by any new auth endpoint

The `ALLOWED_ORIGINS` set and `ALLOWED_PATH_PREFIXES` list are defined as
server-side constants. They are never derived from client input and are not
configurable by the client.

**Localhost in production builds:** The set above includes `http://localhost:3005`
for development only. The production build must use an environment-specific set
that excludes localhost. Do not gate this on a runtime `NODE_ENV` check alone;
confirm the production set is separately configured.

---

## Revised §7.8 — Password Enrollment: Corrected Semantics

**Changes:**
- Replace `iat` with `auth_time` for recency check.
- Correct the description of the endpoint: it is an audit acknowledgment, not
  an authorization gate.
- Explain why the backend cannot prevent or authorize the Firebase `updatePassword`
  call.

### What the Backend Controls and Does Not Control

`updatePassword(currentUser, newPassword)` is a call from the client to Firebase's
own API. Firebase evaluates whether the call is authorized by checking the user's
`auth_time` against its own recency threshold (currently, Firebase requires
re-authentication within approximately 5 minutes for sensitive operations, but
this threshold is Firebase-defined and not exposed as a backend-configurable
constant).

**The backend cannot intercept, prevent, or authorize this call.** If the
client calls `updatePassword()` and Firebase accepts it, the password is set in
Firebase Auth regardless of what our backend says or does.

`POST /auth/set-password` is therefore an **audit acknowledgment endpoint**.
Its purpose is:
1. Verify that the conditions the backend cares about (email verified, session
   valid, UID match) were met at the time the client reported the enrollment.
2. Write an audit event recording this.
3. Return a signal to the client about the backend's view of the enrollment.

It is NOT a gate that must be called before `updatePassword()` works. A malicious
or buggy client can call `updatePassword()` without ever calling
`POST /auth/set-password`. The audit log would then have no record of the
enrollment. This is acceptable for Phase A.

**Remediation path (out of scope for Phase A, documented for awareness):**
If the backend detects an enrollment that violates its conditions (e.g., a
reported `POST /auth/set-password` that fails the email_verified check), it
could call `admin.auth().updateUser(uid, { password: null })` to remove the
password. This is not implemented in Phase A.

### `auth_time`, Not `iat`

`iat` is the timestamp when the Firebase ID token JWT was issued. Firebase ID
tokens are refresh-capable: a refreshed token has a new `iat` but the same
`auth_time`. `auth_time` is the timestamp when the user last authenticated
(signed in), not when the token was last refreshed.

Using `iat` to check recency fails the intent of the check — a user who signed
in an hour ago and refreshed their token 30 seconds ago would pass an `iat`-based
check despite their authentication being an hour old. Use `auth_time`.

### Conditions the Backend Verifies in `POST /auth/set-password`

All conditions are read from `verifyIdToken()` output. Client-supplied values
for any of these fields are ignored.

| Condition | Token claim | Error if fails |
|---|---|---|
| Valid backend session | `__session` cookie → valid, non-revoked session | 401 `MISSING_SESSION` or `SESSION_REVOKED` |
| Valid Firebase ID token | `idToken` in request body → `verifyIdToken()` succeeds | 401 `INVALID_TOKEN` |
| Email verified | `tokenClaims.email_verified === true` | 403 `EMAIL_NOT_VERIFIED` |
| Recent authentication | `tokenClaims.auth_time >= (now - 300)` (5 minutes; exact window is a product decision) | 401 `REAUTH_REQUIRED` |
| Identity match | `tokenClaims.uid === session.firebase_uid` | 403 `IDENTITY_MISMATCH` |

On all-conditions-pass: write audit event `password_set_acknowledged` and return
200. The word "acknowledged" in the event type reflects that the backend is
recording a client-reported event, not authorizing a backend-controlled operation.

On any condition failing: return the appropriate error; write audit event
`password_enrollment_rejected` with the failing condition recorded in metadata.

---

## Gate 0 — Pre-S1 Checklist (Revised)

Gate 0 must be satisfied before a single line of implementation code is written
for S1 or any later slice.

- [ ] **D13 resolved:** Firebase project confirmed (`tu-vi-phong-thuy-ee994` or
  a new dedicated project). Firebase Admin SDK initialization target documented
  and agreed.

- [ ] **Architecture approved:** All reviewers confirm Rev 2 resolves the 7
  findings from the Rev 1 review. No disputed points remain in §1, §4A, §5,
  §7.7, or §7.8.

- [ ] **TTL configuration method confirmed:** Before any deployment, confirm
  how TTL policies are configured in this project's toolchain (Firebase Console,
  `gcloud` CLI, or another mechanism). The specific method is not specified in
  this document. Confirm before declaring the retention schedule implemented.

- [ ] **Firebase Hosting cookie name verified (D15 pre-check):** Verify current
  Firebase Hosting documentation for cookie-forwarding behavior before S3
  implementation. The design proposes `__session` but makes no security argument
  that depends on Firebase Hosting's forwarding behavior. This check is a
  deployment-integration verification, not a security requirement.

- [ ] **Deletion obligation acknowledged:** The design stores Firebase UID and
  `app_user_id` in `auth_events`. A data-subject deletion procedure covering
  `auth_events` must be scoped and assigned to an owner before go-live. This is
  noted here so it is not discovered during a compliance review after launch.

- [ ] **Legal review initiated (User-Agent and Firebase UID classification):**
  A legal review for Vietnamese PDPA applicability to User-Agent strings and
  Firebase UIDs must be initiated before go-live. It does not need to be
  completed before S1, but the review must be started and tracked.

---

*End of DESIGN — Step 6.5 Revision 2*

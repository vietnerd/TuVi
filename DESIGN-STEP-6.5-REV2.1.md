# DESIGN — Step 6.5 Revision 2.1

**Status:** DESIGN ONLY — No code, no Firebase config, no migration, no deploy  
**Date:** 2026-06-20  
**Addresses:** 6 findings against Rev 2.  
**Format:** Corrected passages only. All other content carries forward from Rev 2.

---

## Corrected §5.2 — Link-Token Transaction: Conflict Consistency

**Problem in Rev 2:** The transaction called `tx.update(tokenRef, { consumed: true })`
and then threw `CONFLICT_ALREADY_LINKED`. Throwing inside a Firestore transaction
after scheduling a write causes the transaction to abort and all writes to roll
back. The token consumption did not persist. The comment in Rev 2 acknowledged
the bug but left it unresolved.

**Rule:** Never throw after a write has been scheduled on a transaction handle.
If a write must persist, the callback must return rather than throw, and the
caller maps the returned outcome to an HTTP status after the commit completes.

**Corrected design:**

Guard checks that precede any write scheduling may still throw — the transaction
aborts cleanly because no writes have been staged. Once a write is scheduled,
the callback must return an outcome value for every subsequent branch.

```
outcome = await db.runTransaction(async (tx) => {

  // ── Phase 1: reads ──────────────────────────────────────────
  tokenDoc  = await tx.get(tokenRef)
  targetDoc = await tx.get(targetRef)

  // ── Phase 2: pre-write guards (no writes scheduled yet; throw is safe) ──
  if !tokenDoc.exists:                                            throw NOT_FOUND
  if tokenDoc.consumed:                                           throw ALREADY_CONSUMED
  if tokenDoc.expires_at < now:                                   throw EXPIRED
  if tokenDoc.initiator_session_id != session.session_id:         throw SESSION_MISMATCH

  // ── Phase 3: classify outcome ───────────────────────────────
  // (done before any write is scheduled)
  if targetDoc.exists:
    if targetDoc.data().app_user_id == initiator_app_user_id:
      outcome = 'already_linked'
    else:
      outcome = 'conflict'          // belongs to a different app_user
  else:
    outcome = 'linked'

  // ── Phase 4: schedule writes ────────────────────────────────
  // Token is ALWAYS consumed, regardless of outcome,
  // including conflict.  This prevents replay after conflict.
  tx.update(tokenRef, { consumed: true, consumed_at: now(), consumed_by_uid: target_uid })

  if outcome == 'linked':
    tx.set(targetRef, {
      identity_id: SHA-256('firebase:' + target_uid),
      provider: 'firebase', provider_subject: target_uid,
      app_user_id: initiator_app_user_id,
      ... // claims from target token
      created_at: now(), updated_at: now(),
    })
  else if outcome == 'already_linked':
    tx.update(targetRef, { updated_at: now() })
  // outcome == 'conflict': only token consumption is written; no other write.

  return outcome   // callback returns; transaction commits
})

// ── Route handler runs after commit ─────────────────────────────
// outcome is available; transaction has committed.
switch outcome:
  'linked':         return 200 { linked: true,  already_linked: false }
  'already_linked': return 200 { linked: true,  already_linked: true  }
  'conflict':       return 409 CONFLICT_ALREADY_LINKED
```

**Consequence of always consuming on conflict:** A conflicting attempt permanently
expends the link_token. If the user believes the conflict is an error, they must
re-initiate the link flow to obtain a fresh token. This is correct: reusing the
same token after a conflict cannot change the outcome, and allowing replay would
serve no purpose.

**On-conflict response body:** Contains no information about the other app_user,
its providers, or its data.

---

## Corrected §4A — UUID: One Per Invocation, Reused on Retry

**Problem in Rev 2:** The description was ambiguous about whether each transaction
retry generates a new UUID.

**Correct statement:**

One HTTP request invocation generates exactly one `app_user_id` UUID before
calling `runTransaction`. The UUID is captured in the transaction callback's
closure. If Firestore retries the callback, each retry executes the same closure
and reads the same UUID — it is not regenerated per retry. The UUID is committed
to Firestore only if and when a retry's writes succeed. Losing retries discard
it without writing anything.

Replace the paragraph "Generating `app_user_id = uuid_v4()` before the
transaction is safe: the UUID is only committed…" with:

> One invocation generates one UUID before `runTransaction`. The callback closure
> captures that value. Every retry of the callback reuses the same UUID. Only the
> retry whose commit succeeds writes the UUID to Firestore. All other retries
> discard it.

---

## Corrected §7.7 — Redirect Validation: Explicit Paths, Not Prefix `/`

**Problem in Rev 2:** `ALLOWED_PATH_PREFIXES = ['/']` with the comment "a wildcard
'/' means any path under the origin is accepted." This permits any path on an
allowed origin, which is broader than the application requires and unnecessary
given that only specific callback endpoints will ever be valid continue URLs.

**Corrected design:**

Allowed paths must be enumerated explicitly. Use exact pathname matching as the
default. Use a subtree prefix only when a bounded path namespace is genuinely
required (e.g., a `/auth/` subtree), and only with a trailing slash to prevent
`/authmalicious` from matching.

```
// Enumerate the exact paths used as continue URLs or OAuth callbacks.
// This set must be finalized when frontend routes are defined (Gate B for S6).
// No placeholder paths are permitted here.

ALLOWED_REDIRECT_ORIGINS = new Set([
  'https://tuviai.net',
  'http://localhost:3005',    // development only; exclude in production config
])

ALLOWED_REDIRECT_EXACT_PATHS = new Set([
  // Populate before S6 implementation.
  // Examples (replace with actual routes):
  //   '/auth/email-callback'    — email-link landing page
  //   '/auth/oauth-callback'    — OAuth popup/redirect landing
  // Do not add '/' or any path that is broader than the actual use.
])

function validateRedirectUrl(rawUrl):
  let parsed
  try:
    parsed = new URL(rawUrl)
  catch:
    throw INVALID_REDIRECT

  if not ALLOWED_REDIRECT_ORIGINS.has(parsed.origin):
    throw INVALID_REDIRECT

  if not ALLOWED_REDIRECT_EXACT_PATHS.has(parsed.pathname):
    throw INVALID_REDIRECT

  if parsed.hash != '':
    throw INVALID_REDIRECT

  return parsed.href
```

**Gate B for S6:** `ALLOWED_REDIRECT_EXACT_PATHS` must be populated with the
actual frontend callback routes before the email-link route (S6) is implemented.
Implementing S6 with an empty or placeholder set is a configuration error, not
a deferred decision.

---

## Corrected §7.8 — Password Enrollment: Endpoint Removed from Phase A

**Problems in Rev 2:**
- The endpoint was described as "audit acknowledgment" — i.e., client telemetry.
  Client telemetry cannot be represented as a reliable audit record of what
  happened server-side.
- The `admin.auth().updateUser(uid, { password: null })` remediation was
  unverified and documented as if it were a known-working approach. Removed.
- The assertion "Firebase requires re-authentication within approximately 5
  minutes" is an unverified internal Firebase policy and must not appear in
  this design. Firebase enforces its own sensitive-operation thresholds; the
  backend must not assert what those thresholds are.

**Decision:** `POST /auth/set-password` is removed from Phase A.

**Rationale:**

The endpoint provides no server-controlled security function. The backend
cannot intercept, authorize, or prevent `updatePassword()` — that call travels
from the client directly to Firebase. An endpoint that records what the client
claims it did is not an audit log; it is unverifiable telemetry. Including it
would create a misleading appearance of backend oversight over an operation
the backend does not control.

Firebase already records password-creation and password-change events in its
own activity audit trail, accessible via Firebase Admin SDK and Cloud Audit Logs.
That is the authoritative record.

**What replaces it in Phase A:**

Nothing. Password enrollment is fully delegated to Firebase. The client calls
`updatePassword(currentUser, newPassword)` via the Firebase SDK. Firebase
enforces its own recent-authentication policy. No backend endpoint is called.

**If a server-side password policy is required in a future phase:**

Design it as a separate proposal with a concrete security requirement. Any such
design must:
- Identify a real server-controlled security function (not telemetry).
- Define the backend's own `auth_time` policy explicitly, without asserting
  Firebase's internal thresholds.
- Not claim `admin.auth().updateUser(uid, { password: null })` removes a
  password until that behavior is confirmed against current Firebase Admin SDK
  documentation.
- Be approved before implementation.

**`auth_time` principle (applies to any future endpoint, not Phase A):**

If a future backend endpoint requires a recency check, it must define its own
policy on `tokenClaims.auth_time` explicitly (e.g., "backend requires
`auth_time` within the last N seconds, where N is a product-approved constant").
It must not derive or assert Firebase's own threshold. The two checks are
independent: Firebase may accept a call that the backend rejects, or the backend
may check recency for its own audit purposes independently of Firebase's check.

---

## Gate 0 — Pre-S1 Checklist (Rev 2.1)

Carries forward all items from Rev 2 Gate 0. One item is removed; one is added.

**Removed:** The item about `POST /auth/set-password` endpoint design — the
endpoint is not in Phase A.

**Updated items:**

- [ ] **D13 resolved:** Firebase project confirmed. Firebase Admin SDK
  initialization target documented and agreed.

- [ ] **Architecture approved:** All reviewers confirm Rev 2.1 resolves the 6
  findings from the Rev 2 review. No disputed points remain in §5.2 (conflict
  consistency), §4A (UUID), §7.7 (redirect paths), or §7.8 (endpoint removed).

- [ ] **TTL configuration method confirmed:** Before any deployment, confirm
  how TTL policies are configured in this project's toolchain. Specific
  mechanism not prescribed in this document.

- [ ] **Firebase Hosting cookie name verified (D15 pre-check):** Verify current
  Firebase Hosting documentation for cookie-forwarding behavior before S3.
  Security does not depend on the forwarding behavior.

- [ ] **Deletion obligation acknowledged:** Firebase UID and `app_user_id`
  appear in `auth_events`. A data-subject deletion procedure covering
  `auth_events` must be scoped and assigned an owner before go-live.

- [ ] **Legal review initiated:** User-Agent and Firebase UID classification
  under Vietnamese PDPA must be initiated before go-live.

- [ ] **`ALLOWED_REDIRECT_EXACT_PATHS` declared as Gate B for S6:** Exact
  frontend callback paths must be enumerated before S6 implementation begins.
  This is recorded at Gate 0 so it is not forgotten when S6 is approved.

---

*End of DESIGN — Step 6.5 Revision 2.1*

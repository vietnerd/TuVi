# PLAN-S2-REV1 — Revision Addressing 9 Corrections
**Based on:** PLAN-S2.md (2026-06-20)  
**Status:** AWAITING APPROVAL — Do not write code until approved  
**Scope:** Revised passages only. All PLAN-S2.md content not mentioned here carries forward unchanged.

---

## Corrected §1 — Gate 1: Remove silent-default approval wording

**Problem:** The sentence "If no response is received before S2 is approved, the proposed defaults above stand."
auto-approves the plan without explicit confirmation. Remove it.

**Corrected Gate 1 proposed resolution** (replace the full paragraph that ends with that sentence):

> - **D1:** Inject via `opts.sessionLifetimeMs`; default reads `process.env.SESSION_LIFETIME_MS` with strict
>   parsing (see Corrected §2). Tests always inject explicitly.
> - **D2:** Phase A does not implement inactivity expiry. `touchSession` updates `last_active_at` for audit
>   purposes only — it does not extend `expires_at`. If D2 is enabled in a future phase, that is an additive
>   change to the middleware (S3), not to S2.

No self-approval sentence. Both decisions require explicit confirmation before S2 is approved.

---

## Corrected §2 — `createSession` / `rotateSession`: Strict `SESSION_LIFETIME_MS` parsing

**Problem:** `parseInt(process.env.SESSION_LIFETIME_MS) || 30*24*60*60*1000` silently falls back to 30 days
when the env var is set but invalid (`"abc"`, `"0"`, `"-1"`). A misconfigured lifetime must fail loudly,
not silently revert to a default.

**Corrected resolution rule:**

Resolution order for `sessionLifetimeMs`:
1. If `opts.sessionLifetimeMs` is provided → use it (skip env var).
2. Else if `process.env.SESSION_LIFETIME_MS` is set → parse with `parseInt()`; if the result is not a finite
   positive integer, throw `sessionError('INVALID_SESSION_LIFETIME')`.
3. Else (env var not set) → default to `30 * 24 * 60 * 60 * 1000`.

After resolution, validate in all cases:
```
if (!Number.isFinite(v) || !Number.isInteger(v) || v <= 0)
  throw sessionError('INVALID_SESSION_LIFETIME');
```

Tests always inject `opts.sessionLifetimeMs`. No test reads `process.env.SESSION_LIFETIME_MS`.

**Replace the `createSession` opts block entry for `sessionLifetimeMs`:**
```
sessionLifetimeMs — resolved: opts.sessionLifetimeMs → parseInt(SESSION_LIFETIME_MS env, strict) → 30-day default.
                    Throws INVALID_SESSION_LIFETIME if the resolved value is not a finite positive integer.
```

Same resolution and validation applies in `rotateSession`.

---

## Corrected §3 — `rotateSession`: Token pre-generation before `runTransaction`

**Problem:** `newRawToken` and `newSessionId` are generated inside the transaction callback. Firestore retries
the callback on serialization conflicts; each retry would call `generateRawToken()` again, producing a
different token. The committed session doc would contain a different `session_id` than what the first
attempt staged — breaking the closure invariant established in S1 for `candidateId`.

**Corrected algorithm** (full replacement):

```
newRawToken  = opts.generateRawToken()           // generated ONCE — before runTransaction
newSessionId = makeSessionId(newRawToken, opts)  // derived ONCE — before runTransaction
oldSessionId = makeSessionId(rawCookie, opts)
oldRef       = db.collection('sessions').doc(oldSessionId)

return db.runTransaction(async (tx) => {
  oldDoc = await tx.get(oldRef)

  // Pre-write guards — no writes scheduled yet; safe to throw:
  if !oldDoc.exists:                   throw sessionError('INVALID_SESSION')
  if oldDoc.data().revoked:            throw sessionError('SESSION_REVOKED')
  if oldDoc.data().expires_at <= now:  throw sessionError('SESSION_EXPIRED')

  expiresAt = new Date(now.getTime() + sessionLifetimeMs)
  newRef    = db.collection('sessions').doc(newSessionId)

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

`generateRawToken` is called exactly once per `rotateSession` invocation. Retried callbacks reuse the same
`newRawToken`/`newSessionId` closure values. Only the committed callback's writes reach Firestore.

---

## Corrected §4 — `revokeSession`: Idempotent NOT_FOUND handling

**Problem:** "Caller is responsible for ensuring the document exists (S5 logout route first validates via
`getSession`)." In production Firestore, `update()` on a non-existent document throws a NOT_FOUND error
(gRPC code 5). `revokeSession` is a standalone revocation primitive used by rotation, admin flows, and
security revocations — not only by S5 logout. Relying on callers to pre-validate is insufficient.

**Corrected algorithm** (replace the `update` call):

```
sessionId = makeSessionId(rawCookie, opts)
try {
  await db.collection('sessions').doc(sessionId).update({
    revoked:       true,
    revoked_at:    opts.now,
    revoke_reason: opts.reason,
  })
} catch (err) {
  // NOT_FOUND: doc absent = already unreachable = idempotent success
  if (err.code !== 'not-found' && err.code !== 5) throw err;
}
```

Remove the sentence "Caller is responsible for ensuring the document exists (S5 logout route first validates
via `getSession`)."

The existing idempotency note carries forward: updating an already-revoked document overwrites the same
values without error.

**Two tests added to Group 4** (new total: 5):

| Test name | Assertion |
|---|---|
| `revokeSession: NOT_FOUND does not throw — treats absent doc as idempotent success` | Override `update()` to throw `Object.assign(new Error(), { code: 'not-found' })`; assert no throw |
| `revokeSession: non-NOT_FOUND error from update() propagates` | Override `update()` to throw `Object.assign(new Error(), { code: 'permission-denied' })`; assert.rejects with that error |

---

## Corrected §5 — `touchSession`: Non-security best-effort audit designation

**Problem:** `touchSession` is not explicitly designated as non-security. The design (D2) states it is
audit-only, but the plan text lacks a formal commitment with enforcement implications for callers.

**Add the following JSDoc header to the `touchSession` algorithm section:**

```
/**
 * Non-security, best-effort audit update.
 *
 * Design commitments (enforced by caller contract, not by this function):
 *   - Must only be called AFTER getSession has already validated the session.
 *   - Does NOT re-check revoked or expires_at status. That is getSession's job.
 *   - A failed or skipped touchSession must not fail the calling request.
 *     Callers wrap in try/catch and proceed regardless.
 *   - The boolean return value is informational only. No authorization
 *     decision may depend on it.
 */
```

Algorithm is unchanged. The existing 3 Group 6 tests are unchanged.

---

## Corrected §6 — Input validation across all functions

**Problem:** No validation of raw tokens, HMAC keys, dates, durations, or revoke reasons. Functions must
fail closed on bad inputs. No raw secrets may appear in error codes, messages, or log output.

### 6a. Shared constant and helper

```javascript
const VALID_REVOKE_REASONS = new Set(['logout', 'rotation', 'link_event', 'admin', 'security']);
```

No exported `validateKeys` helper — validation is inlined per function.

### 6b. Per-function validation rules

| Function | Validation added |
|---|---|
| `makeSessionId(rawToken, opts)` | `rawToken` must be non-empty string → `INVALID_RAW_TOKEN`; `opts.sessionHashKey` must be present → `MISSING_SESSION_HASH_KEY` |
| `hashIp(ip, opts)` | If `ip` is truthy: `opts.auditHmacKey` must be present → `MISSING_AUDIT_HMAC_KEY`. Falsy `ip` returns `null` before validation. |
| `createSession(db, claims, opts)` | `sessionHashKey` present; `auditHmacKey` present; if both are present, must differ → `KEY_REUSE`; resolved `sessionLifetimeMs` must be finite positive integer → `INVALID_SESSION_LIFETIME` |
| `getSession(db, rawCookie, now, opts)` | `rawCookie` non-empty string → `INVALID_RAW_TOKEN`; `now` must be `Date` → `INVALID_NOW`; `sessionHashKey` present → `MISSING_SESSION_HASH_KEY` |
| `revokeSession(db, rawCookie, opts)` | `rawCookie` non-empty string → `INVALID_RAW_TOKEN`; `opts.reason` ∈ `VALID_REVOKE_REASONS` → `INVALID_REVOKE_REASON`; `opts.now` must be `Date` → `INVALID_NOW`; `sessionHashKey` present → `MISSING_SESSION_HASH_KEY` |
| `rotateSession(db, rawCookie, claims, opts)` | `rawCookie` non-empty string → `INVALID_RAW_TOKEN`; both keys present and distinct → `KEY_REUSE` / `MISSING_SESSION_HASH_KEY` / `MISSING_AUDIT_HMAC_KEY`; `sessionLifetimeMs` valid |
| `touchSession(db, rawCookie, now, opts)` | `rawCookie` non-empty string → `INVALID_RAW_TOKEN`; `sessionHashKey` present → `MISSING_SESSION_HASH_KEY` |
| `revokeAllSessions(db, app_user_id, opts)` | `app_user_id` non-empty string → `INVALID_APP_USER_ID`; `opts.reason` ∈ `VALID_REVOKE_REASONS` → `INVALID_REVOKE_REASON`; `opts.now` is `Date` → `INVALID_NOW` |

### 6c. No raw secrets in errors

Error objects carry only a `code` string field. No cookie value, raw token, HMAC key, or other secret
material may appear in any error message, stack annotation, or log call that originates from within
`sessionService.js`.

---

## Corrected §7 — `revokeAllSessions`: Race and partial-batch semantics

**Problem:** Race conditions and partial-batch failure semantics are undocumented. Tests do not cover batch
commit failure.

**Add to the `revokeAllSessions` algorithm section:**

> **Race semantics:** Sessions created after the query snapshot is taken are not included in this revocation.
> This is acceptable per design §7.5 — `revokeAllSessions` is snapshot-point revocation. Callers that run
> concurrent session creation (e.g., a new login during admin revocation) must accept this gap; the new
> session can be targeted by a subsequent call.
>
> **Partial-batch failure:** If `batch.commit()` succeeds for batch N but fails for batch N+1, sessions in
> batch N are permanently revoked; sessions in batch N+1 are not. `revokedCount` reflects the query snapshot
> count; it is not guaranteed to equal committed writes. Callers may retry — the `where('revoked', '==',
> false)` filter naturally excludes already-revoked sessions from the next snapshot, making retries safe.

**One test added to Group 7** (new total: 5):

| Test name | Assertion |
|---|---|
| `revokeAllSessions: batch.commit() failure propagates` | Seed 3 sessions; override `batch.commit()` to throw `new Error('firestore-commit-failed')`; assert.rejects with that error |

---

## Corrected §8 — `rotateSession`: Transaction retry closure test

**One test added to Group 5** (new total: 9):

| Test name | Assertion |
|---|---|
| `rotateSession: transaction callback reuses pre-generated newRawToken and newSessionId on Firestore retry` | See pattern below |

Pattern (mirrors S1 retry test exactly):

Override `db.runTransaction` to invoke the async callback twice. First invocation stages writes into a
local array and discards them (no commit). Second invocation stages writes and commits them. A
`generateRawToken` factory counts calls.

Assert:
- Factory called exactly **once** (before `runTransaction`)
- Both callback invocations wrote the same `session_id` (the pre-generated `newSessionId`) to the new
  session doc
- `db._store` has exactly 2 session docs after the call (old revoked + new)
- The returned `rawToken` equals the single factory output

---

## Corrected §9 — New Group 8: Input validation tests (6 tests)

| # | Test name | Function under test | Assertion |
|---|---|---|---|
| 1 | `input validation: KEY_REUSE when sessionHashKey equals auditHmacKey` | `createSession` | `opts.sessionHashKey === opts.auditHmacKey = 'same-key'`; `assert.rejects` → `{ code: 'KEY_REUSE' }` |
| 2 | `input validation: MISSING_SESSION_HASH_KEY when sessionHashKey absent` | `getSession` | Call with `opts = {}` (no `sessionHashKey`); `assert.rejects` → `{ code: 'MISSING_SESSION_HASH_KEY' }` |
| 3 | `input validation: INVALID_RAW_TOKEN on empty string rawCookie` | `getSession` | `rawCookie = ''`; `assert.rejects` → `{ code: 'INVALID_RAW_TOKEN' }` |
| 4 | `input validation: INVALID_SESSION_LIFETIME when sessionLifetimeMs is 0` | `createSession` | `opts.sessionLifetimeMs = 0`; `assert.rejects` → `{ code: 'INVALID_SESSION_LIFETIME' }` |
| 5 | `input validation: INVALID_SESSION_LIFETIME when sessionLifetimeMs is negative` | `createSession` | `opts.sessionLifetimeMs = -1`; `assert.rejects` → `{ code: 'INVALID_SESSION_LIFETIME' }` |
| 6 | `input validation: INVALID_REVOKE_REASON when reason not in allowed set` | `revokeSession` | `opts.reason = 'unknown'`; `assert.rejects` → `{ code: 'INVALID_REVOKE_REASON' }` |

---

## Updated Test Count

| Group | Original | Added | New total |
|---|---|---|---|
| 1 — Pure helpers | 6 | — | 6 |
| 2 — `createSession` | 7 | — | 7 |
| 3 — `getSession` | 5 | — | 5 |
| 4 — `revokeSession` | 3 | +2 (NOT_FOUND) | 5 |
| 5 — `rotateSession` | 8 | +1 (retry) | 9 |
| 6 — `touchSession` | 3 | — | 3 |
| 7 — `revokeAllSessions` | 4 | +1 (batch failure) | 5 |
| 8 — Input validation | 0 | +6 | 6 |
| **Total** | **36** | **+10** | **46** |

Regression gate command unchanged. S2 regression line:
```powershell
node --test backend/services/sessionService.test.js
# → 46 tests, 46 pass, 0 fail
```

---

## Decision-Gate Checklist

All items must be confirmed ✅ before S2 is approved.

| ID | Decision / Correction | Status |
|---|---|---|
| D1 | Session absolute lifetime = 30 days | Awaiting confirmation |
| D2 | Session inactivity expiry disabled for Phase A | Awaiting confirmation |
| R1 | Silent-default approval wording removed | ✅ Applied in REV1 |
| R2 | `newRawToken`/`newSessionId` generated before `db.runTransaction()` in `rotateSession` | ✅ Applied in REV1 |
| R3 | `revokeSession` catches NOT_FOUND; propagates other errors | ✅ Applied in REV1 |
| R4 | `touchSession` explicitly designated non-security best-effort audit | ✅ Applied in REV1 |
| R5 | Input validation on all functions; `SESSION_HASH_KEY ≠ AUDIT_HMAC_KEY`; no raw secrets in errors | ✅ Applied in REV1 |
| R6 | `SESSION_LIFETIME_MS` fails closed on invalid configured value | ✅ Applied in REV1 |
| R7 | `revokeAllSessions` race/partial-batch semantics documented; batch failure test added | ✅ Applied in REV1 |
| R8 | `rotateSession` transaction retry closure test added (Group 5) | ✅ Applied in REV1 |
| R9 | Group 8 input validation tests added (6 tests) | ✅ Applied in REV1 |

*D1 and D2 were user-confirmed before this revision was requested. Listing here for checklist completeness.*

---

*Awaiting approval to write code.*

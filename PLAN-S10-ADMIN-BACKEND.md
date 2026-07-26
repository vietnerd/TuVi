# PLAN-S10 - Admin Backend (Support/Ops Panel)

Status: plan only. No code, no deploy, no production configuration has been changed by this file.

Date written: 2026-07-18

Read first:
- `CLAUDE.md` (product overview, current pricing model, Firestore schema)
- `DISCOUNT-CODE-RULES.md` (promo code semantics this panel will surface)
- `IDENTITY_ACCOUNT_BUGS_HANDOFF.md` (identity/session invariants this panel must not violate)

## 1. Current Official State

Audited directly against the repo on 2026-07-18. Nothing below is inferred — every claim was checked against actual file contents.

- `frontend/admin/dashboard.html` exists but is a non-functional mockup:
  - Firebase config is a literal placeholder: `apiKey:'REPLACE_ME', authDomain:'REPLACE_ME', projectId:'REPLACE_ME', appId:'REPLACE_ME'`. It has never been filled in.
  - "Login" is a raw `prompt('Admin email:')` / `prompt('Admin password:')` pair, not a real form — trivially dismissible, and dismissing it does not hide the page.
  - Reads three Firestore collections directly via the client SDK (`onSnapshot`): `admin_metrics/realtime_counters`, `all_transactions`, `fpt_voice_queue`. **Nothing in the codebase ever writes to any of these three** — confirmed by repo-wide search. The dashboard would show empty/loading state forever even with a real config.
- `/admin` is mounted as a plain public static route (`backend/server.js`, `app.use('/admin', express.static(...))`) with **no auth middleware** — unlike every real API route, which goes through `sessionAuth`/`appCheckGuard`. Today this is low-risk only because there's no real data behind it.
- No `/api/admin/*` routes exist anywhere in `backend/routes/*.js` (14 route files checked).
- `firestore.rules` already defines:
  ```
  function isAdmin() { return request.auth != null && request.auth.token.isAdmin == true; }
  ```
  and uses it to gate reads on `admin_metrics`, `all_transactions`, `users/{userId}` (+ subcollections), `products`, `preset_questions`, `promo_codes`, `purchases`, `fpt_voice_queue`.
  **`setCustomUserClaims` is never called anywhere in this repo.** No code path can ever make `isAdmin` true. This rule is dead code today, not a working access-control mechanism.
- No admin-role concept exists in Firestore schema, no admin allowlist, no admin-account tooling in `scripts/`.
- Real operational data already exists and is what an admin panel would need to surface, but none of it is reachable from any admin surface today: `purchases`, `purchases_by_bank_ref`, `processed_webhook_events` (purchaseService.js, webhookHandlers.js), subscriptions/entitlements (subscriptionService.js, entitlementService.js, grantService.js), `promo_codes` (promoService.js, `scripts/disable-promos.js`), `users/{uid}/profiles/.../answers/.../readings` (tuviProfiles.js, freeAnswer.js, paidAnswer.js), Phong Thủy/Kinh Dịch usage (phongThuyAnalyze.js, iching.js), and `sessions`/`auth_identities`/`app_users` (admin-SDK-only by rule, by design — see `firestore.rules` lines ~57-59).

## 2. Goal

Build a real, minimal admin backend for **one operator (the owner)** to do support/ops work that currently has no tool at all:

- Look up a customer by uid/email and see their profiles, purchases, subscription/quota status, and entitlements in one place (the actual recurring need — "did this person's payment go through, what do they have access to").
- List/search recent purchases across all gateways (Stripe, ZaloPay, Bank QR/SePay).
- View and disable/re-enable promo codes without hand-running `scripts/disable-promos.js` against production.
- See basic usage numbers (redemptions, active subscriptions, daily Kinh Dịch claims) computed from real data, not a phantom `admin_metrics` doc nobody writes.

S10 is complete only when:

1. There is exactly one way to become an admin (a script that sets a real Firebase custom claim), and it is exercised against a real account before anything else ships.
2. Every admin-only data read and write goes through a backend `/api/admin/*` route gated by session auth **and** a verified `isAdmin` claim — never a raw Firestore client-SDK read from the browser.
3. The existing (currently dead) `isAdmin` rule in `firestore.rules` becomes real and enforced, or is deliberately left as defense-in-depth behind the new backend gate — not silently ignored.
4. Every write action (disable a promo code, revoke/adjust an entitlement) is logged to an audit trail with who did it and when.
5. The old placeholder dashboard.html is either replaced or explicitly deleted — it must not keep shipping a fake config and dead listeners.
6. A smoke test proves: a non-admin session gets 403 from every `/api/admin/*` route; an admin session can look up a real test purchase end-to-end.

## 3. Non-Goals

- No multi-role RBAC (support/finance/superadmin tiers, permission matrices). One `isAdmin` boolean is enough for a single-operator business — do not build for a team that doesn't exist yet.
- No client-SDK direct Firestore reads from the admin UI, even for "read-only" data — everything goes through backend routes so access control lives in one place (server-verified claim), not scattered across Firestore rules that are easy to get wrong silently (as already happened once).
- No automatic/bulk destructive actions (mass refunds, bulk entitlement grants) in this phase — every write action in Phase 1 acts on exactly one target the admin explicitly selected.
- No rebuilding of `all_transactions`/`admin_metrics`/`fpt_voice_queue` as literal collections — metrics are computed on demand from the real collections (`purchases`, subscriptions) that already exist, not a new denormalized feed that can drift out of sync.
- Not replacing `scripts/disable-promos.js` and other one-off ops scripts entirely — they remain valid for anything not yet wired into the panel.
- No production deploy or Firestore rules deploy happens as part of writing this plan.

## 4. Existing Middleware To Reuse (Do Not Reinvent)

- `backend/middleware/sessionAuth.js` — `req.auth = {uid, app_user_id, session_id}` from the `__session` cookie. Every admin route starts here, same as every other authenticated route.
- `backend/middleware/requireVerifiedIdentity.js` — the pattern to copy for the new `requireAdmin` middleware: it already does `firebaseAuth.getUser(req.auth.uid)` and inspects a field off the returned user record. `getUser()`'s return value includes `customClaims`, so `requireAdmin` is a small variation of this exact file, not new infrastructure.
- `backend/middleware/appCheck.js` (monitor mode) and `backend/middleware/distributedRateLimit.js` — apply the same App Check + rate-limit posture to admin routes as every other authenticated route, especially the admin login/claim-check path, since it's a new target for credential-stuffing attempts.
- `backend/services/receiptEmailService.js`-style "small dedicated service module, its own test file" convention — every new admin service module follows this shape.

## 5. Required Code/Config Work

### 5.1 Admin identity (do this first, verify against a real account before anything else)

- `scripts/grant-admin-claim.js` — takes a `--uid=<firebase-uid>` or `--email=<email>` argument, resolves to a uid if needed (`admin.auth().getUserByEmail`), calls `admin.auth().setCustomUserClaims(uid, { isAdmin: true })`. Mirrors the existing `--dry-run` / `--confirm-production` guard pattern used by `scripts/seed-products.js` — this is a production-identity change, same caution level as seeding.
- `scripts/revoke-admin-claim.js` — the inverse, same guard pattern. Needed from day one so a mistaken grant is reversible without touching Firebase Console by hand.
- Claims are cached in a user's existing ID token for up to an hour by default — note this in the script's own output so the owner isn't confused if access doesn't appear instantly (they may need to sign out/in, or the client needs to force-refresh the token, same pattern already used elsewhere in this codebase after Google link — see `IDENTITY_ACCOUNT_BUGS_HANDOFF.md` §2).

### 5.2 Backend: `backend/middleware/requireAdmin.js`

```js
// Same shape as requireVerifiedIdentity.js. Must run AFTER sessionAuth so
// req.auth.uid is already populated.
function makeRequireAdminMiddleware(firebaseAuth, errorCode = 'ADMIN_REQUIRED') {
  return async function requireAdmin(req, res, next) {
    try {
      const user = await firebaseAuth.getUser(req.auth.uid);
      if (!user.customClaims || user.customClaims.isAdmin !== true) {
        return res.status(403).json({ error: errorCode });
      }
      next();
    } catch (err) {
      if (err.code === 'auth/user-not-found') return res.status(401).json({ error: 'INVALID_SESSION' });
      console.error('[requireAdmin]', err.code || err.message);
      return res.status(500).json({ error: 'INTERNAL_ERROR' });
    }
  };
}
```

### 5.3 Backend: `backend/routes/admin.js` (new router, mounted at `/api/admin`)

Every route: `sessionAuth, requireAdmin, <rateLimiter>`, matching the existing route-factory pattern (`makeRouter({ db, firebaseAuth, opts })`, injectable deps for testability).

Phase 1 (read-only):

```
GET  /api/admin/whoami
     200 { uid, email } — frontend calls this once after login to confirm
     the isAdmin claim is actually present before rendering anything else.

GET  /api/admin/users/:uid
     Aggregates in one response: profile(s), subscriptions (tuvi_answers,
     phongthuy), entitlements, recent purchases for this uid. The core
     support-lookup screen.
     404 { error:'NOT_FOUND' } if the uid has no user doc at all.

GET  /api/admin/users/search?email=
     Resolves an email to a uid via firebaseAuth.getUserByEmail, then
     redirects the caller to use /api/admin/users/:uid (or inlines the
     same aggregation) — support staff usually have an email, not a uid.

GET  /api/admin/purchases?limit=&cursor=&gateway=&status=
     Paginated purchase list across all gateways, newest first. Filters
     are optional query params, not required.

GET  /api/admin/promo-codes
     Lists promo_codes docs with usedCount/status/perUserLimit/productId.
     Never returns the raw code (only ever hashed in Firestore — nothing
     to leak, but don't invent a raw-code field here either).

GET  /api/admin/metrics/summary?days=7
     Computed on demand: purchase count/revenue by gateway for the window,
     active subscription counts per key (tuvi_answers/phongthuy), Kinh Dịch
     daily-claim count. No caching in Phase 1 — traffic is one operator
     checking occasionally, premature to optimize.
```

Phase 2 (write actions — build only after Phase 1 is live and used for at least a few real days):

```
POST /api/admin/promo-codes/:code/disable
POST /api/admin/promo-codes/:code/enable
     Wraps the same logic as scripts/disable-promos.js, callable without
     shelling into production. Every call writes an admin_audit_log entry
     (see 5.4) before returning.
```

Explicitly NOT in Phase 2: entitlement revocation, refund triggers, or subscription cancellation from the admin UI — those touch money/payment-provider state and deserve their own dedicated review once Phase 1's read-only tool has proven useful, not bundled in speculatively now.

### 5.4 Audit log

- New collection `admin_audit_log/{autoId}`: `{ adminUid, adminEmail, action, target, before, after, at }`. Written by every Phase 2 write route, never by Phase 1 reads.
- No new service needed for Phase 1 since there's nothing to log yet — add `backend/services/adminAuditService.js` (`logAdminAction(db, {...})`, one function) when Phase 2 starts.

### 5.5 Firestore rules

- Two real options, pick one explicitly (see §11, this needs the owner's call, not mine to assume):
  - (a) Leave `isAdmin()` rule in place as defense-in-depth even though the backend API is now the real gate — harmless since the custom claim now actually gets issued (5.1), and it stops a *future* accidental client-SDK admin read from being wide open.
  - (b) Simplify the rules file by removing the now-partially-redundant `isAdmin()` branches on collections that will only ever be read through the new backend API anyway, keeping the rules file's actual enforced surface smaller and easier to audit.
- Either way: run `firebase deploy --only firestore:rules` only after 5.1's claim-issuance script has been verified against a real account — deploying a rule that references a claim nobody can hold yet is the same "silently unreachable" trap this collection is already in.

### 5.6 Frontend: rebuild `frontend/admin/dashboard.html`

- Real sign-in: reuse the exact Firebase email/password + Google sign-in pattern already built in `frontend/public/index.html`'s account/login screens (same `firebase.auth()` calls, same error-message mapping table) — no new auth UI pattern to invent.
- After sign-in, call `GET /api/admin/whoami` before rendering any admin content. A 403 here means "signed in, but not an admin" — show that distinctly from "not signed in at all."
- Replace the three dead `onSnapshot` listeners with `fetch()` calls to the Phase 1 routes above (`credentials:'include'`, same session-cookie flow every other page uses).
- Keep it a single static HTML file with inline React-via-Babel, matching every other frontend page in this repo (`frontend/public/index.html`, `frontend/iching/index.html`, etc.) — do not introduce a build step just for this one page.
- Delete the placeholder `REPLACE_ME` config and the `prompt()`-based login entirely rather than leaving them as dead code alongside the real implementation.

## 6. Data Flow (Phase 1, read path)

```
Admin's browser (frontend/admin/dashboard.html)
  → firebase.auth() sign-in (email/password or Google) — same as public/index.html
  → __session cookie minted via existing POST /api/auth/session (no change needed)
  → GET /api/admin/whoami   [sessionAuth, requireAdmin]
       requireAdmin calls firebaseAuth.getUser(uid) → checks customClaims.isAdmin
       403 if not admin → dashboard shows "not authorized", stops here
  → GET /api/admin/users/:uid | /api/admin/purchases | /api/admin/promo-codes | /api/admin/metrics/summary
       [sessionAuth, requireAdmin, distributedRateLimiter]
       → reads Firestore via Admin SDK (db.collection(...).get()), same as
         every existing backend service — NOT the client SDK, NOT gated by
         firestore.rules at all for this path (Admin SDK bypasses rules by
         design; rules only matter if something later reads directly from
         the browser, which Phase 1 deliberately avoids).
  → JSON response → rendered in the dashboard's React components
```

## 7. Smoke Test Matrix

| # | Scenario | Expected |
|---|---|---|
| 1 | Grant admin claim to a real test account via `scripts/grant-admin-claim.js --dry-run` | Prints intended change, writes nothing |
| 2 | Same, without `--dry-run`, against a real (non-production or clearly-marked test) account | `customClaims.isAdmin === true` confirmed via `admin.auth().getUser(uid)` read-back |
| 3 | Signed-in non-admin session calls any `/api/admin/*` route | 403 `ADMIN_REQUIRED` on every route, no data returned |
| 4 | No session at all calls any `/api/admin/*` route | 401, same as every other sessionAuth-gated route today |
| 5 | Signed-in admin session calls `GET /api/admin/users/:uid` for a real test purchase's uid | Returns profile + purchase + subscription/entitlement data matching what's actually in Firestore (cross-check manually) |
| 6 | Signed-in admin calls `GET /api/admin/purchases` | Paginated list, newest first, matches `purchases` collection contents |
| 7 | (Phase 2) Admin disables a test promo code via the new route | `promo_codes/{hash}.status` becomes `disabled`; `admin_audit_log` gets one new entry; a subsequent redemption attempt against that code fails the same way `scripts/disable-promos.js` already causes today |
| 8 | Revoke the test account's admin claim via `scripts/revoke-admin-claim.js` | Scenario 3's 403 result reproduces again for that same account |

## 8. Rollback Plan

- Every step here is additive (new middleware, new routes, new script, replaced frontend page) — nothing in the existing user-facing product depends on any of it.
- If something goes wrong after deploy: revert `backend/routes/admin.js`'s mount line in `server.js` (one line) to immediately take every `/api/admin/*` route back to 404, with zero effect on any other route.
- If a claim grant was a mistake: `scripts/revoke-admin-claim.js` reverses it in one call, no redeploy needed (claims are checked live against Firebase Auth on every request, not cached server-side).
- The old placeholder `dashboard.html` can be restored from git history if the rebuilt version needs to be rolled back for any reason, though given it was never functional, this is unlikely to matter in practice.

## 9. Acceptance Criteria

1. `scripts/grant-admin-claim.js` / `revoke-admin-claim.js` exist, both support `--dry-run`, both verified against a real account (Smoke Test #1, #2, #8).
2. `requireAdmin` middleware exists with its own test file (unit tests: admin passes, non-admin 403, unknown uid 401, matching the existing `requireVerifiedIdentity.test.js` shape).
3. All Phase 1 `/api/admin/*` routes exist, each with its own test file, each verified to 403 a non-admin session and 401 an unauthenticated one.
4. `frontend/admin/dashboard.html` no longer contains `REPLACE_ME` or any `prompt()`-based auth; loads real data via the new API for at least one real end-to-end lookup.
5. Full backend test suite still green after all of the above.
6. Nothing in this phase requires a Firestore rules deploy to function (rules deploy is Phase 1.5/owner's call, §11) — the backend Admin SDK path works regardless of rules content.

## 10. Suggested Implementation Order

1. `scripts/grant-admin-claim.js` + `revoke-admin-claim.js`, verified against one real test account (unblocks everything else — no point building gated routes before the gate can ever open).
2. `backend/middleware/requireAdmin.js` + its test file.
3. `GET /api/admin/whoami` — the smallest possible route, proves the whole chain (session → claim check → 200) before building anything that touches real business data.
4. `GET /api/admin/users/:uid` — the highest-value single route (the actual recurring support need).
5. `GET /api/admin/purchases`, `GET /api/admin/promo-codes`, `GET /api/admin/metrics/summary` — remaining Phase 1 reads, any order.
6. Rebuild `frontend/admin/dashboard.html` against the now-complete Phase 1 API.
7. Stop and use it for real for a few days before touching Phase 2 at all.
8. Only then: `admin_audit_log` + the two promo-code write routes (Phase 2).

## 11. Open Decisions Needing Owner Input

These are genuine judgment calls, not implementation details — flagging rather than assuming:

1. **Who gets the admin claim, and on which account?** Needs a real uid/email before step 1 of the implementation order can run at all.
2. **Firestore rules choice (§5.5):** keep `isAdmin()` as defense-in-depth, or trim it down since the backend API is now the real gate? Either is defensible; it changes what `firestore.rules` needs review/deploy attention going forward.
3. **Is the purchase/subscription lookup (`/api/admin/users/:uid`) actually the most urgent piece**, or is there a different recurring support pain point (e.g. manually resending a receipt email, manually re-triggering a stuck webhook) that should be prioritized into Phase 1 instead of assumed?
4. **Phase 2 timing** — build the promo-code disable/enable routes now alongside Phase 1, or genuinely wait and see if Phase 1 alone covers most needs first (recommended: wait, per Non-Goals — but this is the owner's operational call, not a technical one).

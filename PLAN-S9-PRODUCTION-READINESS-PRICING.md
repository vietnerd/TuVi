# PLAN-S9 - Production Readiness + Live Pricing Gate

Status: plan only. No code, no deploy, no production configuration has been changed by this file.

Date written: 2026-07-04

Read first:
- `SESSION_HANDOFF.md` section 24
- `AGENT_BRIEF.md`
- `PLAN-S8-FRONTEND-SESSION-CHECKOUT.md`

Do not use `CLAUDE.md` or `README.md` as product truth. They describe the old pre-pivot product.

## 1. Current Official State

- Steps 1-8 are done locally.
- Step 6.5 slices S1-S6 are done locally.
- Backend regression is 411/411 pass, 0 fail, verified 2026-07-03.
- Frontend Step 8 is wired to the current session-cookie backend flow.
- No production deploy has happened.
- Product pricing is still disabled. Checkout may legitimately return `409 PRODUCT_NOT_PURCHASABLE`.
- There is no real Firebase Auth provider flow yet. The S8 frontend only has a temporary manual Firebase UID + ID token bridge.
- SePay live dashboard details are still unverified.

## 2. Goal

Prepare the app for the first production pricing enablement without weakening the auth, payment, or entitlement invariants already implemented.

S9 is complete only when:

1. The frontend can obtain Firebase ID tokens through a real Firebase Auth provider flow.
2. `POST /api/auth/session` works end-to-end from the deployed frontend origin using `credentials:'include'`.
3. Stripe live checkout and webhook signature verification are confirmed against the live dashboard.
4. ZaloPay live order creation and callback MAC verification are confirmed against the live merchant settings.
5. SePay live QR generation, dashboard callback payload, webhook URL, and API-key auth format are confirmed against the live account.
6. The product pricing gate is enabled only after all provider checks pass.
7. A small live smoke test proves that paid checkout writes `purchases`, completes via webhook/callback, and grants the expected profile-scoped entitlement.

## 3. Non-Goals

- Do not deploy before the verification checklist is ready to execute.
- Do not remove the legacy payment/orchestrator routes in `server.js`.
- Do not redesign purchase, entitlement, or grant schemas.
- Do not add provider payload trust for `uid`, `profileId`, amount, or grants.
- Do not bypass `PRODUCT_NOT_PURCHASABLE` before provider verification is complete.
- Do not log or expose Firebase ID tokens, session raw tokens, webhook secrets, API keys, or provider MAC inputs containing secrets.

## 4. Existing Routes And Gates

Frontend-auth route:

```text
POST   /api/auth/session
DELETE /api/auth/session
POST   /api/auth/session/rotate
```

Protected product routes:

```text
POST /api/profiles/:profileId/free-answer
POST /api/profiles/:profileId/question-answer
POST /api/checkout/promo
POST /api/checkout/stripe/session
POST /api/checkout/zalopay/order
POST /api/checkout/bank-qr/order
```

Webhook/callback routes:

```text
POST /api/webhooks/stripe
POST /api/webhooks/zalopay
POST /api/webhooks/sepay
```

Current pricing gate:

```json
{
  "productId": "tuvi.questions.full",
  "status": "draft",
  "pricing": {
    "usd": { "amountMinor": 0, "currency": "USD", "enabled": false },
    "vnd": { "amountMinor": 0, "currency": "VND", "enabled": false }
  }
}
```

`purchaseService.createPendingPurchase` refuses checkout unless the selected currency has `enabled:true` and a configured amount. This is the intended Step 9 release gate.

## 5. Required Code/Config Work

### 5.1 Firebase Auth Provider Flow

Replace the temporary manual token bridge with a real Firebase client login flow.

Required decisions:

- Choose the first provider to launch with, likely Google or email/password.
- Confirm the production Firebase project.
- Confirm authorized domains for the deployed frontend origin.
- Confirm frontend Firebase config values are injected safely for the production build.
- Preserve the existing backend contract: client obtains a Firebase ID token, then calls `POST /api/auth/session` with `{ idToken }` and `credentials:'include'`.

Implementation requirements:

- Keep the `__session` cookie HttpOnly.
- Keep all protected calls on `credentials:'include'`.
- Do not send `Authorization: Bearer` to the migrated protected routes.
- Keep logout wired to `DELETE /api/auth/session`.
- Remove or hide the manual Firebase UID/token fields from production UI after the real provider works.
- Keep a development-only way to use the manual bridge if needed, but do not expose it to real users.

Verification:

- Login from the production frontend origin.
- Confirm Firebase returns an ID token for the signed-in user.
- Confirm `POST /api/auth/session` sets `__session`.
- Confirm one protected route succeeds with only the cookie.
- Confirm logout revokes the local session and protected routes fail afterward.
- Confirm wrong origins fail before token verification.

### 5.2 Production Environment Variables

Prepare and verify the production environment without printing secret values.

Required values:

```text
ALLOWED_ORIGINS
STRIPE_SECRET_KEY
STRIPE_WEBHOOK_SECRET
ZALOPAY_APP_ID
ZALOPAY_KEY1
ZALOPAY_MAC_KEY
SEPAY_ACCOUNT_NUMBER
SEPAY_BANK_CODE
SEPAY_ACCOUNT_NAME
SEPAY_API_KEY
```

Checks:

- `ALLOWED_ORIGINS` contains only canonical HTTPS production origins, comma-separated if multiple.
- Firebase Admin credentials are present in the deployment environment.
- Stripe secret key and webhook secret are from the same live Stripe account/mode.
- ZaloPay keys are live merchant keys, not sandbox keys.
- SePay API key matches the live dashboard callback header.
- No secret is committed into the repo.

### 5.3 Stripe Live Verification

Current route:

```text
POST /api/checkout/stripe/session
```

Current webhook:

```text
POST /api/webhooks/stripe
```

Current handler rules:

- Signature verification uses `stripe.webhooks.constructEvent`.
- New entitlement flow handles only `checkout.session.completed` with `metadata.flowVersion === 'entitlements_v1'`.
- Metadata must remain only `{ purchaseId, flowVersion }`.
- Legacy events must still fall through to the existing orchestrator branch.

Live checklist:

- Create the live Stripe webhook endpoint for `/api/webhooks/stripe`.
- Subscribe at minimum to `checkout.session.completed`.
- Verify the live webhook signing secret is configured as `STRIPE_WEBHOOK_SECRET`.
- Confirm live Checkout Session success/cancel URLs are acceptable for the production frontend.
- Confirm a successful live event reaches `handleStripeEvent`.
- Confirm a duplicate event is idempotent through `processed_webhook_events/{event.id}`.
- Confirm the purchase is completed using canonical Firestore purchase data, not Stripe metadata amount/user fields.

### 5.4 ZaloPay Live Verification

Current route:

```text
POST /api/checkout/zalopay/order
```

Current callback:

```text
POST /api/webhooks/zalopay
```

Current handler rules:

- Order creation currently posts to the sandbox API URL in `backend/routes/checkout.js`.
- Callback MAC verification uses `ZALOPAY_MAC_KEY`.
- New entitlement flow handles callbacks only when `embed_data.flowVersion === 'entitlements_v1'`.
- `embed_data` must remain only `{ purchaseId, flowVersion }`.
- Legacy callbacks must still fall through to the existing orchestrator branch.

Required S9 decision:

- Introduce an explicit ZaloPay environment mode or endpoint variable before live launch, so sandbox and live order URLs cannot be confused.

Live checklist:

- Confirm the live ZaloPay order-create endpoint and required parameters from the merchant dashboard/current docs.
- Confirm whether `ZALOPAY_KEY1` and `ZALOPAY_MAC_KEY` are the correct live keys for create-order MAC vs callback MAC.
- Configure the live callback URL to `/api/webhooks/zalopay`.
- Run one low-value live order after pricing is enabled.
- Confirm callback `data` parses and `mac` verifies.
- Confirm callback completes the canonical pending purchase and writes the entitlement.
- Confirm callback retry is idempotent.

### 5.5 SePay Live Verification

Current route:

```text
POST /api/checkout/bank-qr/order
```

Current webhook:

```text
POST /api/webhooks/sepay
```

Current implementation facts:

- QR URL is built as `https://qr.sepay.vn/img?acc=...&bank=...&amount=...&des=...`.
- `bankRefCode = 'DH' + purchaseId.replace(/-/g, '').slice(0, 12).toUpperCase()`.
- Lookup uses `purchases_by_bank_ref/{bankRefCode}`.
- Webhook auth currently requires exactly `Authorization: Apikey ${SEPAY_API_KEY}`.
- Handler accepts `payload.code`, otherwise extracts `DH[0-9A-F]{12}` from `payload.content`.
- Handler reads `payload.transferAmount`.
- Underpaid transfer marks `underpaidAt` and `underpaidAmount`, but does not grant.
- Paid-enough transfer completes the purchase.

Live checklist:

- Confirm the live QR image endpoint and query parameters.
- Confirm accepted `bank` code format for `SEPAY_BANK_CODE`.
- Confirm the dashboard callback URL for `/api/webhooks/sepay`.
- Confirm the dashboard sends the exact auth header format expected by the app.
- Capture a real callback payload shape from the live dashboard or dashboard test tool.
- Confirm field names for transaction ID, reference code, content/description, amount, and optional code.
- Add a payload normalization layer if live field names differ from the current test assumptions.
- Add tests for the live payload shape before enabling Bank QR pricing.
- Confirm unknown or missing bank reference returns success to SePay but does not grant.
- Confirm underpaid transfer does not grant.
- Confirm exact amount and overpaid transfer do grant.

## 6. Pricing Enablement Plan

Pricing must stay disabled until sections 5.1-5.5 are complete.

Target product:

```text
products/tuvi.questions.full
```

Required production values:

```text
status: "active"
pricing.usd.amountMinor: real USD cents
pricing.usd.enabled: true
pricing.vnd.amountMinor: real VND minor amount
pricing.vnd.enabled: true
```

Important implementation note:

- `scripts/seed-products.js` intentionally refuses production Firestore writes. Do not bypass this casually.
- S9 should add either a narrowly guarded production pricing migration or a documented manual console procedure with before/after snapshots.
- Any production pricing write must be reversible by setting `enabled:false` for both currencies.

Recommended guardrails for a production pricing migration:

- Require an explicit flag such as `--confirm-production-pricing`.
- Require production project ID confirmation.
- Print only non-secret product diffs.
- Refuse if amount is zero while enabled is true.
- Update only `products/tuvi.questions.full`.
- Preserve existing grants unchanged.
- Write `updatedAt`.
- Support a dry-run mode.

## 7. Smoke Test Matrix

Run after deployment to a staging or production-like environment, before public launch.

Auth:

- Login succeeds with the real provider.
- Session cookie is created.
- Protected free answer route succeeds.
- Logout invalidates the session.

Stripe:

- Checkout route returns a live Checkout URL after USD pricing is enabled.
- Successful payment creates and completes one `purchases` doc.
- Webhook writes one `processed_webhook_events` doc.
- Entitlement unlocks the paid question for the profile.
- Webhook retry does not duplicate grants.

ZaloPay:

- Order route returns a live order URL after VND pricing is enabled.
- Callback MAC verifies.
- Purchase completes and grants entitlement.
- Callback retry is idempotent.

SePay:

- Bank QR route returns QR image URL and bank details after VND pricing is enabled.
- Transfer with correct memo/reference completes purchase.
- Underpaid transfer does not grant.
- Duplicate callback is idempotent.

Frontend:

- Locked paid question shows purchase options before entitlement.
- Successful provider return tells the user to retry/check the selected paid question.
- Paid question succeeds after entitlement exists.
- `PRODUCT_NOT_PURCHASABLE` renders cleanly if pricing is disabled again.

## 8. Rollback Plan

Fast rollback:

- Set `pricing.usd.enabled:false`.
- Set `pricing.vnd.enabled:false`.
- Leave webhook endpoints online so already-paid callbacks can still complete.

Provider-specific rollback:

- Disable Stripe Checkout entry point in UI if Stripe is failing.
- Disable ZaloPay button if ZaloPay live callback is failing.
- Disable Bank QR button if SePay callback payload/auth is mismatched.

Do not delete pending purchases during rollback. They are the audit trail for payments already initiated.

## 9. Acceptance Criteria

S9 can be marked complete only when:

- Real Firebase Auth provider login works without the manual token bridge in production UI.
- Production origin is accepted by `ALLOWED_ORIGINS`; unlisted origins fail.
- Stripe live checkout and webhook signature verification are proven.
- ZaloPay live order creation and callback MAC verification are proven.
- SePay live QR and callback payload/auth are proven.
- Pricing is enabled with non-zero real amounts only after the above checks pass.
- At least one live or provider-approved end-to-end payment path grants the correct entitlement.
- Backend regression still passes after any code/config changes.
- `SESSION_HANDOFF.md` and `AGENT_BRIEF.md` are updated with the final S9 result.

## 10. Suggested Implementation Order

1. Add real Firebase Auth provider frontend flow while keeping backend session contract unchanged.
2. Verify production environment configuration without enabling pricing.
3. Add ZaloPay live endpoint/mode separation if needed.
4. Add SePay live payload normalization/tests if needed.
5. Add a guarded pricing migration or documented manual pricing procedure.
6. Re-run backend regression.
7. Deploy to the chosen environment.
8. Configure provider dashboard callback URLs.
9. Enable pricing.
10. Run smoke tests.
11. Update handoff docs.

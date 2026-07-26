 # PLAN-S8 - Frontend Session + Locked Questions + Checkout

Status: plan only. No code has been changed by this file.

Read first:
- `SESSION_HANDOFF.md`
- `AGENT_BRIEF.md`
- `SESSION_HANDOFF.md` sections 21-23

Do not use `CLAUDE.md` or `README.md` as product truth. They describe the old pre-pivot product.

## Goal

Wire the real frontend to the current backend entitlement flow:

- Session-cookie auth through `POST /api/auth/session`
- 8 preset questions
- 1 free answer
- 7 locked paid answers
- Promo checkout
- Stripe checkout
- ZaloPay checkout
- Bank QR checkout through SePay

No production deploy in this step.

## Current Backend Facts

Protected routes now require the `__session` cookie:

```text
POST /api/profiles/:profileId/free-answer       (NOT /api/free-answer — profileId is a URL param, not a body field)
POST /api/profiles/:profileId/question-answer   (NOT /api/paid-answer — route name is question-answer, and profileId is a URL param)
POST /api/checkout/promo
POST /api/checkout/stripe/session
POST /api/checkout/zalopay/order
POST /api/checkout/bank-qr/order
```

**Verified directly against `backend/routes/freeAnswer.js:31` and `backend/routes/paidAnswer.js:34`
(`router.post('/profiles/:profileId/free-answer', ...)` / `router.post('/profiles/:profileId/question-answer', ...)`,
both mounted at `/api` in `server.js`) — do not use simplified paths, they do not exist.**

Request body for both: `{ "qId": "q_overview" }` — `profileId` goes in the URL path, not the JSON body (unlike the checkout routes below, which DO take `profileId` in the body).

Frontend must send:

```js
credentials: 'include'
```

Frontend must stop sending:

```text
Authorization: Bearer <token>
```

to the protected S6/S7/S7.5 routes.

## Important Constraints

- Product pricing is still disabled until Step 9.
- Checkout routes may return `409 PRODUCT_NOT_PURCHASABLE`.
- This is expected and must render as a clean UI state, not a crash.
- SePay live dashboard details are still unverified.
- Bank QR UI can be implemented against the backend response shape, but production needs real SePay verification first.
- No Firebase Auth provider is configured yet, so real end-to-end login may still be blocked operationally.

## Files To Inspect Before Coding

Frontend:

```text
frontend/public/index.html
frontend/public/**
frontend/**
```

Backend contracts:

```text
backend/routes/authSession.js
backend/routes/freeAnswer.js
backend/routes/paidAnswer.js
backend/routes/promoCheckout.js
backend/routes/checkout.js
backend/routes/bankQrCheckout.js
backend/middleware/sessionAuth.js
```

Docs:

```text
SESSION_HANDOFF.md
AGENT_BRIEF.md
```

## Auth Session Flow

After Firebase login:

1. Get Firebase ID token from the signed-in user.
2. Call:

```js
await fetch('/api/auth/session', {
  method: 'POST',
  credentials: 'include',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ idToken }),
});
```

3. Backend sets the HttpOnly `__session` cookie.
4. Store only safe UI state client-side, not the session token.
5. All protected backend calls use `credentials:'include'`.

Logout:

```js
await fetch('/api/auth/session', {
  method: 'DELETE',
  credentials: 'include',
});
```

## Question Flow

The UI should present 8 preset questions.

Question 1:
- Free.
- Calls `POST /api/profiles/:profileId/free-answer` with body `{ qId }`.
- **The free question is locked to whichever `qId` is claimed first — the profile
  doc's `freeSlot.qId` cannot change after the first call.** If the user tries a
  different `qId` after already claiming one, the route returns
  `409 { error:'WRONG_QUESTION', lockedQId }` — the UI must handle this (e.g. only
  let the user pick their free question once, or show which question is already
  locked in).

Questions 2-8:
- Locked until entitlement exists.
- Calls `POST /api/profiles/:profileId/question-answer` with body `{ qId }`.
- If backend returns `403 ENTITLEMENT_REQUIRED`, show purchase options.

Expected free-answer states (`backend/routes/freeAnswer.js`):

```text
200 answer returned
202 processing, retry later (Retry-After: 3)
400 MISSING_QID
403 FORBIDDEN                (profileId not owned by caller — note: 403 here, not 404)
404 QUESTION_NOT_FOUND
409 WRONG_QUESTION            (see note above)
409 EXHAUSTED
502 AI_TIMEOUT
502 AI_ERROR
```

Expected paid-answer states (`backend/routes/paidAnswer.js`):

```text
200 answer returned
202 processing, retry later (Retry-After: 3)
400 MISSING_QID
403 ENTITLEMENT_REQUIRED
403 ENTITLEMENT_EXPIRED
403 ENTITLEMENT_NOT_YET_VALID
404 PROFILE_NOT_FOUND         (note: 404 here, not 403 — inconsistent with free-answer's
                                403 FORBIDDEN for the same "not owned" case; the UI
                                should treat both as "you don't have access to this profile")
404 QUESTION_NOT_FOUND
409 AI_RETRY_EXHAUSTED
502 AI_TIMEOUT
502 AI_ERROR
```

## Promo Checkout

Route:

```text
POST /api/checkout/promo
```

Request:

```json
{
  "profileId": "...",
  "code": "..."
}
```

Use:

```js
credentials: 'include'
```

After success:
- Retry the locked paid question.
- Or refresh entitlement state if a status endpoint exists.

Known errors to render (`backend/routes/promoCheckout.js`):

```text
400 MISSING_FIELDS
401 MISSING_SESSION / INVALID_SESSION / SESSION_REVOKED / SESSION_EXPIRED
404 NOT_FOUND                  (profileId not owned)
404 PROMO_NOT_FOUND
409 PROMO_DISABLED
409 PROMO_EXHAUSTED
409 PROMO_USER_LIMIT_EXCEEDED
410 PROMO_EXPIRED
410 PROMO_NOT_YET_VALID
500 INTERNAL_ERROR
```

Success body: `{ status:"redeemed", purchaseId, alreadyRedeemed: boolean }` — `alreadyRedeemed:true`
means the same code was already redeemed for this profile (idempotent replay, not an error).

## Stripe Checkout

Route:

```text
POST /api/checkout/stripe/session
```

Request:

```json
{
  "profileId": "..."
}
```

Response:

```json
{
  "url": "https://...",
  "purchaseId": "..."
}
```

Frontend behavior:
- Redirect browser to `url`.
- On return to `/app?payment=success`, show pending/refresh UI.
- Retry the paid question or entitlement check.

Known errors to render:

```text
400 MISSING_FIELDS
401 MISSING_SESSION
404 NOT_FOUND
409 PRODUCT_NOT_PURCHASABLE
503 STRIPE_NOT_CONFIGURED
```

## ZaloPay Checkout

Route:

```text
POST /api/checkout/zalopay/order
```

Request:

```json
{
  "profileId": "..."
}
```

Response:

```json
{
  "orderUrl": "https://...",
  "purchaseId": "..."
}
```

Frontend behavior:
- Redirect/open `orderUrl`.
- Show payment pending after return.
- Retry paid question or entitlement check.

Known errors to render:

```text
400 MISSING_FIELDS
401 MISSING_SESSION
404 NOT_FOUND
409 PRODUCT_NOT_PURCHASABLE
503 ZALOPAY_NOT_CONFIGURED
```

## Bank QR Checkout

Route:

```text
POST /api/checkout/bank-qr/order
```

Request:

```json
{
  "profileId": "..."
}
```

Response:

```json
{
  "qrImageUrl": "https://qr.sepay.vn/...",
  "bankRefCode": "DH...",
  "purchaseId": "...",
  "bank": {
    "accountNumber": "...",
    "bankCode": "...",
    "accountName": "..."
  }
}
```

Frontend behavior:
- Display QR image.
- Display bank account number.
- Display bank code/name.
- Display `bankRefCode` prominently.
- Tell user to keep the transfer content/reference unchanged.
- Show payment pending state.
- Provide a "Check unlock" action that retries the paid question or entitlement check.

Known errors to render:

```text
400 MISSING_FIELDS
401 MISSING_SESSION
404 NOT_FOUND
409 PRODUCT_NOT_PURCHASABLE
503 BANK_QR_NOT_CONFIGURED
```

## Polling / Unlock Check

Before coding polling, inspect whether a backend entitlement/status endpoint already exists.

Preferred order:

1. If a status endpoint exists, poll it.
2. If no status endpoint exists, use a manual "Check unlock" button that retries `POST /api/profiles/:profileId/question-answer`.
3. Do not invent frontend calls to routes that do not exist.

If Step 8 needs a new backend status route, create a separate plan before coding it.

## UI Error Mapping

Render these cleanly:

```text
MISSING_SESSION              -> ask user to sign in again
INVALID_SESSION              -> ask user to sign in again
SESSION_REVOKED              -> ask user to sign in again
SESSION_EXPIRED              -> ask user to sign in again
PRODUCT_NOT_PURCHASABLE      -> payment is not enabled yet
STRIPE_NOT_CONFIGURED        -> Stripe is not configured
ZALOPAY_NOT_CONFIGURED       -> ZaloPay is not configured
BANK_QR_NOT_CONFIGURED       -> Bank QR is not configured
ENTITLEMENT_REQUIRED         -> show purchase options
ENTITLEMENT_EXPIRED          -> show purchase options
NOT_FOUND                    -> profile not found or unavailable
FORBIDDEN                    -> profile not found or unavailable (free-answer's "not owned" case — treat same as NOT_FOUND/PROFILE_NOT_FOUND)
PROFILE_NOT_FOUND             -> profile not found or unavailable (paid-answer's "not owned" case — same treatment)
WRONG_QUESTION                -> your free question is already locked to a different one; show `lockedQId`
MISSING_FIELDS                -> internal validation error, should not normally happen if the form is complete
MISSING_QID                  -> internal validation error, should not normally happen
QUESTION_NOT_FOUND            -> question unavailable, try another
AI_TIMEOUT                   -> allow retry
AI_ERROR                     -> allow retry
AI_RETRY_EXHAUSTED           -> explain retry limit reached
PROMO_NOT_FOUND                -> code not found, check spelling
PROMO_DISABLED / PROMO_EXHAUSTED / PROMO_USER_LIMIT_EXCEEDED -> code no longer usable
PROMO_EXPIRED / PROMO_NOT_YET_VALID -> code not valid right now
```

## Verification

Run backend regression:

```powershell
& 'C:\Users\Happiness\AppData\Local\ms-playwright-go\1.57.0\node.exe' --test backend/middleware/auth.test.js backend/middleware/ownership.test.js backend/services/freeAnswerService.test.js backend/routes/freeAnswer.test.js scripts/seed-products.test.js scripts/seed-questions.test.js backend/services/entitlementService.test.js backend/services/paidAnswerService.test.js backend/routes/paidAnswer.test.js backend/services/grantService.test.js backend/services/promoService.test.js backend/routes/promoCheckout.test.js scripts/seed-promos.test.js backend/services/authIdentityService.test.js backend/services/sessionService.test.js backend/middleware/sessionAuth.test.js backend/routes/authSession.test.js backend/services/purchaseService.test.js backend/services/webhookHandlers.test.js backend/routes/checkout.test.js backend/routes/bankQrCheckout.test.js
```

Expected current baseline:

```text
411 pass, 0 fail
```

Frontend smoke checks:

- Search frontend for `Authorization` and `Bearer`; protected routes should not use them.
- Search frontend for protected fetch calls; they should use `credentials:'include'`.
- Login path calls `POST /api/auth/session`.
- Logout path calls `DELETE /api/auth/session`.
- Free question can call `/api/profiles/:profileId/free-answer` (not `/api/free-answer`).
- Locked question can call `/api/profiles/:profileId/question-answer` (not `/api/paid-answer`).
- `ENTITLEMENT_REQUIRED` shows purchase options.
- Stripe button calls `/api/checkout/stripe/session`.
- ZaloPay button calls `/api/checkout/zalopay/order`.
- Bank QR button calls `/api/checkout/bank-qr/order`.
- Config/pricing errors render cleanly.

## Handoff Update After Coding

After Step 8 implementation:

1. Update `SESSION_HANDOFF.md` with an S8 complete record.
2. Update `AGENT_BRIEF.md`.
3. Include exact files changed.
4. Include exact tests/smoke checks run.
5. Keep production deploy blocked until Step 9 and live provider verification are done.

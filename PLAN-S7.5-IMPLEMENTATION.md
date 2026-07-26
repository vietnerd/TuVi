# PLAN-S7.5 Implementation Plan - Bank QR / SePay

Status: plan only. No code has been changed by this file.

Source of truth:
- `SESSION_HANDOFF.md`
- `AGENT_BRIEF.md`
- `PLAN-S7.5.md`

Important warning:
- SePay webhook field names and QR image endpoint are assumptions from public docs.
- Before production, verify them in the actual SePay dashboard.
- Code should follow this plan, but deployment must wait for live provider verification.

## Goal

Add a third payment gateway:

```text
gateway: "bank_qr"
provider: SePay
```

User scans a VietQR-style bank QR code. SePay watches bank account transactions and calls our webhook when a matching transfer arrives.

Reuse existing S7 primitives:
- `purchaseService.createPendingPurchase`
- `purchaseService.completePurchase`
- `grantService.writeGrants`
- `processed_webhook_events/{providerEventId}` idempotency

Do not create new entitlement/grant logic.

## Files To Add

```text
backend/routes/bankQrCheckout.js
backend/routes/bankQrCheckout.test.js
```

## Files To Modify

```text
backend/services/webhookHandlers.js
backend/services/webhookHandlers.test.js
backend/server.js
.env.example
SESSION_HANDOFF.md
AGENT_BRIEF.md
```

## Schema Additions

Add fields to existing `purchases/{purchaseId}` documents:

```js
{
  bankRefCode: string,
  underpaidAt: Date | undefined,
  underpaidAmount: number | undefined
}
```

Add new top-level lookup collection:

```text
purchases_by_bank_ref/{bankRefCode}
```

Document shape:

```js
{
  purchaseId: string
}
```

Bank reference code function:

```js
function makeBankRefCode(purchaseId) {
  return 'DH' + purchaseId.replace(/-/g, '').slice(0, 12).toUpperCase();
}
```

## Checkout Route

Create `backend/routes/bankQrCheckout.js`.

Route:

```text
POST /checkout/bank-qr/order
```

Mounted under `/api`, final path:

```text
POST /api/checkout/bank-qr/order
```

Auth:
- Use `makeSessionAuthMiddleware`.
- No Bearer fallback.
- Use `req.auth.uid`.

Request body:

```json
{
  "profileId": "profile-id"
}
```

Required config:

```text
SEPAY_ACCOUNT_NUMBER
SEPAY_BANK_CODE
```

Optional config:

```text
SEPAY_ACCOUNT_NAME
```

Flow:

1. Validate session cookie.
2. Validate request body has `profileId` (non-empty string) → else `400 { error: 'MISSING_FIELDS' }` (same code as `checkout.js`/`promoCheckout.js`, not a generic "validation error").
3. Validate required SePay bank config → else `503 { error: 'BANK_QR_NOT_CONFIGURED' }`.
3.5. **`checkOwnership(uid, profileId)` → `404 { error: 'NOT_FOUND' }` if not owned.** Do not skip this — every other checkout route (`checkout.js` for Stripe/ZaloPay, `promoCheckout.js`) performs this check before creating a purchase, specifically to (a) avoid leaking whether a profileId belongs to another user (hide-existence via 404, not 403) and (b) avoid creating orphaned `purchases`/`purchases_by_bank_ref` docs for profiles the caller doesn't own. Reuse `makeOwnershipChecker(db)` from `../middleware/ownership`, same as the other two checkout routes.
4. Call `createPendingPurchase`, and **map its thrown errors the same way `checkout.js`'s `mapPurchaseError` does** — do not let these fall through to a generic 500:
   - `PRODUCT_NOT_FOUND` → `500 { error: 'INTERNAL_ERROR' }` (config bug)
   - `PRODUCT_HAS_NO_GRANTS` → `500 { error: 'INTERNAL_ERROR' }` (config bug)
   - `PRODUCT_NOT_PURCHASABLE` → `409 { error: 'PRODUCT_NOT_PURCHASABLE' }` — **this is the expected, normal response until Step 9 enables real pricing, not a bug** — it must stay a distinct 409, not collapse into the generic 500 catch-all, since this is the safety gate that keeps this gateway un-chargeable until Step 9.

```js
createPendingPurchase(db, {
  uid: req.auth.uid,
  profileId,
  productId,
  gateway: 'bank_qr',
  currency: 'vnd'
})
```

5. Generate `bankRefCode` from `purchaseId`.
6. Update `purchases/{purchaseId}` with `bankRefCode`.
7. Write `purchases_by_bank_ref/{bankRefCode}` with `{ purchaseId }`.
8. Build QR image URL:

```text
https://qr.sepay.vn/img?acc=<accountNumber>&bank=<bankCode>&amount=<amountMinor>&des=<bankRefCode>
```

9. Return:

```json
{
  "qrImageUrl": "...",
  "bankRefCode": "DH...",
  "purchaseId": "...",
  "bank": {
    "accountNumber": "...",
    "bankCode": "...",
    "accountName": "..."
  }
}
```

## SePay Webhook Handler

Modify `backend/services/webhookHandlers.js`.

Add:

```js
async function handleSePayCallback(db, payload, opts = {})
```

Export it.

Reference extraction:

```js
payload.code || extractCodeFromContent(payload.content)
```

Content regex:

```js
/DH[0-9A-F]{12}/
```

Provider event id:

```js
payload.id ?? payload.referenceCode
```

Provider transaction id:

```js
payload.referenceCode ?? payload.id
```

Amount field:

```js
payload.transferAmount
```

Flow:

1. Extract `bankRefCode`.
2. If no code, return:

```js
{ handled: false }
```

3. Lookup `purchases_by_bank_ref/{bankRefCode}`.
4. If not found, return:

```js
{ handled: false }
```

5. Load `purchases/{purchaseId}`.
6. Compare:

```js
payload.transferAmount >= purchase.priceSnapshot.amountMinor
```

7. If underpaid:
   - update purchase:

```js
{
  underpaidAt: new Date(),
  underpaidAmount: payload.transferAmount
}
```

   - return:

```js
{ handled: true, underpaid: true }
```

   - do not call `completePurchase`.
   - do not grant entitlement.

8. If paid enough, call:

```js
completePurchase(db, {
  purchaseId,
  providerEventId,
  gatewayEventId: providerEventId,
  providerPaymentId: null,
  providerTransactionId
})
```

9. Return handled completion result.

## Server Wiring

Modify `backend/server.js`.

Import:

```js
const { makeBankQrCheckoutRouter } = require('./routes/bankQrCheckout');
const { handleSePayCallback } = require('./services/webhookHandlers');
```

Mount:

```js
app.use('/api', makeBankQrCheckoutRouter({ db }));
```

Add webhook route:

```text
POST /api/webhooks/sepay
```

Auth rule:

```text
Authorization: Apikey ${SEPAY_API_KEY}
```

Behavior:
- Missing `SEPAY_API_KEY` config: `401`
- Missing/wrong authorization header: `401`
- Auth OK: call `handleSePayCallback(db, req.body)`
- Always return `{ success: true }` after auth succeeds, even if unmatched
- Internal error: `500`

## Environment Variables

Modify `.env.example`:

```env
SEPAY_API_KEY=
SEPAY_ACCOUNT_NUMBER=
SEPAY_BANK_CODE=
SEPAY_ACCOUNT_NAME=
```

## Security Invariants

- Bank transfer memo is untrusted free text.
- Match only by extracted `bankRefCode`.
- Lookup purchase through `purchases_by_bank_ref/{bankRefCode}`.
- Never trust SePay payload for product, profile, uid, or grant data.
- Always load canonical purchase from Firestore.
- Verify amount before calling `completePurchase`.
- Underpaid transfer must not grant entitlement.
- `SEPAY_API_KEY` must fail closed.
- Unknown/unmatched webhook should not be treated as provider error.
- Reuse existing `completePurchase` idempotency.
- Reuse existing `grantService.writeGrants`.
- **Ownership check (`checkOwnership`) runs before `createPendingPurchase`, same as every other checkout route** — do not omit it (see Checkout Route flow, step 3.5).
- **`PRODUCT_NOT_PURCHASABLE` must map to `409`, not fall through to the generic `500`** — this is the Step-9 pricing safety gate (see Checkout Route flow, step 4).
- Nice-to-have, not a blocker: prefer `crypto.timingSafeEqual` over `!==` for the `SEPAY_API_KEY` header comparison in `server.js` (constant-time compare on a raw static secret, unlike ZaloPay's MAC which is already an HMAC digest).

## Tests

Add `backend/routes/bankQrCheckout.test.js`.

Cover:
- missing session cookie returns `401 MISSING_SESSION`
- missing `profileId` returns `400 MISSING_FIELDS`
- missing SePay bank config fails closed (`503 BANK_QR_NOT_CONFIGURED`)
- **profile not owned by caller returns `404 NOT_FOUND` (not 403)** — same convention as `checkout.test.js`/`promoCheckout.test.js`
- **product not purchasable (pricing disabled) returns `409 PRODUCT_NOT_PURCHASABLE`** — this is the safety-gate test, do not skip it
- creates pending purchase with `gateway: "bank_qr"` and `currency: "vnd"`
- writes `bankRefCode` to purchase
- writes `purchases_by_bank_ref/{bankRefCode}`
- returns `qrImageUrl`, `bankRefCode`, `purchaseId`, and bank details

Extend `backend/services/webhookHandlers.test.js`.

Cover:
- extracts code from `payload.code`
- extracts code from `payload.content`
- no code returns `{ handled:false }`
- unknown code returns `{ handled:false }`
- underpaid updates purchase and does not grant
- exact amount completes purchase
- overpaid completes purchase
- duplicate provider event remains idempotent through `completePurchase`
- payload metadata does not control purchase/profile/product/grant

Add or extend server webhook tests if the repo has an existing practical pattern.
If not, keep coverage in route and service tests.

## Verification

Targeted:

```powershell
& 'C:\Users\Happiness\AppData\Local\ms-playwright-go\1.57.0\node.exe' --test backend/services/webhookHandlers.test.js backend/routes/bankQrCheckout.test.js
```

Full regression:

```powershell
& 'C:\Users\Happiness\AppData\Local\ms-playwright-go\1.57.0\node.exe' --test backend/middleware/auth.test.js backend/middleware/ownership.test.js backend/services/freeAnswerService.test.js backend/routes/freeAnswer.test.js scripts/seed-products.test.js scripts/seed-questions.test.js backend/services/entitlementService.test.js backend/services/paidAnswerService.test.js backend/routes/paidAnswer.test.js backend/services/grantService.test.js backend/services/promoService.test.js backend/routes/promoCheckout.test.js scripts/seed-promos.test.js backend/services/authIdentityService.test.js backend/services/sessionService.test.js backend/middleware/sessionAuth.test.js backend/routes/authSession.test.js backend/services/purchaseService.test.js backend/services/webhookHandlers.test.js backend/routes/checkout.test.js backend/routes/bankQrCheckout.test.js
```

Expected:
- all existing S7 tests still pass
- new S7.5 tests pass
- no production deploy yet

## Handoff Update After Coding

After implementation and tests pass:

1. Update `SESSION_HANDOFF.md` with S7.5 complete record.
2. Update `AGENT_BRIEF.md`.
3. State that SePay live dashboard verification is still required before production.
4. Do not mark production deploy ready until Step 8/9 and real provider verification are done.

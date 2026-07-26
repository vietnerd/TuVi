# PLAN-S7.5 — Bank QR Transfer (VietQR-style) via SePay as 3rd Gateway

**Status:** Plan only. No code, no deploy, no dependency install.
**Prerequisite:** Step 7 done, 396/396 tests pass (SESSION_HANDOFF.md §22).
**Date written:** 2026-07-03
**Provider decision:** SePay (confirmed by user 2026-07-03 — see SESSION_HANDOFF.md §2).

---

## 0. Read this first — unverified vendor API details

Unlike Stripe/ZaloPay (already integrated in this codebase before S7, so their
payload shapes were known-good), **SePay's exact webhook payload field names and
QR image endpoint below are written from public SePay documentation, not from a
live account.** Before coding, whoever implements this (Codex) must:
1. Log into the actual SePay dashboard the user sets up, confirm the real webhook
   payload field names and the real QR-image URL format, and adjust §3/§4 below to
   match reality if they differ.
2. Not treat the field names in this plan as gospel — treat them as "this is the
   shape to design against; verify before shipping."

This is different from every other PLAN-S*.md in this project, which described
already-decided, already-verified schemas. Flag this explicitly in the Codex brief.

---

## 1. Goal

Add a third payment gateway, `gateway:'bank_qr'`, alongside Stripe and ZaloPay:
user scans a VietQR-style QR code and transfers directly to the app's own bank
account (no card, no e-wallet). SePay watches the bank account and calls a webhook
when a matching transfer lands. Reuses the exact same `purchases` → `completePurchase`
→ `grantService.writeGrants` pipeline built in Step 7 — **no schema redesign, no
duplicated entitlement logic.**

---

## 2. Why this is harder than Stripe/ZaloPay (read before designing anything else)

Stripe and ZaloPay each give you an opaque, unmodifiable checkout object with a
`metadata`/`embed_data` field you control precisely — the user never sees or edits
it. A bank transfer has none of that: the only channel to correlate "this specific
incoming bank transfer" with "this specific pending purchase" is the **free-text
transfer memo** the user's own banking app puts in, which:
- SePay parses out of the bank's transaction description string (imperfectly —
  banks format this differently, some truncate, some strip special characters)
- the user could, in principle, edit or omit
- is not authenticated or guaranteed unique by the bank itself

Two new problems that don't exist for Stripe/ZaloPay, both handled below:
- **Matching:** need a short, robust, human-typeable reference code in the QR's
  transfer-content field, and a fast lookup from "code SePay saw" → `purchaseId`.
- **Amount verification:** unlike a Stripe Checkout Session (fixed amount, can't be
  edited by the payer), a VietQR amount is only a *suggestion* pre-filled in the
  payer's banking app — some banking apps let the user change it. The webhook
  payload's actual transferred amount must be checked against what we expected
  before granting entitlement.

---

## 3. New Firestore schema (additive — no changes to existing collections)

### `purchases/{purchaseId}` — two new fields, only used when `gateway:'bank_qr'`
```json
{
  ... all existing fields from SESSION_HANDOFF.md §5 unchanged ...
  "bankRefCode":      "DHA1B2C3D4E5F6 | null",
  "underpaidAt":      "Timestamp | null",
  "underpaidAmount":  "number | null"
}
```
`bankRefCode` is set at checkout time (bank_qr only). `underpaidAt`/`underpaidAmount`
are set by the webhook handler if a transfer arrives short of the expected amount
(see §6) — purchase stays `pending`, flagged for manual follow-up, not paid.

### `purchases_by_bank_ref/{bankRefCode}` — NEW top-level index collection
```json
{ "purchaseId": "internal-uuid" }
```
Exists purely so the webhook can do an O(1) doc-ID lookup from the bank transfer's
matched code back to the purchase — same "deterministic doc ID as index" pattern
already used by `promo_codes/{codeHash}` (Step 6) and
`users/{uid}/entitlements/{purchaseId}--{grantIndex}` — **do not introduce a
Firestore `.where()` query here**, this project's convention is doc-ID lookups.

### `bankRefCode` derivation (deterministic, no collision-retry logic needed)
```js
function makeBankRefCode(purchaseId) {
  return 'DH' + purchaseId.replace(/-/g, '').slice(0, 12).toUpperCase();
}
```
`purchaseId` is a v4 UUID (122 random bits); taking the first 12 hex characters
(48 bits) after stripping dashes is unique enough for this app's expected volume —
deterministic derivation means no "check if code already taken, retry" loop is
needed, unlike promo codes (which are user-chosen, not derived). `DH` prefix
("đơn hàng") exists so SePay's dashboard can be configured with a content-matching
prefix pattern — confirm the exact prefix-matching feature name in the live SePay
dashboard (see §0).

---

## 4. New files

### 4.1 `backend/routes/bankQrCheckout.js` (NEW)

Session-cookie auth, same shape as `checkout.js`'s two routes:

```js
function makeRouter({ db, opts = {} }) {
  const sessionAuth           = opts.sessionAuth ?? makeSessionAuthMiddleware(db, opts);
  const checkOwnership        = makeOwnershipChecker(db);
  const createPendingPurchase = opts.createPendingPurchase ?? purchaseService.createPendingPurchase;
  // no external gateway client to inject — QR is a plain image URL, no API call

  router.post('/checkout/bank-qr/order', sessionAuth, async (req, res) => { ... });
  return router;
}
```

**`POST /checkout/bank-qr/order`** — body `{ profileId }`:
1. Missing `profileId` → `400 MISSING_FIELDS`
2. If `!process.env.SEPAY_ACCOUNT_NUMBER || !process.env.SEPAY_BANK_CODE` →
   `503 { error: 'BANK_QR_NOT_CONFIGURED' }`
3. `checkOwnership(uid, profileId)` → `404 NOT_FOUND` if not owned (same
   hide-existence pattern as every other checkout route)
4. `createPendingPurchase(db, { uid, profileId, productId: 'tuvi.questions.full', gateway: 'bank_qr', currency: 'vnd' })`
   — **reused unmodified from Step 7**, no changes to `purchaseService.js` needed;
   same `PRODUCT_NOT_PURCHASABLE` → `409` gate applies here too
5. `bankRefCode = makeBankRefCode(purchaseId)` (pure function, §3)
6. Write, as two plain (non-transactional) field/doc writes — same style as
   `checkout.js`'s post-creation `providerCheckoutId` update:
   - `db.collection('purchases').doc(purchaseId).update({ bankRefCode })`
   - `db.collection('purchases_by_bank_ref').doc(bankRefCode).set({ purchaseId })`
7. Build the QR image URL (no network call — this is just string interpolation,
   verify the exact endpoint/params against the live SePay dashboard per §0; the
   public VietQR image API is a safe fallback shape to design against):
   ```
   https://qr.sepay.vn/img?acc=${SEPAY_ACCOUNT_NUMBER}&bank=${SEPAY_BANK_CODE}&amount=${priceSnapshot.amountMinor}&des=${bankRefCode}
   ```
8. `200 { qrImageUrl, bankRefCode, purchaseId, bank: { accountNumber, bankCode, accountName: process.env.SEPAY_ACCOUNT_NAME } }`

No `stripe`-style injected client is needed for the happy-path test (step 7 is a
pure URL string build) — `checkout.test.js`-style DI concerns from Step 7 don't
apply here, which is why this route needs no third-party stub.

### 4.2 `backend/services/webhookHandlers.js` (MODIFIED — add one function)

Add `handleSePayCallback` alongside the two Step-7 handlers, same file (this file
is already the single home for "verify event belongs to our new flow, then call
`completePurchase`" logic — adding a third payment method here keeps that
convention rather than starting a second webhook-logic file):

```js
async function handleSePayCallback(db, payload, opts = {}) {
  const completePurchase = opts.completePurchase ?? defaultCompletePurchase;

  // payload shape per SePay docs (VERIFY against live dashboard, see §0):
  //   { id, gateway, transactionDate, accountNumber, code, content,
  //     transferType, transferAmount, referenceCode, ... }
  const code = payload.code || extractCodeFromContent(payload.content); // fallback parse
  if (!code) return { handled: false };

  const refSnap = await db.collection('purchases_by_bank_ref').doc(code).get();
  if (!refSnap.exists) return { handled: false }; // not one of ours — other bank noise

  const { purchaseId } = refSnap.data();
  const purchaseSnap = await db.collection('purchases').doc(purchaseId).get();
  if (!purchaseSnap.exists) return { handled: false };
  const purchase = purchaseSnap.data();

  if (payload.transferAmount < purchase.priceSnapshot.amountMinor) {
    await db.collection('purchases').doc(purchaseId).update({
      underpaidAt: new Date(), underpaidAmount: payload.transferAmount,
    });
    return { handled: true, underpaid: true }; // acknowledged, NOT completed — see §6
  }

  await completePurchase(db, {
    purchaseId,
    providerEventId:       payload.id ?? payload.referenceCode,
    gatewayEventId:        payload.id ?? payload.referenceCode,
    providerPaymentId:     null,
    providerTransactionId: payload.referenceCode ?? payload.id,
  });
  return { handled: true };
}
```

`extractCodeFromContent` — small helper, regex `/DH[0-9A-F]{12}/` against
`payload.content`, used only if SePay's own parsed `code` field is absent/unreliable
(fallback path — confirm during implementation whether SePay's `code` field is
reliable enough to make this fallback unnecessary).

### 4.3 `backend/server.js` (MODIFIED)

New webhook route, own auth mechanism (static API key, not HMAC — SePay's
convention per public docs, **verify against live dashboard**):

```js
app.post('/api/webhooks/sepay', async (req, res) => {
  try {
    const authHeader = req.headers['authorization'] || '';
    const expected = `Apikey ${process.env.SEPAY_API_KEY || ''}`;
    if (!process.env.SEPAY_API_KEY || authHeader !== expected) {
      return res.status(401).json({ success: false });
    }
    await handleSePayCallback(db, req.body);
    return res.json({ success: true });
  } catch (err) {
    console.error('[webhooks/sepay]', err);
    return res.status(500).json({ success: false });
  }
});
```

Mounted alongside the existing two webhook routes — **fully new route, does not
touch the Stripe/ZaloPay webhook handlers from Step 7 at all.** Plus the router
mount: `app.use('/api', makeBankQrCheckoutRouter({ db }))`.

**On the API-key check:** a plain `!==` string compare is what this codebase
already does for the ZaloPay MAC check, so it's consistent — but unlike ZaloPay's
MAC (itself an HMAC digest, already high-entropy), this is a raw static secret
comparison. Recommend `crypto.timingSafeEqual` (constant-time) here as an
improvement, not a hard blocker — note it in the Codex brief as a nice-to-have,
don't block implementation on it.

---

## 5. New env vars (add to `.env.example`, none of these exist yet)

| Variable | Purpose |
|---|---|
| `SEPAY_API_KEY` | Validates incoming webhook calls really come from SePay |
| `SEPAY_ACCOUNT_NUMBER` | Bank account number QR codes point to |
| `SEPAY_BANK_CODE` | Bank short code SePay/VietQR expects (e.g. `MBBank`, `Vietcombank` — exact accepted values: verify against live SePay/VietQR docs) |
| `SEPAY_ACCOUNT_NAME` | Display name returned to frontend alongside the QR (not sent to SePay/VietQR — display-only) |

Missing `SEPAY_ACCOUNT_NUMBER`/`SEPAY_BANK_CODE` → checkout route returns `503`
(§4.1 step 2), same "safety gate until configured" pattern as Stripe/ZaloPay in
Step 7. Missing `SEPAY_API_KEY` → webhook route rejects everything with `401`
(fails closed, not open — an unconfigured webhook must not silently accept
unauthenticated calls).

---

## 6. Amount-verification policy (new — Stripe/ZaloPay didn't need this)

- `transferAmount >= priceSnapshot.amountMinor` → treat as paid, run
  `completePurchase` normally (small overpayment accepted, not reconciled —
  consistent with typical small-merchant practice; refund-the-difference is out of
  scope, same as Step 7 excluded refunds generally)
- `transferAmount < priceSnapshot.amountMinor` → **do not call `completePurchase`.**
  Mark `underpaidAt`/`underpaidAmount` on the purchase doc for manual admin
  follow-up, still return `200`/`{handled:true, underpaid:true}` to SePay (this is
  not SePay's fault and retrying won't change the amount — acknowledging the
  webhook call itself is correct, just don't grant the entitlement)
- Underpaid → paid reconciliation (e.g. user sends the remainder later) is
  **out of scope** for this plan — flagged as a manual/admin action, same spirit as
  Step 7's excluded refund flow

---

## 7. Security invariants (additive to Step 7's list in SESSION_HANDOFF.md §22)

1. **Bank transfer content is untrusted input, not a signed payload.** Unlike
   Stripe metadata or ZaloPay embed_data (both round-tripped exactly as we set
   them), the bank transfer memo passes through the user's banking app and the
   bank's own processing — never assume it arrives byte-identical to what the QR
   encoded. Match on a short, distinctive extracted code, not exact string equality
   of the whole content field.
2. **Unmatched SePay webhook calls are not errors.** SePay may notify about bank
   transactions unrelated to this app (the same bank account could receive other
   transfers). `handled:false` for "no matching `bankRefCode`" must not throw —
   respond success to SePay either way once auth passes, just don't touch
   `purchases`.
3. **Amount must be checked before granting.** Never call `completePurchase` for a
   transfer amount below `priceSnapshot.amountMinor` (§6).
4. **`SEPAY_API_KEY` fails closed.** No key configured → reject all webhook calls
   with 401, never fall through to "accept unauthenticated."
5. **`bankRefCode` lookup is doc-ID based, not a query** — consistent with this
   project's established indexing convention (§3).
6. **Reuses `completePurchase`/`grantService.writeGrants` unmodified.** No new
   entitlement-writing code path — this is the whole point of building Step 7's
   `purchaseService.js` as gateway-agnostic in the first place.

---

## 8. Test plan (new test files only)

| File | Coverage |
|---|---|
| `backend/routes/bankQrCheckout.test.js` | Happy path (200, `qrImageUrl` contains expected acc/bank/amount/des params, purchase doc has `bankRefCode` set, `purchases_by_bank_ref/{code}` doc created), missing `profileId` → 400, missing config → 503, ownership 404, product not purchasable → 409, auth failure (real `sessionAuth`, no stub) → 401 `MISSING_SESSION` |
| `backend/services/webhookHandlers.test.js` (extended) | `handleSePayCallback`: happy path calls `completePurchase` with exact args; unmatched code → `handled:false`, no `completePurchase` call; underpaid amount → sets `underpaidAt`/`underpaidAmount`, does NOT call `completePurchase`, still `handled:true`; missing code (empty content, no code field) → `handled:false`; fallback content-parsing path (code only in `content`, not in `code` field) → still matches |

Estimated new tests: ~15–20 (coverage-derived, not a target).

---

## 9. Rollback strategy

Fully additive — no existing route, service, or webhook handler is modified beyond
adding one new function to `webhookHandlers.js` and one new mount line in
`server.js`. Rollback: delete `backend/routes/bankQrCheckout.js` (+ test), remove
`handleSePayCallback` from `webhookHandlers.js` (+ its tests), remove the
`/api/webhooks/sepay` route and its router mount from `server.js`. No schema
migration — `purchases_by_bank_ref` and the two new `purchases` fields are only
ever written by this feature's own code.

---

## 10. Operational prerequisites (not code — do before/alongside implementation)

1. Sign up for a SePay account, register the target bank account with them.
2. Get the SePay API key, configure `.env`'s `SEPAY_API_KEY`/`SEPAY_ACCOUNT_NUMBER`/`SEPAY_BANK_CODE`/`SEPAY_ACCOUNT_NAME`.
3. In the SePay dashboard, configure the webhook URL to point at
   `https://<domain>/api/webhooks/sepay` (only meaningful once deployed — for local
   dev, SePay needs a public URL, e.g. via a tunnel, to actually deliver webhooks
   during manual testing; automated tests use injected fixtures and don't need this).
4. Confirm the real webhook payload field names and QR image endpoint against the
   live dashboard/docs (§0) — adjust `handleSePayCallback`/`makeBankRefCode`/the QR
   URL builder if they differ from this plan's assumptions.

---

## 11. What S7.5 does NOT cover

| Topic | Status |
|---|---|
| Frontend QR display screen, polling for payment completion | **Step 8** (or a follow-up slice of it) |
| Underpaid → paid reconciliation flow | Out of scope — manual admin action |
| Refunds | Out of scope, same as Step 7 |
| Enabling `gateway:'bank_qr'` pricing in `products-v1.json` for real | **Step 9**, same product-safety-gate pattern as Stripe/ZaloPay |
| Any other bank aggregator (Casso, PayOS) | Out of scope — SePay only, per 2026-07-03 decision |

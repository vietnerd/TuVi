# PLAN-S7 — Real Stripe/ZaloPay Checkout + Webhook + Entitlement

**Status:** Plan only. No code, no deploy, no dependency install.
**Prerequisite:** Steps 1–6 + S1–S6 done, 361/361 tests pass (see SESSION_HANDOFF.md §21).
**Date written:** 2026-07-02

---

## 1. Goal

Let a user pay real money (Stripe card checkout, or ZaloPay) to unlock the 7 locked
preset questions for one profile, reusing the exact same entitlement-writing code
path (`grantService.writeGrants`) already used by promo-code redemption (Step 6),
so promo and real payment produce byte-identical `entitlements` docs.

This is additive: it introduces a new checkout route and extends the two existing
webhook handlers in `server.js` with a new branch. It does not touch, replace, or
remove any of the pre-pivot legacy payment code already in `server.js` (see §2).

---

## 2. Legacy code already in `server.js` — DO NOT TOUCH, DO NOT REUSE

`server.js` already has a full, older, unrelated payment pipeline from before the
product pivot (see AGENT_BRIEF.md §1). It is still wired up and must be left
completely alone — no deletion, no refactor, no renaming:

| Existing route | Purpose (legacy, pre-pivot) |
|---|---|
| `POST /api/webhooks/stripe` (line 83) | Verifies signature, calls `executeMysticOrchestrator()` — **this file is extended, not replaced, see §5** |
| `POST /api/webhooks/zalopay` (line 100) | Verifies MAC, calls `executeMysticOrchestrator()` — **extended, not replaced, see §5** |
| `POST /api/payment/stripe/checkout` (line 252) | Old flat-price ($9.99) single-product checkout | Untouched |
| `POST /api/payment/zalopay/order` (line 280) | Old flat-price (99000₫) order creation | Untouched |
| `POST /api/payment/check-code` / `redeem-code` (lines 308, 316) | Old hardcoded offer-code bypass (`010100`/`101000`) | Untouched |
| `executeMysticOrchestrator()` (line 160) | Writes `users/{uid}.currentTier='premium_v1'`, generates one long DeepSeek reading + TTS | Untouched |

The only two files touched from this list are the bodies of the two webhook route
handlers (`/api/webhooks/stripe`, `/api/webhooks/zalopay`) — each gets one new
branch prepended, detailed in §5. Nothing else in `server.js`'s legacy block changes.

**Why extend the same webhook URLs instead of adding new ones:** the app is not
deployed, so there is no live Stripe/ZaloPay dashboard subscription to break either
way — but reusing the same URL means zero webhook-endpoint reconfiguration is ever
needed later, and avoids running Stripe's signature verification twice for what is
operationally one inbound webhook stream per provider.

---

## 3. Firestore schema (already decided — SESSION_HANDOFF.md §5, do not redesign)

```
purchases/{purchaseId}
{
  purchaseId, gatewayEventId, providerCheckoutId, providerPaymentId, providerTransactionId,
  uid, profileId, productId, gateway: 'stripe'|'zalopay', status: 'pending'|'paid'|'refunded',
  promoCodeHash: null, grantsSnapshot, priceSnapshot: { amountMinor, currency }, createdAt, paidAt
}

processed_webhook_events/{providerEventId}
{ processedAt, purchaseId }
```

`providerEventId` = Stripe `event.id` for Stripe, ZaloPay `app_trans_id` for ZaloPay
(this app already generates `app_trans_id` itself at checkout time in the legacy
route — S7 does the same for its own new orders).

---

## 4. New files

### 4.1 `backend/services/purchaseService.js` (NEW)

Mirrors `promoService.js`'s two-phase shape (see that file for the pattern this
follows almost exactly — reuse it, don't reinvent):

```js
// Phase 1 — checkout time, outside any transaction (single fresh doc creation):
async function createPendingPurchase(db, { uid, profileId, productId, gateway, currency, now = new Date() })
  // 1. Read products/{productId} → PRODUCT_NOT_FOUND if missing
  // 2. grantsSnapshot = product.grants → PRODUCT_HAS_NO_GRANTS if empty/missing
  // 3. priceEntry = product.pricing[currency] → PRODUCT_NOT_PURCHASABLE if missing
  //    or priceEntry.enabled !== true   ← this is the Step-9 gate: real charging is
  //    impossible until someone flips enabled:true + sets a real amountMinor
  // 4. purchaseId = randomUUID(); write purchases/{purchaseId} status:'pending',
  //    gatewayEventId/providerCheckoutId/providerPaymentId/providerTransactionId: null,
  //    promoCodeHash: null, grantsSnapshot, priceSnapshot: { amountMinor, currency },
  //    createdAt: now, paidAt: null
  // returns { purchaseId, priceSnapshot }

// Phase 2 — webhook time, inside a Firestore transaction:
async function completePurchase(db, { purchaseId, providerEventId, gatewayEventId, providerPaymentId, providerTransactionId, now = new Date() })
  // tx reads: purchases/{purchaseId}, processed_webhook_events/{providerEventId}
  // → purchase missing            → throw PURCHASE_NOT_FOUND
  // → event doc already exists    → return { idempotent: true, purchaseId }   (webhook retry)
  // → purchase.status === 'paid'  → tx.set(eventRef, ...) then return { idempotent: true, purchaseId }
  //                                  (covers duplicate/out-of-order provider events for the
  //                                   same purchase arriving under a *different* eventId)
  // → purchase.status !== 'pending' (e.g. 'refunded') → throw PURCHASE_NOT_PENDING
  // → otherwise: tx.update(purchaseRef, { status:'paid', gatewayEventId, providerPaymentId,
  //     providerTransactionId, paidAt: now }); writeGrants(tx, db, purchase.uid, purchaseId,
  //     purchase.gateway, purchase.grantsSnapshot, { profileId: purchase.profileId, uid: purchase.uid }, now);
  //     tx.set(eventRef, { processedAt: now, purchaseId });
  //     return { idempotent: false, purchaseId }
```

Both functions throw coded errors the same way `promoService.js`'s `promoError()`
helper does (`Object.assign(new Error(code), { code })`) — reuse that exact pattern.

### 4.2 `backend/services/webhookHandlers.js` (NEW)

Pulls the "is this a new-flow event, and if so what does completing it look like"
logic out of `server.js` into a plain, unit-testable module — `server.js` itself
does no Firestore/business logic beyond calling these two functions and, if they
report `handled:false`, falling through to the untouched legacy call.

```js
async function handleStripeEvent(db, event, opts = {})
  // completePurchase = opts.completePurchase ?? purchaseService.completePurchase
  // if event.type !== 'checkout.session.completed' → { handled: false }
  // session = event.data.object; meta = session.metadata || {}
  // if meta.flowVersion !== 'entitlements_v1' → { handled: false }   (legacy event → caller's fallback runs)
  // if !meta.purchaseId → throw Error('MISSING_PURCHASE_ID')
  // await completePurchase(db, { purchaseId: meta.purchaseId, providerEventId: event.id,
  //   gatewayEventId: event.id, providerPaymentId: session.payment_intent ?? null,
  //   providerTransactionId: session.id })
  // return { handled: true }

async function handleZaloPayCallback(db, dataJson, opts = {})
  // completePurchase = opts.completePurchase ?? purchaseService.completePurchase
  // embedData = JSON.parse(dataJson.embed_data || '{}')
  // if embedData.flowVersion !== 'entitlements_v1' → { handled: false }
  // if !embedData.purchaseId → throw Error('MISSING_PURCHASE_ID')
  // await completePurchase(db, { purchaseId: embedData.purchaseId, providerEventId: dataJson.app_trans_id,
  //   gatewayEventId: dataJson.app_trans_id, providerTransactionId: dataJson.zp_trans_id ?? dataJson.app_trans_id })
  // return { handled: true }
```

`opts.completePurchase` injection is what makes this file testable without a real
Firestore transaction — same DI pattern as `opts.sessionAuth` in the S6 routes.

### 4.3 `backend/routes/checkout.js` (NEW)

New routes, session-cookie auth from day one (this is new code written after S6 —
it must use `makeSessionAuthMiddleware` directly, never `makeVerifyToken`):

```js
function makeRouter({ db, firebaseAuth, stripe, opts = {} }) {
  const sessionAuth = opts.sessionAuth ?? makeSessionAuthMiddleware(db, opts);
  const checkOwnership = makeOwnershipChecker(db);
  const createPendingPurchase = opts.createPendingPurchase ?? purchaseService.createPendingPurchase;
  const createZaloPayOrder    = opts.createZaloPayOrder    ?? defaultCreateZaloPayOrder; // axios call, injectable

  router.post('/checkout/stripe/session', sessionAuth, async (req, res) => { ... });
  router.post('/checkout/zalopay/order',  sessionAuth, async (req, res) => { ... });

  return router;
}
```

**`POST /checkout/stripe/session`** — body `{ profileId }`. Product is implied
(`tuvi.questions.full` — the only product; no `productId` in the request body,
same as `promoCheckout.js`'s implicit product).
1. Body validation: missing `profileId` → `400 MISSING_FIELDS`
2. `checkOwnership(uid, profileId)` → `404 NOT_FOUND` if not owned (same
   hide-existence pattern as `promoCheckout.js` — 404, not 403)
3. `createPendingPurchase(db, { uid, profileId, productId: 'tuvi.questions.full', gateway: 'stripe', currency: 'usd' })`
   → maps `PRODUCT_NOT_FOUND`/`PRODUCT_HAS_NO_GRANTS` → `500 INTERNAL_ERROR` (config
   bug, same as `promoCheckout.js`'s existing mapping); `PRODUCT_NOT_PURCHASABLE` →
   `409 PRODUCT_NOT_PURCHASABLE` (this is the expected, normal response until Step 9
   flips the product's `pricing.usd.enabled` to `true` — not a bug)
4. `stripe.checkout.sessions.create({ mode:'payment', line_items:[{ price_data:
   { currency, unit_amount: priceSnapshot.amountMinor, product_data:{ name: ... } },
   quantity: 1 }], success_url, cancel_url, metadata: { purchaseId, flowVersion:
   'entitlements_v1' } })` — **metadata contains ONLY `purchaseId` + `flowVersion`,
   nothing else** (per SESSION_HANDOFF.md §13 — already decided, non-negotiable)
5. `db.collection('purchases').doc(purchaseId).update({ providerCheckoutId: session.id })`
   (plain field update, not a transaction — matches the style of simple non-critical
   field writes elsewhere in the route files)
6. `200 { url: session.url, purchaseId }`
7. If `!stripe` (no `STRIPE_SECRET_KEY` configured) → `503 { error: 'STRIPE_NOT_CONFIGURED' }`

**Testability requirement (do not skip):** `stripe` is already a constructor-injected
dependency (passed into `makeRouter({ ..., stripe, ... })`, same as `firebaseAuth`).
Tests must pass a stub object for it — e.g.
`{ checkout: { sessions: { create: async () => ({ id: 'cs_test_123', url: 'https://stripe.test/x' }) } } }`
— **never a real Stripe SDK instance or real API key.** This is the same
factory-injection convention already used for `callDeepSeekForQuestion` in
`freeAnswer.js`/`paidAnswer.js`. If `checkout.test.js`'s happy-path test needs a
real network call to pass, that's a sign the route isn't calling `stripe` through
the injected param correctly.

**`POST /checkout/zalopay/order`** — same shape, `currency: 'vnd'`, calls
`createZaloPayOrder` (an injectable function wrapping the existing legacy
`axios.post('https://sb-openapi.zalopay.vn/v2/create', ...)` call style from
`server.js:295-299`, but with `embed_data: JSON.stringify({ purchaseId, flowVersion:
'entitlements_v1' })` instead of `{ userId }`) using `ZALOPAY_APP_ID`/`ZALOPAY_KEY1`
(already in `.env.example`, no new env vars needed). Same `app_trans_id` generation
convention as the legacy route (`${yyyymmdd}_${Date.now()}`), stored as
`providerCheckoutId` after the order is created successfully.

If `!process.env.ZALOPAY_APP_ID || !process.env.ZALOPAY_KEY1` → `503 { error: 'ZALOPAY_NOT_CONFIGURED' }`.

---

## 5. Modified files

### 5.1 `backend/server.js` — two webhook handlers extended, one router mounted

**`POST /api/webhooks/stripe`** (currently lines 83–96) — add one branch, keep
everything else byte-identical:

```js
if (event.type === 'checkout.session.completed') {
  const session = event.data.object;
  const { handled } = await handleStripeEvent(db, event);
  if (!handled) {
    executeMysticOrchestrator(session.client_reference_id, 'stripe', session.id, (session.amount_total || 0) / 100);
  }
}
```

**`POST /api/webhooks/zalopay`** (currently lines 100–112) — same idea:

```js
const dataJson = JSON.parse(req.body.data);
const { handled } = await handleZaloPayCallback(db, dataJson);
if (!handled) {
  const embedData = JSON.parse(dataJson.embed_data || '{}');
  executeMysticOrchestrator(embedData.userId, 'zalopay', dataJson.app_trans_id, dataJson.amount);
}
```

Both handlers must keep their existing signature-verification code
(`stripe.webhooks.constructEvent(...)`, the ZaloPay HMAC `mac` check) running
**before** calling into the new handler — S7 does not change how either provider's
authenticity is verified, only what happens after verification succeeds.

If `handleStripeEvent`/`handleZaloPayCallback` throws (`MISSING_PURCHASE_ID`,
`PURCHASE_NOT_FOUND`, `PURCHASE_NOT_PENDING`), let it propagate into the existing
`catch` block of each handler, which already responds with a non-2xx (`400`/`return_code:2`)
— this is correct: it tells the provider to retry, which is safe because
`completePurchase` is idempotent on `providerEventId`.

**Do not add a try/catch around the `handleStripeEvent`/`handleZaloPayCallback`
call that swallows the error and still returns `200 { received: true }` /
`{ return_code: 1 }`.** If a grant fails to write and the handler still reports
success to the provider, the provider stops retrying and the customer paid without
ever getting the entitlement — this must fail loudly (non-2xx) so the provider's
own retry mechanism gives the transaction another chance.

**New import + mount (near the existing route imports/mounts):**
```js
const { makeRouter: makeCheckoutRouter } = require('./routes/checkout');
const { handleStripeEvent, handleZaloPayCallback } = require('./services/webhookHandlers');
...
app.use('/api', makeCheckoutRouter({ db, firebaseAuth: admin.auth(), stripe }));
```

No other line in `server.js` changes. `admin.auth()` continues to be passed
identically to every route factory (unused by `checkout.js`'s `sessionAuth`, exactly
like the other post-S6 routes — kept for factory-signature consistency, not because
it's read).

### 5.2 Files that must NOT change

`backend/middleware/auth.js`, `backend/routes/freeAnswer.js`, `paidAnswer.js`,
`promoCheckout.js` (and their tests), `backend/services/promoService.js`,
`grantService.js`, `entitlementService.js`, all of `server.js`'s legacy payment
block (§2), `frontend/**` (Step 8's job, not S7's).

---

## 6. Product-not-purchasable is the safety gate, not a bug to work around

`scripts/products-v1.json` currently ships with `pricing.usd.enabled: false`,
`pricing.vnd.enabled: false`, `amountMinor: 0` (draft product — see
SESSION_HANDOFF.md §5). **S7 must not flip this to enabled/priced.** That flip is
explicitly Step 9's job. S7's own tests seed their own in-memory `products/...` doc
with `enabled: true` and a test amount, independent of the real
`scripts/products-v1.json` file, so the checkout plumbing is fully exercised in
tests while production stays safely un-chargeable until Step 9.

---

## 7. Security invariants (new, additive to S4/S5's list in SESSION_HANDOFF.md §17/§19)

11. **Checkout metadata carries only `purchaseId` + `flowVersion`.** No `uid`,
    `profileId`, `amountMinor`, or `grantsSnapshot` ever goes into Stripe metadata
    or ZaloPay `embed_data`. Webhook handlers re-derive everything from
    `purchases/{purchaseId}` — the provider payload is never trusted for business
    data, only used to look up the purchase and to prove *that a specific,
    already-known-to-us pending purchase* was paid.
2. **Idempotency key is `providerEventId`, checked inside the same transaction
   that writes entitlements.** A webhook retry (same `event.id`/`app_trans_id`)
   must never grant a second time. A duplicate event for an already-`paid`
   purchase (different `event.id`, e.g. a provider's own internal retry with a new
   ID) must also short-circuit before `writeGrants` runs — checked via
   `purchase.status === 'paid'`.
3. **`completePurchase` never creates a purchase.** It only transitions an
   existing `pending` doc created earlier by `createPendingPurchase` at checkout
   time. A webhook event referencing an unknown `purchaseId` is rejected
   (`PURCHASE_NOT_FOUND`), not silently accepted — this prevents a forged/replayed
   webhook payload from minting entitlements for an arbitrary purchase ID.
4. **Existing signature verification is unchanged and runs first.** Stripe's
   `constructEvent` and ZaloPay's HMAC `mac` check still gate all webhook
   processing before any new-flow code runs — S7 adds no new trust boundary.
5. **`checkout.js` uses session-cookie auth exclusively.** No Bearer path is ever
   added here, consistent with S6 having already retired Bearer for user-facing
   protected routes.

---

## 8. Test plan (new test files only — nothing existing changes)

| File | Coverage |
|---|---|
| `backend/services/purchaseService.test.js` | `createPendingPurchase`: happy path (fields match schema), `PRODUCT_NOT_FOUND`, `PRODUCT_HAS_NO_GRANTS`, `PRODUCT_NOT_PURCHASABLE` (disabled currency, missing currency key). `completePurchase`: happy path (purchase→paid, entitlement doc written, event doc written), idempotent same `providerEventId` twice (no double grant), idempotent when purchase already `paid` under a *different* `providerEventId`, `PURCHASE_NOT_FOUND`, `PURCHASE_NOT_PENDING` (e.g. status `refunded`) |
| `backend/services/webhookHandlers.test.js` | `handleStripeEvent`: non-`checkout.session.completed` type → `handled:false` + no call; `flowVersion` missing/mismatched → `handled:false` + no call (legacy event passthrough); missing `purchaseId` → throws; happy path → calls injected `completePurchase` with exact expected args → `handled:true`. `handleZaloPayCallback`: same shape for embed_data |
| `backend/routes/checkout.test.js` | Both routes: happy path (200, url/orderUrl + purchaseId, purchase doc has `providerCheckoutId` set), missing `profileId` → 400, ownership 404 (not 403), product not purchasable → 409, missing provider config → 503, auth failure using real `sessionAuth` (no stub) → 401 `MISSING_SESSION`, exactly like the S6-migrated routes' auth-failure tests |

Estimated new test count: ~30–35 across the 3 files (not a hard target — coverage-derived,
per this project's established testing philosophy).

---

## 9. Rollback strategy

All changes are additive except the two small branches inside the existing webhook
handlers in `server.js`. Rollback:
1. Remove the `handleStripeEvent`/`handleZaloPayCallback` calls + `if (!handled)`
   wrapping from the two webhook handlers, restoring the unconditional
   `executeMysticOrchestrator(...)` call in each.
2. Remove the `makeCheckoutRouter` import/mount line.
3. Delete `backend/routes/checkout.js` (+ test), `backend/services/purchaseService.js`
   (+ test), `backend/services/webhookHandlers.js` (+ test).
4. No schema migration needed — `purchases`/`processed_webhook_events` are only
   ever written by S7's own code; nothing else reads them yet, so no cleanup of
   existing data is required for rollback.
5. Run full regression — must still pass at the pre-S7 361 count.

---

## 10. Implementation checklist (for the coding session — this is the Codex handoff scope)

- [ ] `backend/services/purchaseService.js` — `createPendingPurchase`, `completePurchase`
- [ ] `backend/services/purchaseService.test.js`
- [ ] `backend/services/webhookHandlers.js` — `handleStripeEvent`, `handleZaloPayCallback`
- [ ] `backend/services/webhookHandlers.test.js`
- [ ] `backend/routes/checkout.js` — `makeRouter`, both routes
- [ ] `backend/routes/checkout.test.js`
- [ ] `backend/server.js` — extend both webhook handler bodies (§5.1), add
      `checkout.js` import + mount. **No other line changes.**
- [ ] Run new test files alone — must pass
- [ ] Run full regression (361 + new S7 tests) — must pass, 0 fail
- [ ] Update `SESSION_HANDOFF.md` — Step 7 complete, new test count, next = Step 8
      (frontend) — per the Codex-handoff workflow decision, this update should be
      verified (diffed + tests re-run) by Claude independently, not just accepted
      from Codex's own report.

---

## 11. What S7 does NOT cover

| Topic | Status |
|---|---|
| Frontend calling `/checkout/stripe/session` / `/checkout/zalopay/order`, redirecting to `session.url`/`orderUrl`, polling purchase status | **Step 8** |
| Flipping `products-v1.json` to `enabled:true` with real pricing | **Step 9** |
| Refund handling / `purchases.status = 'refunded'` transitions | Out of scope — no refund flow designed yet, `PURCHASE_NOT_PENDING` in `completePurchase` is defensive, not a feature |
| Stripe/ZaloPay dashboard webhook endpoint configuration, test-mode vs live-mode key setup | Operational, not code — do before manually testing against real Stripe test mode |
| Legacy payment routes (§2) | Never touched |

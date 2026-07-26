# AGENT BRIEF - Tuvi App Backend

Read this file before doing any work. Its job is to keep new agents aligned with the current flow and away from outdated product docs.

Last updated: 2026-07-05, after independent Step 8 re-verification, PLAN-S9 review, and a standalone auth fix. See `SESSION_HANDOFF.md` §26 for full detail.

## 1. Source Of Truth

`SESSION_HANDOFF.md` at repo root is the source of truth, not `CLAUDE.md` or `README.md`.

`CLAUDE.md` and `README.md` describe the old product: one long reading plus Stripe/ZaloPay bypass and `executeMysticOrchestrator()`. The project has pivoted to 8 preset questions: 1 free answer plus 7 locked answers unlocked by entitlement from promo code, Stripe, ZaloPay, or bank QR.

## 2. Current Status

- Steps 1-6: DONE.
- Step 6.5 slices S1-S6: DONE.
- Step 7, Stripe/ZaloPay checkout + webhook + entitlement: DONE.
- Step 7.5, bank QR/VietQR-style gateway via SePay: DONE locally.
- Full regression: 411/411 pass, 0 fail, verified 2026-07-03 with local `node.exe`; see `SESSION_HANDOFF.md` section 23.
- Step 8, frontend session + locked-question + checkout integration: DONE locally, and **independently re-verified by Claude on 2026-07-05** — `frontend/public/index.html` was read end-to-end and every protected route call was diffed against the real route files (`freeAnswer.js`, `paidAnswer.js`, `promoCheckout.js`, `checkout.js`, `bankQrCheckout.js`, `authSession.js`); all paths and body shapes match, no leftover Bearer usage. Still **not browser/runtime-tested** — only a static code cross-check has been done.
- During that verification, an unauthenticated endpoint was found and fixed: `POST /api/users/:userId/profile` in `backend/server.js` had no session/ownership check at all. Fixed 2026-07-05 (now requires `sessionAuth` + `req.auth.uid === userId`). Full regression re-run: 411/411 pass. See `SESSION_HANDOFF.md` §26.
- Step 9, production readiness + live pricing gate: plan created in `PLAN-S9-PRODUCTION-READINESS-PRICING.md`; **reviewed by Claude on 2026-07-05 — every concrete factual claim was cross-checked against real code and all checked out** (see `SESSION_HANDOFF.md` §26). Still **not approved, implementation not started.**
- No production deploy yet.

Important caveats: SePay live dashboard details are still unverified, and no Firebase Auth provider is configured yet. The Step 8 frontend includes only a temporary manual Firebase ID token bridge until provider setup exists.

## 3. Immediate Next Work

**In this exact order:**

1. ~~Independently verify Step 8~~ — **done 2026-07-05**, see above and `SESSION_HANDOFF.md` §26.
2. ~~Review `PLAN-S9-PRODUCTION-READINESS-PRICING.md`~~ — **done 2026-07-05**, no factual errors found, see `SESSION_HANDOFF.md` §26. Still needs explicit user approval before handing to Codex.
3. Get user approval on PLAN-S9, then proceed with Step 9 work — configure real Firebase Auth provider flow, verify Stripe/ZaloPay live settings and callback URLs, verify SePay dashboard payload fields/QR endpoint/webhook URL/API-key format, enable product/pricing only after provider verification.
4. Keep no production deploy until all of the above are complete.

**Lesson learned this project (2026-07-03):** a prior Codex-authored plan for Step 8 stated the free/paid-answer routes as `/api/free-answer` and `/api/paid-answer` — both wrong (real routes are `/api/profiles/:profileId/free-answer` and `/api/profiles/:profileId/question-answer`, verified directly from the route files). This was only caught by grepping the actual route files before approving the plan, not by reading the plan's prose. **Always verify a plan's stated API contracts (paths, request/response shapes, field names) against the real source file before treating them as fact — for this project and in general.**

## 4. S7 Decisions

These decisions are implemented. Do not redesign them during Step 9.

- `purchases/{purchaseId}` is created as `pending` before redirecting/ordering with the provider.
- Webhook idempotency uses `processed_webhook_events/{providerEventId}`.
- Stripe metadata and ZaloPay `embed_data` contain only `{ purchaseId, flowVersion }`.
- Webhooks do not trust provider payload for `uid`, `profileId`, amount, or grants; they load canonical purchase data from Firestore.
- Webhooks call `grantService.writeGrants` through `purchaseService.completePurchase`.
- Existing legacy payment/orchestrator fallback in `server.js` was preserved.

## 5. S7.5 Decisions

These decisions are implemented. Do not redesign them during Step 9.

- New gateway: `gateway:'bank_qr'`.
- Provider: SePay.
- Checkout route: `POST /api/checkout/bank-qr/order`, session-cookie auth only.
- A pending purchase is created first, then `bankRefCode` is derived.
- `bankRefCode = 'DH' + purchaseId.replace(/-/g, '').slice(0, 12).toUpperCase()`.
- Lookup collection: `purchases_by_bank_ref/{bankRefCode}` -> `{ purchaseId }`.
- Webhook route: `POST /api/webhooks/sepay`.
- Webhook auth fails closed with `Authorization: Apikey ${SEPAY_API_KEY}`.
- Underpaid transfer writes `underpaidAt` and `underpaidAmount`, but does not grant entitlement.
- Paid-enough transfer calls `purchaseService.completePurchase`.
- No new grant logic was added.

## 6. Security Invariants

Read `SESSION_HANDOFF.md` sections 17, 19, 22, 23, and 24 before changing auth, payment, or frontend session code.

- `rawToken` and `newRawToken` must never be logged, returned, or exposed.
- `ALLOWED_ORIGINS` fails closed.
- Origin check happens before Firebase token verification.
- Firebase login uses `checkRevoked=true`.
- `ip=null` remains until there is a trust-proxy decision.
- Logout and rotate are idempotent with revoked sessions.
- Payment metadata is only `{ purchaseId, flowVersion }`.
- Webhook idempotency must be in the same transaction that writes entitlements.
- Bank transfer memo is untrusted free text; match only extracted `bankRefCode`.
- SePay transfer amount must be at least `priceSnapshot.amountMinor` before grant.
- `SEPAY_API_KEY` fails closed.

## 7. Current Limits

No Firebase Auth provider is configured yet. Step 8 has a manual Firebase ID token bridge, but a real client still cannot get a Firebase ID token until operational provider setup is done.

Do not deploy production until frontend flow, provider setup, SePay live verification, and Step 9 pricing are complete.

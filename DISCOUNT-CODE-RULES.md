# Discount Code Rules

**Updated:** 2026-07-11  
**Status:** Product source of truth for discount-code format, landing page, routing and session handoff.

## 1. Public UX

- Public wording is **“Có mã giảm giá?”**. Never display “internal code” to customers.
- The dedicated landing page is `/discount/` and must show the standard top navigation, brand identity, one discount-code field and a clear Continue CTA.
- The landing page does not show a Tử Vi reading or a Phong Thủy analysis. Its only job is to validate, retain and route the code.
- Codes are case-insensitive. Normalize with `trim().toUpperCase()` before any routing, hashing or redemption.

## 2. Code format

- Every new public promotion code is exactly **6 alphanumeric characters**: `^[A-Z0-9]{6}$` after normalization.
- `Txxxxx` routes to Tử Vi: `/app/?discount=1`.
- `Pxxxxx` routes to Phong Thủy: `/phongthuynha/?discount=1`.
- The current private operator code is maintained in ignored operations data. It is an internal exception to the public prefix rule and resolves to Tử Vi through the backend.
- `/api/discount/resolve`'s destination mapping is by `productId` prefix (`tuvi.`/`phongthuy.`), NOT the code's own T/P prefix — a `productId` that matches neither (e.g. the combined bundle product, `tuviai.*`) must be added explicitly or it 404s as `INVALID_DISCOUNT_CODE` even though the code is genuinely active. This exact gap broke the operator code in production on 2026-07-16 after it was retargeted to the bundle product — fixed by treating `tuviai.` the same as `tuvi.` (routes to `/app/`).
- The operator code must never appear in customer-facing copy, committed frontend source, placeholders, page-source comments, analytics labels or error messages.

## 3. QR promotion links

- Promotion QR codes point to the app-owned landing page, not directly to Stripe, a reading result or a third-party redirect.
- Canonical link shape: `https://tuviai.net/discount/?code=T12345` or `https://tuviai.net/discount/?code=P12345`.
- A query-string code may prefill the field, but the user still confirms with the CTA. This makes the destination and code visible before routing.
- QR campaigns must use HTTPS production URLs. Local testing uses `http://localhost:3005/discount/?code=...`.

## 4. Session handoff

- On valid form submission, call `POST /api/discount/resolve`. The backend hashes the submitted value, verifies an active promo document and returns only the destination. Store the normalized code in `sessionStorage` under `app_discount_code` only after successful resolution.
- `sessionStorage` is intentional: the code survives same-tab navigation but is not retained indefinitely across browser sessions.
- The destination reads `app_discount_code` and pre-fills the checkout/offer field.
- Remove `app_discount_code` only after the backend confirms successful redemption. Do not clear it on navigation, a network error or an invalid-code response.
- Do not treat a stored client-side code as authorization. Backend redemption remains the source of truth.

## 5. Redemption and security

- Send the code to `POST /api/checkout/promo` only over an authenticated session.
- The backend normalizes and SHA-256 hashes the code; raw codes are not stored in Firestore purchase/redemption documents.
- A successful response must grant the real product capability. UI-only “success” is not sufficient.
- Invalid, expired, disabled, exhausted and per-user-limit errors must not reveal whether a similar private code exists.
- Promo definitions containing raw codes remain in ignored local operations data and must not be committed to the public repository.

## 6. Current verified behavior

- **Updated 2026-07-16:** the combined bundle product now exists (`tuviai.bundle.monthly`, $9.99/month — 10 Tử Vi answers + 4 Phong Thủy/month, see CLAUDE.md §"Giá"). The operator code (NOPAY9) now targets this bundle, not `tuvi.questions.full` — redemption (`POST /api/checkout/promo`) activates the bundle subscription (both quotas) for the account.
- `tuvi.questions.full` is `status:'disabled'` in the product catalog but kept (not deleted) since NOPAY9 and historical purchases referenced it before the pivot.
- Verified end-to-end (production Firestore, 2026-07-16): `NOPAY9` redeems successfully via `/api/checkout/promo` (usedCount confirmed incrementing on real accounts); `/api/discount/resolve`'s destination check was broken for this productId until the `tuviai.` prefix fix in §2 above — confirm this still resolves correctly after any future productId change to the operator code.

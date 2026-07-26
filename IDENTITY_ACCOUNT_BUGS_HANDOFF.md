# Identity, payment recovery, and Phong Thuy handoff

Date: 2026-07-16

This document records three related production-flow defects. They are one identity-continuity problem, not three unrelated UI problems.

## 1. Phong Thuy replaced a verified customer with an anonymous session

### Root cause

Both `frontend/phongthuy/index.html` and `frontend/phongthuynha/index.html` called `firebase.auth().signInAnonymously()` unconditionally in `ensureSession()`. They did not wait for Firebase Auth to restore the persisted Google/email user first. The returned anonymous ID token was then posted to `/api/auth/session`, replacing the backend `__session` cookie with an anonymous UID.

This explains the exact reported behavior: redeem `NOPAY9` in Tu Vi, move to Phong Thuy, then see "email cannot be verified" or be asked for the code again. The entitlement belonged to the verified UID, while Phong Thuy had silently switched the browser to another anonymous UID.

### Additional checkout defect

`openQuotaScreen()` immediately called `POST /api/checkout/bank-qr/order`. Merely seeing the quota screen created a pending QR order before the customer selected Bank QR. That is why the app appeared to "call QR" by itself.

### Fix

- Wait for the first `onAuthStateChanged` result and reuse the restored user.
- Use anonymous sign-in only when no persisted Firebase user exists.
- Mint the backend session from that same user and fail if session creation fails.
- Opening the quota screen is now display-only.
- Bank QR is created only after the explicit `Tạo mã thanh toán QR` click.
- Promo redemption and QR creation require a verified, recoverable account.
- Both Phong Thuy pages now link to the shared Account/Restore flow and return to the originating page afterward.

## 2. Google name/avatar were not reliably stored

### Root cause

An account commonly begins as anonymous and is later linked to Google. The original `auth_identities` record was created with `display_name=null` and `avatar_url=null`. The backend's existing-identity branch treated those profile fields as immutable, so later Google token claims could not fill them. The client also did not normalize Google `providerData` into the Firebase user's top-level profile before refreshing the backend session.

### Fix

- After Google link/sign-in, copy the Google provider name/photo into the top-level Firebase profile when missing.
- Force-refresh the ID token before recreating `__session`.
- On an existing identity, allow non-empty token `name`/`picture` to update profile fields while keeping provider identity invariants immutable.
- Mirror those profile fields to `app_users/{app_user_id}`.

## 3. Paid users had no visible login/restore path

### Root cause

Entitlements are keyed to Firebase UID, but the main navigation had no Account entry. A customer on a new device, after sign-out, or after browser storage loss had no obvious way to sign into the UID that owns the purchase. Anonymous `$0.00` promo redemption also created an entitlement that could not be recovered elsewhere.

### Fix

- Add a visible `Tài khoản` entry to the main app navigation.
- Reuse the checkout identity panel for Google and email/password sign-in, verification, account details, and recovery.
- Support `/app/?account=1&returnTo=/phongthuy/` (same-origin paths only), then return after the session is rebuilt.
- Require verified identity on `POST /api/checkout/promo` before any `$0.00` purchase/grant is created.
- Store the verified payer email and send the normal receipt for a successful `$0.00` redemption.

## Security and product invariant

All paid or `$0.00` entitlements must belong to a recoverable Firebase account. Tu Vi, Phong Thuy Dat, and Phong Thuy Nha must all mint `__session` for the same persisted Firebase UID. Opening checkout must never create a payment order; only an explicit payment-method click may do that.

## Follow-up: popup closed itself after account selection

After the custom OAuth redirect URI was registered, the Google account chooser opened but the popup closed and the UI reported `auth/popup-closed-by-user`. Live checks showed both the custom handler and production `authDomain` were correct. The client then revealed a second bug: anonymous `linkWithPopup()` returned `credential-already-in-use` for a returning customer, and the catch block attempted a second `signInWithPopup()`. Because that second popup was launched from an asynchronous catch rather than the original click, the browser could close/block it and Firebase surfaced the misleading close error.

The shared `signInOrLinkGoogle()` helper now extracts the credential from the first popup with `GoogleAuthProvider.credentialFromError(err)` and completes `signInWithCredential()` without opening another popup. Both the free-answer gate and Account/Checkout use this one-popup flow.

### Clarification: popup also closed before account selection

The owner clarified that one failure happened while the popup was still spinning, before an account could be selected. Live response headers exposed a separate, earlier failure: production CSP had `frame-src https://www.google.com https://*.firebaseapp.com`, while the Firebase web config now uses `authDomain=auth.tuviai.net`. Firebase Auth's hidden helper iframe on `https://auth.tuviai.net/__/auth/iframe` was therefore blocked by the app itself, preventing popup/opener communication. `backend/server.js` now includes `https://auth.tuviai.net` in `frame-src` while retaining the original Firebase fallback.

## Verification performed

- Targeted backend identity/promo tests: 62/62 passed.
- Full backend suite after all edits: 668/668 passed.
- Both standalone Phong Thuy JavaScript blocks parse successfully.
- Main app: all 5 JSX blocks compile with the local Babel standalone compiler.
- `git diff --check`: no whitespace errors (only the repository's existing LF/CRLF warnings).

No production deployment was performed as part of this fix.

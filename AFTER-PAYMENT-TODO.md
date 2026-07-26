# After-payment local verification TODO

- [x] Keep the eight preview hints visible as the paid reading index.
- [x] Open only the selected full topic when a paid user chooses one preview.
- [x] Add a ninth action, **Xem Toàn Bộ Luận Giải**, which renders all eight full cards.
- [x] Return from either reading view to the eight-preview index.
- [x] Remove every payment, upgrade, and locked CTA after paid access is active.
- [x] Generate/load the paid DeepSeek bundle once and reuse its eight cached sections.
- [x] Replace the blank raster PDF path with a printable, text-based full-reading document.
- [x] Embed Stripe Checkout inside the app instead of redirecting to Stripe-hosted Checkout.
- [x] Run backend tests plus local static/syntax checks.
- [ ] Owner local browser check, then decide whether to deploy.

## Cross-page account fixes

- [x] Email login works even when Firebase `currentUser` is null after logout.
- [x] Logout immediately establishes a fresh anonymous session for account switching/registration.
- [x] Phong Thủy Nhà and Đất restore the persisted Firebase user before showing account status.
- [x] Verified users no longer see a misleading “Đăng nhập / Khôi phục” CTA on the quota screen.
- [x] Promo-code input keeps usable width beside the Apply button.
- [x] Nhà/Đất workflow state and completed result survive the Account round-trip.
- [ ] Owner local browser check of Google, email, NOPAY9, and return-to-result flows.

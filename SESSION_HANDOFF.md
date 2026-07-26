# SESSION HANDOFF — tuvi / tuviai.net
**Cập nhật lần cuối:** 2026-07-05
**Trạng thái:** Steps 1–8 hoàn thành local + S1–S6 hoàn thành + Step 7.5 hoàn thành local. 411/411 backend tests xanh (verify bằng `node.exe` 2026-07-03, re-verified 2026-07-05). **Chưa deploy.** Step 8 đã được Claude độc lập re-verify 2026-07-05 (§26). PLAN-S9-PRODUCTION-READINESS-PRICING.md đã được review đầy đủ (§26), chưa approve, chưa implement. Một lỗ hổng auth (endpoint `/api/users/:userId/profile` không có auth) được tìm thấy và fix riêng, độc lập với S9, ngày 2026-07-05 (§26).

**Lưu ý về chính file này (2026-07-05):** Bản trên đĩa của file này đã bị mất §23 (S7.5 complete record), §24 (S8 complete record), §25 (S9 plan created) tại một thời điểm nào đó quanh 2026-07-04 07:18 — có một dòng text lạ ("sorry but 7.5 need to read before coding") kẹt giữa một bảng ở §21, gợi ý một buffer edit thủ công cũ đã ghi đè lên bản mới hơn. Nội dung 3 mục đó đã được khôi phục lại bên dưới từ nội dung Claude đã đọc được trước đó trong cùng phiên làm việc này (không phải suy đoán/bịa lại) — xem §26 để biết chi tiết về khôi phục và những gì được kiểm chứng thêm.

---

## 1. Mục tiêu sản phẩm và trải nghiệm người dùng

### Pivot từ "một bài luận giải dài" → "chatbot câu hỏi chọn sẵn"

| Trước | Sau |
|---|---|
| User trả tiền → nhận 1 bài ~4000 từ toàn diện | User chọn **1 câu miễn phí** từ 8 câu preset → nhận câu trả lời AI |
| Không có tài khoản | Firebase Anonymous Auth bắt buộc |
| Một lần trả tiền = một bài | 7 câu còn lại bị khóa, mở bằng entitlement (mua gói) |

### Luồng người dùng mục tiêu

```
[1] Chụp chỉ tay → Chụp mặt → Nhập ngày/giờ sinh + giới tính
[2] signInAnonymously() → lấy Bearer token
[3] POST /api/users/:uid/profiles/:profileId  → lưu profile
[4] Màn hình 8 câu hỏi: 1 câu MIỄN PHÍ (chọn tự do), 7 câu KHÓA
[5] User bấm 1 câu → POST /api/profiles/:profileId/free-answer { qId }
      → 200 { status:'done', answer }   (câu trả lời AI ~400-600 từ)
[6] User thấy câu trả lời; 7 câu còn lại vẫn khóa, hiện nút "Mở khóa"
[7] User nhập promo code → POST /api/checkout/promo → entitlement ghi ngay
    hoặc thanh toán Stripe/ZaloPay → webhook (Step 7) → entitlement
```

### Quy tắc business quan trọng
- Mỗi profile được **đúng 1 câu miễn phí** (freeSlot trên profile doc — không thể đổi qId sau khi claim).
- Câu được chọn không thể thay đổi sau lần claim đầu tiên (`WRONG_QUESTION` nếu thử qId khác).
- 7 câu còn lại cần entitlement `tuvi.questions.full` scoped theo `profileId`.
- `promptHint` được lưu server-side (trong `preset_questions/{qId}`) — **không bao giờ trả về client**.
- Promo: raw code **không bao giờ** xuất hiện trong Firestore, logs, hay test fixtures production. Chỉ SHA-256 hash được lưu.

---

## 2. Roadmap 9 bước — Trạng thái

| # | Tên | Trạng thái | Test coverage |
|---|---|---|---|
| **1** | Auth middleware + profile ownership | ✅ **DONE** | 13 tests |
| **2** | Product seed script (idempotent) | ✅ **DONE** | 7 tests |
| **3** | Question seed script (idempotent + validate) | ✅ **DONE** | 24 tests |
| **4** | Free-answer claim/generate (state machine + API) | ✅ **DONE** | 30 tests |
| **5** | Entitlement access check (paid questions) | ✅ **DONE** | 39 tests |
| **6** | Promotion code schema + atomic redemption + grantService | ✅ **DONE** | 69 tests |
| **6.5 S1** | authIdentityService — provisionIdentity + getIdentityByUid | ✅ **DONE** | 39 tests |
| **6.5 S2** | sessionService — createSession / getSession / revokeSession / rotateSession / touchSession / revokeAllSessions | ✅ **DONE** | 46 tests |
| **6.5 S3** | sessionAuth middleware — `__session` cookie → `getSession` → `req.auth`; touchSession fire-and-forget | ✅ **DONE** | 20 tests |
| **6.5 S4** | POST /api/auth/session — Firebase ID token → provisionIdentity → createSession → Set-Cookie `__session` | ✅ **DONE** | 47 tests |
| **6.5 S5** | DELETE /api/auth/session (logout) + POST /api/auth/session/rotate (rotation) + gate update (POST, DELETE, OPTIONS) | ✅ **DONE** | 27 tests |
| **6.5 S6** | Migrate `freeAnswer.js`, `paidAnswer.js`, `promoCheckout.js` from Bearer token (`makeVerifyToken`) → session cookie (`makeSessionAuthMiddleware`) | ✅ **DONE** | 39 tests (9+15+15, no net change) |
| **7** | Stripe/ZaloPay checkout + webhook idempotency + entitlement ghi | ✅ **DONE** | 35 tests |
| **7.5** | Bank QR transfer (VietQR-style) as a 3rd gateway — `gateway:'bank_qr'`, provider = SePay (quyết định 2026-07-03) | ✅ **DONE locally** — code theo `PLAN-S7.5.md`, chưa deploy | 15 new tests |
| **8** | Frontend: session-cookie auth bridge + locked-question UI + checkout buttons | ✅ **DONE locally** — code theo `PLAN-S8-FRONTEND-SESSION-CHECKOUT.md`, chưa deploy; độc lập re-verify 2026-07-05 (§26) | frontend smoke + backend 411/411 |
| **9** | Enable product + production pricing | ⏳ Plan viết xong (`PLAN-S9-PRODUCTION-READINESS-PRICING.md`), đã review (§26), chưa approve, chưa code | — |

**Step 7.5 (quyết định nhà cung cấp: SePay, 2026-07-03, code hoàn thành local 2026-07-03 theo `PLAN-S7.5.md`):**
thêm phương thức thanh toán quét mã QR chuyển khoản ngân hàng trực tiếp (kiểu
VietQR), khác với Stripe (thẻ) và ZaloPay (ví). Dùng **SePay** đọc biến động số dư
+ bắn webhook khi có tiền vào — khớp thẳng kiến trúc webhook-driven đã có ở Step 7
(`purchases` pending→paid + `processed_webhook_events`), tái dùng nguyên
`purchaseService.completePurchase`/`grantService.writeGrants` không đổi, chỉ thêm
`gateway:'bank_qr'`. Có 2 vấn đề mới không gặp ở Stripe/ZaloPay: (1) matching —
nội dung chuyển khoản là text tự do, cần mã tham chiếu ngắn (`bankRefCode`, suy ra
tất định từ `purchaseId`) + collection index `purchases_by_bank_ref/{code}`; (2)
verify số tiền — amount trên VietQR chỉ là gợi ý, có thể bị sửa, phải so khớp
`transferAmount` với `priceSnapshot.amountMinor` trước khi cấp entitlement, dưới
mức yêu cầu thì đánh dấu `underpaidAt` chứ không cấp quyền. **Lưu ý quan trọng:**
tên field payload webhook SePay và endpoint tạo QR vẫn là suy đoán tốt nhất từ tài liệu
công khai, **chưa verify với dashboard SePay thật**. Code đã implement theo assumption
trong plan và test bằng fixture local; trước production vẫn phải verify dashboard/live
webhook/QR endpoint. Cần setup vận hành riêng (đăng ký SePay, lấy API key, cấu hình
webhook URL) — xem `PLAN-S7.5.md` §10 và §23.

**Tổng backend tests: 411 tests, 411 pass, 0 fail** (361 pre-S7 + 35 S7 tests + 15 S7.5 tests). Step 8 is frontend/static HTML integration; no new backend tests were added.

**S6 hoàn thành 2026-07-02** theo đúng `PLAN-S6.md`: 3 route file (`freeAnswer.js`, `paidAnswer.js`, `promoCheckout.js`) đổi middleware từ `makeVerifyToken` (Bearer) sang `makeSessionAuthMiddleware` (cookie `__session`); `req.auth.uid` không đổi (session giữ nguyên field `uid`); `server.js` không sửa (vẫn truyền `firebaseAuth` nhưng giờ không dùng ở 3 route này); `middleware/auth.js` giữ nguyên, không xóa. 4 test auth-failure cũ (1 freeAnswer, 1 paidAnswer, 2 promoCheckout) được viết lại dùng middleware thật (không stub) để assert đúng `MISSING_SESSION`/`INVALID_SESSION_COOKIE` thay vì Bearer semantics cũ. **Cảnh báo đã biết trước:** `frontend/public/index.html` vẫn gửi Bearer token cho 3 route này nên sẽ gãy — chấp nhận được vì app chưa deploy, sẽ sửa ở Step 8.

**S7 hoàn thành 2026-07-03** theo đúng `PLAN-S7.md`: thêm checkout session/order cho Stripe/ZaloPay bằng session-cookie auth; tạo `purchases/{purchaseId}` pending trước redirect/order; webhook verified branch chuyển pending→paid idempotent qua `processed_webhook_events/{providerEventId}`; entitlement được ghi bằng `grantService.writeGrants`; metadata/embed_data chỉ chứa `{ purchaseId, flowVersion }`. **Chưa deploy.** Historical note superseded by S8: frontend now calls these routes locally.

**S8 hoàn thành local 2026-07-03** theo `PLAN-S8-FRONTEND-SESSION-CHECKOUT.md`: `frontend/public/index.html` đã chuyển các route protected sang session-cookie calls (`credentials:'include'`), thêm manual `POST /api/auth/session` bridge vì Firebase provider thật chưa cấu hình, thêm 8 preset questions, gọi đúng `POST /api/profiles/:profileId/free-answer` và `POST /api/profiles/:profileId/question-answer`, thêm promo/Stripe/ZaloPay/Bank QR checkout UI và Bank QR display. **Chưa deploy.** Production vẫn block đến Step 9 + provider/live verification.

---

## 3. Tất cả file tạo / sửa trong Steps 1–5

### Step 1 — Auth middleware (NEW)

**`backend/middleware/auth.js`** (1 437 B | sha256: `4cb81f918059`)
- Export: `makeVerifyToken(firebaseAuth)` → Express middleware
- Đọc `Authorization: Bearer <token>` → `firebaseAuth.verifyIdToken(token)` → gán `req.auth = { uid }`
- 401 `MISSING_TOKEN` nếu không có header; 401 `INVALID_TOKEN` nếu token sai/hết hạn; 500 chỉ cho lỗi Firebase nội bộ

**`backend/middleware/ownership.js`** (840 B | sha256: `fca05aac552b`)
- Export: `makeOwnershipChecker(db)` → `async (uid, profileId) → boolean`
- Đọc `users/{uid}/profiles/{profileId}` → trả `true` nếu tồn tại
- Path isolation: không cần filter — profile của uid khác không tồn tại tại path của uid này

**`backend/middleware/auth.test.js`** (4 863 B | sha256: `068332386cf8`) — 9 tests  
**`backend/middleware/ownership.test.js`** (2 189 B | sha256: `baf0c388eb69`) — 4 tests

### Step 2 — Product seed (NEW)

**`scripts/products-v1.json`** (580 B | sha256: `d00ac6d8a683`)
- 1 product: `tuvi.questions.full` — status `draft`, pricing disabled (VND/USD = 0, enabled: false)
- grants: `[{ capability:"tuvi.questions.full", scopeType:"profile", scopeParam:"profileId" }]`

**`scripts/seed-products.js`** (4 794 B | sha256: `bb802bd7cbd7`)
- Core: `seedProducts(db, products, { dryRun, log })` — injectable, idempotent
- Skip nếu stored.version >= incoming; update nếu thấp hơn; preserve createdAt khi update
- CLI: từ chối nếu không có emulator VÀ không có `--dry-run`; dry-run không emulator dùng `makeEmptyDb()`

**`scripts/seed-products.test.js`** (5 196 B | sha256: `ae578f34ad43`) — 7 tests

### Step 3 — Question seed (NEW)

**`scripts/questions-v1.json`** (3 116 B | sha256: `17fabce71774`)
- 8 câu hỏi với ID xác định: `q_overview, q_career, q_wealth, q_romance, q_fortune, q_growth, q_relations, q_action`
- Mỗi câu: `{ qId, version, order, category, active, text, promptHint }`
- `q_fortune` dùng ngôn ngữ xác suất ("cơ hội/thử thách") — không phán quyết tai họa

**`scripts/seed-questions.js`** (6 586 B | sha256: `3829aa1a225b`)
- Export: `validateQuestion(q)`, `validateQuestions(questions)`, `seedQuestions(db, questions, opts)`, `VALID_CATEGORIES`
- VALID_CATEGORIES: `tổng_quan, sự_nghiệp, tài_lộc, tình_duyên, vận_hạn, phát_triển, quan_hệ, hành_động`
- Validate trước khi viết bất kỳ doc nào; ném lỗi nếu có vi phạm

**`scripts/seed-questions.test.js`** (8 206 B | sha256: `c434534a141f`) — 24 tests

### Step 4 — Free-answer API (NEW)

**`backend/services/freeAnswerService.js`** (6 332 B | sha256: `7376d7d7f26a`)
- Export: `evaluateClaimState()`, `claimFreeSlot()`, `finalizeFreeAnswer()`, `failFreeAnswer()`, `MAX_ATTEMPTS`, `LEASE_SECONDS`

**`backend/services/freeAnswerService.test.js`** (11 494 B | sha256: `1360a177a7d5`) — 21 tests

**`backend/routes/freeAnswer.js`** (4 200 B | sha256: `1cf4b84550ed`)
- Route: `POST /api/profiles/:profileId/free-answer`

**`backend/routes/freeAnswer.test.js`** (11 282 B | sha256: `2079f3c73058`) — 9 integration tests

### Step 5 — Entitlement access check (NEW)

**`backend/services/entitlementService.js`**
- Export: `checkEntitlement(db, uid, capability, scopeType, scopeId)`
- Query `users/{uid}/entitlements` where `capability+scopeType+scopeId+status=='active'`
- Filter time-bounds in code (belt-and-suspenders cho status revoked)
- Returns `{ granted: boolean, reason?: 'NOT_FOUND'|'EXPIRED'|'NOT_YET_VALID' }`

**`backend/services/entitlementService.test.js`** — 10 tests

**`backend/services/paidAnswerService.js`**
- Export: `evaluatePaidState`, `claimPaidSlot`, `finalizePaidAnswer`, `failPaidAnswer`, `LEASE_SECONDS=120`, `PAID_MAX_ATTEMPTS=5`
- Paid answer doc: `users/{uid}/profiles/{profileId}/answers/{qId}` (không có `free_` prefix)
- States: UNCLAIMED → PROCESSING → DONE / FAILED → RETRY → EXHAUSTED

**`backend/services/paidAnswerService.test.js`** — 14 tests

**`backend/routes/paidAnswer.js`**
- Route: `POST /api/profiles/:profileId/question-answer`
- Pipeline: verifyToken → ownership(→404) → validate qId → question lookup → checkEntitlement → free cache → paid state → claim → DeepSeek → finalize

**`backend/routes/paidAnswer.test.js`** — 15 tests

---

## 4. Tất cả file tạo / sửa trong Step 6

### Step 6 — grantService (NEW — shared abstraction)

**`backend/services/grantService.js`**
- Export: `resolveScopeId(grant, context)`, `writeGrants(tx, db, uid, purchaseId, source, grantsSnapshot, context, now)`
- `resolveScopeId`: dùng `grant.scopeParam` để động tra `context[scopeParam]`; account-scoped → luôn trả `'account'`
- `writeGrants`: viết N entitlement docs trong cùng Firestore transaction — dùng chung cho cả promo và webhook (Step 7)
- Doc ID: `{purchaseId}--{grantIndex}` — mỗi grant một doc, bundle = nhiều grantIndex

**`backend/services/grantService.test.js`** — 5 tests
- resolveScopeId: account-scoped, profile-scoped, missing scopeParam, empty scopeParam
- writeGrants: single grant, bundle (2 grants), doc ID convention, source field

### Step 6 — promoService (NEW — atomic redemption)

**`backend/services/promoService.js`**
- Export: `normalizeCode(raw)`, `hashCode(normalized)`, `redeemPromo(db, opts)`
- `normalizeCode`: `String(raw).trim().toUpperCase()`
- `hashCode`: `SHA-256(normalized)` → hex string 64 ký tự — **dùng làm Firestore doc ID**
- `redeemPromo` — 2 phase:
  - Phase 1 (outside tx): normalize + hash; pre-flight eligibility; resolve `grantsSnapshot` từ `products/{productId}`
  - Phase 2 (Firestore transaction): fresh-read + revalidate ALL conditions; idempotency check; per-user counter check; write `purchases`, `entitlements` (via grantService), `redemptions`, `user_counters` atomically

**`backend/services/promoService.test.js`** — 28 tests
- normalizeCode: lowercase, whitespace, mixed, idempotent
- hashCode: consistency, different inputs, 64-char hex
- redeemPromo happy path: purchaseId returned, gateway=promotion, amountMinor=0
- No raw code: `code` field absent from purchase doc, redemption doc, promo doc
- Bundle grants: 2 entitlement docs với đúng grantIndex
- Idempotent: 2nd call → same purchaseId, không duplicate purchase
- Eligibility errors: PROMO_NOT_FOUND, PROMO_DISABLED, PROMO_EXPIRED, PROMO_NOT_YET_VALID, PROMO_EXHAUSTED (count + status), maxUses=null bypass
- Per-user: PROMO_USER_LIMIT_EXCEEDED, perUserLimit=2 cho 2 profiles, block thứ 3
- Product errors: PRODUCT_NOT_FOUND, PRODUCT_HAS_NO_GRANTS (empty array + missing field)
- usedCount reaches maxUses → status → 'exhausted'

### Step 6 — promoCheckout route (NEW)

**`backend/routes/promoCheckout.js`**
- Export: `makeRouter({ db, firebaseAuth })`
- Route: `POST /api/checkout/promo`
- Pipeline: verifyToken → validate body → checkOwnership(**→404**, không phải 403) → redeemPromo
- Error mapping: PROMO_NOT_FOUND→404, DISABLED/EXHAUSTED/USER_LIMIT→409, EXPIRED/NOT_YET_VALID→410, PRODUCT_*→500

**`backend/routes/promoCheckout.test.js`** — 15 tests
- Happy path, normalization (lowercase, mixed+spaces), idempotent (alreadyRedeemed:true)
- 401 no token, 401 invalid token
- **404 khi profileId không owned** (không phải 403 — quan trọng)
- 400 missing code, 400 missing profileId
- 404 PROMO_NOT_FOUND, 409 PROMO_DISABLED, 409 PROMO_EXHAUSTED, 409 USER_LIMIT_EXCEEDED
- 410 PROMO_EXPIRED, 410 PROMO_NOT_YET_VALID

### Step 6 — Seed script (NEW)

**`scripts/seed-promos.js`**
- Export: `seedPromos(db, promos, opts)`, `normalizeCode`, `hashCode`, `validatePromo`
- Security: strip `code` field trước khi viết Firestore; doc ID = hash; `codeHash` được lưu, raw code không
- Idempotent: skip nếu stored.version >= incoming; update nếu thấp hơn; preserve `usedCount + status + createdAt`
- dry-run: không write, tương thích cả có và không có emulator

**`scripts/seed-promos.test.js`** — 13 tests
- normalizeCode + hashCode consistency
- Cross-check: `seed-promos.normalizeCode` và `promoService.normalizeCode` produce identical output
- validatePromo: all required fields, maxUses=null valid, perUserLimit=0 throws
- seedPromos: new code, idempotent twice, version bump (preserves runtime state), dry-run, batch, invalid throws before write

**`scripts/promos-v1.example.json`**
- Template structure — file thật `promos-v1.json` phải giữ **ngoài Git** (xem §14 bên dưới)

### Files sửa đổi

**`backend/server.js`**
- Thêm import: `const { makeRouter: makePromoCheckoutRouter } = require('./routes/promoCheckout')`
- Thêm 1 dòng: `app.use('/api', makePromoCheckoutRouter({ db, firebaseAuth: admin.auth() }))`

**`package.json`**
- Thêm scripts: `test:grant`, `test:promo`, `test:promo-route`, `test:seed-promos`, `test:step6`, `seed:promos:dry-run`

---

## 5. Firestore Schema đã thống nhất

### `products/{productId}` — top-level catalog
```json
{
  "productId": "tuvi.questions.full",
  "type": "single",
  "name": "Gói Luận Giải Tử Vi Toàn Diện",
  "status": "draft",
  "version": 1,
  "pricing": {
    "usd": { "amountMinor": 0, "currency": "USD", "enabled": false },
    "vnd": { "amountMinor": 0, "currency": "VND", "enabled": false }
  },
  "grants": [
    { "capability": "tuvi.questions.full", "scopeType": "profile", "scopeParam": "profileId" }
  ]
}
```

### `users/{uid}/profiles/{profileId}` — profile document
```json
{
  "birthday": "1990-05-15",
  "gender": "male",
  "ziweiData": { "rawAstrolabe": {}, "summary": {} },
  "handFeatures": {},
  "faceFeatures": {},
  "createdAt": "...",
  "updatedAt": "...",
  "freeSlot": {
    "claimId": "uuid-v4-per-attempt",
    "qId": "q_overview",
    "status": "processing | done | failed",
    "claimedAt": "Timestamp",
    "expiresAt": "Timestamp (claimedAt + 120s)",
    "answerId": "free_q_overview",
    "attemptCount": 1,
    "failedAt": null,
    "lastError": "AI_TIMEOUT | AI_ERROR | null"
  }
}
```

### `users/{uid}/profiles/{profileId}/answers/{answerId}` — answer documents
- Free: ID = `free_{qId}` (e.g. `free_q_overview`)
- Paid: ID = `{qId}` (e.g. `q_career`)

### `preset_questions/{qId}` — top-level catalog
```json
{
  "qId": "q_overview",
  "version": 1,
  "order": 1,
  "category": "tổng_quan",
  "active": true,
  "text": "Điểm mạnh và điểm yếu nổi bật trong lá số của tôi là gì?",
  "promptHint": "Phân tích cung Mệnh... (server-side only)"
}
```

### `purchases/{purchaseId}` — top-level (Step 6 đã dùng, Step 7 mở rộng)
```json
{
  "purchaseId":            "internal-uuid",
  "gatewayEventId":        "stripe_cs_xxx | zalopay_xxx | null",
  "providerCheckoutId":    "stripe_cs_xxx | null",
  "providerPaymentId":     "stripe_pi_xxx | null",
  "providerTransactionId": "stripe_txn_xxx | null",
  "uid":                   "...",
  "profileId":             "...",
  "productId":             "tuvi.questions.full",
  "gateway":               "promotion | stripe | zalopay | apple_iap | google_play",
  "status":                "pending | paid | refunded",
  "promoCodeHash":         "sha256-hex | null",
  "grantsSnapshot":        [],
  "priceSnapshot":         { "amountMinor": 0, "currency": "USD" },
  "createdAt":             "Timestamp",
  "paidAt":                "Timestamp | null"
}
```

**Promo purchases:** `gateway: 'promotion'`, `status: 'paid'` ngay (không qua `pending`), `promoCodeHash` lưu hash — **không lưu raw code**.

### `users/{uid}/entitlements/{purchaseId}--{grantIndex}` — capability grants
```json
{
  "capability":    "tuvi.questions.full",
  "scopeType":     "profile | account",
  "scopeId":       "{profileId} | \"account\"",
  "source":        "promotion | stripe | zalopay | apple_iap | google_play",
  "purchaseId":    "internal-uuid",
  "grantIndex":    0,
  "status":        "active | revoked",
  "revokedReason": null,
  "grantedAt":     "Timestamp",
  "validFrom":     "Timestamp | null",
  "expiresAt":     "Timestamp | null"
}
```

### `promo_codes/{codeHash}` — top-level (Step 6 MỚI)
**Doc ID = SHA-256(normalize(code))** — raw code không bao giờ xuất hiện trong Firestore.
```json
{
  "codeHash":     "sha256-hex-64-chars",
  "version":      1,
  "status":       "active | disabled | exhausted",
  "productId":    "tuvi.questions.full",
  "maxUses":      100,
  "usedCount":    0,
  "perUserLimit": 1,
  "validFrom":    "Timestamp | null",
  "expiresAt":    "Timestamp | null",
  "createdAt":    "Timestamp",
  "updatedAt":    "Timestamp"
}
```

### `promo_codes/{codeHash}/redemptions/{uid}--{profileId}` — idempotency per profile
```json
{
  "uid":        "...",
  "profileId":  "...",
  "purchaseId": "internal-uuid",
  "redeemedAt": "Timestamp"
}
```

### `promo_codes/{codeHash}/user_counters/{uid}` — per-user usage counter
```json
{ "count": 1, "lastRedeemedAt": "Timestamp" }
```
Counter riêng để kiểm tra `perUserLimit` inside Firestore transaction (transaction không hỗ trợ `.where()` query).

### `users/{uid}/profiles/{profileId}/answers/{qId}` — paid answer doc (Step 5)
```json
{
  "qId":          "q_career",
  "status":       "processing | done | failed",
  "claimId":      "uuid-v4",
  "claimedAt":    "Timestamp",
  "expiresAt":    "Timestamp",
  "attemptCount": 1,
  "lastError":    "AI_TIMEOUT | AI_ERROR | null",
  "text":         "...",
  "analysisAsOf": "Timestamp",
  "source":       "paid",
  "createdAt":    "Timestamp"
}
```

### `processed_webhook_events/{providerEventId}` — idempotency (Step 7)
```json
{ "processedAt": "Timestamp", "purchaseId": "..." }
```

---

## 6. State machine Free Answer — evaluateClaimState()

```
Input: freeSlot (từ profile doc), answerExists (boolean), now (Date), requestedQId

┌─ freeSlot == null ──────────────────────────────────────► UNCLAIMED   → new claim
├─ freeSlot.qId ≠ requestedQId ──────────────────────────► WRONG_QUESTION (409)
├─ freeSlot.status == 'done' ────────────────────────────► DONE        → return cached
├─ freeSlot.status == 'processing':
│   ├─ not expired ──────────────────────────────────────► PROCESSING  → 202, poll 3s
│   ├─ expired + answerExists ───────────────────────────► SELF_HEAL   → heal + return
│   ├─ expired + no answer + attemptCount < MAX ─────────► RETRY       → new claim
│   └─ expired + no answer + attemptCount >= MAX ────────► EXHAUSTED   (409)
└─ freeSlot.status == 'failed':
    ├─ attemptCount < MAX ───────────────────────────────► RETRY       → new claim
    └─ attemptCount >= MAX ──────────────────────────────► EXHAUSTED   (409)
```

**Constants:** `MAX_ATTEMPTS = 3`, `LEASE_SECONDS = 120`

---

## 7. Promo normalization + hash (Step 6)

```
normalizeCode(raw) = String(raw).trim().toUpperCase()
hashCode(normalized) = SHA-256(normalized, 'utf8') → hex string 64 chars

Ví dụ:
  'tuvi2026'    → normalize → 'TUVI2026' → hash → 'abc123...' (64 hex chars)
  '  Tuvi2026 ' → normalize → 'TUVI2026' → hash → 'abc123...' (identical)
```

**Tại sao hash làm doc ID:**
- Lookup O(1) bằng cách tính hash của input — không cần query
- Admin không thể enumerate codes từ Firestore dump
- Raw code không cần lưu ở bất kỳ đâu trong DB

**Consistency:** `seed-promos.js` và `promoService.js` implement hàm này độc lập (standalone). Test `seed-promos.test.js` cross-check cả hai produce identical output cho cùng input.

---

## 8. Promo Redeem Flow — atomic/idempotent

```
POST /api/checkout/promo
  Body: { code, profileId }
  Authorization: Bearer <token>

Phase 1 (outside transaction):
  1. normalize(code) → codeHash = SHA256(normalized)
  2. Read promo_codes/{codeHash} → PROMO_NOT_FOUND nếu absent
  3. validatePromoEligibility() → PROMO_DISABLED | PROMO_EXHAUSTED | PROMO_EXPIRED | PROMO_NOT_YET_VALID
  4. Read products/{productId} → PRODUCT_NOT_FOUND | PRODUCT_HAS_NO_GRANTS
  5. grantsSnapshot = product.grants (resolved TRƯỚC transaction)

Phase 2 (Firestore transaction — tất cả reads trước writes):
  READS:
    a. promo_codes/{codeHash}              (fresh lock)
    b. .../redemptions/{uid}--{profileId}  (idempotency)
    c. .../user_counters/{uid}             (per-user limit)

  CHECKS (revalidate với fresh data):
    - promo còn tồn tại + eligible (tất cả conditions lại)
    - redemption chưa tồn tại → nếu tồn tại: return { idempotent:true, purchaseId }
    - userCount < perUserLimit → PROMO_USER_LIMIT_EXCEEDED

  WRITES (atomic):
    - purchases/{purchaseId}                      gateway:'promotion', promoCodeHash, không có raw code
    - grantService.writeGrants(tx, ...)           entitlements/{purchaseId}--{N} cho mỗi grant
    - .../redemptions/{uid}--{profileId}          idempotency record
    - .../user_counters/{uid}                     count += 1
    - promo_codes/{codeHash}                      usedCount += 1; status→'exhausted' nếu đạt maxUses
```

**Idempotency:** Cùng (code, uid, profileId) gọi lần 2 → trả `{ idempotent:true, purchaseId }` từ bước read redemption trong transaction — không có write nào xảy ra.

**Per-user limit:** Giới hạn theo `uid` (bất kể profileId nào). `user_counters/{uid}` là counter riêng để tránh query inside transaction.

---

## 9. grantService — Shared grant writing (Step 6)

`backend/services/grantService.js` được dùng chung bởi:
- **Promo redemption** (Step 6): `redeemPromo` gọi `writeGrants` bên trong transaction
- **Webhook handler** (Step 7): sẽ gọi `writeGrants` sau khi verify Stripe/ZaloPay event

```javascript
// resolveScopeId: dùng grant.scopeParam để tra context
resolveScopeId({ scopeType:'profile', scopeParam:'profileId' }, { profileId:'pid1' })
// → 'pid1'

resolveScopeId({ scopeType:'account', scopeParam:'anything' }, { ... })
// → 'account'

// writeGrants: viết N entitlement docs trong cùng tx
writeGrants(tx, db, uid, purchaseId, 'promotion', grantsSnapshot, { profileId, uid }, now)
// → writes users/{uid}/entitlements/{purchaseId}--0, --1, ... cho mỗi grant
```

---

## 10. API Contract — POST /api/checkout/promo (Step 6)

```
POST /api/checkout/promo
Headers: Authorization: Bearer <Firebase ID token>
Body: { "code": "TUVI2026", "profileId": "abc123" }
```

| Status | Body | Tình huống |
|---|---|---|
| **200** | `{ status:"redeemed", purchaseId, alreadyRedeemed:false }` | Lần đầu |
| **200** | `{ status:"redeemed", purchaseId, alreadyRedeemed:true }` | Idempotent retry |
| **400** | `{ error:"MISSING_FIELDS" }` | Thiếu `code` hoặc `profileId` |
| **401** | `{ error:"MISSING_TOKEN"\|"INVALID_TOKEN" }` | Auth |
| **404** | `{ error:"NOT_FOUND" }` | profileId không thuộc uid (**404, không 403**) |
| **404** | `{ error:"PROMO_NOT_FOUND" }` | Code không tồn tại |
| **409** | `{ error:"PROMO_DISABLED" }` | status = disabled |
| **409** | `{ error:"PROMO_EXHAUSTED" }` | maxUses đã đạt |
| **409** | `{ error:"PROMO_USER_LIMIT_EXCEEDED" }` | Uid dùng hết perUserLimit |
| **410** | `{ error:"PROMO_EXPIRED" }` | expiresAt < now |
| **410** | `{ error:"PROMO_NOT_YET_VALID" }` | validFrom > now |
| **500** | `{ error:"INTERNAL_ERROR" }` | PRODUCT_NOT_FOUND / PRODUCT_HAS_NO_GRANTS / lỗi khác |

**Ownership → 404 (không phải 403):** Để không lộ thông tin profile của người khác khi user nhập profileId sai.

---

## 11. API Contract — POST /api/profiles/:profileId/free-answer (Step 4)

| Status | Body | Tình huống |
|---|---|---|
| **200** | `{ status:"done", answer:{ qId, text, analysisAsOf } }` | AI thành công |
| **202** | `{ status:"processing", retryAfter:3 }` + header `Retry-After: 3` | In-flight; poll lại |
| **400** | `{ error:"MISSING_QID" }` | Body thiếu qId |
| **401** | `{ error:"MISSING_TOKEN"\|"INVALID_TOKEN" }` | Token thiếu/sai |
| **403** | `{ error:"FORBIDDEN" }` | profileId không thuộc uid |
| **404** | `{ error:"QUESTION_NOT_FOUND" }` | qId không tồn tại hoặc inactive |
| **409** | `{ error:"WRONG_QUESTION", lockedQId }` | Slot đã lock qId khác |
| **409** | `{ error:"EXHAUSTED", lastError }` | Hết MAX_ATTEMPTS=3 |
| **502** | `{ error:"AI_TIMEOUT"\|"AI_ERROR" }` | DeepSeek lỗi |

---

## 12. Test commands và kết quả

```powershell
# Step 1 — Auth + Ownership middleware (13)
node --test backend/middleware/auth.test.js backend/middleware/ownership.test.js

# Step 2 — Product seed (7)
node --test scripts/seed-products.test.js

# Step 3 — Question seed (24)
node --test scripts/seed-questions.test.js

# Step 4 — Free-answer service + route (30)
node --test backend/services/freeAnswerService.test.js backend/routes/freeAnswer.test.js

# Step 5 — Entitlement + paid answer (39)
node --test backend/services/entitlementService.test.js backend/services/paidAnswerService.test.js backend/routes/paidAnswer.test.js

# Step 6 — grantService + promoService + route + seed (69)
npm run test:step6
# hoặc:
node --test backend/services/grantService.test.js backend/services/promoService.test.js backend/routes/promoCheckout.test.js scripts/seed-promos.test.js

# Step 6.5 S1 — authIdentityService (39)
node --test backend/services/authIdentityService.test.js

# Step 6.5 S2 — sessionService (46)
node --test backend/services/sessionService.test.js

# Step 6.5 S3 — sessionAuth middleware (20)
node --test backend/middleware/sessionAuth.test.js

# Step 6.5 S4 + S5 — /api/auth/session routes (74 total: 47 S4 + 27 S5)
node --test backend/routes/authSession.test.js

# Tất cả 361 tests (182 Steps 1–6 + 39 S1 + 46 S2 + 20 S3 + 74 S4+S5):
node --test backend/middleware/auth.test.js backend/middleware/ownership.test.js backend/services/freeAnswerService.test.js backend/routes/freeAnswer.test.js scripts/seed-products.test.js scripts/seed-questions.test.js backend/services/entitlementService.test.js backend/services/paidAnswerService.test.js backend/routes/paidAnswer.test.js backend/services/grantService.test.js backend/services/promoService.test.js backend/routes/promoCheckout.test.js scripts/seed-promos.test.js backend/services/authIdentityService.test.js backend/services/sessionService.test.js backend/middleware/sessionAuth.test.js backend/routes/authSession.test.js
# → 361 tests, 361 pass, 0 fail
```

**npm scripts:**
```powershell
npm run test:step6          # Step 6 — 69 tests
npm run test:step5          # Step 5 — 39 tests
npm run test:grant          # grantService — 5 tests
npm run test:promo          # promoService — 28 tests
npm run test:promo-route    # promoCheckout route — 15 tests
npm run test:seed-promos    # seed-promos — 13 tests
npm run seed:promos:dry-run # Preview promo codes (không cần emulator)
```

---

## 13. Quyết định kiến trúc quan trọng

### Không dùng `setImmediate` fire-and-forget trên Cloud Run

**Vấn đề:** Cloud Run có thể terminate container sau khi HTTP response đã gửi.  
**Quyết định:** Synchronous/blocking — request đầu giữ kết nối ≤45 giây, trả 200 hoặc 502 khi xong.

### Factory pattern cho testability

Tất cả dependencies inject qua factory functions — tests dùng in-memory mock db, không cần Firestore emulator.

### Deterministic answer ID: `free_{qId}`

Không dùng auto-ID. Self-heal O(1) khi server crash giữa chừng.

### Promo: hash làm doc ID, raw code không vào Firestore

Raw code chỉ tồn tại trong `promos-v1.json` (ops file) và trong memory khi seed. Sau khi hash, raw code bị bỏ đi — không lưu vào Firestore, không log, không xuất hiện trong test fixtures production.

### grantService — shared abstraction cho mọi payment path

Promo (Step 6) và Stripe/ZaloPay webhook (Step 7) đều gọi cùng `grantService.writeGrants` → entitlement docs có cấu trúc nhất quán, không duplicate logic. Webhook chỉ cần tạo purchase doc rồi gọi `writeGrants` — không cần biết grant logic.

### Stripe/ZaloPay metadata design (quyết định trước, implement Step 7)

Metadata chỉ chứa `purchaseId + flowVersion`. Webhook đọc UID/profileId/grantsSnapshot từ `purchases/{purchaseId}` — **không tin dữ liệu trong metadata**. Luồng:
1. Server tạo `purchases/{purchaseId}` với `status:'pending'` TRƯỚC khi redirect Stripe
2. Stripe metadata chỉ có `{ purchaseId, flowVersion:'entitlements_v1' }`
3. Webhook nhận event → lookup purchases/{purchaseId} → grantService.writeGrants

---

## 14. Bảo mật — promos-v1.json (QUAN TRỌNG)

**`scripts/promos-v1.json` phải nằm ngoài Git và được quản lý như secret/ops data.**

- Thêm vào `.gitignore`: `scripts/promos-v1.json`
- Chỉ commit `scripts/promos-v1.example.json` (template không có code thật)
- Raw promotion codes **không được xuất hiện** trong:
  - Git history
  - Application logs (server.js, route handlers)
  - Test fixtures dùng trong CI/production
  - Error messages trả về client
- Khi cần seed production: chạy script trực tiếp từ máy có quyền, sau đó xóa file

---

## 15. Cấu hình Cloud Run production

| Thông số | Giá trị |
|---|---|
| Domain | `tuviai.net` |
| Cloud Run service | **`tuvi-app`** (không phải `tuvi`) |
| Region | `asia-southeast1` |
| Project | `tu-vi-phong-thuy-ee994` |
| gcloud account | `evonerd@gmail.com` |
| Image registry | `asia-southeast1-docker.pkg.dev/tu-vi-phong-thuy-ee994/cloud-run-source-deploy/tuvi-app` |
| Deploy method | `gcloud run deploy --source .` (Cloud Build từ Dockerfile) |
| Entry point | `node backend/server.js` |
| Port | 8080 (Cloud Run) / 3000 (local) |

**Lệnh deploy:**
```powershell
gcloud config get-value project   # phải là tu-vi-phong-thuy-ee994
gcloud config get-value account   # phải là evonerd@gmail.com
Set-Location "C:\Projects\codex_project\tuvi"
gcloud run deploy tuvi-app --source . --region=asia-southeast1 --project=tu-vi-phong-thuy-ee994
```

**⚠️ Steps 1–6 và S1–S4 CHƯA được deploy lên production.** Không deploy cho đến khi Steps 7 xong và webhook đã test.

**Hai Cloud Run services — không nhầm:**
- `tuvi-app` → `tuviai.net` ← **Service chính**
- `tuvi` → `tuvi-jk7kan7wqq-as.a.run.app` (service phụ)

---

## 16. Ngoài scope

- **Camera / iOS permission** — Đã resolve trước đó.
- **Top NAV styling** — Đã ship (revision `tuvi-app-00004-s5q`).
- **PDF export** — Placeholder URL trong `readings` doc.
- **TTS audio** — Code có (`ttsService.js`), cần FPT key.
- **Admin dashboard** — UI có ở `/admin`, chưa wire data thật.
- **Janova face AI** — Mock hiện tại.

---

## 17. S4 — Bản ghi hoàn chỉnh (S4 Complete Record)

### Trạng thái xác minh

- **Completed locally:** 2026-06-22. Code written, tests run on local machine only.
- **Independent verification:** 334/334 tests pass, 0 fail (287 regression + 47 S4 new).
- **Nothing deployed.** Production still runs the pre-S4 code.
- **No Firebase providers configured.** `admin.auth().verifyIdToken()` is wired in the handler; no additional Firebase Auth provider setup was done as part of S4. Firebase project credentials are present locally via service account JSON.
- **S5 has not started.** No planning, no code.

### S4 files added / modified

| Action | File | Notes |
|---|---|---|
| **NEW** | `backend/routes/authSession.js` | `parseAllowedOrigins`, `makeAuthSessionGate`, `makeRouter` |
| **NEW** | `backend/routes/authSession.test.js` | 47 tests across 13 groups |
| **MODIFIED** | `backend/services/sessionService.js` | Added `resolveLifetime` to `module.exports` (one line) |
| **MODIFIED** | `backend/server.js` | Gate + `corsMiddleware` (instantiated once) + modified cors() wrapper before existing `app.use(cors())`; `makeAuthSessionRouter` mount alongside other routers after `db` init |
| **MODIFIED** | `.env.example` | Added `ALLOWED_ORIGINS=` with environment guidance comments |
| **MODIFIED** | `package.json` | Added `supertest` to `devDependencies` |
| **MODIFIED** | `package-lock.json` | Updated by `npm install --save-dev supertest` |

### S4 security invariants

These invariants are enforced in the implementation and verified by tests. Any S5 implementation that touches the session cookie or auth flow must preserve them.

1. **rawToken never logged.** `rawToken` (the value written to the `__session` cookie and stored hashed in Firestore) must not appear in any `console.*` call, error message, HTTP response body, or log sink. This includes the cookie-failure cleanup path.

2. **ALLOWED_ORIGINS fails closed.** `parseAllowedOrigins` throws at startup if the env var is missing, empty, or contains any invalid entry. There is no implicit fallback (no `localhost`, no wildcard). Server does not start if ALLOWED_ORIGINS is misconfigured.

3. **Origin enforcement before request processing.** The gate (`makeAuthSessionGate`) rejects unrecognized origins with `403 ORIGIN_REJECTED` before any Firebase token verification, identity provisioning, or session creation occurs. No Firestore writes happen for rejected-origin requests.

4. **checkRevoked=true on every login.** `firebaseAuth.verifyIdToken(idToken, true)` — the second argument makes an extra network call to Firebase to reject revoked or suspended accounts. All errors from this call map to `401 INVALID_ID_TOKEN` without leaking the underlying Firebase error code.

5. **ip=null until trust-proxy approved.** `req.ip` behind Cloud Run is the load-balancer IP, not the client IP. `createSession` receives `ip: null`. Do not pass `req.ip` until the trust-proxy policy for this deployment is decided and configured.

6. **Cookie-failure cleanup is bounded and awaited.** If `res.cookie()` throws after a session is committed to Firestore, the handler awaits `Promise.race([revokeSession(...), timeoutPromise])` before sending `500 COOKIE_SET_FAILED`. The timeout is injectable (`opts.revokeTimeoutMs`, default 2000 ms) and the timer is cleared via `.finally()` if `revokeSession` settles first. The raw token never appears in the error response.

7. **sessionLifetimeMs aligned between Firestore and Set-Cookie.** `resolveLifetime(opts)` is called once in the handler (Step 2) and the resolved value is passed to both `createSession` (as `{ ...opts, sessionLifetimeMs }`) and `res.cookie` (as `maxAge`). There is no separate hardcoded lifetime in either call.

### S4 operational requirements

The following must be set in the environment before the server starts:

| Variable | Requirement |
|---|---|
| `ALLOWED_ORIGINS` | **Mandatory.** Comma-separated canonical origins. Startup fails if missing or invalid. Example: `http://localhost:3005` (dev), `https://tuviai.net` (prod). Production requires HTTPS for all origins including loopback. |
| `SESSION_HASH_KEY` | Required by S2 `createSession` / `revokeSession`. Already required before S4. |
| `AUDIT_HMAC_KEY` | Required by S2 `createSession`. Already required before S4. |

Firebase credential (`K_SERVICE` on Cloud Run → ADC; locally → service account JSON) was already required before S4 and is unchanged.

### S4 architecture summary (for S5 author)

```
server.js registration order (relevant excerpt):

  [1] app.use('/api/auth/session', makeAuthSessionGate(ALLOWED_ORIGINS))
        — no db; handles origin rejection + OPTIONS preflight
        — sets req._authSessionCorsHandled = true on approved non-OPTIONS

  [2] const corsMiddleware = cors()   // instantiated ONCE
      app.use((req, res, next) => {
        if (req._authSessionCorsHandled) return next();
        return corsMiddleware(req, res, next);
      })

  [3] ... Firebase init (admin.initializeApp, db = admin.firestore()) ...

  [4] app.use('/api', makeAuthSessionRouter({ db, firebaseAuth: admin.auth() }))
        — handler only; no CORS/origin logic (gate handles it)
        — route: POST /auth/session
```

`makeAuthSessionGate` covers `/api/auth/session` and all sub-paths including `/api/auth/session/rotate` (matched by Express path prefix). S5 routes (`DELETE /auth/session`, `POST /auth/session/rotate`) can be added inside the existing `makeRouter` in `authSession.js` — no new gate, no new server.js mount needed.

---

## 18. NEXT ACTION — Đọc trước khi code

### Immediate next action

**S7 đã DONE (2026-07-03, xem §2 và §22). Việc tiếp theo là Step 8 frontend: login/session-cookie integration, checkout UI, redirect/order handling, and locked-question UX.**

Open a new chat with: `"Tiếp tục từ trạng thái chính thức: Steps 1–7 + S1–S6 done, 396/396 pass, chưa deploy. Đọc SESSION_HANDOFF.md §22 trước. Việc tiếp theo là Step 8 frontend; chưa code nếu chưa có PLAN-S8."`

### Step 8 approval gate

Step 8 chưa có plan trong file riêng. Lập PLAN-S8 trước khi code frontend.

### Before starting Step 8

1. S6 auth change: protected answer/promo routes now require `__session` cookie; frontend must stop using Bearer for these routes.
2. S7 checkout routes: `POST /api/checkout/stripe/session`, `POST /api/checkout/zalopay/order`.
3. S7 product safety gate: real product pricing remains disabled until Step 9, so checkout returns `PRODUCT_NOT_PURCHASABLE` unless seeded/test pricing is enabled.
4. Firebase Auth providers are still not configured, so true end-to-end login remains blocked until that operational setup exists.

---

## 19. S5 — Bản ghi hoàn chỉnh (S5 Complete Record)

### Trạng thái xác minh

- **Completed locally:** 2026-06-24. Code written, tests run on local machine only.
- **Independent verification:** 361/361 tests pass, 0 fail (334 regression + 27 S5 new).
- **Nothing deployed.** Production still runs the pre-S5 code.
- **No Firebase providers configured.** Unchanged from S4.
- **Historical at S5 completion:** S6 had not started yet. Superseded by §21: S6 is now complete.

### S5 files modified (no new files)

| Action | File | Notes |
|---|---|---|
| **MODIFIED** | `backend/middleware/sessionAuth.js` | Added `extractSessionCookie` to `module.exports` — one line change |
| **MODIFIED** | `backend/routes/authSession.js` | Gate update + DELETE handler + POST /rotate handler |
| **MODIFIED** | `backend/routes/authSession.test.js` | 27 new tests (Groups 14–22), 1 existing assertion updated |

`server.js`: **no changes.** Gate registration at `/api/auth/session` (mounted in S4) already covers all sub-paths and methods including DELETE and POST /rotate via Express prefix matching.

### S5 gate update — preflight policy

`ALLOWED_PREFLIGHT_METHODS = new Set(['POST', 'DELETE'])` (validates the ACRM header).

**Absent-origin policy:** OPTIONS + ACRM present → always 204, regardless of whether `Origin` header is present. CORS response headers (`Access-Control-Allow-*`) are set only when `Origin` is present.

`Access-Control-Allow-Methods` response value: **`'POST, DELETE, OPTIONS'`** (final, aligned across gate implementation and all tests).

Previously (S4): gate rejected ACRM=DELETE with 405 and set `Access-Control-Allow-Methods: 'POST'`. Both changed in S5.

### S5 DELETE /api/auth/session — logout behavior

```
Step 0: extractSessionCookie(req.headers.cookie)
        → missing   → 401 { error: 'MISSING_SESSION' }
        → duplicate → 401 { error: 'INVALID_SESSION_COOKIE' }

Step 1: now = _getNow()

Step 2: await _revokeSession(db, rawCookie, { reason: 'logout', now, ...opts })
        → throws { code: 'not-found' | 5 }: already unreachable → continue (idempotent)
        → throws other: → 500 { error: 'REVOKE_ERROR' }

Step 3: res.clearCookie('__session', { httpOnly: true, secure: true, sameSite: 'strict', path: '/' })

→ 200 { revoked: true }
```

**Idempotency:** Calling DELETE twice on the same session returns 200 both times. `revokeSession` (S2) absorbs not-found internally; the handler also catches not-found codes 'not-found' and 5 as idempotent success for injected test stubs.

**Cookie auth strategy:** Handler reads `__session` cookie directly via `extractSessionCookie` (not via `sessionAuth` middleware) because: (a) `sessionAuth` does not expose `rawCookie` in `req.auth`; (b) idempotent logout must succeed even for already-revoked sessions, which `sessionAuth` would reject.

**CSRF:** Gate enforces allowed origins (Step A). `SameSite=Strict` blocks cross-site cookie delivery. Two-layer protection — no additional CSRF header needed.

**No `revokeTimeoutMs` needed:** `revokeSession` is the primary action (not error recovery). No timeout race.

### S5 POST /api/auth/session/rotate — rotation behavior

```
Step 0: extractSessionCookie(req.headers.cookie)
        → missing   → 401 { error: 'MISSING_SESSION' }
        → duplicate → 401 { error: 'INVALID_SESSION_COOKIE' }

Step 1: now = _getNow(), sessionLifetimeMs = resolveLifetime(opts), revokeTimeoutMs = resolveRevokeTimeout(opts)
        → throws (bad config) → 500 { error: 'INTERNAL_ERROR' }

Step 2: { rawToken: newRawToken } = await _rotateSession(db, rawCookie,
          { ip: null, userAgent: req.headers['user-agent'] ?? null, now },
          { ...opts, sessionLifetimeMs })
        → SESSION_REVOKED | SESSION_EXPIRED | INVALID_SESSION → 401 { error: err.code }
        → other → 500 { error: 'ROTATION_ERROR' }

Step 3: res.cookie('__session', newRawToken, { httpOnly, secure, sameSite:'strict', path:'/', maxAge: sessionLifetimeMs })
        → throws: await Promise.race([revokeSession(newRawToken, reason:'security'), timeout])
                  → 500 { error: 'COOKIE_SET_FAILED' }

→ 200 { rotated: true }
```

**Cookie-set-fail recovery:** Identical pattern to S4 Step 6 — `Promise.race([revokeSession, timeoutP])`, `.finally(() => clearTimeout(timer))`, error absorbed. `newRawToken` never appears in logs or error responses (same INVARIANT as S4 `rawToken`).

**No request body.** Session identified entirely by cookie. No Content-Type check.

**ip=null:** Unchanged from S4 policy — load balancer IP, not used until trust-proxy policy decided.

### S5 security invariants (additions to S4 invariants)

8. **newRawToken never logged.** Rotation's new raw token is subject to the same no-logging invariant as S4's rawToken. The cookie-failure cleanup path must not include `newRawToken` in any error message, log, or HTTP response.

9. **Logout succeeds for already-revoked sessions.** DELETE returns 200 when `revokeSession` throws not-found (codes `'not-found'` or `5`). This prevents information leakage (attacker cannot distinguish "valid session logged out" from "session was already gone").

10. **Rotate fails closed on auth errors.** `rotateSession` (S2) validates the old session inside a Firestore transaction. If the old session is revoked, expired, or absent, rotate returns 401 with the specific code — not 500. No new session is created in this case.

### S5 test groups summary

| Group | Route / area | Tests |
|---|---|---|
| 14 | Gate: DELETE preflight (ACRM=DELETE, absent-origin policy) | 3 |
| 15 | DELETE: cookie extraction errors | 3 |
| 16 | DELETE: revoke + clearCookie + idempotency | 5 |
| 17 | POST /rotate: cookie extraction errors | 3 |
| 18 | POST /rotate: config errors | 1 |
| 19 | POST /rotate: rotateSession auth errors | 3 |
| 20 | POST /rotate: unknown service error | 1 |
| 21 | POST /rotate: success (cookie options, User-Agent) | 3 |
| 22 | POST /rotate: cookie-set-fail recovery | 5 |
| **Total new** | | **27** |

Plus 1 updated assertion in existing Group 3 (`access-control-allow-methods: 'POST'` → `'POST, DELETE, OPTIONS'`).

---

## Phụ lục — Checksum file quan trọng (không có git)

| SHA-256 (12 ký tự đầu) | Size | Sửa lúc | File |
|---|---|---|---|
| `4cb81f918059` | 1 437 B | 2026-06-19 00:26 | `backend/middleware/auth.js` |
| `068332386cf8` | 4 863 B | 2026-06-19 00:26 | `backend/middleware/auth.test.js` |
| `fca05aac552b` | 840 B | 2026-06-19 00:26 | `backend/middleware/ownership.js` |
| `baf0c388eb69` | 2 189 B | 2026-06-19 00:26 | `backend/middleware/ownership.test.js` |
| `7376d7d7f26a` | 6 332 B | 2026-06-19 01:56 | `backend/services/freeAnswerService.js` |
| `1360a177a7d5` | 11 494 B | 2026-06-19 01:57 | `backend/services/freeAnswerService.test.js` |
| `1cf4b84550ed` | 4 200 B | 2026-06-19 02:37 | `backend/routes/freeAnswer.js` |
| `2079f3c73058` | 11 282 B | 2026-06-19 02:38 | `backend/routes/freeAnswer.test.js` |
| `2dc21fd12fb1` | 25 551 B | 2026-06-19 01:57 | `backend/deepseekService.js` |
| `bb802bd7cbd7` | 4 794 B | 2026-06-19 00:49 | `scripts/seed-products.js` |
| `ae578f34ad43` | 5 196 B | 2026-06-19 00:48 | `scripts/seed-products.test.js` |
| `d00ac6d8a683` | 580 B | 2026-06-19 00:47 | `scripts/products-v1.json` |
| `3829aa1a225b` | 6 586 B | 2026-06-19 00:51 | `scripts/seed-questions.js` |
| `c434534a141f` | 8 206 B | 2026-06-19 00:52 | `scripts/seed-questions.test.js` |
| `17fabce71774` | 3 116 B | 2026-06-19 00:51 | `scripts/questions-v1.json` |
| `618da135ab4e` | 1 996 B | 2026-06-19 (Step 5) | `backend/services/entitlementService.js` |
| `c2a58277debd` | 5 482 B | 2026-06-19 (Step 5) | `backend/services/entitlementService.test.js` |
| `1a74787ebd96` | 4 665 B | 2026-06-19 (Step 5) | `backend/services/paidAnswerService.js` |
| `5221f8ea254c` | 8 272 B | 2026-06-19 (Step 5) | `backend/services/paidAnswerService.test.js` |
| `4d0537c64beb` | 6 062 B | 2026-06-19 (Step 5) | `backend/routes/paidAnswer.js` |
| `2b8158c8c6dd` | 16 311 B | 2026-06-19 (Step 5) | `backend/routes/paidAnswer.test.js` |
| *(Step 6 — 2026-06-20)* | | | |
| — | — | 2026-06-20 | `backend/services/grantService.js` |
| — | — | 2026-06-20 | `backend/services/grantService.test.js` |
| — | — | 2026-06-20 | `backend/services/promoService.js` |
| — | — | 2026-06-20 | `backend/services/promoService.test.js` |
| — | — | 2026-06-20 | `backend/routes/promoCheckout.js` |
| — | — | 2026-06-20 | `backend/routes/promoCheckout.test.js` |
| — | — | 2026-06-20 | `scripts/seed-promos.js` |
| — | — | 2026-06-20 | `scripts/seed-promos.test.js` |
| — | — | 2026-06-20 | `scripts/promos-v1.example.json` |
| *(modified Step 6)* | | | |
| — | — | 2026-06-20 | `backend/server.js` (+ promoCheckoutRouter) |
| — | — | 2026-06-20 | `package.json` (+ 6 scripts Step 6) |
| *(Step 6.5 S1 — 2026-06-20)* | | | |
| — | — | 2026-06-20 | `backend/services/authIdentityService.js` |
| — | — | 2026-06-20 | `backend/services/authIdentityService.test.js` (39 tests) |
| *(Step 6.5 S2 — 2026-06-20)* | | | |
| — | — | 2026-06-20 | `backend/services/sessionService.js` |
| — | — | 2026-06-20 | `backend/services/sessionService.test.js` (46 tests) |
| *(Step 6.5 S3 — 2026-06-21)* | | | |
| — | — | 2026-06-21 | `backend/middleware/sessionAuth.js` |
| — | — | 2026-06-21 | `backend/middleware/sessionAuth.test.js` (20 tests) |
| *(Step 6.5 S4 — 2026-06-22)* | | | |
| — | — | 2026-06-22 | `backend/routes/authSession.js` (NEW — gate + router + parseAllowedOrigins) |
| — | — | 2026-06-22 | `backend/routes/authSession.test.js` (47 tests) |
| *(modified S4)* | | | |
| — | — | 2026-06-22 | `backend/services/sessionService.js` (+ resolveLifetime export) |
| — | — | 2026-06-22 | `backend/server.js` (+ gate before cors(), modified cors() wrapper, + authSessionRouter) |
| — | — | 2026-06-22 | `.env.example` (+ ALLOWED_ORIGINS=) |
| — | — | 2026-06-22 | `package.json` (+ supertest devDependency) |
| — | — | 2026-06-22 | `package-lock.json` (updated by `npm install --save-dev supertest`) |
| *(Step 6.5 S5 — 2026-06-24)* | | | |
| — | — | 2026-06-24 | `backend/middleware/sessionAuth.js` (+ `extractSessionCookie` export) |
| — | — | 2026-06-24 | `backend/routes/authSession.js` (+ gate ACRM=DELETE + DELETE handler + POST /rotate handler) |
| — | — | 2026-06-24 | `backend/routes/authSession.test.js` (+ 27 tests Groups 14–22, 1 assertion updated) |

Để verify bất kỳ file nào:
```powershell
node -e "const c=require('crypto'),f=require('fs'); console.log(c.createHash('sha256').update(f.readFileSync('<path>')).digest('hex').slice(0,12))"
```

---

## 21. S6 — Bản ghi hoàn chỉnh (S6 Complete Record)

### Trạng thái xác minh

- **Completed locally:** 2026-07-02. Code written and tests run in the same session (Claude coded directly per plan approval — see workflow note below).
- **Independent verification:** 39/39 pass on the 3 affected files (freeAnswer 9, paidAnswer 15, promoCheckout 15); 361/361 pass on full regression. 0 fail.
- **Nothing deployed.** Production still runs the pre-S6 code.
- **No Firebase providers configured.** Unchanged from S4/S5.
- **Historical at S6 completion:** Step 7 had not started yet. Superseded by §22: S7 is now complete.

### S6 files modified (no new files)

| Action | File | Notes |
|---|---|---|
| **MODIFIED** | `backend/routes/freeAnswer.js` | Import swap (`makeVerifyToken`→`makeSessionAuthMiddleware`), factory `opts={}` param, middleware swap on the one route |
| **MODIFIED** | `backend/routes/paidAnswer.js` | Same pattern |
| **MODIFIED** | `backend/routes/promoCheckout.js` | Same pattern (factory here has no `callDeepSeekForQuestion`, unchanged) |
| **MODIFIED** | `backend/routes/freeAnswer.test.js` | Stub `sessionAuth` injected via `opts` for happy-path tests; 1 auth-failure test rewritten to real middleware + `MISSING_SESSION` |
| **MODIFIED** | `backend/routes/paidAnswer.test.js` | Same pattern; `authHeader` param removed from `req()` helper |
| **MODIFIED** | `backend/routes/promoCheckout.test.js` | Same pattern; 2 auth-failure tests rewritten (`MISSING_SESSION`, `INVALID_SESSION_COOKIE`); `post()` helper's `token` param replaced with generic `headers` |

`server.js`: **no changes.** Still passes `{ db, firebaseAuth: admin.auth(), ... }` identically to all 3 route factories — `firebaseAuth` is now an unused (but harmless) argument for these 3 routes. `middleware/auth.js` and its test: **unchanged, not deleted** — kept for possible future use per `PLAN-S6.md` §5.3.

### S6 auth contract change (breaking, expected)

| Scenario | Before (Bearer) | After (cookie) |
|---|---|---|
| No credential | `401 { error: 'MISSING_TOKEN' }` | `401 { error: 'MISSING_SESSION' }` |
| Bad/duplicate credential | `401 { error: 'INVALID_TOKEN', code }` | `401 { error: 'INVALID_SESSION_COOKIE' \| 'INVALID_SESSION' \| 'SESSION_REVOKED' \| 'SESSION_EXPIRED' }` |
| Internal error | `500 { error: 'AUTH_SERVICE_ERROR' }` | `500 { error: 'INTERNAL_ERROR' \| 'SESSION_DATA_INVALID' }` |

`req.auth.uid` is unchanged in both mechanisms (`sessionAuth` sets `req.auth = { uid: session.firebase_uid, app_user_id, session_id }`), so no route business logic changed — only the middleware and its failure-mode tests.

**Known, accepted regression:** `frontend/public/index.html` still sends `Authorization: Bearer <token>` to these 3 routes and will get `401 MISSING_SESSION` against the migrated backend. Not fixed in S6 — deferred to Step 8 (frontend must switch to `credentials: 'include'` + call `POST /api/auth/session` first). Acceptable because the app is not deployed.

### Verification actually performed this session (not just claimed)

Before coding, actual current file contents (not the plan text) were re-read and diffed against `PLAN-S6.md`'s assumptions via an Explore pass — this caught that `sessionAuth.js`'s `makeSessionAuthMiddleware(db, opts)` does not read an `opts.sessionHashKey` key (unlike one code sample in `PLAN-S6.md` §5.2b) and that none of the 3 route test files asserted on response body for auth failures before S6 (status-only checks) — both were accounted for when writing the actual test code. After coding, `node --test` was run directly (via a `node.exe` binary located outside PATH — see note below) for both the 3-file subset (39/39) and the full 17-file/361-test regression command from §9/§12 — both green, output captured, not just assumed.

**Environment note:** This machine's PowerShell session had no `node`/`npm` on `PATH` at the time of this work; a working `node.exe` (v24.11.1) was found under a Playwright cache directory (`ms-playwright-go`) and used directly by full path to run the test suite. If a future session hits the same "node not found" issue, check `npm`/Node install state — this was a workaround, not a fix.

### Workflow decision noted for future sessions

Starting at **Step 7** (real Stripe/ZaloPay payment) onward, the user wants implementation delegated to a separate Codex coding agent via a detailed written brief, with Claude verifying independently (running tests, reviewing diffs) afterward — rather than Claude coding directly. S6 and earlier were coded directly by Claude as before. See project memory `codex_handoff_workflow` for the full rationale.

---

## 22. S7 — Bản ghi hoàn chỉnh (S7 Complete Record)

### Trạng thái xác minh

- **Completed locally:** 2026-07-03. Code written from `PLAN-S7.md` bản mới.
- **Verification:** 35/35 pass on the 3 new S7 test files; 396/396 pass on full regression (361 pre-S7 + 35 S7). 0 fail.
- **Nothing deployed.** Production still runs pre-S7 code.
- **No Firebase providers configured.** Unchanged from S4/S5/S6.
- **Historical at S7 completion:** Step 8 had not started. Superseded by §24: S8 is now complete locally.

### S7 files added / modified

| Action | File | Notes |
|---|---|---|
| **NEW** | `backend/services/purchaseService.js` | `createPendingPurchase`, `completePurchase`; pending→paid transaction; idempotency via `processed_webhook_events`; grants via `grantService.writeGrants` |
| **NEW** | `backend/services/purchaseService.test.js` | 12 tests: pending purchase, product errors, purchasable gate, completion, idempotency, already-paid duplicate event, missing/refunded errors |
| **NEW** | `backend/services/webhookHandlers.js` | `handleStripeEvent`, `handleZaloPayCallback`; legacy passthrough when `flowVersion` is not `entitlements_v1`; new-flow completion only after provider verification in `server.js` |
| **NEW** | `backend/services/webhookHandlers.test.js` | 11 tests: Stripe/ZaloPay passthrough, missing purchaseId, happy path arg mapping, null/fallback provider IDs |
| **NEW** | `backend/routes/checkout.js` | Session-cookie protected `POST /checkout/stripe/session` and `POST /checkout/zalopay/order`; metadata/embed_data contains only `{ purchaseId, flowVersion }`; provider calls injectable for tests |
| **NEW** | `backend/routes/checkout.test.js` | 12 tests: Stripe/ZaloPay happy path, validation, ownership 404, product safety gate 409, missing provider config 503, real sessionAuth missing-cookie 401 |
| **MODIFIED** | `backend/server.js` | Added checkout router mount; extended existing Stripe/ZaloPay webhook handlers with new-flow branch while preserving signature/HMAC verification and legacy fallback |

Files intentionally unchanged: `backend/middleware/auth.js`, S6 route files (`freeAnswer.js`, `paidAnswer.js`, `promoCheckout.js` and tests), `backend/services/promoService.js`, `grantService.js`, `entitlementService.js`, `frontend/**`, product seed pricing.

### S7 API / behavior summary

`POST /api/checkout/stripe/session`
- Requires `__session` cookie via `makeSessionAuthMiddleware`.
- Body `{ profileId }`.
- Creates `purchases/{purchaseId}` with `gateway:'stripe'`, `status:'pending'` before creating Stripe session.
- Stripe metadata is exactly `{ purchaseId, flowVersion:'entitlements_v1' }`.
- Returns `200 { url, purchaseId }`.
- `PRODUCT_NOT_PURCHASABLE` maps to `409` until Step 9 enables real pricing.

`POST /api/checkout/zalopay/order`
- Requires `__session` cookie.
- Body `{ profileId }`.
- Creates `purchases/{purchaseId}` with `gateway:'zalopay'`, `status:'pending'` before creating ZaloPay order.
- ZaloPay `embed_data` is exactly `{ purchaseId, flowVersion:'entitlements_v1' }`.
- Returns `200 { orderUrl, purchaseId }`.
- Missing `ZALOPAY_APP_ID`/`ZALOPAY_KEY1` maps to `503 ZALOPAY_NOT_CONFIGURED`.

Webhook behavior:
- Existing Stripe `constructEvent` and ZaloPay HMAC `mac` verification still run first.
- New-flow events (`flowVersion:'entitlements_v1'`) call `completePurchase`.
- Legacy/pre-pivot events fall through to the old `executeMysticOrchestrator` path unchanged.
- Errors from new-flow completion are not swallowed; provider receives non-success response so retry can happen.

### S7 security invariants

1. Provider metadata/embed_data carries only `{ purchaseId, flowVersion }`.
2. Webhook never trusts provider payload for `uid`, `profileId`, amount, or grants; it reads `purchases/{purchaseId}`.
3. `completePurchase` never creates a purchase; unknown purchase is `PURCHASE_NOT_FOUND`.
4. Idempotency is checked inside the same transaction that writes entitlements.
5. Already-paid purchases with a different provider event ID write an event record and skip `writeGrants`.
6. Checkout routes use session-cookie auth only; no Bearer fallback.

### Verification commands run

```powershell
& 'C:\Users\Happiness\AppData\Local\ms-playwright-go\1.57.0\node.exe' --test backend/services/purchaseService.test.js backend/services/webhookHandlers.test.js backend/routes/checkout.test.js
# → 35 tests, 35 pass, 0 fail

& 'C:\Users\Happiness\AppData\Local\ms-playwright-go\1.57.0\node.exe' --test backend/middleware/auth.test.js backend/middleware/ownership.test.js backend/services/freeAnswerService.test.js backend/routes/freeAnswer.test.js scripts/seed-products.test.js scripts/seed-questions.test.js backend/services/entitlementService.test.js backend/services/paidAnswerService.test.js backend/routes/paidAnswer.test.js backend/services/grantService.test.js backend/services/promoService.test.js backend/routes/promoCheckout.test.js scripts/seed-promos.test.js backend/services/authIdentityService.test.js backend/services/sessionService.test.js backend/middleware/sessionAuth.test.js backend/routes/authSession.test.js backend/services/purchaseService.test.js backend/services/webhookHandlers.test.js backend/routes/checkout.test.js
# → 396 tests, 396 pass, 0 fail
```

### Next

Step 8: frontend integration. Must plan first. It needs to:
- Establish `POST /api/auth/session` after Firebase login and send cookies with `credentials:'include'`.
- Stop sending Bearer tokens to S6/S7 protected routes.
- Add locked-question purchase UI using `/api/checkout/stripe/session` and `/api/checkout/zalopay/order`.
- Handle the fact production product pricing is still disabled until Step 9.

---

## 23. S7.5 — Bản ghi hoàn chỉnh (Bank QR / SePay Complete Record)

### Trạng thái xác minh

- **Completed locally:** 2026-07-03. Code written from `PLAN-S7.5.md`.
- **Verification:** targeted S7.5 run passed 26/26 across `webhookHandlers.test.js` + `bankQrCheckout.test.js`; full regression passed 411/411. 0 fail.
- **Nothing deployed.** Production still runs pre-S7/S7.5 code.
- **SePay live details still unverified.** Payload field names and QR image endpoint were implemented from plan assumptions/public docs fixtures, not a live SePay dashboard.
- **Historical at S7.5 completion:** Step 8 had not started. Superseded by §24: frontend now displays Bank QR and uses manual check-unlock locally.

### S7.5 files added / modified

| Action | File | Notes |
|---|---|---|
| **NEW** | `backend/routes/bankQrCheckout.js` | Session-cookie protected `POST /checkout/bank-qr/order`; creates pending `gateway:'bank_qr'` purchase; writes `bankRefCode`; writes `purchases_by_bank_ref/{code}`; returns QR URL and bank details |
| **NEW** | `backend/routes/bankQrCheckout.test.js` | 7 tests: reference derivation, happy path, validation, missing bank config, ownership 404, product safety gate 409, real sessionAuth missing-cookie 401 |
| **MODIFIED** | `backend/services/webhookHandlers.js` | Added `handleSePayCallback` and `extractCodeFromContent`; matches bank transfer code, checks amount, marks underpaid, or calls `completePurchase` |
| **MODIFIED** | `backend/services/webhookHandlers.test.js` | Added 8 SePay tests: code extraction, no/unknown code, canonical purchase lookup, content fallback, underpaid, invalid amount, overpaid |
| **MODIFIED** | `backend/server.js` | Added `POST /api/webhooks/sepay` with `Authorization: Apikey ${SEPAY_API_KEY}` fail-closed auth; mounted bank QR checkout router |
| **MODIFIED** | `.env.example` | Added `SEPAY_API_KEY`, `SEPAY_ACCOUNT_NUMBER`, `SEPAY_BANK_CODE`, `SEPAY_ACCOUNT_NAME` |
| **MODIFIED** | `AGENT_BRIEF.md` | Updated current status to S7.5 done and full regression 410/410 |

### S7.5 API / behavior summary

`POST /api/checkout/bank-qr/order`
- Requires `__session` cookie via `makeSessionAuthMiddleware`.
- Body `{ profileId }`.
- Requires `SEPAY_ACCOUNT_NUMBER` and `SEPAY_BANK_CODE`, otherwise `503 BANK_QR_NOT_CONFIGURED`.
- Checks ownership using the existing hide-existence pattern (`404 NOT_FOUND`).
- Creates `purchases/{purchaseId}` with `gateway:'bank_qr'`, `status:'pending'`, `currency:'vnd'`.
- Derives `bankRefCode = 'DH' + purchaseId.replace(/-/g, '').slice(0, 12).toUpperCase()`.
- Writes `purchases_by_bank_ref/{bankRefCode}` as `{ purchaseId }`.
- Returns `200 { qrImageUrl, bankRefCode, purchaseId, bank }`.

`POST /api/webhooks/sepay`
- Requires exact header `Authorization: Apikey ${SEPAY_API_KEY}`.
- Missing `SEPAY_API_KEY` fails closed with `401`.
- Authenticated unmatched webhooks return `{ success:true }` and do not touch purchases.
- Matching transfer with `transferAmount < priceSnapshot.amountMinor` writes `underpaidAt`/`underpaidAmount`, does not grant entitlement.
- Matching transfer with enough amount calls `purchaseService.completePurchase`, preserving existing idempotency and grant writing.

### S7.5 security invariants

1. Bank transfer content is untrusted free text; match only the extracted `DH...` reference code.
2. Lookup is doc-ID based through `purchases_by_bank_ref/{bankRefCode}`, not a Firestore query.
3. Webhook never trusts payload for `uid`, `profileId`, product, amount expected, or grants; it loads the canonical purchase.
4. Amount is checked before calling `completePurchase`.
5. Underpaid transfer is acknowledged but does not grant entitlement.
6. `SEPAY_API_KEY` fails closed.
7. Existing `completePurchase`/`grantService.writeGrants` remain the only entitlement-writing path.

### Verification commands run

```powershell
& 'C:\Users\Happiness\AppData\Local\ms-playwright-go\1.57.0\node.exe' --test backend/services/webhookHandlers.test.js backend/routes/bankQrCheckout.test.js
# → 26 tests, 26 pass, 0 fail

& 'C:\Users\Happiness\AppData\Local\ms-playwright-go\1.57.0\node.exe' --test backend/middleware/auth.test.js backend/middleware/ownership.test.js backend/services/freeAnswerService.test.js backend/routes/freeAnswer.test.js scripts/seed-products.test.js scripts/seed-questions.test.js backend/services/entitlementService.test.js backend/services/paidAnswerService.test.js backend/routes/paidAnswer.test.js backend/services/grantService.test.js backend/services/promoService.test.js backend/routes/promoCheckout.test.js scripts/seed-promos.test.js backend/services/authIdentityService.test.js backend/services/sessionService.test.js backend/middleware/sessionAuth.test.js backend/routes/authSession.test.js backend/services/purchaseService.test.js backend/services/webhookHandlers.test.js backend/routes/checkout.test.js backend/routes/bankQrCheckout.test.js
# → 411 tests, 411 pass, 0 fail
```

### Next

Step 9: enable production product/pricing only after provider setup and live verification:
- Configure real Firebase Auth provider flow so the client can obtain Firebase ID tokens without the temporary manual token bridge.
- Verify Stripe/ZaloPay provider settings and callback URLs.
- Verify SePay dashboard payload fields, QR endpoint/params, webhook URL, and API-key auth format.
- Enable real product pricing only after the above is confirmed.

---

## 24. S8 — Bản ghi hoàn chỉnh (Frontend Session + Checkout Complete Record)

**Completed locally:** 2026-07-03. **No production deploy.**

### What changed

- Added `PLAN-S8-FRONTEND-SESSION-CHECKOUT.md` as the approved frontend plan.
- Updated `frontend/public/index.html` to use the current session-cookie protected backend flow.
- Added 8 preset questions in the frontend, matching the pivoted product model.
- Added a temporary manual session bridge: user enters Firebase UID + Firebase ID token, frontend calls `POST /api/auth/session`, and all protected calls use `credentials:'include'`.
- Added logout through `DELETE /api/auth/session`.
- Replaced the old one-reading generation path with the current question routes:
  - `POST /api/profiles/:profileId/free-answer`
  - `POST /api/profiles/:profileId/question-answer`
- Added locked-question handling: paid-question entitlement errors show purchase/promo options instead of crashing.
- Added checkout calls:
  - `POST /api/checkout/promo`
  - `POST /api/checkout/stripe/session`
  - `POST /api/checkout/zalopay/order`
  - `POST /api/checkout/bank-qr/order`
- Added Bank QR display for `qrImageUrl`, `bankRefCode`, and bank account details.
- Removed frontend references to the old protected payment/reading paths (`/api/reading/generate`, `/api/payment/*`, `/api/users/:uid/latest-reading`) and stopped sending `Authorization: Bearer` to the migrated protected flows.

### Important limits still present

- No Firebase Auth provider is configured yet. The frontend has a manual Firebase ID token bridge only; real end-to-end user login still needs provider setup.
- There is no entitlement/status polling endpoint. After provider return, Step 8 asks the user to retry/check the selected paid question; do not invent a frontend route.
- Product pricing remains disabled until Step 9, so checkout may legitimately return `PRODUCT_NOT_PURCHASABLE`.
- SePay live dashboard details remain unverified; Bank QR UI is wired to the backend response shape but is not production-verified.
- No production deploy was performed.

### Files added / modified in S8

| Action | File | Notes |
|---|---|---|
| **NEW** | `PLAN-S8-FRONTEND-SESSION-CHECKOUT.md` | Approved Step 8 frontend implementation plan |
| **MODIFIED** | `frontend/public/index.html` | Session-cookie auth bridge, preset questions, correct free/paid question routes, promo/Stripe/ZaloPay/Bank QR checkout UI |
| **MODIFIED** | `SESSION_HANDOFF.md` | S8 completion record |
| **MODIFIED** | `AGENT_BRIEF.md` | Current status updated after S8 |

### Verification performed

```powershell
@'
const fs = require('fs');
const parser = require('./frontend/website/node_modules/@babel/parser');
const html = fs.readFileSync('frontend/public/index.html', 'utf8');
const scripts = [...html.matchAll(/<script(?:\s+type="text\/babel")?[^>]*>([\s\S]*?)<\/script>/g)];
let parsed = 0;
for (let i = 0; i < scripts.length; i++) {
  const code = scripts[i][1].trim();
  if (!code) continue;
  parser.parse(code, { sourceType: 'script', plugins: ['jsx'] });
  parsed++;
}
console.log(`parsed ${parsed} inline scripts`);
'@ | & 'C:\Users\Happiness\AppData\Local\ms-playwright-go\1.57.0\node.exe' -
# -> parsed 6 inline scripts

Select-String -Path frontend\public\index.html -Pattern 'latest-reading|api/reading|api/payment|Authorization|Bearer|/api/free-answer|/api/paid-answer'
# -> no legacy/counterexample protected-route matches except the intended checkout-return comment was cleaned

Select-String -Path frontend\public\index.html -Pattern 'credentials:"include"|credentials: "include"|apiJson\(|auth/session|/api/profiles/|checkout/stripe/session|checkout/zalopay/order|checkout/bank-qr/order|checkout/promo'
# -> confirms session auth, correct question routes, checkout routes, and credentials include

& 'C:\Users\Happiness\AppData\Local\ms-playwright-go\1.57.0\node.exe' --test backend/middleware/auth.test.js backend/middleware/ownership.test.js backend/services/freeAnswerService.test.js backend/routes/freeAnswer.test.js scripts/seed-products.test.js scripts/seed-questions.test.js backend/services/entitlementService.test.js backend/services/paidAnswerService.test.js backend/routes/paidAnswer.test.js backend/services/grantService.test.js backend/services/promoService.test.js backend/routes/promoCheckout.test.js scripts/seed-promos.test.js backend/services/authIdentityService.test.js backend/services/sessionService.test.js backend/middleware/sessionAuth.test.js backend/routes/authSession.test.js backend/services/purchaseService.test.js backend/services/webhookHandlers.test.js backend/routes/checkout.test.js backend/routes/bankQrCheckout.test.js
# -> 411 tests, 411 pass, 0 fail
```

### Next

Step 9 / production readiness:
- Configure a real Firebase Auth provider flow so the frontend can obtain Firebase ID tokens.
- Verify Stripe/ZaloPay live settings and callback URLs.
- Verify SePay live dashboard payload, QR endpoint/params, webhook URL, and API-key auth.
- Enable product/pricing only after provider verification.
- Do not deploy production before those checks.

---

## 25. S9 — Plan created (Production Readiness + Live Pricing Gate)

**Created locally:** 2026-07-04. **Plan only. No code, no pricing enablement, no production deploy.**

Added `PLAN-S9-PRODUCTION-READINESS-PRICING.md` as the next-step plan after S8.

The plan keeps pricing disabled until all production-readiness checks are complete:

- Real Firebase Auth provider flow replaces the temporary manual Firebase UID + ID token bridge in production UI.
- Stripe live checkout and webhook signature verification are verified.
- ZaloPay live order creation, live endpoint/mode separation, and callback MAC verification are verified.
- SePay live QR endpoint/params, dashboard payload, webhook URL, and `Authorization: Apikey ...` auth format are verified.
- Product/pricing for `products/tuvi.questions.full` is enabled only after provider verification.
- No production deploy has been performed.

**Current official next step (superseded by §26):** review/approve PLAN-S9, then implement S9 in the order documented there. Do not enable pricing before the Firebase/provider/SePay checks pass.

---

## 26. Independent Step 8 re-verification, PLAN-S9 review, and profile-endpoint auth fix (2026-07-05)

**Context:** Before touching PLAN-S9, Step 8 was independently re-verified per `AGENT_BRIEF.md` §3.1 — `frontend/public/index.html` was read end-to-end and every protected call was diffed against the real route files (`freeAnswer.js`, `paidAnswer.js`, `promoCheckout.js`, `checkout.js`, `bankQrCheckout.js`, `authSession.js`), not just against the plan text.

**Step 8 re-verification result:** All protected route paths and request-body shapes match exactly (`/api/auth/session`, `/api/profiles/current/free-answer`, `/api/profiles/current/question-answer`, `/api/checkout/promo`, `/api/checkout/stripe/session`, `/api/checkout/zalopay/order`, `/api/checkout/bank-qr/order`). No leftover `Authorization: Bearer` usage anywhere. Still no browser/runtime test has been done — this was a static code cross-check only.

**Gap found and fixed:** `POST /api/users/:userId/profile` (`backend/server.js`) had **no auth at all** — no session-cookie check, no ownership check. It took `userId` directly from the URL and merged `req.body` into `users/{userId}/profiles/current`. This is leftover pre-pivot code that predates the session-cookie migration (S6) and was never touched by S6/S7/S8, so no prior review caught it. The Step 8 frontend still calls this route (with `credentials:'include'`) to save `ziweiData`/profile fields, so it was in-scope for this verification.

Fix applied (per explicit user decision — standalone fix, not folded into the S9 plan):
- Added `const { makeSessionAuthMiddleware } = require('./middleware/sessionAuth');` import in `backend/server.js`.
- Added `const sessionAuth = makeSessionAuthMiddleware(db);` after Firebase init.
- Route is now `app.post('/api/users/:userId/profile', sessionAuth, async (req, res) => { ... })` with `if (req.auth.uid !== userId) return res.status(403).json({ error: 'FORBIDDEN' });` before any Firestore write.
- No test file previously referenced this route (grep for `users/:userId/profile` / `/api/users/` across `*.test.js` returned nothing), so no existing tests needed updating.
- Full regression re-run after the fix: **411/411 pass, 0 fail** (same command as §23/§24).

**Why this matters:** before the fix, anyone who knew or obtained another user's Firebase UID could overwrite that user's profile document (birthday, ziweiData, hand/face feature flags) with no credential at all. It did not expose paid answers or entitlements directly (those remain gated by session auth + `checkEntitlement`), but it was an unauthenticated write into another account's data.

**PLAN-S9 review:** `PLAN-S9-PRODUCTION-READINESS-PRICING.md` was read in full and every concrete factual claim was cross-checked directly against real code (not trusted from the plan's prose) — Stripe `constructEvent` + `flowVersion` gate, ZaloPay MAC key split (`ZALOPAY_KEY1` for order-create MAC vs `ZALOPAY_MAC_KEY` for callback MAC), SePay QR URL shape, `bankRefCode` derivation, `payload.transferAmount`/`payload.code`/`DH[0-9A-F]{12}` extraction, all 10 listed env var names against `.env.example`, `purchaseService.createPendingPurchase`'s `PRODUCT_NOT_PURCHASABLE` gate, and `seed-products.js`'s production-write refusal mechanism. **Every claim checked out** — unlike an earlier Step 8 plan draft that had a wrong route path (see §3 "Lesson learned" in `AGENT_BRIEF.md`). The only gap was that the plan didn't mention the `/api/users/:userId/profile` issue above; since that's now fixed independently, the plan doesn't need a correction for it. **PLAN-S9 is still plan-only — not approved, not implemented.**

**Note on this file (SESSION_HANDOFF.md) itself:** at the start of reconstructing this entry, the on-disk copy of this file was found to be missing §23 (S7.5 record), §24 (S8 record), and §25 (S9 plan record), and had a stray plain-text line (`sorry but 7.5 need to read before coding`) pasted into the middle of a markdown table in §21 — both consistent with an older editor buffer of this file being saved over a newer version around 2026-07-04 07:18. Those three sections and the header/roadmap-table status lines were reconstructed from content Claude had already read earlier in this same working session (not re-derived or guessed), the stray line was removed, and this §26 was appended. If anyone has a more authoritative later copy of this file (e.g. from editor undo-history or cloud-sync version history), it should take precedence over this reconstruction.

### Next

Step 9: proceed with implementation per `PLAN-S9-PRODUCTION-READINESS-PRICING.md` §10 suggested order, once the user approves starting it. No production deploy until Step 9 finishes.

---

## 20. Xác minh trạng thái — 2026-07-02 (historical pre-S6 check)

> **Historical note:** Mục này ghi lại lần xác minh trước khi S6 được implement trong cùng ngày 2026-07-02. Nó được giữ lại làm audit trail, nhưng đã được **superseded by §21**. Trạng thái chính thức hiện tại: S6 DONE, 361/361 pass, chưa deploy, việc tiếp theo là lập PLAN-S7 trước khi code Stripe/ZaloPay thật.

**Mục đích:** Phiên làm việc hôm nay bắt đầu bằng việc đọc lại toàn bộ 16 file `.md` ở root (README, CLAUDE.md, DESIGN-STEP-6.5 + 3 REV, PLAN-S1 đến PLAN-S6 + các REV) để xác nhận lại project đang ở đâu trước khi tiếp tục. Mục này ghi lại kết quả xác minh — **không có thay đổi code nào được thực hiện trong mục này**, chỉ đọc và đối chiếu.

### Đối chiếu file mtime (filesystem) với tài liệu

Đã liệt kê toàn bộ file `.js` trong `backend/` và toàn bộ file trong repo theo `LastWriteTime`, sắp giảm dần. Kết quả:

- File có mtime mới nhất trong toàn repo là `SESSION_HANDOFF.md` và `PLAN-S6.md`, cả hai đều **2026-06-24**.
- File code (`.js`) mới nhất là `backend/routes/authSession.test.js`, `backend/routes/authSession.js`, `backend/middleware/sessionAuth.js` — cũng đều **2026-06-24 (S5)**.
- **Không có file nào có mtime sau 2026-06-24.** → Xác nhận: chưa ai bắt đầu code PLAN-S6 (không có thay đổi ở `freeAnswer.js`, `paidAnswer.js`, `promoCheckout.js`, hay file test tương ứng kể từ 6/24).

**Kết luận historical:** Tại thời điểm xác minh pre-S6 này, nội dung §1–§19 phía trên vẫn đúng. Sau đó S6 đã được implement và xác minh trong cùng ngày; xem §21 để lấy trạng thái hiện tại.

### Giới hạn của lần xác minh này

- **Không re-run được test suite** trong phiên này — môi trường shell hiện tại (PowerShell trong VSCode extension) không có `node`/`npm` trên PATH (`Get-Command node`/`npm` đều fail, các đường dẫn cài đặt thông thường như `C:\Program Files\nodejs\` cũng không tồn tại). Con số "361/361 pass" ở §2/§12 vẫn là con số **được báo cáo lần cuối ngày 2026-06-24**, chưa được re-verify độc lận trong phiên hôm nay.
- Không kiểm tra Firestore/Firebase Console (trạng thái provider, domain ủy quyền) — vẫn dựa theo ghi nhận cũ trong §17/§19 ("No Firebase providers configured").
- Không đọc lại toàn bộ `backend/server.js` dòng-theo-dòng trong phiên này để re-diff so với mô tả kiến trúc ở §17 — chỉ xác nhận file không bị chỉnh sửa (mtime không đổi) nên mô tả cũ vẫn phải còn đúng.

### Đối chiếu với CLAUDE.md / README.md (đã biết là lệch)

Đã đọc lại và xác nhận: CLAUDE.md/README.md vẫn ở nguyên trạng thái mô tả sản phẩm **trước pivot** (một bài luận giải dài, `executeMysticOrchestrator`, payment bypass) — không phản ánh kiến trúc entitlement/preset-question/session-cookie hiện tại. Chưa có hành động nào được thực hiện để cập nhật 2 file này trong phiên hôm nay; vẫn nằm trong danh sách việc cần làm (xem mục cuối §"Danh sách việc cần làm tiếp theo" đã trao đổi với user ở phiên trước).

### Trạng thái chính thức tại 2026-07-02

Đây là trạng thái **trước khi S6 được implement**. Trạng thái này đã được supersede bởi §21: **Steps 1–6 + S1–S6 DONE · 361/361 pass · chưa deploy · next = write PLAN-S7 before coding Stripe/ZaloPay.**

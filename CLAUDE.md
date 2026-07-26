# CLAUDE.md — Tuvi / tuviai.net

## Tổng quan

Nền tảng luận giải vận mệnh gồm **4 sản phẩm** phục vụ từ trang landing chung (`/`):

| Sản phẩm | Route | Mô hình |
|---|---|---|
| **Tử Vi Đẩu Số** (chọn câu hỏi) | `/app/` | 8 câu hỏi preset — 1 câu **miễn phí** (yêu cầu xác thực Google/email, chống farm — xem §41), 7 câu **khóa** |
| **Kinh Dịch** (gieo quẻ) | `/iching/` | Gieo 6 hào bằng đồng xu → luận giải AI — **1 lần miễn phí/ngày/user**, mãi mãi miễn phí (hook chính, không tính vào gói trả phí) |
| **Phong Thủy Nhà** | `/phongthuynha/` | Phân tích nhà theo hướng — **CÓ sessionAuth + quota tháng** (`phongthuy` subscriptionKey), KHÔNG còn free/unauth như ghi trước đây |
| **Phong Thủy Đất** | `/phongthuy/` | Phân tích đất theo la bàn điện thoại — **CÓ sessionAuth + quota tháng**, dùng chung 1 pool quota với Phong Thủy Nhà |

Kinh Dịch (gieo quẻ 1-chạm) là **hook chính** trên landing page — ít friction hơn Tử Vi (không cần camera/ngày sinh). Tử Vi và Phong Thủy là điểm đến mà Kinh Dịch dẫn về.

**Giá (từ 2026-07-16 — xem SESSION_HANDOFF.md §42):** KHÔNG còn one-time $4.99. Một sản phẩm subscription duy nhất `tuviai.bundle.monthly` — **$9.99/tháng** — gộp **10 câu Tử Vi + 4 lượt Phong Thủy** (Nhà+Đất chung pool). Sản phẩm cũ `tuvi.questions.full` (one-time) và `phongthuy.monthly` (subscription riêng) đã `status:'disabled'` (giữ lại, không xóa, vì mã nội bộ NOPAY9 và lịch sử mua hàng cũ vẫn tham chiếu `tuvi.questions.full`). ZaloPay/one-time-Stripe checkout (`backend/routes/checkout.js`) vẫn hardcode `tuvi.questions.full` — nghĩa là 2 route đó hiện luôn trả `409 PRODUCT_NOT_PURCHASABLE` (không phải regression — 2 route này chưa từng thực sự bật, pricing luôn disabled từ đầu dự án).

**Bản tiếng Anh (EN) — đang xây, xem SESSION_HANDOFF.md §43:** toggle VN/EN thật đã có ở top nav `/app/` (trước đây KHÔNG hề tồn tại dù có thể ai đó nhớ nhầm là đã có). Đã dịch: nav, ChartScreen, ReadingScreen, 8 tên câu hỏi. AI-generated content (phần quan trọng nhất) đã bilingual qua tham số `lang` truyền vào `callDeepSeekForQuestion`/`callDeepSeekForPreviews`. Chưa dịch: mô tả 12 cung, form nhập sinh, CheckoutScreen, 4 trang HTML riêng (landing/Phong Thủy Nhà/Đất/Kinh Dịch), email. Giới hạn đã biết: cache câu trả lời theo `qId` không phân biệt ngôn ngữ — câu đã trả lời tiếng Việt không tự dịch lại khi đổi sang EN.

**Đã pivot khỏi mô hình cũ** ("chụp chỉ tay + khuôn mặt → 1 bài luận giải dài ~4000 từ, bypass payment"). Camera chỉ tay/khuôn mặt vẫn còn trong code nhưng flow chính hiện nay là chọn câu hỏi preset, không phải nhận một bài luận giải toàn diện.

---

## Tech Stack

| Layer | Công nghệ |
|---|---|
| Backend | Node.js + Express 5 |
| Frontend | Vanilla HTML/CSS/JS + React qua Babel (không build step) + Tailwind CDN |
| Tử Vi | `iztro` v2.5.8 |
| AI Reading | DeepSeek API (`deepseek-v4-pro`, JSON mode cho Kinh Dịch) — **API đã đổi tên từ `deepseek-chat` sang `deepseek-v4-pro`** (2026-07-26) |
| Vision (chỉ tay/khuôn mặt) | OpenAI GPT Vision (`OPENAI_VISION_MODEL`, mặc định `gpt-5-mini`) qua `POST /api/vision/analyze` → vector 12 số + quality; OpenCV (`opencv-wasm` + `jimp`, local, **không cần key**) làm quality gate chặn ảnh hỏng trước khi gọi API trả tiền |
| Auth | Firebase Anonymous Auth (client) → session cookie `__session` (server, HttpOnly/Secure/SameSite=Strict) — **không dùng Bearer token cho route đã pivot** |
| DB | Firebase Admin SDK + Firestore |
| Payment | Promo code (atomic redeem) + Stripe + ZaloPay + Bank QR (SePay) — webhook-driven, idempotent |
| TTS | Web Speech API (browser, client-side) cho đọc bài luận giải; FPT AI TTS + ffmpeg tồn tại ở backend nhưng ít dùng |
| PDF export | `html2pdf.js` (client-side) |
| Storage | Firebase Cloud Storage |

---

## Cấu trúc thư mục

```
tuvi/
├── backend/
│   ├── server.js                  # Express app — mount tất cả routes, static hosting cho 5 frontend
│   ├── deepseekService.js         # Prompt builders: reading cũ, câu hỏi preset, Kinh Dịch (JSON mode)
│   ├── middleware/
│   │   ├── auth.js                # Bearer token verify (legacy, vẫn dùng ở vài route cũ)
│   │   ├── ownership.js           # uid sở hữu profileId?
│   │   └── sessionAuth.js         # __session cookie → req.auth (route hiện tại dùng cái này)
│   ├── services/
│   │   ├── authIdentityService.js # provisionIdentity, getIdentityByUid
│   │   ├── sessionService.js      # createSession/getSession/revokeSession/rotateSession
│   │   ├── freeAnswerService.js   # state machine câu hỏi miễn phí
│   │   ├── paidAnswerService.js   # state machine câu hỏi khóa (cần entitlement)
│   │   ├── entitlementService.js  # checkEntitlement(uid, capability, scopeType, scopeId)
│   │   ├── grantService.js        # writeGrants — dùng chung bởi promo + webhook Stripe/ZaloPay/SePay
│   │   ├── promoService.js        # redeemPromo — atomic, hash làm doc ID, raw code không vào DB
│   │   ├── purchaseService.js     # completePurchase — pending→paid, idempotent qua processed_webhook_events
│   │   └── webhookHandlers.js     # handleStripeEvent / handleZaloPayCallback / handleSePayCallback
│   └── routes/
│       ├── authSession.js         # POST/DELETE /api/auth/session, POST /rotate
│       ├── freeAnswer.js          # POST /api/profiles/:profileId/free-answer
│       ├── paidAnswer.js          # POST /api/profiles/:profileId/question-answer
│       ├── promoCheckout.js       # POST /api/checkout/promo
│       ├── checkout.js            # Stripe/ZaloPay checkout session tạo purchases pending
│       ├── bankQrCheckout.js      # Bank QR (SePay) checkout
│       └── iching.js              # GET /api/iching/status, POST /api/iching/interpret
├── scripts/
│   ├── products-v1.json / seed-products.js       # products/{productId} catalog
│   ├── questions-v1.json / seed-questions.js     # preset_questions/{qId} — 8 câu
│   └── promos-v1.example.json / seed-promos.js   # promo_codes/{codeHash} — promos-v1.json thật KHÔNG commit
├── frontend/
│   ├── landing/index.html         # Trang chủ chung — hero Kinh Dịch, CTA phụ Tử Vi/Phong Thủy
│   ├── public/index.html          # App Tử Vi chính (React qua Babel) — 8 câu hỏi, ReadingScreen, checkout UI
│   ├── iching/                    # Gieo quẻ — index.html + hexagramData.js + assets/coin-*.png
│   ├── phongthuy/index.html       # Phong Thủy Đất — la bàn điện thoại
│   ├── phongthuynha/index.html    # Phong Thủy Nhà — chooser (Nhà Ở / Đất Đai)
│   └── admin/dashboard.html       # Admin panel (chưa wire data thật)
├── .env / .env.example
└── package.json
```

Nav chuẩn giống nhau ở `/`, `/app/`, `/phongthuynha/`, `/phongthuy/`: `🔮 Tử Vi · 🏠 Phong Thủy Nhà · 🏔 Phong Thủy Đất · ☯ Kinh Dịch`. `/explore/` (build Vite riêng) là link phụ "Xem theo cung (thử nghiệm)" — vai trò của nó vẫn chưa quyết định.

---

## Environment Variables

Xem `.env.example` — đầy đủ và có chú thích. Các biến **bắt buộc** để server không crash lúc boot:

```env
ALLOWED_ORIGINS=http://localhost:3005      # csv origin, HTTPS bắt buộc ở production
SESSION_HASH_KEY=<32-byte hex>             # node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
AUDIT_HMAC_KEY=<32-byte hex>
DEEPSEEK_API_KEY=sk-...
```

Các biến khác (Stripe/ZaloPay/SePay keys, FIREBASE_WEB_*, FPT, Gemini) → thiếu thì feature đó tắt/mock, không crash. `ENABLE_LEGACY_TEST_ROUTES` phải là `false`/unset ở mọi môi trường deploy (mặc định `false`) — chỉ bật thủ công khi test local route cũ (`/api/reading/generate`, `/api/payment/redeem-code`).

---

## Chạy local

```powershell
cd c:\Projects\codex_project\tuvi
node backend/server.js
# Server:         http://localhost:3005
# Landing:        http://localhost:3005/
# Tử Vi app:      http://localhost:3005/app
# Kinh Dịch:      http://localhost:3005/iching
# Phong Thủy Nhà: http://localhost:3005/phongthuynha
# Phong Thủy Đất: http://localhost:3005/phongthuy
# Admin:          http://localhost:3005/admin
```

---

## Auth model (quan trọng — đã pivot từ Bearer sang session cookie)

```
Client: firebase.auth().signInAnonymously() (Firebase Web SDK, tự chạy khi load /app)
  → ID token → POST /api/auth/session → provisionIdentity → createSession
  → Set-Cookie: __session (HttpOnly, Secure, SameSite=Strict)
Mọi request tiếp theo tới route đã pivot: credentials:'include', middleware sessionAuth đọc cookie.
```

- Route dùng `sessionAuth` (cookie): `/api/users/:userId/profile`, `/api/users/:userId/latest-reading`, `freeAnswer.js`, `paidAnswer.js`, `promoCheckout.js`, `checkout.js`, `stripeSubscriptionCheckout.js`, `bankQrCheckout.js`, `iching.js`, **`phongThuyAnalyze.js` (`/api/land/analyze`, `/api/house/analyze` — CÓ sessionAuth + quota, đã sửa nhầm lẫn cũ)**.
- `freeAnswer.js` thêm `requireVerifiedIdentity` (Google/email xác thực, không chỉ session ẩn danh) — chống farm câu miễn phí bằng incognito, xem SESSION_HANDOFF.md §41.
- Route KHÔNG auth: chỉ `/api/land/geometry` (tính toán tức thời, không gọi AI, không tốn tiền), `/api/astro/ziwei`, `/api/discount/resolve` (public theo thiết kế, có rate-limit), `/api/readings` + `/api/transit` (chỉ phục vụ `/explore/`, xem ghi chú AI-cost route bên dưới). `/api/janova/face-read` đã bị XÓA (2026-07-16) — code chết từ flow chụp tay/mặt trước pivot, không có frontend nào gọi, `JANOVA_API_URL` chưa từng cấu hình ở production.
- **AI-cost routes (gọi DeepSeek/Gemini thật, tốn tiền mỗi request) — đã khóa 2026-07-16:** `/api/compatibility/analyze` (Sánh đôi, MIỄN PHÍ nhưng có `sessionAuth` + `appCheckGuard` + rate-limit theo uid/IP + validate input person1/person2 — không quota vì vẫn miễn phí, chỉ chặn abuse), `/api/readings` + `/api/transit` (chỉ `appCheckGuard` + rate-limit IP, KHÔNG sessionAuth — `/explore/` chưa có hệ thống đăng nhập và vai trò còn chưa quyết, xem "Việc còn treo"). Rate-limit ở các route mới dùng `middleware/distributedRateLimit.js` (đếm qua Firestore transaction, không dùng in-memory) vì Cloud Run service này chạy `maxScale=20` — limiter in-memory cũ (`middleware/rateLimit.js`, vẫn dùng ở vision/free-answer/discount-resolve, CHƯA migrate) chỉ giới hạn theo từng instance riêng lẻ.
- **CORS đã siết lại 2026-07-16:** `cors()` global trước đây không có option (cho phép MỌI origin gọi mọi API qua browser JS). Giờ dùng cùng `ALLOWED_ORIGINS` allowlist với `/api/auth/session`. Lưu ý: CORS chỉ chặn browser cross-origin fetch/XHR, KHÔNG chặn script/curl gọi trực tiếp — lớp chặn thật cho abuse là sessionAuth + appCheckGuard + rate-limit.
- **XSS qua AI Markdown đã vá 2026-07-16:** Trước đây `marked.parse()` (hoặc converter regex tự viết ở `phongthuy/index.html`/`FullReadingPanel.tsx`) đổ thẳng vào `innerHTML`/`dangerouslySetInnerHTML`/`document.write()` không qua sanitize — literal HTML trong AI output (`<script>`, `<img onerror>`, `href="javascript:"`) sẽ chạy thật. Đã vá ở **cả 4 nơi thật sự render AI markdown**: `frontend/public/index.html` (ReadingScreen + Sánh đôi + PDF export + print fallback — dùng chung 1 hàm `renderSafeMarkdown()`), `frontend/phongthuynha/index.html`, `frontend/phongthuy/index.html` (kể cả PDF export), `frontend/website/src/components/ziwei/FullReadingPanel.tsx` (kể cả PDF export) — tất cả giờ sanitize qua DOMPurify (`ALLOWED_TAGS` giới hạn p/heading/list/emphasis/link, `ALLOWED_URI_REGEXP` chỉ http(s)/mailto) trước khi vào DOM, fail-closed về plain text nếu DOMPurify không load được. DOMPurify vendor local tại `frontend/public/vendor/dompurify.min.js` (dùng chung qua `/app/vendor/...` cho cả 3 trang HTML tĩnh), npm package thật cho `frontend/website`. `frontend/admin/dashboard.html` đã kiểm tra — KHÔNG render AI markdown (chỉ field enum/số do server tự sinh), không cần sửa.
  - **CSP đã thêm** (global middleware, mọi response) để giảm thiệt hại nếu sanitizer bị bypass — chặn `object-src`, `base-uri`, `form-action`, `frame-ancestors`, và giới hạn origin cho `script-src`/`connect-src`/`frame-src`. **Giới hạn thật cần biết:** toàn bộ frontend dùng React qua `@babel/standalone` (không build step, JSX compile client-side) → `script-src` BẮT BUỘC giữ `'unsafe-inline' 'unsafe-eval'`, nghĩa là CSP KHÔNG chặn được inline `<script>`/`onerror=` nếu sanitizer thật sự bị bypass — lớp chặn thật vẫn là DOMPurify, CSP chỉ thêm giá trị ở việc chặn tải script từ origin ngoài allowlist. Đã verify bằng Puppeteer (điều khiển Chrome thật đã cài máy) qua console listener thật — không phải chỉ đọc log — xác nhận 0 CSP violation trên cả 6 trang tĩnh sau khi thêm header.
- Route dùng `auth.js` (Bearer, legacy): không còn route nào đang hoạt động dùng kiểu này — chỉ còn trong `/api/reading/generate`/`/api/payment/redeem-code` (gated sau `ENABLE_LEGACY_TEST_ROUTES`).
- **App Check — audit trước khi bật enforce (2026-07-16, xem SESSION_HANDOFF.md phần liên quan):** Trước khi cân nhắc `APP_CHECK_ENFORCE=true`, đã audit toàn bộ frontend gọi route có `appCheckGuard` — tìm ra **2 lỗ hổng thật** (không phải giả định): (1) `frontend/iching/index.html` (Kinh Dịch — tính năng free chính) KHÔNG hề có code kích hoạt App Check, dù `/api/iching/interpret` đã có `appCheckGuard` — nếu bật enforce trước khi vá, MỌI user Kinh Dịch thật sẽ bị 401. Đã vá: thêm `firebase-app-check-compat.js` + activation (cùng pattern try/catch cô lập như `public/index.html`) + `appCheckHeaders()` trong `apiJson()` riêng của trang này. (2) `/api/compatibility/analyze` (Sánh đôi) ở `public/index.html` gọi bằng `fetch()` thô (không qua `apiJson()`) — thiếu header App Check hoàn toàn dù backend đã gate route này hôm trước — đã sửa lại dùng `apiJson()`.
  - `/explore/` (`/api/readings`, `/api/transit`) hoàn toàn KHÔNG có App Check client (không SDK, không activation) và vai trò sản phẩm chưa quyết — dùng riêng `exploreAppCheckGuard` (luôn monitor, KHÔNG đọc `APP_CHECK_ENFORCE`) để bật enforce toàn cục không bao giờ có thể chặn `/explore/` cho tới khi trang này có App Check thật.
  - `middleware/appCheck.js` giờ log **cấu trúc JSON** (`event: app_check_missing|app_check_invalid|app_check_valid`) cho **cả 3 outcome, cả 2 chế độ** (trước đây valid không log gì cả, missing/invalid chỉ log ở monitor mode) — làm nền cho Cloud Logging log-based metrics, không cần thêm dependency.
  - **CHƯA bật `APP_CHECK_ENFORCE=true`** — bước còn lại đúng theo quy trình (xác nhận qua log-based metrics thật trong một khoảng thời gian sau khi deploy các vá lỗi trên) là việc chỉ có thể làm SAU khi deploy và có traffic thật, không thể giả lập trong 1 phiên làm việc.
- `?dev=1` ở `/app`: hiện form dán thủ công Firebase UID + ID token (bình thường ẩn, chỉ để test không cần Firebase provider thật).
- **H4 — Distributed rate limiting + chống cost abuse TTS (2026-07-16):**
  - Migrate NỐT 3 limiter in-memory còn lại (`/api/vision/analyze`, `/api/profiles/:profileId/free-answer`, `/api/discount/resolve`) sang `middleware/distributedRateLimit.js` — không còn route nào dùng in-memory rate limit nữa. Đã xóa `makeRateLimiter` khỏi `middleware/rateLimit.js` (không còn caller nào) — file giờ chỉ còn export `clientIp()`.
  - **`/api/reading/tts` (TTS) — hardening toàn diện, route mới hoàn toàn chưa có bảo vệ gì trước đây (không appCheckGuard, không rate limit, không cache, không giới hạn/ngày):**
    - `services/ttsCacheService.js` (mới): cache audio theo content-hash của TEXT câu trả lời (đóng vai trò "answerVersion" — text đổi thì hash đổi, tự động cache-miss, không bao giờ trả audio cũ sai văn bản), lưu blob thật ở Cloud Storage (`tts-cache/{uid}/{profileId}/{answerKey}/{hash}.mp3`), index/lock ở Firestore (`users/{uid}/profiles/{profileId}/ttsCache/{answerKey}`). Single-flight qua Firestore transaction (claim `status:'generating'` trước khi gọi OpenAI) — request đồng thời cho CÙNG câu trả lời sẽ poll (tối đa 8s) thay vì gọi OpenAI lần 2; lock quá 90s (instance crash) tự động được chiếm lại.
    - Giới hạn/ngày: per-user (`TTS_DAILY_USER_LIMIT`, mặc định 20/ngày) VÀ global toàn hệ thống theo tổng số ký tự (`TTS_DAILY_GLOBAL_CHAR_LIMIT`, mặc định 2.000.000 ký tự/ngày — **con số này là placeholder, owner nên chỉnh theo billing OpenAI thật**, không phải số đã verify). Cache hit KHÔNG tính vào giới hạn.
    - Giới hạn độ dài text/chunk: đã có sẵn từ trước trong `ttsService.js` (`MAX_TOTAL_CHARS=24000`, `MAX_CHARS_PER_CHUNK=5000`) — không cần sửa.
    - Route giờ có `appCheckGuard` + rate limit uid/IP riêng (20/giờ theo uid, 60/giờ theo IP).
    - **Verify thật, không chỉ unit test:** chạy trực tiếp với Cloud Storage + Firestore + OpenAI TTS thật (bucket production) — gọi lần 1 (cache miss, ~4.2s, 1 lần gọi OpenAI thật) rồi gọi lần 2 (cache hit, ~338ms, KHÔNG gọi OpenAI) — xác nhận đúng hành vi.
    - **Bắt được lỗi thật khi verify:** `.env.example`'s `FIREBASE_STORAGE_BUCKET` ghi sai domain (`.appspot.com`, bucket không tồn tại) — bucket thật là `.firebasestorage.app` (Firebase đổi convention bucket mặc định từ 2024). `.env` local đã đúng từ trước; chỉ `.env.example` (file mẫu) bị sai — đã sửa.
  - Quyết định đã hỏi & xác nhận: KHÔNG bắt buộc verified identity (Google/email) cho vision/analyze và TTS dù về lý thuyết có thể bị "reset" qua incognito/xoá storage (giống free-answer) — chấp nhận đánh đổi để giữ friction thấp ở đầu funnel, dựa vào lớp IP + uid + giới hạn/ngày thay thế.
- **Legacy payment routes — cô lập/khóa 2026-07-16:** Audit phát hiện `/api/payment/stripe/checkout`, `/api/payment/zalopay/order`, `/api/payment/check-code` KHÔNG hề gated (không như `/api/reading/generate`/`/api/payment/redeem-code` đã gated từ trước) — không sessionAuth, nhận `userId` thẳng từ browser body, dùng `req.headers.origin` cho redirect URL. **Phát hiện nghiêm trọng hơn dự kiến:** `frontend/website` (`/explore/`)'s `PaywallModal.tsx` VẪN đang gọi 3 route này với `userId: "web_"+Date.now()` — một chuỗi giả không gắn với tài khoản thật nào — nghĩa là ai thanh toán thật qua `/explore/` sẽ bị `executeMysticOrchestrator` fail âm thầm (`Profile not found`, vì `users/web_.../profiles/current` không tồn tại) và KHÔNG nhận được gì dù đã trả tiền thật.
  - Đã gated cả 3 route sau `requireLegacyTestRoutes` (404 ở production, giống 2 route legacy còn lại) — xác nhận qua smoke test thật (curl local, không set `ENABLE_LEGACY_TEST_ROUTES`) → cả 5 route legacy đều 404.
  - Đã xóa nhánh fallback gọi `executeMysticOrchestrator` khỏi CẢ webhook Stripe (`checkout.session.completed`) lẫn ZaloPay — webhook giờ chỉ hoàn tất purchase đã tồn tại `pending` (qua `handleStripeEvent`/`handleZaloPayCallback`), `handled:false` chỉ log cảnh báo, không cấp quyền qua đường tắt nữa. `executeMysticOrchestrator` giờ chỉ còn reachable qua `/api/payment/redeem-code` (đã gated).
  - Đã tắt nút thanh toán/mã ưu đãi trong `PaywallModal.tsx` (theo quyết định của owner: tắt trước, để dành sửa thật sau khi vai trò `/explore/` được quyết) — modal giờ chỉ hiện thông báo "đang tạm khóa", không gọi API nào nữa.
  - **Phát hiện thêm ở CHÍNH checkout MỚI (không chỉ legacy):** `routes/checkout.js` và `routes/stripeSubscriptionCheckout.js` cũng đang dùng `req.headers.origin` để build success/cancel URL — spoofable ngoài trình duyệt thật (curl/script tự set Origin tuỳ ý). Đã sửa cả 2 dùng `APP_BASE_URL` (env mới, mặc định `https://tuviai.net`, giống fallback cũ) thay vì tin header request. Có test regression xác nhận (`checkout.test.js`, `stripeSubscriptionCheckout.test.js`) — gửi `Origin: https://attacker.example` giả, xác nhận URL trả về vẫn là domain cố định.
  - Checklist "chỉ giữ checkout mới có Session/Verified identity/Ownership/Product catalog/Purchase record trước khi chuyển provider" — đã xác nhận `stripeSubscriptionCheckout.js`/`checkout.js` đều đạt (sessionAuth + requireVerifiedIdentity + checkOwnership + product doc lookup + `createPendingPurchase` trước khi gọi Stripe), KHÔNG phải giả định.
- **Bug thật đã sửa 2026-07-16 (owner báo cáo trực tiếp):**
  - **Promo/bypass code (NOPAY9) không gửi receipt email:** `promoService.redeemPromo` chưa từng có `payerEmail`/gửi email — chỉ Stripe/ZaloPay/SePay (qua webhook) mới gửi. Đã tách `sendReceiptIfEligible` ra `backend/services/receiptEmailService.js` (dùng chung bởi `webhookHandlers.js` VÀ `promoService.js` giờ). `promoCheckout.js` giờ tra `firebaseAuth.getUser(uid)` best-effort (KHÔNG phải gate như `requireVerifiedIdentity` — session ẩn danh vẫn redeem được, chỉ đơn giản không có gì để gửi receipt tới) để lấy email đã verify nếu có, lưu vào `purchase.payerEmail`, gửi receipt ngay sau khi redeem thành công (không gửi lại khi idempotent replay).
  - **PDF export Tử Vi luôn ra trang trắng — root cause đã xác nhận bằng test trực tiếp, không đoán:** `handlePDF()` đặt div chứa nội dung PDF bằng `position:absolute;left:-9999px` để ẩn khỏi màn hình trước khi gọi html2canvas (bên trong html2pdf) — **html2canvas trong bundle version này đo chiều cao ra 0px với BẤT KỲ `position:absolute`/`fixed` nào** (đã test cả tọa độ dương lẫn âm), và `opacity:0` thì đo đúng kích thước nhưng render ra pixel trắng hoàn toàn — cả hai cách đều cho ra PDF trắng. Đã verify bằng Puppeteer đọc trực tiếp pixel data của canvas (không chỉ dựa vào kích thước file). Fix: bọc div nội dung (giữ `position:static` mặc định) trong 1 div cha `height:0;overflow:hidden` — html2canvas đo và render đúng, còn div vẫn vô hình với người dùng thật. Đã sửa cả `frontend/public/index.html` (Tử Vi) VÀ `frontend/website/src/components/ziwei/FullReadingPanel.tsx` (`/explore/`, cùng bug pattern y hệt) — `frontend/phongthuy/index.html`'s PDF export dùng cách khác (`.from(htmlString)`, không tạo DOM wrapper riêng) nên không dính bug này, đã kiểm tra không cần sửa.

---

## API Endpoints (route chính đang dùng)

### Auth
```
POST   /api/auth/session          Firebase ID token → session cookie
DELETE /api/auth/session          Logout — revoke session
POST   /api/auth/session/rotate   Rotate session
GET    /api/config/firebase       Public Firebase Web App config (cho client SDK)
```

### Tử Vi — 8 câu hỏi preset
```
POST /api/users/:userId/profile                        Lưu profile (birthday, gender, ziweiData...)
GET  /api/astro/ziwei?birthday=&birthHour=0-23&gender=  Lập lá số iztro
POST /api/profiles/:profileId/free-answer  {qId, lang?} Câu hỏi MIỄN PHÍ — yêu cầu verified Google/email (requireVerifiedIdentity),
                                                         mỗi ACCOUNT đúng 1 lần (không phải mỗi profile — chống farm nhiều profile/incognito, xem §41),
                                                         qId khóa sau lần claim đầu. lang:'en' → AI trả lời tiếng Anh (câu MỚI only, xem §43)
POST /api/profiles/:profileId/question-answer {qId, lang?}  Câu hỏi KHÓA — cần MỘT trong hai: entitlement tuvi.questions.full
                                                         (grant vĩnh viễn, scoped profileId — one-time cũ/NOPAY9) HOẶC subscription
                                                         'tuvi_answers' còn quota (bundle $9.99/tháng, 10 câu/tháng, xem §42)
```

### Payment / Entitlement
```
POST /api/checkout/promo               {code, profileId} → redeem atomic, idempotent (mã nội bộ NOPAY9 trỏ tuvi.questions.full)
POST /api/checkout/stripe/subscription {productId, promoCode?}  → gói tuviai.bundle.monthly $9.99/tháng (Stripe Subscriptions thật)
POST /api/checkout/bank-qr/order       {profileId, productId}   → Bank QR (SePay), dùng được cho bundle
POST /api/checkout/stripe/session, /api/checkout/zalopay/order  → one-time cũ, hardcode tuvi.questions.full (đã disabled → luôn 409, chưa từng thật sự bật)
POST /api/webhooks/stripe | /zalopay | /sepay   → purchases pending→paid → grantService.writeGrants HOẶC subscriptionService.renewPeriod/renewBundlePeriod
POST /api/internal/send-renewal-reminders  {daysAhead?}  → header X-Internal-Secret so khớp CRON_SECRET; gửi email nhắc gia hạn + mã RENEW20OFF (Cloud Scheduler gọi, không phải route cho user)
```

### Kinh Dịch
```
GET  /api/iching/status                 {canRead: boolean} — theo ngày hiện tại (giờ VN)
POST /api/iching/interpret {binary,...} → 1 lần/ngày/user, backend tự tra hexagram từ hexagramData.js
                                         (không tin "meaning" client gửi lên — tránh prompt injection)
```

### Phong Thủy (CÓ sessionAuth + quota — không còn free/unauth)
```
POST /api/land/geometry     Đất — tính hình học tức thời, KHÔNG auth, KHÔNG tốn tiền (không gọi AI)
POST /api/land/analyze      Đất — luận giải AI, sessionAuth + quota 'phongthuy' (4 lượt/tháng, chung pool với Nhà)
POST /api/house/analyze     Nhà — luận giải AI, sessionAuth + quota 'phongthuy' (chung pool)
```

### Legacy (gated sau ENABLE_LEGACY_TEST_ROUTES, mặc định 404)
```
POST /api/reading/generate         Bài luận giải dài kiểu cũ — chỉ để test, có sessionAuth
POST /api/payment/redeem-code      Redeem code cứng — chỉ để test, có sessionAuth
```

---

## Firestore Schema (rút gọn — xem SESSION_HANDOFF.md §5 để đầy đủ)

```
products/{productId}                        # catalog, status draft|active|disabled — tuviai.bundle.monthly là sản phẩm chính hiện tại
preset_questions/{qId}                      # 8 câu, promptHint KHÔNG bao giờ trả về client
promo_codes/{codeHash}                      # doc ID = SHA-256(normalize(code)) — raw code không vào DB (NOPAY9 → tuvi.questions.full)
  └── redemptions/{uid}--{profileId}
  └── user_counters/{uid}
purchases/{purchaseId}                      # pending → paid, gateway: promotion|stripe|zalopay|bank_qr
                                             #   quotas:{tuvi_answers,phongthuy} nếu bundle, subscriptionKey/quotaLimit nếu single-key cũ
processed_webhook_events/{providerEventId}  # idempotency
users/{uid}
  ├── auth_identities / sessions            # session-cookie auth
  ├── entitlements/{purchaseId}--{grantIndex}  # grant vĩnh viễn (one-time cũ + NOPAY9) — KHÔNG dùng cho bundle
  ├── freeAnswer: {profileId, qId, claimedAt}  # account-level — chặn farm nhiều profile (§41)
  ├── iching/daily                          # {date} — atomic transaction, giới hạn 1 lần/ngày, MÃI MÃI free
  ├── subscriptions/{subscriptionKey}        # 'tuvi' (profile-tạo-thêm, cũ/dormant) | 'tuvi_answers' (bundle, 10/tháng)
  │                                          #   | 'phongthuy' (bundle, 4/tháng) — LƯU Ý 'tuvi' ≠ 'tuvi_answers', 2 quota khác nhau
  │                                          #   fields: status, periodNumber, usageThisPeriod, quotaLimit, currentPeriodEnd,
  │                                          #   renewalReminderSentForPeriod (đánh dấu đã gửi email nhắc gia hạn kỳ này)
  └── profiles/{profileId}
        ├── (fields): birthday, gender, ziweiData, handFeatures, faceFeatures, freeSlot{...}
        └── answers/{answerId}              # free_{qId} (miễn phí) hoặc {qId} (đã mua) — cache theo qId, KHÔNG phân biệt lang
```

---

## iztro — Lưu ý quan trọng (vẫn đúng, không đổi)

| Sai | Đúng |
|---|---|
| `bySolar(date, birthHour, gender)` truyền thẳng giờ 0-23 | Phải dùng `util.timeToIndex(hour)` trước |
| `astrolabe.serialize()` | `JSON.parse(JSON.stringify(astrolabe))` |
| `astrolabe.fiveElementsChart` | `astrolabe.fiveElementsClass` |
| `palaces.find(p => p.name === '命')` | `palaces.find(p => p.isOriginalPalace)` |
| `palaces.find(p => p.name === '身')` | `palaces.find(p => p.isBodyPalace)` |

---

## Bẫy đã gặp — đáng nhớ khi debug lại

- **Firestore `Timestamp` vs JS `Date`:** so sánh trực tiếp `data.expires_at <= now` khi `expires_at` là `Timestamp` thật (không phải test double) cho kết quả sai lệch âm thầm, không throw. Luôn `.toMillis()`/`.toDate()` trước khi so sánh. Từng khiến toàn bộ session bị coi là hết hạn ngay sau khi tạo, dù 411/411 test local pass (test double dùng `Date` thuần nên không phát hiện).
- **Real Firebase anonymous token không có claim `email_verified`** (không phải `false`, mà `undefined`) — validate chỉ nên reject khi field có mặt nhưng sai kiểu, không phải khi field vắng mặt.
- **Bulk hex-color retheme:** sau khi đổi màu nền hàng loạt, phải re-check riêng màu chữ đè lên — công cụ substitution không biết cặp nào cần contrast.
- **Server cũ không bị kill hết** có thể âm thầm serve code cũ trên cùng port trong khi log vẫn in "Server listening" — nếu route mới thêm bị 404 vô lý, kiểm tra PID/CreationDate thật đang giữ port trước khi nghi ngờ code sai.
- PowerShell `Invoke-WebRequest -Headers @{Cookie=...}` âm thầm drop Cookie header (restricted header) — dùng `curl.exe` để test cookie-auth flow từ Windows.

---

## Trạng thái hiện tại (2026-07-26)

| Feature | Trạng thái |
|---|---|
| Tử Vi — 8 câu hỏi, gói bundle $9.99/tháng, quota + grant vĩnh viễn | ✅ Deploy production revision `tuvi-app-00037-7rf` (restored) |
| Chống farm câu miễn phí (Google/email gate, account-level limit, App Check, Firestore rules) | ✅ Deploy production — xem §41/§44 |
| Promo code redeem (mã nội bộ hợp nhất **NOPAY9**) | ✅ Đã seed production |
| Stripe: bundle subscription + Promotion Code RENEW20OFF | ✅ Code đã deploy; **CHƯA tạo Cloud Scheduler job** |
| Renewal-reminder email (cron endpoint + template) | ✅ Code xong, cần Firestore composite index + `CRON_SECRET` |
| Email receipt + xác thực qua SendGrid | ✅ Code xong, verify live |
| Phong Thủy Nhà/Đất — auth + quota | ✅ sessionAuth + quota tháng — dùng chung pool gói bundle |
| Phong Thủy Nhà — PDF export | ✅ Nút "📄 Xuất PDF" đã thêm vào màn hình kết quả (2026-07-26) |
| Kinh Dịch (gieo quẻ + luận AI, 1 lần/ngày) | ✅ Deploy production, mãi mãi miễn phí |
| DeepSeek model name | ✅ Đã đổi `deepseek-chat` → `deepseek-v4-pro` toàn bộ backend (2026-07-26) |
| Bản tiếng Anh (EN) — đang xây | ⚠️ Cơ chế + phần lõi đã deploy, nhiều phần chưa dịch — xem §43 |
| ZaloPay/one-time-Stripe checkout | ❌ Vẫn hardcode sản phẩm cũ đã disabled → luôn 409 |
| `/explore/` (xem theo cung) | ⚠️ Tồn tại độc lập, vai trò chưa quyết |
| PDF export Tử Vi — in ra trang trắng | ❌ **Bug còn treo** — cửa sổ in mở ra nhưng nội dung trắng; `position:fixed` đã bỏ nhưng print window vẫn không render nội dung React-generated HTML đúng cách. Cần debug riêng. |
| TTS (Web Speech), markdown reading display | ✅ Hoạt động (client-side) |

Chi tiết đầy đủ, quyết định kiến trúc, và lịch sử từng bước: xem `SESSION_HANDOFF.md` §40–44 (phiên gần nhất).

---

## Việc còn treo (ưu tiên, tổng hợp từ SESSION_HANDOFF.md §40–44)

**Deploy:**
1. **Firestore rules** (khóa client write vào `users`/`profiles`, §41) — ✅ **ĐÃ deploy và re-verify live** (2026-07-16, write trực tiếp qua Firestore REST bằng token thật → 403 PERMISSION_DENIED). Không nằm trong "chưa deploy" nữa — chỉ code app (Cloud Run) mới là phần đang chờ.
2. Cloud Run source phiên §41–43 + IAM hardening §44 — ✅ **ĐÃ deploy** revision `tuvi-app-00020-p7l`; `tuviai.net` và Run URL đều 200, protected checkout thiếu session trả 401, revision không có permission error.
3. `node scripts/seed-products.js --confirm-production` — seed `tuviai.bundle.monthly` + disable `tuvi.questions.full`/`phongthuy.monthly` trên production Firestore (bắt buộc TRƯỚC hoặc CÙNG lúc với bước 2 — nếu không, checkout sẽ lỗi `PRODUCT_NOT_FOUND` vì Cloud Run chạy code mới nhưng Firestore chưa có sản phẩm mới).
4. `firebase deploy --only firestore:indexes` — cần composite index mới cho `collectionGroup('subscriptions')` (renewal reminder, §42). Không chặn bước 2/3 — chỉ chặn tính năng renewal-reminder cụ thể.
5. Tạo Cloud Scheduler job gọi `/api/internal/send-renewal-reminders` (lệnh mẫu trong `.env.example`, cần `CRON_SECRET` thật trước). Không chặn deploy chính — endpoint tự trả 401 an toàn nếu chưa cấu hình.
6. Flip `APP_CHECK_ENFORCE=true` sau khi logs xác nhận client thật gửi token hợp lệ.

**Quyết định/xác nhận cần owner:**
7. Giá VND của bundle ($249.000) là số ước tính — xác nhận tỷ giá thật.
8. Roll lại `sk_live` — key đã đi qua chat transcript **2 lần** (§39B và phiên verify Stripe API ở §42), cần roll sau khi mọi thứ ổn định.
9. Vai trò `/explore/` — vẫn chưa quyết có gộp vào luồng chính không.
10. ZaloPay cho subscription — cần thiết kế riêng nếu muốn ZaloPay bán được gói bundle (ZaloPay là cổng one-time, không tự renew như Stripe).

**Theo dõi/hoàn thiện thêm (không chặn deploy, nhưng nên biết):**
11. Cache câu trả lời Tử Vi chưa phân biệt ngôn ngữ (`qId` không kèm `lang`) — câu đã trả lời tiếng Việt không tự dịch khi đổi EN.
12. Bản EN còn thiếu: mô tả 12 cung, form nhập sinh, CheckoutScreen, 4 trang HTML riêng, phần lớn email.
13. Toggle VN/EN ở top nav: đã áp fix chuẩn cho việc không bị đẩy ra ngoài màn hình ở điện thoại hẹp, nhưng chưa verify được bằng ảnh chụp đáng tin cậy trong phiên này — owner nên tự kiểm tra trên điện thoại thật sau khi deploy.
14. `/explore/` vẫn không có sessionAuth cho `/api/readings`/`/api/transit` (chỉ appCheckGuard + rate-limit IP, xem "Auth model" ở trên) — quyết định có giữ `/explore/` không rồi mới đáng đầu tư login flow thật cho nó.
15. `middleware/rateLimit.js` (in-memory, dùng ở vision/analyze, free-answer, discount-resolve) CHƯA migrate sang `middleware/distributedRateLimit.js` (Firestore-based, dùng cho compat/readings/transit từ 2026-07-16) — Cloud Run `maxScale=20` nghĩa là giới hạn in-memory hiện tại chỉ đúng per-instance, có thể bị vượt tới ~20 lần giới hạn cấu hình nếu traffic rải đều qua nhiều instance.

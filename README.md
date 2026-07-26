# Tử Vi AI — Full-Stack Destiny Reading App

Ứng dụng luận giải vận mệnh tổng hợp kết hợp **Tử Vi Đẩu Số · Chỉ Tay · Coi Tướng**, sinh ra bài luận giải toàn diện bằng AI (DeepSeek). Người dùng chụp ảnh chỉ tay, khuôn mặt, nhập ngày giờ sinh → lập lá số Tử Vi → AI luận giải ~3500 từ → thanh toán Stripe / ZaloPay để nhận audio / PDF.

> **Current product update — 2026-07-11:** phần mô tả cũ phía dưới còn chứa historical/pre-pivot details. Source of truth mới nhất là `SESSION_HANDOFF.md` §30. UX hiện tại tạo 8 preview luận giải thật từ lá số bằng DeepSeek, cho user chọn 1 phần full miễn phí, và phát giọng Việt bằng OpenAI `gpt-4o-mini-tts`. Quyết định giá chính thức mới nhất của owner là **$4.99/tháng** cho bundle mở toàn bộ Tử Vi + 4 lượt Phong Thủy Nhà/Đất mỗi tháng. Pricing production vẫn chưa bật cho tới khi backend bundle cấp đồng thời cả hai quyền lợi.

---

## Mục lục

1. [Kiến trúc tổng quan](#1-kiến-trúc-tổng-quan)
2. [Cây thư mục](#2-cây-thư-mục)
3. [Tech Stack](#3-tech-stack)
4. [Cài đặt & Chạy local](#4-cài-đặt--chạy-local)
5. [Biến môi trường (.env)](#5-biến-môi-trường-env)
6. [API Reference](#6-api-reference)
7. [Frontend PWA (/app)](#7-frontend-pwa-app)
8. [Frontend Website (/explore)](#8-frontend-website-explore)
9. [Landing Page (/)](#9-landing-page-)
10. [DeepSeek Prompt Engine](#10-deepseek-prompt-engine)
11. [Payment Flow](#11-payment-flow)
12. [iztro — Lưu ý quan trọng](#12-iztro--lưu-ý-quan-trọng)
13. [Firebase / Firestore Schema](#13-firebase--firestore-schema)
14. [Cross-App Data Handoff](#14-cross-app-data-handoff)
15. [Trạng thái tính năng](#15-trạng-thái-tính-năng)
16. [Roadmap](#16-roadmap)

---

## 1. Kiến trúc tổng quan

```
Browser
  ├── /              → Landing page (auto-redirect mobile → /app, desktop → /explore)
  ├── /app/          → PWA (camera, lá số, đọc kết quả trên mobile)
  ├── /explore/      → React website (Three.js bg, chart grid, AI reading, paywall)
  └── /admin/        → Admin dashboard (doanh thu, metrics)

Express Server (port 3005)
  ├── Static serving cho cả 3 frontend
  ├── /api/astro/ziwei         → iztro lập lá số
  ├── /api/reading/generate    → DeepSeek full reading
  ├── /api/readings            → Gemini per-palace reading (explore)
  ├── /api/transit             → Gemini daily transit (explore)
  ├── /api/payment/*           → Stripe + ZaloPay + check-code
  ├── /api/webhooks/*          → Stripe + ZaloPay webhook → orchestrator
  ├── /api/janova/face-read    → Face analysis (mock nếu không có key)
  ├── /api/almanac/date        → Lịch vạn niên
  └── /api/compatibility/analyze → Sánh đôi hôn nhân
```

---

## 2. Cây thư mục

```
tuvi/
├── backend/
│   ├── server.js               # Express 5, tất cả routes
│   ├── deepseekService.js      # Prompt builder + DeepSeek API
│   ├── ttsService.js           # OpenAI gpt-4o-mini-tts, Vietnamese MP3 audio
│   ├── almanacService.js       # Lịch vạn niên
│   └── compatibilityService.js # Sánh đôi logic
│
├── frontend/
│   ├── public/                 # PWA (vanilla HTML/JS)
│   │   ├── index.html          # Toàn bộ app PWA
│   │   ├── manifest.json       # Web App Manifest
│   │   └── sw.js               # Service Worker
│   │
│   ├── website/                # React 19 + Vite (/explore)
│   │   ├── src/
│   │   │   ├── App.tsx                         # Root, DeepSeek reading + Paywall state
│   │   │   ├── components/
│   │   │   │   ├── layout/
│   │   │   │   │   ├── Navbar.tsx              # Logo 占 + "Tử Vi AI" gradient
│   │   │   │   │   └── HeroSection.tsx
│   │   │   │   ├── ziwei/
│   │   │   │   │   ├── ZiweiChartGrid.tsx      # 4×4 palace grid
│   │   │   │   │   ├── DetailPanel.tsx         # Gemini per-palace drawer
│   │   │   │   │   ├── BirthForm.tsx           # Nhập ngày sinh
│   │   │   │   │   ├── DailyTransit.tsx        # Gemini daily forecast
│   │   │   │   │   ├── LuckyNumbers.tsx
│   │   │   │   │   ├── WuXingAnalysis.tsx      # Ngũ hành
│   │   │   │   │   ├── FullReadingPanel.tsx    # DeepSeek bài luận + PDF export
│   │   │   │   │   └── PaywallModal.tsx        # Stripe / ZaloPay / offer code
│   │   │   │   ├── CosmicCanvas.tsx            # Three.js scene wrapper
│   │   │   │   ├── Particles.tsx               # 25k instanced particles + curl noise
│   │   │   │   ├── ForceFields.tsx             # Attractor / repulsor visuals
│   │   │   ├── store/
│   │   │   │   ├── useZiweiStore.ts            # Chart data, birth input (Zustand)
│   │   │   │   └── useGameStore.ts             # Particle palette + force fields
│   │   │   └── utils/
│   │   │       ├── ziweiCalc.ts                # Vietnamese-name chart calc
│   │   │       └── curlNoise.ts                # Simplex-noise curl noise
│   │   ├── dist/                               # Vite build output (served at /explore)
│   │   └── vite.config.ts                      # base: '/explore/'
│   │
│   ├── landing/
│   │   └── index.html          # Auto-redirect landing
│   │
│   └── admin/
│       └── dashboard.html      # Admin UI (dữ liệu chưa wire thật)
│
├── .env                        # Secrets — KHÔNG commit
├── .env.example
└── package.json
```

---

## 3. Tech Stack

| Layer | Công nghệ | Ghi chú |
|---|---|---|
| Backend | Node.js + Express 5 | Async handlers, regex routes |
| PWA Frontend | Vanilla HTML/CSS/JS + Tailwind CDN | Single-file, offline-capable |
| Website Frontend | React 19 + Vite + TypeScript | Served tại `/explore/` |
| State Management | Zustand | `useZiweiStore`, `useGameStore` |
| Tử Vi Engine | `iztro` v2.5.8 | Chinese star names, `bySolar()` |
| AI Reading | DeepSeek API (`deepseek-chat`) | `max_tokens: 4000, temp: 0.7` |
| Per-palace AI | Google Gemini 2.0 Flash | Optional, fallback có sẵn |
| Auth / DB | Firebase Admin SDK + Firestore | |
| Payment | Stripe + ZaloPay | Webhook-based orchestration |
| TTS | OpenAI `gpt-4o-mini-tts` | Giọng Việt MP3 từ kết quả đã lưu |
| Storage | Firebase Cloud Storage | |
| 3D Background | Three.js + @react-three/fiber + @react-three/drei | Bloom, 25k particles |
| Particle Physics | simplex-noise (curl noise) | Fluid turbulence |
| PDF Export | html2pdf.js (CDN, lazy-loaded) | Styled A4 report |

---

## 4. Cài đặt & Chạy local

### Backend

```powershell
cd c:\Projects\codex_project\tuvi
npm install
node backend/server.js
```

Các URL sau khi chạy:

| URL | Nội dung |
|---|---|
| `http://localhost:3005/` | Landing page |
| `http://localhost:3005/app/` | PWA mobile |
| `http://localhost:3005/explore/` | React website |
| `http://localhost:3005/admin/` | Admin dashboard |
| `http://localhost:3005/app?dev=1` | PWA dev mode (skip camera, auto-fill) |

### Build website (React)

```powershell
cd frontend/website
npx vite build
```

Output vào `frontend/website/dist/` — Express phục vụ thư mục này tại `/explore/`.

### Dev server website (hot reload)

```powershell
cd frontend/website
npx vite
# App tại http://localhost:5173/explore/
# Proxy API tới http://localhost:3005 (cấu hình trong vite.config.ts)
```

---

## 5. Biến môi trường (.env)

```env
PORT=3005

# --- Required ---
DEEPSEEK_API_KEY=sk-...
DEEPSEEK_BASE_URL=https://api.deepseek.com

# --- Firebase ---
FIREBASE_STORAGE_BUCKET=your-project.appspot.com
# Firebase service account JSON cần đặt tại gốc project:
# ai-dating-a6513-firebase-adminsdk-fbsvc-30dea6c086.json

# --- Payment (optional) ---
STRIPE_SECRET_KEY=sk_live_... (hoặc sk_test_...)
STRIPE_WEBHOOK_SECRET=whsec_...
ZALOPAY_APP_ID=...
ZALOPAY_KEY1=...
ZALOPAY_MAC_KEY=...

# --- AI features (optional) ---
GEMINI_API_KEY=AIza...        # Per-palace + daily transit (fallback có sẵn nếu thiếu)
FPT_API_KEY=...               # TTS audio generation
FPT_TTS_URL=https://api.fpt.ai/hmi/tts/v5
JANOVA_API_URL=...            # Face reading AI (mock nếu thiếu)
JANOVA_API_KEY=...
```

> Thiếu key → feature đó dùng mock/fallback, không crash server.

---

## 6. API Reference

### GET `/api/astro/ziwei`

Lập lá số Tử Vi bằng iztro.

**Query params:**

| Param | Type | Mô tả |
|---|---|---|
| `birthday` | string | `YYYY-MM-DD` |
| `birthHour` | number | `0–23` (giờ dương lịch, server tự convert sang timeIndex) |
| `gender` | string | `male` / `female` |

**Response:**
```json
{
  "success": true,
  "data": {
    "rawAstrolabe": { ... },      // Full iztro astrolabe object (12 palaces)
    "summary": {
      "soul": "天机",
      "fiveElementsClass": "水二局",
      "menh": { "name": "命宫", "majorStars": [...], "minorStars": [...] },
      "than": { "name": "...", "majorStars": [...] }
    }
  }
}
```

---

### POST `/api/reading/generate`

Gọi DeepSeek để luận giải toàn diện.

**Body:**
```json
{
  "birthday": "1990-05-15",
  "birthHour": 7,
  "gender": "male",
  "ziweiData": { /* rawAstrolabe + summary từ /api/astro/ziwei */ },
  "handFeatures": { "captured": false },
  "faceFeatures": { "captured": false },
  "janovaRawOutput": null
}
```

**Response:**
```json
{
  "success": true,
  "reading": {
    "fullTextReading": "## Tổng quan bản mệnh\n...",   // ~3500–4000 ký tự
    "summary1Min": "..."                                // 500 ký tự đầu
  }
}
```

---

### POST `/api/readings`

Gemini per-palace reading (dùng trong `/explore/` khi click vào 1 cung).

**Body:**
```json
{
  "cungName": "Mệnh",
  "stars": ["Tử Vi", "Thiên Phủ"],
  "inputData": { "name": "...", "gender": "male", "birthDate": "...", "birthTime": "07" },
  "tone": "spiritual"
}
```

**Response:** `{ summary, traits: string[3], analysis, advice }`

Nếu `GEMINI_API_KEY` không có → trả về rich fallback text (không cần key để hoạt động).

---

### POST `/api/transit`

Gemini daily transit forecast.

**Body:** `{ inputData: { name, gender, birthDate, birthTime }, currentDate: "YYYY-MM-DD" }`

**Response:** `{ transitEnergy, energyRating, transitHeading, transitBody, auspiciousHours, celestialAdvice }`

---

### POST `/api/payment/check-code`

Validate mã ưu đãi không cần orchestration (dùng trong website paywall).

**Body:** `{ "offerCode": "101000" }`

**Response:** `{ "valid": true }`

Mã hợp lệ hiện tại: `010100`, `101000`

---

### POST `/api/payment/redeem-code`

Validate mã và trigger full orchestrator (DeepSeek + TTS + Firestore) — dùng trong PWA.

**Body:** `{ "userId": "...", "offerCode": "101000" }`

---

### POST `/api/payment/stripe/checkout`

Tạo Stripe Checkout Session.

**Body:** `{ "userId": "web_1234567890" }`

**Response:** `{ "success": true, "url": "https://checkout.stripe.com/..." }`

Giá: `$9.99 USD`. Success redirect: `/app?payment=success`.

---

### POST `/api/payment/zalopay/order`

Tạo ZaloPay order.

**Body:** `{ "userId": "web_1234567890" }`

**Response:** `{ "success": true, "orderUrl": "https://..." }`

Giá: `99,000 VND`. Môi trường sandbox: `sb-openapi.zalopay.vn`.

---

### POST `/api/webhooks/stripe`

Stripe webhook (raw body). Trigger `executeMysticOrchestrator()`.

---

### POST `/api/webhooks/zalopay`

ZaloPay webhook (HMAC-SHA256 MAC verify). Trigger `executeMysticOrchestrator()`.

---

### POST `/api/janova/face-read`

**Body:** `{ "imageBase64": "data:image/jpeg;base64,..." }`

Nếu `JANOVA_API_URL` chưa set → trả mock face features (không crash).

---

### GET `/api/almanac/date`

**Query:** `?date=YYYY-MM-DD`

Trả dữ liệu lịch vạn niên cho ngày đó.

---

### POST `/api/compatibility/analyze`

Sánh đôi hôn nhân — tử vi + DeepSeek.

**Body:**
```json
{
  "person1": { "date": { "y": 1990, "m": 5, "d": 15 }, "hour": 3, "gender": "male" },
  "person2": { "date": { "y": 1993, "m": 8, "d": 22 }, "hour": 5, "gender": "female" }
}
```

`hour` dùng index canh giờ (0=Tý, 1=Sửu, ... 11=Hợi, 0 cũng = 23:00).

---

## 7. Frontend PWA (/app)

**File:** `frontend/public/index.html` — single-page vanilla JS.

### User flow

```
[1] scenePalm   → Camera sau, chụp chỉ tay
[2] sceneFace   → Camera trước, chụp khuôn mặt → gọi /api/janova/face-read
[3] sceneInfo   → Nhập ngày/giờ/giới tính → gọi /api/astro/ziwei → lưu /api/users/:id/profile
[4] sceneResult → Hiển thị 12 cung Tử Vi
[5] sceneReading → DeepSeek full reading + offer code bypass
```

### Dev mode

Thêm `?dev=1` vào URL:
- Nút "Skip Camera" ở mỗi bước chụp ảnh
- Auto-fill ngày sinh mẫu
- Console log chi tiết

### Handoff sang /explore

Sau khi có reading, PWA lưu vào `localStorage`:

```javascript
localStorage.setItem("tuvi_explore_data", JSON.stringify({
  name, date, time, gender, fullReading
}));
```

Nút "🔭 Khám phá chi tiết trên Web" mở `/explore/` — website đọc data này tự động.

### PWA features

- `manifest.json`: install prompt, icon, standalone mode
- `sw.js`: service worker cache
- `beforeinstallprompt`: nút "Thêm vào màn hình chính"

---

## 8. Frontend Website (/explore)

**Stack:** React 19 + Vite + TypeScript + Tailwind CSS + Zustand

**Build:** `npx vite build` trong `frontend/website/` → output `dist/` → served bởi Express tại `/explore/`

**`vite.config.ts`:** `base: '/explore/'` — bắt buộc để asset URLs resolve đúng khi serve từ subdirectory.

### Các thành phần chính

#### `App.tsx`

- Quản lý state: `fullReading`, `readingOpen`, `readingLoading`, `showPaywall`
- `handleDeepSeekReading()`: gọi `/api/astro/ziwei` → `/api/reading/generate` → lưu localStorage
- CTA button → `setShowPaywall(true)` → sau khi unlock → `handleDeepSeekReading()`

#### `CosmicCanvas.tsx`

Canvas Three.js cố định làm background:
- `Stars` component (rotating starfield)
- `Particles.tsx`: 25,000 instanced mesh particles
  - Physics: velocity, damping, curl noise turbulence
  - Force fields: attractor orbit halo
  - Burst events khi click
  - Màu chuyển dần từ base color → ember red khi particle chết
- `ForceFields.tsx`: attractor (glass sphere pulsing) + repulsor (ring waves)
- Bloom post-processing
- Click → add attractor/repulsor/burst tại cursor

#### `PaywallModal.tsx`

Modal thanh toán:
- Stripe button ($9.99) → redirect Stripe Checkout
- ZaloPay button (99k VND) → redirect ZaloPay
- Collapsible discount code (mặc định ẩn, click "Có mã ưu đãi?" để mở)
- Validate code qua `/api/payment/check-code` → `onUnlocked()` callback

#### `FullReadingPanel.tsx`

Drawer bên phải (max-width 3xl):
- Hoạt động ở 2 mode:
  - **Controlled**: nhận `reading` + `open` + `onClose` props từ App.tsx (sau khi generate)
  - **Uncontrolled**: tự đọc `localStorage.tuvi_explore_data` khi mount (handoff từ PWA)
- Markdown parser: header `##` → gold, `###` → purple, `**text**` → bold
- Footer: "📄 Xuất PDF đẹp" / "↑ Đầu trang" / "Đóng"

**PDF export (`buildPdfHtml()`):**
- Lazy-load html2pdf.js từ CDN
- Tạo HTML A4 styled:
  - Header: seal 占 + "Tử Vi AI" + subtitle "CHỈ TAY · TƯỚNG SỐ · NGÀY SINH"
  - Title block: "TỬ VI TOÀN DIỆN"
  - Info grid: tên, ngày sinh, ngày xuất, model AI
  - Double-bordered content frame
  - Footer: tuviai.net + ornament line

#### `useZiweiStore.ts`

Zustand store — birth input + chart data:
- Đọc URL params khi init: `?name=&gender=&date=&time=`
- Fallback: đọc `localStorage.tuvi_explore_data`
- `calculateZiweiChart()` từ `ziweiCalc.ts` (tên sao tiếng Việt)

#### `useGameStore.ts`

Zustand store — Three.js particle system:
- Palettes: `tuvi` (gold `#d4af37`), `fire`, `jade`, `violet`, `cosmos`
- Actions: `addForce()`, `addBurst()`, `clearBursts()`, `tickForceFields()`
- Default: palette `tuvi`, color `#d4af37`

---

## 9. Landing Page (/)

**File:** `frontend/landing/index.html`

Logic redirect:
```javascript
// Mobile (< 768px) → /app/
// Desktop → /explore/
// Đã từng vào → hiện card để chọn (sessionStorage.landing_shown)
```

Cards:
- 📱 "Ứng Dụng Mobile" → `/app/`
- 🔭 "Khám Phá Chi Tiết" → `/explore/`

---

## 10. DeepSeek Prompt Engine

**File:** `backend/deepseekService.js`

### Pipeline

```
userData → buildPrompt() → DeepSeek API → { fullTextReading, summary1Min }
```

### Thành phần prompt

1. **System prompt**: "Đại sư 40 năm kinh nghiệm, am hiểu Tử Vi Đẩu Số Toàn Thư, Cốt Tủy Phú, Thiên Kỷ"
2. **Thông tin cơ bản**: giới tính, ngày sinh
3. **Tử Vi data**: bản mệnh, ngũ hành cục, 12 cung với sao (từ iztro)
4. **Từ điển 14 chính tinh** (`STAR_MEANINGS`): ý nghĩa mỗi sao được inject vào prompt
5. **Phát hiện cách cục** (`detectZiweiPatterns()`): check 18 cách cục cổ điển
6. **Nhân tướng học**: data từ Janova (nếu có)
7. **Yêu cầu**: 6 phần bài viết với markdown headers

### 18 Cách cục nhận biết

| Cách cục | Mức | Điều kiện |
|---|---|---|
| Quân Thần Khánh Hội | Thượng | Tử Vi + Tả Phụ + Hữu Bật cùng tam phương |
| Tử Phủ Đồng Cung | Thượng | Tử Vi + Thiên Phủ |
| Phủ Tướng Triều Viên | Thượng | Thiên Phủ + Thiên Tướng |
| Dương Lương Xương Lộc | Thượng | Thái Dương + Thiên Lương + Văn Xương + Lộc Tồn |
| Vũ Tham Cách | Thượng | Vũ Khúc + Tham Lang |
| Song Lộc Triều Viên | Thượng | Hóa Lộc + Lộc Tồn |
| Hỏa Tham / Linh Tham | Thượng | Tham Lang + Hỏa/Linh Tinh |
| Cơ Nguyệt Đồng Lương | Thượng | Thiên Cơ + Thái Âm + Thiên Đồng + Thiên Lương |
| Sát Phá Lang | Trung | ≥2 trong: Thất Sát, Phá Quân, Tham Lang |
| Liêm Trinh Thiên Tướng | Trung | Liêm Trinh + Thiên Tướng |
| Vũ Khúc Thất Sát | Trung | Vũ Khúc + Thất Sát |
| Nhật Nguyệt Đồng Cung | Trung | Thái Dương + Thái Âm |
| Thiên Đồng Thiên Lương | Trung | Thiên Đồng + Thiên Lương |
| Phụ Bật Hội Chiếu | Trung | Tả Phụ + Hữu Bật |
| Xương Khúc Hội Chiếu | Trung | Văn Xương + Văn Khúc |
| Khôi Việt Hội Chiếu | Trung | Thiên Khôi + Thiên Việt |
| Hóa Kỵ Nhập Mệnh | Cẩn thận | Hóa Kỵ trong sao Mệnh |
| Kình Đà Hội Chiếu | Cẩn thận | Kình Dương hoặc Đà La |
| Không Kiếp Hội Chiếu | Cẩn thận | Địa Không + Địa Kiếp |

### API params

- Model: `deepseek-chat`
- `max_tokens: 4000`
- `temperature: 0.7`
- Output: ~3500–4000 ký tự full text + 500 ký tự summary

---

## 11. Payment Flow

### Website flow (PaywallModal)

```
User click CTA
    → PaywallModal mở
    ├── Stripe → /api/payment/stripe/checkout → redirect Stripe
    │       → Stripe webhook → executeMysticOrchestrator()
    ├── ZaloPay → /api/payment/zalopay/order → redirect ZaloPay
    │       → ZaloPay webhook → executeMysticOrchestrator()
    └── Offer code → /api/payment/check-code → valid → onUnlocked()
                   → App.tsx gọi handleDeepSeekReading() trực tiếp
```

### PWA flow

```
sceneReading → btnPay (offer code hoặc payment button)
    → /api/payment/redeem-code (offer code)
    hoặc payment redirect
    → executeMysticOrchestrator() → DeepSeek + TTS + Firestore
```

### `executeMysticOrchestrator(userId, gateway, transactionId, amount)`

1. Lấy profile từ Firestore `users/{userId}/profiles/current`
2. Update user: `paymentStatus: 'paid'`, `currentTier: 'premium_v1'`
3. Ghi transaction vào Firestore
4. Gọi `callDeepSeekAPI(userData)` → full reading
5. Nếu có `FPT_API_KEY` → gọi TTS → upload Firebase Storage
6. Lưu reading vào `users/{userId}/readings/{auto}`

### Mã ưu đãi hợp lệ

| Mã | Dùng ở |
|---|---|
| `010100` | PWA + website |
| `101000` | PWA + website |

---

## 12. iztro — Lưu ý quan trọng

| Sai | Đúng |
|---|---|
| `bySolar(date, hour, gender)` truyền thẳng giờ 0–23 | Phải convert: `util.timeToIndex(hour)` trước |
| `astrolabe.serialize()` | `JSON.parse(JSON.stringify(astrolabe))` |
| `astrolabe.fiveElementsChart` | `astrolabe.fiveElementsClass` |
| `palaces.find(p => p.name === '命')` | `palaces.find(p => p.name === '命宫')` |
| `palaces.find(p => p.isOriginalPalace)` cho Mệnh | Dùng `p.name === '命宫'` (ổn định hơn) |
| `palaces.find(p => p.name === '身')` cho Thân | `palaces.find(p => p.isBodyPalace)` |

Tên sao trong iztro là **chữ Hán** (`紫微`, `天机`, ...). Website `/explore/` có thêm `ziweiCalc.ts` dùng tên Việt hóa (`Tử Vi`, `Thiên Cơ`, ...) — hai bộ tên này chỉ dùng cho hiển thị, không trộn lẫn.

---

## 13. Firebase / Firestore Schema

```
users/{userId}
│
├── (document fields)
│   ├── uid: string
│   ├── accountType: 'anonymous' | 'registered'
│   ├── authProvider: string
│   ├── paymentStatus: 'unpaid' | 'paid'
│   ├── currentTier: 'free' | 'premium_v1'
│   ├── createdAt: ISO string
│   └── updatedAt: ISO string
│
├── profiles/current
│   ├── birthday: 'YYYY-MM-DD'
│   ├── gender: 'male' | 'female'
│   ├── ziweiData: { rawAstrolabe, summary }
│   ├── handFeatures: object
│   └── faceFeatures: object
│
├── readings/{auto-id}
│   ├── generatedAt: ISO string
│   ├── modelUsed: 'deepseek-chat'
│   ├── readingData: { fullTextReading, summary1Min }
│   ├── ttsSummaryUrl: string | null
│   ├── pdfExportUrl: string | null        (placeholder, chưa implement)
│   └── audioDurationSeconds: number
│
└── transactions/{transactionId}
    ├── transactionId: string
    ├── gateway: 'stripe' | 'zalopay' | 'offer_code'
    ├── amount: number
    ├── status: 'success'
    ├── createdAt: ISO string
    └── completedAt: ISO string
```

---

## 14. Cross-App Data Handoff

PWA (`/app/`) và website (`/explore/`) chạy cùng domain → dùng `localStorage` để chia sẻ data.

**Key:** `tuvi_explore_data`

**Schema:**
```json
{
  "name": "Nguyễn Văn A",
  "date": "1990-05-15",
  "time": 7,
  "gender": "male",
  "fullReading": "## Tổng quan bản mệnh\n..."
}
```

**PWA ghi** (sau khi có reading hoặc sau payment):
```javascript
localStorage.setItem("tuvi_explore_data", JSON.stringify({ name, date, time, gender, fullReading }));
```

**Website đọc** (`useZiweiStore.ts` khi init):
```typescript
const raw = localStorage.getItem("tuvi_explore_data");
const handoff = JSON.parse(raw);
// → tạo BirthInput, tính chart, set isInitial: false
```

**`FullReadingPanel.tsx`** cũng đọc `fullReading` từ đây khi không có props.

---

## 15. Trạng thái tính năng

| Feature | Trạng thái | Ghi chú |
|---|---|---|
| Camera chỉ tay / khuôn mặt (PWA) | ✅ | |
| Lập lá số Tử Vi (iztro) | ✅ | |
| Hiển thị 12 cung (PWA + website) | ✅ | |
| Luận giải DeepSeek ~3500 từ | ✅ | |
| Payment gate + offer code (website) | ✅ | |
| Lưu Firestore profile | ✅ | |
| Per-palace Gemini reading (website) | ✅ | Fallback nếu không có key |
| Daily transit Gemini (website) | ✅ | Fallback nếu không có key |
| Three.js cosmic background (website) | ✅ | |
| PDF export styled A4 | ✅ | html2pdf.js CDN |
| Cross-app localStorage handoff | ✅ | |
| Dev mode (`?dev=1`) | ✅ | |
| Landing page auto-redirect | ✅ | |
| Sánh đôi hôn nhân | ✅ | API có, UI chưa expose |
| TTS audio | ⚠️ | Code có, cần `FPT_API_KEY` |
| Janova face AI | ⚠️ | Đang dùng mock |
| Payment Stripe | ⚠️ | Code + webhook có, chưa test live |
| Payment ZaloPay | ⚠️ | Code + webhook có, sandbox |
| PDF lưu Firebase Storage | ❌ | `pdfExportUrl` vẫn null |
| Admin dashboard data thật | ❌ | UI có, chưa wire |

---

## 16. Roadmap

### Gần (P1)

- [ ] **Test payment live** — Stripe test mode end-to-end với real card
- [ ] **GEMINI_API_KEY** — thêm vào `.env` để per-palace reading dùng AI thật
- [ ] **Janova integration** — kết nối API thật hoặc dùng GPT-4 Vision thay thế
- [ ] **TTS** — test FPT TTS với reading text, embed `<audio>` player

### Trung hạn (P2)

- [ ] **Deploy Railway** — CI/CD, custom domain `tuviai.net`
- [ ] **PDF → Firebase Storage** — generate PDF server-side, lưu URL vào Firestore
- [ ] **Admin dashboard** — wire Firestore data thật (doanh thu, số user, readings)
- [ ] **Auth flow** — Firebase Anonymous → Google/Phone upgrade sau payment

### Dài hạn (P3)

- [ ] **Chunk splitting** — Vite bundle hiện ~1.4MB gzip 400KB, split Three.js + React
- [ ] **More offer codes** — admin UI để tạo/revoke codes
- [ ] **Lịch đại vận / tiểu vận** — iztro decades/annual luck pillars
- [ ] **Push notification** — nhắc ngày đại vận chuyển

---

## License

Private project — all rights reserved.

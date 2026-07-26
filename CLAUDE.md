# CLAUDE.md — Tuvi App

## Tổng quan

App luận giải vận mệnh tổng hợp: **Chỉ tay + Coi tướng + Tử Vi Đẩu Số**, sinh ra bài luận giải bằng AI (DeepSeek). Người dùng chụp ảnh chỉ tay, khuôn mặt, nhập ngày giờ sinh → app lập lá số Tử Vi → DeepSeek luận giải toàn diện → (tương lai) thanh toán để nhận bài audio/PDF.

---

## Tech Stack

| Layer | Công nghệ |
|---|---|
| Backend | Node.js + Express 5 |
| Frontend | Vanilla HTML/CSS/JS + Tailwind CDN |
| Tử Vi | `iztro` v2.5.8 |
| AI Reading | DeepSeek API (`deepseek-chat`) |
| Auth/DB | Firebase Admin SDK + Firestore |
| Payment | Stripe + ZaloPay (webhook-based) |
| TTS | FPT AI TTS + ffmpeg |
| Storage | Firebase Cloud Storage |

---

## Cấu trúc thư mục

```
tuvi/
├── backend/
│   ├── server.js           # Express app, tất cả API routes
│   ├── deepseekService.js  # Prompt builder + DeepSeek API call
│   └── ttsService.js       # FPT TTS + ffmpeg merge audio
├── frontend/
│   ├── public/
│   │   └── index.html      # Toàn bộ UI (single-page, vanilla JS)
│   └── admin/
│       └── dashboard.html  # Admin panel (doanh thu, metrics)
├── shared/                 # (chưa dùng)
├── .env                    # Secrets — KHÔNG commit
├── .env.example            # Template env
└── package.json
```

---

## Environment Variables

```env
PORT=3005
DEEPSEEK_API_KEY=sk-...          # Required — DeepSeek chat API
DEEPSEEK_BASE_URL=https://api.deepseek.com
FIREBASE_STORAGE_BUCKET=...appspot.com
STRIPE_SECRET_KEY=sk_...         # Optional — payment
STRIPE_WEBHOOK_SECRET=whsec_...  # Optional — payment
ZALOPAY_MAC_KEY=...              # Optional — payment
FPT_API_KEY=...                  # Optional — TTS audio
FPT_TTS_URL=https://api.fpt.ai/hmi/tts/v5
JANOVA_API_URL=...               # Optional — face reading AI
JANOVA_API_KEY=...               # Optional — face reading AI
```

Thiếu key → feature đó dùng mock/skip, không crash.

---

## Chạy local

```powershell
cd c:\Projects\codex_project\tuvi
node backend/server.js
# Server: http://localhost:3005
# App:    http://localhost:3005/app
# Admin:  http://localhost:3005/admin
# Dev:    http://localhost:3005/app?dev=1
```

---

## API Endpoints

### Tử Vi
```
GET /api/astro/ziwei?birthday=YYYY-MM-DD&birthHour=0-23&gender=male|female
```
- Dùng `iztro.astro.bySolar()` — `birthHour` (0-23) tự convert sang timeIndex (0-12) qua `util.timeToIndex()`
- Trả về: `rawAstrolabe` (12 cung đầy đủ) + `summary` (soul, fiveElementsClass, cung Mệnh, cung Thân)

### Luận giải AI
```
POST /api/reading/generate
Body: { birthday, birthHour, gender, ziweiData, handFeatures, faceFeatures }
```
- Gọi DeepSeek với prompt có Tử Vi + Janova data
- Trả về: `{ success, reading: { fullTextReading, summary1Min } }`
- **Hiện tại bypass payment** — dùng cho testing

### User profile
```
POST /api/users/:userId/profile
Body: { birthday, gender, ziweiData, handFeatures, faceFeatures, ... }
```
- Lưu Firestore: `users/{userId}/profiles/current`

### Janova face reading
```
POST /api/janova/face-read
Body: { imageBase64 }
```
- Nếu `JANOVA_API_URL` chưa set → trả mock data

### Payment webhooks
```
POST /api/webhooks/stripe
POST /api/webhooks/zalopay
```
- Trigger `executeMysticOrchestrator(userId)` → DeepSeek + TTS + lưu Firestore

---

## User Flow (hiện tại)

```
[1] Chụp chỉ tay (scenePalm)
      ↓ camera sau
[2] Chụp khuôn mặt (sceneFace)
      ↓ gọi /api/janova/face-read
[3] Nhập ngày/giờ sinh + giới tính (sceneInfo)
      ↓ gọi /api/astro/ziwei
      ↓ lưu /api/users/:id/profile
[4] Xem lá số 12 cung Tử Vi (sceneResult)
      ↓ bấm "Xem Luận Giải"
[5] Nhận bài luận giải DeepSeek ~3000-4000 từ (sceneReading)
```

**Dev mode** (`?dev=1`): Có nút skip camera + auto-fill ngày sinh để test nhanh.

---

## iztro — Lưu ý quan trọng

| Sai | Đúng |
|---|---|
| `bySolar(date, birthHour, gender)` truyền thẳng giờ 0-23 | Phải dùng `util.timeToIndex(hour)` trước |
| `astrolabe.serialize()` | `JSON.parse(JSON.stringify(astrolabe))` |
| `astrolabe.fiveElementsChart` | `astrolabe.fiveElementsClass` |
| `palaces.find(p => p.name === '命')` | `palaces.find(p => p.isOriginalPalace)` |
| `palaces.find(p => p.name === '身')` | `palaces.find(p => p.isBodyPalace)` |

---

## DeepSeek Prompt Strategy

`deepseekService.js` — `buildPrompt(userData)`:
- System: Đại sư 40 năm kinh nghiệm, văn phong huyền bí
- User prompt gồm: thông tin cơ bản + 12 cung Tử Vi (từ `rawAstrolabe.palaces`) + Janova face data
- Chỉ thị: "Tuyệt đối không bịa sao — chỉ dùng sao đã liệt kê"
- `max_tokens: 4000`, `temperature: 0.7`
- Kết quả: `fullTextReading` (~3500-4000 ký tự) + `summary1Min` (500 ký tự đầu)

---

## Firestore Schema

```
users/{userId}
  ├── (doc fields): uid, accountType, paymentStatus, currentTier, updatedAt
  ├── profiles/current: { birthday, gender, ziweiData, handFeatures, faceFeatures, ... }
  ├── readings/{auto}: { generatedAt, modelUsed, readingData, ttsSummaryUrl, pdfExportUrl }
  └── transactions/{txnId}: { gateway, amount, status, createdAt }
```

---

## Trạng thái hiện tại

| Feature | Trạng thái |
|---|---|
| Camera chỉ tay / khuôn mặt | ✅ Hoạt động |
| Lập lá số Tử Vi (iztro) | ✅ Hoạt động |
| Hiển thị 12 cung | ✅ Hoạt động |
| Luận giải DeepSeek | ✅ Hoạt động (bypass payment) |
| Lưu Firestore profile | ✅ Hoạt động |
| Dev mode (`?dev=1`) | ✅ Hoạt động |
| TTS audio | ⚠️ Code có, chưa test (cần FPT key) |
| Janova face AI | ⚠️ Code có, đang dùng mock |
| Payment Stripe | ⚠️ Webhook code có, chưa test |
| Payment ZaloPay | ⚠️ Webhook code có, chưa test |
| PDF export | ❌ Placeholder URL, chưa implement |
| Admin dashboard | ⚠️ UI có, chưa wire data thật |

---

## Next Steps (ưu tiên)

1. **Hiển thị kết quả đẹp hơn** — format markdown trong `sceneReading`, thêm section headers
2. **TTS audio player** — sau khi có reading, generate audio và embed `<audio>` player
3. **Payment flow** — wire Stripe/ZaloPay checkout vào `btnPay`, thay bypass
4. **Janova** — kết nối API thật hoặc implement face feature extraction
5. **PDF export** — generate PDF từ reading text, upload Firebase Storage
6. **Auth** — Firebase Auth (anonymous → Google/phone upgrade sau payment)

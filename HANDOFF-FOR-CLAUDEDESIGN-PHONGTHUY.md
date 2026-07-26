# Handoff cho ClaudeDesign — Redesign Phong Thủy (Nhà + Đất) khớp với Tử Vi

Đây là 1 bản mô tả (brief) để **tạo bản thiết kế mới** cho 2 tính năng Phong Thủy
Nhà và Đất trong app "Tử Vi AI", sao cho khớp với theme + trải nghiệm của phần
Tử Vi đã có sẵn. Không cần đọc code hiện tại của app — mọi thông tin cần thiết
(logic, wording, màu sắc) đều có trong tài liệu này.

Tài liệu gồm 2 phần: (1) brief UX/wording, (2) design tokens (màu/font/spacing)
lấy từ theme Tử Vi hiện có, dùng làm nguồn màu chuẩn.

---

# PHẦN 1 — UX + WORDING BRIEF

## Phạm vi tài liệu này

Đây là phần **UX logic + wording + giải thích rõ ràng** — không phải chỉ định
UI (màu sắc/layout cụ thể do bạn — ClaudeDesign — tự quyết dựa trên Phần 2 bên
dưới). Tài liệu này chịu trách nhiệm:

1. **Sơ đồ liên kết (linking)** — user bấm vào đâu thì tới đâu, có nhất quán không.
2. **Logic luồng (UX flow)** — hỏi đúng thứ tự, đúng lúc, không bắt user đoán.
3. **Wording** — chữ hiển thị đúng chỗ, giải thích rõ ràng, không gây hiểu nhầm.

## 0. Vấn đề tổng quan

App hiện có 3 tính năng chính: **Tử Vi** (lá số, câu hỏi luận giải AI), **Phong
Thủy Nhà** (đo hướng nhà bằng la bàn điện thoại, luận Bát Trạch), **Phong Thủy
Đất** (vẽ ranh giới đất trên bản đồ, đo hướng, luận Loan Đầu Hình Thế). 3 vấn đề:

1. **Không đồng nhất** — Phong Thủy Nhà/Đất hiện dùng theme tối (nền đen, tím
   neon, hiệu ứng glow) hoàn toàn khác với Tử Vi (tông giấy cổ, ấm, trầm) —
   user cảm giác như đang sang 1 web khác.
2. **Không link nhất quán** — có chỗ nhắc tới 1 tính năng nhưng không có nút bấm
   vào được; có chỗ 2 nhãn khác nhau lại trỏ tới cùng ý nghĩa gây nhầm lẫn.
3. **Wording/UX lộn xộn** — một số nơi thiếu bước hỏi ý định trước khi hướng dẫn
   cách dùng, khiến user phải đoán.

## 1. Sơ đồ liên kết cần có

**Nguyên tắc:** 1 danh sách điều hướng cố định, dùng **giống hệt nhau ở mọi
trang** (trang chủ, Tử Vi, Phong Thủy Nhà, Phong Thủy Đất):

```
🔮 Tử Vi          → màn hình Tử Vi (lá số, câu hỏi AI)
🏠 Phong Thủy Nhà  → luồng đo hướng nhà (qua màn chooser, xem mục 2)
🏔 Phong Thủy Đất  → luồng đo hướng đất (qua màn chooser, xem mục 2)
```

Quy tắc:
- Luôn dùng đúng 3 nhãn/icon/thứ tự này ở mọi nơi xuất hiện điều hướng.
- Trang chủ (landing) phải có đủ cả 3 lối vào — không được nhắc tới 1 tính năng
  trong text mà không có nút bấm tương ứng.
- Từ màn hình Tử Vi phải có đường quay lại trang chủ và sang Phong Thủy —
  không được là "ngõ cụt" chỉ có 1 lối ra.
- Không dùng thuật ngữ kỹ thuật ("PWA" hay tương tự) làm nhãn hiển thị cho
  user — chỉ dùng tên tính năng bằng tiếng Việt dễ hiểu.

## 2. Luồng chooser Nhà/Đất — logic + wording

### 2.1 Vì sao cần 1 màn chooser thay vì 2 nút riêng biệt ngay từ đầu

User chưa chắc phân biệt được "Phong Thủy Nhà" khác "Phong Thủy Đất" ra sao
trước khi dùng thử — vì vậy khi bấm vào "Phong Thủy", app cần hỏi trước để lọc
đúng ý định, rồi mới dẫn vào đúng luồng, thay vì bắt user tự đoán giữa 2 nút.

### 2.2 Wording màn chooser

```
[Tiêu đề]
Phong Thủy — Bạn muốn xem cho:

┌─────────────────────────┐   ┌─────────────────────────┐
│         🏠               │   │         🏔               │
│      Nhà Ở               │   │      Đất Đai             │
│                          │   │                          │
│  Hướng nhà, Bát Trạch,   │   │  Hình thế khu đất,        │
│  bố trí nội thất         │   │  loan đầu, hướng đất       │
│                          │   │                          │
│  Dùng la bàn điện thoại  │   │  Dùng bản đồ vệ tinh      │
│  đo hướng nhà thực tế    │   │  + la bàn                │
└─────────────────────────┘   └─────────────────────────┘
```

Không dùng chữ "Miễn Phí" ở màn này (xem mục 4).

### 2.3 Sau khi chọn "Nhà Ở"

Thứ tự bắt buộc: **hỏi loại nhà trước, giải thích cách dùng la bàn sau** —
không được đảo ngược (user cần biết app đang hỏi để làm gì trước khi bị yêu
cầu bật cảm biến điện thoại).

```
Bước 1 — Hỏi loại nhà:
"Nhà bạn thuộc loại nào?"
🏠 Nhà phố / nhà riêng — 1 trệt, mặt tiền độc lập
🏢 Nhà nhiều tầng — có cầu thang trong nhà
🏬 Căn hộ chung cư — có ban công hoặc cửa chính hướng hành lang
🏙 Căn hộ cao tầng (condo)

Bước 2 — Sau khi chọn xong mới giải thích + bật la bàn đo hướng.
(Nếu là nhà nhiều tầng, hỏi thêm số tầng + vị trí cầu thang trước khi qua bước
thông tin chủ nhà.)

Bước 3 — Thông tin chủ nhà (không bắt buộc, giúp luận giải hợp mệnh): giới
tính, năm sinh, mục đích sử dụng (nhà ở / cho thuê / kinh doanh / văn phòng).

Bước 4 — Phân tích + kết quả.
```

**Ghi chú kỹ thuật (không thuộc phạm vi xử lý ở bước thiết kế này, nhưng cần
biết):** app hiện chưa có bước hiệu chỉnh cảm biến la bàn điện thoại
(calibration) trước khi đo — chỉ cần thiết kế nút "Bật La Bàn" đơn giản, không
cần thiết kế thêm bước calibration.

### 2.4 Sau khi chọn "Đất Đai"

Thứ tự luồng: vẽ ranh giới đất trên bản đồ vệ tinh → chốt hướng mặt tiền (bằng
la bàn hoặc nhập số độ) → trả lời 5 câu hỏi khảo sát địa hình xung quanh (nhìn
bằng mắt thường, không cần thiết bị) → phân tích → kết quả gồm điểm số 0-100 +
xếp hạng A-F + luận giải chi tiết.

**Trường hợp đặc biệt cần thiết kế:** có 1 luồng "bàn giao dữ liệu" — user có
thể đến từ 1 nguồn khác đã có sẵn hướng đo (heading) và tọa độ GPS (ví dụ 1 app
điện thoại khác đã đo trước). Khi đó cần hiện 1 banner thông báo: "📱 Tìm thấy
dữ liệu từ app điện thoại! Hướng: X°" kèm nút "✓ Dùng dữ liệu này" — bấm vào sẽ
điền sẵn hướng + tọa độ và nhảy thẳng tới bước vẽ ranh giới đất, bỏ qua bước tự
đo hướng. Trường hợp này **bỏ qua luôn màn chooser** ở mục 2.2 — vì ý định
"Đất" đã rõ từ nguồn bên ngoài.

## 3. Yêu cầu về theme

- Dùng đúng bộ token màu/font ở Phần 2 bên dưới (đây là design system thật của
  phần Tử Vi đã có) — không tự sáng tạo bảng màu khác.
- **Lý do bắt buộc, không chỉ thẩm mỹ:** cả 2 tính năng Phong Thủy có rất nhiều
  đoạn văn bản dài (kết quả luận giải AI, giải thích Bát Trạch, loan đầu hình
  thế). Cần nền sáng/chữ tối (như token bên dưới) để đọc đoạn dài không mỏi mắt
  — không dùng nền tối/chữ sáng.
- Không dùng hiệu ứng glow/neon màu sắc rực rỡ — giữ phong cách trầm, cổ điển,
  viền mảnh, giống toàn bộ phần Tử Vi.

## 4. Wording "Miễn Phí" / giá — dùng placeholder trung tính

**Chưa chốt giá cho Phong Thủy Nhà/Đất** — đây là quyết định sản phẩm đang chờ,
không phải lỗi chữ. Thiết kế cần:
- Không hiển thị chữ "Miễn Phí" ở màn giới thiệu/chooser.
- Chỗ nào cần hiển thị giá gói đầy đủ, dùng placeholder dạng "[giá sẽ công bố]"
  thay vì số cụ thể.
- Nút bắt đầu dùng thử: chỉ ghi "Bắt Đầu Ngay" / "Bắt Đầu Phân Tích", không gắn
  kèm từ "Miễn Phí".

## 5. Việc KHÔNG cần thiết kế ở bước này

- Không cần thiết kế bước hiệu chỉnh cảm biến la bàn (calibration).
- Không cần quyết định giá cụ thể.
- Không cần lo phần tích hợp code — sẽ có người xử lý riêng sau khi có bản
  thiết kế.

---

# PHẦN 2 — DESIGN TOKENS (nguồn màu chuẩn từ Tử Vi, dùng làm cơ sở)

Đây là toàn bộ design system CSS thật đang dùng cho phần Tử Vi trong app. Đây
là **nguồn màu/font/spacing chuẩn** — bản thiết kế Phong Thủy mới cần dùng
đúng các token này (không cần copy y nguyên đoạn CSS này, chỉ cần dùng đúng
giá trị màu/font/radius/shadow bên trong).

```css
/* ============================================================
   TỬ VI — Lịch Vạn Niên (Almanac) Design System
   Warm parchment · deep maroon · gold ornament
   All dynamic values driven by CSS vars set on .almanac-root
   ============================================================ */

.almanac-root {
  /* defaults — overridden live by Tweaks via inline vars */
  --paper:      #f2e6cb;
  --paper-deep: #e8d6b0;
  --card:       #fbf4e4;
  --card-edge:  #efe2c4;
  --ink:        #41301f;
  --ink-soft:   #836a4c;
  --ink-faint:  #a3886860;
  --red:        #8c1d1d;
  --red-dark:   #6a1414;
  --red-bright: #ab2e22;
  --gold:       #b58836;
  --gold-line:  #a87c30;
  --gold-soft:  #d8b878;
  --radius:     16px;
  --font-display: 'Playfair Display', Georgia, serif;
  --font-ui:      'Be Vietnam Pro', system-ui, sans-serif;

  font-family: var(--font-ui);
  color: var(--ink);
  -webkit-font-smoothing: antialiased;
  text-rendering: optimizeLegibility;
}

/* ---------- Page surface ---------- */
.almanac-page {
  position: relative;
  width: 100%;
  min-height: 100%;
  background:
    radial-gradient(120% 80% at 50% -10%, #fbf1d9 0%, rgba(251,241,217,0) 55%),
    radial-gradient(140% 120% at 50% 120%, var(--paper-deep) 0%, rgba(232,214,176,0) 60%),
    var(--paper);
}
.almanac-page.tex::after {
  content: "";
  position: absolute; inset: 0; pointer-events: none;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='0.5'/%3E%3C/svg%3E");
  opacity: .06;
  mix-blend-mode: multiply;
}

.scene {
  position: relative;
  padding: 60px 22px 46px;
  min-height: 100%;
  box-sizing: border-box;
  z-index: 1;
  opacity: 1;
  animation: pageIn .45s cubic-bezier(.2,.7,.2,1);
}
@keyframes pageIn { from { transform: translateY(12px) } to { transform: none } }

/* ---------- Tear-off almanac edge ---------- */
.tear-edge {
  position: relative;
  height: 16px;
  background:
    radial-gradient(circle at 8px 0, transparent 6px, var(--card) 6.5px) 0 0/16px 16px repeat-x;
  filter: drop-shadow(0 2px 1px rgba(106,20,20,.12));
}
.tear-strip {
  display: flex; align-items: center; justify-content: center; gap: 7px;
  padding: 7px 0 9px;
}
.tear-hole {
  width: 9px; height: 9px; border-radius: 50%;
  background: radial-gradient(circle at 35% 30%, #d9c49a, #b89a63);
  box-shadow: inset 0 1px 2px rgba(0,0,0,.35), 0 1px 0 rgba(255,255,255,.5);
}

/* ---------- Gold ornamental frame ---------- */
.gold-frame {
  position: relative;
  border: 1.5px solid var(--gold-line);
  border-radius: calc(var(--radius) + 4px);
  box-shadow: inset 0 0 0 4px var(--paper), inset 0 0 0 5px color-mix(in srgb, var(--gold) 40%, transparent);
}
.corner {
  position: absolute; width: 16px; height: 16px; pointer-events: none;
  border: 2px solid var(--gold); opacity: .9;
}
.corner.tl { top: -2px; left: -2px; border-right: none; border-bottom: none; border-top-left-radius: 6px; }
.corner.tr { top: -2px; right: -2px; border-left: none; border-bottom: none; border-top-right-radius: 6px; }
.corner.bl { bottom: -2px; left: -2px; border-right: none; border-top: none; border-bottom-left-radius: 6px; }
.corner.br { bottom: -2px; right: -2px; border-left: none; border-top: none; border-bottom-right-radius: 6px; }
.ornament-off .corner { display: none; }

/* ---------- Type ---------- */
.kicker {
  font-family: var(--font-ui);
  font-size: 11px; font-weight: 600; letter-spacing: .22em; text-transform: uppercase;
  color: var(--red); display: inline-flex; align-items: center; gap: 8px;
}
.kicker::before, .kicker::after {
  content: ""; height: 1px; width: 20px; background: var(--gold-line); opacity: .7;
}
.display {
  font-family: var(--font-display);
  font-weight: 800; line-height: 1.02; color: var(--red);
  letter-spacing: -.01em;
}
.display .accent { color: var(--red-bright); }
.subtitle-en {
  font-family: var(--font-display); font-style: italic; font-weight: 500;
  color: var(--ink-soft); letter-spacing: .02em;
}
.han { font-family: var(--font-display); }

/* ---------- Section pill (maroon banner) ---------- */
.pill {
  display: inline-flex; align-items: center; gap: 9px; white-space: nowrap;
  background: linear-gradient(180deg, var(--red-bright), var(--red));
  color: #f7e7c4;
  font-family: var(--font-display); font-weight: 700;
  font-size: 14px; letter-spacing: .02em;
  padding: 8px 16px 9px;
  border-radius: 999px;
  box-shadow: 0 2px 0 var(--red-dark), 0 6px 14px rgba(106,20,20,.28);
  border: 1px solid color-mix(in srgb, var(--gold) 55%, transparent);
}
.pill .pill-ico { color: var(--gold-soft); display:flex; }

/* ---------- Cards ---------- */
.card-cream {
  position: relative;
  background: linear-gradient(180deg, #fdf8ec, var(--card));
  border: 1px solid var(--card-edge);
  border-radius: var(--radius);
  box-shadow: 0 1px 0 #fff inset, 0 10px 24px -14px rgba(74,44,26,.45);
}
.card-cream.framed { box-shadow: 0 1px 0 #fff inset, 0 10px 24px -14px rgba(74,44,26,.45), 0 0 0 1px color-mix(in srgb,var(--gold) 35%, transparent); }

.hairline { height: 1px; background: linear-gradient(90deg, transparent, var(--gold-line), transparent); opacity: .6; }

/* ---------- Buttons ---------- */
.btn {
  width: 100%; border: none; cursor: pointer; white-space: nowrap;
  font-family: var(--font-display); font-weight: 700;
  font-size: 15px; letter-spacing: .03em;
  padding: 15px 18px; border-radius: var(--radius);
  display: inline-flex; align-items: center; justify-content: center; gap: 10px;
  transition: transform .12s ease, box-shadow .2s ease, filter .2s ease;
  -webkit-tap-highlight-color: transparent;
}
.btn:active { transform: translateY(1px) scale(.995); }
.btn-primary {
  background: linear-gradient(180deg, var(--red-bright), var(--red));
  color: #fbeccb;
  border: 1px solid color-mix(in srgb, var(--gold) 60%, transparent);
  box-shadow: 0 3px 0 var(--red-dark), 0 14px 24px -12px rgba(106,20,20,.6);
}
.btn-primary:hover { filter: brightness(1.05); }
.btn-gold {
  background: linear-gradient(180deg, #e7c882, var(--gold));
  color: #3c2a10;
  border: 1px solid #c9a85a;
  box-shadow: 0 3px 0 #94701f, 0 14px 24px -12px rgba(120,90,30,.5);
}
.btn-ghost {
  background: transparent; color: var(--red);
  border: 1.4px solid var(--gold-line);
}
.btn-ghost:hover { background: color-mix(in srgb, var(--gold) 12%, transparent); }
.btn-sm { font-size: 13px; padding: 11px 14px; }
.btn:disabled { opacity: .55; cursor: default; }

/* ---------- Progress steps ---------- */
.steps { display: flex; align-items: center; gap: 6px; }
.step-dot {
  width: 22px; height: 22px; border-radius: 50%;
  display:flex; align-items:center; justify-content:center;
  font-family: var(--font-display); font-weight:700; font-size: 11px;
  border: 1.4px solid var(--gold-line); color: var(--ink-soft);
  background: var(--card);
}
.step-dot.on { background: linear-gradient(180deg,var(--red-bright),var(--red)); color:#f6e6c3; border-color: transparent; box-shadow:0 2px 6px rgba(106,20,20,.3); }
.step-dot.done { background: var(--gold); color:#3c2a10; border-color: transparent; }
.step-line { flex:1; height:1.5px; background: var(--gold-line); opacity:.45; }
.step-line.fill { background: var(--gold); opacity:.9; }

/* ---------- Inputs ---------- */
.field-label { font-size: 11px; font-weight:600; letter-spacing:.04em; color: var(--ink-soft); text-transform: uppercase; margin-bottom: 7px; display:block; }
.field {
  width: 100%; box-sizing: border-box;
  background: var(--card); color: var(--ink);
  border: 1.4px solid var(--card-edge);
  border-radius: var(--radius);
  padding: 14px 14px; font-family: var(--font-ui); font-size: 15px;
  text-align: left; cursor: pointer;
  display:flex; align-items:center; justify-content: space-between; gap: 10px;
  transition: border-color .15s ease, box-shadow .15s ease;
}
.field:hover, .field.active { border-color: var(--gold-line); box-shadow: 0 0 0 3px color-mix(in srgb,var(--gold) 18%, transparent); }
.field.placeholder { color: var(--ink-soft); }
.field-ico { color: var(--red); display:flex; flex-shrink:0; }

.gender-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.gender-opt {
  display:flex; align-items:center; justify-content:center; gap: 8px;
  background: var(--card); border: 1.4px solid var(--card-edge); border-radius: var(--radius);
  padding: 13px; font-family: var(--font-display); font-weight:600; font-size:15px; color: var(--ink-soft);
  cursor: pointer; transition: all .15s ease;
}
.gender-opt.sel { border-color: var(--gold-line); color: var(--red); background: color-mix(in srgb,var(--gold) 12%, var(--card)); box-shadow: 0 0 0 3px color-mix(in srgb,var(--gold) 16%, transparent); }
.gender-opt .g-ico { color: var(--red); }

/* ---------- Reading sections (long-form AI text) ---------- */
.read-card { position: relative; }
.read-head { display:flex; align-items:center; gap: 10px; margin-bottom: 10px; }
.read-head .pill { box-shadow: 0 2px 0 var(--red-dark); }
.read-body { font-size: 13.5px; line-height: 1.72; color: var(--ink); }
.read-body p { margin: 0 0 8px; }
.read-more {
  font-family: var(--font-display); font-weight:700; font-size: 12px; color: var(--red);
  display:inline-flex; align-items:center; gap:5px; cursor:pointer; margin-top: 2px;
}
.read-more:hover { color: var(--red-bright); }

.prose h2 { font-family: var(--font-display); color: var(--red); font-size: 16px; margin: 14px 0 6px; }
.prose h3 { font-family: var(--font-display); color: var(--red-bright); font-size: 14px; margin: 12px 0 4px; }
.prose p { font-size: 13.5px; line-height: 1.72; margin: 0 0 9px; color: var(--ink); }
.prose strong { color: var(--red); font-weight: 700; }
.prose em { color: var(--ink-soft); font-style: italic; }
.prose ul { margin: 4px 0 10px 18px; }
.prose li { font-size: 13.5px; line-height: 1.6; margin: 3px 0; }

/* ---------- misc ---------- */
.divider-flourish { display:flex; align-items:center; justify-content:center; gap:10px; color: var(--gold-line); }
.divider-flourish::before, .divider-flourish::after { content:""; height:1px; width: 46px; background: currentColor; opacity:.6; }
.diamond { width:6px; height:6px; background: var(--gold); transform: rotate(45deg); }

.note { font-size: 11.5px; color: var(--ink-soft); text-align:center; line-height:1.5; }
```

### Tóm tắt token quan trọng nhất (nếu chỉ cần bảng nhanh)

| Token | Giá trị | Dùng cho |
|---|---|---|
| `--paper` | `#f2e6cb` | nền trang (giấy kem) |
| `--card` | `#fbf4e4` | nền card |
| `--card-edge` | `#efe2c4` | viền card |
| `--ink` | `#41301f` | chữ chính |
| `--ink-soft` | `#836a4c` | chữ phụ |
| `--red` | `#8c1d1d` | màu nhấn chính (nút, tiêu đề) |
| `--red-bright` | `#ab2e22` | nhấn nổi bật hơn |
| `--gold` | `#b58836` | vàng (nút phụ, biểu tượng) |
| `--gold-line` | `#a87c30` | viền vàng |
| `--gold-soft` | `#d8b878` | vàng nhạt (chữ trên nền tối, nếu cần) |
| Font tiêu đề | Playfair Display (serif, 700-800) | H1, tên màn hình, nút |
| Font thân | Be Vietnam Pro (400-700) | text thường |
| Bo góc chuẩn | 16px (card), 20px (frame lớn), 999px (pill/nút tròn) | — |

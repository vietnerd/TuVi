# UX + WORDING BRIEF — Đồng nhất & liên kết 3 chức năng (Tử Vi / Phong Thủy Nhà / Phong Thủy Đất)

Status: brief nội dung — **chưa có code nào bị đổi**.

## Phạm vi tài liệu này

User đã xác nhận rõ: đây là phần **UX logic + wording + giải thích rõ ràng**,
**không phải thiết kế UI** (màu sắc/layout cụ thể là việc của công cụ thiết kế
khác, gọi tắt "ClaudeDesign" trong tài liệu này). Tài liệu này chỉ chịu trách
nhiệm:

1. **Sơ đồ liên kết (linking)** — user bấm vào đâu thì tới đâu, có nhất quán không.
2. **Logic luồng (UX flow)** — hỏi đúng thứ tự, đúng lúc, không bắt user đoán.
3. **Wording** — chữ hiển thị đúng chỗ, giải thích rõ ràng, không gây hiểu nhầm.

Không đề xuất màu sắc/hiệu ứng cụ thể — chỉ nêu **yêu cầu** (đồng nhất với Tử Vi,
đọc được đoạn văn dài) để ClaudeDesign tự quyết phần thị giác.

---

## 0. Vấn đề tổng quan (user nêu, đã xác minh bằng code)

1. **Không đồng nhất** — theme + giọng văn khác hẳn nhau giữa các trang.
2. **Không link** — các chức năng không dẫn nhau nhất quán, có chỗ hứa nhưng
   không có đường vào, có chỗ nhãn gây hiểu nhầm.
3. **Wording/UX lộn xộn** — hỏi sai thứ tự hoặc thiếu giải thích ở một số bước.

---

## 1. Sơ đồ liên kết THẬT hiện tại (grep trực tiếp từng file, không suy đoán)

```
/ (landing)          → /app/ , /phongthuynha/
                        [thiếu: không link /phongthuy/ dù phụ đề landing có
                         nhắc "Đất Đai"]

/app/ (Tử Vi)         → /phongthuynha/  (nhãn "🏠 Phong Thủy")
                        [thiếu: không link về /, không link /phongthuy/,
                         không link /explore/]

/phongthuynha/ (Nhà)  → /  ,  /phongthuy/ (nhãn "Đất Đai")  ,  /app/ (nhãn "Tử Vi")
                        [đủ cả 3 — đây là trang link tốt nhất hiện có]

/phongthuy/ (Đất)     → /  ,  /phongthuynha/ (nhãn "Nhà Ở")  ,
                          /explore/ (nhãn "Tử Vi")  ,  /app/ (nhãn "PWA")
                        [2 nhãn "Tử Vi" và "PWA" trỏ 2 nơi khác nhau — user
                         không thể biết cái nào là app Tử Vi thật]
```

### 1.1 Lỗi cụ thể cần sửa (wording + link, không phải màu sắc)

**(a) Landing hứa nhưng không có đường vào Đất Đai.**
`frontend/landing/index.html:30` viết "Phong Thủy Nhà Ở · Đất Đai" nhưng chỉ có
2 nút bấm (Tử Vi, Phong Thủy Nhà). User đọc thấy "Đất Đai" tồn tại nhưng không
tìm được cách vào từ trang đầu tiên họ gặp.

**(b) `/app/` là ngõ cụt một chiều.** Từ app Tử Vi chính, user chỉ có 1 lối ra
duy nhất (Phong Thủy Nhà) và nó luôn đi thẳng, bỏ qua Đất. Không có đường quay
lại landing, không có đường sang Đất, không có đường sang `/explore/`.

**(c) Nhãn "Tử Vi" bị dùng cho 2 đích khác nhau.** Ở nav của `/phongthuy/`:
link nhãn "Tử Vi" → `/explore/`, link nhãn "PWA" → `/app/`. Đây là app Tử Vi
mà cả session này đã build/test (8 câu hỏi, free/paid, checkout) — nhưng bị
gắn nhãn khó hiểu "PWA", trong khi nhãn dễ hiểu "Tử Vi" lại trỏ sang 1 trang
khác (`/explore/`).

**(d) `/explore/` — trạng thái/vai trò chưa rõ, TẠM THỜI KHÔNG ĐỘNG TỚI.**
Đã hỏi user trực tiếp: quyết định là **để nguyên, chưa quyết định** quan hệ của
`/explore/` với Tử Vi chính. Brief này **không đề xuất sửa gì cho chính trang
`/explore/`**, và không quyết định nó có phải "1 trong 3 chức năng" hay không.
Việc cần làm ngay (xem 1.2) chỉ là **gỡ xung đột nhãn** ở (c) — không phải vì
đã quyết định `/explore/` là gì, mà đơn thuần vì 2 link cạnh nhau dùng cùng 1
chữ "Tử Vi" cho 2 đích khác nhau luôn luôn gây nhầm, bất kể sau này `/explore/`
được xếp vào đâu.

### 1.2 Đề xuất — nhãn/link nhất quán, dùng chung cho MỌI trang

Một danh sách điều hướng cố định, **wording giống hệt nhau ở mọi nơi xuất hiện**
(landing, Tử Vi, Phong Thủy Nhà, Phong Thủy Đất):

```
🔮 Tử Vi          → /app/
🏠 Phong Thủy Nhà  → /phongthuynha/   (hoặc route mới nếu làm chooser, xem §2)
🏔 Phong Thủy Đất  → /phongthuy/      (hoặc route mới nếu làm chooser, xem §2)
```

Quy tắc:
- Luôn dùng đúng 3 nhãn này, đúng icon này, đúng thứ tự này — ở mọi trang.
- Không dùng "PWA" làm nhãn ở bất cứ đâu — user không cần biết/quan tâm đây là
  Progressive Web App, họ chỉ cần biết đây là "Tử Vi".
- Về `/explore/`: cho tới khi có quyết định, **không thêm nó vào danh sách 3
  nhãn cố định này**. Nếu vẫn cần giữ đường vào `/explore/` từ đâu đó, đặt
  thành 1 link phụ, nhãn khác hẳn "Tử Vi" để không đụng nhãn (ví dụ tạm thời:
  "Xem theo cung (bản thử nghiệm)") — chỉ để tránh xung đột nhãn, không phải
  khẳng định vai trò của trang đó.
- Landing (`/`) thêm nút/link thứ 3 cho Phong Thủy Đất — sửa lỗi (a).
- `/app/` (Tử Vi) thêm 2 link còn thiếu: về landing, và sang Phong Thủy Đất —
  sửa lỗi (b). Có thể gộp chung 1 nút "Phong Thủy" dẫn tới chooser (§2) thay vì
  2 nút riêng, xem lý do ở §2.

---

## 2. Luồng chooser Nhà/Đất — logic + wording

### 2.1 Vì sao cần 1 màn chooser thay vì 2 nút riêng

User đã nêu: không muốn 2 nút tách biệt "Phong Thủy Nhà" và "Phong Thủy Đất"
ngay từ đầu, vì trước khi biết cách dùng, user chưa chắc phân biệt được 2 thứ
này khác nhau ra sao — cần app hỏi trước, lọc ý định, rồi mới dẫn đúng hướng.

### 2.2 Ngoại lệ — không chặn luồng Handoff đã có sẵn (chỉ áp dụng cho Đất)

`frontend/phongthuy/index.html` có cơ chế nhận `?heading=`/`lat`/`lng` (hoặc
`localStorage['tuvi_land_data']`) từ 1 nguồn ngoài (app điện thoại khác, chưa
rõ app nào — không có tài liệu nào khác trong repo nhắc tới). Khi có param này,
nghĩa là ý định "Đất" đã rõ từ trước khi vào trang — **chooser phải tự động bỏ
qua**, vào thẳng luồng Đất như hành vi hiện tại, không bắt user chọn lại.

Trang Nhà không có cơ chế tương tự — không cần xử lý ngoại lệ này cho Nhà.

**Không đổi cơ chế Handoff này** (banner "📱 Tìm thấy dữ liệu từ app điện thoại",
nút "✓ Dùng dữ liệu này") — chỉ thêm 1 điều kiện: có param → bỏ qua chooser.

### 2.3 Wording màn chooser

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

Không dùng chữ "Miễn Phí" ở màn này (xem §4).

### 2.4 Sau khi chọn "Nhà Ở" — đã đúng thứ tự sẵn, chỉ cần nối vào

Đọc lại `frontend/phongthuynha/index.html`, thứ tự màn hình hiện tại:

```
screen-hero → screen-buildingType → screen-sensor → screen-multifloor (nếu multi) → screen-ownerInfo → screen-analyzing → screen-result
```

`screen-buildingType` (dòng 116) đã hỏi loại nhà **trước** `screen-sensor`
(dòng 190, nơi giải thích/bật la bàn) — đúng thứ tự user muốn ("hỏi loại nhà
trước khi giải thích cách dùng la bàn"), **không cần đảo logic**. Sau khi chọn
"Nhà Ở" ở chooser, đi thẳng vào `screen-buildingType`, bỏ qua `screen-hero` cũ
(nội dung giới thiệu gộp vào màn chooser, tránh lặp giới thiệu 2 lần).

4 lựa chọn loại nhà hiện có: `single` (nhà phố/riêng), `multi` (nhiều lầu),
`apartment` (chung cư — có sub `balcony`/`door`), `condo`.

**Wording gợi ý cho bước hỏi loại nhà** (giữ đúng 4 lựa chọn đã có, chỉ chỉnh
giọng văn cho đồng nhất — trầm, rõ, bớt kiểu marketing "sci-fi"):

```
Nhà bạn thuộc loại nào?

🏠 Nhà phố / nhà riêng — 1 trệt, mặt tiền độc lập
🏢 Nhà nhiều tầng — có cầu thang trong nhà
🏬 Căn hộ chung cư — có ban công hoặc cửa chính hướng hành lang
🏙 Căn hộ cao tầng (condo)
```

### 2.5 Sau khi chọn "Đất Đai"

Vào thẳng `screen-map` của `phongthuy/index.html` (bỏ `screen-hero` cũ của
file này, lý do tương tự 2.4 — tránh giới thiệu app 2 lần).

### 2.6 Lưu ý kỹ thuật đã biết, KHÔNG thuộc scope brief này

`screen-sensor` (Nhà) chỉ có nút "▶ Bật La Bàn", **không có bước hiệu chỉnh
cảm biến điện thoại (calibration)** trước khi đo — hướng đo được có thể sai
nếu cảm biến chưa hiệu chỉnh. Ghi nhận để dev biết, brief này không xử lý.

---

## 3. Yêu cầu về theme (không phải spec màu — đó là việc ClaudeDesign)

Yêu cầu, không phải giải pháp:

- Đồng nhất cảm giác với `/app` (tông giấy-cổ, ấm, dùng `almanac.css` làm
  chuẩn tham khảo) — bỏ tông nền đen + neon tím hiện tại.
- **Lý do bắt buộc, không chỉ thẩm mỹ:** cả 2 trang Phong Thủy có rất nhiều
  đoạn văn bản dài (kết quả luận giải AI, giải thích Bát Trạch, loan đầu hình
  thế — `.result-prose p`, `#reading-content p`). Chữ sáng trên nền gần đen
  đọc đoạn dài mỏi mắt hơn hẳn chữ tối trên nền giấy sáng — nền giấy của
  `/app` vốn được chọn riêng cho việc đọc văn bản dài.
- Bỏ hiệu ứng glow/neon (box-shadow màu, gradient tím-đỏ-vàng) — không phải vì
  xấu/đẹp, mà vì nó củng cố cảm giác "app khác" mà user đã phàn nàn.

Chi tiết mã màu, font, spacing cụ thể: giao ClaudeDesign đối chiếu trực tiếp
`frontend/public/almanac.css` khi thực hiện.

---

## 4. Wording "Miễn Phí" — placeholder trung tính, không tự chốt giá

3 chỗ tìm thấy:
- `frontend/phongthuynha/index.html:89` — "Miễn phí · Không cần đăng ký"
- `frontend/phongthuy/index.html:126` — "Miễn phí xem điểm số · Báo cáo đầy đủ 300.000 ₫"
- `frontend/phongthuy/index.html:216` — nút "🗺 Bắt Đầu Ngay — Miễn Phí"

**Trạng thái thật ở backend (đã xác nhận):** `POST /api/land/geometry`,
`POST /api/land/analyze`, `POST /api/house/analyze` hiện **không có auth, không
có entitlement check, không nằm trong `products` catalog nào** — khác hẳn cơ
chế Tử Vi (8 câu hỏi, 1 free + 7 khóa bằng entitlement). Dòng "300.000 ₫" hiện
là text trang trí, không có gì enforce phía backend.

User xác nhận: **chưa nghĩ ra cách tính giá Phong Thủy sao cho hợp lý với Tử
Vi** — đây là quyết định sản phẩm chưa chốt, không phải lỗi chữ đơn thuần.
Đề xuất placeholder trung tính, không tự đặt số:

| Vị trí | Text cũ | Text mới (placeholder) |
|---|---|---|
| `phongthuynha:89` | "Miễn phí · Không cần đăng ký" | "Không cần đăng ký" |
| `phongthuy:126` | "Miễn phí xem điểm số · Báo cáo đầy đủ 300.000 ₫" | "Xem điểm số ngay · Báo cáo đầy đủ [giá sẽ công bố]" |
| `phongthuy:216` | "🗺 Bắt Đầu Ngay — Miễn Phí" | "🗺 Bắt Đầu Ngay" |

Khi giá Phong Thủy đã chốt (còn treo ở `SESSION_HANDOFF.md` §27.4), quay lại
thay placeholder bằng số thật + wire logic entitlement giống Tử Vi.

---

## 5. Việc KHÔNG nằm trong brief này

- Màu sắc/font/spacing/hiệu ứng cụ thể — việc của ClaudeDesign.
- Thiết kế lại cách đo la bàn (`screen-sensor`/`screen-heading`) — chỉ đổi
  wording/giọng văn.
- Thêm bước hiệu chỉnh cảm biến (calibration) — gap kỹ thuật riêng, cần bàn
  thêm nếu muốn xử lý.
- Đổi cơ chế Handoff (§2.2) — giữ nguyên logic, chỉ thêm điều kiện bypass
  chooser.
- Quyết định vai trò/tương lai của `/explore/` — user đã chọn giữ nguyên,
  chưa quyết định (§1.1d). Chỉ gỡ xung đột nhãn "Tử Vi" trùng lặp.
- Quyết định giá Phong Thủy Nhà/Đất — chỉ chuẩn bị wording placeholder.
- Đổi backend/route/entitlement — thuần UX logic + wording.

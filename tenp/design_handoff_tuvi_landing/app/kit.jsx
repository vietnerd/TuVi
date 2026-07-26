// kit.jsx — TỬ VI almanac UI kit: icons, seals, ornaments, data
// Exports to window at the bottom.

/* ---------------- Line icons (simple geometry only) ---------------- */
const I = {
  palm: (p={}) => (
    <svg viewBox="0 0 24 24" width={p.s||22} height={p.s||22} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <path d="M7 11V5.5a1.3 1.3 0 0 1 2.6 0V10"/><path d="M9.6 10V4.3a1.3 1.3 0 0 1 2.6 0V10"/>
      <path d="M12.2 10V5a1.3 1.3 0 0 1 2.6 0v6"/><path d="M14.8 11V7a1.3 1.3 0 0 1 2.6 0v6.5c0 3.6-2.4 6.5-6 6.5-2.2 0-3.7-.9-4.8-2.6L4 14.4a1.3 1.3 0 0 1 2.2-1.4l.8 1.1"/>
    </svg>
  ),
  face: (p={}) => (
    <svg viewBox="0 0 24 24" width={p.s||22} height={p.s||22} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <circle cx="12" cy="12" r="9"/><circle cx="9" cy="10" r="1"/><circle cx="15" cy="10" r="1"/><path d="M12 11v3"/><path d="M9.5 16c1.6 1.2 3.4 1.2 5 0"/>
    </svg>
  ),
  camera: (p={}) => (
    <svg viewBox="0 0 24 24" width={p.s||20} height={p.s||20} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <path d="M4 8h3l1.4-2h7.2L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.4"/>
    </svg>
  ),
  calendar: (p={}) => (
    <svg viewBox="0 0 24 24" width={p.s||20} height={p.s||20} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <rect x="3.5" y="5" width="17" height="16" rx="2.5"/><path d="M3.5 9.5h17M8 3v4M16 3v4"/><path d="M7.5 13h3v3h-3z" fill="currentColor" stroke="none"/>
    </svg>
  ),
  clock: (p={}) => (
    <svg viewBox="0 0 24 24" width={p.s||20} height={p.s||20} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.2 2"/>
    </svg>
  ),
  male: (p={}) => (
    <svg viewBox="0 0 24 24" width={p.s||18} height={p.s||18} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <circle cx="10" cy="14" r="5"/><path d="M14 10l5-5m0 0h-4m4 0v4"/>
    </svg>
  ),
  female: (p={}) => (
    <svg viewBox="0 0 24 24" width={p.s||18} height={p.s||18} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <circle cx="12" cy="9" r="5"/><path d="M12 14v7m-3-3h6"/>
    </svg>
  ),
  arrow: (p={}) => (
    <svg viewBox="0 0 24 24" width={p.s||18} height={p.s||18} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <path d="M5 12h14m-6-6l6 6-6 6"/>
    </svg>
  ),
  chevR: (p={}) => (
    <svg viewBox="0 0 24 24" width={p.s||16} height={p.s||16} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <path d="M9 5l7 7-7 7"/>
    </svg>
  ),
  chevD: (p={}) => (
    <svg viewBox="0 0 24 24" width={p.s||16} height={p.s||16} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <path d="M5 9l7 7 7-7"/>
    </svg>
  ),
  career: (p={}) => (
    <svg viewBox="0 0 24 24" width={p.s||18} height={p.s||18} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 12h18"/>
    </svg>
  ),
  heart: (p={}) => (
    <svg viewBox="0 0 24 24" width={p.s||18} height={p.s||18} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <path d="M12 20s-7-4.5-7-9.5A3.8 3.8 0 0 1 12 7a3.8 3.8 0 0 1 7 3.5C19 15.5 12 20 12 20z"/>
    </svg>
  ),
  health: (p={}) => (
    <svg viewBox="0 0 24 24" width={p.s||18} height={p.s||18} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <path d="M3 12h4l2-5 3 10 2-5h7"/>
    </svg>
  ),
  star: (p={}) => (
    <svg viewBox="0 0 24 24" width={p.s||18} height={p.s||18} fill="currentColor" {...p}>
      <path d="M12 2.5l2 6.2h6.5l-5.2 3.8 2 6.3-5.3-3.9-5.3 3.9 2-6.3L3.5 8.7H10z"/>
    </svg>
  ),
  scroll: (p={}) => (
    <svg viewBox="0 0 24 24" width={p.s||18} height={p.s||18} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <path d="M6 4h11a2 2 0 0 1 2 2v12a2 2 0 0 0 2 2H8a2 2 0 0 1-2-2V4z"/><path d="M6 4a2 2 0 0 0-2 2v1h2M9 9h7M9 13h7"/>
    </svg>
  ),
  speaker: (p={}) => (
    <svg viewBox="0 0 24 24" width={p.s||18} height={p.s||18} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7"/>
    </svg>
  ),
  download: (p={}) => (
    <svg viewBox="0 0 24 24" width={p.s||18} height={p.s||18} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <path d="M12 4v10m0 0l-4-4m4 4l4-4M5 19h14"/>
    </svg>
  ),
};

/* ---------------- Detailed palm & face illustrations (home) ---------------- */
function PalmArt({ size = 104 }) {
  return (
    <svg width={size} height={size * 1.2} viewBox="0 0 120 144" fill="none" aria-hidden="true">
      {/* hand silhouette */}
      <g fill="var(--red)">
        <rect x="40" y="22" width="13" height="46" rx="6.5" />
        <rect x="55" y="13" width="13" height="55" rx="6.5" />
        <rect x="70" y="19" width="13" height="49" rx="6.5" />
        <rect x="85" y="29" width="12" height="39" rx="6" />
        <rect x="15" y="64" width="13" height="33" rx="6.5" transform="rotate(-38 21 80)" />
        <rect x="33" y="56" width="64" height="68" rx="22" />
      </g>
      {/* palm lines */}
      <g stroke="var(--gold-soft)" strokeWidth="2.2" strokeLinecap="round" fill="none" opacity="0.92">
        <path d="M43 80 q24 9 47 2" />
        <path d="M43 95 q26 11 42 5" />
        <path d="M60 88 q-5 22 -9 32" />
        <path d="M82 80 q-3 24 -14 38" />
      </g>
      {/* AI tags */}
      {[[51, 84], [74, 98], [60, 112]].map(([x, y], i) => (
        <g key={i}>
          <rect x={x - 11} y={y - 8} width="22" height="14" rx="3.5" fill="var(--gold-soft)" />
          <text x={x} y={y + 2.5} textAnchor="middle" fontSize="8.5" fontWeight="800" fontFamily="var(--font-ui)" fill="var(--red-dark)">AI</text>
        </g>
      ))}
    </svg>
  );
}
function FaceArt({ size = 104 }) {
  const dots = [];
  for (let r = 0; r < 6; r++) for (let c = 0; c < 5; c++) {
    const x = 60 + (c - 2) * 15, y = 36 + r * 17;
    const dx = (x - 60) / 38, dy = (y - 72) / 46;
    if (dx * dx + dy * dy <= 0.82) dots.push([x, y]);
  }
  return (
    <svg width={size} height={size * 1.2} viewBox="0 0 120 144" fill="none" aria-hidden="true">
      <ellipse cx="60" cy="72" rx="40" ry="48" fill="color-mix(in srgb, var(--red) 14%, var(--card))" stroke="var(--red)" strokeWidth="2.6" />
      {/* mesh */}
      <g stroke="var(--gold-line)" strokeWidth="1" opacity="0.55">
        <line x1="60" y1="28" x2="60" y2="118" />
        <line x1="26" y1="56" x2="94" y2="56" />
        <line x1="24" y1="88" x2="96" y2="88" />
      </g>
      {dots.map(([x, y], i) => <circle key={i} cx={x} cy={y} r="1.7" fill="var(--gold)" opacity="0.85" />)}
      {/* features */}
      <g stroke="var(--red)" strokeWidth="2.4" strokeLinecap="round" fill="none">
        <path d="M44 66 q7 -6 14 0" />
        <path d="M62 66 q7 -6 14 0" />
        <path d="M60 70 v12 l-5 5" />
        <path d="M49 96 q11 8 22 0" />
      </g>
    </svg>
  );
}

/* ---------------- Coin-seal Cung icon ---------------- */
function Seal({ han, lg, red }) {
  return (
    <span className={"seal" + (lg ? " lg" : "") + (red ? " red" : "")}>
      <span className="seal-han">{han}</span>
    </span>
  );
}

/* ---------------- Cloud watermark (simple shapes) ---------------- */
function Cloud({ style }) {
  return (
    <svg className="cloud-wm" style={style} width="120" height="56" viewBox="0 0 120 56" fill="currentColor" aria-hidden="true">
      <circle cx="34" cy="34" r="16"/><circle cx="58" cy="26" r="20"/><circle cx="84" cy="34" r="15"/>
      <rect x="30" y="34" width="60" height="16" rx="8"/>
    </svg>
  );
}

/* ---------------- Tear-off binding strip ---------------- */
function TearStrip() {
  return (
    <div className="tear-strip">
      {Array.from({ length: 7 }).map((_, i) => <span key={i} className="tear-hole" />)}
    </div>
  );
}

/* ---------------- Progress steps ---------------- */
function Steps({ current }) {
  // current: 1=palm 2=face 3=info
  const labels = [1, 2, 3];
  return (
    <div className="steps">
      {labels.map((n, i) => (
        <React.Fragment key={n}>
          <span className={"step-dot " + (current > n ? "done" : current === n ? "on" : "")}>{n}</span>
          {i < labels.length - 1 && <span className={"step-line " + (current > n ? "fill" : "")} />}
        </React.Fragment>
      ))}
    </div>
  );
}

/* ---------------- Ornamental corners wrapper ---------------- */
function Corners() {
  return (<><span className="corner tl"/><span className="corner tr"/><span className="corner bl"/><span className="corner br"/></>);
}

function Flourish() {
  return <div className="divider-flourish"><span className="diamond" /></div>;
}

/* ---------------- 12 Cung data ---------------- */
const CUNG = [
  { name: "Mệnh",      han: "命", branch: "Tỵ",   stars: [["Tử Vi","major"],["Thiên Phủ","major"]], role: "menh" },
  { name: "Phụ Mẫu",   han: "父", branch: "Ngọ",  stars: [["Thái Dương","major"],["Văn Xương",""]] },
  { name: "Phúc Đức",  han: "福", branch: "Mùi",  stars: [["Vũ Khúc","major"],["Tả Phụ",""]] },
  { name: "Điền Trạch",han: "田", branch: "Thân", stars: [["Thiên Đồng","major"],["Hữu Bật",""]] },
  { name: "Quan Lộc",  han: "官", branch: "Thìn", stars: [["Liêm Trinh","major"],["Thiên Khôi",""]] },
  { name: "Nô Bộc",    han: "僕", branch: "Dậu",  stars: [["Cự Môn","major"]] },
  { name: "Thiên Di",  han: "遷", branch: "Mão",  stars: [["Thái Âm","major"],["Văn Khúc",""]] },
  { name: "Tật Ách",   han: "疾", branch: "Tuất", stars: [["Thiên Lương","major"]] },
  { name: "Tài Bạch",  han: "財", branch: "Dần",  stars: [["Tham Lang","major"],["Lộc Tồn",""]], role: "than" },
  { name: "Tử Tức",    han: "子", branch: "Sửu",  stars: [["Thiên Tướng","major"]] },
  { name: "Phu Thê",   han: "妻", branch: "Tý",   stars: [["Thất Sát","major"],["Hồng Loan",""]] },
  { name: "Huynh Đệ",  han: "兄", branch: "Hợi",  stars: [["Phá Quân","major"],["Thiên Mã",""]] },
];

const CAN_GIO = [
  "Tý","Sửu","Sửu","Dần","Dần","Mão","Mão","Thìn","Thìn","Tỵ","Tỵ","Ngọ",
  "Ngọ","Mùi","Mùi","Thân","Thân","Dậu","Dậu","Tuất","Tuất","Hợi","Hợi","Tý"
];

/* ---------------- Reading sections (sample) ---------------- */
const READING = [
  { id: "tongquan", title: "Tổng Quan Mệnh Cục", icon: "star",
    short: "Mệnh an tại cung Tỵ, có Tử Vi cùng Thiên Phủ tọa thủ — cách cục đế vương, bản tính cương nghị mà nhân hậu, suốt đời được quý nhân nâng đỡ.",
    full: "Mệnh an tại cung Tỵ, có **Tử Vi** cùng **Thiên Phủ** đồng cung — đây là cách *\"Tử Phủ triều viên\"*, một trong những cách cục quý hiển bậc nhất của Tử Vi Đẩu Số.\n\nBản tính cương nghị mà nhân hậu, có khí chất lãnh đạo bẩm sinh, đi đến đâu cũng dễ được người kính trọng. Trung niên về sau công danh hiển đạt, tài lộc dồi dào.\n\n*Ngũ Hành Cục: Thủy Nhị Cục — chủ về trí tuệ linh hoạt, thích ứng nhanh, nhưng cần giữ vững lập trường.*" },
  { id: "sunghiep", title: "Sự Nghiệp & Tài Lộc", icon: "career",
    short: "Cung Quan Lộc có Liêm Trinh — hợp con đường quản lý, kinh doanh. Tài Bạch hội Tham Lang, Lộc Tồn, tiền tài đến từ nhiều nguồn, hậu vận sung túc.",
    full: "Cung Quan Lộc có **Liêm Trinh** hội cùng **Thiên Khôi** — rất hợp con đường quản lý, hành chính hoặc kinh doanh tự chủ. Tuổi 32–45 là giai đoạn sự nghiệp bứt phá mạnh nhất.\n\nCung Tài Bạch (cũng là cung Thân) có **Tham Lang** và **Lộc Tồn** chiếu — tiền tài đến từ nhiều nguồn, giỏi nắm bắt cơ hội. Nên đầu tư dài hạn, tránh đầu cơ nóng vội.\n\n- **Nghề hợp:** quản trị, tài chính, sáng tạo nội dung\n- **Năm tài lộc vượng:** 2027, 2029" },
  { id: "tinhduyen", title: "Tình Duyên & Gia Đạo", icon: "heart",
    short: "Phu Thê có Thất Sát, Hồng Loan — hôn nhân muộn nhưng bền chặt, bạn đời có chí khí. Gia đạo trung hậu, con cái hiếu thuận.",
    full: "Cung Phu Thê an tại Tý, có **Thất Sát** và **Hồng Loan** — đường tình duyên đến muộn hơn người, nhưng một khi đã định thì rất bền chặt. Bạn đời là người có cá tính mạnh, chí khí và biết vun vén.\n\nGia đạo trung hậu, **Tử Tức** có Thiên Tướng tọa thủ — con cái thông minh, hiếu thuận, về sau là chỗ dựa vững vàng.\n\n*Lưu ý: nên tránh kết hôn vào năm xung tuổi để gia đạo thuận hòa.*" },
  { id: "suckhoe", title: "Sức Khỏe & Hạn Vận", icon: "health",
    short: "Tật Ách có Thiên Lương hộ mệnh — sức khỏe nhìn chung tốt, ít bệnh nặng. Cần chú ý tỳ vị và giữ tinh thần an định ở tuổi trung niên.",
    full: "Cung Tật Ách có **Thiên Lương** — sao \"lão nhân tinh\" hộ mệnh, sức khỏe nhìn chung vững vàng, gặp dữ hóa lành. Tuy nhiên cần chú ý hệ tiêu hóa (tỳ vị) và gan.\n\nĐại hạn 34–43 hơi nhiều biến động, nên giữ tâm thái an định, tránh lao lực quá độ.\n\n*Hóa giải: năng vận động, ăn uống điều độ, mỗi sáng tĩnh tâm thiền định 10 phút.*" },
  { id: "loikhuyen", title: "Lời Khuyên Hóa Giải", icon: "scroll",
    short: "Giữ chữ Tín và lòng kiên định là chìa khóa mở vận. Hướng tốt: Đông Nam. Màu hợp mệnh: vàng kim, nâu đất. Số may mắn: 1, 6, 8.",
    full: "Cuộc đời thân chủ vốn có cách cục quý hiển, chỉ cần giữ vững hai chữ **Tín** và **Kiên Định** thì vận trình hanh thông, công danh tự đến.\n\n- **Hướng cát:** Đông Nam\n- **Màu hợp mệnh:** vàng kim, nâu đất\n- **Số may mắn:** 1, 6, 8\n- **Vật phẩm phong thủy:** ngọc bội, tỳ hưu\n\n*\"Đức năng thắng số\" — gieo nhân lành, tích phúc đức thì mọi hung tinh đều có thể hóa giải.*" },
];

const LOADING_MSGS = [
  "Đại sư đang chiếu tướng bản mệnh…",
  "Giải mã các vì sao trong Cung Mệnh…",
  "Luận tương tác Cung Thân và chính tinh…",
  "Phối hợp chỉ tay với lá số Tử Vi…",
  "Chiết tính vận hạn theo Ngũ Hành Cục…",
  "Sắp xếp lời khuyên hóa giải vận số…",
  "Hoàn thiện bài luận giải cho thân chủ…",
];

Object.assign(window, {
  I, Seal, Cloud, TearStrip, Steps, Corners, Flourish,
  CUNG, CAN_GIO, READING, LOADING_MSGS,
});

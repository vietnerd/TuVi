// screens2.jsx — chart, reading, home
const { useState: useState2, useEffect: useEffect2 } = React;

/* ===== Home / almanac cover ===== */
function HomeScreen({ onStart }) {
  const today = new Date();
  const dayName = ["Chủ Nhật","Thứ Hai","Thứ Ba","Thứ Tư","Thứ Năm","Thứ Sáu","Thứ Bảy"][today.getDay()];
  return (
    <div className="scene" style={{ paddingTop: 62 }}>
      {/* almanac cover: hero illustration + title */}
      <div className="gold-frame cover-frame">
        <Corners />
        <div className="hero">
          <img className="hero-img" src="app/img/hero.png" alt="Lịch Vạn Niên Tử Vi" />
          <span className="hero-tag">★ Lịch Vạn Niên · Tử Vi ★</span>
          <div className="hero-fade" />
        </div>
        <div className="cover-body">
          <h1 className="display" style={{ fontSize: 37, lineHeight: 1.02, margin: "0 0 1px" }}>
            QUÉT &amp; <span className="accent">GIẢI MÃ</span>
          </h1>
          <h1 className="display" style={{ fontSize: 27, lineHeight: 1, color: "var(--ink)", margin: "0 0 9px" }}>NHÂN TƯỚNG</h1>
          <p className="subtitle-en" style={{ fontSize: 14 }}>Scan &amp; Unlock Your Destiny</p>
          <div style={{ marginTop: 11 }}><Flourish /></div>
          <p className="note" style={{ marginTop: 10 }}>
            Hôm nay · {dayName}, ngày {today.getDate()}/{today.getMonth()+1} — Ngày Hoàng Đạo, vạn sự hanh thông
          </p>
        </div>
      </div>

      {/* two feature cards */}
      <div className="feature-row">
        <div className="feature">
          <div className="feature-head"><I.palm s={15}/> CHỈ TAY AI</div>
          <div className="feature-img"><img src="app/img/palm.png" alt="Chỉ tay AI" /></div>
          <p className="note" style={{ fontSize:11, marginTop:9 }}>Phân tích đường chỉ tay &amp; vân tay vận mệnh</p>
        </div>
        <div className="feature">
          <div className="feature-head"><I.face s={15}/> KHUÔN MẶT AI</div>
          <div className="feature-img"><img src="app/img/face.png" alt="Khuôn mặt AI" /></div>
          <p className="note" style={{ fontSize:11, marginTop:9 }}>Luận tướng pháp ngũ quan &amp; thần thái</p>
        </div>
      </div>

      <button className="btn btn-primary" style={{ marginTop: 18 }} onClick={onStart}>
        <I.star s={16}/> Bắt Đầu Khai Mở Vận Mệnh <I.arrow s={18}/>
      </button>
      <p className="note" style={{ marginTop: 12 }}>Chỉ tay · Coi tướng · Tử Vi Đẩu Số — luận giải bằng AI</p>
    </div>
  );
}

/* ===== Tử Vi chart ===== */
function ChartScreen({ birth, onReading }) {
  const dob = birth.date ? `${pad(birth.date.d)}/${pad(birth.date.m)}/${birth.date.y}` : "—";
  return (
    <div className="scene">
      <div style={{ textAlign:"center", marginBottom:16 }}>
        <span className="kicker" style={{ justifyContent:"center" }}>Lá Số Tử Vi Đẩu Số</span>
        <h2 className="display" style={{ fontSize:26, margin:"8px 0 2px" }}>Thiên Bàn Mệnh Số</h2>
        <p className="note">{birth.gender==="female"?"Nữ mệnh":"Nam mệnh"} · {dob} · Giờ {birth.hour!=null?CANH[birth.hour][0]:"—"}</p>
      </div>

      {/* summary */}
      <div className="card-cream framed" style={{ padding:16, marginBottom:14 }}>
        <div className="summary-grid">
          <div className="summary-stat"><div className="lbl">Bản mệnh</div><div className="val">Hải Trung Kim</div></div>
          <div className="summary-stat"><div className="lbl">Ngũ hành cục</div><div className="val">Thủy Nhị Cục</div></div>
        </div>
        <div className="hairline" style={{ margin:"14px 0" }} />
        <div style={{ display:"flex", gap:14 }}>
          <div style={{ display:"flex", alignItems:"center", gap:8 }}><Seal han="命" /><div><div className="lbl" style={{ fontSize:10, color:"var(--ink-soft)" }}>Cung Mệnh</div><div style={{ fontFamily:"var(--font-display)", fontWeight:700, color:"var(--red)", fontSize:14 }}>Tỵ · Tử Vi</div></div></div>
          <div style={{ display:"flex", alignItems:"center", gap:8 }}><Seal han="身" red /><div><div className="lbl" style={{ fontSize:10, color:"var(--ink-soft)" }}>Cung Thân</div><div style={{ fontFamily:"var(--font-display)", fontWeight:700, color:"var(--red)", fontSize:14 }}>Dần · Tham Lang</div></div></div>
        </div>
      </div>

      <p className="field-label" style={{ marginBottom:8 }}>Mười Hai Cung</p>
      <div className="laso">
        <div className="laso-center">
          <Seal han="紫" lg />
          <div style={{ fontFamily:"var(--font-display)", fontWeight:800, color:"var(--red)", fontSize:15, marginTop:4 }}>Tử Vi</div>
          <div className="note" style={{ fontSize:9.5, lineHeight:1.4 }}>Thủy Nhị Cục<br/>Mệnh chủ: Tham Lang<br/>Thân chủ: Văn Xương</div>
        </div>
        {CUNG.map((c, i) => (
          <div key={i} className={"cung " + (c.role || "")} onClick={() => {}}>
            {c.role==="menh" && <span className="cung-badge menh">MỆNH</span>}
            {c.role==="than" && <span className="cung-badge than">THÂN</span>}
            <div className="cung-top">
              <Seal han={c.han} />
              <span className="cung-branch">{c.branch}</span>
            </div>
            <div className="cung-name" style={{ marginTop:4 }}>{c.name}</div>
            <div className="cung-stars">
              {c.stars.slice(0,2).map(([s, t], j) => <span key={j} className={"cung-star " + (t==="major"?"major":"")}>{s}</span>)}
            </div>
          </div>
        ))}
      </div>

      <button className="btn btn-primary" style={{ marginTop:18 }} onClick={onReading}>
        <I.scroll s={18}/> Xem Luận Giải Vận Mệnh <I.arrow s={18}/>
      </button>
      <p className="note" style={{ marginTop:10 }}>Chạm vào mỗi cung để xem chi tiết các sao</p>
    </div>
  );
}

/* ===== Reading result ===== */
function ReadingScreen({ onBack }) {
  const [open, setOpen] = useState2({});
  return (
    <div className="scene">
      <div style={{ textAlign:"center", marginBottom:18 }}>
        <span className="kicker" style={{ justifyContent:"center" }}>Kết Quả AI Tổng Hợp</span>
        <h2 className="display" style={{ fontSize:25, margin:"8px 0 2px" }}>Luận Giải Vận Mệnh</h2>
        <p className="subtitle-en" style={{ fontSize:13 }}>Your complete destiny reading</p>
      </div>

      <div style={{ display:"flex", flexDirection:"column", gap:14 }}>
        {READING.map((r) => {
          const Icon = I[r.icon] || I.star;
          const isOpen = open[r.id];
          return (
            <div key={r.id} className="card-cream read-card" style={{ padding:16 }}>
              <div className="read-head">
                <span className="seal red"><Icon s={13} /></span>
                <span className="pill" style={{ fontSize:13, padding:"6px 13px" }}>{r.title}</span>
              </div>
              {isOpen
                ? <div className="prose" dangerouslySetInnerHTML={{ __html: window.marked ? marked.parse(r.full) : r.full }} />
                : <div className="read-body"><p>{r.short}</p></div>}
              <span className="read-more" onClick={() => setOpen(o => ({ ...o, [r.id]: !o[r.id] }))}>
                {isOpen ? "Thu gọn" : "Xem thêm"} {isOpen ? <I.chevD s={13}/> : <I.chevR s={13}/>}
              </span>
            </div>
          );
        })}
      </div>

      <div style={{ margin:"22px 0 14px" }}><Flourish /></div>

      {/* audio + pdf */}
      <div style={{ display:"flex", flexDirection:"column", gap:10 }}>
        <button className="btn btn-gold btn-sm"><I.speaker s={18}/> Nghe bản audio luận giải</button>
        <button className="btn btn-ghost btn-sm"><I.download s={18}/> Tải xuống bản PDF</button>
      </div>

      {/* official version / payment */}
      <div className="card-cream" style={{ padding:16, marginTop:18, textAlign:"center" }}>
        <p className="note" style={{ marginBottom:12 }}>— Nhận bản luận giải chính thức đầy đủ —<br/>audio giọng đại sư · PDF trang trí · luận chi tiết 10 năm</p>
        <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:10 }}>
          <button className="btn btn-primary btn-sm">Stripe · $9.99</button>
          <button className="btn btn-primary btn-sm" style={{ background:"linear-gradient(180deg,#1a78ff,#0058d8)", color:"#fff", borderColor:"#0a4fb0", boxShadow:"0 3px 0 #073d88" }}>ZaloPay · 99k</button>
        </div>
      </div>

      <button className="btn btn-ghost btn-sm" style={{ marginTop:16 }} onClick={onBack}>← Quay lại lá số</button>
    </div>
  );
}

/* ===== Reading loading overlay ===== */
function ReadingLoader() {
  const [i, setI] = useState2(0);
  useEffect2(() => { const t = setInterval(() => setI(x => (x + 1) % LOADING_MSGS.length), 1400); return () => clearInterval(t); }, []);
  return (
    <div className="scene" style={{ display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center", minHeight:"100%" }}>
      <div className="seal lg" style={{ width:72, height:72, animation:"guidePulse 1.6s ease-in-out infinite" }}><span className="seal-han" style={{ fontSize:34 }}>占</span></div>
      <div style={{ width:"70%", height:4, borderRadius:99, background:"var(--card-edge)", overflow:"hidden", margin:"26px 0 16px" }}>
        <div style={{ height:"100%", background:"linear-gradient(90deg,var(--gold),var(--red))", animation:"fillBar 4.5s linear forwards" }} />
      </div>
      <p style={{ fontFamily:"var(--font-display)", color:"var(--red)", fontSize:15, fontWeight:700, textAlign:"center", minHeight:40 }}>{LOADING_MSGS[i]}</p>
      <p className="note">Đại sư đang chiêm nghiệm — xin giữ tâm an tĩnh</p>
      <style>{`@keyframes fillBar{from{width:0}to{width:100%}}`}</style>
    </div>
  );
}

Object.assign(window, { HomeScreen, ChartScreen, ReadingScreen, ReadingLoader });

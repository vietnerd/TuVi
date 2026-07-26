// screens.jsx — TỬ VI almanac screens
const { useState, useEffect, useRef } = React;

/* ===== Scan overlays (simple lines/dots, echoing the mockup) ===== */
function PalmOverlay() {
  return (
    <svg className="vp-art" viewBox="0 0 200 250" preserveAspectRatio="xMidYMid meet"
         style={{ position:"absolute", inset:0, width:"100%", height:"100%" }}>
      <path className="palm-line" d="M55 95 q40 18 92 8" />
      <path className="palm-line" d="M58 120 q46 26 86 12" />
      <path className="palm-line" d="M70 150 q34 30 30 70" />
      <path className="palm-line" d="M150 95 q-6 60 -28 92" />
      {[["心",70,108],["智",92,135],["命",128,150]].map(([t,x,y],i)=>(
        <g key={i}>
          <rect className="ai-tag-bg" x={x-12} y={y-9} width="24" height="14" rx="3" />
          <text className="ai-tag" x={x} y={y+1} textAnchor="middle">AI</text>
        </g>
      ))}
    </svg>
  );
}
function FaceOverlay() {
  const cols = 5, rows = 6, pts = [];
  for (let r=0;r<rows;r++) for (let c=0;c<cols;c++){
    const cx = 100 + (c-(cols-1)/2)*22;
    const cy = 70 + r*26;
    const inset = Math.abs(c-(cols-1)/2) <= (r<2||r>4 ? 1 : 2);
    if (inset) pts.push([cx,cy]);
  }
  return (
    <svg className="vp-art" viewBox="0 0 200 250" preserveAspectRatio="xMidYMid meet"
         style={{ position:"absolute", inset:0, width:"100%", height:"100%" }}>
      {pts.map(([x,y],i)=> i>0 && i%5!==0 ? <line key={"l"+i} className="mesh-line" x1={pts[i-1][0]} y1={pts[i-1][1]} x2={x} y2={y}/> : null)}
      <path className="mesh-line" d="M100 60 V200 M70 90 H130 M66 150 H134" />
      {pts.map(([x,y],i)=><circle key={i} className="mesh-dot" cx={x} cy={y} r="1.7"/>)}
    </svg>
  );
}

/* ===== Reusable scan screen (palm + face) ===== */
function ScanScreen({ step, kind, kicker, title, han, captions, onNext }) {
  const [phase, setPhase] = useState("idle"); // idle | live | scanning | done
  const [cap, setCap] = useState(0);
  const timers = useRef([]);

  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  function startCam() { setPhase("live"); }
  function capture() {
    setPhase("scanning"); setCap(0);
    const ci = setInterval(() => setCap(c => (c + 1) % captions.length), 1100);
    timers.current.push(setTimeout(() => { clearInterval(ci); setPhase("done"); }, 3300));
  }

  return (
    <div className="scene">
      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:18 }}>
        <span className="kicker">Bước {step} / 3</span>
        <Steps current={step} />
      </div>

      <h2 className="display" style={{ fontSize:25, marginBottom:4 }}>{title}</h2>
      <p className="subtitle-en" style={{ fontSize:13, marginBottom:16 }}>
        {kind==="hand" ? "Scan your palm lines" : "Scan your facial features"}
      </p>

      <div className="gold-frame" style={{ padding:6, marginBottom:18 }}>
        <Corners />
        <div className="viewport">
          <div className="vp-grid" />
          {(phase==="live"||phase==="scanning") && (kind==="hand" ? <PalmOverlay/> : <FaceOverlay/>)}
          <div className={"guide "+kind} />
          <div className="vp-vignette" />
          {phase==="idle" && (
            <div style={{ position:"absolute", inset:0, display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center", gap:12, color:"var(--gold-soft)" }}>
              {kind==="hand" ? <I.palm s={46}/> : <I.face s={46}/>}
              <span style={{ fontFamily:"var(--font-ui)", fontSize:12, letterSpacing:".14em", textTransform:"uppercase", opacity:.85 }}>
                {kind==="hand" ? "Đặt bàn tay vào khung" : "Đưa khuôn mặt vào khung"}
              </span>
            </div>
          )}
          {phase==="live" && <div className="vp-label"><span className="dot"/>Live · {kind==="hand"?"Camera sau":"Camera trước"}</div>}
          {phase==="scanning" && (
            <div className="scan-overlay">
              <div className="scan-bar" />
              <div className="scan-caption">{captions[cap]}</div>
            </div>
          )}
          {phase==="done" && (
            <div style={{ position:"absolute", inset:0, display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center", gap:10, background:"rgba(20,12,6,.55)" }}>
              <span className="seal lg"><span className="seal-han">{han}</span></span>
              <span style={{ fontFamily:"var(--font-display)", color:"var(--gold-soft)", fontSize:16, fontWeight:700 }}>Hoàn tất truy quét</span>
            </div>
          )}
        </div>
      </div>

      {phase==="idle" && <button className="btn btn-ghost" onClick={startCam}><I.camera s={18}/> Bật máy ảnh</button>}
      {phase==="live" && <button className="btn btn-primary" onClick={capture}><I.camera s={18}/> Chụp & Truy Quét</button>}
      {phase==="scanning" && <button className="btn btn-primary" disabled>Đang phân tích…</button>}
      {phase==="done" && (
        <button className="btn btn-primary" onClick={onNext}>
          {step===1 ? "Tiếp tục — Quét khuôn mặt" : "Nhập ngày sinh để lập lá số"} <I.arrow s={18}/>
        </button>
      )}
    </div>
  );
}

/* ===== Wheel picker ===== */
function Wheel({ items, value, onChange, render }) {
  const ref = useRef();
  const settle = useRef(null);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const id = requestAnimationFrame(() => { el.scrollTop = value * 36; });
    return () => cancelAnimationFrame(id);
  }, []);
  function onScroll() {
    clearTimeout(settle.current);
    settle.current = setTimeout(() => {
      const idx = Math.max(0, Math.min(items.length - 1, Math.round(ref.current.scrollTop / 36)));
      ref.current.scrollTo({ top: idx * 36, behavior: "smooth" });
      if (idx !== value) onChange(idx);
    }, 90);
  }
  return (
    <div className="wheel" ref={ref} onScroll={onScroll}>
      <div className="wheel-pad" />
      {items.map((it, i) => (
        <div key={i} className={"wheel-item " + (i === value ? "sel" : "")}>{render ? render(it) : it}</div>
      ))}
      <div className="wheel-pad" />
    </div>
  );
}

/* ===== Date modal (DOB popper) ===== */
function DateModal({ value, onClose, onSave }) {
  const years = []; for (let y = 2010; y >= 1940; y--) years.push(y);
  const months = Array.from({ length: 12 }, (_, i) => i + 1);
  const [d, setD] = useState(value.d - 1);
  const [m, setM] = useState(value.m - 1);
  const [y, setY] = useState(years.indexOf(value.y) < 0 ? 20 : years.indexOf(value.y));
  const dim = new Date(years[y], m + 1, 0).getDate();
  const days = Array.from({ length: dim }, (_, i) => i + 1);
  const dd = Math.min(d, dim - 1);
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-sheet" onClick={e => e.stopPropagation()}>
        <div className="modal-grip" />
        <div style={{ textAlign:"center", marginBottom:10 }}>
          <span className="kicker">Chọn ngày sinh</span>
          <p className="display" style={{ fontSize:18, marginTop:6 }}>Ngày · Tháng · Năm</p>
        </div>
        <div className="wheels">
          <div><div className="wheel-cap">Ngày</div><Wheel items={days} value={dd} onChange={setD} /></div>
          <div><div className="wheel-cap">Tháng</div><Wheel items={months} value={m} onChange={setM} /></div>
          <div><div className="wheel-cap">Năm</div><Wheel items={years} value={y} onChange={setY} /></div>
          <div className="wheel-window" />
        </div>
        <button className="btn btn-primary" style={{ marginTop:12 }}
          onClick={() => onSave({ d: days[dd], m: months[m], y: years[y] })}>
          Xác nhận
        </button>
      </div>
    </div>
  );
}

/* ===== Hour modal (12 canh giờ) ===== */
const CANH = [
  ["Tý","23–01"],["Sửu","01–03"],["Dần","03–05"],["Mão","05–07"],
  ["Thìn","07–09"],["Tỵ","09–11"],["Ngọ","11–13"],["Mùi","13–15"],
  ["Thân","15–17"],["Dậu","17–19"],["Tuất","19–21"],["Hợi","21–23"],
];
function HourModal({ value, onClose, onSave }) {
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-sheet" onClick={e => e.stopPropagation()}>
        <div className="modal-grip" />
        <div style={{ textAlign:"center", marginBottom:14 }}>
          <span className="kicker">Chọn giờ sinh</span>
          <p className="display" style={{ fontSize:18, marginTop:6 }}>Mười Hai Canh Giờ</p>
        </div>
        <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr 1fr", gap:9 }}>
          {CANH.map((c, i) => (
            <button key={i} className={"gender-opt"} style={{ flexDirection:"column", gap:2, padding:"11px 4px",
              ...(i===value ? { borderColor:"var(--gold-line)", color:"var(--red)", background:"color-mix(in srgb,var(--gold) 12%, var(--card))", boxShadow:"0 0 0 3px color-mix(in srgb,var(--gold) 16%, transparent)" } : {}) }}
              onClick={() => onSave(i)}>
              <span style={{ fontSize:16 }}>{c[0]}</span>
              <span style={{ fontSize:10, color:"var(--ink-soft)", fontFamily:"var(--font-ui)", fontWeight:500 }}>{c[1]}h</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ===== Info screen ===== */
function InfoScreen({ birth, setBirth, onSubmit }) {
  const [modal, setModal] = useState(null); // 'date' | 'hour'
  const dateStr = birth.date ? `${pad(birth.date.d)} / ${pad(birth.date.m)} / ${birth.date.y}` : null;
  const ready = birth.date && birth.hour != null && birth.gender;
  return (
    <div className="scene">
      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:18 }}>
        <span className="kicker">Bước 3 / 3</span>
        <Steps current={3} />
      </div>
      <h2 className="display" style={{ fontSize:25, marginBottom:4 }}>An Sao Lập Số</h2>
      <p className="subtitle-en" style={{ fontSize:13, marginBottom:20 }}>Enter your birth details</p>

      <label className="field-label">Ngày sinh (dương lịch)</label>
      <button className={"field " + (dateStr ? "" : "placeholder") + (modal==="date"?" active":"")} onClick={() => setModal("date")} style={{ marginBottom:18 }}>
        <span>{dateStr || "Chạm để chọn ngày sinh"}</span>
        <span className="field-ico"><I.calendar s={20} /></span>
      </button>

      <label className="field-label">Giờ sinh</label>
      <button className={"field " + (birth.hour!=null ? "" : "placeholder") + (modal==="hour"?" active":"")} onClick={() => setModal("hour")} style={{ marginBottom:18 }}>
        <span>{birth.hour!=null ? `Giờ ${CANH[birth.hour][0]} · ${CANH[birth.hour][1]}h` : "Chạm để chọn canh giờ"}</span>
        <span className="field-ico"><I.clock s={20} /></span>
      </button>

      <label className="field-label">Giới tính</label>
      <div className="gender-grid" style={{ marginBottom:26 }}>
        <button className={"gender-opt " + (birth.gender==="male"?"sel":"")} onClick={() => setBirth(b => ({ ...b, gender:"male" }))}>
          <span className="g-ico"><I.male s={18}/></span> Nam
        </button>
        <button className={"gender-opt " + (birth.gender==="female"?"sel":"")} onClick={() => setBirth(b => ({ ...b, gender:"female" }))}>
          <span className="g-ico"><I.female s={18}/></span> Nữ
        </button>
      </div>

      <button className="btn btn-primary" disabled={!ready} onClick={onSubmit}>
        <I.star s={16}/> Xem Lá Số Tử Vi
      </button>
      <p className="note" style={{ marginTop:12 }}>Lá số được lập theo Tử Vi Đẩu Số · iztro</p>

      {modal==="date" && <DateModal value={birth.date || { d:15, m:5, y:1990 }} onClose={() => setModal(null)} onSave={v => { setBirth(b => ({ ...b, date:v })); setModal(null); }} />}
      {modal==="hour" && <HourModal value={birth.hour ?? 4} onClose={() => setModal(null)} onSave={i => { setBirth(b => ({ ...b, hour:i })); setModal(null); }} />}
    </div>
  );
}
function pad(n){ return String(n).padStart(2,"0"); }

Object.assign(window, { ScanScreen, InfoScreen, Wheel, DateModal, HourModal, PalmOverlay, FaceOverlay, pad, CANH });

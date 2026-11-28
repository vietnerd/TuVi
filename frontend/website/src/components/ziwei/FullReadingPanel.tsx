import { useState, useEffect, useRef } from "react";
import DOMPurify from "dompurify";

interface Props {
  reading?: string;
  open?: boolean;
  onClose?: () => void;
  name?: string;
  date?: string;
  gender?: string;
}

// Shared allowlist for AI markdown output — the regex conversions below pass
// any literal HTML in the AI's own text straight through (a `<script>` or
// `<img onerror=...>` in the reading would otherwise run as-is once inserted
// via dangerouslySetInnerHTML/innerHTML). Used for both the on-screen panel
// and the PDF export so neither can drift out of sync on what's safe.
const SAFE_MD_TAGS = ['p','br','h1','h2','h3','h4','strong','em','b','i','ul','ol','li','blockquote','hr','a','code','pre'];
function sanitizeHtml(raw: string): string {
  return DOMPurify.sanitize(raw, {
    ALLOWED_TAGS: SAFE_MD_TAGS,
    ALLOWED_ATTR: ['href', 'class'],
    ALLOWED_URI_REGEXP: /^(?:https?:|mailto:)/i,
    ALLOW_DATA_ATTR: false,
  });
}

function parseMarkdown(md: string): string {
  const raw = md
    .replace(/^### (.+)$/gm, '<h3 class="frp-h3">$1</h3>')
    .replace(/^## (.+)$/gm,  '<h2 class="frp-h2">$1</h2>')
    .replace(/^# (.+)$/gm,   '<h1 class="frp-h1">$1</h1>')
    .replace(/\*\*(.+?)\*\*/g, '<strong class="frp-strong">$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    .replace(/^[-•] (.+)$/gm, '<li class="frp-li">$1</li>')
    .replace(/\n\n/g, '</p><p class="frp-p">')
    .replace(/^(?!<[hli])(.+)$/gm, '<p class="frp-p">$1</p>');
  return sanitizeHtml(raw);
}

function escapeHtml(raw: string): string {
  return String(raw ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[ch] || ch));
}

function buildPdfHtml(reading: string, name: string, date: string, gender: string): string {
  const today = escapeHtml(new Date().toLocaleDateString("vi-VN"));
  const safeName = escapeHtml(name);
  const safeDate = escapeHtml(date);
  const genderLabel = gender === "female" ? "Nữ" : "Nam";

  // Convert markdown to plain styled HTML for PDF, then sanitize before it's
  // ever interpolated into the document string below.
  const rawBody = reading
    .replace(/^## (.+)$/gm, '<h2 style="color:#8b2020;font-size:13px;font-family:Georgia,serif;margin:18px 0 6px;border-bottom:1px solid #e0c87a;padding-bottom:3px;font-weight:700">$1</h2>')
    .replace(/^### (.+)$/gm, '<h3 style="color:#5a3010;font-size:12px;font-family:Georgia,serif;margin:12px 0 4px;font-weight:700">$1</h3>')
    .replace(/^# (.+)$/gm, '<h1 style="color:#8b2020;font-size:15px;font-family:Georgia,serif;margin:14px 0 6px;font-weight:800">$1</h1>')
    .replace(/\*\*(.+?)\*\*/g, '<strong style="color:#5a2010">$1</strong>')
    .replace(/^[-•] (.+)$/gm, '<li style="margin-bottom:3px;color:#2a1a0a">$1</li>')
    .replace(/\n\n/g, '</p><p style="margin:0 0 8px;color:#2a1a0a;line-height:1.8;font-size:12px">')
    .replace(/^(?!<[hli])(.+)$/gm, '<p style="margin:0 0 8px;color:#2a1a0a;line-height:1.8;font-size:12px">$1</p>');
  const body = sanitizeHtml(rawBody);

  return `<!DOCTYPE html>
<html><head><meta charset="UTF-8">
<style>
  @import url('https://fonts.googleapis.com/css2?family=Playfair+Display:wght@400;700;900&family=Be+Vietnam+Pro:wght@400;600&display=swap');
  * { box-sizing:border-box; margin:0; padding:0; }
  body { background:#fff; color:#2a1a0a; font-family:Georgia,serif; }
  .page { width:210mm; min-height:297mm; padding:20mm 18mm; background:#fff; position:relative; }
  .header { display:flex; align-items:flex-start; justify-content:space-between; margin-bottom:18px; padding-bottom:14px; border-bottom:2px solid #c9a54a; }
  .logo-seal { width:72px; height:72px; background:#8b2020; border-radius:12px; display:flex; align-items:center; justify-content:center; font-size:46px; font-family:serif; color:#f6e6c3; flex-shrink:0; }
  .header-right { text-align:right; }
  .header-tag { font-size:9px; letter-spacing:.18em; color:#7a5010; font-weight:600; text-transform:uppercase; margin-bottom:4px; }
  .header-subtitle { font-size:8.5px; color:#9a7030; letter-spacing:.1em; }
  .title-block { text-align:center; margin:16px 0 14px; padding:12px 0; border-top:1px solid #e0c87a; border-bottom:1px solid #e0c87a; }
  .main-title { font-size:26px; font-weight:900; color:#8b2020; letter-spacing:.06em; font-family:'Playfair Display',Georgia,serif; }
  .main-sub { font-size:9.5px; color:#5a3010; margin-top:5px; letter-spacing:.06em; font-weight:600; text-transform:uppercase; }
  .main-ai { font-size:9px; color:#8a6020; margin-top:3px; font-style:italic; }
  .info-block { background:#fdf8ee; border:1px solid #e0c87a; border-radius:8px; padding:12px 18px; margin:14px 0; display:grid; grid-template-columns:1fr 1fr; gap:6px 20px; }
  .info-row { display:flex; gap:6px; align-items:baseline; }
  .info-label { font-size:9px; color:#8a6020; text-transform:uppercase; letter-spacing:.06em; white-space:nowrap; }
  .info-value { font-size:11px; font-weight:700; color:#2a1a0a; }
  .content-frame { border:1px solid #c9a54a; border-radius:8px; padding:16px 20px; margin:14px 0; background:#fffdf7; position:relative; }
  .content-frame::before { content:''; position:absolute; inset:4px; border:1px dashed #e0c87a; border-radius:6px; pointer-events:none; }
  .content-inner { position:relative; }
  .footer { margin-top:20px; padding-top:12px; border-top:1.5px solid #c9a54a; display:flex; justify-content:space-between; align-items:center; }
  .footer-left { font-size:8.5px; color:#7a5010; }
  .footer-right { font-size:8.5px; color:#7a5010; text-align:right; }
  .ornament { color:#c9a54a; font-size:16px; }
</style>
</head><body>
<div class="page">
  <div class="header">
    <div style="display:flex;align-items:center;gap:14px">
      <div class="logo-seal">占</div>
      <div>
        <div style="font-size:20px;font-weight:900;color:#8b2020;font-family:'Playfair Display',Georgia,serif;letter-spacing:.04em">Tử Vi AI</div>
        <div style="font-size:8.5px;color:#8a6020;letter-spacing:.1em;margin-top:2px">THIÊN BÀN · VẬN MỆNH · TRÍ TUỆ NHÂN TẠO</div>
      </div>
    </div>
    <div class="header-right">
      <div class="header-tag">Chỉ Tay · Tướng Số · Ngày Sinh</div>
      <div class="header-subtitle">tuviai.net · Powered by DeepSeek AI</div>
    </div>
  </div>

  <div class="title-block">
    <div class="main-title">TỬ VI TOÀN DIỆN</div>
    <div class="main-sub">Được tổng hợp từ: Chỉ Tay, Tướng Số và Ngày Sinh (DOB)</div>
    <div class="main-ai">Luận giải bởi Công Nghệ Trí Tuệ Nhân Tạo (AI)</div>
  </div>

  <div class="info-block">
    ${safeName ? `<div class="info-row"><span class="info-label">Mệnh chủ:</span><span class="info-value">${safeName}</span></div>` : ''}
    <div class="info-row"><span class="info-label">Ngày sinh:</span><span class="info-value">${safeDate} · ${genderLabel}</span></div>
    <div class="info-row"><span class="info-label">Ngày lập báo cáo:</span><span class="info-value">${today}</span></div>
    <div class="info-row"><span class="info-label">Mô hình AI:</span><span class="info-value">DeepSeek · Tử Vi Đẩu Số</span></div>
  </div>

  <div class="content-frame">
    <div class="content-inner">${body}</div>
  </div>

  <div class="footer">
    <div class="footer-left">
      <div>www.tuviai.net · info@tuviai.net</div>
    </div>
    <div class="ornament">✦ ✦ ✦</div>
    <div class="footer-right">
      <div>Tử Vi &amp; Nhân Tướng Học Số</div>
    </div>
  </div>
</div>
</body></html>`;
}

export default function FullReadingPanel({ reading: propReading, open: propOpen, onClose, name: propName, date: propDate, gender: propGender }: Props) {
  const [localReading, setLocalReading] = useState("");
  const [localOpen, setLocalOpen] = useState(false);
  const [localMeta, setLocalMeta] = useState<{ name?: string; date?: string; gender?: string }>({});
  const [pdfLoading, setPdfLoading] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      const raw = localStorage.getItem("tuvi_explore_data");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed.fullReading) {
          setLocalReading(parsed.fullReading);
          setLocalMeta({ name: parsed.name, date: parsed.date, gender: parsed.gender });
        }
      }
    } catch (_) {}
  }, []);

  useEffect(() => {
    if (propReading) {
      setLocalReading(propReading);
      setLocalMeta({ name: propName, date: propDate, gender: propGender });
    }
  }, [propReading, propName, propDate, propGender]);

  const reading = localReading;
  const isOpen = propOpen !== undefined ? propOpen : localOpen;
  const meta = propName ? { name: propName, date: propDate, gender: propGender } : localMeta;
  const handleClose = () => { if (onClose) onClose(); else setLocalOpen(false); };

  async function handlePDF() {
    if (!reading) return;
    setPdfLoading(true);
    try {
      // Load html2pdf dynamically
      if (!(window as any).html2pdf) {
        await new Promise<void>((res, rej) => {
          const s = document.createElement("script");
          s.src = "https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js";
          s.onload = () => res(); s.onerror = rej;
          document.head.appendChild(s);
        });
      }
      const htmlStr = buildPdfHtml(reading, meta.name || "", meta.date || "", meta.gender || "male");
      // html2canvas cannot correctly measure an element positioned off-screen
      // via position:absolute/fixed (confirmed by direct testing — it comes
      // back with a 0px height, producing a blank/white PDF). A zero-height
      // overflow:hidden clipper around a normally-flowed element renders
      // correctly while staying invisible — see the identical fix + comment
      // in frontend/public/index.html's handlePDF().
      const clipper = document.createElement("div");
      clipper.style.cssText = "height:0;overflow:hidden;";
      const wrapper = document.createElement("div");
      wrapper.style.cssText = "width:794px;";
      wrapper.innerHTML = htmlStr.replace(/<\/?html>|<\/?body>|<!DOCTYPE html>|<head>[\s\S]*?<\/head>/gi, "");
      clipper.appendChild(wrapper);
      document.body.appendChild(clipper);
      await (window as any).html2pdf().set({
        margin: 0,
        filename: `TuViAI-LuanGiai-${meta.date || "tuvi"}.pdf`,
        image: { type: "jpeg", quality: 0.97 },
        // windowWidth/Height pin html2canvas's internal "viewport" to the
        // wrapper's own known size — see the identical fix + comment in
        // frontend/public/index.html's handlePDF() (WebKit/Safari-specific
        // width-measurement quirk, not verified against a real device here).
        html2canvas: { scale: 2, backgroundColor: "#fff", useCORS: true, logging: false, windowWidth: 794, windowHeight: wrapper.scrollHeight },
        jsPDF: { unit: "mm", format: "a4", orientation: "portrait" },
        pagebreak: { mode: ["avoid-all", "css"] },
      }).from(wrapper).save().finally(() => { clipper.remove(); });
    } catch (e) { console.error(e); }
    setPdfLoading(false);
  }

  if (!reading) return null;

  return (
    <>
      <style>{`
        .frp-h1{font-size:1.35rem;font-weight:800;color:#e0c87a;margin:1.5rem 0 .5rem;font-family:serif}
        .frp-h2{font-size:1.1rem;font-weight:700;color:#d4af37;margin:1.8rem 0 .5rem;padding-bottom:.35rem;border-bottom:1px solid #3d2060;font-family:serif}
        .frp-h3{font-size:.97rem;font-weight:600;color:#c09ef0;margin:1.1rem 0 .35rem;font-family:serif}
        .frp-strong{color:#f6e6c3;font-weight:700}
        .frp-li{margin:.25rem 0 .25rem 1.2rem;list-style:disc;color:#cbd5e1;line-height:1.7}
        .frp-p{margin:.55rem 0;color:#cbd5e1;line-height:1.8;font-size:.91rem}
        .frp-scroll::-webkit-scrollbar{width:5px}
        .frp-scroll::-webkit-scrollbar-track{background:#0a0820}
        .frp-scroll::-webkit-scrollbar-thumb{background:#3d2060;border-radius:4px}
      `}</style>

      {propOpen === undefined && (
        <button onClick={() => setLocalOpen(true)}
          className="fixed bottom-6 right-6 z-40 flex items-center gap-2 px-5 py-3 rounded-full shadow-2xl text-sm font-bold"
          style={{ background: "linear-gradient(135deg,#7b2ff7,#d4af37)", color: "#fff", boxShadow: "0 0 24px #7b2ff766" }}>
          <span>✨</span><span>Luận Giải AI</span>
        </button>
      )}

      {isOpen && (
        <div className="fixed inset-0 z-[200] flex" style={{ fontFamily: "system-ui,sans-serif" }}>
          <div className="flex-1 bg-black/70 backdrop-blur-sm" onClick={handleClose} />
          <div className="w-full max-w-3xl h-full flex flex-col" style={{ background: "#0a0820", borderLeft: "1px solid #2d1860" }}>

            {/* Header */}
            <div className="flex-shrink-0 flex items-start justify-between px-7 py-5"
              style={{ background: "linear-gradient(135deg,#120930,#0a0820)", borderBottom: "1px solid #2d1860" }}>
              <div>
                <div className="flex items-center gap-2 mb-1">
                  <span className="text-xl">✨</span>
                  <span className="font-bold text-xl" style={{ color: "#d4af37", fontFamily: "serif" }}>Luận Giải Vận Mệnh Toàn Diện</span>
                </div>
                <div className="text-xs font-mono" style={{ color: "#8060b0" }}>AI DeepSeek · Tử Vi Đẩu Số · Chỉ Tay · Coi Tướng</div>
                {meta.date && (
                  <div className="text-sm mt-1" style={{ color: "#a080c0" }}>
                    {meta.name && <span className="font-semibold text-slate-300">{meta.name} · </span>}
                    {meta.date} · {meta.gender === "female" ? "Nữ Mệnh" : "Nam Mệnh"}
                  </div>
                )}
              </div>
              <button onClick={handleClose} className="text-slate-500 hover:text-white transition-colors text-3xl leading-none ml-4 flex-shrink-0">&times;</button>
            </div>

            {/* Content */}
            <div ref={contentRef} className="frp-scroll flex-1 overflow-y-auto px-7 py-6">
              <div dangerouslySetInnerHTML={{ __html: parseMarkdown(reading) }} />
            </div>

            {/* Footer actions */}
            <div className="flex-shrink-0 flex items-center gap-3 px-7 py-4 flex-wrap"
              style={{ borderTop: "1px solid #2d1860", background: "#080618" }}>
              <button onClick={handlePDF} disabled={pdfLoading}
                className="flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-mono border transition-colors"
                style={{ borderColor: "#c9a54a", color: "#d4af37", background: "transparent" }}
                onMouseEnter={e => (e.currentTarget.style.background = "#1a0e08")}
                onMouseLeave={e => (e.currentTarget.style.background = "transparent")}
              >
                {pdfLoading ? "⏳ Đang tạo PDF…" : "📄 Xuất PDF đẹp"}
              </button>
              <button onClick={() => { if (contentRef.current) contentRef.current.scrollTop = 0; }}
                className="px-4 py-2 rounded-lg text-xs font-mono border transition-colors"
                style={{ borderColor: "#3d2060", color: "#a080d0", background: "transparent" }}
                onMouseEnter={e => (e.currentTarget.style.background = "#1a0840")}
                onMouseLeave={e => (e.currentTarget.style.background = "transparent")}
              >
                ↑ Đầu trang
              </button>
              <div className="flex-1" />
              <button onClick={handleClose} className="px-5 py-2 rounded-lg text-xs font-semibold"
                style={{ background: "#1a0840", color: "#d4af37", border: "1px solid #d4af3740" }}>
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

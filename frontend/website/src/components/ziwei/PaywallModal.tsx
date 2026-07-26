import { useState } from "react";

interface Props {
  onUnlocked: () => void;
  onClose: () => void;
  birthDate: string;
  gender: string;
}

export default function PaywallModal({ onUnlocked, onClose, birthDate, gender }: Props) {
  const [code, setCode] = useState("");
  const [codeState, setCodeState] = useState<"idle" | "loading" | "error">("idle");
  const [codeMsg, setCodeMsg] = useState("");
  const [showCode, setShowCode] = useState(false);
  const [payLoading, setPayLoading] = useState<"stripe" | "zalopay" | null>(null);

  async function handleCode() {
    if (!code.trim()) return;
    setCodeState("loading"); setCodeMsg("");
    const res = await fetch("/api/payment/check-code", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ offerCode: code.trim() }),
    });
    const json = await res.json();
    if (json.valid) {
      setCodeState("idle");
      onUnlocked();
    } else {
      setCodeState("error");
      setCodeMsg("Mã không hợp lệ hoặc đã hết hạn");
    }
  }

  async function handleStripe() {
    setPayLoading("stripe");
    try {
      const res = await fetch("/api/payment/stripe/checkout", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: "web_" + Date.now() }),
      });
      const json = await res.json();
      if (json.url) window.location.href = json.url;
    } catch { setPayLoading(null); }
  }

  async function handleZaloPay() {
    setPayLoading("zalopay");
    try {
      const res = await fetch("/api/payment/zalopay/order", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: "web_" + Date.now() }),
      });
      const json = await res.json();
      if (json.orderUrl) window.location.href = json.orderUrl;
    } catch { setPayLoading(null); }
  }

  return (
    <div className="fixed inset-0 z-[300] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/80 backdrop-blur-md" onClick={onClose} />
      <div className="relative w-full max-w-md rounded-2xl overflow-hidden shadow-2xl" style={{ background: "#0d0820", border: "1px solid #3d2060" }}>

        {/* Header */}
        <div className="px-7 py-6 text-center" style={{ background: "linear-gradient(135deg,#120930,#1a0840)", borderBottom: "1px solid #2d1860" }}>
          <div className="text-3xl mb-2">🔮</div>
          <h2 className="font-bold text-xl mb-1" style={{ color: "#d4af37", fontFamily: "serif" }}>Mở Khóa Luận Giải Toàn Diện</h2>
          <p className="text-xs font-mono" style={{ color: "#8060b0" }}>AI DeepSeek · Tử Vi Đẩu Số · ~3500 từ luận giải sâu</p>
        </div>

        <div className="px-7 py-6 space-y-4">
          {/* Info row */}
          <div className="text-center text-xs font-mono" style={{ color: "#6050a0" }}>
            {birthDate} · {gender === "female" ? "Nữ mệnh" : "Nam mệnh"}
          </div>

          {/* Stripe */}
          <button
            onClick={handleStripe}
            disabled={!!payLoading}
            className="w-full flex items-center justify-between px-5 py-4 rounded-xl font-bold transition-all"
            style={{ background: "#1a1040", border: "1px solid #5040a0", color: "#fff" }}
            onMouseEnter={e => (e.currentTarget.style.borderColor = "#d4af37")}
            onMouseLeave={e => (e.currentTarget.style.borderColor = "#5040a0")}
          >
            <div className="flex items-center gap-3">
              <span className="text-xl">💳</span>
              <div className="text-left">
                <div className="text-sm">Thẻ quốc tế · Stripe</div>
                <div className="text-xs font-mono" style={{ color: "#8070b0" }}>Visa · Mastercard · JCB</div>
              </div>
            </div>
            <span style={{ color: "#d4af37" }}>{payLoading === "stripe" ? "…" : "$9.99"}</span>
          </button>

          {/* ZaloPay */}
          <button
            onClick={handleZaloPay}
            disabled={!!payLoading}
            className="w-full flex items-center justify-between px-5 py-4 rounded-xl font-bold transition-all"
            style={{ background: "#001830", border: "1px solid #0058d8", color: "#fff" }}
            onMouseEnter={e => (e.currentTarget.style.borderColor = "#1a78ff")}
            onMouseLeave={e => (e.currentTarget.style.borderColor = "#0058d8")}
          >
            <div className="flex items-center gap-3">
              <span className="text-xl">🏦</span>
              <div className="text-left">
                <div className="text-sm">ZaloPay</div>
                <div className="text-xs font-mono" style={{ color: "#4080d0" }}>Ví điện tử · Chuyển khoản</div>
              </div>
            </div>
            <span style={{ color: "#60a0ff" }}>{payLoading === "zalopay" ? "…" : "99.000 ₫"}</span>
          </button>

          {/* Divider */}
          <div className="flex items-center gap-3">
            <div className="flex-1 h-px" style={{ background: "#2d1860" }} />
            <span className="text-xs font-mono" style={{ color: "#4d3070" }}>hoặc</span>
            <div className="flex-1 h-px" style={{ background: "#2d1860" }} />
          </div>

          {/* Discount code toggle */}
          {!showCode ? (
            <button onClick={() => setShowCode(true)} className="w-full text-center text-xs font-mono transition-colors" style={{ color: "#6050a0" }}
              onMouseEnter={e => (e.currentTarget.style.color = "#d4af37")}
              onMouseLeave={e => (e.currentTarget.style.color = "#6050a0")}
            >
              Có mã ưu đãi? Nhấp để nhập →
            </button>
          ) : (
            <div className="space-y-2">
              <div className="flex gap-2">
                <input
                  value={code}
                  onChange={e => { setCode(e.target.value.toUpperCase()); setCodeState("idle"); setCodeMsg(""); }}
                  onKeyDown={e => e.key === "Enter" && handleCode()}
                  placeholder="NHẬP MÃ ƯU ĐÃI"
                  maxLength={12}
                  className="flex-1 px-4 py-2.5 rounded-lg text-sm font-mono text-center tracking-widest outline-none"
                  style={{ background: "#080618", border: `1px solid ${codeState === "error" ? "#ef4444" : "#3d2060"}`, color: "#f6e6c3" }}
                />
                <button
                  onClick={handleCode}
                  disabled={codeState === "loading" || !code.trim()}
                  className="px-4 py-2.5 rounded-lg text-sm font-bold transition-colors"
                  style={{ background: "#2d1860", color: "#d4af37", border: "1px solid #4d2880" }}
                >
                  {codeState === "loading" ? "…" : "OK"}
                </button>
              </div>
              {codeMsg && <p className="text-xs text-red-400 font-mono text-center">{codeMsg}</p>}
            </div>
          )}
        </div>

        {/* Close */}
        <button onClick={onClose} className="absolute top-4 right-4 text-slate-600 hover:text-slate-300 text-xl leading-none">✕</button>
      </div>
    </div>
  );
}

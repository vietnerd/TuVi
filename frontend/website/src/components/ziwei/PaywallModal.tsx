interface Props {
  onUnlocked: () => void;
  onClose: () => void;
  birthDate: string;
  gender: string;
}

// Checkout here (fake client-generated "web_"+Date.now() userId, no session,
// no ownership check) never actually granted anything real — the backend
// routes it called are retired (see backend/server.js's requireLegacyTestRoutes
// gate). Disabled rather than removed so the modal still explains the
// feature instead of just disappearing, until /explore/'s product role is
// decided and a real checkout (session + ownership + product catalog) is
// wired up for it.
export default function PaywallModal({ onClose, birthDate, gender }: Props) {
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

          <div className="text-center text-sm font-mono py-6" style={{ color: "#8070b0" }}>
            Thanh toán đang tạm khóa để nâng cấp — quay lại sau nhé.
          </div>
        </div>

        {/* Close */}
        <button onClick={onClose} className="absolute top-4 right-4 text-slate-600 hover:text-slate-300 text-xl leading-none">✕</button>
      </div>
    </div>
  );
}

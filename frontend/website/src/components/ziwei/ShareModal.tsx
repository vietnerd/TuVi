import React, { useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import { PalaceData, BirthInput } from "../../lib/ziweiCalc";
import { ZodiacIcon } from "../../lib/zodiacIcons";
import { 
  X, 
  Copy, 
  Check, 
  Share2, 
  Sparkles, 
  Send, 
  Facebook, 
  Compass, 
  Heart,
  Globe
} from "lucide-react";

interface ShareModalProps {
  isOpen: boolean;
  onClose: () => void;
  palace: PalaceData;
  birthInput: BirthInput;
  readingData: {
    summary: string;
    traits: string[];
    analysis: string;
    advice: string;
  } | null;
}

export const ShareModal: React.FC<ShareModalProps> = ({
  isOpen,
  onClose,
  palace,
  birthInput,
  readingData,
}) => {
  const [copied, setCopied] = useState(false);
  
  if (!isOpen) return null;

  // Generate dynamic sharing link
  const generateShareLink = () => {
    if (typeof window === "undefined") return "";
    const url = new URL(window.location.origin + window.location.pathname);
    url.searchParams.set("name", birthInput.name);
    url.searchParams.set("gender", birthInput.gender);
    url.searchParams.set("date", birthInput.birthDate);
    url.searchParams.set("time", birthInput.birthTime);
    url.searchParams.set("selected", palace.name);
    return url.toString();
  };

  const shareLink = generateShareLink();

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(shareLink);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch (err) {
      console.error("Clipboard copy failed", err);
    }
  };

  // Safe social sharing wrappers
  const getSocialShareUrl = (platform: "facebook" | "telegram" | "twitter") => {
    const text = `Xem bản đồ Tử Vi vi lượng và luận giải cung ${palace.name} của mình tại MysticAI:`;
    const encodedUrl = encodeURIComponent(shareLink);
    const encodedText = encodeURIComponent(text);

    if (platform === "facebook") {
      return `https://www.facebook.com/sharer/sharer.php?u=${encodedUrl}`;
    }
    if (platform === "telegram") {
      return `https://t.me/share/url?url=${encodedUrl}&text=${encodedText}`;
    }
    return `https://twitter.com/intent/tweet?url=${encodedUrl}&text=${encodedText}`;
  };

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-[110] flex items-center justify-center p-4 overflow-y-auto">
        {/* Backdrop overlay */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 0.85 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="fixed inset-0 bg-black/90 backdrop-blur-md"
        />

        {/* Modal Containment */}
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 20 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 20 }}
          transition={{ type: "spring", stiffness: 220, damping: 25 }}
          className="relative bg-[#070518] border border-[#d4af37]/35 w-full max-w-lg rounded-2xl overflow-hidden shadow-[0_0_50px_rgba(212,175,55,0.15)] z-20 flex flex-col"
        >
          {/* Header */}
          <div className="p-4 bg-[#0a0723] border-b border-[#d4af37]/15 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Share2 className="w-4 h-4 text-[#d4af37]" />
              <span className="font-serif text-sm text-[#d4af37] font-bold uppercase tracking-wider">
                Chia sẻ thẻ mệnh số
              </span>
            </div>
            <button
              onClick={onClose}
              className="p-1 rounded-full text-slate-400 hover:text-[#d4af37] hover:bg-slate-800/40 transition-all"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Modal scroll area */}
          <div className="p-5 md:p-6 space-y-6 overflow-y-auto max-h-[80vh] custom-scrollbar-style">

            {/* THE CARD TO SHARE (Luxurious Mystic Card) */}
            <div 
              id="mystic-shared-card" 
              className="relative p-5 md:p-6 rounded-2xl border-2 border-[#d4af37]/50 bg-gradient-to-b from-[#110c36] via-[#070519] to-[#0d092e] shadow-xl overflow-hidden flex flex-col justify-between aspect-[4/5]"
            >
              {/* Inner Gold border frame line spacing */}
              <div className="absolute inset-2 border border-[#d4af37]/20 rounded-xl pointer-events-none" />

              {/* Background celestial visual accents */}
              <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-48 h-48 rounded-full bg-[radial-gradient(circle_at_center,_#d4af37/10,_transparent_70%)] pointer-events-none blur-xl" />
              <div className="absolute bottom-4 right-4 opacity-[0.06] pointer-events-none">
                <ZodiacIcon animal={palace.animal} className="w-28 h-28 text-[#d4af37]" />
              </div>

              {/* Card top banner branding */}
              <div className="relative z-10 flex items-center justify-between border-b border-[#d4af37]/25 pb-3">
                <div className="flex items-center gap-1.5">
                  <Compass className="w-4 h-4 text-[#d4af37]" />
                  <span className="font-mono text-[9px] uppercase tracking-widest text-[#d4af37]/80">
                    MysticAI.Ziwei
                  </span>
                </div>
                <div className="flex items-center gap-1 text-[9px] font-mono uppercase text-[#e2e8f0]/60">
                  <span className="w-1.5 h-1.5 bg-[#d4af37] rounded-full inline-block animate-ping" />
                  <span>Cung {palace.name}</span>
                </div>
              </div>

              {/* Profile card details */}
              <div className="relative z-10 my-4 text-center">
                <h3 className="font-serif text-[#d4af37] text-xl md:text-2xl font-bold tracking-wide">
                  {birthInput.name}
                </h3>
                <p className="text-[10px] font-mono uppercase tracking-wider text-slate-400 mt-1">
                  {birthInput.gender === "male" ? "Nam Mệnh" : "Nữ Mệnh"} • Ngày {birthInput.birthDate} • Giờ {birthInput.birthTime}:00
                </p>
              </div>

              {/* Core Star constellation info */}
              <div className="relative z-10 bg-black/40 border border-[#d4af37]/15 p-3 rounded-xl space-y-2">
                <div className="flex items-center justify-between border-b border-[#d4af37]/10 pb-1 text-[9px]">
                  <span className="font-serif text-[#d4af37] font-medium uppercase tracking-wider">
                    Cung Vận Số • {palace.animal} ({palace.elements})
                  </span>
                  <span className="text-emerald-400 font-mono">Cát: {palace.score}/100</span>
                </div>

                <div className="flex flex-wrap gap-1">
                  {palace.mainStars.map((s, idx) => (
                    <span key={idx} className="text-[9px] font-serif font-bold text-rose-400 bg-rose-500/10 px-2 py-0.5 rounded border border-rose-500/20">
                      ★ {s}
                    </span>
                  ))}
                  {palace.stars.slice(0, 2).map((s, idx) => (
                    <span key={idx} className="text-[9px] font-mono text-indigo-300 bg-indigo-500/10 px-2 py-0.5 rounded border border-indigo-500/20">
                      {s}
                    </span>
                  ))}
                </div>
              </div>

              {/* Astrology findings summary excerpt */}
              <div className="relative z-10 flex-1 my-4 flex items-center">
                {readingData?.summary ? (
                  <p className="font-serif italic text-slate-200 text-xs text-center leading-relaxed px-2">
                    "{readingData.summary}"
                  </p>
                ) : (
                  <p className="font-serif italic text-slate-400 text-xs text-center leading-relaxed px-2">
                    "Vũ trụ giao nhịp tại cung {palace.name}. Hãy quét mã hoặc mở đường truyền để bộc phát trọn vẹn tinh hoa phong thủy đời mình."
                  </p>
                )}
              </div>

              {/* Bottom tag line and QR or Web link mock footer */}
              <div className="relative z-10 border-t border-[#d4af37]/25 pt-3 flex items-center justify-between text-[8px] font-mono tracking-widest text-[#d4af37]/70 uppercase">
                <span>Tuần Hoàn Tinh Tú Phong Thủy</span>
                <span className="font-serif font-bold text-slate-300">MysticAI</span>
              </div>
            </div>

            {/* Deep link copy utility */}
            <div className="space-y-2">
              <label className="text-[10px] uppercase tracking-widest font-mono text-[#d4af37]">
                Đường truyền thần số (Deep Link)
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  readOnly
                  value={shareLink}
                  className="flex-1 px-3 py-2 bg-[#09061c] border border-slate-800 rounded-xl text-slate-300 text-xs font-mono focus:outline-none"
                />
                <button
                  onClick={handleCopy}
                  className={`px-4 py-2 rounded-xl border flex items-center gap-1.5 text-xs font-serif font-semibold transition-all ${
                    copied
                      ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/40"
                      : "bg-[#d4af37]/10 text-[#d4af37] border-[#d4af37]/45 hover:bg-[#d4af37]/20"
                  }`}
                >
                  {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copied ? "Đã Sao Chép" : "Sao Chép"}</span>
                </button>
              </div>
            </div>

            {/* Social Share direct button links */}
            <div className="space-y-2">
              <span className="text-[10px] uppercase tracking-widest font-mono text-slate-400 block text-center">
                Chia sẻ trực tiếp lên mạng xã hội
              </span>
              <div className="grid grid-cols-3 gap-2">
                <a
                  href={getSocialShareUrl("facebook")}
                  target="_blank"
                  rel="noreferrer"
                  className="py-2.5 rounded-xl border border-blue-500/30 text-blue-400 font-serif text-xs font-bold flex items-center justify-center gap-1.5 bg-blue-500/5 hover:bg-blue-500/15 transition-all text-center"
                >
                  <Facebook className="w-4 h-4" />
                  <span>Facebook</span>
                </a>
                <a
                  href={getSocialShareUrl("telegram")}
                  target="_blank"
                  rel="noreferrer"
                  className="py-2.5 rounded-xl border border-sky-500/30 text-sky-400 font-serif text-xs font-bold flex items-center justify-center gap-1.5 bg-sky-500/5 hover:bg-sky-500/15 transition-all text-center"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Telegram</span>
                </a>
                <a
                  href={getSocialShareUrl("twitter")}
                  target="_blank"
                  rel="noreferrer"
                  className="py-2.5 rounded-xl border border-slate-700 text-slate-300 font-serif text-xs font-bold flex items-center justify-center gap-1.5 bg-slate-800/10 hover:bg-slate-800/35 transition-all text-center"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  <span>Twitter</span>
                </a>
              </div>
            </div>

          </div>

          {/* Safe status tip */}
          <div className="p-3 bg-[#0a0723] border-t border-[#d4af37]/15 text-center text-[9px] font-mono text-slate-500">
            Người khác mở link trên sẽ lập tức xem được biểu đồ lá số & luận giải trọn vẹn này.
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};

import React from "react";
import { motion } from "motion/react";
import { useZiweiStore } from "../../store/useZiweiStore";
import { calculateWuXing } from "../../lib/wuxingCalc";
import { 
  Sparkles, 
  Layers, 
  Droplet, 
  Flame, 
  Leaf, 
  ShieldCheck, 
  Activity, 
  Zap,
  CheckCircle2,
  XCircle,
  Hash
} from "lucide-react";

export const WuXingAnalysis: React.FC = () => {
  const { birthInput } = useZiweiStore();
  const wuxing = calculateWuXing(birthInput.birthDate);

  const getElementIcon = (element: string) => {
    switch (element) {
      case "Kim": 
        return <ShieldCheck className="w-5 h-5 text-amber-400" />;
      case "Thủy": 
        return <Droplet className="w-5 h-5 text-sky-400" />;
      case "Hỏa": 
        return <Flame className="w-5 h-5 text-rose-500 animate-pulse" />;
      case "Mộc": 
        return <Leaf className="w-5 h-5 text-emerald-400" />;
      default: 
        return <Layers className="w-5 h-5 text-amber-600" />;
    }
  };

  const getElementGradient = (element: string) => {
    switch (element) {
      case "Kim": 
        return "from-amber-450/15 via-[#d4af37]/20 to-yellow-600/10";
      case "Thủy": 
        return "from-sky-500/15 via-blue-500/20 to-indigo-500/10";
      case "Hỏa": 
        return "from-rose-500/15 via-orange-500/20 to-red-600/10";
      case "Mộc": 
        return "from-emerald-500/15 via-teal-500/20 to-green-600/10";
      default: 
        return "from-yellow-600/15 via-amber-600/20 to-yellow-800/10";
    }
  };

  return (
    <div className="bg-[#090621]/95 border border-[#d4af37]/20 rounded-2xl p-5 md:p-6 shadow-[0_10px_35px_rgba(212,175,55,0.03)] relative overflow-hidden text-slate-200">
      {/* Visual background atmospheric elements */}
      <div className="absolute top-0 right-0 w-32 h-32 bg-[#d4af37]/[0.02] rounded-full filter blur-xl pointer-events-none" />
      <div className={`absolute -bottom-8 -right-8 w-44 h-44 bg-gradient-to-br ${getElementGradient(wuxing.element)} rounded-full filter blur-2xl opacity-20 pointer-events-none`} />

      {/* Header section */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#d4af37]/10 pb-4 mb-5">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-xl bg-[#d4af37]/10 border border-[#d4af37]/35 text-[#d4af37]">
            <Layers className="w-5 h-5" />
          </div>
          <div>
            <span className="text-[10px] uppercase font-mono tracking-widest text-[#d4af37] block font-bold">
              Bản Chất Ngũ Hành
            </span>
            <h4 className="font-serif text-lg md:text-xl font-bold text-slate-100 flex items-center gap-2 mt-0.5">
              Phân Tích Ngũ Hành Khí
              <span className={`text-[10px] font-mono px-2.5 py-0.5 rounded-full border ${wuxing.badgeStyle}`}>
                Hành {wuxing.element}
              </span>
            </h4>
          </div>
        </div>

        <div className="text-right sm:text-right flex items-center justify-between sm:justify-end gap-2 text-xs font-serif text-slate-400">
          <span>Sinh năm: <strong className="text-slate-100 font-semibold">{new Date(birthInput.birthDate).getFullYear()}</strong></span>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-12 gap-6">
        {/* Left Card: Dominant Element Highlight */}
        <div className="md:col-span-4 bg-black/45 border border-slate-800 rounded-2xl p-5 flex flex-col items-center justify-between text-center relative overflow-hidden">
          <div className="space-y-4 w-full">
            <span className="text-[9px] font-mono uppercase tracking-widest text-slate-450 block">
              Hành Khí Đắc Thụ
            </span>

            {/* Glowing Element Orb */}
            <div className="flex justify-center my-4">
              <div className={`w-20 h-20 rounded-full border-2 border-[#d4af37]/30 flex flex-col items-center justify-center relative shadow-[0_0_20px_rgba(212,175,55,0.05)]`}>
                <div className="absolute inset-1.5 bg-indigo-950/40 rounded-full filter blur-sm" />
                <div className="relative flex flex-col items-center justify-center">
                  {getElementIcon(wuxing.element)}
                  <span className={`text-xl font-serif font-bold ${wuxing.textColor} tracking-tight mt-1`}>
                    {wuxing.element}
                  </span>
                </div>
              </div>
            </div>

            <div className="space-y-1">
              <span className="text-[10px] font-mono uppercase text-slate-400 block font-medium">Lục Thập Hoa Giáp</span>
              <h5 className="font-serif text-base font-bold text-slate-100">
                {wuxing.canChi}
              </h5>
              <p className="text-[11px] text-[#d4af37] font-serif italic">
                "{wuxing.napAm}"
              </p>
            </div>
          </div>

          <div className="mt-5 pt-4 border-t border-slate-800/80 w-full text-left space-y-2">
            <div className="flex items-center justify-between text-[11px] font-serif text-slate-400">
              <span className="flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" /> Tương Sinh:
              </span>
              <span className="text-slate-200 font-medium font-serif">{wuxing.harmonious.split(" ")[0]}</span>
            </div>
            <div className="flex items-center justify-between text-[11px] font-serif text-slate-400">
              <span className="flex items-center gap-1">
                <XCircle className="w-3.5 h-3.5 text-rose-400" /> Tương Khắc:
              </span>
              <span className="text-slate-200 font-medium font-serif">{wuxing.clashing.split(" ")[0]}</span>
            </div>
          </div>
        </div>

        {/* Right Section: Analytical Insights */}
        <div className="md:col-span-8 flex flex-col justify-between space-y-4">
          <div className="space-y-4">
            {/* Nap Am Meaning */}
            <div className="space-y-1 bg-[#100d32]/40 border border-[#d4af37]/10 rounded-xl p-4">
              <h5 className="font-serif text-xs md:text-sm font-bold text-[#d4af37] flex items-center gap-1.5">
                <Activity className="w-4 h-4" />
                Nghĩa Nạp Âm: {wuxing.napAm} — ({wuxing.soundMeaning})
              </h5>
              <p className="text-xs text-slate-350 font-serif leading-relaxed mt-1 text-justify">
                Từng nốt nạp âm đều tượng trưng cho một dải trường sinh khí khác nhau của {wuxing.element}. Bản mệnh {wuxing.canChi} đắc thọ {wuxing.soundMeaning} chứa đựng khí chất dung tịnh thanh thao đặc trưng, giúp điều hợp cát tường cuộc đời.
              </p>
            </div>

            {/* Personality archetype traits */}
            <div className="space-y-1.5">
              <h5 className="font-serif text-xs md:text-sm font-bold text-slate-200">
                Cổ Thư Khí Chất & Tính Cách Người Hành {wuxing.element}
              </h5>
              <p className="text-xs md:text-sm text-slate-300 font-serif leading-relaxed text-justify opacity-95">
                {wuxing.character} Bản mệnh hành khí mang phẩm cách vững vàng bẩm sinh, thích sự minh bạch và có tinh thần tự tôn cao quý.
              </p>
            </div>
          </div>

          {/* Color pair guidelines */}
          <div className="grid grid-cols-2 gap-3 pt-3 border-t border-slate-800">
            <div>
              <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500 block">
                Màu Bản Mệnh & Cát Tường
              </span>
              <p className="text-xs text-slate-250 font-serif font-medium mt-1">
                {wuxing.luckyColors.join(", ")}
              </p>
            </div>
            <div>
              <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500 block">
                Thiên Số Cát Lành
              </span>
              <p className="text-xs text-[#d4af37] font-serif font-bold mt-1 flex items-center gap-1">
                <Hash className="w-3 h-3 text-[#d4af37]/70" />
                {wuxing.luckyNumbers.map(n => `[${n}]`).join(" ")}
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

import React from "react";
import { motion } from "motion/react";
import { Sparkles, ArrowDownCircle, Star, Moon, Heart, Compass, ShieldAlert, Award } from "lucide-react";
import { useZiweiStore } from "../../store/useZiweiStore";
import { calculateWuXing } from "../../lib/wuxingCalc";

export const HeroSection = ({ onScrollToChart }: { onScrollToChart: () => void }) => {
  const { birthInput } = useZiweiStore();
  const wuxing = calculateWuXing(birthInput.birthDate);

  return (
    <section className="relative min-h-[90vh] flex flex-col items-center justify-center pt-24 pb-12 overflow-hidden px-4">
      {/* Mystical Space Background Gradients & Particles */}
      <div className="absolute inset-0 bg-[#070518] pointer-events-none -z-20" />
      
      {/* radial-gradient backing to create ambient galactic core */}
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[80%] h-[80%] rounded-full bg-[radial-gradient(circle_at_center,_var(--tw-gradient-stops))] from-indigo-900/30 via-[#0d092c]/50 to-transparent blur-3xl pointer-events-none -z-10" />

      {/* Floating stars or cosmic highlights */}
      <div className="absolute top-1/4 left-10 w-2 h-2 rounded-full bg-[#d4af37]/20 animate-pulse" />
      <div className="absolute bottom-1/3 right-12 w-3 h-3 rounded-full bg-violet-500/20 animate-pulse duration-1000" />
      <div className="absolute top-1/3 right-1/4 w-1.5 h-1.5 rounded-full bg-[#d4af37]/40 animate-pulse duration-700" />

      <motion.div
        initial={{ opacity: 0, y: 30 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 1, ease: "easeOut" }}
        className="text-center space-y-6 max-w-3xl"
      >
        {/* Dynamic customized Wu Xing elements visual badge bar */}
        <motion.div 
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.6 }}
          className="flex flex-wrap items-center justify-center gap-2 max-w-lg mx-auto"
        >
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full border border-[#d4af37]/35 bg-[#d4af37]/10 text-[#d4af37] text-[11px] font-mono uppercase tracking-widest font-bold">
            <Sparkles className="w-3.5 h-3.5" />
            <span>Mộc Lục Bản</span>
          </div>

          <div className={`inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full border ${wuxing.badgeStyle} text-[11px] font-mono uppercase tracking-wider font-semibold shadow-[0_2px_12px_rgba(212,175,55,0.04)]`}>
            <span>Bản Mệnh:</span>
            <span className="font-bold underline">{wuxing.canChi} ({wuxing.napAm})</span>
          </div>

          <div className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border bg-[#110c38]/40 border-indigo-500/30 text-indigo-300 text-[11px] font-mono`}>
            <span>Hành Khí:</span>
            <span className={`font-bold ${wuxing.textColor} uppercase`}>{wuxing.element}</span>
          </div>
        </motion.div>

        {/* Master Heading */}
        <h1 className="text-4xl sm:text-6xl md:text-7xl font-serif text-transparent bg-clip-text bg-gradient-to-b from-white via-slate-100 to-[#d4af37] tracking-tight leading-tight pt-2">
          Giải Mã Vận Mệnh <br />
          <span className="text-[#d4af37] font-semibold text-3xl sm:text-5xl md:text-6xl font-serif mt-2 block">
            MysticAI Ziwei
          </span>
        </h1>


        {/* Captivating description under parish liturgy communication guidelines */}
        <p className="max-w-xl mx-auto text-sm sm:text-base md:text-lg text-slate-300 font-serif leading-relaxed px-4">
          Sự hòa quyện tuyệt đỉnh giữa khoa học Tử Vi vi lượng Á Đông cổ học và công nghệ AI hiện đại. 
          Khám phá trọn vẹn bản đồ đời người, vạch lối cát hung, tài lộc, tình duyên cực kỳ chuẩn xác.
        </p>

        {/* Action button grouping */}
        <div className="flex flex-col sm:flex-row gap-4 justify-center items-center pt-4">
          <button
            onClick={onScrollToChart}
            className="w-full sm:w-auto px-8 py-3.5 rounded-xl bg-gradient-to-r from-[#d4af37] to-amber-600 text-[#070518] hover:scale-105 active:scale-95 transition-all text-sm font-serif font-bold tracking-wide shadow-lg shadow-amber-950/20 hover:shadow-[#d4af37]/10 duration-300 flex items-center justify-center gap-2"
          >
            <Compass className="w-4.5 h-4.5" />
            <span>XEM LÁ SỐ NGAY</span>
          </button>
          
          <a
            href="#intro-section"
            className="w-full sm:w-auto px-8 py-3.5 rounded-xl border border-[#d4af37]/35 text-[#d4af37] hover:bg-[#d4af37]/10 transition-all text-sm font-serif tracking-wide hover:border-[#d4af37] flex items-center justify-center gap-2"
          >
            <Star className="w-4 h-4" />
            <span>TÌM HIỂU TỬ VI VI LƯỢNG</span>
          </a>
        </div>
      </motion.div>

      {/* Down arrow marker indicating more */}
      <motion.div
        animate={{ y: [0, 8, 0] }}
        transition={{ duration: 2, repeat: Infinity, ease: "easeInOut" }}
        className="absolute bottom-6 flex flex-col items-center gap-1 cursor-pointer text-slate-500 hover:text-[#d4af37] transition-all"
        onClick={onScrollToChart}
      >
        <span className="text-[10px] font-mono tracking-widest uppercase">Cuộn để lập lá số</span>
        <ArrowDownCircle className="w-5 h-5 text-[#d4af37]/60" />
      </motion.div>
    </section>
  );
};

import React from "react";
import { motion } from "motion/react";
import { useZiweiStore } from "../../store/useZiweiStore";
import { PalaceData, BirthInput } from "../../lib/ziweiCalc";
import { ZodiacIcon } from "../../lib/zodiacIcons";
import { Compass, Sparkles, User, Calendar, Clock, RotateCcw } from "lucide-react";

const containerVariants = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: {
      staggerChildren: 0.05,
    },
  },
};

const cellVariants = {
  hidden: { opacity: 0, scale: 0.9, y: 15 },
  show: { opacity: 1, scale: 1, y: 0, transition: { type: "spring" as const, stiffness: 100, damping: 15 } },
};

export const ZiweiChartGrid = ({ onBirthFormToggle }: { onBirthFormToggle: () => void }) => {
  const { chartData, selectedCung, setSelectedCung, birthInput, resetToDefault, isInitial } = useZiweiStore();

  // Get gender display
  const getGenderText = (g: string) => {
    if (g === "male") return "Nam Mệnh";
    if (g === "female") return "Nữ Mệnh";
    return "Mệnh Số";
  };

  return (
    <motion.div
      variants={containerVariants}
      initial="hidden"
      animate="show"
      className="grid grid-cols-4 gap-2.5 w-full max-w-4xl mx-auto p-2"
    >
      {Array.from({ length: 16 }).map((_, index) => {
        // Render 2x2 Spanned Central Dashboard in index 5
        if (index === 5) {
          return (
            <motion.div
              key="center-profile"
              variants={cellVariants}
              className="col-span-2 row-span-2 bg-[#0c0828]/95 border border-[#d4af37]/30 rounded-xl p-4 md:p-6 flex flex-col justify-between shadow-[0_0_25px_rgba(212,175,55,0.06)] relative overflow-hidden backdrop-blur-md"
            >
              {/* Central Star Magic Glow */}
              <div className="absolute -top-10 -left-10 w-24 h-24 rounded-full bg-[#d4af37]/10 blur-xl pointer-events-none" />
              <div className="absolute -bottom-10 -right-10 w-24 h-24 rounded-full bg-indigo-500/10 blur-xl pointer-events-none" />

              <div className="relative z-10 flex flex-col h-full justify-between gap-3 text-center md:text-left">
                {/* Profile Header */}
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-2 border-b border-[#d4af37]/15 pb-2">
                  <div className="flex items-center gap-2 justify-center md:justify-start">
                    <User className="w-4 h-4 text-[#d4af37]" />
                    <h4 className="font-serif text-[#d4af37] font-semibold text-sm md:text-base truncate max-w-[120px] md:max-w-[200px]">
                      {birthInput.name || "Nặc Danh"}
                    </h4>
                  </div>
                  <span className="text-[9px] font-mono uppercase bg-[#d4af37]/15 border border-[#d4af37]/20 text-[#d4af37] px-2 py-0.5 rounded-full inline-block self-center md:self-auto">
                    {getGenderText(birthInput.gender)}
                  </span>
                </div>

                {/* Profile Details */}
                <div className="flex-1 flex flex-col justify-center gap-1.5 text-[11px] font-mono text-slate-300">
                  <div className="flex items-center gap-2 justify-center md:justify-start">
                    <Calendar className="w-3.5 h-3.5 text-slate-400" />
                    <span>Sinh: {birthInput.birthDate || "1995-10-24"}</span>
                  </div>
                  <div className="flex items-center gap-2 justify-center md:justify-start">
                    <Clock className="w-3.5 h-3.5 text-slate-400" />
                    <span>Giờ: {birthInput.birthTime || "05"}:00 (Hắc Đạo)</span>
                  </div>
                  <div className="flex items-center gap-2 justify-center md:justify-start">
                    <Compass className="w-3.5 h-3.5 text-slate-400" />
                    <span>Địa Chi: {chartData[0]?.animal || "Tý"} khởi vận</span>
                  </div>
                </div>

                {/* Bottom Actions */}
                <div className="flex flex-col sm:flex-row gap-2 mt-2">
                  <button
                    onClick={onBirthFormToggle}
                    className="flex-1 py-1.5 md:py-2 px-3 rounded-lg bg-gradient-to-r from-[#d4af37] to-amber-600 text-[#070518] hover:scale-[1.02] active:scale-[0.98] transition-all text-xs font-serif font-bold text-center tracking-wide shadow-md"
                  >
                    Thay Đổi Lá Số
                  </button>
                  {!isInitial && (
                    <button
                      onClick={resetToDefault}
                      title="Quay lại lá số mẫu"
                      className="py-1.5 md:py-2 px-2.5 rounded-lg border border-[#d4af37]/30 text-[#d4af37] hover:bg-[#d4af37]/10 hover:border-[#d4af37] transition-all flex items-center justify-center gap-1"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span className="text-[10px] uppercase font-mono sm:inline hidden">Mẫu</span>
                    </button>
                  )}
                </div>
              </div>
            </motion.div>
          );
        }

        // Skip middle coordinates occupied by the merge
        if ([6, 9, 10].includes(index)) {
          return null;
        }

        // Outer 12 Squares (Palaces)
        const palace = chartData.find((p) => p.gridIndex === index);
        if (!palace) return null;

        const isSelected = selectedCung?.name === palace.name;
        const isDimmed = selectedCung && !isSelected;

        return (
          <motion.div
            key={palace.name}
            variants={cellVariants}
            whileHover={{ scale: isDimmed ? 1 : 1.025, borderColor: "#d4af37" }}
            onClick={() => setSelectedCung(palace)}
            className={`group cursor-pointer min-h-[105px] md:min-h-[125px] p-2.5 md:p-3.5 rounded-xl border relative overflow-hidden transition-all duration-300 flex flex-col justify-between ${
              isSelected
                ? "border-[#d4af37] bg-[#1d164d]/85 shadow-[0_0_20px_rgba(212,175,55,0.15)] ring-1 ring-[#d4af37]/30"
                : "border-[#d4af37]/15 bg-[#09061c]/70 hover:bg-[#0f0a2e]/90"
            } ${isDimmed ? "opacity-35 scale-[0.97] blur-[0.3px]" : "opacity-100"}`}
          >
            {/* Watermark Zodiac Icon */}
            <div className="absolute -bottom-3 -right-3 opacity-[0.09] pointer-events-none transform group-hover:scale-110 group-hover:rotate-6 transition-all duration-500 ease-out">
              <ZodiacIcon animal={palace.animal} className="w-24 h-24 md:w-28 md:h-28 text-[#d4af37]" />
            </div>

            {/* Cell Content */}
            <div className="relative z-10 flex flex-col h-full justify-between gap-1">
              <div>
                {/* Header: Palace Name + Branch */}
                <div className="flex items-center justify-between gap-1 border-b border-[#d4af37]/10 pb-1">
                  <h3 className="text-[#d4af37] font-serif text-xs md:text-sm font-bold tracking-wide">
                    {palace.name}
                  </h3>
                  <div className="flex items-center gap-1 font-mono text-[9px] text-[#d4af37]/80 bg-[#d4af37]/5 px-1.5 py-0.5 rounded-md border border-[#d4af37]/15">
                    <ZodiacIcon animal={palace.animal} className="w-3 h-3 text-[#d4af37]" />
                    <span>{palace.animal}</span>
                  </div>
                </div>

                {/* Primary Stars (Chính tinh) */}
                <div className="mt-1.5 flex flex-col gap-0.5 min-h-[30px] md:min-h-[40px] justify-center">
                  {palace.mainStars.length > 0 ? (
                    palace.mainStars.map((star, idx) => (
                      <span
                        key={idx}
                        className="text-rose-400 font-serif text-[10px] md:text-xs font-semibold leading-tight flex items-center gap-1"
                      >
                        <span className="w-1 h-1 rounded-full bg-rose-500 inline-block" />
                        {star}
                      </span>
                    ))
                  ) : (
                    <span className="text-slate-500 font-mono text-[9px] italic">Vô chính diệu</span>
                  )}
                </div>
              </div>

              {/* Secondary stars & Metadata */}
              <div className="border-t border-[#d4af37]/5 pt-1.5 flex items-center justify-between gap-1 text-[9px]">
                <div className="text-slate-400 font-mono flex-1 truncate max-w-[70px] md:max-w-[100px]">
                  {palace.stars.slice(0, 2).join(", ")}
                </div>
                <div
                  className={`font-mono px-1 py-0.2 rounded text-[8px] uppercase ${
                    palace.score >= 75
                      ? "text-emerald-400 bg-emerald-500/10"
                      : palace.score >= 55
                      ? "text-[#d4af37]/90 bg-[#d4af37]/10"
                      : "text-amber-500 bg-amber-500/10"
                  }`}
                >
                  Cát: {palace.score}
                </div>
              </div>
            </div>
          </motion.div>
        );
      })}
    </motion.div>
  );
};

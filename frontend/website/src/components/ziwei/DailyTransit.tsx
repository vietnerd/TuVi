import React, { useState, useEffect } from "react";
import { motion, AnimatePresence } from "motion/react";
import { useZiweiStore } from "../../store/useZiweiStore";
import { 
  Sparkles, 
  Calendar, 
  RefreshCw, 
  Compass, 
  Clock, 
  Sun, 
  ShieldAlert, 
  AlertCircle,
  HelpCircle,
  Zap,
  Award
} from "lucide-react";

interface TransitData {
  transitEnergy: string;
  energyRating: number;
  transitHeading: string;
  transitBody: string;
  auspiciousHours: string[];
  celestialAdvice: string;
}

export const DailyTransit: React.FC = () => {
  const { birthInput, isInitial } = useZiweiStore();
  const [data, setData] = useState<TransitData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  
  // Format current date in Vietnamese format
  const getTodayVietnameseDate = () => {
    const d = new Date();
    const days = ["Chủ Nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy"];
    return `${days[d.getDay()]}, ngày ${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`;
  };

  const fetchTransit = async (force: boolean = false) => {
    // If we already have data and not forcing refresh, do nothing
    if (data && !force) return;

    setLoading(true);
    setError(null);

    try {
      const todayString = new Date().toISOString().split('T')[0];
      const res = await fetch("/api/transit", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          inputData: birthInput,
          currentDate: todayString,
        }),
      });

      if (!res.ok) {
        throw new Error("Lỗi kết nối máy chủ tinh tinh văn.");
      }

      const transitJson = await res.json();
      setData(transitJson);
    } catch (err: any) {
      console.error("Failed to load transit data:", err);
      setError("Mạng tinh cầu quá tải hoặc phản hồi gián đoạn. Hãy nhấn thử lại.");
    } finally {
      setLoading(false);
    }
  };

  // Fetch automatically on mount or whenever user birth input changes
  useEffect(() => {
    fetchTransit();
  }, [birthInput.name, birthInput.gender, birthInput.birthDate, birthInput.birthTime]);

  return (
    <div className="bg-[#0a0724]/90 border border-[#d4af37]/25 rounded-2xl p-5 md:p-6 shadow-[0_10px_40px_rgba(212,175,55,0.05)] relative overflow-hidden backdrop-blur-md">
      {/* Decorative stars / ambient golden light */}
      <div className="absolute top-0 right-0 w-32 h-32 bg-amber-500/[0.04] rounded-full filter blur-xl pointer-events-none" />
      <div className="absolute bottom-0 left-0 w-32 h-32 bg-purple-500/[0.04] rounded-full filter blur-xl pointer-events-none" />

      {/* Title block */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-[#d4af37]/15 pb-4 mb-5">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-xl bg-[#d4af37]/10 border border-[#d4af37]/35 text-[#d4af37]">
            <Sun className="w-5 h-5 animate-pulse" />
          </div>
          <div>
            <span className="text-[10px] uppercase font-mono tracking-widest text-[#d4af37] block font-bold">
              Thời Tiết Tinh Tú Bản Lệnh
            </span>
            <h4 className="font-serif text-lg md:text-xl font-bold text-slate-100 flex items-center gap-1.5 mt-0.5">
              Lưu Nhật Vận Trình
              <span className="text-[10px] font-mono font-medium text-slate-400 bg-slate-800/60 px-2 py-0.5 rounded-full border border-slate-700">
                AI Hôm Nay
              </span>
            </h4>
          </div>
        </div>

        <div className="flex items-center justify-between sm:justify-end gap-3">
          <div className="flex items-center gap-1 text-[11px] font-serif text-slate-400">
            <Calendar className="w-3.5 h-3.5 text-[#d4af37]/80" />
            <span>{getTodayVietnameseDate()}</span>
          </div>
          
          <button
            onClick={() => fetchTransit(true)}
            disabled={loading}
            className="p-2 rounded-xl bg-slate-800/50 hover:bg-slate-800 text-slate-300 hover:text-[#d4af37] border border-slate-700/60 hover:border-[#d4af37]/40 transition-all flex items-center justify-center gap-1.5 disabled:opacity-50"
            title="Tải lại dự báo hôm nay"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            <span className="text-xs font-serif sm:inline hidden">Cập nhật</span>
          </button>
        </div>
      </div>

      {/* Loading state */}
      <AnimatePresence mode="wait">
        {loading ? (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="py-12 flex flex-col items-center justify-center text-center space-y-4"
          >
            <div className="relative">
              <div className="w-12 h-12 rounded-full border-2 border-[#d4af37]/15 border-t-[#d4af37] animate-spin" />
              <Compass className="w-6 h-6 text-[#d4af37] absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 animate-spin-slow" />
            </div>
            <div className="space-y-1">
              <p className="text-xs font-mono uppercase tracking-widest text-[#d4af37] animate-pulse">
                Đang triệu hồi tinh tú...
              </p>
              <p className="text-[11px] text-slate-400 font-serif">
                Tính toán tọa độ xoay vần của Thập Nhị Cung dựa trên bản sinh vị của {birthInput.name}
              </p>
            </div>
          </motion.div>
        ) : error ? (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="py-8 text-center space-y-3"
          >
            <AlertCircle className="w-8 h-8 text-rose-400 mx-auto" />
            <div className="space-y-1">
              <p className="text-xs font-serif text-rose-300 font-semibold">{error}</p>
              <p className="text-[10px] text-slate-500 font-serif">Đừng lo lắng, dòng chảy càn khôn vạn trạng luôn bất biến che chở cho bản mệnh.</p>
            </div>
            <button
              onClick={() => fetchTransit(true)}
              className="px-4 py-2 bg-[#d4af37]/10 text-[#d4af37] border border-[#d4af37]/35 hover:bg-[#d4af37]/20 transition-all text-xs font-serif font-bold rounded-xl"
            >
              Thử lại ngay
            </button>
          </motion.div>
        ) : data ? (
          <motion.div
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.4 }}
            className="grid grid-cols-1 md:grid-cols-12 gap-6"
          >
            {/* Left side: Energetic profile */}
            <div className="md:col-span-4 bg-black/40 border border-[#d4af37]/10 p-5 rounded-2xl flex flex-col items-center justify-between text-center relative overflow-hidden group">
              <div className="absolute inset-x-0 bottom-0 h-1 bg-gradient-to-r from-amber-500/20 via-[#d4af37]/40 to-yellow-600/20" />
              
              <div className="space-y-2">
                <span className="text-[9px] font-mono uppercase tracking-widest text-slate-400">
                  Dòng Khí Bản Mệnh
                </span>
                
                {/* Score badge / Circle */}
                <div className="relative w-24 h-24 my-3 flex items-center justify-center">
                  <svg className="w-full h-full transform -rotate-90">
                    <circle
                      cx="48"
                      cy="48"
                      r="42"
                      className="stroke-slate-800"
                      strokeWidth="5"
                      fill="transparent"
                    />
                    <motion.circle
                      cx="48"
                      cy="48"
                      r="42"
                      className="stroke-[#d4af37]"
                      strokeWidth="5"
                      fill="transparent"
                      strokeDasharray={263.8}
                      initial={{ strokeDashoffset: 263.8 }}
                      animate={{ strokeDashoffset: 263.8 - (263.8 * data.energyRating) / 100 }}
                      transition={{ duration: 1.2, ease: "easeOut" }}
                    />
                  </svg>
                  <div className="absolute flex flex-col items-center justify-center">
                    <span className="text-xl font-bold font-serif text-[#d4af37] tracking-tighter">
                      {data.energyRating}
                    </span>
                    <span className="text-[8px] font-mono uppercase text-slate-500 -mt-0.5">Cát Hạp</span>
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="inline-flex items-center gap-1 text-[11px] font-bold font-serif text-amber-400 bg-amber-450/10 px-2.5 py-0.5 rounded-full border border-amber-500/20">
                    <Sparkles className="w-3 h-3 text-amber-400 animate-pulse" />
                    <span>{data.transitEnergy}</span>
                  </div>
                </div>
              </div>

              <div className="mt-4 pt-4 border-t border-slate-800/60 w-full">
                <h5 className="text-[10px] uppercase font-mono tracking-wider text-slate-400 flex items-center justify-center gap-1 mb-2">
                  <Clock className="w-3.5 h-3.5 text-[#d4af37]" />
                  <span>Giờ Cát Tường Hôm Nay</span>
                </h5>
                <div className="space-y-1 flex flex-col items-center">
                  {data.auspiciousHours.map((hour, index) => (
                    <span
                      key={index}
                      className="text-[10px] md:text-xs font-serif text-slate-300 bg-slate-900/80 px-3 py-1 rounded-lg border border-slate-800 w-full max-w-[200px] hover:border-[#d4af37]/20 transition-all font-medium"
                    >
                      {hour}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            {/* Right side: Analytical forecasts & daily guides */}
            <div className="md:col-span-8 flex flex-col justify-between space-y-4">
              <div className="space-y-3">
                <div className="space-y-1">
                  <span className="text-[10px] font-mono text-slate-500 uppercase tracking-widest">
                    Luận giải thời biến tinh khoa cho {birthInput.name}
                  </span>
                  <h4 className="font-serif text-base md:text-lg font-bold text-[#d4af37] leading-tight">
                    {data.transitHeading}
                  </h4>
                </div>

                <p className="text-xs md:text-sm text-slate-300 font-serif leading-relaxed text-justify opacity-95">
                  {data.transitBody}
                </p>
              </div>

              {/* Celestial advice popup row */}
              <div className="bg-[#d4af37]/5 border-l-2 border-[#d4af37] p-4 rounded-r-xl space-y-1">
                <div className="flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-wider text-[#d4af37]">
                  <Award className="w-3.5 h-3.5" />
                  <span>Chỉ Điểm Cải Vận Thần Tông</span>
                </div>
                <p className="text-xs text-slate-300 font-serif leading-relaxed italic">
                  "{data.celestialAdvice}"
                </p>
              </div>
            </div>
          </motion.div>
        ) : (
          <div className="py-12 text-center text-xs text-slate-400 font-serif">
            Mời bạn bổ sung thông tin sinh hoặc nhấn cập nhật để nhận lưu nhật tinh hệ vi lăng cát khí.
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};

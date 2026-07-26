import React, { useState } from "react";
import { useZiweiStore } from "../../store/useZiweiStore";
import { BirthInput } from "../../lib/ziweiCalc";
import { Compass, Calendar, Clock, User, Heart, Star, Sparkles, X } from "lucide-react";

// List of birth-hour segments based on Vietnamese traditional segments (Tý, Sửu...)
const HOUR_SEGMENTS = [
  { value: "00", label: "Giờ Tý (23:00 - 00:59) - Đêm khuya tĩnh mịch" },
  { value: "02", label: "Giờ Sửu (01:00 - 02:59) - Trâu nhai cỏ đêm" },
  { value: "04", label: "Giờ Dần (03:00 - 04:59) - Hổ gầm thức giấc" },
  { value: "06", label: "Giờ Mão (05:00 - 06:59) - Trăng tàn thỏ rực" },
  { value: "08", label: "Giờ Thìn (07:00 - 08:59) - Rồng lượn ban mai" },
  { value: "10", label: "Giờ Tỵ (09:00 - 10:59) - Rắn lướt đồng cỏ" },
  { value: "12", label: "Giờ Ngọ (11:00 - 12:59) - Mặt trời chói đỉnh" },
  { value: "14", label: "Giờ Mùi (13:00 - 14:59) - Dê nhởn gặm lá" },
  { value: "16", label: "Giờ Thân (15:00 - 16:59) - Vượn hú rừng chiều" },
  { value: "18", label: "Giờ Dậu (17:00 - 18:59) - Gà bay về chuồng" },
  { value: "20", label: "Giờ Tuất (19:00 - 20:59) - Chó canh gác đêm" },
  { value: "22", label: "Giờ Hợi (21:00 - 22:59) - Lợn say lười ngủ" }
];

export const BirthForm = ({ onClose }: { onClose?: () => void }) => {
  const { birthInput, calculateAndSetChart } = useZiweiStore();
  
  const [name, setName] = useState(birthInput.name);
  const [gender, setGender] = useState(birthInput.gender);
  const [birthDate, setBirthDate] = useState(birthInput.birthDate);
  const [birthTime, setBirthTime] = useState(birthInput.birthTime);
  const [errorMsg, setErrorMsg] = useState("");

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    
    if (!name.trim()) {
      setErrorMsg("Vui lòng nhập danh xưng / họ tên.");
      return;
    }
    if (!birthDate) {
      setErrorMsg("Vui lòng chọn ngày dương lịch sinh.");
      return;
    }

    setErrorMsg("");
    
    const input: BirthInput = {
      name,
      gender,
      birthDate,
      birthTime
    };

    calculateAndSetChart(input);
    if (onClose) onClose();

    // Scroll smoothly to chart view
    const chartSec = document.getElementById("chart-section");
    if (chartSec) {
      chartSec.scrollIntoView({ behavior: "smooth" });
    }
  };

  return (
    <div className="bg-[#0b0826]/90 border border-[#d4af37]/30 rounded-2xl p-5 md:p-6 w-full max-w-lg mx-auto relative overflow-hidden shadow-2xl backdrop-blur-md">
      {onClose && (
        <button
          onClick={onClose}
          type="button"
          className="absolute top-4 right-4 p-1 rounded-full text-slate-400 hover:text-[#d4af37] transition-all"
        >
          <X className="w-5 h-5" />
        </button>
      )}

      {/* Decorative starry visual headers */}
      <div className="flex items-center gap-2 mb-4">
        <Sparkles className="w-5 h-5 text-[#d4af37]" />
        <h3 className="font-serif text-lg text-[#d4af37] font-bold uppercase tracking-wider">
          KHỞI TẠO BẢN ĐỒ TỬ VI
        </h3>
      </div>

      <p className="text-xs text-slate-300 font-serif mb-5 leading-relaxed">
        Nhập chính xác danh tính và thời điểm sinh để dòng chuyển dịch Địa Chi vạch lối các chính tinh an lành nâng đỡ cung mệnh số bản thân.
      </p>

      {errorMsg && (
        <div className="mb-4 p-3 bg-rose-500/10 border border-rose-500/35 text-rose-400 text-xs rounded-lg font-mono">
          ⚠ {errorMsg}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        {/* Full name input */}
        <div className="flex flex-col gap-1.5">
          <label className="text-[10px] font-mono text-[#d4af37] uppercase tracking-wider block">
            Họ Tên / Pháp Danh
          </label>
          <div className="relative">
            <User className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="VD: Nguyễn Phúc Thập"
              className="w-full pl-9 pr-4 py-2.5 bg-[#070518] rounded-xl border border-slate-800 text-white text-sm focus:outline-none focus:border-[#d4af37] focus:ring-1 focus:ring-[#d4af37] transition-all font-serif"
            />
          </div>
        </div>

        {/* Gender Choice Segmented control */}
        <div className="flex flex-col gap-1.5">
          <span className="text-[10px] font-mono text-[#d4af37] uppercase tracking-wider block">
            Giới Tính Tử Vi
          </span>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setGender("male")}
              className={`py-2 px-4 rounded-xl text-xs font-serif font-semibold tracking-wide border transition-all ${
                gender === "male"
                  ? "bg-[#d4af37]/10 text-[#d4af37] border-[#d4af37]"
                  : "bg-[#070518] text-slate-400 border-slate-800 hover:border-[#d4af37]/20"
              }`}
            >
              Nam Mệnh (Dương)
            </button>
            <button
              type="button"
              onClick={() => setGender("female")}
              className={`py-2 px-4 rounded-xl text-xs font-serif font-semibold tracking-wide border transition-all ${
                gender === "female"
                  ? "bg-[#d4af37]/10 text-[#d4af37] border-[#d4af37]"
                  : "bg-[#070518] text-slate-400 border-slate-800 hover:border-[#d4af37]/20"
              }`}
            >
              Nữ Mệnh (Âm)
            </button>
          </div>
        </div>

        {/* Birth detail datepicker */}
        <div className="flex flex-col gap-1.5">
          <label className="text-[10px] font-mono text-[#d4af37] uppercase tracking-wider block">
            Ngày Sinh Dương Lịch
          </label>
          <div className="relative">
            <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
            <input
              type="date"
              required
              value={birthDate}
              onChange={(e) => setBirthDate(e.target.value)}
              className="w-full pl-9 pr-4 py-2.5 bg-[#070518] rounded-xl border border-slate-800 text-white text-sm focus:outline-none focus:border-[#d4af37] focus:ring-1 focus:ring-[#d4af37] transition-all font-mono"
            />
          </div>
          <span className="text-[9px] text-slate-500 font-serif leading-none italic mt-0.5">
            (*) Hệ thống tự động chuyển đổi sang Âm Lịch tương đương
          </span>
        </div>

        {/* Segments options selection */}
        <div className="flex flex-col gap-1.5">
          <label className="text-[10px] font-mono text-[#d4af37] uppercase tracking-wider block">
            Giờ Sinh Thần segment
          </label>
          <div className="relative">
            <Clock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500 pointer-events-none" />
            <select
              value={birthTime}
              onChange={(e) => setBirthTime(e.target.value)}
              className="w-full pl-9 pr-8 py-2.5 bg-[#070518] rounded-xl border border-slate-800 text-white text-sm focus:outline-none focus:border-[#d4af37] focus:ring-1 focus:ring-[#d4af37] transition-all font-serif appearance-none cursor-pointer"
            >
              {HOUR_SEGMENTS.map((seg) => (
                <option key={seg.value} value={seg.value}>
                  {seg.label}
                </option>
              ))}
            </select>
            <div className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none border-l-4 border-r-4 border-t-4 border-transparent border-t-slate-500" />
          </div>
        </div>

        {/* Bottom submit */}
        <button
          type="submit"
          className="w-full py-3 rounded-xl bg-gradient-to-r from-[#d4af37] to-amber-600 text-[#070518] hover:scale-[1.01] active:scale-95 transition-all text-xs font-serif font-bold tracking-wider shadow-lg shadow-amber-950/20 uppercase mt-4 flex items-center justify-center gap-1.5"
        >
          <Compass className="w-4.5 h-4.5" />
          <span>LẬP LÁ SỐ & KHAI THÔNG VŨ TRỤ</span>
        </button>
      </form>
    </div>
  );
};

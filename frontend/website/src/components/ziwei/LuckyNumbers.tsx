import React, { useState, useEffect } from "react";
import { motion, AnimatePresence } from "motion/react";
import { useZiweiStore } from "../../store/useZiweiStore";
import { 
  Sparkles, 
  Coins, 
  Heart, 
  Briefcase, 
  Flame, 
  Copy, 
  Check, 
  Compass, 
  RefreshCw,
  Info,
  ShieldCheck
} from "lucide-react";

interface LuckyNumberCategory {
  id: string;
  title: string;
  label: string;
  number: number;
  element: string;
  color: string;
  desc: string;
  tip: string;
  hour: string;
}

export const LuckyNumbers: React.FC = () => {
  const { birthInput } = useZiweiStore();
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [isSpinning, setIsSpinning] = useState(false);
  const [spinCount, setSpinCount] = useState(0);

  // Deterministic generator of daily numbers based on current date + birth profile
  const generateLuckyNumbers = (): LuckyNumberCategory[] => {
    const today = new Date().toISOString().split("T")[0];
    const name = birthInput.name || "Mệnh Chủ";
    const date = birthInput.birthDate || "1995-10-24";
    const time = birthInput.birthTime || "05";

    // Build a state-dependent hash seed
    const hashString = `${name}-${date}-${time}-${today}-${spinCount}`;
    let hash = 0;
    for (let i = 0; i < hashString.length; i++) {
      hash = (hash << 5) - hash + hashString.charCodeAt(i);
      hash |= 0;
    }
    hash = Math.abs(hash);

    return [
      {
        id: "wealth",
        title: "Cát Tài Lộc",
        label: "Tài Lộc & Phú Quý",
        number: (hash % 89) + 10, // 10-98
        element: "Kim (Màu Vàng / Trắng)",
        color: "from-amber-400 via-[#d4af37] to-yellow-600",
        hour: "Giờ Thìn (07:00 - 09:00) & Thân (15:00 - 17:00)",
        desc: "Thổ sinh Kim tinh tú đọng cát khí tự bản địa. Con số cát tường này mang thế đứng tụ tài vững bền, cực tốt cho việc giao thương, đàm phán hợp đồng, hoặc dọn dẹp giải phóng dũng lượng tài chính tồn đọng.",
        tip: "Hãy mang theo bên mình một vật phẩm màu ánh kim hoặc ghi nhớ số này khi bắt đầu một giao dịch kinh tế lớn của ngày."
      },
      {
        id: "love",
        title: "Nhân Duyên Hợp",
        label: "Hỷ Khánh & Gia Đạo",
        number: ((hash >> 3) % 89) + 10,
        element: "Mộc (Màu Xanh Lá)",
        color: "from-rose-400 via-pink-500 to-rose-600",
        hour: "Giờ Mão (05:00 - 07:00) & Tuất (19:00 - 21:00)",
        desc: "Thủy dưỡng Mộc đem lại dải giao hòa xúc cảm thâm sâu. Số hỷ khí hôm nay hỗ trợ xoa dịu những mối bất hòa gia đạo, tạo cơ hội cho duyên lành đơm hoa kết trái và thu hút hảo cảm sâu đậm.",
        tip: "Hòa nhã kết nối chân thành, nhắn tin hoặc gọi điện thăm hỏi người thương vào khung giờ cát lợi để nhân đôi lộc khí."
      },
      {
        id: "career",
        title: "Quan Lộc Khai",
        label: "Sự Nghiệp & Thi Cử",
        number: ((hash >> 7) % 89) + 10,
        element: "Hỏa (Màu Đỏ / Hồng)",
        color: "from-orange-500 via-amber-500 to-red-650",
        hour: "Giờ Ngọ (11:00 - 13:00) & Tỵ (09:00 - 11:00)",
        desc: "Mộc sinh Hỏa thắp sáng ngọn đuốc quang vinh. Con số kích hoạt luồng tư duy dứt khoát, cải thiện khả năng tập trung cao độ, mang oai thế tự tin vượt trội trước cấp trên hoặc giám khảo thi tài.",
        tip: "Sử dụng số này để sắp xếp lịch trình nhiệm vụ quan trọng, ký kết hoặc đưa ra các quyết định hành động tiên phong trong công việc."
      },
      {
        id: "health",
        title: "Bản Mệnh Khang",
        label: "Khang Thể & Tịnh Tâm",
        number: ((hash >> 11) % 88) + 11,
        element: "Thủy (Màu Xanh Biển)",
        color: "from-teal-400 via-indigo-500 to-purple-650",
        hour: "Giờ Hợi (21:00 - 23:00) & Tý (23:00 - 01:00)",
        desc: "Dòng chảy an lành tịnh tâm điều dưỡng lục phủ ngũ tạng. Thần khí dung dưỡng mang lại sinh lực dồi dào, tăng sức đề kháng đẩy lùi âm khí, đem đến giấc ngủ an bình vi lượng tự nhiên.",
        tip: "Thích hợp cho các liệu trình chăm sóc cơ thể, thiền định hơi thở, hoặc uống trà thảo mộc tịnh hóa tâm can trước khi nghỉ ngơi."
      }
    ];
  };

  const categories = generateLuckyNumbers();

  const handleCopy = async (num: number, label: string, categoryId: string) => {
    try {
      const shareText = `[Độ Bản Thần Số] Con số cát tường của tớ hôm nay cho ${label} là: [ ${num} ]. Tra cứu ngay tại MysticAI Ziwei!`;
      await navigator.clipboard.writeText(shareText);
      setCopiedId(categoryId);
      setTimeout(() => setCopiedId(null), 2500);
    } catch (err) {
      console.error("Clipboard copy failed", err);
    }
  };

  const handleRecalculate = () => {
    setIsSpinning(true);
    setTimeout(() => {
      setSpinCount(prev => prev + 1);
      setIsSpinning(false);
      setSelectedCategory(null);
    }, 1000);
  };

  // Set default selection
  useEffect(() => {
    if (!selectedCategory && categories.length > 0) {
      setSelectedCategory(categories[0].id);
    }
  }, []);

  const activeCategory = categories.find(c => c.id === selectedCategory) || categories[0];

  const getIcon = (id: string) => {
    switch (id) {
      case "wealth": return <Coins className="w-5 h-5 text-amber-400" />;
      case "love": return <Heart className="w-5 h-5 text-rose-400" />;
      case "career": return <Briefcase className="w-5 h-5 text-orange-400" />;
      default: return <Flame className="w-5 h-5 text-teal-400" />;
    }
  };

  return (
    <div className="bg-[#08051a]/95 border border-[#d4af37]/20 rounded-2xl p-5 md:p-6 shadow-[0_10px_35px_rgba(212,175,55,0.03)] relative overflow-hidden text-slate-200">
      <div className="absolute top-0 left-0 w-32 h-32 bg-amber-500/[0.02] rounded-full filter blur-xl pointer-events-none" />

      {/* Header Block */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#d4af37]/10 pb-4 mb-5">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-xl bg-[#d4af37]/10 border border-[#d4af37]/30 text-[#d4af37]">
            <Compass className="w-5 h-5 animate-spin-slow" />
          </div>
          <div>
            <span className="text-[10px] uppercase font-mono tracking-widest text-[#d4af37] block font-bold">
              Thần Phương Định Lượng
            </span>
            <h4 className="font-serif text-lg md:text-xl font-bold text-slate-100 mt-0.5 flex items-center gap-2">
              Con Số Cát Tường
              <span className="text-[10px] font-mono font-medium text-[#d4af37]/90 bg-[#d4af37]/10 px-2.5 py-0.5 rounded-full border border-[#d4af37]/20">
                Lưu Nhật
              </span>
            </h4>
          </div>
        </div>

        <button
          onClick={handleRecalculate}
          disabled={isSpinning}
          className="px-3.5 py-1.5 rounded-xl bg-slate-800/40 hover:bg-[#d4af37]/10 border border-slate-700 hover:border-[#d4af37]/35 text-slate-350 hover:text-[#d4af37] text-xs font-serif font-bold transition-all flex items-center justify-center gap-1.5 disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isSpinning ? "animate-spin" : ""}`} />
          <span>Xoay Luân Trận Pháp</span>
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-12 gap-6">
        {/* Left Side: 4 Interactive Cards Grid */}
        <div className="md:col-span-5 grid grid-cols-2 gap-3">
          {categories.map((cat) => {
            const isSelected = selectedCategory === cat.id;
            return (
              <motion.button
                key={cat.id}
                onClick={() => setSelectedCategory(cat.id)}
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.98 }}
                className={`relative p-3.5 rounded-xl border flex flex-col items-center text-center justify-between transition-all duration-300 aspect-square overflow-hidden group ${
                  isSelected
                    ? "bg-[#110c38] border-[#d4af37] shadow-[0_0_20px_rgba(212,175,55,0.15)]"
                    : "bg-black/35 border-slate-800/80 hover:border-[#d4af37]/30 hover:bg-[#07051a]/60"
                }`}
              >
                {/* Background visual halo for selected */}
                {isSelected && (
                  <div className="absolute inset-x-0 bottom-0 h-1 bg-gradient-to-r from-amber-450 via-[#d4af37] to-yellow-600" />
                )}

                {/* Card Header with category name */}
                <div className="flex flex-col items-center gap-1">
                  <div className={`p-1.5 rounded-lg transition-transform duration-300 ${isSelected ? "bg-[#d4af37]/10 scale-110" : "bg-slate-800/50"}`}>
                    {getIcon(cat.id)}
                  </div>
                  <span className="font-serif text-[10px] sm:text-xs text-slate-400 font-medium tracking-wide mt-1">
                    {cat.title}
                  </span>
                </div>

                {/* Big Number glowing display */}
                <div className="my-1">
                  {isSpinning ? (
                    <span className="text-xl font-bold font-serif text-[#d4af37]/45 animate-pulse">??</span>
                  ) : (
                    <span className={`text-3xl sm:text-4xl font-extrabold font-serif bg-gradient-to-br bg-clip-text text-transparent ${cat.color} drop-shadow-[0_2px_10px_rgba(212,175,55,0.1)] tracking-wider`}>
                      {cat.number}
                    </span>
                  )}
                </div>

                {/* Badge Element details */}
                <span className="text-[8px] font-mono uppercase text-[#d4af37]/80 bg-[#d4af37]/5 px-2 py-0.5 rounded border border-[#d4af37]/15">
                  hành {cat.element.split(" ")[0]}
                </span>
              </motion.button>
            );
          })}
        </div>

        {/* Right Side: Analytical Deep Reading Content */}
        <div className="md:col-span-7 flex flex-col justify-between bg-black/45 border border-slate-800/80 rounded-2xl p-5 relative overflow-hidden">
          <div className="absolute top-0 right-0 w-24 h-24 bg-purple-500/[0.01] rounded-full blur-xl pointer-events-none" />

          <AnimatePresence mode="wait">
            <motion.div
              key={activeCategory.id}
              initial={{ opacity: 0, x: 10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -10 }}
              transition={{ duration: 0.25 }}
              className="space-y-4 flex-1 flex flex-col justify-between"
            >
              <div className="space-y-3">
                {/* Header info */}
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    {getIcon(activeCategory.id)}
                    <h5 className="font-serif text-sm md:text-base font-bold text-slate-100">
                      {activeCategory.label} • Số Cát Tường
                    </h5>
                  </div>
                  <div className="text-[10px] font-mono text-[#d4af37] bg-[#d4af37]/10 border border-[#d4af37]/25 px-2 py-0.5 rounded-md">
                    Ngũ Hành: {activeCategory.element}
                  </div>
                </div>

                {/* Main description block */}
                <p className="text-xs sm:text-sm text-slate-350 font-serif leading-relaxed text-justify mt-1">
                  {activeCategory.desc}
                </p>

                {/* Best Hour tip */}
                <div className="p-3 bg-[#110c38]/50 border border-[#d4af37]/15 rounded-xl flex items-start gap-2.5">
                  <Info className="w-4 h-4 text-[#d4af37] mt-0.5 shrink-0" />
                  <div className="space-y-0.5">
                    <span className="text-[9px] font-mono uppercase tracking-widest text-[#d4af37] block font-bold">
                      Khung Giới Hạn Cát Giờ
                    </span>
                    <span className="text-xs text-slate-300 font-serif">
                      {activeCategory.hour}
                    </span>
                  </div>
                </div>
              </div>

              {/* Action and Tips footer */}
              <div className="pt-4 border-t border-slate-800/70 flex flex-col sm:flex-row items-center justify-between gap-3">
                <p className="text-[10px] text-slate-400 font-serif italic text-left flex items-center gap-1.5 leading-snug">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span>{activeCategory.tip}</span>
                </p>

                <button
                  onClick={() => handleCopy(activeCategory.number, activeCategory.label, activeCategory.id)}
                  className={`w-full sm:w-auto py-2 px-4 rounded-xl border flex items-center justify-center gap-1.5 text-xs font-serif font-bold transition-all duration-200 shrink-0 ${
                    copiedId === activeCategory.id
                      ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/35"
                      : "bg-[#d4af37]/15 text-[#d4af37] border-[#d4af37]/35 hover:bg-[#d4af37]/25"
                  }`}
                >
                  {copiedId === activeCategory.id ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>Đã Sao Chép Số</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Sao Chép Bản Mệnh</span>
                    </>
                  )}
                </button>
              </div>
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
};

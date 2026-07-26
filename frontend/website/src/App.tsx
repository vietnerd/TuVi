import React, { useState } from "react";
import { Navbar } from "./components/layout/Navbar";
import { HeroSection } from "./components/layout/HeroSection";
import { ZiweiChartGrid } from "./components/ziwei/ZiweiChartGrid";
import { DetailPanel } from "./components/ziwei/DetailPanel";
import { BirthForm } from "./components/ziwei/BirthForm";
import { DailyTransit } from "./components/ziwei/DailyTransit";
import { LuckyNumbers } from "./components/ziwei/LuckyNumbers";
import { WuXingAnalysis } from "./components/ziwei/WuXingAnalysis";
import FullReadingPanel from "./components/ziwei/FullReadingPanel";
import PaywallModal from "./components/ziwei/PaywallModal";
import { CosmicCanvas } from "./components/CosmicCanvas";
import { useZiweiStore } from "./store/useZiweiStore";
import { 
  Sparkles, 
  HelpCircle, 
  Compass, 
  BookOpen, 
  Moon, 
  Award, 
  Heart, 
  GraduationCap
} from "lucide-react";

export default function App() {
  const { birthInput, isInitial } = useZiweiStore();
  const [formOpen, setFormOpen] = useState(false);
  const [fullReading, setFullReading] = useState("");
  const [readingOpen, setReadingOpen] = useState(false);
  const [readingLoading, setReadingLoading] = useState(false);
  const [readingError, setReadingError] = useState("");
  const [showPaywall, setShowPaywall] = useState(false);

  const handleScrollToChart = () => {
    const chartSec = document.getElementById("chart-section");
    if (chartSec) chartSec.scrollIntoView({ behavior: "smooth" });
  };

  async function handleDeepSeekReading() {
    setReadingLoading(true);
    setReadingError("");
    try {
      // 1. Get proper iztro ziwei data for DeepSeek
      const birthday = birthInput.birthDate;
      const birthHour = parseInt(birthInput.birthTime) || 5;
      const gender = birthInput.gender;

      const zRes = await fetch(`/api/astro/ziwei?birthday=${birthday}&birthHour=${birthHour}&gender=${gender}`);
      const zJson = await zRes.json();
      if (!zJson.success) throw new Error("Không lập được lá số");

      // 2. Call DeepSeek with full data
      const rRes = await fetch("/api/reading/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          birthday, birthHour, gender,
          ziweiData: zJson.data,
          handFeatures: { captured: false },
          faceFeatures: { captured: false },
          janovaRawOutput: null,
        }),
      });
      const rJson = await rRes.json();
      if (!rJson.success) throw new Error(rJson.message || "Lỗi luận giải");

      const text = rJson.reading.fullTextReading || rJson.reading.summary1Min || "";
      setFullReading(text);
      setReadingOpen(true);

      // Persist for reload / PWA handoff
      try {
        localStorage.setItem("tuvi_explore_data", JSON.stringify({
          name: birthInput.name, date: birthday,
          time: birthHour, gender, fullReading: text,
        }));
      } catch (_) {}
    } catch (e: any) {
      setReadingError(e.message || "Có lỗi xảy ra");
    } finally {
      setReadingLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#020208] text-slate-100 font-sans selection:bg-[#d4af37]/20 selection:text-[#d4af37]">
      {/* Cosmic interactive background — native Three.js */}
      <div className="fixed inset-0" style={{ zIndex: 0 }}>
        <CosmicCanvas />
      </div>
      {/* All page content sits above the iframe */}
      <div className="relative" style={{ zIndex: 1 }}>

      {/* 1. Global Navigation Bar */}
      <Navbar />

      {/* 2. Ambient Hero Segment */}
      <HeroSection onScrollToChart={handleScrollToChart} />

      {/* 3. Primary Astrological Dashboard / Interactive Board */}
      <section id="chart-section" className="py-16 px-4 max-w-5xl mx-auto scroll-mt-16">
        <div className="text-center mb-8 space-y-2">
          <div className="inline-flex items-center gap-1.5 justify-center text-xs font-mono uppercase bg-[#d4af37]/10 text-[#d4af37] px-3 py-1 rounded-full border border-[#d4af37]/20">
            <Compass className="w-3.5 h-3.5 animate-spin-slow" />
            <span>Thiên Bàn Bản Đồ</span>
          </div>
          <h2 className="text-2xl sm:text-4xl font-serif text-[#d4af37] font-bold">
            Bản Đồ Thần Số Tử Vi
          </h2>
          <p className="text-slate-400 text-xs sm:text-sm max-w-lg mx-auto font-serif">
            {isInitial 
              ? "Bản đồ hiển thị lá số mẫu hệ mặt trời. Bạn có thể thay đổi sang thông tin sinh của mình bất cứ lúc nào."
              : `Lá số tử vi chiêm tinh sinh của mệnh chủ: Nguyễn Phúc Thập. Nhấp vào các cung số để mở rộng luận giải chi tiết.`
            }
          </p>
        </div>

        {/* 4x4 Grid Board */}
        <div className="relative">
          <ZiweiChartGrid onBirthFormToggle={() => setFormOpen(true)} />
          
          {/* Helpful guide beneath the grid */}
          <p className="text-center text-[10px] sm:text-xs text-slate-400 font-serif mt-4 flex items-center justify-center gap-1.5 opacity-80">
            <Sparkles className="w-3.5 h-3.5 text-[#d4af37]" />
            <span>Nhấn chọn một cung số bất kỳ trong lưới đề gọi AI phân tích cát hung & sao chiếu</span>
          </p>
        </div>

        {/* DeepSeek Full Reading CTA */}
        <div className="mt-10 flex flex-col items-center gap-3">
          {!isInitial && !readingLoading && !fullReading && (
            <button
              onClick={() => setShowPaywall(true)}
              className="group flex items-center gap-3 px-8 py-4 rounded-2xl font-bold text-base tracking-wide transition-all duration-300"
              style={{
                background: "linear-gradient(135deg,#7b2ff7 0%,#8b2020 50%,#d4af37 100%)",
                color: "#fff", boxShadow: "0 0 32px #7b2ff755, 0 4px 24px #00000080",
              }}
            >
              <Sparkles className="w-5 h-5" />
              <span>Nhận Luận Giải Toàn Diện · AI DeepSeek</span>
            </button>
          )}
          {isInitial && (
            <p className="text-xs text-slate-500 font-mono text-center">
              Nhập ngày sinh của bạn để nhận luận giải toàn diện từ AI DeepSeek
            </p>
          )}
          {readingLoading && (
            <div className="flex flex-col items-center gap-3 py-4">
              <div className="flex gap-1.5">
                {[0,1,2,3,4].map(i => (
                  <div key={i} className="w-2 h-2 rounded-full" style={{
                    background: "#d4af37",
                    animation: `pulse 1.2s ease-in-out ${i * 0.2}s infinite`,
                    opacity: 0.4,
                  }} />
                ))}
              </div>
              <p className="text-sm font-serif" style={{ color: "#d4af37" }}>
                Đại sư đang chiêm nghiệm vận mệnh…
              </p>
              <p className="text-xs text-slate-500 font-mono">Thường mất 30–60 giây, xin kiên nhẫn</p>
            </div>
          )}
          {fullReading && !readingOpen && (
            <button
              onClick={() => setReadingOpen(true)}
              className="flex items-center gap-2 px-6 py-3 rounded-full font-bold text-sm"
              style={{ background: "linear-gradient(135deg,#7b2ff7,#d4af37)", color: "#fff" }}
            >
              <span>✨</span> Xem Luận Giải
            </button>
          )}
          {readingError && (
            <p className="text-xs text-red-400 font-mono text-center max-w-sm">{readingError}</p>
          )}
        </div>

        {/* Daily Celestial Transit forecast segment */}
        <div className="mt-12 space-y-8">
          <WuXingAnalysis />
          <DailyTransit />
          <LuckyNumbers />
        </div>
      </section>

      {/* 4. Astrological Insight details / Lineage context section */}
      <section id="intro-section" className="border-t border-[#d4af37]/15 bg-[#0a0723]/75 py-16 px-4">
        <div className="max-w-4xl mx-auto space-y-12">
          <div className="text-center space-y-2">
            <div className="inline-flex items-center gap-1 py-1 px-3 rounded-full border border-[#d4af37]/25 bg-[#d4af37]/5 text-[#d4af37] text-[10px] font-mono uppercase tracking-widest mx-auto">
              <BookOpen className="w-3.5 h-3.5" />
              <span>Sơ đồ giải nghĩa</span>
            </div>
            <h3 className="text-2xl md:text-3xl font-serif text-[#d4af37] font-bold">
              Thập Nhị Cung Hệ Trong Cuộc Đời
            </h3>
            <p className="text-slate-400 text-xs max-w-md mx-auto font-serif">
              Mỗi vị trí trong 12 ô của bản đồ tượng trưng cho một khía cạnh cơ bản của nhân duyên và số kiếp.
            </p>
          </div>

          {/* Palace Definitions Grid items */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5 text-slate-300 font-serif text-sm">
            <div className="bg-[#080518]/80 p-5 rounded-xl border border-[#d4af37]/10 space-y-2">
              <div className="flex items-center gap-2 mb-1">
                <div className="w-6 h-6 rounded-md bg-[#d4af37]/15 text-[#d4af37] flex items-center justify-center text-xs font-bold font-serif">I</div>
                <h4 className="text-[#d4af37] font-bold">Cung MỆNH (Self)</h4>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Tâm điểm toàn lá số, đại diện cho bản chất con người, dung mạo, năng lực bẩm sinh, cá tính, thềm móng cát hung chung của cả đời người.
              </p>
            </div>

            <div className="bg-[#080518]/80 p-5 rounded-xl border border-[#d4af37]/10 space-y-2">
              <div className="flex items-center gap-2 mb-1">
                <div className="w-6 h-6 rounded-md bg-[#d4af37]/15 text-[#d4af37] flex items-center justify-center text-xs font-bold font-serif">II</div>
                <h4 className="text-[#d4af37] font-bold">Quan Lộc (Career)</h4>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Cửa ngõ sự nghiệp, học vấn, thi cử, phản ánh đường công danh thăng tiến vững chãi hay thăng trầm biến động của mệnh chủ.
              </p>
            </div>

            <div className="bg-[#080518]/80 p-5 rounded-xl border border-[#d4af37]/10 space-y-2">
              <div className="flex items-center gap-2 mb-1">
                <div className="w-6 h-6 rounded-md bg-[#d4af37]/15 text-[#d4af37] flex items-center justify-center text-xs font-bold font-serif">III</div>
                <h4 className="text-[#d4af37] font-bold">Tài Bạch (Wealth)</h4>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Nguồn lực tài chính, tiền tài, khả năng tích lũy và dòng lưu chuyển của ngân sách cá nhân trong cuộc đời phú quý hay đạm bạc.
              </p>
            </div>

            <div className="bg-[#080518]/80 p-5 rounded-xl border border-[#d4af37]/10 space-y-2">
              <div className="flex items-center gap-2 mb-1">
                <div className="w-6 h-6 rounded-md bg-[#d4af37]/15 text-[#d4af37] flex items-center justify-center text-xs font-bold font-serif">IV</div>
                <h4 className="text-[#d4af37] font-bold">Phu Thê (Spouse)</h4>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Đường duyên nợ, phối ngẫu, tình cảm vợ chồng, phản ánh dung mạo và tính tình người bạn đời sánh vai đi cùng bạn.
              </p>
            </div>

            <div className="bg-[#080518]/80 p-5 rounded-xl border border-[#d4af37]/10 space-y-2">
              <div className="flex items-center gap-2 mb-1">
                <div className="w-6 h-6 rounded-md bg-[#d4af37]/15 text-[#d4af37] flex items-center justify-center text-xs font-bold font-serif">V</div>
                <h4 className="text-[#d4af37] font-bold">Thiên Di (Travel)</h4>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Khả năng dịch chuyển di chuyển ngoài xã hội, giao du bè bạn, đi xa lập nghiệp hay định cư định vị viễn xứ.
              </p>
            </div>

            <div className="bg-[#080518]/80 p-5 rounded-xl border border-[#d4af37]/10 space-y-2">
              <div className="flex items-center gap-2 mb-1">
                <div className="w-6 h-6 rounded-md bg-[#d4af37]/15 text-[#d4af37] flex items-center justify-center text-xs font-bold font-serif">VI</div>
                <h4 className="text-[#d4af37] font-bold">Phúc Đức (Karma)</h4>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Cung vô cùng đặc biệt biểu thị linh hồn, tư duy thầm kín, tuổi thọ, dòng phúc khí tổ tiên dày hay mỏng nâng đỡ vận mệnh.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Footer copyright */}
      <footer className="py-12 border-t border-[#d4af37]/10 text-center text-[11px] text-slate-400 font-mono space-y-1 bg-[#050314]/80">
        <p>© 2026 Tử Vi AI · tuviai.net. Bảo lưu mọi quyền phong bửu.</p>
        <p className="text-[#d4af37]/60">Năng lượng Địa Chi vũ trụ tuần hoàn vĩnh cửu.</p>
      </footer>

      {/* 5. Detail sliding Side Panel showing AI and caching interpretations */}
      <DetailPanel />

      {/* Full DeepSeek reading panel — controlled (generated here) or uncontrolled (PWA handoff) */}
      <FullReadingPanel
        reading={fullReading || undefined}
        open={fullReading ? readingOpen : undefined}
        onClose={fullReading ? () => setReadingOpen(false) : undefined}
        name={birthInput.name}
        date={birthInput.birthDate}
        gender={birthInput.gender}
      />

      {/* 6. Smooth Overlay modal form for birth details updating */}
      {formOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
          <div 
            onClick={() => setFormOpen(false)}
            className="absolute inset-0 bg-black/90 backdrop-blur-sm"
          />
          <div className="relative z-10 w-full max-w-lg">
            <BirthForm onClose={() => setFormOpen(false)} />
          </div>
        </div>
      )}

      </div>{/* end relative z-1 content wrapper */}

      {/* Payment gate modal */}
      {showPaywall && (
        <PaywallModal
          birthDate={birthInput.birthDate}
          gender={birthInput.gender}
          onUnlocked={() => { setShowPaywall(false); handleDeepSeekReading(); }}
          onClose={() => setShowPaywall(false)}
        />
      )}
    </div>
  );
}

import React, { useState, useEffect } from "react";
import { motion, AnimatePresence } from "motion/react";
import { useZiweiStore } from "../../store/useZiweiStore";
import { MagicLoader } from "../ui/MagicLoader";
import { ReadingSkeleton } from "../ui/Skeleton";
import { X, Sparkles, HelpCircle, Compass, ShieldAlert, CheckCircle2, ChevronRight, Zap, Share2, Volume2, VolumeX, Play, Pause, Square } from "lucide-react";
import { ShareModal } from "./ShareModal";

export const DetailPanel = () => {
  const { selectedCung, setSelectedCung, birthInput } = useZiweiStore();
  
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [tone, setTone] = useState<"spiritual" | "logical">("spiritual");
  const [isShareOpen, setIsShareOpen] = useState(false);

  // Text to Speech playback states
  const [isPlayingSpeech, setIsPlayingSpeech] = useState(false);
  const [isPausedSpeech, setIsPausedSpeech] = useState(false);

  // Stop speech synthesis on unmount, tone change, or selectedCung changes
  useEffect(() => {
    return () => {
      if (typeof window !== "undefined" && window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
    };
  }, [selectedCung, tone]);

  const handlePlaySpeech = () => {
    if (typeof window === "undefined" || !window.speechSynthesis) {
      alert("Trình duyệt không hỗ trợ đọc văn bản tự động (Web Speech API).");
      return;
    }

    if (isPausedSpeech && isPlayingSpeech) {
      window.speechSynthesis.resume();
      setIsPausedSpeech(false);
      return;
    }

    if (isPlayingSpeech) {
      window.speechSynthesis.pause();
      setIsPausedSpeech(true);
      return;
    }

    // Cancel any current speaking first
    window.speechSynthesis.cancel();

    // Compose rich metadata text to speak natively in Vietnamese
    const textParts = [
      `Bản đồ Thần số Tử Vi. Luận giải cung ${selectedCung?.name || ""}.`,
      data?.summary ? `Lời tựa vận mệnh: ${data.summary}` : "",
      data?.analysis ? `Chi tiết phân tích: ${data.analysis}` : "",
      data?.advice ? `Lời khuyên răn cát tường: ${data.advice}` : ""
    ].filter(Boolean);

    const fullText = textParts.join(" \n ");

    const utterance = new SpeechSynthesisUtterance(fullText);
    
    // Select the best available Vietnamese voice
    const voices = window.speechSynthesis.getVoices();
    const viVoice = voices.find(v => v.lang === "vi-VN" || v.lang.includes("vi_VN") || v.lang.startsWith("vi"));
    if (viVoice) {
      utterance.voice = viVoice;
    }
    
    utterance.lang = "vi-VN";
    utterance.rate = 0.92;  // slower, highly pristine and atmospheric pacing
    utterance.pitch = 1.0;  // balanced vocal depth

    utterance.onend = () => {
      setIsPlayingSpeech(false);
      setIsPausedSpeech(false);
    };

    utterance.onerror = (e) => {
      console.warn("Speech Synthesis experienced a notification flow:", e);
      setIsPlayingSpeech(false);
      setIsPausedSpeech(false);
    };

    setIsPlayingSpeech(true);
    setIsPausedSpeech(false);
    window.speechSynthesis.speak(utterance);
  };

  const handleStopSpeech = () => {
    if (typeof window !== "undefined" && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
    setIsPlayingSpeech(false);
    setIsPausedSpeech(false);
  };

  // In-session cache mapping for 0ms response time
  const [cache, setCache] = useState<Record<string, any>>({});

  // Trigger preview state immediately to avoid empty layout
  const handleShowPreview = (cungName: string, stars: string[]) => {
    setData({
      summary: `Luận giải lâm thời cung ${cungName} đang hòa nhịp với tinh anh bản mệnh của bạn.`,
      traits: ["Đang phân tích", "Kết nối thiên hà", "Giải mã sao số"],
      analysis: `Cung ${cungName} tụ tập quần tinh gồm [${stars.join(", ")}]. Hãy chờ đón bản phân tích sâu rộng từ trí tuệ nhân tạo Gemini giúp phác thảo thế lợp phong thủy, sự nghiệp tài bạch trong vài tích tắc...`,
      advice: "Hãy điều hòa hơi thở sâu, chuẩn bị tinh thần đón nhận thông điệp từ vũ trụ."
    });
  };

  const fetchReading = async (forceRefresh = false) => {
    if (!selectedCung) return;

    const cacheKey = `${birthInput.name}-${birthInput.birthDate}-${selectedCung.name}-${tone}`;

    // 1. Check local session cache first
    if (!forceRefresh && cache[cacheKey]) {
      console.log("Cached reading found! Serving immediately.");
      setData(cache[cacheKey]);
      return;
    }

    setLoading(true);

    try {
      // Show instant preview
      handleShowPreview(selectedCung.name, [...selectedCung.mainStars, ...selectedCung.stars]);

      // 2. Fetch from Express Backend API Route
      const res = await fetch("/api/readings", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          cungName: selectedCung.name,
          stars: [...selectedCung.mainStars, ...selectedCung.stars],
          inputData: birthInput,
          tone: tone,
        }),
      });

      if (!res.ok) {
        throw new Error("API Connection Failed");
      }

      const resData = await res.json();
      
      // Update data and save to state cache
      setData(resData);
      setCache(prev => ({
        ...prev,
        [cacheKey]: resData
      }));
    } catch (error) {
      console.error("Failed to load AI astrological reading:", error);
      // Fallback already assigned via handleShowPreview or fallback from server, so do nothing destructive
      setData({
        summary: `Mối nối huyền học đến cung ${selectedCung.name} tạm nghẽn nhịp.`,
        traits: ["Nhẫn nại kiến tâm", "Rèn luyện ý chí", "Tâm tĩnh trí thông"],
        analysis: `Vũ trụ đang điều phối lại các dòng năng lượng cát tinh xung quanh hai chòm sao chính. Bản mệnh của bạn tại cung này vẫn tràn đầy ánh hào quang cát lợi, hãy chú trọng vào việc phát triển nội tại và không nóng vội ứng phó cục diện.`,
        advice: "Hãy thong thả chờ đợi ít phút rồi nhấn nút làm sạch để gọi lại trí tuệ tinh tú."
      });
    } finally {
      setLoading(false);
    }
  };

  const selectedCungName = selectedCung?.name;
  const birthInputName = birthInput.name;
  const birthInputGender = birthInput.gender;
  const birthInputDate = birthInput.birthDate;
  const birthInputTime = birthInput.birthTime;

  // Re-fetch when palace, tone style, or user profile changes
  useEffect(() => {
    if (selectedCung) {
      fetchReading();
      setIsShareOpen(false);
    }
  }, [selectedCungName, tone, birthInputName, birthInputGender, birthInputDate, birthInputTime]);

  return (
    <AnimatePresence>
      {selectedCung && (
        <>
          {/* Backdrop Shadow Overlay */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 0.5 }}
            exit={{ opacity: 0 }}
            onClick={() => setSelectedCung(null)}
            className="fixed inset-0 bg-black/80 z-[80] backdrop-blur-sm"
          />

          {/* Slide-out Sidebar Panel */}
          <motion.div
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ type: "spring", damping: 25, stiffness: 180 }}
            style={{ contentVisibility: "auto" }}
            className="fixed right-0 top-0 h-full w-full sm:w-[450px] md:w-[500px] bg-[#080518] border-l border-[#d4af37]/30 shadow-2xl z-[90] flex flex-col justify-between"
          >
            {/* Panel Head */}
            <div className="p-4 md:p-6 border-b border-[#d4af37]/15 flex items-center justify-between bg-[#0b0826]">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-lg bg-[#d4af37]/10 border border-[#d4af37]/25">
                  <Compass className="w-5 h-5 text-[#d4af37] animate-spin-slow" />
                </div>
                <div>
                  <h2 className="font-serif text-[#d4af37] text-lg md:text-xl font-bold tracking-wide">
                    Cung {selectedCung.name}
                  </h2>
                  <p className="text-[10px] text-slate-400 font-mono tracking-widest uppercase">
                    Địa chỉ: {selectedCung.animal} • Ngũ Hành: {selectedCung.elements}
                  </p>
                </div>
              </div>

              <button
                onClick={() => setSelectedCung(null)}
                className="p-1.5 rounded-full hover:bg-slate-800/50 text-[#d4af37] hover:text-white transition-all border border-transparent hover:border-[#d4af37]/20"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Panel Body Content scrollable */}
            <div className="flex-1 overflow-y-auto p-4 md:p-6 space-y-6 custom-scrollbar-style">
              
              {/* Tone Selection Control */}
              <div className="flex flex-col gap-2 p-3 bg-[#0d0a2c]/65 border border-[#d4af37]/15 rounded-xl">
                <span className="text-[10px] text-[#d4af37] font-mono uppercase tracking-wider block">
                  Phong cách luận văn (Tone)
                </span>
                <div className="grid grid-cols-2 gap-2 mt-1">
                  <button
                    onClick={() => setTone("spiritual")}
                    className={`py-1.5 px-3 rounded-lg text-xs font-serif font-semibold tracking-wide flex items-center justify-center gap-1.5 transition-all ${
                      tone === "spiritual"
                        ? "bg-gradient-to-r from-[#d4af37] to-amber-600 text-[#070518] shadow-md border border-transparent"
                        : "border border-slate-700/50 text-slate-400 hover:bg-slate-800/30"
                    }`}
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Tâm Linh Cổ Phong
                  </button>
                  <button
                    onClick={() => setTone("logical")}
                    className={`py-1.5 px-3 rounded-lg text-xs font-serif font-semibold tracking-wide flex items-center justify-center gap-1.5 transition-all ${
                      tone === "logical"
                        ? "bg-gradient-to-r from-[#d4af37] to-amber-600 text-[#070518] shadow-md border border-transparent"
                        : "border border-slate-700/50 text-slate-400 hover:bg-slate-800/30"
                    }`}
                  >
                    <Zap className="w-3.5 h-3.5" />
                    Thực Tế Khoa Học
                  </button>
                </div>
              </div>

              {/* Show Loader if generating */}
              {loading ? (
                <div className="space-y-4">
                  <MagicLoader message={`HỎI Ý KIẾN VŨ TRỤ (${tone === "spiritual" ? "Tâm Linh" : "Thực Tế"})...`} />
                  <ReadingSkeleton />
                </div>
              ) : (
                data && (
                  <motion.div
                    key={`${selectedCung.name}-${tone}`}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.4 }}
                    className="space-y-5"
                  >
                    {/* Web Speech Text-to-Speech Player Bar */}
                    <div className="bg-[#100d32]/80 border border-[#d4af37]/30 rounded-2xl p-4 flex flex-col sm:flex-row items-center justify-between gap-4 shadow-[0_4px_25px_rgba(212,175,55,0.06)] relative overflow-hidden group">
                      <div className="absolute inset-0 bg-gradient-to-r from-amber-500/[0.03] to-purple-500/[0.03]" />
                      <div className="relative z-10 flex items-center gap-3 w-full sm:w-auto">
                        <div className={`p-2.5 rounded-full flex items-center justify-center transition-all duration-300 ${isPlayingSpeech && !isPausedSpeech ? "bg-amber-500/20 text-[#d4af37] animate-pulse shadow-[0_0_15px_rgba(212,175,55,0.2)]" : "bg-[#d4af37]/10 text-slate-400"}`}>
                          {isPlayingSpeech && !isPausedSpeech ? <Volume2 className="w-5 h-5" /> : <VolumeX className="w-5 h-5" />}
                        </div>
                        <div className="text-left">
                          <h5 className="font-serif text-xs md:text-sm font-bold text-[#d4af37] flex items-center gap-1.5">
                            Nghe Luận Giải AI
                            {isPlayingSpeech && !isPausedSpeech && (
                              <span className="flex gap-0.5 items-center justify-center h-3">
                                <span className="w-0.5 h-2.5 bg-[#d4af37] rounded-full animate-bounce" style={{ animationDelay: "0ms" }} />
                                <span className="w-0.5 h-1.5 bg-[#d4af37] rounded-full animate-bounce" style={{ animationDelay: "150ms" }} />
                                <span className="w-0.5 h-2 bg-[#d4af37] rounded-full animate-bounce" style={{ animationDelay: "300ms" }} />
                              </span>
                            )}
                          </h5>
                          <p className="text-[10px] text-slate-400 font-serif leading-relaxed mt-0.5">
                            {isPlayingSpeech 
                              ? (isPausedSpeech ? "Đang tạm dừng đọc bản luận giải..." : "Đang đọc bản luận giải tiếng việt sinh động...") 
                              : "Nghe đọc thần số vận mệnh bằng giọng ảo vũ trụ"
                            }
                          </p>
                        </div>
                      </div>

                      <div className="relative z-10 flex items-center gap-2 w-full sm:w-auto justify-end">
                        <button
                          onClick={handlePlaySpeech}
                          className={`flex-1 sm:flex-none py-2 px-3.5 rounded-xl border flex items-center justify-center gap-1.5 text-xs font-serif font-bold transition-all duration-200 ${
                            isPlayingSpeech && !isPausedSpeech
                              ? "bg-amber-500/10 text-amber-400 border-amber-500/35 hover:bg-amber-500/20"
                              : "bg-[#d4af37]/15 text-[#d4af37] border-[#d4af37]/35 hover:bg-[#d4af37]/25"
                          }`}
                        >
                          {isPlayingSpeech && !isPausedSpeech ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                          <span>{isPlayingSpeech && !isPausedSpeech ? "Tạm Dừng" : (isPausedSpeech ? "Tiếp Tục" : "Phát Âm")}</span>
                        </button>
                        
                        {isPlayingSpeech && (
                          <button
                            onClick={handleStopSpeech}
                            className="py-2 px-3.5 rounded-xl bg-rose-500/10 text-rose-400 border border-rose-500/30 hover:bg-rose-500/20 text-xs font-serif font-bold transition-all duration-200 flex items-center justify-center gap-1"
                          >
                            <Square className="w-3.5 h-3.5 fill-rose-400/20" />
                            <span>Dừng</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Summary Section */}
                    {data.summary && (
                      <div className="border-l-2 border-[#d4af37] pl-4">
                        <p className="text-slate-200 font-serif text-sm italic leading-relaxed">
                          "{data.summary}"
                        </p>
                      </div>
                    )}

                    {/* Traits tags */}
                    {data.traits && Array.isArray(data.traits) && (
                      <div className="flex flex-wrap gap-1.5">
                        {data.traits.map((trait: string, idx: number) => (
                          <span
                            key={idx}
                            className="text-[10px] md:text-xs font-mono font-medium px-2.5 py-0.5 rounded-full border border-[#d4af37]/30 text-[#d4af37] bg-[#d4af37]/10 tracking-wide"
                          >
                            # {trait}
                          </span>
                        ))}
                      </div>
                    )}

                    {/* Constellation Stars list card inside the palace */}
                    <div className="bg-[#0b0826] border border-[#d4af37]/10 p-3.5 rounded-xl">
                      <div className="text-[10px] text-slate-400 uppercase tracking-widest font-mono mb-2">
                        Tinh Tú Tụ Hội Chiếu Cung
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        {selectedCung.mainStars.map((s, i) => (
                          <div key={i} className="flex items-center gap-1.5 text-xs text-rose-400 font-serif">
                            <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
                            <span>Chính Tinh: {s}</span>
                          </div>
                        ))}
                        {selectedCung.stars.map((s, i) => (
                          <div key={i} className="flex items-center gap-1.5 text-xs text-slate-300 font-mono">
                            <span className="w-1 h-1 rounded-sm bg-indigo-400" />
                            <span>Phụ Tinh: {s}</span>
                          </div>
                        ))}
                        {selectedCung.mainStars.length === 0 && (
                          <div className="col-span-2 text-slate-500 font-mono text-[10px] italic">
                            Không có chính tinh đóng (Cung Vô Chính Diệu - mượn chính tinh cung đối diện).
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Analysis Section Card */}
                    {data.analysis && (
                      <div className="bg-[#110e30]/80 p-4 md:p-5 rounded-2xl border border-[#d4af37]/15">
                        <h4 className="text-[#d4af37] font-serif text-sm font-bold mb-3 flex items-center gap-2 pb-1.5 border-b border-[#d4af37]/10 uppercase tracking-wider">
                          <CheckCircle2 className="w-4 h-4 text-[#d4af37]" />
                          Bản Phân Tích Linh Bản Tử Vi
                        </h4>
                        <p className="text-slate-300 text-xs md:text-sm leading-relaxed whitespace-pre-line font-serif md:px-1">
                          {data.analysis}
                        </p>
                      </div>
                    )}

                    {/* Advice / Expert Advice Section */}
                    {data.advice && (
                      <div className="bg-gradient-to-r from-[#d4af37]/15 to-amber-700/5 p-4 md:p-5 rounded-2xl border border-[#d4af37]/35 relative">
                        <div className="absolute top-0 right-0 p-1 bg-[#d4af37]/10 border-b border-l border-[#d4af37]/30 text-[#d4af37] rounded-bl-xl text-[8px] tracking-wider uppercase font-mono">
                          Tinh Hoa Chiêm Nghiệm
                        </div>
                        <h4 className="text-[#d4af37] font-serif text-sm font-bold mb-2 uppercase tracking-wide flex items-center gap-2">
                          <Sparkles className="w-4 h-4 text-[#d4af37]" />
                          Lời Khuyên Khai Sáng Cát Vận
                        </h4>
                        <p className="text-slate-200 text-xs md:text-sm leading-relaxed font-serif">
                          {data.advice}
                        </p>
                      </div>
                    )}

                    {/* Share Button Block */}
                    <div className="pt-2">
                      <button
                        onClick={() => setIsShareOpen(true)}
                        className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-[#d4af37] via-amber-500 to-yellow-600 hover:from-amber-500 hover:to-yellow-500 text-[#070518] text-xs sm:text-sm font-serif font-bold tracking-wider flex items-center justify-center gap-2 shadow-[0_4px_20px_rgba(212,175,55,0.25)] transition-all transform hover:scale-[1.01] active:scale-[0.99]"
                      >
                        <Share2 className="w-4 h-4 text-[#070518]" />
                        <span>Chia Sẻ Thẻ Mệnh Số • Cung {selectedCung.name}</span>
                      </button>
                    </div>
                  </motion.div>
                )
              )}
            </div>

            {/* Panel Foot info */}
            <div className="p-4 border-t border-[#d4af37]/15 bg-[#0b0826] text-center text-[10px] text-slate-500 font-mono">
              Ý nghĩa khoa học của cung dựa trên dữ liệu lá số Tử Vi thực của {birthInput.name || "mệnh chủ"}.
            </div>
          </motion.div>

          {/* Share Modal overlay portal */}
          <ShareModal 
            isOpen={isShareOpen} 
            onClose={() => setIsShareOpen(false)} 
            palace={selectedCung}
            birthInput={birthInput}
            readingData={data}
          />
        </>
      )}
    </AnimatePresence>
  );
};

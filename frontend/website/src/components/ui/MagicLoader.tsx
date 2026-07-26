import React from "react";
import { motion } from "motion/react";
import { Sparkles } from "lucide-react";

export const MagicLoader = ({ message = "ĐANG THÔNG LINH..." }: { message?: string }) => {
  return (
    <div className="flex flex-col items-center justify-center p-8 bg-[#0b0826]/40 rounded-xl border border-[#d4af37]/10 backdrop-blur-sm shadow-xl relative overflow-hidden my-6">
      {/* Mystical Background Orbits */}
      <div className="absolute inset-0 opacity-10 bg-[radial-gradient(circle_at_center,_var(--tw-gradient-stops))] from-[#d4af37]/20 via-transparent to-transparent pointer-events-none" />
      
      <div className="relative w-20 h-20 mb-6 flex items-center justify-center">
        {/* Outer Pulsing Glow */}
        <div className="absolute inset-0 rounded-full bg-[#d4af37]/5 animate-ping duration-1000" />
        
        {/* Spinning Mystical Ring */}
        <motion.div
          animate={{ rotate: 360 }}
          transition={{ duration: 3, repeat: Infinity, ease: "linear" }}
          className="absolute inset-0 border-t-2 border-r-2 border-b border-l border-t-[#d4af37] border-r-transparent border-b-[#d4af37]/20 border-l-[#d4af37]/25 rounded-full"
        />
        
        {/* Inner Counter-spinning Ring */}
        <motion.div
          animate={{ rotate: -360 }}
          transition={{ duration: 4.5, repeat: Infinity, ease: "linear" }}
          className="absolute w-12 h-12 border-b-2 border-l-2 border-t border-r border-b-[#f59e0b] border-l-transparent border-t-[#f59e0b]/25 border-r-[#f59e0b]/20 rounded-full"
        />

        {/* Center Sparkle */}
        <Sparkles className="w-6 h-6 text-[#d4af37] animate-pulse" />
      </div>

      <motion.p
        animate={{ opacity: [0.5, 1, 0.5] }}
        transition={{ duration: 2, repeat: Infinity }}
        className="text-[#d4af37] font-serif tracking-widest text-[#d4af37]/90 text-sm font-medium text-center uppercase"
      >
        {message}
      </motion.p>
      
      <p className="text-[10px] text-slate-400 font-mono mt-2 tracking-wide text-center">
        Kết nối dòng năng lượng Địa Chi và Thái Tiêu linh tú...
      </p>
    </div>
  );
};

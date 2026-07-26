import React from "react";
import { motion } from "motion/react";
import { Sparkles, Compass, Moon } from "lucide-react";

export const Navbar = () => {
  return (
    <motion.nav
      initial={{ y: -100 }}
      animate={{ y: 0 }}
      className="fixed top-0 w-full z-50 px-6 py-4 flex justify-between items-center bg-[#070518]/60 backdrop-blur-md border-b border-[#d4af37]/15"
    >
      <div className="flex items-center gap-2">
        <div className="relative p-1 rounded-lg bg-[#8b2020] border border-[#d4af37]/40 flex items-center justify-center" style={{ width: 36, height: 36 }}>
          <span className="font-serif text-2xl leading-none text-[#f6e6c3]">占</span>
        </div>
        <div className="flex flex-col">
          <span className="font-serif text-lg tracking-wider font-bold leading-tight">
            <span className="text-[#f6e6c3]">Tử Vi </span>
            <span className="text-transparent bg-clip-text bg-gradient-to-r from-[#a855f7] to-[#d4af37]">AI</span>
          </span>
          <span className="text-[9px] uppercase tracking-widest text-[#94a3b8] font-mono">Thiên Bàn · Vận Mệnh</span>
        </div>
      </div>

      <div className="hidden md:flex items-center gap-8 text-xs font-mono uppercase tracking-widest text-[#94a3b8]">
        <a href="#chart-section" className="hover:text-[#d4af37] transition-colors flex items-center gap-1.5">
          <Compass className="w-3.5 h-3.5" /> Bản Đồ Sao
        </a>
        <a href="#intro-section" className="hover:text-[#d4af37] transition-colors flex items-center gap-1.5">
          <Moon className="w-3.5 h-3.5" /> Luận Số Mệnh
        </a>
      </div>

      <div className="flex items-center gap-3">
        <a 
          href="#chart-section"
          className="px-4 py-1.5 rounded-full border border-[#d4af37]/40 text-[#d4af37] text-xs font-mono tracking-wider hover:bg-[#d4af37]/10 hover:border-[#d4af37] transition-all"
        >
          Lập Bản Đồ
        </a>
      </div>
    </motion.nav>
  );
};

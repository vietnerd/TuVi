import React from "react";

export const ReadingSkeleton = () => {
  return (
    <div className="animate-pulse space-y-5 p-2">
      {/* Header Skeleton */}
      <div className="flex items-center gap-3">
        <div className="h-8 bg-[#d4af37]/15 rounded-md w-1/3 border border-[#d4af37]/5" />
        <div className="h-4 bg-slate-700/30 rounded-full w-24" />
      </div>

      {/* Intro paragraph skeleton */}
      <div className="space-y-2 border-l-2 border-[#d4af37]/20 pl-4">
        <div className="h-4 bg-[#d4af37]/5 rounded w-full" />
        <div className="h-4 bg-[#d4af37]/5 rounded w-5/6" />
      </div>

      {/* Tags skeleton */}
      <div className="flex gap-2">
        <div className="h-6 bg-[#d4af37]/10 rounded-full w-20 border border-[#d4af37]/5" />
        <div className="h-6 bg-[#d4af37]/10 rounded-full w-24 border border-[#d4af37]/5" />
        <div className="h-6 bg-[#d4af37]/10 rounded-full w-16 border border-[#d4af37]/5" />
      </div>

      {/* Long analysis Card skeleton */}
      <div className="bg-[#1a1535]/35 border border-[#d4af37]/10 rounded-xl p-4 space-y-3">
        <div className="h-5 bg-slate-700/30 rounded w-1/4" />
        <div className="h-3.5 bg-slate-700/20 rounded w-full" />
        <div className="h-3.5 bg-slate-700/20 rounded w-11/12" />
        <div className="h-3.5 bg-slate-700/20 rounded w-5/6" />
        <div className="h-3.5 bg-slate-700/20 rounded w-full" />
      </div>

      {/* Advice block skeleton */}
      <div className="bg-gradient-to-r from-[#d4af37]/10 to-transparent p-4 rounded-xl border border-[#d4af37]/15 space-y-2">
        <div className="h-5 bg-[#d4af37]/20 rounded w-1/3" />
        <div className="h-3.5 bg-slate-700/20 rounded w-5/6" />
      </div>
    </div>
  );
};

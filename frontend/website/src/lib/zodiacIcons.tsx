import React from "react";
import { 
  Mouse, 
  Sparkle, 
  Cat, 
  Bird, 
  Dog 
} from "lucide-react";

// Minimalist, luxury modern SVGs for animals that Lucide lacks
// We create beautiful, crisp gold line art paths that scale nicely using className.
export const ZodiacIcon = ({ animal, className = "w-6 h-6 text-mystic-gold" }: { animal: string; className?: string }) => {
  const normalized = animal.trim();

  // Custom high-contrast line-art vector renderings for Eastern Zodiac
  switch (normalized) {
    case "Tý": // Rat / Mouse
      return <Mouse className={className} strokeWidth={1} />;
      
    case "Sửu": // Ox / Cow
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" className={className} strokeWidth={1} strokeLinecap="round" strokeLinejoin="round">
          {/* Head & Horns of Ox */}
          <path d="M5 4c1-1 3-2 7-1s6 1 7 1" />
          <path d="M12 21c-4.418 0-8-2-8-4.5V11c0-2.5 3.582-4 8-4s8 1.5 8 4v5.5c0 2.5-3.582 4.5-8 4.5z" />
          <circle cx="9" cy="12" r="1" fill="currentColor" />
          <circle cx="15" cy="12" r="1" fill="currentColor" />
          <path d="M8 8V6" />
          <path d="M16 8V6" />
        </svg>
      );

    case "Dần": // Tiger
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" className={className} strokeWidth={1} strokeLinecap="round" strokeLinejoin="round">
          {/* Tiger Ears & Mystical face structure */}
          <rect x="3" y="7" width="18" height="14" rx="4" />
          <path d="M7 7l-2-4h3l2 4" />
          <path d="M17 7l2-4h-3l-2 4" />
          <path d="M12 11v4l-2-2m4 0l-2 2" />
          <path d="M4 14h3" />
          <path d="M20 14h-3" />
          <path d="M10 18h4" />
        </svg>
      );

    case "Mão": // Cat
      return <Cat className={className} strokeWidth={1} />;

    case "Thìn": // Dragon
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" className={className} strokeWidth={1} strokeLinecap="round" strokeLinejoin="round">
          {/* Majestic Dragon whisker & facial line structure */}
          <path d="M12 2l4 4H8l4-4z" />
          <path d="M4 8h16l-3 7H7L4 8z" />
          <path d="M7 15l-3 6" />
          <path d="M17 15l3 6" />
          <circle cx="9" cy="11" r="1" />
          <circle cx="15" cy="11" r="1" />
          <path d="M12 13h.01" strokeWidth={2} />
        </svg>
      );

    case "Tỵ": // Snake
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" className={className} strokeWidth={1} strokeLinecap="round" strokeLinejoin="round">
          {/* Spiraled Snake motif */}
          <path d="M12 2a4 4 0 0 1 4 4v2a4 4 0 0 1-8 0V6a4 4 0 0 1 4-4z" />
          <path d="M10 12c-2 0-4 1.5-4 4s2 4 4 4s4-1.5 4-4s-2-4-4-4z" />
          <path d="M12 8v4" />
          <path d="M14 18c2 0 4 1 4 3" />
        </svg>
      );

    case "Ngọ": // Horse
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" className={className} strokeWidth={1} strokeLinecap="round" strokeLinejoin="round">
          {/* Proud horse profile */}
          <path d="M7 21h4.5l3-6l-2-8h-3l-3 4l-.5 4.5L3 21h4z" />
          <path d="M12.5 15h3.5l5-7v4l-4.5 5.5l-4 1.5" />
          <path d="M10 7a1 1 0 1 0 0-2 1 1 0 0 0 0 2z" />
        </svg>
      );

    case "Mùi": // Goat
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" className={className} strokeWidth={1} strokeLinecap="round" strokeLinejoin="round">
          {/* Ram/Goat downward curving horns */}
          <circle cx="12" cy="13" r="6" />
          <path d="M8 8C7 5 9 2 12 5" />
          <path d="M16 8c1-3-1-6-4-3" />
          <path d="M10 13h4" />
          <path d="M12 11v4" />
          <path d="M12 19v2" />
        </svg>
      );

    case "Thân": // Monkey
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" className={className} strokeWidth={1} strokeLinecap="round" strokeLinejoin="round">
          {/* Cute monkey circular ear pattern */}
          <circle cx="12" cy="12" r="8" />
          <circle cx="3.5" cy="12" r="1.5" />
          <circle cx="20.5" cy="12" r="1.5" />
          {/* Eyes & smile */}
          <circle cx="9.5" cy="10.5" r="1" />
          <circle cx="14.5" cy="10.5" r="1" />
          <path d="M9 15c1 1 3 1 4 0" />
        </svg>
      );

    case "Dậu": // Rooster / Bird
      return <Bird className={className} strokeWidth={1} />;

    case "Tuất": // Dog
      return <Dog className={className} strokeWidth={1} />;

    case "Hợi": // Pig
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" className={className} strokeWidth={1} strokeLinecap="round" strokeLinejoin="round">
          {/* Pig snout and curly tail motif */}
          <rect x="4" y="6" width="16" height="13" rx="5" />
          <circle cx="11" cy="12" r="2" />
          <circle cx="10.2" cy="12" r="0.3" fill="currentColor" />
          <circle cx="11.8" cy="12" r="0.3" fill="currentColor" />
          <path d="M5 8c-.5-1.5-2-2-3-1" />
          <path d="M19 8c.5-1.5 2-2 3-1" />
          <path d="M20 12c1.5-.5 2 1 1.5 2" />
        </svg>
      );

    default:
      return <Sparkle className={className} strokeWidth={1} />;
  }
};

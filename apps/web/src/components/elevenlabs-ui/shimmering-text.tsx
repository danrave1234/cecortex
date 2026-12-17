"use client";

import { useMemo, type CSSProperties } from "react";
import { motion } from "motion/react";

export interface ShimmeringTextProps {
  text: string;
  duration?: number;
  repeatDelay?: number;
  spread?: number;
  color?: string;
  shimmerColor?: string;
  className?: string;
}

/**
 * Adapted from open-source ElevenLabs UI ShimmeringText (github.com/elevenlabs/ui).
 */
export function ShimmeringText({
  text,
  duration = 2.2,
  repeatDelay = 0.6,
  spread = 2.2,
  color = "var(--ink-tertiary)",
  shimmerColor = "var(--ink)",
  className,
}: ShimmeringTextProps) {
  const dynamicSpread = useMemo(
    () => Math.max(24, text.length * spread),
    [text, spread],
  );

  const style: CSSProperties = {
    display: "inline-block",
    backgroundSize: "250% 100%, auto",
    backgroundRepeat: "no-repeat, padding-box",
    WebkitBackgroundClip: "text",
    backgroundClip: "text",
    color: "transparent",
    backgroundImage: `linear-gradient(90deg, transparent calc(50% - ${dynamicSpread}px), ${shimmerColor}, transparent calc(50% + ${dynamicSpread}px)), linear-gradient(${color}, ${color})`,
  };

  return (
    <motion.span
      key={text}
      className={className}
      style={style}
      initial={{ backgroundPosition: "100% center", opacity: 0.4 }}
      animate={{ backgroundPosition: "0% center", opacity: 1 }}
      transition={{
        backgroundPosition: {
          repeat: Infinity,
          duration,
          repeatDelay,
          ease: "linear",
        },
        opacity: { duration: 0.25 },
      }}
    >
      {text}
    </motion.span>
  );
}

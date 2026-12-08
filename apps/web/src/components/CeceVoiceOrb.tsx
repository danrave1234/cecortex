"use client";

import { useEffect, useRef } from "react";

export type OrbState = "idle" | "ringing" | "speaking" | "listening";

interface CeceVoiceOrbProps {
  state: OrbState;
  amplitude: number; // 0..1 live speech energy
  primaryColor: string;
  accentColor: string;
  ariaLabel: string;
  size?: number;
  onClick: () => void;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.trim().replace(/^#/, "");
  if (!/^[0-9A-Fa-f]{6}$/.test(clean)) {
    return `rgba(24, 78, 59, ${alpha})`;
  }
  const n = Number.parseInt(clean, 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function CeceVoiceOrb({
  state,
  amplitude,
  primaryColor,
  accentColor,
  ariaLabel,
  size = 240,
  onClick,
}: CeceVoiceOrbProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef(state);
  const ampRef = useRef(amplitude);
  const smoothAmpRef = useRef(0);
  const colorsRef = useRef({ primary: primaryColor, accent: accentColor });

  stateRef.current = state;
  ampRef.current = amplitude;
  colorsRef.current = { primary: primaryColor, accent: accentColor };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const s = size / 272;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const reducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;

    let rafId = 0;
    const startTime = performance.now();

    const drawFrame = (now: number) => {
      const t = (now - startTime) / 1000;
      const currentState = stateRef.current;
      const targetAmp =
        currentState === "speaking"
          ? ampRef.current
          : currentState === "listening"
            ? 0.42 + 0.14 * Math.sin(t * 4.2)
            : currentState === "ringing"
              ? 0.34 + 0.22 * Math.abs(Math.sin(t * 3.1))
              : 0.04;

      smoothAmpRef.current += (targetAmp - smoothAmpRef.current) * 0.16;
      const amp = reducedMotion ? 0.1 : smoothAmpRef.current;
      const { primary, accent } = colorsRef.current;

      ctx.clearRect(0, 0, size, size);
      const cx = size / 2;
      const cy = size / 2;

      // 1. Expanding concentric acoustic rings while ringing or listening
      if (currentState === "ringing" || currentState === "listening") {
        const ringCount = currentState === "ringing" ? 3 : 2;
        for (let i = 0; i < ringCount; i++) {
          const cycle = ((t * (currentState === "ringing" ? 0.65 : 0.45) + i / ringCount) % 1);
          const radius = (64 + cycle * 66) * s;
          const alpha = (1 - cycle) * (currentState === "ringing" ? 0.34 : 0.22);
          ctx.beginPath();
          ctx.arc(cx, cy, radius, 0, Math.PI * 2);
          ctx.strokeStyle = hexToRgba(
            currentState === "listening" ? accent : primary,
            alpha,
          );
          ctx.lineWidth = Math.max(1.1, 1.5 * s);
          ctx.stroke();
        }
      }

      // 2. Soft ambient radial bloom behind the sculptural orb
      const breath = reducedMotion ? 0 : Math.sin(t * 1.15) * 4 * s;
      const haloRadius = (92 + amp * 26) * s + breath;
      const halo = ctx.createRadialGradient(cx, cy, 24 * s, cx, cy, haloRadius);
      halo.addColorStop(0, hexToRgba(accent, 0.18 + amp * 0.16));
      halo.addColorStop(0.55, hexToRgba(primary, 0.12 + amp * 0.1));
      halo.addColorStop(1, hexToRgba(primary, 0));
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(cx, cy, haloRadius, 0, Math.PI * 2);
      ctx.fill();

      // 3. Sculptural multi-harmonic organic fluid contour (3 layered ribbons)
      const layers = [
        { baseR: 62 * s, phase: 0, speed: 1.5, color: primary, alpha: 0.94, fill: true },
        { baseR: 67 * s, phase: 1.9, speed: -1.1, color: accent, alpha: 0.48, fill: false },
        { baseR: 72 * s, phase: 3.4, speed: 0.85, color: primary, alpha: 0.24, fill: false },
      ];

      for (const layer of layers) {
        const points = 96;
        ctx.beginPath();
        for (let i = 0; i <= points; i++) {
          const theta = (i / points) * Math.PI * 2;
          const wave1 = Math.sin(theta * 3 + t * layer.speed * 1.4 + layer.phase);
          const wave2 = Math.cos(theta * 5 - t * layer.speed * 2.1 + layer.phase);
          const wave3 = Math.sin(theta * 2 + t * 0.9);
          const deform =
            (wave1 * 0.55 + wave2 * 0.3 + wave3 * 0.15) *
            (2.2 + amp * 13.5) *
            s;
          const r = layer.baseR + breath * 0.45 + amp * 6 * s + deform;
          const x = cx + r * Math.cos(theta);
          const y = cy + r * Math.sin(theta);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();

        if (layer.fill) {
          const coreGrad = ctx.createRadialGradient(
            cx - 18 * s,
            cy - 20 * s,
            8 * s,
            cx,
            cy,
            layer.baseR + 18 * s,
          );
          coreGrad.addColorStop(0, hexToRgba(accent, 0.92));
          coreGrad.addColorStop(0.55, hexToRgba(primary, 0.96));
          coreGrad.addColorStop(1, hexToRgba(primary, 1));
          ctx.fillStyle = coreGrad;
          ctx.fill();
        } else {
          ctx.strokeStyle = hexToRgba(layer.color, layer.alpha);
          ctx.lineWidth = Math.max(1.1, 1.6 * s);
          ctx.stroke();
        }
      }

      // 4. Subtle internal specular ring for tactile depth
      ctx.beginPath();
      ctx.arc(cx, cy, (42 + amp * 5) * s, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(255, 255, 255, ${0.14 + amp * 0.22})`;
      ctx.lineWidth = 1;
      ctx.stroke();

      if (!reducedMotion) {
        rafId = window.requestAnimationFrame(drawFrame);
      }
    };

    rafId = window.requestAnimationFrame(drawFrame);
    return () => window.cancelAnimationFrame(rafId);
  }, [size]);

  return (
    <button
      type="button"
      className="orb-button"
      aria-label={ariaLabel}
      onClick={onClick}
    >
      <canvas
        ref={canvasRef}
        className="orb-canvas"
        style={{ width: size, height: size }}
      />
    </button>
  );
}

"use client";

import { useEffect, useRef, type HTMLAttributes } from "react";

export type LiveWaveformProps = HTMLAttributes<HTMLDivElement> & {
  active?: boolean;
  processing?: boolean;
  getFrequencyData?: () => Uint8Array | null;
  barWidth?: number;
  barHeight?: number;
  barGap?: number;
  barRadius?: number;
  barColor?: string;
  fadeEdges?: boolean;
  fadeWidth?: number;
  height?: string | number;
  sensitivity?: number;
  mode?: "scrolling" | "static";
};

/**
 * Adapted from open-source ElevenLabs UI LiveWaveform (github.com/elevenlabs/ui).
 * Visualizes live Web Audio frequency spectrum or smooth harmonic processing waves
 * without opening a conflicting duplicate microphone capture stream.
 */
export function LiveWaveform({
  active = false,
  processing = false,
  getFrequencyData,
  barWidth = 3,
  barGap = 2,
  barRadius = 1.5,
  barColor,
  fadeEdges = true,
  fadeWidth = 28,
  barHeight: baseBarHeight = 4,
  height = 36,
  sensitivity = 1.25,
  mode = "static",
  className,
  style,
  ...props
}: LiveWaveformProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const barsRef = useRef<number[]>([]);
  const getFreqRef = useRef(getFrequencyData);
  getFreqRef.current = getFrequencyData;

  const heightStyle = typeof height === "number" ? `${height}px` : height;

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const resize = () => {
      const rect = container.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;
    let time = 0;

    const animate = () => {
      const rect = canvas.getBoundingClientRect();
      const width = rect.width;
      const h = rect.height;
      if (width <= 0 || h <= 0) {
        rafId = requestAnimationFrame(animate);
        return;
      }

      const step = barWidth + barGap;
      const barCount = Math.max(8, Math.floor(width / step));
      const halfCount = Math.floor(barCount / 2);
      const centerY = h / 2;

      time += active ? 0.075 : processing ? 0.04 : 0.02;

      const targetBars: number[] = [];
      const freqData = active ? getFreqRef.current?.() ?? null : null;

      if (active && freqData && freqData.length > 0) {
        const startFreq = Math.floor(freqData.length * 0.04);
        const endFreq = Math.max(startFreq + 1, Math.floor(freqData.length * 0.45));
        const relevant = freqData.slice(startFreq, endFreq);

        for (let i = halfCount - 1; i >= 0; i--) {
          const idx = Math.floor((i / Math.max(1, halfCount)) * relevant.length);
          const v = Math.min(1, ((relevant[idx] ?? 0) / 255) * sensitivity);
          targetBars.push(Math.max(0.08, v));
        }
        for (let i = 0; i < barCount - halfCount; i++) {
          const idx = Math.floor((i / Math.max(1, halfCount)) * relevant.length);
          const v = Math.min(1, ((relevant[idx] ?? 0) / 255) * sensitivity);
          targetBars.push(Math.max(0.08, v));
        }
      } else if (active || processing) {
        for (let i = 0; i < barCount; i++) {
          const norm = (i - halfCount) / Math.max(1, halfCount);
          const centerWeight = 1 - Math.abs(norm) * 0.52;
          const w1 = Math.sin(time * 2.0 + norm * 3.8) * (active ? 0.34 : 0.22);
          const w2 = Math.sin(time * 1.15 - norm * 2.4) * (active ? 0.24 : 0.16);
          const w3 = Math.cos(time * 2.8 + norm * 1.5) * 0.14;
          const val = ((active ? 0.42 : 0.24) + w1 + w2 + w3) * centerWeight;
          targetBars.push(Math.max(0.08, Math.min(1, val)));
        }
      } else {
        for (let i = 0; i < barCount; i++) {
          targetBars.push(0.06);
        }
      }

      if (barsRef.current.length !== barCount) {
        barsRef.current = targetBars;
      } else {
        for (let i = 0; i < barCount; i++) {
          const prev = barsRef.current[i] ?? 0.06;
          const next = targetBars[i] ?? 0.06;
          barsRef.current[i] = prev + (next - prev) * 0.24;
        }
      }

      ctx.clearRect(0, 0, width, h);
      const fill = barColor || getComputedStyle(canvas).color || "#184e3b";

      for (let i = 0; i < barCount; i++) {
        const value = barsRef.current[i] ?? 0.06;
        const x = i * step;
        const barH = Math.max(baseBarHeight, value * h * 0.86);
        const y = centerY - barH / 2;

        ctx.fillStyle = fill;
        ctx.globalAlpha = active || processing ? 0.35 + value * 0.65 : 0.22;

        if (barRadius > 0 && typeof ctx.roundRect === "function") {
          ctx.beginPath();
          ctx.roundRect(x, y, barWidth, barH, barRadius);
          ctx.fill();
        } else {
          ctx.fillRect(x, y, barWidth, barH);
        }
      }

      if (fadeEdges && fadeWidth > 0 && width > 0) {
        const gradient = ctx.createLinearGradient(0, 0, width, 0);
        const pct = Math.min(0.32, fadeWidth / width);
        gradient.addColorStop(0, "rgba(255,255,255,1)");
        gradient.addColorStop(pct, "rgba(255,255,255,0)");
        gradient.addColorStop(1 - pct, "rgba(255,255,255,0)");
        gradient.addColorStop(1, "rgba(255,255,255,1)");

        ctx.globalCompositeOperation = "destination-out";
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, width, h);
        ctx.globalCompositeOperation = "source-over";
      }

      ctx.globalAlpha = 1;
      rafId = requestAnimationFrame(animate);
    };

    rafId = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(rafId);
  }, [
    active,
    processing,
    barWidth,
    barGap,
    barRadius,
    barColor,
    baseBarHeight,
    fadeEdges,
    fadeWidth,
    sensitivity,
    mode,
  ]);

  return (
    <div
      ref={containerRef}
      className={className ? `live-waveform ${className}` : "live-waveform"}
      style={{ height: heightStyle, ...style }}
      role="img"
      aria-label={
        active
          ? "Live voice waveform"
          : processing
            ? "Processing voice"
            : "Voice waveform standby"
      }
      {...props}
    >
      <canvas ref={canvasRef} className="live-waveform-canvas" aria-hidden="true" />
    </div>
  );
}

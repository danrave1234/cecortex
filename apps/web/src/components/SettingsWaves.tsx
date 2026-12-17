"use client";
import { useEffect, useRef } from "react";

const speed = { idle: 0.0006, listening: 0.00072, thinking: 0.0008, talking: 0.00094 };
const intensity = { idle: 0, listening: 1, thinking: 2, talking: 3 };
// A silent illustration, independent of microphone and speech playback.
export function SettingsWaves({
  accent,
  light,
  state,
  paused = false,
}: {
  paused?: boolean;
  accent: string;
  light: boolean;
  state: keyof typeof speed;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const pauseMotion = useRef<((value: boolean) => void) | null>(null);
  const target = useRef({ accent, light, state });
  const redrawStill = useRef<(() => void) | null>(null);
  // A voice change is a new target for the current wave, not a new canvas.
  useEffect(() => {
    target.current = { accent, light, state };
    redrawStill.current?.();
  }, [accent, light, state]);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const c = canvas,
      g = ctx;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
    let stopped = false;
    let visible = false,
      phase = 0,
      frame = 0,
      last = 0;
    let level = intensity[target.current.state];
    function paint() {
      const { accent, light } = target.current;
      const w = c.width,
        h = c.height;
      if (!w || !h) return;
      g.clearRect(0, 0, w, h);
      g.save();
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      const glow = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.min(w * 0.68, h * 0.5));
      glow.addColorStop(0, light ? "#24786721" : "#71ffdb42");
      glow.addColorStop(1, "transparent");
      g.fillStyle = glow;
      g.fillRect(0, 0, w, h);
      g.globalCompositeOperation = light ? "source-over" : "lighter";
      const count = Math.min(420, Math.ceil(w / scale / 3));
      // Reuse the same depth samples for every strand in each ribbon.
      for (const [layer, color] of [light ? "#294770" : "#317ea8", light ? "#1e8978" : "#59e2bc", accent].entries()) {
        const k = layer - 1;
        const columns = [];
        for (let j = 0; j <= count; j++) {
          const v = (j / count) * 2 - 1,
            z = Math.abs(v);
          const q = 6.7 * v + Math.sin(phase * 0.7 + layer) * 0.55;
          const a = Math.sin(q + k * 1.23 + phase * 0.52) * 0.16 + Math.cos(q * 1.48 + phase * 0.67 - k) * 0.064;
          columns.push({
            x: (w * j) / count,
            y: h * (0.51 + (1 + level * 0.08) * a * Math.pow(z, 0.62) + 0.04 * k - 0.052 * z),
            depth: h * (0.024 + 0.15 * z) * Math.cos(4.7 * v + layer + phase * 0.58),
            drift: h * 0.084 * Math.sin(q * 1.4 + phase * 0.7 + k + level * 0.33),
          });
        }
        g.strokeStyle = color;
        const lines = layer === 1 ? 50 : 32;
        for (let j = 0; j < lines; j++) {
          const a = j / (lines - 1),
            side = a * 2 - 1;
          g.beginPath();
          for (const col of columns) g.lineTo(col.x, col.y + side * col.depth + col.drift * (1 - side * side));
          g.lineWidth = (j === 0 ? 1 : 0.68) * scale;
          g.globalAlpha = (layer === 1 ? 0.32 : 0.17) * (1 - a) + 0.016;
          g.stroke();
        }
        // Fixed seeds keep the specks attached to the wave, even at a low frame rate.
        g.fillStyle = color;
        for (let j = 0; j < columns.length * 2; j++) {
          const col = columns[j % columns.length]!;
          const side = Math.sin(j * 3.72);
          const r = 0.5 + (j % 9) / 10;
          g.globalAlpha = 0.32 * r;
          g.fillRect(
            col.x,
            col.y + side * col.depth + col.drift * (1 - side * side) + Math.cos(j) * 6 * scale,
            r * scale,
            r * scale,
          );
        }
      }
      g.restore();
    }
    function tick(t: number) {
      if (t - last >= 32) {
        const elapsed = last ? Math.min(t - last, 65) : 0;
        const mode = target.current.state;
        phase += elapsed * speed[mode];
        level += (intensity[mode] - level) * (1 - Math.exp(-elapsed / 120));
        last = t;
        paint();
      }
      frame = requestAnimationFrame(tick);
    }
    function still() {
      if ((!reduce.matches && !stopped) || !visible || document.hidden) return;
      level = intensity[target.current.state];
      paint();
    }
    redrawStill.current = still;
    function sync() {
      cancelAnimationFrame(frame);
      last = 0;
      if (!visible || document.hidden) return;
      if (reduce.matches || stopped) still();
      else frame = requestAnimationFrame(tick);
    }
    pauseMotion.current = (value) => {
      stopped = value;
      sync();
    };
    const size = new ResizeObserver(() => {
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      c.width = Math.round(c.clientWidth * scale);
      c.height = Math.round(c.clientHeight * scale);
      paint();
    });
    const observer = new IntersectionObserver((entries) => {
      visible = !!entries[0]?.isIntersecting;
      sync();
    });
    size.observe(c);
    observer.observe(c);
    reduce.addEventListener("change", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      pauseMotion.current = null;
      redrawStill.current = null;
      cancelAnimationFrame(frame);
      size.disconnect();
      observer.disconnect();
      reduce.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);
  useEffect(() => {
    pauseMotion.current?.(paused);
  }, [paused]);
  return <canvas ref={ref} data-ambient="true" aria-hidden="true" />;
}

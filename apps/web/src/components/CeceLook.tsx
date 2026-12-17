"use client";

import { useEffect, useRef } from "react";
import {
  clamp,
  createEngine,
  lookById,
  tint,
  type Engine,
  type LookId,
  type MoodId,
  type StateName,
} from "../lib/ceceLooks";

/** What the assistant is doing, as the app tracks it. `null` is ready and waiting. */
export type AgentState = Exclude<StateName, "idle"> | null;

/** Asks Cece to show an expression. Change `key` to play it again. */
export interface CeceLookCue {
  mood: MoodId;
  key: number;
  ms?: number;
}

interface CeceLookProps {
  look: LookId;
  state: StateName;
  primaryColor: string;
  accentColor: string;
  size: number;
  /** True when she sits on a light surface. */
  light?: boolean;
  /** Live loudness of her voice, 0..1. Without it she uses a synthetic speech rhythm. */
  getLevel?: () => number;
  cue?: CeceLookCue | null;
  /** Greets with her hello expression when she first appears. */
  greet?: boolean;
  ariaLabel?: string;
  /** With a handler she is a button; without one she is a decorative preview. */
  onClick?: () => void;
}

export function CeceLook({
  look,
  state,
  primaryColor,
  accentColor,
  size,
  light = false,
  getLevel,
  cue = null,
  greet = false,
  ariaLabel,
  onClick,
}: CeceLookProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<Engine | null>(null);
  const pointerRef = useRef<[number, number] | null>(null);
  // The draw loop outlives renders, so it reads the newest props from here.
  const latest = useRef({ look, state, primaryColor, accentColor, light, getLevel });
  latest.current = { look, state, primaryColor, accentColor, light, getLevel };

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const engine = createEngine();
    engineRef.current = engine;
    if (greet) engine.express("hello", 2600);

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    let visible = false;

    let rafId = 0;
    let gaze: [number, number] = [0, 0];
    const paint = (now: number) => {
      const p = latest.current;
      const reduce = preference.matches;
      engine.set(p.state);
      // Only a real level source replaces the synthetic rhythm; a missing one would read as silence.
      engine.level = p.getLevel ? () => p.getLevel?.() ?? 0 : null;
      if (reduce) engine.settle();
      else engine.step(now);
      const want = pointerRef.current ?? engine.glance;
      gaze = reduce ? [0, 0] : [gaze[0] + (want[0] - gaze[0]) * 0.08, gaze[1] + (want[1] - gaze[1]) * 0.08];
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, size, size);
      engine.draw(lookById(p.look), ctx, size, now, {
        col: tint(p.accentColor, p.primaryColor),
        q: size >= 120,
        look: gaze,
        light: p.light,
      });
      if (!reduce) rafId = window.requestAnimationFrame(paint);
    };
    const sync = () => {
      window.cancelAnimationFrame(rafId);
      if (visible && !document.hidden) rafId = window.requestAnimationFrame(paint);
    };
    // The workspace stays mounted behind Settings; don't animate invisible canvases.
    const observer = new IntersectionObserver(([entry]) => {
      visible = Boolean(entry?.isIntersecting);
      sync();
    });
    observer.observe(canvas);
    preference.addEventListener("change", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      observer.disconnect();
      preference.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", sync);
      window.cancelAnimationFrame(rafId);
      engineRef.current = null;
    };
  }, [size, greet]);

  useEffect(() => {
    engineRef.current?.kick();
  }, [look]);

  useEffect(() => {
    if (cue) engineRef.current?.express(cue.mood, cue.ms);
  }, [cue]);

  // With reduced motion there is no loop, so a prop change has to redraw her once.
  useEffect(() => {
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    const engine = engineRef.current;
    if (!canvas || !ctx || !engine) return;
    const dpr = canvas.width / size;
    engine.set(state);
    engine.settle();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);
    engine.draw(lookById(look), ctx, size, performance.now(), {
      col: tint(accentColor, primaryColor),
      q: size >= 120,
      look: [0, 0],
      light,
    });
  }, [look, state, primaryColor, accentColor, light, size, cue]);

  const canvas = (
    <canvas
      ref={canvasRef}
      className="orb-canvas"
      style={{ width: size, height: size }}
      aria-hidden={onClick ? undefined : true}
    />
  );
  if (!onClick) return canvas;

  return (
    <button
      type="button"
      className="orb-button"
      aria-label={ariaLabel}
      onClick={onClick}
      onPointerMove={(event) => {
        // She looks toward the pointer while it is over her.
        const box = event.currentTarget.getBoundingClientRect();
        pointerRef.current = [
          clamp(((event.clientX - box.left) / box.width) * 2 - 1, -1, 1),
          clamp(((event.clientY - box.top) / box.height) * 2 - 1, -1, 1),
        ];
      }}
      onPointerLeave={() => {
        pointerRef.current = null;
      }}
    >
      {canvas}
    </button>
  );
}

"use client";

import { useEffect, useMemo, useRef } from "react";
import { ceceSpeech } from "../../lib/speechEngine";

export type AgentState = null | "thinking" | "listening" | "talking" | "ringing";

export interface ElevenLabsOrbProps {
  colors?: [string, string];
  colorsRef?: React.RefObject<[string, string]>;
  seed?: number;
  agentState?: AgentState;
  volumeMode?: "auto" | "manual";
  manualInput?: number;
  manualOutput?: number;
  getInputVolume?: () => number;
  getOutputVolume?: () => number;
  getFrequencyData?: () => Uint8Array | null;
  size?: number;
  ariaLabel?: string;
  onClick?: () => void;
  className?: string;
}

interface Node3D {
  x: number;
  y: number;
  z: number;
  band: number;
}

interface ProjectedNode {
  index: number;
  sx: number;
  sy: number;
  z: number;
  depth: number;
  energy: number;
}

const TAU = Math.PI * 2;
const NODE_COUNT = 180;
const BAND_COUNT = 6;
const DEFAULT_COLORS: [string, string] = ["#184E3B", "#C89B3C"];

function clamp01(value: number) {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return [24, 78, 59];
  const n = Number.parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mixRgb(
  a: [number, number, number],
  b: [number, number, number],
  t: number,
): [number, number, number] {
  const k = clamp01(t);
  return [
    Math.round(a[0] + (b[0] - a[0]) * k),
    Math.round(a[1] + (b[1] - a[1]) * k),
    Math.round(a[2] + (b[2] - a[2]) * k),
  ];
}

function rgba(rgb: [number, number, number], alpha: number): string {
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${clamp01(alpha).toFixed(3)})`;
}

function buildFibonacciNeuralTopology(count: number): {
  nodes: Node3D[];
  edges: Array<[number, number]>;
} {
  const nodes: Node3D[] = [];
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));

  for (let i = 0; i < count; i++) {
    const y = 1 - (i / (count - 1)) * 2;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = goldenAngle * i;
    const x = Math.cos(theta) * r;
    const z = Math.sin(theta) * r;
    const band = Math.min(
      BAND_COUNT - 1,
      Math.floor(((y + 1) * 0.5) * BAND_COUNT),
    );
    nodes.push({ x, y, z, band });
  }

  // Connect each node to its 3 nearest geodesic neighbors (deduplicated)
  const edgeSet = new Set<string>();
  const edges: Array<[number, number]> = [];
  for (let i = 0; i < count; i++) {
    const a = nodes[i]!;
    const dists: Array<{ j: number; d2: number }> = [];
    for (let j = 0; j < count; j++) {
      if (i === j) continue;
      const b = nodes[j]!;
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      const dz = a.z - b.z;
      dists.push({ j, d2: dx * dx + dy * dy + dz * dz });
    }
    dists.sort((u, v) => u.d2 - v.d2);
    for (let k = 0; k < 3; k++) {
      const target = dists[k]?.j;
      if (target === undefined) continue;
      const lo = Math.min(i, target);
      const hi = Math.max(i, target);
      const key = `${lo}:${hi}`;
      if (!edgeSet.has(key)) {
        edgeSet.add(key);
        edges.push([lo, hi]);
      }
    }
  }

  return { nodes, edges };
}

function sampleBand(bins: Uint8Array, band: number): number {
  const usable = Math.max(8, Math.floor(bins.length * 0.48));
  const start = Math.floor((band / BAND_COUNT) * usable);
  const end = Math.max(start + 1, Math.floor(((band + 1) / BAND_COUNT) * usable));
  let sum = 0;
  for (let i = start; i < end; i++) sum += bins[i] ?? 0;
  return clamp01((sum / ((end - start) * 255)) * 1.45);
}

/**
 * Frameless 3D Fibonacci Neural Cortex Sphere.
 * Zero background plate, zero clock ticks, zero muddy noise shaders —
 * pure floating technological 3D neural lattice reacting to live voice FFT.
 */
export function Orb({
  colors = DEFAULT_COLORS,
  colorsRef,
  agentState = null,
  volumeMode = "auto",
  manualInput,
  manualOutput,
  getInputVolume,
  getOutputVolume,
  getFrequencyData,
  size = 308,
  ariaLabel = "Talk to Cece",
  onClick,
  className,
}: ElevenLabsOrbProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const settingsRef = useRef({
    colors,
    colorsRef,
    agentState,
    volumeMode,
    manualInput,
    manualOutput,
    getInputVolume,
    getOutputVolume,
    getFrequencyData,
  });
  settingsRef.current = {
    colors,
    colorsRef,
    agentState,
    volumeMode,
    manualInput,
    manualOutput,
    getInputVolume,
    getOutputVolume,
    getFrequencyData,
  };

  const topology = useMemo(() => buildFibonacciNeuralTopology(NODE_COUNT), []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || size <= 0) return;

    const surface = document.documentElement;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");

    const smoothBands = new Float32Array(BAND_COUNT);
    let smoothEnergy = 0;
    let rotY = 0;
    let rotX = 0.28;
    let phase = 0;
    let lastTime = performance.now();
    let frameId = 0;

    const projected: ProjectedNode[] = Array.from({ length: NODE_COUNT }, (_, i) => ({
      index: i,
      sx: 0,
      sy: 0,
      z: 0,
      depth: 0,
      energy: 0,
    }));
    const sortedOrder = Array.from({ length: NODE_COUNT }, (_, i) => i);

    const renderFrame = (now: number) => {
      const delta = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      const live = settingsRef.current;
      const state = live.agentState;
      const reduced = motion.matches;
      const dark = surface.dataset.surface === "evening";
      const [primaryHex, accentHex] = live.colorsRef?.current ?? live.colors;

      const rawPrimary = parseHexRgb(primaryHex);
      const rawAccent = parseHexRgb(accentHex);

      // On evening obsidian canvas, lift deep primary colors toward crisp luminous emerald/teal
      const primaryRgb = dark
        ? mixRgb(rawPrimary, [110, 231, 183], 0.56)
        : rawPrimary;
      const accentRgb = dark
        ? mixRgb(rawAccent, [251, 211, 141], 0.35)
        : rawAccent;

      // Sample real multi-band audio FFT when talking or listening
      let bins: Uint8Array | null = null;
      let scalarLevel = 0;
      const listening = state === "listening";
      const talking = state === "talking";
      const thinking = state === "thinking";
      const ringing = state === "ringing";

      if (!reduced && (listening || talking)) {
        const manual = listening ? live.manualInput : live.manualOutput;
        if (live.volumeMode === "manual" || manual !== undefined) {
          const fn = listening ? live.getInputVolume : live.getOutputVolume;
          scalarLevel = clamp01(manual ?? fn?.() ?? 0);
        } else {
          bins = live.getFrequencyData
            ? live.getFrequencyData()
            : listening
              ? ceceSpeech.getInputFrequencyData()
              : ceceSpeech.getOutputFrequencyData();
          if (!bins || bins.length === 0) {
            bins = null;
            const fn = listening ? live.getInputVolume : live.getOutputVolume;
            scalarLevel = clamp01(fn?.() ?? 0);
          }
        }
      }

      let bandSum = 0;
      for (let b = 0; b < BAND_COUNT; b++) {
        let target = 0;
        if (bins) {
          target = sampleBand(bins, b);
        } else if (talking) {
          target = Math.max(
            scalarLevel,
            0.28 + 0.24 * Math.abs(Math.sin(phase * 2.6 + b * 0.9)),
          );
        } else if (listening) {
          target = Math.max(
            scalarLevel,
            0.16 + 0.12 * Math.sin(phase * 1.9 + b * 0.7),
          );
        } else if (thinking) {
          target = 0.24 + 0.2 * Math.sin(phase * 3.0 - b * 0.85);
        } else if (ringing) {
          target = 0.2 + 0.24 * Math.abs(Math.sin(phase * 2.4));
        } else {
          target = 0.04;
        }
        const rate = talking || listening ? 0.24 : 0.12;
        smoothBands[b] = (smoothBands[b] ?? 0) + (target - (smoothBands[b] ?? 0)) * rate;
        bandSum += smoothBands[b] ?? 0;
      }

      const targetEnergy = clamp01(bandSum / BAND_COUNT);
      smoothEnergy += (targetEnergy - smoothEnergy) * 0.16;

      if (!reduced) {
        const spinSpeed = thinking
          ? 0.92
          : talking
            ? 0.42 + smoothEnergy * 0.55
            : listening
              ? 0.34 + smoothEnergy * 0.3
              : 0.18;
        rotY += delta * spinSpeed;
        rotX = 0.26 + Math.sin(phase * 0.35) * 0.14;
        phase += delta * (thinking ? 2.4 : talking ? 2.1 : 1.15);
      }

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const pixelSize = Math.max(1, Math.round(size * dpr));
      if (canvas.width !== pixelSize || canvas.height !== pixelSize) {
        canvas.width = pixelSize;
        canvas.height = pixelSize;
      }
      ctx.setTransform(pixelSize / size, 0, 0, pixelSize / size, pixelSize / 2, pixelSize / 2);
      ctx.clearRect(-size / 2, -size / 2, size, size);

      const baseRadius =
        size *
        (0.34 +
          (listening ? 0.022 : 0) +
          (ringing ? Math.abs(Math.sin(phase * 2.2)) * 0.028 : 0) +
          smoothEnergy * 0.032);
      const fov = 3.1;
      const cosY = Math.cos(rotY);
      const sinY = Math.sin(rotY);
      const cosX = Math.cos(rotX);
      const sinX = Math.sin(rotX);

      // 1. Whisper-soft floating core luminescence (zero hard edge / zero plate!)
      const coreGlow = ctx.createRadialGradient(0, 0, 0, 0, 0, baseRadius * 1.12);
      const glowRgb = listening || thinking ? mixRgb(primaryRgb, accentRgb, 0.45) : primaryRgb;
      coreGlow.addColorStop(0, rgba(glowRgb, (dark ? 0.16 : 0.11) + smoothEnergy * 0.14));
      coreGlow.addColorStop(0.55, rgba(primaryRgb, (dark ? 0.06 : 0.04) + smoothEnergy * 0.05));
      coreGlow.addColorStop(1, rgba(primaryRgb, 0));
      ctx.fillStyle = coreGlow;
      ctx.beginPath();
      ctx.arc(0, 0, baseRadius * 1.12, 0, TAU);
      ctx.fill();

      // Optional subtle expanding acoustic wave only when a proactive call is ringing
      if (ringing) {
        for (let rIdx = 0; rIdx < 2; rIdx++) {
          const cycle = reduced ? 0.4 + rIdx * 0.3 : ((phase * 0.42 + rIdx * 0.5) % 1);
          const ringR = baseRadius * (1.02 + cycle * 0.38);
          ctx.beginPath();
          ctx.arc(0, 0, ringR, 0, TAU);
          ctx.strokeStyle = rgba(accentRgb, (1 - cycle) * 0.48);
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }
      }

      // 2. Transform and project all 180 3D Fibonacci neural nodes
      const { nodes, edges } = topology;
      for (let i = 0; i < NODE_COUNT; i++) {
        const n = nodes[i]!;
        const bandEnergy = smoothBands[n.band] ?? smoothEnergy;

        // Smooth 3D spherical harmonic morphing
        const wave =
          Math.sin(n.x * 2.8 + phase * 1.5) * Math.cos(n.y * 2.5 - phase * 1.1) +
          Math.sin(n.z * 3.1 + phase * 1.3) * 0.55;

        const thinkSweep = thinking
          ? Math.max(0, 1 - Math.abs(n.y - Math.sin(phase * 1.6)) * 2.2)
          : 0;

        const dispAmp =
          state === null
            ? 0.025
            : thinking
              ? 0.04 + thinkSweep * 0.11
              : 0.045 + bandEnergy * 0.19;

        const rScale = 1 + wave * dispAmp;
        const px = n.x * rScale;
        const py = n.y * rScale;
        const pz = n.z * rScale;

        // Rotate Y then X
        const x1 = px * cosY - pz * sinY;
        const z1 = px * sinY + pz * cosY;
        const y2 = py * cosX - z1 * sinX;
        const z2 = py * sinX + z1 * cosX;

        const persp = fov / (fov - z2);
        const slot = projected[i]!;
        slot.sx = x1 * baseRadius * persp;
        slot.sy = y2 * baseRadius * persp;
        slot.z = z2;
        slot.depth = clamp01((z2 + 1.15) / 2.3);
        slot.energy = clamp01(
          Math.max(bandEnergy, thinkSweep * 0.95) * (0.55 + Math.max(0, wave) * 0.55),
        );
      }

      // 3. Draw delicate 3D neural synaptic filaments
      ctx.lineWidth = 0.85;
      for (let e = 0; e < edges.length; e++) {
        const [ia, ib] = edges[e]!;
        const a = projected[ia]!;
        const b = projected[ib]!;
        const avgDepth = (a.depth + b.depth) * 0.5;
        const avgEnergy = (a.energy + b.energy) * 0.5;

        const alpha =
          (dark ? 0.06 : 0.05) +
          avgDepth * (dark ? 0.24 : 0.18) +
          avgEnergy * avgDepth * 0.34;
        const edgeRgb = mixRgb(
          primaryRgb,
          accentRgb,
          clamp01(avgEnergy * 0.85 + (listening ? 0.2 : 0)),
        );

        ctx.beginPath();
        ctx.moveTo(a.sx, a.sy);
        ctx.lineTo(b.sx, b.sy);
        ctx.strokeStyle = rgba(edgeRgb, alpha);
        ctx.stroke();
      }

      // 4. Depth-sort and draw crisp luminous neural nodes back-to-front
      sortedOrder.sort((ia, ib) => (projected[ia]!.z - projected[ib]!.z));

      for (let k = 0; k < NODE_COUNT; k++) {
        const p = projected[sortedOrder[k]!]!;
        const dotRadius =
          0.95 + p.depth * 1.65 + p.energy * (0.6 + p.depth * 0.85);
        const dotAlpha =
          0.16 + p.depth * (dark ? 0.82 : 0.76) + p.energy * 0.14;
        const dotRgb = mixRgb(
          primaryRgb,
          accentRgb,
          clamp01(p.energy * 0.92 + (listening && p.depth > 0.6 ? 0.25 : 0)),
        );

        ctx.beginPath();
        ctx.arc(p.sx, p.sy, dotRadius, 0, TAU);
        ctx.fillStyle = rgba(dotRgb, dotAlpha);
        ctx.fill();
      }

      if (!reduced) {
        frameId = requestAnimationFrame(renderFrame);
      }
    };

    frameId = requestAnimationFrame(renderFrame);

    const observer = new MutationObserver(() => {
      if (motion.matches) renderFrame(performance.now());
    });
    observer.observe(surface, {
      attributes: true,
      attributeFilter: ["data-surface"],
    });

    return () => {
      cancelAnimationFrame(frameId);
      observer.disconnect();
    };
  }, [size, topology]);

  return (
    <button
      type="button"
      className={className ? `orb-button ${className}` : "orb-button"}
      style={{ width: size, height: size }}
      aria-label={ariaLabel}
      onClick={onClick}
    >
      <canvas
        ref={canvasRef}
        className="orb-canvas"
        style={{ width: size, height: size }}
        aria-hidden="true"
      />
    </button>
  );
}

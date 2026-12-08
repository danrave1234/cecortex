/**
 * Cece's looks: how the assistant is drawn. One engine tracks her state, expressions and glance;
 * each look is a function that draws her into a square canvas area from that engine.
 * Ported from the design study in public/landing/cece-looks.js. This file is the one the app uses.
 */

export type RGB = [number, number, number];
type Ctx = CanvasRenderingContext2D;

export const STATE_NAMES = ["idle", "listening", "thinking", "talking", "ringing"] as const;
export type StateName = (typeof STATE_NAMES)[number];

export const MOOD_IDS = ["hello", "happy", "wink", "curious", "surprised", "alert", "done", "unsure", "sleepy"] as const;
export type MoodId = (typeof MOOD_IDS)[number];

export const LOOK_IDS = ["glyph", "halo", "face", "pearl", "voiceprint", "bracket", "visor"] as const;
export type LookId = (typeof LOOK_IDS)[number];
export const DEFAULT_LOOK: LookId = "glyph";
/** Shared with the landing page, so a look picked there carries into the app on the same device. */
export const LOOK_STORAGE_KEY = "cece-look";

export interface Tints { A: RGB; B: RGB; C: RGB }
type StateWeights = Record<StateName, number>;
interface Motion { ph: number; spinA: number; spinB: number; env: number; blink: number; kick: number }

/** What a look is handed for one frame. */
interface DrawParams {
  col: Tints;
  /** Soft glows on. Off for small copies, where they cost more than they show. */
  q: boolean;
  /** Where she is looking, each axis -1..1. */
  look: [number, number];
  /** Loudness of her voice right now, 0..1. */
  env: number;
  /** A short pop, 1 falling to 0, when her state changes. */
  kick: number;
  /** Eased 0..1 weight of each expression. */
  expr: Record<MoodId, number>;
  /** Neutral stroke colour for parts drawn outside the glass: white on dark surfaces, ink on light ones. */
  fg: RGB;
  /** How glows are composited: additive on dark surfaces, plain on light ones. */
  add: GlobalCompositeOperation;
}

const TAU = Math.PI * 2;
export const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));
const rgba = (c: RGB, a: number): string => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
const blend = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const HEX_COLOR = /^#[0-9a-f]{6}$/i;
/** Parses "#rrggbb". Anything else falls back to the study blue, so a bad setting never breaks the drawing. */
export const hex = (h: string): RGB =>
  HEX_COLOR.test(h) ? [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)] : [74, 107, 255];
const hash = (i: number): number => { const v = Math.sin(i * 12.9898) * 43758.5453; return v - Math.floor(v); };
const WHITE: RGB = [255, 255, 255];
const INK: RGB = [20, 24, 23];

// The drawings read S (eased weight of each state) and G (integrated motion).
// An engine points these at its own copies just before it draws, so several can run side by side.
let S: StateWeights = { idle: 1, listening: 0, thinking: 0, talking: 0, ringing: 0 };
let G: Motion = { ph: 0, spinA: 0, spinB: 0, env: 0, blink: 0, kick: 0 };

// ---- drawing helpers ----
function crescent(ctx: Ctx, x: number, y: number, R: number, ox: number, oy: number, k: number, rot: number): void {
  const c = Math.cos(rot), s = Math.sin(rot);
  const dx = ox * c - oy * s, dy = ox * s + oy * c;
  ctx.beginPath();
  ctx.arc(x, y, R, 0, TAU);
  ctx.moveTo(x + dx + R * k, y + dy);
  ctx.arc(x + dx, y + dy, R * k, 0, TAU);
}
const turned = (x: number, y: number, px: number, py: number, rot: number): [number, number] => [x + px * Math.cos(rot) - py * Math.sin(rot), y + px * Math.sin(rot) + py * Math.cos(rot)];
function glassBody(ctx: Ctx, x: number, y: number, r: number): void {
  const g = ctx.createRadialGradient(x, y - r * .06, r * .1, x, y, r);
  g.addColorStop(0, '#000'); g.addColorStop(.62, '#010101'); g.addColorStop(.86, '#0d0d0d'); g.addColorStop(.96, '#262626'); g.addColorStop(1, '#6a6a6a');
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
}
function rim(ctx: Ctx, x: number, y: number, r: number, w: number): void {
  const g = ctx.createLinearGradient(x - r, y - r, x + r, y + r);
  g.addColorStop(0, 'rgba(255,255,255,.9)'); g.addColorStop(.45, 'rgba(255,255,255,.1)'); g.addColorStop(1, 'rgba(255,255,255,.75)');
  ctx.strokeStyle = g; ctx.lineWidth = w; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.stroke();
}
function pulses(ctx: Ctx, x: number, y: number, r: number, t: number, c: RGB, w: number): void {
  if (S.ringing < .03) return;
  for (let j = 0; j < 3; j++) {
    const p = (t * .62 + j / 3) % 1;
    ctx.beginPath(); ctx.arc(x, y, r * (1.08 + p * .7), 0, TAU);
    ctx.strokeStyle = rgba(c, (1 - p) * .5 * S.ringing); ctx.lineWidth = w; ctx.stroke();
  }
}
const glow = (ctx: Ctx, P: DrawParams, c: RGB, px: number): void => { if (P.q) { ctx.shadowColor = rgba(c, 1); ctx.shadowBlur = px; } };

// The Halo sphere on its own: glass body, moving highlights, the coloured streak and a rim.
function chrome(ctx: Ctx, x: number, y: number, r: number, t: number, P: DrawParams, lw: number): void {
  glassBody(ctx, x, y, r);
  ctx.save();
  ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.clip();
  const rotCap = Math.sin(t * .5) * .24 + .03;
  let [gx, gy] = turned(x, y, -r * .22, -r, rotCap);
  let g = ctx.createRadialGradient(gx, gy, 0, gx, gy, r * 1.52);
  g.addColorStop(0, '#fff'); g.addColorStop(.42, '#e2e2e2'); g.addColorStop(.8, 'rgba(138,138,138,.5)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  crescent(ctx, x, y, r, r * .08, r * .29, 1.06, rotCap);
  ctx.fillStyle = g; ctx.fill('evenodd');
  const rotLow = -Math.sin(t * .4 + 2) * .2;
  [gx, gy] = turned(x, y, r * .52, r * 1.04, rotLow);
  g = ctx.createRadialGradient(gx, gy, 0, gx, gy, r * 1.09);
  g.addColorStop(0, 'rgba(255,255,255,.7)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  crescent(ctx, x, y, r, -r * .06, -r * .087, 1.009, rotLow);
  ctx.fillStyle = g; ctx.fill('evenodd');
  const ri = r * .922, rotIris = -Math.sin(t * .45 + 1) * .55 - .1;
  ctx.beginPath(); ctx.arc(x, y, ri, 0, TAU); ctx.clip();
  [gx, gy] = turned(x, y, -r * .57, -r * .39, rotIris);
  g = ctx.createRadialGradient(gx, gy, 0, gx, gy, r * 1.09);
  g.addColorStop(0, rgba(P.col.B, 1)); g.addColorStop(.4, rgba(P.col.A, 1)); g.addColorStop(.8, rgba(P.col.C, .6)); g.addColorStop(1, rgba(P.col.C, 0));
  crescent(ctx, x, y, ri, r * .07, r * .078, 1.01, rotIris);
  glow(ctx, P, P.col.A, r * .08);
  ctx.fillStyle = g; ctx.fill('evenodd');
  ctx.restore();
  ctx.shadowBlur = 0;
  rim(ctx, x, y, r, lw * 1.5);
}
// A quieter glass disc with one soft highlight, for the directions that draw something on it.
function glass(ctx: Ctx, x: number, y: number, r: number, lw: number, cap: number): void {
  glassBody(ctx, x, y, r);
  ctx.save();
  ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.clip();
  const g = ctx.createRadialGradient(x - r * .2, y - r, 0, x - r * .2, y - r, r * 1.4);
  g.addColorStop(0, `rgba(255,255,255,${cap})`); g.addColorStop(1, 'rgba(255,255,255,0)');
  crescent(ctx, x, y, r, r * .06, r * .2, 1.03, 0);
  ctx.fillStyle = g; ctx.fill('evenodd');
  ctx.restore();
  rim(ctx, x, y, r, lw * 1.5);
}

// ---- Halo: a glass sphere with living threads ----
function halo(ctx: Ctx, s: number, t: number, P: DrawParams): void {
  const x = s / 2, y = s / 2, r = s * .29, lw = Math.max(1, s / 300);
  chrome(ctx, x, y, r, t, P, lw);

  ctx.globalCompositeOperation = P.add;
  const amp = .014 + S.listening * .034 + S.thinking * .02 + S.talking * (.012 + .06 * P.env) + S.ringing * .03;
  const act = 1 - S.idle;
  const cols: RGB[] = [blend(P.fg, P.col.B, act), P.col.A, blend(P.fg, P.col.C, act)];
  const K = s < 70 ? 2 : 5, N = s < 70 ? 48 : 140;
  for (let k = 0; k < K; k++) {
    ctx.beginPath();
    for (let i = 0; i <= N; i++) {
      const a = i / N * TAU;
      const n = Math.sin(a * 3 + G.ph * 1.3 + k * .9) * .5 + Math.sin(a * 5 - G.ph * .9 + k * 1.7) * .3 + Math.sin(a * 9 + G.ph * 2.1 + k) * .2;
      const rr = r * (1.04 + amp * n * (1 + k * .5));
      i ? ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr) : ctx.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    const c = cols[k % 3] ?? P.col.A;
    ctx.strokeStyle = rgba(c, .82 - k * .13); ctx.lineWidth = k ? lw : lw * 1.7;
    glow(ctx, P, c, k ? 12 : 24);
    ctx.stroke();
  }
  ctx.shadowBlur = 0;
  pulses(ctx, x, y, r, t, P.col.B, lw);
  ctx.globalCompositeOperation = 'source-over';
}

// ---- Voiceprint: a ring of level bars ----
function voiceprint(ctx: Ctx, s: number, t: number, P: DrawParams): void {
  const x = s / 2, y = s / 2, R = s * .33, r0 = R * .6;
  const N = s < 70 ? 16 : 60;
  ctx.lineCap = 'round';
  ctx.lineWidth = Math.max(1.2, TAU * r0 / N * .42);
  const act = 1 - S.idle * .7;
  for (let i = 0; i < N; i++) {
    const a = i / N * TAU - Math.PI / 2, h = hash(i);
    const idle = .05 + .02 * Math.sin(t * 1.2 + i * .4);
    const listen = .07 + .22 * Math.abs(Math.sin(t * 5.1 + h * 9) * Math.sin(t * 2.3 + i * .7));
    const think = .05 + .3 * Math.pow(Math.max(0, Math.cos(a - t * 3.6)), 8);
    const talk = .07 + .45 * P.env * (.35 + .65 * Math.abs(Math.sin(i * .9 + t * 6.3)));
    const ring = .08 + .22 * Math.abs(Math.sin(t * 6.2));
    const len = R * (S.idle * idle + S.listening * listen + S.thinking * think + S.talking * talk + S.ringing * ring);
    const c = blend(P.fg, blend(P.col.A, P.col.B, (Math.sin(a) + 1) / 2), act);
    ctx.strokeStyle = rgba(c, .95);
    ctx.beginPath(); ctx.moveTo(x + Math.cos(a) * r0, y + Math.sin(a) * r0); ctx.lineTo(x + Math.cos(a) * (r0 + len), y + Math.sin(a) * (r0 + len)); ctx.stroke();
  }
  ctx.globalCompositeOperation = P.add;
  pulses(ctx, x, y, R * .95, t, P.col.B, Math.max(1, s / 300));
  ctx.globalCompositeOperation = 'source-over';
}

// ---- Pearl: the orb the app draws today, refined ----
function pearl(ctx: Ctx, s: number, t: number, P: DrawParams): void {
  const x = s / 2, y = s / 2, k = s / 250;
  const amp = S.idle * .04 + S.listening * (.42 + .14 * Math.sin(t * 4.2)) + S.thinking * .16 + S.talking * (.12 + .8 * P.env) + S.ringing * (.34 + .22 * Math.abs(Math.sin(t * 3.1)));
  const breath = Math.sin(t * 1.15) * 4 * k;
  const haloR = (92 + amp * 26) * k + breath;
  let g = ctx.createRadialGradient(x, y, 24 * k, x, y, haloR);
  g.addColorStop(0, rgba(P.col.B, .2 + amp * .16)); g.addColorStop(.55, rgba(P.col.A, .14 + amp * .1)); g.addColorStop(1, rgba(P.col.A, 0));
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, haloR, 0, TAU); ctx.fill();
  const layers = [
    { r: 62, ph: 0, sp: 1.5, fill: true, c: P.col.A, a: 1 },
    { r: 67, ph: 1.9, sp: -1.1, fill: false, c: P.col.B, a: .55 },
    { r: 72, ph: 3.4, sp: .85, fill: false, c: P.col.A, a: .3 },
  ];
  for (const L of layers) {
    if (!L.fill && s < 70) continue;
    ctx.beginPath();
    for (let i = 0; i <= 96; i++) {
      const th = i / 96 * TAU;
      const d = (Math.sin(th * 3 + t * L.sp * 1.4 + L.ph) * .55 + Math.cos(th * 5 - t * L.sp * 2.1 + L.ph) * .3 + Math.sin(th * 2 + t * .9) * .15) * (2.2 + amp * 13.5) * k;
      const r = L.r * k + breath * .45 + amp * 6 * k + d;
      i ? ctx.lineTo(x + r * Math.cos(th), y + r * Math.sin(th)) : ctx.moveTo(x + r * Math.cos(th), y + r * Math.sin(th));
    }
    ctx.closePath();
    if (L.fill) {
      g = ctx.createRadialGradient(x - 18 * k, y - 20 * k, 8 * k, x, y, 80 * k);
      g.addColorStop(0, rgba(blend(P.col.B, WHITE, .35), 1)); g.addColorStop(.5, rgba(P.col.A, 1)); g.addColorStop(1, rgba(P.col.C, 1));
      ctx.fillStyle = g; ctx.fill();
    } else {
      ctx.strokeStyle = rgba(L.c, L.a); ctx.lineWidth = Math.max(1, 1.6 * k); ctx.stroke();
    }
  }
  ctx.strokeStyle = `rgba(255,255,255,${.16 + amp * .22})`; ctx.lineWidth = Math.max(1, k);
  ctx.beginPath(); ctx.arc(x, y, (42 + amp * 5) * k, 0, TAU); ctx.stroke();
  ctx.globalCompositeOperation = P.add;
  pulses(ctx, x, y, 70 * k, t, P.col.B, Math.max(1, k));
  ctx.globalCompositeOperation = 'source-over';
}

// ---- Face: two eyes, nothing else ----
function capsule(ctx: Ctx, x: number, y: number, w: number, h: number): void {
  const r = Math.min(w, h) / 2;
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function face(ctx: Ctx, s: number, t: number, P: DrawParams): void {
  const x = s / 2, y = s / 2, R = s * .3, lw = Math.max(1, s / 300);
  glass(ctx, x, y, R, lw, .55);

  const X = P.expr;
  const ex = R * .3, ew = R * .17;
  const open = (1 + S.listening * .32 - S.talking * .12 - S.thinking * .22) * (1 - G.blink * (1 - S.ringing) * .92);
  const ox = P.look[0] * R * .08 + S.thinking * R * .11 + X.unsure * Math.sin(t * 2.4) * R * .09 + X.alert * Math.sin(t * 40) * R * .015;
  const oy = P.look[1] * R * .07 - S.thinking * R * .14 - R * .06 - S.talking * R * .05 + X.sleepy * R * .06 - X.alert * R * .04 + X.hello * Math.sin(t * 9) * R * .03;
  const smile = Math.max(S.ringing, X.happy, X.hello, X.done);   // how far her eyes have lifted into arcs
  ctx.save();
  ctx.translate(x, y); ctx.rotate(X.unsure * .08 - X.curious * .14); ctx.translate(-x, -y);   // a tilt of the head
  glow(ctx, P, P.col.A, R * .2);
  ctx.fillStyle = ctx.strokeStyle = rgba(blend(WHITE, P.col.B, .25), 1);
  ctx.lineWidth = ew * .72; ctx.lineCap = 'round';
  for (const side of [-1, 1]) {
    const arc = side === 1 ? Math.max(smile, X.wink) : smile;                               // a wink lifts only her right eye
    const size = side === 1 ? 1 + X.curious * .3 : 1 - X.curious * .12 - X.unsure * .35;   // one eye wider when curious, one narrowed when unsure
    const eh = Math.max(ew * .28, R * .38 * open * size * (1 + X.surprised * .45 + X.alert * .35) * (1 - X.sleepy * .78));
    const ey = y + oy - (side === 1 ? X.curious * R * .07 : 0);
    ctx.globalAlpha = (1 - arc) * (1 - X.sleepy * .35);
    capsule(ctx, x + side * ex - ew / 2 + ox, ey - eh / 2, ew, eh); ctx.fill();
    ctx.globalAlpha = arc;
    ctx.beginPath(); ctx.arc(x + side * ex, y + R * .04, ew * 1.15, Math.PI * 1.12, Math.PI * 1.88); ctx.stroke();
  }
  ctx.restore();
  if (s >= 50) {
    ctx.lineCap = ctx.lineJoin = 'round'; ctx.lineWidth = Math.max(1.2, R * .05);
    if (X.surprised > .03) { ctx.strokeStyle = rgba(P.col.B, X.surprised); ctx.beginPath(); ctx.arc(x, y + R * .42, R * .07, 0, TAU); ctx.stroke(); }
    if (X.done > .03) {
      ctx.strokeStyle = rgba(P.col.B, X.done);
      ctx.beginPath(); ctx.moveTo(x - R * .14, y + R * .42); ctx.lineTo(x - R * .03, y + R * .52); ctx.lineTo(x + R * .16, y + R * .32); ctx.stroke();
    }
    // a small mark beside her for the moods a pair of eyes cannot say alone
    const strength = Math.max(X.unsure, X.alert, X.sleepy);
    if (strength > .03) {
      const mark = strength === X.unsure ? '?' : strength === X.alert ? '!' : 'z';
      ctx.fillStyle = rgba(P.col.B, strength);
      ctx.font = `600 ${R * .3}px Urbanist, system-ui, sans-serif`; ctx.textAlign = 'center';
      ctx.fillText(mark, x + R * .52, y - R * .38 - (mark === 'z' ? Math.sin(t * 2) * R * .04 : 0));
    }
  }
  // talking: a small level line under the eyes
  if (S.talking > .03 && s >= 50) {
    ctx.lineCap = 'round'; ctx.lineWidth = Math.max(1.2, R * .05); ctx.strokeStyle = rgba(P.col.B, S.talking);
    for (let i = -2; i <= 2; i++) {
      const h = R * (.03 + .16 * P.env * (1 - Math.abs(i) * .28) * (.6 + .4 * Math.abs(Math.sin(t * 7 + i))));
      ctx.beginPath(); ctx.moveTo(x + i * R * .1, y + R * .4 - h); ctx.lineTo(x + i * R * .1, y + R * .4 + h); ctx.stroke();
    }
  }
  // thinking: three dots tick over
  if (S.thinking > .03 && s >= 50) {
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = rgba(P.col.B, S.thinking * (.35 + .65 * Math.max(0, Math.sin(t * 5 - i * .9))));
      ctx.beginPath(); ctx.arc(x + (i - 1) * R * .13, y + R * .42, R * .035, 0, TAU); ctx.fill();
    }
  }
  ctx.globalCompositeOperation = P.add;
  pulses(ctx, x, y, R, t, P.col.B, lw);
  ctx.globalCompositeOperation = 'source-over';
}

// ---- Visor: one band of light that behaves like a face without being one ----
function visor(ctx: Ctx, s: number, t: number, P: DrawParams): void {
  const x = s / 2, R = s * .3, lw = Math.max(1, s / 300);
  const y = s / 2 - S.ringing * Math.abs(Math.sin(t * 6)) * R * .07;
  glass(ctx, x, y, R, lw, .5);
  const N = s < 70 ? 7 : 17, W = R * 1.15;
  const X = P.expr;
  const smile = (S.idle * .22 + S.listening * .1 + S.talking * .3 + S.ringing + X.happy + X.hello * .6 - X.sleepy * .5) * (1 - X.done);
  const scan = Math.sin(t * 2.6) * .85, shut = 1 - G.blink * S.idle * .85;
  ctx.save();
  ctx.beginPath(); ctx.arc(x, y, R * .96, 0, TAU); ctx.clip();
  ctx.translate(x + P.look[0] * R * .13, y - R * .03 + P.look[1] * R * .11 + X.sleepy * R * .09);
  ctx.rotate(S.thinking * .16 + P.look[0] * .05 + X.curious * .22 + X.unsure * Math.sin(t * 2.4) * .1);
  ctx.lineCap = 'round'; ctx.lineWidth = Math.max(1.4, W / N * .5);
  glow(ctx, P, P.col.A, R * .16);
  for (let i = 0; i < N; i++) {
    const u = i / (N - 1) * 2 - 1;
    const mic = Math.abs(Math.sin(t * 5.1 + hash(i) * 9) * Math.sin(t * 2.3 + i * .7));
    const voice = P.env * (1 - u * u * .7) * Math.abs(Math.sin(i * 1.3 + t * 7));
    const round = Math.sqrt(Math.max(0, 1 - Math.pow(u / .55, 2)));   // surprise gathers the band into an "o"
    const h = R * (.02 + S.listening * (.09 + .12 * mic) + S.talking * (.03 + .36 * voice) + S.ringing * (.04 + .05 * Math.abs(Math.sin(t * 6)))
      + X.alert * .2 * (.6 + .4 * Math.abs(Math.sin(t * 14))) + X.surprised * .24 * round) * (1 + P.kick * .8);
    // while she thinks the band dims and one bright point sweeps along it; a wink dims its right half
    const lit = (1 - S.thinking * (.78 - .78 * Math.exp(-Math.pow((u - scan) / .28, 2)))) * (1 - X.sleepy * .55)
      * (u > .15 ? 1 - X.wink * .8 : 1) * (Math.abs(u) > .55 ? 1 - X.surprised * .7 : 1);
    // done draws a tick: down to a low point left of centre, then up to the right
    const tick = u < -.35 ? (u + 1) / .65 : 1 - (u + .35) / 1.35 * 2.2;
    const bx = u * W / 2 * shut;
    const by = smile * R * .11 * (1 - 2 * u * u) + X.hello * Math.sin(u * 4 - t * 9) * R * .06 + X.unsure * (i % 2 ? 1 : -1) * R * .045 + X.done * tick * R * .13;
    ctx.strokeStyle = rgba(blend(WHITE, P.col.B, .35), lit);
    ctx.beginPath(); ctx.moveTo(bx, by - h); ctx.lineTo(bx, by + h); ctx.stroke();
  }
  ctx.restore();
  ctx.shadowBlur = 0;
  ctx.globalCompositeOperation = P.add;
  pulses(ctx, x, y, R, t, P.col.B, lw);
  ctx.globalCompositeOperation = 'source-over';
}

// ---- Bracket: the Halo sphere held between two arcs that gesture ----
function bracket(ctx: Ctx, s: number, t: number, P: DrawParams): void {
  const R = s * .2, lw = Math.max(1, s / 300);
  const x = s / 2 + P.look[0] * R * .12, y = s / 2 + P.look[1] * R * .1;
  chrome(ctx, x, y, R, t, P, lw);
  // Her arcs are her gestures: they spread in surprise, droop when sleepy, shrug when unsure, close in when a job is done.
  const X = P.expr;
  const out = R * (1.42 + S.listening * .2 + S.talking * P.env * .14 + P.kick * .14 + X.surprised * .3 + X.alert * .2 + X.unsure * .08 - X.done * .2 - X.sleepy * .06);
  const span = .62 + S.listening * .2 - S.thinking * .14 + X.surprised * .1 + X.done * .55;
  const lift = S.idle * Math.sin(t * .7) * .05 + S.listening * .16 - S.talking * .05 + P.look[1] * -.12     // both arcs rise or drop together
    + X.happy * (.2 + .08 * Math.sin(t * 10)) + X.unsure * (.3 + .05 * Math.sin(t * 3)) + X.hello * .1 - X.sleepy * .32;
  const shake = S.ringing * Math.sin(t * 24) * .2 + X.alert * Math.sin(t * 30) * .12;                        // the ringing-phone wiggle
  const tilt = X.curious * .28;                                                                              // the pair leans to one side
  ctx.lineCap = 'round'; ctx.lineWidth = R * .2;
  let g = ctx.createLinearGradient(x - out, y - out, x, y + out);
  g.addColorStop(0, rgba(P.fg, 1)); g.addColorStop(1, '#7a7a7a');
  ctx.strokeStyle = g;
  let mid = Math.PI + lift + tilt + G.spinA + shake;
  ctx.beginPath(); ctx.arc(x, y, out, mid - span, mid + span); ctx.stroke();
  g = ctx.createLinearGradient(x, y + out, x + out, y - out);
  g.addColorStop(0, rgba(P.col.C, 1)); g.addColorStop(.5, rgba(P.col.A, 1)); g.addColorStop(1, rgba(P.col.B, 1));
  ctx.strokeStyle = g;
  glow(ctx, P, P.col.A, R * .3);
  // her right arc waves hello, and pulls in for a wink
  mid = -lift + tilt + X.hello * Math.sin(t * 9) * .32 + G.spinA + shake;
  ctx.beginPath(); ctx.arc(x, y, out - X.wink * R * .3, mid - span * (1 - X.wink * .3), mid + span * (1 - X.wink * .3)); ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.globalCompositeOperation = P.add;
  pulses(ctx, x, y, out, t, P.col.B, lw);
  ctx.globalCompositeOperation = 'source-over';
}

// ---- Glyph: a small dot display behind glass that draws what she is doing ----
// Her expressions are 7 x 7 pictures: '#' is lit, '+' pulses, '.' is off.
const FACES: Record<MoodId, string[]> = {
  hello:     ['.......', '.#...+.', '.#.....', '.###.#.', '.#.#.#.', '.#.#.#.', '.......'],
  happy:     ['.......', '.......', '.#...#.', '#.#.#.#', '.......', '.#...#.', '..###..'],
  wink:      ['.......', '.......', '.......', '..#.##.', '.......', '..###..', '.......'],
  curious:   ['.......', '.......', '....#..', '..#.#..', '.......', '.......', '.......'],
  surprised: ['.......', '.......', '..#.#..', '..#.#..', '.......', '...#...', '.......'],
  sleepy:    ['....+..', '.....+.', '.......', '.##.##.', '.......', '.......', '.......'],
  unsure:    ['..###..', '.#...#.', '....#..', '...#...', '...#...', '.......', '...+...'],
  alert:     ['...#...', '...#...', '...#...', '...#...', '.......', '...+...', '.......'],
  done:      ['.......', '.......', '.....#.', '....#..', '.#.#...', '..#....', '.......'],
};
function glyph(ctx: Ctx, s: number, t: number, P: DrawParams): void {
  const x = s / 2, y = s / 2, R = s * .3, lw = Math.max(1, s / 300);
  glass(ctx, x, y, R, lw, .35);
  // Seven dots across when there is room, five when she is icon-sized (expressions need the seven).
  const n = s < 70 ? 5 : 7, mid = (n - 1) / 2, cell = 2 / (n - 1), ringR = n === 7 ? cell * 2 : cell;
  const sc = Math.round(P.look[0] * 1.2), sr = Math.round(P.look[1] * 1.2);   // her eyes step one dot toward you
  const on = blend(WHITE, P.col.B, .4), pulse = .35 + .65 * Math.abs(Math.sin(t * 3.2));
  const faces = n === 7 ? MOOD_IDS.filter(k => P.expr[k] > .01) : [];
  const shown = Math.min(1, faces.reduce((sum, k) => sum + P.expr[k], 0));     // how much of the display an expression has taken over
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    const u = -1 + c * cell, v = -1 + r * cell, rad = Math.hypot(u, v);
    if (rad > 1.12) continue;
    const dc = c - mid, dr = r - mid, side = Math.abs(dc);
    const mic = Math.abs(Math.sin(t * 5.1 + c * 2.1) * Math.sin(t * 2.3 + c * .7));
    const voice = P.env * Math.abs(Math.sin(c * 1.3 + t * 7));
    const idle = Math.abs(dc - sc) === 1 && dr === sr ? 1 - G.blink : 0;
    // listening: with room, her eyes open wide while sound arrives at both edges; icon-sized, a small meter
    const listen = n === 7
      ? ((side === 1 && (dr === 0 || dr === -1)) || (side === 3 && Math.abs(dr) <= Math.round(1.4 * mic)) ? 1 : 0)
      : (side <= 1 && Math.abs(dr) <= Math.round(2.2 * mic) ? 1 : 0);
    // talking: no face, the whole display becomes the level of her voice
    const talk = Math.abs(dr) <= Math.round(3 * voice * (1 - Math.abs(u) * .6)) ? 1 : 0;
    const turn = ((((Math.atan2(v, u) - t * 5) % TAU) + TAU) % TAU) / TAU;
    const think = Math.abs(rad - ringR) < cell * .45 ? Math.pow(1 - turn, 3) : 0;
    const ring = clamp(1 - Math.abs(rad - ((t * 1.5) % 1) * 1.3) / (cell * .7), 0, 1);
    const state = S.idle * idle + S.listening * listen + S.thinking * think + S.talking * talk + S.ringing * ring;
    let face = 0;
    for (const k of faces) {
      const mark = FACES[k][r]?.charAt(c) ?? '.';
      if (mark !== '.') face += P.expr[k] * (mark === '#' ? 1 : pulse);
    }
    const b = clamp(state * (1 - shown) + face + P.kick * .25, 0, 1);
    if (b > .5) glow(ctx, P, P.col.A, R * .1); else ctx.shadowBlur = 0;
    ctx.fillStyle = rgba(blend([64, 64, 64], on, b), .4 + .6 * b);
    ctx.beginPath(); ctx.arc(x + u * R * .62, y + v * R * .62, R * .62 * cell * .3 * (.45 + .55 * b), 0, TAU); ctx.fill();
  }
  ctx.shadowBlur = 0;
  ctx.globalCompositeOperation = P.add;
  pulses(ctx, x, y, R, t, P.col.B, lw);
  ctx.globalCompositeOperation = 'source-over';
}

export interface Look {
  id: LookId;
  name: string;
  /** One line shown under the name in pickers. */
  one: string;
  /** True when the look can show expressions. */
  moods: boolean;
  draw: (ctx: Ctx, size: number, t: number, P: DrawParams) => void;
}

export const LOOKS: readonly Look[] = [
  { id: "glyph", name: "Glyph", one: "A small dot display behind glass.", moods: true, draw: glyph },
  { id: "halo", name: "Halo", one: "A glass sphere with living threads.", moods: false, draw: halo },
  { id: "face", name: "Face", one: "Two eyes, nothing else.", moods: true, draw: face },
  { id: "pearl", name: "Pearl", one: "A soft, shifting shape in your colors.", moods: false, draw: pearl },
  { id: "voiceprint", name: "Voiceprint", one: "A ring of level bars. Pure voice.", moods: false, draw: voiceprint },
  { id: "bracket", name: "Bracket", one: "The glass sphere, held between two arcs.", moods: true, draw: bracket },
  { id: "visor", name: "Visor", one: "One band of light on glass.", moods: true, draw: visor },
];

export const isLookId = (value: unknown): value is LookId =>
  typeof value === "string" && (LOOK_IDS as readonly string[]).includes(value);
export const lookById = (id: LookId): Look => LOOKS.find((l) => l.id === id) ?? LOOKS[0]!;

/** The tints used when no workspace colour applies. */
export const STUDY_TINTS: Tints = { A: [74, 107, 255], B: [143, 252, 255], C: [138, 61, 255] };

/**
 * Turns a workspace's accent and primary into the three tints a look draws with.
 * Stored primaries are near-black, so the accent carries the colour.
 */
export function tint(accent: string, primary: string): Tints {
  const A = hex(accent);
  return { A, B: blend(A, WHITE, .55), C: blend(A, hex(primary), .45) };
}

const IDLE_MOODS: readonly MoodId[] = ["wink", "happy", "curious"];
const noMoods = (): Record<MoodId, number> =>
  ({ hello: 0, happy: 0, wink: 0, curious: 0, surprised: 0, alert: 0, done: 0, unsure: 0, sleepy: 0 });

export interface DrawOptions {
  col: Tints;
  /** Soft glows on. */
  q?: boolean;
  /** Where she is looking; defaults to her own glance. */
  look?: [number, number];
  /** True on a light surface. */
  light?: boolean;
}

export interface Engine {
  readonly state: StateName;
  /** Her own idle glance, each axis -1..1. */
  readonly glance: [number, number];
  /** Optional live loudness of her voice (0..1). Without it a synthetic speech rhythm is used. */
  level: (() => number) | null;
  set(name: StateName): void;
  /** Shows an expression over whatever state she is in, then lets it go. */
  express(id: MoodId, ms?: number): void;
  /** A small pop, for example when her look is changed. */
  kick(): void;
  /** For reduced motion: jump straight to the resting pose of the current state. */
  settle(): void;
  step(now: number): void;
  /** Draws `look` into the square [0, size] of ctx. */
  draw(look: Look, ctx: Ctx, size: number, now: number, opts: DrawOptions): void;
}

/** One Cece: a state, the eased weights and motion that follow it, her expression and her glance. */
export function createEngine(): Engine {
  const weights: StateWeights = { idle: 1, listening: 0, thinking: 0, talking: 0, ringing: 0 };
  const motion: Motion = { ph: 0, spinA: 0, spinB: 0, env: 0, blink: 0, kick: 0 };
  const expr = noMoods();
  let state: StateName = "idle";
  let mood: MoodId | null = null;
  let glance: [number, number] = [0, 0];
  let last = 0, glanceTo: [number, number] = [0, 0], glanceAt = 0, glanceN = 0, moodUntil = 0, idleAt = -1, idleN = 0;

  const engine: Engine = {
    get state() { return state; },
    get glance() { return glance; },
    level: null,
    express(id, ms = 1600) { mood = id; moodUntil = performance.now() + ms; },
    kick() { motion.kick = 1; },
    set(name) {
      if (name === state) return;
      state = name;
      motion.kick = 1;
      if (name === "listening") engine.express("surprised", 420);
      else if (name === "ringing") engine.express("alert", 650);
    },
    settle() {
      for (const k of STATE_NAMES) weights[k] = k === state ? 1 : 0;
      for (const k of MOOD_IDS) expr[k] = k === mood ? 1 : 0;
      motion.kick = 0;
    },
    step(now) {
      const dt = Math.min(.05, (now - last) / 1000 || 0), t = now / 1000;
      last = now;
      for (const k of STATE_NAMES) weights[k] += ((k === state ? 1 : 0) - weights[k]) * .09;
      motion.env = engine.level
        ? clamp(engine.level(), 0, 1)
        : Math.abs(Math.sin(t * 7.3) * Math.sin(t * 2.9 + 1)) * (.6 + .4 * Math.abs(Math.sin(t * .7)));
      motion.ph += dt * (.5 + weights.thinking * 1.9 + weights.listening * .5 + weights.ringing * .7 + weights.talking * .4);
      const calm = 1 - Math.max(weights.thinking, weights.ringing);
      motion.spinA += dt * (weights.thinking * 1.7 + weights.ringing * 3.4) + (Math.round(motion.spinA / TAU) * TAU - motion.spinA) * calm * .07;
      motion.spinB += dt * (-weights.thinking * 2.5 + weights.ringing * 3.4) + (Math.round(motion.spinB / TAU) * TAU - motion.spinB) * calm * .07;
      motion.blink += (((t % 3.9) < .13 ? 1 : 0) - motion.blink) * .45;
      motion.kick *= .9;
      if (mood && now > moodUntil) mood = null;
      // Waiting with nothing to do, she pulls a small face now and then.
      if (idleAt < 0 || state !== "idle" || mood) idleAt = now + 4200 + hash(idleN + .3) * 4000;
      else if (now > idleAt) { idleN++; engine.express(IDLE_MOODS[idleN % IDLE_MOODS.length] ?? "wink", 1500); }
      for (const k of MOOD_IDS) expr[k] += ((k === mood ? 1 : 0) - expr[k]) * .2;
      // Left alone, she glances somewhere new every few seconds, and back to centre about half the time.
      if (now > glanceAt) {
        glanceN++;
        glanceAt = now + 1400 + hash(glanceN) * 2400;
        const a = hash(glanceN + .5) * TAU, m = hash(glanceN + .25) < .45 ? 0 : .4 + hash(glanceN + .75) * .6;
        glanceTo = [Math.cos(a) * m, Math.sin(a) * m];
      }
      glance = [glance[0] + (glanceTo[0] - glance[0]) * .06, glance[1] + (glanceTo[1] - glance[1]) * .06];
    },
    draw(look, ctx, size, now, opts) {
      S = weights; G = motion;
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over"; ctx.shadowBlur = 0;
      look.draw(ctx, size, now / 1000, {
        col: opts.col, q: Boolean(opts.q), look: opts.look ?? glance, env: motion.env, kick: motion.kick, expr,
        fg: opts.light ? INK : WHITE, add: opts.light ? "source-over" : "lighter",
      });
    },
  };
  return engine;
}

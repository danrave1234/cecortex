"use client";

import { Instrument_Serif, Urbanist } from "next/font/google";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import {
  clamp,
  createEngine,
  DEFAULT_LOOK,
  isLookId,
  LOOK_IDS,
  LOOK_STORAGE_KEY,
  lookById,
  STATE_NAMES,
  STUDY_TINTS,
  tint,
  type Engine,
  type Look,
  type LookId,
  type MoodId,
  type RGB,
  type StateName,
  type Tints,
} from "../lib/ceceLooks";
import "./CeCortexLandingPage.css";

const sans = Urbanist({
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700"],
  style: ["normal", "italic"],
  variable: "--landing-sans",
  display: "swap",
});

const serif = Instrument_Serif({
  subsets: ["latin"],
  weight: "400",
  style: ["normal", "italic"],
  variable: "--landing-serif",
  display: "swap",
});

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
/**
 * Screens where she docks to the left of the story text rather than above it. Landscape phones count:
 * stacking her above the text leaves too little height. Must match the media query in the stylesheet.
 */
const WIDE_STORY = "(min-width: 900px), (min-width: 640px) and (min-aspect-ratio: 3/2)";
/** The widest frame she is placed in, matching --edge in the stylesheet, so she stays near the text on very wide screens. */
const FRAME = 1680;
const MAIL = "mailto:danravekeh123@gmail.com";
const ACCESS_HREF = `${MAIL}?subject=Interested%20in%20CeCortex`;

interface StoryStep {
  /** The state Cece is in while this step is open. */
  state: StateName;
  /** Shown under her while this step is open. */
  label: string;
  /** Accessible name of this step's tick in the rail. */
  tick: string;
  col: Tints;
}

// One entry per panel of the pinned story, in order.
const STORY_STEPS: readonly StoryStep[] = [
  { state: "listening", label: "Listening", tick: "Step 1, she hears it", col: { A: [74, 107, 255], B: [143, 252, 255], C: [143, 252, 255] } },
  { state: "thinking", label: "Understanding", tick: "Step 2, she understands it", col: STUDY_TINTS },
  { state: "thinking", label: "Weighing it", tick: "Step 3, she weighs it", col: { A: [138, 61, 255], B: [205, 180, 255], C: [74, 107, 255] } },
  { state: "ringing", label: "Calling Maria", tick: "Step 4, she calls", col: { A: [255, 110, 214], B: [255, 196, 238], C: [138, 61, 255] } },
  { state: "talking", label: "Confirming", tick: "Step 5, she acts", col: STUDY_TINTS },
];

const TINT_KEYS = ["A", "B", "C"] as const;
const POKES: readonly MoodId[] = ["happy", "wink", "surprised", "curious"];

/** The hero quote as it stands before she starts typing, and for good under reduced motion. */
const SETTLED_BRIEF = "“Maria, Carlo would like to view the Oakwood three-bedroom tomorrow at two. Cash buyer. Shall I confirm it?”";
const BRIEFS = [
  { text: "Maria, Carlo would like to view the Oakwood three-bedroom tomorrow at two. Cash buyer. Shall I confirm it?", who: "Call brief, Carlo Mendoza, Oakwood 3BR" },
  { text: "Hannah asks whether the Garnetville penthouse has tandem parking, ahead of Friday. Shall I confirm two bays?", who: "Call brief, Hannah Lim, Garnetville PH" },
  { text: "Marco sent a signed letter of intent for Seaside Villa, at forty-eight million. Shall I book the closing review?", who: "Call brief, Marco Reyes, Seaside Villa" },
] as const;

const PRINCIPLES = [
  { lead: "I. Cloud-", rest: "first", body: "Cece continues working when your mobile or desktop app is closed or offline." },
  { lead: "II. Tenant-", rest: "aware", body: "Each agent or brokerage has isolated data, integrations, memory, settings, branding and users." },
  { lead: "III. Two-level ", rest: "learning", body: "She learns from your own context while also drawing on shared, general knowledge." },
  { lead: "IV. Proactive, ", rest: "not noisy", body: "Surfaces important changes, groups routine activity and respects your notification preferences." },
  { lead: "V. Human-", rest: "controlled", body: "Prepares actions and recommendations. Consequential actions need your approval." },
  { lead: "VI. Provider-", rest: "independent", body: "AI, speech, storage and notification providers are replaceable." },
  { lead: "VII. Evidence-", rest: "based", body: "Distinguishes verified source data from AI interpretation, estimates and assumptions." },
] as const;

const PLANS = [
  { name: "Solo Agent", price: "$39", body: "One person owns the workspace and connects their own business accounts.", subject: "CeCortex%20Solo%20Agent" },
  { name: "Pro Producer", price: "$99", body: "Ask what's included when you write.", subject: "CeCortex%20Pro%20Producer" },
  { name: "Brokerage Team", price: "$299", body: "An organization owns the workspace and invites its team with role-based access.", subject: "CeCortex%20Brokerage%20Team" },
] as const;

// The marquee's two lanes; the second runs the other way.
const LANES = [
  [
    { quote: "Maria, Carlo would like to view the Oakwood three-bedroom tomorrow at two. Cash buyer. Shall I confirm it?", by: "Cece", note: "Call brief, Carlo Mendoza, Oakwood 3BR" },
    { quote: "Hannah asks whether the Garnetville penthouse has tandem parking, ahead of Friday. Shall I confirm two bays?", by: "Cece", note: "Call brief, Hannah Lim, Garnetville PH" },
    { quote: "Marco sent a signed letter of intent for Seaside Villa, at forty-eight million. Shall I book the closing review?", by: "Cece", note: "Call brief, Marco Reyes, Seaside Villa" },
    { quote: "He's a cash buyer looking for a three-bedroom in Oakwood. He prefers 2 p.m. viewings.", by: "Cece", note: "Answer from client memory" },
  ],
  [
    { quote: "Done. Carlo is confirmed for two tomorrow.", by: "Cece", note: "After “Lock 2 PM”" },
    { quote: "Done. Hannah has her answer.", by: "Cece", note: "After “Confirm 2 bays”" },
    { quote: "Done. The closing review is booked.", by: "Cece", note: "After “Book review”" },
    { quote: "Hey Cece.", by: "You", note: "The wake phrase that starts a conversation" },
  ],
] as const;

const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const toward = (from: RGB, to: RGB, k: number): RGB => [mix(from[0], to[0], k), mix(from[1], to[1], k), mix(from[2], to[2], k)];
/** Entrance delay in milliseconds, read by the [data-in] animations. */
const delay = (ms: number) => ({ "--d": ms }) as CSSProperties;
const swatch = (a: string, b: string) => ({ "--a": a, "--b": b }) as CSSProperties;
const NO_TOP_PADDING: CSSProperties = { paddingTop: 0 };
const INLINE_BLOCK: CSSProperties = { display: "inline-block" };

/**
 * Plays each [data-in] element's entrance once, the first time it scrolls into view, and counts its
 * [data-count] numbers up. Returns the cleanup.
 */
function mountEntrances(page: HTMLElement): () => void {
  const targets = Array.from(page.querySelectorAll<HTMLElement>("[data-in]"));
  if (window.matchMedia(REDUCED_MOTION).matches || typeof IntersectionObserver === "undefined") {
    for (const el of targets) el.classList.add("ccx-in");
    return () => undefined;
  }

  const frames = new Set<number>();
  const countUp = (el: HTMLElement) => {
    const end = Number(el.dataset.count);
    if (!Number.isFinite(end)) return;
    const t0 = performance.now();
    const next = () => {
      const id = requestAnimationFrame((now) => {
        frames.delete(id);
        const k = clamp((now - t0) / 1300, 0, 1);
        el.textContent = String(Math.round(end * (1 - Math.pow(1 - k, 3))));
        if (k < 1) next();
      });
      frames.add(id);
    };
    next();
  };

  const seen = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add("ccx-in");
        entry.target.querySelectorAll<HTMLElement>("[data-count]").forEach(countUp);
        seen.unobserve(entry.target);
      }
    },
    { threshold: 0.12, rootMargin: "0px 0px -7% 0px" },
  );
  for (const el of targets) seen.observe(el);

  return () => {
    seen.disconnect();
    for (const id of frames) cancelAnimationFrame(id);
  };
}

interface StageParts {
  page: HTMLElement;
  orb: HTMLCanvasElement;
  slot: HTMLElement;
  story: HTMLElement;
  pin: HTMLElement;
  stateLabel: HTMLElement;
  band: HTMLElement;
}

/** What the stage reads from React each frame. */
interface StageInputs {
  look: () => LookId;
  /** True while the hero quote is typing. */
  speaking: () => boolean;
}

/** What event handlers can ask of the running stage. */
interface Stage {
  /** A tap on her in the hero. */
  poke(): void;
  lookChanged(): void;
  goToStep(index: number): void;
  dispose(): void;
}

/** A small canvas elsewhere on the page that shows a look: picker tiles, the phone mock, the workspace cards. */
interface Mini {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  engine: Engine;
  lookOf: () => Look;
  tints: Tints;
  size: number;
  visible: boolean;
}

/**
 * Cece herself: one fixed canvas behind the page, drawn in whichever look the visitor has chosen, plus
 * everything that follows the scroll position (the story steps, the statements, the floating controls).
 * It writes straight to the DOM rather than through React state because it runs on every frame and scroll event.
 */
function mountStage({ page, orb, slot, story, pin, stateLabel, band }: StageParts, inputs: StageInputs): Stage {
  const reduce = window.matchMedia(REDUCED_MOTION).matches;
  const ctx = orb.getContext("2d");
  const panels = Array.from(story.querySelectorAll<HTMLElement>(".ccx-panel"));
  const ticks = Array.from(pin.querySelectorAll<HTMLElement>(".ccx-rail button"));
  const reveals = Array.from(page.querySelectorAll<HTMLElement>("[data-reveal]"), (el) => ({
    el,
    spans: Array.from(el.querySelectorAll<HTMLElement>("span")),
  }));
  const steps = STORY_STEPS.length;

  const main = createEngine(); // the big one: follows the story
  const demo = createEngine(); // the picker's previews: cycle through every state
  const rest = createEngine(); // small copies that simply sit ready
  const call = createEngine(); // the phone mock: always ringing
  call.set("ringing");
  const engines = [main, demo, rest, call];

  const minis: Mini[] = [];
  const addMini = (canvas: HTMLCanvasElement, engine: Engine, lookOf: () => Look, tints: Tints) => {
    const miniCtx = canvas.getContext("2d");
    if (miniCtx) minis.push({ canvas, ctx: miniCtx, engine, lookOf, tints, size: 0, visible: true });
  };
  for (const canvas of page.querySelectorAll<HTMLCanvasElement>("canvas[data-preview]")) {
    const id = canvas.dataset.preview;
    if (!isLookId(id)) continue;
    const look = lookById(id);
    addMini(canvas, demo, () => look, STUDY_TINTS);
  }
  // Canvases in the markup show the current look: data-mini names the engine, data-accent a workspace tint.
  for (const canvas of page.querySelectorAll<HTMLCanvasElement>("canvas[data-mini]")) {
    const { mini, accent, primary } = canvas.dataset;
    addMini(canvas, mini === "call" ? call : rest, () => lookById(inputs.look()), accent && primary ? tint(accent, primary) : STUDY_TINTS);
  }

  const col: Tints = { A: [...STUDY_TINTS.A], B: [...STUDY_TINTS.B], C: [...STUDY_TINTS.C] };
  let active = -1;
  let mode: "hero" | "end" = "hero";
  let W = 0;
  let H = 0;
  let wide = true;
  let dpr = 1;
  let morph = 0;
  let hero = { x: 0, y: 0, r: 100 };
  let bigVisible = true;
  let pointer: [number, number] | null = null;
  let pointerAt = 0;
  let gaze: [number, number] = [0, 0];
  let demoAt = 0;
  let pokes = 0;
  let rafId = 0;
  let disposed = false;
  const born = performance.now();

  // Measured from the viewport so it does not depend on which ancestor happens to be positioned.
  const storyTop = () => story.getBoundingClientRect().top + window.scrollY;

  // Where she sits and how big she is, in viewport pixels.
  const geo = () => {
    const F = Math.min(W, FRAME);
    const left = (W - F) / 2;
    if (mode === "end") {
      return wide
        ? { x: left + F * 0.73, y: H * 0.5, r: Math.min(F * 0.19, H * 0.3), a: 1 }
        : { x: W * 0.5, y: H * 0.22, r: Math.min(W * 0.28, H * 0.14), a: 0.8 }; // above the band's heading
    }
    const sr = wide ? Math.min(H * 0.24, F * 0.15) : Math.min(H * 0.1, W * 0.22);
    const sx = wide ? left + F * 0.27 : W / 2;
    const sy = wide ? H * 0.46 : H * 0.17;
    const e = morph * morph * (3 - 2 * morph);
    return { x: mix(hero.x, sx, e), y: mix(hero.y, sy, e), r: mix(hero.r, sr, e), a: 1 };
  };

  const paint = (now: number) => {
    if (ctx && bigVisible) {
      // Outside the story active is -1, which has no step: she wears the study tints there.
      const goal = STORY_STEPS[active]?.col ?? STUDY_TINTS;
      for (const key of TINT_KEYS) col[key] = toward(col[key], goal[key], reduce ? 1 : 0.06);
      const g = geo();
      // She watches the pointer while it is moving, and looks around on her own once it rests.
      const want: [number, number] =
        pointer && now - pointerAt < 2500
          ? [clamp((pointer[0] - g.x) / (W * 0.4), -1, 1), clamp((pointer[1] - g.y) / (H * 0.4), -1, 1)]
          : main.glance;
      gaze = reduce ? [0, 0] : [mix(gaze[0], want[0], 0.08), mix(gaze[1], want[1], 0.08)];
      const rise = reduce ? 1 : 1 - Math.pow(1 - clamp((now - born) / 1700, 0, 1), 3);
      // Every look draws its main shape at 0.3 of its square, so this keeps her the size the layout asks for.
      const size = (g.r * (0.72 + 0.28 * rise)) / 0.3;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      ctx.translate(g.x - size / 2, g.y - size / 2);
      main.draw(lookById(inputs.look()), ctx, size, now, { col, q: true, look: gaze });
      orb.style.opacity = (g.a * rise).toFixed(3);
    }
    for (const m of minis) {
      if (!m.visible || !m.size) continue;
      m.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      m.ctx.clearRect(0, 0, m.size, m.size);
      m.engine.draw(m.lookOf(), m.ctx, m.size, now, { col: m.tints, q: false });
    }
  };

  const stateNow = (): StateName => {
    if (mode === "end") return "idle";
    return STORY_STEPS[active]?.state ?? (inputs.speaking() ? "talking" : "idle");
  };

  const frame = (now: number) => {
    main.set(stateNow());
    if (now - demoAt > 2600) {
      demoAt = now;
      demo.set(STATE_NAMES[(STATE_NAMES.indexOf(demo.state) + 1) % STATE_NAMES.length] ?? "idle");
    }
    for (const engine of engines) engine.step(now);
    paint(now);
    rafId = requestAnimationFrame(frame);
  };

  // With reduced motion there is no loop: she is redrawn, already settled, whenever something changes.
  const still = () => {
    main.set(stateNow());
    for (const engine of engines) engine.settle();
    paint(performance.now());
  };

  const setActive = (index: number) => {
    if (index === active) return;
    active = index;
    panels.forEach((panel, n) => panel.classList.toggle("ccx-on", n === index));
    ticks.forEach((tick, n) => {
      if (n === index) tick.setAttribute("aria-current", "step");
      else tick.removeAttribute("aria-current");
    });
    const step = STORY_STEPS[index];
    if (step) stateLabel.textContent = step.label;
    if (index === steps - 1) main.express("done", 1300); // the last step opens on her confirmation
  };

  const onScroll = () => {
    const vh = H || window.innerHeight;
    const y = window.scrollY;
    const max = document.documentElement.scrollHeight - vh;
    page.style.setProperty("--scroll", max > 0 ? (y / max).toFixed(4) : "0");
    page.classList.toggle("ccx-scrolled", y > vh * 0.6);

    for (const { el, spans } of reveals) {
      const box = el.getBoundingClientRect();
      const lit = reduce ? spans.length : clamp((vh * 0.88 - box.top) / (vh * 0.5 + box.height * 0.6), 0, 1) * (spans.length + 2);
      spans.forEach((span, i) => {
        span.style.opacity = (0.2 + 0.8 * clamp(lit - i, 0, 1)).toFixed(2);
      });
    }

    // Story progress: she leaves the hero, docks, and steps through her five states.
    // The pin, not the window, sets how far the story scrolls: on phones it is the toolbar-safe height.
    const top = storyTop();
    const span = story.offsetHeight - pin.offsetHeight;
    morph = clamp(y / (top * 0.9 || 1), 0, 1);
    const storyPast = y >= top + story.offsetHeight;
    const endInView = band.getBoundingClientRect().top < vh;
    mode = storyPast && endInView ? "end" : "hero";
    if (mode === "end" || y < top - vh * 0.35) setActive(-1);
    else setActive(clamp(Math.floor(((y - top) / (span || 1)) * steps), 0, steps - 1));

    const g = geo();
    pin.style.setProperty("--ox", `${g.x}px`);
    pin.style.setProperty("--oy", `${g.y}px`);
    pin.style.setProperty("--or", `${g.r}px`);

    // Solid sections cover the big canvas between the story and the closing band, so it is not painted there.
    bigVisible = !storyPast || endInView;
    orb.style.visibility = bigVisible ? "visible" : "hidden";
    if (reduce) still();
  };

  const measure = () => {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    // The canvas's own box, not innerWidth/innerHeight: on phones the two differ while the browser
    // toolbar slides, and drawing in the wrong size stretches her or puts her off screen.
    W = orb.clientWidth || window.innerWidth;
    H = orb.clientHeight || window.innerHeight;
    wide = window.matchMedia(WIDE_STORY).matches;
    orb.width = W * dpr;
    orb.height = H * dpr;
    // The hero position comes from an empty layout box, so CSS decides where she sits at the top of the page.
    const box = slot.getBoundingClientRect();
    hero = { x: box.left + box.width / 2, y: box.top + window.scrollY + box.height / 2, r: box.width * 0.383 };
    for (const m of minis) {
      m.size = m.canvas.getBoundingClientRect().width;
      m.canvas.width = m.canvas.height = Math.round(m.size * dpr);
    }
    onScroll();
  };

  const onPointerMove = (event: PointerEvent) => {
    if (event.pointerType !== "mouse") return;
    pointer = [event.clientX, event.clientY];
    pointerAt = performance.now();
  };

  // Previews that are off screen are not repainted.
  const onScreen =
    typeof IntersectionObserver === "undefined"
      ? null
      : new IntersectionObserver((entries) => {
          for (const entry of entries) {
            const mini = minis.find((m) => m.canvas === entry.target);
            if (mini) mini.visible = entry.isIntersecting;
          }
        });
  if (onScreen) for (const m of minis) onScreen.observe(m.canvas);

  // On phones the hero is a column, so a quote that wraps onto another line moves her slot down; follow it.
  const heroResized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => measure());

  main.kick(); // she arrives with the same small pop a change of look gives
  main.express("hello", 3200);
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", measure);
  window.addEventListener("pointermove", onPointerMove, { passive: true });
  measure();
  if (slot.parentElement) heroResized?.observe(slot.parentElement);
  // Web fonts move the hero layout when they arrive, so her position is taken again.
  void document.fonts.ready.then(() => {
    if (!disposed) measure();
  });
  if (!reduce) rafId = requestAnimationFrame(frame);

  return {
    poke() {
      // Looks without expressions still give their small pop.
      main.express(POKES[pokes++ % POKES.length] ?? "happy", 1500);
      main.kick();
      if (reduce) still();
    },
    lookChanged() {
      main.kick();
      if (reduce) still();
    },
    goToStep(index) {
      const span = story.offsetHeight - pin.offsetHeight;
      window.scrollTo({ top: storyTop() + (span * (index + 0.5)) / steps, behavior: reduce ? "auto" : "smooth" });
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", measure);
      window.removeEventListener("pointermove", onPointerMove);
      onScreen?.disconnect();
      heroResized?.disconnect();
      // Leaves the panels and ticks as they were rendered, so a remount starts from a clean story.
      setActive(-1);
    },
  };
}

function ArrowIcon() {
  return (
    <svg className="ccx-ico" viewBox="0 0 14 14" aria-hidden="true">
      <path d="M1.5 12.5 12 2M4 1.5h8.5V10" fill="none" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}

function MailIcon() {
  return (
    <svg className="ccx-ico" viewBox="0 0 22 22" aria-hidden="true">
      <path d="M2.5 5.5h13v11h-13zM2.5 6l6.5 5.5L15.5 6M17.5 10.5H21m-2-2 2 2-2 2" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
    </svg>
  );
}

/** A statement that lights up word by word as it scrolls into view; the stage sets each word's opacity. */
function Reveal({ text }: { text: string }) {
  return (
    <p className="ccx-statement" data-reveal="">
      {text.split(/\s+/).map((word, i) => (
        <span key={i}>{`${word} `}</span>
      ))}
    </p>
  );
}

/**
 * The hero quote: Cece types the three real call briefs in turn, and is in her talking state while she does.
 * It keeps its own state so that a keystroke re-renders only this quote.
 */
function HeroQuote({ onSpeaking }: { onSpeaking: (speaking: boolean) => void }) {
  // null until typing starts: the first brief stands whole.
  const [typed, setTyped] = useState<{ line: number; text: string } | null>(null);

  useEffect(() => {
    if (window.matchMedia(REDUCED_MOTION).matches) return;
    let timer = 0;
    const type = (line: number, chars: number) => {
      const full = BRIEFS[line]?.text ?? "";
      const done = chars >= full.length;
      setTyped({ line, text: `“${full.slice(0, chars)}${done ? "”" : ""}` });
      onSpeaking(!done);
      timer = done
        ? window.setTimeout(() => type((line + 1) % BRIEFS.length, 0), 3400)
        : window.setTimeout(() => type(line, chars + 1), 30);
    };
    setTyped({ line: 0, text: "" });
    timer = window.setTimeout(() => type(0, 0), 1500);
    return () => {
      window.clearTimeout(timer);
      onSpeaking(false);
    };
  }, [onSpeaking]);

  return (
    <blockquote className="ccx-said" data-in="up" style={delay(500)}>
      <p>
        <span>{typed ? typed.text : SETTLED_BRIEF}</span>
        {typed && <span className="ccx-caret" />}
      </p>
      <footer>
        Cece<small>{BRIEFS[typed?.line ?? 0]?.who}</small>
      </footer>
    </blockquote>
  );
}

export function CeCortexLandingPage() {
  const [lookId, setLookId] = useState<LookId>(DEFAULT_LOOK);
  const [menuOpen, setMenuOpen] = useState(false);
  const [lookMenuOpen, setLookMenuOpen] = useState(false);

  const pageRef = useRef<HTMLDivElement>(null);
  const orbRef = useRef<HTMLCanvasElement>(null);
  const slotRef = useRef<HTMLButtonElement>(null);
  const storyRef = useRef<HTMLElement>(null);
  const pinRef = useRef<HTMLDivElement>(null);
  const stateLabelRef = useRef<HTMLSpanElement>(null);
  const bandRef = useRef<HTMLElement>(null);
  const lookBtnRef = useRef<HTMLButtonElement>(null);
  const lookMenuRef = useRef<HTMLDivElement>(null);

  // The draw loop outlives renders, so it reads her look and whether she is speaking from here.
  const lookRef = useRef<LookId>(DEFAULT_LOOK);
  const speakingRef = useRef(false);
  const stageRef = useRef<Stage | null>(null);

  const chooseLook = useCallback((id: LookId) => {
    lookRef.current = id;
    setLookId(id);
    try {
      window.localStorage.setItem(LOOK_STORAGE_KEY, id);
    } catch {
      /* not remembered, but still applied */
    }
    stageRef.current?.lookChanged();
  }, []);

  const setSpeaking = useCallback((speaking: boolean) => {
    speakingRef.current = speaking;
  }, []);

  // Runs before the stage mounts, so her first frame is already in the remembered look.
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(LOOK_STORAGE_KEY);
      if (isLookId(saved)) {
        lookRef.current = saved;
        setLookId(saved);
      }
    } catch {
      /* storage can be blocked; she still gets the default look */
    }
  }, []);

  useEffect(() => {
    const page = pageRef.current;
    return page ? mountEntrances(page) : undefined;
  }, []);

  useEffect(() => {
    const page = pageRef.current;
    const orb = orbRef.current;
    const slot = slotRef.current;
    const story = storyRef.current;
    const pin = pinRef.current;
    const stateLabel = stateLabelRef.current;
    const band = bandRef.current;
    if (!page || !orb || !slot || !story || !pin || !stateLabel || !band) return;

    const stage = mountStage(
      { page, orb, slot, story, pin, stateLabel, band },
      { look: () => lookRef.current, speaking: () => speakingRef.current },
    );
    stageRef.current = stage;
    return () => {
      stageRef.current = null;
      stage.dispose();
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setMenuOpen(false);
      setLookMenuOpen(false);
    };
    // A click anywhere outside the look menu and its button closes it.
    const onClick = (event: MouseEvent) => {
      const target = event.target;
      if (target instanceof Node && (lookMenuRef.current?.contains(target) || lookBtnRef.current?.contains(target))) return;
      setLookMenuOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("click", onClick);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("click", onClick);
    };
  }, []);

  return (
    <div ref={pageRef} className={`ccx-page ${sans.variable} ${serif.variable}`}>
      <canvas ref={orbRef} className="ccx-orb" aria-hidden="true" />

      <header className="ccx-nav" data-in="fade">
        <a className="ccx-logo" href="#top"><img className="ccx-logo-mark" src="/brand/cecortex-logo.svg" alt="" width={30} height={30} /><span><b>CE</b>CORTEX<sup>®</sup></span></a>
        <nav className="ccx-nav-links" aria-label="Main">
          <a href="#how">How she works</a>
          <a href="#apps">The demo</a>
          <a href="#pricing">Pricing</a>
          <Link className="ccx-keep" href="/login">Sign in</Link>
          <a className="ccx-keep" href={ACCESS_HREF} aria-label="Email about access"><MailIcon /></a>
        </nav>
      </header>

      <main id="top">
        <section className="ccx-hero">
          <HeroQuote onSpeaking={setSpeaking} />
          <button ref={slotRef} className="ccx-orb-slot" type="button" aria-label="Tap Cece" onClick={() => stageRef.current?.poke()} />
          <div className="ccx-hero-title">
            <h1><span className="ccx-serif" data-in="mask" style={delay(750)}>Meet Cece.</span><span className="ccx-fade" data-in="mask" style={delay(900)}>Your business voice assistant.</span></h1>
            <a className="ccx-pill" data-in="up" style={delay(1150)} href={ACCESS_HREF}>Email about access <ArrowIcon /></a>
          </div>
        </section>

        <section ref={storyRef} className="ccx-story" id="how" aria-label="How Cece works, in five steps, using one real message from the demo">
          <div ref={pinRef} className="ccx-pin">
            <div className="ccx-rail" aria-label="Steps">
              <span ref={stateLabelRef}>Listening</span>
              {STORY_STEPS.map((step, i) => (
                <button key={step.tick} type="button" aria-label={step.tick} onClick={() => stageRef.current?.goToStep(i)} />
              ))}
            </div>

            <article className="ccx-panel">
              <p className="ccx-tag">Step 1 of 5</p>
              <h2><span className="ccx-serif">She hears</span> it land</h2>
              <ol className="ccx-feat"><li>Facebook Pages and Messenger</li><li>Signature checked on arrival</li><li>Saved before it&apos;s acknowledged</li><li>Repeat deliveries dropped</li></ol>
              <div className="ccx-eg"><div className="ccx-who"><span>Carlo Mendoza, Messenger, Maria Santos Realty — Official Page</span><span>2:30 PM</span></div><p className="ccx-bubble">Hi, is the Oakwood 3BR still available? Looking to view tomorrow afternoon, cash buyer.</p></div>
            </article>

            <article className="ccx-panel">
              <p className="ccx-tag">Step 2 of 5</p>
              <h2><span className="ccx-serif">She understands</span> what it means</h2>
              <ol className="ccx-feat"><li>Echoes, receipts and reactions filtered out</li><li>Sorted into one of six kinds of event</li><li>Matched to the listing post he replied to</li><li>Questions pulled out, reply drafted</li></ol>
              <div className="ccx-eg"><dl><div><dt>Kind</dt><dd>High-intent inquiry, 96% confident</dd></div><div><dt>Summary</dt><dd>Cash buyer Carlo Mendoza wants to schedule a viewing for Oakwood 3BR tomorrow afternoon.</dd></div><div><dt>He asked</dt><dd>Is Oakwood 3BR still available?</dd></div><div className="ccx-long"><dt>Draft</dt><dd>Hi Carlo! Let me confirm tomorrow afternoon&apos;s viewing slot for the Oakwood 3BR right away. Would 2:00 PM or 4:00 PM work better for you?</dd></div></dl></div>
            </article>

            <article className="ccx-panel">
              <p className="ccx-tag">Step 3 of 5</p>
              <h2><span className="ccx-serif">She weighs</span> how loud to be</h2>
              <ol className="ccx-feat"><li>Urgent, important or digest</li><li>Your minimum urgency for a call</li><li>Your quiet hours</li><li>Your cooldown since the last call</li></ol>
              <div className="ccx-eg"><div className="ccx-vol"><span className="ccx-on">Urgent</span><span>Important</span><span>Digest</span></div><small>Checked at 2:30 PM Manila time. Maria takes calls for urgent events, it&apos;s outside her 10 PM to 7 AM quiet hours, and no call in the last five minutes. Result: eligible for a call, with a push notification as the fallback.</small></div>
            </article>

            <article className="ccx-panel">
              <p className="ccx-tag">Step 4 of 5</p>
              <h2><span className="ccx-serif">She calls</span> you</h2>
              <ol className="ccx-feat"><li>Rings through the mobile app</li><li>Briefs you from your own records</li><li>Answer, decline or call back</li><li>A missed call stays in the inbox</li></ol>
              <div className="ccx-eg ccx-talk"><p><b>Cece</b><span>Maria, Carlo would like to view the Oakwood three-bedroom tomorrow at two. Cash buyer. Shall I confirm it?</span></p><p><b>Maria</b><span>Lock 2 PM.</span></p></div>
            </article>

            <article className="ccx-panel">
              <p className="ccx-tag">Step 5 of 5</p>
              <h2><span className="ccx-serif">She acts</span> on your yes</h2>
              <ol className="ccx-feat"><li>Tasks and notes: done on the spot</li><li>Lead status: asks you first</li><li>Replies to customers: asks you first</li><li>Every action lands in the audit log</li></ol>
              <div className="ccx-eg ccx-talk"><p><b>Cece</b><span>Done. Carlo is confirmed for two tomorrow.</span></p><small>Audit log, Maria Santos Realty: “Verbally confirmed during proactive call and queued reply for Oakwood 3BR buyer inquiry.”</small></div>
            </article>
          </div>
        </section>

        <section className="ccx-solid ccx-sec ccx-grad" id="about">
          <div className="ccx-wrap">
            <p className="ccx-tag" data-in="up">About Cece</p>
            <Reveal text="Cece is a personal AI assistant for any business. She learns what yours does, keeps working in the cloud, and brings important things to your attention." />
            <dl className="ccx-stats">
              <div className="ccx-stat ccx-lit" data-in="up" style={delay(0)}><dt>Message to full read</dt><dd><span data-count="2">2</span> s<small>Carlo&apos;s message arrived at 2:30:00 PM. Cece had read and sorted it by 2:30:02.</small></dd></div>
              <div className="ccx-stat" data-in="up" style={delay(120)}><dt>Sure it was a serious buyer</dt><dd><span data-count="96">96</span>%<small>Her confidence that it was a high-intent inquiry.</small></dd></div>
              <div className="ccx-stat" data-in="up" style={delay(240)}><dt>Cooldown between calls</dt><dd><span data-count="5">5</span> min<small>A burst of messages rings your phone once.</small></dd></div>
              <div className="ccx-stat" data-in="up" style={delay(360)}><dt>Quiet hours</dt><dd>10–7<small>10 PM to 7 AM in Manila. Calls wait until morning.</small></dd></div>
            </dl>
            <p className="ccx-src" data-in="up">Numbers from the seeded demo workspace, Maria Santos Realty.</p>
          </div>
        </section>

        <section className="ccx-solid ccx-sec" id="apps">
          <div className="ccx-wrap">
            <p className="ccx-tag ccx-mid" data-in="up">Inside the demo</p>
            <h2 className="ccx-big"><span data-in="mask" style={INLINE_BLOCK}><span className="ccx-serif">One Cece,</span> two screens</span></h2>
            <p className="ccx-big-sub" data-in="up" style={delay(150)}>The demo runs in your browser today, as a phone view and a desk view over the same three leads. Native mobile and desktop apps are on the plan.</p>
            <div className="ccx-stack">
              <article className="ccx-shot" style={{ "--i": 0 } as CSSProperties} data-in="scale">
                <div className="ccx-shot-view">
                  <span className="ccx-ghost" aria-hidden="true">Incoming</span>
                  <div className="ccx-m-phone" aria-hidden="true">
                    <div className="ccx-m-top"><span>9:41</span><i /><span>5G</span></div>
                    <div className="ccx-m-head"><span>Maria Santos</span><b>Calling</b></div>
                    <canvas className="ccx-m-look" data-mini="call" data-accent="#2563EB" data-primary="#0F172A" />
                    <p className="ccx-m-name">Cece</p>
                    <p className="ccx-m-ctx">Oakwood 3BR, Carlo Mendoza</p>
                    <div className="ccx-m-btns"><span>Later</span><span className="ccx-go">Answer</span></div>
                  </div>
                </div>
                <dl className="ccx-shot-meta">
                  <div><dt>Surface</dt><dd className="ccx-surface">Phone view</dd></div>
                  <div><dt>What it does</dt><dd>Cece rings with the property and the buyer on screen. Answer for the brief, or tap Later and it stays in your list.</dd></div>
                  <div><dt>You can say</dt><dd>“Hey Cece”, then talk. Or tap the orb.</dd></div>
                  <div><dt>Demo route</dt><dd>/mobile</dd></div>
                </dl>
              </article>
              <article className="ccx-shot" style={{ "--i": 1 } as CSSProperties} data-in="scale">
                <div className="ccx-shot-view">
                  <span className="ccx-ghost" aria-hidden="true">Leads</span>
                  <div className="ccx-m-win" aria-hidden="true">
                    <div className="ccx-m-bar"><i /><i /><i /><span>Maria Santos Realty</span><em>3 waiting</em></div>
                    <ul className="ccx-m-leads">
                      <li><span>Carlo Mendoza<small>Oakwood 3BR · Tomorrow 2 PM · Cash</small></span><b>Hold</b><b className="ccx-go">Lock 2 PM</b></li>
                      <li><span>Hannah Lim<small>Garnetville PH · Friday 10 AM · 2-car bay</small></span><b>Hold</b><b className="ccx-go">Confirm 2 bays</b></li>
                      <li><span>Marco Reyes<small>Seaside Villa · ₱48M · Signed LOI</small></span><b>Hold</b><b className="ccx-go">Book review</b></li>
                    </ul>
                  </div>
                </div>
                <dl className="ccx-shot-meta">
                  <div><dt>Surface</dt><dd className="ccx-surface">Desk view</dd></div>
                  <div><dt>What it does</dt><dd>Every waiting lead with the one action Cece suggests. Approve it, hold it, or ring your phone to hear the brief.</dd></div>
                  <div><dt>Shortcut</dt><dd>Ctrl K opens the command palette</dd></div>
                  <div><dt>Demo route</dt><dd>/web</dd></div>
                </dl>
              </article>
              <article className="ccx-shot" style={{ "--i": 2 } as CSSProperties} data-in="scale">
                <div className="ccx-shot-view">
                  <span className="ccx-ghost" aria-hidden="true">Memory</span>
                  <div className="ccx-m-win" aria-hidden="true" style={{ width: "min(700px,88%)" }}>
                    <div className="ccx-m-bar"><i /><i /><i /><span>Client memory</span><em>3 saved</em></div>
                    <ul className="ccx-m-mem">
                      <li><i>Budget</i><span>Carlo Mendoza<small>Cash buyer looking at Oakwood 3BR; prefers 2 PM afternoon viewings.</small></span></li>
                      <li><i>Preference</i><span>Hannah Lim<small>Requires 2-car tandem parking at Garnetville Penthouse before Friday 10 AM tour.</small></span></li>
                      <li><i>Timeline</i><span>Marco Reyes<small>Submitted signed ₱48M LOI on Seaside Villa; ready for closing counsel review.</small></span></li>
                    </ul>
                    <div className="ccx-m-ask"><p><b>You</b><span>What should I know before I call Carlo?</span></p><p><b>Cece</b><span>He&apos;s a cash buyer looking for a three-bedroom in Oakwood. He prefers 2 p.m. viewings.</span></p></div>
                  </div>
                </div>
                <dl className="ccx-shot-meta">
                  <div><dt>Feature</dt><dd className="ccx-surface">Client memory</dd></div>
                  <div><dt>What it does</dt><dd>Cece keeps notes per client and answers from them by voice. Tell her to remember or forget a fact and she does.</dd></div>
                  <div><dt>Sorted as</dt><dd>Preference, budget, property, timeline or note</dd></div>
                  <div><dt>Stays</dt><dd>In your workspace</dd></div>
                </dl>
              </article>
            </div>
          </div>
        </section>

        <section className="ccx-solid ccx-sec" style={NO_TOP_PADDING}>
          <div className="ccx-wrap"><p className="ccx-tag" data-in="up">Product principles</p></div>
          <div className="ccx-rules">
            {PRINCIPLES.map((rule, i) => (
              <div key={rule.lead} className="ccx-rule" data-in="left" style={delay(i * 90)}><h3>{rule.lead}<span>{rule.rest}</span></h3><p>{rule.body}</p></div>
            ))}
          </div>
        </section>

        <section className="ccx-solid ccx-sec" id="look" style={NO_TOP_PADDING}>
          <div className="ccx-wrap">
            <p className="ccx-tag" data-in="up">Her look</p>
            <Reveal text="She arrives as Glyph, a small dot display behind glass. If that isn't you, give her another look. Your choice changes her everywhere on this page." />
            <div className="ccx-looks" role="group" aria-label="Choose Cece's look" data-in="up">
              {LOOK_IDS.map((id) => {
                const look = lookById(id);
                return (
                  <button key={id} type="button" className="ccx-look-tile" aria-pressed={id === lookId} onClick={() => chooseLook(id)}>
                    <canvas data-preview={id} />
                    <b>{look.name}</b>
                    <span>{look.one}</span>
                    {id === DEFAULT_LOOK && <small>Default</small>}
                  </button>
                );
              })}
            </div>
            <p className="ccx-src" data-in="up">Remembered on this device.</p>
          </div>
        </section>

        <section className="ccx-solid ccx-sec" style={NO_TOP_PADDING}>
          <div className="ccx-wrap">
            <p className="ccx-tag" data-in="up">Your business, her workspace</p>
            <Reveal text="The demo follows a real estate agent, but Cece isn't a real estate product. Every business gets its own workspace, and she learns that business from what you give her: what you sell, how you work and who your customers are." />
            <p className="ccx-src" data-in="up" style={{ marginBottom: 22 }}>The two workspaces in the demo:</p>
            <div className="ccx-names">
              <article className="ccx-name" data-in="up" style={delay(0)}><div className="ccx-face"><canvas className="ccx-m-look" data-mini="rest" data-accent="#2563EB" data-primary="#0F172A" /></div><h3>Cece</h3><small>Maria Santos Realty</small><hr /><p>An independent agent in Manila. Warm, consultative style, in Philippine English. Branded CeCortex Realty.</p></article>
              <article className="ccx-name" data-in="up" style={delay(110)}><div className="ccx-face"><canvas className="ccx-m-look" data-mini="rest" data-accent="#0D9488" data-primary="#111827" /></div><h3>Harbor AI</h3><small>Harborstone International Realty</small><hr /><p>A brokerage in New York. Direct, executive style. Runs as Harborstone Concierge on its own domain.</p></article>
              <article className="ccx-name" data-in="up" style={delay(220)}><div className="ccx-face"><div className="ccx-swatches"><span><i style={swatch("#184E3B", "#C89B3C")} />Estate Pine</span><span><i style={swatch("#132A3A", "#0F766E")} />Harbor Slate</span><span><i style={swatch("#222624", "#A37234")} />Warm Ink</span><span><i style={swatch("#4A1D24", "#B45309")} />Bordeaux</span></div></div><h3>Your brand</h3><small>Four palettes, six voices</small><hr /><p>Pick a palette, then a voice: Marin, Cedar, Coral, Sage, Nova or Ash.</p></article>
              <article className="ccx-name ccx-join" data-in="up" style={delay(330)}><h3>Make her yours?</h3><p>Name her, set her style and colors, and invite your team as owner, admin, manager, agent or viewer.</p><a className="ccx-pill" href={`${MAIL}?subject=CeCortex%20for%20my%20brokerage`}>Ask about teams <ArrowIcon /></a></article>
            </div>
          </div>
        </section>

        <section className="ccx-solid ccx-sec" id="pricing" style={NO_TOP_PADDING}>
          <div className="ccx-wrap">
            <p className="ccx-tag ccx-mid" data-in="up">Monthly pricing</p>
            <h2 className="ccx-big"><span data-in="mask" style={INLINE_BLOCK}><span className="ccx-serif">Three plans,</span> one Cece</span></h2>
            <div className="ccx-plans">
              {PLANS.map((plan, i) => (
                <article key={plan.name} className="ccx-plan" data-in="up" style={delay(i * 120)}><h3>{plan.name}</h3><div className="ccx-price">{plan.price}<small> /month</small></div><p>{plan.body}</p><a className="ccx-pill" href={`${MAIL}?subject=${plan.subject}`}>Email about access <ArrowIcon /></a></article>
              ))}
            </div>
            <p className="ccx-fine" data-in="up">Proposed rates. Email to ask about availability.</p>
          </div>
        </section>

        <section className="ccx-solid ccx-briefs" aria-label="Lines Cece speaks in the demo">
          <div className="ccx-wrap"><p className="ccx-tag" data-in="up">What she says in the demo</p></div>
          <div data-in="up">
            {LANES.map((cards, lane) => (
              <div key={lane} className={lane === 1 ? "ccx-lane ccx-back" : "ccx-lane"}>
                {/* Each lane's cards twice, so the loop has no seam; the second set is hidden from assistive tech. */}
                {[false, true].flatMap((twin) =>
                  cards.map((card) => (
                    <article key={`${card.quote}${twin ? " twin" : ""}`} className="ccx-brief" aria-hidden={twin || undefined}><q>{card.quote}</q><footer><b>{card.by}</b>{card.note}</footer></article>
                  )),
                )}
              </div>
            ))}
          </div>
        </section>

        <section ref={bandRef} className="ccx-talk-band" id="talk">
          <div className="ccx-wrap">
            <div className="ccx-inner">
              <h2><span className="ccx-serif" data-in="mask" style={INLINE_BLOCK}>Interested in CeCortex?</span></h2>
              <p data-in="up" style={delay(150)}>Pick up a client follow-up where you left off. The real estate demo saves client notes locally and lets you ask for them by voice.</p>
              <div className="ccx-row" data-in="up" style={delay(300)}>
                <a className="ccx-pill" href={ACCESS_HREF}>Email about access <ArrowIcon /></a>
                <Link className="ccx-pill" href="/demo">Try the demo <ArrowIcon /></Link>
              </div>
            </div>
          </div>
        </section>
        <footer className="ccx-solid ccx-foot">
          <div className="ccx-wrap"><span>CeCortex Realty</span><a href={MAIL}>danravekeh123@gmail.com</a></div>
          <span className="ccx-wordmark" aria-hidden="true" data-in="up">CECORTEX</span>
        </footer>
      </main>

      <button className="ccx-fab ccx-menu-btn" type="button" aria-label={menuOpen ? "Close menu" : "Open menu"} aria-expanded={menuOpen} aria-controls="ccx-menu" onClick={() => setMenuOpen((open) => !open)}><i /></button>
      <button ref={lookBtnRef} className="ccx-fab ccx-look-btn" type="button" aria-label={`Change Cece's look. Now: ${lookById(lookId).name}`} aria-expanded={lookMenuOpen} aria-controls="ccx-look-menu" onClick={() => setLookMenuOpen((open) => !open)}><canvas data-mini="rest" /></button>
      <div ref={lookMenuRef} className={lookMenuOpen ? "ccx-look-menu ccx-open" : "ccx-look-menu"} id="ccx-look-menu" role="group" aria-label="Cece's look">
        <p>Her look</p>
        {LOOK_IDS.map((id) => (
          <button
            key={id}
            type="button"
            aria-pressed={id === lookId}
            onClick={() => {
              chooseLook(id);
              setLookMenuOpen(false);
            }}
          >
            {lookById(id).name}
          </button>
        ))}
      </div>
      <a className="ccx-fab ccx-top-btn" href="#top" aria-label="Back to top"><svg className="ccx-ring" viewBox="0 0 50 50" aria-hidden="true"><circle cx="25" cy="25" r="23" /><circle cx="25" cy="25" r="23" /></svg><ArrowIcon /></a>
      <div className={menuOpen ? "ccx-menu ccx-open" : "ccx-menu"} id="ccx-menu" onClick={() => setMenuOpen(false)}>
        <nav aria-label="Menu">
          <a href="#how">How she works</a>
          <a href="#about">About Cece</a>
          <a href="#apps">The demo</a>
          <a href="#look">Her look</a>
          <a href="#pricing">Pricing</a>
          <a href={ACCESS_HREF}>Email us</a>
        </nav>
      </div>
    </div>
  );
}

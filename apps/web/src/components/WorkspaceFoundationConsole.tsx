"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  evaluateProactiveCallDecision,
  isUnintelligibleSpeech,
  redactSensitive,
  safeBrowserTarget,
  toBrandingCssVariables,
  type CallMinUrgency,
} from "@cecortex/domain";
import type {
  BuyerId,
  CeceChatTurnResponse,
  CeceClientAction,
  CeceMemoryItem,
} from "../lib/ceceActions";
import {
  DEFAULT_LOOK,
  LOOKS,
  LOOK_STORAGE_KEY,
  isLookId,
  lookById,
  type LookId,
  type MoodId,
} from "../lib/ceceLooks";
import type { WorkspaceSnapshot } from "../lib/loadWorkspaces";
import {
  checkOnDeviceSpeech,
  installOnDeviceSpeech,
  type OnDeviceSpeechStatus,
} from "../lib/onDeviceSpeech";
import { ceceSpeech, type WakeWatchStatus } from "../lib/speechEngine";
import { runRadialViewTransition, type SurfaceMode } from "../lib/viewTransition";
import { normalizeCeceTranscript, parseWakeUtterance } from "../lib/wakeWord";
import { createDemoInquiries, type CeceInquiry } from "../lib/ceceInquiries";
import { AppUpdateSettings } from "./AppUpdateSettings";
import { CeceLook, type AgentState, type CeceLookCue } from "./CeceLook";
import { LiveWaveform } from "./elevenlabs-ui/live-waveform";
import { ShimmeringText } from "./elevenlabs-ui/shimmering-text";
import {
  CheckIcon,
  CloseIcon,
  DesktopWindowIcon,
  LedgerIcon,
  MicIcon,
  MobilePhoneIcon,
  OpenAiSparkIcon,
  PhoneAnswerIcon,
  PhoneDeclineIcon,
  PhoneRingIcon,
  QuietMoonIcon,
  SlidersIcon,
  SunDaylightIcon,
  VolumeMuteIcon,
  VolumeOnIcon,
} from "./icons";

export type AssistantViewMode = "focus" | "mobile";
type TtsProviderPref = "openai" | "elevenlabs" | "voicebox" | "auto";

type BuyerLead = CeceInquiry;

interface CeceConfigState {
  hasOpenAiKey: boolean;
  maskedKey: string | null;
  model: string;
  ttsProvider: TtsProviderPref;
  activeVoiceProvider: string;
  voice: string;
  elevenlabs?: {
    configured: boolean;
    voices: Array<{ id: string; name: string; description: string }>;
  };
  voicebox: {
    url: string;
    reachable: boolean;
    profiles: Array<{ id: string; name: string; engine?: string; kind?: "profile" | "preset" }>;
  };
}

interface EphemeralBanner {
  id: number;
  label: string;
  url?: string;
  kind: "action" | "lead" | "connect";
  leadId?: BuyerId;
}

const BRAND_SWATCHES: Array<{
  name: "Estate Pine" | "Harbor Slate" | "Warm Ink" | "Bordeaux";
  primary: string;
  accent: string;
}> = [
  { name: "Estate Pine", primary: "#184E3B", accent: "#C89B3C" },
  { name: "Harbor Slate", primary: "#132A3A", accent: "#0F766E" },
  { name: "Warm Ink", primary: "#222624", accent: "#A37234" },
  { name: "Bordeaux", primary: "#4A1D24", accent: "#B45309" },
];

const AI_MODEL_OPTIONS = [
  { id: "gpt-5.4-mini", label: "GPT-5.4 Mini · Fast (10M free/day)" },
  { id: "gpt-5.4", label: "GPT-5.4 · Frontier (1M free/day)" },
  { id: "gpt-5.5", label: "GPT-5.5 · Launch Flagship" },
  { id: "gpt-5.5-pro", label: "GPT-5.5 Pro · Deep Reasoning" },
];

const VOICE_PRESETS = [
  { id: "marin", label: "Marin · Lifelike" },
  { id: "cedar", label: "Cedar · Natural" },
  { id: "coral", label: "Coral · Warm" },
  { id: "sage", label: "Sage · Calm" },
  { id: "nova", label: "Nova · Crisp" },
  { id: "ash", label: "Ash · Deep" },
];

function formatModelShort(model: string): string {
  switch (model) {
    case "gpt-5.4-mini":
      return "GPT-5.4 Mini";
    case "gpt-5.4":
      return "GPT-5.4";
    case "gpt-5.5":
      return "GPT-5.5";
    case "gpt-5.5-pro":
      return "GPT-5.5 Pro";
    default:
      return model;
  }
}

// How much of the conversation she carries from turn to turn: about the last twelve exchanges,
// which covers several minutes of talk. Older context is the job of saved memory, not this window.
const CONVERSATION_MEMORY_MESSAGES = 24;

const createInitialLeads = createDemoInquiries;

export function WorkspaceFoundationConsole({
  workspaces: initialWorkspaces,
  initialView = "focus",
  viewer,
  plan,
}: {
  workspaces: WorkspaceSnapshot[];
  initialView?: AssistantViewMode;
  /** The workspace's plan and replies left, for signed-in users; absent on the demo. */
  plan?: { trial: boolean; repliesLeft: number | null; repliesLimit: number | null };
  /** The signed-in user. Absent on the public demo, where the workspace's first member stands in. */
  viewer?: { fullName: string; email: string; isAdmin?: boolean };
}) {
  const [workspaces, setWorkspaces] =
    useState<WorkspaceSnapshot[]>(initialWorkspaces);
  const [activeId, setActiveId] = useState<string>(
    initialWorkspaces[0]?.tenant.id ?? "",
  );
  const [viewMode, setViewMode] = useState<AssistantViewMode>(initialView);
  const [repliesLeft, setRepliesLeft] = useState<number | null>(plan?.repliesLeft ?? null);
  const [surface, setSurface] = useState<SurfaceMode>("evening");
  const [muted, setMuted] = useState(false);

  const [activeDrawer, setActiveDrawer] = useState<
    "none" | "settings" | "openai" | "memory"
  >("none");
  const [openAiInput, setOpenAiInput] = useState("");
  const [savingConfig, setSavingConfig] = useState(false);
  const [configError, setConfigError] = useState<string | null>(null);
  const [ceceConfig, setCeceConfig] = useState<CeceConfigState | null>(null);
  const [memories, setMemories] = useState<CeceMemoryItem[]>([]);
  const [newMemoryClient, setNewMemoryClient] = useState("");
  const [newMemoryFact, setNewMemoryFact] = useState("");
  const [savingMemory, setSavingMemory] = useState(false);

  const initialFirstName =
    initialWorkspaces[0]?.members[0]?.profile.fullName.split(" ")[0] ?? "Maria";

  // A signed-in workspace starts with no inquiries: until a real channel is connected there
  // is nothing waiting, and sample customers would be read to Cece as if they were real.
  // Only the public demo, which has no viewer, shows sample inquiries.
  const [leads, setLeads] = useState<BuyerLead[]>(() =>
    viewer ? [] : createInitialLeads(initialFirstName),
  );
  const [activeLeadId, setActiveLeadId] = useState<BuyerId>("carlo");

  const [agentState, setAgentState] = useState<AgentState>(null);
  const [lookId, setLookId] = useState<LookId>(DEFAULT_LOOK);
  const [lookCue, setLookCue] = useState<CeceLookCue | null>(null);
  const [inConversation, setInConversation] = useState(false);
  const [caption, setCaption] = useState("");
  const [statusCue, setStatusCue] = useState(`Say "Hey Cece"`);
  const [wakeStatus, setWakeStatus] = useState<WakeWatchStatus>("off");
  const [wakeOnDevice, setWakeOnDevice] = useState(false);
  const [onDeviceSpeech, setOnDeviceSpeech] = useState<OnDeviceSpeechStatus>("unavailable");
  const [micDevices, setMicDevices] = useState<
    Array<{ deviceId: string; label: string }>
  >([]);
  const [selectedMicId, setSelectedMicId] = useState("");
  const [whisperInput, setWhisperInput] = useState("");
  const [ephemeral, setEphemeral] = useState<EphemeralBanner | null>(null);
  const [history, setHistory] = useState<
    Array<{ role: "user" | "assistant"; content: string }>
  >([]);

  const listenStopRef = useRef<(() => void) | null>(null);
  // How many turns in a row she heard only noise. Two, and she stands by instead of looping.
  const unclearTurnsRef = useRef(0);
  // Interruption: she can be stopped by voice while thinking or speaking.
  const stopInterruptWatchRef = useRef<(() => void) | null>(null);
  const turnSeqRef = useRef(0);
  const chatAbortRef = useRef<AbortController | null>(null);
  // The request she is answering, kept until her reply has been spoken in full.
  const openTurnRef = useRef<{ text: string; inHistory: boolean } | null>(null);
  // What the user had said before interrupting, to be joined with what they say next.
  const carriedTextRef = useRef("");
  const handleInterruptRef = useRef<() => void>(() => {});
  const wakeDotRef = useRef<HTMLSpanElement | null>(null);
  const micMeterBarRef = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef({
    agentState,
    inConversation,
    leads,
    activeLeadId,
    surface,
    viewMode,
    muted,
    history,
    ceceConfig,
  });
  stateRef.current = {
    agentState,
    inConversation,
    leads,
    activeLeadId,
    surface,
    viewMode,
    muted,
    history,
    ceceConfig,
  };

  const activeWorkspace = useMemo(
    () => workspaces.find((w) => w.tenant.id === activeId) ?? workspaces[0]!,
    [workspaces, activeId],
  );

  const activeLead = useMemo(
    (): BuyerLead | undefined => leads.find((l) => l.id === activeLeadId) ?? leads[0],
    [leads, activeLeadId],
  );

  const assistantName = activeWorkspace.assistant.assistantName;
  const firstName =
    (viewer?.fullName ?? activeWorkspace.members[0]?.profile.fullName ?? "").trim().split(/\s+/)[0] ||
    "there";

  const refreshConfig = useCallback(async () => {
    try {
      const res = await fetch("/api/cece/config", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as CeceConfigState;
      setCeceConfig(data);
    } catch {
      // Ignore transient load error
    }
  }, []);

  useEffect(() => {
    void refreshConfig();
  }, [refreshConfig]);

  // Load tenant-scoped persistent client memory whenever workspace changes
  const refreshMemories = useCallback(async (tenantSlug: string) => {
    try {
      const res = await fetch(
        `/api/cece/memory?tenantId=${encodeURIComponent(tenantSlug)}`,
        { cache: "no-store" },
      );
      if (!res.ok) return;
      const data = (await res.json()) as { facts?: CeceMemoryItem[] };
      if (Array.isArray(data.facts)) {
        setMemories(data.facts);
      }
    } catch {
      // Ignore transient load error
    }
  }, []);

  useEffect(() => {
    void refreshMemories(activeWorkspace.tenant.slug);
  }, [activeWorkspace.tenant.slug, refreshMemories]);

  // Voice and transcription requests are charged to the workspace on screen.
  useEffect(() => {
    ceceSpeech.setWorkspace(activeWorkspace.tenant.slug);
    return () => ceceSpeech.setWorkspace(null);
  }, [activeWorkspace.tenant.slug]);

  // Sync server STT availability so hands-free VAD wake watch activates automatically in agent-tab-1
  useEffect(() => {
    const serverSttReady = Boolean(
      ceceConfig?.hasOpenAiKey || ceceConfig?.voicebox.reachable,
    );
    ceceSpeech.setServerSttAvailable(serverSttReady);
  }, [ceceConfig]);

  useEffect(() => {
    const unlock = () => ceceSpeech.unlockAudio();
    window.addEventListener("pointerdown", unlock, { once: true, passive: true });
    window.addEventListener("keydown", unlock, { once: true, passive: true });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  // Animate the green "Hey Cece" wake dot and Preferences mic bar at 60fps with zero React re-renders
  useEffect(() => {
    if (wakeStatus !== "listening" && activeDrawer !== "settings") {
      if (wakeDotRef.current) {
        wakeDotRef.current.style.setProperty("--wake-mic-scale", "1");
        wakeDotRef.current.style.setProperty("--wake-mic-glow", "4px");
      }
      if (micMeterBarRef.current) {
        micMeterBarRef.current.style.width = "0%";
      }
      return;
    }

    let rafId = 0;
    const tick = () => {
      const lvl = Math.max(
        ceceSpeech.getWakeMicLevel(),
        ceceSpeech.getInputVolume(),
      );
      if (wakeDotRef.current) {
        wakeDotRef.current.style.setProperty(
          "--wake-mic-scale",
          (1 + lvl * 0.65).toFixed(3),
        );
        wakeDotRef.current.style.setProperty(
          "--wake-mic-glow",
          `${Math.round(3 + lvl * 7)}px`,
        );
      }
      if (micMeterBarRef.current) {
        micMeterBarRef.current.style.width = `${Math.round(
          Math.min(100, lvl * 100),
        )}%`;
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [wakeStatus, activeDrawer]);

  // Enumerate Windows / browser audio input devices when the Preferences drawer opens
  useEffect(() => {
    if (activeDrawer !== "settings") return;
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.enumerateDevices) {
      return;
    }
    let cancelled = false;
    void navigator.mediaDevices
      .enumerateDevices()
      .then((devices) => {
        if (cancelled) return;
        const inputs = devices
          .filter((d) => d.kind === "audioinput")
          .map((d, idx) => ({
            deviceId: d.deviceId,
            label: d.label.trim() || `Microphone ${idx + 1}`,
          }));
        setMicDevices(inputs);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeDrawer]);

  const showBanner = useCallback(
    (banner: Omit<EphemeralBanner, "id">, autoClearMs = 6500) => {
      const id = Date.now();
      setEphemeral({ ...banner, id });
      if (autoClearMs > 0) {
        window.setTimeout(() => {
          setEphemeral((prev) => (prev?.id === id ? null : prev));
        }, autoClearMs);
      }
    },
    [],
  );

  const updateActiveWorkspace = useCallback(
    (updater: (ws: WorkspaceSnapshot) => WorkspaceSnapshot) => {
      setWorkspaces((prev) =>
        prev.map((ws) =>
          ws.tenant.id === activeWorkspace.tenant.id ? updater(ws) : ws,
        ),
      );
    },
    [activeWorkspace.tenant.id],
  );

  const applyTheme = useCallback(
    (next: SurfaceMode, originX?: number, originY?: number) => {
      runRadialViewTransition(
        () => {
          document.documentElement.setAttribute("data-surface", next);
          setSurface(next);
        },
        originX,
        originY,
      );
    },
    [],
  );

  const cycleWorkspace = useCallback(
    (originX?: number, originY?: number, targetQuery?: string) => {
      let next = workspaces.find(
        (w) =>
          targetQuery &&
          w.tenant.name.toLowerCase().includes(targetQuery.toLowerCase()),
      );
      if (!next) {
        const idx = workspaces.findIndex(
          (w) => w.tenant.id === activeWorkspace.tenant.id,
        );
        next = workspaces[(idx + 1) % workspaces.length];
      }
      if (!next) return;
      const chosen = next;
      runRadialViewTransition(
        () => {
          setActiveId(chosen.tenant.id);
        },
        originX,
        originY,
      );
    },
    [activeWorkspace.tenant.id, workspaces],
  );

  // Her look is a personal choice, kept on this device under the key the landing page also uses.
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(LOOK_STORAGE_KEY);
      if (isLookId(saved)) setLookId(saved);
    } catch {
      // Storage can be blocked; she keeps the default look.
    }
  }, []);

  const chooseLook = useCallback((id: LookId) => {
    setLookId(id);
    try {
      window.localStorage.setItem(LOOK_STORAGE_KEY, id);
    } catch {
      // Not remembered, but still applied for this visit.
    }
  }, []);

  const cueMood = useCallback((mood: MoodId, ms?: number) => {
    setLookCue((prev) => ({ mood, ms, key: (prev?.key ?? 0) + 1 }));
  }, []);

  const startCommandListeningRef = useRef<() => void>(() => {});
  const sendToCeceBrainRef = useRef<(utterance: string, fromVoice?: boolean, keepListening?: boolean) => Promise<void>>(
    async () => {},
  );

  const speakLine = useCallback(
    (
      line: string,
      opts: {
        nextIdleCaption?: string;
        endConversation?: boolean;
        forceListenAfter?: boolean;
        preSynthesizedBase64?: string;
        voiceProvider?: string;
        onAudioBegin?: () => void;
      } = {},
    ) => {
      const cfg = stateRef.current.ceceConfig;

      const handleStart = () => {
        setStatusCue(assistantName);
        setCaption(line);
        setAgentState("talking");
        opts.onAudioBegin?.();
        stopInterruptWatchRef.current?.();
        stopInterruptWatchRef.current = ceceSpeech.watchForInterruption("speaking", () =>
          handleInterruptRef.current(),
        );
      };

      const handleEnd = () => {
        // She finished the reply, so the turn is closed and there is nothing left to interrupt.
        stopInterruptWatchRef.current?.();
        stopInterruptWatchRef.current = null;
        openTurnRef.current = null;
        if (opts.endConversation) {
          setInConversation(false);
          setAgentState(null);
          setStatusCue(`Say "Hey Cece"`);
          setCaption(opts.nextIdleCaption ?? `Say "Hey Cece"`);
          return;
        }
        if (opts.forceListenAfter || stateRef.current.inConversation) {
          startCommandListeningRef.current();
          return;
        }
        setAgentState(null);
        setStatusCue(`Say "Hey Cece"`);
        setCaption(opts.nextIdleCaption ?? line);
      };

      if (opts.preSynthesizedBase64) {
        void ceceSpeech.playBase64Audio(
          opts.preSynthesizedBase64,
          line,
          opts.voiceProvider ?? "openai",
          {
            muted: stateRef.current.muted,
            onStart: handleStart,
            onEnd: handleEnd,
          },
        );
        return;
      }

      void ceceSpeech.speak(line, {
        muted: stateRef.current.muted,
        voice: cfg?.voice,
        provider: cfg?.ttsProvider,
        onStart: handleStart,
        onEnd: handleEnd,
      });
    },
    [assistantName],
  );

  const saveServerPatch = useCallback(
    async (patch: Record<string, unknown>) => {
      try {
        const res = await fetch("/api/cece/config", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        });
        const data = (await res.json()) as CeceConfigState & { error?: string };
        if (!res.ok) {
          setConfigError(data.error ?? "Could not update settings.");
          return false;
        }
        setConfigError(null);
        setCeceConfig(data);
        ceceSpeech.clearAudioCache();
        return true;
      } catch {
        setConfigError("Network error while saving settings.");
        return false;
      }
    },
    [],
  );

  const executeActions = useCallback(
    (actions: CeceClientAction[]) => {
      for (const action of actions) {
        switch (action.type) {
          case "switch_theme":
            applyTheme(action.theme);
            showBanner({
              kind: "action",
              label:
                action.theme === "evening" ? "Evening surface" : "Daylight surface",
            });
            break;

          case "switch_view":
            setViewMode(action.view);
            showBanner({
              kind: "action",
              label: action.view === "mobile" ? "Mobile view" : "Focus view",
            });
            break;

          case "switch_workspace":
            cycleWorkspace(undefined, undefined, action.query);
            break;

          case "set_look":
            chooseLook(action.look);
            showBanner({ kind: "action", label: `Look: ${lookById(action.look).name}` });
            break;

          case "set_palette": {
            const sw = BRAND_SWATCHES.find((s) => s.name === action.palette);
            if (sw) {
              updateActiveWorkspace((ws) => ({
                ...ws,
                branding: {
                  ...ws.branding,
                  primaryColor: sw.primary,
                  accentColor: sw.accent,
                },
              }));
              showBanner({ kind: "action", label: `Tone: ${sw.name}` });
            }
            break;
          }

          case "set_drawer":
            setActiveDrawer(action.drawer);
            break;

          case "memory_action":
            if (action.operation === "open_drawer") {
              setActiveDrawer("memory");
            } else if (action.operation === "remember") {
              showBanner({
                kind: "action",
                label: `Remembered · ${action.clientName || "Client"}`,
              });
            } else if (action.operation === "forget") {
              showBanner({
                kind: "action",
                label: `Updated memory · ${action.clientName || "Client"}`,
              });
            }
            break;

          case "update_pref":
            if (action.muted !== undefined) setMuted(action.muted);
            if (
              action.proactiveCalls !== undefined ||
              action.quietHours !== undefined ||
              action.urgency !== undefined
            ) {
              updateActiveWorkspace((ws) => ({
                ...ws,
                preferences: {
                  ...ws.preferences,
                  proactiveCallsEnabled:
                    action.proactiveCalls ?? ws.preferences.proactiveCallsEnabled,
                  quietHoursEnabled:
                    action.quietHours ?? ws.preferences.quietHoursEnabled,
                  callMinUrgency: action.urgency ?? ws.preferences.callMinUrgency,
                },
              }));
            }
            if (action.voice || action.ttsProvider) {
              void saveServerPatch({
                ...(action.voice ? { voice: action.voice } : {}),
                ...(action.ttsProvider ? { ttsProvider: action.ttsProvider } : {}),
              });
            }
            break;

          case "call_action": {
            const targetId = action.buyerId ?? stateRef.current.activeLeadId;
            setActiveLeadId(targetId);
            if (action.operation === "ring") {
              const target =
                stateRef.current.leads.find((l) => l.id === targetId) ??
                stateRef.current.leads[0];
              // Nothing to ring about: never stage a call from a customer who does not exist.
              if (!target) break;
              ceceSpeech.playRingChime(stateRef.current.muted);
              setAgentState("ringing");
              setStatusCue("Incoming call");
              setCaption(`${target.property} · ${target.buyerName}`);
            } else if (action.operation === "answer") {
              ceceSpeech.playConnectChime(stateRef.current.muted);
              showBanner(
                { kind: "lead", label: "Active inquiry", leadId: targetId },
                0,
              );
            } else if (action.operation === "decline") {
              setAgentState(null);
              setEphemeral(null);
            }
            break;
          }

          case "lead_action": {
            const targetId = action.buyerId ?? stateRef.current.activeLeadId;
            setActiveLeadId(targetId);
            const targetLead = stateRef.current.leads.find(
              (l) => l.id === targetId,
            );
            if (action.operation === "approve") {
              ceceSpeech.playDoneChime(stateRef.current.muted);
              cueMood("done", 1800);
              setLeads((prev) =>
                prev.map((l) =>
                  l.id === targetId ? { ...l, status: "approved" } : l,
                ),
              );
              showBanner({
                kind: "action",
                label: `Sent to ${targetLead?.buyerName ?? "buyer"}`,
              });
            } else if (action.operation === "hold") {
              setLeads((prev) =>
                prev.map((l) =>
                  l.id === targetId ? { ...l, status: "held" } : l,
                ),
              );
              showBanner({
                kind: "action",
                label: `Held ${targetLead?.buyerName ?? "inquiry"}`,
              });
            } else if (action.operation === "show") {
              showBanner(
                { kind: "lead", label: "Buyer inquiry", leadId: targetId },
                0,
              );
            } else if (action.operation === "hide") {
              setEphemeral(null);
            }
            break;
          }

          case "browser_action": {
            // The server already checks the address; checking again here keeps a bad one from ever reaching window.open.
            const target =
              action.operation === "open_url" ? (safeBrowserTarget(action.target) ?? "") : (action.target ?? "");
            if (action.operation === "open_url" && target) {
              const win = window.open(target, "_blank", "noopener,noreferrer");
              showBanner(
                {
                  kind: "action",
                  label: win
                    ? `Opened ${target.replace(/^https?:\/\//, "")}`
                    : `Open ${target.replace(/^https?:\/\//, "")}`,
                  url: target,
                },
                win ? 6000 : 14000,
              );
            } else if (action.operation === "web_search" && target) {
              const url = `https://www.google.com/search?q=${encodeURIComponent(target)}`;
              const win = window.open(url, "_blank", "noopener,noreferrer");
              showBanner(
                {
                  kind: "action",
                  label: win ? `Searching: ${target}` : `Open Google: ${target}`,
                  url,
                },
                win ? 6000 : 14000,
              );
            } else if (action.operation === "google_maps" && target) {
              const url = `https://www.google.com/maps/search/${encodeURIComponent(target)}`;
              const win = window.open(url, "_blank", "noopener,noreferrer");
              showBanner(
                {
                  kind: "action",
                  label: win ? `Google Maps: ${target}` : `Open Maps: ${target}`,
                  url,
                },
                win ? 6000 : 14000,
              );
            } else if (action.operation === "copy_clipboard" && target) {
              void navigator.clipboard?.writeText(target).catch(() => {});
              showBanner({ kind: "action", label: "Copied to clipboard" });
            } else if (action.operation === "fullscreen") {
              void document.documentElement.requestFullscreen?.().catch(() => {});
              showBanner({ kind: "action", label: "Fullscreen active" });
            } else if (action.operation === "exit_fullscreen") {
              void document.exitFullscreen?.().catch(() => {});
              showBanner({ kind: "action", label: "Exited fullscreen" });
            } else if (action.operation === "reload") {
              window.setTimeout(() => window.location.reload(), 900);
            }
            break;
          }
        }
      }
    },
    [
      applyTheme,
      cycleWorkspace,
      saveServerPatch,
      showBanner,
      updateActiveWorkspace,
    ],
  );

  const sendToCeceBrain = useCallback(
    // keepListening: reopen the microphone after her reply even though this turn was not spoken,
    // so tapping one of her suggestions does not end the conversation.
    async (userUtterance: string, fromVoice = false, keepListening = false) => {
      const cleaned = normalizeCeceTranscript(userUtterance);
      // An empty voice result still has to be handled below, or she would stay stuck on "Listening".
      if (!cleaned && !fromVoice) return;

      // Siri-style silent wake: when user says "Hey Cece" alone, chime softly & listen immediately (never speak back!)
      const wakeParsed = parseWakeUtterance(cleaned);
      if (wakeParsed.matched && !wakeParsed.commandAfterWake) {
        ceceSpeech.stop();
        ceceSpeech.playWakeChime(stateRef.current.muted);
        setInConversation(true);
        startCommandListeningRef.current();
        return;
      }

      const heardText =
        wakeParsed.matched && wakeParsed.commandAfterWake
          ? wakeParsed.commandAfterWake
          : cleaned;

      // After an interruption, what was said before it belongs with what is said now.
      const carried = carriedTextRef.current;
      carriedTextRef.current = "";
      if (carried && fromVoice && isUnintelligibleSpeech(heardText)) {
        // A false alarm (a noise, her own echo): go back and answer what was asked.
        void sendToCeceBrainRef.current(carried, false, true);
        return;
      }

      // Noise: the first time she keeps listening without a word; the second time she closes the mic.
      if (fromVoice && isUnintelligibleSpeech(heardText)) {
        unclearTurnsRef.current += 1;
        if (unclearTurnsRef.current < 2) {
          cueMood("unsure", 1800);
          startCommandListeningRef.current();
          return;
        }
        unclearTurnsRef.current = 0;
        listenStopRef.current?.();
        setInConversation(false);
        setAgentState(null);
        setStatusCue(`Say "Hey Cece"`);
        setCaption("");
        return;
      }
      unclearTurnsRef.current = 0;

      // Private details are censored before the text is shown, sent or saved.
      // Overheard by voice, she also closes the mic and sends nothing. Typed on purpose, the censored text goes on.
      const scan = redactSensitive(carried && fromVoice ? `${carried} ${heardText}` : heardText);
      if (fromVoice && scan.kinds.length > 0) {
        listenStopRef.current?.();
        ceceSpeech.stop();
        setInConversation(false);
        setAgentState(null);
        cueMood("alert", 1600);
        setStatusCue("Mic off");
        setCaption("That sounded private, so I stopped listening.");
        showBanner({ kind: "action", label: "Nothing was sent or saved" }, 8000);
        return;
      }
      const commandText = scan.redacted;

      if (wakeParsed.matched) {
        ceceSpeech.playWakeChime(stateRef.current.muted);
      }

      setAgentState("thinking");
      setStatusCue("Thinking…");
      setCaption(commandText);

      // If the user speaks again before she answers, this turn is abandoned and its reply ignored.
      const seq = ++turnSeqRef.current;
      const abort = new AbortController();
      chatAbortRef.current = abort;
      openTurnRef.current = { text: commandText, inHistory: false };
      stopInterruptWatchRef.current?.();
      stopInterruptWatchRef.current =
        fromVoice || stateRef.current.inConversation
          ? ceceSpeech.watchForInterruption("thinking", () => handleInterruptRef.current())
          : null;

      try {
        const res = await fetch("/api/cece/chat", {
          method: "POST",
          signal: abort.signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            message: commandText,
            inConversation: fromVoice || stateRef.current.inConversation,
            includeAudio: !stateRef.current.muted,
            history: stateRef.current.history.slice(-CONVERSATION_MEMORY_MESSAGES),
            context: {
              tenantId: activeWorkspace.tenant.slug,
              firstName,
              assistantName,
              workspaceName: activeWorkspace.tenant.name,
              surface: stateRef.current.surface,
              viewMode: stateRef.current.viewMode,
              orbState: stateRef.current.agentState ?? "idle",
              activeLeadId: stateRef.current.leads.length > 0 ? stateRef.current.activeLeadId : "",
              leads: stateRef.current.leads.map((l) => ({
                id: l.id,
                buyerName: l.buyerName,
                property: l.property,
                shortTag: l.shortTag,
                status: l.status,
              })),
              preferences: {
                proactiveCallsEnabled:
                  activeWorkspace.preferences.proactiveCallsEnabled,
                quietHoursEnabled:
                  activeWorkspace.preferences.quietHoursEnabled,
                quietHoursStart: activeWorkspace.preferences.quietHoursStart,
                quietHoursEnd: activeWorkspace.preferences.quietHoursEnd,
                callMinUrgency: activeWorkspace.preferences.callMinUrgency,
              },
            },
          }),
        });

        // The trial is used up: reloading shows the paywall in place of the app.
        if (res.status === 402) {
          window.location.reload();
          return;
        }
        const turn = (await res.json()) as CeceChatTurnResponse;
        if (seq !== turnSeqRef.current) return;
        if (openTurnRef.current) openTurnRef.current.inHistory = true;
        if (turn.repliesLeft !== undefined) setRepliesLeft(turn.repliesLeft);
        if (Array.isArray(turn.memories)) {
          setMemories(turn.memories);
        }
        setHistory((prev) => [
          ...prev.slice(-(CONVERSATION_MEMORY_MESSAGES - 2)),
          { role: "user", content: commandText },
          { role: "assistant", content: turn.spokenReply },
        ]);

        const isRingOnly = turn.actions.some(
          (a) => a.type === "call_action" && a.operation === "ring",
        );

        if (isRingOnly) {
          executeActions(turn.actions);
          return;
        }

        // Sync script reveal + app/theme actions to the exact millisecond audio begins!
        speakLine(turn.spokenReply, {
          nextIdleCaption: turn.spokenReply,
          endConversation: turn.endConversation,
          forceListenAfter: keepListening && !turn.endConversation,
          preSynthesizedBase64: turn.audioBase64,
          voiceProvider: turn.voiceProvider,
          onAudioBegin: () => {
            if (turn.actions.length > 0) {
              executeActions(turn.actions);
            }
          },
        });
      } catch {
        if (seq !== turnSeqRef.current) return;
        speakLine("I hit a snag. Try that again.", {
          nextIdleCaption: `Say "Hey Cece"`,
        });
      }
    },
    [
      activeWorkspace.preferences,
      activeWorkspace.tenant.name,
      activeWorkspace.tenant.slug,
      assistantName,
      executeActions,
      firstName,
      speakLine,
    ],
  );

  sendToCeceBrainRef.current = sendToCeceBrain;

  const startCommandListening = useCallback(() => {
    // Once she is listening, the interruption detector has done its job; left on, it would restart her.
    stopInterruptWatchRef.current?.();
    stopInterruptWatchRef.current = null;
    ceceSpeech.stop();
    setAgentState("listening");
    setStatusCue("Listening…");
    setCaption("");

    const cfg = stateRef.current.ceceConfig;
    const preferServer = Boolean(
      cfg?.hasOpenAiKey || cfg?.voicebox.reachable,
    );

    const session = ceceSpeech.listen({
      silenceTimeoutMs: 7500,
      preferServerTranscribe: preferServer,
      onInterim: (partial) =>
        setCaption(redactSensitive(normalizeCeceTranscript(partial)).redacted),
      onFinal: (finalText) => {
        void sendToCeceBrainRef.current(finalText, true);
      },
      onSilenceTimeout: () => {
        // She was interrupted but nothing followed: answer what was asked before.
        if (carriedTextRef.current) {
          const carried = carriedTextRef.current;
          carriedTextRef.current = "";
          void sendToCeceBrainRef.current(carried, false, true);
          return;
        }
        // Stay 100% silent when nothing is heard
        setInConversation(false);
        setAgentState(null);
        setStatusCue(`Say "Hey Cece"`);
        setCaption("");
      },
      onError: (reason) => {
        setInConversation(false);
        setAgentState(null);
        setStatusCue(`Say "Hey Cece"`);
        if (reason === "needs_stt_provider") {
          setCaption("Connect OpenAI (or open in Chrome) for live mic");
          showBanner(
            { kind: "connect", label: "Connect OpenAI for live mic" },
            12000,
          );
        } else if (reason === "listening_limit") {
          setCaption("Today's voice listening is used up. Type to Cece instead.");
        } else if (reason === "mic_denied") {
          setCaption("Allow microphone access");
        } else {
          setCaption("");
        }
      },
      onEnd: () => {
        listenStopRef.current = null;
      },
    });
    listenStopRef.current = session.stop;
  }, [showBanner]);

  startCommandListeningRef.current = startCommandListening;

  // Mount-only lifecycle effect so theme/workspace/palette changes NEVER stop Cece!
  useEffect(() => {
    ceceSpeech.configureWakeWord({
      onWakeInterim: () => {
        setAgentState("listening");
        setStatusCue(`Heard "Hey Cece"…`);
      },
      onWakeTriggered: (commandAfterWake) => {
        setInConversation(true);
        if (commandAfterWake) {
          void sendToCeceBrainRef.current(`Hey Cece ${commandAfterWake}`, true);
        } else {
          void sendToCeceBrainRef.current("Hey Cece", true);
        }
      },
      onStatusChange: (st) => setWakeStatus(st),
      onPlacementChange: (local) => setWakeOnDevice(local),
    });

    ceceSpeech.setWakeWordEnabled(true);

    // When the browser can hear English on the device, the watcher moves there once this resolves.
    let cancelled = false;
    void checkOnDeviceSpeech().then((status) => {
      if (cancelled) return;
      setOnDeviceSpeech(status);
      ceceSpeech.setOnDeviceWakeStatus(status);
    });

    return () => {
      cancelled = true;
      ceceSpeech.setWakeWordEnabled(false);
      ceceSpeech.configureWakeWord(null);
      stopInterruptWatchRef.current?.();
      ceceSpeech.stop();
      listenStopRef.current?.();
    };
  }, []);

  // The user started speaking while she was thinking or talking: stop, drop the unfinished
  // reply, and listen. Their earlier words are carried over so the whole thought is answered once.
  const handleInterrupt = useCallback(() => {
    turnSeqRef.current += 1;
    chatAbortRef.current?.abort();
    chatAbortRef.current = null;
    stopInterruptWatchRef.current = null;
    const open = openTurnRef.current;
    openTurnRef.current = null;
    if (open) {
      carriedTextRef.current = open.text;
      if (open.inHistory) setHistory((prev) => prev.slice(0, -2));
    }
    ceceSpeech.stop();
    setInConversation(true);
    startCommandListeningRef.current();
  }, []);
  handleInterruptRef.current = handleInterrupt;

  const handleEndConversation = useCallback(() => {
    stopInterruptWatchRef.current?.();
    stopInterruptWatchRef.current = null;
    carriedTextRef.current = "";
    setInConversation(false);
    listenStopRef.current?.();
    ceceSpeech.stop();
    setAgentState(null);
    setStatusCue(`Say "Hey Cece"`);
    setCaption(`Say "Hey Cece"`);
  }, []);

  const handleOrbOrMicTap = useCallback(() => {
    ceceSpeech.unlockAudio();

    if (agentState === "ringing" && activeLead) {
      setInConversation(true);
      executeActions([
        { type: "call_action", operation: "answer", buyerId: activeLead.id },
      ]);
      speakLine(activeLead.spokenBrief, {
        nextIdleCaption: `${activeLead.primaryActionLabel}?`,
        forceListenAfter: true,
      });
      return;
    }

    if (agentState === "listening") {
      listenStopRef.current?.();
      return;
    }

    setInConversation(true);
    ceceSpeech.playWakeChime(muted);
    startCommandListening();
  }, [activeLead, agentState, executeActions, muted, speakLine, startCommandListening]);

  const handleDeclineCall = useCallback(() => {
    ceceSpeech.stop();
    if (activeLead) {
      executeActions([
        { type: "call_action", operation: "decline", buyerId: activeLead.id },
      ]);
    } else {
      setAgentState(null);
    }
    setStatusCue(`Say "Hey Cece"`);
    setCaption("Saved for when you're ready");
  }, [activeLead, executeActions]);

  const handleRingIncomingCall = useCallback(() => {
    ceceSpeech.unlockAudio();
    const nextWaiting = leads.find((l) => l.status !== "approved") ?? leads[0];
    if (!nextWaiting) {
      setCaption("No inquiries yet. A call rings when one comes in.");
      return;
    }
    executeActions([
      { type: "call_action", operation: "ring", buyerId: nextWaiting.id },
    ]);
  }, [executeActions, leads]);

  const handleWhisperSubmit = useCallback(
    (e: FormEvent) => {
      e.preventDefault();
      const text = whisperInput.trim();
      if (!text) return;
      ceceSpeech.unlockAudio();
      setWhisperInput("");
      void sendToCeceBrain(text, false);
    },
    [sendToCeceBrain, whisperInput],
  );

  const handleQuietHoursTest = useCallback(() => {
    ceceSpeech.stop();
    const decision = evaluateProactiveCallDecision(
      {
        category: "high_intent_inquiry",
        urgency: "urgent",
        occurredAt: "2026-12-08T15:40:00.000Z", // 23:40 Asia/Manila
      },
      activeWorkspace.preferences,
    );
    setActiveDrawer("none");
    if (!decision.shouldCall) {
      setAgentState(null);
      cueMood("sleepy", 3200);
      setStatusCue("Quiet hours");
      setCaption(
        `Held quietly until ${activeWorkspace.preferences.quietHoursEnd.slice(0, 5)}`,
      );
    } else {
      handleRingIncomingCall();
    }
  }, [activeWorkspace.preferences, handleRingIncomingCall]);

  const handleSaveOpenAiKey = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      if (!openAiInput.trim()) return;
      setSavingConfig(true);
      const ok = await saveServerPatch({ openAiApiKey: openAiInput.trim() });
      setSavingConfig(false);
      if (ok) {
        setOpenAiInput("");
        setActiveDrawer("none");
        showBanner({ kind: "action", label: "OpenAI connected" });
        speakLine("Connected. I'm ready whenever you are.", {
          nextIdleCaption: `Say "Hey Cece"`,
        });
      }
    },
    [openAiInput, saveServerPatch, showBanner, speakLine],
  );

  const handleAddManualMemory = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      const fact = newMemoryFact.trim();
      if (!fact) return;
      setSavingMemory(true);
      try {
        const res = await fetch("/api/cece/memory", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            tenantId: activeWorkspace.tenant.slug,
            clientName: newMemoryClient.trim() || "General",
            fact,
            category: "note",
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as { facts?: CeceMemoryItem[] };
          if (Array.isArray(data.facts)) setMemories(data.facts);
          setNewMemoryClient("");
          setNewMemoryFact("");
          showBanner({
            kind: "action",
            label: `Saved memory · ${newMemoryClient.trim() || "Client"}`,
          });
        }
      } finally {
        setSavingMemory(false);
      }
    },
    [activeWorkspace.tenant.slug, newMemoryClient, newMemoryFact, showBanner],
  );

  const handleDeleteMemory = useCallback(
    async (id: string) => {
      const res = await fetch(
        `/api/cece/memory?tenantId=${encodeURIComponent(activeWorkspace.tenant.slug)}&id=${encodeURIComponent(id)}`,
        { method: "DELETE" },
      );
      if (res.ok) {
        const data = (await res.json()) as { facts?: CeceMemoryItem[] };
        if (Array.isArray(data.facts)) setMemories(data.facts);
      }
    },
    [activeWorkspace.tenant.slug],
  );

  const themeVars = toBrandingCssVariables({
    primaryColor: activeWorkspace.branding.primaryColor,
    accentColor: activeWorkspace.branding.accentColor,
  }) as CSSProperties;

  // Stable, so her draw loop is not handed a new function on every render.
  const getVoiceLevel = useCallback(() => ceceSpeech.getOutputVolume(), []);

  const activeProviderBadge = useMemo(() => {
    if (!ceceConfig) return "Neural voice";
    if (!ceceConfig.hasOpenAiKey) return "Connect OpenAI";
    const modelLabel = formatModelShort(ceceConfig.model);
    const voiceLabel =
      ceceConfig.activeVoiceProvider === "voicebox"
        ? "Voicebox"
        : ceceConfig.activeVoiceProvider === "elevenlabs"
          ? `ElevenLabs ${ceceConfig.elevenlabs?.voices.find((v) => v.id === ceceConfig.voice)?.name ?? ""}`.trim()
          : ceceConfig.voice.charAt(0).toUpperCase() + ceceConfig.voice.slice(1);
    return `${modelLabel} · ${voiceLabel}`;
  }, [ceceConfig]);

  const ephemeralLead =
    ephemeral?.kind === "lead"
      ? leads.find((l) => l.id === ephemeral.leadId) ?? activeLead ?? null
      : null;

  const renderCoreAssistant = (compactMobile: boolean) => (
    <div className="cece-core" data-mobile={compactMobile}>
      <div className="cece-cue-row" aria-live="polite">
        <ShimmeringText
          text={statusCue}
          duration={agentState === "thinking" || agentState === "listening" ? 1.5 : 2.6}
          color="var(--ink-tertiary)"
          shimmerColor="var(--ink)"
          className="cece-shimmer-cue"
        />
      </div>

      <div className="cece-orb-stage">
        <CeceLook
          look={lookId}
          state={agentState ?? "idle"}
          primaryColor={activeWorkspace.branding.primaryColor}
          accentColor={activeWorkspace.branding.accentColor}
          light={surface === "daylight"}
          getLevel={getVoiceLevel}
          cue={lookCue}
          greet
          size={compactMobile ? 252 : 340}
          ariaLabel={
            agentState === "ringing"
              ? `Answer call from ${assistantName}`
              : agentState === "listening"
                ? "Stop listening"
                : `Talk to ${assistantName}`
          }
          onClick={handleOrbOrMicTap}
        />
      </div>

      <div className="cece-caption-slot" aria-live="polite">
        <AnimatePresence mode="wait">
          <motion.p
            key={caption}
            className="cece-caption"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          >
            {caption}
          </motion.p>
        </AnimatePresence>
      </div>

      <div className="cece-waveform-slot">
        <LiveWaveform
          active={agentState === "talking" || agentState === "listening"}
          processing={agentState === "thinking" || agentState === "ringing"}
          getFrequencyData={() =>
            ceceSpeech.getOutputFrequencyData() ?? ceceSpeech.getInputFrequencyData()
          }
          barWidth={3}
          barGap={3}
          barRadius={2}
          barColor={activeWorkspace.branding.accentColor}
          height={32}
          fadeEdges={true}
          fadeWidth={32}
        />
      </div>

      {/* Ephemeral Call Controls OR Contextual Action / Lead Pill */}
      <div className="cece-ephemeral-slot">
        <AnimatePresence mode="wait">
          {agentState === "ringing" && activeLead ? (
            <motion.div
              key="ringing-dock"
              className="cece-call-dock"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 6 }}
              transition={{ type: "spring", stiffness: 360, damping: 28 }}
            >
              <div className="cece-caller-chip">
                <strong>{activeLead.property}</strong>
                <span className="dot-sep" aria-hidden="true" />
                <span>{activeLead.buyerName}</span>
              </div>
              <div className="call-button-pair">
                <button
                  type="button"
                  className="round-action round-decline"
                  onClick={handleDeclineCall}
                  aria-label="Decline call"
                >
                  <PhoneDeclineIcon size={21} />
                </button>
                <button
                  type="button"
                  className="round-action round-answer"
                  onClick={handleOrbOrMicTap}
                  aria-label="Answer call"
                >
                  <PhoneAnswerIcon size={21} />
                </button>
              </div>
            </motion.div>
          ) : ephemeralLead && compactMobile ? (
            <motion.div
              key={`lead-${ephemeralLead.id}`}
              className="ephemeral-lead-pill"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 6 }}
              transition={{ type: "spring", stiffness: 380, damping: 30 }}
            >
              <div className="ephemeral-lead-info">
                <strong>{ephemeralLead.buyerName}</strong>
                <span>
                  {ephemeralLead.property} · {ephemeralLead.shortTag}
                </span>
              </div>
              <div className="ephemeral-lead-actions">
                {ephemeralLead.status === "approved" ? (
                  <span className="sent-pill">
                    <CheckIcon size={14} />
                    <span>Sent</span>
                  </span>
                ) : (
                  <>
                    <button
                      type="button"
                      className="whisper-chip whisper-chip-primary"
                      onClick={() =>
                        void sendToCeceBrain(`Approve ${ephemeralLead.buyerName}`, false, true)
                      }
                    >
                      {ephemeralLead.primaryActionLabel}
                    </button>
                    <button
                      type="button"
                      className="whisper-chip"
                      onClick={() =>
                        void sendToCeceBrain(`Hold ${ephemeralLead.buyerName}`, false, true)
                      }
                    >
                      Hold
                    </button>
                  </>
                )}
              </div>
            </motion.div>
          ) : ephemeral?.kind === "connect" ? (
            <motion.div
              key={`connect-${ephemeral.id}`}
              className="ephemeral-action-pill"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 4 }}
            >
              <button
                type="button"
                className="whisper-chip whisper-chip-primary"
                onClick={() => setActiveDrawer("openai")}
              >
                {ephemeral.label}
              </button>
            </motion.div>
          ) : ephemeral && ephemeral.kind !== "lead" ? (
            <motion.div
              key={`action-${ephemeral.id}`}
              className="ephemeral-action-pill"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 4 }}
              transition={{ duration: 0.18 }}
            >
              {ephemeral.url ? (
                <a
                  href={ephemeral.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ephemeral-link"
                >
                  {ephemeral.label} ↗
                </a>
              ) : (
                <span>{ephemeral.label}</span>
              )}
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>
    </div>
  );

  return (
    <div className="voice-stage" style={themeVars}>
      {/* Whisper-Minimal Floating Top Bar */}
      <header className="voice-topbar">
        <div className="topbar-left">
          <button
            type="button"
            className="tenant-pill"
            onClick={(e) => cycleWorkspace(e.clientX, e.clientY)}
            title="Switch workspace"
          >
            <span
              className="tenant-dot"
              style={{ background: activeWorkspace.branding.primaryColor }}
            />
            <span>{activeWorkspace.tenant.name}</span>
          </button>

          <Link href="/" className="home-back-pill home-logo-pill">
            <img src="/brand/cecortex-logo.svg" alt="" width={18} height={18} />
            Home & Pricing
          </Link>

          {viewer ? (
            <>
              {plan?.trial && repliesLeft !== null ? (
                <span
                  className="home-back-pill trial-pill"
                  data-low={repliesLeft <= 5 ? "true" : undefined}
                  title="Replies written by the AI model on the free trial. Settings, notes and the rundown do not use them."
                >
                  Free trial · {repliesLeft} of {plan.repliesLimit ?? "?"} replies left
                </span>
              ) : null}
              {viewer.isAdmin ? (
                <Link href="/admin" className="home-back-pill admin-switch-pill" title="Switch to the admin dashboard">
                  Admin
                </Link>
              ) : null}
              <form action="/auth/signout" method="post">
                <button type="submit" className="home-back-pill" title={`Signed in as ${viewer.email}`}>
                  Sign out
                </button>
              </form>
            </>
          ) : null}
        </div>

        <div className="topbar-actions">
          <button
            type="button"
            className="memory-pill"
            onClick={() => setActiveDrawer("memory")}
            title="Inspect or edit Cece's persistent client memory"
          >
            <LedgerIcon size={14} />
            <span>Memory ({memories.length})</span>
          </button>
          <button
            type="button"
            className="wake-pill"
            data-status={wakeStatus}
            onClick={() => {
              ceceSpeech.unlockAudio();
              if (wakeStatus === "blocked" || wakeStatus === "needs-gesture") {
                ceceSpeech.retryWakeWord();
              } else if (wakeStatus === "off") {
                ceceSpeech.setWakeWordEnabled(true);
              } else {
                ceceSpeech.setWakeWordEnabled(false);
              }
            }}
            title={
              wakeOnDevice
                ? 'Listening for "Hey Cece" on this device. Nothing is uploaded until she wakes.'
                : 'Hands-free "Hey Cece" wake phrase'
            }
          >
            <span ref={wakeDotRef} className="wake-dot" aria-hidden="true" />
            <span>
              {wakeStatus === "needs-gesture"
                ? 'Tap to arm "Hey Cece"'
                : wakeStatus === "blocked"
                  ? 'Enable "Hey Cece"'
                  : wakeStatus === "off"
                    ? '"Hey Cece" off'
                    : wakeOnDevice
                      ? '"Hey Cece" on device'
                      : '"Hey Cece"'}
            </span>
          </button>

          <button
            type="button"
            className="engine-pill"
            data-connected={Boolean(ceceConfig?.hasOpenAiKey)}
            onClick={() => setActiveDrawer("openai")}
            title="Select AI model, neural voice, or Voicebox"
          >
            <OpenAiSparkIcon size={14} />
            <span>{activeProviderBadge}</span>
          </button>

          <button
            type="button"
            className="circle-icon-btn view-toggle-btn"
            aria-label={
              viewMode === "focus"
                ? "Preview mobile frame"
                : "Return to full focus view"
            }
            title={viewMode === "focus" ? "Mobile preview" : "Focus view"}
            onClick={() =>
              setViewMode((v) => (v === "focus" ? "mobile" : "focus"))
            }
          >
            {viewMode === "focus" ? (
              <MobilePhoneIcon size={16} />
            ) : (
              <DesktopWindowIcon size={16} />
            )}
          </button>

          <button
            type="button"
            className="circle-icon-btn"
            aria-label={muted ? "Unmute voice" : "Mute voice"}
            onClick={() => {
              if (!muted) ceceSpeech.stop();
              setMuted((m) => !m);
            }}
          >
            {muted ? <VolumeMuteIcon size={17} /> : <VolumeOnIcon size={17} />}
          </button>

          <button
            type="button"
            className="circle-icon-btn"
            aria-label="Toggle daylight and evening surface"
            onClick={(e) =>
              applyTheme(
                surface === "daylight" ? "evening" : "daylight",
                e.clientX,
                e.clientY,
              )
            }
          >
            {surface === "daylight" ? (
              <QuietMoonIcon size={17} />
            ) : (
              <SunDaylightIcon size={17} />
            )}
          </button>

          <button
            type="button"
            className="circle-icon-btn"
            aria-label="Open voice and engine preferences"
            onClick={() => setActiveDrawer("settings")}
          >
            <SlidersIcon size={17} />
          </button>
        </div>
      </header>

      {/* Main Center-Stage Cece Experience */}
      <main className="cece-main">
        {viewMode === "mobile" ? (
          <section className="mobile-chassis" aria-label="Cece Mobile">
            <div className="mobile-status-bar">
              <span className="mobile-clock">9:41</span>
              <span className="mobile-speaker-pill" aria-hidden="true" />
              <span className="mobile-sys-icons" aria-hidden="true">
                <svg width="16" height="11" viewBox="0 0 16 11" fill="none">
                  <rect x="0.5" y="7" width="2.4" height="3.5" rx="0.8" fill="currentColor" />
                  <rect x="4.3" y="4.8" width="2.4" height="5.7" rx="0.8" fill="currentColor" />
                  <rect x="8.1" y="2.6" width="2.4" height="7.9" rx="0.8" fill="currentColor" />
                  <rect x="11.9" y="0.6" width="2.4" height="9.9" rx="0.8" fill="currentColor" opacity="0.35" />
                </svg>
                <svg width="22" height="11" viewBox="0 0 22 11" fill="none">
                  <rect x="0.75" y="0.75" width="17.5" height="9.5" rx="2.6" stroke="currentColor" strokeWidth="1.2" opacity="0.65" />
                  <rect x="2.5" y="2.5" width="12.5" height="6" rx="1.4" fill="currentColor" />
                  <path d="M20 3.7v3.6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" opacity="0.5" />
                </svg>
              </span>
            </div>

            {renderCoreAssistant(true)}

            <div className="mobile-home-bar" aria-hidden="true" />
          </section>
        ) : (
          <div className="focus-stage">
            <AnimatePresence>
              {ephemeralLead && (
                <motion.aside
                  key={`inquiry-${ephemeralLead.id}`}
                  className="show-panel show-panel-left"
                  aria-label="Inquiry"
                  initial={{ opacity: 0, x: -24 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -16 }}
                  transition={{ type: "spring", stiffness: 300, damping: 30 }}
                >
                  <span className="show-panel-label">Inquiry</span>
                  <h2 className="show-panel-title">{ephemeralLead.buyerName}</h2>
                  <dl className="show-panel-facts">
                    <div>
                      <dt>About</dt>
                      <dd>{ephemeralLead.property}</dd>
                    </div>
                    <div>
                      <dt>Details</dt>
                      <dd>{ephemeralLead.shortTag}</dd>
                    </div>
                    <div>
                      <dt>Status</dt>
                      <dd>
                        {ephemeralLead.status === "approved"
                          ? "Reply sent"
                          : ephemeralLead.status === "held"
                            ? "On hold"
                            : "Waiting on you"}
                      </dd>
                    </div>
                  </dl>
                </motion.aside>
              )}
            </AnimatePresence>

            {renderCoreAssistant(false)}

            <AnimatePresence>
              {ephemeralLead && (
                <motion.aside
                  key={`draft-${ephemeralLead.id}`}
                  className="show-panel show-panel-right"
                  aria-label="Draft reply"
                  initial={{ opacity: 0, x: 24 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 16 }}
                  transition={{ type: "spring", stiffness: 300, damping: 30 }}
                >
                  <span className="show-panel-label">
                    {ephemeralLead.status === "approved" ? "Sent" : "Draft reply"}
                  </span>
                  <dl className="show-panel-facts">
                    <div>
                      <dt>To</dt>
                      <dd>{ephemeralLead.buyerName}</dd>
                    </div>
                    <div>
                      <dt>Subject</dt>
                      <dd>{ephemeralLead.draftSubject}</dd>
                    </div>
                  </dl>
                  <p className="show-panel-body">{ephemeralLead.draftReply}</p>
                  <div className="ephemeral-lead-actions">
                    {ephemeralLead.status === "approved" ? (
                      <span className="sent-pill">
                        <CheckIcon size={14} />
                        <span>Sent</span>
                      </span>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="whisper-chip whisper-chip-primary"
                          onClick={() =>
                            void sendToCeceBrain(`Approve ${ephemeralLead.buyerName}`, false, true)
                          }
                        >
                          {ephemeralLead.primaryActionLabel}
                        </button>
                        <button
                          type="button"
                          className="whisper-chip"
                          onClick={() =>
                            void sendToCeceBrain(`Hold ${ephemeralLead.buyerName}`, false, true)
                          }
                        >
                          Hold
                        </button>
                      </>
                    )}
                  </div>
                </motion.aside>
              )}
            </AnimatePresence>
          </div>
        )}
      </main>

      {/* Minimal Floating Conversation Bar */}
      <footer className="conversation-dock-wrap">
        <form className="conversation-bar" onSubmit={handleWhisperSubmit}>
          <button
            type="button"
            className="conv-mic-btn"
            data-listening={agentState === "listening"}
            onClick={handleOrbOrMicTap}
            aria-label={
              agentState === "listening" ? "Stop listening" : `Talk to ${assistantName}`
            }
          >
            <MicIcon size={18} />
          </button>

          <input
            type="text"
            className="conv-input"
            value={whisperInput}
            onChange={(e) => setWhisperInput(e.target.value)}
            placeholder='Say "Hey Cece" or type a message…'
            aria-label="Talk or send message to Cece"
          />

          {whisperInput.trim().length > 0 ? (
            <button
              type="submit"
              className="conv-send-btn"
              aria-label="Send message to Cece"
            >
              Send
            </button>
          ) : inConversation ? (
            <button
              type="button"
              className="conv-end-btn"
              onClick={handleEndConversation}
              aria-label="End voice conversation"
            >
              End
            </button>
          ) : (
            <button
              type="button"
              className="conv-ring-btn"
              onClick={handleRingIncomingCall}
              aria-label="Test proactive incoming call"
              title="Test incoming call"
            >
              <PhoneRingIcon size={16} />
            </button>
          )}
        </form>
      </footer>

      {/* Slide-Over Drawers (Brain & Voice OR Call Preferences) */}
      <AnimatePresence>
        {activeDrawer !== "none" && (
          <motion.div
            className="drawer-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={() => setActiveDrawer("none")}
          >
            <motion.aside
              className="drawer-sheet"
              role="dialog"
              aria-label={
                activeDrawer === "openai"
                  ? "Brain and Voice settings"
                  : activeDrawer === "memory"
                    ? "Client memory"
                    : "Voice preferences"
              }
              initial={{ x: "100%" }}
              animate={{ x: 0 }}
              exit={{ x: "100%" }}
              transition={{ type: "spring", stiffness: 360, damping: 34 }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="drawer-header">
                <strong>
                  {activeDrawer === "openai"
                    ? "Brain & Voice"
                    : activeDrawer === "memory"
                      ? "Client Memory"
                      : assistantName}
                </strong>
                <button
                  type="button"
                  className="circle-icon-btn"
                  aria-label="Close drawer"
                  onClick={() => setActiveDrawer("none")}
                >
                  <CloseIcon size={16} />
                </button>
              </div>

              <div className="drawer-body">
                {activeDrawer === "openai" ? (
                  <>
                    <div className="drawer-group">
                      <span className="drawer-label">AI Model</span>
                      <div className="provider-stack">
                        {AI_MODEL_OPTIONS.map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            className="provider-option"
                            data-active={
                              (ceceConfig?.model ?? "gpt-5.4-mini") === m.id
                            }
                            onClick={() => void saveServerPatch({ model: m.id })}
                          >
                            <span>{m.label}</span>
                            {(ceceConfig?.model ?? "gpt-5.4-mini") === m.id && (
                              <CheckIcon size={14} />
                            )}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="drawer-group">
                      <span className="drawer-label">Neural Voice Engine</span>
                      <div className="provider-stack">
                        <button
                          type="button"
                          className="provider-option"
                          data-active={
                            (ceceConfig?.ttsProvider ?? "openai") === "openai" ||
                            ceceConfig?.ttsProvider === "auto"
                          }
                          onClick={() =>
                            void saveServerPatch({ ttsProvider: "openai", voice: "marin" })
                          }
                        >
                          <span>OpenAI Neural (gpt-4o-mini-tts)</span>
                          {((ceceConfig?.ttsProvider ?? "openai") === "openai" ||
                            ceceConfig?.ttsProvider === "auto") && <CheckIcon size={14} />}
                        </button>

                        <button
                          type="button"
                          className="provider-option"
                          disabled={!ceceConfig?.elevenlabs?.configured}
                          data-active={ceceConfig?.ttsProvider === "elevenlabs"}
                          onClick={() =>
                            void saveServerPatch({
                              ttsProvider: "elevenlabs",
                              voice: ceceConfig?.elevenlabs?.voices[0]?.id ?? "EXAVITQu4vr4xnSDxMaL",
                            })
                          }
                        >
                          <span>
                            {ceceConfig?.elevenlabs?.configured
                              ? "ElevenLabs Flash"
                              : "ElevenLabs (set ELEVENLABS_API_KEY)"}
                          </span>
                          {ceceConfig?.ttsProvider === "elevenlabs" && <CheckIcon size={14} />}
                        </button>

                        <button
                          type="button"
                          className="provider-option"
                          disabled={!ceceConfig?.voicebox.reachable}
                          data-active={
                            ceceConfig?.ttsProvider === "voicebox" &&
                            ceceConfig.voicebox.reachable
                          }
                          onClick={() =>
                            void saveServerPatch({ ttsProvider: "voicebox" })
                          }
                        >
                          <span>
                            {ceceConfig?.voicebox.reachable
                              ? `Voicebox Local (${ceceConfig.voicebox.profiles.length} voices)`
                              : "Voicebox Local (launch app on 127.0.0.1:17493)"}
                          </span>
                          {ceceConfig?.ttsProvider === "voicebox" &&
                            ceceConfig.voicebox.reachable && (
                              <CheckIcon size={14} />
                            )}
                        </button>
                      </div>
                    </div>

                    {ceceConfig?.ttsProvider === "elevenlabs" && (ceceConfig.elevenlabs?.voices.length ?? 0) > 0 ? (
                      <div className="drawer-group">
                        <span className="drawer-label">ElevenLabs Voice</span>
                        <div className="chip-grid">
                          {ceceConfig.elevenlabs!.voices.map((v) => (
                            <button
                              key={v.id}
                              type="button"
                              className="whisper-chip"
                              title={v.description}
                              data-active={ceceConfig.voice === v.id}
                              onClick={() => void saveServerPatch({ ttsProvider: "elevenlabs", voice: v.id })}
                            >
                              {v.name}
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : ceceConfig?.ttsProvider === "voicebox" &&
                    ceceConfig.voicebox.reachable &&
                    ceceConfig.voicebox.profiles.length > 0 ? (
                      <div className="drawer-group">
                        <span className="drawer-label">Voicebox Voice</span>
                        <div className="chip-grid">
                          {/* Saved profiles first, then the first dozen built-in voices; the full list is long. */}
                          {[
                            ...ceceConfig.voicebox.profiles.filter((p) => p.kind === "profile"),
                            ...ceceConfig.voicebox.profiles.filter((p) => p.kind !== "profile").slice(0, 12),
                          ].map((prof) => (
                            <button
                              key={prof.id}
                              type="button"
                              className="whisper-chip"
                              title={prof.engine ? `${prof.engine} · ${prof.id}` : prof.id}
                              data-active={ceceConfig.voice === prof.id || ceceConfig.voice === prof.name}
                              onClick={() =>
                                void saveServerPatch({
                                  ttsProvider: "voicebox",
                                  voice: prof.id,
                                })
                              }
                            >
                              {prof.name}
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <div className="drawer-group">
                        <span className="drawer-label">Voice Persona</span>
                        <div className="chip-grid">
                          {VOICE_PRESETS.map((vp) => (
                            <button
                              key={vp.id}
                              type="button"
                              className="whisper-chip"
                              data-active={
                                (ceceConfig?.voice ?? "marin") === vp.id
                              }
                              onClick={() =>
                                void saveServerPatch({
                                  ttsProvider: "openai",
                                  voice: vp.id,
                                })
                              }
                            >
                              {vp.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    <form className="drawer-group" onSubmit={handleSaveOpenAiKey}>
                      <span className="drawer-label">
                        OpenAI API Key{" "}
                        {ceceConfig?.maskedKey ? `(${ceceConfig.maskedKey})` : ""}
                      </span>
                      <input
                        type="password"
                        className="drawer-input"
                        value={openAiInput}
                        onChange={(e) => setOpenAiInput(e.target.value)}
                        placeholder={
                          ceceConfig?.hasOpenAiKey
                            ? "Replace OpenAI key (sk-...)"
                            : "sk-..."
                        }
                        autoComplete="off"
                      />
                      {configError && (
                        <span className="drawer-error">{configError}</span>
                      )}
                      <button
                        type="submit"
                        className="drawer-primary-btn"
                        disabled={savingConfig || !openAiInput.trim()}
                      >
                        {savingConfig ? "Verifying…" : "Save API Key"}
                      </button>
                    </form>

                    <div className="drawer-row-actions">
                      <button
                        type="button"
                        className="drawer-test-btn"
                        onClick={() => void refreshConfig()}
                      >
                        Recheck Voicebox
                      </button>
                      <button
                        type="button"
                        className="drawer-test-btn"
                        onClick={() => {
                          setActiveDrawer("none");
                          speakLine(
                            `Hi ${firstName}, I'm Cece. Just say Hey Cece whenever you need me.`,
                            { nextIdleCaption: `Say "Hey Cece"` },
                          );
                        }}
                      >
                        Test voice
                      </button>
                    </div>
                  </>
                ) : activeDrawer === "memory" ? (
                  <>
                    <p className="memory-drawer-note">
                      Private to {activeWorkspace.tenant.name}. Cece remembers
                      these client details automatically across conversations.
                    </p>

                    <form
                      className="drawer-group"
                      onSubmit={(e) => void handleAddManualMemory(e)}
                    >
                      <span className="drawer-label">Add client detail</span>
                      <input
                        type="text"
                        className="drawer-input"
                        value={newMemoryClient}
                        onChange={(e) => setNewMemoryClient(e.target.value)}
                        placeholder="Client name (e.g. Sofia Tan)"
                      />
                      <input
                        type="text"
                        className="drawer-input"
                        value={newMemoryFact}
                        onChange={(e) => setNewMemoryFact(e.target.value)}
                        placeholder="Budget, preferred area, parking, viewing time…"
                      />
                      <button
                        type="submit"
                        className="drawer-primary-btn"
                        disabled={savingMemory || !newMemoryFact.trim()}
                      >
                        {savingMemory ? "Saving…" : "Save memory"}
                      </button>
                    </form>

                    <div className="drawer-group">
                      <span className="drawer-label">
                        Remembered facts ({memories.length})
                      </span>
                      {memories.length === 0 ? (
                        <p className="memory-drawer-note">
                          No client notes saved yet. Tell Cece &ldquo;Remember
                          that…&rdquo; or add one above.
                        </p>
                      ) : (
                        <div className="memory-list">
                          {memories.map((item) => (
                            <div key={item.id} className="memory-row">
                              <div className="memory-row-head">
                                <strong>{item.clientName}</strong>
                                <span className="memory-cat-tag">
                                  {item.category}
                                </span>
                              </div>
                              <p className="memory-row-fact">{item.fact}</p>
                              <button
                                type="button"
                                className="memory-remove-btn"
                                onClick={() => void handleDeleteMemory(item.id)}
                              >
                                Remove
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="drawer-group">
                      <span className="drawer-label">Microphone</span>
                      <select
                        className="drawer-select"
                        aria-label="Select microphone input"
                        value={selectedMicId}
                        onChange={(e) => {
                          const nextId = e.target.value;
                          setSelectedMicId(nextId);
                          ceceSpeech.unlockAudio();
                          ceceSpeech.setPreferredMicDeviceId(nextId);
                        }}
                      >
                        <option value="">System default microphone</option>
                        {micDevices.map((d) => (
                          <option key={d.deviceId} value={d.deviceId}>
                            {d.label}
                          </option>
                        ))}
                      </select>
                      <div
                        className="mic-level-track"
                        aria-label="Live microphone input level"
                      >
                        <div ref={micMeterBarRef} className="mic-level-fill" />
                      </div>
                    </div>

                    <div className="drawer-group">
                      <span className="drawer-label">Wake phrase</span>
                      <p className="memory-drawer-note">
                        {wakeOnDevice
                          ? '"Hey Cece" and what you say after it are heard on this device. No audio is uploaded; only the text of a request is sent.'
                          : onDeviceSpeech === "downloadable"
                            ? 'This browser can hear "Hey Cece" on the device, with no uploads and no cost. It needs the English speech pack first.'
                            : onDeviceSpeech === "downloading"
                              ? "The English speech pack is downloading."
                              : '"Hey Cece" is checked by uploading short clips. Chrome or Edge 139 and later can do it on the device instead.'}
                      </p>
                      {onDeviceSpeech === "downloadable" && (
                        <button
                          type="button"
                          className="drawer-test-btn"
                          onClick={() => {
                            setOnDeviceSpeech("downloading");
                            void installOnDeviceSpeech().then((status) => {
                              setOnDeviceSpeech(status);
                              ceceSpeech.setOnDeviceWakeStatus(status);
                            });
                          }}
                        >
                          Download English speech pack (about 60 MB)
                        </button>
                      )}
                    </div>

                    <label className="drawer-toggle">
                      <span>Proactive calls</span>
                      <input
                        type="checkbox"
                        checked={activeWorkspace.preferences.proactiveCallsEnabled}
                        onChange={(e) =>
                          updateActiveWorkspace((ws) => ({
                            ...ws,
                            preferences: {
                              ...ws.preferences,
                              proactiveCallsEnabled: e.target.checked,
                            },
                          }))
                        }
                      />
                    </label>

                    <label className="drawer-toggle">
                      <span>
                        Quiet hours (
                        {activeWorkspace.preferences.quietHoursStart.slice(0, 5)}–
                        {activeWorkspace.preferences.quietHoursEnd.slice(0, 5)})
                      </span>
                      <input
                        type="checkbox"
                        checked={activeWorkspace.preferences.quietHoursEnabled}
                        onChange={(e) =>
                          updateActiveWorkspace((ws) => ({
                            ...ws,
                            preferences: {
                              ...ws.preferences,
                              quietHoursEnabled: e.target.checked,
                            },
                          }))
                        }
                      />
                    </label>

                    <button
                      type="button"
                      className="drawer-test-btn"
                      onClick={handleQuietHoursTest}
                    >
                      Test quiet hours
                    </button>

                    <div className="drawer-group">
                      <span className="drawer-label">Call threshold</span>
                      <div className="segmented">
                        {(["urgent", "important"] as CallMinUrgency[]).map((lvl) => (
                          <button
                            key={lvl}
                            type="button"
                            data-active={
                              activeWorkspace.preferences.callMinUrgency === lvl
                            }
                            onClick={() =>
                              updateActiveWorkspace((ws) => ({
                                ...ws,
                                preferences: {
                                  ...ws.preferences,
                                  callMinUrgency: lvl,
                                },
                              }))
                            }
                          >
                            {lvl === "urgent" ? "Urgent only" : "All leads"}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="drawer-group">
                      <span className="drawer-label">Look</span>
                      <div className="look-grid">
                        {LOOKS.map((option) => (
                          <button
                            key={option.id}
                            type="button"
                            className="look-option"
                            data-active={lookId === option.id}
                            aria-pressed={lookId === option.id}
                            title={option.one}
                            onClick={() => chooseLook(option.id)}
                          >
                            <span className="look-option-preview">
                              <CeceLook
                                look={option.id}
                                state="idle"
                                primaryColor={activeWorkspace.branding.primaryColor}
                                accentColor={activeWorkspace.branding.accentColor}
                                size={64}
                              />
                            </span>
                            <span>{option.name}</span>
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="drawer-group">
                      <span className="drawer-label">Tone</span>
                      <div className="swatch-row">
                        {BRAND_SWATCHES.map((sw) => (
                          <button
                            key={sw.name}
                            type="button"
                            className="swatch-dot-btn"
                            aria-label={sw.name}
                            title={sw.name}
                            data-active={
                              activeWorkspace.branding.primaryColor === sw.primary
                            }
                            style={{ background: sw.primary }}
                            onClick={() =>
                              updateActiveWorkspace((ws) => ({
                                ...ws,
                                branding: {
                                  ...ws.branding,
                                  primaryColor: sw.primary,
                                  accentColor: sw.accent,
                                },
                              }))
                            }
                          />
                        ))}
                      </div>
                    </div>

                    <AppUpdateSettings />
                  </>
                )}
              </div>
            </motion.aside>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

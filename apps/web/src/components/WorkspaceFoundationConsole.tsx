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
  isUnintelligibleSpeech,
  redactSensitive,
  safeBrowserTarget,
  toBrandingCssVariables,
  LOW_BALANCE_SAVER_CREDITS,
} from "@cecortex/domain";
import type {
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
import { EDGE_VOICES } from "../lib/voiceOptions";
import { ceceSpeech, type WakeWatchStatus } from "../lib/speechEngine";
import { runRadialViewTransition, type SurfaceMode } from "../lib/viewTransition";
import { normalizeCeceTranscript, parseWakeUtterance } from "../lib/wakeWord";
import {
  ACTIVITY_CARD_MS,
  ActionCardColumn,
  ActionCardContent,
  cardForAction,
  cardStays,
  isDeliverable,
  newCardId,
  type ActionCard,
  type GoogleCardActions,
} from "./ActionCards";
import { AppUpdateSettings } from "./AppUpdateSettings";
import { CallBar, CallsControl, useCeceCalls } from "./CeceCall";
import { onNativeBack } from "../lib/nativeShell";
import { ConnectionsPanel, type ConnectionsState } from "./ConnectionsPanel";
import { NotesPanel } from "./NotesPanel";
import { CeceLook, type AgentState, type CeceLookCue } from "./CeceLook";
import { LiveWaveform } from "./elevenlabs-ui/live-waveform";
import { ShimmeringText } from "./elevenlabs-ui/shimmering-text";
import {
  CheckIcon,
  CloseIcon,
  LedgerIcon,
  MicIcon,
  OpenAiSparkIcon,
  QuietMoonIcon,
  SlidersIcon,
  SunDaylightIcon,
  VolumeMuteIcon,
  VolumeOnIcon,
} from "./icons";

type TtsProviderPref = "elevenlabs" | "edge" | "voicebox" | "auto";

/** What GET /api/cece/config returns: the server's default voice and model, and which services it can reach. */
interface CeceConfigState {
  hasOpenAiKey: boolean;
  model: string;
  ttsProvider: TtsProviderPref;
  voice: string;
  elevenlabs?: {
    voices: Array<{ id: string; name: string; description: string }>;
  };
  voicebox: {
    reachable: boolean;
  };
}

/** The workspace's own voice and model, from /api/cece/workspace-settings. */
interface WorkspaceSettingsState {
  settings: {
    voiceEngine: "elevenlabs" | "edge" | null;
    voiceId: string | null;
    chatModel: string | null;
    businessProfile: string;
    assistantPurpose: string;
    listeningEngine: "standard" | "streaming";
    creditSaver: boolean;
  };
  userRole: string;
  canChangeModel: boolean;
  models: string[];
}

type WorkspaceSettingsPatch = {
  voice?: { engine: "elevenlabs" | "edge"; id: string } | null;
  chatModel?: string | null;
  businessProfile?: string;
  assistantPurpose?: string;
  userRole?: string;
  listeningEngine?: "standard" | "streaming";
  creditSaver?: boolean;
};

interface UsageView {
  balance: number | null;
  granted: number | null;
  unlimited: boolean;
  thisMonth: Array<{ kind: string; label: string; credits: number }>;
  recent: Array<{ at: string; label: string; detail: string; credits: number }>;
  topUps: Array<{ at: string; credits: number; reason: string }>;
}

interface EphemeralBanner {
  id: number;
  label: string;
  url?: string;
}

/** How long an action the person lets run on its own waits, with Undo, before it runs. */
const AUTO_ACTION_DELAY_MS = 10_000;

const BRAND_SWATCHES: Array<{
  name: "Green and gold" | "Navy and teal" | "Ink and bronze" | "Wine and amber";
  primary: string;
  accent: string;
}> = [
  { name: "Green and gold", primary: "#184E3B", accent: "#C89B3C" },
  { name: "Navy and teal", primary: "#132A3A", accent: "#0F766E" },
  { name: "Ink and bronze", primary: "#222624", accent: "#A37234" },
  { name: "Wine and amber", primary: "#4A1D24", accent: "#B45309" },
];

const AI_MODEL_OPTIONS = [
  { id: "gpt-5.4-mini", label: "GPT-5.4 Mini · Fast (10M free/day)" },
  { id: "gpt-5.4", label: "GPT-5.4 · Frontier (1M free/day)" },
  { id: "gpt-5.5", label: "GPT-5.5 · Launch Flagship" },
  { id: "gpt-5.5-pro", label: "GPT-5.5 Pro · Deep Reasoning" },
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
    case "gpt-5.6-luna":
      return "GPT-5.6 Luna";
    case "gpt-5.6-terra":
      return "GPT-5.6 Terra";
    default:
      return model;
  }
}

// How much of the conversation she carries from turn to turn: about the last twelve exchanges,
// which covers several minutes of talk. Older context is the job of saved memory, not this window.
const CONVERSATION_MEMORY_MESSAGES = 24;


export function WorkspaceFoundationConsole({
  workspaces: initialWorkspaces,
  viewer,
  credits,
}: {
  workspaces: WorkspaceSnapshot[];
  /** The workspace's plan and replies left; absent for admins, who have no limits. */
  credits?: { balance: number };
  /** The signed-in user. */
  viewer?: { fullName: string; email: string; isAdmin?: boolean };
}) {
  // One workspace per account, so the first is the one on screen.
  const [workspaces, setWorkspaces] =
    useState<WorkspaceSnapshot[]>(initialWorkspaces);
  const [creditsLeft, setCreditsLeft] = useState<number | null>(credits?.balance ?? null);
  // Where the credits went, read when the usage drawer opens.
  const [usageView, setUsageView] = useState<UsageView | null>(null);
  const [usageError, setUsageError] = useState<string | null>(null);
  const [surface, setSurface] = useState<SurfaceMode>("evening");
  const [muted, setMuted] = useState(false);

  const [activeDrawer, setActiveDrawer] = useState<
    "none" | "settings" | "voice" | "memory" | "notes" | "connections" | "card" | "usage"
  >("none");
  // The person's connected accounts (Google first), read on load and after connecting.
  const [connections, setConnections] = useState<ConnectionsState | null>(null);
  // What she did and made, shown as cards beside her; one is opened in full in the "card" drawer.
  const [cards, setCards] = useState<ActionCard[]>([]);
  const [expandedCard, setExpandedCard] = useState<ActionCard | null>(null);
  // Bumped when she saves a note, so the Notes list and count re-read.
  const [notesRefresh, setNotesRefresh] = useState(0);
  const [notesCount, setNotesCount] = useState<number | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);
  const [ceceConfig, setCeceConfig] = useState<CeceConfigState | null>(null);
  const [memories, setMemories] = useState<CeceMemoryItem[]>([]);
  const [newMemoryClient, setNewMemoryClient] = useState("");
  const [newMemoryFact, setNewMemoryFact] = useState("");
  const [savingMemory, setSavingMemory] = useState(false);

  const [workspaceSettings, setWorkspaceSettings] = useState<WorkspaceSettingsState | null>(null);
  // Credit saver, as the server applies it: chosen in settings, or on by itself while credits are low.
  const [saver, setSaver] = useState<{ active: boolean; reason: "chosen" | "low_balance" | null }>({
    active: false,
    reason: null,
  });
  const saverActiveRef = useRef(false);
  saverActiveRef.current = saver.active;
  const listeningEngine = workspaceSettings?.settings.listeningEngine ?? "standard";
  useEffect(() => {
    // Streaming is paid listening: Credit saver uses the browser's own recognition instead.
    ceceSpeech.setListeningEngine(saver.active ? "standard" : listeningEngine);
  }, [listeningEngine, saver.active]);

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
    surface,
    muted,
    history,
    ceceConfig,
  });
  stateRef.current = {
    agentState,
    inConversation,
    surface,
    muted,
    history,
    ceceConfig,
  };

  const activeWorkspace = workspaces[0]!;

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

  useEffect(() => {
    let cancelled = false;
    void fetch(`/api/cece/workspace-settings?tenantId=${encodeURIComponent(activeWorkspace.tenant.slug)}`, {
      cache: "no-store",
    })
      .then((res) => (res.ok ? (res.json() as Promise<WorkspaceSettingsState>) : null))
      .then((data) => {
        if (!cancelled && data) setWorkspaceSettings(data);
      })
      .catch(() => {
        // Settings stay on their defaults until the next load.
      });
    return () => {
      cancelled = true;
    };
  }, [activeWorkspace.tenant.slug]);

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
    // With Credit saver on, "Hey Cece" is heard by the browser, not uploaded for paid transcription.
    const serverSttReady = !saver.active && Boolean(ceceConfig?.hasOpenAiKey || ceceConfig?.voicebox.reachable);
    ceceSpeech.setServerSttAvailable(serverSttReady);
  }, [ceceConfig, saver.active]);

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

  useEffect(() => {
    let cancelled = false;
    void fetch(`/api/cece/notes?tenantId=${encodeURIComponent(activeWorkspace.tenant.slug)}`, { cache: "no-store" })
      .then((res) => (res.ok ? (res.json() as Promise<{ notes?: unknown[] }>) : null))
      .then((data) => {
        if (!cancelled && data?.notes) setNotesCount(data.notes.length);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeWorkspace.tenant.slug, notesRefresh]);

  const refreshConnections = useCallback(async () => {
    try {
      const res = await fetch(`/api/connections?tenantId=${encodeURIComponent(activeWorkspace.tenant.slug)}`, {
        cache: "no-store",
      });
      if (res.ok) setConnections((await res.json()) as ConnectionsState);
    } catch {
      // Connections are optional; without the answer the cards offer to connect.
    }
  }, [activeWorkspace.tenant.slug]);

  useEffect(() => {
    void refreshConnections();
  }, [refreshConnections]);


  const dismissCard = useCallback((id: string) => {
    setCards((prev) => prev.filter((c) => c.id !== id));
  }, []);

  /** Shows a card beside her; small activity cards fade on their own. */
  const addCard = useCallback(
    (card: ActionCard) => {
      // A long session keeps the newest twenty.
      setCards((prev) => [...prev, card].slice(-20));
      if (!cardStays(card)) window.setTimeout(() => dismissCard(card.id), ACTIVITY_CARD_MS);
    },
    [dismissCard],
  );

  // Back from Google's consent screen: say how it went in a card, then tidy the address bar.
  useEffect(() => {
    const url = new URL(window.location.href);
    const outcome = url.searchParams.get("connection");
    if (!outcome) return;
    const messages: Record<string, [string, string?]> = {
      google_connected: ["Connected Google", "Ask about your calendar or email."],
      google_declined: ["Google was not connected", "Access was not allowed."],
      google_expired: ["Google was not connected", "That took too long. Try again from Connections."],
      google_signed_out: ["Google was not connected", "Sign in again, then connect."],
      google_unavailable: ["Google is not available yet"],
      google_failed: ["Google was not connected", "Something went wrong. Try again from Connections."],
      facebook_connected: ["Connected your Facebook Page", "Ask how a post did, or why one went viral."],
      facebook_no_pages: ["Facebook connected, but no Page was shared", "Connect again and choose your Page."],
      facebook_declined: ["Facebook was not connected", "Access was not allowed."],
      facebook_expired: ["Facebook was not connected", "That took too long. Try again from Connections."],
      facebook_signed_out: ["Facebook was not connected", "Sign in again, then connect."],
      facebook_unavailable: ["Facebook Page is not available yet"],
      facebook_failed: ["Facebook was not connected", "Something went wrong. Try again from Connections."],
    };
    const [label, detail] = messages[outcome] ?? ["Connections updated"];
    const ok = outcome === "google_connected" || outcome === "facebook_connected";
    addCard({ id: newCardId(), at: Date.now(), kind: "tool", tool: outcome.startsWith("facebook") ? "facebook" : "other", label, detail, failed: !ok });
    url.searchParams.delete("connection");
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  }, [addCard]);

  const addActivity = useCallback(
    (label: string, detail?: string) => addCard({ id: newCardId(), at: Date.now(), kind: "activity", label, detail }),
    [addCard],
  );

  const updateCard = useCallback((id: string, patch: (card: ActionCard) => ActionCard) => {
    setCards((prev) => prev.map((c) => (c.id === id ? patch(c) : c)));
    setExpandedCard((prev) => (prev && prev.id === id ? patch(prev) : prev));
  }, []);

  const googleError = (code: unknown): string =>
    code === "google_expired" || code === "google_not_connected"
      ? "Google needs connecting again, in Connections."
      : code === "send_limit"
        ? "Today's limit for emails Cece sends is reached. Send it from Gmail, or try tomorrow."
        : "Google could not be reached. Try again.";

  // Countdowns for actions the person lets run on their own: one timer per card.
  const countdownTimers = useRef(new Map<string, number>());
  const cardsRef = useRef<ActionCard[]>([]);
  useEffect(() => {
    cardsRef.current = cards;
  }, [cards]);
  useEffect(() => {
    const timers = countdownTimers.current;
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, []);

  const cancelCountdown = useCallback(
    (id: string) => {
      const timer = countdownTimers.current.get(id);
      if (timer) window.clearTimeout(timer);
      countdownTimers.current.delete(id);
      updateCard(id, (c) => (c.kind === "send" || c.kind === "event" ? { ...c, countdownUntil: undefined } : c));
    },
    [updateCard],
  );

  const googleActions: GoogleCardActions = useMemo(
    () => ({
      connected: connections
        ? Boolean(connections.google.status?.connected && connections.google.status.status === "active")
        : null,
      openConnections: () => setActiveDrawer("connections"),
      addEvent: (card) => {
        const setState = (calendar: Extract<ActionCard, { kind: "event" }>["calendar"]) =>
          updateCard(card.id, (c) => (c.kind === "event" ? { ...c, calendar } : c));
        setState({ state: "saving" });
        void fetch("/api/connections/google/event", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            tenantId: activeWorkspace.tenant.slug,
            title: card.title,
            start: card.start,
            end: card.end,
            timeZone: card.timeZone,
            location: card.location,
            attendees: card.attendees,
            description: card.description,
          }),
        })
          .then(async (res) => {
            const data = (await res.json().catch(() => ({}))) as { event?: { link?: string | null }; error?: string };
            if (!res.ok) throw new Error(googleError(data.error));
            setState({ state: "saved", link: data.event?.link ?? undefined });
          })
          .catch((err: unknown) => setState({ state: "failed", error: err instanceof Error ? err.message : undefined }));
      },
      cancelCountdown,
      sendEmail: (card) => {
        countdownTimers.current.delete(card.id);
        const setState = (gmail: Extract<ActionCard, { kind: "send" }>["gmail"]) =>
          updateCard(card.id, (c) => (c.kind === "send" ? { ...c, gmail, countdownUntil: undefined } : c));
        setState({ state: "saving" });
        void fetch("/api/connections/google/send", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tenantId: activeWorkspace.tenant.slug, to: card.to, subject: card.subject, body: card.body }),
        })
          .then(async (res) => {
            const data = (await res.json().catch(() => ({}))) as { sent?: { link?: string }; error?: string };
            if (!res.ok) throw new Error(googleError(data.error));
            setState({ state: "saved", link: data.sent?.link });
          })
          .catch((err: unknown) => setState({ state: "failed", error: err instanceof Error ? err.message : undefined }));
      },
      saveDraft: (card) => {
        const setState = (gmail: NonNullable<Extract<ActionCard, { kind: "draft" }>["gmail"]>) =>
          updateCard(card.id, (c) => (c.kind === "draft" ? { ...c, gmail } : c));
        setState({ state: "saving" });
        void fetch("/api/connections/google/draft", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tenantId: activeWorkspace.tenant.slug, to: card.to, subject: card.subject, body: card.body }),
        })
          .then(async (res) => {
            const data = (await res.json().catch(() => ({}))) as { draft?: { link?: string }; error?: string };
            if (!res.ok) throw new Error(googleError(data.error));
            setState({ state: "saved", link: data.draft?.link });
          })
          .catch((err: unknown) => setState({ state: "failed", error: err instanceof Error ? err.message : undefined }));
      },
    }),
    [activeWorkspace.tenant.slug, cancelCountdown, connections, updateCard],
  );
  const googleActionsRef = useRef(googleActions);
  useEffect(() => {
    googleActionsRef.current = googleActions;
  }, [googleActions]);

  /** Starts a card's countdown; when it ends without Undo, the action runs as if pressed. */
  const startCountdown = useCallback((card: Extract<ActionCard, { kind: "send" | "event" }>) => {
    const timer = window.setTimeout(() => {
      countdownTimers.current.delete(card.id);
      const latest = cardsRef.current.find((c) => c.id === card.id);
      // Closed, undone or already done: nothing runs.
      if (!latest || !("countdownUntil" in latest) || !latest.countdownUntil) return;
      if (latest.kind === "send" && latest.gmail.state === "idle") googleActionsRef.current.sendEmail(latest);
      if (latest.kind === "event" && latest.calendar.state === "idle") googleActionsRef.current.addEvent(latest);
    }, AUTO_ACTION_DELAY_MS);
    countdownTimers.current.set(card.id, timer);
  }, []);

  const expandCard = useCallback((card: ActionCard) => {
    setExpandedCard(card);
    setActiveDrawer("card");
  }, []);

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
          opts.voiceProvider ?? "elevenlabs",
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

  const creditsReadSeq = useRef(0);
  const refreshCredits = useCallback(async () => {
    // Reads can finish out of order; only the latest one may update the screen.
    const seq = ++creditsReadSeq.current;
    try {
      const res = await fetch(`/api/cece/credits?tenantId=${encodeURIComponent(activeWorkspace.tenant.slug)}`, {
        cache: "no-store",
      });
      if (!res.ok || seq !== creditsReadSeq.current) return;
      const data = (await res.json()) as {
        balance: number | null;
        saver?: { active: boolean; reason: "chosen" | "low_balance" | null };
      };
      if (seq !== creditsReadSeq.current) return;
      if (typeof data.balance === "number") setCreditsLeft(data.balance);
      if (data.saver) setSaver({ active: data.saver.active, reason: data.saver.reason });
    } catch {
      // The pill keeps its last value until the next read.
    }
  }, [activeWorkspace.tenant.slug]);
  const refreshCreditsRef = useRef(refreshCredits);
  refreshCreditsRef.current = refreshCredits;

  useEffect(() => {
    void refreshCredits();
    // Usage between replies (listening, "Hey Cece") and top-ups an admin adds change the balance
    // and Credit saver too, so they are re-read every minute.
    const timer = window.setInterval(() => void refreshCredits(), 60_000);
    // A refused listen means the balance or saver changed: re-read now, or show the top-up screen.
    const onRefused = (event: Event) => {
      const status = (event as CustomEvent<{ status: number }>).detail?.status;
      if (status === 402) window.location.reload();
      else void refreshCredits();
    };
    window.addEventListener("cece:listening-refused", onRefused);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("cece:listening-refused", onRefused);
    };
  }, [refreshCredits]);

  useEffect(() => {
    if (activeDrawer !== "usage") return;
    let cancelled = false;
    setUsageError(null);
    void fetch(`/api/cece/usage?tenantId=${encodeURIComponent(activeWorkspace.tenant.slug)}`, { cache: "no-store" })
      .then(async (res) => {
        const data = (await res.json()) as UsageView & { error?: string };
        if (cancelled) return;
        if (!res.ok) {
          setUsageError(data.error ?? "Usage could not be read.");
          return;
        }
        setUsageView(data);
        if (typeof data.balance === "number") setCreditsLeft(data.balance);
      })
      .catch(() => {
        if (!cancelled) setUsageError("Usage could not be read.");
      });
    return () => {
      cancelled = true;
    };
  }, [activeDrawer, activeWorkspace.tenant.slug]);

  const saveWorkspacePatch = useCallback(
    async (patch: WorkspaceSettingsPatch) => {
      try {
        const res = await fetch("/api/cece/workspace-settings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tenantId: activeWorkspace.tenant.slug, ...patch }),
        });
        const data = (await res.json()) as {
          settings?: WorkspaceSettingsState["settings"];
          userRole?: string;
          error?: string;
        };
        if (!res.ok || !data.settings) {
          setConfigError(data.error ?? "Could not save the settings.");
          return false;
        }
        setConfigError(null);
        if (patch.creditSaver !== undefined) void refreshCreditsRef.current();
        setWorkspaceSettings((prev) =>
          prev ? { ...prev, settings: data.settings!, userRole: data.userRole ?? prev.userRole } : prev,
        );
        // Clips already made were spoken in the old voice.
        ceceSpeech.clearAudioCache();
        return true;
      } catch {
        setConfigError("Network error while saving settings.");
        return false;
      }
    },
    [activeWorkspace.tenant.slug],
  );

  const executeActions = useCallback(
    (actions: CeceClientAction[]) => {
      for (const action of actions) {
        switch (action.type) {
          case "switch_theme":
            applyTheme(action.theme);
            addActivity(action.theme === "evening" ? "Switched to evening" : "Switched to daylight");
            break;

          case "set_look":
            chooseLook(action.look);
            addActivity(`Changed my look to ${lookById(action.look).name}`);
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
              addActivity(`Changed the colours to ${sw.name}`);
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
              addActivity(`Remembered about ${action.clientName || "the business"}`, action.fact);
            } else if (action.operation === "forget") {
              addActivity(`Forgot about ${action.clientName || "that"}`, action.fact);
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
            // Asked for a voice by name: saved for the workspace, like a choice in settings.
            if (action.voice && (action.ttsProvider === "elevenlabs" || action.ttsProvider === "edge")) {
              void saveWorkspacePatch({ voice: { engine: action.ttsProvider, id: action.voice } });
              addActivity("Changed my voice");
            }
            if (action.muted !== undefined) addActivity(action.muted ? "Muted my voice" : "Unmuted my voice");
            if (action.quietHours !== undefined) addActivity(action.quietHours ? "Quiet hours on" : "Quiet hours off");
            if (action.proactiveCalls !== undefined) addActivity(action.proactiveCalls ? "Calls from me on" : "Calls from me off");
            break;

          case "show_answer":
          case "read_page":
          case "used_tool": {
            const card = cardForAction(action);
            if (card) addCard(card);
            break;
          }

          case "show_draft": {
            const card = cardForAction(action);
            if (!card) break;
            addCard(card);
            // Saving a draft sends nothing, so when they chose it, it happens straight away.
            if (action.autoSave && card.kind === "draft") googleActionsRef.current.saveDraft(card);
            break;
          }

          case "send_email":
          case "propose_event": {
            const card = cardForAction(action);
            if (!card || (card.kind !== "send" && card.kind !== "event")) break;
            if (action.auto) {
              const counting = { ...card, countdownUntil: Date.now() + AUTO_ACTION_DELAY_MS };
              addCard(counting);
              startCountdown(counting);
            } else {
              addCard(card);
            }
            break;
          }

          case "cancel_pending":
            countdownTimers.current.forEach((t) => window.clearTimeout(t));
            countdownTimers.current.clear();
            setCards((prev) =>
              prev.map((c) => ((c.kind === "send" || c.kind === "event") && c.countdownUntil ? { ...c, countdownUntil: undefined } : c)),
            );
            break;

          case "close_cards":
            setCards((prev) =>
              action.which === "all" ? [] : prev.filter((c) => (action.which === "made" ? !isDeliverable(c) : isDeliverable(c))),
            );
            break;

          case "save_note": {
            const card = cardForAction(action);
            if (card) addCard(card);
            if (action.noteId) setNotesRefresh((n) => n + 1);
            break;
          }

          case "browser_action": {
            // The server already checks the address; checking again here keeps a bad one from ever reaching window.open.
            const target =
              action.operation === "open_url" ? (safeBrowserTarget(action.target) ?? "") : (action.target ?? "");
            // Opening something shows a card with the link, which stays when the browser blocked the tab.
            const openInTab = (url: string, label: string) => {
              const win = window.open(url, "_blank", "noopener,noreferrer");
              addCard({ id: newCardId(), at: Date.now(), kind: "opened", label, url, blocked: !win });
            };
            if (action.operation === "open_url" && target) {
              openInTab(target, target.replace(/^https?:\/\//, "").replace(/\/$/, ""));
            } else if (action.operation === "web_search" && target) {
              openInTab(`https://www.google.com/search?q=${encodeURIComponent(target)}`, `Searched Google for ${target}`);
            } else if (action.operation === "google_maps" && target) {
              openInTab(`https://www.google.com/maps/search/${encodeURIComponent(target)}`, `Maps for ${target}`);
            } else if (action.operation === "copy_clipboard" && target) {
              void navigator.clipboard?.writeText(target).catch(() => {});
              addActivity("Copied to your clipboard", target.length > 80 ? `${target.slice(0, 80)}…` : target);
            } else if (action.operation === "fullscreen") {
              void document.documentElement.requestFullscreen?.().catch(() => {});
              addActivity("Full screen on");
            } else if (action.operation === "exit_fullscreen") {
              void document.exitFullscreen?.().catch(() => {});
              addActivity("Full screen off");
            } else if (action.operation === "reload") {
              window.setTimeout(() => window.location.reload(), 900);
            }
            break;
          }
        }
      }
    },
    [
      addActivity,
      addCard,
      startCountdown,
      applyTheme,
      saveWorkspacePatch,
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
        showBanner({ label: "Nothing was sent or saved" }, 8000);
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
            // So "tomorrow at three" means the person's own tomorrow.
            timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            inConversation: fromVoice || stateRef.current.inConversation,
            includeAudio: !stateRef.current.muted,
            history: stateRef.current.history.slice(-CONVERSATION_MEMORY_MESSAGES),
            context: {
              tenantId: activeWorkspace.tenant.slug,
              firstName,
              assistantName,
              workspaceName: activeWorkspace.tenant.name,
              surface: stateRef.current.surface,
              orbState: stateRef.current.agentState ?? "idle",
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
        // Usage is recorded just after the reply is sent, so the balance is read a moment later.
        window.setTimeout(() => void refreshCreditsRef.current(), 1500);
        if (Array.isArray(turn.memories)) {
          setMemories(turn.memories);
        }
        setHistory((prev) => [
          ...prev.slice(-(CONVERSATION_MEMORY_MESSAGES - 2)),
          { role: "user", content: commandText },
          { role: "assistant", content: turn.spokenReply },
        ]);

        // A finished conversation leaves only what she made; the log of what she did is cleared.
        if (turn.endConversation) setCards((prev) => prev.filter(isDeliverable));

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
    // Credit saver listens with the browser's own recognition, which costs nothing.
    const preferServer = !saverActiveRef.current && Boolean(cfg?.hasOpenAiKey || cfg?.voicebox.reachable);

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
          setCaption(`Live listening isn't available in this browser. Type to ${assistantName} instead.`);
        } else if (reason === "out_of_credits") {
          window.location.reload();
        } else if (reason === "listening_limit") {
          setCaption(`Paid listening is off (Credit saver, or credits are low). Try again or type to ${assistantName}.`);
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
  }, [assistantName]);

  startCommandListeningRef.current = startCommandListening;

  // Mount-only lifecycle effect so theme/workspace/palette changes NEVER stop Cece!
  useEffect(() => {
    ceceSpeech.configureWakeWord({
      onHeardWithoutWake: (transcript) => {
        // Shows that the microphone works and what it caught, so a missed wake phrase is not a mystery.
        const heard = transcript.length > 60 ? `${transcript.slice(0, 57)}...` : transcript;
        setCaption(`Heard "${heard}". Start with "Hey Cece".`);
      },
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

    if (agentState === "listening") {
      listenStopRef.current?.();
      return;
    }

    setInConversation(true);
    ceceSpeech.playWakeChime(muted);
    startCommandListening();
  }, [agentState, muted, startCommandListening]);

  // Calls from Cece (CeceCall.tsx): answering one starts a conversation with her opening line.
  const beginCallConversation = useCallback(
    (opener: string) => {
      ceceSpeech.unlockAudio();
      setInConversation(true);
      setHistory((prev) => [...prev.slice(-(CONVERSATION_MEMORY_MESSAGES - 1)), { role: "assistant", content: opener }]);
      speakLine(opener, { forceListenAfter: true, nextIdleCaption: opener });
    },
    [speakLine],
  );
  const { activeCall, hangUp } = useCeceCalls({
    tenantSlug: activeWorkspace.tenant.slug,
    inConversation,
    beginConversation: beginCallConversation,
    endConversation: handleEndConversation,
    onNotice: (text) => showBanner({ label: text }, 6000),
  });

  // Android Back closes the open sheet before it leaves the app.
  useEffect(
    () =>
      activeDrawer === "none"
        ? undefined
        : onNativeBack(() => {
            setActiveDrawer("none");
            return true;
          }),
    [activeDrawer],
  );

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
          showBanner({ label: `Saved memory · ${newMemoryClient.trim() || "Client"}` });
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
    const chosen = workspaceSettings?.settings;
    const voiceLabel = !chosen?.voiceEngine
      ? "Default voice"
      : chosen.voiceEngine === "elevenlabs"
        ? (ceceConfig?.elevenlabs?.voices.find((v) => v.id === chosen.voiceId)?.name ?? "ElevenLabs")
        : (EDGE_VOICES.find((v) => v.id === chosen.voiceId)?.name ?? "Free voice");
    if (!workspaceSettings?.canChangeModel) return voiceLabel;
    return `${formatModelShort(chosen?.chatModel ?? ceceConfig?.model ?? "")} · ${voiceLabel}`;
  }, [ceceConfig, workspaceSettings]);

  const renderCoreAssistant = () => (
    <div className="cece-core">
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
          size={340}
          ariaLabel={agentState === "listening" ? "Stop listening" : `Talk to ${assistantName}`}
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
          processing={agentState === "thinking"}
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

      {/* What she just did, such as a page she opened */}
      <div className="cece-ephemeral-slot">
        <AnimatePresence mode="wait">
          {ephemeral ? (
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
          <span className="tenant-pill">
            <span
              className="tenant-dot"
              style={{ background: activeWorkspace.branding.primaryColor }}
            />
            <span>{activeWorkspace.tenant.name}</span>
          </span>

          <Link href="/" className="home-back-pill home-logo-pill">
            <img src="/brand/cecortex-logo.svg" alt="" width={18} height={18} />
            Home & Pricing
          </Link>
          {/* Hidden inside the phone app itself by the native-app rule for these pills. */}
          <Link href="/download" className="home-back-pill" title="Install CeCortex on your Android phone">
            Get the phone app
          </Link>

          {viewer ? (
            <>
              {creditsLeft !== null ? (
                <button
                  type="button"
                  className="home-back-pill trial-pill"
                  data-low={creditsLeft < LOW_BALANCE_SAVER_CREDITS && !viewer.isAdmin ? "true" : undefined}
                  title="See where your credits go"
                  onClick={() => setActiveDrawer("usage")}
                >
                  Credits · ₱{Math.max(0, creditsLeft).toFixed(2)} left{saver.active ? " · Saver" : ""}
                </button>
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
            title={`Inspect or edit ${assistantName}'s saved client notes`}
          >
            <LedgerIcon size={14} />
            <span>Memory ({memories.length})</span>
          </button>
          <button
            type="button"
            className="memory-pill"
            onClick={() => setActiveDrawer("notes")}
            title={`Notes ${assistantName} wrote down for you, and your own`}
          >
            <span>Notes{notesCount !== null ? ` (${notesCount})` : ""}</span>
          </button>
          <button
            type="button"
            className="memory-pill"
            onClick={() => setActiveDrawer("connections")}
            title="Connect Google and your Facebook Page"
          >
            <span>
              Connections
              {[
                connections?.google.status?.connected && connections.google.status.status === "active" ? "Google" : "",
                connections?.facebook?.status?.connected && connections.facebook.status.status === "active" ? "Facebook" : "",
              ]
                .filter(Boolean)
                .map((name) => ` · ${name}`)
                .join("")}
            </span>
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
            onClick={() => setActiveDrawer("voice")}
            title="Voice settings"
          >
            <OpenAiSparkIcon size={14} />
            <span>{activeProviderBadge}</span>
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

      {activeCall ? <CallBar call={activeCall} assistantName={assistantName} onHangUp={hangUp} /> : null}

      {/* Main Center-Stage Cece Experience */}
      <main className="cece-main">
        <div className="focus-stage">
          <ActionCardColumn
            side="left"
            cards={cards.filter((c) => !isDeliverable(c))}
            assistantName={assistantName}
            onDismiss={dismissCard}
            onExpand={expandCard}
            onOpenNotes={() => setActiveDrawer("notes")}
            google={googleActions}
          />
          {renderCoreAssistant()}
          <ActionCardColumn
            side="right"
            cards={cards.filter(isDeliverable)}
            assistantName={assistantName}
            onDismiss={dismissCard}
            onExpand={expandCard}
            onOpenNotes={() => setActiveDrawer("notes")}
            google={googleActions}
          />
        </div>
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
            aria-label={`Talk or send a message to ${assistantName}`}
          />

          {whisperInput.trim().length > 0 ? (
            <button
              type="submit"
              className="conv-send-btn"
              aria-label={`Send message to ${assistantName}`}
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
            <CallsControl
              tenantSlug={activeWorkspace.tenant.slug}
              assistantName={assistantName}
              preferences={activeWorkspace.preferences}
              isAdmin={Boolean(viewer?.isAdmin)}
              onTalkHere={handleOrbOrMicTap}
            />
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
                activeDrawer === "connections"
                  ? "Connections"
                  : activeDrawer === "card"
                  ? "Card"
                  : activeDrawer === "notes"
                  ? "Notes"
                  : activeDrawer === "usage"
                  ? "Credits and usage"
                  : activeDrawer === "voice"
                  ? "Voice settings"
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
                  {activeDrawer === "connections"
                    ? "Connections"
                    : activeDrawer === "card"
                    ? expandedCard?.kind === "draft"
                      ? "Draft"
                      : expandedCard?.kind === "note"
                        ? "Note"
                        : "Answer"
                    : activeDrawer === "notes"
                    ? "Notes"
                    : activeDrawer === "usage"
                    ? "Credits"
                    : activeDrawer === "voice"
                    ? workspaceSettings?.canChangeModel
                      ? "Voice & AI"
                      : "Voice"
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
                {activeDrawer === "usage" ? (
                  <div className="usage-view">
                    {usageError ? <span className="drawer-error">{usageError}</span> : null}
                    {!usageView && !usageError ? <p className="memory-drawer-note">Loading…</p> : null}
                    {usageView ? (
                      <>
                        <div className="usage-balance">
                          <span className="drawer-label">Credits left</span>
                          <strong>₱{Math.max(0, usageView.balance ?? 0).toFixed(2)}</strong>
                          <small>
                            {usageView.unlimited
                              ? "Admin account: no limit, usage is still counted."
                              : `One credit is one peso of usage. ${usageView.granted ?? 0} granted so far.`}
                          </small>
                        </div>

                        <div className="drawer-group">
                          <span className="drawer-label">Credit saver</span>
                          <p className="memory-drawer-note">
                            {saver.active
                              ? saver.reason === "low_balance"
                                ? "On by itself while credits are low: only replies use credits."
                                : "On: only replies use credits."
                              : "Off. Turn it on to make credits last longer."}
                          </p>
                          <div className="segmented">
                            {([false, true] as const).map((on) => (
                              <button
                                key={String(on)}
                                type="button"
                                data-active={(workspaceSettings?.settings.creditSaver ?? false) === on}
                                onClick={() => void saveWorkspacePatch({ creditSaver: on })}
                              >
                                {on ? "Saver on" : "Saver off"}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="drawer-group">
                          <span className="drawer-label">This month</span>
                          {usageView.thisMonth.length === 0 ? (
                            <p className="memory-drawer-note">Nothing used yet this month.</p>
                          ) : (
                            <ul className="usage-list">
                              {usageView.thisMonth.map((row) => (
                                <li key={row.kind}>
                                  <span>{row.label}</span>
                                  <b>₱{row.credits.toFixed(2)}</b>
                                </li>
                              ))}
                            </ul>
                          )}
                          <p className="memory-drawer-note">
                            {saver.active
                              ? "Free voices, notes, settings and listening use no credits while Credit saver is on."
                              : "Free voices, notes and settings use no credits. Listening for “Hey Cece” uses a little each time it hears speech; turn it off when you don't need it."}
                          </p>
                        </div>

                        <div className="drawer-group">
                          <span className="drawer-label">Recent activity</span>
                          <ul className="usage-list usage-recent">
                            {usageView.recent.map((row, index) => (
                              <li key={`${row.at}-${index}`}>
                                <span>
                                  {row.label}
                                  <small>
                                    {new Date(row.at).toLocaleString("en-PH", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                                    {" · "}
                                    {row.detail}
                                  </small>
                                </span>
                                <b>₱{row.credits.toFixed(2)}</b>
                              </li>
                            ))}
                          </ul>
                        </div>

                        <div className="drawer-group">
                          <span className="drawer-label">Credits added</span>
                          <ul className="usage-list">
                            {usageView.topUps.map((row, index) => (
                              <li key={`${row.at}-${index}`}>
                                <span>
                                  {row.reason || "Top-up"}
                                  <small>{new Date(row.at).toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" })}</small>
                                </span>
                                <b>{row.credits > 0 ? "+" : ""}{row.credits.toFixed(2)}</b>
                              </li>
                            ))}
                          </ul>
                          <a
                            className="drawer-primary-btn draft-open"
                            href={`mailto:danravekeh123@gmail.com?subject=${encodeURIComponent(`Add CeCortex credits to ${activeWorkspace.tenant.name}`)}`}
                          >
                            Request more credits
                          </a>
                        </div>
                      </>
                    ) : null}
                  </div>
                ) : activeDrawer === "card" && expandedCard ? (
                  <div className="action-card action-card-full" data-kind={expandedCard.kind}>
                    <ActionCardContent
                      card={expandedCard}
                      assistantName={assistantName}
                      full
                      onOpenNotes={() => setActiveDrawer("notes")}
                      google={googleActions}
                    />
                  </div>
                ) : activeDrawer === "connections" ? (
                  <ConnectionsPanel
                    tenantSlug={activeWorkspace.tenant.slug}
                    assistantName={assistantName}
                    state={connections}
                    isAdmin={Boolean(viewer?.isAdmin)}
                    onChanged={() => void refreshConnections()}
                  />
                ) : activeDrawer === "notes" ? (
                  <NotesPanel
                    tenantSlug={activeWorkspace.tenant.slug}
                    assistantName={assistantName}
                    refreshKey={notesRefresh}
                    onCountChange={setNotesCount}
                  />
                ) : activeDrawer === "voice" ? (
                  <>
                    <div className="drawer-group">
                      <span className="drawer-label">Voice</span>
                      <div className="chip-grid">
                        <button
                          type="button"
                          className="whisper-chip"
                          data-active={!workspaceSettings?.settings.voiceEngine}
                          title="The premium voice while you have credits, a free voice otherwise"
                          onClick={() => void saveWorkspacePatch({ voice: null })}
                        >
                          Default voice
                        </button>
                        {(ceceConfig?.elevenlabs?.voices ?? []).slice(0, 8).map((v) => (
                          <button
                            key={v.id}
                            type="button"
                            className="whisper-chip"
                            title={v.description}
                            data-active={
                              workspaceSettings?.settings.voiceEngine === "elevenlabs" &&
                              workspaceSettings.settings.voiceId === v.id
                            }
                            onClick={() => void saveWorkspacePatch({ voice: { engine: "elevenlabs", id: v.id } })}
                          >
                            {v.name}
                          </button>
                        ))}
                        {EDGE_VOICES.map((vp) => (
                          <button
                            key={vp.id}
                            type="button"
                            className="whisper-chip"
                            title="Microsoft Edge neural voice: free, no limit"
                            data-active={
                              workspaceSettings?.settings.voiceEngine === "edge" &&
                              workspaceSettings.settings.voiceId === vp.id
                            }
                            onClick={() => void saveWorkspacePatch({ voice: { engine: "edge", id: vp.id } })}
                          >
                            {vp.name} · Free
                          </button>
                        ))}
                      </div>
                      <p className="memory-drawer-note">
                        ElevenLabs voices use credits; voices marked Free are Microsoft Edge voices that use none.
                      </p>
                    </div>

<div className="drawer-group">
                      <span className="drawer-label">Credit saver</span>
                      <div className="segmented">
                        {([false, true] as const).map((on) => (
                          <button
                            key={String(on)}
                            type="button"
                            data-active={(workspaceSettings?.settings.creditSaver ?? false) === on}
                            onClick={() => void saveWorkspacePatch({ creditSaver: on })}
                          >
                            {on ? "On" : "Off"}
                          </button>
                        ))}
                      </div>
                      <p className="memory-drawer-note">
                        {saver.active
                          ? saver.reason === "low_balance"
                            ? "On by itself because credits are low. Only replies use credits: free voices, and your browser's own listening."
                            : "Only replies use credits: a free voice, and your browser's own listening, which can be slower and less accurate."
                          : "Turn on to make credits last longer: free voices and your browser's own listening. It also turns on by itself below 5 credits."}
                      </p>
                    </div>

                    <div className="drawer-group">
                      <span className="drawer-label">Listening</span>
                      <div className="segmented">
                        {(["standard", "streaming"] as const).map((engine) => (
                          <button
                            key={engine}
                            type="button"
                            data-active={listeningEngine === engine}
                            onClick={() => void saveWorkspacePatch({ listeningEngine: engine })}
                          >
                            {engine === "standard" ? "Standard" : "Streaming"}
                          </button>
                        ))}
                      </div>
                      <p className="memory-drawer-note">
                        {listeningEngine === "streaming"
                          ? `Your words are sent to ElevenLabs while you talk, so ${assistantName} has them the moment you stop. If streaming fails, she uses Standard.`
                          : "A short clip is sent after you stop talking. Choose Streaming for faster replies."}
                      </p>
                    </div>

                    {workspaceSettings?.canChangeModel ? (
                      <div className="drawer-group">
                        <span className="drawer-label">AI model · admin</span>
                        <div className="provider-stack">
                          <button
                            type="button"
                            className="provider-option"
                            data-active={!workspaceSettings.settings.chatModel}
                            onClick={() => void saveWorkspacePatch({ chatModel: null })}
                          >
                            <span>Server default ({formatModelShort(ceceConfig?.model ?? "")})</span>
                            {!workspaceSettings.settings.chatModel && <CheckIcon size={14} />}
                          </button>
                          {workspaceSettings.models.map((id) => (
                            <button
                              key={id}
                              type="button"
                              className="provider-option"
                              data-active={workspaceSettings.settings.chatModel === id}
                              onClick={() => void saveWorkspacePatch({ chatModel: id })}
                            >
                              <span>{formatModelShort(id)}</span>
                              {workspaceSettings.settings.chatModel === id && <CheckIcon size={14} />}
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : null}

                    {workspaceSettings ? (
                      <form
                        key={activeWorkspace.tenant.id}
                        className="drawer-group"
                        onSubmit={(e) => {
                          e.preventDefault();
                          const form = new FormData(e.currentTarget);
                          void saveWorkspacePatch({
                            userRole: String(form.get("userRole") ?? ""),
                            businessProfile: String(form.get("businessProfile") ?? ""),
                            assistantPurpose: String(form.get("assistantPurpose") ?? ""),
                          }).then((ok) => {
                            if (ok) showBanner({ label: `Saved. ${assistantName} knows your business now.` });
                          });
                        }}
                      >
                        <span className="drawer-label">About you and your business</span>
                        <input
                          name="userRole"
                          className="drawer-input"
                          maxLength={120}
                          defaultValue={workspaceSettings.userRole}
                          placeholder="Your role, for example Owner"
                        />
                        <textarea
                          name="businessProfile"
                          className="drawer-input drawer-textarea"
                          rows={5}
                          maxLength={4000}
                          defaultValue={workspaceSettings.settings.businessProfile}
                          placeholder="What your business does: services, location, hours, prices, policies."
                        />
                        <textarea
                          name="assistantPurpose"
                          className="drawer-input drawer-textarea"
                          rows={3}
                          maxLength={2000}
                          defaultValue={workspaceSettings.settings.assistantPurpose}
                          placeholder={`What you use ${assistantName} for.`}
                        />
                        <button type="submit" className="drawer-primary-btn">
                          Save
                        </button>
                      </form>
                    ) : null}

                    {configError && <span className="drawer-error">{configError}</span>}

                    <div className="drawer-row-actions">
                      <button
                        type="button"
                        className="drawer-test-btn"
                        onClick={() => {
                          setActiveDrawer("none");
                          speakLine(
                            `Hi ${firstName}, I'm ${assistantName}. Just say Hey Cece whenever you need me.`,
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
                      Private to {activeWorkspace.tenant.name}. {assistantName} remembers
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
                        placeholder="Client name"
                      />
                      <input
                        type="text"
                        className="drawer-input"
                        value={newMemoryFact}
                        onChange={(e) => setNewMemoryFact(e.target.value)}
                        placeholder="A preference, deadline or note…"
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
                          No client notes saved yet. Tell {assistantName} &ldquo;Remember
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

                    <div className="drawer-group" aria-disabled="true">
                      <span className="drawer-label">
                        Calls from {assistantName} <span className="soon-badge">Coming soon</span>
                      </span>
                      <p className="memory-drawer-note">
                        Once you connect a channel such as Facebook Messenger, {assistantName} can call you when
                        something urgent comes in, with quiet hours and a call threshold set here.
                      </p>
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

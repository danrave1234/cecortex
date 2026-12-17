"use client";

import Link from "next/link";
import { WorkspaceBrand } from "./WorkspaceBrand";
import { useSelectionMotion } from "./useSelectionMotion";
import { SettingsWaves } from "./SettingsWaves";
import type { Snapshot } from "../lib/reviewTasks";
import { NoticeButton, useOwnerNotifications } from "./OwnerNotifications";
import {
  MicModePopover,
  SlashCommandPalette,
  StudioDesk,
  type StudioCeceConfig,
  type StudioSettingsPatch,
  type StudioUsageView,
  type StudioWorkspaceSettings,
} from "./StudioDesk";
import {
  filterSlashCommands,
  lensMeta,
  matchExactStudioSlash,
  type StudioLens,
} from "../lib/studioLenses";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  TURN_LIMITS,
  isCancelRequest,
  isUnintelligibleSpeech,
  redactSensitive,
  safeBrowserTarget,
  speechLanguageProfile,
  toBrandingCssVariables,
  LOW_BALANCE_SAVER_CREDITS,
} from "@cecortex/domain";
import type { CeceClientAction } from "../lib/ceceActions";
import {
  DEFAULT_LOOK,
  LOOK_STORAGE_KEY,
  isLookId,
  lookById,
  type LookId,
  type MoodId,
} from "../lib/ceceLooks";
import type { WorkspaceSnapshot } from "../lib/loadWorkspaces";
import {
  checkOnDeviceSpeech,
  type OnDeviceSpeechStatus,
} from "../lib/onDeviceSpeech";
import { ceceSpeech, type ListenSession, type WakeWatchStatus } from "../lib/speechEngine";
import { ChatSizeError, requestChatTurn } from "../lib/ceceConversation";
import { runRadialViewTransition, type SurfaceMode } from "../lib/viewTransition";
import { normalizeCeceTranscript, parseWakeUtterance } from "../lib/wakeWord";
import {
  ACTIVITY_CARD_MS,
  ActionCardColumn,
  Countdown,
  cardForAction,
  cardStays,
  isDeliverable,
  newCardId,
  type ActionCard,
  type GoogleCardActions,
} from "./ActionCards";
import { CallBar, CallsControl, useCeceCalls } from "./CeceCall";
import { onNativeBack } from "../lib/nativeShell";
import type { ConnectionsState } from "./ConnectionsPanel";
import { submitGoogleCard, type GoogleCard, type GoogleSave } from "../lib/googleCard";
import { brief, type BriefNote } from "../lib/businessBrief";
import { businessCommand } from "../lib/businessCommands";
import { useLocalDay } from "./BusinessBrief";
import { CeceLook, type AgentState, type CeceLookCue } from "./CeceLook";
import { LiveWaveform } from "./elevenlabs-ui/live-waveform";
import { ShimmeringText } from "./elevenlabs-ui/shimmering-text";
import {
  LedgerIcon,
  MicIcon,
  OpenAiSparkIcon,
  SlidersIcon,
  VolumeMuteIcon,
  VolumeOnIcon,
  WorkspaceIcon,
} from "./icons";

type CeceConfigState = StudioCeceConfig;
type WorkspaceSettingsState = StudioWorkspaceSettings;
type WorkspaceSettingsPatch = StudioSettingsPatch;
type UsageView = StudioUsageView;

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

// How much of the conversation she carries from turn to turn: about the last twelve exchanges,
// which covers several minutes of talk. Older context is the job of saved memory, not this window.
const CONVERSATION_MEMORY_MESSAGES = 24;


const SURFACE_KEY = "cecortex.workspace.surface";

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

  // Settings sits above the current desk. Keep the actual workspace mounted: cards,
  // expanded email, tab state and unsent edits must survive a round trip.
  const [workspaceLens, setWorkspaceLens] = useState<StudioLens>("none");
  const [settingsLens, setSettingsLens] = useState<StudioLens | null>(null);
  const activeDrawer = settingsLens ?? workspaceLens;
  const ribbon = useSelectionMotion(workspaceLens);
  const reduceMotion = useReducedMotion();
  const isStudioLens = settingsLens !== null;
  const setActiveDrawer = useCallback((lens: StudioLens) => {
    if (lensMeta(lens).group === "studio") {
      setSettingsLens(lens);
    } else {
      setSettingsLens(null);
      setWorkspaceLens(lens);
    }
  }, []);
  const [selectedLead, setSelectedLead] = useState<{
    tenant: string;
    id?: string;
    saleVersion?: string;
    campaign?: string;
    compareMethods?: boolean;
  }>();
  useEffect(() => {
    if (workspaceLens !== "leads") setSelectedLead(undefined);
  }, [workspaceLens]);
  const [pendingReport, setPendingReport] = useState<{
    tenant: string;
    data: Snapshot;
  }>();
  useEffect(() => {
    if (workspaceLens !== "tasks") setPendingReport(undefined);
  }, [workspaceLens]);
  const notificationTrigger = useRef<HTMLButtonElement>(null);
  const settingsTrigger = useRef<HTMLButtonElement>(null);
  const deskBodyRef = useRef<HTMLDivElement | null>(null);
  const settingsBodyRef = useRef<HTMLDivElement | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (isStudioLens) {
      settingsBodyRef.current?.closest<HTMLElement>("#workspace-settings")?.focus({ preventScroll: true });
    } else if (returnFocus.current) {
      returnFocus.current.focus({ preventScroll: true });
      returnFocus.current = null;
    }
  }, [isStudioLens]);

  const closeDesk = useCallback(() => {
    if (isStudioLens) {
      returnFocus.current = settingsTrigger.current;
      setSettingsLens(null);
      return;
    }
    setWorkspaceLens("none");
    if (workspaceLens === "notifications") notificationTrigger.current?.focus();
  }, [isStudioLens, workspaceLens]);

  const [chooseMic, setChooseMic] = useState(false);
  const micTrigger = useRef<HTMLElement | null>(null);
  const dismissMicPicker = useCallback(() => {
    setChooseMic(false);
    if (document.activeElement?.closest(".mic-mode-popover")) {
      micTrigger.current?.focus({ preventScroll: true });
    }
  }, []);

  // Non-trapping Escape: lets the user return Cece to center stage without blocking typing or voice.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (chooseMic) {
        event.preventDefault();
        dismissMicPicker();
        return;
      }
      const target = event.target as HTMLElement | null;
      const inField = Boolean(
        target &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.tagName === "SELECT" ||
            target.isContentEditable),
      );
      if (inField && !target?.matches(".conv-input:placeholder-shown")) return;
      if (activeDrawer !== "none") closeDesk();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeDrawer, chooseMic, closeDesk, dismissMicPicker]);
  // The person's connected accounts (Google first), read on load and after connecting.
  const [connections, setConnections] = useState<ConnectionsState | null>(null);
  // What she did and made, shown as cards beside her; one is opened in full in the "card" drawer.
  const [cards, setCards] = useState<ActionCard[]>([]);
  const [expandedCard, setExpandedCard] = useState<ActionCard | null>(null);
  // Bumped when she saves a note, so the Notes list and count re-read.
  const [notesRefresh, setNotesRefresh] = useState(0);
  const [recentNotes, setRecentNotes] = useState<BriefNote[] | null>(null);
  const notesCount = recentNotes?.length ?? null;
  const today = useLocalDay();
  const dueCount = useMemo(() => brief(recentNotes ?? [], today)
    .filter(item => item.kind === "overdue" || item.kind === "today").length, [recentNotes, today]);
  const [configError, setConfigError] = useState<string | null>(null);
  const [ceceConfig, setCeceConfig] = useState<CeceConfigState | null>(null);
  const [memoryRevision, setMemoryRevision] = useState(0);

  const [workspaceSettings, setWorkspaceSettings] = useState<WorkspaceSettingsState | null>(null);
  // Credit saver, as the server applies it: chosen in settings, or on by itself while credits are low.
  const [saver, setSaver] = useState<{ active: boolean; reason: "chosen" | "low_balance" | null }>({
    active: false,
    reason: null,
  });
  const browserListeningOnly = saver.active || workspaceSettings?.settings.creditSaver === true;
  const saverActiveRef = useRef(false);
  saverActiveRef.current = browserListeningOnly;
  const listeningEngine = workspaceSettings?.settings.listeningEngine ?? "standard";
  useEffect(() => {
    // Streaming is paid listening: Credit saver uses the browser's own recognition instead.
    ceceSpeech.setListeningEngine(browserListeningOnly ? "standard" : listeningEngine);
  }, [listeningEngine, browserListeningOnly]);
  const speechLanguage = workspaceSettings?.settings.speechLanguage;
  useEffect(() => {
    // The server applies the language to uploads and streams; the browser's own recognition needs it here.
    ceceSpeech.setBrowserLang(speechLanguageProfile(speechLanguage).browserLang);
  }, [speechLanguage]);

  const [agentState, setAgentState] = useState<AgentState>(null);
  const [lookId, setLookId] = useState<LookId>(DEFAULT_LOOK);
  const [lookCue, setLookCue] = useState<CeceLookCue | null>(null);
  const [inConversation, setInConversation] = useState(false);
  const [caption, setCaption] = useState("");
  const [statusCue, setStatusCue] = useState("Tap the mic or type");
  const [wakeStatus, setWakeStatus] = useState<WakeWatchStatus>("off");
  const [onDeviceSpeech, setOnDeviceSpeech] = useState<OnDeviceSpeechStatus>("unavailable");
  const [micDevices, setMicDevices] = useState<
    Array<{ deviceId: string; label: string }>
  >([]);
  const [selectedMicId, setSelectedMicId] = useState("");
  const [whisperInput, setWhisperInput] = useState("");
  const draftVersion = useRef(0);
  const [draftError, setDraftError] = useState("");
  const [ephemeral, setEphemeral] = useState<EphemeralBanner | null>(null);
  const [history, setHistory] = useState<
    Array<{ role: "user" | "assistant"; content: string }>
  >([]);

  const captureMode = useRef<"off" | "local" | "browser" | "conversation" | "metered">("off");
  const greetingIndex = useRef(Math.floor(Math.random() * 5));
  const meteredAvailable = !browserListeningOnly && Boolean(ceceConfig?.hasOpenAiKey || ceceConfig?.voicebox.reachable);
  useEffect(() => {
    if (!chooseMic) return;
    const timeout = window.setTimeout(dismissMicPicker, 15000);
    const removeBack = onNativeBack(() => {
      dismissMicPicker();
      return true;
    });
    return () => {
      window.clearTimeout(timeout);
      removeBack();
    };
  }, [chooseMic, dismissMicPicker]);

  const listenSessionRef = useRef<ListenSession | null>(null);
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
  const noticesOpen = activeDrawer === "notifications";
  const notices = useOwnerNotifications(activeWorkspace.tenant.slug, viewer?.email, today, notesRefresh);
  useEffect(() => {
    if (noticesOpen && notices.current?.status === "denied") setActiveDrawer("none");
  }, [noticesOpen, notices.current?.status]);

  const assistantName = activeWorkspace.assistant.assistantName;
  const firstName = viewer?.fullName.trim().split(/\s+/)[0] || "there";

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


  // Voice and transcription requests are charged to the workspace on screen.
  useEffect(() => {
    ceceSpeech.setWorkspace(activeWorkspace.tenant.slug);
    return () => ceceSpeech.setWorkspace(null);
  }, [activeWorkspace.tenant.slug]);

  useEffect(() => {
    ceceSpeech.setServerSttAvailable(meteredAvailable);
  }, [meteredAvailable]);

  useEffect(() => {
    // Typed chat unlocks on submit. Merely typing a command needs no audio.
    const unlock = (event: Event) => {
      if (event.target instanceof Element && event.target.closest(".conversation-bar")) return;
      ceceSpeech.unlockAudio();
    };
    window.addEventListener("pointerdown", unlock, { once: true, passive: true });
    window.addEventListener("keydown", unlock, { once: true, passive: true });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  // Animate the green "Hey Cece" wake dot and Preferences mic bar at 60fps with zero React re-renders
  useEffect(() => {
    if (wakeStatus !== "listening" && activeDrawer !== "microphone") {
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
    if (activeDrawer !== "microphone") return;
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
      .then((res) => (res.ok ? (res.json() as Promise<{ notes?: BriefNote[] }>) : null))
      .then((data) => {
        if (!cancelled) setRecentNotes(data?.notes ?? null);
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
      facebook_messenger_connected: ["Page inbox connected", "Ask about recent messages or draft a reply."],
      facebook_messenger_missing: ["Messenger access is missing", "Choose a Page where you can manage messages."],
      facebook_messenger_unavailable: ["Messenger isn’t configured yet"],
      facebook_no_pages: ["Facebook connected, but no Page was shared", "Connect again and choose your Page."],
      facebook_declined: ["Facebook was not connected", "Access was not allowed."],
      facebook_expired: ["Facebook was not connected", "That took too long. Try again from Connections."],
      facebook_signed_out: ["Facebook was not connected", "Sign in again, then connect."],
      facebook_unavailable: ["Facebook Page is not available yet"],
      facebook_failed: ["Facebook was not connected", "Something went wrong. Try again from Connections."],
    };
    const [label, detail] = messages[outcome] ?? ["Connections updated"];
    const ok = ["google_connected", "facebook_connected", "facebook_messenger_connected"].includes(outcome);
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

  const executing = useRef(new Set<string>());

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

  const submitCard = useCallback(
    (card: GoogleCard, mode: "manual" | "automatic" | "check" | "cancel_auto") => {
      if (executing.current.has(card.id)) return;
      executing.current.add(card.id);
      const setState = (save: GoogleSave) => updateCard(card.id, (current) => {
        if (current.kind === "event") return { ...current, calendar: save, countdownUntil: undefined };
        if (current.kind === "send") return { ...current, gmail: save, countdownUntil: undefined };
        if (current.kind === "draft") return { ...current, gmail: save };
        return current;
      });
      setState({ state: "saving" });
      void submitGoogleCard(card, activeWorkspace.tenant.slug, mode)
        .then(setState)
        .finally(() => { executing.current.delete(card.id); });
    },
    [activeWorkspace.tenant.slug, updateCard],
  );

  const cancelCountdown = useCallback(
    (id: string) => {
      const timer = countdownTimers.current.get(id);
      if (timer === undefined) return;
      window.clearTimeout(timer);
      countdownTimers.current.delete(id);
      const card = cardsRef.current.find((item) => item.id === id);
      if (card?.kind === "send" || card?.kind === "event") submitCard(card, "cancel_auto");
    },
    [submitCard],
  );

  const cancelPending = useCallback(() => {
    for (const id of countdownTimers.current.keys()) cancelCountdown(id);
  }, [cancelCountdown]);

  const googleActions: GoogleCardActions = useMemo(
    () => ({
      connected: connections
        ? Boolean(connections.google.status?.connected && connections.google.status.status === "active")
        : null,
      openConnections: () => setActiveDrawer("connections"),
      cancelCountdown,
      submit: submitCard,
    }),
    [cancelCountdown, connections, submitCard],
  );
  const googleActionsRef = useRef(googleActions);
  useEffect(() => {
    googleActionsRef.current = googleActions;
  }, [googleActions]);

  /** Starts a card's countdown; when it ends without Undo, the action runs as if pressed. */
  const startCountdown = useCallback((card: Extract<ActionCard, { kind: "send" | "event" }>) => {
    const timer = window.setTimeout(() => {
      if (!countdownTimers.current.has(card.id)) return;
      countdownTimers.current.delete(card.id);
      const latest = cardsRef.current.find((c) => c.id === card.id);
      // Closed, undone or already done: nothing runs.
      if (!latest || !("countdownUntil" in latest) || !latest.countdownUntil) return;
      if (latest.kind === "send" && latest.gmail.state === "idle") googleActionsRef.current.submit(latest, "automatic");
      if (latest.kind === "event" && latest.calendar.state === "idle") googleActionsRef.current.submit(latest, "automatic");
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

  useEffect(() => {
    const root = document.documentElement;
    const previous = root.getAttribute("data-surface");
    try {
      const saved = localStorage.getItem(SURFACE_KEY);
      if (saved === "daylight" || saved === "evening") {
        root.setAttribute("data-surface", saved);
        setSurface(saved);
      }
    } catch {
      // Storage may be disabled; the theme still works for this visit.
    }
    return () => {
      if (previous === null) root.removeAttribute("data-surface");
      else root.setAttribute("data-surface", previous);
    };
  }, []);

  const applyTheme = useCallback(
    (next: SurfaceMode, originX?: number, originY?: number) => {
      runRadialViewTransition(
        () => {
          document.documentElement.setAttribute("data-surface", next);
          setSurface(next);
          try {
            localStorage.setItem(SURFACE_KEY, next);
          } catch {
            // Private browsing can block persistent preferences.
          }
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
      const seq = turnSeqRef.current;

      const handleStart = () => {
        if (seq !== turnSeqRef.current) return;
        setStatusCue(assistantName);
        setCaption(line);
        setAgentState("talking");
        opts.onAudioBegin?.();
        stopInterruptWatchRef.current?.();
        if (captureMode.current === "off" || document.hidden) return;
        stopInterruptWatchRef.current = ceceSpeech.watchForInterruption("speaking", () =>
          handleInterruptRef.current(),
        );
      };

      const handleEnd = () => {
        if (seq !== turnSeqRef.current) return;
        // She finished the reply, so the turn is closed and there is nothing left to interrupt.
        stopInterruptWatchRef.current?.();
        stopInterruptWatchRef.current = null;
        openTurnRef.current = null;
        if (opts.endConversation) {
          captureMode.current = "off";
          setInConversation(false);
          setAgentState(null);
          setStatusCue("Tap the mic or type");
          setCaption(opts.nextIdleCaption ?? "Tap the mic or type");
          return;
        }
        if (captureMode.current !== "off" && !document.hidden && (opts.forceListenAfter || stateRef.current.inConversation)) {
          startCommandListeningRef.current();
          return;
        }
        setAgentState(null);
        setStatusCue("Tap the mic or type");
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
        // A missing chat clip is a text reply. Never retry synthesis through a second paid request.
        muted: stateRef.current.muted || opts.preSynthesizedBase64 === "",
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
    setUsageView(null);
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
            if (action.autoSave && card.kind === "draft") googleActionsRef.current.submit(card, "automatic");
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

  const discardTurn = useCallback(() => {
    turnSeqRef.current += 1;
    chatAbortRef.current?.abort();
    chatAbortRef.current = null;
    openTurnRef.current = null;
    carriedTextRef.current = "";
    unclearTurnsRef.current = 0;
    stopInterruptWatchRef.current?.();
    stopInterruptWatchRef.current = null;
    listenSessionRef.current?.cancel();
    listenSessionRef.current = null;
    ceceSpeech.endConversation();
  }, []);

  const sendToCeceBrain = useCallback(
    // keepListening: reopen the microphone after her reply even though this turn was not spoken,
    // so tapping one of her suggestions does not end the conversation.
    async (userUtterance: string, fromVoice = false, keepListening = false, submittedVersion?: number) => {
      setChooseMic(false);
      const cleaned = normalizeCeceTranscript(userUtterance);
      // An empty voice result still has to be handled below, or she would stay stuck on "Listening".
      if (!cleaned && !fromVoice) return;

      // Siri-style silent wake: when user says "Hey Cece" alone, chime softly & listen immediately (never speak back!)
      const wakeParsed = parseWakeUtterance(cleaned);
      if (fromVoice && wakeParsed.matched && !wakeParsed.commandAfterWake) {
        if (captureMode.current === "off") {
          setAgentState(null);
          setStatusCue("Tap the mic or type");
          setCaption("Tap the mic and say your request.");
          return;
        }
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

      // Stop takes priority over the interrupted request. Undo locally before any network or audio delay.
      if (isCancelRequest(heardText)) {
        cancelPending();
        discardTurn();
      }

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
        if (captureMode.current !== "off" && unclearTurnsRef.current < 2) {
          cueMood("unsure", 1800);
          startCommandListeningRef.current();
          return;
        }
        unclearTurnsRef.current = 0;
        listenSessionRef.current?.cancel();
        captureMode.current = "off";
        setInConversation(false);
        setAgentState(null);
        setStatusCue("Tap the mic or type");
        setCaption("");
        return;
      }
      unclearTurnsRef.current = 0;

      // Private details are censored before the text is shown, sent or saved.
      // Overheard by voice, she also closes the mic and sends nothing. Typed on purpose, the censored text goes on.
      const scan = redactSensitive(carried && fromVoice ? `${carried} ${heardText}` : heardText);
      if (fromVoice && scan.kinds.length > 0) {
        listenSessionRef.current?.cancel();
        ceceSpeech.stop();
        captureMode.current = "off";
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
      chatAbortRef.current?.abort();
      const abort = new AbortController();
      chatAbortRef.current = abort;
      openTurnRef.current = { text: commandText, inHistory: false };
      stopInterruptWatchRef.current?.();
      stopInterruptWatchRef.current =
        captureMode.current !== "off" && !document.hidden && (fromVoice || stateRef.current.inConversation)
          ? ceceSpeech.watchForInterruption("thinking", () => handleInterruptRef.current())
          : null;

      try {
        // Only complete greetings qualify. Never swallow a request that begins with hello.
        if (fromVoice && /^(?:hi|hello|hey|hey there)(?:[\s,]+cece)?[!.,?\s]*$/i.test(commandText)) {
          const greetings = ["Hey! What's on your mind?", "Hi there. How's your day going?", "Hello! What can I help with?", "Hey, I'm here.", "Hi! What are we working on today?"];
          const reply = greetings[greetingIndex.current++ % greetings.length]!;
          await new Promise(resolve => window.setTimeout(resolve, 350 + Math.random() * 300));
          if (seq !== turnSeqRef.current || abort.signal.aborted || document.hidden) return;
          if (openTurnRef.current) openTurnRef.current.inHistory = true;
          setHistory(prev => [...prev.slice(-(CONVERSATION_MEMORY_MESSAGES - 2)),
            {role: "user", content: commandText}, {role: "assistant", content: reply}]);
          speakLine(reply, {forceListenAfter: true});
          return;
        }
        const turn = await requestChatTurn(
          JSON.stringify({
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
          abort.signal,
        );
        if (!turn || abort.signal.aborted || seq !== turnSeqRef.current) return;
        if (submittedVersion === draftVersion.current) setWhisperInput("");
        if (openTurnRef.current) openTurnRef.current.inHistory = true;
        // Usage is recorded just after the reply is sent, so the balance is read a moment later.
        window.setTimeout(() => void refreshCreditsRef.current(), 1500);
        if (turn.memoryChanged) setMemoryRevision((revision) => revision + 1);
        setHistory((prev) => [
          ...prev.slice(-(CONVERSATION_MEMORY_MESSAGES - 2)),
          { role: "user", content: commandText },
          { role: "assistant", content: turn.spokenReply },
        ]);

        // A finished conversation leaves only what she made; the log of what she did is cleared.
        if (turn.endConversation) setCards((prev) => prev.filter(isDeliverable));

        if (turn.actions.some((action) => action.type === "cancel_pending")) cancelPending();
        // Sync script reveal + app/theme actions to the exact millisecond audio begins!
        speakLine(turn.spokenReply, {
          nextIdleCaption: turn.spokenReply,
          endConversation: turn.endConversation,
          forceListenAfter: keepListening && !turn.endConversation,
          preSynthesizedBase64: turn.audioBase64 ?? "",
          voiceProvider: turn.voiceProvider,
          onAudioBegin: () => {
            if (turn.actions.length > 0) {
              executeActions(turn.actions);
            }
          },
        });
      } catch (error) {
        if (abort.signal.aborted || seq !== turnSeqRef.current) return;
        if (error instanceof ChatSizeError && submittedVersion !== undefined) {
          stopInterruptWatchRef.current?.();
          stopInterruptWatchRef.current = null;
          openTurnRef.current = null;
          setAgentState(null);
          setStatusCue("Tap the mic or type");
          setCaption("Message too long.");
          if (submittedVersion === draftVersion.current) setDraftError(error.message);
          return;
        }
        speakLine("I hit a snag. Try that again.", {
          nextIdleCaption: "Tap the mic or type",
        });
      }
    },
    [
      activeWorkspace.preferences,
      activeWorkspace.tenant.name,
      activeWorkspace.tenant.slug,
      assistantName,
      cancelPending,
      discardTurn,
      executeActions,
      firstName,
      speakLine,
    ],
  );

  sendToCeceBrainRef.current = sendToCeceBrain;

  const startCommandListening = useCallback(() => {
    if (captureMode.current === "off" || document.hidden) return;
    // Once she is listening, the interruption detector has done its job; left on, it would restart her.
    stopInterruptWatchRef.current?.();
    stopInterruptWatchRef.current = null;
    ceceSpeech.stop();
    setAgentState("listening");
    setStatusCue("Listening…");
    setCaption("");

    const preferServer = captureMode.current === "metered" && !saverActiveRef.current;
    listenSessionRef.current?.cancel();
    let ended = false;
    let session: ListenSession;
    session = ceceSpeech.listen({
      conversation: captureMode.current === "conversation" || captureMode.current === "local",
      silenceTimeoutMs: captureMode.current === "conversation" ? 15000 : 7500,
      preferServerTranscribe: preferServer,
      allowServerFallback: preferServer,
      localOnly: captureMode.current === "local",
      onInterim: (partial) =>
        setCaption(redactSensitive(normalizeCeceTranscript(partial)).redacted),
      onFinal: (finalText) => {
        if (captureMode.current === "off" || document.hidden) return;
        if (captureMode.current === "browser" || captureMode.current === "metered") {
          captureMode.current = "off";
          setInConversation(false);
        }
        void sendToCeceBrainRef.current(finalText, true, captureMode.current !== "off");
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
        captureMode.current = "off";
        setInConversation(false);
        setAgentState(null);
        setStatusCue("Tap the mic or type");
        setCaption("");
      },
      onError: (reason) => {
        captureMode.current = "off";
        setInConversation(false);
        setAgentState(null);
        setStatusCue("Voice paused");
        if (reason === "local_unavailable") {
          setOnDeviceSpeech("unavailable");
          setCaption("On-device speech unavailable. Tap the mic for other options or type.");
        } else if (reason === "needs_stt_provider" || reason === "mic_unsupported") {
          setCaption(`Voice is unavailable here. Type to ${assistantName} instead.`);
        } else if (reason === "out_of_credits") {
          window.location.reload();
        } else if (reason === "listening_limit") {
          setCaption(`Paid listening is off (Credit saver, or credits are low). Try again or type to ${assistantName}.`);
        } else if (reason === "mic_denied") {
          setCaption("Allow microphone access in your device or browser settings, then tap the mic.");
        } else if (reason === "mic_missing") {
          setCaption("No microphone found. Connect one or select another in Settings.");
        } else if (reason === "mic_busy") {
          setCaption("The microphone is busy. Close other audio apps and tap the mic again.");
        } else if (reason === "mic_needs_gesture") {
          setCaption("Tap the mic again to enable audio.");
        } else {
          setCaption(`I couldn't hear that. Tap the mic to retry or type to ${assistantName}.`);
        }
      },
      onEnd: () => {
        ended = true;
        // A final transcript can start the next listen before the old one reports its end.
        if (listenSessionRef.current === session) listenSessionRef.current = null;
      },
    });
    if (!ended) listenSessionRef.current = session;
  }, [assistantName]);

  startCommandListeningRef.current = startCommandListening;

  const clearVoiceTurn = useCallback(() => {
    captureMode.current = "off";
    setChooseMic(false);
    discardTurn();
    setInConversation(false);
    setAgentState(null);
    setStatusCue("Mic off");
    setCaption("Tap the mic or type.");
  }, [discardTurn]);

  const handleEndConversation = useCallback(() => {
    ceceSpeech.suspendCapture();
    clearVoiceTurn();
  }, [clearVoiceTurn]);

  // Put a limit on the whole conversation as well as each individual utterance.
  useEffect(() => {
    if (!inConversation) return;
    const deadline = window.setTimeout(handleEndConversation, 5 * 60_000);
    return () => window.clearTimeout(deadline);
  }, [inConversation, handleEndConversation]);

  // Changing theme or layout must not rearm capture.
  useEffect(() => {
    ceceSpeech.configureWakeWord({
      onHeardWithoutWake: () => {
        // Never put nearby conversations on screen.
        setCaption('Say "Hey Cece" before your request.');
      },
      onWakeInterim: () => {
        setStatusCue(`Heard "Hey Cece"…`);
      },
      onWakeTriggered: (commandAfterWake) => {
        if (document.hidden) return;
        captureMode.current = "local";
        setChooseMic(false);
        setInConversation(true);
        if (commandAfterWake) {
          void sendToCeceBrainRef.current(`Hey Cece ${commandAfterWake}`, true);
        } else {
          void sendToCeceBrainRef.current("Hey Cece", true);
        }
      },
      onStatusChange: (st) => {
        setWakeStatus(st);
        if (st === "unsupported") {
          setOnDeviceSpeech("unavailable");
          setCaption("On-device wake unavailable. Tap the mic for push-to-talk or type instead.");
        }
        if (st !== "paused") setStatusCue((cue) => cue.startsWith("Heard ") ? "Tap the mic or type" : cue);
      },
    });

    ceceSpeech.setWakeWordEnabled(false);
    const unbind = ceceSpeech.bindCaptureLifecycle(clearVoiceTurn);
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
      if (typeof unbind === "function") unbind();
      discardTurn();
    };
  }, [discardTurn, clearVoiceTurn]);

  // The user started speaking while she was thinking or talking: stop, drop the unfinished
  // reply, and listen. Their earlier words are carried over so the whole thought is answered once.
  const handleInterrupt = useCallback(() => {
    if (captureMode.current === "off" || document.hidden) return;
    const open = openTurnRef.current;
    discardTurn();
    if (open) {
      carriedTextRef.current = open.text;
      if (open.inHistory) setHistory((prev) => prev.slice(0, -2));
    }
    setInConversation(true);
    startCommandListeningRef.current();
  }, [discardTurn]);
  handleInterruptRef.current = handleInterrupt;

  const voiceKey = `cece:mic:v2:${JSON.stringify([activeWorkspace.tenant.slug, viewer?.email ?? "guest"])}`;
  const startMic = (mode: "local" | "browser" | "conversation" | "metered") => {
    if (mode === "metered" && (!meteredAvailable || saverActiveRef.current)) return;
    if (!ceceSpeech.armCapture()) return;
    try {
      // A single paid request is never standing permission to spend credits.
      if (mode !== "metered") localStorage.setItem(voiceKey, mode);
    } catch { /* Private browsing may block storage. */ }
    discardTurn();
    setChooseMic(false);
    captureMode.current = mode;
    ceceSpeech.unlockAudio();
    setInConversation(true);
    ceceSpeech.playWakeChime(muted);
    startCommandListening();
  };

  const handleOrbOrMicTap = () => {
    if (chooseMic) return dismissMicPicker();
    if (agentState === "listening") {
      listenSessionRef.current?.stop();
      return;
    }
    if (captureMode.current !== "off") return handleInterrupt();
    try {
      const saved = localStorage.getItem(voiceKey);
      if (saved === "browser" || saved === "conversation" || (saved === "local" && wakeAvailable)) return startMic(saved);
    } catch { /* Ask rather than assume consent. */ }
    micTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setChooseMic(true);
  };

  // Calls from Cece (CeceCall.tsx): answering one starts a conversation with her opening line.
  const beginCallConversation = useCallback(
    (opener: string) => {
      // Native answer notifications can arrive well after a page was hidden.
      if (document.hidden || ceceSpeech.captureSuspended) return;
      captureMode.current = onDeviceSpeech === "available" ? "local" : "off";
      ceceSpeech.unlockAudio();
      setInConversation(captureMode.current === "local");
      setHistory((prev) => [...prev.slice(-(CONVERSATION_MEMORY_MESSAGES - 1)), { role: "assistant", content: opener }]);
      speakLine(opener, { forceListenAfter: true, nextIdleCaption: opener });
    },
    [speakLine, onDeviceSpeech],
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
            closeDesk();
            return true;
          }),
    [activeDrawer, closeDesk],
  );

  const command = businessCommand(whisperInput);
  const slashMatches = useMemo(
    () =>
      filterSlashCommands(whisperInput, {
        leadsReady: notices.current?.status === "ready",
        hasCredits: creditsLeft !== null,
      }),
    [whisperInput, notices.current?.status, creditsLeft],
  );
  const exactStudioSlash = useMemo(
    () =>
      matchExactStudioSlash(whisperInput, {
        leadsReady: notices.current?.status === "ready",
        hasCredits: creditsLeft !== null,
      }),
    [whisperInput, notices.current?.status, creditsLeft],
  );

  const handleWhisperSubmit = useCallback(
    (e: FormEvent) => {
      e.preventDefault();
      const text = whisperInput.trim();
      if (!text) return;
      if (text.length > TURN_LIMITS.messageChars) {
        setDraftError(new ChatSizeError().message);
        return;
      }
      setDraftError("");
      setChooseMic(false);
      if (exactStudioSlash !== null || command) {
        if (chatAbortRef.current) clearVoiceTurn();
        setWhisperInput("");
        setActiveDrawer(exactStudioSlash ?? command!);
        return;
      }
      ceceSpeech.unlockAudio();
      void sendToCeceBrain(text, false, false, draftVersion.current);
    },
    [clearVoiceTurn, command, exactStudioSlash, sendToCeceBrain, whisperInput],
  );


  const themeVars = toBrandingCssVariables({
    primaryColor: activeWorkspace.branding.primaryColor,
    accentColor: activeWorkspace.branding.accentColor,
  }) as CSSProperties;

  // Stable, so her draw loop is not handed a new function on every render.
  const getVoiceLevel = useCallback(() => ceceSpeech.getOutputVolume(), []);

  const wakeActive = wakeStatus === "listening" || wakeStatus === "paused";
  const wakeAvailable = onDeviceSpeech === "available";
  const wakeLabel = wakeActive
    ? "Wake on"
    : !wakeAvailable
      ? "Wake off"
      : wakeStatus === "blocked"
        ? "Mic blocked"
        : '"Hey Cece"';

  const stopMicButton = (wakeActive || inConversation || agentState === "listening") && (
    <button
      type="button"
      className="wake-pill"
      style={{ minHeight: 40, flexShrink: 0, color: "var(--ink)" }}
      onClick={handleEndConversation}
    >
      Stop mic
    </button>
  );

  const splitActive = workspaceLens !== "none";
  const isOpsLens =
    activeDrawer === "boards" ||
    activeDrawer === "tasks" ||
    activeDrawer === "reports";
  const isNotesLens =
    activeDrawer === "notes" ||
    activeDrawer === "brief" ||
    activeDrawer === "strategy";


  const toggleLens = (lens: StudioLens) => {
    setActiveDrawer(workspaceLens === lens ? "none" : lens);
  };

  const composer = useRef<HTMLInputElement>(null);
  const atRest = !agentState && !inConversation && !wakeActive;
  // Picking a microphone overlays the current stage. Only starting a turn changes its layout.
  const quietStage =
    atRest &&
    !cards.length &&
    !ephemeral &&
    (statusCue === "Tap the mic or type" || statusCue === "Mic off") &&
    (!caption || /^Tap the mic or type\.?$/.test(caption));
  const welcome = quietStage && !splitActive;
  const greeting = firstName !== "there" && firstName.length <= 18
    ? <>How can I help, <em>{firstName}?</em></>
    : <>How can I help <em>today?</em></>;

  // Starters are just editable text. Only the existing submit path can run a turn.
  const prepareMessage = (text: string) => {
    if (whisperInput) return;
    draftVersion.current += 1;
    setDraftError("");
    setWhisperInput(text);
    composer.current?.focus();
  };

  const renderCoreAssistant = (compactPerch: boolean) => (
    <div className={compactPerch ? "cece-core cece-core-perch" : "cece-core"}>
      <div className="cece-cue-row" aria-live="polite">
        <ShimmeringText
          text={
            statusCue === "Tap the mic or type" || statusCue === "Mic off"
              ? wakeActive
                ? 'Listening for "Hey Cece" on device'
                : compactPerch
                  ? `${assistantName} is ready`
                  : "Mic off"
              : statusCue
          }
          duration={agentState === "thinking" || agentState === "listening" ? 1.5 : 2.6}
          color="var(--ink-tertiary)"
          shimmerColor="var(--ink)"
          className="cece-shimmer-cue"
        />
      </div>

      <div className="cece-orb-stage">
        {!compactPerch && (
          <SettingsWaves
            state={agentState === "ringing" ? "listening" : (agentState ?? "idle")}
            accent={activeWorkspace.branding.accentColor}
            light={surface === "daylight"}
          />
        )}
        <CeceLook
          look={lookId}
          state={agentState ?? "idle"}
          primaryColor={activeWorkspace.branding.primaryColor}
          accentColor={activeWorkspace.branding.accentColor}
          light={surface === "daylight"}
          getLevel={getVoiceLevel}
          cue={lookCue}
          greet
          size={compactPerch ? 204 : 340}
          ariaLabel={
            agentState === "listening"
              ? "Finish voice input"
              : `Talk to ${assistantName}`
          }
          onClick={handleOrbOrMicTap}
        />
      </div>

      <div className="cece-caption-slot" aria-live="polite">
        <AnimatePresence mode="wait">
          <motion.p
            key={welcome ? "welcome" : caption}
            className="cece-caption"
            initial={reduceMotion ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduceMotion ? undefined : { opacity: 0, y: -6 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          >
            {welcome ? greeting : caption}
          </motion.p>
        </AnimatePresence>
        {welcome && <p className="welcome-hint">Speak to {assistantName} or type a message.</p>}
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
          height={compactPerch ? 24 : 32}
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
              initial={reduceMotion ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduceMotion ? undefined : { opacity: 0, y: 4 }}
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

  const renderDesk = (lens: Exclude<StudioLens, "none">, settings = false) => (
    <StudioDesk
      activeLens={lens}
      onSelectLens={(next) => setActiveDrawer(next)}
      surface={surface}
      onTheme={applyTheme}
      onClose={closeDesk}
      returnLabel={workspaceLens === "none" ? "Back to chat" : "Back to workspace"}
      cards={cards}
      notice={
        settings && ephemeral ? (
          <span className="settings-notice" role="status">
            {ephemeral.url ? (
              <a href={ephemeral.url} target="_blank" rel="noopener noreferrer">
                {ephemeral.label} ↗
              </a>
            ) : (
              ephemeral.label
            )}
          </span>
        ) : null
      }
      pendingCards={
        settings
          ? cards.map((card) =>
              (card.kind === "send" || card.kind === "event") && card.countdownUntil ? (
                <div key={card.id} className="settings-pending">
                  <strong>
                    {card.kind === "send" ? `Email: ${card.subject || card.to}` : `Calendar: ${card.title}`}
                  </strong>
                  <Countdown
                    until={card.countdownUntil}
                    verb={card.kind === "send" ? "Sending" : "Adding"}
                    onUndo={() => cancelCountdown(card.id)}
                  />
                </div>
              ) : null,
            )
          : null
      }
      onAskCece={(prompt) => {
        ceceSpeech.unlockAudio();
        void sendToCeceBrain(prompt, false);
      }}
      activeWorkspace={activeWorkspace}
      assistantName={assistantName}
      firstName={firstName}
      today={today}
      viewer={viewer}
      creditsLeft={creditsLeft}
      notices={notices}
      selectedLead={selectedLead}
      onSelectLead={setSelectedLead}
      pendingReport={pendingReport}
      onSetPendingReport={setPendingReport}
      deskBodyRef={settings ? settingsBodyRef : deskBodyRef}
      stopMicButton={stopMicButton}
      usageView={usageView}
      usageError={usageError}
      saver={saver}
      workspaceSettings={workspaceSettings}
      ceceConfig={ceceConfig}
      configError={configError}
      browserListeningOnly={browserListeningOnly}
      listeningEngine={listeningEngine}
      saveWorkspacePatch={saveWorkspacePatch}
      showBanner={showBanner}
      speakLine={speakLine}
      expandedCard={expandedCard}
      googleActions={googleActions}
      connections={connections}
      refreshConnections={refreshConnections}
      notesRefresh={notesRefresh}
      onNotesLoaded={setRecentNotes}
      memoryRevision={memoryRevision}
      selectedMicId={selectedMicId}
      onSelectMicId={setSelectedMicId}
      onChangeMicMode={() => {
        if (captureMode.current !== "off") handleEndConversation();
        setActiveDrawer("none");
        micTrigger.current = settingsTrigger.current;
        setChooseMic(true);
      }}
      micDevices={micDevices}
      micMeterBarRef={micMeterBarRef}
      wakeAvailable={wakeAvailable}
      onDeviceSpeech={onDeviceSpeech}
      onSetOnDeviceSpeech={setOnDeviceSpeech}
      lookId={lookId}
      chooseLook={chooseLook}
      updateActiveWorkspace={updateActiveWorkspace}
    />
  );

  return (
    <div
      className="voice-stage"
      data-split={splitActive}
      data-quiet={quietStage}
      data-choosing-mic={chooseMic}
      onPointerDownCapture={(event) => {
        if (
          chooseMic &&
          event.target instanceof Element &&
          !event.target.closest(".mic-mode-popover, .orb-button, .conv-mic-btn")
        ) {
          setChooseMic(false);
        }
      }}
      data-configuring={isStudioLens}
      data-welcome={welcome}
      data-resting={atRest}
      style={themeVars}
    >
      <header className="voice-topbar">
        <div className="topbar-brand-cluster">
          <Link
            href="/"
            className="home-back-pill studio-wordmark"
            aria-label="CeCortex home"
            title="CeCortex Home"
          >
            <WorkspaceBrand />
          </Link>
          <span className="native-wordmark studio-wordmark">
            <WorkspaceBrand />
          </span>
          <span className="workspace-identity" title={activeWorkspace.tenant.name}>
            {activeWorkspace.tenant.name}
          </span>
          {dueCount > 0 && !notices.current?.feed ? (
            <button
              type="button"
              className="brief-alert-chip"
              onClick={() => setActiveDrawer("brief")}
              aria-live="polite"
            >
              {dueCount} due
            </button>
          ) : null}
        </div>

        <nav ref={ribbon} className="lens-ribbon" aria-label="Workspace lenses">
          <button
            type="button"
            className="lens-pill"
            data-active={activeDrawer === "none"}
            onClick={() => setActiveDrawer("none")}
          >
            <OpenAiSparkIcon size={15} />
            <span>Chat</span>
          </button>
          <button
            type="button"
            className="lens-pill"
            aria-label="Open today"
            data-active={activeDrawer === "today"}
            onClick={() => toggleLens("today")}
          >
            <WorkspaceIcon name="today" size={16} />
            <span>Today</span>
          </button>
          <button
            type="button"
            data-active={isOpsLens}
            className="lens-pill"
            onClick={() => toggleLens("boards")}
          >
            <WorkspaceIcon name="boards" size={16} />
            <span>Boards</span>
          </button>
          {notices.current?.status === "ready" ? (
            <button
              type="button"
              className="lens-pill"
              data-active={activeDrawer === "leads"}
              onClick={() => toggleLens("leads")}
            >
              <WorkspaceIcon name="leads" size={16} />
              <span>Leads</span>
            </button>
          ) : null}
          <button
            type="button"
            className="lens-pill calendar-link"
            aria-label="Open calendar"
            data-active={activeDrawer === "calendar"}
            onClick={() => toggleLens("calendar")}
          >
            <WorkspaceIcon name="calendar" size={16} />
            <span>Calendar</span>
          </button>
          <button
            type="button"
            className="lens-pill"
            data-active={isNotesLens}
            onClick={() => toggleLens("notes")}
          >
            <WorkspaceIcon name="notes" size={16} />
            <span>
              Notes{notesCount !== null && <span className="notes-total"> ({notesCount})</span>}
            </span>
          </button>
          <button
            type="button"
            className="lens-pill"
            data-active={activeDrawer === "memory"}
            onClick={() => toggleLens("memory")}
          >
            <LedgerIcon size={16} />
            <span>Memory</span>
          </button>
        </nav>

        <div className="workspace-utilities">
          {creditsLeft !== null && !viewer?.isAdmin && (
            <button type="button" className="workspace-balance" onClick={() => setActiveDrawer("usage")}>
              {creditsLeft.toLocaleString("en-PH")} credits
            </button>
          )}
          <button
            type="button"
            className="wake-pill wake-pill-top"
            aria-label={wakeAvailable ? wakeLabel : "Open microphone settings"}
            data-status={wakeStatus}
            onClick={() => {
              if (wakeActive) return handleEndConversation();
              if (!wakeAvailable) {
                setActiveDrawer("microphone");
                setCaption(
                  "On-device wake unavailable. Tap the mic to talk or type instead.",
                );
                return;
              }
              if (ceceSpeech.armCapture()) ceceSpeech.setWakeWordEnabled(true);
            }}
            title={
              wakeAvailable
                ? 'Hands-free "Hey Cece" on device'
                : "Open mic and wake settings"
            }
          >
            <span ref={wakeDotRef} className="wake-dot" aria-hidden="true" />
            <span>{wakeLabel}</span>
          </button>

          <button
            type="button"
            className="workspace-sound"
            title={muted ? "Unmute voice" : "Mute voice"}
            aria-label={muted ? "Unmute voice" : "Mute voice"}
            onClick={() => {
              if (!muted) ceceSpeech.stop();
              setMuted((m) => !m);
            }}
          >
            {muted ? <VolumeMuteIcon size={17} /> : <VolumeOnIcon size={17} />}
          </button>

          <NoticeButton
            buttonRef={notificationTrigger}
            center={notices}
            open={noticesOpen}
            onClick={() => toggleLens("notifications")}
          />
          <button
            ref={settingsTrigger}
            type="button"
            className="workspace-sound settings-trigger"
            title="Settings"
            aria-label="Settings"
            aria-expanded={isStudioLens}
            aria-controls={isStudioLens ? "workspace-settings" : undefined}
            onClick={() => {
              if (isStudioLens) return closeDesk();
              setActiveDrawer("settings");
            }}
          >
            <SlidersIcon size={18} />
            <span>Settings</span>
            {creditsLeft !== null &&
            creditsLeft < LOW_BALANCE_SAVER_CREDITS &&
            !viewer?.isAdmin ? (
              <i className="lens-low-dot" aria-hidden="true" />
            ) : null}
          </button>
        </div>
      </header>

      {activeCall ? (
        <CallBar call={activeCall} assistantName={assistantName} onHangUp={hangUp} />
      ) : null}

      {/* Living Co-Presence Spatial Stage: Pure Center Stage OR Side-by-Side Co-Pilot Studio */}
      <main className="cece-main">
        {splitActive ? (
          <div className="studio-workspace" data-split="true">
            <aside
              className="cece-perch"
              aria-label={`${assistantName} live companion`}
            >
              {renderCoreAssistant(true)}

              {cards.length > 0 && (
                <div className="perch-cards">
                  <ActionCardColumn
                    side="right"
                    cards={cards}
                    assistantName={assistantName}
                    onDismiss={dismissCard}
                    onExpand={expandCard}
                    onOpenNotes={() => setActiveDrawer("notes")}
                    google={googleActions}
                  />
                </div>
              )}
            </aside>

            {renderDesk(workspaceLens)}
          </div>
        ) : (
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
            {renderCoreAssistant(false)}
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
        )}
      </main>

      {/* Always-Accessible Conversation & Slash-Command Dock */}
      <footer className="conversation-dock-wrap">
        {chooseMic ? (
          <MicModePopover
            wakeAvailable={wakeAvailable}
            meteredAvailable={meteredAvailable}
            onStart={startMic}
            onCancel={dismissMicPicker}
          />
        ) : (
          <SlashCommandPalette
            items={slashMatches}
            onSelect={(item) => {
              if (chatAbortRef.current) clearVoiceTurn();
              setDraftError("");
              setWhisperInput("");
              setActiveDrawer(item.lens);
            }}
          />
        )}

        {draftError && !chooseMic && (
          <div className="conv-draft-error" role="alert" id="conv-draft-error">{draftError}</div>
        )}
        <form className="conversation-bar" onSubmit={handleWhisperSubmit}>
          <button
            type="button"
            className="conv-mic-btn"
            data-listening={agentState === "listening"}
            onClick={handleOrbOrMicTap}
            aria-label={
              agentState === "listening"
                ? "Finish voice input"
                : `Talk to ${assistantName}`
            }
          >
            <MicIcon size={18} />
          </button>

          {stopMicButton}
          <input
            type="text"
            ref={composer}
            className="conv-input"
            value={whisperInput}
            aria-invalid={Boolean(draftError)}
            aria-describedby={draftError && !chooseMic ? "conv-draft-error" : undefined}
            onChange={(e) => {
              draftVersion.current += 1;
              setDraftError("");
              setWhisperInput(e.target.value);
            }}
            placeholder={
              splitActive
                ? `Ask ${assistantName} or type /`
                : `Message ${assistantName} or type /`
            }
            aria-description="Enter / for free workspace commands."
            aria-label={`Talk or send a message to ${assistantName}`}
          />

          {whisperInput.trim().length > 0 ? (
            <button
              type="submit"
              className="conv-send-btn"
              aria-label={
                exactStudioSlash !== null || command
                  ? "Open local command"
                  : `Send message to ${assistantName}`
              }
            >
              {exactStudioSlash !== null || command ? "Open" : "Send"}
            </button>
          ) : inConversation ? null : (
            <CallsControl
              tenantSlug={activeWorkspace.tenant.slug}
              assistantName={assistantName}
              preferences={activeWorkspace.preferences}
              isAdmin={Boolean(viewer?.isAdmin)}
              onTalkHere={handleOrbOrMicTap}
            />
          )}
        </form>
        {quietStage && !whisperInput && (
          <div className="chat-starters" role="group" aria-label="Start a message">
            <button type="button" onClick={() => prepareMessage("Draft an email to ")}>
              <svg aria-hidden="true" width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.75">
                <rect x="2" y="4" width="16" height="12" rx="2.5" />
                <path d="m3 6 7 5 7-5" />
              </svg>
              Draft email
            </button>
            <button type="button" onClick={() => prepareMessage("Plan a meeting with ")}>
              <WorkspaceIcon name="calendar" size={17} />
              Plan a meeting
            </button>
            <button type="button" onClick={() => prepareMessage("Take a note: ")}>
              <WorkspaceIcon name="notes" size={17} />
              Take a note
            </button>
          </div>
        )}
      </footer>
      {settingsLens && settingsLens !== "none" && renderDesk(settingsLens, true)}
    </div>
  );
}

"use client";

import { safeBrowserTarget } from "@cecortex/domain";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { BuyerId, CeceAppContextPayload, CeceClientAction, CeceMemoryItem } from "../../lib/ceceActions";
import { createDemoInquiries, type CeceInquiry } from "../../lib/ceceInquiries";
import { DEFAULT_LOOK, isLookId, LOOK_STORAGE_KEY, LOOKS, type LookId, type MoodId } from "../../lib/ceceLooks";
import type { WorkspaceSnapshot } from "../../lib/loadWorkspaces";
import {
  canOpenAppSettings,
  checkMicPermission,
  openAppSettings,
  requestMicPermission,
  type MicPermission,
} from "../../lib/micPermission";
import { ceceSpeech } from "../../lib/speechEngine";
import { useCeceConversation } from "../../lib/useCeceConversation";
import { AppUpdateSettings } from "../AppUpdateSettings";
import { CeceLook, type CeceLookCue } from "../CeceLook";
import { CheckIcon, CloseIcon, MicIcon, SlidersIcon, VolumeMuteIcon, VolumeOnIcon } from "../icons";
import "./CeceMobileApp.css";

const ONBOARDED_KEY = "cece-mobile-onboarded";
const MUTED_KEY = "cece-mobile-muted";
const WAKE_KEY = "cece-mobile-wake";

interface ServerConfig {
  hasOpenAiKey: boolean;
  voice: string;
  ttsProvider: string;
  voicebox: { reachable: boolean };
}

type SheetId = "inquiry" | "settings" | "memory" | "mic";

function readFlag(key: string, fallback: boolean): boolean {
  try {
    const value = window.localStorage.getItem(key);
    return value === null ? fallback : value === "1";
  } catch {
    return fallback;
  }
}

function writeFlag(key: string, value: boolean): void {
  try {
    window.localStorage.setItem(key, value ? "1" : "0");
  } catch {
    // Private mode: the choice holds for this visit only.
  }
}

const firstNameOf = (workspace: WorkspaceSnapshot | undefined): string =>
  workspace?.members[0]?.profile.fullName.split(" ")[0] ?? "there";

function isNativeApp(): boolean {
  const capacitor = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return Boolean(capacitor?.isNativePlatform?.());
}

/**
 * Cece on a phone: the screen of the Android and iOS apps, and of /mobile in a phone browser.
 * Built for touch and any screen size rather than as a copy of the desktop console. Voice
 * behaviour is shared with the console through useCeceConversation.
 */
export function CeceMobileApp({ workspaces }: { workspaces: WorkspaceSnapshot[] }) {
  const [workspaceIndex, setWorkspaceIndex] = useState(0);
  const workspace = workspaces[workspaceIndex] ?? workspaces[0];
  const firstName = firstNameOf(workspace);

  const [inquiries, setInquiries] = useState<CeceInquiry[]>(() => createDemoInquiries(firstNameOf(workspaces[0])));
  const [activeInquiryId, setActiveInquiryId] = useState<BuyerId>("carlo");
  const [memories, setMemories] = useState<CeceMemoryItem[]>([]);
  const [config, setConfig] = useState<ServerConfig | null>(null);

  const [hydrated, setHydrated] = useState(false);
  const [onboarded, setOnboarded] = useState(true);
  const [muted, setMuted] = useState(false);
  const [wakeEnabled, setWakeEnabled] = useState(false);
  const [lookId, setLookId] = useState<LookId>(DEFAULT_LOOK);
  const [cue, setCue] = useState<CeceLookCue | null>(null);
  const [mic, setMic] = useState<MicPermission>("prompt");
  const [sheets, setSheets] = useState<SheetId[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [draft, setDraft] = useState("");

  const stageRef = useRef<HTMLDivElement>(null);
  const [lookSize, setLookSize] = useState(220);

  // Settings kept on this device. Read after mount so the server render and first paint agree.
  useEffect(() => {
    setOnboarded(readFlag(ONBOARDED_KEY, false));
    setMuted(readFlag(MUTED_KEY, false));
    setWakeEnabled(readFlag(WAKE_KEY, false));
    try {
      const stored = window.localStorage.getItem(LOOK_STORAGE_KEY);
      if (isLookId(stored)) setLookId(stored);
    } catch {
      // Default look.
    }
    void checkMicPermission().then(setMic);
    setHydrated(true);
  }, []);

  // Coming back from the system settings page: the microphone may have been allowed there.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") void checkMicPermission().then(setMic);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/cece/config", { cache: "no-store" })
      .then((res) => (res.ok ? (res.json() as Promise<ServerConfig>) : null))
      .then((data) => {
        if (!cancelled && data) setConfig(data);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const tenantSlug = workspace?.tenant.slug ?? "";

  // Voice and transcription requests are charged to the workspace on screen.
  useEffect(() => {
    ceceSpeech.setWorkspace(tenantSlug || null);
    return () => ceceSpeech.setWorkspace(null);
  }, [tenantSlug]);
  const loadMemories = useCallback(async () => {
    if (!tenantSlug) return;
    try {
      const res = await fetch(`/api/cece/memory?tenantId=${encodeURIComponent(tenantSlug)}`, { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { facts?: CeceMemoryItem[] };
      setMemories(Array.isArray(data.facts) ? data.facts : []);
    } catch {
      // Shown as empty; the next turn brings the list back.
    }
  }, [tenantSlug]);
  useEffect(() => {
    void loadMemories();
  }, [loadMemories]);

  // Cece's size follows the space she has: phones small and large, tablets, landscape.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const fit = () => {
      const { width, height } = stage.getBoundingClientRect();
      const size = Math.round(Math.min(width * 0.8, height * 0.68, 400));
      setLookSize(Math.max(112, size));
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [hydrated]);

  const showToast = useCallback((text: string) => setToast(text), []);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const cueMood = useCallback((mood: MoodId, ms?: number) => {
    setCue((prev) => ({ mood, ms, key: (prev?.key ?? 0) + 1 }));
  }, []);

  const openSheet = useCallback((id: SheetId) => {
    setSheets((prev) => (prev.includes(id) ? prev : [...prev, id]));
  }, []);
  /** Called by a sheet once its history entry is gone. */
  const removeSheet = useCallback((id: SheetId) => {
    setSheets((prev) => prev.filter((s) => s !== id));
  }, []);
  /** Closes sheets from code by going back through their history entries, as the back gesture does. */
  const closeSheets = useCallback((ids: SheetId[] | "all") => {
    const open = (window.history.state as { ceceSheets?: string[] } | null)?.ceceSheets ?? [];
    const firstToClose = open.findIndex((s) => ids === "all" || ids.includes(s as SheetId));
    if (firstToClose === -1) return;
    window.history.go(-(open.length - firstToClose));
  }, []);
  const closeSheet = useCallback((id: SheetId) => closeSheets([id]), [closeSheets]);

  const chooseLook = useCallback((id: LookId) => {
    setLookId(id);
    try {
      window.localStorage.setItem(LOOK_STORAGE_KEY, id);
    } catch {
      // Applied for this visit only.
    }
  }, []);

  const inquiriesRef = useRef(inquiries);
  inquiriesRef.current = inquiries;
  const activeInquiryRef = useRef(activeInquiryId);
  activeInquiryRef.current = activeInquiryId;

  const setInquiryStatus = useCallback((id: BuyerId, status: CeceInquiry["status"]) => {
    setInquiries((prev) => prev.map((item) => (item.id === id ? { ...item, status } : item)));
  }, []);

  const applyActions = useCallback(
    (actions: CeceClientAction[]) => {
      for (const action of actions) {
        switch (action.type) {
          case "set_look":
            chooseLook(action.look);
            break;
          case "set_drawer":
            if (action.drawer === "memory") openSheet("memory");
            else if (action.drawer === "settings" || action.drawer === "openai") openSheet("settings");
            else closeSheets("all");
            break;
          case "memory_action":
            if (action.operation === "open_drawer") openSheet("memory");
            else if (action.operation === "remember") showToast(`Remembered · ${action.clientName || "Note"}`);
            else showToast(`Memory updated · ${action.clientName || "Note"}`);
            break;
          case "update_pref":
            if (action.muted !== undefined) {
              setMuted(action.muted);
              writeFlag(MUTED_KEY, action.muted);
            }
            break;
          case "switch_workspace":
            setWorkspaceIndex((i) => (workspaces.length > 0 ? (i + 1) % workspaces.length : 0));
            break;
          case "lead_action":
          case "call_action": {
            const id = action.buyerId ?? activeInquiryRef.current;
            const target = inquiriesRef.current.find((item) => item.id === id);
            setActiveInquiryId(id);
            if (action.type === "lead_action" && action.operation === "approve") {
              setInquiryStatus(id, "approved");
              ceceSpeech.playDoneChime(muted);
              cueMood("done", 1800);
              showToast(target ? `Reply sent to ${target.buyerName.split(" ")[0]}` : "Reply sent");
              closeSheet("inquiry");
            } else if (action.type === "lead_action" && action.operation === "hold") {
              setInquiryStatus(id, "held");
              closeSheet("inquiry");
            } else if (action.type === "lead_action" && action.operation === "hide") {
              closeSheet("inquiry");
            } else if (action.type === "call_action" && action.operation === "decline") {
              closeSheet("inquiry");
            } else {
              if (action.type === "call_action" && action.operation === "ring") ceceSpeech.playRingChime(muted);
              openSheet("inquiry");
            }
            break;
          }
          case "browser_action": {
            if (action.operation !== "open_url" && action.operation !== "web_search" && action.operation !== "google_maps") break;
            const target =
              action.operation === "open_url"
                ? safeBrowserTarget(action.target)
                : action.operation === "google_maps"
                  ? `https://www.google.com/maps/search/${encodeURIComponent(action.target ?? "")}`
                  : `https://www.google.com/search?q=${encodeURIComponent(action.target ?? "")}`;
            if (!target) break;
            // In the app, leaving the page hands an outside address to the phone's browser.
            if (isNativeApp()) window.location.assign(target);
            else window.open(target, "_blank", "noopener,noreferrer");
            break;
          }
          default:
            // Theme, desktop view and brand palette belong to the desktop console.
            break;
        }
      }
    },
    [chooseLook, closeSheet, closeSheets, cueMood, muted, openSheet, setInquiryStatus, showToast, workspaces.length],
  );

  const getContext = useCallback((): CeceAppContextPayload => {
    const prefs = workspace?.preferences;
    return {
      tenantId: tenantSlug,
      firstName,
      assistantName: workspace?.assistant.assistantName ?? "Cece",
      workspaceName: workspace?.tenant.name ?? "",
      surface: "evening",
      viewMode: "mobile",
      orbState: "idle",
      activeLeadId: activeInquiryRef.current,
      leads: inquiriesRef.current.map(({ id, buyerName, property, shortTag, status }) => ({
        id,
        buyerName,
        property,
        shortTag,
        status,
      })),
      preferences: {
        proactiveCallsEnabled: prefs?.proactiveCallsEnabled ?? false,
        quietHoursEnabled: prefs?.quietHoursEnabled ?? false,
        quietHoursStart: prefs?.quietHoursStart ?? "22:00",
        quietHoursEnd: prefs?.quietHoursEnd ?? "07:00",
        callMinUrgency: prefs?.callMinUrgency ?? "urgent",
      },
    };
  }, [firstName, tenantSlug, workspace]);

  const conversation = useCeceConversation({
    getContext,
    muted,
    preferServerTranscribe: Boolean(config?.hasOpenAiKey || config?.voicebox.reachable),
    wakeEnabled: wakeEnabled && mic === "granted",
    voice: config?.voice,
    provider: config?.ttsProvider,
    onActions: applyActions,
    onMood: cueMood,
    onMemories: setMemories,
    onNotice: showToast,
    onMicDenied: () => {
      void checkMicPermission().then(setMic);
      openSheet("mic");
    },
  });

  // Asks for the microphone if needed, then listens. Every path to the microphone comes here.
  const talk = useCallback(async () => {
    if (conversation.state !== "idle") {
      conversation.end();
      return;
    }
    let permission = mic;
    if (permission !== "granted") {
      if (permission === "blocked" || permission === "unsupported") {
        openSheet("mic");
        return;
      }
      permission = await requestMicPermission();
      setMic(permission);
      if (permission !== "granted") {
        openSheet("mic");
        return;
      }
    }
    conversation.startListening();
  }, [conversation, mic, openSheet]);

  const submitDraft = (event: FormEvent) => {
    event.preventDefault();
    const text = draft.trim();
    if (!text) return;
    setDraft("");
    // Close the keyboard: her answer, and anything she opens, should be seen in full.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    conversation.sendText(text);
  };

  const finishOnboarding = (granted: boolean) => {
    writeFlag(ONBOARDED_KEY, true);
    setOnboarded(true);
    if (granted) cueMood("happy", 1600);
  };

  const waiting = inquiries.filter((item) => item.status === "waiting" || item.status === "calling");
  const activeInquiry = inquiries.find((item) => item.id === activeInquiryId);
  const primary = workspace?.branding.primaryColor ?? "#184E3B";
  const accent = workspace?.branding.accentColor ?? "#C89B3C";

  const lookState =
    conversation.state === "idle" ? "idle" : conversation.state === "talking" ? "talking" : conversation.state;
  const getLevel = useCallback(
    () => (conversation.state === "talking" ? ceceSpeech.getOutputVolume() : ceceSpeech.getInputVolume()),
    [conversation.state],
  );

  const status = useMemo(() => {
    switch (conversation.state) {
      case "listening":
        return "Listening…";
      case "thinking":
        return "Thinking…";
      case "talking":
        return "";
      default:
        if (mic === "blocked" || mic === "denied") return "Type below, or allow the microphone";
        return wakeEnabled && mic === "granted" ? `Tap her, or say "Hey Cece"` : "Tap her to talk";
    }
  }, [conversation.state, mic, wakeEnabled]);

  const topSheet = sheets[sheets.length - 1];

  return (
    <div className="cm" data-state={conversation.state}>
      <header className="cm-top">
        <button
          type="button"
          className="cm-workspace"
          onClick={() => setWorkspaceIndex((i) => (workspaces.length > 0 ? (i + 1) % workspaces.length : 0))}
          aria-label={`Workspace: ${workspace?.tenant.name ?? ""}. Tap to switch.`}
        >
          <span className="cm-workspace-dot" style={{ background: primary }} aria-hidden="true" />
          <span className="cm-workspace-name">{workspace?.tenant.name}</span>
        </button>
        <div className="cm-top-actions">
          <button
            type="button"
            className="cm-icon-btn"
            aria-label={muted ? "Turn her voice on" : "Mute her voice"}
            aria-pressed={muted}
            onClick={() => {
              if (!muted) ceceSpeech.stop();
              setMuted(!muted);
              writeFlag(MUTED_KEY, !muted);
            }}
          >
            {muted ? <VolumeMuteIcon size={20} /> : <VolumeOnIcon size={20} />}
          </button>
          <button type="button" className="cm-icon-btn" aria-label="Settings" onClick={() => openSheet("settings")}>
            <SlidersIcon size={20} />
          </button>
        </div>
      </header>

      <main className="cm-main">
        <section className="cm-stage" ref={stageRef} aria-live="polite">
          <button
            type="button"
            className="cm-look"
            onClick={() => void talk()}
            aria-label={conversation.state === "idle" ? "Talk to Cece" : "Stop"}
          >
            <CeceLook
              look={lookId}
              state={lookState}
              primaryColor={primary}
              accentColor={accent}
              size={lookSize}
              getLevel={getLevel}
              cue={cue}
              greet
            />
          </button>
          <div className="cm-words">
            {status ? <p className="cm-status">{status}</p> : null}
            {conversation.heard ? <p className="cm-heard">{conversation.heard}</p> : null}
            {conversation.reply && conversation.state !== "listening" ? (
              <p className="cm-reply">{conversation.reply}</p>
            ) : null}
          </div>
        </section>

        <section className="cm-waiting" aria-label="Waiting on you">
          <h2 className="cm-section-title">
            {waiting.length > 0 ? `Waiting on you · ${waiting.length}` : "Nothing waiting"}
          </h2>
          {waiting.length > 0 ? (
            <ul className="cm-cards">
              {waiting.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className="cm-card"
                    onClick={() => {
                      setActiveInquiryId(item.id);
                      openSheet("inquiry");
                    }}
                  >
                    <span className="cm-card-name">{item.buyerName}</span>
                    <span className="cm-card-about">{item.property}</span>
                    <span className="cm-card-tag">{item.shortTag}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="cm-empty">You are all caught up.</p>
          )}
        </section>
      </main>

      <footer className="cm-dock">
        {toast ? (
          <p className="cm-toast" role="status">
            {toast}
          </p>
        ) : null}
        <form className="cm-composer" onSubmit={submitDraft}>
          <input
            className="cm-input"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Message Cece"
            aria-label="Message Cece"
            enterKeyHint="send"
            autoComplete="off"
          />
          {draft.trim() ? (
            <button type="submit" className="cm-send" aria-label="Send">
              <CheckIcon size={20} />
            </button>
          ) : (
            <button
              type="button"
              className="cm-mic"
              data-active={conversation.state !== "idle"}
              aria-label={conversation.state === "idle" ? "Talk to Cece" : "Stop"}
              onClick={() => void talk()}
            >
              {conversation.state === "idle" ? <MicIcon size={22} /> : <span className="cm-stop" aria-hidden="true" />}
            </button>
          )}
        </form>
      </footer>

      {sheets.includes("inquiry") && activeInquiry ? (
        <Sheet id="inquiry" title={activeInquiry.buyerName} onClose={() => removeSheet("inquiry")} top={topSheet === "inquiry"}>
          <p className="cm-sheet-meta">
            {activeInquiry.property} · {activeInquiry.shortTag}
          </p>
          <div className="cm-draft">
            <span className="cm-draft-label">Her draft reply</span>
            <strong className="cm-draft-subject">{activeInquiry.draftSubject}</strong>
            <p className="cm-draft-body">{activeInquiry.draftReply}</p>
          </div>
          {activeInquiry.status === "approved" ? (
            <p className="cm-sheet-note">This reply has been sent.</p>
          ) : (
            <div className="cm-sheet-actions">
              <button
                type="button"
                className="cm-btn cm-btn-primary"
                onClick={() => {
                  applyActions([{ type: "lead_action", operation: "approve", buyerId: activeInquiry.id }]);
                  conversation.say(activeInquiry.spokenConfirm);
                }}
              >
                {activeInquiry.primaryActionLabel}
              </button>
              <button
                type="button"
                className="cm-btn"
                onClick={() => applyActions([{ type: "lead_action", operation: "hold", buyerId: activeInquiry.id }])}
              >
                Hold
              </button>
            </div>
          )}
        </Sheet>
      ) : null}

      {sheets.includes("settings") ? (
        <Sheet id="settings" title="Settings" onClose={() => removeSheet("settings")} top={topSheet === "settings"}>
          <div className="cm-rows">
            <Toggle
              label="Speak replies aloud"
              checked={!muted}
              onChange={(on) => {
                if (!on) ceceSpeech.stop();
                setMuted(!on);
                writeFlag(MUTED_KEY, !on);
              }}
            />
            <Toggle
              label={`Listen for "Hey Cece"`}
              hint="While the app is open. Uses more battery and data."
              checked={wakeEnabled}
              disabled={mic !== "granted"}
              onChange={(on) => {
                setWakeEnabled(on);
                writeFlag(WAKE_KEY, on);
              }}
            />
            <button type="button" className="cm-row" onClick={() => openSheet("mic")}>
              <span>Microphone</span>
              <span className="cm-row-value">{micLabel(mic)}</span>
            </button>
            <button type="button" className="cm-row" onClick={() => openSheet("memory")}>
              <span>What she remembers</span>
              <span className="cm-row-value">{memories.length}</span>
            </button>
          </div>

          <h3 className="cm-sheet-subtitle">Her look</h3>
          <div className="cm-looks">
            {LOOKS.map((option) => (
              <button
                key={option.id}
                type="button"
                className="cm-look-option"
                aria-pressed={lookId === option.id}
                onClick={() => chooseLook(option.id)}
              >
                <CeceLook look={option.id} state="idle" primaryColor={primary} accentColor={accent} size={56} />
                <span>{option.name}</span>
              </button>
            ))}
          </div>

          <div className="cm-app-update">
            <AppUpdateSettings />
          </div>
        </Sheet>
      ) : null}

      {sheets.includes("memory") ? (
        <Sheet id="memory" title="What she remembers" onClose={() => removeSheet("memory")} top={topSheet === "memory"}>
          {memories.length === 0 ? (
            <p className="cm-sheet-note">Nothing yet. Tell her “remember that…” and she will keep it.</p>
          ) : (
            <ul className="cm-memories">
              {memories.map((fact) => (
                <li key={fact.id} className="cm-memory">
                  <div>
                    <span className="cm-memory-name">{fact.clientName}</span>
                    <p className="cm-memory-fact">{fact.fact}</p>
                  </div>
                  <button
                    type="button"
                    className="cm-icon-btn cm-icon-btn-small"
                    aria-label={`Forget: ${fact.fact}`}
                    onClick={async () => {
                      try {
                        const res = await fetch(
                          `/api/cece/memory?tenantId=${encodeURIComponent(tenantSlug)}&id=${encodeURIComponent(fact.id)}`,
                          { method: "DELETE" },
                        );
                        const data = (await res.json()) as { facts?: CeceMemoryItem[] };
                        if (res.ok && Array.isArray(data.facts)) setMemories(data.facts);
                      } catch {
                        showToast("Could not forget that just now");
                      }
                    }}
                  >
                    <CloseIcon size={16} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Sheet>
      ) : null}

      {sheets.includes("mic") ? (
        <Sheet id="mic" title="Microphone" onClose={() => removeSheet("mic")} top={topSheet === "mic"}>
          <MicExplainer
            permission={mic}
            onRequest={async () => {
              const result = await requestMicPermission();
              setMic(result);
              if (result === "granted") closeSheet("mic");
            }}
          />
        </Sheet>
      ) : null}

      {hydrated && !onboarded ? (
        <div className="cm-onboarding" role="dialog" aria-modal="true" aria-labelledby="cm-onboarding-title">
          <div className="cm-onboarding-look">
            <CeceLook look={lookId} state="idle" primaryColor={primary} accentColor={accent} size={Math.min(lookSize, 200)} greet />
          </div>
          <h1 id="cm-onboarding-title" className="cm-onboarding-title">
            Good day, {firstName}. I&apos;m {workspace?.assistant.assistantName ?? "Cece"}.
          </h1>
          <p className="cm-onboarding-text">
            I keep track of what is waiting, remember your customers, and handle what you approve. Talk to me,
            or type if you prefer.
          </p>
          <MicExplainer
            permission={mic}
            onboarding
            onRequest={async () => {
              const result = await requestMicPermission();
              setMic(result);
              if (result === "granted") finishOnboarding(true);
            }}
          />
          <button
            type="button"
            className={mic === "granted" ? "cm-btn cm-btn-primary" : "cm-btn cm-btn-quiet"}
            onClick={() => finishOnboarding(mic === "granted")}
          >
            {mic === "granted" ? "Continue" : "Not now, I'll type"}
          </button>
        </div>
      ) : null}
    </div>
  );
}

function micLabel(permission: MicPermission): string {
  switch (permission) {
    case "granted":
      return "Allowed";
    case "blocked":
      return "Blocked";
    case "denied":
      return "Not allowed";
    case "unsupported":
      return "Not available";
    default:
      return "Not asked yet";
  }
}

/** Why she needs the microphone, and the one next step for each permission state. */
function MicExplainer({
  permission,
  onRequest,
  onboarding = false,
}: {
  permission: MicPermission;
  onRequest: () => void;
  onboarding?: boolean;
}) {
  const settingsAvailable = canOpenAppSettings();
  if (permission === "granted") {
    return onboarding ? null : <p className="cm-sheet-note">Allowed. She only listens after you tap her or say “Hey Cece”.</p>;
  }
  if (permission === "unsupported") {
    return <p className="cm-sheet-note">This device has no microphone she can use. You can still type to her.</p>;
  }
  if (permission === "blocked" || (permission === "denied" && !onboarding)) {
    return (
      <div className="cm-mic-explain">
        <p className="cm-sheet-note">
          The microphone is turned off for CeCortex.{" "}
          {settingsAvailable
            ? "Turn it on in the app's settings, under Permissions."
            : "Turn it on in your phone's Settings for CeCortex, or in this browser's site settings."}
        </p>
        {settingsAvailable ? (
          <button type="button" className="cm-btn cm-btn-primary" onClick={() => void openAppSettings()}>
            Open settings
          </button>
        ) : permission === "denied" ? (
          <button type="button" className="cm-btn cm-btn-primary" onClick={onRequest}>
            Try again
          </button>
        ) : null}
      </div>
    );
  }
  return (
    <div className="cm-mic-explain">
      {!onboarding ? (
        <p className="cm-sheet-note">
          She needs the microphone to hear you. She listens only after you tap her or say “Hey Cece”, and
          private details she overhears are never sent.
        </p>
      ) : null}
      <button type="button" className="cm-btn cm-btn-primary" onClick={onRequest}>
        <MicIcon size={18} /> Allow microphone
      </button>
    </div>
  );
}

function Toggle({
  label,
  hint,
  checked,
  disabled = false,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <label className="cm-row cm-toggle" data-disabled={disabled}>
      <span>
        {label}
        {hint ? <small className="cm-row-hint">{hint}</small> : null}
      </span>
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

/**
 * A bottom sheet. Each open sheet adds a browser history entry, so Android's back gesture closes
 * the top sheet instead of leaving the app; the close button goes back through history too.
 */
function Sheet({
  id,
  title,
  top,
  onClose,
  children,
}: {
  id: SheetId;
  title: string;
  top: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const stack = (window.history.state as { ceceSheets?: string[] } | null)?.ceceSheets ?? [];
    // Skipped when this sheet already owns the top entry, as when React runs the effect twice.
    if (stack[stack.length - 1] !== id) {
      window.history.pushState({ ...(window.history.state ?? {}), ceceSheets: [...stack, id] }, "");
    }
    const onPop = (event: PopStateEvent) => {
      const open = (event.state as { ceceSheets?: string[] } | null)?.ceceSheets ?? [];
      if (!open.includes(id)) onCloseRef.current();
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [id]);

  const close = () => window.history.back();

  return (
    <div className="cm-sheet-layer" data-top={top}>
      <button type="button" className="cm-sheet-backdrop" aria-label="Close" tabIndex={-1} onClick={close} />
      <section className="cm-sheet" role="dialog" aria-modal="true" aria-label={title}>
        <div className="cm-sheet-grip" aria-hidden="true" />
        <header className="cm-sheet-head">
          <h2 className="cm-sheet-title">{title}</h2>
          <button type="button" className="cm-icon-btn cm-icon-btn-small" aria-label="Close" onClick={close}>
            <CloseIcon size={18} />
          </button>
        </header>
        <div className="cm-sheet-body">{children}</div>
      </section>
    </div>
  );
}


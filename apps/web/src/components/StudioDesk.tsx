"use client";

import type { SurfaceMode } from "../lib/viewTransition";
import Link from "next/link";
import { WorkspaceBrand } from "./WorkspaceBrand";
import { useSelectionMotion } from "./useSelectionMotion";
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { LOW_BALANCE_SAVER_CREDITS } from "@cecortex/domain";
import { ActionCardContent, type ActionCard, type GoogleCardActions } from "./ActionCards";
import { AppUpdateSettings } from "./AppUpdateSettings";
import { BoardDesk } from "./BoardDesk";
import { onNativeBack } from "../lib/nativeShell";
import { SettingsAppearance } from "./SettingsAppearance";
import { ClientMemoryPanel } from "./ClientMemoryPanel";
import { ConnectionsPanel, type ConnectionsState } from "./ConnectionsPanel";
import { CreditHistory, creditAmount } from "./CreditHistory";
import { LeadPanel } from "./LeadPanel";
import { NotesPanel } from "./NotesPanel";
import { NoticePanel, type useOwnerNotifications } from "./OwnerNotifications";
import { OwnerToday } from "./OwnerToday";
import { ReportDesk, TaskDesk } from "./ReviewDesk";
import {
  AccountIcon,
  MicIcon,
  SlidersIcon,
  CheckIcon,
  CloseIcon,
  MobilePhoneIcon,
  OpenAiSparkIcon,
  WorkspaceIcon,
} from "./icons";
import { finishPhoneRegistration } from "../lib/calls/client";
import type { BriefNote } from "../lib/businessBrief";
import { businessCommands } from "../lib/businessCommands";
import { type LookId } from "../lib/ceceLooks";
import type { WorkspaceSnapshot } from "../lib/loadWorkspaces";
import { installOnDeviceSpeech, type OnDeviceSpeechStatus } from "../lib/onDeviceSpeech";
import type { Snapshot } from "../lib/reviewTasks";
import { ceceSpeech } from "../lib/speechEngine";
import {
  copilotPromptsForLens,
  groupTabsFor,
  lensMeta,
  type SlashCommandItem,
  type StudioLens,
} from "../lib/studioLenses";
import { EDGE_VOICES } from "../lib/voiceOptions";

export interface StudioUsageView {
  limited?: boolean;
  balance: number | null;
  granted: number | null;
  unlimited: boolean;
  thisMonth: Array<{ kind: string; label: string; credits: number }>;
  recent: Array<{ at: string; label: string; detail: string; credits: number }>;
  topUps: Array<{ at: string; credits: number; reason: string }>;
}

export interface StudioWorkspaceSettings {
  settings: {
    voiceEngine: "elevenlabs" | "edge" | null;
    voiceId: string | null;
    chatModel: string | null;
    businessProfile: string;
    assistantPurpose: string;
    listeningEngine: "standard" | "streaming";
    creditSaver: boolean;
    speechLanguage: "en" | "fil";
  };
  userRole: string;
  canChangeModel: boolean;
  models: string[];
}

export type StudioSettingsPatch = {
  voice?: { engine: "elevenlabs" | "edge"; id: string } | null;
  chatModel?: string | null;
  businessProfile?: string;
  assistantPurpose?: string;
  userRole?: string;
  listeningEngine?: "standard" | "streaming";
  creditSaver?: boolean;
  speechLanguage?: "en" | "fil";
};

export interface StudioCeceConfig {
  hasOpenAiKey: boolean;
  model: string;
  ttsProvider: "elevenlabs" | "edge" | "voicebox" | "auto";
  voice: string;
  elevenlabs?: {
    voices: Array<{ id: string; name: string; description: string }>;
  };
  voicebox: {
    reachable: boolean;
  };
}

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

export function SlashCommandPalette({
  items,
  onSelect,
}: {
  items: SlashCommandItem[];
  onSelect: (item: SlashCommandItem) => void;
}) {
  if (items.length === 0) return null;
  return (
    <div className="slash-palette" role="listbox" aria-label="Workspace commands">
      <div className="slash-palette-head">
        <span>Instant workspace lenses</span>
        <small>0 credits</small>
      </div>
      <div className="slash-palette-list">
        {items.slice(0, 8).map((item) => (
          <button
            key={item.command}
            type="button"
            role="option"
            aria-selected={false}
            className="slash-palette-item"
            onClick={() => onSelect(item)}
          >
            <strong>{item.command}</strong>
            <span>{item.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function MicModePopover({
  wakeAvailable,
  meteredAvailable,
  onStart,
  onCancel,
}: {
  wakeAvailable: boolean;
  meteredAvailable: boolean;
  onStart: (mode: "local" | "browser" | "conversation" | "metered") => void;
  onCancel: () => void;
}) {
  return (
    <div className="mic-mode-popover" role="group" aria-label="Choose microphone">
      <div className="mic-mode-head">
        <strong>Choose how to talk</strong>
        <button
          type="button"
          className="action-card-close"
          autoFocus
          aria-label="Cancel microphone selection"
          onClick={onCancel}
        >
          <CloseIcon size={15} />
        </button>
      </div>
      <p className="mic-mode-note">
        {wakeAvailable
          ? "On-device recognition keeps audio on this device. Free choices are remembered in this browser."
          : "Free microphone choices are remembered in this browser. AI replies may still use credits."}
      </p>
      <div className="mic-mode-options">
        <button
          type="button"
          className="mic-mode-btn mic-mode-btn-primary"
          onClick={() => onStart(wakeAvailable ? "local" : "conversation")}
        >
          <b>Start conversation</b>
          <span>Listens after replies until silence or Stop mic</span>
        </button>
        <button type="button" className="mic-mode-btn" onClick={() => onStart("browser")}>
          <b>Use browser once</b>
          <span>Single voice turn using browser speech</span>
        </button>
        {meteredAvailable && (
          <button type="button" className="mic-mode-btn" onClick={() => onStart("metered")}>
            <b>Use credits once</b>
            <span>High-accuracy cloud transcription for one request</span>
          </button>
        )}
      </div>
    </div>
  );
}

export interface StudioDeskProps {
  surface: SurfaceMode;
  onTheme: (mode: SurfaceMode, x: number, y: number) => void;
  activeLens: Exclude<StudioLens, "none">;
  onSelectLens: (lens: StudioLens) => void;
  onClose: () => void;
  returnLabel: string;
  pendingCards: ReactNode;
  cards: ActionCard[];
  notice: ReactNode;
  onAskCece: (prompt: string) => void;
  activeWorkspace: WorkspaceSnapshot;
  assistantName: string;
  firstName: string;
  today: string;
  viewer?: { fullName: string; email: string; isAdmin?: boolean };
  creditsLeft: number | null;
  notices: ReturnType<typeof useOwnerNotifications>;
  selectedLead?: {
    tenant: string;
    id?: string;
    saleVersion?: string;
    campaign?: string;
    compareMethods?: boolean;
  };
  onSelectLead: (
    next:
      | {
          tenant: string;
          id?: string;
          saleVersion?: string;
          campaign?: string;
          compareMethods?: boolean;
        }
      | undefined,
  ) => void;
  pendingReport?: { tenant: string; data: Snapshot };
  onSetPendingReport: (next: { tenant: string; data: Snapshot } | undefined) => void;
  deskBodyRef: RefObject<HTMLDivElement | null>;
  stopMicButton: ReactNode;
  usageView: StudioUsageView | null;
  usageError: string | null;
  saver: { active: boolean; reason: "chosen" | "low_balance" | null };
  workspaceSettings: StudioWorkspaceSettings | null;
  ceceConfig: StudioCeceConfig | null;
  configError: string | null;
  browserListeningOnly: boolean;
  listeningEngine: "standard" | "streaming";
  saveWorkspacePatch: (patch: StudioSettingsPatch) => Promise<boolean>;
  showBanner: (banner: { label: string; url?: string }, autoClearMs?: number) => void;
  speakLine: (line: string, opts?: { nextIdleCaption?: string }) => void;
  expandedCard: ActionCard | null;
  googleActions: GoogleCardActions;
  connections: ConnectionsState | null;
  refreshConnections: () => Promise<void>;
  notesRefresh: number;
  onNotesLoaded: (notes: BriefNote[]) => void;
  memoryRevision: number;
  selectedMicId: string;
  onSelectMicId: (id: string) => void;
  onChangeMicMode: () => void;
  micDevices: Array<{ deviceId: string; label: string }>;
  micMeterBarRef: RefObject<HTMLDivElement | null>;
  wakeAvailable: boolean;
  onDeviceSpeech: OnDeviceSpeechStatus;
  onSetOnDeviceSpeech: (status: OnDeviceSpeechStatus) => void;
  lookId: LookId;
  chooseLook: (id: LookId) => void;
  updateActiveWorkspace: (updater: (ws: WorkspaceSnapshot) => WorkspaceSnapshot) => void;
}

export function StudioDesk(props: StudioDeskProps) {
  const {
    activeLens,
    onSelectLens,
    onClose,
    onAskCece,
    activeWorkspace,
    assistantName,
    firstName,
    today,
    viewer,
    creditsLeft,
    notices,
    selectedLead,
    onSelectLead,
    pendingReport,
    onSetPendingReport,
    deskBodyRef,
    stopMicButton,
    usageView,
    usageError,
    saver,
    workspaceSettings,
    ceceConfig,
    configError,
    browserListeningOnly,
    listeningEngine,
    saveWorkspacePatch,
    showBanner,
    speakLine,
    expandedCard,
    googleActions,
    connections,
    refreshConnections,
    notesRefresh,
    onNotesLoaded,
    memoryRevision,
    selectedMicId,
    onSelectMicId,
    onChangeMicMode,
    micDevices,
    micMeterBarRef,
    wakeAvailable,
    onDeviceSpeech,
    onSetOnDeviceSpeech,
    lookId,
    chooseLook,
    updateActiveWorkspace,
  } = props;

  const meta = lensMeta(activeLens, {
    assistantName,
    cardKind: expandedCard?.kind,
    canChangeModel: workspaceSettings?.canChangeModel,
  });

  // Retain unsubmitted edits while moving between settings categories only.
  const [draft, setDraft] = useState<{ slug: string; fields: FormData } | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);
  const slug = activeWorkspace.tenant.slug;
  const draftFields = draft?.slug === slug ? draft.fields : undefined;
  const inSettings = meta.group === "studio";
  const categories = useSelectionMotion(activeLens);
  const [reviewing, setReviewing] = useState(false);
  const trayTrigger = useRef<HTMLButtonElement>(null);
  // The same card data and approvals as chat; timers have their own always-visible Undo.
  const reviewCards = inSettings
    ? props.cards.filter((card) => !("countdownUntil" in card && card.countdownUntil))
    : [];
  const trayOpen = reviewing && reviewCards.length > 0;
  useEffect(() => {
    setReviewing(false);
  }, [activeLens]);
  useEffect(() => {
    if (!trayOpen) return;
    const close = () => {
      setReviewing(false);
      trayTrigger.current?.focus();
      return true;
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
      }
    };
    window.addEventListener("keydown", escape, true);
    const unsubscribe = onNativeBack(close);
    return () => {
      unsubscribe();
      window.removeEventListener("keydown", escape, true);
    };
  }, [trayOpen]);
  useEffect(() => {
    if (!inSettings) setDraft(null);
  }, [inSettings]);
  useEffect(() => {
    setDraft(null);
  }, [slug]);
  // Reveal just the content. Never key the desk by lens: that would lose draft state.
  useLayoutEffect(() => {
    const body = deskBodyRef.current;
    if (!body) return;
    if (inSettings) body.scrollTo(0, 0);
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
    if (reduce.matches || !body.animate) return;
    const reveal = body.animate(
      [{ opacity: 0.6, translate: "0 7px" }, { opacity: 1, translate: "0 0" }],
      { duration: 220, easing: "cubic-bezier(.2, .78, .21, 1)" },
    );
    const cancel = () => reveal.cancel();
    reduce.addEventListener("change", cancel);
    return () => {
      reduce.removeEventListener("change", cancel);
      cancel();
    };
  }, [activeLens, inSettings, deskBodyRef]);

  const subtabs = groupTabsFor(meta.group, {
    leadsReady: notices.current?.status === "ready",
    hasCredits: creditsLeft !== null,
  });

  const copilotPrompts = copilotPromptsForLens(activeLens);
  const commandHelp = activeLens === "help" || activeLens === "unknown";
  const notesOpen = activeLens === "notes" || activeLens === "brief" || activeLens === "strategy";
  const noticesOpen = activeLens === "notifications";

  const scrollBodyTop = () => {
    requestAnimationFrame(() => deskBodyRef.current?.scrollTo(0, 0));
  };

  const groupLabel =
    meta.group === "focus"
      ? "Focus"
      : meta.group === "operations"
        ? "Operations"
        : meta.group === "knowledge"
          ? "Knowledge"
          : "Studio";

  return (
    <section
      id={inSettings ? "workspace-settings" : undefined}
      tabIndex={inSettings ? -1 : undefined}
      className={inSettings ? "studio-desk settings-panel" : "studio-desk"}
      data-lens={activeLens}
      aria-label={`${meta.title} ${meta.accent}`.trim()}
    >
      {inSettings ? (
        <>
          <header className="settings-header">
            <div className="settings-brand studio-wordmark">
              <WorkspaceBrand />
            </div>
            <h2>Settings</h2>
            {reviewCards.length > 0 && (
              <button
                className="settings-cards-button"
                type="button"
                ref={trayTrigger}
                aria-expanded={trayOpen}
                onClick={() => setReviewing(!trayOpen)}
              >
                Cards ({reviewCards.length})
              </button>
            )}
            {stopMicButton}
            <button
              className="settings-back"
              type="button"
              aria-label={`Return ${assistantName} to center stage`}
              title="Close settings"
              onClick={onClose}
            >
              <span>{props.returnLabel}</span>
              <kbd>Esc</kbd>
              <b>Done</b>
            </button>
          </header>
          <div className="settings-alerts" aria-live="polite">
            {props.pendingCards}
            {props.notice}
          </div>
          <nav ref={categories} className="settings-nav" aria-label="Settings categories">
            {subtabs.map(({ lens, label }) => (
              <Fragment key={lens}>
                {lens === "settings" && <span className="settings-section">Personalize</span>}
                {lens === "profile" && <span className="settings-section">Workspace</span>}
                <button
                  key={lens}
                  type="button"
                  aria-current={lens === activeLens ? "page" : undefined}
                  onClick={() => onSelectLens(lens)}
                >
                  {lens === "settings" ? (
                    <SlidersIcon />
                  ) : lens === "microphone" ? (
                    <MicIcon size={17} />
                  ) : lens === "accountSettings" ? (
                    <AccountIcon />
                  ) : (
                    <WorkspaceIcon
                      size={17}
                      name={lens === "connections" || lens === "usage" || lens === "voice" ? lens : "notes"}
                    />
                  )}
                  {label}
                </button>
              </Fragment>
            ))}
            <span className="compact-settings-label" aria-hidden="true">
              <WorkspaceBrand compact />
              Settings ⌄
            </span>
            <select
              aria-label="Settings category"
              value={activeLens}
              onChange={(event) => {
                const next = subtabs.find((tab) => tab.lens === event.target.value);
                if (next) onSelectLens(next.lens);
              }}
            >
              {subtabs.map((tab) => (
                <option value={tab.lens} key={tab.lens}>
                  {tab.label}
                </option>
              ))}
            </select>
          </nav>
        </>
      ) : (
        <header className="studio-desk-header">
          <div className="studio-desk-title-row">
            <div className="studio-desk-heading">
              <p className="studio-tag">{groupLabel}</p>
              <h2>
                <span className="studio-serif">{meta.title}</span> <span className="studio-fade">{meta.accent}.</span>
              </h2>
              <p>{meta.subtitle}</p>
            </div>
            <div className="studio-desk-controls">
              {stopMicButton}
              <button
                type="button"
                className="studio-focus-btn"
                onClick={onClose}
                aria-label={`Return ${assistantName} to center stage`}
              >
                <span>Center stage</span>
                <CloseIcon size={15} />
              </button>
            </div>
          </div>

          {subtabs.length > 1 && (
            <nav className="studio-subtabs" aria-label="Related workspace views">
              {subtabs.map((tab) => (
                <button
                  key={tab.lens}
                  type="button"
                  className="studio-subtab"
                  aria-current={activeLens === tab.lens ? "page" : undefined}
                  onClick={() => {
                    onSelectLens(tab.lens);
                    scrollBodyTop();
                  }}
                >
                  {tab.label}
                </button>
              ))}
            </nav>
          )}
          {copilotPrompts.length > 0 && (
            <div className="studio-copilot-bar" aria-label={`Ask ${assistantName}`}>
              <span className="studio-copilot-label">
                <OpenAiSparkIcon size={14} />
                <span>Ask {assistantName}</span>
              </span>
              <div className="studio-copilot-chips">
                {copilotPrompts.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    className="studio-copilot-chip"
                    onClick={() => onAskCece(item.prompt)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </header>
      )}
      {inSettings && trayOpen && (
        <section className="settings-tray" aria-label="Workspace cards">
          <div className="appearance-heading">
            <h3 className="settings-title">Cards</h3>
            <button
              className="settings-cards-button"
              type="button"
              onClick={() => {
                setReviewing(false);
                trayTrigger.current?.focus();
              }}
            >
              Close cards
            </button>
          </div>
          {reviewCards
            .slice()
            .reverse()
            .map((card) => (
              <article className="action-card action-card-full" key={card.id} data-kind={card.kind}>
                <ActionCardContent card={card} assistantName={assistantName} google={googleActions} full />
              </article>
            ))}
        </section>
      )}
      <div className="studio-desk-body" ref={deskBodyRef}>
        {inSettings && activeLens !== "settings" && (
          <h3 className="settings-title">{subtabs.find((tab) => tab.lens === activeLens)?.label}</h3>
        )}
        {activeLens === "today" ? (
          <OwnerToday
            key={activeWorkspace.tenant.slug}
            slug={activeWorkspace.tenant.slug}
            name={activeWorkspace.tenant.name}
            today={today}
            profile={workspaceSettings?.settings.businessProfile}
            open={(dest, id, saleVersion, campaign, compareMethods) => {
              onSelectLead(
                id || campaign
                  ? {
                      tenant: activeWorkspace.tenant.slug,
                      id,
                      saleVersion,
                      campaign,
                      compareMethods,
                    }
                  : undefined,
              );
              onSelectLens(dest);
              requestAnimationFrame(() => {
                if (dest === "settings") {
                  deskBodyRef.current?.querySelector<HTMLTextAreaElement>("[name=businessProfile]")?.focus();
                } else {
                  deskBodyRef.current?.scrollTo(0, 0);
                }
              });
            }}
          />
        ) : activeLens === "boards" || activeLens === "calendar" ? (
          <BoardDesk
            key={activeWorkspace.tenant.slug}
            slug={activeWorkspace.tenant.slug}
            calendar={activeLens === "calendar"}
            today={today}
          />
        ) : activeLens === "reports" ? (
          <ReportDesk
            key={activeWorkspace.tenant.slug}
            slug={activeWorkspace.tenant.slug}
            today={today}
            schedule={(data) => {
              onSetPendingReport({ tenant: activeWorkspace.tenant.slug, data });
              onSelectLens("tasks");
              scrollBodyTop();
            }}
          />
        ) : activeLens === "tasks" ? (
          <TaskDesk
            openToday={() => onSelectLens("today")}
            key={activeWorkspace.tenant.slug}
            today={today}
            slug={activeWorkspace.tenant.slug}
            pending={pendingReport?.tenant === activeWorkspace.tenant.slug ? pendingReport.data : undefined}
            clear={() => onSetPendingReport(undefined)}
            changed={notices.refresh}
          />
        ) : activeLens === "leads" ? (
          <LeadPanel
            compareMethods={selectedLead?.tenant === activeWorkspace.tenant.slug && selectedLead.compareMethods}
            initialCampaign={selectedLead?.tenant === activeWorkspace.tenant.slug ? selectedLead.campaign : undefined}
            saleVersion={selectedLead?.tenant === activeWorkspace.tenant.slug ? selectedLead.saleVersion : undefined}
            initialId={selectedLead?.tenant === activeWorkspace.tenant.slug ? selectedLead.id : undefined}
            businessProfile={workspaceSettings?.settings.businessProfile}
            key={activeWorkspace.tenant.slug}
            slug={activeWorkspace.tenant.slug}
            today={today}
            changed={notices.refresh}
          />
        ) : noticesOpen ? (
          <NoticePanel
            center={notices}
            navigate={(view) => {
              onSelectLens(view);
              scrollBodyTop();
            }}
          />
        ) : commandHelp ? (
          <div className="drawer-group">
            {activeLens === "unknown" && <strong role="status">Unknown command. Nothing was sent.</strong>}
            <p className="memory-drawer-note">
              Type a command starting with <code>/</code> in the bar below or choose one here. These switch lenses
              without using credits.
            </p>
            <div className="studio-command-grid">
              {businessCommands.map(({ name, label }) => (
                <button
                  key={name}
                  type="button"
                  className="drawer-test-btn"
                  onClick={() => {
                    onSelectLens(name);
                    scrollBodyTop();
                  }}
                >
                  <strong>/{name}</strong> · {label}
                </button>
              ))}
            </div>
          </div>
        ) : activeLens === "usage" ? (
          <div className="usage-view">
            {usageError ? <span className="drawer-error">{usageError}</span> : null}
            {!usageView && !usageError ? <p className="memory-drawer-note">Loading…</p> : null}
            {usageView ? (
              <>
                <div className="usage-balance">
                  <span className="drawer-label">{usageView.unlimited ? "Admin usage" : "Credits left"}</span>
                  <strong>
                    {usageView.unlimited ? "Unlimited" : `₱${Math.max(0, usageView.balance ?? 0).toFixed(2)}`}
                  </strong>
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
                  {usageView.limited && (
                    <p role="status">Partial totals and history: showing only the latest 1,000 usage records.</p>
                  )}
                  {usageView.thisMonth.length === 0 ? (
                    <p className="memory-drawer-note">Nothing used yet this month.</p>
                  ) : (
                    <ul className="usage-list">
                      {usageView.thisMonth.map((row) => (
                        <li key={row.kind}>
                          <span>{row.label}</span>
                          <b>{creditAmount(row.credits)}</b>
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="memory-drawer-note">
                    {saver.active
                      ? "Free voices, notes, settings and listening use no credits while Credit saver is on."
                      : "Free voices, notes and settings use no credits. On-device wake uses no credits."}
                  </p>
                </div>

                <CreditHistory key={activeWorkspace.tenant.slug} rows={usageView.recent} />

                <div className="drawer-group">
                  <span className="drawer-label">Credits added</span>
                  <ul className="usage-list">
                    {usageView.topUps.map((row, index) => (
                      <li key={`${row.at}-${index}`}>
                        <span>
                          {row.reason || "Top-up"}
                          <small>
                            {new Date(row.at).toLocaleDateString("en-PH", {
                              month: "short",
                              day: "numeric",
                              year: "numeric",
                            })}
                          </small>
                        </span>
                        <b>
                          {row.credits > 0 ? "+" : ""}
                          {row.credits.toFixed(2)}
                        </b>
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
        ) : activeLens === "card" && expandedCard ? (
          <div className="action-card action-card-full" data-kind={expandedCard.kind}>
            <ActionCardContent
              card={expandedCard}
              assistantName={assistantName}
              full
              onOpenNotes={() => onSelectLens("notes")}
              google={googleActions}
            />
          </div>
        ) : activeLens === "connections" ? (
          <ConnectionsPanel
            tenantSlug={activeWorkspace.tenant.slug}
            assistantName={assistantName}
            state={connections}
            isAdmin={Boolean(viewer?.isAdmin)}
            onChanged={() => void refreshConnections()}
          />
        ) : notesOpen ? (
          <NotesPanel
            initialView={activeLens}
            tenantSlug={activeWorkspace.tenant.slug}
            assistantName={assistantName}
            refreshKey={notesRefresh}
            onLoaded={onNotesLoaded}
          />
        ) : activeLens === "voice" ? (
          <div className="studio-col">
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
                    onClick={() =>
                      void saveWorkspacePatch({
                        voice: { engine: "elevenlabs", id: v.id },
                      })
                    }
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
                      workspaceSettings?.settings.voiceEngine === "edge" && workspaceSettings.settings.voiceId === vp.id
                    }
                    onClick={() =>
                      void saveWorkspacePatch({
                        voice: { engine: "edge", id: vp.id },
                      })
                    }
                  >
                    {vp.name} · Free
                  </button>
                ))}
              </div>
              <p className="memory-drawer-note">
                ElevenLabs voices use credits; voices marked Free are Microsoft Edge voices that use none.
              </p>
            </div>
            {configError && (
              <span className="drawer-error" role="alert">
                {configError}
              </span>
            )}

            <p className="memory-drawer-note">Previewing a premium voice uses credits.</p>
            <div className="drawer-row-actions">
              <button
                type="button"
                className="drawer-test-btn"
                onClick={() => {
                  speakLine(`Hi ${firstName}, I'm ${assistantName}. Tap the mic whenever you need me.`, {
                    nextIdleCaption: "Tap the mic or type",
                  });
                }}
              >
                Preview voice
              </button>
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
                  : viewer?.isAdmin
                    ? "Admin usage is tracked without a balance limit. Turn on Saver for free voices and browser listening. AI replies still count."
                    : `Use free voices and browser listening. Saver turns on automatically below ${LOW_BALANCE_SAVER_CREDITS} credits.`}
              </p>
            </div>

            <div className="drawer-group">
              <span className="drawer-label">Language</span>
              <div className="segmented">
                {(["en", "fil"] as const).map((language) => (
                  <button
                    key={language}
                    type="button"
                    data-active={(workspaceSettings?.settings.speechLanguage ?? "en") === language}
                    onClick={() => void saveWorkspacePatch({ speechLanguage: language })}
                  >
                    {language === "en" ? "English" : "Taglish"}
                  </button>
                ))}
              </div>
              <p className="memory-drawer-note">
                {workspaceSettings?.settings.speechLanguage === "fil"
                  ? `${assistantName} listens for Filipino and English mixed together, and answers the way you speak. The wake phrase stays "Hey ${assistantName}". The Blessica and Angelo voices speak Filipino.`
                  : `${assistantName} listens for English. Choose Taglish if you mix Filipino and English.`}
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
                    disabled={browserListeningOnly}
                    onClick={() => void saveWorkspacePatch({ listeningEngine: engine })}
                  >
                    {engine === "standard" ? "Standard" : "Streaming"}
                  </button>
                ))}
              </div>
              <p className="memory-drawer-note">
                {browserListeningOnly
                  ? "Saver is using browser listening. Your preferred listening mode resumes when Saver is off."
                  : listeningEngine === "streaming"
                    ? "Streaming sends your speech to ElevenLabs as you talk. Listening is metered even with a free voice. If streaming fails, Standard takes over."
                    : "Standard sends a short clip after you stop talking. Listening can use credits even with a free voice."}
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
          </div>
        ) : activeLens === "profile" ? (
          <div className="studio-col">
            {workspaceSettings ? (
              <form
                key={slug}
                className="drawer-group"
                onChange={(event) => {
                  setDraft({ slug, fields: new FormData(event.currentTarget) });
                }}
                onSubmit={(e) => {
                  e.preventDefault();
                  if (savingProfile) return;
                  const form = new FormData(e.currentTarget);
                  setSavingProfile(true);
                  void saveWorkspacePatch({
                    userRole: String(form.get("userRole") ?? ""),
                    businessProfile: String(form.get("businessProfile") ?? ""),
                    assistantPurpose: String(form.get("assistantPurpose") ?? ""),
                  }).then((ok) => {
                    setSavingProfile(false);
                    if (ok) {
                      showBanner({
                        label: `Saved. ${assistantName} knows your business now.`,
                      });
                    }
                  });
                }}
              >
                <span className="drawer-label">About you and your business</span>
                <label htmlFor="profile-userRole">Your role</label>
                <input
                  id="profile-userRole"
                  name="userRole"
                  className="drawer-input"
                  maxLength={120}
                  defaultValue={String(draftFields?.get("userRole") ?? workspaceSettings.userRole)}
                  placeholder="Your role, for example Owner"
                />
                <label htmlFor="profile-businessProfile">Business details</label>
                <textarea
                  id="profile-businessProfile"
                  name="businessProfile"
                  className="drawer-input drawer-textarea"
                  rows={5}
                  maxLength={4000}
                  defaultValue={String(
                    draftFields?.get("businessProfile") ?? workspaceSettings.settings.businessProfile,
                  )}
                  placeholder="What your business does: services, location, hours, prices, policies."
                />
                <label htmlFor="profile-assistantPurpose">How Cece can help</label>
                <textarea
                  id="profile-assistantPurpose"
                  name="assistantPurpose"
                  className="drawer-input drawer-textarea"
                  rows={3}
                  maxLength={2000}
                  defaultValue={String(
                    draftFields?.get("assistantPurpose") ?? workspaceSettings.settings.assistantPurpose,
                  )}
                  placeholder={`What you use ${assistantName} for.`}
                />
                <button type="submit" className="drawer-primary-btn" disabled={savingProfile}>
                  {savingProfile ? "Saving…" : "Save business profile"}
                </button>
              </form>
            ) : (
              <p role="status">Business profile unavailable. Reload to try again.</p>
            )}
            {configError && (
              <span className="drawer-error" role="alert">
                {configError}
              </span>
            )}
          </div>
        ) : activeLens === "accountSettings" ? (
          <div className="studio-col">
            {viewer && <p className="memory-drawer-note">Signed in as {viewer.email}</p>}
            <div className="studio-account-strip" aria-label="Account and app links">
              {viewer ? (
                <Link href="/app/account" className="studio-account-chip" title="Edit your profile and password">
                  <AccountIcon size={15} />
                  <span>Profile and password</span>
                </Link>
              ) : null}
              <Link href="/pricing" className="studio-account-chip">
                <img src="/brand/cecortex-logo.svg" alt="" width={16} height={16} />
                <span>Pricing</span>
              </Link>
              <Link href="/download" className="studio-account-chip" title="Install CeCortex on your Android phone">
                <MobilePhoneIcon size={15} />
                <span>Phone app</span>
              </Link>
              {viewer?.isAdmin ? (
                <Link href="/admin" className="studio-account-chip" title="Switch to the admin dashboard">
                  <WorkspaceIcon name="admin" size={15} />
                  <span>Admin</span>
                </Link>
              ) : null}
              {viewer ? (
                <form
                  action="/auth/signout"
                  method="post"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const form = event.currentTarget;
                    void finishPhoneRegistration().then(() => form.submit());
                  }}
                >
                  <button type="submit" className="studio-account-chip" title={`Signed in as ${viewer.email}`}>
                    <WorkspaceIcon name="signout" size={15} />
                    <span>Sign out</span>
                  </button>
                </form>
              ) : null}
            </div>
            <AppUpdateSettings />
          </div>
        ) : activeLens === "microphone" ? (
          <div className="studio-col">
            <div className="drawer-group">
              <span className="drawer-label">Microphone</span>
              <button type="button" className="drawer-test-btn" onClick={onChangeMicMode}>
                Change microphone mode
              </button>
              <select
                className="drawer-select"
                aria-label="Select microphone input"
                value={selectedMicId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  onSelectMicId(nextId);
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
              <div className="mic-level-track" aria-label="Live microphone input level">
                <div ref={micMeterBarRef} className="mic-level-fill" />
              </div>
            </div>

            <div className="drawer-group">
              <span className="drawer-label">Wake phrase</span>
              <p className="memory-drawer-note">
                {wakeAvailable
                  ? 'Off by default. Enable "Hey Cece" for five minutes of on-device listening. Only request text goes to Cece.'
                  : onDeviceSpeech === "downloadable"
                    ? 'This browser can hear "Hey Cece" on the device, with no uploads and no cost. It needs the English speech pack first.'
                    : onDeviceSpeech === "downloading"
                      ? "The English speech pack is downloading."
                      : "On-device wake unavailable. Tap the mic for push-to-talk or type instead."}
              </p>
              {onDeviceSpeech === "downloadable" && (
                <button
                  type="button"
                  className="drawer-test-btn"
                  onClick={() => {
                    onSetOnDeviceSpeech("downloading");
                    void installOnDeviceSpeech().then((status) => {
                      onSetOnDeviceSpeech(status);
                      ceceSpeech.setOnDeviceWakeStatus(status);
                    });
                  }}
                >
                  Download English speech pack (about 60 MB)
                </button>
              )}
            </div>

            <div className="drawer-group" aria-disabled="true">
              <span className="drawer-label">Phone calls from {assistantName}</span>
              <p className="memory-drawer-note">
                The bell shows in-app notices. Phone calls require separate call setup and a registered device. Opening
                notifications does not start a call.
              </p>
            </div>
          </div>
        ) : activeLens === "memory" ? (
          <ClientMemoryPanel
            key={activeWorkspace.tenant.slug}
            tenantSlug={activeWorkspace.tenant.slug}
            workspaceName={activeWorkspace.tenant.name}
            revision={memoryRevision}
          />
        ) : activeLens === "settings" ? (
          <SettingsAppearance
            assistantName={assistantName}
            branding={activeWorkspace.branding}
            surface={props.surface}
            onTheme={props.onTheme}
            lookId={lookId}
            chooseLook={chooseLook}
            onPalette={(primaryColor, accentColor) =>
              updateActiveWorkspace((ws) => ({
                ...ws,
                branding: { ...ws.branding, primaryColor, accentColor },
              }))
            }
          />
        ) : null}
      </div>
    </section>
  );
}

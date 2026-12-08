"use client";

import { AnimatePresence, motion } from "motion/react";
import type { WorkspaceSnapshot } from "../lib/loadWorkspaces";
import type { BuyerLeadMoment } from "./CeceMobileSurface";
import { CeceVoiceOrb, type OrbState } from "./CeceVoiceOrb";
import {
  CeceCortexMark,
  CheckIcon,
  EstateBuildingIcon,
  MicIcon,
  PhoneRingIcon,
  VoiceWaveIcon,
} from "./icons";

interface CeceWebSurfaceProps {
  workspace: WorkspaceSnapshot;
  orbState: OrbState;
  amplitude: number;
  caption: string;
  subCue: string;
  leads: BuyerLeadMoment[];
  activeLeadId: string;
  compact?: boolean;
  onMicTap: () => void;
  onCycleWorkspace: (originX?: number, originY?: number) => void;
  onSpeakLead: (leadId: string) => void;
  onRingMobileForLead: (leadId: string) => void;
  onApproveLead: (leadId: string) => void;
  onBriefing: () => void;
}

export function CeceWebSurface({
  workspace,
  orbState,
  amplitude,
  caption,
  subCue,
  leads,
  activeLeadId,
  compact = false,
  onMicTap,
  onCycleWorkspace,
  onSpeakLead,
  onRingMobileForLead,
  onApproveLead,
  onBriefing,
}: CeceWebSurfaceProps) {
  const assistantName = workspace.assistant.assistantName;
  const primaryColor = workspace.branding.primaryColor;
  const accentColor = workspace.branding.accentColor;

  const orbAriaLabel =
    orbState === "speaking"
      ? `Interrupt ${assistantName}`
      : orbState === "listening"
        ? "Stop listening"
        : `Talk to ${assistantName}`;

  return (
    <section
      className="web-window"
      data-compact={compact}
      aria-label="CeCortex Web assistant workspace"
    >
      {/* Calm Architectural Window Header */}
      <div className="web-window-bar">
        <button
          type="button"
          className="web-brand-btn"
          onClick={(e) => onCycleWorkspace(e.clientX, e.clientY)}
          title="Switch workspace"
        >
          <span className="web-brand-mark" style={{ color: primaryColor }}>
            <CeceCortexMark size={20} />
          </span>
          <span className="web-brand-name">{workspace.tenant.name}</span>
        </button>

        <div className="web-bar-right">
          <span className="web-live-pill">
            <span className="live-dot" aria-hidden="true" />
            <span>Messenger</span>
          </span>
          <button
            type="button"
            className="web-brief-btn"
            onClick={onBriefing}
          >
            <VoiceWaveIcon size={15} />
            <span>Briefing</span>
          </button>
        </div>
      </div>

      {/* Ambient Voice Presence Pod */}
      <div className="web-voice-pod">
        <div className="web-orb-wrap">
          <CeceVoiceOrb
            state={orbState}
            amplitude={amplitude}
            primaryColor={primaryColor}
            accentColor={accentColor}
            size={compact ? 156 : 192}
            ariaLabel={orbAriaLabel}
            onClick={onMicTap}
          />
        </div>

        <div className="web-voice-copy">
          <span className="web-voice-cue">{subCue || assistantName}</span>
          <div className="web-caption-slot" aria-live="polite">
            <AnimatePresence mode="wait">
              <motion.p
                key={caption}
                className="web-caption"
                initial={{ opacity: 0, y: 5 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -5 }}
                transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              >
                {caption}
              </motion.p>
            </AnimatePresence>
          </div>

          <div className="web-voice-actions">
            <button
              type="button"
              className="web-mic-pill"
              data-listening={orbState === "listening"}
              onClick={onMicTap}
            >
              <MicIcon size={16} />
              <span>
                {orbState === "listening"
                  ? "Listening…"
                  : orbState === "ringing"
                    ? "Answer call"
                    : `Talk to ${assistantName}`}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Spacious Visual Buyer Queue (Zero Jargon, 1-Tap Voice/Click Approval) */}
      <div className="web-queue">
        <div className="web-queue-head">
          <span className="web-queue-title">Today</span>
          <span className="web-queue-count">
            {leads.filter((l) => l.status !== "approved").length} waiting
          </span>
        </div>

        <div className="web-lead-list">
          {leads.map((lead) => {
            const isApproved = lead.status === "approved";
            const isCalling = lead.id === activeLeadId && orbState === "ringing";
            const isActive = lead.id === activeLeadId;

            return (
              <motion.article
                key={lead.id}
                layout
                className="web-lead-card"
                data-active={isActive}
                data-approved={isApproved}
                transition={{ type: "spring", stiffness: 360, damping: 32 }}
              >
                <div className="web-lead-left">
                  <span
                    className="web-lead-icon"
                    style={{
                      color: primaryColor,
                      background: `color-mix(in srgb, ${primaryColor} 10%, transparent)`,
                    }}
                  >
                    <EstateBuildingIcon size={18} />
                  </span>

                  <div className="web-lead-meta">
                    <div className="web-lead-name-row">
                      <strong className="web-lead-name">{lead.buyerName}</strong>
                      {isCalling && (
                        <span className="web-calling-dot">Calling mobile</span>
                      )}
                      {lead.status === "held" && (
                        <span className="web-held-tag">Held</span>
                      )}
                    </div>
                    <span className="web-lead-sub">
                      {lead.property} · {lead.shortTag}
                    </span>
                  </div>
                </div>

                <div className="web-lead-actions">
                  <button
                    type="button"
                    className="web-icon-btn"
                    onClick={() => onSpeakLead(lead.id)}
                    aria-label={`Have ${assistantName} explain ${lead.buyerName}`}
                    title="Have Cece explain"
                  >
                    <VoiceWaveIcon size={16} />
                  </button>

                  <button
                    type="button"
                    className="web-icon-btn"
                    onClick={() => onRingMobileForLead(lead.id)}
                    aria-label={`Ring mobile app for ${lead.buyerName}`}
                    title="Ring mobile app"
                  >
                    <PhoneRingIcon size={16} />
                  </button>

                  {isApproved ? (
                    <motion.span
                      key="sent"
                      className="web-sent-pill"
                      initial={{ opacity: 0, scale: 0.9 }}
                      animate={{ opacity: 1, scale: 1 }}
                      transition={{ type: "spring", stiffness: 420, damping: 26 }}
                    >
                      <CheckIcon size={14} />
                      <span>Sent</span>
                    </motion.span>
                  ) : (
                    <button
                      type="button"
                      className="web-approve-btn"
                      onClick={() => onApproveLead(lead.id)}
                    >
                      Approve
                    </button>
                  )}
                </div>
              </motion.article>
            );
          })}
        </div>
      </div>
    </section>
  );
}

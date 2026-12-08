"use client";

import { AnimatePresence, motion } from "motion/react";
import { CeceVoiceOrb, type OrbState } from "./CeceVoiceOrb";
import {
  MicIcon,
  PhoneAnswerIcon,
  PhoneDeclineIcon,
  PhoneRingIcon,
  VoiceWaveIcon,
} from "./icons";

export type BuyerLeadStatus = "calling" | "waiting" | "approved" | "held";

export interface BuyerLeadMoment {
  id: string;
  buyerName: string;
  property: string;
  shortTag: string;
  primaryActionLabel: string;
  spokenBrief: string;
  spokenConfirm: string;
  status: BuyerLeadStatus;
}

interface CeceMobileSurfaceProps {
  workspaceName: string;
  assistantName: string;
  primaryColor: string;
  accentColor: string;
  orbState: OrbState;
  amplitude: number;
  caption: string;
  subCue: string;
  activeLead: BuyerLeadMoment;
  framed?: boolean;
  onAnswerCall: () => void;
  onDeclineCall: () => void;
  onMicTap: () => void;
  onApproveActive: () => void;
  onHoldActive: () => void;
  onRingCall: () => void;
  onBriefing: () => void;
}

export function CeceMobileSurface({
  workspaceName,
  assistantName,
  primaryColor,
  accentColor,
  orbState,
  amplitude,
  caption,
  subCue,
  activeLead,
  framed = true,
  onAnswerCall,
  onDeclineCall,
  onMicTap,
  onApproveActive,
  onHoldActive,
  onRingCall,
  onBriefing,
}: CeceMobileSurfaceProps) {
  const shortWorkspace = workspaceName.split(" ").slice(0, 2).join(" ");
  const liveBadge =
    orbState === "ringing"
      ? "Calling"
      : orbState === "speaking"
        ? "Speaking"
        : orbState === "listening"
          ? "Listening"
          : "Ready";

  const orbAriaLabel =
    orbState === "ringing"
      ? `Answer incoming call from ${assistantName}`
      : orbState === "speaking"
        ? `Interrupt ${assistantName}`
        : orbState === "listening"
          ? "Stop listening"
          : `Talk to ${assistantName}`;

  const showDecisionChips =
    orbState !== "ringing" &&
    (activeLead.status === "waiting" || activeLead.status === "calling");

  return (
    <section
      className="mobile-chassis"
      data-framed={framed}
      aria-label="Cece Mobile voice assistant"
    >
      {/* Native Mobile Status Bar */}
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

      {/* Minimal App Header */}
      <div className="mobile-app-header">
        <span className="mobile-tenant-tag">
          <span className="tenant-dot" style={{ background: primaryColor }} />
          <span>{shortWorkspace}</span>
        </span>
        <span className="mobile-state-pill" data-state={orbState}>
          {subCue || liveBadge}
        </span>
      </div>

      {/* Center Living Voice Orb */}
      <div className="mobile-voice-core">
        <CeceVoiceOrb
          state={orbState}
          amplitude={amplitude}
          primaryColor={primaryColor}
          accentColor={accentColor}
          size={212}
          ariaLabel={orbAriaLabel}
          onClick={onMicTap}
        />

        <div className="mobile-caption-slot" aria-live="polite">
          <AnimatePresence mode="wait">
            <motion.p
              key={caption}
              className="mobile-caption"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            >
              {caption}
            </motion.p>
          </AnimatePresence>
        </div>
      </div>

      {/* Bottom Contextual Call / Voice Dock */}
      <div className="mobile-dock">
        <AnimatePresence mode="wait">
          {orbState === "ringing" ? (
            <motion.div
              key="mobile-ringing"
              className="mobile-call-sheet"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
              transition={{ type: "spring", stiffness: 360, damping: 28 }}
            >
              <div className="mobile-caller-pill">
                <span className="mobile-caller-prop">{activeLead.property}</span>
                <span className="footer-sep" aria-hidden="true" />
                <span className="mobile-caller-name">{activeLead.buyerName}</span>
              </div>

              <div className="mobile-call-pair">
                <div className="mobile-action-col">
                  <button
                    type="button"
                    className="round-action round-decline"
                    onClick={onDeclineCall}
                    aria-label="Decline call"
                  >
                    <PhoneDeclineIcon size={21} />
                  </button>
                  <span className="mobile-action-label">Later</span>
                </div>

                <div className="mobile-action-col">
                  <button
                    type="button"
                    className="round-action round-answer"
                    onClick={onAnswerCall}
                    aria-label="Answer call"
                  >
                    <PhoneAnswerIcon size={21} />
                  </button>
                  <span className="mobile-action-label">Answer</span>
                </div>
              </div>
            </motion.div>
          ) : (
            <motion.div
              key="mobile-talk"
              className="mobile-talk-sheet"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
              transition={{ type: "spring", stiffness: 360, damping: 28 }}
            >
              <div className="mobile-chip-slot">
                {showDecisionChips && (
                  <div className="whisper-chips">
                    <button
                      type="button"
                      className="whisper-chip whisper-chip-primary"
                      onClick={onApproveActive}
                    >
                      {activeLead.primaryActionLabel}
                    </button>
                    <button
                      type="button"
                      className="whisper-chip"
                      onClick={onHoldActive}
                    >
                      Hold
                    </button>
                  </div>
                )}
              </div>

              <div className="mobile-mic-row">
                <button
                  type="button"
                  className="mobile-ghost-btn"
                  onClick={onRingCall}
                  aria-label="Simulate incoming call"
                  title="Ring call"
                >
                  <PhoneRingIcon size={17} />
                  <span>Ring</span>
                </button>

                <button
                  type="button"
                  className="round-action round-mic"
                  data-listening={orbState === "listening"}
                  onClick={onMicTap}
                  aria-label={
                    orbState === "listening" ? "Stop listening" : `Talk to ${assistantName}`
                  }
                >
                  <MicIcon size={22} />
                </button>

                <button
                  type="button"
                  className="mobile-ghost-btn"
                  onClick={onBriefing}
                  aria-label="Play voice briefing"
                  title="Briefing"
                >
                  <VoiceWaveIcon size={17} />
                  <span>Brief</span>
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <div className="mobile-home-bar" aria-hidden="true" />
      </div>
    </section>
  );
}

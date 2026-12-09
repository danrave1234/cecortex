"use client";

import { isUnintelligibleSpeech, redactSensitive } from "@cecortex/domain";
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  CeceAppContextPayload,
  CeceChatTurnResponse,
  CeceClientAction,
  CeceMemoryItem,
} from "./ceceActions";
import type { MoodId } from "./ceceLooks";
import { ceceSpeech, type WakeWatchStatus } from "./speechEngine";
import { normalizeCeceTranscript, parseWakeUtterance } from "./wakeWord";

/** About the last twelve exchanges: several minutes of talk. Older context is saved memory's job. */
export const CONVERSATION_MEMORY_MESSAGES = 24;

export type ConversationState = "idle" | "listening" | "thinking" | "talking";

export interface CeceConversationOptions {
  /** The app state sent with each turn; read when the turn starts. */
  getContext: () => CeceAppContextPayload;
  muted: boolean;
  /** Transcribe on the server (more accurate) rather than with the browser's recogniser. */
  preferServerTranscribe: boolean;
  /** Listen for "Hey Cece" while the screen is open. */
  wakeEnabled: boolean;
  voice?: string;
  provider?: string;
  onActions: (actions: CeceClientAction[]) => void;
  onMood?: (mood: MoodId, ms: number) => void;
  onMemories?: (memories: CeceMemoryItem[]) => void;
  /** A short message for the user, such as why she stopped listening. */
  onNotice?: (text: string) => void;
  /** The microphone was refused, by the user or the system. */
  onMicDenied?: () => void;
}

export interface CeceConversation {
  state: ConversationState;
  inConversation: boolean;
  /** What she said last, or is saying. */
  reply: string;
  /** What the user said or typed in this turn, censored. */
  heard: string;
  wakeStatus: WakeWatchStatus;
  /** Opens the microphone for a spoken request. */
  startListening: () => void;
  /** Stops listening, thinking and speaking, and closes the conversation. */
  end: () => void;
  /** Sends a typed request. */
  sendText: (text: string) => void;
  /** Says a line that did not come from a model turn, such as a confirmation. */
  say: (line: string) => void;
}

interface OpenTurn {
  text: string;
  inHistory: boolean;
}

type HistoryItem = { role: "user" | "assistant"; content: string };

/**
 * One conversation with Cece: listening, sending a turn to /api/cece/chat, speaking the reply,
 * and the rules around them. It follows the same behaviour as the desktop console:
 * - noise once keeps the microphone open; noise twice closes it,
 * - anything private heard by voice closes the microphone and nothing is sent,
 * - speaking while she thinks or talks stops her, and the earlier words are answered together
 *   with the new ones,
 * - after her reply she listens again until the user says goodbye.
 */
export function useCeceConversation(options: CeceConversationOptions): CeceConversation {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const [state, setState] = useState<ConversationState>("idle");
  const [inConversation, setInConversation] = useState(false);
  const [reply, setReply] = useState("");
  const [heard, setHeard] = useState("");
  const [wakeStatus, setWakeStatus] = useState<WakeWatchStatus>("off");

  const inConversationRef = useRef(false);
  const historyRef = useRef<HistoryItem[]>([]);
  const listenStopRef = useRef<(() => void) | null>(null);
  const stopInterruptWatchRef = useRef<(() => void) | null>(null);
  const turnSeqRef = useRef(0);
  const chatAbortRef = useRef<AbortController | null>(null);
  const openTurnRef = useRef<OpenTurn | null>(null);
  const carriedTextRef = useRef("");
  const unclearTurnsRef = useRef(0);

  const setConversation = useCallback((value: boolean) => {
    inConversationRef.current = value;
    setInConversation(value);
  }, []);

  const goIdle = useCallback(() => {
    setConversation(false);
    setState("idle");
  }, [setConversation]);

  const stopWatching = useCallback(() => {
    stopInterruptWatchRef.current?.();
    stopInterruptWatchRef.current = null;
  }, []);

  // Defined below; refs break the cycle between listening, sending and speaking.
  const listenRef = useRef<() => void>(() => {});
  const sendRef = useRef<(text: string, fromVoice: boolean, keepListening: boolean) => Promise<void>>(
    async () => {},
  );

  const interrupt = useCallback(() => {
    turnSeqRef.current += 1;
    chatAbortRef.current?.abort();
    chatAbortRef.current = null;
    stopInterruptWatchRef.current = null;
    const open = openTurnRef.current;
    openTurnRef.current = null;
    if (open) {
      carriedTextRef.current = open.text;
      if (open.inHistory) historyRef.current = historyRef.current.slice(0, -2);
    }
    ceceSpeech.stop();
    setConversation(true);
    listenRef.current();
  }, [setConversation]);

  const speak = useCallback(
    (
      line: string,
      opts: {
        endConversation?: boolean;
        listenAfter?: boolean;
        audioBase64?: string;
        voiceProvider?: string;
        onAudioBegin?: () => void;
      } = {},
    ) => {
      const { muted, voice, provider } = optionsRef.current;
      const onStart = () => {
        setState("talking");
        setReply(line);
        opts.onAudioBegin?.();
        if (inConversationRef.current) {
          stopWatching();
          stopInterruptWatchRef.current = ceceSpeech.watchForInterruption("speaking", interrupt);
        }
      };
      const onEnd = () => {
        stopWatching();
        openTurnRef.current = null;
        if (opts.endConversation) {
          goIdle();
          return;
        }
        if (opts.listenAfter || inConversationRef.current) {
          listenRef.current();
          return;
        }
        setState("idle");
      };
      if (opts.audioBase64) {
        void ceceSpeech.playBase64Audio(opts.audioBase64, line, opts.voiceProvider ?? "openai", {
          muted,
          onStart,
          onEnd,
        });
      } else {
        void ceceSpeech.speak(line, { muted, voice, provider, onStart, onEnd });
      }
    },
    [goIdle, interrupt, stopWatching],
  );

  const send = useCallback(
    async (utterance: string, fromVoice: boolean, keepListening: boolean) => {
      const opts = optionsRef.current;
      const cleaned = normalizeCeceTranscript(utterance);
      if (!cleaned && !fromVoice) return;

      // "Hey Cece" on its own: a chime and the microphone, no reply.
      const wake = parseWakeUtterance(cleaned);
      if (wake.matched && !wake.commandAfterWake) {
        ceceSpeech.stop();
        ceceSpeech.playWakeChime(opts.muted);
        setConversation(true);
        listenRef.current();
        return;
      }
      const heardText = wake.matched && wake.commandAfterWake ? wake.commandAfterWake : cleaned;

      const carried = carriedTextRef.current;
      carriedTextRef.current = "";
      if (carried && fromVoice && isUnintelligibleSpeech(heardText)) {
        // The interruption was a noise or her own echo: answer what was asked.
        void sendRef.current(carried, false, true);
        return;
      }

      if (fromVoice && isUnintelligibleSpeech(heardText)) {
        unclearTurnsRef.current += 1;
        if (unclearTurnsRef.current < 2) {
          opts.onMood?.("unsure", 1800);
          listenRef.current();
          return;
        }
        unclearTurnsRef.current = 0;
        listenStopRef.current?.();
        goIdle();
        setHeard("");
        return;
      }
      unclearTurnsRef.current = 0;

      // Private details overheard by voice close the microphone and nothing is sent.
      // Typed on purpose, the censored text goes on.
      const scan = redactSensitive(carried && fromVoice ? `${carried} ${heardText}` : heardText);
      if (fromVoice && scan.kinds.length > 0) {
        listenStopRef.current?.();
        ceceSpeech.stop();
        goIdle();
        opts.onMood?.("alert", 1600);
        setHeard("");
        setReply("That sounded private, so I stopped listening.");
        opts.onNotice?.("Nothing was sent or saved");
        return;
      }
      const text = scan.redacted;
      if (wake.matched) ceceSpeech.playWakeChime(opts.muted);

      setState("thinking");
      setHeard(text);

      const seq = ++turnSeqRef.current;
      const abort = new AbortController();
      chatAbortRef.current = abort;
      openTurnRef.current = { text, inHistory: false };
      stopWatching();
      if (fromVoice || inConversationRef.current) {
        stopInterruptWatchRef.current = ceceSpeech.watchForInterruption("thinking", interrupt);
      }

      try {
        const res = await fetch("/api/cece/chat", {
          method: "POST",
          signal: abort.signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            message: text,
            inConversation: fromVoice || inConversationRef.current,
            includeAudio: !opts.muted,
            history: historyRef.current.slice(-CONVERSATION_MEMORY_MESSAGES),
            context: opts.getContext(),
          }),
        });
        // The trial is used up: reloading shows the paywall in place of the app.
        if (res.status === 402) {
          window.location.reload();
          return;
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const turn = (await res.json()) as CeceChatTurnResponse;
        if (seq !== turnSeqRef.current) return;
        if (openTurnRef.current) openTurnRef.current.inHistory = true;
        if (Array.isArray(turn.memories)) opts.onMemories?.(turn.memories);
        historyRef.current = [
          ...historyRef.current.slice(-(CONVERSATION_MEMORY_MESSAGES - 2)),
          { role: "user", content: text },
          { role: "assistant", content: turn.spokenReply },
        ];

        if (turn.actions.some((a) => a.type === "call_action" && a.operation === "ring")) {
          stopWatching();
          opts.onActions(turn.actions);
          return;
        }
        speak(turn.spokenReply, {
          endConversation: turn.endConversation,
          listenAfter: keepListening && !turn.endConversation,
          audioBase64: turn.audioBase64,
          voiceProvider: turn.voiceProvider,
          onAudioBegin: () => {
            if (turn.actions.length > 0) opts.onActions(turn.actions);
          },
        });
      } catch {
        if (seq !== turnSeqRef.current) return;
        stopWatching();
        speak("I hit a snag. Try that again.");
      }
    },
    [goIdle, interrupt, setConversation, speak, stopWatching],
  );
  sendRef.current = send;

  const listen = useCallback(() => {
    // Once she is listening the interruption detector has done its job.
    stopWatching();
    ceceSpeech.stop();
    setState("listening");
    setHeard("");
    const session = ceceSpeech.listen({
      silenceTimeoutMs: 7500,
      preferServerTranscribe: optionsRef.current.preferServerTranscribe,
      onInterim: (partial) => setHeard(redactSensitive(normalizeCeceTranscript(partial)).redacted),
      onFinal: (finalText) => {
        void sendRef.current(finalText, true, false);
      },
      onSilenceTimeout: () => {
        if (carriedTextRef.current) {
          const carried = carriedTextRef.current;
          carriedTextRef.current = "";
          void sendRef.current(carried, false, true);
          return;
        }
        goIdle();
      },
      onError: (reason) => {
        goIdle();
        if (reason === "mic_denied") optionsRef.current.onMicDenied?.();
        else if (reason === "needs_stt_provider") optionsRef.current.onNotice?.("Voice input is not set up on the server yet");
        else if (reason === "listening_limit") optionsRef.current.onNotice?.("Today's voice listening is used up. Type to Cece instead.");
      },
      onEnd: () => {
        listenStopRef.current = null;
      },
    });
    listenStopRef.current = session.stop;
  }, [goIdle, stopWatching]);
  listenRef.current = listen;

  const startListening = useCallback(() => {
    ceceSpeech.unlockAudio();
    ceceSpeech.playWakeChime(optionsRef.current.muted);
    setConversation(true);
    listen();
  }, [listen, setConversation]);

  const end = useCallback(() => {
    turnSeqRef.current += 1;
    chatAbortRef.current?.abort();
    stopWatching();
    carriedTextRef.current = "";
    listenStopRef.current?.();
    ceceSpeech.stop();
    goIdle();
  }, [goIdle, stopWatching]);

  const sendText = useCallback(
    (text: string) => {
      ceceSpeech.unlockAudio();
      listenStopRef.current?.();
      void send(text, false, inConversationRef.current);
    },
    [send],
  );

  const say = useCallback((line: string) => speak(line), [speak]);

  // The wake phrase watcher belongs to whichever screen is open; set it up once.
  useEffect(() => {
    ceceSpeech.configureWakeWord({
      onWakeInterim: () => setState("listening"),
      onWakeTriggered: (commandAfterWake) => {
        setConversation(true);
        void sendRef.current(commandAfterWake ? `Hey Cece ${commandAfterWake}` : "Hey Cece", true, false);
      },
      onStatusChange: setWakeStatus,
    });
    return () => {
      ceceSpeech.setWakeWordEnabled(false);
      ceceSpeech.configureWakeWord(null);
      stopInterruptWatchRef.current?.();
      listenStopRef.current?.();
      ceceSpeech.stop();
    };
  }, [setConversation]);

  useEffect(() => {
    ceceSpeech.setWakeWordEnabled(options.wakeEnabled);
  }, [options.wakeEnabled]);

  return { state, inConversation, reply, heard, wakeStatus, startListening, end, sendText, say };
}

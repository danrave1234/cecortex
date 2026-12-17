"use client";

import { requireOnDevice, type OnDeviceSpeechStatus } from "./onDeviceSpeech";
import { downsampleTo16kPcm, reportListeningRefused, StreamingTranscriber } from "./streamingStt";
import { normalizeCeceTranscript, parseWakeUtterance } from "./wakeWord";

export type WakeWatchStatus =
  | "listening"
  | "needs-gesture"
  | "paused"
  | "blocked"
  | "unsupported"
  | "off";

export interface SpeakOptions {
  muted?: boolean;
  voice?: string;
  provider?: string;
  onStart?: (providerUsed?: string) => void;
  onEnd?: () => void;
}

export interface ListenOptions {
  conversation?: boolean;
  silenceTimeoutMs?: number;
  preferServerTranscribe?: boolean;
  /** Follow-ups to a local wake may never leave the local recognizer. */
  localOnly?: boolean;
  /** Credit saver must not fall through to recording and uploading when recognition fails. */
  allowServerFallback?: boolean;
  onInterim?: (transcript: string) => void;
  onFinal: (transcript: string) => void;
  onSilenceTimeout?: () => void;
  onError?: (reason: string) => void;
  onEnd?: () => void;
}

export interface ListenSession {
  /** Finish this sentence and submit what was heard. */
  stop(): void;
  /** Hang up without submitting a partial sentence or accepting a late transcript. */
  cancel(): void;
}

export interface WakeWordCallbacks {
  onWakeInterim?: () => void;
  onWakeTriggered: (commandAfterWake: string) => void;
  /** Speech was heard and transcribed but did not start with the wake phrase. */
  onHeardWithoutWake?: () => void;
  onStatusChange?: (status: WakeWatchStatus) => void;
  /** True while the wake phrase is being recognised on this device, false when off. */
  onPlacementChange?: (onDevice: boolean) => void;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: { transcript: string };
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

/*
 * Keeps the band a voice lives in. Below ~100 Hz is hum, fans, traffic and desk knocks; above
 * ~7 kHz is hiss. Neither carries words, both raise the level the speech detector sees, and
 * the clip sent for transcription is resampled to 16 kHz anyway (nothing above 8 kHz survives).
 */
function voiceBand(ctx: BaseAudioContext, source: AudioNode): AudioNode {
  const highPass = ctx.createBiquadFilter();
  highPass.type = "highpass";
  highPass.frequency.value = 100;
  highPass.Q.value = 0.707;
  const lowPass = ctx.createBiquadFilter();
  lowPass.type = "lowpass";
  lowPass.frequency.value = 7000;
  lowPass.Q.value = 0.707;
  source.connect(highPass);
  highPass.connect(lowPass);
  return lowPass;
}

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function microphoneIssue(error: unknown): string {
  const name = error && typeof error === "object" && "name" in error ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return "mic_denied";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "mic_missing";
  if (name === "NotReadableError" || name === "AbortError") return "mic_busy";
  return "mic_unsupported";
}

function canRecord(ctx: AudioContext | null): ctx is AudioContext {
  return Boolean(ctx && typeof ctx.createScriptProcessor === "function" &&
    typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getUserMedia === "function");
}

function encode16kWavBlob(pcm16: Int16Array): Blob {
  const sampleRate = 16000;
  const byteLength = pcm16.length * 2;
  const buffer = new ArrayBuffer(44 + byteLength);
  const view = new DataView(buffer);

  const writeStr = (off: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(off + i, str.charCodeAt(i));
    }
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + byteLength, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, byteLength, true);

  let pos = 44;
  for (let i = 0; i < pcm16.length; i++) {
    view.setInt16(pos, pcm16[i] ?? 0, true);
    pos += 2;
  }

  return new Blob([buffer], { type: "audio/wav" });
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const binary = window.atob(b64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export class CeceSpeechController {
  /** The workspace voice and transcription requests are charged to; set by the screen that owns it. */
  private workspaceId: string | null = null;

  setWorkspace(workspaceId: string | null): void {
    this.workspaceId = workspaceId?.trim() || null;
  }

  /** How speech becomes text: uploaded clips, or streamed to ElevenLabs while the user talks. */
  private listeningEngine: "standard" | "streaming" = "standard";

  setListeningEngine(engine: "standard" | "streaming"): void {
    this.listeningEngine = engine;
  }

  /**
   * The browser's recognition language for the workspace: "fil-PH" for Taglish. Anything that
   * must stay on the device keeps "en-US", because the on-device speech packs are English.
   */
  private browserLang = "en-US";

  setBrowserLang(lang: string): void {
    this.browserLang = /^[a-z]{2,3}-[A-Z]{2}$/.test(lang) ? lang : "en-US";
  }

  /** A new streamed utterance, or null when the workspace uses uploaded clips. */
  private startStream(): StreamingTranscriber | null {
    return this.listeningEngine === "streaming" && this.workspaceId
      ? StreamingTranscriber.start(this.workspaceId)
      : null;
  }

  /** Adds the workspace to a transcription upload, so the server can check and charge its allowance. */
  private withWorkspace(form: FormData): FormData {
    if (this.workspaceId) form.append("tenantId", this.workspaceId);
    return form;
  }
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private freqBins: Uint8Array | null = null;
  private activeSource: AudioBufferSourceNode | null = null;
  private activeAbort: AbortController | null = null;
  private fetchTimeoutTimer: number | null = null;
  private fallbackTimer: number | null = null;
  private synthSpeaking = false;
  private playbackEpoch = 0;

  // Foreground mic capture + live input analyser
  private inputAnalyser: AnalyserNode | null = null;
  private inputBins: Uint8Array | null = null;
  private micStream: MediaStream | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private micProcessor: ScriptProcessorNode | null = null;
  private micSilentGain: GainNode | null = null;

  private suspended = false;
  private currentListen: ListenSession | null = null;
  private stopInterruption: (() => void) | null = null;
  private wakeDeadline: ReturnType<typeof setTimeout> | null = null;
  private preferredDeviceId = "";


  private bufferCache = new Map<string, { buffer: AudioBuffer; provider: string }>();

  private activeRecognition: SpeechRecognitionLike | null = null;
  private wakeRecognition: SpeechRecognitionLike | null = null;
  private wakeCallbacks: WakeWordCallbacks | null = null;
  private wakeEnabled = false;
  private wakeBlocked = false;

  private onDeviceWake: OnDeviceSpeechStatus = "unavailable";
  private isCommandListening = false;
  private wakeRestartTimer: number | null = null;
  private wakeSettleTimer: number | null = null;
  private commandSilenceTimer: number | null = null;

  private ensureAudioContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    if (!this.audioCtx) {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (Ctor) {
        try {
          this.audioCtx = new Ctor();
          this.analyser = this.audioCtx.createAnalyser();
          this.analyser.fftSize = 256;
          this.analyser.smoothingTimeConstant = 0.78;
          this.analyser.connect(this.audioCtx.destination);
          this.freqBins = new Uint8Array(this.analyser.frequencyBinCount);
        } catch {
          // Some mobile webviews expose the constructor but cannot open an audio session.
          this.audioCtx = null;
          this.analyser = null;
          return null;
        }
      }
    }
    if (this.audioCtx && this.audioCtx.state === "suspended") {
      void this.audioCtx.resume().catch(() => {});
    }
    return this.audioCtx;
  }

  unlockAudio(): void {
    this.ensureAudioContext();
  }

  private getMicConstraints(): MediaTrackConstraints {
    const base: MediaTrackConstraints & { voiceIsolation?: boolean } = {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      // Voice isolation (where the browser and device offer it) removes more than noise
      // suppression: other voices and music too. Browsers without it ignore the request.
      voiceIsolation: true,
    };
    if (this.preferredDeviceId) {
      base.deviceId = { exact: this.preferredDeviceId };
    }
    return base;
  }

  setPreferredMicDeviceId(deviceId: string): void {
    const next = deviceId.trim();
    if (this.preferredDeviceId === next) return;
    this.preferredDeviceId = next;
    if (
      this.wakeEnabled &&
      !this.synthSpeaking &&
      !this.isCommandListening
    ) {
      this.pauseWakeRecognition();
      this.wakeBlocked = false;
      this.startWakeSession();
    }
  }

  getPreferredMicDeviceId(): string {
    return this.preferredDeviceId;
  }

  // Web Speech does not expose raw audio from a local wake session.
  getWakeMicLevel(): number { return 0; }

  setOnDeviceWakeStatus(status: OnDeviceSpeechStatus): void {
    this.onDeviceWake = status;
    if (this.wakeEnabled && status !== "available") this.disableWake("unsupported");
  }

  private serverAllowed = true;
  private cancelPaidCapture: (() => void) | null = null;

  // A Saver transition can revoke a recording, never start one.
  setServerSttAvailable(available: boolean): void {
    this.serverAllowed = available;
    if (!available) this.cancelPaidCapture?.();
  }

  private get captureBlocked(): boolean {
    return this.suspended || this.pageHidden;
  }

  private get pageHidden(): boolean {
    return typeof document !== "undefined" && (document.hidden || document.visibilityState === "hidden");
  }

  get captureSuspended(): boolean {
    return this.captureBlocked;
  }

  /** Only a direct mic or wake gesture can rearm a suspended page. */
  armCapture(): boolean {
    if (this.pageHidden) return false;
    this.suspended = false;
    return true;
  }

  suspendCapture(): void {
    this.suspended = true;
    this.disableWake("off");
    this.stopInterruption?.();
    this.currentListen?.cancel();
    this.stop();
  }

  bindCaptureLifecycle(onSuspend: () => void): () => void {
    const suspend = () => {
      this.suspendCapture();
      onSuspend();
    };
    const visibility = () => { if (this.pageHidden) suspend(); };
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", suspend);
    visibility();
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", suspend);
      this.suspendCapture();
    };
  }

  getOutputFrequencyData(): Uint8Array | null {
    if (!this.synthSpeaking || !this.analyser || !this.freqBins) return null;
    this.analyser.getByteFrequencyData(this.freqBins as Uint8Array<ArrayBuffer>);
    return this.freqBins;
  }

  getOutputVolume(): number {
    if (!this.synthSpeaking) return 0;
    const bins = this.getOutputFrequencyData();
    if (!bins || bins.length === 0) return 0.35;
    let sum = 0;
    const start = Math.floor(bins.length * 0.04);
    const end = Math.max(start + 1, Math.floor(bins.length * 0.45));
    for (let i = start; i < end; i++) {
      sum += bins[i] ?? 0;
    }
    return Math.min(1, (sum / ((end - start) * 255)) * 2.4);
  }

  getInputFrequencyData(): Uint8Array | null {
    if (!this.isCommandListening || !this.inputAnalyser || !this.inputBins) {
      return null;
    }
    this.inputAnalyser.getByteFrequencyData(
      this.inputBins as Uint8Array<ArrayBuffer>,
    );
    return this.inputBins;
  }

  getInputVolume(): number {
    if (!this.isCommandListening) return 0;
    const bins = this.getInputFrequencyData();
    if (!bins || bins.length === 0) return 0.28;
    let sum = 0;
    const start = Math.floor(bins.length * 0.04);
    const end = Math.max(start + 1, Math.floor(bins.length * 0.45));
    for (let i = start; i < end; i++) {
      sum += bins[i] ?? 0;
    }
    return Math.min(1, (sum / ((end - start) * 255)) * 2.6);
  }

  private cleanupMicStream(): void {
    if (this.micProcessor) {
      try {
        this.micProcessor.onaudioprocess = null;
        this.micProcessor.disconnect();
      } catch {
        // ignore
      }
      this.micProcessor = null;
    }
    if (this.micSilentGain) {
      try {
        this.micSilentGain.disconnect();
      } catch {
        // ignore
      }
      this.micSilentGain = null;
    }
    if (this.micSource) {
      try {
        this.micSource.disconnect();
      } catch {
        // ignore
      }
      this.micSource = null;
    }
    this.inputAnalyser = null;
    this.inputBins = null;
    if (this.micStream) {
      this.micStream.getTracks().forEach((t) => t.stop());
      this.micStream = null;
    }
  }

  private playTone(
    notes: Array<{
      freq: number;
      delay: number;
      dur: number;
      gain: number;
      type?: OscillatorType;
    }>,
    muted?: boolean,
  ): void {
    if (muted) return;
    const ctx = this.ensureAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    for (const n of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = n.type ?? "sine";
      osc.frequency.setValueAtTime(n.freq, now + n.delay);
      gain.gain.setValueAtTime(0.0001, now + n.delay);
      gain.gain.exponentialRampToValueAtTime(n.gain, now + n.delay + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + n.delay + n.dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + n.delay);
      osc.stop(now + n.delay + n.dur + 0.02);
    }
  }

  playWakeChime(muted?: boolean): void {
    this.playTone(
      [
        { freq: 659.25, delay: 0, dur: 0.095, gain: 0.036, type: "sine" },
        { freq: 987.77, delay: 0.065, dur: 0.135, gain: 0.04, type: "sine" },
      ],
      muted,
    );
  }

  playSleepChime(muted?: boolean): void {
    this.playTone(
      [
        { freq: 659.25, delay: 0, dur: 0.16, gain: 0.028, type: "sine" },
        { freq: 493.88, delay: 0.08, dur: 0.22, gain: 0.024, type: "sine" },
      ],
      muted,
    );
  }

  playRingChime(muted?: boolean): void {
    this.playTone(
      [
        { freq: 523.25, delay: 0, dur: 0.28, gain: 0.045, type: "sine" },
        { freq: 659.25, delay: 0.1, dur: 0.34, gain: 0.045, type: "sine" },
      ],
      muted,
    );
  }

  playConnectChime(muted?: boolean): void {
    this.playTone(
      [
        { freq: 440, delay: 0, dur: 0.18, gain: 0.04, type: "sine" },
        { freq: 587.33, delay: 0.08, dur: 0.22, gain: 0.042, type: "sine" },
      ],
      muted,
    );
  }

  playDoneChime(muted?: boolean): void {
    this.playTone(
      [
        { freq: 587.33, delay: 0, dur: 0.18, gain: 0.042, type: "sine" },
        { freq: 783.99, delay: 0.08, dur: 0.26, gain: 0.046, type: "sine" },
      ],
      muted,
    );
  }

  clearAudioCache(): void {
    this.bufferCache.clear();
  }

  async prewarm(phrases: string[], voice?: string, provider?: string): Promise<void> {
    if (typeof window === "undefined") return;
    for (const phrase of phrases) {
      const key = `${provider ?? "openai"}:${voice ?? "marin"}:${phrase}`;
      if (this.bufferCache.has(key)) continue;
      try {
        const res = await fetch("/api/cece/tts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: phrase, freeOnly: true, voice, provider, tenantId: this.workspaceId ?? undefined }),
          signal: AbortSignal.timeout(5500),
        });
        if (!res.ok) continue;
        const providerUsed = res.headers.get("X-Cece-Voice-Provider") ?? "neural";
        const arrBuf = await res.arrayBuffer();
        const ctx = this.ensureAudioContext();
        if (!ctx) continue;
        const decoded = await ctx.decodeAudioData(arrBuf.slice(0));
        this.bufferCache.set(key, { buffer: decoded, provider: providerUsed });
      } catch {
        // Ignore prewarm failures
      }
    }
  }

  stop(): void {
    this.playbackEpoch++;
    if (this.fetchTimeoutTimer !== null) {
      window.clearTimeout(this.fetchTimeoutTimer);
      this.fetchTimeoutTimer = null;
    }
    if (this.activeAbort) {
      this.activeAbort.abort("manual_stop");
      this.activeAbort = null;
    }
    if (this.activeSource) {
      try {
        this.activeSource.onended = null;
        this.activeSource.stop();
        this.activeSource.disconnect();
      } catch {
        // ignore
      }
      this.activeSource = null;
    }
    if (this.fallbackTimer !== null) {
      window.clearTimeout(this.fallbackTimer);
      this.fallbackTimer = null;
    }
    this.synthSpeaking = false;
  }

  /** A manual hang-up skips speech's normal completion callback. */
  endConversation(): void {
    this.stop();
    this.scheduleWakeResume(220);
  }

  private playDecodedBuffer(
    decoded: AudioBuffer,
    providerUsed: string,
    options: SpeakOptions,
    finish: () => void,
  ): void {
    const ctx = this.ensureAudioContext();
    const analyser = this.analyser;
    if (!ctx || !analyser || !this.synthSpeaking) {
      return;
    }
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => {});
    }

    const source = ctx.createBufferSource();
    source.buffer = decoded;
    source.connect(analyser);
    this.activeSource = source;

    let done = false;
    const safeFinish = () => {
      if (done) return;
      done = true;
      finish();
    };

    source.onended = safeFinish;
    options.onStart?.(providerUsed);
    source.start(0);

    const durationMs = Math.max(700, Math.round(decoded.duration * 1000));
    this.fallbackTimer = window.setTimeout(safeFinish, durationMs + 650);
  }

  /**
   * Plays pre-synthesized base64 audio returned inline by /api/cece/chat
   * with 0ms gap between caption display and audio onset.
   */
  async playBase64Audio(
    audioBase64: string,
    textForFallbackTiming: string,
    providerUsed: string,
    options: SpeakOptions = {},
  ): Promise<void> {
    this.stop();
    const epoch = this.playbackEpoch;

    if (typeof window === "undefined") {
      options.onStart?.(providerUsed);
      options.onEnd?.();
      return;
    }

    this.pauseWakeRecognition();
    this.synthSpeaking = true;

    const finish = () => {
      if (epoch !== this.playbackEpoch) return;
      this.synthSpeaking = false;
      this.activeSource = null;
      if (this.fallbackTimer !== null) {
        window.clearTimeout(this.fallbackTimer);
        this.fallbackTimer = null;
      }
      options.onEnd?.();
      if (!this.synthSpeaking && !this.isCommandListening) {
        this.scheduleWakeResume(220);
      }
    };

    const estimatedMs = Math.max(
      1200,
      Math.min(8000, textForFallbackTiming.length * 46),
    );

    if (options.muted || !audioBase64) {
      options.onStart?.("muted");
      this.fallbackTimer = window.setTimeout(finish, estimatedMs);
      return;
    }

    try {
      const ctx = this.ensureAudioContext();
      if (!ctx) throw new Error("No AudioContext");
      const arrBuf = base64ToArrayBuffer(audioBase64);
      const decoded = await ctx.decodeAudioData(arrBuf);
      if (!this.synthSpeaking || epoch !== this.playbackEpoch) return;
      this.playDecodedBuffer(decoded, providerUsed, options, finish);
    } catch {
      if (epoch !== this.playbackEpoch) return;
      options.onStart?.("visual-cadence");
      this.fallbackTimer = window.setTimeout(finish, estimatedMs);
    }
  }

  async speak(text: string, options: SpeakOptions = {}): Promise<void> {
    this.stop();
    const epoch = this.playbackEpoch;

    if (typeof window === "undefined") {
      options.onEnd?.();
      return;
    }

    this.pauseWakeRecognition();
    this.synthSpeaking = true;

    const finish = () => {
      if (epoch !== this.playbackEpoch) return;
      if (this.fetchTimeoutTimer !== null) {
        window.clearTimeout(this.fetchTimeoutTimer);
        this.fetchTimeoutTimer = null;
      }
      this.synthSpeaking = false;
      this.activeSource = null;
      if (this.fallbackTimer !== null) {
        window.clearTimeout(this.fallbackTimer);
        this.fallbackTimer = null;
      }
      options.onEnd?.();
      if (!this.synthSpeaking && !this.isCommandListening) {
        this.scheduleWakeResume(220);
      }
    };

    const estimatedMs = Math.max(1200, Math.min(8000, text.length * 46));

    if (options.muted) {
      options.onStart?.("muted");
      this.fallbackTimer = window.setTimeout(finish, estimatedMs);
      return;
    }

    const cacheKey = `${options.provider ?? "openai"}:${options.voice ?? "marin"}:${text}`;
    const ctx = this.ensureAudioContext();

    try {
      let entry = this.bufferCache.get(cacheKey);
      if (!entry) {
        const controller = new AbortController();
        this.activeAbort = controller;
        this.fetchTimeoutTimer = window.setTimeout(() => {
          controller.abort("timeout");
        }, 6500);

        const res = await fetch("/api/cece/tts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text,
            // Paid chat audio arrives with the turn. Client greetings and fallback lines stay free.
            freeOnly: true,
            voice: options.voice,
            provider: options.provider,
            tenantId: this.workspaceId ?? undefined,
          }),
          signal: controller.signal,
        });

        if (epoch !== this.playbackEpoch) return;
        if (this.fetchTimeoutTimer !== null) {
          window.clearTimeout(this.fetchTimeoutTimer);
          this.fetchTimeoutTimer = null;
        }

        if (!res.ok) throw new Error(`TTS HTTP ${res.status}`);
        const providerUsed = res.headers.get("X-Cece-Voice-Provider") ?? "neural";
        const arrBuf = await res.arrayBuffer();
        if (!ctx) throw new Error("No AudioContext");
        const decoded = await ctx.decodeAudioData(arrBuf.slice(0));
        entry = { buffer: decoded, provider: providerUsed };
        if (this.bufferCache.size >= 30) {
          const oldest = this.bufferCache.keys().next().value;
          if (oldest) this.bufferCache.delete(oldest);
        }
        this.bufferCache.set(cacheKey, entry);
      }

      if (!this.synthSpeaking || epoch !== this.playbackEpoch) return;
      this.activeAbort = null;
      this.playDecodedBuffer(entry.buffer, entry.provider, options, finish);
    } catch {
      if (epoch !== this.playbackEpoch) return;
      options.onStart?.("visual-cadence");
      this.fallbackTimer = window.setTimeout(finish, estimatedMs);
    }
  }

  /**
   * Watches the microphone while Cece is thinking or speaking and calls `onVoice` once the user
   * starts talking, so she can be interrupted the way a person can. Returns a function that
   * stops watching. If the microphone is unavailable it does nothing and she is simply not
   * interruptible by voice.
   */
  watchForInterruption(mode: "thinking" | "speaking", onVoice: () => void): () => void {
    this.stopInterruption?.();
    if (this.captureBlocked || this.wakeBlocked) return () => {};
    let stopped = false;
    let stream: MediaStream | null = null;
    let source: MediaStreamAudioSourceNode | null = null;
    let timer: number | null = null;

    const stop = () => {
      stopped = true;
      clearTimeout(limit);
      if (this.stopInterruption === stop) this.stopInterruption = null;
      if (timer !== null) window.clearInterval(timer);
      timer = null;
      source?.disconnect();
      source = null;
      stream?.getTracks().forEach((track) => track.stop());
      stream = null;
    };

    const limit = setTimeout(stop, 45000);
    this.stopInterruption = stop;
    void (async () => {
      try {
        const ctx = this.ensureAudioContext();
        if (!ctx || !navigator.mediaDevices?.getUserMedia) return;
        const opened = await navigator.mediaDevices.getUserMedia({ audio: this.getMicConstraints() });
        if (stopped || this.captureBlocked) {
          opened.getTracks().forEach((track) => track.stop());
          return;
        }
        stream = opened;
        source = ctx.createMediaStreamSource(opened);
        const meter = ctx.createAnalyser();
        meter.fftSize = 1024;
        source.connect(meter);
        const samples = new Float32Array(meter.fftSize);

        // While she speaks the microphone also hears her, even after echo cancellation,
        // so the bar for "that is the user" sits well above it.
        const minimumBar = mode === "speaking" ? 0.06 : 0.025;
        const startedAt = performance.now();
        let noise = 0.01;
        let voicedTicks = 0;

        timer = window.setInterval(() => {
          if (stopped || this.captureBlocked) return;
          meter.getFloatTimeDomainData(samples);
          let sumSq = 0;
          for (const v of samples) sumSq += v * v;
          const rms = Math.sqrt(sumSq / samples.length);
          const bar = Math.max(minimumBar, noise * 3);
          // The first moments only measure the room (a chime, her first syllable).
          if (performance.now() - startedAt < 400 || rms < bar) {
            noise = Math.min(0.05, noise * 0.9 + rms * 0.1);
            voicedTicks = Math.max(0, voicedTicks - 1);
            return;
          }
          voicedTicks += 1;
          // About a third of a second of sustained voice, so a cough or a door does not stop her.
          if (voicedTicks >= 10) {
            stop();
            onVoice();
          }
        }, 30);
      } catch {
        stop();
      }
    })();

    return stop;
  }

  configureWakeWord(callbacks: WakeWordCallbacks | null): void {
    this.wakeCallbacks = callbacks;
  }

  private disableWake(status: "blocked" | "unsupported" | "off"): void {
    if (status === "unsupported") this.onDeviceWake = "unavailable";
    this.wakeEnabled = false;
    this.wakeBlocked = status === "blocked";
    if (this.wakeDeadline !== null) clearTimeout(this.wakeDeadline);
    this.wakeDeadline = null;
    this.pauseWakeRecognition();
    this.wakeCallbacks?.onPlacementChange?.(false);
    this.wakeCallbacks?.onStatusChange?.(status);
  }

  setWakeWordEnabled(enabled: boolean): void {
    if (!enabled || this.captureBlocked) return this.disableWake("off");
    if (this.onDeviceWake !== "available") return this.disableWake("unsupported");
    this.wakeEnabled = true;
    this.wakeBlocked = false;
    if (this.wakeDeadline !== null) clearTimeout(this.wakeDeadline);
    this.wakeDeadline = setTimeout(() => this.disableWake("off"), 5 * 60_000);
    if (this.synthSpeaking || this.isCommandListening) this.wakeCallbacks?.onStatusChange?.("paused");
    else this.startWakeSession();
  }

  retryWakeWord(): void {
    this.setWakeWordEnabled(true);
  }

  private pauseWakeRecognition(): void {
    if (this.wakeRestartTimer !== null) {
      window.clearTimeout(this.wakeRestartTimer);
      this.wakeRestartTimer = null;
    }
    if (this.wakeSettleTimer !== null) {
      window.clearTimeout(this.wakeSettleTimer);
      this.wakeSettleTimer = null;
    }
    if (this.wakeRecognition) {
      try {
        this.wakeRecognition.onend = null;
        this.wakeRecognition.onresult = null;
        this.wakeRecognition.onerror = null;
        this.wakeRecognition.abort();
      } catch {
        // ignore
      }
      this.wakeRecognition = null;
    }

    if (this.wakeEnabled && !this.wakeBlocked) {
      this.wakeCallbacks?.onStatusChange?.("paused");
    }
  }

  private scheduleWakeResume(delayMs: number): void {
    if (
      this.captureBlocked || !this.wakeEnabled ||
      this.wakeBlocked ||
      this.synthSpeaking ||
      this.isCommandListening
    ) {
      return;
    }
    if (this.wakeRestartTimer !== null) {
      window.clearTimeout(this.wakeRestartTimer);
    }
    this.wakeRestartTimer = window.setTimeout(() => {
      this.wakeRestartTimer = null;
      this.startWakeSession();
    }, delayMs);
  }

  private startWakeSession(): void {
    if (this.captureBlocked || !this.wakeEnabled || this.wakeBlocked || this.synthSpeaking || this.isCommandListening) return;
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor || this.onDeviceWake !== "available") return this.disableWake("unsupported");
    this.pauseWakeRecognition();
    let recognition: SpeechRecognitionLike;
    try {
      recognition = new Ctor();
      recognition.lang = "en-US";
      recognition.continuous = true;
      recognition.interimResults = true;
      requireOnDevice(recognition);
    } catch {
      return this.disableWake("unsupported");
    }
    this.wakeRecognition = recognition;
    const current = () => this.wakeRecognition === recognition && !this.captureBlocked && this.wakeEnabled;

    let wakeNotified = false;
    let settled = false;
    let latestCommand = "";

    const triggerWake = () => {
      if (settled || !current()) return;
      settled = true;
      this.pauseWakeRecognition();
      this.wakeCallbacks?.onWakeTriggered(latestCommand);
    };

    recognition.onresult = (event) => {
      if (settled || !current()) return;
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        if (!res) continue;
        const transcript = (res[0]?.transcript ?? "").trim();
        if (!transcript) continue;

        const parsed = parseWakeUtterance(transcript);
        if (parsed.matched) {
          latestCommand = parsed.commandAfterWake;
          if (!wakeNotified) {
            wakeNotified = true;
            this.wakeCallbacks?.onWakeInterim?.();
          }
          if (this.wakeSettleTimer !== null) {
            window.clearTimeout(this.wakeSettleTimer);
          }
          if (res.isFinal) {
            this.wakeSettleTimer = window.setTimeout(
              triggerWake,
              latestCommand.length > 0 ? 40 : 220,
            );
          } else {
            this.wakeSettleTimer = window.setTimeout(triggerWake, 800);
          }
        }
      }
    };

    recognition.onerror = (event) => {
      if (!current() || event.error === "no-speech") return;
      this.disableWake(event.error === "not-allowed" || event.error === "audio-capture" ? "blocked" : "unsupported");
    };
    recognition.onend = () => {
      if (!current()) return;
      if (wakeNotified) return triggerWake();
      this.wakeRecognition = null;
      this.scheduleWakeResume(500);
    };
    try {
      recognition.start();
      if (current()) {
        this.wakeCallbacks?.onPlacementChange?.(true);
        this.wakeCallbacks?.onStatusChange?.("listening");
      }
    } catch (error) {
      this.disableWake(microphoneIssue(error) === "mic_denied" ? "blocked" : "unsupported");
    }
  }

  private unavailableListen(options: ListenOptions, reason: string): ListenSession {
    this.isCommandListening = false;
    if (this.wakeEnabled) {
      this.disableWake(["mic_denied", "mic_busy", "mic_missing"].includes(reason) ? "blocked" : "unsupported");
    }
    options.onError?.(reason);
    options.onEnd?.();
    return { stop() {}, cancel() {} };
  }

  /**
   * 16 kHz mono PCM -> WAV capture with rolling live transcription every ~950ms
   * while the user is still speaking, plus an end-of-speech pause that grows with how long they talk.
   */
  private startStreamingWavListen(options: ListenOptions): ListenSession {
    if (this.captureBlocked || !this.serverAllowed || options.localOnly || !options.preferServerTranscribe || options.allowServerFallback === false) {
      return this.unavailableListen(options, "needs_stt_provider");
    }
    const upload = new AbortController();
    const ctx = this.ensureAudioContext();
    if (!canRecord(ctx)) return this.unavailableListen(options, "mic_unsupported");
    this.isCommandListening = true;
    let ended = false;
    const idle = setTimeout(() => {
      if (!finished && !heardSpeech) {
        cancel();
        options.onSilenceTimeout?.();
      }
    }, options.silenceTimeoutMs);
    const cleanup = () => {
      clearTimeout(idle);
      this.cancelPaidCapture = null;
      upload.abort();
    };
    // Every way this session ends must hand the microphone back to the "Hey Cece" watcher.
    // Without this the watcher stayed paused after a listen that ended in silence.
    const endSession = () => {
      if (ended) return;
      ended = true;
      cleanup();
      options.onEnd?.();
      if (!this.synthSpeaking && !this.isCommandListening) this.scheduleWakeResume(220);
    };
    let finished = false;
    let cancelled = false;

    const chunks: Float32Array[] = [];
    let heardSpeech = false;
    let lastVoiceChunkIndex = 0;
    let lastSnapshotChunkIndex = 0;
    let lastInterimText = "";
    let inFlightInterim: Promise<string> | null = null;
    let inFlightSnapshotEndIndex = 0;
    let sampleRate = 48000;
    // The utterance being streamed, when the workspace streams. Its partial text replaces the
    // uploaded caption snapshots, and its final text replaces the final upload.
    let liveStream: StreamingTranscriber | null = null;

    const uploadWav = async (slice: Float32Array[]): Promise<{
      text: string;
      error?: string;
    }> => {
      if (cancelled || this.captureBlocked) return { text: "" };
      const pcm16 = downsampleTo16kPcm(slice, sampleRate);
      const wav = encode16kWavBlob(pcm16);
      const fd = new FormData();
      fd.append("file", wav, "speech.wav");
      const res = await fetch("/api/cece/transcribe", {
        method: "POST",
        body: this.withWorkspace(fd),
        signal: AbortSignal.any([upload.signal, AbortSignal.timeout(10000)]),
      });
      const data = (await res.json()) as { text?: string; error?: string };
      if (cancelled) return { text: "" };
      if (!res.ok) {
        reportListeningRefused(res.status);
        return { text: "", error: data.error ?? "transcribe_failed" };
      }
      return { text: normalizeCeceTranscript(data.text ?? "") };
    };

    const cancel = () => {
      if (ended) return;
      cancelled = true;
      upload.abort();
      liveStream?.cancel();
      if (!finished) {
        finished = true;
        this.cleanupMicStream();
        this.isCommandListening = false;
      }
      endSession();
    };

    this.cancelPaidCapture = () => {
      cancel();
      options.onError?.("listening_limit");
    };

    const finishCapture = async () => {
      if (finished) return;
      finished = true;

      const finalChunks = chunks.slice();
      this.cleanupMicStream();
      this.isCommandListening = false;

      if (!heardSpeech || finalChunks.length < 2) {
        liveStream?.cancel();
        options.onSilenceTimeout?.();
        endSession();
        return;
      }

      if (liveStream) {
        const streamed = await liveStream.finish();
        if (cancelled) return;
        // Null means streaming failed: fall through to the upload below, so nothing is lost.
        if (streamed !== null) {
          const cleaned = normalizeCeceTranscript(streamed);
          if (cleaned) {
            const parsed = parseWakeUtterance(cleaned);
            options.onFinal(parsed.matched && parsed.commandAfterWake ? parsed.commandAfterWake : cleaned);
          } else {
            options.onSilenceTimeout?.();
          }
          endSession();
          return;
        }
      }

      // If an interim snapshot ALREADY captured all voiced frames, reuse it for 0ms extra wait!
      if (lastVoiceChunkIndex <= lastSnapshotChunkIndex && lastInterimText) {
        const cleaned = normalizeCeceTranscript(lastInterimText);
        const parsed = parseWakeUtterance(cleaned);
        options.onFinal(
          parsed.matched && parsed.commandAfterWake
            ? parsed.commandAfterWake
            : cleaned,
        );
        endSession();
        return;
      }

      if (
        inFlightInterim &&
        lastVoiceChunkIndex <= inFlightSnapshotEndIndex
      ) {
        const awaited = await inFlightInterim.catch(() => "");
        if (cancelled) return;
        if (awaited) {
          const cleaned = normalizeCeceTranscript(awaited);
          const parsed = parseWakeUtterance(cleaned);
          options.onFinal(
            parsed.matched && parsed.commandAfterWake
              ? parsed.commandAfterWake
              : cleaned,
          );
          endSession();
          return;
        }
      }

      if (!lastInterimText) {
        options.onInterim?.("Transcribing…");
      }

      try {
        const res = await uploadWav(finalChunks);
        if (cancelled) return;
        if (res.error) {
          options.onError?.(res.error);
        } else if (res.text) {
          const parsed = parseWakeUtterance(res.text);
          options.onFinal(
            parsed.matched && parsed.commandAfterWake
              ? parsed.commandAfterWake
              : res.text,
          );
        } else {
          options.onSilenceTimeout?.();
        }
      } catch {
        if (cancelled) return;
        options.onError?.("transcribe_failed");
      }
      endSession();
    };

    void (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: this.getMicConstraints(),
        });
        if (finished || this.captureBlocked) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        if (ctx.state === "suspended") {
          stream.getTracks().forEach((t) => t.stop());
          finished = ended = true;
          cleanup();
          this.unavailableListen(options, "mic_needs_gesture");
          return;
        }

        sampleRate = ctx.sampleRate;
        this.micStream = stream;
        this.micSource = ctx.createMediaStreamSource(stream);
        this.inputAnalyser = ctx.createAnalyser();
        this.inputAnalyser.fftSize = 256;
        this.inputAnalyser.smoothingTimeConstant = 0.72;
        this.inputBins = new Uint8Array(this.inputAnalyser.frequencyBinCount);

        const proc = ctx.createScriptProcessor(2048, 1, 1);
        const silentGain = ctx.createGain();
        silentGain.gain.value = 0;

        this.micProcessor = proc;
        this.micSilentGain = silentGain;
        const filtered = voiceBand(ctx, this.micSource);
        filtered.connect(this.inputAnalyser);
        filtered.connect(proc);
        proc.connect(silentGain);
        silentGain.connect(ctx.destination);

        const PRE_ROLL_FRAMES = 12;
        const WINDOW_FRAMES = 8;
        const startedAt = performance.now();
        let lastVoiceAt = startedAt;
        let lastInterimSentAt = startedAt;
        let noiseFloor = 0.008;
        let preRoll: Float32Array[] = [];
        let recentRms: number[] = [];
        const initialSilenceMs = options.silenceTimeoutMs ?? 7500;
        // Long enough for someone to explain something at length before she must answer.
        const maxDurationMs = 45000;
        let speechStartedAt = 0;
        // How long a pause means "I have finished". People pause to think mid-thought, more so the
        // longer they talk, and a sentence left hanging on a joining word is plainly not over.
        const TRAILING_OFF = /\b(?:and|but|so|because|then|or|if|when|that|which|with|to|for|of|the|a|um|uh)[,.…]*$/i;
        const endPauseMs = (now: number): number => {
          if (TRAILING_OFF.test(lastInterimText.trim())) return 2000;
          // A short request is usually finished at the first real pause; a longer one gets more room.
          return now - speechStartedAt > 4000 ? 1300 : 800;
        };

        proc.onaudioprocess = (ev) => {
          if (finished || this.captureBlocked) return;
          const input = ev.inputBuffer.getChannelData(0);
          let sumSq = 0;
          for (let i = 0; i < input.length; i++) {
            const v = input[i] ?? 0;
            sumSq += v * v;
          }
          const rms = Math.sqrt(sumSq / input.length);
          const now = performance.now();
          const speechThreshold = Math.max(0.015, noiseFloor * 2.5);
          const frameCopy = new Float32Array(input);

          if (!heardSpeech) {
            preRoll.push(frameCopy);
            if (preRoll.length > PRE_ROLL_FRAMES) {
              preRoll.shift();
            }
            recentRms.push(rms);
            if (recentRms.length > WINDOW_FRAMES) {
              recentRms.shift();
            }

            let voicedCount = 0;
            let windowPeakRms = 0;
            for (const r of recentRms) {
              if (r > speechThreshold) voicedCount++;
              if (r > windowPeakRms) windowPeakRms = r;
            }

            if (voicedCount >= 4 && windowPeakRms >= Math.max(0.02, noiseFloor * 3)) {
              heardSpeech = true;
              speechStartedAt = now;
              lastVoiceAt = now;
              lastInterimSentAt = now;
              chunks.push(...preRoll);
              preRoll = [];
              liveStream = this.startStream();
              if (liveStream) {
                liveStream.onPartial = (text) => {
                  if (finished) return;
                  lastInterimText = normalizeCeceTranscript(text);
                  options.onInterim?.(lastInterimText);
                };
                liveStream.push(chunks, sampleRate);
              }
              recentRms = [];
              lastVoiceChunkIndex = chunks.length;
            } else if (rms <= speechThreshold) {
              noiseFloor = Math.min(
                0.05,
                Math.max(0.003, noiseFloor * 0.96 + rms * 0.04),
              );
            }
          } else {
            chunks.push(frameCopy);
            liveStream?.push([frameCopy], sampleRate);
            if (rms > Math.max(0.013, speechThreshold * 0.7)) {
              lastVoiceAt = now;
              lastVoiceChunkIndex = chunks.length;
            }
          }

          // A rolling caption while talking. Each snapshot re-sends everything said so far, so they
          // are spaced out: every one is a full transcription, billed and waited on like the last.
          if (
            heardSpeech &&
            !liveStream &&
            !inFlightInterim &&
            chunks.length >= 12 &&
            now - lastInterimSentAt >= 1800 &&
            lastVoiceChunkIndex > lastSnapshotChunkIndex
          ) {
            lastInterimSentAt = now;
            const snapshot = chunks.slice();
            const snapshotEnd = snapshot.length;
            inFlightSnapshotEndIndex = snapshotEnd;
            inFlightInterim = uploadWav(snapshot)
              .then((res) => {
                if (!finished && res.text) {
                  lastInterimText = res.text;
                  lastSnapshotChunkIndex = snapshotEnd;
                  options.onInterim?.(res.text);
                }
                return res.text;
              })
              .catch(() => "")
              .finally(() => {
                inFlightInterim = null;
              });
          }

          // End of speech: she waits out a natural pause instead of answering at the first gap.
          if (heardSpeech && now - lastVoiceAt > endPauseMs(now)) {
            void finishCapture();
            return;
          }
          if (!heardSpeech && now - startedAt > initialSilenceMs) {
            cancel();
            options.onSilenceTimeout?.();
            return;
          }
          if (now - startedAt > maxDurationMs) {
            void finishCapture();
          }
        };
      } catch (error) {
        if (finished) return;
        finished = ended = true;
        cleanup();
        this.cleanupMicStream();
        this.unavailableListen(options, microphoneIssue(error));
      }
    })();

    return { stop: () => void finishCapture(), cancel };
  }

  listen(options: ListenOptions): ListenSession {
    if (this.captureBlocked) return this.unavailableListen(options, "mic_needs_gesture");
    this.currentListen?.cancel();
    let ended = false;
    let session: ListenSession;
    const idleMs = Math.min(15000, Math.max(250, options.silenceTimeoutMs || 7500));
    // Wall-clock backstop for stalled devices, permission prompts and missing onend.
    const limit = setTimeout(() => {
      if (ended) return;
      session.cancel();
      options.onError?.("listening_timeout");
    }, 45000);
    session = this.beginListen({
      ...options,
      silenceTimeoutMs: idleMs,
      onEnd: () => {
        ended = true;
        clearTimeout(limit);
        if (this.currentListen === session) this.currentListen = null;
        options.onEnd?.();
      },
    });
    if (!ended) this.currentListen = session;
    return session;
  }

  private beginListen(options: ListenOptions): ListenSession {
    this.stop();
    this.wakeBlocked = false;
    this.pauseWakeRecognition();
    this.cleanupMicStream();

    if (this.activeRecognition) {
      const previous = this.activeRecognition;
      this.activeRecognition = null;
      try {
        previous.abort();
      } catch {
        // ignore
      }
    }
    if (this.commandSilenceTimer !== null) {
      window.clearTimeout(this.commandSilenceTimer);
      this.commandSilenceTimer = null;
    }

    const Ctor = getSpeechRecognitionCtor();
    const onDevice = this.onDeviceWake === "available";
    if (options.localOnly && (!onDevice || !Ctor)) return this.unavailableListen(options, "local_unavailable");
    if (!options.localOnly && this.serverAllowed && options.preferServerTranscribe && options.allowServerFallback !== false &&
        canRecord(this.ensureAudioContext())) return this.startStreamingWavListen(options);
    if (!Ctor) return this.startStreamingWavListen(options);

    let recognition: SpeechRecognitionLike;
    try {
      recognition = new Ctor();
      recognition.lang = onDevice ? "en-US" : this.browserLang;
      recognition.continuous = !!options.conversation;
      recognition.interimResults = true;
      if (onDevice) requireOnDevice(recognition);
    } catch (error) {
      if (microphoneIssue(error) === "mic_denied") return this.unavailableListen(options, "mic_denied");
      if (onDevice) this.disableWake("unsupported");
      return this.unavailableListen(options, onDevice ? "local_unavailable" : "mic_unsupported");
    }
    this.activeRecognition = recognition;
    this.isCommandListening = true;

    let finalTranscript = "";
    let lastInterim = "";
    let stopping = false;

    // Detach before aborting. Some browsers deliver onend synchronously with interim words.
    const release = (abort: boolean) => {
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      if (this.commandSilenceTimer !== null) {
        window.clearTimeout(this.commandSilenceTimer);
        this.commandSilenceTimer = null;
      }
      this.activeRecognition = null;
      this.isCommandListening = false;
      if (abort) {
        try {
          recognition.abort();
        } catch {
          // The browser may already have stopped the recogniser.
        }
      }
    };

    const finish = () => {
      if (this.activeRecognition !== recognition) return;
      if (stopping) return;
      stopping = true;
      if (this.commandSilenceTimer !== null) window.clearTimeout(this.commandSilenceTimer);
      this.commandSilenceTimer = window.setTimeout(() => {
        if (this.activeRecognition !== recognition) return;
        complete(true);
      }, 1000);
      try {
        recognition.stop();
      } catch {
        recognition.onend?.();
      }
    };

    const resetSilenceTimer = () => {
      if (stopping) return;
      if (this.commandSilenceTimer !== null) {
        window.clearTimeout(this.commandSilenceTimer);
      }
      if (options.silenceTimeoutMs && typeof window.setTimeout === "function") {
        this.commandSilenceTimer = window.setTimeout(finish, options.conversation && (lastInterim || finalTranscript) ? (lastInterim ? 1950 : 1150) : options.silenceTimeoutMs);
      }
    };

    resetSilenceTimer();

    recognition.onresult = (event) => {
      if (this.activeRecognition !== recognition) return;
      // Results include prior final phrases and the latest revision of partials.
      finalTranscript = lastInterim = "";
      for (let i = 0; i < event.results.length; i++) {
        const res = event.results[i];
        const text = res?.[0]?.transcript?.trim();
        if (!text) continue;
        if (res?.isFinal) finalTranscript += " " + text;
        else lastInterim += " " + text;
      }
      options.onInterim?.(normalizeCeceTranscript(finalTranscript + lastInterim));
      resetSilenceTimer();
    };

    recognition.onerror = (event) => {
      if (this.activeRecognition !== recognition) return;
      const err = event.error ?? "mic_error";
      if (err === "no-speech" || err === "aborted") {
        finalTranscript = lastInterim = "";
        recognition.onend?.();
        return;
      }
      release(true);
      if (err !== "not-allowed" && err !== "audio-capture") {
        if (onDevice) this.disableWake("unsupported");
        this.unavailableListen(options, onDevice ? "local_unavailable" : "needs_stt_provider");
        return;
      }
      this.unavailableListen(options, err === "not-allowed" ? "mic_denied" : err === "audio-capture" ? "mic_missing" : err);
    };

    const complete = (abort: boolean) => {
      if (this.activeRecognition !== recognition) return;
      release(abort);

      const cleaned = normalizeCeceTranscript(finalTranscript + lastInterim);
      if (cleaned) {
        const parsed = parseWakeUtterance(cleaned);
        options.onFinal(
          parsed.matched && parsed.commandAfterWake
            ? parsed.commandAfterWake
            : cleaned,
        );
      } else {
        // Ending with nothing heard is silence, whether the timer or the recogniser noticed first.
        // Without this she could stay on "Listening" after a no-speech end.
        options.onSilenceTimeout?.();
      }
      options.onEnd?.();

      if (!this.synthSpeaking && !this.isCommandListening) {
        this.scheduleWakeResume(220);
      }
    };

    recognition.onend = () => complete(false);
    try {
      recognition.start();
    } catch (error) {
      release(true);
      if (microphoneIssue(error) === "mic_denied") return this.unavailableListen(options, "mic_denied");
      if (onDevice) this.disableWake("unsupported");
      return this.unavailableListen(options, onDevice ? "local_unavailable" : "mic_unsupported");
    }

    return {
      cancel: () => {
        if (this.activeRecognition !== recognition) return;
        release(true);
        options.onEnd?.();
        this.scheduleWakeResume(220);
      },
      stop: () => {
        finish();
      },
    };
  }
}

export const ceceSpeech = new CeceSpeechController();

"use client";

import { requireOnDevice, type OnDeviceSpeechStatus } from "./onDeviceSpeech";
import { downsampleTo16kPcm, prepareStreamingToken, reportListeningRefused, StreamingTranscriber } from "./streamingStt";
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
  silenceTimeoutMs?: number;
  preferServerTranscribe?: boolean;
  onInterim?: (transcript: string) => void;
  onFinal: (transcript: string) => void;
  onSilenceTimeout?: () => void;
  onError?: (reason: string) => void;
  onEnd?: () => void;
}

export interface WakeWordCallbacks {
  onWakeInterim?: () => void;
  onWakeTriggered: (commandAfterWake: string) => void;
  /** Speech was heard and transcribed but did not start with the wake phrase. */
  onHeardWithoutWake?: (transcript: string) => void;
  onStatusChange?: (status: WakeWatchStatus) => void;
  /** True while the wake phrase is being recognised on this device, false while sound is uploaded for it. */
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

class CeceSpeechController {
  /** The workspace voice and transcription requests are charged to; set by the screen that owns it. */
  private workspaceId: string | null = null;

  setWorkspace(workspaceId: string | null): void {
    this.workspaceId = workspaceId?.trim() || null;
    if (this.listeningEngine === "streaming" && this.workspaceId) prepareStreamingToken(this.workspaceId);
  }

  /** How speech becomes text: uploaded clips, or streamed to ElevenLabs while the user talks. */
  private listeningEngine: "standard" | "streaming" = "standard";

  setListeningEngine(engine: "standard" | "streaming"): void {
    this.listeningEngine = engine;
    if (engine === "streaming" && this.workspaceId) prepareStreamingToken(this.workspaceId);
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
  private stoppedManually = false;

  // Foreground mic capture + live input analyser
  private inputAnalyser: AnalyserNode | null = null;
  private inputBins: Uint8Array | null = null;
  private micStream: MediaStream | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private micProcessor: ScriptProcessorNode | null = null;
  private micSilentGain: GainNode | null = null;

  // Passive VAD hands-free wake watch (primary path when OpenAI/Voicebox STT is available)
  private wakeStream: MediaStream | null = null;
  private wakeSource: MediaStreamAudioSourceNode | null = null;
  private wakeProcessor: ScriptProcessorNode | null = null;
  private wakeSilentGain: GainNode | null = null;
  private wakeVadActive = false;
  private wakeMicLevel = 0;
  private preferredDeviceId = "";
  private gestureUnlockCleanup: (() => void) | null = null;

  private bufferCache = new Map<string, { buffer: AudioBuffer; provider: string }>();

  private activeRecognition: SpeechRecognitionLike | null = null;
  private wakeRecognition: SpeechRecognitionLike | null = null;
  private wakeCallbacks: WakeWordCallbacks | null = null;
  private wakeEnabled = false;
  private wakeBlocked = false;
  private browserSttBroken = false;
  private serverSttAvailable = false;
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
        this.audioCtx = new Ctor();
        this.analyser = this.audioCtx.createAnalyser();
        this.analyser.fftSize = 256;
        this.analyser.smoothingTimeConstant = 0.78;
        this.analyser.connect(this.audioCtx.destination);
        this.freqBins = new Uint8Array(this.analyser.frequencyBinCount);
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

  getWakeMicLevel(): number {
    return this.wakeVadActive ? this.wakeMicLevel : 0;
  }

  /** Tells the wake watcher whether this browser can recognise English on the device. */
  setOnDeviceWakeStatus(status: OnDeviceSpeechStatus): void {
    const was = this.onDeviceWake;
    this.onDeviceWake = status;
    if (
      status === "available" &&
      was !== "available" &&
      this.wakeEnabled &&
      !this.synthSpeaking &&
      !this.isCommandListening
    ) {
      // Move a running watcher over to the device straight away.
      this.pauseWakeRecognition();
      this.wakeBlocked = false;
      this.startWakeSession();
    }
  }

  setServerSttAvailable(available: boolean): void {
    const prev = this.serverSttAvailable;
    this.serverSttAvailable = available;
    // Either way round the watcher moves: on to uploads when they become possible, off them when
    // they stop being allowed (Credit saver), so a paid watcher never keeps running.
    if (
      available !== prev &&
      this.wakeEnabled &&
      !this.synthSpeaking &&
      !this.isCommandListening
    ) {
      this.pauseWakeRecognition();
      this.wakeBlocked = false;
      this.startWakeSession();
    }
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

  private clearGestureUnlock(): void {
    if (this.gestureUnlockCleanup) {
      this.gestureUnlockCleanup();
      this.gestureUnlockCleanup = null;
    }
  }

  private cleanupWakeVad(): void {
    this.wakeVadActive = false;
    this.wakeMicLevel = 0;
    this.clearGestureUnlock();
    if (this.wakeProcessor) {
      try {
        this.wakeProcessor.onaudioprocess = null;
        this.wakeProcessor.disconnect();
      } catch {
        // ignore
      }
      this.wakeProcessor = null;
    }
    if (this.wakeSilentGain) {
      try {
        this.wakeSilentGain.disconnect();
      } catch {
        // ignore
      }
      this.wakeSilentGain = null;
    }
    if (this.wakeSource) {
      try {
        this.wakeSource.disconnect();
      } catch {
        // ignore
      }
      this.wakeSource = null;
    }
    if (this.wakeStream) {
      this.wakeStream.getTracks().forEach((t) => t.stop());
      this.wakeStream = null;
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
          body: JSON.stringify({ text: phrase, voice, provider, tenantId: this.workspaceId ?? undefined }),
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
    this.stoppedManually = true;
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

  private playDecodedBuffer(
    decoded: AudioBuffer,
    providerUsed: string,
    options: SpeakOptions,
    finish: () => void,
  ): void {
    const ctx = this.ensureAudioContext();
    const analyser = this.analyser;
    if (!ctx || !analyser || !this.synthSpeaking || this.stoppedManually) {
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
    this.stoppedManually = false;

    if (typeof window === "undefined") {
      options.onStart?.(providerUsed);
      options.onEnd?.();
      return;
    }

    this.pauseWakeRecognition();
    this.synthSpeaking = true;

    const finish = () => {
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
      if (!this.synthSpeaking || this.stoppedManually) return;
      this.playDecodedBuffer(decoded, providerUsed, options, finish);
    } catch {
      if (this.stoppedManually) return;
      options.onStart?.("visual-cadence");
      this.fallbackTimer = window.setTimeout(finish, estimatedMs);
    }
  }

  async speak(text: string, options: SpeakOptions = {}): Promise<void> {
    this.stop();
    this.stoppedManually = false;

    if (typeof window === "undefined") {
      options.onEnd?.();
      return;
    }

    this.pauseWakeRecognition();
    this.synthSpeaking = true;

    const finish = () => {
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
            voice: options.voice,
            provider: options.provider,
            tenantId: this.workspaceId ?? undefined,
          }),
          signal: controller.signal,
        });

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

      this.activeAbort = null;
      if (!this.synthSpeaking || this.stoppedManually) return;
      this.playDecodedBuffer(entry.buffer, entry.provider, options, finish);
    } catch {
      if (this.stoppedManually) return;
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
    let stopped = false;
    let stream: MediaStream | null = null;
    let source: MediaStreamAudioSourceNode | null = null;
    let timer: number | null = null;

    const stop = () => {
      stopped = true;
      if (timer !== null) window.clearInterval(timer);
      timer = null;
      source?.disconnect();
      source = null;
      stream?.getTracks().forEach((track) => track.stop());
      stream = null;
    };

    void (async () => {
      try {
        const ctx = this.ensureAudioContext();
        if (!ctx || !navigator.mediaDevices?.getUserMedia) return;
        const opened = await navigator.mediaDevices.getUserMedia({ audio: this.getMicConstraints() });
        if (stopped) {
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

  setWakeWordEnabled(enabled: boolean): void {
    this.wakeEnabled = enabled;
    if (!enabled) {
      this.pauseWakeRecognition();
      this.wakeCallbacks?.onStatusChange?.("off");
      return;
    }
    this.wakeBlocked = false;
    if (!this.synthSpeaking && !this.isCommandListening) {
      this.startWakeSession();
    }
  }

  retryWakeWord(): void {
    this.wakeBlocked = false;
    this.wakeEnabled = true;
    this.unlockAudio();
    if (!this.synthSpeaking && !this.isCommandListening) {
      this.startWakeSession();
    }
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
    this.cleanupWakeVad();
    if (this.wakeEnabled && !this.wakeBlocked) {
      this.wakeCallbacks?.onStatusChange?.("paused");
    }
  }

  private scheduleWakeResume(delayMs: number): void {
    if (
      !this.wakeEnabled ||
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

  /**
   * Hands-free Web Audio VAD wake-word watch backed by OpenAI / Voicebox STT.
   * Uses a 500ms pre-roll ring buffer and sliding-window onset so "Hey Cece"
   * is never clipped or reset by the /s/ consonant dip between syllables.
   */
  private startVadWakeSession(): void {
    if (
      !this.wakeEnabled ||
      this.wakeBlocked ||
      !this.serverSttAvailable ||
      this.synthSpeaking ||
      this.isCommandListening ||
      this.wakeVadActive
    ) {
      return;
    }

    this.wakeVadActive = true;

    void (async () => {
      try {
        const ctx = this.ensureAudioContext();
        if (!ctx) {
          this.wakeVadActive = false;
          return;
        }
        if (ctx.state === "suspended") {
          await ctx.resume().catch(() => {});
        }
        if (!this.wakeVadActive) return;

        if (ctx.state === "suspended") {
          this.wakeVadActive = false;
          this.wakeCallbacks?.onStatusChange?.("needs-gesture");
          this.clearGestureUnlock();
          const onGesture = () => {
            this.clearGestureUnlock();
            this.unlockAudio();
            if (
              this.wakeEnabled &&
              !this.wakeBlocked &&
              !this.synthSpeaking &&
              !this.isCommandListening
            ) {
              this.startWakeSession();
            }
          };
          window.addEventListener("pointerdown", onGesture, {
            capture: true,
            once: true,
          });
          window.addEventListener("keydown", onGesture, {
            capture: true,
            once: true,
          });
          this.gestureUnlockCleanup = () => {
            window.removeEventListener("pointerdown", onGesture, true);
            window.removeEventListener("keydown", onGesture, true);
          };
          return;
        }

        const stream = await navigator.mediaDevices.getUserMedia({
          audio: this.getMicConstraints(),
        });
        if (!this.wakeVadActive) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        this.wakeStream = stream;
        this.wakeSource = ctx.createMediaStreamSource(stream);
        const proc = ctx.createScriptProcessor(2048, 1, 1);
        const silentGain = ctx.createGain();
        silentGain.gain.value = 0;

        this.wakeProcessor = proc;
        this.wakeSilentGain = silentGain;
        voiceBand(ctx, this.wakeSource).connect(proc);
        proc.connect(silentGain);
        silentGain.connect(ctx.destination);

        this.wakeCallbacks?.onStatusChange?.("listening");

        const PRE_ROLL_FRAMES = 12; // ~500ms at 48kHz / 2048 samples
        const WINDOW_FRAMES = 8; // ~340ms sliding onset window
        let preRoll: Float32Array[] = [];
        let recentRms: number[] = [];
        let capturing = false;
        let noiseFloor = 0.008;
        let peakRms = 0;
        let lastVoiceAt = 0;
        let clipStartedAt = 0;
        let voicedFrames = 0;
        let chunks: Float32Array[] = [];
        let checkingWake = false;
        // The utterance being streamed, when the workspace streams; null while uploading clips.
        let wakeStream: StreamingTranscriber | null = null;
        let wakeStreamTried = false;
        // A knock, a cough or a door is short; "Hey Cece" is at least ~0.4 s of voice. Anything
        // less could never wake her and would only use up listening time.
        const couldBeWakePhrase = (frames: number, peak: number, voiced: number) =>
          frames >= 6 && peak >= 0.018 && voiced >= 9;

        proc.onaudioprocess = (ev) => {
          if (
            !this.wakeVadActive ||
            checkingWake ||
            this.synthSpeaking ||
            this.isCommandListening
          ) {
            this.wakeMicLevel = 0;
            return;
          }
          const input = ev.inputBuffer.getChannelData(0);
          let sumSq = 0;
          for (let i = 0; i < input.length; i++) {
            const v = input[i] ?? 0;
            sumSq += v * v;
          }
          const rms = Math.sqrt(sumSq / input.length);
          const instantLevel = Math.min(1, rms * 14);
          this.wakeMicLevel = this.wakeMicLevel * 0.5 + instantLevel * 0.5;

          const now = performance.now();
          const speechThreshold = Math.max(0.015, noiseFloor * 2.5);
          const frameCopy = new Float32Array(input);

          if (!capturing) {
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
              capturing = true;
              clipStartedAt = now;
              lastVoiceAt = now;
              voicedFrames = voicedCount;
              peakRms = windowPeakRms;
              chunks = preRoll.slice();
              preRoll = [];
              recentRms = [];
              // The stream opens once the sound could be "Hey Cece" (below): each stream is
              // charged at least STREAM_PREPAID_SECONDS, so a cough should not open one.
              wakeStream = null;
              wakeStreamTried = false;
            } else if (rms <= speechThreshold) {
              noiseFloor = Math.min(
                0.05,
                Math.max(0.003, noiseFloor * 0.96 + rms * 0.04),
              );
            }
            return;
          }

          chunks.push(frameCopy);
          peakRms = Math.max(peakRms, rms);
          if (rms > Math.max(0.013, speechThreshold * 0.7)) {
            lastVoiceAt = now;
          }
          if (rms > speechThreshold) voicedFrames++;
          if (wakeStream) {
            wakeStream.push([frameCopy], ctx.sampleRate);
          } else if (!wakeStreamTried && couldBeWakePhrase(chunks.length, peakRms, voicedFrames)) {
            // Everything heard so far goes in one block; the service reads it faster than real time.
            wakeStreamTried = true;
            wakeStream = this.startStream();
            wakeStream?.push(chunks, ctx.sampleRate);
          }

          const silenceMs = now - lastVoiceAt;
          const totalMs = now - clipStartedAt;

          // "Hey Cece" followed by a request in the same breath: allow a full sentence and a short pause.
          if (silenceMs > 700 || totalMs > 15000) {
            const capturedChunks = chunks;
            const clipPeak = peakRms;
            const clipVoicedFrames = voicedFrames;
            const clipStream = wakeStream;
            wakeStream = null;
            capturing = false;
            peakRms = 0;
            voicedFrames = 0;
            chunks = [];
            preRoll = [];
            recentRms = [];

            if (!couldBeWakePhrase(capturedChunks.length, clipPeak, clipVoicedFrames)) {
              clipStream?.cancel();
              return;
            }
            checkingWake = true;

            /** The clip's text by upload: the standard engine, and streaming's fallback. */
            const uploadClip = async (): Promise<string> => {
              const fd = new FormData();
              fd.append("file", encode16kWavBlob(downsampleTo16kPcm(capturedChunks, ctx.sampleRate)), "wake.wav");
              fd.append("purpose", "wake");
              const res = await fetch("/api/cece/transcribe", {
                method: "POST",
                body: this.withWorkspace(fd),
                // A cold server start plus transcription can pass 6 s; giving up then dropped
                // a correctly heard "Hey Cece" without a word.
                signal: AbortSignal.timeout(15000),
              });
              if (!res.ok) {
                reportListeningRefused(res.status);
                return "";
              }
              const data = (await res.json()) as { text?: string };
              return data.text ?? "";
            };

            void (async () => {
              try {
                const streamed = clipStream ? await clipStream.finish() : null;
                const transcript = (streamed ?? (await uploadClip())).trim();
                if (!this.wakeVadActive || !transcript) return;
                const parsed = parseWakeUtterance(transcript);
                if (parsed.matched && this.wakeVadActive) {
                  this.wakeCallbacks?.onWakeInterim?.();
                  this.pauseWakeRecognition();
                  this.wakeCallbacks?.onWakeTriggered(parsed.commandAfterWake);
                } else if (!parsed.matched) {
                  this.wakeCallbacks?.onHeardWithoutWake?.(transcript);
                }
              } catch {
                // Ignore transient wake check error
              } finally {
                checkingWake = false;
              }
            })();
          }
        };
      } catch {
        this.cleanupWakeVad();
        this.wakeBlocked = true;
        this.wakeCallbacks?.onStatusChange?.("blocked");
      }
    })();
  }

  private startWakeSession(): void {
    if (
      !this.wakeEnabled ||
      this.wakeBlocked ||
      this.synthSpeaking ||
      this.isCommandListening
    ) {
      return;
    }

    // On-device recognition comes first: free, private, and nothing is uploaded while she waits.
    // Otherwise prefer the Web Audio VAD + OpenAI/Voicebox STT route whenever server STT is ready,
    // avoiding the browser's cloud recognition sessions that can silently hang.
    const onDevice = this.onDeviceWake === "available";
    if (!onDevice && this.serverSttAvailable) {
      this.wakeCallbacks?.onPlacementChange?.(false);
      this.startVadWakeSession();
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor || (this.browserSttBroken && !onDevice)) {
      this.wakeCallbacks?.onStatusChange?.("blocked");
      return;
    }

    this.pauseWakeRecognition();

    const recognition = new Ctor();
    recognition.lang = "en-US";
    recognition.continuous = true;
    recognition.interimResults = true;
    if (onDevice) requireOnDevice(recognition);
    this.wakeRecognition = recognition;
    this.wakeCallbacks?.onStatusChange?.("listening");
    this.wakeCallbacks?.onPlacementChange?.(onDevice);

    let wakeNotified = false;
    let settled = false;
    let latestCommand = "";

    const triggerWake = () => {
      if (settled) return;
      settled = true;
      this.pauseWakeRecognition();
      this.wakeCallbacks?.onWakeTriggered(latestCommand);
    };

    recognition.onresult = (event) => {
      if (settled) return;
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
      const err = event.error ?? "";
      // An on-device failure other than silence or a mic problem means the language pack cannot be
      // used here. Drop back to the previous route rather than leaving her deaf.
      if (
        onDevice &&
        err !== "no-speech" &&
        err !== "aborted" &&
        err !== "not-allowed" &&
        err !== "audio-capture"
      ) {
        this.onDeviceWake = "unavailable";
        this.pauseWakeRecognition();
        this.scheduleWakeResume(240);
        return;
      }
      if (err === "network" || err === "service-not-allowed") {
        this.browserSttBroken = true;
        this.pauseWakeRecognition();
        if (this.serverSttAvailable) {
          this.startVadWakeSession();
        } else {
          this.wakeBlocked = true;
          this.wakeCallbacks?.onStatusChange?.("blocked");
        }
        return;
      }
      if (err === "not-allowed" || err === "audio-capture") {
        this.wakeBlocked = true;
        this.pauseWakeRecognition();
        this.wakeCallbacks?.onStatusChange?.("blocked");
      }
    };

    recognition.onend = () => {
      if (this.wakeRecognition === recognition) {
        this.wakeRecognition = null;
      }
      if (
        !settled &&
        this.wakeEnabled &&
        !this.wakeBlocked &&
        !this.browserSttBroken &&
        !this.synthSpeaking &&
        !this.isCommandListening
      ) {
        this.scheduleWakeResume(240);
      }
    };

    try {
      recognition.start();
    } catch {
      this.wakeRecognition = null;
      if (this.serverSttAvailable) {
        this.startVadWakeSession();
      } else {
        this.wakeBlocked = true;
        this.wakeCallbacks?.onStatusChange?.("blocked");
      }
    }
  }

  /**
   * 16 kHz mono PCM -> WAV capture with rolling live transcription every ~950ms
   * while the user is still speaking, plus an end-of-speech pause that grows with how long they talk.
   */
  private startStreamingWavListen(options: ListenOptions): { stop: () => void } {
    this.isCommandListening = true;
    // Every way this session ends must hand the microphone back to the "Hey Cece" watcher.
    // Without this the watcher stayed paused after a listen that ended in silence.
    const endSession = () => {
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
      const pcm16 = downsampleTo16kPcm(slice, sampleRate);
      const wav = encode16kWavBlob(pcm16);
      const fd = new FormData();
      fd.append("file", wav, "speech.wav");
      const res = await fetch("/api/cece/transcribe", {
        method: "POST",
        body: this.withWorkspace(fd),
        signal: AbortSignal.timeout(10000),
      });
      const data = (await res.json()) as { text?: string; error?: string };
      if (!res.ok) {
        reportListeningRefused(res.status);
        return { text: "", error: data.error ?? "transcribe_failed" };
      }
      return { text: normalizeCeceTranscript(data.text ?? "") };
    };

    const finishCapture = async (mode: "submit" | "cancel") => {
      if (finished) return;
      finished = true;
      if (mode === "cancel") cancelled = true;

      const finalChunks = chunks.slice();
      this.cleanupMicStream();
      this.isCommandListening = false;

      if (cancelled) {
        liveStream?.cancel();
        endSession();
        return;
      }

      if (!heardSpeech || finalChunks.length < 2) {
        liveStream?.cancel();
        options.onSilenceTimeout?.();
        endSession();
        return;
      }

      if (liveStream) {
        const streamed = await liveStream.finish();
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
        options.onError?.("transcribe_failed");
      }
      endSession();
    };

    void (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: this.getMicConstraints(),
        });
        if (finished) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        const ctx = this.ensureAudioContext();
        if (!ctx) {
          stream.getTracks().forEach((t) => t.stop());
          void finishCapture("cancel");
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
        const TRAILING_OFF = /(?:and|but|so|because|then|or|if|when|that|which|with|to|for|of|the|a|um|uh)[,.…]*$/i;
        const endPauseMs = (now: number): number => {
          if (TRAILING_OFF.test(lastInterimText.trim())) return 2000;
          // A short request is usually finished at the first real pause; a longer one gets more room.
          return now - speechStartedAt > 4000 ? 1300 : 800;
        };

        proc.onaudioprocess = (ev) => {
          if (finished) return;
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
            void finishCapture("submit");
            return;
          }
          if (!heardSpeech && now - startedAt > initialSilenceMs) {
            void finishCapture("cancel");
            options.onSilenceTimeout?.();
            return;
          }
          if (now - startedAt > maxDurationMs) {
            void finishCapture("submit");
          }
        };
      } catch {
        this.cleanupMicStream();
        this.isCommandListening = false;
        options.onError?.("mic_denied");
        endSession();
      }
    })();

    return {
      stop: () => {
        void finishCapture("submit");
      },
    };
  }

  listen(options: ListenOptions): { stop: () => void } {
    this.stop();
    this.pauseWakeRecognition();
    this.cleanupMicStream();

    if (this.activeRecognition) {
      try {
        this.activeRecognition.abort();
      } catch {
        // ignore
      }
      this.activeRecognition = null;
    }
    if (this.commandSilenceTimer !== null) {
      window.clearTimeout(this.commandSilenceTimer);
      this.commandSilenceTimer = null;
    }

    // On-device recognition comes first here too: no upload, no cost, and English only, so fast
    // speech is never transcribed as another language. The server route is the fallback.
    const Ctor = getSpeechRecognitionCtor();
    const onDevice = this.onDeviceWake === "available";
    if (!Ctor || (!onDevice && (options.preferServerTranscribe || this.browserSttBroken))) {
      return this.startStreamingWavListen(options);
    }

    const recognition = new Ctor();
    recognition.lang = "en-US";
    recognition.continuous = false;
    recognition.interimResults = true;
    if (onDevice) requireOnDevice(recognition);
    this.activeRecognition = recognition;
    this.isCommandListening = true;

    let finalTranscript = "";
    let lastInterim = "";
    let timedOut = false;
    let reportedError = false;
    let fellBackToWav = false;
    let wavHandle: { stop: () => void } | null = null;

    const resetSilenceTimer = () => {
      if (this.commandSilenceTimer !== null) {
        window.clearTimeout(this.commandSilenceTimer);
      }
      if (options.silenceTimeoutMs && options.silenceTimeoutMs > 0) {
        this.commandSilenceTimer = window.setTimeout(() => {
          timedOut = true;
          try {
            recognition.stop();
          } catch {
            // ignore
          }
        }, options.silenceTimeoutMs);
      }
    };

    resetSilenceTimer();

    recognition.onresult = (event) => {
      resetSilenceTimer();
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        if (!res) continue;
        const transcript = res[0]?.transcript ?? "";
        if (res.isFinal) {
          finalTranscript += transcript;
        } else {
          interim += transcript;
        }
      }
      if (interim) {
        lastInterim = normalizeCeceTranscript(interim);
        options.onInterim?.(lastInterim);
      }
    };

    recognition.onerror = (event) => {
      const err = event.error ?? "mic_error";
      // On the device, anything but silence or a mic problem means the pack cannot be used here.
      const onDeviceFailed =
        onDevice &&
        err !== "no-speech" &&
        err !== "aborted" &&
        err !== "not-allowed" &&
        err !== "audio-capture";
      if (onDeviceFailed || err === "network" || err === "service-not-allowed") {
        if (onDeviceFailed) this.onDeviceWake = "unavailable";
        else this.browserSttBroken = true;
        if (!fellBackToWav) {
          fellBackToWav = true;
          if (this.commandSilenceTimer !== null) {
            window.clearTimeout(this.commandSilenceTimer);
            this.commandSilenceTimer = null;
          }
          this.activeRecognition = null;
          try {
            recognition.onend = null;
            recognition.abort();
          } catch {
            // ignore
          }
          wavHandle = this.startStreamingWavListen(options);
        }
        return;
      }
      if (err === "not-allowed") {
        reportedError = true;
        this.wakeBlocked = true;
        this.wakeCallbacks?.onStatusChange?.("blocked");
        options.onError?.("mic_denied");
        return;
      }
      if (err !== "no-speech" && err !== "aborted") {
        reportedError = true;
        options.onError?.(err);
      }
    };

    recognition.onend = () => {
      if (fellBackToWav) return;
      if (this.commandSilenceTimer !== null) {
        window.clearTimeout(this.commandSilenceTimer);
        this.commandSilenceTimer = null;
      }
      this.activeRecognition = null;
      this.isCommandListening = false;

      const cleaned = normalizeCeceTranscript(finalTranscript || lastInterim);
      if (cleaned) {
        const parsed = parseWakeUtterance(cleaned);
        options.onFinal(
          parsed.matched && parsed.commandAfterWake
            ? parsed.commandAfterWake
            : cleaned,
        );
      } else if (timedOut || !reportedError) {
        // Ending with nothing heard is silence, whether the timer or the recogniser noticed first.
        // Without this she could stay on "Listening" after a no-speech end.
        options.onSilenceTimeout?.();
      }
      options.onEnd?.();

      if (!this.synthSpeaking && !this.isCommandListening) {
        this.scheduleWakeResume(220);
      }
    };

    try {
      recognition.start();
    } catch {
      this.activeRecognition = null;
      return this.startStreamingWavListen(options);
    }

    return {
      stop: () => {
        if (wavHandle) {
          wavHandle.stop();
          return;
        }
        if (this.commandSilenceTimer !== null) {
          window.clearTimeout(this.commandSilenceTimer);
          this.commandSilenceTimer = null;
        }
        try {
          recognition.stop();
        } catch {
          // ignore
        }
      },
    };
  }
}

export const ceceSpeech = new CeceSpeechController();

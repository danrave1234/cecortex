/**
 * Streams microphone audio to ElevenLabs' realtime transcription while the user talks, so the
 * text is ready about a third of a second after they stop instead of after an upload.
 *
 * One transcriber is one utterance. The server hands out a single-use token
 * (/api/cece/stream-token); the ElevenLabs key never reaches the browser. Anything that goes
 * wrong (no token, the socket fails, no answer in time) makes `finish()` return null, and the
 * caller falls back to uploading the clip, so a failure costs time, never the request.
 */

const SOCKET_URL = "wss://api.elevenlabs.io/v1/speech-to-text/realtime";
const MODEL_ID = "scribe_v2_realtime";
const TARGET_RATE = 16000;
/** A token unused this long is fetched again; ElevenLabs' tokens last 15 minutes. */
const TOKEN_MAX_AGE_MS = 12 * 60_000;

/**
 * Tells the screen that paid listening was refused (402: out of credits, 429: Credit saver or no
 * listening allowed), so it can re-read credits or show the top-up screen instead of going quiet.
 */
export function reportListeningRefused(status: number): void {
  if ((status === 402 || status === 429) && typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("cece:listening-refused", { detail: { status } }));
  }
}

/** Averages blocks of samples down to 16 kHz 16-bit PCM, the format the transcribers take. */
export function downsampleTo16kPcm(chunks: Float32Array[], inputSampleRate: number): Int16Array {
  let totalLen = 0;
  for (const c of chunks) totalLen += c.length;
  const ratio = Math.max(1, inputSampleRate / TARGET_RATE);
  const outLen = Math.max(1, Math.floor(totalLen / ratio));
  const merged = new Float32Array(totalLen);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }
  const out = new Int16Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(totalLen, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j++) {
      sum += merged[j] ?? 0;
      count++;
    }
    const sample = Math.max(-1, Math.min(1, count > 0 ? sum / count : 0));
    out[i] = sample < 0 ? Math.round(sample * 0x8000) : Math.round(sample * 0x7fff);
  }
  return out;
}

function toBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

interface CachedToken {
  tenantId: string;
  token: string;
  at: number;
}

let spareToken: CachedToken | null = null;
let spareRequest: Promise<void> | null = null;

async function requestToken(tenantId: string): Promise<string | null> {
  try {
    const res = await fetch("/api/cece/stream-token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tenantId }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      reportListeningRefused(res.status);
      return null;
    }
    const data = (await res.json()) as { token?: unknown };
    return typeof data.token === "string" && data.token ? data.token : null;
  } catch {
    return null;
  }
}

/** Fetches a token ahead of need, so opening the next stream waits on nothing. */
export function prepareStreamingToken(tenantId: string): void {
  if (!tenantId || spareRequest) return;
  if (spareToken && spareToken.tenantId === tenantId && Date.now() - spareToken.at < TOKEN_MAX_AGE_MS) return;
  spareRequest = requestToken(tenantId)
    .then((token) => {
      spareToken = token ? { tenantId, token, at: Date.now() } : null;
    })
    .finally(() => {
      spareRequest = null;
    });
}

async function takeToken(tenantId: string): Promise<string | null> {
  const spare = spareToken;
  spareToken = null;
  const token =
    spare && spare.tenantId === tenantId && Date.now() - spare.at < TOKEN_MAX_AGE_MS
      ? spare.token
      : await requestToken(tenantId);
  // A token is used once: the next one is fetched now, while this utterance is spoken.
  prepareStreamingToken(tenantId);
  return token;
}

export class StreamingTranscriber {
  private socket: WebSocket | null = null;
  private pending: string[] = [];
  private failed = false;
  private closed = false;
  private secondsSent = 0;
  private committed: ((text: string | null) => void) | null = null;
  private latestPartial = "";

  /** Called with the running transcript while the user talks. */
  onPartial: ((text: string) => void) | null = null;

  private constructor(private readonly tenantId: string) {}

  /** Starts a stream for one utterance; audio pushed before it connects is held and sent on connect. */
  static start(tenantId: string): StreamingTranscriber {
    const transcriber = new StreamingTranscriber(tenantId);
    void transcriber.connect();
    return transcriber;
  }

  private async connect(): Promise<void> {
    const token = await takeToken(this.tenantId);
    if (!token || this.closed) {
      this.fail();
      return;
    }
    const params = new URLSearchParams({
      model_id: MODEL_ID,
      token,
      audio_format: "pcm_16000",
      language_code: "en",
      commit_strategy: "manual",
    });
    let socket: WebSocket;
    try {
      socket = new WebSocket(`${SOCKET_URL}?${params.toString()}`);
    } catch {
      this.fail();
      return;
    }
    this.socket = socket;
    socket.onopen = () => {
      for (const message of this.pending) socket.send(message);
      this.pending = [];
    };
    socket.onmessage = (event) => {
      let message: { message_type?: string; text?: string; error?: string };
      try {
        message = JSON.parse(String(event.data)) as typeof message;
      } catch {
        return;
      }
      if (message.message_type === "partial_transcript" && typeof message.text === "string") {
        this.latestPartial = message.text;
        if (message.text.trim()) this.onPartial?.(message.text);
      } else if (message.message_type === "committed_transcript") {
        this.resolve(typeof message.text === "string" ? message.text : "");
      } else if (message.error) {
        this.fail();
      }
    };
    socket.onerror = () => this.fail();
    socket.onclose = () => {
      // Closed before the final text arrived: whatever was heard so far is better than nothing.
      if (this.committed) this.resolve(this.latestPartial.trim() ? this.latestPartial : null);
    };
  }

  private send(message: string): void {
    if (this.failed || this.closed) return;
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(message);
    else this.pending.push(message);
  }

  /** Sends one block of microphone audio, at the microphone's own sample rate. */
  push(frames: Float32Array[], sampleRate: number): void {
    if (this.failed || this.closed || frames.length === 0) return;
    const pcm = downsampleTo16kPcm(frames, sampleRate);
    this.secondsSent += pcm.length / TARGET_RATE;
    this.send(
      JSON.stringify({ message_type: "input_audio_chunk", audio_base_64: toBase64(pcm), commit: false, sample_rate: TARGET_RATE }),
    );
  }

  /**
   * Ends the utterance and waits for its final text. Null means streaming failed and the caller
   * should upload the clip instead; an empty string means nothing was said.
   */
  finish(timeoutMs = 2500): Promise<string | null> {
    if (this.failed || this.closed) return Promise.resolve(null);
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => this.resolve(null), timeoutMs);
      this.committed = (text) => {
        window.clearTimeout(timer);
        resolve(text);
      };
      // A short block of silence carries the commit, so the last words are not cut off.
      const silence = new Int16Array(TARGET_RATE / 10);
      this.secondsSent += 0.1;
      this.send(
        JSON.stringify({ message_type: "input_audio_chunk", audio_base_64: toBase64(silence), commit: true, sample_rate: TARGET_RATE }),
      );
    });
  }

  /** Drops the utterance without waiting for text. */
  cancel(): void {
    this.resolve(null);
  }

  private fail(): void {
    this.failed = true;
    this.resolve(null);
  }

  private resolve(text: string | null): void {
    const done = this.committed;
    this.committed = null;
    if (!this.closed) {
      this.closed = true;
      try {
        this.socket?.close();
      } catch {
        // already closed
      }
      this.reportUsage();
    }
    done?.(text);
  }

  /** Counts the streamed seconds against the workspace's listening time, like an uploaded clip. */
  private reportUsage(): void {
    if (this.secondsSent <= 0 || !this.socket) return;
    void fetch("/api/cece/stream-usage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tenantId: this.tenantId, seconds: this.secondsSent }),
      keepalive: true,
    }).catch(() => undefined);
  }
}

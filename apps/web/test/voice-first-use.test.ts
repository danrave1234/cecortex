import { afterEach, describe, expect, it, vi } from "vitest";
import { CeceSpeechController } from "../src/lib/speechEngine";
import { analyzeWav16Pcm } from "../src/lib/speechSilenceGuard";

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const callbacks = () => ({
  preferServerTranscribe: true,
  onFinal: vi.fn(), onError: vi.fn(), onSilenceTimeout: vi.fn(), onEnd: vi.fn(),
});

function microphone() {
  const stop = vi.fn();
  return { stop, getTracks: () => [{ stop }] };
}

// Exercise the actual sampling, voice detection, encoding and transcript routing without a device.
function audioRig() {
  const engine = new CeceSpeechController();
  const mic = microphone();
  const getUserMedia = vi.fn().mockResolvedValue(mic);
  const fetch = vi.fn().mockResolvedValue(Response.json({ text: "Hey Cece, check my notes" }));
  const node = { connect() {}, disconnect() {} };
  const processor = { ...node, onaudioprocess: null as null | ((event: object) => void) };
  let time = 0;
  class AudioContext {
    sampleRate = 48000;
    createAnalyser() { return { ...node, frequencyBinCount: 128 }; }
    createMediaStreamSource() { return node; }
    createBiquadFilter() { return { ...node, frequency: {}, Q: {} }; }
    createGain() { return { ...node, gain: {} }; }
    createScriptProcessor() { return processor; }
  }
  vi.stubGlobal("window", { AudioContext, clearTimeout, setTimeout });
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("performance", { now: () => time });

  function frames(count: number, amplitude: number) {
    expect(processor.onaudioprocess).toBeTypeOf("function");
    for (let i = 0; i < count; i++) {
      const pcm = Float32Array.from({ length: 2048 }, (_, j) =>
        amplitude * Math.sin(2 * Math.PI * 440 * (i * 2048 + j) / 48000));
      time += pcm.length * 1000 / 48000;
      processor.onaudioprocess?.({ inputBuffer: { getChannelData: () => pcm } });
    }
  }
  return { engine, mic, getUserMedia, fetch, frames };
}

describe("first voice interaction", () => {
  it("turns a 48 kHz signal into a mono 16 kHz WAV and returns just the command", async () => {
    const { engine, mic, fetch, frames } = audioRig();
    const listener = callbacks();
    const ended = new Promise<void>((resolve) => listener.onEnd.mockImplementation(resolve));
    engine.setWorkspace("test-workspace");
    engine.listen(listener);
    await Promise.resolve();
    frames(12, 0.2);
    frames(20, 0);
    await ended;
    expect(fetch).toHaveBeenCalledOnce();
    const [url, request] = fetch.mock.calls[0]!;
    expect(url).toBe("/api/cece/transcribe");
    expect(request.body.get("tenantId")).toBe("test-workspace");
    const buffer = await request.body.get("file").arrayBuffer();
    const view = new DataView(buffer);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(16000);
    const clip = analyzeWav16Pcm(new Uint8Array(buffer));
    expect(clip.isWav).toBe(true);
    expect(clip.peak).toBeCloseTo(0.2, 2);
    expect(clip.rms).toBeGreaterThan(0.05);
    expect(listener.onFinal).toHaveBeenCalledExactlyOnceWith("check my notes");
    expect(mic.stop).toHaveBeenCalledOnce();
  });

  it("releases the mic after silence without uploading a recording", async () => {
    const { engine, mic, fetch, frames } = audioRig();
    const listener = callbacks();
    engine.listen({ ...listener, silenceTimeoutMs: 400 });
    await Promise.resolve();
    frames(11, 0.001);
    expect(listener.onSilenceTimeout).toHaveBeenCalledOnce();
    expect(listener.onEnd).toHaveBeenCalledOnce();
    expect(mic.stop).toHaveBeenCalledOnce();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("returns controls to typing on an unsupported device without asking for mic access", () => {
    const { engine, getUserMedia } = audioRig();
    vi.stubGlobal("window", {});
    const listener = callbacks();
    engine.listen(listener);
    expect(listener.onError).toHaveBeenCalledExactlyOnceWith("mic_unsupported");
    expect(listener.onEnd).toHaveBeenCalledOnce();
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it("uses built-in recognition when the preferred recorder is missing", () => {
    const { engine, getUserMedia } = audioRig();
    class SpeechRecognition {
      onresult?: (event: object) => void;
      onend?: () => void;
      start() {
        this.onresult?.({ resultIndex: 0, results: [{ 0: { transcript: "read my notes" }, isFinal: true }] });
        this.onend?.();
      }
    }
    vi.stubGlobal("window", { SpeechRecognition });
    const listener = callbacks();
    engine.listen({ ...listener, preferServerTranscribe: true });
    expect(listener.onFinal).toHaveBeenCalledExactlyOnceWith("read my notes");
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it("distinguishes permission refusal, a missing mic, and a busy mic", async () => {
    const { engine, getUserMedia, fetch } = audioRig();
    for (const [name, code] of [
      ["NotAllowedError", "mic_denied"], ["NotFoundError", "mic_missing"], ["NotReadableError", "mic_busy"],
    ]) {
      getUserMedia.mockRejectedValueOnce(new DOMException("test", name));
      const listener = callbacks();
      engine.listen(listener);
      await Promise.resolve();
      expect(listener.onError).toHaveBeenCalledExactlyOnceWith(code);
      expect(listener.onEnd).toHaveBeenCalledOnce();
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("does not submit interim words after browser permission is denied", () => {
    const { engine, getUserMedia } = audioRig();
    class SpeechRecognition {
      onresult?: (event: object) => void;
      onerror?: (event: object) => void;
      onend?: () => void;
      start() {
        const lateEnd = this.onend;
        this.onresult?.({ resultIndex: 0, results: [{ 0: { transcript: "a partial command" }, isFinal: false }] });
        this.onerror?.({ error: "not-allowed" });
        lateEnd?.();
      }
      abort() {}
    }
    vi.stubGlobal("window", { SpeechRecognition });
    const listener = callbacks();
    engine.listen({ ...listener, preferServerTranscribe: false });
    expect(listener.onError).toHaveBeenCalledExactlyOnceWith("mic_denied");
    expect(listener.onFinal).not.toHaveBeenCalled();
    expect(listener.onEnd).toHaveBeenCalledOnce();
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it("does not start an upload fallback when browser-only listening fails", () => {
    const { engine, getUserMedia, fetch } = audioRig();
    class SpeechRecognition {
      onerror?: (event: object) => void;
      start() { this.onerror?.({ error: "network" }); }
      abort() {}
    }
    vi.stubGlobal("window", { ...window, SpeechRecognition });
    const listener = callbacks();
    engine.listen({ ...listener, allowServerFallback: false });
    expect(listener.onError).toHaveBeenCalledExactlyOnceWith("needs_stt_provider");
    expect(listener.onEnd).toHaveBeenCalledOnce();
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("discards an old permission grant after a fresh explicit recording starts", async () => {
    const { engine, getUserMedia, mic } = audioRig();
    const stale = microphone();
    let grant!: (value: typeof stale) => void;
    getUserMedia.mockReturnValueOnce(new Promise(resolve => { grant = resolve; }));
    const first = callbacks();
    engine.listen(first);
    engine.suspendCapture();
    engine.armCapture();
    const current = engine.listen(callbacks());
    await Promise.resolve();
    grant(stale);
    await Promise.resolve();
    expect(stale.stop).toHaveBeenCalledOnce();
    expect(first.onEnd).toHaveBeenCalledOnce();
    expect(first.onFinal).not.toHaveBeenCalled();
    expect(mic.stop).not.toHaveBeenCalled();
    current.cancel();
    expect(mic.stop).toHaveBeenCalledOnce();
  });

  it("requires explicit local retry after denial even if server config arrives", () => {
    const { engine, getUserMedia, fetch } = audioRig();
    const start = vi.fn().mockImplementationOnce(() => { throw new DOMException("blocked", "NotAllowedError"); });
    class SpeechRecognition { processLocally = false; start = start; abort() {} }
    vi.stubGlobal("window", { ...window, SpeechRecognition });
    const wake = { onWakeTriggered: vi.fn(), onStatusChange: vi.fn() };
    engine.configureWakeWord(wake);
    engine.setOnDeviceWakeStatus("available");
    engine.setWakeWordEnabled(true);
    engine.setServerSttAvailable(true);
    expect(wake.onStatusChange).toHaveBeenLastCalledWith("blocked");
    expect(start).toHaveBeenCalledTimes(1);
    engine.retryWakeWord();
    expect(wake.onStatusChange).toHaveBeenLastCalledWith("listening");
    expect(start).toHaveBeenCalledTimes(2);
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    engine.setWakeWordEnabled(false);
  });

  it("aborts a pending upload and ignores late transcripts across rearm", async () => {
    const { engine, fetch, frames } = audioRig();
    const listener = callbacks();
    let deliver!: (text: object) => void;
    const speech = new Promise(resolve => { deliver = resolve; });
    const json = vi.fn(() => speech);
    fetch.mockResolvedValueOnce({ ok: true, json });
    engine.listen(listener);
    await Promise.resolve();
    frames(14, 0.2);
    frames(20, 0);
    await Promise.resolve();
    expect(json).toHaveBeenCalledOnce();
    engine.suspendCapture();
    expect(fetch.mock.calls[0]![1].signal.aborted).toBe(true);
    engine.armCapture();
    deliver({ text: "Hey Cece, read my notes" });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(listener.onFinal).not.toHaveBeenCalled();
    expect(listener.onEnd).toHaveBeenCalledOnce();
  });

  it("cancels streaming authorization before a late token can open a socket", async () => {
    const { engine, mic, fetch, frames } = audioRig();
    const socket = vi.fn();
    vi.stubGlobal("WebSocket", socket);
    let deliver!: (value: Response) => void;
    fetch.mockReturnValueOnce(new Promise(resolve => { deliver = resolve; }));
    engine.setWorkspace("test");
    engine.setListeningEngine("streaming");
    expect(fetch).not.toHaveBeenCalled();
    const listener = callbacks();
    engine.listen(listener);
    await Promise.resolve();
    frames(12, 0.2);
    expect(fetch.mock.calls[0]![0]).toBe("/api/cece/stream-token");
    engine.suspendCapture();
    expect(fetch.mock.calls[0]![1].signal.aborted).toBe(true);
    deliver(Response.json({ token: "fixture" }));
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(socket).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledOnce();
    expect(mic.stop).toHaveBeenCalledOnce();
    expect(listener.onFinal).not.toHaveBeenCalled();
  });

  it("does not start a paid capture without explicit intent or under Saver", () => {
    const { engine, getUserMedia, fetch } = audioRig();
    engine.listen({ onFinal: vi.fn() });
    engine.listen({ ...callbacks(), allowServerFallback: false });
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("releases a stalled recorder on a wall clock deadline even without audio frames", async () => {
    vi.useFakeTimers();
    const { engine, mic, fetch } = audioRig();
    const listener = callbacks();
    engine.listen(listener);
    await Promise.resolve();
    vi.advanceTimersByTime(9000);
    expect(mic.stop).toHaveBeenCalledOnce();
    expect(fetch).not.toHaveBeenCalled();
    expect(listener.onEnd).toHaveBeenCalledOnce();
  });

  it("immediately revokes metered capture when Saver activates", async () => {
    const { engine, mic, fetch, frames } = audioRig();
    const listener = callbacks();
    engine.listen(listener);
    await Promise.resolve();
    frames(10, 0.2);
    engine.setServerSttAvailable(false);
    expect(mic.stop).toHaveBeenCalledOnce();
    expect(listener.onError).toHaveBeenCalledWith("listening_limit");
    expect(listener.onEnd).toHaveBeenCalledOnce();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("releases late interruption detection permission after suspension", async () => {
    const { engine, mic, getUserMedia } = audioRig();
    const interrupt = vi.fn();
    engine.watchForInterruption("thinking", interrupt);
    expect(getUserMedia).toHaveBeenCalledOnce();
    engine.suspendCapture();
    engine.armCapture();
    await Promise.resolve();
    expect(mic.stop).toHaveBeenCalledOnce();
    expect(interrupt).not.toHaveBeenCalled();
  });

  it("closes an active socket and drops queued streaming events on suspension", async () => {
    const { engine, mic, fetch, frames } = audioRig();
    const close = vi.fn();
    const send = vi.fn();
    let socket!: Socket;
    class Socket {
      static OPEN = 1;
      readyState = 1;
      close = close;
      send = send;
      onopen!: () => void;
      onmessage!: (e: { data: string }) => void;
      constructor() { socket = this; }
    }
    vi.stubGlobal("WebSocket", Socket);
    fetch.mockResolvedValueOnce(Response.json({ token: "fixture" }));
    engine.setWorkspace("test");
    engine.setListeningEngine("streaming");
    const listener = { ...callbacks(), onInterim: vi.fn() };
    engine.listen(listener);
    await Promise.resolve();
    frames(12, 0.2);
    await new Promise(resolve => setTimeout(resolve, 0));
    socket.onopen();
    expect(send).toHaveBeenCalled();
    const late = socket.onmessage;
    engine.suspendCapture();
    expect(close).toHaveBeenCalledOnce();
    expect(mic.stop).toHaveBeenCalledOnce();
    for (const message_type of ["partial_transcript", "committed_transcript"]) {
      late({ data: JSON.stringify({ message_type, text: "stale" }) });
    }
    expect(listener.onInterim).not.toHaveBeenCalled();
    expect(listener.onFinal).not.toHaveBeenCalled();
    expect(fetch.mock.calls.some(([url]) => url === "/api/cece/transcribe")).toBe(false);
  });

  it("allows an explicitly metered press even when a local pack is installed", async () => {
    const { engine, mic, getUserMedia } = audioRig();
    const start = vi.fn();
    class SpeechRecognition { processLocally = false; start = start; abort() {} }
    vi.stubGlobal("window", { ...window, SpeechRecognition });
    engine.setOnDeviceWakeStatus("available");
    engine.setServerSttAvailable(true);
    const session = engine.listen(callbacks());
    await Promise.resolve();
    expect(getUserMedia).toHaveBeenCalledOnce();
    expect(start).not.toHaveBeenCalled();
    session.cancel();
    expect(mic.stop).toHaveBeenCalledOnce();
  });
});

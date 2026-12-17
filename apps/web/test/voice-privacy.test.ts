import { afterEach, describe, expect, it, vi } from "vitest";
import { CeceSpeechController } from "../src/lib/speechEngine";

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

function rig() {
  vi.useFakeTimers();
  const sessions: Local[] = [];
  class Local {
    processLocally = false;
    onresult?: (e: object) => void;
    onerror?: (e: object) => void;
    onend?: () => void;
    start() { sessions.push(this); }
    abort = vi.fn();
    stop = vi.fn();
  }
  const win = Object.assign(new EventTarget(), { SpeechRecognition: Local, setTimeout, clearTimeout });
  const doc = Object.assign(new EventTarget(), { hidden: false });
  const getUserMedia = vi.fn();
  const fetch = vi.fn();
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", doc);
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  vi.stubGlobal("fetch", fetch);
  const engine = new CeceSpeechController();
  const wake = { onWakeTriggered: vi.fn(), onStatusChange: vi.fn() };
  engine.configureWakeWord(wake);
  engine.setServerSttAvailable(true);
  return { engine, sessions, win, doc, wake, fetch, getUserMedia };
}

const result = { resultIndex: 0, results: [{ 0: { transcript: "Hey Cece, check my notes" }, isFinal: true }] };

describe("private voice capture", () => {
  it("does not start on setup or attempt cloud recognition without a local pack", () => {
    const { engine, sessions, wake, fetch, getUserMedia } = rig();
    engine.setWorkspace("example");
    engine.setListeningEngine("streaming");
    expect(sessions).toHaveLength(0);
    engine.setWakeWordEnabled(true);
    engine.setOnDeviceWakeStatus("available");
    expect(sessions).toHaveLength(0);
    expect(wake.onStatusChange).toHaveBeenLastCalledWith("unsupported");
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects a browser that would only store processLocally as an expando", () => {
    const { engine, win, wake } = rig();
    const start = vi.fn();
    Object.assign(win, { SpeechRecognition: class { start = start; } });
    engine.setOnDeviceWakeStatus("available");
    engine.setWakeWordEnabled(true);
    expect(start).not.toHaveBeenCalled();
    expect(wake.onStatusChange).toHaveBeenLastCalledWith("unsupported");
  });

  it("fails closed even if the engine fails after a partial activation", () => {
    const { engine, sessions, wake, fetch, getUserMedia } = rig();
    engine.setOnDeviceWakeStatus("available");
    engine.setWakeWordEnabled(true);
    const first = sessions[0]!;
    expect(first.processLocally).toBe(true);
    const stale = first.onresult!;
    first.onresult!(result);
    first.onerror!({ error: "network" });
    stale(result);
    vi.advanceTimersByTime(3000);
    expect(sessions).toHaveLength(1);
    expect(wake.onWakeTriggered).not.toHaveBeenCalled();
    expect(wake.onStatusChange).toHaveBeenLastCalledWith("unsupported");
    expect(fetch).not.toHaveBeenCalled();
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it.each(["visibilitychange", "pagehide"])("requires rearming after %s", event => {
    const { engine, sessions, wake, win, doc } = rig();
    const pause = vi.fn();
    const unbind = engine.bindCaptureLifecycle(pause);
    engine.setOnDeviceWakeStatus("available");
    engine.setWakeWordEnabled(true);
    const first = sessions[0]!;
    const late = first.onresult!;
    first.onresult!(result);
    if (event === "visibilitychange") doc.hidden = true;
    (doc.hidden ? doc : win).dispatchEvent(new Event(event));
    expect(first.abort).toHaveBeenCalledOnce();
    expect(pause).toHaveBeenCalledOnce();
    doc.hidden = false;
    doc.dispatchEvent(new Event("visibilitychange"));
    win.dispatchEvent(new Event("pageshow"));
    late(result);
    engine.listen({ onFinal: vi.fn() });
    vi.advanceTimersByTime(3000);
    expect(wake.onWakeTriggered).not.toHaveBeenCalled();
    expect(sessions).toHaveLength(1);
    engine.armCapture();
    engine.setWakeWordEnabled(true);
    sessions[1]!.onresult!(result);
    vi.advanceTimersByTime(300);
    expect(wake.onWakeTriggered).toHaveBeenCalledOnce();
    unbind();
    expect(wake.onStatusChange).toHaveBeenLastCalledWith("off");
  });

  it("expires idle wake and even an unresponsive command recognizer", () => {
    const { engine, sessions } = rig();
    engine.setOnDeviceWakeStatus("available");
    engine.setWakeWordEnabled(true);
    vi.advanceTimersByTime(301000);
    expect(sessions[0]!.abort).toHaveBeenCalledOnce();
    const onEnd = vi.fn();
    engine.listen({ onFinal: vi.fn(), onEnd });
    vi.advanceTimersByTime(12000);
    expect(sessions[1]!.abort).toHaveBeenCalledOnce();
    expect(onEnd).toHaveBeenCalledOnce();
    expect(sessions).toHaveLength(2);
  });

  it("never downgrades a failed local command, even when paid STT is configured", () => {
    const { engine, sessions, fetch, getUserMedia } = rig();
    engine.setOnDeviceWakeStatus("available");
    const onError = vi.fn();
    engine.listen({ localOnly: true, preferServerTranscribe: true, onError, onFinal: vi.fn() });
    expect(sessions[0]!.processLocally).toBe(true);
    sessions[0]!.onerror!({ error: "language-not-supported" });
    expect(onError).toHaveBeenCalledWith("local_unavailable");
    engine.listen({ localOnly: true, onFinal: vi.fn(), onError });
    expect(sessions).toHaveLength(1);
    expect(fetch).not.toHaveBeenCalled();
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it("drops interim words and stale events even after the next explicit tap", () => {
    const { engine, doc, sessions } = rig();
    const detach = engine.bindCaptureLifecycle(vi.fn());
    const onFinal = vi.fn();
    engine.listen({ onFinal });
    const first = sessions[0]!;
    const late = first.onend!;
    first.onresult!({ resultIndex: 0, results: [{ 0: { transcript: "private" }, isFinal: false }] });
    doc.hidden = true;
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(first.abort).toHaveBeenCalledOnce();
    expect(engine.armCapture()).toBe(false);
    doc.hidden = false;
    engine.armCapture();
    engine.listen({ onFinal });
    late();
    expect(onFinal).not.toHaveBeenCalled();
    sessions[1]!.onresult!(result);
    sessions[1]!.onend!();
    expect(onFinal).toHaveBeenCalledOnce();
    detach();
  });

  it("limits continuous speech even if results keep resetting idle timeout", () => {
    const { engine, sessions } = rig();
    const onError = vi.fn();
    const onFinal = vi.fn();
    engine.listen({ onFinal, onError });
    for (let n = 0; n < 9; n++) {
      sessions[0]!.onresult!(result);
      vi.advanceTimersByTime(5000);
    }
    expect(sessions[0]!.abort).toHaveBeenCalledOnce();
    expect(onError).toHaveBeenCalledWith("listening_timeout");
    expect(onFinal).not.toHaveBeenCalled();
  });

  it("ignores an old playback rejection after a new turn starts", async () => {
    const { engine, fetch } = rig();
    let reject!: (error: Error) => void;
    fetch.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
    const stale = { onStart: vi.fn(), onEnd: vi.fn() };
    const prior = engine.speak("old", stale);
    engine.suspendCapture();
    engine.armCapture();
    await engine.speak("new", { muted: true });
    reject(new Error("aborted"));
    await prior;
    vi.advanceTimersByTime(9000);
    expect(stale.onStart).not.toHaveBeenCalled();
    expect(stale.onEnd).not.toHaveBeenCalled();
  });
});

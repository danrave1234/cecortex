import { afterEach, describe, expect, it, vi } from "vitest";
import { requestChatTurn } from "../src/lib/ceceConversation";
import { ceceSpeech } from "../src/lib/speechEngine";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ending a conversation", () => {
  it("discards a late response even after chat has started reading the body", async () => {
    const controller = new AbortController();
    const json = vi.fn(async () => {
      controller.abort();
      return { spokenReply: "Ready", actions: [{ type: "send_email", auto: true }] };
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200, json }));
    expect(await requestChatTurn("{}", controller.signal)).toBeNull();
    expect(json).toHaveBeenCalledOnce();
  });

  it("ignores a delayed trial-expired response after hang-up", async () => {
    const controller = new AbortController();
    const reload = vi.fn();
    vi.stubGlobal("window", { location: { reload } });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 402 })));
    const pending = requestChatTurn("{}", controller.signal);
    controller.abort();
    expect(await pending).toBeNull();
    expect(reload).not.toHaveBeenCalled();
  });

  it("keeps the entire browser utterance across revised partials and a missing stop event",()=>{
    vi.useFakeTimers();
    try {
      class SpeechRecognition {
        continuous=false;
        onresult?: (event: object) => void;
        start(){
          const part=(transcript:string,isFinal:boolean)=>({0:{transcript},isFinal});
          const first=part("Review the proposal",true);
          this.onresult?.({resultIndex:0,results:[first,part("for next",false)]});
          this.onresult?.({resultIndex:1,results:[first,part("for next Friday",false)]});
        }
        stop(){} abort(){}
      }
      vi.stubGlobal("window",{SpeechRecognition,setTimeout,clearTimeout});
      const onFinal=vi.fn(),onInterim=vi.fn();
      const session=ceceSpeech.listen({onFinal,onInterim,conversation:true});
      session.stop();vi.advanceTimersByTime(1100);
      expect(onFinal).toHaveBeenCalledExactlyOnceWith("Review the proposal for next Friday");
      expect(onInterim).toHaveBeenLastCalledWith("Review the proposal for next Friday");
    }finally{vi.useRealTimers()}
  });
  it("aborts partial browser speech on hang-up but submits it when finishing a sentence", () => {
    const abort = vi.fn();
    class SpeechRecognition {
      onresult?: (event: object) => void;
      onend?: () => void;
      start() {
        this.onresult?.({ resultIndex: 0, results: [{ 0: { transcript: "send a message" }, isFinal: false }] });
      }
      stop() { this.onend?.(); }
      abort() { abort(); this.onend?.(); }
    }
    vi.stubGlobal("window", { SpeechRecognition, setTimeout, clearTimeout });
    const callbacks = { onFinal: vi.fn(), onEnd: vi.fn(), onSilenceTimeout: vi.fn() };
    const session = ceceSpeech.listen(callbacks);
    session.cancel();
    session.cancel();
    expect(abort).toHaveBeenCalledOnce();
    expect(callbacks.onEnd).toHaveBeenCalledOnce();
    expect(callbacks.onSilenceTimeout).not.toHaveBeenCalled();
    expect(callbacks.onFinal).not.toHaveBeenCalled();

    ceceSpeech.listen(callbacks).stop();
    expect(callbacks.onFinal).toHaveBeenCalledExactlyOnceWith("send a message");
  });

  it("discards an active recording without sending its audio to transcription", async () => {
    const stop = vi.fn();
    const upload = vi.fn();
    const stream = { getTracks: () => [{ stop }] };
    const node = { connect() {}, disconnect() {} };
    const processor = { ...node, onaudioprocess: null as null | ((event: object) => void) };
    class AudioContext {
      sampleRate = 16000;
      createAnalyser() { return { ...node, frequencyBinCount: 128 }; }
      createMediaStreamSource() { return node; }
      createBiquadFilter() { return { ...node, frequency: {}, Q: {} }; }
      createGain() { return { ...node, gain: {} }; }
      createScriptProcessor() { return processor; }
    }
    vi.stubGlobal("window", { AudioContext });
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: async () => stream } });
    vi.stubGlobal("fetch", upload);
    const callbacks = { onFinal: vi.fn(), onEnd: vi.fn(), onSilenceTimeout: vi.fn() };
    const session = ceceSpeech.listen({ ...callbacks, preferServerTranscribe: true });
    await Promise.resolve();
    expect(processor.onaudioprocess).toBeTypeOf("function");
    for (let i = 0; i < 6; i++) {
      processor.onaudioprocess?.({ inputBuffer: { getChannelData: () => new Float32Array(2048).fill(0.2) } });
    }
    session.cancel();
    expect(stop).toHaveBeenCalledOnce();
    expect(upload).not.toHaveBeenCalled();
    expect(callbacks.onEnd).toHaveBeenCalledOnce();
    expect(callbacks.onSilenceTimeout).not.toHaveBeenCalled();
    expect(callbacks.onFinal).not.toHaveBeenCalled();
  });
});

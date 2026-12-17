import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as transcribe } from "../src/app/api/cece/transcribe/route";
import { POST as streamToken } from "../src/app/api/cece/stream-token/route";
import { isPlainRequest } from "../src/lib/chat/localAnswers";
import { decideAutoActions } from "../src/lib/chat/turnOutcome";
import { mapToEdgeNeuralVoice } from "../src/lib/ceceServerConfig";

/**
 * A workspace's speech language reaches every place speech becomes text, and Tagalog words that
 * change a request are treated like their English twins.
 */

let speechLanguage: "en" | "fil" = "en";
const provider = vi.fn();

vi.mock("../src/lib/ceceAccess", () => ({
  authorizeCeceRequest: async () => ({ ok: true, user: { userId: "user" } }),
  resolveWorkspace: async () => ({
    tenantId: "11111111-1111-4111-8111-111111111111",
    role: "owner",
    memoryAccess: "manage",
  }),
  unknownWorkspaceResponse: () => new Response(null, { status: 403 }),
}));
vi.mock("../src/lib/assistantUsage", () => ({
  loadAssistantAllowance: async () => ({ serverListening: true, serverListeningSecondsLeft: null }),
  recordUsageAfterResponse: vi.fn(),
  recordAssistantUsage: vi.fn(),
  trialEndedResponse: () => new Response(null, { status: 402 }),
}));
vi.mock("../src/lib/workspaceSettings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/workspaceSettings")>()),
  readWorkspaceSettings: async () => ({ listeningEngine: "streaming", speechLanguage }),
}));
vi.mock("../src/lib/ceceServerConfig", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/ceceServerConfig")>()),
  getCeceServerConfig: () => ({
    openAiApiKey: "example",
    elevenLabsApiKey: "example",
    voiceboxUrl: "http://127.0.0.1:1",
  }),
  probeVoicebox: async () => ({ reachable: false, profiles: [] }),
}));

beforeEach(() => {
  speechLanguage = "en";
  vi.stubGlobal("fetch", provider);
});
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

/** A second of quiet-but-not-silent 16 kHz mono speech as WAV, loud enough to pass the silence gate. */
function clip(): Blob {
  const samples = 16000;
  const buffer = new ArrayBuffer(44 + samples * 2);
  const view = new DataView(buffer);
  const text = (offset: number, value: string) =>
    [...value].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + samples * 2, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16000, true);
  view.setUint32(28, 32000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, samples * 2, true);
  for (let i = 0; i < samples; i++) view.setInt16(44 + i * 2, Math.round(Math.sin(i / 8) * 8000), true);
  return new Blob([buffer], { type: "audio/wav" });
}

async function upload() {
  const form = new FormData();
  form.append("file", clip(), "speech.wav");
  form.append("tenantId", "shop");
  provider.mockResolvedValueOnce(Response.json({ text: "Sige, i-follow up mo si Ana bukas." }));
  const res = await transcribe(new Request("https://example.org/api/cece/transcribe", { method: "POST", body: form }));
  const sent = provider.mock.calls[0]![1].body as FormData;
  return { body: await res.json(), language: sent.get("language"), prompt: String(sent.get("prompt")) };
}

describe("uploaded clips", () => {
  it("stay fixed to English for an English workspace", async () => {
    const { language, prompt } = await upload();
    expect(language).toBe("en");
    expect(prompt).toMatch(/what's waiting/);
  });

  it("are left to detect the language, with a Taglish prompt, and Tagalog comes back intact", async () => {
    speechLanguage = "fil";
    const { language, prompt, body } = await upload();
    expect(language).toBeNull();
    expect(prompt).toMatch(/bukas/);
    expect(body.text).toBe("Sige, i-follow up mo si Ana bukas.");
  });
});

describe("streamed speech", () => {
  it.each([
    ["en", "en"],
    ["fil", "fil"],
  ] as const)("is told the workspace's language (%s)", async (setting, code) => {
    speechLanguage = setting;
    provider.mockResolvedValueOnce(Response.json({ token: "single-use" }));
    const res = await streamToken(
      new Request("https://example.org/api/cece/stream-token", {
        method: "POST",
        body: JSON.stringify({ tenantId: "shop" }),
      }),
    );
    expect(await res.json()).toMatchObject({ token: "single-use", languageCode: code });
  });
});

describe("Tagalog that changes a request", () => {
  it("sends a Tagalog negation or question to the model instead of a rule", () => {
    expect(isPlainRequest("dark mode")).toBe(true);
    for (const message of ["huwag mo i-dark mode", "bakit dark mode", "hindi dark mode", "dark mode pero mamaya"]) {
      expect(isPlainRequest(message)).toBe(false);
    }
  });

  it("never lets a Tagalog 'not yet' or 'wait' run an email on its own", () => {
    const send = { type: "send_email" as const, to: "ana@example.org", subject: "Hi", body: "Hello" };
    const decide = (message: string) =>
      decideAutoActions([send], {
        googleOn: true,
        review: false,
        message,
        choice: { sendEmail: true, addEvent: true, saveDraft: true },
      })[0];
    expect(decide("send ana@example.org a hello")).toMatchObject({ auto: true });
    for (const message of [
      "send ana@example.org a hello pero wag muna",
      "send ana@example.org a hello, teka",
      "send ana@example.org a hello kung okay",
    ]) {
      expect(decide(message)).toMatchObject({ auto: false });
    }
  });
});

describe("Filipino voices", () => {
  it("are accepted by name instead of falling back to the default", () => {
    expect(mapToEdgeNeuralVoice("fil-PH-BlessicaNeural")).toBe("fil-PH-BlessicaNeural");
    expect(mapToEdgeNeuralVoice("not a voice")).toBe("en-US-AvaMultilingualNeural");
  });
});

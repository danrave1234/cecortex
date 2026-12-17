import { afterEach, expect, it, vi } from "vitest";
import { GET } from "../src/app/api/cece/config/route";

const authorize = vi.hoisted(() => vi.fn(async () => ({ ok: true }) as { ok: boolean; response?: Response }));
vi.mock("../src/lib/ceceAccess", () => ({ authorizeCeceRequest: authorize }));
vi.mock("../src/lib/ceceServerConfig", () => ({
  getCeceServerConfig: () => ({ openAiModel: "workspace-default", voice: "standard", ttsProvider: "edge" }),
  probeVoicebox: async () => ({ reachable: false }),
  listElevenLabsVoices: async () => [],
}));

const config = () => GET(new Request("https://example.test/api/cece/config?chatgptPlanPreview=true"));
afterEach(() => {
  vi.unstubAllEnvs();
});

it("exposes only a preview signal on explicit server opt-in, without changing the managed provider", async () => {
  vi.stubEnv("CECE_CHATGPT_PLAN_PREVIEW", undefined);
  const initial = await (await config()).json();
  expect(initial).not.toHaveProperty("chatgptPlanPreview");
  vi.stubEnv("CECE_CHATGPT_PLAN_PREVIEW", "true");
  expect(await (await config()).json()).toEqual({ ...initial, chatgptPlanPreview: true });
  vi.stubEnv("CECE_CHATGPT_PLAN_PREVIEW", "false");
  expect(await (await config()).json()).toEqual(initial);
});

it.each(["1", "TRUE", "yes", " true ", ""])("ignores ambiguous flag value %j", async (value) => {
  vi.stubEnv("CECE_CHATGPT_PLAN_PREVIEW", value);
  expect(await (await config()).json()).not.toHaveProperty("chatgptPlanPreview");
});

it("preserves access denial even with preview enabled", async () => {
  vi.stubEnv("CECE_CHATGPT_PLAN_PREVIEW", "true");
  const response = new Response(null, { status: 401 });
  authorize.mockResolvedValueOnce({ ok: false, response });
  expect(await config()).toBe(response);
});

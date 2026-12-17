import { it, expect, vi, afterEach } from "vitest";
import worker, { type WorkerRuntimeEnv } from "../src/index.js";
vi.mock("../src/event-processor.js", () => ({ runScheduledHealthAndRetrySweep: async () => ({}) }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({}) }));
vi.mock("@cecortex/db", () => ({ SupabaseFoundationRepository: class {} }));
vi.mock("@cecortex/ai", () => ({ HybridModelRouter: class {} }));
vi.mock("../src/app.js", () => ({ createApiApp: vi.fn() }));
vi.mock("../src/auth.js", () => ({ createSupabaseAuthVerifier: vi.fn() }));
afterEach(() => vi.unstubAllGlobals());
it("dispatches the review hook only when configured, without following redirects", async () => {
  const send = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
  vi.stubGlobal("fetch", send);
  const env = {
    SUPABASE_URL: "https://local.test",
    SUPABASE_SERVICE_ROLE_KEY: "mock",
    CECORTEX_WEB_URL: "https://app.test/",
  } as WorkerRuntimeEnv;
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => pending.push(p) } as unknown as ExecutionContext;
  await worker.scheduled({} as ScheduledController, env, ctx);
  expect(send).not.toHaveBeenCalled();
  env.CECORTEX_REVIEW_SECRET = "x".repeat(36);
  await worker.scheduled({} as ScheduledController, env, ctx);
  await Promise.all(pending);
  expect(send).toHaveBeenCalledExactlyOnceWith(
    "https://app.test/api/internal/reviews",
    expect.objectContaining({
      method: "POST",
      redirect: "error",
      headers: { authorization: "Bearer " + env.CECORTEX_REVIEW_SECRET },
    }),
  );
});

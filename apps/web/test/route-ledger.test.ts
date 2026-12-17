import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { loadAssistantAllowance, recordAssistantUsage } from "../src/lib/assistantUsage";
import { routeMetrics } from "../src/lib/chat/routeMetrics";
import { shadowRoute } from "../src/lib/chat/modelRegistry";

const db = vi.hoisted(() => ({
  rpc: vi.fn(),
  insert: vi.fn(async () => ({ error: null })),
  admin: vi.fn(() => false),
}));
vi.mock("../src/lib/supabase/server", () => ({
  createAdminClient: () => ({
    rpc: db.rpc,
    from: (table: string) => {
      expect(table).toBe("usage_ledger");
      return { insert: db.insert };
    },
  }),
}));
vi.mock("../src/lib/workspaceSettings", () => ({ readWorkspaceSettings: async () => ({ creditSaver: false }) }));
vi.mock("../src/lib/admin/access", () => ({ isAdminUser: db.admin }));
const workspace = {
  tenantId: "11111111-1111-4111-8111-111111111111",
  workspaceName: "Test",
  assistantName: "Cece",
  role: "owner",
  memoryAccess: "manage",
} as const;
const access = {
  ok: true,
  localDevelopment: false,
  user: { userId: "user", fullName: "Pat", email: "pat@example.org", emailConfirmed: true },
} as const;
beforeEach(() => {
  vi.stubEnv("CREDITS_PHP_PER_USD", "50");
  vi.stubEnv("CREDITS_MARKUP", "2");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});
it("converts only the remaining balance into a turn budget and preserves the admin exemption", async () => {
  db.rpc.mockResolvedValue({ data: [{ granted: "30.00", used_cost_micros: "100000" }], error: null });
  expect(await loadAssistantAllowance(workspace, access)).toMatchObject({
    modelBudgetMicros: 200000,
    modelReplies: true,
  });
  db.admin.mockReturnValueOnce(true);
  expect((await loadAssistantAllowance(workspace, access)).modelBudgetMicros).toBeNull();
});
it.each([undefined, null, -1, "", 1.5, "oops", false])(
  "denies new spending when the previous spend is unreadable (%s)",
  async (used_cost_micros) => {
    db.rpc.mockResolvedValueOnce({ data: [{ granted: 30, used_cost_micros }], error: null });
    expect(await loadAssistantAllowance(workspace, access)).toMatchObject({
      modelBudgetMicros: 0,
      paidVoice: false,
      modelReplies: false,
    });
  },
);
it.each(["0.00", "-2.50"])("preserves the plan lock after adjustments to %s credits", async (granted) => {
  db.rpc.mockResolvedValueOnce({ data: [{ granted, used_cost_micros: 0 }], error: null });
  expect(await loadAssistantAllowance(workspace, access)).toMatchObject({
    modelBudgetMicros: 0,
    locked: true,
    modelReplies: false,
  });
});
it("stores an estimate as metadata only and never serializes reply text or prompts", async () => {
  const routing = routeMetrics(
    shadowRoute("Review secret fixture details", false),
    {
      kind: "reply",
      json: "fictional private response",
      usage: {
        inputTokens: 1000,
        cachedInputTokens: 400,
        outputTokens: 100,
        rounds: 1,
        reportedRounds: 1,
        toolCalls: 0,
      },
    },
    1,
    0,
    12.5,
    false,
    0,
  );
  await recordAssistantUsage(workspace, "user", {
    category: "ai_tokens",
    provider: "openai",
    model: "gpt-5.4-mini",
    quantity: 1100,
    inputTokens: 1000,
    outputTokens: 100,
    estimatedCostUsdMicros: 930,
    source: "web_chat",
    routing,
  });
  expect(db.insert).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      tenant_id: workspace.tenantId,
      model: "gpt-5.4-mini",
      estimated_cost_usd_micros: 930,
      metadata: {
        source: "web_chat",
        routing: expect.objectContaining({ mode: "shadow", candidate: "gpt-6-luna", shadowCostUsdMicros: 114 }),
      },
    }),
  );
  expect(JSON.stringify(db.insert.mock.calls)).not.toMatch(/secret fixture|fictional private/);
});

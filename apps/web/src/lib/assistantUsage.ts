import { estimateModelCostUsdMicros } from "@cecortex/ai";
import {
  decideAssistantAllowance,
  FREE_ONLY_ALLOWANCE,
  PLAN_TIERS,
  UNLIMITED_ALLOWANCE,
  toUtcBillingMonth,
  type AssistantAllowance,
  type PlanTier,
} from "@cecortex/domain";
import type { CeceAccess, CeceWorkspaceIdentity } from "./ceceAccess";
import { createAdminClient } from "./supabase/server";

/**
 * Reads what a workspace has used before a paid call, and records what the call cost after.
 *
 * Signed-in workspaces have a database id; the demo workspaces have fixed slugs. The demo is
 * free to use on the developer's own machine and costs nothing anywhere else: on a deployed
 * server it never reaches a paid model, voice or transcription service.
 */

const DATABASE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type GrantedAccess = Extract<CeceAccess, { ok: true }>;

export function isMemberWorkspace(workspace: CeceWorkspaceIdentity | null): workspace is CeceWorkspaceIdentity {
  return workspace !== null && DATABASE_ID.test(workspace.tenantId);
}

function startOfUtcDay(now: Date): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
}

/**
 * What the workspace may spend right now. Anything that cannot be read (no service key, a
 * missing quota row, a database error) gives the free-only allowance: the platform pays for
 * these calls, so an unknown state never unlocks them.
 */
export async function loadAssistantAllowance(
  workspace: CeceWorkspaceIdentity | null,
  access: GrantedAccess,
): Promise<AssistantAllowance> {
  if (!isMemberWorkspace(workspace)) {
    return access.localDevelopment ? UNLIMITED_ALLOWANCE : FREE_ONLY_ALLOWANCE;
  }

  const admin = createAdminClient();
  if (!admin) return FREE_ONLY_ALLOWANCE;

  const now = new Date();
  const [quota, today, month] = await Promise.all([
    admin
      .from("tenant_quotas")
      .select("plan_tier, monthly_budget_usd_micros, hard_stop_on_limit")
      .eq("tenant_id", workspace.tenantId)
      .maybeSingle(),
    admin
      .from("usage_ledger")
      .select("category, quantity, metadata")
      .eq("tenant_id", workspace.tenantId)
      .gte("occurred_at", startOfUtcDay(now))
      .in("category", ["ai_tokens", "stt_seconds"]),
    admin.rpc("get_tenant_monthly_usage", {
      p_tenant_id: workspace.tenantId,
      p_billing_month: toUtcBillingMonth(now),
    }),
  ]);

  if (quota.error || !quota.data || today.error || month.error) {
    console.error("[usage] could not read usage", {
      tenantId: workspace.tenantId,
      quota: quota.error?.message,
      today: today.error?.message,
      month: month.error?.message,
    });
    return FREE_ONLY_ALLOWANCE;
  }

  const plan = (PLAN_TIERS as readonly string[]).includes(String(quota.data.plan_tier))
    ? (quota.data.plan_tier as PlanTier)
    : "starter";

  let modelRepliesToday = 0;
  let serverListeningSecondsToday = 0;
  for (const row of today.data ?? []) {
    const source = (row.metadata as { source?: unknown } | null)?.source;
    if (row.category === "ai_tokens" && source === "web_chat") modelRepliesToday += 1;
    if (row.category === "stt_seconds") serverListeningSecondsToday += Number(row.quantity) || 0;
  }
  const monthRow = Array.isArray(month.data) ? month.data[0] : month.data;

  return decideAssistantAllowance(plan, {
    modelRepliesToday,
    serverListeningSecondsToday,
    monthlySpendUsdMicros: Number(monthRow?.estimated_cost_usd_micros) || 0,
    monthlyBudgetUsdMicros: Number(quota.data.monthly_budget_usd_micros) || 0,
    hardStopOnLimit: quota.data.hard_stop_on_limit === true,
  });
}

export interface AssistantUsageEntry {
  category: "ai_tokens" | "tts_characters" | "stt_seconds";
  provider: string;
  model?: string | null;
  quantity: number;
  inputTokens?: number;
  outputTokens?: number;
  estimatedCostUsdMicros: number;
  source: "web_chat" | "web_voice" | "web_listening";
}

/**
 * Adds a paid call to the workspace's usage. Demo workspaces have no ledger. A failed write is
 * logged rather than shown: the reply has already been paid for, and failing it would not undo that.
 */
export async function recordAssistantUsage(
  workspace: CeceWorkspaceIdentity | null,
  userId: string | null,
  entry: AssistantUsageEntry,
): Promise<void> {
  if (!isMemberWorkspace(workspace)) return;
  const admin = createAdminClient();
  if (!admin) return;
  const { error } = await admin.from("usage_ledger").insert({
    tenant_id: workspace.tenantId,
    actor_user_id: userId,
    category: entry.category,
    provider: entry.provider,
    model: entry.model ?? null,
    quantity: Math.max(0, Math.round(entry.quantity)),
    input_tokens: Math.max(0, Math.round(entry.inputTokens ?? 0)),
    output_tokens: Math.max(0, Math.round(entry.outputTokens ?? 0)),
    estimated_cost_usd_micros: Math.max(0, Math.round(entry.estimatedCostUsdMicros)),
    idempotency_key: `web:${crypto.randomUUID()}`,
    metadata: { source: entry.source },
  });
  if (error) console.error("[usage] could not record usage", { tenantId: workspace.tenantId, error: error.message });
}

/** Cost of one model reply from the provider's own token counts. */
export function chatCostUsdMicros(model: string, inputTokens: number, outputTokens: number): number {
  return estimateModelCostUsdMicros("openai", model, inputTokens, outputTokens);
}

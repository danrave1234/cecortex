import { estimateModelCostUsdMicros } from "@cecortex/ai";
import {
  decideAssistantAllowance,
  effectiveLimits,
  FREE_ONLY_ALLOWANCE,
  PLAN_TIERS,
  UNLIMITED_ALLOWANCE,
  type AssistantAllowance,
  type AssistantPlanLimits,
  type PlanTier,
} from "@cecortex/domain";
import { after, NextResponse } from "next/server";
import { isAdminUser } from "./admin/access";
import type { CeceAccess, CeceWorkspaceIdentity } from "./ceceAccess";
import { createAdminClient } from "./supabase/server";

/**
 * Reads what a workspace has used before a paid call, and records what the call cost after.
 *
 * Every workspace has a database id and its own usage ledger. A request that names no
 * workspace has nothing to charge, so on a deployed server it only gets the free services.
 */

const DATABASE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type GrantedAccess = Extract<CeceAccess, { ok: true }>;

export function isMemberWorkspace(workspace: CeceWorkspaceIdentity | null): workspace is CeceWorkspaceIdentity {
  return workspace !== null && DATABASE_ID.test(workspace.tenantId);
}

function startOfUtcDay(now: Date): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
}

export interface WorkspaceUsage {
  plan: PlanTier;
  limits: AssistantPlanLimits;
  used: { modelReplies: number; serverListeningSeconds: number; paidVoiceCharacters: number };
  allowance: AssistantAllowance;
}

/**
 * A member workspace's plan, what it has used in the plan's period (everything ever on the
 * trial, today on a paid plan) and what it may still do. Null when it cannot be read.
 */
export async function readWorkspaceUsage(tenantId: string): Promise<WorkspaceUsage | null> {
  const admin = createAdminClient();
  if (!admin) return null;

  const quota = await admin
    .from("tenant_quotas")
    .select("plan_tier, trial_model_replies, trial_listening_seconds")
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (quota.error || !quota.data) {
    console.error("[usage] could not read quota", { tenantId, error: quota.error?.message });
    return null;
  }

  const plan = (PLAN_TIERS as readonly string[]).includes(String(quota.data.plan_tier))
    ? (quota.data.plan_tier as PlanTier)
    : "starter";
  const override = {
    modelReplies: quota.data.trial_model_replies as number | null,
    serverListeningSeconds: quota.data.trial_listening_seconds as number | null,
  };
  const limits = effectiveLimits(plan, override);
  const since = limits.period === "trial" ? null : startOfUtcDay(new Date());

  let replies = admin
    .from("usage_ledger")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", tenantId)
    .eq("category", "ai_tokens")
    .eq("metadata->>source", "web_chat");
  // Summed in the database: summing rows here stopped at the API's 1,000-row page.
  const listening = admin.rpc("usage_totals", { p_tenant_id: tenantId, p_since: since });
  if (since) replies = replies.gte("occurred_at", since);
  const [repliesRes, listeningRes] = await Promise.all([replies, listening]);
  if (repliesRes.error || listeningRes.error) {
    console.error("[usage] could not read usage", {
      tenantId,
      replies: repliesRes.error?.message,
      listening: listeningRes.error?.message,
    });
    return null;
  }

  const totals = (listeningRes.data ?? []) as Array<{ category: string; total: number | string }>;
  const sumOf = (category: string) => Number(totals.find((row) => row.category === category)?.total ?? 0) || 0;
  const usedNow = {
    modelReplies: repliesRes.count ?? 0,
    serverListeningSeconds: sumOf("stt_seconds"),
    paidVoiceCharacters: sumOf("tts_characters"),
  };
  return { plan, limits, used: usedNow, allowance: decideAssistantAllowance(plan, usedNow, override) };
}

/**
 * What the workspace may use right now. Anything that cannot be read (no service key, a
 * missing quota row, a database error) gives the free-only allowance: the platform pays for
 * these calls, so an unknown state never unlocks them.
 */
export async function loadAssistantAllowance(
  workspace: CeceWorkspaceIdentity | null,
  access: GrantedAccess,
): Promise<AssistantAllowance> {
  // CeCortex admins run the service: no trial, paywall or daily limit applies to them. Their
  // use is still recorded in the workspace's ledger, so its cost stays visible.
  if (isAdminUser(access.user)) return UNLIMITED_ALLOWANCE;
  if (!isMemberWorkspace(workspace)) {
    return access.localDevelopment ? UNLIMITED_ALLOWANCE : FREE_ONLY_ALLOWANCE;
  }
  return (await readWorkspaceUsage(workspace.tenantId))?.allowance ?? FREE_ONLY_ALLOWANCE;
}

/** The answer the assistant routes give once a workspace's trial is used up. */
export function trialEndedResponse(): NextResponse {
  return NextResponse.json(
    { error: "trial_ended", message: "This workspace's free trial is used up. Choose a plan to keep going." },
    { status: 402 },
  );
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
 * Adds a paid call to the workspace's usage. A failed write is
 * logged rather than shown: the reply has already been paid for, and failing it would not undo that.
 */
/**
 * Records usage once the response has gone out, without making the user wait for the write.
 * `after` keeps a serverless function alive until it finishes; a bare promise could be cut off
 * when the response ends, leaving usage unrecorded and limits leaking.
 */
export function recordUsageAfterResponse(
  workspace: CeceWorkspaceIdentity | null,
  userId: string | null,
  entry: AssistantUsageEntry,
): void {
  after(() => recordAssistantUsage(workspace, userId, entry));
}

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

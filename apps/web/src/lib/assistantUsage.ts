import { estimateModelCostUsdMicros } from "@cecortex/ai";
import {
  creditBalance,
  decideCreditAllowance,
  DEFAULT_CREDIT_RULES,
  FREE_ONLY_ALLOWANCE,
  UNLIMITED_ALLOWANCE,
  type AssistantAllowance,
  type CreditRules,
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

/**
 * How credits are priced, from the environment when set: CREDITS_PHP_PER_USD (pesos per US
 * dollar) and CREDITS_MARKUP (what customers pay over provider cost). Starter credits are
 * granted by the database when a workspace is created.
 */
export function creditRules(): CreditRules {
  const number = (raw: string | undefined, fallback: number) => {
    const value = Number(raw);
    return Number.isFinite(value) && value > 0 ? value : fallback;
  };
  return {
    phpPerUsd: number(process.env.CREDITS_PHP_PER_USD, DEFAULT_CREDIT_RULES.phpPerUsd),
    markup: number(process.env.CREDITS_MARKUP, DEFAULT_CREDIT_RULES.markup),
    starterCredits: DEFAULT_CREDIT_RULES.starterCredits,
  };
}

export interface WorkspaceUsage {
  credits: {
    /** Every credit granted: starter credits and top-ups. */
    granted: number;
    /** Provider cost of usage since credits began, in USD micros. */
    usedCostMicros: number;
    /** Credits left; may sit slightly below zero after the last reply. */
    balance: number;
  };
  allowance: AssistantAllowance;
}

/**
 * A workspace's credits and what they allow. Null when they cannot be read. The database sums
 * grants and usage cost in one call, so the totals have no row limit.
 */
export async function readWorkspaceUsage(tenantId: string): Promise<WorkspaceUsage | null> {
  const admin = createAdminClient();
  if (!admin) return null;
  const { data, error } = await admin.rpc("credit_summary", { p_tenant_id: tenantId });
  const row = (Array.isArray(data) ? data[0] : data) as { granted?: number | string; used_cost_micros?: number | string } | null;
  if (error || !row) {
    console.error("[usage] could not read credits", { tenantId, error: error?.message });
    return null;
  }
  const rules = creditRules();
  const granted = Number(row.granted) || 0;
  const usedCostMicros = Number(row.used_cost_micros) || 0;
  const balance = creditBalance(granted, usedCostMicros, rules);
  return { credits: { granted, usedCostMicros, balance }, allowance: decideCreditAllowance(balance, rules) };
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

/** The answer the assistant routes give once a workspace's credits are used up. */
export function trialEndedResponse(): NextResponse {
  return NextResponse.json(
    { error: "out_of_credits", message: "This workspace is out of credits. Add credits to keep going." },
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
  source: "web_chat" | "web_voice" | "web_listening" | "web_wake";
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

import { estimateModelCostUsdMicros } from "@cecortex/ai";
import {
  applyCreditSaver,
  type AssistantAllowance,
  creditBalance,
  type CreditRules,
  type CreditSaverReason,
  decideCreditAllowance,
  DEFAULT_CREDIT_RULES,
  FREE_ONLY_ALLOWANCE,
  isUuid,
  UNLIMITED_ALLOWANCE,
} from "@cecortex/domain";
import { after, NextResponse } from "next/server";
import type { RouteMetrics } from "./chat/routeMetrics";
import { isAdminUser } from "./admin/access";
import type { CeceAccess, CeceWorkspaceIdentity } from "./ceceAccess";
import { createAdminClient } from "./supabase/server";
import { readWorkspaceSettings } from "./workspaceSettings";

/**
 * Reads what a workspace has used before a paid call, and records what the call cost after.
 *
 * Every workspace has a database id and its own usage ledger. A request that names no
 * workspace has nothing to charge, so on a deployed server it only gets the free services.
 */

type GrantedAccess = Extract<CeceAccess, { ok: true }>;

export function isMemberWorkspace(workspace: CeceWorkspaceIdentity | null): workspace is CeceWorkspaceIdentity {
  return workspace !== null && isUuid(workspace.tenantId);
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
    console.error("[usage] could not read credits", { tenantId });
    return null;
  }
  const rules = creditRules();
  // An unreadable spend total must never reset the workspace to its full grant.
  const numeric = (value: unknown) =>
    typeof value === "number" || (typeof value === "string" && /^-?\d+(?:\.\d+)?$/.test(value)) ? Number(value) : NaN;
  const granted = numeric(row.granted);
  const usedCostMicros = numeric(row.used_cost_micros);
  if (!Number.isFinite(granted) || !Number.isSafeInteger(usedCostMicros) || usedCostMicros < 0) return null;
  const balance = creditBalance(granted, usedCostMicros, rules);
  return { credits: { granted, usedCostMicros, balance }, allowance: decideCreditAllowance(balance, rules) };
}

export interface CreditState {
  allowance: AssistantAllowance;
  /** Credits left; null when there is no workspace or it cannot be read. */
  balance: number | null;
  unlimited: boolean;
  saver: { active: boolean; reason: CreditSaverReason | null; chosen: boolean };
}

/**
 * What the workspace may use right now, with Credit saver applied: chosen in settings, or on by
 * itself while the balance is low. Anything that cannot be read gives the free-only allowance:
 * the platform pays for these calls, so an unknown state never unlocks them.
 */
export async function loadCreditState(workspace: CeceWorkspaceIdentity | null, access: GrantedAccess): Promise<CreditState> {
  const member = isMemberWorkspace(workspace);
  const [usage, settings] = member
    ? await Promise.all([readWorkspaceUsage(workspace.tenantId), readWorkspaceSettings(workspace.tenantId)])
    : [null, null];
  const chosen = settings?.creditSaver ?? false;
  const balance = usage?.credits.balance ?? null;
  // CeCortex admins run the service: no balance limits them. Their use is still recorded.
  const unlimited = isAdminUser(access.user) || (!member && access.localDevelopment);
  const base = unlimited ? UNLIMITED_ALLOWANCE : (usage?.allowance ?? FREE_ONLY_ALLOWANCE);
  const applied = applyCreditSaver(base, { chosen, balance, unlimited });
  return { allowance: applied.allowance, balance, unlimited, saver: { ...applied.saver, chosen } };
}

/** What the workspace may use right now; see loadCreditState. */
export async function loadAssistantAllowance(
  workspace: CeceWorkspaceIdentity | null,
  access: GrantedAccess,
): Promise<AssistantAllowance & { modelBudgetMicros: number | null }> {
  const { allowance, unlimited, balance } = await loadCreditState(workspace, access);
  const { phpPerUsd, markup } = creditRules();
  const remaining = Math.floor(((balance ?? 0) * 1_000_000) / (phpPerUsd * markup));
  const modelBudgetMicros = unlimited ? null : Number.isSafeInteger(remaining) ? Math.max(0, remaining) : 0;
  return { ...allowance, modelBudgetMicros };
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
  routing?: RouteMetrics;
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
    metadata: { source: entry.source, ...(entry.routing ? { routing: entry.routing } : {}) },
  });
  if (error) console.error("[usage] could not record usage", { tenantId: workspace.tenantId });
}

/** Cost of one model reply from the provider's own token counts, cached input at its own price. */
export function chatCostUsdMicros(model: string, inputTokens: number, outputTokens: number, cachedInputTokens = 0): number {
  return estimateModelCostUsdMicros("openai", model, inputTokens, outputTokens, cachedInputTokens);
}

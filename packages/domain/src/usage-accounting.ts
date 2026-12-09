import { z } from "zod";

export const PLAN_TIERS = ["starter", "pro", "brokerage", "enterprise"] as const;
export type PlanTier = (typeof PLAN_TIERS)[number];
export const PlanTierSchema = z.enum(PLAN_TIERS);

export const USAGE_CATEGORIES = [
  "ai_tokens",
  "tts_characters",
  "voice_call_seconds",
  "webhook_events",
  "push_notifications",
  "stt_seconds",
] as const;
export type UsageCategory = (typeof USAGE_CATEGORIES)[number];
export const UsageCategorySchema = z.enum(USAGE_CATEGORIES);

export const TenantQuotaSchema = z.object({
  tenantId: z.string().uuid(),
  planTier: PlanTierSchema,
  monthlyAiTokensLimit: z.number().int().nonnegative(),
  monthlyVoiceCallSecondsLimit: z.number().int().nonnegative(),
  monthlyEventsLimit: z.number().int().nonnegative(),
  monthlyBudgetUsdMicros: z.number().int().nonnegative(),
  alertThresholdPercent: z.number().int().min(1).max(100),
  hardStopOnLimit: z.boolean(),
  updatedBy: z.string().uuid().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type TenantQuota = z.infer<typeof TenantQuotaSchema>;

export const RecordUsageInputSchema = z.object({
  category: UsageCategorySchema,
  provider: z.string().trim().min(1).max(80),
  model: z.string().trim().min(1).max(120).nullable().optional(),
  quantity: z.number().int().nonnegative(),
  inputTokens: z.number().int().nonnegative().default(0),
  outputTokens: z.number().int().nonnegative().default(0),
  estimatedCostUsdMicros: z.number().int().nonnegative().default(0),
  idempotencyKey: z.string().trim().min(1).max(180),
  correlationId: z.string().trim().min(1).max(120).nullable().optional(),
  metadata: z.record(z.unknown()).default({}),
  occurredAt: z.string().datetime().optional(),
});
export type RecordUsageInput = z.infer<typeof RecordUsageInputSchema>;

export interface UsageLedgerEntry {
  id: number;
  tenantId: string;
  actorUserId: string | null;
  category: UsageCategory;
  provider: string;
  model: string | null;
  quantity: number;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsdMicros: number;
  idempotencyKey: string;
  correlationId: string | null;
  metadata: Record<string, unknown>;
  occurredAt: string;
  billingMonth: string;
}

export interface MonthlyUsageRollup {
  billingMonth: string;
  aiTokens: number;
  voiceCallSeconds: number;
  webhookEvents: number;
  ttsCharacters: number;
  pushNotifications: number;
  estimatedCostUsdMicros: number;
}

export type QuotaMetricStatus = "ok" | "warning" | "exceeded";

export interface QuotaMetricEvaluation {
  used: number;
  limit: number;
  utilizationPercent: number;
  status: QuotaMetricStatus;
}

export interface QuotaEvaluation {
  billingMonth: string;
  overallStatus: QuotaMetricStatus;
  hardStopped: boolean;
  metrics: {
    aiTokens: QuotaMetricEvaluation;
    voiceCallSeconds: QuotaMetricEvaluation;
    webhookEvents: QuotaMetricEvaluation;
    budgetUsdMicros: QuotaMetricEvaluation;
  };
}

function evaluateSingleMetric(
  used: number,
  limit: number,
  alertThresholdPercent: number,
): QuotaMetricEvaluation {
  if (limit === 0) {
    return {
      used,
      limit,
      utilizationPercent: used > 0 ? 100 : 0,
      status: used > 0 ? "exceeded" : "ok",
    };
  }

  const utilizationPercent = Math.round((used / limit) * 1000) / 10;
  let status: QuotaMetricStatus = "ok";
  if (used >= limit) {
    status = "exceeded";
  } else if (utilizationPercent >= alertThresholdPercent) {
    status = "warning";
  }

  return { used, limit, utilizationPercent, status };
}

export function evaluateQuotaStatus(
  quota: Pick<
    TenantQuota,
    | "monthlyAiTokensLimit"
    | "monthlyVoiceCallSecondsLimit"
    | "monthlyEventsLimit"
    | "monthlyBudgetUsdMicros"
    | "alertThresholdPercent"
    | "hardStopOnLimit"
  >,
  rollup: MonthlyUsageRollup,
): QuotaEvaluation {
  const aiTokens = evaluateSingleMetric(
    rollup.aiTokens,
    quota.monthlyAiTokensLimit,
    quota.alertThresholdPercent,
  );
  const voiceCallSeconds = evaluateSingleMetric(
    rollup.voiceCallSeconds,
    quota.monthlyVoiceCallSecondsLimit,
    quota.alertThresholdPercent,
  );
  const webhookEvents = evaluateSingleMetric(
    rollup.webhookEvents,
    quota.monthlyEventsLimit,
    quota.alertThresholdPercent,
  );
  const budgetUsdMicros = evaluateSingleMetric(
    rollup.estimatedCostUsdMicros,
    quota.monthlyBudgetUsdMicros,
    quota.alertThresholdPercent,
  );

  const statuses = [
    aiTokens.status,
    voiceCallSeconds.status,
    webhookEvents.status,
    budgetUsdMicros.status,
  ];

  const overallStatus: QuotaMetricStatus = statuses.includes("exceeded")
    ? "exceeded"
    : statuses.includes("warning")
      ? "warning"
      : "ok";

  return {
    billingMonth: rollup.billingMonth,
    overallStatus,
    hardStopped: quota.hardStopOnLimit && overallStatus === "exceeded",
    metrics: {
      aiTokens,
      voiceCallSeconds,
      webhookEvents,
      budgetUsdMicros,
    },
  };
}

export function toUtcBillingMonth(date: Date = new Date()): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${year}-${month}-01`;
}

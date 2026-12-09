import { z } from "zod";

export const AI_PROVIDERS = ["cloudflare_workers_ai", "openai"] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];
export const AiProviderSchema = z.enum(AI_PROVIDERS);

export const DEFAULT_WORKERS_AI_TRIAGE_MODEL =
  "@cf/meta/llama-3.1-8b-instruct";
export const DEFAULT_WORKERS_AI_EMBEDDING_MODEL =
  "@cf/baai/bge-base-en-v1.5";
export const DEFAULT_OPENAI_MAIN_MODEL = "gpt-5.4-mini";
export const DEFAULT_OPENAI_REASONING_MODEL = "gpt-5.4";

/**
 * The models a workspace may route to. Every call runs on the platform's own provider keys,
 * so a free-text model name would let a workspace pick the most expensive model there is.
 * Each entry must also have a price in `packages/ai/src/pricing.ts`, or its cost is misreported.
 */
export const ALLOWED_AI_MODELS: Record<AiProvider, readonly string[]> = {
  openai: [
    "gpt-5.4-mini",
    "gpt-5.4",
    "gpt-4.1-mini",
    "gpt-4.1",
    "gpt-4o-mini",
    "gpt-4o",
    "text-embedding-3-small",
  ],
  cloudflare_workers_ai: [
    "@cf/meta/llama-3.1-8b-instruct",
    "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    "@cf/baai/bge-base-en-v1.5",
  ],
};

export function isAllowedAiModel(provider: AiProvider, model: string): boolean {
  return ALLOWED_AI_MODELS[provider].includes(model);
}

/**
 * The model to call: the stored one when it is allowed for the provider, otherwise the
 * fallback. Stored settings can predate the allowlist or be written straight to the
 * database, so the check is repeated at the point of use.
 */
export function resolveAllowedAiModel(provider: AiProvider, model: string | null | undefined, fallback: string): string {
  return model && isAllowedAiModel(provider, model) ? model : fallback;
}

const AllowedModelSchema = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .refine((model) => AI_PROVIDERS.some((provider) => isAllowedAiModel(provider, model)), {
    message: "Model is not on the list of supported models.",
  });

export const TenantAiRoutingSettingsSchema = z.object({
  tenantId: z.string().uuid(),
  triageProvider: AiProviderSchema,
  triageModel: z.string().trim().min(1).max(120),
  mainProvider: AiProviderSchema,
  mainModel: z.string().trim().min(1).max(120),
  reasoningModel: z.string().trim().min(1).max(120),
  embeddingProvider: AiProviderSchema,
  embeddingModel: z.string().trim().min(1).max(120),
  enableWorkersAiFallback: z.boolean(),
  escalateToReasoningOnUrgent: z.boolean(),
  updatedBy: z.string().uuid().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type TenantAiRoutingSettings = z.infer<
  typeof TenantAiRoutingSettingsSchema
>;

export const UpdateAiRoutingSettingsInputSchema = z
  .object({
    triageProvider: AiProviderSchema.optional(),
    triageModel: AllowedModelSchema.optional(),
    mainProvider: AiProviderSchema.optional(),
    mainModel: AllowedModelSchema.optional(),
    reasoningModel: AllowedModelSchema.optional(),
    embeddingProvider: AiProviderSchema.optional(),
    embeddingModel: AllowedModelSchema.optional(),
    enableWorkersAiFallback: z.boolean().optional(),
    escalateToReasoningOnUrgent: z.boolean().optional(),
  })
  .refine((val) => Object.keys(val).length > 0, {
    message: "At least one AI routing field must be provided.",
  });
export type UpdateAiRoutingSettingsInput = z.infer<
  typeof UpdateAiRoutingSettingsInputSchema
>;

export interface OpenAiRunwayEstimate {
  remainingUsd: number;
  model: string;
  costPerAnalyzedInquiryUsd: number;
  estimatedOpenAiInquiries: number;
  estimatedTotalEventsWithEdgeDeflection: number;
  edgeDeflectionRate: number;
}

const OPENAI_MODEL_RATES_PER_1M: Record<
  string,
  { inputUsd: number; outputUsd: number }
> = {
  // Kept in step with packages/ai/src/pricing.ts (checked 2026-12-10).
  "gpt-5.6-luna": { inputUsd: 0.2, outputUsd: 1.2 },
  "gpt-5.6-terra": { inputUsd: 2.0, outputUsd: 12.0 },
  "gpt-5.4-mini": { inputUsd: 0.75, outputUsd: 4.5 },
  "gpt-5.4": { inputUsd: 2.5, outputUsd: 15.0 },
  "gpt-5.5": { inputUsd: 5.0, outputUsd: 30.0 },
  "gpt-5.5-pro": { inputUsd: 30.0, outputUsd: 180.0 },
  "gpt-4.1-mini": { inputUsd: 0.4, outputUsd: 1.6 },
  "gpt-4.1": { inputUsd: 2.0, outputUsd: 8.0 },
  "gpt-4o-mini": { inputUsd: 0.15, outputUsd: 0.6 },
  "gpt-4o": { inputUsd: 2.5, outputUsd: 10.0 },
};

/**
 * Estimates how many real-estate inquiries and total webhook events a given
 * OpenAI credit balance (e.g. $100) can sustain when Cloudflare Workers AI +
 * deterministic rules deflect routine comments/reactions at the edge.
 */
export function estimateOpenAiCreditRunway(input: {
  remainingUsd: number;
  model?: string;
  avgInputTokens?: number;
  avgOutputTokens?: number;
  edgeDeflectionRate?: number;
}): OpenAiRunwayEstimate {
  const model = input.model ?? DEFAULT_OPENAI_MAIN_MODEL;
  const avgInputTokens = input.avgInputTokens ?? 900;
  const avgOutputTokens = input.avgOutputTokens ?? 260;
  const edgeDeflectionRate = Math.min(
    Math.max(input.edgeDeflectionRate ?? 0.65, 0),
    0.95,
  );
  const rates = OPENAI_MODEL_RATES_PER_1M[model] ?? {
    inputUsd: 0.4,
    outputUsd: 1.6,
  };

  const costPerAnalyzedInquiryUsd =
    (avgInputTokens / 1_000_000) * rates.inputUsd +
    (avgOutputTokens / 1_000_000) * rates.outputUsd;

  const estimatedOpenAiInquiries =
    costPerAnalyzedInquiryUsd > 0
      ? Math.floor(Math.max(input.remainingUsd, 0) / costPerAnalyzedInquiryUsd)
      : 0;

  const estimatedTotalEventsWithEdgeDeflection = Math.floor(
    estimatedOpenAiInquiries / (1 - edgeDeflectionRate),
  );

  return {
    remainingUsd: input.remainingUsd,
    model,
    costPerAnalyzedInquiryUsd:
      Math.round(costPerAnalyzedInquiryUsd * 1_000_000) / 1_000_000,
    estimatedOpenAiInquiries,
    estimatedTotalEventsWithEdgeDeflection,
    edgeDeflectionRate,
  };
}

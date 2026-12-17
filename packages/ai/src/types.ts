import type {
  AiProvider,
  EventClassification,
  EventUrgency,
} from "@cecortex/domain";

export interface WorkersAiBinding {
  run(
    model: string,
    inputs: Record<string, unknown>,
    options?: Record<string, unknown>,
  ): Promise<unknown>;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface AiUsageRecord {
  provider: AiProvider;
  model: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCostUsdMicros: number;
  latencyMs: number;
}

export interface TriageOutput {
  classification: EventClassification;
  urgency: EventUrgency;
  confidence: number;
  needsMainAiAnalysis: boolean;
  propertyHint: string | null;
  summary: string;
  usage: AiUsageRecord | null;
  providerUsed: "deterministic" | AiProvider;
  modelUsed: string;
}

export interface InquiryAnalysisOutput {
  intent: string;
  urgency: EventUrgency;
  summary: string;
  extractedQuestions: string[];
  matchedPropertyRef: string | null;
  suggestedReplyDraft: string;
  providerUsed: AiProvider;
  modelUsed: string;
  usedFallback: boolean;
  usage: AiUsageRecord;
}

export interface EmbeddingResult {
  vectors: number[][];
  providerUsed: AiProvider;
  modelUsed: string;
  usage: AiUsageRecord;
}

export interface ModelRouterOptions {
  openAiApiKey?: string;
  /**
   * Defaults to https://api.openai.com/v1.
   * Set to Cloudflare AI Gateway URL to enable caching & observability:
   * https://gateway.ai.cloudflare.com/v1/{accountId}/{gatewayId}/openai
   */
  openAiBaseUrl?: string;
  workersAi?: WorkersAiBinding;
  cfAiGatewayId?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export class AiProviderError extends Error {
  constructor(
    readonly provider: AiProvider,
    readonly statusCode: number | null,
    readonly retryable: boolean,
    message: string,
  ) {
    super(message);
    this.name = "AiProviderError";
  }
}

export class QuotaHardStopError extends Error {
  constructor(message = "Tenant AI usage quota exceeded with hard stop enabled.") {
    super(message);
    this.name = "QuotaHardStopError";
  }
}

export function isRetryableAiError(error: unknown): boolean {
  if (error instanceof QuotaHardStopError) {
    return false;
  }
  if (error instanceof AiProviderError) {
    return error.retryable;
  }
  if (error instanceof Error) {
    const msg = error.message.toLowerCase();
    return (
      msg.includes("timeout") ||
      msg.includes("network") ||
      msg.includes("econnreset") ||
      msg.includes("fetch failed")
    );
  }
  return false;
}

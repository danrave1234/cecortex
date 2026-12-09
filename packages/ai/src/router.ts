import { z } from "zod";
import {
  DEFAULT_OPENAI_MAIN_MODEL,
  DEFAULT_OPENAI_REASONING_MODEL,
  DEFAULT_WORKERS_AI_EMBEDDING_MODEL,
  DEFAULT_WORKERS_AI_TRIAGE_MODEL,
  EventClassificationSchema,
  EventUrgencySchema,
  resolveAllowedAiModel,
  type NormalizedCloudEvent,
  type QuotaEvaluation,
  type TenantAiRoutingSettings,
} from "@cecortex/domain";
import { OpenAiProvider } from "./providers/openai.js";
import { WorkersAiProvider } from "./providers/workers-ai.js";
import {
  AiProviderError,
  isRetryableAiError,
  QuotaHardStopError,
  type ChatMessage,
  type EmbeddingResult,
  type InquiryAnalysisOutput,
  type ModelRouterOptions,
  type TriageOutput,
} from "./types.js";

/** A stored Workers AI model when it is on the allowlist, otherwise the default triage model. */
function workersTriageModel(stored: string): string {
  return resolveAllowedAiModel("cloudflare_workers_ai", stored, DEFAULT_WORKERS_AI_TRIAGE_MODEL);
}

const TriageJsonSchema = z.object({
  classification: EventClassificationSchema.catch("general_inquiry"),
  urgency: EventUrgencySchema.catch("important"),
  confidence: z.number().min(0).max(1).catch(0.75),
  propertyHint: z.string().nullable().catch(null),
  summary: z.string().min(1).catch("Incoming message"),
});

const InquiryAnalysisJsonSchema = z.object({
  intent: z.string().min(1).catch("inquiry"),
  urgency: EventUrgencySchema.catch("important"),
  summary: z.string().min(1).catch("Customer inquiry received."),
  extractedQuestions: z.array(z.string()).catch([]),
  matchedPropertyRef: z.string().nullable().catch(null),
  suggestedReplyDraft: z
    .string()
    .min(1)
    .catch(
      "Thank you for reaching out! Let me confirm the latest details and get right back to you.",
    ),
});

function extractJsonObject(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  const candidate =
    start >= 0 && end > start ? trimmed.slice(start, end + 1) : trimmed;
  try {
    const parsed = JSON.parse(candidate);
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Fall through to empty object so Zod defaults recover gracefully.
  }
  return {};
}

function heuristicTriage(normalized: NormalizedCloudEvent): TriageOutput {
  const text = (normalized.text ?? "").toLowerCase();
  const isUrgent =
    // Words that mean someone wants an answer soon, in any business.
    /\b(urgent|asap|today|tomorrow|now|tonight|book|booking|appointment|available|price|cost|order|refund|cancel|hm|how much)\b/.test(
      text,
    );
  const isSpam = /\b(crypto|airdrop|earn \$|click link|forex)\b/.test(text);

  if (isSpam) {
    return {
      classification: "spam_or_noise",
      urgency: "digest",
      confidence: 0.85,
      needsMainAiAnalysis: false,
      propertyHint: normalized.referralPostId,
      summary: "Filtered likely spam or promotional message.",
      usage: null,
      providerUsed: "deterministic",
      modelUsed: "heuristic-v1",
    };
  }

  return {
    classification: isUrgent ? "high_intent_inquiry" : "general_inquiry",
    urgency: isUrgent ? "urgent" : "important",
    confidence: 0.7,
    needsMainAiAnalysis: true,
    propertyHint: normalized.referralPostId,
    summary: normalized.text?.slice(0, 160) ?? "Incoming message.",
    usage: null,
    providerUsed: "deterministic",
    modelUsed: "heuristic-v1",
  };
}

export class HybridModelRouter {
  private readonly openAi?: OpenAiProvider;
  private readonly workersAi?: WorkersAiProvider;

  constructor(options: ModelRouterOptions = {}) {
    if (options.openAiApiKey) {
      this.openAi = new OpenAiProvider({
        apiKey: options.openAiApiKey,
        baseUrl: options.openAiBaseUrl,
        timeoutMs: options.timeoutMs,
        fetchImpl: options.fetchImpl,
      });
    }
    if (options.workersAi) {
      this.workersAi = new WorkersAiProvider(
        options.workersAi,
        options.cfAiGatewayId,
      );
    }
  }

  /**
   * Stage 2: Fast, low-cost edge triage via Cloudflare Workers AI (default
   * @cf/meta/llama-3.1-8b-instruct) to deflect routine engagement/spam before
   * spending OpenAI credits.
   */
  async triageNormalizedEvent(
    normalized: NormalizedCloudEvent,
    routing: Pick<
      TenantAiRoutingSettings,
      "tenantId" | "triageProvider" | "triageModel"
    >,
    quotaEvaluation?: QuotaEvaluation | null,
  ): Promise<TriageOutput> {
    if (quotaEvaluation?.hardStopped) {
      throw new QuotaHardStopError();
    }
    const messages: ChatMessage[] = [
      {
        role: "system",
        content:
          "You are Cece's fast classifier for messages a business receives. Return ONLY a JSON object with keys: classification ('high_intent_inquiry'|'general_inquiry'|'appointment_change'|'time_sensitive_issue'|'routine_engagement'|'spam_or_noise'), urgency ('urgent'|'important'|'digest'), confidence (0..1), propertyHint (the product, service or listing the message is about, or null), summary (concise 1 sentence).",
      },
      {
        role: "user",
        content: JSON.stringify({
          eventType: normalized.eventType,
          text: normalized.text,
          referralPostId: normalized.referralPostId,
          referralAdId: normalized.referralAdId,
        }),
      },
    ];

    if (routing.triageProvider === "cloudflare_workers_ai" && this.workersAi) {
      const model = workersTriageModel(routing.triageModel);
      const res = await this.workersAi.generateJsonText({
        model,
        messages,
        maxTokens: 220,
        temperature: 0,
        tenantId: routing.tenantId,
      });
      const parsed = TriageJsonSchema.parse(extractJsonObject(res.text));
      const needsMainAiAnalysis =
        parsed.classification !== "routine_engagement" &&
        parsed.classification !== "spam_or_noise";
      return {
        ...parsed,
        propertyHint: parsed.propertyHint ?? normalized.referralPostId,
        needsMainAiAnalysis,
        usage: res.usage,
        providerUsed: "cloudflare_workers_ai",
        modelUsed: model,
      };
    }

    if (this.openAi) {
      const model =
        routing.triageProvider === "openai"
          ? resolveAllowedAiModel("openai", routing.triageModel, DEFAULT_OPENAI_MAIN_MODEL)
          : DEFAULT_OPENAI_MAIN_MODEL;
      const res = await this.openAi.generateJsonText({
        model,
        messages,
        maxTokens: 220,
        temperature: 0,
        tenantId: routing.tenantId,
        task: "edge_triage",
      });
      const parsed = TriageJsonSchema.parse(extractJsonObject(res.text));
      const needsMainAiAnalysis =
        parsed.classification !== "routine_engagement" &&
        parsed.classification !== "spam_or_noise";
      return {
        ...parsed,
        propertyHint: parsed.propertyHint ?? normalized.referralPostId,
        needsMainAiAnalysis,
        usage: res.usage,
        providerUsed: "openai",
        modelUsed: model,
      };
    }

    return heuristicTriage(normalized);
  }

  /**
   * Stage 3: Primary reasoning & grounded reply drafting via OpenAI
   * (gpt-4.1-mini by default, escalating to gpt-4.1 if configured for urgent
   * leads), with automatic failover to Cloudflare Workers AI if OpenAI is
   * unavailable and fallback is enabled.
   */
  async analyzeInquiry(input: {
    normalized: NormalizedCloudEvent;
    triage: TriageOutput;
    assistantName: string;
    communicationStyle: string;
    routing: Pick<
      TenantAiRoutingSettings,
      | "tenantId"
      | "mainProvider"
      | "mainModel"
      | "reasoningModel"
      | "triageModel"
      | "enableWorkersAiFallback"
      | "escalateToReasoningOnUrgent"
    >;
    quotaEvaluation?: QuotaEvaluation | null;
  }): Promise<InquiryAnalysisOutput> {
    if (input.quotaEvaluation?.hardStopped) {
      throw new QuotaHardStopError();
    }

    const messages: ChatMessage[] = [
      {
        role: "system",
        content: `You are ${input.assistantName}, an AI assistant for a business (${input.communicationStyle}). Analyze the incoming customer inquiry conservatively: never invent prices, availability or details the business has not given. Return ONLY JSON with keys: intent (string), urgency ('urgent'|'important'|'digest'), summary (concise 1-2 sentences), extractedQuestions (string[]), matchedPropertyRef (the product or service it refers to, or null), suggestedReplyDraft (polite draft for the business to approve).`,
      },
      {
        role: "user",
        content: JSON.stringify({
          text: input.normalized.text,
          referralPostId: input.normalized.referralPostId,
          referralAdId: input.normalized.referralAdId,
          triageClassification: input.triage.classification,
          triagePropertyHint: input.triage.propertyHint,
        }),
      },
    ];

    const selectedOpenAiModel =
      input.routing.escalateToReasoningOnUrgent &&
      input.triage.urgency === "urgent"
        ? resolveAllowedAiModel("openai", input.routing.reasoningModel, DEFAULT_OPENAI_REASONING_MODEL)
        : resolveAllowedAiModel("openai", input.routing.mainModel, DEFAULT_OPENAI_MAIN_MODEL);

    // Primary path: OpenAI
    if (input.routing.mainProvider === "openai" && this.openAi) {
      try {
        const res = await this.openAi.generateJsonText({
          model: selectedOpenAiModel,
          messages,
          maxTokens: 500,
          temperature: 0.2,
          tenantId: input.routing.tenantId,
          task: "main_inquiry_analysis",
        });
        const parsed = InquiryAnalysisJsonSchema.parse(
          extractJsonObject(res.text),
        );
        return {
          ...parsed,
          matchedPropertyRef:
            parsed.matchedPropertyRef ??
            input.triage.propertyHint ??
            input.normalized.referralPostId,
          providerUsed: "openai",
          modelUsed: selectedOpenAiModel,
          usedFallback: false,
          usage: res.usage,
        };
      } catch (error) {
        if (
          input.routing.enableWorkersAiFallback &&
          this.workersAi &&
          isRetryableAiError(error)
        ) {
          const fallbackModel = workersTriageModel(input.routing.triageModel);
          const res = await this.workersAi.generateJsonText({
            model: fallbackModel,
            messages,
            maxTokens: 450,
            temperature: 0.1,
            tenantId: input.routing.tenantId,
          });
          const parsed = InquiryAnalysisJsonSchema.parse(
            extractJsonObject(res.text),
          );
          return {
            ...parsed,
            matchedPropertyRef:
              parsed.matchedPropertyRef ??
              input.triage.propertyHint ??
              input.normalized.referralPostId,
            providerUsed: "cloudflare_workers_ai",
            modelUsed: fallbackModel,
            usedFallback: true,
            usage: res.usage,
          };
        }
        throw error;
      }
    }

    // Direct Workers AI path (when configured as mainProvider or OpenAI key absent with fallback enabled)
    if (this.workersAi) {
      const model =
        input.routing.mainProvider === "cloudflare_workers_ai"
          ? workersTriageModel(input.routing.mainModel)
          : workersTriageModel(input.routing.triageModel);
      const res = await this.workersAi.generateJsonText({
        model,
        messages,
        maxTokens: 450,
        temperature: 0.1,
        tenantId: input.routing.tenantId,
      });
      const parsed = InquiryAnalysisJsonSchema.parse(
        extractJsonObject(res.text),
      );
      return {
        ...parsed,
        matchedPropertyRef:
          parsed.matchedPropertyRef ??
          input.triage.propertyHint ??
          input.normalized.referralPostId,
        providerUsed: "cloudflare_workers_ai",
        modelUsed: model,
        usedFallback: input.routing.mainProvider === "openai",
        usage: res.usage,
      };
    }

    throw new AiProviderError(
      "openai",
      null,
      false,
      "No AI provider configured (provide OPENAI_API_KEY and/or Cloudflare env.AI binding).",
    );
  }

  async embedTexts(
    texts: string[],
    routing: Pick<
      TenantAiRoutingSettings,
      "tenantId" | "embeddingProvider" | "embeddingModel"
    >,
  ): Promise<EmbeddingResult> {
    if (this.workersAi && routing.embeddingProvider === "cloudflare_workers_ai") {
      const model = resolveAllowedAiModel(
        "cloudflare_workers_ai",
        routing.embeddingModel,
        DEFAULT_WORKERS_AI_EMBEDDING_MODEL,
      );
      const res = await this.workersAi.embed({
        model,
        texts,
        tenantId: routing.tenantId,
      });
      return {
        vectors: res.vectors,
        providerUsed: "cloudflare_workers_ai",
        modelUsed: model,
        usage: res.usage,
      };
    }

    throw new AiProviderError(
      routing.embeddingProvider,
      null,
      false,
      "Embedding provider is not bound in this runtime.",
    );
  }
}

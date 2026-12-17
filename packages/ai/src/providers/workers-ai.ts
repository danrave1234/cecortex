import { estimateModelCostUsdMicros, estimateTokensFromText } from "../pricing.js";
import {
  AiProviderError,
  type AiUsageRecord,
  type ChatMessage,
  type WorkersAiBinding,
} from "../types.js";

export interface WorkersAiChatResult {
  text: string;
  usage: AiUsageRecord;
}

export class WorkersAiProvider {
  constructor(
    private readonly binding: WorkersAiBinding,
    private readonly cfAiGatewayId?: string,
  ) {}

  async generateJsonText(input: {
    model: string;
    messages: ChatMessage[];
    maxTokens?: number;
    temperature?: number;
    tenantId?: string;
  }): Promise<WorkersAiChatResult> {
    const startedAt = Date.now();
    const gatewayOptions = this.cfAiGatewayId
      ? {
          gateway: {
            id: this.cfAiGatewayId,
            metadata: input.tenantId ? { tenantId: input.tenantId } : undefined,
          },
        }
      : undefined;

    try {
      const raw = await this.binding.run(
        input.model,
        {
          messages: input.messages,
          max_tokens: input.maxTokens ?? 400,
          temperature: input.temperature ?? 0,
        },
        gatewayOptions,
      );

      const latencyMs = Math.max(0, Date.now() - startedAt);
      const record =
        typeof raw === "object" && raw !== null
          ? (raw as Record<string, unknown>)
          : {};
      const text =
        typeof record.response === "string"
          ? record.response
          : typeof raw === "string"
            ? raw
            : JSON.stringify(raw);

      const promptText = input.messages.map((m) => m.content).join("\n");
      const rawUsage =
        typeof record.usage === "object" && record.usage !== null
          ? (record.usage as Record<string, unknown>)
          : null;

      const inputTokens =
        typeof rawUsage?.prompt_tokens === "number"
          ? rawUsage.prompt_tokens
          : estimateTokensFromText(promptText);
      const outputTokens =
        typeof rawUsage?.completion_tokens === "number"
          ? rawUsage.completion_tokens
          : estimateTokensFromText(text);

      return {
        text,
        usage: {
          provider: "cloudflare_workers_ai",
          model: input.model,
          inputTokens,
          outputTokens,
          totalTokens: inputTokens + outputTokens,
          estimatedCostUsdMicros: estimateModelCostUsdMicros(
            "cloudflare_workers_ai",
            input.model,
            inputTokens,
            outputTokens,
          ),
          latencyMs,
        },
      };
    } catch (error) {
      const msg =
        error instanceof Error ? error.message : "Workers AI invocation failed";
      const retryable = !msg.includes("7502") && !msg.includes("7504");
      throw new AiProviderError("cloudflare_workers_ai", null, retryable, msg);
    }
  }

  async embed(input: {
    model: string;
    texts: string[];
    tenantId?: string;
  }): Promise<{ vectors: number[][]; usage: AiUsageRecord }> {
    const startedAt = Date.now();
    try {
      const raw = await this.binding.run(input.model, { text: input.texts });
      const latencyMs = Math.max(0, Date.now() - startedAt);
      const record =
        typeof raw === "object" && raw !== null
          ? (raw as Record<string, unknown>)
          : {};
      const vectors = Array.isArray(record.data)
        ? (record.data as number[][])
        : [];
      const inputTokens = estimateTokensFromText(input.texts.join("\n"));

      return {
        vectors,
        usage: {
          provider: "cloudflare_workers_ai",
          model: input.model,
          inputTokens,
          outputTokens: 0,
          totalTokens: inputTokens,
          estimatedCostUsdMicros: estimateModelCostUsdMicros(
            "cloudflare_workers_ai",
            input.model,
            inputTokens,
            0,
          ),
          latencyMs,
        },
      };
    } catch (error) {
      throw new AiProviderError(
        "cloudflare_workers_ai",
        null,
        true,
        error instanceof Error ? error.message : "Workers AI embedding failed",
      );
    }
  }
}

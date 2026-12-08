import { estimateModelCostUsdMicros, estimateTokensFromText } from "../pricing.js";
import {
  AiProviderError,
  type AiUsageRecord,
  type ChatMessage,
} from "../types.js";

export interface OpenAiChatResult {
  text: string;
  usage: AiUsageRecord;
}

export class OpenAiProvider {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: {
    apiKey: string;
    baseUrl?: string;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
  }) {
    this.apiKey = options.apiKey;
    this.baseUrl = (options.baseUrl ?? "https://api.openai.com/v1").replace(
      /\/+$/,
      "",
    );
    this.timeoutMs = options.timeoutMs ?? 20_000;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private readonly apiKey: string;

  async generateJsonText(input: {
    model: string;
    messages: ChatMessage[];
    maxTokens?: number;
    temperature?: number;
    tenantId?: string;
    task?: string;
  }): Promise<OpenAiChatResult> {
    const startedAt = Date.now();
    const headers: Record<string, string> = {
      "content-type": "application/json",
      authorization: `Bearer ${this.apiKey}`,
    };

    if (this.baseUrl.includes("gateway.ai.cloudflare.com") && input.tenantId) {
      headers["cf-aig-metadata"] = JSON.stringify({
        tenantId: input.tenantId,
        task: input.task ?? "inquiry_analysis",
      });
    }

    const isReasoningModel = /^(gpt-[56]|o[1-9])/i.test(input.model);
    const requestPayload: Record<string, unknown> = {
      model: input.model,
      messages: input.messages,
      response_format: { type: "json_object" },
    };
    if (isReasoningModel) {
      requestPayload.reasoning_effort = "low";
      requestPayload.max_completion_tokens = input.maxTokens ?? 650;
    } else {
      requestPayload.temperature = input.temperature ?? 0.2;
      requestPayload.max_tokens = input.maxTokens ?? 550;
    }

    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers,
        signal: AbortSignal.timeout(this.timeoutMs),
        body: JSON.stringify(requestPayload),
      });
    } catch (error) {
      throw new AiProviderError(
        "openai",
        null,
        true,
        error instanceof Error ? error.message : "OpenAI network request failed",
      );
    }

    if (!response.ok) {
      const errorText = await response.text().catch(() => "");
      const retryable = response.status === 429 || response.status >= 500;
      throw new AiProviderError(
        "openai",
        response.status,
        retryable,
        `OpenAI HTTP ${response.status}: ${errorText.slice(0, 240)}`,
      );
    }

    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };

    const text = data.choices?.[0]?.message?.content ?? "{}";
    const latencyMs = Math.max(0, Date.now() - startedAt);
    const promptText = input.messages.map((m) => m.content).join("\n");
    const inputTokens =
      typeof data.usage?.prompt_tokens === "number"
        ? data.usage.prompt_tokens
        : estimateTokensFromText(promptText);
    const outputTokens =
      typeof data.usage?.completion_tokens === "number"
        ? data.usage.completion_tokens
        : estimateTokensFromText(text);

    return {
      text,
      usage: {
        provider: "openai",
        model: input.model,
        inputTokens,
        outputTokens,
        totalTokens: inputTokens + outputTokens,
        estimatedCostUsdMicros: estimateModelCostUsdMicros(
          "openai",
          input.model,
          inputTokens,
          outputTokens,
        ),
        latencyMs,
      },
    };
  }
}

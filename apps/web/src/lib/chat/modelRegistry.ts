/** Workspace choices are intentionally separate from the evaluation catalog.
 * Importing a price or receiving a model name from the browser cannot enable a route.
 */
export const CHAT_MODELS = [
  "gpt-5.4-mini",
  "gpt-5.6-luna",
  "gpt-5.6-terra",
  "gpt-5.4",
  "gpt-5.5",
  "gpt-5.5-pro",
  "gpt-4.1-mini",
  "gpt-4.1",
] as const;
export type ChatModel = (typeof CHAT_MODELS)[number];

// Only the server default can retain the two legacy models with known prices.
export function allowedChatModel(model: string, workspaceOverride: boolean) {
  return (
    CHAT_MODELS.some((id) => id === model) || (!workspaceOverride && (model === "gpt-4o-mini" || model === "gpt-4o"))
  );
}

const priceSource = "https://developers.openai.com/api/docs/pricing/";
export const workspaceChat = {
  models: CHAT_MODELS,
  endpoint: "https://api.openai.com/v1/chat/completions",
  adapter: "chat-completions",
  modalities: ["text"],
  structured: true,
  tools: true,
  access: "workspace-approved",
  fallback: "local",
  maxToolRounds: 3,
  maxToolCalls: 8,
  priceSource,
  priceDate: "2026-12-10",
} as const;

// USD per million tokens. Candidate prices are for offline comparisons only.
// The settlement ledger continues to use the configured model's existing price table.
type Rates = { input: number; cached: number; output: number };
const rates = (input: number, cached: number, output: number): Rates => ({ input, cached, output });
const responses = {
  modalities: ["text", "image"],
  endpoint: "/v1/responses",
  adapter: "responses",
  structured: true,
  tools: true,
  maxContext: 1050000,
  maxOutput: 128000,
  priceSource,
  priceDate: "2026-12-17",
  access: "evaluation-only",
  fallback: "none",
} as const;
export const candidates = {
  "gpt-6-luna": { ...responses, text: rates(0.1, 0.01, 0.5) },
  "gpt-6.1-terra": { ...responses, text: rates(1, 0.05, 5) },
  "gpt-6.2-sol": { ...responses, text: rates(2, 0.1, 10) },
  "gpt-6.3-astra": { ...responses, access: "disabled", text: rates(8, 0.4, 40) },
  "gpt-realtime-2.1-mini": {
    modalities: ["text", "audio", "image"],
    endpoint: "/v1/realtime",
    adapter: "realtime",
    structured: false,
    tools: true,
    maxContext: 128000,
    maxOutput: 32000,
    priceSource,
    priceDate: "2026-12-17",
    access: "evaluation-only",
    fallback: "none",
    text: rates(0.6, 0.06, 2.4),
    audio: rates(10, 0.3, 20),
    image: rates(0.8, 0.08, 0),
  },
} as const;
export type Candidate = keyof typeof candidates;
export type Counts = { inputTokens: number; cachedInputTokens: number; outputTokens: number };
export interface UsageSample {
  text: Counts;
  audio?: Counts;
  image?: Counts;
  toolFeesMicros: number;
}

function hundredthsOfMicro(counts: Counts, price: Rates) {
  const { inputTokens: i, cachedInputTokens: c, outputTokens: o } = counts;
  if (![i, c, o].every((n) => Number.isSafeInteger(n) && n >= 0) || c > i) return NaN;
  // Compare in hundredths of one microdollar so binary fractions cannot add an extra micro.
  return (
    (i - c) * Math.round(price.input * 100) + c * Math.round(price.cached * 100) + o * Math.round(price.output * 100)
  );
}

/** Missing prices and invalid counters are unknown. They never produce a free quote. */
export function comparisonMicros(model: Candidate, sample: UsageSample): number | null {
  if (!Object.hasOwn(candidates, model)) return null;
  const card = candidates[model];
  // Aggregate receipts cannot price a long-context premium or identify cache writes.
  if (card.adapter === "responses" && sample.text.inputTokens > 272000) return null;
  if (!Number.isSafeInteger(sample.toolFeesMicros) || sample.toolFeesMicros < 0) return null;
  let total = sample.toolFeesMicros * 100 + hundredthsOfMicro(sample.text, card.text);
  if (sample.audio) {
    if (!("audio" in card)) return null;
    total += hundredthsOfMicro(sample.audio, card.audio);
  }
  if (sample.image) {
    if (!("image" in card) || sample.image.outputTokens !== 0) return null;
    total += hundredthsOfMicro(sample.image, card.image);
  }
  return Number.isSafeInteger(total) ? Math.ceil(total / 100) : null;
}

/** Evaluate the work, never a model name, account role or budget supplied in a message.
 * This decision cannot dispatch a request. There is no escalation chain.
 */
export function shadowRoute(message: string, toolsAvailable: boolean) {
  if (
    /\b(?:reconcile|discrepanc(?:y|ies)|contradictions?|across (?:multiple|all)|pagkakaiba|pagtugmain)\b/i.test(message)
  )
    return { candidate: "gpt-6.2-sol", reason: "reconciliation" } as const;
  if (/\b(?:compar(?:e|ison)|analy[zs]e|trade[ -]?offs?|strategy|ihambing|suriin)\b/i.test(message))
    return { candidate: "gpt-6.1-terra", reason: "analysis" } as const;
  return { candidate: "gpt-6-luna", reason: toolsAvailable ? "structured_with_tools" : "structured_text" } as const;
}

/** Even an explicit request can only qualify for review. No code path executes Astra. */
export function astraReview(input: {
  gap: string;
  cheaperMethodsFailed: boolean;
  explicitApproval: boolean;
  capMicros: number;
  upperBoundMicros: number;
}) {
  return !!input.gap.trim() &&
    input.cheaperMethodsFailed &&
    input.explicitApproval &&
    Number.isSafeInteger(input.capMicros) &&
    Number.isSafeInteger(input.upperBoundMicros) &&
    input.upperBoundMicros > 0 &&
    input.upperBoundMicros <= input.capMicros
    ? "review-only"
    : "denied";
}

import type { runAgent } from "./agentRuntime";
import { candidates, comparisonMicros, shadowRoute, workspaceChat } from "./modelRegistry";

type Result = Awaited<ReturnType<typeof runAgent>>;
export type RouteMetrics = ReturnType<typeof routeMetrics>;

/** Whitelist the fields that can leave the runtime. The provider counts history inside
 * input tokens, so we only record the number of turns and never charge history twice.
 * This adapter only sends text. Voice is accounted for in its own ledger entries.
 */
export function routeMetrics(
  selection: ReturnType<typeof shadowRoute>,
  result: Result,
  historyTurns: number,
  uniqueReads: number,
  elapsedMs: number,
  fromWorkspace: boolean,
  toolFeesMicros: number | null,
) {
  const { usage, kind } = result;
  const complete = usage.rounds > 0 && usage.rounds === usage.reportedRounds;
  const shadowCostUsdMicros =
    complete && toolFeesMicros !== null ? comparisonMicros(selection.candidate, { text: usage, toolFeesMicros }) : null;
  return {
    mode: "shadow" as const,
    route: fromWorkspace ? "workspace" : "server_default",
    adapter: workspaceChat.adapter,
    candidate: selection.candidate,
    reason: selection.reason,
    shadowPriceDate: candidates[selection.candidate].priceDate,
    shadowCostUsdMicros,
    elapsedMs: Math.max(0, Math.round(elapsedMs)),
    outcome: kind,
    rounds: usage.rounds,
    reportedRounds: usage.reportedRounds,
    usageComplete: complete,
    cachedInputTokens: usage.cachedInputTokens,
    historyTurns,
    audioTokens: 0,
    imageTokens: 0,
    toolCalls: usage.toolCalls,
    uniqueReads,
    toolFeesMicros,
  };
}

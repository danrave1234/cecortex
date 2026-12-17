import {
  buildCeceRulesCore,
  buildCeceTurnBlock,
  buildCeceWorkspaceBlock,
  type CeceMemoryFactLike,
  type CeceTurnExtras,
  type CeceWorkspaceProfile,
} from "@cecortex/domain";
import type { CeceAppContextPayload } from "./ceceActions";
import { LOOK_IDS } from "./ceceLooks";

/** Built once per server process: the rules never change between requests. */
const RULES_CORE = buildCeceRulesCore(LOOK_IDS);

export interface CecePromptParts {
  /** Rules core and workspace profile. Identical across a workspace's turns, so the provider can cache it. */
  stablePrefix: string;
  /** Selected memory, recent notes, linked pages, open inquiries and app state for this turn only. */
  turnContext: string;
}

/**
 * Assembles Cece's prompt for the web chat route. Her rules live in
 * `packages/domain/src/cece-context.ts`; this only supplies the app's data, in the order
 * described in docs/CONTEXT_MEMORY.md section 2.
 */
export function buildCecePrompt(
  context: CeceAppContextPayload,
  selectedFacts: readonly CeceMemoryFactLike[],
  profile: Pick<
    CeceWorkspaceProfile,
    "userFullName" | "userRole" | "businessProfile" | "assistantPurpose" | "standingInstructions" | "ownerDesks"
  > = {},
  extras: CeceTurnExtras = {},
): CecePromptParts {
  return {
    stablePrefix: `${RULES_CORE}\n${buildCeceWorkspaceBlock({ ...context, ...profile })}`,
    turnContext: buildCeceTurnBlock(
      {
        surface: context.surface,
        viewMode: context.viewMode,
        orbState: context.orbState,
        activeLeadId: context.activeLeadId,
        // The web chat has no live inquiry feed yet. Its empty placeholder is not a checked inbox.
        inquiries: context.leads.length ? context.leads : null,
      },
      selectedFacts,
      extras,
    ),
  };
}

import { CECE_RULES_VERSION, matchQuickReply, redactSensitive } from "@cecortex/domain";
import { NextResponse } from "next/server";
import {
  chatCostUsdMicros,
  loadAssistantAllowance,
  recordUsageAfterResponse,
  trialEndedResponse,
} from "../../../../lib/assistantUsage";
import { readAutoActions } from "../../../../lib/autoActions";
import { boardAnswer, boardQuestion } from "../../../../lib/boards";
import { boardItems } from "../../../../lib/boardStore";
import {
  authorizeCeceRequest,
  buildChatContext,
  guardActions,
  resolveWorkspace,
  ROUTE_LIMITS,
  unknownWorkspaceResponse,
} from "../../../../lib/ceceAccess";
import type { CeceChatTurnResponse, CeceClientAction } from "../../../../lib/ceceActions";
import { memoriesForTurn } from "../../../../lib/ceceClientMemory";
import { getCeceServerConfig, type TtsProviderPreference } from "../../../../lib/ceceServerConfig";
import {
  isPaidFreshClip,
  paidVoiceCostMicros,
  synthesizeCeceSpeech,
  type SynthesizedClip,
} from "../../../../lib/ceceTtsServer";
import { answerWithoutModel, isPlainRequest, localTurn, matchLocalIntent } from "../../../../lib/chat/localAnswers";
import { agentContext } from "../../../../lib/chat/agentContext";
import { arithmeticAnswer } from "../../../../lib/chat/arithmetic";
import { allowedChatModel, shadowRoute } from "../../../../lib/chat/modelRegistry";
import { routeMetrics, type RouteMetrics } from "../../../../lib/chat/routeMetrics";
import { runAgent, type ModelUsage } from "../../../../lib/chat/agentRuntime";
import { checkReply, readChatInput } from "../../../../lib/chat/guardrails";
import { openAiRound } from "../../../../lib/chat/modelCall";
import { createToolGateway } from "../../../../lib/chat/toolGateway";
import { mcpReference } from "../../../../lib/connections/mcpReference";
import { normalizeSchemaActions, parseModelReply } from "../../../../lib/chat/replySchema";
import { applyMemoryActions, applyNoteActions, applyScheduleRequests } from "../../../../lib/chat/turnEffects";
import { decideAutoActions, permitModelActions, settleSpokenReply, speakable } from "../../../../lib/chat/turnOutcome";
import { facebookSetupMissing, facebookStatus } from "../../../../lib/connections/facebook";
import { googleSetupMissing, googleStatus, privateOpenAiKey } from "../../../../lib/connections/google";
import { prepareGoogleActions } from "../../../../lib/connections/googleApprovals";
import { isTimeZone } from "../../../../lib/connections/routes";
import { ownsDesks } from "../../../../lib/ownerDesks";
import { isClientFollowUp, memoryLookup } from "../../../../lib/memoryRequests";
import { readWorkspaceSettings, voiceChoice } from "../../../../lib/workspaceSettings";

/**
 * One turn of talking with Cece: who may ask, who answers, and what comes of the answer.
 *
 * The steps live in `apps/web/src/lib/chat/`; this file only puts them in order:
 *
 *   1. Who is asking, and for which workspace          `ceceAccess`
 *   2. An answer that needs no model, if one fits      `localAnswers` (and the domain's quick replies)
 *   3. Context, model rounds and tool reads            `agentContext`, `agentRuntime`
 *   4. Which of its actions may go on                  `turnOutcome.permitModelActions`
 *   5. What those actions change on the server         `turnEffects`
 *   6. What she finally says                           `turnOutcome.settleSpokenReply`
 */

export const runtime = "nodejs";

/** Which engine and voice speak a reply; unset fields fall back to the server's own. */
type SpeechChoice = { provider?: TtsProviderPreference; voice?: string };

/** Only synthesize the final, checked reply, including any corrections from the server. */
async function attachAudio(
  turn: CeceChatTurnResponse,
  includeAudio: boolean,
  allowPaidVoice: boolean,
  onPaidClip: ((clip: SynthesizedClip, text: string) => void) | null,
  speech: SpeechChoice,
): Promise<CeceChatTurnResponse> {
  if (!includeAudio || !turn.spokenReply) return turn;
  const clip = await synthesizeCeceSpeech(turn.spokenReply, { allowPaid: allowPaidVoice, ...speech }).catch(() => null);
  if (!clip) return turn;
  if (isPaidFreshClip(clip)) onPaidClip?.(clip, turn.spokenReply);
  return {
    ...turn,
    audioBase64: Buffer.from(clip.buffer).toString("base64"),
    audioMime: clip.contentType,
    voiceProvider: clip.provider,
  };
}

/**
 * One line per model turn with the provider's own token counts, the cached share and how much
 * memory was sent, so the effect of the rules cache and fact selection can be read from logs.
 */
function logTurnUsage(
  tenantId: string,
  model: string,
  usage: ModelUsage,
  factsSent: number,
  factsStored: number,
  routing: RouteMetrics,
): void {
  console.info(
    "[cece-chat] usage",
    JSON.stringify({
      tenantId,
      model,
      rulesVersion: CECE_RULES_VERSION,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      factsSent,
      factsStored,
      routing,
    }),
  );
}

export async function POST(request: Request) {
  const { signal } = request;
  const cancelled = () => new NextResponse(null, { status: 499, headers: { "Cache-Control": "private, no-store" } });
  if (signal.aborted) return cancelled();
  const access = await authorizeCeceRequest(request, "chat");
  if (!access.ok) return access.response;

  if (signal.aborted) return cancelled();
  const input = await readChatInput(request, ROUTE_LIMITS.chat.maxBodyBytes);
  if (signal.aborted) return cancelled();
  if (input.status !== 200)
    return NextResponse.json(
      { error: input.error },
      { status: input.status, headers: { "Cache-Control": "private, no-store" } },
    );
  const { message, history, includeAudio, context: rawContext } = input;
  // The workspace must be one this server holds. Its memory is the only memory this turn can read or write.
  const workspace = await resolveWorkspace(rawContext.tenantId, access);
  if (signal.aborted) return cancelled();
  if (!workspace) return unknownWorkspaceResponse();
  const tenantId = workspace.tenantId;
  const userId = access.user.userId;
  // Who she is talking to comes from the account, not from what the page sends.
  const accountFirstName = access.user.fullName.trim().split(/\s+/)[0] ?? "";
  const context = {
    ...buildChatContext(rawContext, workspace),
    ...(accountFirstName ? { firstName: accountFirstName } : {}),
  };

  // The owner's desks, the business numbers and scheduling all sit behind this one check.
  const ownerDesk = ownsDesks(workspace);

  // A question about the boards is answered from the records themselves, before anything else
  // is read. Board text is data, never an instruction to a tool.
  if (boardQuestion.test(message)) {
    const answer = ownerDesk
      ? await boardItems(tenantId, userId)
          .then((rows) => boardAnswer(message, rows))
          .catch(() => "I couldn't read the boards. Try /boards.")
      : "Only the workspace owner with memory management access can review boards.";
    if (signal.aborted) return cancelled();
    const turn = await attachAudio(localTurn(redactSensitive(answer).redacted), includeAudio, false, null, {});
    if (signal.aborted) return cancelled();
    return NextResponse.json(turn, {
      headers: { "Cache-Control": "private, no-store" },
    });
  }

  const cfg = getCeceServerConfig();
  // The person's own time zone, so "tomorrow at three" means their tomorrow.
  const timeZone = isTimeZone(input.timeZone) ? input.timeZone : "Asia/Manila";
  const canReadMemory = workspace.memoryAccess === "read" || workspace.memoryAccess === "manage";
  const quickReply = matchQuickReply(message, { history, firstName: context.firstName });

  const calculation = arithmeticAnswer(message);
  const [memories, allowance, settings] = await Promise.all([
    canReadMemory && !quickReply && calculation === null
      ? memoriesForTurn(tenantId, message, history).catch(() => null)
      : [],
    loadAssistantAllowance(workspace, access),
    readWorkspaceSettings(tenantId),
  ]);
  if (signal.aborted) return cancelled();
  if (allowance.locked) return trialEndedResponse();
  const pageActions: CeceClientAction[] = [];
  // The workspace's own voice wins; without one, the plan's voice (the trial's ElevenLabs), unless
  // the server was told to use one engine for everything.
  const speech: SpeechChoice = voiceChoice(settings) ?? {
    provider: cfg.ttsProviderChosen ? undefined : (allowance.preferredVoice ?? undefined),
    voice: undefined,
  };
  // An admin may give a workspace its own model; otherwise the server's default.
  const chatModel = settings.chatModel ?? cfg.openAiModel;

  /** Charges a paid spoken reply to the workspace. */
  const chargeVoice = (clip: SynthesizedClip, text: string) => {
    recordUsageAfterResponse(workspace, userId, {
      category: "tts_characters",
      provider: clip.provider,
      quantity: text.length,
      estimatedCostUsdMicros: paidVoiceCostMicros(clip.provider, text.length),
      source: "web_voice",
    });
  };

  const respond = async (turn: CeceChatTurnResponse, paidAudio = false) => {
    if (signal.aborted) return cancelled();
    const result = await attachAudio(turn, includeAudio, paidAudio && allowance.paidVoice, chargeVoice, speech);
    return signal.aborted
      ? cancelled()
      : NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  };

  const replyLocally = async (turn: CeceChatTurnResponse) => {
    if (signal.aborted) return cancelled();
    const shown = [...pageActions, ...(await applyNoteActions(tenantId, userId, guardActions(turn.actions), signal))];
    if (signal.aborted) return cancelled();
    const memory = await applyMemoryActions(tenantId, shown, "user_said", workspace.memoryAccess, signal);
    const spokenReply = settleSpokenReply({
      own: redactSensitive(turn.spokenReply).redacted,
      local: true,
      prepared: [],
      askedToWrite: false,
      saveRefused: false,
      memoryProblem: memory.problem,
      results: memory.actions,
    });
    return respond({ ...turn, actions: memory.actions, memoryChanged: memory.memoryChanged, spokenReply });
  };

  // Who answers, in order. The first that applies replies, and only the model costs anything.
  // A short turn (thanks, stop, mute) still works out of credits.
  if (quickReply) {
    return replyLocally(localTurn(quickReply.spokenReply, quickReply.actions, quickReply.endConversation));
  }
  if (calculation !== null) return respond(localTurn(calculation));
  // Questions about saved clients and explicit opt-outs must never enter the save path.
  if (!memories) {
    return replyLocally(localTurn("I couldn’t check client memory. Please try again."));
  }
  const lookup = memoryLookup(message, memories, canReadMemory, history);
  if (lookup) return replyLocally(localTurn(speakable(lookup.spokenReply), lookup.actions));
  const rule = isPlainRequest(message) ? matchLocalIntent(message, context) : null;
  if (rule) return replyLocally(rule);
  const [google, facebook, autoActions] = await Promise.all([
    googleStatus(userId, tenantId).catch(() => null),
    facebookStatus(userId, tenantId).catch(() => null),
    readAutoActions(userId),
  ]);
  if (signal.aborted) return cancelled();
  const googleOn = google?.connected === true && google.status === "active" && googleSetupMissing().length === 0;
  const facebookOn =
    facebook?.connected === true &&
    facebook.status === "active" &&
    facebook.pages.length > 0 &&
    facebookSetupMissing().length === 0;
  const reference = mcpReference(tenantId, userId, ownerDesk);
  // History can contain private provider data even after an account disconnects.
  const needsPrivateProject =
    history.length > 0 || !google || !facebook || google.connected || facebook.connected || Boolean(reference);
  const openAiKey = needsPrivateProject ? privateOpenAiKey() : cfg.openAiApiKey;
  if (!openAiKey) {
    // A turn that must use the private project never falls back to the general key. When only
    // that key is missing she says so, instead of sending the user to check their microphone.
    const privateKeyMissing = needsPrivateProject && Boolean(cfg.openAiApiKey);
    return replyLocally(answerWithoutModel(message, context, privateKeyMissing ? "noPrivateKey" : "noModel"));
  }
  if (!allowedChatModel(chatModel, settings.chatModel != null)) {
    return replyLocally(localTurn("The selected model is unavailable. Ask an admin to check the workspace model."));
  }
  const budget = allowance.modelBudgetMicros;
  if (!allowance.modelReplies || (budget !== null && !(budget > 0))) {
    return replyLocally(answerWithoutModel(message, context, "noAllowance"));
  }

  const followUp = isClientFollowUp(message, history);
  const agent = await agentContext({
    tenantId,
    context,
    userId,
    userFullName: access.user.fullName,
    settings,
    timeZone,
    ownerDesk,
    canReadMemory,
    memories,
    message,
    history,
    google: googleOn ? google : null,
    facebook: facebookOn ? facebook : null,
  });
  if (signal.aborted) return cancelled();
  if (agent.notesUnavailable && /\b(?:notes|noted|(?:my|our|saved|workspace) note|tala|sinulat)\b/i.test(message)) {
    return replyLocally(localTurn("I couldn’t check workspace notes. Please check access or try again."));
  }
  pageActions.push(...agent.pageActions);
  const gateway = createToolGateway({
    tenantId,
    userId,
    timeZone,
    businessProfile: settings.businessProfile,
    google: googleOn ? google.capabilities : null,
    facebook: facebookOn,
    messenger: facebookOn && facebook.messengerAvailable,
    ownerDesk,
    reference: reference
      ? async (signal) => {
          const current = await resolveWorkspace(rawContext.tenantId, access);
          if (!current || current.tenantId !== tenantId || !ownsDesks(current))
            throw new Error("Reference access revoked");
          return reference(signal);
        }
      : null,
    linkedPages: pageActions.length > 0,
  });
  const selection = shadowRoute(message, gateway.tools.length > 0);
  // The existing prepaid plan permits a final round to use the last credit.
  // Don't start another paid round or read when that round exhausted the balance.
  const cost = (usage: Readonly<ModelUsage>) =>
    chatCostUsdMicros(chatModel, usage.inputTokens, usage.outputTokens, usage.cachedInputTokens);
  const canContinue = (usage: Readonly<ModelUsage>) =>
    budget === null || (usage.rounds === usage.reportedRounds && cost(usage) < budget);
  const started = performance.now();
  const result = await runAgent({
    canContinue,
    messages: agent.messages,
    gateway,
    model: openAiRound(openAiKey, chatModel),
    signal: request.signal,
  });
  const { readOutside } = gateway;

  // Whatever the provider counted is recorded, whether or not a reply came of it.
  const { usage } = result;
  const routing = routeMetrics(
    selection,
    result,
    history.length,
    gateway.uniqueReads,
    performance.now() - started,
    settings.chatModel != null,
    gateway.toolFeesMicros,
  );
  logTurnUsage(tenantId, chatModel, usage, agent.factsSent, memories.length, routing);
  if (usage.inputTokens + usage.outputTokens > 0) {
    recordUsageAfterResponse(workspace, userId, {
      category: "ai_tokens",
      provider: "openai",
      model: chatModel,
      quantity: usage.inputTokens + usage.outputTokens,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      estimatedCostUsdMicros: cost(usage),
      routing,
      source: "web_chat",
    });
  }

  if (result.kind === "cancelled" || signal.aborted) return cancelled();
  if (result.kind === "budget_stop")
    return replyLocally(
      localTurn(
        routing.usageComplete
          ? "I stopped before the next step because the workspace ran out of credits."
          : "I stopped because I couldn’t verify the cost of the last step.",
      ),
    );
  if (result.kind === "source_unavailable")
    return respond(localTurn("The business reference is unavailable. I couldn’t verify those records.", gateway.cards));
  if (result.kind === "tool_refused")
    return replyLocally(localTurn("I couldn’t check that account. Please check its access in Connections."));
  const parsed = result.kind === "reply" ? parseModelReply(result.json) : null;
  if (result.kind === "reply" && !parsed)
    return replyLocally(localTurn("I couldn’t verify that reply. Please try again."));
  if (!parsed) {
    return replyLocally(
      readOutside || gateway.cards.length > 0
        ? localTurn("I couldn’t finish that check. Please try again.")
        : answerWithoutModel(message, context, "noAnswer"),
    );
  }
  const reply = checkReply(parsed);
  if (!reply) return replyLocally(localTurn("I couldn’t verify that reply. Please try again without private details."));

  try {
    const review = readOutside || followUp;
    const permitted = permitModelActions(normalizeSchemaActions(reply.actions, timeZone), {
      readOutside,
      review,
      ownerDesk,
    });
    const decided = decideAutoActions(guardActions(permitted.actions), {
      googleOn,
      choice: autoActions,
      review,
      message,
    });
    // A proposed write has no provider receipt yet: the approval system, not the model, says what happens to it.
    if (signal.aborted) return cancelled();
    const prepared = await prepareGoogleActions(
      decided,
      userId,
      tenantId,
      googleOn ? google.email : null,
      google?.capabilities,
    );
    if (signal.aborted) return cancelled();
    const schedules = await applyScheduleRequests(
      reply.actions.filter((action) => action.type === "schedule_review"),
      { tenantId, timeZone, ownerDesk, readOutside, message },
      signal,
    );
    if (signal.aborted) return cancelled();
    const shown = [
      ...pageActions,
      ...agent.noteSources,
      ...gateway.cards,
      ...schedules.cards,
      ...(await applyNoteActions(tenantId, userId, prepared, signal)),
    ];
    if (signal.aborted) return cancelled();
    const memory = await applyMemoryActions(tenantId, shown, "assistant_inferred", workspace.memoryAccess, signal);

    if (signal.aborted) return cancelled();
    const spokenReply = settleSpokenReply({
      own: speakable(reply.spokenReply),
      results: memory.actions,
      memoryChanged: memory.memoryChanged,
      scheduled: schedules.cards.some((card) => card.type === "used_tool" && !card.failed),
      prepared,
      askedToWrite: reply.actions.some((action) => action.type === "propose_event" || action.type === "send_email"),
      saveRefused: permitted.saveRefused,
      scheduleProblem: schedules.problem,
      memoryProblem: memory.problem,
    });
    const turn: CeceChatTurnResponse = {
      spokenReply,
      followUpListen: !reply.endConversation,
      endConversation: reply.endConversation,
      actions: memory.actions,
      memoryChanged: memory.memoryChanged,
      provider: "openai",
      model: chatModel,
    };

    return await respond(turn, canContinue(usage));
  } catch {
    if (signal.aborted) return cancelled();
    // Never replay a local write if an earlier effect may already have succeeded.
    console.error("[cece-chat] turn could not be completed");
    return replyLocally(localTurn("I couldn’t confirm the result. Check your records before trying again."));
  }
}

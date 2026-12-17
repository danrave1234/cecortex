import { redactSensitive, selectRelevantFacts, STANDING_SUBJECT, type ChatHistoryTurn } from "@cecortex/domain";
import type { CeceAppContextPayload, CeceClientAction } from "../ceceActions";
import type { ClientMemoryFact } from "../ceceClientMemory";
import { buildCecePrompt } from "../cecePersona";
import type { FacebookConnectionStatus } from "../connections/facebook";
import type { GoogleConnectionStatus } from "../connections/google";
import { localDay, localNow } from "../localTime";
import { memoryQuery } from "../memoryRequests";
import { readLinkedPages } from "../pageReader";
import { standingInstructions } from "../standingInstructions";
import { noteTimestamp, turnNotes } from "../turnNotes";
import { listNotes } from "../workspaceNotes";
import { readUserRole, type WorkspaceSettings } from "../workspaceSettings";
import type { AgentMessage } from "./agentRuntime";

interface ContextInput {
  tenantId: string;
  context: CeceAppContextPayload;
  userId: string;
  userFullName: string;
  settings: WorkspaceSettings;
  timeZone: string;
  ownerDesk: boolean;
  canReadMemory: boolean;
  memories: ClientMemoryFact[];
  message: string;
  history: ChatHistoryTurn[];
  google: GoogleConnectionStatus | null;
  facebook: FacebookConnectionStatus | null;
}

const safe = (value: string) => redactSensitive(value).redacted;

/** Called only after local answers and allowance checks. Never send the entire memory window. */
export async function agentContext(input: ContextInput) {
  const { context, settings, history, message, google, facebook } = input;
  const { tenantId } = input;
  const [userRole, standing, recentNotes, pages] = await Promise.all([
    readUserRole(input.userId),
    input.canReadMemory ? standingInstructions(tenantId).catch((): string[] => []) : [],
    input.canReadMemory ? listNotes(tenantId, 12).catch(() => null) : null,
    readLinkedPages(message),
  ]);
  const selected = selectRelevantFacts(
    input.memories.filter((fact) => fact.clientName !== STANDING_SUBJECT),
    { query: memoryQuery(message, history) },
  );
  const notes = turnNotes(message, recentNotes ?? []).map((note) => {
    const timestamp = noteTimestamp(note);
    return {
      title: safe(note.title),
      body: safe(note.body),
      // The prompt renders one date per excerpt. Use the latest revision in the owner's zone.
      createdAt: timestamp === null ? "undated" : localDay(input.timeZone, timestamp),
    };
  });
  const noteSources: CeceClientAction[] = notes.length
    ? [
        {
          type: "used_tool",
          tool: "other",
          label: notes.length === 1 ? "Read a workspace note" : "Read " + notes.length + " workspace notes",
          detail: notes.map((note) => note.title + " (" + note.createdAt + ")").join(" · "),
        },
      ]
    : [];
  const prompt = buildCecePrompt(
    context,
    selected.map((fact) => ({ ...fact, clientName: safe(fact.clientName), fact: safe(fact.fact) })),
    {
      userFullName: input.userFullName,
      userRole,
      businessProfile: safe(settings.businessProfile ?? ""),
      assistantPurpose: safe(settings.assistantPurpose ?? ""),
      standingInstructions: standing.map(safe),
      ownerDesks: input.ownerDesk,
    },
    {
      notes,
      pages: pages.map((page) => (page.ok ? { ...page, title: safe(page.title), text: safe(page.text) } : page)),
      now: localNow(input.timeZone),
      google: google ? { email: google.email, capabilities: google.capabilities } : null,
      facebook: facebook
        ? {
            pages: facebook.pages.map((p) => safe(p.name)),
            inboxes: facebook.messengerAvailable
              ? facebook.pages.filter((p) => p.messengerAvailable).map((p) => safe(p.name))
              : [],
          }
        : null,
    },
  );
  const messages: AgentMessage[] = [
    { role: "system", content: prompt.stablePrefix },
    ...history,
    { role: "system", content: prompt.turnContext },
    { role: "user", content: message },
  ];
  const pageActions: CeceClientAction[] = pages.map((p) =>
    p.ok
      ? { type: "read_page", url: p.url, ok: true, title: safe(p.title) }
      : { type: "read_page", url: p.url, ok: false, reason: p.reason },
  );
  return { messages, pageActions, noteSources, notesUnavailable: recentNotes === null, factsSent: selected.length };
}

import { SupabaseTenantMemoryRepository, type TenantMemoryRepository } from "@cecortex/db";
import {
  isUuid,
  type MemoryFact,
  type MemoryFactHit,
  type TenantContext,
  tenantContextForSystem,
} from "@cecortex/domain";
import { createAdminClient } from "./supabase/server";
import { clientCandidates, clientFacts, clientRequestForTurn, matchesTopic } from "./memoryRequests";

export type ClientMemoryCategory =
  | "preference"
  | "budget"
  | "product"
  | "timeline"
  | "note";

/** Who worded the fact: the user directly, or the model from what the user said. */
export type ClientMemorySource = "user_said" | "assistant_inferred";

export interface ClientMemoryFact {
  id: string;
  tenantId: string;
  clientName: string;
  fact: string;
  category: ClientMemoryCategory;
  updatedAt: string;
  source: ClientMemorySource;
  /** How many times the fact has been stated; a repeat confirms it instead of adding a copy. */
  confirmations: number;
  lastConfirmedAt: string;
}

const RECENT_WINDOW = 100;
const PAGE_SIZE = 25;

/*
 * A workspace's notes live in Supabase's memory_facts table, keyed by the workspace's database
 * id, so they survive restarts and serverless hosting. A workspace starts with no notes: nothing
 * Cece says about a business comes from anywhere but what its own people told her.
 * Callers only ever pass a tenant id that `resolveWorkspace` has already checked.
 */
function workspaceStore(tenantId: string): { repo: TenantMemoryRepository; ctx: TenantContext } {
  const id = tenantId.trim();
  // Anything but a workspace id is refused outright: a shared fallback key would mix workspaces.
  if (!isUuid(id)) throw new Error("Memory was requested without a valid workspace.");
  const admin = createAdminClient();
  if (!admin) throw new Error("SUPABASE_SERVICE_ROLE_KEY is needed to keep a workspace's memory.");
  return { repo: new SupabaseTenantMemoryRepository(admin, "service"), ctx: tenantContextForSystem(id) };
}

function normalizeCategory(category?: string | null): ClientMemoryCategory {
  if (
    category === "preference" ||
    category === "budget" ||
    category === "product" ||
    category === "timeline" ||
    category === "note"
  ) {
    return category;
  }
  // Older notes were filed under "property", from when the app only served real estate.
  if (category === "property") return "product";
  return "note";
}

function fromMemoryFact(row: MemoryFact | MemoryFactHit, tenantId: string): ClientMemoryFact {
  return {
    id: row.id,
    tenantId,
    clientName: row.subject,
    fact: row.fact,
    category: normalizeCategory(row.category),
    updatedAt: "updatedAt" in row ? row.updatedAt : row.lastConfirmedAt,
    // Rows from older imports may say "seed"; anything not worded by the model counts as the user's own.
    source: row.source === "assistant_inferred" ? "assistant_inferred" : "user_said",
    confirmations: row.confirmations,
    lastConfirmedAt: row.lastConfirmedAt,
  };
}

export async function clientMemoryPage(tenantId: string, offset = 0, subject = "") {
  const { repo, ctx } = workspaceStore(tenantId);
  const rows = await repo.listFacts(ctx, { subject, subjectMatch: "contains", limit: PAGE_SIZE + 1, offset });
  return {
    facts: rows.slice(0, PAGE_SIZE).map((row) => fromMemoryFact(row, tenantId)),
    nextOffset: rows.length > PAGE_SIZE ? offset + PAGE_SIZE : null,
  };
}

/**
 * Look beyond the recent window for a named client. Two facts are enough to speak,
 * but keep checking matching names until we can rule out a second client called Ana.
 */
async function namedFacts(repo: TenantMemoryRepository, ctx: TenantContext, name: string) {
  const exact = await repo.listFacts(ctx, { subject: name, limit: 2 });
  if (name.includes(" ")) return exact;
  const results = [...exact];
  for (let offset = 0; ; offset += RECENT_WINDOW) {
    const rows = await repo.listFacts(ctx, { subject: name, subjectMatch: "first", limit: RECENT_WINDOW, offset });
    for (const row of rows) {
      if (results.length && row.subject.toLowerCase() !== results[0]!.subject.toLowerCase()) {
        return [...results, row];
      }
      if (results.length < 2) results.push(row);
    }
    if (rows.length < RECENT_WINDOW) return results;
  }
}

/** The window limits the common path, never the number of saved facts that can be found. */
export async function memoriesForTurn(
  tenantId: string,
  message: string,
  history: readonly { role: string; content: string }[] = [],
): Promise<ClientMemoryFact[]> {
  const { repo, ctx } = workspaceStore(tenantId);
  const request = clientRequestForTurn(message, history);
  const subject = request?.subject;
  if (request && !subject) return [];
  const scoped = request && (request.followUp || request.topic || request.mode === "model");
  const recent = await repo.listFacts(ctx, { limit: RECENT_WINDOW });
  if (recent.length < RECENT_WINDOW) {
    const rows = recent.map((row) => fromMemoryFact(row, tenantId));
    return scoped && subject ? clientCandidates(rows, subject) : rows;
  }
  if (scoped && subject) {
    // Resolve the name before looking up a detail. Only one of two clients called Ana may
    // have a budget, but that never makes the first name unambiguous.
    const candidates = (await namedFacts(repo, ctx, subject)).map((row) => fromMemoryFact(row, tenantId));
    const client = clientFacts(candidates, subject)[0]?.clientName;
    if (!client) return candidates;
    const topic = request.topic;
    if (topic) {
      // A category can hold a value without its label (budget: "₱30,000"). Search the
      // client's active rows until two matches or exhaustion, regardless of workspace size.
      const relevant: ClientMemoryFact[] = [];
      for (let offset = 0; ; offset += RECENT_WINDOW) {
        const rows = await repo.listFacts(ctx, { subject: client, offset, limit: RECENT_WINDOW });
        for (const row of rows) {
          if (matchesTopic(row, topic)) relevant.push(fromMemoryFact(row, tenantId));
          if (relevant.length === 2) return relevant;
        }
        if (rows.length < RECENT_WINDOW) return relevant.length ? relevant : candidates;
      }
    }
    if (request.mode === "recall") return candidates;
    const hits = await repo.searchFacts(ctx, { queryText: message, subject: client, limit: 20 });
    const unique = new Map(candidates.map((row) => [row.id, row]));
    for (const row of [...recent, ...hits]) {
      // The repository also returns General facts. A client follow-up is narrower.
      if (row.subject.toLowerCase() === client.toLowerCase() && !unique.has(row.id)) {
        unique.set(row.id, fromMemoryFact(row, tenantId));
      }
    }
    return [...unique.values()];
  }
  const [hits, named] = await Promise.all([
    repo.searchFacts(ctx, { queryText: subject || message, limit: 20 }),
    subject ? namedFacts(repo, ctx, subject) : [],
  ]);
  const unique = new Map<string, ClientMemoryFact>();
  for (const row of [...named, ...recent, ...hits]) {
    if (!unique.has(row.id)) unique.set(row.id, fromMemoryFact(row, tenantId));
  }
  return [...unique.values()];
}

/**
 * Saves a fact unless it is already known. A repeat of a stored fact only raises its
 * confirmation count; a changed version of a stored fact in the same category replaces it;
 * anything else is added. This keeps a settled workspace's memory from growing with copies.
 */
export async function rememberClientFact(input: {
  tenantId: string;
  clientName?: string;
  fact: string;
  category?: ClientMemoryCategory | string | null;
  source?: ClientMemorySource;
}): Promise<ClientMemoryFact> {
  const { repo, ctx } = workspaceStore(input.tenantId);
  const result = await repo.rememberFact(ctx, {
    subject: input.clientName,
    category: normalizeCategory(input.category),
    fact: input.fact,
    source: input.source ?? "user_said",
  });
  if (!result.fact) throw new Error("That note had nothing worth keeping.");
  return fromMemoryFact(result.fact, input.tenantId);
}

export async function forgetClientFact(input: {
  tenantId: string;
  id?: string;
  clientName?: string;
  query?: string;
}): Promise<number> {
  const { repo, ctx } = workspaceStore(input.tenantId);
  if (input.id?.trim()) {
    // Only an id of the right shape is looked up; anything else cannot be one of this workspace's notes.
    return isUuid(input.id.trim()) && (await repo.forgetFact(ctx, input.id.trim())) ? 1 : 0;
  }
  const nameQuery = (input.clientName ?? "").trim().toLowerCase();
  const factQuery = (input.query ?? "").trim().toLowerCase();
  if (!nameQuery && !factQuery) return 0;
  let subject: string | undefined;
  if (nameQuery) {
    const named = await namedFacts(repo, ctx, nameQuery);
    subject = clientFacts(named.map((row) => fromMemoryFact(row, input.tenantId)), nameQuery)[0]?.clientName;
    if (!subject) return 0;
  }
  // A vague spoken request must never delete several facts. The drawer removes one by id.
  const matches = await repo.listFacts(ctx, { subject, factContains: factQuery, limit: 2 });
  const only = matches[0];
  if (matches.length !== 1 || !only || !only.fact.toLowerCase().includes(factQuery)) return 0;
  return await repo.forgetFact(ctx, only.id) ? 1 : 0;
}

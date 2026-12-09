import { SupabaseTenantMemoryRepository } from "@cecortex/db";
import {
  tenantContextForSystem,
  type MemoryFact,
  type TenantContext,
} from "@cecortex/domain";
import { createAdminClient } from "./supabase/server";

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

const MAX_FACTS_PER_TENANT = 100;

/*
 * A workspace's notes live in Supabase's memory_facts table, keyed by the workspace's database
 * id, so they survive restarts and serverless hosting. A workspace starts with no notes: nothing
 * Cece says about a business comes from anywhere but what its own people told her.
 * Callers only ever pass a tenant id that `resolveWorkspace` has already checked.
 */
const WORKSPACE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function workspaceStore(tenantId: string): { repo: SupabaseTenantMemoryRepository; ctx: TenantContext } {
  const id = tenantId.trim();
  // Anything but a workspace id is refused outright: a shared fallback key would mix workspaces.
  if (!WORKSPACE_ID.test(id)) throw new Error("Memory was requested without a valid workspace.");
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

function fromMemoryFact(row: MemoryFact): ClientMemoryFact {
  return {
    id: row.id,
    tenantId: row.tenantId,
    clientName: row.subject,
    fact: row.fact,
    category: normalizeCategory(row.category),
    updatedAt: row.updatedAt,
    // Rows from older imports may say "seed"; anything not worded by the model counts as the user's own.
    source: row.source === "assistant_inferred" ? "assistant_inferred" : "user_said",
    confirmations: row.confirmations,
    lastConfirmedAt: row.lastConfirmedAt,
  };
}

export async function listClientMemories(tenantId: string): Promise<ClientMemoryFact[]> {
  const { repo, ctx } = workspaceStore(tenantId);
  return (await repo.listFacts(ctx, { limit: MAX_FACTS_PER_TENANT })).map(fromMemoryFact);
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
  return fromMemoryFact(result.fact);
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
    return WORKSPACE_ID.test(input.id.trim()) && (await repo.forgetFact(ctx, input.id.trim())) ? 1 : 0;
  }
  const nameQuery = (input.clientName ?? "").trim().toLowerCase();
  const factQuery = (input.query ?? "").trim().toLowerCase();
  if (!nameQuery && !factQuery) return 0;
  const matches = (await repo.listFacts(ctx, { limit: MAX_FACTS_PER_TENANT })).filter(
    (row) =>
      (!nameQuery || row.subject.toLowerCase().includes(nameQuery)) &&
      (!factQuery || row.fact.toLowerCase().includes(factQuery)),
  );
  let removed = 0;
  for (const row of matches) if (await repo.forgetFact(ctx, row.id)) removed += 1;
  return removed;
}

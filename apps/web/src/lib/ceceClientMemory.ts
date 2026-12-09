import { SupabaseTenantMemoryRepository } from "@cecortex/db";
import {
  assessFactNovelty,
  isTenantSlug,
  tenantContextForSystem,
  type MemoryFact,
  type TenantContext,
} from "@cecortex/domain";
import { createAdminClient } from "./supabase/server";
import crypto from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

export type ClientMemoryCategory =
  | "preference"
  | "budget"
  | "property"
  | "timeline"
  | "note";

/** Who worded the fact: the user directly, the model from what the user said, or demo data. */
export type ClientMemorySource = "user_said" | "assistant_inferred" | "seed";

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

type MemoryStoreMap = Record<string, ClientMemoryFact[]>;

const MAX_FACTS_PER_TENANT = 100;

const globalMemory = globalThis as unknown as {
  __ceceMemoryStore?: MemoryStoreMap;
  __ceceMemoryLoaded?: boolean;
};

/** No prototype, so a tenant key such as "constructor" can never resolve to an inherited property. */
function emptyStore(): MemoryStoreMap {
  return Object.create(null) as MemoryStoreMap;
}

function getMemoryFilePath(): string {
  return path.join(process.cwd(), ".cece-memory.local.json");
}

const DATABASE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * The notes a workspace starts with. Demo workspaces (keyed by slug) get sample notes to try
 * her memory with; a real workspace (keyed by its database id) starts with none, so nothing
 * she says about a real business comes from sample data.
 */
function buildStarterMemories(tenantId: string): ClientMemoryFact[] {
  if (DATABASE_ID.test(tenantId)) return [];
  const now = new Date().toISOString();
  return [
    {
      id: `seed-${tenantId}-carlo`,
      tenantId,
      clientName: "Carlo Mendoza",
      fact: "Cash buyer looking at Oakwood 3BR; prefers 2 PM afternoon viewings.",
      category: "budget",
      updatedAt: now,
      source: "seed",
      confirmations: 1,
      lastConfirmedAt: now,
    },
    {
      id: `seed-${tenantId}-hannah`,
      tenantId,
      clientName: "Hannah Lim",
      fact: "Requires 2-car tandem parking at Garnetville Penthouse before Friday 10 AM tour.",
      category: "preference",
      updatedAt: now,
      source: "seed",
      confirmations: 1,
      lastConfirmedAt: now,
    },
    {
      id: `seed-${tenantId}-marco`,
      tenantId,
      clientName: "Marco Reyes",
      fact: "Submitted signed ₱48M LOI on Seaside Villa; ready for closing counsel review.",
      category: "timeline",
      updatedAt: now,
      source: "seed",
      confirmations: 1,
      lastConfirmedAt: now,
    },
  ];
}

async function ensureStoreLoaded(): Promise<MemoryStoreMap> {
  if (globalMemory.__ceceMemoryLoaded && globalMemory.__ceceMemoryStore) {
    return globalMemory.__ceceMemoryStore;
  }

  let parsed = emptyStore();
  try {
    const raw = await readFile(getMemoryFilePath(), "utf8");
    const json = JSON.parse(raw) as unknown;
    if (json && typeof json === "object" && !Array.isArray(json)) {
      parsed = upgradeStoredFacts(json as Record<string, unknown>);
    }
  } catch {
    parsed = emptyStore();
  }

  globalMemory.__ceceMemoryStore = parsed;
  globalMemory.__ceceMemoryLoaded = true;
  return parsed;
}

/**
 * Files written before provenance existed have facts without `source`, `confirmations` or
 * `lastConfirmedAt`. Those get defaults so every fact read back has the full shape.
 */
function upgradeStoredFacts(json: Record<string, unknown>): MemoryStoreMap {
  const store = emptyStore();
  for (const [tenantId, value] of Object.entries(json)) {
    if (!isTenantSlug(tenantId) || !Array.isArray(value)) continue;
    store[tenantId] = value
      .filter(
        (item): item is Partial<ClientMemoryFact> & Pick<ClientMemoryFact, "id" | "fact" | "updatedAt"> =>
          typeof item === "object" &&
          item !== null &&
          typeof (item as ClientMemoryFact).id === "string" &&
          typeof (item as ClientMemoryFact).fact === "string" &&
          typeof (item as ClientMemoryFact).updatedAt === "string",
      )
      .map((item) => ({
        id: item.id,
        // A fact belongs to the tenant it is filed under, whatever the stored record claims.
        tenantId,
        clientName: item.clientName?.trim() || "General",
        fact: item.fact,
        category: normalizeCategory(item.category),
        updatedAt: item.updatedAt,
        source: normalizeSource(item.source, item.id),
        confirmations: Math.max(1, Math.floor(Number(item.confirmations) || 1)),
        lastConfirmedAt: item.lastConfirmedAt ?? item.updatedAt,
      }));
  }
  return store;
}

function normalizeSource(source: unknown, id: string): ClientMemorySource {
  if (source === "user_said" || source === "assistant_inferred" || source === "seed") return source;
  return id.startsWith("seed-") ? "seed" : "user_said";
}

async function persistStore(store: MemoryStoreMap): Promise<void> {
  try {
    await writeFile(
      getMemoryFilePath(),
      `${JSON.stringify(store, null, 2)}\n`,
      "utf8",
    );
  } catch {
    // Ignore read-only filesystem errors in serverless previews
  }
}

/**
 * The key a tenant's facts are stored under. A value that is not a workspace slug is refused
 * outright: falling back to a shared key would put two tenants' facts in one list.
 */
function normalizeTenantId(tenantId: string): string {
  const key = tenantId.trim();
  if (!isTenantSlug(key)) throw new Error("Memory was requested without a valid tenant.");
  return key;
}

/** True when a workspace's notes are kept in the database rather than the local file. */
export function isDatabaseMemory(tenantId: string): boolean {
  return MEMBER_ID.test(tenantId.trim());
}

function normalizeCategory(
  category?: string | null,
): ClientMemoryCategory {
  if (
    category === "preference" ||
    category === "budget" ||
    category === "property" ||
    category === "timeline" ||
    category === "note"
  ) {
    return category;
  }
  return "note";
}

/*
 * Where a workspace's notes live. A signed-in workspace (keyed by its database id) keeps them in
 * Supabase's memory_facts table, so they survive restarts and work on a serverless host where
 * the disk is not kept. The demo workspaces (keyed by slug) keep the local JSON file.
 * Callers only ever pass a tenant id that `resolveWorkspace` has already checked.
 */
const MEMBER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function memberStore(tenantId: string): { repo: SupabaseTenantMemoryRepository; ctx: TenantContext } | null {
  if (!MEMBER_ID.test(tenantId)) return null;
  const admin = createAdminClient();
  if (!admin) throw new Error("SUPABASE_SERVICE_ROLE_KEY is needed to keep a signed-in workspace's memory.");
  return { repo: new SupabaseTenantMemoryRepository(admin, "service"), ctx: tenantContextForSystem(tenantId) };
}

function fromMemoryFact(row: MemoryFact): ClientMemoryFact {
  return {
    id: row.id,
    tenantId: row.tenantId,
    clientName: row.subject,
    fact: row.fact,
    category: normalizeCategory(row.category),
    updatedAt: row.updatedAt,
    source: row.source === "assistant_inferred" || row.source === "seed" ? row.source : "user_said",
    confirmations: row.confirmations,
    lastConfirmedAt: row.lastConfirmedAt,
  };
}

export async function listClientMemories(
  tenantId: string,
): Promise<ClientMemoryFact[]> {
  const member = memberStore(tenantId.trim());
  if (member) {
    return (await member.repo.listFacts(member.ctx, { limit: MAX_FACTS_PER_TENANT })).map(fromMemoryFact);
  }

  const key = normalizeTenantId(tenantId);
  const store = await ensureStoreLoaded();
  if (!store[key]) {
    store[key] = buildStarterMemories(key);
    await persistStore(store);
  }
  return [...store[key]].sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt),
  );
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
  const member = memberStore(input.tenantId.trim());
  if (member) {
    const result = await member.repo.rememberFact(member.ctx, {
      subject: input.clientName,
      category: normalizeCategory(input.category),
      fact: input.fact,
      source: input.source ?? "user_said",
    });
    if (!result.fact) throw new Error("That note had nothing worth keeping.");
    return fromMemoryFact(result.fact);
  }

  const key = normalizeTenantId(input.tenantId);
  const clientName = (input.clientName ?? "").trim() || "General";
  const fact = input.fact.trim();
  const category = normalizeCategory(input.category);

  const store = await ensureStoreLoaded();
  if (!store[key]) {
    store[key] = buildStarterMemories(key);
  }

  const now = new Date().toISOString();
  const source = input.source ?? "user_said";
  const novelty = assessFactNovelty({ clientName, fact, category }, store[key]);
  const existingIndex =
    novelty.kind === "new" ? -1 : store[key].findIndex((item) => item.id === novelty.matchId);
  const existing = store[key][existingIndex];

  if (existing && novelty.kind !== "new") {
    const updated: ClientMemoryFact =
      novelty.kind === "duplicate"
        ? { ...existing, confirmations: existing.confirmations + 1, lastConfirmedAt: now }
        : { ...existing, clientName, fact, category, source, updatedAt: now, confirmations: 1, lastConfirmedAt: now };
    store[key].splice(existingIndex, 1);
    store[key].unshift(updated);
    await persistStore(store);
    return updated;
  }

  const created: ClientMemoryFact = {
    id: crypto.randomUUID(),
    tenantId: key,
    clientName,
    fact,
    category,
    updatedAt: now,
    source,
    confirmations: 1,
    lastConfirmedAt: now,
  };

  store[key] = [created, ...store[key]].slice(0, MAX_FACTS_PER_TENANT);
  await persistStore(store);
  return created;
}

export async function forgetClientFact(input: {
  tenantId: string;
  id?: string;
  clientName?: string;
  query?: string;
}): Promise<number> {
  const member = memberStore(input.tenantId.trim());
  if (member) {
    if (input.id?.trim()) {
      // Only an id of the right shape is looked up; anything else cannot be one of this workspace's notes.
      return MEMBER_ID.test(input.id.trim()) && (await member.repo.forgetFact(member.ctx, input.id.trim())) ? 1 : 0;
    }
    const nameQuery = (input.clientName ?? "").trim().toLowerCase();
    const factQuery = (input.query ?? "").trim().toLowerCase();
    if (!nameQuery && !factQuery) return 0;
    const matches = (await member.repo.listFacts(member.ctx, { limit: MAX_FACTS_PER_TENANT })).filter(
      (row) =>
        (!nameQuery || row.subject.toLowerCase().includes(nameQuery)) &&
        (!factQuery || row.fact.toLowerCase().includes(factQuery)),
    );
    let removed = 0;
    for (const row of matches) if (await member.repo.forgetFact(member.ctx, row.id)) removed += 1;
    return removed;
  }

  const key = normalizeTenantId(input.tenantId);
  const store = await ensureStoreLoaded();
  if (!store[key]) {
    store[key] = buildStarterMemories(key);
  }

  const before = store[key].length;

  if (input.id && input.id.trim()) {
    const targetId = input.id.trim();
    store[key] = store[key].filter((item) => item.id !== targetId);
  } else {
    const nameQuery = (input.clientName ?? "").trim().toLowerCase();
    const factQuery = (input.query ?? "").trim().toLowerCase();
    if (!nameQuery && !factQuery) return 0;

    store[key] = store[key].filter((item) => {
      const nameMatches = nameQuery
        ? item.clientName.toLowerCase().includes(nameQuery)
        : true;
      const factMatches = factQuery
        ? item.fact.toLowerCase().includes(factQuery)
        : true;
      return !(nameMatches && factMatches);
    });
  }

  const removed = before - store[key].length;
  if (removed > 0) {
    await persistStore(store);
  }
  return removed;
}

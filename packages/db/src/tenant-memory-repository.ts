import {
  assessFactNovelty,
  chunkDocumentPages,
  factExpiry,
  MEMORY_EMBEDDING_DIMENSIONS,
  MEMORY_LIMITS,
  prepareFactForStorage,
  redactSensitive,
  type KnowledgeChunk,
  type KnowledgeChunkHit,
  type KnowledgeDocument,
  type MemoryFact,
  type MemoryFactHit,
  type MemoryFactSource,
  type PreparedFact,
  type TenantContext,
} from "@cecortex/domain";
import { RepositoryError } from "./repository.js";

/**
 * Durable tenant memory and uploaded knowledge. Every method takes a TenantContext, which can
 * only be built from a verified membership or a tenant the server resolved itself, so no
 * method accepts a tenant id from a request body or a model reply.
 *
 * Both implementations censor text with redactSensitive (through prepareFactForStorage and
 * chunkDocumentPages) before anything is stored, and expect embeddings to be computed from
 * that stored, censored text.
 */
export interface TenantMemoryRepository {
  /** Saves a fact unless it is already known: a repeat is confirmed, a changed value supersedes. */
  rememberFact(ctx: TenantContext, input: RememberFactInput, now?: Date): Promise<RememberFactResult>;
  /** Current facts (not superseded, not expired), most recently confirmed first. */
  listFacts(ctx: TenantContext, options?: FactListOptions, now?: Date): Promise<MemoryFact[]>;
  forgetFact(ctx: TenantContext, factId: string): Promise<boolean>;
  setFactEmbedding(ctx: TenantContext, factId: string, embedding: readonly number[], model: string): Promise<void>;
  /** Ranked facts for one turn: vector similarity and keyword match, fused by reciprocal rank. */
  searchFacts(ctx: TenantContext, input: FactSearchInput, now?: Date): Promise<MemoryFactHit[]>;
  /** Splits pages into page-bounded chunks. Uploading the same content again returns the stored copy. */
  addDocument(ctx: TenantContext, input: AddDocumentInput): Promise<AddDocumentResult>;
  setChunkEmbeddings(
    ctx: TenantContext,
    items: ReadonlyArray<{ chunkId: string; embedding: readonly number[] }>,
    model: string,
  ): Promise<void>;
  searchChunks(ctx: TenantContext, input: ChunkSearchInput): Promise<KnowledgeChunkHit[]>;
  /** The chunks of one page, in order: "what does page 42 say" needs no ranking. */
  getDocumentPage(ctx: TenantContext, documentId: string, pageNumber: number): Promise<KnowledgeChunk[]>;
}

export interface FactListOptions {
  subject?: string | null;
  /** "first" matches the first word of a longer subject, e.g. Ana in Ana Reyes. */
  subjectMatch?: "exact" | "first" | "contains";
  factContains?: string;
  offset?: number;
  limit?: number;
}

export interface RememberFactInput {
  subject?: string | null;
  category?: string | null;
  fact: string;
  source: MemoryFactSource;
  sourceRef?: string | null;
}

export type RememberFactOutcome = "created" | "confirmed" | "updated" | "rejected";

export interface RememberFactResult {
  outcome: RememberFactOutcome;
  /** The stored fact; null only when the input held nothing worth storing. */
  fact: MemoryFact | null;
  redactedKinds: string[];
}

export interface FactSearchInput {
  queryText: string;
  queryEmbedding?: readonly number[] | null;
  subject?: string | null;
  limit?: number;
}

export interface ChunkSearchInput {
  queryText: string;
  queryEmbedding?: readonly number[] | null;
  documentId?: string | null;
  limit?: number;
}

export interface AddDocumentInput {
  title: string;
  mimeType?: string;
  pages: readonly string[];
}

export interface AddDocumentResult {
  document: KnowledgeDocument;
  chunks: KnowledgeChunk[];
  deduplicated: boolean;
}

/** Minimum cosine similarity for a vector match to count; the SQL functions use the same value. */
export const MIN_VECTOR_SIMILARITY = 0.5;
/** Reciprocal-rank-fusion constant, as in the SQL functions. */
const RRF_K = 60;

export function assertEmbedding(embedding: readonly number[]): void {
  if (embedding.length !== MEMORY_EMBEDDING_DIMENSIONS || !embedding.every((v) => Number.isFinite(v))) {
    throw new RepositoryError(
      "INVALID_STATE",
      `An embedding must be ${MEMORY_EMBEDDING_DIMENSIONS} finite numbers.`,
    );
  }
}

export function clampLimit(limit: number | undefined, fallback: number, max: number): number {
  const value = Math.floor(limit ?? fallback);
  return Number.isFinite(value) ? Math.min(Math.max(value, 1), max) : fallback;
}

export function cleanTitle(title: string): string {
  const cleaned = redactSensitive(title.replace(/\s+/g, " ").trim()).redacted.slice(0, MEMORY_LIMITS.titleChars).trim();
  if (!cleaned) throw new RepositoryError("INVALID_STATE", "A document needs a title.");
  return cleaned;
}

/** SHA-256 of the censored pages, so the same upload is stored once per tenant. */
export async function hashPages(pages: readonly string[]): Promise<string> {
  const bytes = new TextEncoder().encode(pages.map((p) => redactSensitive(p).redacted).join("\f"));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export type FactWritePlan =
  | { kind: "reject" }
  | { kind: "confirm"; factId: string; confirmations: number; lastConfirmedAt: string; expiresAt: string | null }
  | { kind: "insert"; prepared: PreparedFact; expiresAt: string | null; supersedes: string | null };

/**
 * The equilibrium rule from docs/CONTEXT_MEMORY.md section 6, shared by every store: compare
 * the censored fact with the subject's current facts and decide what to write.
 */
export function planFactWrite(
  prepared: PreparedFact | null,
  current: readonly MemoryFact[],
  now: Date,
): FactWritePlan {
  if (!prepared) return { kind: "reject" };
  const novelty = assessFactNovelty(
    { clientName: prepared.subject, fact: prepared.fact, category: prepared.category },
    current.map((f) => ({ id: f.id, clientName: f.subject, fact: f.fact, category: f.category, updatedAt: f.updatedAt })),
  );
  const expiresAt = factExpiry(prepared.category, now)?.toISOString() ?? null;
  if (novelty.kind === "duplicate") {
    const match = current.find((f) => f.id === novelty.matchId);
    if (match) {
      return {
        kind: "confirm",
        factId: match.id,
        confirmations: match.confirmations + 1,
        lastConfirmedAt: now.toISOString(),
        expiresAt: factExpiry(match.category, now)?.toISOString() ?? null,
      };
    }
  }
  return { kind: "insert", prepared, expiresAt, supersedes: novelty.kind === "update" ? novelty.matchId : null };
}

export function isCurrentFact(fact: Pick<MemoryFact, "supersededBy" | "expiresAt">, now: Date): boolean {
  return fact.supersededBy === null && (fact.expiresAt === null || fact.expiresAt > now.toISOString());
}

const STOP_WORDS = new Set([
  "about", "after", "also", "and", "any", "are", "can", "did", "does", "for", "from", "has", "have",
  "her", "his", "how", "its", "not", "our", "she", "that", "the", "their", "them", "they", "this",
  "was", "what", "when", "where", "which", "who", "why", "will", "with", "would", "you", "your",
]);

function keywords(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !STOP_WORDS.has(w))
      .map((w) => (w.length > 4 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w)),
  );
}

function cosine(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }
  return normA === 0 || normB === 0 ? 0 : dot / Math.sqrt(normA * normB);
}

/** 1-based competition ranks ("1, 2, 2, 4"), as SQL rank() gives. */
function competitionRanks(values: ReadonlyArray<number | null>): Array<number | null> {
  const present = values.filter((v): v is number => v !== null).sort((a, b) => b - a);
  const firstPosition = new Map<number, number>();
  present.forEach((v, i) => {
    if (!firstPosition.has(v)) firstPosition.set(v, i + 1);
  });
  return values.map((v) => (v === null ? null : (firstPosition.get(v) ?? null)));
}

/**
 * In-process mirror of the SQL ranking: cosine similarity at or above MIN_VECTOR_SIMILARITY
 * and keyword overlap are ranked separately and fused by reciprocal rank.
 */
export function fuseRanks<T>(
  items: readonly T[],
  textOf: (item: T) => string,
  embeddingOf: (item: T) => readonly number[] | null,
  queryText: string,
  queryEmbedding: readonly number[] | null,
): Array<{ item: T; score: number }> {
  const queryWords = keywords(queryText);
  const similarity = items.map((item) => {
    const embedding = embeddingOf(item);
    if (!queryEmbedding || !embedding) return null;
    const value = cosine(queryEmbedding, embedding);
    return value >= MIN_VECTOR_SIMILARITY ? value : null;
  });
  const overlap = items.map((item) => {
    if (queryWords.size === 0) return null;
    const words = keywords(textOf(item));
    let shared = 0;
    for (const w of queryWords) if (words.has(w)) shared += 1;
    return shared > 0 ? shared / queryWords.size : null;
  });
  const vectorRanks = competitionRanks(similarity);
  const keywordRanks = competitionRanks(overlap);
  return items
    .map((item, i) => {
      const vr = vectorRanks[i] ?? null;
      const kr = keywordRanks[i] ?? null;
      if (vr === null && kr === null) return null;
      return { item, score: (vr === null ? 0 : 1 / (RRF_K + vr)) + (kr === null ? 0 : 1 / (RRF_K + kr)) };
    })
    .filter((entry): entry is { item: T; score: number } => entry !== null)
    .sort((a, b) => b.score - a.score);
}

interface StoredFact extends MemoryFact {
  embedding: readonly number[] | null;
  embeddingModel: string | null;
}

interface StoredChunk extends KnowledgeChunk {
  embedding: readonly number[] | null;
  embeddingModel: string | null;
}

interface TenantPartition {
  facts: StoredFact[];
  documents: KnowledgeDocument[];
  chunks: StoredChunk[];
}

function toFact({ embedding, embeddingModel, ...fact }: StoredFact): MemoryFact {
  return { ...fact, hasEmbedding: embedding !== null && embeddingModel !== null };
}

function toChunk({ embedding: _embedding, embeddingModel: _model, ...chunk }: StoredChunk): KnowledgeChunk {
  return chunk;
}

/**
 * In-process store for tests. Data is held per tenant partition, so a
 * method can only ever see the partition of the context it was given.
 */
export class InMemoryTenantMemoryRepository implements TenantMemoryRepository {
  private readonly partitions = new Map<string, TenantPartition>();

  private partition(ctx: TenantContext): TenantPartition {
    let found = this.partitions.get(ctx.tenantId);
    if (!found) {
      found = { facts: [], documents: [], chunks: [] };
      this.partitions.set(ctx.tenantId, found);
    }
    return found;
  }

  async rememberFact(ctx: TenantContext, input: RememberFactInput, now = new Date()): Promise<RememberFactResult> {
    const prepared = prepareFactForStorage(input);
    const store = this.partition(ctx);
    const subjectKey = prepared?.subject.toLowerCase();
    const current = store.facts.filter((f) => f.subject.toLowerCase() === subjectKey && isCurrentFact(f, now));
    const plan = planFactWrite(prepared, current.map(toFact), now);

    if (plan.kind === "reject") return { outcome: "rejected", fact: null, redactedKinds: [] };

    if (plan.kind === "confirm") {
      const index = store.facts.findIndex((f) => f.id === plan.factId);
      const existing = store.facts[index];
      if (!existing) throw new RepositoryError("NOT_FOUND", "The fact to confirm no longer exists.");
      const updated: StoredFact = {
        ...existing,
        confirmations: plan.confirmations,
        lastConfirmedAt: plan.lastConfirmedAt,
        expiresAt: plan.expiresAt,
        updatedAt: now.toISOString(),
      };
      store.facts[index] = updated;
      return { outcome: "confirmed", fact: toFact(updated), redactedKinds: prepared?.redactedKinds ?? [] };
    }

    const stamp = now.toISOString();
    const created: StoredFact = {
      id: crypto.randomUUID(),
      tenantId: ctx.tenantId,
      subject: plan.prepared.subject,
      category: plan.prepared.category,
      fact: plan.prepared.fact,
      source: input.source,
      sourceRef: input.sourceRef?.slice(0, MEMORY_LIMITS.sourceRefChars) ?? null,
      createdBy: ctx.actorUserId,
      confirmations: 1,
      firstSeenAt: stamp,
      lastConfirmedAt: stamp,
      expiresAt: plan.expiresAt,
      supersededBy: null,
      hasEmbedding: false,
      updatedAt: stamp,
      embedding: null,
      embeddingModel: null,
    };
    store.facts.push(created);
    if (plan.supersedes) {
      const old = store.facts.find((f) => f.id === plan.supersedes);
      if (old) {
        old.supersededBy = created.id;
        old.updatedAt = stamp;
      }
    }
    return {
      outcome: plan.supersedes ? "updated" : "created",
      fact: toFact(created),
      redactedKinds: plan.prepared.redactedKinds,
    };
  }

  async listFacts(ctx: TenantContext, options: FactListOptions = {}, now = new Date()): Promise<MemoryFact[]> {
    const subject = options.subject?.trim().toLowerCase();
    const text = options.factContains?.trim().toLowerCase();
    const offset = Math.max(0, Math.floor(options.offset ?? 0));
    return this.partition(ctx)
      .facts.filter((f) => {
        if (!isCurrentFact(f, now) || (text && !f.fact.toLowerCase().includes(text))) return false;
        if (!subject) return true;
        const name = f.subject.toLowerCase();
        if (options.subjectMatch === "first") return name.startsWith(subject + " ");
        if (options.subjectMatch === "contains") return name.includes(subject);
        return name === subject;
      })
      .sort((a, b) => b.lastConfirmedAt.localeCompare(a.lastConfirmedAt) || a.id.localeCompare(b.id))
      .slice(offset, offset + clampLimit(options.limit, 100, 500))
      .map(toFact);
  }

  async forgetFact(ctx: TenantContext, factId: string): Promise<boolean> {
    const store = this.partition(ctx);
    const before = store.facts.length;
    // Forget the entire revision chain so an older version cannot become current again.
    const removed = new Set([factId]);
    for (let i = store.facts.length - 1; i >= 0; i--) {
      const fact = store.facts[i]!;
      if (fact.supersededBy && removed.has(fact.supersededBy)) removed.add(fact.id);
    }
    store.facts = store.facts.filter((f) => !removed.has(f.id));
    return store.facts.length < before;
  }

  async setFactEmbedding(ctx: TenantContext, factId: string, embedding: readonly number[], model: string): Promise<void> {
    assertEmbedding(embedding);
    const fact = this.partition(ctx).facts.find((f) => f.id === factId);
    if (!fact) throw new RepositoryError("NOT_FOUND", "No such fact in this tenant.");
    fact.embedding = [...embedding];
    fact.embeddingModel = model;
    fact.hasEmbedding = true;
  }

  async searchFacts(ctx: TenantContext, input: FactSearchInput, now = new Date()): Promise<MemoryFactHit[]> {
    if (input.queryEmbedding) assertEmbedding(input.queryEmbedding);
    const subject = input.subject?.trim().toLowerCase();
    const candidates = this.partition(ctx).facts.filter(
      (f) => isCurrentFact(f, now) && (!subject || f.subject.toLowerCase() === subject || f.subject === "General"),
    );
    return fuseRanks(
      candidates,
      (f) => `${f.subject} ${f.category} ${f.fact}`,
      (f) => f.embedding,
      input.queryText,
      input.queryEmbedding ?? null,
    )
      .slice(0, clampLimit(input.limit, 6, 20))
      .map(({ item, score }) => ({
        id: item.id,
        subject: item.subject,
        category: item.category,
        fact: item.fact,
        source: item.source,
        confirmations: item.confirmations,
        lastConfirmedAt: item.lastConfirmedAt,
        score,
      }));
  }

  async addDocument(ctx: TenantContext, input: AddDocumentInput): Promise<AddDocumentResult> {
    const title = cleanTitle(input.title);
    const drafts = chunkDocumentPages(input.pages);
    if (drafts.length === 0) throw new RepositoryError("INVALID_STATE", "The document has no text.");
    const store = this.partition(ctx);
    const contentHash = await hashPages(input.pages);

    const existing = store.documents.find((d) => d.contentHash === contentHash);
    if (existing) {
      return {
        document: existing,
        chunks: store.chunks.filter((c) => c.documentId === existing.id).map(toChunk),
        deduplicated: true,
      };
    }

    const document: KnowledgeDocument = {
      id: crypto.randomUUID(),
      tenantId: ctx.tenantId,
      title,
      mimeType: input.mimeType?.trim() || "text/plain",
      pageCount: input.pages.length,
      contentHash,
      uploadedBy: ctx.actorUserId,
      createdAt: new Date().toISOString(),
    };
    store.documents.push(document);
    const chunks: StoredChunk[] = drafts.map((d) => ({
      id: crypto.randomUUID(),
      tenantId: ctx.tenantId,
      documentId: document.id,
      ...d,
      embedding: null,
      embeddingModel: null,
    }));
    store.chunks.push(...chunks);
    return { document, chunks: chunks.map(toChunk), deduplicated: false };
  }

  async setChunkEmbeddings(
    ctx: TenantContext,
    items: ReadonlyArray<{ chunkId: string; embedding: readonly number[] }>,
    model: string,
  ): Promise<void> {
    const store = this.partition(ctx);
    for (const item of items) assertEmbedding(item.embedding);
    for (const item of items) {
      const chunk = store.chunks.find((c) => c.id === item.chunkId);
      if (!chunk) throw new RepositoryError("NOT_FOUND", "No such chunk in this tenant.");
      chunk.embedding = [...item.embedding];
      chunk.embeddingModel = model;
    }
  }

  async searchChunks(ctx: TenantContext, input: ChunkSearchInput): Promise<KnowledgeChunkHit[]> {
    if (input.queryEmbedding) assertEmbedding(input.queryEmbedding);
    const store = this.partition(ctx);
    const titles = new Map(store.documents.map((d) => [d.id, d.title]));
    const candidates = store.chunks.filter((c) => !input.documentId || c.documentId === input.documentId);
    return fuseRanks(
      candidates,
      (c) => `${c.heading ?? ""} ${c.content}`,
      (c) => c.embedding,
      input.queryText,
      input.queryEmbedding ?? null,
    )
      .slice(0, clampLimit(input.limit, 3, 10))
      .map(({ item, score }) => ({
        id: item.id,
        documentId: item.documentId,
        documentTitle: titles.get(item.documentId) ?? "",
        pageNumber: item.pageNumber,
        chunkIndex: item.chunkIndex,
        heading: item.heading,
        content: item.content,
        tokenEstimate: item.tokenEstimate,
        score,
      }));
  }

  async getDocumentPage(ctx: TenantContext, documentId: string, pageNumber: number): Promise<KnowledgeChunk[]> {
    return this.partition(ctx)
      .chunks.filter((c) => c.documentId === documentId && c.pageNumber === pageNumber)
      .sort((a, b) => a.chunkIndex - b.chunkIndex)
      .map(toChunk);
  }
}

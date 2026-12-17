import type { SupabaseClient } from "@supabase/supabase-js";
import {
  chunkDocumentPages,
  MEMORY_LIMITS,
  prepareFactForStorage,
  type KnowledgeChunk,
  type KnowledgeChunkHit,
  type KnowledgeDocument,
  type MemoryFact,
  type MemoryFactHit,
  type MemoryFactSource,
  type TenantContext,
} from "@cecortex/domain";
import { RepositoryError } from "./repository.js";
import {
  assertEmbedding,
  clampLimit,
  cleanTitle,
  hashPages,
  planFactWrite,
  type AddDocumentInput,
  type AddDocumentResult,
  type ChunkSearchInput,
  type FactSearchInput,
  type FactListOptions,
  type RememberFactInput,
  type RememberFactResult,
  type TenantMemoryRepository,
} from "./tenant-memory-repository.js";

/**
 * - "user": the client carries a signed-in user's JWT. RLS confines every row to the active
 *   tenant in the JWT, and search goes through match_* functions that take no tenant id.
 * - "service": the client uses the service role (RLS bypassed). Every query is filtered by the
 *   context's tenant, which server code resolved itself, and search uses match_*_service.
 */
export type SupabaseMemoryMode = "user" | "service";

const FACT_COLUMNS =
  "id, tenant_id, subject, category, fact, source, source_ref, created_by, confirmations, first_seen_at, last_confirmed_at, expires_at, superseded_by, embedding_model, updated_at";
const CHUNK_COLUMNS = "id, tenant_id, document_id, chunk_index, page_number, heading, content, token_estimate";
const DOCUMENT_COLUMNS = "id, tenant_id, title, mime_type, page_count, content_hash, uploaded_by, created_at";
const CHUNK_INSERT_BATCH = 500;
// Keep the final deletion in a single bounded PostgREST request, even for branching histories.
const MAX_FORGET_IDS = 64;

function fail(error: { code?: string; message: string }): never {
  if (error.code === "42501") throw new RepositoryError("FORBIDDEN", error.message);
  if (error.code === "23505") throw new RepositoryError("CONFLICT", error.message);
  if (error.code?.startsWith("08")) throw new RepositoryError("TRANSIENT", error.message, true);
  throw new RepositoryError("INTERNAL", error.message);
}

/** pgvector's text form; PostgREST passes it through to the vector column or parameter. */
function toVectorLiteral(embedding: readonly number[]): string {
  assertEmbedding(embedding);
  return `[${embedding.join(",")}]`;
}

/** Escapes LIKE wildcards so a subject matches itself and nothing else. */
function exactILike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function mapFact(row: Record<string, unknown>): MemoryFact {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    subject: String(row.subject),
    category: String(row.category),
    fact: String(row.fact),
    source: row.source as MemoryFactSource,
    sourceRef: row.source_ref ? String(row.source_ref) : null,
    createdBy: row.created_by ? String(row.created_by) : null,
    confirmations: Number(row.confirmations),
    firstSeenAt: String(row.first_seen_at),
    lastConfirmedAt: String(row.last_confirmed_at),
    expiresAt: row.expires_at ? String(row.expires_at) : null,
    supersededBy: row.superseded_by ? String(row.superseded_by) : null,
    hasEmbedding: row.embedding_model !== null && row.embedding_model !== undefined,
    updatedAt: String(row.updated_at),
  };
}

function mapDocument(row: Record<string, unknown>): KnowledgeDocument {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    title: String(row.title),
    mimeType: String(row.mime_type),
    pageCount: Number(row.page_count),
    contentHash: String(row.content_hash),
    uploadedBy: row.uploaded_by ? String(row.uploaded_by) : null,
    createdAt: String(row.created_at),
  };
}

function mapChunk(row: Record<string, unknown>): KnowledgeChunk {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    documentId: String(row.document_id),
    chunkIndex: Number(row.chunk_index),
    pageNumber: Number(row.page_number),
    heading: row.heading ? String(row.heading) : null,
    content: String(row.content),
    tokenEstimate: Number(row.token_estimate),
  };
}

export class SupabaseTenantMemoryRepository implements TenantMemoryRepository {
  constructor(
    private readonly client: SupabaseClient,
    private readonly mode: SupabaseMemoryMode,
  ) {}

  private async currentFacts(ctx: TenantContext, subject: string, now: Date): Promise<MemoryFact[]> {
    const { data, error } = await this.client
      .from("memory_facts")
      .select(FACT_COLUMNS)
      .eq("tenant_id", ctx.tenantId)
      .ilike("subject", exactILike(subject))
      .is("superseded_by", null)
      .or(`expires_at.is.null,expires_at.gt.${now.toISOString()}`);
    if (error) fail(error);
    return (data ?? []).map((row) => mapFact(row as Record<string, unknown>));
  }

  async rememberFact(ctx: TenantContext, input: RememberFactInput, now = new Date()): Promise<RememberFactResult> {
    const prepared = prepareFactForStorage(input);
    const current = prepared ? await this.currentFacts(ctx, prepared.subject, now) : [];
    const plan = planFactWrite(prepared, current, now);

    if (plan.kind === "reject") return { outcome: "rejected", fact: null, redactedKinds: [] };

    if (plan.kind === "confirm") {
      const { data, error } = await this.client
        .from("memory_facts")
        .update({
          confirmations: plan.confirmations,
          last_confirmed_at: plan.lastConfirmedAt,
          expires_at: plan.expiresAt,
        })
        .eq("tenant_id", ctx.tenantId)
        .eq("id", plan.factId)
        .select(FACT_COLUMNS)
        .single();
      if (error) fail(error);
      return { outcome: "confirmed", fact: mapFact(data as Record<string, unknown>), redactedKinds: prepared?.redactedKinds ?? [] };
    }

    const { data, error } = await this.client
      .from("memory_facts")
      .insert({
        tenant_id: ctx.tenantId,
        subject: plan.prepared.subject,
        category: plan.prepared.category,
        fact: plan.prepared.fact,
        source: input.source,
        source_ref: input.sourceRef?.slice(0, MEMORY_LIMITS.sourceRefChars) ?? null,
        created_by: ctx.actorUserId,
        first_seen_at: now.toISOString(),
        last_confirmed_at: now.toISOString(),
        expires_at: plan.expiresAt,
      })
      .select(FACT_COLUMNS)
      .single();
    if (error) fail(error);
    const created = mapFact(data as Record<string, unknown>);

    if (plan.supersedes) {
      const { error: supersedeError } = await this.client
        .from("memory_facts")
        .update({ superseded_by: created.id })
        .eq("tenant_id", ctx.tenantId)
        .eq("id", plan.supersedes);
      if (supersedeError) fail(supersedeError);
    }
    return { outcome: plan.supersedes ? "updated" : "created", fact: created, redactedKinds: plan.prepared.redactedKinds };
  }

  async listFacts(ctx: TenantContext, options: FactListOptions = {}, now = new Date()): Promise<MemoryFact[]> {
    let query = this.client
      .from("memory_facts")
      .select(FACT_COLUMNS)
      .eq("tenant_id", ctx.tenantId)
      .is("superseded_by", null)
      .or(`expires_at.is.null,expires_at.gt.${now.toISOString()}`);
    const subject = options.subject?.trim();
    if (subject) {
      const name = exactILike(subject);
      const pattern = options.subjectMatch === "first" ? name + " %"
        : options.subjectMatch === "contains" ? "%" + name + "%" : name;
      query = query.ilike("subject", pattern);
    }
    const text = options.factContains?.trim();
    if (text) query = query.ilike("fact", "%" + exactILike(text) + "%");
    const offset = Math.max(0, Math.floor(options.offset ?? 0));
    const { data, error } = await query
      .order("last_confirmed_at", { ascending: false })
      .order("id", { ascending: true })
      .range(offset, offset + clampLimit(options.limit, 100, 500) - 1);
    if (error) fail(error);
    return (data ?? []).map((row) => mapFact(row as Record<string, unknown>));
  }

  private async predecessorIds(ctx: TenantContext, targets: string[]): Promise<string[]> {
    const { data, count, error } = await this.client
      .from("memory_facts")
      .select("id", { count: "exact" })
      .eq("tenant_id", ctx.tenantId)
      .in("superseded_by", targets)
      .limit(MAX_FORGET_IDS);
    if (error) fail(error);
    // A server-side row limit can truncate even a small request. Never delete a partial history.
    if (!data || count !== data.length) {
      throw new RepositoryError("INVALID_STATE", "Could not verify all memory revisions.");
    }
    return data.map((row) => String(row.id));
  }

  async forgetFact(ctx: TenantContext, factId: string): Promise<boolean> {
    // Older installations use ON DELETE SET NULL. Deleting just the latest
    // revision there would make its previous value visible again.
    const root = factId.toLowerCase();
    const ids = new Set([root]);
    let frontier = [root];
    while (frontier.length) {
      frontier = await this.predecessorIds(ctx, frontier);
      for (const id of frontier) {
        if (ids.has(id) || ids.size >= MAX_FORGET_IDS) {
          throw new RepositoryError("INVALID_STATE", "Could not verify all memory revisions.");
        }
        ids.add(id);
      }
    }

    if (ids.size > 1) {
      // Recheck every link together before deleting. Only the database's
      // cascading constraint can also protect against a concurrent final write.
      const previous = await this.predecessorIds(ctx, [...ids]);
      if (previous.length !== ids.size - 1 || previous.some((id) => id === root || !ids.has(id))) {
        throw new RepositoryError("CONFLICT", "Memory revisions changed. Try again.");
      }
    }

    const deletion = this.client.from("memory_facts").delete().eq("tenant_id", ctx.tenantId);
    const { data, error } = await (ids.size === 1 ? deletion.eq("id", root) : deletion.in("id", [...ids])).select("id");
    if (error) fail(error);
    return (data ?? []).some((row) => row.id === root);
  }

  async setFactEmbedding(ctx: TenantContext, factId: string, embedding: readonly number[], model: string): Promise<void> {
    const { data, error } = await this.client
      .from("memory_facts")
      .update({ embedding: toVectorLiteral(embedding), embedding_model: model })
      .eq("tenant_id", ctx.tenantId)
      .eq("id", factId)
      .select("id");
    if (error) fail(error);
    if ((data ?? []).length === 0) throw new RepositoryError("NOT_FOUND", "No such fact in this tenant.");
  }

  async searchFacts(ctx: TenantContext, input: FactSearchInput): Promise<MemoryFactHit[]> {
    const params = {
      p_query_text: input.queryText,
      p_query_embedding: input.queryEmbedding ? toVectorLiteral(input.queryEmbedding) : null,
      p_subject: input.subject?.trim() || null,
      p_limit: clampLimit(input.limit, 6, 20),
    };
    const { data, error } =
      this.mode === "user"
        ? await this.client.rpc("match_memory_facts", params)
        : await this.client.rpc("match_memory_facts_service", { p_tenant_id: ctx.tenantId, ...params });
    if (error) fail(error);
    return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      id: String(row.id),
      subject: String(row.subject),
      category: String(row.category),
      fact: String(row.fact),
      source: row.source as MemoryFactSource,
      confirmations: Number(row.confirmations),
      lastConfirmedAt: String(row.last_confirmed_at),
      score: Number(row.score),
    }));
  }

  async addDocument(ctx: TenantContext, input: AddDocumentInput): Promise<AddDocumentResult> {
    const title = cleanTitle(input.title);
    const drafts = chunkDocumentPages(input.pages);
    if (drafts.length === 0) throw new RepositoryError("INVALID_STATE", "The document has no text.");
    const contentHash = await hashPages(input.pages);

    const { data: existing, error: existingError } = await this.client
      .from("knowledge_documents")
      .select(DOCUMENT_COLUMNS)
      .eq("tenant_id", ctx.tenantId)
      .eq("content_hash", contentHash)
      .maybeSingle();
    if (existingError) fail(existingError);
    if (existing) {
      const document = mapDocument(existing as Record<string, unknown>);
      const { data: chunks, error } = await this.client
        .from("knowledge_chunks")
        .select(CHUNK_COLUMNS)
        .eq("tenant_id", ctx.tenantId)
        .eq("document_id", document.id)
        .order("chunk_index", { ascending: true });
      if (error) fail(error);
      return { document, chunks: (chunks ?? []).map((row) => mapChunk(row as Record<string, unknown>)), deduplicated: true };
    }

    const { data: inserted, error: insertError } = await this.client
      .from("knowledge_documents")
      .insert({
        tenant_id: ctx.tenantId,
        title,
        mime_type: input.mimeType?.trim() || "text/plain",
        page_count: input.pages.length,
        content_hash: contentHash,
        uploaded_by: ctx.actorUserId,
      })
      .select(DOCUMENT_COLUMNS)
      .single();
    if (insertError) fail(insertError);
    const document = mapDocument(inserted as Record<string, unknown>);

    const chunks: KnowledgeChunk[] = [];
    for (let start = 0; start < drafts.length; start += CHUNK_INSERT_BATCH) {
      const batch = drafts.slice(start, start + CHUNK_INSERT_BATCH).map((d) => ({
        tenant_id: ctx.tenantId,
        document_id: document.id,
        chunk_index: d.chunkIndex,
        page_number: d.pageNumber,
        heading: d.heading,
        content: d.content,
        token_estimate: d.tokenEstimate,
      }));
      const { data, error } = await this.client.from("knowledge_chunks").insert(batch).select(CHUNK_COLUMNS);
      if (error) {
        // Remove the half-written document so a retry is not mistaken for a duplicate upload.
        await this.client.from("knowledge_documents").delete().eq("tenant_id", ctx.tenantId).eq("id", document.id);
        fail(error);
      }
      chunks.push(...(data ?? []).map((row) => mapChunk(row as Record<string, unknown>)));
    }
    chunks.sort((a, b) => a.chunkIndex - b.chunkIndex);
    return { document, chunks, deduplicated: false };
  }

  async setChunkEmbeddings(
    ctx: TenantContext,
    items: ReadonlyArray<{ chunkId: string; embedding: readonly number[] }>,
    model: string,
  ): Promise<void> {
    const literals = items.map((item) => ({ chunkId: item.chunkId, vector: toVectorLiteral(item.embedding) }));
    for (const item of literals) {
      const { data, error } = await this.client
        .from("knowledge_chunks")
        .update({ embedding: item.vector, embedding_model: model })
        .eq("tenant_id", ctx.tenantId)
        .eq("id", item.chunkId)
        .select("id");
      if (error) fail(error);
      if ((data ?? []).length === 0) throw new RepositoryError("NOT_FOUND", "No such chunk in this tenant.");
    }
  }

  async searchChunks(ctx: TenantContext, input: ChunkSearchInput): Promise<KnowledgeChunkHit[]> {
    const params = {
      p_query_text: input.queryText,
      p_query_embedding: input.queryEmbedding ? toVectorLiteral(input.queryEmbedding) : null,
      p_document_id: input.documentId ?? null,
      p_limit: clampLimit(input.limit, 3, 10),
    };
    const { data, error } =
      this.mode === "user"
        ? await this.client.rpc("match_knowledge_chunks", params)
        : await this.client.rpc("match_knowledge_chunks_service", { p_tenant_id: ctx.tenantId, ...params });
    if (error) fail(error);
    return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      id: String(row.id),
      documentId: String(row.document_id),
      documentTitle: String(row.document_title),
      pageNumber: Number(row.page_number),
      chunkIndex: Number(row.chunk_index),
      heading: row.heading ? String(row.heading) : null,
      content: String(row.content),
      tokenEstimate: Number(row.token_estimate),
      score: Number(row.score),
    }));
  }

  async getDocumentPage(ctx: TenantContext, documentId: string, pageNumber: number): Promise<KnowledgeChunk[]> {
    if (!Number.isInteger(pageNumber) || pageNumber < 1) return [];
    const { data, error } = await this.client
      .from("knowledge_chunks")
      .select(CHUNK_COLUMNS)
      .eq("tenant_id", ctx.tenantId)
      .eq("document_id", documentId)
      .eq("page_number", pageNumber)
      .order("chunk_index", { ascending: true });
    if (error) fail(error);
    return (data ?? []).map((row) => mapChunk(row as Record<string, unknown>));
  }
}

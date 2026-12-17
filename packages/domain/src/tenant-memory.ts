import { estimateContextTokens } from "./cece-context.js";
import { redactSensitive } from "./heard-speech.js";
import type { TenantMembership } from "./tenant-schemas.js";

/**
 * Durable tenant memory and uploaded knowledge (docs/CONTEXT_MEMORY.md sections 3, 5 and 6).
 * Storage lives in @cecortex/db; this module holds the rules every store must apply:
 * which tenant is acting, what text may be stored, when a fact expires, and how a document
 * is cut into page-sized chunks.
 */

declare const tenantContextBrand: unique symbol;

/**
 * The tenant a request acts for. It can only be made from an active membership, which
 * server code obtains from its own auth (a verified session or the event's integration),
 * so a tenant id taken from a request body or a model reply cannot become one.
 */
export interface TenantContext {
  readonly tenantId: string;
  readonly actorUserId: string | null;
  readonly [tenantContextBrand]: true;
}

export class TenantContextError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TenantContextError";
  }
}

export function tenantContextFromMembership(
  membership: Pick<TenantMembership, "tenantId" | "userId" | "status">,
): TenantContext {
  if (membership.status !== "active") {
    throw new TenantContextError("Only an active membership can act for a tenant.");
  }
  if (!membership.tenantId.trim() || !membership.userId.trim()) {
    throw new TenantContextError("A membership without a tenant or user cannot act for a tenant.");
  }
  return { tenantId: membership.tenantId, actorUserId: membership.userId } as TenantContext;
}

/**
 * For background work with no signed-in user, such as processing a webhook event: the tenant
 * comes from the stored event or integration row, which server code read itself.
 */
export function tenantContextForSystem(resolvedTenantId: string): TenantContext {
  if (!resolvedTenantId.trim()) {
    throw new TenantContextError("A system task needs the tenant it resolved from stored data.");
  }
  return { tenantId: resolvedTenantId, actorUserId: null } as TenantContext;
}

export const MEMORY_FACT_SOURCES = ["user_said", "assistant_inferred", "document", "event", "seed"] as const;
export type MemoryFactSource = (typeof MEMORY_FACT_SOURCES)[number];

export interface MemoryFact {
  id: string;
  tenantId: string;
  subject: string;
  category: string;
  fact: string;
  source: MemoryFactSource;
  sourceRef: string | null;
  createdBy: string | null;
  confirmations: number;
  firstSeenAt: string;
  lastConfirmedAt: string;
  expiresAt: string | null;
  supersededBy: string | null;
  hasEmbedding: boolean;
  updatedAt: string;
}

/** A fact returned by search: what a turn needs, with its fused relevance score. */
export interface MemoryFactHit {
  id: string;
  subject: string;
  category: string;
  fact: string;
  source: MemoryFactSource;
  confirmations: number;
  lastConfirmedAt: string;
  score: number;
}

export interface KnowledgeDocument {
  id: string;
  tenantId: string;
  title: string;
  mimeType: string;
  pageCount: number;
  contentHash: string;
  uploadedBy: string | null;
  createdAt: string;
}

export interface KnowledgeChunk {
  id: string;
  tenantId: string;
  documentId: string;
  chunkIndex: number;
  pageNumber: number;
  heading: string | null;
  content: string;
  tokenEstimate: number;
}

/** A chunk returned by search, with the document title and page so a reply can cite it. */
export interface KnowledgeChunkHit {
  id: string;
  documentId: string;
  documentTitle: string;
  pageNumber: number;
  chunkIndex: number;
  heading: string | null;
  content: string;
  tokenEstimate: number;
  score: number;
}

/** Column limits from supabase/migrations/20261209000100_tenant_memory_and_knowledge.sql. */
export const MEMORY_LIMITS = {
  subjectChars: 120,
  factChars: 1000,
  sourceRefChars: 200,
  titleChars: 200,
  headingChars: 200,
  chunkChars: 8000,
  maxPages: 5000,
} as const;

export const GENERAL_SUBJECT = "General";

/** Workers AI @cf/baai/bge-base-en-v1.5; the vector columns in the migration have this size. */
export const MEMORY_EMBEDDING_DIMENSIONS = 768;

export interface PreparedFact {
  subject: string;
  category: string;
  fact: string;
  /** Kinds of private detail removed, for the audit log. */
  redactedKinds: string[];
}

function collapse(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * Cleans a fact before it is stored or embedded: private details are censored first, then
 * whitespace is collapsed and each field is cut to its column limit. Returns null when
 * nothing worth storing is left.
 */
export function prepareFactForStorage(input: {
  subject?: string | null;
  category?: string | null;
  fact: string;
}): PreparedFact | null {
  const factScan = redactSensitive(collapse(input.fact));
  const subjectScan = redactSensitive(collapse(input.subject ?? ""));
  const fact = factScan.redacted.slice(0, MEMORY_LIMITS.factChars).trim();
  if (!fact || /^(?:\[[^\]]+\]\s*)+$/.test(fact)) return null;

  const category = (input.category ?? "")
    .toLowerCase()
    .replace(/[^a-z_]/g, "")
    .replace(/^_+/, "")
    .slice(0, 40);

  const redactedKinds = [...new Set([...factScan.kinds, ...subjectScan.kinds])];
  return {
    subject: subjectScan.redacted.slice(0, MEMORY_LIMITS.subjectChars).trim() || GENERAL_SUBJECT,
    category: category || "note",
    fact,
    redactedKinds,
  };
}

/** Days a timeline fact stays usable after it was last confirmed. */
export const TIMELINE_FACT_TTL_DAYS = 30;

/** When a fact stops being retrieved: timeline facts lapse unless reconfirmed; others do not. */
export function factExpiry(category: string, lastConfirmedAt: Date): Date | null {
  if (category !== "timeline") return null;
  return new Date(lastConfirmedAt.getTime() + TIMELINE_FACT_TTL_DAYS * 24 * 60 * 60 * 1000);
}

export interface DocumentChunkDraft {
  chunkIndex: number;
  pageNumber: number;
  heading: string | null;
  content: string;
  tokenEstimate: number;
}

export interface ChunkingOptions {
  /** Upper bound for one chunk, in estimated tokens. */
  targetTokens?: number;
  /** Words repeated at the start of the next chunk on the same page, so a sentence cut in two is still found. */
  overlapWords?: number;
}

const HEADING_LINE = /^(?:#{1,6}\s+)?([A-Z0-9][^.!?]{0,118})$/;

function headingOf(paragraph: string): string | null {
  const firstLine = paragraph.split("\n", 1)[0]?.trim() ?? "";
  if (!firstLine || firstLine.length > 120 || firstLine.split(/\s+/).length > 12) return null;
  const match = HEADING_LINE.exec(firstLine);
  return match?.[1]?.replace(/^#+\s*/, "").trim() || null;
}

/**
 * Cuts a document into chunks that never cross a page, so "page 42" maps to exact rows and a
 * question fetches one page's chunks instead of the document. Text is censored before it is
 * chunked. Each chunk carries the most recent heading seen, for context when it is shown alone.
 */
export function chunkDocumentPages(pages: readonly string[], options: ChunkingOptions = {}): DocumentChunkDraft[] {
  const targetTokens = Math.max(50, Math.floor(options.targetTokens ?? 400));
  const overlapWords = Math.max(0, Math.floor(options.overlapWords ?? 30));
  const maxChars = Math.min(targetTokens * 4, MEMORY_LIMITS.chunkChars);

  if (pages.length > MEMORY_LIMITS.maxPages) {
    throw new RangeError(`A document may have at most ${MEMORY_LIMITS.maxPages} pages.`);
  }

  const chunks: DocumentChunkDraft[] = [];
  let heading: string | null = null;

  pages.forEach((rawPage, pageIndex) => {
    const page = redactSensitive(rawPage.replace(/\r\n?/g, "\n")).redacted;
    const paragraphs = page
      .split(/\n\s*\n/)
      .map((p) => p.trim())
      .filter((p) => p.length > 0);

    let buffer: string[] = [];
    // Words added since the last flush; the overlap carried over does not count.
    let freshWords = 0;
    let bufferHeading = heading;

    const flush = () => {
      const content = collapse(buffer.join(" "));
      if (!content) return;
      chunks.push({
        chunkIndex: chunks.length,
        pageNumber: pageIndex + 1,
        heading: bufferHeading ? bufferHeading.slice(0, MEMORY_LIMITS.headingChars) : null,
        content,
        tokenEstimate: Math.max(1, estimateContextTokens(content)),
      });
      const words = content.split(" ");
      buffer = overlapWords > 0 && words.length > overlapWords ? [words.slice(-overlapWords).join(" ")] : [];
      freshWords = 0;
      bufferHeading = heading;
    };

    for (const paragraph of paragraphs) {
      heading = headingOf(paragraph) ?? heading;
      const words = collapse(paragraph).split(" ");
      for (const word of words) {
        const next = buffer.length > 0 ? `${buffer.join(" ")} ${word}` : word;
        if (next.length > maxChars && buffer.length > 0) flush();
        if (buffer.length === 0) bufferHeading = heading;
        buffer.push(word.slice(0, maxChars));
        freshWords += 1;
      }
    }
    if (freshWords > 0) flush();
    buffer = [];
  });

  return chunks;
}

# CeCortex agent implementation plan

17 December 2026 · Proposed work based on local source review. No production configuration or live connector health was verified.

## Starting point

Web chat already uses retrieval-augmented generation (RAG) when it supplies selected saved facts to the model. [Memory retrieval](../apps/web/src/lib/ceceClientMemory.ts) considers recent facts and searches older ones by text. [Chat](../apps/web/src/app/api/cece/chat/route.ts) can answer direct client questions locally and uses [fact selection](../packages/domain/src/cece-context.ts) for model turns. The [database](../supabase/migrations/20261209000100_tenant_memory_and_knowledge.sql) supports vector and text ranking. Chat currently supplies no query embedding.

Keep three paths. Resolve client identities, balances, permissions and dates from authoritative records. Retrieve relevant prose for questions about preferences or policies. Use permissioned tools for current provider data and actions. MCP is an optional protocol for connecting tools, independent of retrieval.

## Delivery order

Each phase is a separate reviewable change. Use synthetic fixtures, mocked providers and local database tests first. Keep each new capability disabled until its tests pass. Roll back by disabling that capability and retaining the existing chat and native connectors.

### 1. Verify input protection and establish a baseline

- Trace typed messages, speech transcripts, history, imports, tool results and future MCP requests through validation, redaction, storage and model calls. Document which providers receive audio before transcription. Extend [redactSensitive](../packages/domain/src/heard-speech.ts) where tests show gaps. Keep customer names and legitimate order references usable.
- Enforce size, type, membership, role and rate limits at each entry point. Reject malformed requests before spending credits. Treat imported content as untrusted throughout a run, including resumed steps. Preserve the outside-read restrictions in [turnOutcome](../apps/web/src/lib/chat/turnOutcome.ts). Decide separately whether public channels need content moderation and human escalation.
- Test labeled multiword passphrases (the current password rule masks only the first token), synthetic secrets in speech and history, ordinary invoice numbers, oversized bodies, revoked permissions and an email directing Cece to save a fact or send a message. Assert no unauthorized writes or raw content in logs.
- Record current retrieval accuracy, missed answers, wrong-client answers, p95 latency and per-turn cost on fixed fixtures. Include duplicate names, corrections, opt-outs, old facts beyond the recent window and unknown answers.

### 2. Pilot hybrid retrieval

- Start with business policies and FAQs approved by the owner. Keep encrypted leads, contacts and private owner records out of embeddings. Require explicit provider and data-handling approval before any external embedding call.
- Add an idempotent indexing job for redacted, versioned chunks with workspace, source, page, visibility and model version. Invalidate deleted, corrected or superseded content immediately. Recheck access at retrieval time.
- Combine text and vector results within the authorized workspace. Deduplicate, cap context, attach source references and quote retrieved text as data. Preserve exact client disambiguation before ranking. Fall back to keyword search on embedding failure and distinguish unavailable records from no matches.
- Compare against phase 1 on identical questions. Enable only if paraphrase recall improves within agreed latency and cost budgets, with zero cross-workspace, wrong-client or deleted-source disclosures in the suite. Otherwise retain text retrieval.

### 3. Unify tool execution and simplify Connections

- Wrap existing Gmail, Calendar, Facebook and Messenger tools in a registry describing input schema, read or write scope, prerequisites, approval and receipt handling. Reuse existing Google approvals. Preserve Messenger as read and draft only.
- In the workspace header keep Today, notifications and account access. Group desks behind a labeled workspace menu and put voice controls near the composer. Give Connections one entry with provider icons, text labels, granted capabilities, last verified check, reconnect and revoke. Show unknown status on failed reads.
- Test keyboard navigation, touch targets, narrow screens, missing scopes, expired credentials and owner versus member access. A hidden control must also be denied by the server.

### 4. Add an MCP client

- Pilot one approved read-only knowledge source through the registry. Bind credentials to the workspace and user, restrict destinations and tools, validate schemas, bound response size and time, and require review for changed capabilities.
- Treat tool descriptions and results as outside data. Never delegate permissions to the model. Test disconnect during a call, malformed responses, hostile text and workspace switching. Ship only when revocation stops subsequent reads and native tools still work offline.

### 5. Coordinate multi-step work

- Build on the existing model tool loop. Persist a bounded run with requester, workspace, step status, expiry, budget and receipt references. Show progress, cancellation and a review of exact recipients, content and dates.
- Recheck roles, opt-outs, record versions and account identity before execution. Bind single-use approval to the exact proposed write. Expire it on edits. Reconcile uncertain outcomes before retrying and surface unresolved outcomes for review.
- Test an inbox inquiry with two clients sharing a name. Ask for clarification, draft a reply, find openings and wait for approval. Simulate cancellation, a changed slot and a lost send response. Require no duplicate send or event and no success claim without confirmation.

### 6. Run background work safely

- Reuse scheduled reviews and the Worker queue. Start with an opt-in daily briefing and a follow-up draft queue. Deduplicate events, limit retries and spend, respect local time and quiet hours, and provide pause and run history. Keep external sends approval-gated.
- Test repeated webhooks, daylight-saving changes, an intervening reply, opt-out, revoked access, stale balances and unavailable sources. Show missing data explicitly and separate currencies.

### 7. Expose a limited MCP server if needed

- Confirm a real external client needs access. Begin with scoped read-only business summaries. Resolve membership on every request, enforce owner-only aggregates, audit access without payloads and support immediate revocation. Keep raw records and write tools unavailable.
- Verify isolation between two workspaces, expired grants, denied tools and quotas. Disable this endpoint independently from outbound MCP connections.

## Release evidence

Run package builds for changed shared modules, then pnpm typecheck and pnpm test. Before a pilot, obtain approval for any migration, live data, provider cost or deployment. Use a designated test workspace to verify provider scopes, delivery receipts, revocation and rollback. Record which checks used mocks and which reached providers. Expand one capability at a time.

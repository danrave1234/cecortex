# Cece chat runtime

## Implementation plan

This slice of the [agent roadmap](AGENT_ROADMAP.md) covers one supervised chat turn. The HTTP route owns access, workspace selection, local answers, usage, approval, persistence and speech.

1. Check the actual request size, JSON shape and message length before retrieval. Redact labeled passphrases and other sensitive values. Keep the current precedence for board questions, quick replies, client recall and local rules.
2. Assemble context only when a model answer is needed. Keep rules and workspace settings in the stable prefix, then sanitized history, relevant facts, notes, linked pages and the current message. Reuse exact client matching and keyword retrieval.
3. Move the loop into a runtime. Give the provider adapter one round per call. Bound round count and total tool calls, validate whole batches before dispatch, retain usage on failure, and stop on cancellation. Return the final answer and evidence to the route.
4. Offer only registered reads for the current permissions. Keep writes behind existing server approval and effect handlers. Carry outside-data restrictions across every round. Validate output before speech or side effects.
5. Add one optional MCP resource reader behind the same tool boundary. Bind it to a configured workspace and owner, require the private project, and never forward a prompt, customer identifier or model-selected destination. Default to disabled.
6. Exercise direct and model paths with local mocks. Cover denied calls, hostile content, cancellation, limits, stale configuration, private routing, redaction, receipts and usage. Rebuild shared packages and run repository checks.

This change introduces no external write capabilities. Semantic indexing, long-running jobs, a connections UI and serving MCP to other clients are separate roadmap items.

## Boundaries in the implementation

The [route](../apps/web/src/app/api/cece/chat/route.ts) handles identity and local answers. [Context assembly](../apps/web/src/lib/chat/agentContext.ts) runs only on the model path. The [controller](../apps/web/src/lib/chat/agentRuntime.ts) calls the [provider adapter](../apps/web/src/lib/chat/modelCall.ts) up to four times, with at most three tool rounds and eight reads in total. Usage accumulates across rounds, including attempts that end without a reply.

[Guardrails](../apps/web/src/lib/chat/guardrails.ts) reject bodies over 64,000 bytes and messages over 2,000 characters. The [gateway](../apps/web/src/lib/chat/toolGateway.ts) offers only authorized reads. The controller validates the full batch before dispatch. Cancellation stops subsequent rounds and is checked before effects. An already started native read can finish. Speech waits for the server's final decision. Pattern-based redaction can miss secrets and is not a general content classifier.

## Action presets and cost controls

Open `/connections` → **When Cece acts**. These are existing account-wide Google permissions, not a change to workspace roles. **Review first** turns off all three automatic actions. **Brave mode** enables immediate Gmail draft saves and private calendar events with a ten-second Undo window for direct requests. It explicitly turns off automatic sending. The individual switches allow custom choices, including separately opting into email sends. Switching back to a preset replaces custom choices. No new provider scopes or migrations are required. Guests, conditions, multiple Google proposals, client follow-ups and outside content still require review. The server still issues and verifies approvals. No change can recall an operation already executed.

Within one turn, equivalent reads reuse the original evidence; each call ID still receives a response. A batch with no new reads triggers an answer-only round. A new turn starts from scratch. Note retrieval evaluates overlapping passages across the latest 12 notes and returns at most four distinct excerpts, each with at most 300 body characters. Later passages retain the opening for context. This is lexical retrieval, not semantic search or a guarantee that every condition in the source was included. Use the original note for binding decisions.

Run the offline checks with `pnpm --filter @cecortex/domain build`, `pnpm typecheck`, `pnpm -r --workspace-concurrency=1 test` and `python -B apps/web/test/layout/brave_mode.py` (Playwright and Chrome).

## Optional owner reference

The [MCP client](../apps/web/src/lib/connections/mcpReference.ts) uses the [2026-07-28 Streamable HTTP protocol](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http) for a single fixed `resources/read` request. It accepts JSON or a finite event stream, one text resource of at most 6,000 characters, 48,000 response bytes and a five-second timeout. Servers requiring older session handshakes, tool discovery, interactive authorization or binary resources are outside this pilot.

Configure only on a trusted server with an approved destination and a scoped, read-only credential. The settings apply to one workspace and one owner per deployment.

| Server setting | Purpose |
| --- | --- |
| `CECE_MCP_TENANT_ID` | Resolved workspace UUID |
| `CECE_MCP_OWNER_ID` | Account UUID of the owner with memory management permission |
| `CECE_MCP_ENDPOINT` | Approved HTTPS endpoint on the default port, without embedded credentials, query or fragment. Redirects are refused. |
| `CECE_MCP_RESOURCE` | Exact resource URI, with no embedded credentials, query or fragment |
| `CECE_MCP_TOKEN` | Bearer credential for the approved resource only |

The owner must have access at the start of the turn and again at the read. When the reference is offered, chat requires the private AI project. Only the fixed resource request is sent to the MCP server. The private model receives the redacted reference as untrusted data. After this read the model gets no more tools. The existing outside-data rules block persistence, scheduling, outbound browser operations and automatic Google writes. A proposed Google write still requires review.

To disable the reference, remove the server settings, restart the service and revoke the resource credential. No database migration is needed. All connector tests use synthetic data and mocked transport. A live provider check remains separate.

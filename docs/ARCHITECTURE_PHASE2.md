# CeCortex — Phase 2 Event Infrastructure & Hybrid AI Router Architecture

Phase 2 delivers CeCortex's always-on cloud event backbone and a cost-disciplined, provider-independent **Hybrid Cloudflare Workers AI + OpenAI Model Router** designed to stretch an initial \$100 OpenAI API credit across hundreds of thousands of real-estate events.

## Hybrid Model Routing Strategy (`@cecortex/ai`)

1. **Stage 1 — Deterministic Rules (\$0 cost):**
   - Page echoes (`is_echo`), delivery/read receipts, and empty reactions are filtered deterministically before touching any AI model.
2. **Stage 2 — Cloudflare Workers AI Edge Triage (`env.AI` native binding):**
   - Default model: `@cf/meta/llama-3.1-8b-instruct` (runs on Cloudflare's GPU edge with 10,000 free neurons/day and low per-neuron pricing).
   - Classifies incoming events (`high_intent_inquiry`, `general_inquiry`, `appointment_change`, `time_sensitive_issue`, `routine_engagement`, `spam_or_noise`).
   - Routine engagement and spam are settled right at the edge—**zero OpenAI tokens spent**.
   - Semantic embeddings default to Cloudflare Workers AI (`@cf/baai/bge-base-en-v1.5`, 768 dims).
3. **Stage 3 — OpenAI Primary Reasoning & Reply Drafting:**
   - Default main model: `gpt-4.1-mini` (optional urgent escalation to `gpt-4.1` via `escalate_to_reasoning_on_urgent`).
   - Supports optional **Cloudflare AI Gateway** (`CF_AI_GATEWAY_BASE_URL` / `CF_AI_GATEWAY_ID`) for response caching, logging, and analytics.
   - **Automatic Failover:** If OpenAI returns a retryable `429`/`5xx`/timeout and `enable_workers_ai_fallback` is enabled, `@cecortex/ai` automatically fails over to Cloudflare Workers AI so offline inquiries never drop.
   - **Quota Hard-Stop Guard:** Checks Phase 1 `evaluateQuotaStatus` before paid model calls and records every inference idempotently into `usage_ledger`.

## Durable Cloud Event Lifecycle (`apps/api` + `supabase/`)

1. **Webhook Verification (`GET /webhooks/facebook`, `POST /webhooks/:provider`):**
   - `GET /webhooks/facebook` validates `hub.verify_token` in constant time and restricts `hub.challenge` to `[A-Za-z0-9._-]{1,128}` returned as `text/plain` with `X-Content-Type-Options: nosniff`.
   - `POST /webhooks/:provider` enforces a 64 KiB streaming body cap and verifies Meta's HMAC-SHA256 (`x-hub-signature-256`) over raw request bytes in constant time before JSON parsing. Custom webhooks use `POST /webhooks/custom/:integrationId` instead: each integration has its own signing secret (derived from `CUSTOM_WEBHOOK_SECRET` and the integration id), the signature in `x-cecortex-signature-256` covers `<x-cecortex-timestamp>.<raw body>` with a 5-minute window, and the tenant is taken from the integration row.
2. **Persist-Before-Ack & Deduplication:**
   - Normalized events (including Facebook Messenger `referral.post_id` and `ad_id` metadata) are written to `public.cloud_events` with `unique (tenant_id, provider, external_event_id)` before acknowledging `200 OK`.
   - Repeated deliveries return `deduplicated: true` without re-queuing.
3. **Cloudflare Queues Push Consumer (`queue(batch, env, ctx)`):**
   - Isolates each message in its own `try / catch`, calling `msg.ack()` or exponential-backoff `msg.retry({ delaySeconds })` per message so one failing event never retries sibling messages in the batch.
   - Exceeding `max_attempts` transitions the event to `dead_letter` and updates `tenant_integrations.consecutive_failures` (marking `degraded` at 3+ consecutive failures).
4. **Dead-Letter Replay & Scheduled Health Sweep (`scheduled`):**
   - Operators with `integrations:manage` can replay `failed` or `dead_letter` events via `POST /v1/tenants/:tenantId/events/:eventId/replay` (audited as `event.replayed`).
   - Cron sweep (`*/15 * * * *`) flags integrations with tokens expiring within 48 hours and re-enqueues retry-due events.

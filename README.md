# CeCortex

**Cece is your personal AI assistant.**

CeCortex is a cloud-first, multi-tenant AI assistant platform. It helps real estate agents and brokerages stay informed about their business by monitoring connected services, understanding events, remembering relevant context, and delivering useful proactive updates across mobile and desktop.

The initial market is international real estate professionals. The architecture should support other industries later without redesigning the core platform.

## Product principles

- Cloud-first: Cece continues working when a user's mobile or desktop app is closed or offline.
- Tenant-aware: each agent or brokerage has isolated data, integrations, memory, settings, branding, and users.
- Two-level learning: Cece learns from tenant-specific context while also benefiting from shared, general knowledge.
- Proactive, not noisy: surface important changes, group routine activity, and respect each user's notification preferences.
- Human-controlled: prepare actions and recommendations; require approval for consequential actions unless the tenant explicitly configures safe automation.
- Provider-independent: AI, speech, storage, and notification providers should be replaceable.
- Evidence-based: distinguish verified source data from AI interpretation, estimates, and assumptions.

## Read first

See [docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md) for the product logic, architecture, implementation phases, and operating principles.
See [docs/ARCHITECTURE_PHASE1.md](docs/ARCHITECTURE_PHASE1.md) for the Phase 1 foundation architecture, database/RLS design, and API endpoints.
See [docs/ARCHITECTURE_PHASE2.md](docs/ARCHITECTURE_PHASE2.md) for the Phase 2 cloud event pipeline and Hybrid Cloudflare Workers AI + OpenAI model router.

## Local development

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

## Initial product scope

1. Tenant and user workspaces.
2. Cloud event ingestion and durable processing.
3. Facebook Page and Messenger integration, subject to official platform permissions.
4. Real-estate property and lead context.
5. AI inquiry understanding, lead matching, summaries, and suggested replies.
6. Persistent notifications delivered to mobile and desktop.
7. Tenant-specific memory and shared general knowledge.
8. Configurable assistant identity, voice, and white-label branding.

## Suggested initial technology direction

- Web dashboard: Next.js, deployed on Vercel.
- API and event processing: Cloudflare Workers, Queues, and Workflows where appropriate.
- Database and authentication: Supabase PostgreSQL and Auth.
- File storage: Cloudflare R2.
- AI: provider-independent hybrid model routing — Cloudflare Workers AI (`@cf/meta/llama-3.1-8b-instruct` & `@cf/baai/bge-base-en-v1.5`) for edge triage, embeddings, and failover + OpenAI (`gpt-4.1-mini` / `gpt-4.1`) as the primary reasoning & reply-drafting engine.
- Voice: device-native TTS for routine alerts, with ElevenLabs and a self-hosted/open-source option behind a common interface.
- Mobile: React Native / Expo.
- Desktop: Tauri.

These are starting choices, not irreversible commitments. Validate current platform limits, integration permissions, and costs before production.

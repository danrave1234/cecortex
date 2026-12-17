# CeCortex

**Cece is your personal AI assistant.**

CeCortex is a cloud-first, multi-tenant AI assistant platform for any business. Each business gets its own workspace, and its assistant, Cece, learns what that business does, keeps track of what needs attention, remembers its customers, and handles what the owner approves, by voice on mobile and desktop.

Each workspace starts with no sample data and 25 free credits. One credit covers ₱1 of usage. Sign up at `/login` and request prepaid top-ups by email at [danravekeh123@gmail.com](mailto:danravekeh123@gmail.com). An admin applies the credits. There is no subscription or online checkout.

## Product principles

- Cloud-first: Cece continues working when a user's mobile or desktop app is closed or offline.
- Tenant-aware: each business has isolated data, integrations, memory, settings, branding, and users.
- Two-level learning: Cece learns from tenant-specific context while also benefiting from shared, general knowledge.
- Proactive, not noisy: surface important changes, group routine activity, and respect each user's notification preferences.
- Human-controlled: prepare actions and recommendations; require approval for consequential actions unless the tenant explicitly configures safe automation.
- Provider-independent: AI, speech, storage, and notification providers should be replaceable.
- Evidence-based: distinguish verified source data from AI interpretation, estimates, and assumptions.

## Read first

Agents and new contributors: start with [AGENTS.md](AGENTS.md), then [the site map](docs/SITE_MAP.md), which lists every page, route, module, table and setting.

See [the release checklist](docs/RELEASE_CHECKLIST.md) for the remaining launch checks, including data sharing, account email delivery and phone calls.

See [development priorities](docs/DEVELOPMENT_PRIORITIES.md) for the P0, P1 and P2 roadmap, the current scope of each integration and the remaining tests. The [initial implementation plan](docs/IMPLEMENTATION_PLAN.md) records the earlier product design.
See [docs/ARCHITECTURE_PHASE1.md](docs/ARCHITECTURE_PHASE1.md) for the Phase 1 foundation architecture, database/RLS design, and API endpoints.
See [docs/ARCHITECTURE_PHASE2.md](docs/ARCHITECTURE_PHASE2.md) for the Phase 2 cloud event pipeline and Hybrid Cloudflare Workers AI + OpenAI model router.
See [docs/NOTES.md](docs/NOTES.md) for decisions made since: how Cece speaks and listens, security, tenant isolation and sign-in.
See [docs/CONTEXT_MEMORY.md](docs/CONTEXT_MEMORY.md) for how her rules and memory are assembled to keep model cost flat.

## Local development

```bash
pnpm install
pnpm build
pnpm typecheck
pnpm test
pnpm --filter @cecortex/web dev     # web app on http://localhost:3000
```

Web app routes:

| Route | What it is |
| --- | --- |
| `/` | Homepage |
| `/login` | Sign in with email or username and password, Google, or Facebook |
| `/app` | Cece for the signed-in user's own workspace (`/app/setup` on first visit); the phone apps open it too |
| `/download` | Android download when a public build is available, plus phone browser instructions |
| `/admin` | Accounts, credits, usage, costs and the voice lab (admins only) |
| `/privacy`, `/terms`, `/data-deletion` | Privacy policy, terms of service and data deletion instructions |

Sign-in needs a Supabase project: set `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY` and, in production, `SITE_URL` (see `.env.example`). Without the first two, `/app` sends visitors to the homepage.

The mobile apps are a Capacitor shell in `apps/mobile`; see its README.

Logo and icons: `python docs/brand/make_logo.py` then `node docs/brand/export_logo.mjs` regenerates every icon, favicon and splash screen from the logo.

## Initial product scope

1. Tenant and user workspaces.
2. Cloud event ingestion and durable processing.
3. Facebook Page and Messenger integration, subject to official platform permissions.
4. Business-specific context: what each business sells, its customers and its open inquiries.
5. AI inquiry understanding, lead matching, summaries, and suggested replies.
6. Persistent notifications delivered to mobile and desktop.
7. Tenant-specific memory and shared general knowledge.
8. Configurable assistant identity, voice, and white-label branding.

## Suggested initial technology direction

- Web app: Next.js.
- API and event processing: Cloudflare Workers, Queues, and Workflows where appropriate.
- Database and authentication: Supabase PostgreSQL and Auth.
- File storage: Cloudflare R2.
- AI: provider-independent hybrid model routing — Cloudflare Workers AI (`@cf/meta/llama-3.1-8b-instruct` & `@cf/baai/bge-base-en-v1.5`) for edge triage, embeddings, and failover + OpenAI (`gpt-4.1-mini` / `gpt-4.1`) as the primary reasoning & reply-drafting engine.
- Voice: device-native TTS for routine alerts, with ElevenLabs and a self-hosted/open-source option behind a common interface.
- Mobile: Capacitor shell around the web app (`apps/mobile`).

These are starting choices, not irreversible commitments. Validate current platform limits, integration permissions, and costs before production.

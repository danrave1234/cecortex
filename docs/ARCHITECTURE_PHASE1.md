# CeCortex — Phase 1 Product Foundation Architecture

> **Historical.** Written for the first edition, which modelled a real-estate business with sample workspaces. CeCortex is now for any business and has no sample data; see `README.md` and `docs/NOTES.md` for how it works today.

This document describes the Phase 1 foundation implemented in this repository: multi-tenant isolation, authentication & RBAC, white-label branding, Cece assistant identity, proactive voice calling policy controls, usage accounting, and immutable audit logging.

## Monorepo Layout

- `supabase/`
  - `config.toml` — Supabase local project configuration (`private` schema is never exposed to PostgREST).
  - `migrations/20261208000100_phase1_foundation.sql` — Canonical PostgreSQL 17 schema, covering FK indexes, integrity triggers, `private` RLS predicate helpers, and `FORCE ROW LEVEL SECURITY` policies across all 10 tables.
  - `seed.sql` — Local development seed with an Independent Agent workspace and a Brokerage workspace.
- `packages/domain` (`@cecortex/domain`)
  - Shared Zod schemas, RBAC permission resolver & role hierarchy guards, white-label CSS theme variable mapper, deterministic **Proactive Voice Calling** eligibility engine (urgency thresholds, timezone-aware quiet hours including overnight spans, cooldowns, allowed categories, verbal confirmation vs pre-authorized call actions), monthly usage quota & hard-stop evaluator, and audit log schemas.
- `packages/db` (`@cecortex/db`)
  - `FoundationRepository` interface, seeded transactional `MemoryFoundationRepository`, production `SupabaseFoundationRepository`, and a real PostgreSQL 17 (`@electric-sql/pglite`) migration & RLS security test suite.
- `apps/api` (`@cecortex/api`)
  - Cloudflare Worker foundation API (`wrangler.jsonc`, Hono, Zod, Web Crypto timing-safe internal key comparison, per-request `x-request-id` correlation IDs, structured error responses, and automatic audit logging on mutations).
- `apps/web` (`@cecortex/web`)
  - Next.js App Router workspace foundation console demonstrating live white-label theming, Independent Agent vs Brokerage tenant switching, RBAC permissions, proactive voice calling simulation, token + voice-call-minute usage meters, and audit trail inspection.

## Database & Security Invariants

1. **Tenant isolation at the database layer:** Every table in `public` has `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY`. All policies target `TO authenticated` (never deprecated `auth.role()`) and wrap `auth.uid()` / `private.*` helpers in `(select ...)` for initPlan caching.
2. **Non-exposed `private` schema helpers:** `SECURITY DEFINER` membership helpers live in `private` (excluded from PostgREST `schemas`), enforce `set search_path = ''`, and always scope predicates to `(select auth.uid())`.
3. **Every foreign key is indexed:** Verified programmatically in `packages/db/test/rls-foundation.test.ts` against `pg_constraint` and `pg_index`.
4. **Domain integrity triggers:**
   - `private.enforce_last_owner()` prevents removing, suspending, or demoting the last active `owner` of a tenant (while still permitting `ON DELETE CASCADE` if the tenant itself is deleted).
   - `private.enforce_independent_agent_membership()` prevents inviting or adding a second member to an `independent_agent` workspace until upgraded to `brokerage`.
   - `private.prevent_append_only_mutation()` blocks `UPDATE` and individual `DELETE` on `audit_logs` and `usage_ledger`.
5. **Idempotent usage metering:** `usage_ledger` enforces `unique (tenant_id, idempotency_key)` so retried queue jobs never double-count AI tokens or voice call seconds.

## Phase 1 HTTP API Endpoints (`apps/api`)

| Method | Path | Purpose | Required Auth / Permission |
| --- | --- | --- | --- |
| `GET` | `/health` | Service health & correlation ID | Public |
| `POST` | `/v1/tenants` | Bootstrap tenant workspace (`independent_agent` or `brokerage`) | Authenticated user |
| `GET` | `/v1/tenants` | List active tenant workspaces for caller | Authenticated user |
| `GET` | `/v1/tenants/:tenantId` | Workspace overview, effective permissions & quota status | `tenant:read` |
| `GET` | `/v1/tenants/:tenantId/members` | List tenant members with profiles | `members:read` |
| `POST` | `/v1/tenants/:tenantId/invitations` | Create brokerage team invitation (stores SHA-256 token hash) | `members:manage` |
| `PATCH` | `/v1/tenants/:tenantId/members/:userId` | Update member role/status/permission overrides | `members:manage` + role hierarchy |
| `PATCH` | `/v1/tenants/:tenantId/branding` | Update white-label branding | `branding:manage` |
| `PATCH` | `/v1/tenants/:tenantId/assistant` | Update Cece identity & voice provider settings | `assistant:manage` |
| `GET`/`PUT` | `/v1/tenants/:tenantId/preferences/me` | Read/update notification & proactive voice calling policy | `calls:configure` |
| `POST` | `/v1/tenants/:tenantId/calls/evaluate` | Deterministically evaluate if a candidate event triggers a call | `calls:configure` |
| `GET` | `/v1/tenants/:tenantId/usage` | Monthly usage rollup & quota evaluation (tokens + voice seconds) | `billing:read` |
| `POST` | `/v1/tenants/:tenantId/usage` | Record idempotent usage entry | Internal key (timing-safe) or `billing:manage` |
| `GET` | `/v1/tenants/:tenantId/audit-logs` | List immutable tenant audit trail | `audit:read` |

-- CeCortex Phase 2 — Cloud Event Infrastructure & Hybrid AI Routing
-- Covers: tenant_integrations (health & routing), durable cloud_events
-- (persist-before-ack & deduplication), append-only event_processing_attempts,
-- and tenant_ai_routing_settings (Cloudflare Workers AI edge triage + OpenAI primary).

-- ============================================================================
-- 1. Tables
-- ============================================================================

create table public.tenant_integrations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  provider text not null
    constraint tenant_integrations_provider_chk
    check (provider in ('facebook_page', 'instagram_professional', 'custom_webhook')),
  external_account_id text not null
    constraint tenant_integrations_ext_acct_chk
    check (char_length(trim(external_account_id)) between 1 and 160),
  display_name text not null
    constraint tenant_integrations_name_chk
    check (char_length(trim(display_name)) between 1 and 120),
  status text not null default 'active'
    constraint tenant_integrations_status_chk
    check (status in ('active', 'degraded', 'expired', 'disconnected')),
  -- Secret reference / vault key identifier only; never store raw OAuth tokens or webhook secrets here.
  webhook_secret_ref text,
  scopes text[] not null default '{}',
  token_expires_at timestamptz,
  sync_interval_minutes integer not null default 60
    constraint tenant_integrations_sync_interval_chk
    check (sync_interval_minutes between 5 and 1440),
  last_webhook_at timestamptz,
  last_sync_at timestamptz,
  last_sync_status text
    constraint tenant_integrations_last_sync_status_chk
    check (last_sync_status is null or last_sync_status in ('ok', 'partial', 'failed')),
  consecutive_failures integer not null default 0
    constraint tenant_integrations_failures_chk check (consecutive_failures >= 0),
  last_error_message text,
  metadata jsonb not null default '{}'::jsonb,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tenant_integrations_tenant_provider_acct_uniq
    unique (tenant_id, provider, external_account_id)
);

create index tenant_integrations_tenant_id_idx on public.tenant_integrations (tenant_id);
create index tenant_integrations_created_by_idx on public.tenant_integrations (created_by);
create unique index tenant_integrations_active_account_uniq
  on public.tenant_integrations (provider, external_account_id)
  where status <> 'disconnected';

create table public.cloud_events (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  integration_id uuid references public.tenant_integrations(id) on delete set null,
  source text not null
    constraint cloud_events_source_chk
    check (source in ('webhook', 'scheduled_sync', 'internal', 'reminder')),
  provider text not null,
  external_account_id text not null default '',
  external_event_id text not null,
  event_type text not null,
  signature_verified boolean not null default false,
  status text not null default 'pending'
    constraint cloud_events_status_chk
    check (status in ('pending', 'queued', 'processing', 'processed', 'skipped', 'failed', 'dead_letter')),
  attempt_count integer not null default 0
    constraint cloud_events_attempts_chk check (attempt_count >= 0),
  max_attempts integer not null default 5
    constraint cloud_events_max_attempts_chk check (max_attempts between 1 and 20),
  next_retry_at timestamptz,
  occurred_at timestamptz not null default now(),
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  payload jsonb not null default '{}'::jsonb,
  normalized jsonb not null default '{}'::jsonb,
  triage jsonb,
  last_error text,
  correlation_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint cloud_events_dedup_uniq
    unique (tenant_id, provider, external_account_id, external_event_id)
);

create index cloud_events_tenant_received_idx
  on public.cloud_events (tenant_id, received_at desc);
create index cloud_events_integration_id_idx
  on public.cloud_events (integration_id);
create index cloud_events_retry_due_idx
  on public.cloud_events (status, next_retry_at)
  where status in ('pending', 'failed', 'dead_letter');

create table public.event_processing_attempts (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  event_id uuid not null references public.cloud_events(id) on delete cascade,
  attempt_number integer not null
    constraint event_attempts_number_chk check (attempt_number >= 1),
  stage text not null
    constraint event_attempts_stage_chk
    check (stage in ('deterministic_rules', 'edge_triage_ai', 'main_ai_analysis', 'delivery_dispatch')),
  outcome text not null
    constraint event_attempts_outcome_chk
    check (outcome in ('succeeded', 'skipped', 'retry_scheduled', 'dead_lettered')),
  ai_provider text
    constraint event_attempts_ai_provider_chk
    check (ai_provider is null or ai_provider in ('deterministic', 'cloudflare_workers_ai', 'openai')),
  ai_model text,
  duration_ms integer not null default 0
    constraint event_attempts_duration_chk check (duration_ms >= 0),
  error_message text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index event_attempts_tenant_id_idx
  on public.event_processing_attempts (tenant_id);
create index event_attempts_event_id_idx
  on public.event_processing_attempts (event_id, attempt_number);

create table public.tenant_ai_routing_settings (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  triage_provider text not null default 'cloudflare_workers_ai'
    constraint tenant_ai_routing_triage_provider_chk
    check (triage_provider in ('cloudflare_workers_ai', 'openai')),
  triage_model text not null default '@cf/meta/llama-3.1-8b-instruct',
  main_provider text not null default 'openai'
    constraint tenant_ai_routing_main_provider_chk
    check (main_provider in ('openai', 'cloudflare_workers_ai')),
  main_model text not null default 'gpt-4.1-mini',
  reasoning_model text not null default 'gpt-4.1',
  embedding_provider text not null default 'cloudflare_workers_ai'
    constraint tenant_ai_routing_embedding_provider_chk
    check (embedding_provider in ('cloudflare_workers_ai', 'openai')),
  embedding_model text not null default '@cf/baai/bge-base-en-v1.5',
  enable_workers_ai_fallback boolean not null default true,
  escalate_to_reasoning_on_urgent boolean not null default false,
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index tenant_ai_routing_updated_by_idx
  on public.tenant_ai_routing_settings (updated_by);

-- ============================================================================
-- 2. Triggers & Integrity Functions (private schema)
-- ============================================================================

create or replace function private.prevent_append_only_mutation_event_attempts()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'Table % is append-only and cannot be updated', tg_table_name
      using errcode = '42501';
  end if;

  if tg_op = 'DELETE' then
    if exists (select 1 from public.tenants t where t.id = old.tenant_id)
      and exists (select 1 from public.cloud_events e where e.id = old.event_id)
    then
      raise exception 'Table % is append-only and rows cannot be deleted individually', tg_table_name
        using errcode = '42501';
    end if;
    return old;
  end if;

  return null;
end;
$$;

create or replace function private.init_tenant_ai_routing()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.tenant_ai_routing_settings (tenant_id)
  values (new.id)
  on conflict (tenant_id) do nothing;
  return new;
end;
$$;

revoke execute on function private.prevent_append_only_mutation_event_attempts() from public, anon, authenticated;
revoke execute on function private.init_tenant_ai_routing() from public, anon, authenticated;

create trigger tenant_integrations_touch_updated_at
  before update on public.tenant_integrations
  for each row execute function private.touch_updated_at();

create trigger cloud_events_touch_updated_at
  before update on public.cloud_events
  for each row execute function private.touch_updated_at();

create trigger tenant_ai_routing_settings_touch_updated_at
  before update on public.tenant_ai_routing_settings
  for each row execute function private.touch_updated_at();

create trigger event_processing_attempts_append_only
  before update or delete on public.event_processing_attempts
  for each row execute function private.prevent_append_only_mutation_event_attempts();

create trigger tenants_init_ai_routing
  after insert on public.tenants
  for each row execute function private.init_tenant_ai_routing();

-- Backfill existing tenants with default hybrid AI routing settings
insert into public.tenant_ai_routing_settings (tenant_id)
select id from public.tenants
on conflict (tenant_id) do nothing;

-- ============================================================================
-- 3. Least-Privilege Grants & Row-Level Security Policies
-- ============================================================================

revoke all on public.tenant_integrations,
  public.cloud_events,
  public.event_processing_attempts,
  public.tenant_ai_routing_settings
from public, anon;

revoke all on sequence public.event_processing_attempts_id_seq from public, anon, authenticated;

-- Integrations, cloud_events, and event_processing_attempts are read-only for clients;
-- verified OAuth/integration provisioning, webhook ingestion, and queue transitions occur via service_role.
grant select on public.tenant_integrations to authenticated;
grant select on public.cloud_events to authenticated;
grant select on public.event_processing_attempts to authenticated;
grant select, insert, update on public.tenant_ai_routing_settings to authenticated;

grant all on public.tenant_integrations,
  public.cloud_events,
  public.event_processing_attempts,
  public.tenant_ai_routing_settings
to service_role;
grant all on sequence public.event_processing_attempts_id_seq to service_role;

alter table public.tenant_integrations enable row level security;
alter table public.tenant_integrations force row level security;

alter table public.cloud_events enable row level security;
alter table public.cloud_events force row level security;

alter table public.event_processing_attempts enable row level security;
alter table public.event_processing_attempts force row level security;

alter table public.tenant_ai_routing_settings enable row level security;
alter table public.tenant_ai_routing_settings force row level security;

-- tenant_integrations (read-only for active tenant members; verified provisioning via service_role)
create policy tenant_integrations_select_member on public.tenant_integrations
  for select
  to authenticated
  using ((select private.is_active_tenant_member(tenant_id)));

-- cloud_events (requires conversations:read so revoking conversation access protects message payloads)
create policy cloud_events_select_conversations_read on public.cloud_events
  for select
  to authenticated
  using ((select private.has_tenant_permission(tenant_id, 'conversations:read')));

-- event_processing_attempts (requires conversations:read)
create policy event_processing_attempts_select_conversations_read on public.event_processing_attempts
  for select
  to authenticated
  using ((select private.has_tenant_permission(tenant_id, 'conversations:read')));

-- tenant_ai_routing_settings
create policy tenant_ai_routing_select_member on public.tenant_ai_routing_settings
  for select
  to authenticated
  using ((select private.is_active_tenant_member(tenant_id)));

create policy tenant_ai_routing_insert_manage on public.tenant_ai_routing_settings
  for insert
  to authenticated
  with check ((select private.has_tenant_permission(tenant_id, 'assistant:manage')));

create policy tenant_ai_routing_update_manage on public.tenant_ai_routing_settings
  for update
  to authenticated
  using ((select private.has_tenant_permission(tenant_id, 'assistant:manage')))
  with check ((select private.has_tenant_permission(tenant_id, 'assistant:manage')));

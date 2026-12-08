-- CeCortex Phase 1 — Product Foundation
-- Covers: tenant model (independent_agent & brokerage), profiles, memberships,
-- invitations, white-label branding, Cece assistant settings, user delivery &
-- proactive voice calling preferences, tenant quotas, idempotent usage ledger,
-- immutable audit logs, covering FK indexes, integrity triggers, and strict RLS.

-- ============================================================================
-- 1. Private Schema (gen_random_uuid() is built into PostgreSQL 13+)
-- ============================================================================

create schema if not exists private;

revoke all on schema private from public;
revoke all on schema private from anon;
grant usage on schema private to authenticated, service_role;

-- ============================================================================
-- 2. Tables
-- ============================================================================

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text not null default '',
  avatar_url text,
  preferred_locale text not null default 'en',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.tenants (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique
    constraint tenants_slug_format_chk check (slug ~ '^[a-z0-9]([a-z0-9-]{1,61}[a-z0-9])?$'),
  name text not null
    constraint tenants_name_len_chk check (char_length(trim(name)) between 1 and 120),
  tenant_type text not null
    constraint tenants_type_chk check (tenant_type in ('independent_agent', 'brokerage')),
  status text not null default 'active'
    constraint tenants_status_chk check (status in ('active', 'suspended', 'archived')),
  default_timezone text not null default 'UTC',
  default_currency text not null default 'USD'
    constraint tenants_currency_chk check (default_currency ~ '^[A-Z]{3}$'),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index tenants_created_by_idx on public.tenants (created_by);

create table public.tenant_memberships (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null
    constraint tenant_memberships_role_chk check (role in ('owner', 'admin', 'manager', 'agent', 'viewer')),
  status text not null default 'active'
    constraint tenant_memberships_status_chk check (status in ('invited', 'active', 'suspended')),
  granted_permissions text[] not null default '{}',
  revoked_permissions text[] not null default '{}',
  invited_by uuid references public.profiles(id) on delete set null,
  joined_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tenant_memberships_tenant_user_uniq unique (tenant_id, user_id)
);

create index tenant_memberships_tenant_id_idx on public.tenant_memberships (tenant_id);
create index tenant_memberships_user_id_idx on public.tenant_memberships (user_id);
create index tenant_memberships_invited_by_idx on public.tenant_memberships (invited_by);
create index tenant_memberships_active_lookup_idx
  on public.tenant_memberships (tenant_id, user_id, role)
  where status = 'active';

create table public.tenant_invitations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  email text not null,
  role text not null
    constraint tenant_invitations_role_chk check (role in ('admin', 'manager', 'agent', 'viewer')),
  token_hash text not null unique,
  status text not null default 'pending'
    constraint tenant_invitations_status_chk check (status in ('pending', 'accepted', 'revoked', 'expired')),
  invited_by uuid references public.profiles(id) on delete set null,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index tenant_invitations_tenant_id_idx on public.tenant_invitations (tenant_id);
create index tenant_invitations_invited_by_idx on public.tenant_invitations (invited_by);
create unique index tenant_invitations_pending_email_idx
  on public.tenant_invitations (tenant_id, lower(email))
  where status = 'pending';

create table public.tenant_branding (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  product_name text not null default 'CeCortex Realty'
    constraint tenant_branding_product_name_chk check (char_length(trim(product_name)) between 1 and 80),
  logo_url text,
  favicon_url text,
  primary_color text not null default '#0F172A'
    constraint tenant_branding_primary_color_chk check (primary_color ~ '^#[0-9A-Fa-f]{6}$'),
  accent_color text not null default '#2563EB'
    constraint tenant_branding_accent_color_chk check (accent_color ~ '^#[0-9A-Fa-f]{6}$'),
  custom_domain text unique,
  custom_domain_verified_at timestamptz,
  hide_powered_by boolean not null default false,
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index tenant_branding_updated_by_idx on public.tenant_branding (updated_by);

create table public.tenant_assistant_settings (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  assistant_name text not null default 'Cece'
    constraint tenant_assistant_name_chk check (char_length(trim(assistant_name)) between 1 and 60),
  communication_style text not null default 'concise_professional'
    constraint tenant_assistant_style_chk check (communication_style in ('concise_professional', 'warm_consultative', 'direct_executive')),
  default_language text not null default 'en',
  custom_instructions text not null default ''
    constraint tenant_assistant_instructions_chk check (char_length(custom_instructions) <= 4000),
  voice_provider text not null default 'device_native'
    constraint tenant_assistant_voice_provider_chk check (voice_provider in ('device_native', 'elevenlabs', 'kokoro')),
  voice_id text,
  speaking_rate numeric(3, 2) not null default 1.00
    constraint tenant_assistant_speaking_rate_chk check (speaking_rate between 0.50 and 2.00),
  require_approval_for_outbound boolean not null default true,
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index tenant_assistant_settings_updated_by_idx on public.tenant_assistant_settings (updated_by);

create table public.user_delivery_preferences (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  timezone text not null default 'UTC',
  quiet_hours_enabled boolean not null default true,
  quiet_hours_start time not null default '22:00:00',
  quiet_hours_end time not null default '07:00:00',
  push_enabled boolean not null default true,
  digest_frequency text not null default 'daily'
    constraint user_delivery_prefs_digest_chk check (digest_frequency in ('off', 'daily', 'weekly')),
  proactive_calls_enabled boolean not null default true,
  call_min_urgency text not null default 'urgent'
    constraint user_delivery_prefs_call_urgency_chk check (call_min_urgency in ('urgent', 'important')),
  call_cooldown_seconds integer not null default 300
    constraint user_delivery_prefs_cooldown_chk check (call_cooldown_seconds between 0 and 86400),
  call_allowed_categories text[] not null default array['high_intent_inquiry', 'appointment_change', 'time_sensitive_issue']::text[],
  call_action_permissions jsonb not null default '{"create_task": "pre_authorized", "add_note": "pre_authorized", "update_lead_status": "verbal_confirmation", "send_customer_reply": "verbal_confirmation"}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint user_delivery_prefs_tenant_user_uniq unique (tenant_id, user_id)
);

create index user_delivery_prefs_tenant_id_idx on public.user_delivery_preferences (tenant_id);
create index user_delivery_prefs_user_id_idx on public.user_delivery_preferences (user_id);

create table public.tenant_quotas (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  plan_tier text not null default 'starter'
    constraint tenant_quotas_plan_tier_chk check (plan_tier in ('starter', 'pro', 'brokerage', 'enterprise')),
  monthly_ai_tokens_limit bigint not null default 1000000
    constraint tenant_quotas_ai_tokens_chk check (monthly_ai_tokens_limit >= 0),
  monthly_voice_call_seconds_limit integer not null default 3600
    constraint tenant_quotas_voice_seconds_chk check (monthly_voice_call_seconds_limit >= 0),
  monthly_events_limit bigint not null default 50000
    constraint tenant_quotas_events_chk check (monthly_events_limit >= 0),
  monthly_budget_usd_micros bigint not null default 25000000
    constraint tenant_quotas_budget_chk check (monthly_budget_usd_micros >= 0),
  alert_threshold_percent integer not null default 80
    constraint tenant_quotas_alert_threshold_chk check (alert_threshold_percent between 1 and 100),
  hard_stop_on_limit boolean not null default false,
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index tenant_quotas_updated_by_idx on public.tenant_quotas (updated_by);

-- Append-only ledger: actor_user_id is an immutable historical identifier (not FK-bound
-- to profiles) so auth account deletion never triggers an UPDATE on append-only rows.
create table public.usage_ledger (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  actor_user_id uuid,
  category text not null
    constraint usage_ledger_category_chk check (category in ('ai_tokens', 'tts_characters', 'voice_call_seconds', 'webhook_events', 'push_notifications')),
  provider text not null,
  model text,
  quantity bigint not null
    constraint usage_ledger_quantity_chk check (quantity >= 0),
  input_tokens bigint not null default 0
    constraint usage_ledger_input_tokens_chk check (input_tokens >= 0),
  output_tokens bigint not null default 0
    constraint usage_ledger_output_tokens_chk check (output_tokens >= 0),
  estimated_cost_usd_micros bigint not null default 0
    constraint usage_ledger_cost_chk check (estimated_cost_usd_micros >= 0),
  idempotency_key text not null,
  correlation_id text,
  metadata jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null default now(),
  billing_month date not null default (date_trunc('month', now() at time zone 'utc'))::date,
  constraint usage_ledger_tenant_idempotency_uniq unique (tenant_id, idempotency_key)
);

create index usage_ledger_tenant_month_cat_idx on public.usage_ledger (tenant_id, billing_month, category);
create index usage_ledger_actor_user_id_idx on public.usage_ledger (actor_user_id);

-- Append-only audit log: actor_user_id is preserved as an immutable historical UUID.
create table public.audit_logs (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  actor_type text not null
    constraint audit_logs_actor_type_chk check (actor_type in ('user', 'assistant', 'system', 'webhook')),
  actor_user_id uuid,
  action text not null,
  resource_type text not null,
  resource_id text,
  approval_channel text
    constraint audit_logs_approval_channel_chk check (approval_channel is null or approval_channel in ('ui', 'voice_call', 'automation', 'system')),
  summary text not null default ''
    constraint audit_logs_summary_len_chk check (char_length(summary) <= 500),
  metadata jsonb not null default '{}'::jsonb,
  ip_address text,
  user_agent text,
  correlation_id text,
  created_at timestamptz not null default now()
);

create index audit_logs_tenant_created_idx on public.audit_logs (tenant_id, created_at desc, id desc);
create index audit_logs_actor_user_id_idx on public.audit_logs (actor_user_id);

-- ============================================================================
-- 3. Trigger Functions & Integrity Guards (private schema)
-- ============================================================================

create or replace function private.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create or replace function private.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, full_name)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data ->> 'full_name', '')
  )
  on conflict (id) do update
    set email = excluded.email;
  return new;
end;
$$;

create or replace function private.protect_tenant_status()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user = 'authenticated' and new.status is distinct from old.status then
    raise exception 'Tenant status transitions require a trusted administrative operation'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create or replace function private.enforce_membership_governance()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_role text;
begin
  -- tenant_id and user_id are immutable once a membership row is created
  if new.tenant_id is distinct from old.tenant_id or new.user_id is distinct from old.user_id then
    raise exception 'Membership tenant_id and user_id are immutable'
      using errcode = '23514';
  end if;

  -- Enforce permission delegation boundaries for authenticated client updates.
  -- Use current_setting('role', true) because this function is SECURITY DEFINER
  -- (where current_user is the function owner, not the active session role).
  if current_setting('role', true) = 'authenticated' then
    select tm.role
    into v_actor_role
    from public.tenant_memberships tm
    where tm.tenant_id = old.tenant_id
      and tm.user_id = (select auth.uid())
      and tm.status = 'active';

    if v_actor_role <> 'owner' then
      -- Non-owners cannot modify their own permission overrides
      if old.user_id = (select auth.uid())
        and (
          new.granted_permissions is distinct from old.granted_permissions
          or new.revoked_permissions is distinct from old.revoked_permissions
        )
      then
        raise exception 'Non-owners cannot modify their own permission overrides'
          using errcode = '42501';
      end if;

      -- Only owners can grant or revoke billing:manage
      if 'billing:manage' = any(new.granted_permissions)
        or 'billing:manage' = any(new.revoked_permissions)
      then
        raise exception 'Only owners can delegate or revoke billing:manage'
          using errcode = '42501';
      end if;
    end if;
  end if;

  return new;
end;
$$;

create or replace function private.enforce_last_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant_exists boolean;
  v_other_active_owners integer;
begin
  if old.role = 'owner' and old.status = 'active' then
    if tg_op = 'DELETE'
      or new.role <> 'owner'
      or new.status <> 'active'
      or new.tenant_id <> old.tenant_id
    then
      -- Serialize concurrent ownership changes per tenant by locking the tenant row.
      -- If the parent tenant row was already deleted (ON DELETE CASCADE), no row is found.
      perform 1
      from public.tenants t
      where t.id = old.tenant_id
      for update;

      v_tenant_exists := found;

      if v_tenant_exists then
        select count(*)::integer
        into v_other_active_owners
        from public.tenant_memberships tm
        where tm.tenant_id = old.tenant_id
          and tm.id <> old.id
          and tm.role = 'owner'
          and tm.status = 'active';

        if v_other_active_owners = 0 then
          raise exception 'Cannot remove, suspend, or demote the last active owner of tenant %', old.tenant_id
            using errcode = '23514';
        end if;
      end if;
    end if;
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

create or replace function private.enforce_independent_agent_membership()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant_type text;
  v_existing_members integer;
begin
  select t.tenant_type
  into v_tenant_type
  from public.tenants t
  where t.id = new.tenant_id;

  if v_tenant_type = 'independent_agent' then
    if tg_table_name = 'tenant_invitations' then
      raise exception 'Independent agent workspaces support a single member; upgrade tenant_type to brokerage to invite team members'
        using errcode = '23514';
    end if;

    select count(*)::integer
    into v_existing_members
    from public.tenant_memberships tm
    where tm.tenant_id = new.tenant_id
      and tm.user_id <> new.user_id;

    if v_existing_members >= 1 then
      raise exception 'Independent agent workspaces support a single member; upgrade tenant_type to brokerage to add team members'
        using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;

create or replace function private.prevent_append_only_mutation()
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
    if exists (select 1 from public.tenants t where t.id = old.tenant_id) then
      raise exception 'Table % is append-only and rows cannot be deleted individually', tg_table_name
        using errcode = '42501';
    end if;
    return old;
  end if;

  return null;
end;
$$;

-- Updated-at triggers
create trigger profiles_touch_updated_at
  before update on public.profiles
  for each row execute function private.touch_updated_at();

create trigger tenants_touch_updated_at
  before update on public.tenants
  for each row execute function private.touch_updated_at();

create trigger tenants_protect_status
  before update on public.tenants
  for each row execute function private.protect_tenant_status();

create trigger tenant_memberships_touch_updated_at
  before update on public.tenant_memberships
  for each row execute function private.touch_updated_at();

create trigger tenant_invitations_touch_updated_at
  before update on public.tenant_invitations
  for each row execute function private.touch_updated_at();

create trigger tenant_branding_touch_updated_at
  before update on public.tenant_branding
  for each row execute function private.touch_updated_at();

create trigger tenant_assistant_settings_touch_updated_at
  before update on public.tenant_assistant_settings
  for each row execute function private.touch_updated_at();

create trigger user_delivery_preferences_touch_updated_at
  before update on public.user_delivery_preferences
  for each row execute function private.touch_updated_at();

create trigger tenant_quotas_touch_updated_at
  before update on public.tenant_quotas
  for each row execute function private.touch_updated_at();

-- Auth profile sync trigger
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_auth_user();

-- Business invariant triggers
create trigger tenant_memberships_enforce_governance
  before update on public.tenant_memberships
  for each row execute function private.enforce_membership_governance();

create trigger tenant_memberships_enforce_last_owner
  before update or delete on public.tenant_memberships
  for each row execute function private.enforce_last_owner();

create trigger tenant_memberships_enforce_independent_agent
  before insert on public.tenant_memberships
  for each row execute function private.enforce_independent_agent_membership();

create trigger tenant_invitations_enforce_independent_agent
  before insert on public.tenant_invitations
  for each row execute function private.enforce_independent_agent_membership();

create trigger usage_ledger_append_only
  before update or delete on public.usage_ledger
  for each row execute function private.prevent_append_only_mutation();

create trigger audit_logs_append_only
  before update or delete on public.audit_logs
  for each row execute function private.prevent_append_only_mutation();

-- ============================================================================
-- 4. RLS Predicate Helpers (private schema, SECURITY DEFINER, search_path='')
-- ============================================================================

create or replace function private.role_default_permissions(p_role text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select case p_role
    when 'owner' then array[
      'tenant:read','tenant:manage','members:read','members:manage',
      'branding:manage','assistant:manage','billing:read','billing:manage',
      'integrations:manage','properties:read','properties:write',
      'leads:read','leads:write','conversations:read','conversations:reply_approve',
      'memory:read','memory:manage','calls:configure','calls:execute_actions','audit:read'
    ]::text[]
    when 'admin' then array[
      'tenant:read','tenant:manage','members:read','members:manage',
      'branding:manage','assistant:manage','billing:read',
      'integrations:manage','properties:read','properties:write',
      'leads:read','leads:write','conversations:read','conversations:reply_approve',
      'memory:read','memory:manage','calls:configure','calls:execute_actions','audit:read'
    ]::text[]
    when 'manager' then array[
      'tenant:read','members:read','billing:read',
      'properties:read','properties:write','leads:read','leads:write',
      'conversations:read','conversations:reply_approve',
      'memory:read','memory:manage','calls:configure','calls:execute_actions','audit:read'
    ]::text[]
    when 'agent' then array[
      'tenant:read','members:read',
      'properties:read','properties:write','leads:read','leads:write',
      'conversations:read','conversations:reply_approve',
      'memory:read','calls:configure','calls:execute_actions'
    ]::text[]
    when 'viewer' then array[
      'tenant:read','members:read','properties:read','leads:read',
      'conversations:read','memory:read','calls:configure'
    ]::text[]
    else array[]::text[]
  end;
$$;

create or replace function private.is_active_tenant_member(p_tenant_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.tenant_memberships tm
    join public.tenants t on t.id = tm.tenant_id
    where tm.tenant_id = p_tenant_id
      and tm.user_id = (select auth.uid())
      and tm.status = 'active'
      and t.status = 'active'
  );
$$;

create or replace function private.has_tenant_any_role(p_tenant_id uuid, p_roles text[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.tenant_memberships tm
    join public.tenants t on t.id = tm.tenant_id
    where tm.tenant_id = p_tenant_id
      and tm.user_id = (select auth.uid())
      and tm.status = 'active'
      and t.status = 'active'
      and tm.role = any(p_roles)
  );
$$;

create or replace function private.has_tenant_permission(p_tenant_id uuid, p_permission text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.tenant_memberships tm
    join public.tenants t on t.id = tm.tenant_id
    where tm.tenant_id = p_tenant_id
      and tm.user_id = (select auth.uid())
      and tm.status = 'active'
      and t.status = 'active'
      and (
        p_permission = any(private.role_default_permissions(tm.role))
        or p_permission = any(tm.granted_permissions)
      )
      and not (p_permission = any(tm.revoked_permissions))
  );
$$;

create or replace function private.shares_tenant_with_user(p_target_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.tenant_memberships my_tm
    join public.tenant_memberships target_tm
      on target_tm.tenant_id = my_tm.tenant_id
    join public.tenants t
      on t.id = my_tm.tenant_id
    where my_tm.user_id = (select auth.uid())
      and my_tm.status = 'active'
      and target_tm.user_id = p_target_user_id
      and target_tm.status = 'active'
      and t.status = 'active'
  );
$$;

create or replace function private.can_bootstrap_tenant_owner(p_tenant_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.tenants t
    where t.id = p_tenant_id
      and t.created_by = (select auth.uid())
      and t.status = 'active'
      and not exists (
        select 1
        from public.tenant_memberships tm
        where tm.tenant_id = p_tenant_id
      )
  );
$$;

-- Server-side monthly usage rollup (SECURITY INVOKER so RLS applies automatically;
-- avoids PostgREST max_rows truncation for busy tenants).
create or replace function public.get_tenant_monthly_usage(
  p_tenant_id uuid,
  p_billing_month date
)
returns table (
  billing_month date,
  ai_tokens bigint,
  voice_call_seconds bigint,
  webhook_events bigint,
  tts_characters bigint,
  push_notifications bigint,
  estimated_cost_usd_micros bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    p_billing_month as billing_month,
    coalesce(sum(u.quantity) filter (where u.category = 'ai_tokens'), 0)::bigint as ai_tokens,
    coalesce(sum(u.quantity) filter (where u.category = 'voice_call_seconds'), 0)::bigint as voice_call_seconds,
    coalesce(sum(u.quantity) filter (where u.category = 'webhook_events'), 0)::bigint as webhook_events,
    coalesce(sum(u.quantity) filter (where u.category = 'tts_characters'), 0)::bigint as tts_characters,
    coalesce(sum(u.quantity) filter (where u.category = 'push_notifications'), 0)::bigint as push_notifications,
    coalesce(sum(u.estimated_cost_usd_micros), 0)::bigint as estimated_cost_usd_micros
  from public.usage_ledger u
  where u.tenant_id = p_tenant_id
    and u.billing_month = p_billing_month;
$$;

-- Restrict execute permissions strictly
revoke execute on all functions in schema private from public, anon;
grant execute on function private.is_active_tenant_member(uuid) to authenticated, service_role;
grant execute on function private.has_tenant_any_role(uuid, text[]) to authenticated, service_role;
grant execute on function private.has_tenant_permission(uuid, text) to authenticated, service_role;
grant execute on function private.shares_tenant_with_user(uuid) to authenticated, service_role;
grant execute on function private.can_bootstrap_tenant_owner(uuid) to authenticated, service_role;

revoke execute on function public.get_tenant_monthly_usage(uuid, date) from public, anon;
grant execute on function public.get_tenant_monthly_usage(uuid, date) to authenticated, service_role;

-- ============================================================================
-- 5. Least-Privilege Grants & Row-Level Security Policies
-- ============================================================================

grant usage on schema public to anon, authenticated, service_role;

revoke all on all tables in schema public from public, anon;
revoke all on all sequences in schema public from public, anon;

grant select, insert, update on public.profiles to authenticated;
grant select, insert, update, delete on public.tenants to authenticated;
grant select, insert, update, delete on public.tenant_memberships to authenticated;
grant select, insert, update, delete on public.tenant_invitations to authenticated;
grant select, insert, update on public.tenant_branding to authenticated;
grant select, insert, update on public.tenant_assistant_settings to authenticated;
grant select, insert, update on public.user_delivery_preferences to authenticated;
-- Quotas, usage_ledger, and audit_logs are read-only for clients; writes occur via trusted service_role.
grant select on public.tenant_quotas to authenticated;
grant select on public.usage_ledger to authenticated;
grant select on public.audit_logs to authenticated;

grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;

-- Enable & Force RLS on every public table
alter table public.profiles enable row level security;
alter table public.profiles force row level security;

alter table public.tenants enable row level security;
alter table public.tenants force row level security;

alter table public.tenant_memberships enable row level security;
alter table public.tenant_memberships force row level security;

alter table public.tenant_invitations enable row level security;
alter table public.tenant_invitations force row level security;

alter table public.tenant_branding enable row level security;
alter table public.tenant_branding force row level security;

alter table public.tenant_assistant_settings enable row level security;
alter table public.tenant_assistant_settings force row level security;

alter table public.user_delivery_preferences enable row level security;
alter table public.user_delivery_preferences force row level security;

alter table public.tenant_quotas enable row level security;
alter table public.tenant_quotas force row level security;

alter table public.usage_ledger enable row level security;
alter table public.usage_ledger force row level security;

alter table public.audit_logs enable row level security;
alter table public.audit_logs force row level security;

-- profiles
create policy profiles_select_own_or_colleague on public.profiles
  for select
  to authenticated
  using (
    (select auth.uid()) = id
    or (select private.shares_tenant_with_user(id))
  );

create policy profiles_insert_own on public.profiles
  for insert
  to authenticated
  with check ((select auth.uid()) = id);

create policy profiles_update_own on public.profiles
  for update
  to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- tenants
create policy tenants_select_member_or_bootstrap on public.tenants
  for select
  to authenticated
  using (
    (select private.is_active_tenant_member(id))
    or (select private.can_bootstrap_tenant_owner(id))
  );

create policy tenants_insert_authenticated on public.tenants
  for insert
  to authenticated
  with check (
    created_by = (select auth.uid())
    and status = 'active'
  );

create policy tenants_update_manage on public.tenants
  for update
  to authenticated
  using ((select private.has_tenant_permission(id, 'tenant:manage')))
  with check ((select private.has_tenant_permission(id, 'tenant:manage')));

create policy tenants_delete_owner_only on public.tenants
  for delete
  to authenticated
  using ((select private.has_tenant_any_role(id, array['owner']::text[])));

-- tenant_memberships
-- Clients may only self-bootstrap the initial owner row; adding other users requires
-- verified invitation acceptance via trusted server-side service_role.
create policy tenant_memberships_select_member on public.tenant_memberships
  for select
  to authenticated
  using ((select private.is_active_tenant_member(tenant_id)));

create policy tenant_memberships_insert_bootstrap_only on public.tenant_memberships
  for insert
  to authenticated
  with check (
    user_id = (select auth.uid())
    and role = 'owner'
    and status = 'active'
    and granted_permissions = '{}'::text[]
    and revoked_permissions = '{}'::text[]
    and (select private.can_bootstrap_tenant_owner(tenant_id))
  );

create policy tenant_memberships_update_manage on public.tenant_memberships
  for update
  to authenticated
  using (
    (select private.has_tenant_permission(tenant_id, 'members:manage'))
    and (
      (select private.has_tenant_any_role(tenant_id, array['owner']::text[]))
      or role <> 'owner'
    )
  )
  with check (
    (select private.has_tenant_permission(tenant_id, 'members:manage'))
    and (
      (select private.has_tenant_any_role(tenant_id, array['owner']::text[]))
      or role <> 'owner'
    )
  );

create policy tenant_memberships_delete_manage_or_self on public.tenant_memberships
  for delete
  to authenticated
  using (
    (
      (select private.has_tenant_permission(tenant_id, 'members:manage'))
      and (
        (select private.has_tenant_any_role(tenant_id, array['owner']::text[]))
        or role <> 'owner'
      )
    )
    or user_id = (select auth.uid())
  );

-- tenant_invitations
create policy tenant_invitations_select_managers on public.tenant_invitations
  for select
  to authenticated
  using ((select private.has_tenant_permission(tenant_id, 'members:manage')));

create policy tenant_invitations_insert_managers on public.tenant_invitations
  for insert
  to authenticated
  with check ((select private.has_tenant_permission(tenant_id, 'members:manage')));

create policy tenant_invitations_update_managers on public.tenant_invitations
  for update
  to authenticated
  using ((select private.has_tenant_permission(tenant_id, 'members:manage')))
  with check ((select private.has_tenant_permission(tenant_id, 'members:manage')));

create policy tenant_invitations_delete_managers on public.tenant_invitations
  for delete
  to authenticated
  using ((select private.has_tenant_permission(tenant_id, 'members:manage')));

-- tenant_branding
create policy tenant_branding_select_member on public.tenant_branding
  for select
  to authenticated
  using ((select private.is_active_tenant_member(tenant_id)));

create policy tenant_branding_insert_manage on public.tenant_branding
  for insert
  to authenticated
  with check ((select private.has_tenant_permission(tenant_id, 'branding:manage')));

create policy tenant_branding_update_manage on public.tenant_branding
  for update
  to authenticated
  using ((select private.has_tenant_permission(tenant_id, 'branding:manage')))
  with check ((select private.has_tenant_permission(tenant_id, 'branding:manage')));

-- tenant_assistant_settings
create policy tenant_assistant_settings_select_member on public.tenant_assistant_settings
  for select
  to authenticated
  using ((select private.is_active_tenant_member(tenant_id)));

create policy tenant_assistant_settings_insert_manage on public.tenant_assistant_settings
  for insert
  to authenticated
  with check ((select private.has_tenant_permission(tenant_id, 'assistant:manage')));

create policy tenant_assistant_settings_update_manage on public.tenant_assistant_settings
  for update
  to authenticated
  using ((select private.has_tenant_permission(tenant_id, 'assistant:manage')))
  with check ((select private.has_tenant_permission(tenant_id, 'assistant:manage')));

-- user_delivery_preferences
create policy user_delivery_prefs_select_own_or_admin on public.user_delivery_preferences
  for select
  to authenticated
  using (
    (
      user_id = (select auth.uid())
      and (select private.has_tenant_permission(tenant_id, 'calls:configure'))
    )
    or (select private.has_tenant_permission(tenant_id, 'members:manage'))
  );

create policy user_delivery_prefs_insert_own_or_admin on public.user_delivery_preferences
  for insert
  to authenticated
  with check (
    (
      user_id = (select auth.uid())
      and (select private.has_tenant_permission(tenant_id, 'calls:configure'))
    )
    or (select private.has_tenant_permission(tenant_id, 'members:manage'))
  );

create policy user_delivery_prefs_update_own_or_admin on public.user_delivery_preferences
  for update
  to authenticated
  using (
    (
      user_id = (select auth.uid())
      and (select private.has_tenant_permission(tenant_id, 'calls:configure'))
    )
    or (select private.has_tenant_permission(tenant_id, 'members:manage'))
  )
  with check (
    (
      user_id = (select auth.uid())
      and (select private.has_tenant_permission(tenant_id, 'calls:configure'))
    )
    or (select private.has_tenant_permission(tenant_id, 'members:manage'))
  );

-- tenant_quotas (read-only for billing:read; provisioning & upgrades require service_role)
create policy tenant_quotas_select_billing_read on public.tenant_quotas
  for select
  to authenticated
  using ((select private.has_tenant_permission(tenant_id, 'billing:read')));

-- usage_ledger (read-only for billing:read; writes occur via service_role)
create policy usage_ledger_select_billing_read on public.usage_ledger
  for select
  to authenticated
  using ((select private.has_tenant_permission(tenant_id, 'billing:read')));

-- audit_logs (read-only for audit:read; authoritative writes occur via service_role)
create policy audit_logs_select_audit_read on public.audit_logs
  for select
  to authenticated
  using ((select private.has_tenant_permission(tenant_id, 'audit:read')));

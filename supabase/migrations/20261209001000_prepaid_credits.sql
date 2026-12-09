-- Prepaid credits replace the trial and plan limits.
--
-- A workspace's balance is every credit granted to it (its 25 starter credits, then each top-up
-- an admin records after the customer pays), less what its usage has cost since credits began.
-- Usage cost is already in usage_ledger.estimated_cost_usd_micros; the web app turns it into
-- credits (1 credit = 1 peso of usage, marked up). Members can read their grants; only the
-- service role writes them.

create table public.credit_grants (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  credits numeric(12, 2) not null
    constraint credit_grants_credits_chk check (credits <> 0 and credits between -1000000 and 1000000),
  reason text not null default ''
    constraint credit_grants_reason_chk check (char_length(reason) <= 200),
  granted_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create index credit_grants_tenant_idx on public.credit_grants (tenant_id, created_at desc);
create index credit_grants_granted_by_idx on public.credit_grants (granted_by);

alter table public.credit_grants enable row level security;
alter table public.credit_grants force row level security;
grant select on public.credit_grants to authenticated;
-- The web app records grants with the service role; this project revoked the default table grants.
grant select, insert, update, delete on public.credit_grants to service_role;

create policy credit_grants_select_member on public.credit_grants
  for select
  to authenticated
  using ((select private.is_active_tenant_member(tenant_id)));

-- Usage before this moment (the old trial) does not count against credits.
alter table public.tenant_quotas
  add column credits_started_at timestamptz not null default now();

-- Every new workspace starts with 25 credits.
create or replace function private.grant_starter_credits()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.credit_grants (tenant_id, credits, reason)
  values (new.tenant_id, 25, 'Starter credits');
  return new;
end;
$$;

create trigger tenant_quotas_grant_starter_credits
  after insert on public.tenant_quotas
  for each row execute function private.grant_starter_credits();

-- Existing workspaces get their starter credits now.
insert into public.credit_grants (tenant_id, credits, reason)
select q.tenant_id, 25, 'Starter credits'
from public.tenant_quotas q
where not exists (select 1 from public.credit_grants g where g.tenant_id = q.tenant_id);

-- A workspace's credits granted and usage cost since credits began, in one call.
create or replace function public.credit_summary(p_tenant_id uuid)
returns table (granted numeric, used_cost_micros bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select
    coalesce((select sum(g.credits) from public.credit_grants g where g.tenant_id = p_tenant_id), 0),
    coalesce((
      select sum(l.estimated_cost_usd_micros)::bigint
      from public.usage_ledger l
      join public.tenant_quotas q on q.tenant_id = l.tenant_id
      where l.tenant_id = p_tenant_id and l.occurred_at >= q.credits_started_at
    ), 0);
$$;

revoke execute on function public.credit_summary(uuid) from public, anon, authenticated;
grant execute on function public.credit_summary(uuid) to service_role;

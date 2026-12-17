-- Only the web server proposes and executes Google writes. Never persist a message body,
-- recipient list, event description or access token in this ledger.
create table public.google_action_approvals (
  id uuid primary key,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('send', 'draft', 'event')),
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{64}$'),
  allow_auto boolean not null default false,
  state text not null default 'pending' check (state in ('pending','processing','confirmed','failed','unconfirmed')),
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  automatic boolean,
  provider_id text,
  check ((state = 'confirmed') = (provider_id is not null)),
  check (provider_id is null or length(trim(provider_id)) between 1 and 1024)
);
create index google_action_approvals_owner_idx on public.google_action_approvals(user_id,tenant_id,created_at);
alter table public.google_action_approvals enable row level security;
alter table public.google_action_approvals force row level security;
revoke all on public.google_action_approvals from public, anon, authenticated;
grant select, insert, update, delete on public.google_action_approvals to service_role;

-- Lock before checking. A retry after timeout cannot claim an in-flight or completed write.
-- Automatic permission is valid for the current countdown only and can be revoked at any time.
create function public.claim_google_action(
  p_id uuid, p_user_id uuid, p_tenant_id uuid, p_kind text, p_fingerprint text, p_automatic boolean
) returns text language plpgsql security invoker set search_path = '' as $$
declare
  item public.google_action_approvals%rowtype;
  setting text;
begin
  select * into item from public.google_action_approvals
    where id = p_id and user_id = p_user_id and tenant_id = p_tenant_id
      and kind = p_kind and fingerprint = p_fingerprint for update;
  if not found or p_automatic is null or not exists (
    select 1 from public.tenant_memberships m
    join public.tenants t on t.id = m.tenant_id
    where m.user_id = p_user_id and m.tenant_id = p_tenant_id and m.status = 'active' and t.status = 'active'
  ) then return 'invalid_approval'; end if;
  if item.state <> 'pending' then return item.state; end if;
  if item.created_at + interval '30 minutes' <= now() then return 'expired_approval'; end if;
  if p_automatic then
    setting := case p_kind when 'send' then 'sendEmail' when 'event' then 'addEvent' else 'saveDraft' end;
    if not item.allow_auto or item.created_at + interval '2 minutes' <= now()
      or (p_kind <> 'draft' and item.created_at + interval '10 seconds' > now())
      or not exists (select 1 from public.profiles where id = p_user_id and auto_actions -> setting = 'true'::jsonb)
    then return 'needs_review'; end if;
  end if;
  update public.google_action_approvals set state = 'processing', claimed_at = now(), automatic = p_automatic
    where id = item.id;
  return 'claimed';
end;
$$;
revoke execute on function public.claim_google_action(uuid,uuid,uuid,text,text,boolean) from public,anon,authenticated;
grant execute on function public.claim_google_action(uuid,uuid,uuid,text,text,boolean) to service_role;

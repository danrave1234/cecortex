-- Hardening before public sign-ups.
--
-- 1. Only CeCortex sets a workspace's chat model. Workspace owners may update their assistant
--    settings directly (the assistant:manage policy), which would otherwise let them pick the
--    most expensive model for every reply. The web app writes it with the service role, after
--    checking that the caller is a CeCortex admin.
-- 2. Usage totals are summed in the database. Summing rows in the app stopped at the API's
--    1,000-row page, so a busy workspace's listening time was undercounted and its limits leaked.

create or replace function private.guard_chat_model()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (tg_op = 'INSERT' and new.chat_model is not null)
     or (tg_op = 'UPDATE' and new.chat_model is distinct from old.chat_model) then
    if current_user not in ('postgres', 'service_role', 'supabase_admin') then
      raise exception 'Only CeCortex can set the chat model.' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

create trigger tenant_assistant_settings_guard_chat_model
  before insert or update on public.tenant_assistant_settings
  for each row execute function private.guard_chat_model();

create or replace function public.usage_totals(p_tenant_id uuid, p_since timestamptz default null)
returns table (category text, total bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select l.category, coalesce(sum(l.quantity), 0)::bigint
  from public.usage_ledger l
  where l.tenant_id = p_tenant_id
    and (p_since is null or l.occurred_at >= p_since)
  group by l.category;
$$;

revoke execute on function public.usage_totals(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.usage_totals(uuid, timestamptz) to service_role;

create index if not exists usage_ledger_tenant_category_time_idx
  on public.usage_ledger (tenant_id, category, occurred_at);

-- 3. A workspace created without a product name is called CeCortex, not the old real-estate edition.
alter table public.tenant_branding alter column product_name set default 'CeCortex';

-- The web signup path grants a single starter workspace. Other API provisioning
-- paths keep their own membership rules. One RPC commits all rows or none.
create or replace function public.create_first_workspace(
  p_user_id uuid,
  p_slug text,
  p_name text,
  p_tenant_type text,
  p_timezone text,
  p_currency text,
  p_product_name text,
  p_assistant_name text
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_tenant_id uuid;
begin
  -- Serialize simultaneous first visits before checking membership. A second
  -- submission must not update the winner's settings or grant another balance.
  perform 1 from public.profiles where id = p_user_id for update;
  if not found then
    raise exception 'The workspace owner has no profile.' using errcode = '23503';
  end if;
  if exists (
    select 1 from public.tenant_memberships where user_id = p_user_id and status = 'active'
  ) then
    return null;
  end if;

  insert into public.tenants (slug, name, tenant_type, default_timezone, default_currency, created_by)
  values (p_slug, p_name, p_tenant_type, p_timezone, p_currency, p_user_id)
  returning id into v_tenant_id;

  insert into public.tenant_memberships (tenant_id, user_id, role, status, joined_at)
  values (v_tenant_id, p_user_id, 'owner', 'active', now());
  insert into public.tenant_branding (tenant_id, product_name, updated_by)
  values (v_tenant_id, p_product_name, p_user_id);
  insert into public.tenant_assistant_settings (tenant_id, assistant_name, updated_by)
  values (v_tenant_id, p_assistant_name, p_user_id);

  -- The existing quota trigger is the sole issuer of starter credits.
  insert into public.tenant_quotas (tenant_id, updated_by)
  values (v_tenant_id, p_user_id);
  insert into public.user_delivery_preferences (tenant_id, user_id, timezone)
  values (v_tenant_id, p_user_id, p_timezone);

  return v_tenant_id;
end;
$$;

revoke execute on function public.create_first_workspace(uuid, text, text, text, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.create_first_workspace(uuid, text, text, text, text, text, text, text)
  to service_role;

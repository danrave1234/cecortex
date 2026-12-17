-- Security hardening for direct client writes.
--
-- Signed-in users can reach these tables through PostgREST with their own token, without
-- going through the API. Row-level security decides WHICH rows they may write; the triggers
-- below decide WHAT they may change in those rows, matching the rules the API enforces.
-- Trusted writes (service_role, migrations, seeds) are not restricted.
--
-- `current_setting('role', true)` is used instead of `current_user` because these functions
-- are SECURITY DEFINER, where current_user is the function owner.

-- ============================================================================
-- 1. Role ordering
-- ============================================================================

create or replace function private.role_rank(p_role text)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case p_role
    when 'owner' then 5
    when 'admin' then 4
    when 'manager' then 3
    when 'agent' then 2
    when 'viewer' then 1
    else 0
  end;
$$;

revoke execute on function private.role_rank(text) from public, anon;
grant execute on function private.role_rank(text) to authenticated, service_role;

-- ============================================================================
-- 2. Memberships: no self-promotion, no promotion to one's own level, no granting
--    or restoring a permission the actor does not hold
-- ============================================================================

create or replace function private.enforce_membership_governance()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_role text;
  v_permission text;
begin
  -- tenant_id and user_id are immutable once a membership row is created
  if new.tenant_id is distinct from old.tenant_id or new.user_id is distinct from old.user_id then
    raise exception 'Membership tenant_id and user_id are immutable'
      using errcode = '23514';
  end if;

  if current_setting('role', true) = 'authenticated' then
    select tm.role
    into v_actor_role
    from public.tenant_memberships tm
    where tm.tenant_id = old.tenant_id
      and tm.user_id = (select auth.uid())
      and tm.status = 'active';

    if v_actor_role is null then
      raise exception 'Only an active member can change memberships'
        using errcode = '42501';
    end if;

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

      -- A member cannot change their own role
      if old.user_id = (select auth.uid()) and new.role is distinct from old.role then
        raise exception 'Members cannot change their own role'
          using errcode = '42501';
      end if;

      -- A member cannot manage someone at or above their own level
      if old.user_id <> (select auth.uid())
        and private.role_rank(old.role) >= private.role_rank(v_actor_role)
      then
        raise exception 'Cannot manage a member at or above your own role'
          using errcode = '42501';
      end if;

      -- A member cannot hand out a role at or above their own level
      if new.role is distinct from old.role
        and private.role_rank(new.role) >= private.role_rank(v_actor_role)
      then
        raise exception 'Cannot assign a role at or above your own'
          using errcode = '42501';
      end if;

      -- Granting a permission, or lifting its revocation, requires holding it
      for v_permission in
        select p from unnest(new.granted_permissions) as p
        where not (p = any(old.granted_permissions))
        union
        select p from unnest(old.revoked_permissions) as p
        where not (p = any(new.revoked_permissions))
      loop
        if not private.has_tenant_permission(old.tenant_id, v_permission) then
          raise exception 'Cannot grant or restore permission % that you do not hold', v_permission
            using errcode = '42501';
        end if;
      end loop;
    end if;
  end if;

  return new;
end;
$$;

-- ============================================================================
-- 3. Invitations: same level rule, and the inviter is always the caller
-- ============================================================================

create or replace function private.enforce_invitation_governance()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_role text;
begin
  if current_setting('role', true) = 'authenticated' then
    select tm.role
    into v_actor_role
    from public.tenant_memberships tm
    where tm.tenant_id = new.tenant_id
      and tm.user_id = (select auth.uid())
      and tm.status = 'active';

    if v_actor_role is null then
      raise exception 'Only an active member can manage invitations'
        using errcode = '42501';
    end if;

    if tg_op = 'INSERT' and new.invited_by is distinct from (select auth.uid()) then
      raise exception 'An invitation must be recorded as sent by the caller'
        using errcode = '42501';
    end if;

    if v_actor_role <> 'owner'
      and private.role_rank(new.role) >= private.role_rank(v_actor_role)
    then
      raise exception 'Cannot invite to a role at or above your own'
        using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;

revoke execute on function private.enforce_invitation_governance() from public, anon, authenticated;

create trigger tenant_invitations_enforce_governance
  before insert or update on public.tenant_invitations
  for each row execute function private.enforce_invitation_governance();

-- ============================================================================
-- 4. Tenants: plan type and creator are not client-editable
-- ============================================================================

create or replace function private.protect_tenant_status()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user = 'authenticated' then
    if new.status is distinct from old.status then
      raise exception 'Tenant status transitions require a trusted administrative operation'
        using errcode = '42501';
    end if;
    -- tenant_type decides how many members a workspace may have; changing it is a plan change.
    if new.tenant_type is distinct from old.tenant_type then
      raise exception 'Tenant type changes require a trusted administrative operation'
        using errcode = '42501';
    end if;
    if new.created_by is distinct from old.created_by then
      raise exception 'Tenant creator cannot be changed'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

-- ============================================================================
-- 5. Branding: a custom domain is verified by the platform, never by the client
-- ============================================================================

create or replace function private.protect_branding_domain_verification()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user = 'authenticated' then
    if tg_op = 'INSERT' then
      if new.custom_domain_verified_at is not null then
        raise exception 'Custom domain verification requires a trusted administrative operation'
          using errcode = '42501';
      end if;
    elsif new.custom_domain is distinct from old.custom_domain then
      -- A new domain has not been checked yet, whatever was true of the old one.
      new.custom_domain_verified_at := null;
    elsif new.custom_domain_verified_at is distinct from old.custom_domain_verified_at then
      raise exception 'Custom domain verification requires a trusted administrative operation'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

revoke execute on function private.protect_branding_domain_verification() from public, anon, authenticated;

create trigger tenant_branding_protect_domain_verification
  before insert or update on public.tenant_branding
  for each row execute function private.protect_branding_domain_verification();

-- ============================================================================
-- 6. Profiles: the email shown to colleagues is the account's real email
-- ============================================================================

create or replace function private.protect_profile_email()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_account_email text;
begin
  if current_setting('role', true) = 'authenticated' then
    select u.email into v_account_email from auth.users u where u.id = new.id;
    if found then
      new.email := coalesce(v_account_email, '');
    elsif tg_op = 'UPDATE' then
      new.email := old.email;
    end if;
  end if;
  return new;
end;
$$;

revoke execute on function private.protect_profile_email() from public, anon, authenticated;

create trigger profiles_protect_email
  before insert or update on public.profiles
  for each row execute function private.protect_profile_email();

-- ============================================================================
-- 7. Delivery preferences: what the assistant may do on a call is the member's own choice
-- ============================================================================

create or replace function private.protect_call_action_permissions()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if current_setting('role', true) = 'authenticated'
    and new.user_id is distinct from (select auth.uid())
  then
    if not exists (
      select 1 from public.tenant_memberships tm
      where tm.tenant_id = new.tenant_id and tm.user_id = new.user_id
    ) then
      raise exception 'Delivery preferences can only be set for a member of the workspace'
        using errcode = '42501';
    end if;

    if tg_op = 'INSERT' then
      -- A row created for someone else starts from the safe defaults.
      new.call_action_permissions :=
        '{"create_task": "pre_authorized", "add_note": "pre_authorized", "update_lead_status": "verbal_confirmation", "send_customer_reply": "verbal_confirmation"}'::jsonb;
    elsif new.call_action_permissions is distinct from old.call_action_permissions then
      raise exception 'Only the member can change what the assistant may do on their calls'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

revoke execute on function private.protect_call_action_permissions() from public, anon, authenticated;

create trigger user_delivery_prefs_protect_call_actions
  before insert or update on public.user_delivery_preferences
  for each row execute function private.protect_call_action_permissions();

-- ============================================================================
-- 8. Quotas: a new workspace stops at its limits unless a plan says otherwise
-- ============================================================================

alter table public.tenant_quotas alter column hard_stop_on_limit set default true;

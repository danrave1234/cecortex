-- Connections: a person's own accounts at other services (Google first), linked inside one
-- workspace so Cece can read their calendar and email when they ask. Tokens are encrypted by
-- the web server before they are stored (AES-256-GCM, key in INTEGRATIONS_ENCRYPTION_KEY), and
-- only the server reads this table, with the service role, after checking who is signed in.
create table public.user_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  provider text not null
    constraint user_connections_provider_chk check (provider in ('google')),
  account_email text
    constraint user_connections_email_chk check (account_email is null or char_length(account_email) <= 320),
  scopes text[] not null default '{}',
  refresh_token_enc text not null
    constraint user_connections_refresh_chk check (char_length(refresh_token_enc) between 1 and 4000),
  access_token_enc text
    constraint user_connections_access_chk check (access_token_enc is null or char_length(access_token_enc) <= 8000),
  access_token_expires_at timestamptz,
  status text not null default 'active'
    constraint user_connections_status_chk check (status in ('active', 'expired')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint user_connections_one_per_provider unique (user_id, tenant_id, provider)
);

create index user_connections_tenant_idx on public.user_connections (tenant_id);

create trigger user_connections_touch_updated_at
  before update on public.user_connections
  for each row execute function private.touch_updated_at();

alter table public.user_connections enable row level security;
revoke all on public.user_connections from public, anon, authenticated;
grant select, insert, update, delete on public.user_connections to service_role;

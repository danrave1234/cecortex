-- Calls from Cece: she rings the user's phone through the CeCortex app (an in-app voice call,
-- not a phone number). push_devices holds the phones that can ring; cece_calls is one row per
-- call. Only the web server reads and writes these tables, with the service role, after
-- checking who is signed in, as with user_connections.

create table public.push_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  -- fcm: an Android phone through Firebase Cloud Messaging. apns_voip: an iPhone's PushKit token.
  kind text not null
    constraint push_devices_kind_chk check (kind in ('fcm', 'apns_voip')),
  token text not null
    constraint push_devices_token_chk check (char_length(token) between 20 and 4096),
  apns_environment text
    constraint push_devices_apns_env_chk check (
      (kind = 'apns_voip' and apns_environment in ('sandbox', 'production'))
      or (kind = 'fcm' and apns_environment is null)
    ),
  app_version text
    constraint push_devices_app_version_chk check (app_version is null or char_length(app_version) <= 40),
  device_name text
    constraint push_devices_device_name_chk check (device_name is null or char_length(device_name) <= 80),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  -- A token belongs to one app install. Signing in as someone else on the phone moves it.
  constraint push_devices_token_uniq unique (kind, token)
);

create index push_devices_user_tenant_idx on public.push_devices (user_id, tenant_id);
create index push_devices_tenant_idx on public.push_devices (tenant_id);

alter table public.push_devices enable row level security;
alter table public.push_devices force row level security;
revoke all on public.push_devices from public, anon, authenticated;
grant select, insert, update, delete on public.push_devices to service_role;

create table public.cece_calls (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  trigger text not null
    constraint cece_calls_trigger_chk check (trigger in ('test', 'event')),
  -- The event that caused it, when there was one. Not a foreign key: events are pruned on their own schedule.
  event_id uuid,
  status text not null default 'ringing'
    constraint cece_calls_status_chk check (status in ('ringing', 'answered', 'declined', 'missed', 'ended', 'failed')),
  -- Already shortened and with private details removed by the server.
  summary text not null default ''
    constraint cece_calls_summary_chk check (char_length(summary) <= 300),
  opener text not null
    constraint cece_calls_opener_chk check (char_length(opener) between 1 and 600),
  devices_rung integer not null default 0
    constraint cece_calls_devices_rung_chk check (devices_rung between 0 and 50),
  ring_until timestamptz not null,
  answered_at timestamptz,
  ended_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index cece_calls_user_recent_idx on public.cece_calls (tenant_id, user_id, created_at desc);

create trigger cece_calls_touch_updated_at
  before update on public.cece_calls
  for each row execute function private.touch_updated_at();

alter table public.cece_calls enable row level security;
alter table public.cece_calls force row level security;
revoke all on public.cece_calls from public, anon, authenticated;
grant select, insert, update, delete on public.cece_calls to service_role;

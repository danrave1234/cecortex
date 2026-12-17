-- Facebook Pages join Google as a connection. A Facebook connection keeps the person's long-lived
-- user token (sealed) in refresh_token_enc, and the Pages they chose, each with its own sealed
-- Page token, in metadata.pages.
alter table public.user_connections
  drop constraint user_connections_provider_chk,
  add constraint user_connections_provider_chk check (provider in ('google', 'facebook')),
  add column metadata jsonb not null default '{}'::jsonb;

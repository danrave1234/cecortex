-- Notes: what the user asks Cece to write down ("note this down"), kept per workspace for them
-- to open, edit and delete in the app. Only the web server reads and writes them, with the
-- service role, after checking the signed-in user belongs to the workspace.
create table public.workspace_notes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  created_by uuid references public.profiles(id) on delete set null,
  title text not null
    constraint workspace_notes_title_chk check (char_length(btrim(title)) between 1 and 120),
  body text not null default ''
    constraint workspace_notes_body_chk check (char_length(body) <= 4000),
  source text not null default 'assistant'
    constraint workspace_notes_source_chk check (source in ('assistant', 'user')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index workspace_notes_tenant_created_idx on public.workspace_notes (tenant_id, created_at desc);
create index workspace_notes_created_by_idx on public.workspace_notes (created_by);

create trigger workspace_notes_touch_updated_at
  before update on public.workspace_notes
  for each row execute function private.touch_updated_at();

alter table public.workspace_notes enable row level security;
revoke all on public.workspace_notes from public, anon, authenticated;
grant select, insert, update, delete on public.workspace_notes to service_role;

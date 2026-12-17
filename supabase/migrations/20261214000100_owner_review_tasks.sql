-- Task content and last result are sealed by the web server. No direct client access.
create table public.owner_review_tasks (
  id uuid primary key,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  version integer not null default 1 check (version > 0),
  state text not null check (state in ('active','paused','done','cancelled','failed')),
  next_at timestamptz,
  retry_at timestamptz,
  attempts integer not null default 0 check (attempts between 0 and 3),
  payload text not null check (length(payload) <= 180000),
  result text,
  last_at timestamptz,
  check (state <> 'active' or next_at is not null)
);
alter table public.owner_review_tasks enable row level security;
revoke all on public.owner_review_tasks from public, anon, authenticated;
grant select,insert,update on public.owner_review_tasks to service_role;
create index owner_review_tasks_due on public.owner_review_tasks(next_at) where state='active';
create index owner_review_tasks_tenant on public.owner_review_tasks(tenant_id) where state <> 'cancelled';

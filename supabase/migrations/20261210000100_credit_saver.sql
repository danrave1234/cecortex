-- Credit saver: a workspace's choice to use only free voices and the browser's own speech
-- recognition, so only replies use credits. It also switches on by itself while the balance is
-- low; that part is decided by the web app and not stored.
alter table public.tenant_assistant_settings
  add column credit_saver boolean not null default false;

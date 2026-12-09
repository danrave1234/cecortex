-- What a person lets Cece do without asking first: send email, add calendar events, save Gmail
-- drafts. Each is off until they turn it on. Even when on, an action runs only after a
-- ten-second countdown with Undo, and never when it came from something Cece read (an email, a
-- post, a page) rather than from the person.
alter table public.profiles
  add column auto_actions jsonb not null default '{}'::jsonb;

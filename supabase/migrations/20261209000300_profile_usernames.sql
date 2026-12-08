-- Usernames, so people can sign in with a name instead of their email address.
--
-- Supabase Auth signs in by email. The web app looks the username up here with the service
-- role, on the server, and signs in with the matching email; the browser never sees the email.
-- Stored lower-case; the format matches isValidUsername in packages/domain/src/sign-in.ts.

alter table public.profiles add column username text;

alter table public.profiles add constraint profiles_username_format check (
  username is null
  or (username ~ '^[a-z0-9_](?:[a-z0-9_.]{1,28}[a-z0-9_])$' and position('..' in username) = 0)
);

create unique index profiles_username_key on public.profiles (username);

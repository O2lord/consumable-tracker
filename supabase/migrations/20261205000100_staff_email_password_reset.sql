-- Staff email and "Forgot password".
--
--   * consumables.users.email is the person's real, deliverable address. It is only used to send them mail
--     (their first password, a password reset link). Login still goes by staff ID: the address Supabase Auth
--     holds stays the synthetic <staff-id>@tracker.local (lib/staff-id.ts), which never receives mail.
--     The column is nullable because accounts made before this had no email; an admin adds it on Admin > Users.
--     One address belongs to one account, ignoring letter case, so a reset link can never reach the wrong person.
--   * consumables.password_reset_tokens holds the links sent by "Forgot password". Only a hash of each token is
--     stored, so a copy of this table cannot be used to reset anyone's password. A token works once, until its
--     expiry. The app reads and writes it through its own database connection, never through the public API.
-- The statement parts are safe to run again.

alter table consumables.users
  add column if not exists email text;

alter table consumables.users
  drop constraint if exists users_email_format;
alter table consumables.users
  add constraint users_email_format
  check (email is null or email ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$');

create unique index if not exists users_email_unique
  on consumables.users (lower(email))
  where email is not null;

create table if not exists consumables.password_reset_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references consumables.users (id) on delete cascade,
  -- SHA-256 of the token in the emailed link, as hex.
  token_hash text not null unique,
  expires_at timestamptz not null,
  -- Set when the link has been used. A used link is dead even before it expires.
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists password_reset_tokens_user_idx
  on consumables.password_reset_tokens (user_id, created_at desc);

alter table consumables.password_reset_tokens enable row level security;

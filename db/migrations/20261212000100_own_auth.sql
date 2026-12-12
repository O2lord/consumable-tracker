-- Our own login, replacing Supabase Auth.
--
--   * users.password_hash holds a scrypt hash (server/auth/password.ts). Null means the person cannot sign in until
--     their password is reset. No passwords are copied from the old system.
--   * sessions holds every signed-in browser and extension. Only a SHA-256 hash of each token is stored.
--   * Two staff IDs that differ only in punctuation or letter case ("UATH/STF/001", "uath.stf.001") are one login,
--     as before (lib/staff-id.ts), so they may not both exist.

alter table consumables.users
  add column if not exists password_hash text;

create unique index if not exists users_staff_key_unique
  on consumables.users ((btrim(regexp_replace(lower(staff_id), '[^a-z0-9]+', '.', 'g'), '.')));

create table if not exists consumables.sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references consumables.users (id) on delete cascade,
  token_hash text not null unique,
  kind text not null check (kind in ('WEB', 'WEB_REMEMBER', 'EXT_ACCESS', 'EXT_REFRESH')),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists sessions_user_idx on consumables.sessions (user_id);

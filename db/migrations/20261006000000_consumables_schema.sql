-- Phase 0: create the tracker's own schema and lock it down.
-- Only the server (the application's Postgres role) touches these tables.

create schema if not exists consumables;

revoke all on schema consumables from public;

-- Tiny table used by /api/health to prove the schema is reachable.
create table consumables.app_meta (
  key text primary key,
  value text not null,
  created_at timestamptz not null default now()
);

-- RLS on, no policies: deny by default for anything that is not a superuser or the table owner.
alter table consumables.app_meta enable row level security;

insert into consumables.app_meta (key, value) values ('schema_version', '0');

-- Worksheets created in the app (Lab > Worksheets > Create worksheet).
--
--   * The seven Chem Path books stay in code (lib/worksheets.ts). A worksheet created on the page is a row here, kept at
--     the location the person was working at, and shown beside the built-in ones.
--   * analytes is the ordered list of columns: [{"code": "hb", "label": "Hb"}, ...]. The code is the key a value is
--     stored under in worksheet_results.result_values, so it is never changed once results exist.
--   * Creating one is allowed by the existing manage_test_catalog permission. No new permission is needed.
-- The statement parts are safe to run again.

create table if not exists consumables.worksheet_definitions (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (length(btrim(code)) between 1 and 40),
  name text not null check (length(btrim(name)) between 1 and 60),
  location_id uuid not null references consumables.locations (id),
  analytes jsonb not null check (jsonb_typeof(analytes) = 'array' and jsonb_array_length(analytes) between 1 and 12),
  has_controls boolean not null default false,
  active boolean not null default true,
  created_by uuid references consumables.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint worksheet_definitions_location_name_key unique (location_id, name)
);

create index if not exists worksheet_definitions_location_idx on consumables.worksheet_definitions (location_id, active);

drop trigger if exists worksheet_definitions_updated_at on consumables.worksheet_definitions;
create trigger worksheet_definitions_updated_at before update on consumables.worksheet_definitions
  for each row execute function consumables.set_updated_at();

-- No policies: the app reads and writes this table through its own database connection, never through the public API.
alter table consumables.worksheet_definitions enable row level security;

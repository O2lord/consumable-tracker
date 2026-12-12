-- Registers: the issue register and the collection register (docs/registers.md).
--
-- They replace the lab's two paper books. Each row is a SNAPSHOT copied at the moment of issue or collection, not a
-- join: the portal sync keeps only open investigations, so a join to investigation_imports would lose the patient as
-- soon as an investigation closes. Patient names are kept for good (the paper book is permanent).
--
--   issue_register_entries       one row per bottle issued (written in the issue transaction).
--   collection_register_entries  one row per bottle collected, i.e. the Return (used) step. Carries the day code
--                                (M1, TH14 ...), taken from collection_day_counters in the same transaction.
--   collection_day_counters      one row per Lagos calendar day with the last number handed out. The next number is
--                                taken with an atomic upsert inside the return transaction, so two people collecting
--                                at once never get the same code and a failed return does not burn a number.
--
-- Privacy:
--   * patient_name and patient_phone are stored encrypted by the app (server/security/field-crypto.ts, contexts in
--     ENC_CONTEXT in server/db/schema.ts). The database cannot read, compare or sort them. There is deliberately no
--     blind index: the registers are read by day and searched by name in the app.
--   * Sex is plain. Age is text computed when the row is made ("10 years", "8 months", "12 days"). Date of birth is
--     never stored.
--   * The events ledger never receives any of these (it is append-only, so it could never be cleaned afterwards).
--   * No amount, receipt number or NHIS column: payment stays with the EMR.
--
-- Nothing changes for existing data. There is no backfill: only bottles issued or collected after this runs appear.
-- A bottle issued before go-live and collected after it gets a collection row with no patient details (the patient
-- columns of collection_register_entries are therefore nullable); the issue register requires them.

-- ---------------------------------------------------------------------------
-- issue_register_entries
-- ---------------------------------------------------------------------------
create table consumables.issue_register_entries (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references consumables.units (id),
  -- The bottle's ISSUED event. One row per event, so a replayed issue cannot write a second row.
  issue_event_id uuid not null unique references consumables.events (id),
  serial text not null,
  -- Every invoice of the investigations linked to the bottle, and the name of every test linked to it.
  invoice_numbers text[] not null default '{}',
  tests text[] not null default '{}',
  -- ENCRYPTED by the app ("enc:v1:...").
  patient_name text not null,
  sex text not null,
  -- Age at the time of issue, as text: "12 days" (under 1 month), "8 months" (under 2 years), otherwise "10 years".
  age_text text not null,
  -- ENCRYPTED by the app. Kept so the collection row can copy it; not shown on the Issue register.
  patient_phone text,
  -- Same values as patient_type elsewhere. Null when it is not known (a bottle issued on the web with no import).
  patient_context text check (patient_context in ('OUTPATIENT', 'INPATIENT', 'WALK_IN')),
  -- "Male Medical Ward, Bed 1" while the patient is admitted, otherwise null (the app falls back to the context).
  -- Copied to the collection row, where it can be edited.
  patient_location text,
  issued_by uuid not null references consumables.users (id),
  location_id uuid not null references consumables.locations (id),
  issued_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index issue_register_entries_issued_at_idx on consumables.issue_register_entries (issued_at desc);
-- The Return step looks up the latest issue row of the bottle it is collecting.
create index issue_register_entries_unit_idx on consumables.issue_register_entries (unit_id, issued_at desc);

-- ---------------------------------------------------------------------------
-- collection_day_counters
-- ---------------------------------------------------------------------------
create table consumables.collection_day_counters (
  -- The calendar date in Africa/Lagos time (a day runs 12:00 am to 11:59 pm; shifts are not modelled).
  day date primary key,
  last_no integer not null check (last_no >= 1)
);

-- ---------------------------------------------------------------------------
-- collection_register_entries
-- ---------------------------------------------------------------------------
create table consumables.collection_register_entries (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references consumables.units (id),
  -- The bottle's RETURNED event. A re-collection after "Sample not adequate" is a new collection with a new code.
  return_event_id uuid not null unique references consumables.events (id),
  serial text not null,
  -- The code belongs to the collected bottle, not to each investigation.
  day date not null,
  day_no integer not null check (day_no >= 1),
  day_code text not null check (day_code ~ '^(M|T|W|TH|F|S|SU)[0-9]+$'),
  invoice_numbers text[] not null default '{}',
  tests text[] not null default '{}',
  -- Copied from the bottle's issue row. Null when the bottle has none (issued before go-live).
  -- patient_name and patient_phone are ENCRYPTED by the app ("enc:v1:...").
  patient_name text,
  sex text,
  age_text text,
  patient_phone text,
  -- Where the patient is now. Copied from the issue row and editable at collection (the patient may have moved).
  patient_location text,
  -- Optional. Defaults to the bottle's container type, editable.
  specimen text,
  collected_by uuid not null references consumables.users (id),
  collected_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  -- The safety net behind the counter: no two collected bottles share a code on one day.
  constraint collection_register_entries_day_no_key unique (day, day_no)
);
create index collection_register_entries_collected_at_idx on consumables.collection_register_entries (collected_at desc);
create index collection_register_entries_unit_idx on consumables.collection_register_entries (unit_id);

-- Same as every other table: RLS on, no policies (server-only access through the service role).
alter table consumables.issue_register_entries enable row level security;
alter table consumables.collection_day_counters enable row level security;
alter table consumables.collection_register_entries enable row level security;

-- ---------------------------------------------------------------------------
-- Permission: view_registers
-- ---------------------------------------------------------------------------
-- Names are now on screen, so the registers are not open to every signed-in user. The built-in Supervisor gets it;
-- ADMIN is locked (its permissions come from the application code) and is updated only so the stored row matches.
-- Other roles, including custom ones and Distributor, do not have it until an admin ticks it on Admin > Roles.
-- Safe to run again.
update consumables.roles
set permissions = array_append(permissions, 'view_registers')
where code in ('SUPERVISOR', 'ADMIN')
  and not ('view_registers' = any (permissions));

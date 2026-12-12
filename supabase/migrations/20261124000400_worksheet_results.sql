-- Lab worksheets: the paper result books, one per test (docs/lab-worksheets.md). Chemical Pathology first.
--
-- Which books exist, and which analytes each has, is configuration in lib/worksheets.ts, so a new book or department
-- is a config entry and needs no migration. This table only stores what staff entered.
--
-- Privacy: NO patient data is copied here. A result is tied to the IN (invoice number) and, when the bottle is in the
-- collection register, to that row. The patient's initials are worked out when the day is read, from the decrypted
-- name on the linked collection row. The events ledger never receives any of this (it is append-only).
--
-- Repeats and corrections never overwrite: a repeat is a new row whose supersedes_id points at the row it replaces, and
-- the screen shows the latest row that nothing supersedes. A wrong-patient entry is voided (the conversion pattern:
-- voided_at, voided_by and void_reason are set together).
--
-- Nothing changes for existing data.

create table consumables.worksheet_results (
  id uuid primary key default gen_random_uuid(),
  -- Worksheet code from lib/worksheets.ts (GLUCOSE, LIPID ...). Not constrained here: the list lives in code.
  worksheet_code text not null,
  location_id uuid not null references consumables.locations (id),
  -- The Africa/Lagos calendar day the result was entered, the same convention as the registers.
  day date not null,
  -- The IN, what the staff record. Null only for a control row (build step 3), which has no IN.
  invoice_number text,
  -- The collected bottle this IN was picked from. Null = "not in the collection register" (the registers have no
  -- backfill, so many INs on the bench are not in them yet).
  collection_entry_id uuid references consumables.collection_register_entries (id),
  -- { "na": 140, "k": 4.1 }: numbers as entered, blanks left out. Not "values": that is a reserved word.
  result_values jsonb not null check (jsonb_typeof(result_values) = 'object'),
  -- Glucose only: FBS, RBS or 2hPP.
  test_type text,
  -- HbA1c only: the reagent serial number written on the row.
  reagent_serial text,
  -- ROUTINE, or CALL for the out-of-routine blocks ("Tuesday call") in the books.
  session text not null default 'ROUTINE' check (session in ('ROUTINE', 'CALL')),
  entry_kind text not null default 'PATIENT' check (entry_kind in ('PATIENT', 'CONTROL')),
  -- The row this one repeats or corrects. Keeps history; the latest row that nothing supersedes is the one shown.
  supersedes_id uuid references consumables.worksheet_results (id),
  voided_at timestamptz,
  voided_by uuid references consumables.users (id),
  void_reason text,
  entered_by uuid not null references consumables.users (id),
  entered_at timestamptz not null default now(),
  constraint worksheet_results_invoice_for_patient check (entry_kind = 'CONTROL' or invoice_number is not null),
  constraint worksheet_results_void_together check (
    (voided_at is null and voided_by is null and void_reason is null)
    or (voided_at is not null and voided_by is not null and void_reason is not null)
  )
);

-- The day view: one worksheet, one location, one day.
create index worksheet_results_day_idx on consumables.worksheet_results (worksheet_code, location_id, day);
-- Finding a result by IN (repeats, and the "collected, no result yet" list in build step 2).
create index worksheet_results_invoice_idx on consumables.worksheet_results (invoice_number);
-- A row can be repeated once: two people repeating the same result at once cannot both win. (NULLs are distinct, so any
-- number of first-entry rows with no supersedes_id are fine.)
create unique index worksheet_results_supersedes_key on consumables.worksheet_results (supersedes_id);

-- Same as every other table: RLS on, no policies (server-only access through the service role).
alter table consumables.worksheet_results enable row level security;

-- ---------------------------------------------------------------------------
-- Permission: record_results
-- ---------------------------------------------------------------------------
-- Enter results on the lab worksheets (Lab > Worksheets) at the person's working location. The built-in Distributor and
-- Supervisor get it, because bench staff are Distributors today. ADMIN is locked (its permissions come from the
-- application code) and is updated only so the stored row matches. Custom roles do not have it until an admin ticks it on
-- Admin > Roles. Voiding a result uses the existing `void` permission. Safe to run again.
update consumables.roles
set permissions = array_append(permissions, 'record_results')
where code in ('DISTRIBUTOR', 'SUPERVISOR', 'ADMIN')
  and not ('record_results' = any (permissions));

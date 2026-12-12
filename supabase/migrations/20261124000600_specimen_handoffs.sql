-- Sending a collected bottle on to another location (docs/handoffs.md).
--
-- A bottle is issued at one place (GOPD) and collected wherever it turns up (Return > Used). From there it often goes
-- on to the lab bench. Sending it on is a two-step hand-off: the sender names the destination, and the destination
-- confirms receipt. Until then the bottle belongs to nobody at the destination, so it cannot be lost in transit without
-- showing as waiting on both screens.
--
-- Confirming writes a NEW collection register row at the destination, with that location's own day code (T14), so the
-- lab's worksheets, its "Awaiting results" list and its register all work from its own book. The row it came from stays
-- in the sender's book, untouched; received_from_entry_id links the two.
--
-- The unit itself (state RETURNED) and the events ledger are NOT touched. A hand-off is a movement of the collected
-- sample, not of stock, and the ledger is append-only. This table is the custody history.
--
-- Nothing changes for existing data. Safe to run again.

-- A row made by a hand-off has no Return event of its own: it did not come from a return.
alter table consumables.collection_register_entries
  alter column return_event_id drop not null;

-- The row this one was received from, when it was made by confirming a hand-off.
alter table consumables.collection_register_entries
  add column if not exists received_from_entry_id uuid references consumables.collection_register_entries (id);

create table if not exists consumables.specimen_handoffs (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references consumables.units (id),
  -- The collection row being sent: the sender's own row.
  from_entry_id uuid not null references consumables.collection_register_entries (id),
  from_location_id uuid not null references consumables.locations (id),
  to_location_id uuid not null references consumables.locations (id),
  -- SENT = waiting for the destination to confirm. CONFIRMED = received. CANCELLED = taken back by the sender.
  status text not null default 'SENT' check (status in ('SENT', 'CONFIRMED', 'CANCELLED')),
  note text,
  sent_by uuid not null references consumables.users (id),
  sent_at timestamptz not null default now(),
  confirmed_by uuid references consumables.users (id),
  confirmed_at timestamptz,
  -- The destination's own collection row, made on confirmation.
  to_entry_id uuid references consumables.collection_register_entries (id),
  cancelled_by uuid references consumables.users (id),
  cancelled_at timestamptz,
  constraint specimen_handoffs_different_places check (from_location_id <> to_location_id),
  constraint specimen_handoffs_confirmed_together check (
    (status = 'CONFIRMED' and confirmed_by is not null and confirmed_at is not null and to_entry_id is not null)
    or (status <> 'CONFIRMED' and confirmed_by is null and confirmed_at is null and to_entry_id is null)
  ),
  constraint specimen_handoffs_cancelled_together check (
    (status = 'CANCELLED' and cancelled_by is not null and cancelled_at is not null)
    or (status <> 'CANCELLED' and cancelled_by is null and cancelled_at is null)
  )
);

-- A row can be sent on once: while a hand-off is waiting or done, the same row cannot be sent again. A cancelled one
-- frees it. Two people pressing Send at the same moment cannot both win.
create unique index if not exists specimen_handoffs_open_key
  on consumables.specimen_handoffs (from_entry_id)
  where status in ('SENT', 'CONFIRMED');

create index if not exists specimen_handoffs_to_idx on consumables.specimen_handoffs (to_location_id, status);
create index if not exists specimen_handoffs_from_idx on consumables.specimen_handoffs (from_location_id, status);
create index if not exists specimen_handoffs_unit_idx on consumables.specimen_handoffs (unit_id, sent_at);
create index if not exists collection_register_entries_received_from_idx
  on consumables.collection_register_entries (received_from_entry_id);

-- Same as every other table: RLS on, no policies (server-only access through the service role).
alter table consumables.specimen_handoffs enable row level security;

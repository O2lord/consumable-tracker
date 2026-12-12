-- A bottle that comes back to the location it was first sent from goes back into its ORIGINAL collection row (same
-- day code), instead of getting a second row. The hand-off that sent it away is marked returned, so the row stops
-- showing as "sent on" and can be sent again.
--
-- returned_at is set on the first hand-off (the one that sent the bottle away) when the bottle comes back and is
-- confirmed. The partial unique index now ignores a returned hand-off, so the row can be sent on again later.
--
-- Nothing changes for existing data. Safe to run again.

alter table consumables.specimen_handoffs
  add column if not exists returned_at timestamptz;

drop index if exists consumables.specimen_handoffs_open_key;
create unique index if not exists specimen_handoffs_open_key
  on consumables.specimen_handoffs (from_entry_id)
  where status in ('SENT', 'CONFIRMED') and returned_at is null;

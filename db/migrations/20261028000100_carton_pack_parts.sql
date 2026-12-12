-- Carton parts and pack parts: the same lettering as batch parts, one level down each time.
--
--   batch  -> split by cartons: send one carton of a two-carton batch and it is part A, the other part B.
--   carton -> split by packs:   send one pack from an 18-pack carton and the carton has a part A, and so on to R.
--   pack   -> split by bottles: send a few bottles from a pack of 100 and the pack has a part A, and so on.
--
-- Rules (the same as transfer_batch_parts, see 20261007000700_transfer_batch_parts.sql):
--   * The letter is assigned when the transfer is CONFIRMED (dispatched), never on a draft, so a cancelled draft
--     never uses up a letter.
--   * A carton or pack only gets a letter when the transfer takes PART of it. One that goes whole is not split, so it
--     has no part; the level above it (carton or batch) carries the letter instead.
--   * The service locks the carton and pack rows before assigning, so two simultaneous dispatches cannot both get the
--     same letter. The unique constraints below are the backstop.
--   * Letters run A..Z, then AA, AB, ... (spreadsheet style).
--
-- No backfill: transfers dispatched before this existed keep their batch part only.
--
-- Same rules as the other tables: server-only access, RLS on with no policies.

create table consumables.transfer_carton_parts (
  id uuid primary key default gen_random_uuid(),
  carton_id uuid not null references consumables.cartons (id),
  transfer_id uuid not null references consumables.transfers (id) on delete restrict,
  part_letter text not null check (part_letter ~ '^[A-Z]{1,3}$'),
  created_at timestamptz not null default now(),
  constraint transfer_carton_parts_carton_letter_uq unique (carton_id, part_letter),
  constraint transfer_carton_parts_carton_transfer_uq unique (carton_id, transfer_id)
);
create index transfer_carton_parts_transfer_idx on consumables.transfer_carton_parts (transfer_id);

alter table consumables.transfer_carton_parts enable row level security;

create table consumables.transfer_pack_parts (
  id uuid primary key default gen_random_uuid(),
  pack_id uuid not null references consumables.packs (id),
  transfer_id uuid not null references consumables.transfers (id) on delete restrict,
  part_letter text not null check (part_letter ~ '^[A-Z]{1,3}$'),
  created_at timestamptz not null default now(),
  constraint transfer_pack_parts_pack_letter_uq unique (pack_id, part_letter),
  constraint transfer_pack_parts_pack_transfer_uq unique (pack_id, transfer_id)
);
create index transfer_pack_parts_transfer_idx on consumables.transfer_pack_parts (transfer_id);

alter table consumables.transfer_pack_parts enable row level security;

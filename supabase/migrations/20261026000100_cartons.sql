-- Cartons: a barcode on every carton, and parent links from bottle to pack to carton to delivery.
--
-- Level structure of a delivery (each level has its own barcode):
--
--   DV  delivery   consumables.deliveries   (already existed)
--   CN  carton     consumables.cartons      (new)
--   PK  pack       consumables.packs        (already existed for pack and roll items; now also for bottles in packs)
--   CT  item       consumables.units        (already existed: one per bottle, tube or blood bag)
--
-- Every link is nullable: stock received before this change, and stock received by the piece, has no carton or pack
-- above it. A batch (one item line of a delivery) keeps its own BT label and still points at the delivery.
--
-- Like packs, cartons and the new links give identity and containment only. The batch ledger (events,
-- v_quantity_balance, v_loose_pieces) is still the only authority on how much stock a location holds, and nothing that
-- reads it changes.
--
-- packs.pieces_per_pack and pieces_remaining mean "sealed" for QUANTITY items. For a pack of bottles (SERIAL) the
-- bottles in `units` are the truth: pieces_remaining is written once at receipt and never maintained.
--
-- item_types.packs_per_carton is the number of packs (bags, rolls, bottles) in one carton as delivered. With
-- pack_size (pieces per pack) it lets a delivery be counted in cartons. Null means the item has no carton size.

alter table consumables.item_types
  add column packs_per_carton integer
    check (packs_per_carton is null or packs_per_carton >= 1);

create table consumables.cartons (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  batch_id uuid not null references consumables.batches (id),
  item_type_id uuid not null references consumables.item_types (id),
  -- The delivery the batch arrived in, copied here so "everything in this delivery" needs no join through batches.
  delivery_id uuid references consumables.deliveries (id),
  -- Where the carton was received. Not kept in step with transfers yet; the scanning step will.
  location_id uuid not null references consumables.locations (id),
  -- What the carton held when it was received: packs, or the items themselves when the item has no pack level.
  packs_count integer not null check (packs_count >= 1),
  pieces_count integer not null check (pieces_count >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index cartons_batch_idx on consumables.cartons (batch_id);
create index cartons_delivery_idx on consumables.cartons (delivery_id) where delivery_id is not null;
create index cartons_location_idx on consumables.cartons (location_id);

create trigger cartons_updated_at before update on consumables.cartons
  for each row execute function consumables.set_updated_at();

-- Same as every other table: RLS on, no policies (server-only access).
alter table consumables.cartons enable row level security;

alter table consumables.packs
  add column carton_id uuid references consumables.cartons (id);
create index packs_carton_idx on consumables.packs (carton_id) where carton_id is not null;

-- A bottle points at its pack and, for "everything in this carton" lookups, at its carton too. A bottle in a carton
-- with no pack level (a carton of 6 bottles) has a carton and no pack.
alter table consumables.units
  add column pack_id uuid references consumables.packs (id),
  add column carton_id uuid references consumables.cartons (id);
create index units_pack_idx on consumables.units (pack_id) where pack_id is not null;
create index units_carton_idx on consumables.units (carton_id) where carton_id is not null;

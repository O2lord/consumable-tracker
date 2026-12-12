-- Conversions: a lab turns stock it holds into a different item (concentrated formalin into a dilute working solution).
--
-- The input leaves the shelf and the output arrives on it in one transaction, and the two are linked so a dilute
-- bottle can be traced back to the concentrate batch it came from.
--
-- How it fits the ledger (same approach as loose pieces and USED):
--   * Two new event types. CONVERTED_OUT takes the input off the shelf, CONVERTED_IN puts the output on it (against a
--     new batch for the output item). Both follow the existing quantity / pieces split: whole units in `quantity`,
--     loose pieces in `pieces` with quantity 0. Taking 200 mL from a sealed 1 L pack is an OPENED event (-1 sealed,
--     +1000 loose) followed by a CONVERTED_OUT of 200 pieces, exactly as Used for test does it.
--   * v_quantity_balance, v_loose_pieces and location_reconciliation learn the two types, so the shelf figures, stock
--     counts and the reconciliation report stay correct. The dashboard keeps its own copy of these sums in
--     dashboard.service.ts; that is updated in the same change.
--   * CONVERTED_OUT is deliberately NOT in v_quantity_issued_outstanding (nothing is owed back) and is not "used":
--     the used figures on the dashboard and Stock here do not count it.
--
-- Tables:
--   * conversion_recipes: what an admin defines once. One input item, one output item, a fixed ratio, a shelf life.
--       input_amount : output_amount is the ratio, in the measure each item is counted in at the bench (a pack item or
--       a reagent counted in tests is counted in loose pieces, anything else in its own unit). 1 : 10 means every 1 mL
--       of concentrate makes 10 mL of the working solution. The service refuses an input that would not give a whole
--       number of output units.
--   * conversions: one row per conversion (who, where, when, which recipe).
--   * conversion_lines: the batches taken (INPUT, one line per batch drawn, earliest expiry first) and the batch made
--       (OUTPUT), each pointing at its ledger event.
--
-- Nothing changes for existing data: no CONVERTED event exists yet. A conversion cannot be voided yet; that comes
-- with its own migration.

-- ---------------------------------------------------------------------------
-- events: allow the two new types. The list is the one from 20261012000200_loose_pieces.sql plus the new ones.
-- ---------------------------------------------------------------------------
alter table consumables.events drop constraint if exists events_type_check;
alter table consumables.events
  add constraint events_type_check check (type in (
    'STOCKED', 'DISPATCHED', 'RECEIVED', 'ISSUED', 'USED', 'RETURNED', 'RETURNED_UNUSED',
    'VOIDED', 'WASTED', 'ADJUSTED', 'MISSING_IN_TRANSIT', 'FOUND', 'WRITTEN_OFF', 'OPENED',
    'CONVERTED_OUT', 'CONVERTED_IN'
  ));

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table consumables.conversion_recipes (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  input_item_type_id uuid not null references consumables.item_types (id),
  output_item_type_id uuid not null references consumables.item_types (id),
  input_amount integer not null check (input_amount >= 1),
  output_amount integer not null check (output_amount >= 1),
  -- Days from the day of conversion until the output expires. Null means the output does not expire.
  shelf_life_days integer check (shelf_life_days is null or shelf_life_days >= 1),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint conversion_recipes_different_items check (input_item_type_id <> output_item_type_id)
);
create index conversion_recipes_input_idx on consumables.conversion_recipes (input_item_type_id);

create trigger conversion_recipes_updated_at before update on consumables.conversion_recipes
  for each row execute function consumables.set_updated_at();

create table consumables.conversions (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  recipe_id uuid not null references consumables.conversion_recipes (id),
  location_id uuid not null references consumables.locations (id),
  converted_by uuid not null references consumables.users (id),
  converted_at timestamptz not null default now(),
  note text,
  created_at timestamptz not null default now()
);
create index conversions_location_idx on consumables.conversions (location_id, converted_at desc);
create index conversions_recipe_idx on consumables.conversions (recipe_id);

create table consumables.conversion_lines (
  id uuid primary key default gen_random_uuid(),
  conversion_id uuid not null references consumables.conversions (id),
  direction text not null check (direction in ('INPUT', 'OUTPUT')),
  item_type_id uuid not null references consumables.item_types (id),
  batch_id uuid not null references consumables.batches (id),
  -- In loose pieces when in_pieces, otherwise in the item's own unit.
  quantity integer not null check (quantity >= 1),
  in_pieces boolean not null default false,
  -- The CONVERTED_OUT (INPUT line) or CONVERTED_IN (OUTPUT line) event that moved the stock.
  event_id uuid not null unique references consumables.events (id),
  created_at timestamptz not null default now()
);
create index conversion_lines_conversion_idx on consumables.conversion_lines (conversion_id);
create index conversion_lines_batch_idx on consumables.conversion_lines (batch_id);

-- Same as every other table: RLS on, no policies (server-only access).
alter table consumables.conversion_recipes enable row level security;
alter table consumables.conversions enable row level security;
alter table consumables.conversion_lines enable row level security;

-- ---------------------------------------------------------------------------
-- v_quantity_balance: sealed packs and whole units. The only change is the two CONVERTED lines.
-- ---------------------------------------------------------------------------
create or replace view consumables.v_quantity_balance with (security_invoker = true) as
select
  e.batch_id,
  b.code as batch_code,
  it.id as item_type_id,
  it.name as item_name,
  e.location_id,
  sum(
    case
      when e.type = 'STOCKED' then e.quantity
      when e.type = 'RECEIVED' then e.quantity
      when e.type = 'FOUND' then e.quantity
      when e.type = 'DISPATCHED' then -e.quantity
      when e.type = 'ADJUSTED' then e.quantity
      when e.type = 'ISSUED' then -e.quantity
      when e.type = 'USED' then -e.quantity
      when e.type = 'CONVERTED_OUT' then -e.quantity
      when e.type = 'CONVERTED_IN' then e.quantity
      when e.type = 'RETURNED_UNUSED' then e.quantity
      when e.type = 'OPENED' then -e.quantity
      when e.type = 'WASTED' and coalesce(e.payload ->> 'source', '') <> 'RETURN' then -e.quantity
      else 0
    end
  )::int as on_hand
from consumables.events e
join consumables.batches b on b.id = e.batch_id
join consumables.item_types it on it.id = b.item_type_id
where e.unit_id is null and e.batch_id is not null
group by e.batch_id, b.code, it.id, it.name, e.location_id;

-- ---------------------------------------------------------------------------
-- v_loose_pieces: same columns as before. CONVERTED_IN adds pieces, CONVERTED_OUT takes them off.
-- ---------------------------------------------------------------------------
create or replace view consumables.v_loose_pieces with (security_invoker = true) as
select
  e.batch_id,
  e.location_id,
  sum(
    case
      when e.type in ('OPENED', 'RECEIVED', 'FOUND', 'CONVERTED_IN') then e.pieces
      when e.type in ('DISPATCHED', 'ISSUED', 'USED', 'CONVERTED_OUT') then -e.pieces
      when e.type = 'ADJUSTED' and coalesce(e.payload ->> 'piecesDirection', '') = 'REMOVE' then -e.pieces
      when e.type = 'ADJUSTED' then e.pieces
      else 0
    end
  )::int as loose
from consumables.events e
where e.unit_id is null and e.batch_id is not null and e.pieces > 0
group by e.batch_id, e.location_id;

-- ---------------------------------------------------------------------------
-- location_reconciliation: the same function plus `converted_out` and `converted_in` columns (stock taken into and
-- made by conversions in the period). Both move the shelf, so closing stays equal to v_quantity_balance. Return type
-- changes (new columns), so the function is dropped and recreated. The report reads it with select *, so the extra
-- columns break nothing.
-- ---------------------------------------------------------------------------
drop function consumables.location_reconciliation(timestamptz, timestamptz);

create function consumables.location_reconciliation(p_from timestamptz, p_to timestamptz)
returns table (
  location_id uuid,
  location_name text,
  item_type_id uuid,
  item_name text,
  tracking_mode consumables.tracking_mode,
  opening integer,
  stocked integer,
  received integer,
  found integer,
  dispatched integer,
  issued integer,
  returned_used integer,
  restocked integer,
  voided_or_wasted integer,
  missing integer,
  closing integer,
  on_hand_now integer,
  actual_in_stock integer,
  unaccounted integer,
  opened integer,
  used integer,
  converted_out integer,
  converted_in integer
)
language sql
stable
as $$
  with deltas as (
    select
      e.location_id,
      it.id as item_type_id,
      e.type,
      e.quantity,
      e.recorded_at,
      case
        when e.type in ('STOCKED', 'RECEIVED', 'FOUND', 'RETURNED_UNUSED', 'ADJUSTED', 'CONVERTED_IN') then e.quantity
        when e.type in ('DISPATCHED', 'ISSUED', 'USED', 'OPENED', 'CONVERTED_OUT') then -e.quantity
        when e.type = 'VOIDED' and e.from_state = 'IN_STOCK' then -e.quantity
        when e.type = 'WASTED' and coalesce(e.payload ->> 'source', '') <> 'RETURN' then -e.quantity
        else 0
      end as delta
    from consumables.events e
    join consumables.batches b on b.id = e.batch_id
    join consumables.item_types it on it.id = b.item_type_id
    where e.batch_id is not null
  ),
  agg as (
    select
      d.location_id,
      d.item_type_id,
      coalesce(sum(d.delta) filter (where d.recorded_at < p_from), 0) as opening,
      coalesce(sum(d.quantity) filter (where d.type = 'STOCKED' and d.recorded_at >= p_from and d.recorded_at < p_to), 0) as stocked,
      coalesce(sum(d.quantity) filter (where d.type = 'RECEIVED' and d.recorded_at >= p_from and d.recorded_at < p_to), 0) as received,
      coalesce(sum(d.quantity) filter (where d.type = 'FOUND' and d.recorded_at >= p_from and d.recorded_at < p_to), 0) as found,
      coalesce(sum(d.quantity) filter (where d.type = 'DISPATCHED' and d.recorded_at >= p_from and d.recorded_at < p_to), 0) as dispatched,
      coalesce(sum(d.quantity) filter (where d.type = 'ISSUED' and d.recorded_at >= p_from and d.recorded_at < p_to), 0) as issued,
      coalesce(sum(d.quantity) filter (where d.type = 'RETURNED' and d.recorded_at >= p_from and d.recorded_at < p_to), 0) as returned_used,
      coalesce(sum(d.quantity) filter (where d.type = 'RETURNED_UNUSED' and d.recorded_at >= p_from and d.recorded_at < p_to), 0) as restocked,
      coalesce(sum(d.quantity) filter (where d.type in ('VOIDED', 'WASTED') and d.recorded_at >= p_from and d.recorded_at < p_to), 0) as voided_or_wasted,
      coalesce(sum(d.quantity) filter (where d.type = 'MISSING_IN_TRANSIT' and d.recorded_at >= p_from and d.recorded_at < p_to), 0) as missing,
      coalesce(sum(d.quantity) filter (where d.type = 'OPENED' and d.recorded_at >= p_from and d.recorded_at < p_to), 0) as opened,
      coalesce(sum(d.quantity) filter (where d.type = 'USED' and d.recorded_at >= p_from and d.recorded_at < p_to), 0) as used,
      coalesce(sum(d.quantity) filter (where d.type = 'CONVERTED_OUT' and d.recorded_at >= p_from and d.recorded_at < p_to), 0) as converted_out,
      coalesce(sum(d.quantity) filter (where d.type = 'CONVERTED_IN' and d.recorded_at >= p_from and d.recorded_at < p_to), 0) as converted_in,
      coalesce(sum(d.delta) filter (where d.recorded_at < p_to), 0) as closing,
      coalesce(sum(d.delta), 0) as on_hand_now
    from deltas d
    group by d.location_id, d.item_type_id
  ),
  actual as (
    select u.current_location_id as location_id, u.item_type_id, count(*)::integer as n
    from consumables.units u
    where u.state = 'IN_STOCK'
    group by u.current_location_id, u.item_type_id
  )
  select
    a.location_id,
    l.name,
    a.item_type_id,
    it.name,
    it.tracking_mode,
    a.opening::integer,
    a.stocked::integer,
    a.received::integer,
    a.found::integer,
    a.dispatched::integer,
    a.issued::integer,
    a.returned_used::integer,
    a.restocked::integer,
    a.voided_or_wasted::integer,
    a.missing::integer,
    a.closing::integer,
    a.on_hand_now::integer,
    case when it.tracking_mode = 'SERIAL' then coalesce(ac.n, 0) end,
    case when it.tracking_mode = 'SERIAL' then coalesce(ac.n, 0) - a.on_hand_now::integer end,
    a.opened::integer,
    a.used::integer,
    a.converted_out::integer,
    a.converted_in::integer
  from agg a
  join consumables.locations l on l.id = a.location_id
  join consumables.item_types it on it.id = a.item_type_id
  left join actual ac on ac.location_id = a.location_id and ac.item_type_id = a.item_type_id
  order by l.name, it.name
$$;

-- ---------------------------------------------------------------------------
-- Two new permissions, chosen per role on Admin > Roles like every other one.
--   record_conversion : do a conversion at the lab (Lab > Conversion). Built-in Distributor and Supervisor get it,
--                       because they are who record bench usage today. Custom roles do not until an admin ticks it.
--   manage_conversions: define the conversion recipes (Admin > Conversions). Admin only; ADMIN is locked, so its
--                       permissions come from the application code and is updated here only so the stored row matches.
-- Both statements are safe to run again.
-- ---------------------------------------------------------------------------
update consumables.roles
set permissions = array_append(permissions, 'record_conversion')
where code in ('DISTRIBUTOR', 'SUPERVISOR', 'ADMIN')
  and not ('record_conversion' = any (permissions));

update consumables.roles
set permissions = array_append(permissions, 'manage_conversions')
where code = 'ADMIN'
  and not ('manage_conversions' = any (permissions));

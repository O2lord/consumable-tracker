-- Decimal quantities. An item counted in a measured unit (litre, mL, kg ...) can now hold a part of that unit, so
-- 0.1 litre comes off a litre item as 0.1 litre and the item stays counted in litres. Before this the ledger held
-- whole numbers only, and a part of a unit meant switching the item to a finer unit (litre to dL to cL).
--
-- What changes: every column that holds an amount of an item's own unit goes from integer to numeric(18,6). Every
-- existing value is kept exactly (3 becomes 3.000000). Six decimals is the same reach as the unit table in
-- lib/units.ts (a microlitre in a litre).
--
-- What does not change: loose pieces (events.pieces, counted_pieces, expected_pieces, pieces_remaining ...), pack and
-- carton counts, pack sizes and tests-per-unit stay whole numbers. A pack item is still counted in whole packs plus
-- whole loose pieces; only the quantity of an item counted in its own measured unit can have a fractional part.
--
-- Views and the reconciliation function read these columns, and Postgres will not retype a column a view uses, so
-- they are dropped first and recreated at the end with the same names and columns. The only difference is that the
-- quantities they return are `double precision` instead of `integer`, so the app (and raw SQL) still reads plain JS
-- numbers. The sums are done in numeric (exact) and cast once at the end. v_loose_pieces and v_orphan_issues do not
-- read a retyped column, so they are left alone.
--
-- The ledger stays append-only: retyping a column does not fire the events_reject_mutation trigger (no row is
-- updated) and no event is added or changed.

-- ---------------------------------------------------------------------------
-- 1. Drop what depends on the columns
-- ---------------------------------------------------------------------------
drop view if exists consumables.v_quantity_balance;
drop view if exists consumables.v_quantity_issued_outstanding;
drop view if exists consumables.v_unverified_issues;
drop view if exists consumables.v_issue_overrides;
drop view if exists consumables.v_open_discrepancies;
drop function if exists consumables.location_reconciliation(timestamptz, timestamptz);

-- ---------------------------------------------------------------------------
-- 2. Retype the columns (existing whole numbers are kept as they are)
-- ---------------------------------------------------------------------------
alter table consumables.item_types
  alter column reorder_level type numeric(18, 6);

alter table consumables.batches
  alter column quantity type numeric(18, 6);

alter table consumables.events
  alter column quantity type numeric(18, 6);

alter table consumables.transfer_items
  alter column quantity_dispatched type numeric(18, 6),
  alter column quantity_received type numeric(18, 6),
  alter column quantity_missing type numeric(18, 6),
  alter column quantity_found type numeric(18, 6),
  alter column quantity_written_off type numeric(18, 6);

alter table consumables.links
  alter column quantity type numeric(18, 6);

alter table consumables.test_standard_items
  alter column quantity type numeric(18, 6);

alter table consumables.stock_request_lines
  alter column quantity_requested type numeric(18, 6),
  alter column quantity_approved type numeric(18, 6),
  alter column quantity_dispatched type numeric(18, 6),
  alter column quantity_received type numeric(18, 6);

alter table consumables.par_levels
  alter column target_quantity type numeric(18, 6),
  alter column minimum_quantity type numeric(18, 6);

alter table consumables.stock_count_lines
  alter column counted_quantity type numeric(18, 6),
  alter column expected_quantity type numeric(18, 6);

alter table consumables.conversion_lines
  alter column quantity type numeric(18, 6);

-- ---------------------------------------------------------------------------
-- 3. Recreate the views and the function (definitions from the latest earlier migrations, casts changed)
-- ---------------------------------------------------------------------------

-- On-hand quantity per batch per location. From 20261103000300_conversion_void.sql.
create view consumables.v_quantity_balance with (security_invoker = true) as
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
      when e.type = 'CONVERTED_OUT_VOIDED' then e.quantity
      when e.type = 'CONVERTED_IN_VOIDED' then -e.quantity
      when e.type = 'RETURNED_UNUSED' then e.quantity
      when e.type = 'OPENED' then -e.quantity
      when e.type = 'WASTED' and coalesce(e.payload ->> 'source', '') <> 'RETURN' then -e.quantity
      else 0
    end
  )::double precision as on_hand
from consumables.events e
join consumables.batches b on b.id = e.batch_id
join consumables.item_types it on it.id = b.item_type_id
where e.unit_id is null and e.batch_id is not null
group by e.batch_id, b.code, it.id, it.name, e.location_id;

-- Quantity issued from a location and not yet returned or written off. From 20261007000100_issue_return_void.sql.
create view consumables.v_quantity_issued_outstanding with (security_invoker = true) as
select
  e.batch_id,
  e.location_id,
  sum(
    case
      when e.type = 'ISSUED' then e.quantity
      when e.type = 'RETURNED_UNUSED' then -e.quantity
      when e.type = 'WASTED' and e.payload ->> 'source' = 'RETURN' then -e.quantity
      else 0
    end
  )::double precision as outstanding
from consumables.events e
where e.unit_id is null and e.batch_id is not null
group by e.batch_id, e.location_id;

-- From 20261007000200_reports.sql. `quantity` is cast so the app reads a number, not numeric text.
create view consumables.v_unverified_issues with (security_invoker = true) as
select
  k.id as link_id,
  k.reference_type,
  k.reference_ref,
  k.test_code,
  k.patient_hospital_no,
  k.patient_type,
  k.quantity::double precision as quantity,
  coalesce(u.serial, b.code) as item_ref,
  it.name as item_name,
  k.location_id,
  l.name as location_name,
  k.issued_by,
  us.name as issued_by_name,
  k.created_at as issued_at,
  k.cleared_at
from consumables.links k
join consumables.batches b on b.id = k.batch_id
join consumables.item_types it on it.id = b.item_type_id
join consumables.locations l on l.id = k.location_id
join consumables.users us on us.id = k.issued_by
left join consumables.units u on u.id = k.unit_id
where k.payment_check = 'UNVERIFIED';

create view consumables.v_issue_overrides with (security_invoker = true) as
select
  k.id as link_id,
  k.reference_type,
  k.reference_ref,
  k.patient_hospital_no,
  k.quantity::double precision as quantity,
  coalesce(u.serial, b.code) as item_ref,
  it.name as item_name,
  l.name as location_name,
  us.name as issued_by_name,
  ov.name as override_by_name,
  k.override_reason,
  k.created_at as issued_at
from consumables.links k
join consumables.batches b on b.id = k.batch_id
join consumables.item_types it on it.id = b.item_type_id
join consumables.locations l on l.id = k.location_id
join consumables.users us on us.id = k.issued_by
join consumables.users ov on ov.id = k.override_by
left join consumables.units u on u.id = k.unit_id
where k.override_by is not null;

-- From 20261007000000_transfers.sql.
create view consumables.v_open_discrepancies with (security_invoker = true) as
select
  ti.id as transfer_item_id,
  t.id as transfer_id,
  t.code as transfer_code,
  t.status as transfer_status,
  t.from_location_id,
  lf.name as from_location_name,
  t.to_location_id,
  lt.name as to_location_name,
  t.receipt_closed_at,
  ti.unit_id,
  u.serial,
  u.state as unit_state,
  b.id as batch_id,
  b.code as batch_code,
  it.name as item_name,
  ti.quantity_dispatched::double precision as quantity_dispatched,
  coalesce(ti.quantity_received, 0)::double precision as quantity_received,
  ti.quantity_missing::double precision as quantity_missing,
  ti.quantity_found::double precision as quantity_found,
  ti.quantity_written_off::double precision as quantity_written_off,
  (ti.quantity_missing - ti.quantity_found - ti.quantity_written_off)::double precision as quantity_outstanding
from consumables.transfer_items ti
join consumables.transfers t on t.id = ti.transfer_id
join consumables.locations lf on lf.id = t.from_location_id
join consumables.locations lt on lt.id = t.to_location_id
left join consumables.units u on u.id = ti.unit_id
join consumables.batches b on b.id = coalesce(ti.batch_id, u.batch_id)
join consumables.item_types it on it.id = b.item_type_id
where ti.quantity_missing > ti.quantity_found + ti.quantity_written_off;

-- From 20261103000300_conversion_void.sql. Same columns; the quantities are double precision instead of integer.
create function consumables.location_reconciliation(p_from timestamptz, p_to timestamptz)
returns table (
  location_id uuid,
  location_name text,
  item_type_id uuid,
  item_name text,
  tracking_mode consumables.tracking_mode,
  opening double precision,
  stocked double precision,
  received double precision,
  found double precision,
  dispatched double precision,
  issued double precision,
  returned_used double precision,
  restocked double precision,
  voided_or_wasted double precision,
  missing double precision,
  closing double precision,
  on_hand_now double precision,
  actual_in_stock double precision,
  unaccounted double precision,
  opened double precision,
  used double precision,
  converted_out double precision,
  converted_in double precision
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
        when e.type in ('STOCKED', 'RECEIVED', 'FOUND', 'RETURNED_UNUSED', 'ADJUSTED', 'CONVERTED_IN', 'CONVERTED_OUT_VOIDED') then e.quantity
        when e.type in ('DISPATCHED', 'ISSUED', 'USED', 'OPENED', 'CONVERTED_OUT', 'CONVERTED_IN_VOIDED') then -e.quantity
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
      -- Net of reversals: a voided conversion reads as nothing taken and nothing made.
      coalesce(sum(d.quantity) filter (where d.type = 'CONVERTED_OUT' and d.recorded_at >= p_from and d.recorded_at < p_to), 0)
        - coalesce(sum(d.quantity) filter (where d.type = 'CONVERTED_OUT_VOIDED' and d.recorded_at >= p_from and d.recorded_at < p_to), 0) as converted_out,
      coalesce(sum(d.quantity) filter (where d.type = 'CONVERTED_IN' and d.recorded_at >= p_from and d.recorded_at < p_to), 0)
        - coalesce(sum(d.quantity) filter (where d.type = 'CONVERTED_IN_VOIDED' and d.recorded_at >= p_from and d.recorded_at < p_to), 0) as converted_in,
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
    a.opening::double precision,
    a.stocked::double precision,
    a.received::double precision,
    a.found::double precision,
    a.dispatched::double precision,
    a.issued::double precision,
    a.returned_used::double precision,
    a.restocked::double precision,
    a.voided_or_wasted::double precision,
    a.missing::double precision,
    a.closing::double precision,
    a.on_hand_now::double precision,
    case when it.tracking_mode = 'SERIAL' then coalesce(ac.n, 0)::double precision end,
    case when it.tracking_mode = 'SERIAL' then (coalesce(ac.n, 0) - a.on_hand_now)::double precision end,
    a.opened::double precision,
    a.used::double precision,
    a.converted_out::double precision,
    a.converted_in::double precision
  from agg a
  join consumables.locations l on l.id = a.location_id
  join consumables.item_types it on it.id = a.item_type_id
  left join actual ac on ac.location_id = a.location_id and ac.item_type_id = a.item_type_id
  order by l.name, it.name
$$;

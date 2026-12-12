-- Voiding a conversion. A conversion made by mistake (wrong amount, wrong recipe) is reversed with new ledger events,
-- never by deleting or editing anything: the input goes back on the shelf and the output comes off it.
--
-- Allowed only while nothing from the output batch has moved (no event on it except the CONVERTED_IN that made it),
-- so a bottle of dilute that was already used, sent or counted can never be voided out from under the people using it.
-- The rule is enforced in conversion.service.ts under a lock on the output batch; this migration gives it somewhere to
-- write.
--
-- New event types:
--   CONVERTED_OUT_VOIDED : reverses a CONVERTED_OUT. The input goes back on the shelf (whole units in `quantity`, or
--                          loose pieces in `pieces` with quantity 0, as the original did).
--   CONVERTED_IN_VOIDED  : reverses a CONVERTED_IN. The output comes off the shelf.
-- An OPENED event from the original conversion is NOT reversed: the pack stays open and its millilitres go back to
-- the loose balance, which is where they were taken from.
--
-- v_quantity_balance and v_loose_pieces count the two types. location_reconciliation keeps the same columns: its
-- converted_out and converted_in are NET of the reversals, so a voided conversion shows as nothing taken and nothing
-- made, and closing stock still equals the sum of the movements.
--
-- Tables: conversions gets voided_at / voided_by / void_reason (all set together, or all null), and each conversion
-- line gets the reversal event that undid it.

-- ---------------------------------------------------------------------------
-- events: allow the two new types. The list is the one from 20261103000100_conversions.sql plus the new ones.
-- ---------------------------------------------------------------------------
alter table consumables.events drop constraint if exists events_type_check;
alter table consumables.events
  add constraint events_type_check check (type in (
    'STOCKED', 'DISPATCHED', 'RECEIVED', 'ISSUED', 'USED', 'RETURNED', 'RETURNED_UNUSED',
    'VOIDED', 'WASTED', 'ADJUSTED', 'MISSING_IN_TRANSIT', 'FOUND', 'WRITTEN_OFF', 'OPENED',
    'CONVERTED_OUT', 'CONVERTED_IN', 'CONVERTED_OUT_VOIDED', 'CONVERTED_IN_VOIDED'
  ));

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
alter table consumables.conversions
  add column voided_at timestamptz,
  add column voided_by uuid references consumables.users (id),
  add column void_reason text,
  add constraint conversions_void_together check (
    (voided_at is null and voided_by is null and void_reason is null)
    or (voided_at is not null and voided_by is not null and void_reason is not null)
  );

alter table consumables.conversion_lines
  add column void_event_id uuid unique references consumables.events (id);

-- ---------------------------------------------------------------------------
-- v_quantity_balance: sealed packs and whole units. The only change is the two VOIDED lines.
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
      when e.type = 'CONVERTED_OUT_VOIDED' then e.quantity
      when e.type = 'CONVERTED_IN_VOIDED' then -e.quantity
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
-- v_loose_pieces: same columns as before. Reversing a CONVERTED_OUT gives its pieces back.
-- ---------------------------------------------------------------------------
create or replace view consumables.v_loose_pieces with (security_invoker = true) as
select
  e.batch_id,
  e.location_id,
  sum(
    case
      when e.type in ('OPENED', 'RECEIVED', 'FOUND', 'CONVERTED_IN', 'CONVERTED_OUT_VOIDED') then e.pieces
      when e.type in ('DISPATCHED', 'ISSUED', 'USED', 'CONVERTED_OUT', 'CONVERTED_IN_VOIDED') then -e.pieces
      when e.type = 'ADJUSTED' and coalesce(e.payload ->> 'piecesDirection', '') = 'REMOVE' then -e.pieces
      when e.type = 'ADJUSTED' then e.pieces
      else 0
    end
  )::int as loose
from consumables.events e
where e.unit_id is null and e.batch_id is not null and e.pieces > 0
group by e.batch_id, e.location_id;

-- ---------------------------------------------------------------------------
-- location_reconciliation: same signature and columns as 20261103000100_conversions.sql, so `create or replace` is
-- enough. Two changes: the new types move the shelf, and converted_out / converted_in are net of the reversals.
-- ---------------------------------------------------------------------------
create or replace function consumables.location_reconciliation(p_from timestamptz, p_to timestamptz)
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

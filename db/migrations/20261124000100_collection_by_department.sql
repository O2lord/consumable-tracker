-- Collection register: one book per department.
--
-- Each lab keeps its own paper collection book, so each department numbers its own day codes: Chem Path and
-- Haematology can both have TH14 on the same Thursday. The department is the location the bottle was returned at (a
-- bottle can only be returned where it was issued, so this is the working location of the person collecting).
--
--   collection_register_entries  gains location_id; the safety-net unique key becomes (day, location_id, day_no).
--   collection_day_counters      is now one row per Lagos day AND location: primary key (day, location_id).
--
-- Existing rows: location_id is filled from the location of each row's RETURNED event (events.location_id, never
-- null). The counters are rebuilt from the entries as the highest number each location has used on each day, so the
-- next code of a location carries on after its own last one. Numbers already handed out are never changed.
-- Safe to run again.

alter table consumables.collection_register_entries
  add column if not exists location_id uuid references consumables.locations (id);

update consumables.collection_register_entries e
set location_id = ev.location_id
from consumables.events ev
where ev.id = e.return_event_id
  and e.location_id is null;

alter table consumables.collection_register_entries
  alter column location_id set not null;

alter table consumables.collection_register_entries
  drop constraint if exists collection_register_entries_day_no_key;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'collection_register_entries_day_location_no_key'
      and conrelid = 'consumables.collection_register_entries'::regclass
  ) then
    alter table consumables.collection_register_entries
      add constraint collection_register_entries_day_location_no_key unique (day, location_id, day_no);
  end if;
end $$;

create index if not exists collection_register_entries_location_idx
  on consumables.collection_register_entries (location_id, day);

-- Counters: rebuilt per day and location from what has actually been handed out.
alter table consumables.collection_day_counters
  add column if not exists location_id uuid references consumables.locations (id);

do $$
begin
  if exists (
    select 1 from consumables.collection_day_counters where location_id is null
  ) then
    delete from consumables.collection_day_counters;
    insert into consumables.collection_day_counters (day, location_id, last_no)
    select day, location_id, max(day_no)
    from consumables.collection_register_entries
    group by day, location_id;
  end if;
end $$;

alter table consumables.collection_day_counters
  alter column location_id set not null;

alter table consumables.collection_day_counters
  drop constraint if exists collection_day_counters_pkey;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'consumables.collection_day_counters'::regclass and contype = 'p'
  ) then
    alter table consumables.collection_day_counters add primary key (day, location_id);
  end if;
end $$;

-- Item types and tests can belong to several labs.
--
-- The single lab_id column (20261128000200) becomes a list, lab_ids: the labs (locations of type LAB) that use the
-- item or run the test. An empty list means every lab, so something shared by all labs is entered once, and something
-- shared by two or three labs names just those. Rows that already name a lab keep it as a one-lab list; rows with no
-- lab stay an empty list (every lab), exactly as they behaved before.
--
-- Run once. Nothing is deleted except the old lab_id column, whose values are copied first. No stock or history changes.

alter table consumables.item_types
  add column lab_ids uuid[] not null default '{}';

alter table consumables.test_catalog
  add column lab_ids uuid[] not null default '{}';

update consumables.item_types set lab_ids = array[lab_id] where lab_id is not null;
update consumables.test_catalog set lab_ids = array[lab_id] where lab_id is not null;

drop index if exists consumables.item_types_lab_idx;
drop index if exists consumables.test_catalog_lab_idx;

alter table consumables.item_types drop column lab_id;
alter table consumables.test_catalog drop column lab_id;

create index item_types_lab_ids_idx on consumables.item_types using gin (lab_ids);
create index test_catalog_lab_ids_idx on consumables.test_catalog using gin (lab_ids);

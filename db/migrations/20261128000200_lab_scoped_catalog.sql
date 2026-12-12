-- Item types and tests belong to a lab.
--
-- Different labs keep different items and run different tests, so each item type and each test now names the lab it
-- belongs to (a location of type LAB). The column is nullable: every row that exists today stays as it is, shown as
-- "No lab yet" in Admin until someone edits it and picks one. New item types and tests must be given a lab in the form.
--
-- Run once. Nothing is deleted and no stock or history changes.

alter table consumables.item_types
  add column lab_id uuid references consumables.locations (id);

alter table consumables.test_catalog
  add column lab_id uuid references consumables.locations (id);

create index item_types_lab_idx on consumables.item_types (lab_id);
create index test_catalog_lab_idx on consumables.test_catalog (lab_id);

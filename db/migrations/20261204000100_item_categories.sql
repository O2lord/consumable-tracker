-- Item type categories: only three kinds now.
--
-- The category decides which fields the item type form shows (a sample container has a container type, a reagent is
-- counted in containers and tests, a lab supply is everything else). Nothing in reports, transfer rules or stock
-- reads it. Where an item may go is allowed_service_roles, and BLOOD_BANK stays as a location service role.
--
-- Remap of existing rows:
--   * SAMPLE_CONTAINER and REAGENT stay as they are.
--   * Any other row that has a container type (for example a formalin bottle filed under an old category) becomes
--     SAMPLE_CONTAINER, because the container type is what tests are matched against and it must not be lost.
--   * Everything else (GENERAL, PHLEBOTOMY, BLOOD_BANK, SURGICAL, PPE and anything typed in by hand) becomes LAB_SUPPLY.
-- Bench supply, tracking mode and every other column are left as they are.
--
-- Old migrations are not edited. They still insert the old category names, which this migration remaps.

update consumables.item_types
  set category = upper(btrim(category))
  where category <> upper(btrim(category));

update consumables.item_types
  set category = 'SAMPLE_CONTAINER'
  where category not in ('SAMPLE_CONTAINER', 'REAGENT')
    and container_type is not null
    and btrim(container_type) <> '';

update consumables.item_types
  set category = 'LAB_SUPPLY'
  where category not in ('SAMPLE_CONTAINER', 'REAGENT');

alter table consumables.item_types
  add constraint item_types_category_check
  check (category in ('SAMPLE_CONTAINER', 'REAGENT', 'LAB_SUPPLY'));

-- Conversions typed by the lab, with no recipes.
--
-- Until now an admin defined a recipe (input item, output item, fixed ratio, shelf life) and the lab only picked it. The
-- lab now does the whole thing at the bench: it picks an item it holds, says how much to take, then picks or types what it
-- makes and how much. So the recipes go, and the one thing a conversion kept from its recipe, the word shown beside the
-- amounts ("mL"), moves onto the conversion itself. The items and quantities were always in conversion_lines.
--
-- Run once. A separate file from 20261103000100_conversions.sql and 20261103000200_conversion_recipe_measure.sql so those
-- stay as they were when applied.

-- 1. The label moves to the conversion. Existing conversions keep the label of the recipe they used.
alter table consumables.conversions
  add column measure_label text not null default 'pieces'
    check (length(btrim(measure_label)) between 1 and 20);

update consumables.conversions c
set measure_label = r.measure_label
from consumables.conversion_recipes r
where r.id = c.recipe_id;

-- 2. No more recipes. Dropping the column also drops its foreign key and its index (conversions_recipe_idx).
alter table consumables.conversions drop column recipe_id;
drop table consumables.conversion_recipes;

-- 3. The admin permission goes with them. Lab > Conversion still needs record_conversion.
update consumables.roles
set permissions = array_remove(permissions, 'manage_conversions')
where 'manage_conversions' = any (permissions);

-- Conversion recipes: the word shown beside the amounts ("200 mL", not "200 pieces").
--
-- The ledger counts a pack item's loose pieces and an output item's own unit, and neither has a name for what one
-- piece is. The recipe carries it: measure_label is the word used for the input and output amounts on the Conversion
-- page and the recipe form. Display only; it never changes a quantity. A separate file from
-- 20261103000100_conversions.sql so that migration can stay as it was when it was applied.

alter table consumables.conversion_recipes
  add column measure_label text not null default 'pieces'
    check (length(btrim(measure_label)) between 1 and 20);

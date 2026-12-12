-- A conversion can take several items and make several items, each counted in its own unit.
--
-- A line's quantity is a whole number of the item's unit at the time. The unit of an item can change later (litre to
-- mL, see the unit change on Item types), so each line now keeps the unit its quantity was counted in. That keeps the
-- Conversion list honest after a unit change, and lets a void refuse when the item has been rescaled since (putting
-- 1 back as "1 mL" when it was taken as 1 litre would be wrong).
--
-- Nullable: lines made before this have no unit stored and are shown as before (the item's own unit when it is a
-- measured one, otherwise the label of the conversion).

alter table consumables.conversion_lines
  add column unit text check (unit is null or length(btrim(unit)) between 1 and 20);

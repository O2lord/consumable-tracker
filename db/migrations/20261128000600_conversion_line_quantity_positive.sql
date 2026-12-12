-- A conversion line may hold a part of a unit (0.1 litre).
--
-- 20261128000500_decimal_quantities.sql retyped conversion_lines.quantity from integer to numeric(18, 6) but left the
-- check from 20261103000100_conversions.sql in place: `check (quantity >= 1)`. That check refuses 0.1, so every
-- conversion of a part of a unit failed at the insert (SQLSTATE 23514) and the whole transaction rolled back.
-- The rule that is still wanted is "more than zero".

alter table consumables.conversion_lines
  drop constraint if exists conversion_lines_quantity_check;

alter table consumables.conversion_lines
  add constraint conversion_lines_quantity_positive check (quantity > 0);

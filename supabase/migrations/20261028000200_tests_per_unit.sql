-- Tests per container: how many tests one container of a reagent covers (100 litres of formalin = 100 tests).
--
-- Null means the item is not counted in tests. When it is set, the application also keeps pack_size equal to it, so a
-- container opened at the bench adds that many "pieces" (one piece is one test) to the loose balance and every test
-- recorded under Used for test takes one piece off, with the same ledger events and views a pack item already uses.
-- The ledger and the views do not change. Existing items are untouched.

alter table consumables.item_types
  add column if not exists tests_per_unit integer
  check (tests_per_unit is null or (tests_per_unit >= 1 and tests_per_unit <= 100000));

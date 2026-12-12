-- Registers: show each test as its catalog code with the investigation (IX) number beside it, not the full test name.
--
--   issue_register_entries       gains test_refs: one entry per investigation on the bottle, "GXM IXS797".
--   collection_register_entries  gains test_refs, copied from the issue row at collection.
--
-- `tests` (the full names) is kept: it is still searched, and it is what rows written before this column show. Rows
-- written before this migration have no test_refs, and the registers fall back to the names for them.
-- Safe to run again.

alter table consumables.issue_register_entries
  add column if not exists test_refs text[] not null default '{}';

alter table consumables.collection_register_entries
  add column if not exists test_refs text[] not null default '{}';

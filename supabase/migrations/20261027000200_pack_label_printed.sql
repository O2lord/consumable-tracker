-- Which pack labels have been printed. A pack label counts as printed when its PDF or printer job is produced
-- (the preview does not count), so the store can see at a glance which packs still need a label stuck on.
--
--   label_printed_at   when it was last printed; null means it never has been
--   label_print_count  how many times, so a reprint is visible
--
-- Packs that exist today start as not printed. Nothing else reads these columns: they are a checklist, not a record
-- the ledger depends on.

alter table consumables.packs
  add column label_printed_at timestamptz,
  add column label_print_count integer not null default 0 check (label_print_count >= 0);

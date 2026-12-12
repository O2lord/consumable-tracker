-- Item label codes: a bottle's serial starts with a two-letter code for its item, so the label says what it is.
--
--   PT07D81GN8D   a plain tube       (PT = plain tube)
--   ED4K2M9QXR1   an EDTA tube       (ED = EDTA)
--
-- Only bottles (units) use it. Cartons, packs, batches and deliveries keep CN, PK, BT and DV, so a scan of those
-- still says which level it is and the bottle's own page says everything else. Bottles made before this have a CT
-- prefix and stay valid: nothing is relabelled.
--
-- The code is two letters from the serial alphabet (no I, L, O or U, which read as other characters), and never one
-- of the prefixes that already mean something. It is only used for serial items; others keep it null. An item without
-- one is given a suggested code the first time bottles are made for it (see stock-in.service.ts), and an admin can
-- set it before that or change it until bottles with that code exist.

alter table consumables.item_types
  add column label_code text
    check (
      label_code is null
      or (label_code ~ '^[ABCDEFGHJKMNPQRSTVWXYZ]{2}$' and label_code not in ('CT', 'BT', 'DV', 'PK', 'CN'))
    );

-- Two items can never share a code, or a label would not say which item it is.
create unique index item_types_label_code_key on consumables.item_types (label_code) where label_code is not null;

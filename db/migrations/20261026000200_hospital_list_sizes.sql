-- The hospital store's confirmed pack and carton sizes (handwritten list, 2026-10-25), and the items it separates.
--
-- Rules for this file:
--  - Items that are on the store's list take its names where the list splits them (blood bag 450 ml and 250 ml, yellow
--    and blue pipette tips, small and big ziploc) and its sizes (pieces per pack, packs per carton).
--  - Items that are NOT on the list are left exactly as they are (tourniquets, Rohren tubes, Pasture pipettes, and the
--    21G/23G split of the vacutainer needles, which both take the list's single "Vacutainer needle" sizes).
--  - A size an admin has already confirmed is never overwritten, and a pack size is not changed once any loose piece
--    of that item has moved (it would silently change old balances; see updateItemType in catalog.service.ts).
--    packs_per_carton is new, so it is always filled in.
--  - Sizes that were hard to read on the list stay marked "unconfirmed": blood bags (100 per pack looks high), blue
--    pipette tips (the bag count looks crossed out) and cover slips (the pack count is scribbled over).
--  - Names are only changed while they still read as the seed wrote them, so an edit made on the Item types screen
--    survives. Re-running the file changes nothing.
--  - New items are unrestricted (allowed_service_roles null) except the blood bag, which stays with the blood bank.
--
-- Needs 20261026000100_cartons.sql (item_types.packs_per_carton).

-- ---------------------------------------------------------------------------
-- Items the list separates or adds
-- ---------------------------------------------------------------------------
update consumables.item_types set name = 'Blood bag 450 ml'         where code = 'BAG-BLOOD'        and name = 'Blood bag';
update consumables.item_types set name = 'Yellow pipette tips'      where code = 'TIP-MICROPIPETTE' and name = 'Micropipette tips';
update consumables.item_types set name = 'Small ziploc (envelope)'  where code = 'BAG-ZIPLOCK'      and name = 'Zip-lock bags';

insert into consumables.item_types
  (code, name, category, tracking_mode, container_type, unit_of_measure, pack_size, pack_size_confirmed, packs_per_carton, allowed_service_roles, cold_storage, bench_supply)
values
  ('BAG-BLOOD-250',     'Blood bag 250 ml',             'BLOOD_BANK',   'SERIAL',   null, 'Pieces', 100,  false, 20,   array['BLOOD_BANK'], false, false),
  ('TIP-PIPETTE-BLUE',  'Blue pipette tips',            'LAB_SUPPLY',   'QUANTITY', null, 'Pack',   500,  false, 50,   null,             false, true),
  ('BAG-ZIPLOCK-BIG',   'Big ziploc (envelope)',        'LAB_SUPPLY',   'QUANTITY', null, 'Pack',   100,  true,  null, null,             false, true),
  ('STRIP-PREGNANCY',   'Pregnancy strip',              'REAGENT',      'QUANTITY', null, 'Pack',   50,   true,  null, null,             false, false),
  ('STRIP-URINALYSIS',  'Urinalysis strip (Combi 10)',  'REAGENT',      'QUANTITY', null, 'Pieces', 1,    true,  6,    null,             false, false),
  ('PLASTER-ROUND-BOIL','Round boil plaster',           'PHLEBOTOMY',   'QUANTITY', null, 'Pack',   100,  true,  100,  null,             false, false)
on conflict (code) do nothing;

-- ---------------------------------------------------------------------------
-- Sizes from the list: pieces per pack, packs per carton (null = the list gives no carton count)
-- ---------------------------------------------------------------------------
with sizes (code, pack_size, packs_per_carton, confirmed) as (
  values
    ('BAG-BLOOD',          100,  20,   false),
    ('BAG-BLOOD-250',      100,  20,   false),
    ('GLOVES-LATEX',       100,  10,   true),
    ('CONT-URINE-30ML',    25,   16,   true),
    ('CONT-STOOL-30ML',    50,   8,    true),
    ('NEEDLE-BUTTERFLY',   100,  10,   true),
    ('SWAB-ALCOHOL',       100,  100,  true),
    ('SWAB-STICK',         100,  null, true),
    ('SLIDE-FROSTED',      50,   null, true),
    ('COVERSLIP',          100,  null, false),
    ('NEEDLE-VAC-21G',     100,  50,   true),
    ('NEEDLE-VAC-23G',     100,  50,   true),
    ('TIP-MICROPIPETTE',   1000, 50,   true),
    ('TIP-PIPETTE-BLUE',   500,  50,   false),
    ('STRIP-PREGNANCY',    50,   null, true),
    ('STRIP-HBV',          50,   null, true),
    ('STRIP-HCV',          50,   null, true),
    ('KIT-HIV-DETERMINE',  100,  null, true),
    ('STRIP-VDRL',         50,   null, true),
    ('PLASTER-ROUND-BOIL', 100,  100,  true),
    ('PLASTER-ADHESIVE',   100,  100,  true),
    ('MARKER-SAMPLE',      12,   null, true),
    ('TUBE-ESR',           100,  null, true),
    ('TUBE-PLAIN-5ML',     100,  18,   true),
    ('TUBE-EDTA-4ML',      100,  10,   true),
    ('TUBE-GEL-9ML',       100,  10,   true),
    ('TUBE-FLUORIDE-4ML',  100,  10,   true),
    ('TUBE-CITRATE-4ML',   100,  12,   true),
    ('SPIRIT-METHYL-2L',   1,    6,    true),
    ('STRIP-URINALYSIS',   1,    6,    true),
    ('MASK-FACE',          50,   null, true),
    ('COTTON-WOOL-500G',   1,    20,   true),
    ('CRYOVIAL-2ML',       500,  null, true),
    ('ANTI-A',             10,   null, true),
    ('ANTI-B',             10,   null, true),
    ('ANTI-D',             10,   null, true),
    ('AHG',                10,   null, true),
    ('BAG-ZIPLOCK',        100,  null, true),
    ('BAG-ZIPLOCK-BIG',    100,  null, true)
),
-- Item types where a loose piece has already moved: their pack size is fixed.
locked as (
  select distinct b.item_type_id
  from consumables.events e
  join consumables.batches b on b.id = e.batch_id
  where e.pieces > 0
)
update consumables.item_types it
set packs_per_carton = coalesce(s.packs_per_carton, it.packs_per_carton),
    pack_size = case
      when it.pack_size_confirmed or it.id in (select item_type_id from locked) then it.pack_size
      else s.pack_size
    end,
    pack_size_confirmed = it.pack_size_confirmed
      or (s.confirmed and it.id not in (select item_type_id from locked))
from sizes s
where it.code = s.code;

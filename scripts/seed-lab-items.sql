-- Seed: the reagents and consumables of Haematology, Microbiology (MCB) and Chemical Pathology.
--
-- Sources: the Haematology list from the inventory officer, "MCB - Reagents & Consumables" (docs/), and the
-- handwritten Chemical Pathology notebook pages. Names follow the lists, tidied only where a word was misspelt.
--
-- Idempotent and safe to re-run:
--   * New items use `on conflict (code) do nothing`, so an item that exists (or that an admin edited) is never changed.
--   * Lab tags are only written where an item still has NO lab (lab_ids = '{}', "every lab"). A tag an admin set on
--     the Item types screen is never overwritten.
--
-- How items are counted (set per row, editable on the Item types screen until stock moves):
--   * Reagents that come as a liquid or powder are counted by volume or weight: litre, mL or g. A measured unit has no
--     pack size, so pack_size stays 1 and is marked confirmed (nothing to confirm).
--   * Test kits, vials, packs, rolls are counted in whole units. Their pack size is a placeholder (1) and stays
--     "unconfirmed" until the lab gives the real figure.
--   * Nothing here is a serial item, so no label codes are needed.
--
-- Items that already exist in the seed (tubes, strips, antisera, cryovials, slides...) are not re-created; they are
-- only tagged to the labs whose lists name them (second table below). Items that every lab uses and that appear on the
-- Microbiology / Chemical Pathology lists only (cotton wool, gloves, alcohol swabs, needles, pipette tips, cover slips,
-- swab sticks, plain / gel / fluoride / EDTA tubes) are deliberately left shared, so Haematology keeps them.
--
-- Needs: seed-consumables.sql (the three lab locations) and 20261128000300_multi_lab_catalog.sql (lab_ids).
-- Run: psql "$DATABASE_URL" -f scripts/seed-lab-items.sql

begin;

-- The three labs must exist, or every tag would silently come out empty (= every lab).
do $$
declare
  missing text;
begin
  select string_agg(c, ', ') into missing
  from unnest(array['HAEMATOLOGY', 'MICROBIOLOGY', 'CHEM-PATH']) as c
  where not exists (select 1 from consumables.locations l where l.code = c);
  if missing is not null then
    raise exception 'Lab location(s) not found: %. Run scripts/seed-consumables.sql first.', missing;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. New items.  labs: H = Haematology, M = Microbiology, C = Chemical Pathology
--    (code, name, category, unit, bench_supply, cold_storage, labs)
-- ---------------------------------------------------------------------------
-- One statement: the list is a WITH clause feeding the insert, so nothing (no temp table) has to survive between
-- statements. The Supabase SQL Editor does not keep temp tables across statements, so every step below is
-- self-contained.
with new_items (code, name, category, unit, bench, cold, labs) as (
values
  -- ===== Haematology: FBC, Sysmex analyzer
  ('SYSMEX-CELLPACK-DCL',    'Cellpack DCL (Sysmex)',                     'REAGENT',    'litre', false, false, 'H'),
  ('SYSMEX-LYSERCELL-WDF',   'Lysercell WDF (Sysmex)',                    'REAGENT',    'mL',    false, false, 'H'),
  ('SYSMEX-FLUOROCELL',      'Fluorocell (Sysmex)',                       'REAGENT',    'mL',    false, false, 'H'),
  ('SYSMEX-SULFOLYSER',      'Sulfolyser (Sysmex)',                       'REAGENT',    'mL',    false, false, 'H'),
  ('SYSMEX-PROBE-CLEANSER',  'Probe cleanser (Sysmex)',                   'REAGENT',    'mL',    false, false, 'H'),
  -- ===== Haematology: Mythic 18 analyzer
  ('MYTHIC-DILUENT',         'Mythic 18 diluent',                         'REAGENT',    'litre', false, false, 'H'),
  ('MYTHIC-LYSE',            'Mythic 18 lyse',                            'REAGENT',    'litre', false, false, 'H'),
  ('MYTHIC-CLEANING',        'Mythic 18 cleaning solution',               'REAGENT',    'litre', false, false, 'H'),
  ('MYTHIC-FLUSH-CLEANER',   'Mythic 18 flush cleaner',                   'REAGENT',    'mL',    false, false, 'H'),
  -- ===== Haematology: stains and general
  ('LEISHMAN-POWDER',        'Leishman powder',                           'REAGENT',    'g',     false, false, 'H'),
  ('STAIN-RAL555',           'RAL 555 stain',                             'REAGENT',    'mL',    false, false, 'HM'),
  ('METHANOL',               'Methanol',                                  'REAGENT',    'litre', false, false, 'H'),
  ('CONTROL-HAEMATOLOGY',    'Haematology control',                       'REAGENT',    'Vial',  false, false, 'H'),
  ('STAIN-NMB-RETIC',        'New methylene blue stain (reticulocytes)',  'REAGENT',    'mL',    false, false, 'H'),
  ('OIL-IMMERSION',          'Immersion oil',                             'REAGENT',    'mL',    false, false, 'HM'),
  -- ===== Haematology: genotype test
  ('BARBITONE-SODIUM',       'Barbitone sodium salt',                     'REAGENT',    'g',     false, false, 'H'),
  ('BARBITURIC-ACID',        'Barbituric acid salt',                      'REAGENT',    'g',     false, false, 'H'),
  ('CELLULOSE-ACETATE',      'Cellulose acetate paper',                   'LAB_SUPPLY', 'Pack',  false, false, 'H'),
  ('FILTER-PAPER-BIG',       'Filter paper, big',                         'LAB_SUPPLY', 'Pack',  false, false, 'H'),
  -- ===== Haematology: clotting profile, G6PD, D-dimer
  ('REAGENT-PT',             'PT reagent',                                'REAGENT',    'mL',    false, false, 'H'),
  ('REAGENT-APTTK',          'APTTK reagent',                             'REAGENT',    'mL',    false, false, 'H'),
  ('REAGENT-CACL2',          'Calcium chloride reagent',                  'REAGENT',    'mL',    false, false, 'H'),
  ('REAGENT-G6PD',           'G6PD reagent',                              'REAGENT',    'mL',    false, false, 'H'),
  ('REAGENT-DDIMER',         'D-dimer reagent',                           'REAGENT',    'mL',    false, false, 'H'),
  -- ===== Haematology: ELISA screening
  ('KIT-DIASINO-HIV',        'Diasino HIV kit',                           'REAGENT',    'Kit',   false, false, 'H'),
  ('KIT-DIASINO-HBSAG',      'Diasino HBsAg kit',                         'REAGENT',    'Kit',   false, false, 'H'),
  ('KIT-DIASINO-HCV',        'Diasino HCV kit',                           'REAGENT',    'Kit',   false, false, 'H'),
  ('KIT-VDRL-ELISA',         'VDRL ELISA kit',                            'REAGENT',    'Kit',   false, false, 'H'),
  ('ELISA-VESSELS',          'ELISA reaction vessels / tubes',            'LAB_SUPPLY', 'Pack',  false, false, 'H'),
  -- ===== Shared by all three labs
  ('NOTEBOOK-500',           'Notebook, 500 leaves (thick cover)',        'LAB_SUPPLY', 'Pieces', true, false, 'HMC'),

  -- ===== Microbiology
  ('ACETONE',                'Acetone',                                   'REAGENT',    'mL',    false, false, 'M'),
  ('APPLICATOR-STICK',       'Applicator stick',                          'LAB_SUPPLY', 'Pack',  true,  false, 'M'),
  ('AUTOCLAVE-TAPE',         'Autoclave tape',                            'LAB_SUPPLY', 'Roll',  true,  false, 'M'),
  ('DISC-BACITRACIN',        'Bacitracin disc',                           'REAGENT',    'Vial',  false, false, 'M'),
  ('BENCH-PAD',              'Bench pad (mat)',                           'LAB_SUPPLY', 'Pack',  true,  false, 'M'),
  ('BOTTLE-BIJOU',           'Bijou bottle',                              'LAB_SUPPLY', 'Pack',  false, false, 'M'),
  ('AGAR-BLOOD-BASE',        'Blood agar base',                           'REAGENT',    'g',     false, false, 'M'),
  ('KIT-CRP',                'C-reactive protein kit',                    'REAGENT',    'Kit',   false, false, 'M'),
  ('DISC-CEFTAZIDIME',       'Ceftazidime disc',                          'REAGENT',    'Vial',  false, false, 'M'),
  ('KIT-CHLAMYDIA-IGG',      'Chlamydia trachomatis IgG kit',             'REAGENT',    'Kit',   false, false, 'M'),
  ('KIT-CHLAMYDIA-IGM',      'Chlamydia trachomatis IgM kit',             'REAGENT',    'Kit',   false, false, 'M'),
  ('CHLORAMPHENICOL',        'Chloramphenicol',                           'REAGENT',    'Vial',  false, false, 'M'),
  ('AGAR-CLED',              'CLED agar',                                 'REAGENT',    'g',     false, false, 'M'),
  ('KIT-CMV-IGG',            'Cytomegalovirus IgG kit',                   'REAGENT',    'Kit',   false, false, 'M'),
  ('KIT-CMV-IGM',            'Cytomegalovirus IgM kit',                   'REAGENT',    'Kit',   false, false, 'M'),
  ('TUBE-FALCON',            'Falcon tubes',                              'LAB_SUPPLY', 'Pack',  false, false, 'M'),
  ('FILTER-PAPER-WHATMAN',   'Filter paper (Whatman)',                    'LAB_SUPPLY', 'Pack',  false, false, 'M'),
  ('KIT-FOB',                'FOB rapid test kit',                        'REAGENT',    'Kit',   false, false, 'M'),
  ('FOIL-PAPER',             'Foil paper',                                'LAB_SUPPLY', 'Roll',  true,  false, 'M'),
  ('GAS-PAK',                'Gas pak',                                   'LAB_SUPPLY', 'Pack',  false, false, 'M'),
  ('GENTAMYCIN-80MG',        'Gentamycin 80 mg',                          'REAGENT',    'Vial',  false, false, 'M'),
  ('DISC-GRAM-NEG',          'Gram-negative disc',                        'REAGENT',    'Vial',  false, false, 'M'),
  ('DISC-GRAM-POS',          'Gram-positive disc',                        'REAGENT',    'Vial',  false, false, 'M'),
  ('KIT-HPYLORI-ELISA',      'H. pylori ELISA kit',                       'REAGENT',    'Kit',   false, false, 'M'),
  ('KIT-HPYLORI-AB',         'H. pylori antibody kit (blood)',            'REAGENT',    'Kit',   false, false, 'M'),
  ('KIT-HPYLORI-AG',         'H. pylori antigen kit (stool)',             'REAGENT',    'Kit',   false, false, 'M'),
  ('HAND-SANITIZER',         'Hand sanitizer',                            'LAB_SUPPLY', 'mL',    true,  false, 'M'),
  ('KIT-HBV-PROFILE',        'HBV profile (panel) kit',                   'REAGENT',    'Kit',   false, false, 'M'),
  ('KIT-HSV1',               'HSV-1 (herpes simplex virus) kit',          'REAGENT',    'Kit',   false, false, 'M'),
  ('KIT-HSV12',              'HSV-1/2 (herpes simplex virus) kit',        'REAGENT',    'Kit',   false, false, 'M'),
  ('HYDROGEN-PEROXIDE',      'Hydrogen peroxide',                         'REAGENT',    'mL',    false, false, 'M'),
  ('INDIAN-INK',             'Indian ink',                                'REAGENT',    'mL',    false, false, 'M'),
  ('AGAR-MACCONKEY',         'MacConkey agar',                            'REAGENT',    'g',     false, false, 'M'),
  ('KIT-MANTOUX',            'Mantoux kit (tuberculin)',                  'REAGENT',    'Kit',   false, false, 'M'),
  ('MASKING-TAPE',           'Masking tape',                              'LAB_SUPPLY', 'Roll',  true,  false, 'M'),
  ('DISC-NOVOBIOCIN',        'Novobiocin disc',                           'REAGENT',    'Vial',  false, false, 'M'),
  ('AGAR-NUTRIENT',          'Nutrient agar',                             'REAGENT',    'g',     false, false, 'M'),
  ('DISC-OPTOCHIN',          'Optochin disc',                             'REAGENT',    'Vial',  false, false, 'M'),
  ('STRIP-OXIDASE',          'Oxidase strip',                             'REAGENT',    'Pack',  false, false, 'M'),
  ('KIT-PARASEP',            'Parasep kit (stool)',                       'REAGENT',    'Kit',   false, false, 'M'),
  ('PEPTONE-WATER',          'Peptone water',                             'REAGENT',    'g',     false, false, 'M'),
  ('PETRI-DISH',             'Petri dish',                                'LAB_SUPPLY', 'Pack',  false, false, 'M'),
  ('KIT-RHEUMATOID-FACTOR',  'Rheumatoid factor kit',                     'REAGENT',    'Kit',   false, false, 'M'),
  ('KIT-RUBELLA-IGG',        'Rubella IgG kit',                           'REAGENT',    'Kit',   false, false, 'M'),
  ('KIT-RUBELLA-IGM',        'Rubella IgM kit',                           'REAGENT',    'Kit',   false, false, 'M'),
  ('AGAR-SABOURAUD',         'Sabouraud dextrose agar',                   'REAGENT',    'g',     false, false, 'M'),
  ('AGAR-SS',                'Salmonella-Shigella agar',                  'REAGENT',    'g',     false, false, 'M'),
  ('AGAR-SIMMONS-CITRATE',   'Simmons citrate agar',                      'REAGENT',    'g',     false, false, 'M'),
  ('STAR-PAK',               'Star pak',                                  'LAB_SUPPLY', 'Pack',  false, false, 'M'),
  ('CONT-UNIVERSAL-STERILE', 'Sterile universal container (urine & stool)', 'LAB_SUPPLY', 'Pack', false, false, 'M'),
  ('KIT-TB-QUANTIFERON',     'TB QuantiFERON kit',                        'REAGENT',    'Kit',   false, false, 'M'),
  ('TEST-TUBE',              'Test tube',                                 'LAB_SUPPLY', 'Pack',  false, false, 'M'),
  ('KIT-TOXOPLASMA-IGG',     'Toxoplasma IgG kit',                        'REAGENT',    'Kit',   false, false, 'M'),
  ('KIT-TOXOPLASMA-IGM',     'Toxoplasma IgM kit',                        'REAGENT',    'Kit',   false, false, 'M'),
  ('AGAR-TSI',               'Triple sugar iron agar',                    'REAGENT',    'g',     false, false, 'M'),
  ('KIT-HIV-UNIGOLD',        'Unigold HIV kit',                           'REAGENT',    'Kit',   false, false, 'M'),
  ('AGAR-UREA-BASE',         'Urea agar base',                            'REAGENT',    'g',     false, false, 'M'),
  ('KIT-WIDAL',              'Widal kit',                                 'REAGENT',    'Kit',   false, false, 'M'),

  -- ===== Chemical Pathology: consumables
  ('HAND-WASH',              'Hand wash',                                 'LAB_SUPPLY', 'mL',    true,  false, 'C'),
  ('JIK',                    'Jik (bleach)',                              'LAB_SUPPLY', 'mL',    true,  false, 'C'),
  -- ===== Chemical Pathology: EUC
  ('CHEM-ABC-STD',           'ABC standard',                              'REAGENT',    'mL',    false, false, 'C'),
  ('CHEM-CO2-STD',           'CO2 standard',                              'REAGENT',    'mL',    false, false, 'C'),
  ('CHEM-REAGENT-C',         'Reagent C',                                 'REAGENT',    'mL',    false, false, 'C'),
  ('CHEM-ISE-6000',          'ISE 6000',                                  'REAGENT',    'mL',    false, false, 'C'),
  ('CHEM-ISE-CLEANING',      'ISE cleaning solution (weekly)',            'REAGENT',    'mL',    false, false, 'C'),
  ('CHEM-NA-CONDITIONER',    'Na conditioner',                            'REAGENT',    'mL',    false, false, 'C'),
  ('CHEM-ISE-CALIBRATOR',    'ISE calibrator',                            'REAGENT',    'mL',    false, false, 'C'),
  ('CHEM-ISE-CONTROL',       'ISE control',                               'REAGENT',    'mL',    false, false, 'C'),
  ('CHEM-REFERENCE-FILLING', 'Reference filling solution',                'REAGENT',    'mL',    false, false, 'C'),
  ('CHEM-ISE-SOLUTION',      'ISE (Na, K, Cl) solution',                  'REAGENT',    'mL',    false, false, 'C'),
  ('CHEM-STAT-TCO2-STD',     'Stat TCO2 standard',                        'REAGENT',    'mL',    false, false, 'C'),
  ('CHEM-UREA',              'Urea reagent',                              'REAGENT',    'mL',    false, false, 'C'),
  ('CHEM-CREATININE',        'Creatinine reagent',                        'REAGENT',    'mL',    false, false, 'C'),
  -- ===== Chemical Pathology: LFT
  ('CHEM-BILIRUBIN-TOTAL',   'Total bilirubin reagent',                   'REAGENT',    'mL',    false, false, 'C'),
  ('CHEM-BILIRUBIN-DIRECT',  'Direct bilirubin reagent',                  'REAGENT',    'mL',    false, false, 'C'),
  ('CHEM-ALP',               'Alkaline phosphatase reagent',              'REAGENT',    'mL',    false, false, 'C'),
  ('CHEM-AST',               'Aspartate transaminase (AST) reagent',      'REAGENT',    'mL',    false, false, 'C'),
  ('CHEM-ALT',               'Alanine transaminase (ALT) reagent',        'REAGENT',    'mL',    false, false, 'C'),
  ('CHEM-TOTAL-PROTEIN',     'Total protein reagent',                     'REAGENT',    'mL',    false, false, 'C'),
  ('CHEM-ALBUMIN',           'Albumin reagent',                           'REAGENT',    'mL',    false, false, 'C'),
  -- ===== Chemical Pathology: FLP
  ('CHEM-CHOLESTEROL',       'Total cholesterol reagent',                 'REAGENT',    'mL',    false, false, 'C'),
  ('CHEM-TRIGLYCERIDES',     'Triglycerides reagent',                     'REAGENT',    'mL',    false, false, 'C'),
  ('CHEM-HDL',               'HDL cholesterol reagent',                   'REAGENT',    'mL',    false, false, 'C'),
  -- ===== Chemical Pathology: other tests
  ('CHEM-CALCIUM',           'Calcium reagent',                           'REAGENT',    'mL',    false, false, 'C'),
  ('CHEM-PHOSPHORUS',        'Inorganic phosphorus reagent',              'REAGENT',    'mL',    false, false, 'C'),
  ('CHEM-URIC-ACID',         'Uric acid reagent',                         'REAGENT',    'mL',    false, false, 'C'),
  ('CHEM-HBA1C',             'HbA1c kit',                                 'REAGENT',    'Kit',   false, false, 'C'),
  ('CHEM-GLUCOSE',           'Glucose reagent',                           'REAGENT',    'mL',    false, false, 'C'),
  ('CHEM-CSF-PROTEIN',       'CSF protein reagent',                       'REAGENT',    'mL',    false, false, 'C'),
  ('CHEM-DRUG-TEST',         'Drug test kit',                             'REAGENT',    'Kit',   false, false, 'C'),
  -- ===== Chemical Pathology: hormones and tumour markers
  ('CHEM-PSA',               'PSA kit',                                   'REAGENT',    'Kit',   false, false, 'C'),
  ('CHEM-AFP',               'AFP kit',                                   'REAGENT',    'Kit',   false, false, 'C'),
  ('CHEM-CA125',             'CA 125 kit',                                'REAGENT',    'Kit',   false, false, 'C'),
  ('CHEM-CEA',               'CEA kit',                                   'REAGENT',    'Kit',   false, false, 'C'),
  ('CHEM-TROPONIN',          'Troponin kit',                              'REAGENT',    'Kit',   false, false, 'C'),
  ('CHEM-T3',                'T3 kit',                                    'REAGENT',    'Kit',   false, false, 'C'),
  ('CHEM-T4',                'T4 kit',                                    'REAGENT',    'Kit',   false, false, 'C'),
  ('CHEM-TSH',               'TSH kit',                                   'REAGENT',    'Kit',   false, false, 'C'),
  ('CHEM-E2',                'Estradiol (E2) kit',                        'REAGENT',    'Kit',   false, false, 'C'),
  ('CHEM-PRG',               'Progesterone (PRG) kit',                    'REAGENT',    'Kit',   false, false, 'C'),
  ('CHEM-PRL',               'Prolactin (PRL) kit',                       'REAGENT',    'Kit',   false, false, 'C'),
  ('CHEM-FSH',               'FSH kit',                                   'REAGENT',    'Kit',   false, false, 'C'),
  ('CHEM-LH',                'LH kit',                                    'REAGENT',    'Kit',   false, false, 'C'),
  -- ===== Chemical Pathology: immunoassay analyzer (Maglumi) and its accompanying reagents
  ('CHEM-MAGLUMI-LIGHT-CHECK', 'Maglumi light check',                     'REAGENT',    'Kit',   false, false, 'C'),
  ('CHEM-MAGLUMI-WASH-CONC', 'Maglumi wash concentrate',                  'REAGENT',    'mL',    false, false, 'C'),
  ('CHEM-MAGLUMI-RXN-MODULE','Maglumi reaction module',                   'REAGENT',    'Kit',   false, false, 'C'),
  ('CHEM-MAGLUMI-STARTER',   'Maglumi starter 1 & 2',                     'REAGENT',    'Kit',   false, false, 'C'),
  ('CHEM-WASH-BUFFER',       'Wash buffer (auto analyzer)',               'REAGENT',    'mL',    false, false, 'C'),
  ('CHEM-SYSTEM-WASH',       'System wash (auto analyzer)',               'REAGENT',    'mL',    false, false, 'C'),
  ('CHEM-SUBSTRATE',         'Substrate (auto analyzer)',                 'REAGENT',    'mL',    false, false, 'C'),
  ('CHEM-DILUENT',           'Diluent (auto analyzer)',                   'REAGENT',    'mL',    false, false, 'C'),
  ('CHEM-SAMPLE-CUPS',       'Sample cups (auto analyzer)',               'LAB_SUPPLY', 'Pack',  false, false, 'C'),
  ('CHEM-RXN-VESSELS',       'Reaction vessels (auto analyzer)',          'LAB_SUPPLY', 'Pack',  false, false, 'C'),
  ('CHEM-ACID-SOLUTION',     'Acid solution',                             'REAGENT',    'mL',    false, false, 'C'),
  ('CHEM-SYSTEM-SOLUTION',   'System solution',                           'REAGENT',    'mL',    false, false, 'C'),
  ('CHEM-SYSTEM-CLEANING',   'System cleaning solution',                  'REAGENT',    'mL',    false, false, 'C')
)
insert into consumables.item_types
  (code, name, category, tracking_mode, unit_of_measure, pack_size, pack_size_confirmed, cold_storage, bench_supply, lab_ids)
select
  n.code, n.name, n.category, 'QUANTITY'::consumables.tracking_mode, n.unit,
  1,
  n.unit in ('litre', 'mL', 'g'),
  n.cold, n.bench,
  coalesce((
    select array_agg(l.id order by l.code)
    from consumables.locations l
    where l.code = any (array_remove(array[
      case when n.labs like '%H%' then 'HAEMATOLOGY'  end,
      case when n.labs like '%M%' then 'MICROBIOLOGY' end,
      case when n.labs like '%C%' then 'CHEM-PATH'    end
    ], null))
  ), '{}')
from new_items n
on conflict (code) do nothing;

-- Anti-AB: the one blood-grouping serum missing from the seed. Same set-up as Anti-A, Anti-B and Anti-D
-- (vials, kept cold, bench or blood bank only).
insert into consumables.item_types
  (code, name, category, tracking_mode, unit_of_measure, pack_size, pack_size_confirmed, allowed_service_roles, cold_storage, bench_supply, lab_ids)
select
  'ANTI-AB', 'Anti-AB', 'REAGENT', 'QUANTITY'::consumables.tracking_mode, 'Pieces', 10, false,
  array['BENCH', 'BLOOD_BANK'], true, true,
  coalesce((select array_agg(l.id) from consumables.locations l where l.code = 'HAEMATOLOGY'), '{}')
on conflict (code) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Items that already exist: tag them to the labs whose lists name them.
--    Haematology's list is exclusive for these (they stop being "every lab"); Microbiology and Chem Path are added
--    where their lists also carry the item.
-- ---------------------------------------------------------------------------
with existing_tags (code, labs) as (
values
  ('TUBE-ESR',          'H'),   -- ESR tubes
  ('TUBE-ROHREN',       'H'),   -- Rohren tubes
  ('BAG-BLOOD',         'H'),   -- 450 ml blood bag
  ('BAG-BLOOD-250',     'H'),   -- 250 ml blood bag
  ('ANTI-A',            'H'),
  ('ANTI-B',            'H'),
  ('ANTI-D',            'H'),
  ('AHG',               'H'),
  ('CRYOVIAL-2ML',      'HMC'), -- on all three lists
  ('KIT-HIV-DETERMINE', 'HM'),  -- Determine
  ('STRIP-HBV',         'HM'),  -- HBsAg strips / kit
  ('STRIP-HCV',         'HM'),  -- HCV strips / kit
  ('STRIP-VDRL',        'HM'),  -- VDRL strips / kits
  ('SLIDE-FROSTED',     'HM'),  -- Microslide / glass slides
  ('MARKER-SAMPLE',     'HM')   -- Permanent marker
)

-- ---------------------------------------------------------------------------
-- 3. Write the lab tags, only where an item has none yet. (Continues the WITH clause above; items that do not
--    exist in the database are simply not matched.)
-- ---------------------------------------------------------------------------
, tags as (
  select
    x.code,
    array_remove(array[
      case when x.labs like '%H%' then 'HAEMATOLOGY'  end,
      case when x.labs like '%M%' then 'MICROBIOLOGY' end,
      case when x.labs like '%C%' then 'CHEM-PATH'    end
    ], null) as lab_codes
  from existing_tags x
)
update consumables.item_types it
set lab_ids = (select array_agg(l.id order by l.code) from consumables.locations l where l.code = any (t.lab_codes)),
    updated_at = now()
from tags t
where it.code = t.code
  and it.lab_ids = '{}';

-- Check afterwards (optional): items still shared by every lab that this script should have tagged would show here.
--   select code, name from consumables.item_types where lab_ids = '{}' order by code;

commit;

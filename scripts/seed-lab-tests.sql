-- Seed: tests (investigations) of the four labs, each tagged to the lab that runs it.
--
-- Sources: the Haematology, Microbiology (MCB) and Chemical Pathology reagent / consumable lists, and the handwritten
-- Chemical Pathology notebook. Histopathology gave no list: only the tests already in the catalog are tagged to it.
--
-- Two kinds of test below:
--   A. Tests already in the catalog (scripts/test-catalog.sql): only their lab tags are set.
--   B. New tests. Part 1 comes straight from the lab lists (a test is there because the lab stocks what it needs).
--      Part 2 is SEARCHED, not confirmed: the usual investigations of that lab that the lists do not name. If a lab
--      does not run one, switch it off on the Test catalog screen (Deactivate), or run the clean-up at the bottom.
--
-- Labs: H = Haematology, M = Microbiology, C = Chem Path, P = Histo Path. A test that two labs run carries both
-- letters (e.g. 'HM'); a test shared by EVERY lab would be given no letter (none are, today).
--
-- Idempotent and safe to re-run:
--   * A new code is inserted with `on conflict (code) do nothing`, so a test that exists (or that an admin edited) is
--     never changed.
--   * Lab tags are only written where a test still has NO lab (lab_ids = '{}', "every lab"). A tag an admin set on
--     the Test catalog screen is never overwritten.
--   * New tests start "unconfirmed" (containers_confirmed = false). Containers are best guesses, like the rest of the
--     catalog: NULL = any container (swabs, urine and stool pots, slides); serum tests that name a plain tube also
--     accept a gel tube, as in test-catalog.sql.
--
-- Needs: seed-consumables.sql (the four lab locations), test-catalog.sql and 20261128000300_multi_lab_catalog.sql.
-- Run: psql "$DATABASE_URL" -f scripts/seed-lab-tests.sql

begin;

-- The four labs must exist, or every tag would silently come out empty (= every lab).
do $$
declare
  missing text;
begin
  select string_agg(c, ', ') into missing
  from unnest(array['HAEMATOLOGY', 'MICROBIOLOGY', 'CHEM-PATH', 'HISTO-PATH']) as c
  where not exists (select 1 from consumables.locations l where l.code = c);
  if missing is not null then
    raise exception 'Lab location(s) not found: %. Run scripts/seed-consumables.sql first.', missing;
  end if;
end $$;

-- One statement: the list is a WITH clause feeding the insert and then the tag update, so nothing (no temp table)
-- has to survive between statements (the Supabase SQL Editor does not keep temp tables).
--   (code, name, required container, labs)
with lab_tests (code, name, container, labs) as (
values
  -- ===== A. Already in the catalog: tag only (name and container are ignored when the code exists)
  -- Histo Path
  ('IHC',       'Immunohistochemistry (IHC)',                        'FORMALIN', 'P'),
  ('BMB',       'Bone Marrow Biopsy',                                'FORMALIN', 'PH'),  -- Histo reports it; Haematology collects the marrow
  ('FNAC',      'Fine Needle Aspiration Cytology (FNAC)',            null,       'P'),
  ('TBH',       'Tissue Biopsy Histology',                           'FORMALIN', 'P'),
  ('PAP',       'Pap Smear',                                         null,       'P'),
  -- Serology: Haematology's rapid and ELISA screening lists, Microbiology's kits
  ('VDRL',      'VDRL/Syphilis Test',                                'PLAIN',    'HM'),
  ('RVS',       'Retroviral Screening (ELISA)',                      'PLAIN',    'H'),   -- Diasino ELISA kits are on the Haematology list
  ('HIV-RDT',   'HIV Screening(Rapid Test)',                         'PLAIN',    'HM'),  -- Determine (H, M), Unigold (M)
  ('HBSAG',     'Hepatitis B Surface Antigen (HBsAg)',               'PLAIN',    'HM'),
  ('WIDAL',     'Widal Test',                                        'PLAIN',    'M'),
  -- Microbiology
  ('HVS',       'High Vaginal Swab(HVS) Culture',                    null,       'M'),
  ('AFB',       'Sputum AFB/Culture',                                null,       'M'),
  ('BCS',       'Blood Culture & Sensitivity',                       'PLAIN',    'M'),
  ('SMC',       'Stool Microscopy & Culture',                        null,       'M'),
  ('UMCS',      'Urine Microscopy, Culture & Sensitivity',           null,       'M'),
  -- Chem Path
  ('HBA1C',     'HBA1c (Glycated Haemoglobin)',                      'EDTA',     'C'),
  ('LIPID',     'Lipid Profile',                                     'PLAIN',    'C'),   -- notebook: FLP (total cholesterol, triglycerides, HDL)
  ('RFT',       'Renal Function Test (RFT/U&E)',                     'PLAIN',    'C'),   -- notebook: EUC (electrolytes, urea, creatinine)
  ('LFT',       'Liver Function Test (LFT)',                         'PLAIN',    'C'),
  ('FBS',       'Fasting Blood Sugar(FBS)',                          'FLUORIDE', 'C'),
  ('HORMONE',   'Hormone Profile',                                   'PLAIN',    'C'),   -- notebook: PSA, AFP, CA 125, CEA, troponin, T3, T4, TSH, E2, PRG, PRL, FSH, LH
  ('CA-PO4-UA', 'Calcium, Phosphate & Uric Acid',                    'PLAIN',    'C'),
  -- Blood bank
  ('GXM',       'Blood Group & Genotype',                            'EDTA',     'H'),

  -- ===== B1. New, from the lab lists
  -- Chem Path notebook ("Others")
  ('URINALYSIS','Urinalysis',                                        null,       'C'),
  ('PGT',       'Pregnancy Test (PGT)',                              null,       'C'),
  ('CSF-PROT',  'CSF Protein',                                       null,       'C'),
  ('UPCR',      'Urine Protein/Creatinine Ratio',                    null,       'C'),
  ('UACR',      'Urine Albumin/Creatinine Ratio',                    null,       'C'),
  ('DRUG-TEST', 'Drug Test (Urine)',                                 null,       'C'),
  ('UPROT-24H', '24-Hour Urine Protein',                             null,       'C'),
  -- Haematology list
  ('FBC',       'Full Blood Count (FBC)',                            'EDTA',     'H'),   -- Sysmex and Mythic 18 analyzers
  ('ESR',       'Erythrocyte Sedimentation Rate (ESR)',              'ESR',      'H'),
  ('PBF',       'Peripheral Blood Film',                             'EDTA',     'H'),   -- Leishman, RAL 555, microslides
  ('RETIC',     'Reticulocyte Count',                                'EDTA',     'H'),   -- new methylene blue
  ('CLOT',      'Clotting Profile (PT, APTT)',                       'CITRATE',  'H'),   -- PT, APTTK and calcium chloride reagents
  ('G6PD',      'G6PD Screening',                                    'EDTA',     'H'),
  ('DDIMER',    'D-Dimer',                                           'CITRATE',  'H'),
  ('XMATCH',    'Blood Grouping & Cross-matching',                   'EDTA',     'H'),   -- anti-A, B, AB, D, AHG; blood bags
  ('HCV',       'Hepatitis C Screening (HCV)',                       'PLAIN',    'HM'),  -- HCV strips / kit on both lists
  -- Microbiology list
  ('CRP',       'C-Reactive Protein (CRP)',                          'PLAIN',    'M'),
  ('RF',        'Rheumatoid Factor',                                 'PLAIN',    'M'),
  ('CMV',       'Cytomegalovirus (CMV) IgG/IgM',                     'PLAIN',    'M'),
  ('CHLAMYDIA', 'Chlamydia trachomatis IgG/IgM',                     'PLAIN',    'M'),
  ('HSV',       'Herpes Simplex Virus (HSV-1/2)',                    'PLAIN',    'M'),
  ('RUBELLA',   'Rubella IgG/IgM',                                   'PLAIN',    'M'),
  ('TOXO',      'Toxoplasma IgG/IgM',                                'PLAIN',    'M'),
  ('HPYLORI',   'Helicobacter pylori (antibody, antigen, ELISA)',    null,       'M'),
  ('HBV-PROF',  'Hepatitis B Profile (Panel)',                       'PLAIN',    'M'),
  ('MANTOUX',   'Mantoux Test (Tuberculin)',                         null,       'M'),
  ('QFT',       'TB QuantiFERON',                                    'HEPARIN',  'M'),
  ('FOB',       'Faecal Occult Blood (FOB)',                         null,       'M'),
  ('INDIAN-INK','Indian Ink (Cryptococcus) Stain',                   null,       'M'),
  ('FUNGAL',    'Fungal Culture',                                    null,       'M'),   -- Sabouraud dextrose agar

  -- ===== B2. New, SEARCHED (not on any list): the usual investigations of the lab. Remove what the lab does not run.
  ('RBS',       'Random Blood Sugar (RBS)',                          'FLUORIDE', 'C'),
  ('2HPP',      '2-Hour Post-Prandial Glucose',                      'FLUORIDE', 'C'),
  ('AMYLASE',   'Serum Amylase',                                     'PLAIN',    'C'),
  ('WSC',       'Wound Swab Culture & Sensitivity',                  null,       'M'),
  ('EARSC',     'Ear Swab Culture & Sensitivity',                    null,       'M'),
  ('THROAT',    'Throat Swab Culture & Sensitivity',                 null,       'M'),
  ('URETHRAL',  'Urethral/Endocervical Swab Culture',                null,       'M'),
  ('SEMEN',     'Semen Analysis & Culture',                          null,       'M'),
  ('CSF-MCS',   'CSF Microscopy, Culture & Sensitivity',             null,       'M'),
  ('GRAM',      'Gram Stain',                                        null,       'M'),
  ('MALARIA',   'Malaria Parasite (MP)',                             'EDTA',     'HM'),
  ('COOMBS',    'Coombs Test (Direct/Indirect)',                     'EDTA',     'H'),
  ('SICKLING',  'Sickling Test',                                     'EDTA',     'H')
)
, ins as (
  insert into consumables.test_catalog (code, name, required_container_type, alternate_container_types, lab_ids)
  select
    t.code, t.name, t.container,
    case when t.container = 'PLAIN' then array['GEL'] else '{}'::text[] end,
    coalesce((
      select array_agg(l.id order by l.code)
      from consumables.locations l
      where l.code = any (array_remove(array[
        case when t.labs like '%H%' then 'HAEMATOLOGY'  end,
        case when t.labs like '%M%' then 'MICROBIOLOGY' end,
        case when t.labs like '%C%' then 'CHEM-PATH'    end,
        case when t.labs like '%P%' then 'HISTO-PATH'   end
      ], null))
    ), '{}')
  from lab_tests t
  on conflict (code) do nothing
  returning code
)
-- Tests that already existed: write the lab tags, only where a test has none yet.
update consumables.test_catalog tc
set lab_ids = (
      select array_agg(l.id order by l.code)
      from consumables.locations l
      where l.code = any (array_remove(array[
        case when t.labs like '%H%' then 'HAEMATOLOGY'  end,
        case when t.labs like '%M%' then 'MICROBIOLOGY' end,
        case when t.labs like '%C%' then 'CHEM-PATH'    end,
        case when t.labs like '%P%' then 'HISTO-PATH'   end
      ], null))
    ),
    updated_at = now()
from lab_tests t
where tc.code = t.code
  and tc.lab_ids = '{}';

-- Check afterwards (optional): tests still shared by every lab. Anything listed here is in the catalog but not in
-- this script (for example a test added from the EMR portal): tag it on the Test catalog screen.
--   select code, name from consumables.test_catalog where lab_ids = '{}' order by code;
--
-- And the tests per lab:
--   select l.name as lab, count(*) from consumables.test_catalog tc
--     join consumables.locations l on l.id = any (tc.lab_ids) group by l.name order by l.name;

-- Clean-up: SEARCHED tests (B2) that a lab says it does not run. Deactivating keeps history, so prefer it; list the
-- codes you want gone. (Not run by this script.)
--   update consumables.test_catalog set active = false, updated_at = now()
--     where code in ('RBS','2HPP','AMYLASE','WSC','EARSC','THROAT','URETHRAL','SEMEN','CSF-MCS','GRAM','MALARIA','COOMBS','SICKLING');

commit;

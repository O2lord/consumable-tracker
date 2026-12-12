# Registers: the issue register and the collection register

Date: 2026-11-23
Source: photos of the lab's paper registers (the sample-bottle issue book and the daily collection book with codes M1, T1, ...), plus a sample of the staff portal's lab-queue response and a screenshot of its Lab Test Details page.

The lab keeps two paper books. This document says how the tracker replaces them, what is decided, what is still unknown, and in what order to build it. It is written so another agent can pick the work up without the chat it came from. Tick boxes in section 10 as steps are finished, as in build.md.

---

## 1. Decisions already made

1. **Two registers**, each a page in the tracker: an **Issue register** and a **Collection register**.
2. **Patient names are kept forever.** No blanking or purge after a period. (The paper book is permanent, so the register is too.)
3. **Day code letters:** Monday `M`, Tuesday `T`, Wednesday `W`, Thursday `TH`, Friday `F`, Saturday `S`, Sunday `SU`. The code is the letter plus a running number for that day: `M1`, `M2`, ..., `TH14`.
4. **A day runs from 12:00 am to 11:59 pm, Africa/Lagos time.** The counter resets at midnight. **Shifts are out of scope for now**: a night shift past midnight simply takes the new day's code. Do not model shifts.
5. **Payment stays with the EMR.** The registers carry no amount, receipt number or NHIS columns, although the paper book has them. (Same rule as before: the tracker only tracks bottles.)
6. **Snapshots, not joins.** Each register row is copied at the moment of issue or collection. The portal sync keeps only open investigations, so a join to `investigation_imports` would lose the patient as soon as an investigation closes.

## 2. The columns

### Issue register (one row per bottle issued)

| Column | Notes |
|---|---|
| Invoice number(s) | All invoices of the investigations linked to the bottle |
| Name | Patient full name |
| Sex | |
| Age | Age at the time of issue, as text (see section 5) |
| Test(s) | Names of every test linked to the bottle |

System columns, also stored: time issued, issued by, bottle serial, issuing location. The Issue register shows time, invoice, name, sex, age, test(s) and bottle; who issued it and where are in the bottle and issue history, so they are not columns. Test(s) shows each test's code with its IX number ("GXM IXS797"), from `test_refs`; rows written before that column show the full test names.

### Collection register (one row per collected bottle)

| Column | Notes |
|---|---|
| Day code | `M1`, `TH14`, ... (see section 4) |
| Invoice number(s) | |
| Name | |
| Age | |
| Sex | |
| Location | Where the patient is: ward and bed for an inpatient, otherwise "Outpatient" or "Walk-in" (section 3). Copied from the issue row, editable at collection because the patient may have moved |
| Phone | |
| Specimen | Optional. Defaults to the bottle's container type, editable |
| Test(s) | |

System columns: time collected, collected by, bottle serial.

A collected bottle is the Return (used) step (`RETURN_USED` in `server/domain/state-machine.ts`). From the photos, one code can sit against several IN numbers, which matches one bottle serving several investigations. So the code belongs to the collected bottle, not to each investigation. A re-collection after "Sample not adequate" is a new collection and gets a new code.

## 3. What the staff portal gives us

The lab-queue response (checked against a real sample) includes: `patient_name`, `patient_mrn`, `invoice_number`, `investigation_number`, `lab_test_name`, `payment_status`, `destination_name`, `inpatient_id` / `outpatient_id`, and `specimen_type` (only once a test is in progress). It does **not** include sex, age or phone.

The **Lab Test Details** page shows, for the same patient: Full Name, MRN, Patient Category, Date of Birth (Age), Gender, Primary Phone, and in the Visit card: Context (Inpatient or Outpatient) and Invoice Number. Sex, age and phone come from a separate **Patient response** (message "Patient retrieved successfully"), which the portal loads for that page. Its `id` equals `patient_user_id` on the investigation, which is the join key. Keys used: `id`, `full_name`, `sex` (`"male"` / `"female"`), `date_of_birth` (`YYYY-MM-DD`, used only to compute age and then dropped), `phone` (international format, for example `+234...`), and `active_admission.ward_name` / `active_admission.bed_name` (the location, see below). Keys that must be **dropped at the hook and never stored or sent**: `wallet_balance`, `wallet_available_balance`, `virtual_account` (bank account number), `next_of_kin_*` (name, relationship and phone: the register's phone is the patient's own `phone`, never the next of kin's), `notification_channel`, `registration`, `hospital_referral`, `scheme_use_patient_name`, and everything else not listed as used.

The patient response is fetched from `GET /api/v1/staff/patients/<patient id>` (same path on staging, `uath-staff-staging.betacare.com.ng`, and production, `uath-staff.betacare.com.ng`; the extension's manifest already matches `https://*.betacare.com.ng/*`). It only passes through the browser when the portal loads that patient, which happens when an investigation is opened. That is enough, because **the extension can only issue a bottle from an investigation that is open** (`extension/sidepanel.js` builds the issue body from the open investigation's `d.mrn`), and every other investigation added to the same bottle belongs to the same patient. So the patient's details are captured at issue time for every bottle, and the lab-queue list (which lacks sex, age and phone) is never the source. The extension stays passive: it reads what the portal already loads and never calls the patient endpoint itself.

Hook design (`extension/page-hook.js`):
- Add a second matcher on the normalised path `/api/v1/staff/patients/:id` (ending in `:id`, so the patient search list at `/api/v1/staff/patients` is not read). Read `json.data` and keep a `patients` map: `id` -> `{ fullName, sex, phone, age, ward, bed, at }`, allowlist only, with `age` computed from `date_of_birth` right there and the date of birth dropped.
- In `pick()` for investigations, also keep `patient_user_id` (as `patientUserId`) and `patient_name` (as `patientName`). Join investigation to patient on `patientUserId` = patient `id`. Prefer the patient response's `full_name`; fall back to `patient_name`.
- `content.js` ingests the patients, and `snapshot()` adds name, sex, age and phone for the open investigation. Treat the patient details as part of "loaded", like the MRN: wait up to `LOAD_WAIT_MS`, then show "patient details not loaded, refresh the portal page" and do not issue. A patient with no phone on record is allowed (phone stays empty); name, sex and age are required.
- Update the header comments of both files: they currently say the extension never reads the name, phone or date of birth.

The tracker's own web Issue page has no portal behind it, so for bottles issued there the name, sex, age and phone come from the imported or synced investigation if present, otherwise the issuer types them.

At collection nothing is read from the portal: the Return step copies name, sex, age and phone from the bottle's issue row, and the collector adds Location and Specimen.

Location comes from the **same patient response**, in its `active_admission` object, which is present only while the patient is currently admitted: `active_admission.ward_name` and `active_admission.bed_name` (checked against a real admitted patient; the earlier sample patients were not admitted, so the object was absent). No second request, no join and no navigation is needed. (A separate "Inpatients retrieved successfully" list also exists, with the same ward and bed names plus entry ward and bed; it is not used.) `destination_name` (for example FAST TRACK) is where the test is processed, not where the patient is.

Keep from `active_admission` only `ward_name` and `bed_name`. Drop everything else in it: `oxygen_liters`, `charges`, `invoices` (money), `admitted_at`, `ward_is_amenity` and its `id`. Location text rules:
- Patient currently admitted (`active_admission` present with a `ward_name`): the ward and, if the bed is not empty, the bed, written like "Male Medical Ward, Bed 1". This applies even when the investigation itself was raised as an outpatient or walk-in one, because the register records where the patient is now.
- Not currently admitted: use the investigation's Context, which the extension already derives: "Inpatient" (an investigation raised during an admission that has since ended), "Outpatient" or "Walk-in". No clinic name is available for outpatients, only ids.
- Location is a convenience, not a requirement: it never blocks issuing. Name, sex and age remain the required details.
- There is no "Get ward" button and no `/inpatient/<id>` navigation: the patient response already carries the ward.

## 4. Day codes

- A pure helper, `lib/day-code.ts`: `dayLetter(date)` using the table in section 1 and Africa/Lagos time, and `formatDayCode(letter, n)`. Unit-test it, including the midnight edge (23:59 and 00:00 Lagos) and the TH, T, S, SU cases.
- A counter table, one row per calendar day (Lagos date) with the last number used. The next number is taken with an atomic upsert (`insert ... on conflict (day) do update set last_no = last_no + 1 returning last_no`) inside the same transaction that records the return, so two people collecting at once never get the same code and a failed return does not burn a number.
- The **server assigns the code, never the device.** The app has an offline outbox (`offline/use-bottle-outbox.ts`): a collection recorded offline shows "code pending" and gets its real code when it syncs. Do not generate codes locally.
- A unique constraint on (day, number) on the collection register is the safety net.

## 5. Privacy and storage

- **Encrypt name and phone** with `server/security/field-crypto.ts`, using new entries in `ENC_CONTEXT` in `server/db/schema.ts` (one for each of the two register tables' name and phone columns). No blind index: the register is read by day, and searching by name is done in the app on a day's rows (or a small date range).
- **Sex** is stored plainly. **Age** is stored as text computed at snapshot time (for example "10 years", "8 months"), because the paper book records age, not date of birth. **Date of birth is never stored.** Better still, compute the age inside `extension/page-hook.js` and drop the date of birth there, so it never leaves the portal page.
- **The ledger (`events`) never gets name, phone, sex or age.** It is append-only (`20261006000200_events_append_only.sql`), so anything written there could never be removed or encrypted afterwards. This extends the earlier privacy hardening plan (no MRN, collector name or override reason in events).
- Because names are kept permanently, **the encryption key must be backed up and versioned.** If it is lost, every name in the book is unreadable. Check how field-crypto handles key versions before go-live and write the answer in `architecture.md`.
- `extension/page-hook.js` currently drops the patient's name, phone, date of birth, clinical summary, diagnosis and results on purpose, and its header comment says so. Change it to keep only: name, sex, phone, and the computed age (plus the context). Keep dropping everything else, and **update the header comment** so it matches what is really kept.
- A new permission (for example `registers.view`) in `server/auth/permissions.ts` and the roles seed, so only chosen roles can open the registers. Names are now on screen, so this is not open to every signed-in user.

## 6. Tables (proposed; adjust to the real schema when writing the migration)

Migration name suggestion: `supabase/migrations/20261123000100_registers.sql`, mirrored in `server/db/schema.ts`.

**`issue_register_entries`**: `id`, `unit_id` (the bottle), `issue_event_id`, `serial`, `invoice_numbers text[]`, `patient_name` (encrypted), `sex`, `age_text`, `patient_phone` (encrypted; kept so the collection row can copy it, not shown on the Issue register), `patient_context` (Inpatient, Outpatient or Walk-in), `patient_location` (text, from section 3; copied to the collection row), `tests text[]`, `issued_by`, `location_id`, `issued_at`.

**`collection_register_entries`**: `id`, `unit_id`, `return_event_id`, `serial`, `day` (date, Lagos), `day_no` (int), `day_code` (text, for example `TH14`), `location_id` (the department whose book it is: the location the bottle was returned at), `invoice_numbers text[]`, `patient_name` (encrypted), `sex`, `age_text`, `patient_location` (text), `patient_phone` (encrypted), `specimen` (text, null allowed), `tests text[]`, `collected_by`, `collected_at`. Unique on (`day`, `location_id`, `day_no`): each lab keeps its own book, so two departments can both have `TH14` on one day.

**`collection_day_counters`**: `day` (date), `location_id`, `last_no` (int). Primary key (`day`, `location_id`). Added by `20261124000100_collection_by_department.sql`, which fills existing rows from each RETURNED event's location and rebuilds the counters.

The Registers page, the Excel/CSV/PDF export are scoped to the working location chosen in the top bar (the session's `workLocationId`); with none chosen they show every department. There is no separate Department dropdown. The Collection register has a Department column; the Issue register's "Issued at" column is already the department.

Row-level security and grants follow whatever the other `consumables` tables do. Register rows are never updated except for the editable collection fields (location, phone, specimen) shortly after collection; decide whether to allow edits later and, if so, log them.

## 7. Where the work lands (verify each file before editing)

- **Extension:** `extension/page-hook.js` (keep the new fields, compute age), `extension/content.js` (carry them), `extension/sidepanel.js` (show the name on the Issue and Return tabs so staff can confirm the right patient; on Return, editable Location, Phone and Specimen, pre-filled from the portal; show the day code after a collection).
- **API:** `app/api/ext/sync/route.ts` and `app/api/ext/issue/route.ts` accept the new fields; the Return route returns the day code.
- **Services:** `server/services/issue.service.ts` writes the issue register row in the issue transaction; `server/services/return.service.ts` writes the collection row and takes the day code in the return transaction; `server/services/extension.service.ts` passes the fields through.
- **Web app:** a new sidebar entry "Registers" (`components/nav/SidebarNav.tsx`) with two tabs, Issue register and Collection register, using the app's soft-tray tabs (`components/ui/Tabs.tsx`). Filters use the app's own date picker and dropdown. Search by name, invoice number or day code. Print and export: reuse `lib/spreadsheet.ts` for the export and the existing PDF helpers for print.
- **Tests data:** `scripts/reset-test-data.sql` must also clear the three new tables.
- **Docs:** add the registers to `architecture.md`, a phase to `build.md`, and a pointer to this file.

## 8. Not doing

- No shift model, no shift columns.
- No amount, receipt number or NHIS columns.
- No date of birth stored.
- No backfill: only bottles issued or collected after go-live appear in the registers.
- No name search through a blind index (add later only if the daily and date-range search proves too slow).

## 9. Open items

1. ~~Request path of the patient response.~~ Resolved: `/api/v1/staff/patients/<patient id>` on both staging and production (section 3). Age rule: under 1 month in days, under 2 years in months, otherwise years (for example "12 days", "8 months", "10 years").
2. ~~Where the ward or clinic name comes from.~~ Resolved: `active_admission` in the patient response (section 3). Not admitted: the Context text. Only left to confirm in testing: an investigation opened for an admitted patient shows the ward, and one for a non-admitted patient falls back to the Context.
3. Whether the registers should be editable after the fact (corrections of a typo in phone or location), and if so who may edit.

## 10. Build order

- [x] 1. `lib/day-code.ts` with tests (letters, midnight edge, TH/T/S/SU). Also exports `lagosDay(date)` (the YYYY-MM-DD counter key) and `REGISTER_TIME_ZONE`.
- [x] 2. Migration and `schema.ts`: the three tables, `ENC_CONTEXT` entries, permission, `reset-test-data.sql`. Done in `supabase/migrations/20261123000100_registers.sql` (not yet applied to a database: the project's DB was unreachable when this was written). Notes for later steps:
  - Permission is `view_registers` (snake_case like the rest of `permissions.ts`), given to SUPERVISOR and ADMIN only; the migration also updates the stored role rows. No nav entry yet: `NAV_ITEMS` lists only routes that exist, so add "Registers" in step 6. (Added in step 6.)
  - `ENC_CONTEXT` has four entries: `issueRegisterName`, `issueRegisterPhone`, `collectionRegisterName`, `collectionRegisterPhone`. Copying a value from the issue row to the collection row means decrypt with one context and encrypt with the other, which the `encryptedText` columns do automatically when read and written through Drizzle (do not copy the raw stored text).
  - `patient_context` reuses `PATIENT_TYPES` (`OUTPATIENT`, `INPATIENT`, `WALK_IN`) and is nullable (a web-issued bottle with no import).
  - The collection row's patient columns (name, sex, age, phone) are nullable: a bottle issued before go-live has no issue row but can still be collected, and that return must not fail. The issue row requires name, sex and age.
  - `issue_event_id` and `return_event_id` are unique, so a replayed sync cannot write a second row. Step 3 must still make the counter increment, the return event and the collection row one transaction.
  - Nothing here allows editing a register row yet (open item 3); there is no `updated_at` column.
- [ ] 3. Collection: take the day code and write the collection row in the return transaction, copying name, sex, age and phone from the bottle's issue row (collector adds Location and Specimen); Return tab shows the code; offline "code pending" state.
  - Written, type-checked, NOT yet run against the database (needs `npm run db:push` for the step 2 migration first): `takeDayCode` and `recordCollection` in `server/services/register.service.ts`, called from `returnUnit` for the USED outcome only; `dayCode` in the result; optional `patientLocation`, `patientPhone`, `specimen` on `returnUnitSchema`; the web Return message and the extension banner show the code; `lib/register-location.ts` (tested) for the Location fallback; `tests/integration/collection-register.test.ts` (8 cases: running number, copy from the issue row, collector edits, encryption and a clean ledger, no issue row, unused gives no code, a failed collection burns no number, the unique constraint).
  - Still to do: nothing in code. The extension's editable Location, Phone and Specimen fields came with step 5. The web Return form now has the same three optional boxes (`ReturnForms.tsx`), shown only when the outcome is "Used"; blank keeps the issue row's value (or the container type for the specimen). Written, `tsc` clean, not tried in the browser.
  - **The offline "code pending" state has nothing to attach to.** `offline/use-bottle-outbox.ts` and `offline/sync.ts` queue dispatch and receive scans only. Return is online-only today, on the web (`returnUnitAction`) and in the extension (`POST /api/ext/return`), so the server always answers with the code at once. Decision needed: either keep Return online-only (then "done means" item 2 does not apply and this line can be dropped), or build an offline return path as its own piece of work. Not started either way.
- [~] 4. Issue: write the issue register row in the issue transaction.
  - Written, type-checked, NOT yet run against the database (testing is done by hand): `recordIssue` in `server/services/register.service.ts`, called from `issueUnit` right after the links are written, inside the same transaction as the ISSUED event. Both the web `issueBottle` (with items) and the extension's `issueFromPortal` go through `issueUnit`, so the one call covers both.
  - Input: optional `registerPatient` `{ name, sex, ageText, phone?, location? }` on `issueUnitSchema` (`registerPatientSchema` in `types/issue.ts`). **Without it no register row is written** (the bottle is still issued), because the issue row requires name, sex and age. Anything partial is refused by the schema.
  - Invoices come from `investigation_imports.invoice_number` for the investigations on the bottle (the extension's `recordPortalInvestigation` runs before the issue, so they exist; a web-issued bottle with no import has none). Test names come from the catalog by test code, falling back to the import's test name. Repeats are dropped.
  - Extension: `portalIssueSchema` has an optional `patient` that is passed through as `registerPatient`. It stays optional until step 5 makes the extension send it; then make it required there (name, sex, age).
  - Web: the Issue pop-up has a "Patient details for the Issue register" section (name, sex, age, phone, location), carried across the bottles of one pasted request. Leave it blank and no row is written. Shown only for investigation issues (not department issues).
  - Tests: `tests/integration/issue-register.test.ts` (6 cases: snapshot with invoices and tests, collection copies it, encrypted and clean ledger, no row without details, incomplete details refused, no import). Run `npx vitest run tests/integration/issue-register.test.ts`, then tick this step.
- [~] 5. Extension: patient matcher and `patients` map in `page-hook.js` (allowlist, age computed there, comments updated); join on `patient_user_id`; carry through `content.js`, the sync and issue routes; show the name on Issue and Return; patient details count as "loaded" before issuing. No manual fields in the extension; manual entry only on the web Issue page when nothing was imported.
  - Written, NOT yet tried on a lab PC or against the real portal (reload the extension in `chrome://extensions` and refresh the portal tab first; the tracker server must be redeployed too).
  - `page-hook.js`: a second matcher `PATIENT_RE` for a path ending `/api/v1/staff/patients/:id` (the search list and anything below a patient are not read). `pickPatient` keeps only `id, full_name, sex, phone, active_admission.ward_name/bed_name` and computes `age` right there with `ageText` (days under 1 month, months under 2 years, else years); the date of birth is dropped. `pick()` also keeps `patient_user_id` and `patient_name` (fallback for the name). Header comment rewritten to say exactly what is kept and dropped.
  - `content.js`: `patients` map (memory only, 50 max, rebuilt field by field); `snapshot()` joins on `patientUserId`, waits up to `LOAD_WAIT_MS` for the patient, then reports "patient details not loaded, refresh the portal page" and the panel does not issue. Name, sex and age are required, phone is not. Patient details are NOT part of `allItems()` (the queue sync). Header comment updated.
  - `sidepanel.js`: the Patient name, sex and age (and ward) show on the portal card; the issue body carries `patient`. The patient is kept in `state.patientMem` (memory) and stripped from `state.cache`, which is saved to `chrome.storage.session`, so the extension does not keep a name once the panel closes.
  - Return tab: `unitForPanel` (`GET /api/ext/unit/:serial`) now returns `collection` (name, sex, age, phone, location, specimen) from the bottle's latest issue row. The panel shows the patient and has editable Location, Phone, Specimen boxes (filled once when the bottle is looked up); `portalReturnSchema` accepts `patientLocation`, `patientPhone`, `specimen` and they are sent only for the Used outcome. Bottles with no issue row show empty boxes and no name.
  - **Decision for you:** `patient` is still optional on `POST /api/ext/issue`, so an old extension that has not been reloaded still issues, but with no register row. Make it required in `portalIssueSchema` once every lab PC has the new extension, so no bottle can skip the register.
  - Step 7 (ward and bed) is built into this step: the hook keeps `ward_name`/`bed_name`, `content.js` writes "Ward, Bed" while the patient is admitted, otherwise leaves it empty and the server falls back to the Context ("Inpatient", "Outpatient", "Walk-in"). Still to confirm in testing: an admitted patient shows the ward, a non-admitted one shows the Context.
- [~] 6. Registers pages: two tabs, date filter, search, print and export.
  - Written, `tsc` clean, NOT yet opened in the browser (testing is done by hand, with the migration applied). Nothing here has been run against the database.
  - `/reports/registers` (`app/(app)/reports/registers/page.tsx`): two tabs (Collection register is the default, Issue register second) as links, so the tab, dates, search and page all live in the URL. From and To use the app's `DatePicker` and default to today (Lagos); From later than To is swapped. Search uses `ListSearch` (`?q=`) and matches name, invoice, day code, test, bottle, location, phone, specimen and staff name, done in memory on the decrypted rows (no blind index, as decided). 50 rows a page. Three stat cards (count, period, and on the Collection tab the number of rows without patient details, i.e. bottles issued before go-live). A warning shows when the range passes `REGISTER_ROW_CAP` (5000).
  - Nav: "Registers" added to `NAV_ITEMS` (`view_registers`), so it appears under Reports for Supervisor and Admin, and for any role given the permission in Admin > Roles. The page and both routes below check the permission themselves.
  - Export: `GET /api/registers/export?tab&from&to&q&format=xlsx|csv` (`app/api/registers/export/route.ts`) returns every matching row, not one page. Cells are written as text (phones keep their `+`, nothing becomes a formula); CSV cells are guarded by `safeCell`.
  - Export: one Export menu (`components/ui/ExportMenu.tsx`) with Excel, CSV and PDF, all from `/api/registers/export?format=xlsx|csv|pdf`. The PDF (`lib/register-pdf.ts`, pdf-lib) is landscape A4, small type, header row repeated on each page, every matching row, with page numbers. The old `/print/registers` page and its print button are gone.Print is a browser print, so "Save as PDF" in the print window gives the PDF; there is no separate PDF file route.
  - One place defines the columns and cells for page, print and export: `lib/register-format.ts` (tested in `tests/unit/register-view.test.ts`).
  - Fixed while finishing: the page mixed the two row types in one variable (a `tsc` error), and the export route had an unused import.
  - To check by hand: open Registers as a Supervisor or Admin; collect a bottle and see the code row appear; try the date range, search by name, invoice and code (e.g. `TH14`); export both formats and open them in Excel; press Print and check the page in landscape; sign in as a role without `view_registers` and confirm no link and a redirect from all three URLs.
- [~] 7. Location: keep `active_admission.ward_name` and `bed_name` in the hook's `patients` map, build the location text with the rules in section 3, fall back to the Context. Done together with step 5 (see its notes); tick after testing on the portal.
- [x] 8. Docs: `architecture.md`, `build.md`; key backup and versioning note.
  - `architecture.md`: the three tables in section 5, `view_registers` in section 12, what the extension now keeps in 17.2 and 17.5, and a new section 18 (what the registers hold, how rows are written, day codes, reading, privacy, the key, known limits). `build.md`: a "Registers" phase (R1 to R8), a row in the progress table and the open items below. `.env.example`: the key comment now covers register names and phones.
  - **Key finding (architecture 18.6):** `field-crypto.ts` has one key and **no key versioning**. `enc:v1:` marks the format, not the key; a stored value does not say which key made it; there is no rotation or re-encrypt script. A wrong key makes the register pages fail, not show blanks. Renaming an `ENC_CONTEXT` string breaks that column the same way. A database backup does not hold the key. Before go-live: back the key up in two places apart from the database and Netlify, record who holds it, and prove a restore by decrypting one real row. Open decision: add key versioning now (while the register is small) or treat the key as permanent. Not built.

## 11. Done means

- Collecting a bottle always yields a code like `M1` or `TH14`, never a duplicate for the same day, resetting at 12:00 am Lagos time.
- A collection that happens offline gets its code on sync and the code is unique.
- The Issue and Collection registers show the columns in section 2, searchable by name, invoice number and (collection) code, for any past day, with the name still readable after the investigation has left the portal queue.
- No name, phone, sex or age appears in `events`, in logs, or in the extension's stored data beyond the open investigation.
- Name and phone are encrypted at rest; date of birth is not stored anywhere.

## 12. Later migrations that build on the registers

- `20261124000300_register_hospital_no.sql`: hospital number on the collection rows (encrypted, no blind index).
- `20261124000400_worksheet_results.sql`: the lab result books (`worksheet_results`) and the `record_results` permission on stored roles. See `docs/lab-worksheets.md`.
- `20261124000500_worksheet_controls.sql`: `control_no` on `worksheet_results`, for the Q Control I and II rows.

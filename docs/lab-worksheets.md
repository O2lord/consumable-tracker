# Lab worksheets (result entry) — plan and handoff

Status: **design agreed in principle, nothing built yet.** This file is the handoff for whoever picks it up next.
Written 2026-11-24. Confirm anything marked *assumed* or *open* with the user before building on it.

## 1. What the user wants

Chemical Pathology keeps a paper book per test, where staff write the figures for each patient. The app should replace
those books, kept as simple as the paper:

1. Work location is Chem Path (`CHEM-PATH`). In **Lab**, the user picks a worksheet, e.g. "Glycated Hb".
2. They see **all results entered that day** for that worksheet (with a date picker, like the registers).
3. **Add** opens a search by **IN number, patient name or hospital number**. The **IN is what gets recorded.**
   They type the results and save.
4. Decision made with the user: **one worksheet per book, exactly as the lab has them today.** Do not merge or regroup.

Other departments (haematology, microbiology, ...) will want the same later. Chem Path comes first.

## 2. Worksheets (read from photos of the paper books)

| Worksheet | Entry shape | Notes from the photos |
|---|---|---|
| Glucose | one value + a test type per row: FBS / RBS / 2hPP | has "Wednesday call" / "Friday" blocks |
| HbA1c | one value per row; the long number on each row is the IN | confirmed by the lab: it is the invoice number, not a reagent serial |
| Lipid profile | TC, TG, HDL, LDL | |
| Electrolytes, urea & creatinine | Na, K, Cl, HCO3, urea, creatinine | **Q Control I and II rows** at the top of each day, no IN. Confirmed by the user ("this is what they use"); details in "Electrolytes book" below |
| LFT | TB, DB, ALP, AST, ALT, TP, ALB | Control I and II rows; "Tuesday call" block |
| Hormone profile | LH, FSH, PRL, PROG, E2, testosterone | many cells are "—" (not done) |
| Calcium, phosphate & uric acid | three columns | headings as written in the book: Ca²⁺, PO₄³⁻, Uric Acid |

Observed in every book:
- Columns are S/N or code, **lab number (IN4xxxxxx)**, **patient initials**, then the values. No units are written.
- Staff **circle, bracket, cross out and overwrite** values (repeats and corrections).
- Separate **"call" blocks** (e.g. "Tuesday call") for out-of-routine samples, labelled by day and date.
- Photos 1 and 2 (patient name / clinic / specimen / test required) are the **collection book**, already replaced by the
  Collection register. Not a worksheet.

### Electrolytes book (photo dated 03/11/2026, confirmed by the user)

- Columns: code, invoice number, initials, Na, K, Cl, HCO3, urea, creatinine.
- The first column is the **day code from the collection book** (T1, T4, T5 ... on a Tuesday). Codes are skipped (no T2, T3,
  T7) where that patient had no electrolytes requested. **M57** sits on a Tuesday sheet: a Monday sample run a day later.
  So the entry day and the collection day can differ. Always link by `collection_entry_id` and *show* the code; never look a
  bottle up by code alone, because T14 repeats every Tuesday.
- Values seen: Na 114-145, K 2.8-5.0, Cl 101-125, HCO3 20-27, urea 2.0-28.0, creatinine 52-457. No units are written; the usual
  ones (mmol/L, creatinine in umol/L) are *assumed*. An optional soft "outside plausible range" warning would catch decimal slips.
- Corrections: the wrong value is struck through with the new one written above it (urea 3.7 -> 5.6 on T18, 4.6 -> 2.9 on T20).
  **Circled** values (Na 135 and Cl 100 on M57) look like repeats. Supports keeping history with a "repeated" marker.
- Controls: two rows ("Q CONTROL I" / "II") above the patients, an arrow in the initials column, values in the analyte
  columns, some cells blank (e.g. HCO3). Staggering in the photo makes it unclear which urea/creatinine belongs to which
  control; treat it as one row per control. **Every daily run starts with them**, so they are in the first version.
- One or two rows seem to have a second IN squeezed in (around T6/T8); hard to read. A bottle can carry several INs, so show all.
- Blank cells are normal.

*Open:* the user was asked whether there are books beyond these seven (amylase, PSA, CRP, urinalysis ...). Not answered yet.

## 3. What already exists (verified by reading it)

- `supabase/migrations/20261123000100_registers.sql`: `issue_register_entries` and `collection_register_entries` are
  **snapshots** copied at issue/collection. Collection rows carry `day`, `day_no`, `day_code`, `invoice_numbers text[]`,
  `tests text[]`, `test_refs text[]` (e.g. "GXM IXS797"), `patient_name` (**encrypted**), `patient_phone` (**encrypted**),
  `patient_location`, `specimen`, `location_id` (added by `20261124000100_collection_by_department.sql`).
- Patient name/phone are encrypted by the app (`server/security/field-crypto.ts`, contexts in `ENC_CONTEXT` in
  `server/db/schema.ts`). The DB cannot search them; **registers are read by day and searched by name in the app.**
  Hospital number was also given its own migration (`20261124000300_register_hospital_no.sql`); *not read yet*, check
  whether it is encrypted before designing its search.
- RLS is on for every table with **no policies**: server-only access through the service role.
- The **events ledger is append-only and must never receive patient data.**
- `view_registers` permission exists (migration at the bottom of the registers migration). Supervisor and Admin have it.
  A results permission should follow the same pattern.
- `scripts/test-catalog.sql`: catalog has HBA1C, LIPID, RFT, LFT, FBS (and others). Hormones (`HORMONE`) and calcium,
  phosphate & uric acid (`CA-PO4-UA`) are each one combined test, the lab's choice: the book records only the columns
  done, with a dash for the rest.
- Location `CHEM-PATH`, "Chem Path", type LAB, service role BENCH (`scripts/seed-consumables.sql`, `corrections.md`).
- Lab section: only `app/(app)/lab/conversion/` exists today (`page.tsx`, `actions.ts`, form, void button).
- Reusable UI in `components/ui` (DatePicker, Modal, Tabs, Dropdown, Pagination, ListSearch...) and
  `components/registers` (FilterButton, RowDetailsButton). Register formatting helpers: `lib/register-format.ts`,
  `lib/register-search.ts`, `lib/register-pdf.ts`, `lib/spreadsheet.ts`.

**Not read yet — read these before coding:** `server/services/register.service.ts`, `lib/register-search.ts`,
`server/auth/permissions.ts`, `components/nav/SidebarNav.tsx`, `server/db/schema.ts` (table pattern),
`app/(app)/reports/registers/*`, `app/(app)/lab/conversion/*` (page/action pattern), `docs/registers.md`,
`architecture.md`, `build.md`.

## 4. Proposed design

### Worksheets are configuration in code
`lib/worksheets.ts` (new): an array of worksheets, each with
`code`, `name`, `locationCode` (e.g. `CHEM-PATH`), `kind` (`panel` | `single`), `analytes[]`
(`code`, `label`, `unit`, `decimals`), optional `testTypes[]` (glucose: FBS/RBS/2hPP), optional `perRowSerial: true`
(HbA1c), and `catalogTestCodes[]` (which catalog tests feed it).
A new department or book is then a config entry, not new screens.
*Caveat:* microbiology (culture/sensitivity) is not a grid of numbers and may not fit `analytes[]`. Decide when we get there.

### Table (sketch, not a committed migration)
New migration, next free timestamp after `20261124000300`. Schema `consumables`. RLS on, no policies.

```
worksheet_results
  id uuid pk
  worksheet_code text not null          -- from lib/worksheets.ts
  location_id uuid not null -> locations
  day date not null                      -- Africa/Lagos calendar day of entry, same convention as the registers
  invoice_number text not null           -- the IN, what staff record (a bottle can carry two INs, see section 2)
  day_code text null                     -- T14, M57: the code staff write beside the IN, copied from the collection row
  initials text null                     -- typed only for an unmatched IN; otherwise computed from the linked collection row
  collection_entry_id uuid null -> collection_register_entries   -- null = "not in collection register"
  values jsonb not null                  -- { "na": 140, "k": 4.1 }  (numbers as entered; keep blanks as absent)
  test_type text null                    -- glucose: FBS / RBS / 2hPP
  reagent_serial text null               -- HbA1c
  session text not null default 'ROUTINE' check in ('ROUTINE','CALL')   -- legacy: kept so old rows keep their meaning, new rows leave it alone
  title text null                        -- the name of a title picked from Settings ("Afternoon duty", "Call Duty"), 1 to 40 characters; stored as text so later Settings changes never move old rows
  entry_kind text not null default 'PATIENT' check in ('PATIENT','CONTROL')   -- Control I / II rows, later
  supersedes_id uuid null -> worksheet_results   -- repeats/corrections keep history; latest un-superseded row shows
  voided_at / voided_by / void_reason      -- follow the existing void pattern
  entered_by uuid not null -> users
  entered_at timestamptz not null default now()
```
Indexes: `(worksheet_code, location_id, day)` and `(invoice_number)`.
**Do not copy patient names.** Show initials computed server-side from the linked collection row.

### Add flow
- Search scope: this location's collected bottles in a bounded recent window (e.g. last 7 days), matched in the app by
  IN, decrypted name, or hospital number, reusing the registers' search approach.
- Each match shows IN, tests, day code and time, so the right bottle is picked.
- Matches whose tests map to the open worksheet are listed first, but **any bottle can be chosen.**
- **Unmatched IN is allowed** and stored with `collection_entry_id = null`, shown as "not in collection register".
  Reason: the registers launched 2026-11-23 with no backfill, so many INs on the bench will not be in them yet.
- After save the panel stays open and refocuses the search (staff enter dozens in a row). Tab moves between analyte
  fields. Keyboard-first matters more than looks.
- Repeat of an existing IN on the same worksheet/day: create a new row that supersedes the old one, with a "repeated" marker.

### Day view
Table for one worksheet and one day: time, IN, initials, one column per analyte, entered by. Rows are grouped by title only, in the order of the list in Settings (duty periods by start time, then titles with no time), with one centred heading row per title (with its times when it has them, "Afternoon duty (2pm-8pm)"). A title therefore shows once, however many periods its rows were entered in. A row with no stored title falls under the duty period its entry time is in. Date picker
and export/print like the registers. Row details pop-up shows full name via the same encrypted path as the registers.

### Navigation and permissions
Add **Lab > Worksheets**, visible when the work location has worksheets configured. Worksheet picker lists those for the
current location. New permission for entering results (pattern: `view_registers`), granted to roles by admin.

## 5. Build order

1. Migration, `lib/worksheets.ts` with the seven worksheets, day view, Add flow, edit/void, and **control rows for the
   panel books** (every daily run starts with two). Unit tests for the config and
   value parsing, integration test for add/repeat/void (see `tests/integration/collection-register.test.ts` for style).
2. Test-to-worksheet mapping (new catalog codes for hormones and Ca/PO4/uric acid, admin-editable on the Test catalog
   screen) and a **"collected, no result yet"** list feeding the Outstanding report.
3. Per-row reagent serials on every worksheet, titles and duty-period grouping (replaced the Routine/Call toggle), print layout matching the paper books.

Update `docs/registers.md` or add a section here when behaviour ships, and add the migration to the docs list.

## 6. Open questions for the user

- Any books beyond the seven above?
- Calcium / phosphate / uric acid: real column names and order.
- HbA1c: is the reagent serial really per row?
- Does the Chem Path bench need to enter results **offline**? The app has an offline queue (`offline/`, bottle outbox);
  results would need the same treatment if so.
- Units and reference ranges: the books show neither. v1 plan is to store units in config for display only, no abnormal flags.
- Who may edit or void a result after saving?
- What do the letters in the left margin of the electrolytes book (E, F) mean? They could be a second step such as "entered in
  the EMR", which would matter.

## 6b. Build status (build step 1, written 2026-11-24, not yet run in the browser or against a database)

- `lib/worksheets.ts`: the seven Chem Path worksheets as config, value parsing, IN tidying, initials, fit check.
  Calcium, phosphate and uric acid column names are confirmed from the paper book. No units are set. No book keeps a
  per-row reagent serial (the HbA1c book's long number is the IN); `perRowSerial` stays in the config for any that does.
- `record_results` permission ("Lab and wards"): Distributor by default (Supervisor inherits), Admin has all. The
  migration also grants it on stored roles.
- Migration `20261124000400_worksheet_results.sql`: `worksheet_results`, RLS on, no patient data. The column is
  `result_values` (not `values`, a reserved word). Drizzle entry in `server/db/schema.ts`.
- `server/services/worksheet.service.ts`: `worksheetsAtLocation`, `addResult` (one result per IN, book and day unless a
  named repeat), `voidResult`, `listWorksheetDay`, `searchBottlesForResult` (last 7 days).
- `app/(app)/lab/worksheets/`: `page.tsx` (worksheet tabs, day table), `AddResultPanel.tsx` (inline search, stays open and
  refocuses after each save), `ResultEntryForm.tsx`, `RepeatResultButton.tsx`, `VoidResultButton.tsx`, `DayPicker.tsx`,
  `actions.ts`. Add and Repeat are offered for today only; Void uses the existing `void` permission.
- Controls and runs (build step 3, migration `20261124000500_worksheet_controls.sql` adds `control_no`): a book with
  `hasControls` (EUCR, LFT, Ca/phosphate/uric acid) shows a Controls block above the Add panel with Q Control I and II for
  the current title. There is no Routine/Call toggle: a book is one book. A Title dropdown above the Add panel sets the title
  on the controls and patient lines saved after it. It lists the titles from Settings and follows the clock (the duty period
  whose times include now) until someone picks another. Migration `20261128000900_worksheet_result_title.sql` adds `title`;
  the old `session` column stays, and a stored CALL row shows as titled "Call".
- Settings (migration `20261128001000_worksheet_titles.sql`, table `worksheet_titles`): a Settings button beside Create worksheet
  on the Worksheets page, for people with `manage_test_catalog`. One list per location: a name with an optional from and to
  time (Lagos time, a period may run past midnight, two periods may not overlap). A title with no time, like Call, is just a
  name to pick. A location with no saved list uses Morning 8am-2pm, Afternoon 2pm-8pm and Night 8pm-8am. Checked by
  `parseTitleList`, saved by `saveTitles`. Q Control I and II are per title. A
  control has no IN or patient, is saved with `addControl`, and shows first in its run on the day table as "Q Control I".
  Repeat and Void work on it like any row. Controls do not take a No.
- Awaiting results (build step 2): a second view of each worksheet (`?view=awaiting`). `listAwaitingResults` reads the
  collection register for the last 7 days and lists the bottles with a test that feeds the book (`catalogTestCodes`) and
  no live result on any of their INs, oldest first, with initials, day code, tests and when collected. A bottle with no
  IN is left out. It is read-only; to enter a result the staff go to Day view and type the day code or IN.
- Search shows initials only, since Distributors do not hold `view_registers`.
- Day view columns match the paper: No. (running count of rows that stand; voided rows take none) and Day code. The Day
  code is the worksheet's **own** running number (migration `20261124000700_worksheet_entry_no.sql`, column `entry_no`):
  the first result entered on a book that day is 1, the next 2, and so on, shown with the weekday letter (T1, TH14). Each
  book counts separately (HbA1c does not share Glucose's count), per location, and it starts again from 1 each Lagos day.
  A repeat or correction keeps the number of the row it replaces and a voided row keeps its number, so a number is never
  reused on a book and day. A control row has none. It is unrelated to the collection register's day code, which the
  Awaiting results list still shows (that is the bottle's collection code). The Add search still takes the collection day
  code, through the collection register's own matching, so `T14` finds that bottle within the 7-day window.
- Awaiting results only lists bottles whose collected test feeds the book (`catalogTestCodes`). A bottle collected as GXM
  will not appear on the chemistry books; raise the matching investigation, issue a bottle and collect it.
- Sidebar: "Worksheets" in `NAV_ITEMS`, and `app/(app)/layout.tsx` hides it unless the working location keeps worksheets. A
  location with no worksheets that is opened by URL still sees an explanation on the page.

## 7. Already done in this session

- Removed the "Test names" row from both details pop-ups (Issue and Collection registers) in `lib/register-format.ts`
  (`issueDetails`, `collectionDetails`). The underlying `tests` data is unchanged. `docs/registers.md` needed no edit.

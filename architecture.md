# Consumables Barcode Tracker — Architecture

A system for tracking **all hospital consumables** (starting with sample bottles and specimen containers) from the main store to the point of use, and on to the investigation, admission, or procedure they were used for, with full accountability at every step. It layers on top of the EMR's Lab module instead of replacing it.

> **Status:** design document. The stack in section 3 is an assumption and can be swapped; the data model, tracking modes, state machine, and rules in sections 2 and 4–9 are the part that matters. Section 16 covers the EMR/Lab integration.

---

## 1. Goals

1. **Two-step traceability for all consumables (the CMD's requirement):**
   - Step 1, at the store: stock is bound to its **destination** (e.g. EPU Side Lab, a ward, a theatre).
   - Step 2, at the point of distribution: stock is bound to a **reference** when it is handed out: an investigation (lab), an admission, an outpatient visit, a procedure, a surgery, or a department.
2. **Answer "where did the others go?"** For any location and period, every unit or quantity is dispatched, received, issued, returned, wasted/voided, or flagged missing. Nothing disappears silently.
3. **Know exactly *which* item is missing** for serialized items (per-unit scanning at dispatch and receipt), and exactly *how many* for bulk items.
4. **Layer on the EMR instead of duplicating it.** The tracker adds identity, custody, and usage on top of the EMR's investigations.

## 2. Core principles

- **Two tracking modes, chosen per item type:**

  | Mode | Used for | What is scanned | Missing items are found by |
  |---|---|---|---|
  | `SERIAL` | Sample bottles, specimen containers, blood-collection tubes, and any item where individual accountability matters | Every unit has its own serial barcode; every step scans each unit | Exact serial |
  | `QUANTITY` | Gloves, syringes, gauze, cannulas, and other bulk items | The batch/box barcode plus a counted quantity | Quantity difference per batch and location |

- **One unique serial per trackable unit (`SERIAL` mode).** The barcode is printed once and never re-encoded. "Encoding" a destination or a reference is a **database event** that binds the serial to something.
- **Append-only event ledger.** Every scan writes an immutable event (who, what, where, when, why). Corrections are new events, never edits.
- **State machine enforced on the server.** The client can propose a scan; only the server decides whether the transition is legal.
- **Idempotent, offline-tolerant events.** Each scan carries a client-generated UUID so queued scans can sync safely after a connection drop.
- **The tracker owns stock, identity and custody.** Batches, expiry, quantities, transfers, serials, who-handled-what, and usage links all live in the tracker.
- **Integration seam.** Reference lookup (`ReferenceProvider`) sits behind an interface, with manual and CSV implementations now and the EMR API later.

## 3. Tech stack (assumed)

| Concern | Choice | Notes |
|---|---|---|
| App framework | Next.js (App Router) + TypeScript | UI and API in one codebase; installable as a PWA |
| Database | PostgreSQL | Strong constraints, triggers (to keep the ledger append-only), views for reports |
| ORM / migrations | Drizzle ORM + postgres.js; plain SQL migrations | Migrations in `db/migrations/` (applied by `scripts/migrate.mjs`) are the source of truth; `schema.ts` mirrors them |
| Validation | Zod | Shared between client and server |
| Auth | Own auth: scrypt password hashes and a `sessions` table in Postgres (see `dokploy-migration.md`) | Staff log in with their EMR staff ID, mapped to a synthetic email, so accounts merge cleanly later |
| Barcodes | `bwip-js` | Code 128 for serials; QR/Data Matrix optional |
| Label printing | ZPL over network/USB to a Zebra-class printer; PDF fallback | |
| Offline | Service worker + IndexedDB queue | Scans queue locally and sync when online |
| Scanners | USB/Bluetooth HID scanners (act as a keyboard) | No drivers needed |
| Tests | Vitest (unit/integration), Playwright (e2e) | |

## 4. Unit lifecycle (state machine for `SERIAL` items)

```
                      dispatch                receive (per-bottle scan)
  IN_STOCK (store) ───────────────► IN_TRANSIT ───────────────────────► IN_STOCK (lab) ◄─────────┐
        │                               │                                    │                   │
        │                               │ receipt closed, never scanned      │ issue (bound to   │ return unused
        │                               ▼                                    │ reference link)   │ (link cleared)
        │                      MISSING_IN_TRANSIT                            ▼                   │
        │                          │         │                            ISSUED ───────────────┘
        │                  found   │         │ written off                  │
        │                          ▼         ▼                              │ return used
        │                   IN_STOCK (lab)  WRITTEN_OFF                     │ (filled bottle)
        │                                                                   ▼
        │                                                              RETURNED (terminal)
        │
        └── void (reason) from IN_STOCK, ISSUED or MISSING_IN_TRANSIT ──► VOIDED (terminal)
```

At the return scan there are **three outcomes**: *used* (`RETURNED`), *unused and intact* (back to `IN_STOCK` at the lab, investigation link cleared, history kept), and *unusable* (`VOIDED` with a reason). If a location has `allow_unused_reuse` turned off, the "unused" outcome voids the bottle with reason `UNUSED` instead of restocking it.

| State | Meaning | Terminal? |
|---|---|---|
| `IN_STOCK` | On hand at `current_location` (store or lab). Includes bottles returned unused and restocked | No |
| `IN_TRANSIT` | Dispatched on a transfer, not yet received | No |
| `MISSING_IN_TRANSIT` | Transfer receipt closed and this bottle was never scanned | No (can be resolved) |
| `ISSUED` | Bound to an investigation and handed to the patient/collector | No (becomes `RETURNED`, back to `IN_STOCK`, or `VOIDED`) |
| `RETURNED` | Used bottle (sample inside) scanned back at the lab bench | Yes |
| `VOIDED` | Unusable, with a reason code | Yes |
| `WRITTEN_OFF` | Missing bottle formally written off by a supervisor | Yes |

**Outstanding** = bottles `ISSUED` for longer than a configurable threshold (default 24 h) without being returned (used, unused, or voided).

In this section and the next, "bottle" means any serialized unit. **`QUANTITY` items have no per-unit states.** They use movement events on a batch at a location (`STOCKED`, `DISPATCHED`, `RECEIVED`, `USED`, `RETURNED_UNUSED`, `WASTED`, `ADJUSTED`), and the on-hand balance is derived from those events (`v_quantity_balance`).

## 5. Data model

All tables use `id` (UUID) primary keys and `created_at`/`updated_at` unless noted.

| Table | Purpose | Key columns |
|---|---|---|
| `users` | Staff accounts | `staff_id` (unique), `name`, `role`, `home_location_id`, `active` (holds `password_hash`; sessions are in the `sessions` table) |
| `locations` | Main store, labs, wards, theatres, any holder of stock | `code`, `name`, `type` (`STORE`/`LAB`/`WARD`/`THEATRE`/`OTHER`), `external_system` (`LAB_DESTINATION`/`WARD`/null), `external_id` (the EMR record this maps to), `allow_unused_reuse` (bool, default true), `service_role` (`STORE`/`COLLECTION_POINT`/`BENCH`/`BLOOD_BANK`/null; what the place does for stock, null means unrestricted), `active` |
| `item_types` | Kinds of consumable | `code`, `name`, `category` (one of `SAMPLE_CONTAINER`, `REAGENT`, `LAB_SUPPLY`, enforced by a check constraint; it only decides which fields the item type form shows and how the item types page groups items, and no report, transfer rule or stock logic reads it), `tracking_mode` (`SERIAL`/`QUANTITY`), `container_type` (sample containers only, null for the other two categories, e.g. EDTA, plain, fluoride, formalin), `unit_of_measure`, `reorder_level`, `allowed_service_roles` (`text[]`, null means it may go anywhere), `pack_size` (integer, default 1; information only, the ledger never converts), `pack_size_confirmed` (bool, false until the lab corrects the placeholder), `cold_storage` (bool, default false; display only: shows a "Keep cold" tag on the item types, stock, transfer and receive screens, blocks nothing) |
| `batches` | A delivery of one item type | `item_type_id`, `lot_no`, `expiry_date`, `supplier`, `quantity`, `source` (`MANUAL`), `received_by` |
| `units` | One row per physical item, **`SERIAL` items only** | `serial` (unique), `item_type_id`, `batch_id`, `state`, `current_location_id`, `current_transfer_id` |
| `links` | **Many-to-many** link between an item and what it was used for | `unit_id` (null for `QUANTITY`), `batch_id`, `quantity` (1 for serial units), `reference_type` (`INVESTIGATION`/`ADMISSION`/`VISIT`/`PROCEDURE`/`SURGERY`/`DEPARTMENT`), `reference_ref`, `reference_source` (`manual`/`slip_scan`/`csv`/`emr`), `patient_hospital_no`, `patient_type` (`OUTPATIENT`/`INPATIENT`/`WALK_IN`), `payment_check` (`VERIFIED`/`UNVERIFIED`/`NOT_REQUIRED`), `issue_event_id`, `cleared_at` (set when returned unused) |
| `transfers` | A movement of stock between two locations | `code` (barcoded on the slip), `from_location_id`, `to_location_id`, `status`, `carried_by_name` (who carried the stock; required at dispatch, write-once), `dispatched_by/at`, `receipt_started_by/at`, `receipt_closed_by/at` |
| `transfer_items` | What is on a transfer | `transfer_id`, `unit_id` (serial items) or `batch_id` (quantity items), `quantity_dispatched`, `quantity_received`, `received_at` (null until scanned or counted), `resolution` (`FOUND`/`WRITTEN_OFF`/null) |
| `events` | **Append-only ledger of every scan** | `id` (client UUID), `unit_id` (null for quantity events), `batch_id`, `quantity`, `type`, `from_state`, `to_state`, `location_id`, `user_id`, `transfer_id`, `reference_type`, `reference_ref`, `reason_code`, `note`, `payload` (JSON), `occurred_at` (device), `recorded_at` (server), `device_id` |
| `issue_policies` | Whether payment or a charge is needed before issuing | `reference_type`, `patient_type`, `rule` (`MUST_BE_PAID`/`CHARGE_TO_ADMISSION`/`NONE`) |
| `void_reasons` | Controlled list of void/wastage reasons (incl. `BROKEN`, `CONTAMINATED`, `WRONG_TUBE`, `EXPIRED`, `UNUSED`, `CANCELLED_INVESTIGATION`) | `code`, `label`, `active` |
| `test_catalog` | Local copy of tests and their required container | `code`, `name`, `required_container_type`, `alternate_container_types` (`text[]`, other containers that also satisfy the test), `containers_confirmed` (bool, false until the lab confirms the container and its alternates; display only, blocks nothing), `consumption_confirmed` (bool, false until the lab confirms the test's standard items; display only, blocks nothing). Entered through the admin screen now, later synced from the EMR |
| `test_standard_items` | The bulk items one run of a test normally uses; pre-fills "Issue for test". It never moves stock | `test_id`, `item_type_id` (unique together), `quantity` (1 to 100,000, per test, in the item's stock unit). Only `QUANTITY` item types are accepted (the service enforces it) |
| `par_levels` | Target stock per location and item type. It never moves stock; it feeds the low flag and "suggest a request" | `location_id`, `item_type_id` (unique together), `target_quantity` (1 to 1,000,000), `minimum_quantity` (0 means no minimum; never above the target) |
| `stock_counts` | One periodic count of bulk batches at a location | `location_id`, `status` (`OPEN`/`POSTED`/`CANCELLED`), `counted_by`, `counted_at`, `note`, `posted_by`, `posted_at` |
| `stock_count_lines` | One counted batch within a count | `count_id`, `batch_id` (unique together), `counted_quantity`, `expected_quantity` (the ledger balance when the count was submitted, refreshed at posting if stock moved), `reason_code`, `note`, `adjustment_event_id` (the `ADJUSTED` event it posted, null when there was no variance) |
| `conversions` | One conversion: who, where, when | `code` (`CNV…`, unique; it is also the lot of the batch that was made), `location_id`, `converted_by`, `converted_at`, `note`, `measure_label` (the word beside the amounts, such as mL; display only; moved here from the old recipe), voiding columns |
| `conversion_lines` | The stock a conversion moved, each line tied to its ledger event | `conversion_id`, `direction` (`INPUT`, one per batch drawn, or `OUTPUT`, the one batch made), `item_type_id`, `batch_id`, `quantity` (loose pieces when `in_pieces`, otherwise the item's own unit), `in_pieces`, `event_id` (the `CONVERTED_OUT` or `CONVERTED_IN` event; unique) |
| `investigation_imports` | Rows from the EMR export, **one row per test** | `investigation_ref` (`IXS…`), `patient_hospital_no`, `test_code`, `patient_type`, `payment_status`, `destination`, `status`, `raised_at`, `imported_at` |
| `sync_log` | Records of CSV imports and later EMR syncs | `source`, `started_at`, `rows`, `errors` |
| `issue_register_entries` | The Issue register: one row per bottle issued, copied at issue time (section 18) | `unit_id`, `issue_event_id` (unique), `serial`, `invoice_numbers` (`text[]`), `patient_name` (encrypted), `sex`, `age_text`, `patient_phone` (encrypted; kept so Return can copy it, not shown on the Issue register), `patient_context` (`OUTPATIENT`/`INPATIENT`/`WALK_IN`, nullable), `patient_location`, `tests` (`text[]`), `issued_by`, `location_id`, `issued_at` |
| `collection_register_entries` | The Collection register: one row per collected (used) bottle, with its day code | `unit_id`, `return_event_id` (unique), `serial`, `day` (Lagos date), `day_no`, `day_code` (`M1`, `TH14`...), `invoice_numbers`, `patient_name` (encrypted, nullable), `sex`, `age_text`, `patient_location`, `patient_phone` (encrypted, nullable), `specimen`, `tests`, `collected_by`, `collected_at`. Unique on (`day`, `day_no`) |
| `collection_day_counters` | The last day-code number used for each Lagos day | `day` (primary key), `last_no` |

**Constraints and triggers**
- `events`: a database trigger rejects `UPDATE`, `DELETE` and `TRUNCATE`, and write privileges are revoked. The ledger is append-only.
- `units.serial` unique; `transfer_items` unique per (`transfer_id`, `unit_id`) or (`transfer_id`, `batch_id`).
- One serialized unit can be on at most one open transfer (partial unique index).
- **Investigations are per test, so links are many-to-many.** One bottle can serve several investigations of the same patient (several `links` rows for one `unit_id`), and one investigation can use several bottles. `links` is unique only per (`unit_id`, `reference_type`, `reference_ref`) while `cleared_at` is null.
- Returning a unit unused sets `cleared_at` on its links and writes an event; the history is never deleted.
- `transfers.carried_by_name`: a trigger rejects any change once it is set. Transfers dispatched before this column existed keep null and show "Not recorded".
- Changing `item_types.pack_size` never changes a stock count or rewrites an event. Stock is counted in the item's own unit (packs or pieces); pack size only drives displayed equivalents. Equivalents ("about 4,000 pieces", with an "unconfirmed" marker until the lab confirms the size) appear beside pack quantities on Stock here (bulk tab), the Expiring stock report, the count review page and the count variance report; items whose unit is not a pack, or whose pack size is 1, show nothing.
- `stock_counts`: a partial unique index allows only one `OPEN` count per location, so two people cannot post competing adjustments. `stock_counts`, `stock_count_lines` and `par_levels` have row-level security on with no policies, like the other tables (server access only).
- A count variance is posted as one `ADJUSTED` event per line, whose `quantity` is the signed variance (counted minus expected). `v_quantity_balance` already adds `ADJUSTED` quantities, so the ledger needs no change.
- A lab conversion writes two new event types: `CONVERTED_OUT` (takes the input off the shelf) and `CONVERTED_IN` (puts the output on it, against a new batch). Both move the shelf, so `v_quantity_balance`, `v_loose_pieces` and `location_reconciliation` count them and closing stock still equals the ledger balance. `CONVERTED_OUT` is not "used" and not "issued": nothing is owed back, so it stays out of `v_quantity_issued_outstanding` and the dashboard's usage figures. Voiding a conversion adds two more types that reverse them: `CONVERTED_OUT_VOIDED` (the input goes back on the shelf) and `CONVERTED_IN_VOIDED` (the output comes off it). The views count these too, and the reconciliation's converted-out and converted-in columns are net of them. `conversion_recipes`, `conversions` and `conversion_lines` have row-level security on with no policies (server access only). Once a recipe has been used by a conversion, its items and ratio cannot change (the name, unit label and shelf life can); turn it off and add a new one.
- **Registers.** `issue_register_entries`, `collection_register_entries` and `collection_day_counters` have row-level security on with no policies (server access only), like the other tables. Register rows are snapshots, not joins, so they outlive the investigation. The patient's name, sex, age and phone live only here, never in `events`. See section 18.

**Reporting views**
- `v_location_reconciliation`: per location and period, dispatched / received / issued / returned (used) / restocked (returned unused) / voided or wasted / missing / on hand / unaccounted, for both modes. It also reports packs opened, stock taken for a conversion and stock made by a conversion.
- `v_quantity_balance`: on-hand quantity per batch per location, derived from the ledger.
- `v_outstanding_issued`: serialized units still `ISSUED` past the threshold.
- `v_open_discrepancies`: transfers closed with unscanned units or quantity shortfalls.
- `v_orphan_issues`: links whose `reference_ref` is missing from `investigation_imports` (or the EMR).

## 6. Project structure

```
consumables-tracker/
├── README.md                          Setup, env vars, run/deploy instructions
├── architecture.md                    This document
├── package.json                       Dependencies and scripts
├── tsconfig.json                      TypeScript config
├── next.config.ts                     Next.js config, PWA headers
├── .env.example                       DATABASE_URL, S3_ENDPOINT, S3_ACCESS_KEY, S3_SECRET_KEY, SESSION_SECRET, PRINTER_HOST, OUTSTANDING_HOURS, ...
│
├── db/migrations/                     SQL migrations (hand-written, applied with scripts/migrate.mjs)
│   ├── ..._consumables_schema.sql     The consumables schema
│   ├── ..._init.sql                   Core tables
│   ├── ..._events_append_only.sql     Trigger blocking UPDATE/DELETE/TRUNCATE on events
│   └── (later)                        Reporting views: reconciliation and outstanding
│
├── public/
│   ├── manifest.json                  PWA manifest (installable on store/lab PCs and tablets)
│   ├── sw.js                          Service worker: cache app shell, background sync
│   └── icons/                         App icons
│
├── extension/                         Chrome extension (Manifest V3) for the staff portal; see section 17
│   ├── manifest.json                  Permissions, side panel, and the portal hosts the scripts run on
│   ├── background.js                  Opens the side panel from the toolbar icon; holds no state and no tokens
│   ├── page-hook.js                   Runs inside the portal page: reads a copy of its investigation API responses, keeps a field whitelist
│   ├── content.js                     Bridges the page and the side panel; forwards scanner input; navigates the portal
│   ├── sidepanel.html / .css          Panel layout (Issue, Return and Look up tabs)
│   └── sidepanel.js                   Panel logic: sign-in, sync, issue, return, look up
│
├── scripts/
│   ├── bootstrap-admin.ts             Create the very first ADMIN account (users row with a password hash); the only seeded record
│   ├── import-investigations.ts       CLI: load the EMR's nightly investigations CSV into investigation_imports
│   └── print-test-labels.ts           Generate a sheet of sample labels for scanner/printer testing
│
├── app/                           Routes (UI pages + API handlers)
│   ├── (auth)/
│   │   └── login/page.tsx         Staff ID + password login
│   │
│   ├── (app)/                     Authenticated area
│   │   ├── layout.tsx             Nav, role-based menu, offline/sync status indicator
│   │   ├── dashboard/page.tsx     Stock levels, open transfers, discrepancies, outstanding bottles
│   │   │
│   │   ├── store/                 STORE_KEEPER screens
│   │   │   ├── stock-in/page.tsx          Receive a manual batch, mint serials for SERIAL items, print labels
│   │   │   ├── dispatch/page.tsx          Create transfer; scan each unit or enter batch quantity; print transfer slip
│   │   │   ├── receive/page.tsx           Scan slip; SERIAL items scanned one by one, QUANTITY items counted per batch; live "x of y" and missing list
│   │   │   ├── stock/page.tsx             Serials and quantities on hand at this location (counts under stock/counts)
│   │   │   └── transfers/
│   │   │       ├── page.tsx               List of transfers and their status
│   │   │       └── [id]/page.tsx          Transfer detail: serials, receipt status, discrepancies
│   │   │
│   │   ├── lab/                   Point-of-use screens (labs, wards, theatres)
│   │   │   ├── usage/issue/page.tsx       Pick reference (investigation by MRN, admission, visit, procedure, surgery, department); scan item(s) or enter quantity; policy check; record collector; print label
│   │   │   ├── usage/return/page.tsx      Scan bottle, then choose outcome: Used / Unused (back to stock) / Unusable (void + reason)
│   │   │   ├── usage/void/page.tsx        Scan bottle, choose reason (for bottles voided outside the return flow)
│   │   │   ├── usage/used/, usage/handoffs/   Used for test; hand-offs between staff
│   │   │   └── registers/, item-types/, test-catalog/
│   │   │
│   │   ├── reports/               SUPERVISOR / AUDITOR screens
│   │   │   ├── reconciliation/page.tsx    Per location/period; drill down to staff, day, bottle
│   │   │   ├── discrepancies/page.tsx     Open transfer discrepancies; resolve as found / written off
│   │   │   ├── outstanding/page.tsx       Issued but not returned past the threshold
│   │   │   ├── orphans/page.tsx           Issued items whose reference isn't in the EMR export
│   │   │   └── bottle/[serial]/page.tsx   Full life history of one bottle
│   │   │
│   │   └── admin/                 ADMIN screens
│   │       ├── users/page.tsx             Manage staff accounts and roles
│   │       ├── locations/page.tsx         Stores, labs, wards and theatres, each mapped to its EMR record
│   │       ├── item-types/page.tsx        Consumable types: category, tracking mode (SERIAL/QUANTITY), reorder levels
│   │       ├── tests/page.tsx             Test catalog: required container type per test
│   │       ├── policies/page.tsx          Issue policies: payment or charge rule per reference type and patient type
│   │       ├── void-reasons/page.tsx      Controlled reason list
│   │       └── imports/page.tsx           Upload investigation CSV, view import history
│   │
│   └── api/                       Route handlers (used by the offline queue and the UI)
│       ├── events/route.ts                POST batched scan events (idempotent by event id)
│       ├── batches/route.ts               POST new batch and generate units
│       ├── transfers/route.ts             Create/list transfers
│       ├── transfers/[id]/route.ts        Transfer detail, close receipt, resolve discrepancy
│       ├── units/[serial]/route.ts        Look up a bottle's current state and history
│       ├── references/lookup/route.ts     Validate/lookup an investigation, admission, visit, ... via the provider
│       ├── labels/route.ts                Render label/slip as ZPL or PDF
│       ├── reports/[name]/route.ts        Report data endpoints
│       └── imports/route.ts               Upload and process investigation CSVs
│
├── server/
│   ├── db/
│   │   ├── client.ts                      DB connection/pool
│   │   ├── schema.ts                      Table definitions (source of truth for the data model)
│   │   └── queries/                       Reusable typed queries (units, transfers, reports)
│   │
│   ├── domain/                            Pure business logic, no I/O (easiest to unit-test)
│   │   ├── state-machine.ts               Allowed transitions between unit states (SERIAL items)
│   │   ├── rules.ts                       Checks: right location, right container type, not already linked, not expired, issue policy (payment/charge)
│   │   ├── errors.ts                      Typed domain errors (WrongLocation, AlreadyIssued, ...)
│   │   └── types.ts                       Shared domain types and enums
│   │
│   ├── services/                          Use-case orchestration: validate, write events, update state in one transaction
│   │   ├── stock-in.service.ts            Create batch, mint serials for SERIAL items
│   │   ├── transfer.service.ts            Create transfer, dispatch units/quantities (bind destination)
│   │   ├── receive.service.ts             Open receipt, per-unit scans (SERIAL) or counted quantities (QUANTITY), close receipt, flag MISSING_IN_TRANSIT or quantity shortfall
│   │   ├── discrepancy.service.ts         Resolve missing bottles as found or written off
│   │   ├── issue.service.ts               Check issue policy, link unit/quantity to one or more references, record collector
│   │   ├── return.service.ts              Handle the three return outcomes: used → RETURNED, unused → IN_STOCK (clears investigation link, honours allow_unused_reuse), unusable → delegates to void.service
│   │   ├── void.service.ts                Void with reason
│   │   ├── reconciliation.service.ts      Build reconciliation and outstanding reports
│   │   ├── labels.service.ts              Compose label and slip content
│   │   └── import.service.ts              Parse and load investigation CSVs
│   │
│   ├── integrations/
│   │   └── reference/                     Resolves what an item is issued against
│   │       ├── provider.ts                ReferenceProvider interface: lookup(type, ref) → { exists, patientNo, patientType, paymentStatus, items[], destination }
│   │       ├── manual.provider.ts         Format validation only (current default)
│   │       ├── csv.provider.ts            Validates against investigation_imports
│   │       └── emr.provider.ts            Future EMR API: investigations, admissions, visits, procedures, surgeries
│   │
│   ├── auth/
│   │   ├── session.ts                     Session handling
│   │   └── permissions.ts                 Role → allowed actions map
│   │
│   └── audit/
│       └── events.ts                      Single place that appends to the events ledger
│
├── components/
│   ├── scanner/
│   │   ├── ScanInput.tsx                  Always-focused input that captures HID scanner input; beep/flash feedback
│   │   ├── ScanSession.tsx                Manages a batch scan session (dispatch, receive) with undo of last scan
│   │   └── ScanFeedback.tsx               Clear success/error states for fast, eyes-off scanning
│   ├── forms/                             Collector details, void reason, batch entry
│   ├── tables/                            Bottle lists, transfer lists, report tables
│   ├── labels/                            On-screen label previews
│   └── ui/                                Buttons, dialogs, layout primitives
│
├── lib/
│   ├── serial.ts                          Serial format and check digit generation/validation
│   ├── barcode.ts                         bwip-js wrappers (Code 128, QR)
│   ├── zpl.ts                             ZPL templates for the label printer
│   ├── reference-formats.ts               Format rules: investigation ^IXS\d+$, MRN ^UATH/PT/\d+$, admission/visit/procedure/surgery formats (to confirm)
│   └── time.ts                            Timezone-safe helpers
│
├── offline/
│   ├── queue.ts                           IndexedDB queue of pending scan events
│   ├── sync.ts                            Flush queue to /api/events, handle conflicts and retries
│   └── device.ts                          Stable device_id for event provenance
│
├── types/                                 Shared TS types and Zod schemas (client + server)
│
└── tests/
    ├── unit/                                  state-machine, rules, serial/check digit, reference-formats, issue policies
    ├── integration/                           Services against a test DB; ledger append-only guarantee
    └── e2e/                                   Playwright: full store → lab → patient flow incl. missing bottle
```

## 7. Key flows

### 7.1 Stock in (store)
1. A supplier delivery is received by the store keeper, who enters the batch in the tracker (`source = MANUAL`).
2. For `SERIAL` item types, `stock-in.service` creates N `units` (`IN_STOCK`, location = the store) with serials from `lib/serial.ts`, and the labels print. For `QUANTITY` item types it records the batch quantity, with a batch/box label.
3. A `STOCKED` event is written per unit (or per batch for quantity items).

### 7.2 Dispatch, step 1 of the CMD's encoding (store)
1. The store keeper creates a transfer: Main Store → EPU Side Lab (or any destination).
2. `SERIAL` items: they scan each unit. Each scan validates `state = IN_STOCK` at the store and not expired, then adds the unit to `transfer_items`. `QUANTITY` items: they scan the batch/box and enter the quantity. When a scanned box has a sibling batch of the same item that expires sooner and still has stock at the sending location, an amber note suggests sending that one first. It never blocks (a batch with no expiry counts as last; expired batches are ignored, since dispatch already refuses them; bottles scanned without a box get no suggestion).
   - **Who can send:** a location may dispatch if its type is `STORE` (Main lab reception is seeded as a `STORE`, so stock can pass main store → reception → ward or bench).
   - **Where an item may go:** at confirm, each item's `allowed_service_roles` is checked against the destination's `service_role`. A destination with the role `STORE` is always allowed, so the restriction is enforced at the next hop. Example refusal: "Anti-A can't be sent to MMW. It can go to: BENCH, BLOOD_BANK".
3. The store keeper types the name of the person carrying the stock (**required**; the last few names are offered as suggestions). It applies to transfers made from requests as well.
4. On confirm, units go `IN_TRANSIT` (quantities are recorded as `DISPATCHED`), `carried_by_name` is stored in the same update, and the **transfer slip** prints with its own barcode (`TRF-…`), the expected quantity and the carrier's name. The name also shows on the transfer detail page and under the heading of the receive screen, so the receiver sees who brought the stock. On the discrepancy report it appears with the other people details (the dispatch trail on open transfers and a "Carried by" column in the history), visible only to roles with `view_discrepancy_people`.

### 7.3 Receive (point of distribution), per-unit scanning
1. The attendant scans the transfer slip. The system opens a receipt and shows "0 of 50 scanned".
2. `SERIAL` items: they scan each unit. A scan marks `transfer_items.received_at`, moves the unit to `IN_STOCK` at the destination, and writes `RECEIVED`.
   - A unit **not on this transfer** is rejected immediately (wrong slip or wrong location).
   - A duplicate scan is ignored with a clear message.
   - `QUANTITY` items: they scan the batch and type the counted quantity **before** the expected figure is shown.
   - **Bottles sent as a whole pack or carton are not scanned bottle by bottle.** Dispatch puts every bottle of a whole pack or carton on the transfer as its own line, so Receive resolves the pack or carton label to the bottles of it that are on this transfer. Scan the **carton** (`CN`) to open its checklist ("3 of 10 packs received"; it receives nothing itself), then scan each **pack** (`PK`) inside it. Scanning a pack asks whether it is intact: **intact** receives all of its bottles; **not intact** takes the number of bottles that arrived and receives that many. The rest stay unscanned and become `MISSING_IN_TRANSIT` at close like any unscanned bottle. Nobody scanned the missing ones, so the bottles chosen as received are taken in serial order and the `RECEIVED` event carries `viaPack`, `packArrived` and `packSize` in its payload. A pack is only taken whole when **all** of its bottles were sent on this transfer; if only some were, those bottles were sent individually and are scanned individually (as are bottles that sit in a carton outside any pack). Pack and carton scans are checked on the server, so they need a connection; bottle scans still work offline.
3. When they close the receipt:
   - Everything accounted for → transfer `RECEIVED`.
   - Some units unscanned → those serials become `MISSING_IN_TRANSIT`, the transfer becomes `RECEIVED_WITH_DISCREPANCY`, and the store keeper and supervisor are notified **with the exact serials**. For quantity items a shortfall is recorded the same way, by batch.
4. A supervisor later resolves each missing unit or quantity as **found** (back in stock at the destination) or **written off**.

### 7.4 Issue, step 2 of the CMD's encoding (point of use)
**Lab (investigations).** Investigations are per test (IXS181 for an LFT, IXS180 for an FBS), so one tube can serve several of a patient's tests.
1. The attendant finds the patient by MRN (or scans the request slip). `ReferenceProvider` returns the patient's pending investigations.
2. The system groups them by required container type and proposes the bottles needed (e.g. one plain tube for the LFT, one fluoride tube for the FBS).
3. They scan a bottle. `rules.ts` checks it is `IN_STOCK` at **this** location, matches the container type, and is not expired. One scan creates a `links` row for **every investigation in that group**.
4. A label prints with the investigation numbers, the patient's MRN, tests, and date. The collector (patient / nurse / porter, plus name) is recorded.

In practice this flow starts on the staff portal: the extension's side panel (section 17) shows the open investigation, finds the other tests that can share the bottle, and issues it, so nothing is retyped.

**Other references (ward, theatre, procedure, department).** The attendant picks the reference type and number (admission, visit, procedure, surgery) or a department for general use, then scans each unit or enters a quantity for bulk items.

**Where each kind of issue is allowed (by the location's `service_role`).** Since 2026-11-23 **every location may issue against any reference**, including a bench section and the blood bank (they already issue per patient from the bench, so the earlier "department only" rule, corrections C2, was removed). The check still exists: `DEPARTMENT_ONLY_ROLES` in `lib/issue-location.ts` is now empty, and listing a service role there brings the restriction back everywhere at once (`issueUnit` and `issueQuantity` via `assertReferenceAllowedAtLocation`, the Issue page's "Issued for" choices, and the extension's `departmentOnly` flag from `/api/ext/me`). The service role still controls which item types a location may be sent (the dispatch rule).

**Issue for a test (standard consumption).** A third way to issue on the Issue page, for the bulk items a test uses at a bench. The person picks a test and the number of tests run; the screen pre-fills the test's `test_standard_items` (quantity per test x number) and they can change a quantity, remove a line or add another bulk item, then enter the department. `issueForTest` then draws each line from the batches held at the working location, earliest expiry first, skipping expired batches and locking each batch in a fixed order; if any line cannot be filled from stock, nothing is issued. It writes one `ISSUED` event and one link per batch drawn (reference type `DEPARTMENT`, the test code on the link, no collector, no patient). The event payload carries `consumption: { testCode, tests, edited }`, where `edited` is true when the confirmed lines differ from the standard (compared on the server). Serialized items are refused: a bottle or tube is scanned and issued on its own. The standard lists are the lab's to define and are flagged unconfirmed on the Test catalog until they tick them; the flag blocks nothing. No report reads `edited` yet.

**Payment policy (`issue_policies`).** The EMR owns payment. Through the extension (section 17) the tracker receives the payment status from the portal's own API response and treats it as the EMR's answer; it never stores it on the investigation record. A policy rule only decides whether a bottle may go out:
- `MUST_BE_PAID` blocks the issue while the investigation shows as unpaid, and records `payment_check = UNVERIFIED` when payment can't be read. It is meant for outpatient and walk-in investigations.
- `CHARGE_TO_ADMISSION` never blocks: inpatient tests and consumables are added to the admission's bills.
- `NONE` applies no check, and new links are recorded `NOT_REQUIRED`.

**Current setting: every rule is `NONE`, so the tracker does not block issuing on payment** (migration `20261007001200_issue_policies_none.sql`). Whether the tracker should also stop bottles going out for unpaid investigations will be decided in a discussion with the CMD. If the answer is yes, an admin sets the outpatient and walk-in investigation rules to `MUST_BE_PAID` on the Issue policies screen; no code change is needed.

### 7.5 Return (point of distribution)
The attendant scans the unit and picks one of three outcomes:

| Outcome | Result | Notes |
|---|---|---|
| **Used** (sample inside) | `ISSUED → RETURNED` | Closes the loop for that investigation or reference |
| **Unused and intact** | `ISSUED → IN_STOCK` (same location) | `cleared_at` is set on its `links`; the earlier `ISSUED` and this `RETURNED_UNUSED` event stay in the ledger. If the location has `allow_unused_reuse` off, this outcome voids the unit with reason `UNUSED` instead |
| **Unusable** | `ISSUED → VOIDED` | Reason required (broken, contaminated, wrong tube, ...) |

For `QUANTITY` items the same three outcomes apply to a quantity: used (nothing to return), unused (`RETURNED_UNUSED` adds it back to the batch balance), or wasted (`WASTED` with a reason).

Anything still `ISSUED` past the threshold appears on the outstanding report.

### 7.6 Void
Used for units voided outside a return, for example expired or damaged stock found on the shelf, or a bottle whose investigation was cancelled. Scan the unit (or enter a quantity) and choose a reason; the state becomes `VOIDED` (or `WASTED` for quantities). Items that come back from a patient go through the return flow (7.5) instead.

### 7.7 Stock count (bulk items)
For `QUANTITY` items nobody scans every use, so accountability comes from regular counts compared with what the ledger expects (`/store/stock/counts`).

1. **Count blind.** The attendant sees every bulk batch the ledger says is on the shelf at the location, with no quantities, and enters what is physically there. A blank row means "not counted" and is left out; 0 means "none left".
2. **Submit.** The server reads the ledger balance for each counted batch and stores it as the expected figure. Only now are the expected figures and variances shown. Only batches already on the books at the location can be counted; extra stock with no batch still goes through stock-in.
3. **Review and post.** Each line with a variance needs a reason of the matching direction (short: used but not recorded, damaged or expired, lost or cannot be found, other; over: a receipt was counted short, returned or restocked and not recorded, other). "Other" also needs a note. Posting writes one `ADJUSTED` event per variance line and marks the count `POSTED`.
4. **If stock moved** while the count was open, posting refreshes the expected figures and writes nothing; the person reviews the new variances and posts again.
5. **Cancel.** An open count can be cancelled with no change to stock, and the attendant can count again.

A location's target and minimum per item are set on `/admin/par-levels` (one form per location). On the new-request page, **Suggest from target stock** pre-fills the request with `target - on hand - on the way` per item, never below zero. "On hand" is the ledger balance (the last posted count plus anything received since; bottles are counted from their units). "On the way" is submitted requests, approved quantities not yet dispatched, and dispatched quantities not yet received; drafts are ignored. This differs from the first spec ("target minus counted"), because it avoids asking again for stock that is already coming. Nothing is created until the person saves the request.

### 7.8 Lab conversion (concentrate into a working solution)
A lab sometimes turns stock it holds into a different item, for example concentrated formalin into the 10% solution. There are no recipes and no fixed ratio: the lab does the whole thing at the bench (`/lab/conversion`), and an admin sets nothing. Water and diluent are not tracked.

1. **Pick and type.** The scientist picks an item the lab has on the shelf (only items with unexpired stock at the working location are listed) and types how much to take, in whole units. They then pick or type what is being made and how much of it, with one editable unit label (default mL, display only) beside both amounts, and optionally an expiry date and a note. The screen asks the server what that would do and shows the expiry date and the label code before anything is saved; a shortage or a bad expiry is refused with a message as they type. The preview writes nothing, so it never adds an item.
2. **Take the input.** In one transaction the server takes the input off the shelf at the person's working location, the way Used for test does: earliest expiry first, expired batches skipped, a sealed pack opened when loose pieces are needed (an `OPENED` event), then one `CONVERTED_OUT` event per batch drawn. A 1 L bottle is one sealed pack of 1,000 pieces, so 200 mL leaves 800 loose.
3. **Make the output.** A typed name that matches an existing item (ignoring capitals) uses that item. A name that matches none adds a new plain item first, inside the same transaction (category `REAGENT`, pack size 1, in the unit typed, bench supply, code made from the name), and the action refreshes the cached item list (`updateTag(CATALOG_TAG)`). A new batch of the output item is created, its lot being the conversion code (`CNV…`), with one `CONVERTED_IN` event at the same location. It is stored as whole units (pack size 1), never as a sealed pack. Its expiry is the date the lab gave, which cannot be in the past or later than the earliest expiry of the batches it was made from; with no date it takes that earliest expiry.
4. **Link.** `conversions` and `conversion_lines` tie the output batch to the input batches, so a bottle of the working solution can be traced back to its concentrate. The batch `source` is `MANUAL`, the only value the enum allows.
5. **Nothing half done.** The expiry is worked out again on the server from the batches actually drawn; a shortage or a failure writes nothing, including any new item. The code the preview showed is sent back, so the label the scientist saw is the one recorded.
6. **Label.** Each conversion in the list has a **Print label** link: the output batch's own label (barcode: the batch code, so a scan finds the batch). Because the label is small, it shows the preparation date and the expiry in place of the quantity and lot.
7. **Void.** A conversion can be voided while nothing from its output has moved; new reversing events put the input back and take the output off. An item the conversion added stays on the item list with no stock.

The output can then be used through Used for test like any other mL item.

7. **Void.** A conversion made by mistake can be voided from its row on `/lab/conversion` (permission `void`, at the location where it was made, with a required free-text reason). It is allowed only while nothing from the output batch has moved: the batch's only event must be the `CONVERTED_IN` that made it. The server locks the conversion and then the output batch, checks that, and writes one reversing event per line in the same transaction: `CONVERTED_OUT_VOIDED` for each input batch (the input goes back on the shelf, as whole units or loose pieces exactly as it left) and `CONVERTED_IN_VOIDED` for the output (it comes off the shelf). Nothing is deleted or edited. A pack that was opened for the conversion stays open, its millilitres returning to the loose balance. `conversions` records `voided_at`, `voided_by` and `void_reason`, and each line records its `void_event_id`. A voided conversion stays in the list, greyed, with its reason, and its label link is hidden. On the reconciliation report, taken for and made by conversion are net of reversals, so a voided conversion reads as nothing.

## 8. Business rules (enforced in `domain/rules.ts`)

- A unit can only be dispatched from the location where it currently is, and only from `IN_STOCK`.
- A unit can only be received on the transfer it was dispatched on.
- A unit can only be issued at the location it was received into.
- Container type must match the test's requirement; mismatches are blocked (supervisor override is logged).
- Expired stock cannot be dispatched or issued.
- Issue follows `issue_policies`: `MUST_BE_PAID` blocks issuing while the EMR-reported payment is unpaid (and records `UNVERIFIED` when payment can't be read), `CHARGE_TO_ADMISSION` allows issuing to inpatients without prepayment, `NONE` applies no check and records `NOT_REQUIRED`. Payment is whatever the EMR's own response says; the tracker does not judge it. Currently every rule is `NONE` (see 7.4).
- One serialized unit may be linked to several investigations of the **same patient**; linking one unit to different patients is blocked.
- Terminal states (`RETURNED`, `VOIDED`, `WRITTEN_OFF`) cannot transition further.
- A unit returned unused goes back to `IN_STOCK` only at the location it was issued from, and only if that location allows reuse; its links are cleared, but the earlier events are never altered.
- Every state change writes exactly one event, in the same DB transaction.
- Supervisor overrides require a reason and are flagged in reports.

## 9. Reference integration (investigations and more)

Formats confirmed from the staff portal: investigation numbers are `IXS` plus a sequence (e.g. `IXS181`), one per test; MRNs are `UATH/PT/` plus digits.

```ts
type ReferenceType =
  'INVESTIGATION' | 'ADMISSION' | 'VISIT' | 'PROCEDURE' | 'SURGERY' | 'DEPARTMENT';

interface ReferenceProvider {
  lookup(type: ReferenceType, ref: string): Promise<{
    exists: boolean | 'unknown';
    patientHospitalNo?: string;
    patientType?: 'OUTPATIENT' | 'INPATIENT' | 'WALK_IN';
    paymentStatus?: 'PAID' | 'UNPAID' | 'CHARGED_TO_ADMISSION' | 'unknown';
    destination?: string;           // e.g. Main Lab, FAST TRACK
    items?: { code: string; name: string; requiredContainer?: string }[];
  }>;
  listPendingForPatient(mrn: string): Promise<ReferenceSummary[]>; // powers the MRN-first issue screen
}
```

| Provider | Stage | Behaviour |
|---|---|---|
| `manual` | Now | Validates format only (`lib/reference-formats.ts`); returns `unknown` for existence and payment |
| `csv` | Reads `investigation_imports` | Checks against `investigation_imports`, which the extension now fills from the portal (an upload is only for a one-off backfill); powers the orphan-issue report and the MRN-first issue screen |
| `extension` | Live | The Chrome extension (section 17) reads the portal's own investigation responses and records them; `reference_source = extension` |
| `emr` | Later | Real lookup against the EMR; `reference_source` becomes `emr` |

Also check whether the EMR's printed request slip carries a barcode or QR. If it does, issuing becomes two scans (bottle, slip) with no typing, which removes most typo risk before any integration exists.

## 10. Offline and sync

- Each scan creates an event with a client-generated UUID and is stored in IndexedDB immediately.
- `sync.ts` posts batches to `/api/events`; the server processes each event idempotently by `id`.
- The server re-validates every event against current state. Events that are no longer valid (e.g. a bottle was voided elsewhere meanwhile) are rejected and surfaced in a "needs attention" list instead of failing silently.
- `occurred_at` (device time) and `recorded_at` (server time) are both kept, so delayed syncs are visible in audits.

## 11. Labels and hardware

- **Bottle serial label:** Code 128 of the serial plus human-readable text; small enough for sample bottles.
- **Batch/box label (`QUANTITY` items):** Code 128 of the batch code, item name, lot, and expiry. For stock the lab made by a conversion, the details line gives the preparation date and the expiry instead of the quantity and lot (the 50 x 25 mm label has room for one short line).
- **Transfer slip:** `TRF-…` barcode, from/to locations, expected quantity, date, dispatching staff.
- **Issue label:** investigation numbers (all tests sharing the tube), patient MRN, tests, date.
- **Scanners:** any USB/Bluetooth HID scanner; `ScanInput` keeps focus and treats Enter as end-of-scan.
- **Printer:** Zebra-class label printer via ZPL; PDF output as a fallback for office printers.

## 12. Roles and permissions

| Role | Can |
|---|---|
| `STORE_KEEPER` | Stock in, create/dispatch transfers, view store reports |
| `DISTRIBUTOR` (lab attendant, ward store nurse, theatre store, and so on) | Receive, issue, return (used / unused / unusable), void at their own location |
| `SUPERVISOR` | Everything above plus resolve discrepancies, approve overrides, all reports |
| `AUDITOR` | Read-only access to all reports and bottle histories |
| `ADMIN` | Manage users, locations, item types, issue policies, test catalog, imports |

Two permissions were added with stock counts (chosen per role on Admin > Roles like the others): `count_stock` (count bulk items at the person's own location and post the variance; given to `STORE_KEEPER`, `DISTRIBUTOR`, `SUPERVISOR` and `ADMIN`) and `manage_par_levels` (set target and minimum stock per location; given to `SUPERVISOR` and `ADMIN`). Custom roles get neither until an admin ticks them.

Lab conversions use the permission `record_conversion` (do a conversion at the person's own working location; given to `DISTRIBUTOR`, `SUPERVISOR` and `ADMIN`, and enough to print the label for what was made). A second permission, `manage_conversions` (define the recipes), existed briefly and was removed with the recipes by `20261128000100_conversions_free_form.sql`, which also strips it from stored roles. Custom roles do not get `record_conversion` until an admin ticks it.

One permission was added with the registers: `view_registers` (open the Issue and Collection registers and export or print them; given to `SUPERVISOR` and `ADMIN` only, because the registers show patient names; `AUDITOR` and `DISTRIBUTOR` do not get it unless an admin ticks it on Admin > Roles). Custom roles do not get it until an admin ticks it.

Every event stores `user_id` (the EMR staff ID), so the reconciliation report can drill down to who handled what.

### Menu permissions and the Roles screen (2026-12)

The sidebar is set per role, in two layers, both on Admin > Roles:

- **Sections.** `section_store`, `section_outlet`, `section_lab`, `section_reports`, `section_admin` show or hide a whole sidebar section. Store and Outlet share the same pages: the Store tick applies when the person is working at a store, the Outlet tick when they are at an outlet. At an outlet, Usage and Registers move from Lab to Outlet (`menuSectionOf` in `server/auth/permissions.ts`).
- **Pages.** One `page_*` permission per sidebar entry (`page_dashboard`, `page_transfers`, `page_issue`, `page_users`, and so on). `PAGE_PERMISSION` maps each link to its tick.

An entry shows, and its page opens, only when its section tick, its page tick and the permission for what the page does are all held (`canSeeMenu`, `navFor`, `canOpenPath`). The menu ticks only ever hide things; they never grant an action. A typed address for a page that is switched off is refused by `SessionGate` in `app/(app)/layout.tsx`, using the page address `proxy.ts` passes on. Server actions are still guarded only by the action permissions (`dispatch`, `issue`, ...). Pages that are not in the sidebar (Hand-offs, Profile) keep their own checks.

**Layout of the Roles screen.** `PERMISSION_MODULES` (in `permissions.ts`) is the single list the screen draws and the Profile page reads (as `PERMISSION_GROUPS`): a module per section (General, Store, Outlet, Lab, Reports, Admin), a card per page, and in each card "Open the ... subsection" first, then what the page lets a person see and do. Each card has a select-all tick. An item's `also` list is a convenience of the screen only (`app/(app)/admin/roles/PermissionPicker.tsx`): ticking it ticks the others (shown as "Also selects ..."), and unticking one of those unticks it. `can()` never implies anything. A unit test checks that every permission appears exactly once.

**See and do are separate where the pages allow it.** Permissions added with the menu work, each given by migration to every role that held what it was split from, so nobody lost access:

| Permission | Meaning | Split from | Migration |
|---|---|---|---|
| `view_stock_in` | See deliveries, cartons, packs and batches (read-only); `stock_in` records them | `stock_in` | `20261206000200` |
| `view_requests` | See stock requests (read-only); `create_request` and `review_requests` act on them | `create_request`, `review_requests`, `view_reports` | `20261206000200` |
| `view_lab_dashboard` | Open Lab > Lab dashboard | `record_results` | `20261206000300` |
| `cancel_transfer` | Cancel a draft transfer | `dispatch` | `20261206000400` |
| `manage_handoffs` | Send bottles on, confirm receipt, answer return requests | `return` | `20261206000400` |

`view_reports` no longer opens the request pages by itself; the built-in Auditor holds `view_requests` explicitly. The built-in roles hold every `section_*` and `page_*` tick, so what they see is still set by what they may do; roles created from now on start with no menu ticks. Migration `20261206000100_menu_permissions.sql` gave every existing role all of them.

Still one permission for seeing and doing (candidates for later splits): Transfers (outgoing list and detail need `dispatch`), Return, Worksheets, Item types, Test catalog, every Admin page (`manage_*`), and the report pages (all share `view_reports`, so only their page tick separates them).

## 13. Reports

1. **Reconciliation:** dispatched, received, issued, returned (used), restocked (returned unused), voided or wasted, packs opened, taken for and made by a lab conversion, missing, on hand, **unaccounted**, per location and period, for serial and quantity items.
2. **Open discrepancies:** transfers with unscanned units or quantity shortfalls, with exact serials.
3. **Outstanding:** issued but not returned (used, unused or voided) past the threshold.
4. **Orphan issues:** links whose reference isn't in the EMR export.
5. **Unverified issues:** links recorded with `payment_check = UNVERIFIED`, for review until payment lookup is live.
6. **Bottle history:** the full event trail for one serial.
7. **Usage by reference:** which items and quantities were used per investigation, admission, procedure or department.
8. **Stock and reorder:** on hand per location against `reorder_level`.
9. **Expiring stock** (`/reports/expiring`): shelf stock per location and batch, soonest expiry first, over 30, 60 or 90 days. It also lists stock already expired but still on the shelf so it can be removed. Bottles already issued to a patient are left out.
10. **Count variances** (`/reports/stock-counts`): posted counts in a period (default the last 90 days), filtered by location. The table lists the lines that differed, with counted, expected, difference, reason and who counted; the totals above it cover all counted lines (lines counted, lines that differed, units short, units over). Needs `view_reports`.

## 14. Build order

| Milestone | Scope | Demo value |
|---|---|---|
| M1 | Auth, locations, item types (with tracking mode), manual batches, stock-in, serial labels | Labels print and scan |
| M2 | Dispatch and receive: per-unit for `SERIAL`, counted for `QUANTITY`, with discrepancy flagging | Shows the "which bottles are missing" answer |
| M3 | Issue against references with issue policies and many-to-many links; return (used / unused / unusable); void | Full store → patient trail |
| M4 | Reconciliation, outstanding, bottle-history reports | What the CMD actually wants to see |
| M5 | Offline queue and sync | Reliable in poor connectivity |
| M6 | CSV cross-checks: investigations (orphans, MRN-first issue screen) | Catches typos and phantom investigations |
| M7 | Removed (2026-10-21): the Pharmacy layering was dropped | |
| M8 | EMR reference provider: live investigation, admission and payment lookup | Native lookup, verified payment checks, optional charge write-back |

Pilot with sample bottles (`SERIAL`) at one side lab (EPU) after M4, then extend to other consumables.

**Change to M6 (2026-10-07):** investigations reach the tracker through the Chrome extension (section 17) instead of CSV uploads, so the investigation upload was removed.

## 15. Open questions

- Does the EMR's request slip already carry a barcode or QR?
- How are inpatient consumables billed today (Charges tab, Default Lab Consumables)? The tracker must not double-bill, and its usage links could later feed those charges.
- Formats of admission, visit, procedure and surgery numbers (for `reference-formats.ts`).
- Which item types are `SERIAL` and which are `QUANTITY` on day one? Proposed: sample bottles and specimen containers `SERIAL`, everything else `QUANTITY`.
- Which of the EMR's Lab Destinations map to the tracker's locations (including the EPU side lab)?
- Hospital policy on reusing bottles that left the lab unused: if not allowed, set `allow_unused_reuse` to false for those locations.
- Overdue threshold for outstanding bottles (default 24 h).
- Which label printer and scanner models will actually be used?
- **Should the tracker also prevent issuing bottles for unpaid investigations, or leave payment entirely to the EMR?** Pending a discussion with the CMD. Every issue policy is currently `NONE` (nothing blocked); the outpatient and walk-in rules can be set to `MUST_BE_PAID` without code changes.
- Production and staging portal hosts, and the LAN addresses and tracker certificate once the system moves to the hospital LAN (extension host matches, section 17.6).
- Should the extension sync only the open investigation and those with active bottle links, instead of every investigation the portal has loaded (section 17.5)?
- **From the hospital's consumables list (2026-10-11), none of these block building:**
  - What are the real pack sizes for each "Pack" item? (Placeholders are flagged unconfirmed until corrected.)
  - Which tests use plain tubes, which use gel, and which accept either (`alternate_container_types`)? (Serum tests that name a plain tube are seeded as also accepting GEL, as a best guess; every test is flagged unconfirmed on the Test catalog screen until the lab says so.)
  - Is "Main lab reception" a sub-store that holds stock, or only a reception desk? (Seeded as a `STORE`; if not, relax the sender rule to "holds stock".)
  - What are the target stock levels per service point? (Enter them on `/admin/par-levels`; until then "Suggest from target stock" has nothing to suggest.)
  - What does "LNG" stand for, and is "Pasture pipettes" a typo for "Pasteur"?
  - Parked: should the tracker accept the manufacturer's barcode on blood bags; should it do more than the display-only "Keep cold" tag it now shows for anti-sera and AHG (temperatures, alerts), and which kits and strips need it; and are formalin or histology containers, blood culture bottles and culture media supplied separately and to be tracked? Expected consumption per test is no longer parked: the lab defines a standard list per test (section 7.4, "Issue for a test") and confirms the quantities; whether the EMR's Default Lab Consumables setting should also be compared is still open.


## 16. EMR integration: layering on the Lab

### 16.1 Who owns what

| System | Owns |
|---|---|
| **Lab Tests / Inpatient / Outpatient** | Investigations (one per test), payment status, specimens, admissions, charges and invoices |
| **Tracker** | Item identity (serials), custody trail (who handled what, where, when), links from items to references, discrepancy detection |

The tracker answers "which one, who had it, and what was it used for".

### 16.2 How the layers connect
1. **Usage → references.** Links point at the EMR's investigation, admission, or procedure; later they can feed the existing charge and consumable-billing mechanisms.

### 16.3 What the EMR needs to expose
1. **Lab:** investigations by MRN and by number, with status, payment status, patient type, tests, destination, and cancellations.
2. **Inpatient and Outpatient:** admission and visit lookup by number or MRN, so non-lab issues can be linked.
3. **Departments and Destinations:** wards and lab destinations, for mapping `locations.external_id`.
4. **Staff identity:** SSO or shared staff IDs.
5. **Optional write-back:** show on the investigation which bottle was used, and push consumable charges to an admission.

### 16.4 Rollout
1. **Prepare mappings:** locations to Lab Destinations, staff IDs.
2. **Shadow mode:** run the Reference provider alongside manual or CSV data and log mismatches without blocking anyone.
3. **Turn on payment and reference lookup.**
4. **Add SSO and sync** of locations and the test catalog.
5. **Link the UIs:** an "Issue bottle" action on the investigation page that opens the tracker already on that patient.
6. **Backfill:** a one-time check of historical links against the EMR, then retire the CSV imports.

### 16.5 When the two systems disagree
- For *which* units exist and where they are, the tracker's scans win.
- Any difference is flagged and resolved by a supervisor with a reason; neither system is silently corrected to match the other.

Two things to do now to keep this easy: put the tracker's tables in their own Postgres schema (e.g. `consumables`) so they can move into the EMR's database later, and store only the reference and the patient's MRN, fetching anything else live so patient data stays in the EMR.

## 17. Staff portal extension (Chrome side panel)

### 17.1 Purpose
Attendants already work in the staff portal. The extension adds a side panel beside it so they can issue and return bottles for the investigation that is open, without switching tabs and without typing an investigation number. It also gives the tracker its investigation data without exports or EMR API access, which replaces the investigation CSV upload planned for M6.

### 17.2 How it works
The portal is a Flutter web app that paints onto a canvas, so there is no page text to read. The extension listens to the portal's own data instead.

| File | Role |
|---|---|
| `manifest.json` | Manifest V3; side panel; permissions `sidePanel` and `storage`; runs on the portal hosts |
| `page-hook.js` | Runs in the portal page before its own code. Reads a copy of the investigation, lab-test and single-patient API responses and keeps only a whitelist of fields. Never alters what the portal sends or receives |
| `content.js` | Receives the kept fields from the page, relays them to the panel, forwards scanner input, and navigates the portal to an investigation |
| `sidepanel.html/.css/.js` | The panel: sign-in to the tracker, sync, Issue, Return and Look up |
| `background.js` | Opens the panel from the toolbar icon; holds no state and no tokens |

**Fields kept in the page:** investigation id and number, MRN, test name, payment status, status, destination, invoice number, admission id (used only to find other tests of the same admission that can share a bottle), whether an outpatient id is present, the patient's id (`patient_user_id`, the join key) and the progress timestamps and names of the staff who started, prepared and verified. From the single-patient response (`/api/v1/staff/patients/<id>`, not the search list) it also keeps the patient's full name, sex, phone, and ward and bed while admitted, and computes the age there ("12 days", "8 months", "10 years") so the date of birth is dropped in the page and never leaves it. Wallet and account balances, virtual account, next of kin, clinical summary, diagnosis, specimen and anything that looks like a result are dropped inside the page and never leave it. The patient is held in memory only: the panel does not write the name to browser storage.

### 17.3 The panel
- **Issue:** shows the open investigation; the attendant scans a bottle. Tests of the same patient that can share it (same container type, and same invoice for outpatients and walk-ins or same admission for inpatients) are offered with it, so one scan links them all. A supervisor can override a container mismatch (or an unpaid investigation, where a policy blocks it) with a reason. The issue label can be printed (see "Issue from stock" and "Printing" below).
- **Issue from stock and open label:** a second way to issue, for when the attendant has no bottle in hand to scan. The panel sends the request with no serial and `fromStock: true`. The server picks a bottle from stock at the user's working location: only `IN_STOCK` bottles whose container type every test in the group accepts, expired batches skipped, earliest expiry first (no expiry last), at most five candidates looked up. `issueUnit` then runs all the usual checks (container, payment policy, patient, location, expiry) on the first candidate. If someone else issued that bottle between the lookup and the issue, the next candidate is tried; if all are gone the user is asked to try again. If nothing suitable is in stock, or the tests in one group need different containers, the request is refused with a plain message and nothing is issued. The scan path is unchanged and is the fallback when stock is empty.
- **Several bottles for one patient:** when the same patient has other pending tests that need a different container, the panel lists them under "These need a different bottle". The ticked tests are split into a plan of groups: tests that can share a bottle (same container, same invoice or admission) form one group and get one bottle, and each other group gets its own. Scanning issues the next bottle in the plan, one scan at a time. **Issue from stock** issues every bottle in the plan in one go (one `/api/ext/issue` call per group, in order). If a later group fails (for example nothing in stock), the bottles already issued stay issued, the error is shown with a button to print their labels, and the remaining groups can still be scanned.
- **Items used with the bottle:** the bulk items for the open test (swabs and so on, pre-filled from the test's standard items and editable in the panel) are sent with the open investigation's bottle only, and are issued in the same database transaction as that bottle, so a shortage of swabs leaves no bottle issued. They are never repeated for the other bottles of the plan.
- **Printing:** the extension prints nothing itself. Each issued bottle's label PDF is fetched from the tracker (`/api/issues/[serial]/label`) with the panel's own sign-in and opened in a new Chrome tab. Staff check it and print with the system print window (⌥⌘P on Mac, Ctrl+Shift+P on Windows), as in `docs/label-printing-setup.md`. Nothing is installed on the PC besides the printer's driver. After an issue from stock the label tab opens straight away; after a scanned issue the attendant presses Open label. With several bottles each label opens in its own tab, and reopening opens them all again.
- **Return:** the same three outcomes as 7.5 (used, unused and intact, unusable). For a used bottle the panel shows the patient (name, sex, age) copied from the bottle's issue row, with editable Location, Phone and Specimen boxes, and shows the day code after the return (section 18).
- **Look up:** scan any bottle to see what it was issued for, or see which bottles an investigation has.
- **Sync:** every investigation the portal loads is recorded in `investigation_imports` the first time it is seen (`raw.source = portal`, queue `LAB`), and its status, invoice and progress are kept current. A sync failure never blocks issuing or returning.

### 17.4 Server endpoints (`/api/ext/*`)
Bearer-token authenticated and permission-checked like the web app; `/api/ext/issue` runs the same `issueUnit` rules as the Issue page (container, payment policy, patient, location, expiry). Logic lives in `extension.service.ts`.

| Endpoint | Purpose |
|---|---|
| `login`, `refresh`, `me` | Sign in with staff ID and password; refresh the token; who am I |
| `sync` | Record or update investigations read from the portal (batches of up to 50) |
| `test-match` | Which item types fit a test (container match) |
| `investigation-bottles` | Bottles already linked to an investigation |
| `issue`, `return` | Issue a bottle to the open investigation (and sharing tests); return it. `issue` takes either a `serial` (scanned) or `fromStock: true` (the server chooses the bottle); it is refused with "Scan the bottle" when neither is given |
| `active-refs` | Investigation numbers that have a bottle linked right now |
| `bulk-items` | Bulk items that can be added to the "items used" list in the panel |
| `unit/[serial]`, `bottle/[serial]` | Bottle state for the Issue/Return and Look up tabs |
| `void-reasons` | Reason list for unusable returns |

### 17.5 Security and privacy
- Tokens are kept in `chrome.storage.session`, which is cleared when the browser closes, so a shared lab PC does not keep a sign-in.
- The tracker address must be `https`; the panel refuses plain `http`.
- The page hook is read-only, and each step is wrapped so a failure cannot break the portal.
- What leaves the browser is the whitelisted fields above, sent to the tracker. The queue sync sends every investigation the portal has loaded, but never the patient's name, sex, age or phone: those travel only with an issue, for the investigation that is open, and are written to the Issue register. This is health data: it needs the hospital's sign-off and a data-protection review, and narrowing the sync is an open item (section 15).
- The tracker never stores payment on the investigation record. Payment is read at issue time and used only as input to the issue policy (7.4); the check result is stored on the link. With every policy currently `NONE`, issuing is not blocked on payment.

### 17.6 Deployment
- Needs a Chrome version with side panel support.
- Install through a managed Chrome policy, not as an unpacked extension.
- Until a managed install exists, each lab PC loads the `extension` folder unpacked, from one fixed folder that is a git clone (a sparse checkout of `extension/` is enough). Updating is a pull, then the refresh icon on the extension's card in `chrome://extensions`. An unpacked extension's ID comes from its folder path, so keep loading it from the same folder.
- **Printing:** no print helper or QZ Tray. Each PC needs only the label printer's driver, the 50x22 paper size and the `Consumable` preset (`docs/label-printing-setup.md`).
- **Server and extension are deployed separately.** A change to the app (for example the `fromStock` field on `/api/ext/issue`) reaches the lab only when the app is redeployed. An old server answers a newer extension with validation errors such as "expected string, received undefined"; the cure is to redeploy the server, not to reload the extension.
- The scripts currently run on `https://*.betacare.com.ng/*` (staging and production). Narrow this to the real hosts. When the system moves to the hospital LAN, update the host matches, make the tracker's certificate trusted on every lab PC, and pre-grant the tracker host permission by policy so attendants see no prompts.

### 17.7 Known limits
- It depends on the portal's undocumented API field names, so a portal update can break the reader. A diagnostic view shows the shapes of calls seen, without values. Ask Beta Care for a stable read endpoint or advance notice of changes.
- It only sees investigations the browser has loaded.
- Scanner input is recognised by its serial shape outside text fields; if the serial format changes, the recogniser must change with it.
- Issue from stock chooses by expiry only; it does not know which bottle is physically at the top of the shelf, so the label printed is the one for the bottle the server chose. If the attendant takes a different bottle, they should scan it instead.
- Printing needs the helper running on the same PC. If the helper is stopped, the issue still succeeds and the labels can be printed again later from the panel once the helper is running.

## 18. Registers (the Issue book and the Collection book)

The lab keeps two paper books. The tracker replaces them with two registers, one page with two tabs. The full design, the decisions behind it and the build log are in `docs/registers.md`; this section is the summary.

### 18.1 What they hold
- **Issue register:** one row per bottle issued: invoice number(s), name, sex, age, test(s), and the system columns (time, issued by, bottle serial, location).
- **Collection register:** one row per collected bottle, with its **day code**: invoice number(s), name, age, sex, location, phone, specimen, test(s), time, collected by, bottle serial. A collected bottle is the Return "used" outcome. One bottle can serve several investigations, so the code belongs to the bottle, not to each investigation. A re-collection after "Sample not adequate" is a new collection with a new code.
- No amount, receipt number or NHIS columns: payment stays with the EMR. No shifts: a day runs 12:00 am to 11:59 pm Africa/Lagos time.

### 18.2 How rows are written
- **Snapshots, not joins.** A row is copied when the bottle is issued or collected. The portal sync keeps only open investigations, so a join would lose the patient once the investigation closes.
- **Issue:** `issueUnit` calls `recordIssue` (`server/services/register.service.ts`) inside the same transaction as the `ISSUED` event, so both issue paths (the web Issue form and the extension) are covered by one call. Without name, sex and age no row is written and the bottle is still issued; anything partly filled in is refused. Invoice numbers come from the synced investigations; test names come from the catalog, falling back to the name the portal sent.
- **Collection:** `returnUnit` calls `takeDayCode` and `recordCollection` inside the return transaction, for the "used" outcome only. Name, sex, age and phone are copied from the bottle's latest issue row; the collector can edit Location, Phone and Specimen. A bottle issued before go-live has no issue row: it still gets a code and a row, without patient details, and the return does not fail.
- **The row is never the ledger.** `events` never receives a name, phone, sex or age. It is append-only, so anything written there could never be removed or encrypted afterwards.

### 18.3 Day codes
Monday `M`, Tuesday `T`, Wednesday `W`, Thursday `TH`, Friday `F`, Saturday `S`, Sunday `SU`, then a running number for that day: `M1`, `M2`, `TH14`. `lib/day-code.ts` works out the letter and the Lagos date with `Intl` and the `Africa/Lagos` zone, so the server's own timezone never matters. The next number is taken with an atomic upsert on `collection_day_counters` (`insert ... on conflict (day) do update set last_no = last_no + 1 returning last_no`) in the same transaction as the return, so two people collecting at once never share a number and a failed return releases its number. A unique constraint on (`day`, `day_no`) is the safety net. **The server assigns the code, never the device.**

### 18.4 Reading the registers
- `/reports/registers`: two tabs (Collection first), a date range (default today, Lagos), search by name, invoice number, day code, test, bottle, location, phone, specimen or staff name, 50 rows a page. The search runs in memory on the decrypted rows of the range: there is no blind index for names, on purpose. A range is read up to 5,000 rows, and the page says when it was cut short.
- `/api/registers/export` (Excel or CSV) and `/print/registers` (landscape A4, opens the print window; "Save as PDF" there gives a PDF) return every matching row, not one page. `lib/register-format.ts` defines the columns once for the page, print and export. CSV cells are guarded against formula injection.
- All three need `view_registers` (Supervisor and Admin by default, set per role on Admin > Roles).

### 18.5 Privacy
- Names are kept **permanently**, like the paper book. There is no purge.
- **Name and phone are encrypted** with `server/security/field-crypto.ts`, using four contexts in `ENC_CONTEXT` (`issueRegisterName`, `issueRegisterPhone`, `collectionRegisterName`, `collectionRegisterPhone`). Copying a value from the issue row to the collection row decrypts with one context and encrypts with the other; the Drizzle column type does this, so the raw stored text must never be copied.
- Sex is stored plainly. Age is stored as text computed when the row is written; **the date of birth is never stored**, and the extension computes the age in the portal page and drops the date of birth there.
- The extension holds the patient in memory only (17.2). The registers need their own permission because names are on screen.

### 18.6 The encryption key: backup and versioning
This is the one risk that cannot be fixed after the fact, so it is written down here.

**What the code does today** (`server/security/field-crypto.ts`):
- There is **one** data key, `FIELD_ENCRYPTION_KEY` (32 random bytes, base64), held in the app's environment (Dokploy, marked secret) and never in the database. It is the same key that protects the stored MRNs, and now also every register name and phone.
- **There is no key versioning.** The `enc:v1:` prefix on a stored value names the *format*, not the key. A stored value does not say which key encrypted it, and the code can hold only one key at a time. There is no key rotation and no script to re-encrypt with a new key.
- A wrong or changed key does not give blank names: decryption throws "could not be decrypted. Check FIELD_ENCRYPTION_KEY." Because the register pages, export and print decrypt every row in the range, they would fail outright, not show a partial list.
- The column's context string is bound into every value (authenticated data). **Renaming an `ENC_CONTEXT` entry makes every existing value in that column unreadable**, the same as losing the key. Never rename one.
- Outside production a fixed development key is used and a warning is printed. **Never use it with real patient data.** In production a missing key throws.

**What follows:**
- If `FIELD_ENCRYPTION_KEY` is lost or changed, every name and phone in both registers is gone for good. Unlike an MRN, a register name cannot be fetched again: the portal sync keeps only open investigations, and the register replaces the paper book. **A database backup alone does not protect the registers**, because the key is not in it.
- Treat the key as permanent. Do not "rotate" it by editing the environment variable.

**Before go-live (a checklist for the hospital, not for the code):**
1. Store a copy of `FIELD_ENCRYPTION_KEY` in at least two places that are separate from the database and from the host (for example the hospital IT team's password vault, and a sealed copy held by a named senior person). Do the same for `FIELD_INDEX_KEY`.
2. Write down who holds each copy and who may use it.
3. Prove the backup: decrypt one real register row with the copy of the key (a local run with the key in `.env.local` is enough) and check the name reads correctly. A backup that has never been tested is not a backup.
4. Keep the key with each database backup's restore instructions, so a restore into a new project can be read.

**Decision to make before any rotation is needed:** the cheap time to add key versioning is now, while the register is small. The design would be a key id in the stored value (for example `enc:v2:<keyid>:...`), the environment holding a small set of keys with one marked current, decryption choosing the key by the id in the value, encryption always using the current key, and a script that re-encrypts rows with the current key (the same shape as `scripts/encrypt-existing-patient-fields.ts`). Old `enc:v1:` values would keep decrypting with the original key. This is **not built**. Until it is, rotation is not possible.

### 18.7 Known limits
- Return is online-only, on the web and in the extension, so the server always answers with the code at once. There is no offline "code pending" state, because the offline outbox only queues dispatch and receive scans. Building an offline return path would be separate work.
- `patient` is optional on `POST /api/ext/issue`, so a lab PC with an old extension still issues but writes no register row. Make it required once every PC has the new extension.
- Registers are not editable after the fact, apart from Location, Phone and Specimen at collection. Whether and by whom they may be corrected later is still an open item (`docs/registers.md`, section 9).
- The extension depends on the portal's undocumented patient response (`/api/v1/staff/patients/<id>`: `full_name`, `sex`, `date_of_birth`, `phone`, `active_admission.ward_name` and `bed_name`). If the portal changes those names, the patient will not load and the panel will not issue.
- Ward and bed are taken from `active_admission`, present only while the patient is admitted; otherwise the location is the context ("Inpatient", "Outpatient", "Walk-in"). No clinic name is available for outpatients.

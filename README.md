# Consumables Barcode Tracker

A hospital system that tracks **every consumable**, from sample bottles to gloves and reagents, from the main store to the point of use, and on to the investigation, admission or procedure it was used for. Nothing disappears silently: every unit or quantity is dispatched, received, issued, returned, voided or flagged missing, and every step is written to an append-only ledger.

It layers on top of the hospital's EMR (the UATH staff portal) instead of replacing it. The EMR owns investigations, patients and payment; the tracker owns item identity, custody and usage.

## What it does

- **Two-step traceability.** At the store, stock is bound to its destination (dispatch and receive). At the point of use, it is bound to a reference when handed out (issue).
- **Two tracking modes, chosen per item type.**
  - `SERIAL`: every bottle or tube has its own barcode and is scanned at every step, so the system can say exactly *which* one is missing.
  - `QUANTITY`: bulk items (gloves, syringes, reagents) are tracked by batch and counted quantity, so the system can say exactly *how many*.
- **Append-only event ledger.** Every state change writes exactly one immutable event in the same transaction. Corrections are new events, never edits. A database trigger rejects `UPDATE`, `DELETE` and `TRUNCATE` on the ledger.
- **State machine enforced on the server.** Clients propose scans; only the server decides whether a transition is legal.
- **Offline tolerant.** Scans carry a client-generated UUID, queue in IndexedDB and sync idempotently when the connection returns.
- **Reconciliation.** For any location and period the reports answer "where did the others go?": dispatched, received, issued, returned, restocked, voided, missing, on hand and unaccounted.

### Main features

| Area | What is in it |
|---|---|
| **Store** | Stock in (batches, cartons, packs, serial minting, label printing), stock requests, transfers with a printed slip, receive by per-bottle scan or by pack/carton scan, stock counts, label check |
| **Lab / outlet** | Issue (by investigation, admission, visit, procedure, surgery or department), issue for a test (standard consumption), return (used / unused / unusable), void, hand-offs between staff, lab conversions (concentrate to working solution), worksheets, test catalog, item types |
| **Registers** | The paper Issue book and Collection book, replaced by two registers with per-day codes (`M1`, `TH14`, ...). Patient names and phones are encrypted at rest |
| **Reports** | Reconciliation, open discrepancies, outstanding bottles, orphan issues, exceptions, expiring stock, count variances, bottle history, batch and location reports, Excel/CSV/PDF export |
| **Admin** | Users, roles and menu permissions, locations, par levels, issue policies, void reasons, login pictures, imports |
| **Staff portal extension** | A Chrome side panel beside the EMR staff portal: issue, return and look up bottles for the investigation that is open, with no retyping (see `extension/`) |

## Tech stack

- **App:** Next.js (App Router) + TypeScript, React, Tailwind CSS. Installable as a PWA (service worker and offline queue).
- **Database:** Supabase Postgres. Tables live in their own `consumables` schema, which is not exposed through the Supabase API.
- **Data access:** Drizzle ORM over `postgres.js`, connected straight to Postgres.
- **Auth:** Supabase Auth. Staff sign in with their staff ID, which is mapped to a synthetic email.
- **Validation:** Zod, shared between client and server.
- **Barcodes and labels:** `bwip-js` (Code 128), `pdf-lib` for label and slip PDFs, ZPL for Zebra-class printers, `barcode-detector` with a ZXing WASM build for camera scanning.
- **Export:** `exceljs` for spreadsheets.
- **Tests:** Vitest (unit and integration), Playwright (e2e).

**Why Drizzle and not the Supabase REST API?** The ledger needs real multi-statement transactions ("every state change writes exactly one event in the same transaction"), which the REST API cannot do. The Supabase CLI owns the migrations (`supabase/migrations/*.sql`); `server/db/schema.ts` mirrors the tables for typed queries and must be kept in sync with them.

## Getting started

Prerequisites: Node 22+ and Docker (for the local Supabase stack).

```bash
npm install                  # also copies the ZXing WASM file into public/vendor

npm run db:start             # start local Postgres, Auth and Studio in Docker
npm run db:reset             # apply all migrations

cp .env.example .env.local   # then fill in the values (see below)
npm run bootstrap-admin      # create the first ADMIN account (interactive)
npm run dev
```

Check it works: `http://localhost:3000/api/health` should report the database as reachable. Opening `/` redirects to `/dashboard`, and signed-out visitors are sent to `/login`.

`bootstrap-admin` is the only seeded record. It refuses to run if an admin already exists. Everything else (locations, item types, staff, roles) is entered through the admin screens once that admin can sign in.

### Hosted Supabase (dev project)

```bash
npx supabase login
npx supabase link --project-ref <your-project-ref>
npm run db:push
```

Put the project's connection string in `DATABASE_URL`. Use the pooled (transaction) string on port 6543 for a deployed app; the code sets `prepare: false`. Use separate Supabase projects for development and production.

### Seed and test data

`scripts/` holds SQL for the item catalog and the lab test catalog (`seed-consumables.sql`, `seed-lab-items.sql`, `seed-lab-tests.sql`, `test-catalog.sql`) and `reset-test-data.sql` for clearing test data. Read a script before running it against any database that holds real data.

## Environment variables

See `.env.example` for the full, commented list. All are server-only; none may be prefixed `NEXT_PUBLIC_`.

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Postgres connection string (required) |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | Supabase API and auth |
| `SUPABASE_JWT_SECRET` | Optional. Lets the server verify login tokens itself on projects still using the legacy JWT secret |
| `SESSION_SECRET` | Session and cookie signing |
| `FIELD_ENCRYPTION_KEY`, `FIELD_INDEX_KEY` | Encryption of MRNs and of register names and phone numbers. Two different keys, each the base64 of 32 random bytes. **Required in production** |
| `PRINTER_HOST` | ZPL label printer. Empty means the PDF fallback |
| `PORTAL_BASE_URL` | The staff portal's address, for "View result" links |
| `OUTSTANDING_HOURS` | Hours before an issued bottle counts as outstanding (default 24) |
| `REFERENCE_PROVIDER` | `csv` (default) or `manual`: where investigation lookups come from |

> **Treat the two field-encryption keys as permanent.** There is no key versioning or rotation. Losing or changing `FIELD_ENCRYPTION_KEY` makes every stored MRN and every register name and phone unreadable for good, and a database backup alone does not protect them because the key is not in it. Back both keys up somewhere separate from the database and the host, and never "rotate" them by editing the variable. Details in `architecture.md`, section 18.6.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` / `build` / `start` | Next.js |
| `npm run lint` | ESLint |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Vitest, unit and integration (integration tests use the database in `.env.local`) |
| `npm run test:watch` | Vitest in watch mode |
| `npm run test:e2e` | Playwright (needs a running database) |
| `npm run format` / `format:check` | Prettier |
| `npm run db:start` / `db:stop` / `db:reset` | Local Supabase stack |
| `npm run db:new <name>` | New SQL migration |
| `npm run db:push` | Apply migrations to the linked hosted project |
| `npm run bootstrap-admin` | Create the first ADMIN account |
| `npm run print-test-labels` | Generate a sheet of sample labels for scanner and printer testing |
| `npm run encrypt-existing` | One-off: encrypt patient fields that were stored before encryption existed |

CI (`.github/workflows/ci.yml`) runs lint, typecheck and tests on every push to `main` and on pull requests.

## Project layout

Source lives at the repo root, with no `src/` folder. The `@/` import alias points to the repo root.

```
app/            Routes: (auth) login and password reset, (app) the signed-in area, api/ route handlers
  (app)/store/      Stock in, requests, stock, transfers, receive, label check
  (app)/lab/        Usage (issue, return, void, hand-offs), registers, conversion, worksheets, catalogs
  (app)/reports/    Reconciliation, discrepancies, outstanding, expiring, bottle history, ...
  (app)/admin/      Users, roles, locations, par levels, policies, void reasons, imports
  api/ext/          Endpoints used by the Chrome extension
components/     UI: scanner, forms, labels, nav, offline status, registers, dashboard widgets
lib/            Pure helpers: serials, units and pack sizes, label/PDF/ZPL builders, formats, day codes
server/
  domain/       Business rules and the state machine (pure, no I/O)
  services/     Use cases: validate, write events and update state in one transaction
  db/           Connection, Drizzle schema, typed queries
  auth/         Sessions, JWT, role and menu permissions
  integrations/ ReferenceProvider (manual and CSV today, EMR later)
  security/     Field encryption
  audit/        The one place that appends to the events ledger
offline/        IndexedDB queue and sync for scans
extension/      Chrome (Manifest V3) side-panel extension for the staff portal
supabase/       SQL migrations and config
scripts/        Bootstrap, seed and maintenance scripts
tests/          unit/, integration/, e2e/
docs/           Feature notes and setup guides
```

## Roles and permissions

Built-in roles are `STORE_KEEPER`, `DISTRIBUTOR` (lab attendant, ward store nurse and similar), `SUPERVISOR`, `AUDITOR` and `ADMIN`. Admins can also create custom roles on **Admin > Roles**, where each role gets:

- **Section ticks** (Store, Outlet, Lab, Reports, Admin) that show or hide a whole sidebar section.
- **Page ticks**, one per sidebar entry.
- **Action permissions** (`dispatch`, `issue`, `return`, `void`, `count_stock`, `view_registers`, and so on) that decide what a person can do.

Menu ticks only ever hide things; they never grant an action. Custom roles start with no menu ticks and no optional permissions until an admin ticks them. Every event stores the staff ID, so reports can drill down to who handled what.

## Staff portal extension

`extension/` is a Chrome side-panel extension that sits beside the EMR staff portal. It reads the portal's own investigation responses (a whitelist of fields only), so attendants can issue and return bottles for the open investigation without retyping anything. Label PDFs open in a new tab and print through the normal system print window.

Install, scanner setup (Windows and Mac) and update steps are in [`extension/README.md`](extension/README.md). The tracker address the extension signs in to must be `https`. The server and the extension are deployed separately: a change to the app reaches the lab only after the app is redeployed.

## Printing and scanning

- **Scanners:** any USB or Bluetooth HID scanner works as a keyboard. On a Mac, the LICON LP1010 must be in USB CDC mode (see `extension/README.md`). Camera scanning is also available.
- **Labels:** Zebra-class printers over ZPL (`PRINTER_HOST`), or a PDF fallback for ordinary printers. Printer driver, paper size and print preset setup is in [`docs/label-printing-setup.md`](docs/label-printing-setup.md).

## Deployment

The app builds to a standalone Next.js server (`output: "standalone"`). The included `Dockerfile` produces a small Node 22 image that runs `node server.js` on port 3000.

```bash
docker build -t consumables-tracker .
docker run -p 3000:3000 --env-file .env.production consumables-tracker
```

Before go-live:

1. Set every variable from the table above on the host, with the encryption keys marked secret.
2. Apply the migrations to the production Supabase project (`npm run db:push`) and run `npm run bootstrap-admin` once.
3. Back up `FIELD_ENCRYPTION_KEY` and `FIELD_INDEX_KEY` in at least two places separate from the database, and test that a real register row decrypts with the backup.
4. Use the pooled connection string (port 6543) for `DATABASE_URL`.

## Documentation

| File | What it covers |
|---|---|
| [`architecture.md`](architecture.md) | What the system is and why: data model, state machine, flows, rules, roles, reports, EMR integration, extension, registers |
| [`build.md`](build.md) | Phased build plan and progress tracker |
| [`corrections.md`](corrections.md) | Changes made after fitting the system to the hospital's consumables list |
| [`docs/registers.md`](docs/registers.md) | The Issue and Collection registers: design, decisions and build log |
| [`docs/handoffs.md`](docs/handoffs.md) | Hand-offs of specimens and bottles between staff |
| [`docs/lab-worksheets.md`](docs/lab-worksheets.md) | Lab worksheets |
| [`docs/label-printing-setup.md`](docs/label-printing-setup.md) | Printer and print preset setup |
| [`extension/README.md`](extension/README.md) | Extension install and scanner setup |

## Status

The project is under active development. Phases 1 to 6, the staff portal extension, the hospital-list fit pass and the registers are in progress; the live EMR reference provider (phase 8) has not started. `build.md` is the source of truth for what is done.

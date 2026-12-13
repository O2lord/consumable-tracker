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
- **Database:** PostgreSQL 17. Tables live in their own `consumables` schema.
- **Data access:** Drizzle ORM over `postgres.js`, connected straight to Postgres.
- **Auth:** Our own. Staff sign in with their staff ID and a password (hashed with scrypt); sessions are stored in Postgres and sent as an httpOnly cookie.
- **Storage:** MinIO (S3 API) for the login pictures. The app serves the pictures itself, so MinIO stays private.
- **Validation:** Zod, shared between client and server.
- **Barcodes and labels:** `bwip-js` (Code 128), `pdf-lib` for label and slip PDFs, ZPL for Zebra-class printers, `barcode-detector` with a ZXing WASM build for camera scanning.
- **Export:** `exceljs` for spreadsheets.
- **Tests:** Vitest (unit and integration), Playwright (e2e).

**Why Drizzle?** The ledger needs real multi-statement transactions ("every state change writes exactly one event in the same transaction"). The SQL files in `db/migrations/` are the source of truth, applied by `scripts/migrate.mjs`; `server/db/schema.ts` mirrors the tables for typed queries and must be kept in sync with them.

## Getting started

Prerequisites: Node 22+ and Docker (for the local Postgres and MinIO).

```bash
npm install                  # also copies the ZXing WASM file into public/vendor

docker compose -f docker-compose.local.yml up -d   # local Postgres (port 5433) and MinIO (ports 9000, 9001)

cp .env.example .env.local   # then fill in the values (see below)
export DATABASE_URL=postgresql://tracker:localdev@127.0.0.1:5433/tracker
npm run db:migrate           # apply all migrations (a second run applies nothing)
npm run db:seed              # optional: item catalog and lab test catalog
npm run bootstrap-admin      # create the first ADMIN account (interactive)
npm run dev
```

The local passwords in `docker-compose.local.yml` are for local use only. Never reuse them on a server.

Check it works: `http://localhost:3000/api/health` should report the database as reachable. Opening `/` redirects to `/dashboard`, and signed-out visitors are sent to `/login`.

`bootstrap-admin` is the only seeded record. It refuses to run if an admin already exists. Everything else (locations, item types, staff, roles) is entered through the admin screens once that admin can sign in.

### Running the tests

The integration tests need the local Postgres and MinIO from the step above. In the same terminal:

```bash
export S3_ENDPOINT=http://127.0.0.1:9000 S3_ACCESS_KEY=localadmin S3_SECRET_KEY=localdevpassword
npm test
```

Never point `DATABASE_URL` at a database that holds real data when running tests.

### Seed and test data

`scripts/` holds SQL for the item catalog and the lab test catalog (`seed-consumables.sql`, `seed-lab-items.sql`, `seed-lab-tests.sql`, `test-catalog.sql`) and `reset-test-data.sql` for clearing test data. Read a script before running it against any database that holds real data.

## Environment variables

See `.env.example` for the full, commented list. All are server-only; none may be prefixed `NEXT_PUBLIC_`.

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Postgres connection string (required) |
| `S3_ENDPOINT`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` | MinIO (S3) address and keys, for the login pictures |
| `S3_BUCKET`, `S3_REGION` | Optional. Bucket name (default `login-pictures`) and region |
| `SESSION_TTL_SECONDS`, `SESSION_REMEMBER_TTL_SECONDS`, `EXT_ACCESS_TTL_SECONDS`, `EXT_REFRESH_TTL_SECONDS` | Optional. Sign-in lifetimes for the browser, "Keep me logged in", and the extension |
| `SESSION_SECRET` | Session and cookie signing |
| `FIELD_ENCRYPTION_KEY`, `FIELD_INDEX_KEY` | Encryption of MRNs and of register names and phone numbers. Two different keys, each the base64 of 32 random bytes. **Required in production** |
| `PRINTER_HOST` | ZPL label printer. Empty means the PDF fallback |
| `PORTAL_LINKS` | Staff portal addresses as `Label=url` pairs, comma separated, for "View result" links |
| `OUTSTANDING_HOURS` | Hours before an issued bottle counts as outstanding (default 24) |
| `REFERENCE_PROVIDER` | `csv` (default) or `manual`: where investigation lookups come from |

> **Treat the two field-encryption keys as permanent.** There is no key versioning or rotation. Losing or changing `FIELD_ENCRYPTION_KEY` makes every stored MRN and every register name and phone unreadable for good, and a database backup alone does not protect them because the key is not in it. Back both keys up somewhere separate from the database and the host, and never "rotate" them by editing the variable. Details in `architecture.md`, section 18.6.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` / `build` / `start` | Next.js |
| `npm run lint` | ESLint |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Vitest, unit and integration (integration tests use `DATABASE_URL` and the `S3_*` settings, see above) |
| `npm run test:watch` | Vitest in watch mode |
| `npm run test:e2e` | Playwright (needs a running database) |
| `npm run format` / `format:check` | Prettier |
| `npm run db:migrate` | Apply the SQL files in `db/migrations/` to the database in `DATABASE_URL` |
| `npm run db:seed` | Load the item and lab test catalogs (`scripts/seed.mjs`) |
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
  auth/         Sessions, passwords, role and menu permissions
  storage/      S3 (MinIO) client
  integrations/ ReferenceProvider (manual and CSV today, EMR later)
  security/     Field encryption
  audit/        The one place that appends to the events ledger
offline/        IndexedDB queue and sync for scans
extension/      Chrome (Manifest V3) side-panel extension for the staff portal
db/migrations/  SQL migrations (the source of truth for the schema)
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
2. Apply the migrations (`npm run db:migrate`, with `DATABASE_URL` set to the production database) and run `npm run bootstrap-admin` once.
3. Back up `FIELD_ENCRYPTION_KEY` and `FIELD_INDEX_KEY` in at least two places separate from the database, and test that a real register row decrypts with the backup.
4. Keep Postgres and MinIO private (not reachable from the internet); only the app needs a public HTTPS address.

The app is moving to Dokploy (from Netlify). The steps and progress are in [`dokploy-migration.md`](dokploy-migration.md).

## Documentation

| File | What it covers |
|---|---|
| [`architecture.md`](architecture.md) | What the system is and why: data model, state machine, flows, rules, roles, reports, EMR integration, extension, registers |
| [`build.md`](build.md) | Phased build plan and progress tracker |
| [`dokploy-migration.md`](dokploy-migration.md) | The move off Supabase and Netlify onto Postgres, MinIO and Dokploy: plan and progress |
| [`corrections.md`](corrections.md) | Changes made after fitting the system to the hospital's consumables list |
| [`docs/registers.md`](docs/registers.md) | The Issue and Collection registers: design, decisions and build log |
| [`docs/handoffs.md`](docs/handoffs.md) | Hand-offs of specimens and bottles between staff |
| [`docs/lab-worksheets.md`](docs/lab-worksheets.md) | Lab worksheets |
| [`docs/label-printing-setup.md`](docs/label-printing-setup.md) | Printer and print preset setup |
| [`extension/README.md`](extension/README.md) | Extension install and scanner setup |

## Status

The project is under active development. Phases 1 to 6, the staff portal extension, the hospital-list fit pass and the registers are in progress; the live EMR reference provider (phase 8) has not started. `build.md` is the source of truth for what is done.

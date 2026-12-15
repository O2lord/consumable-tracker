# Dokploy migration: UATH Tracker

Last updated: 2026-12-12 (Phase 5 deployed, domain pending)

## How to use this file (agents read first)

1. Read this file, run `git status`, then read the Progress log at the bottom.
2. Start at the first unchecked task. Tick it only once verified, and log how.
3. Before stopping, log: done, in progress, blocked, next step.
4. Never write secrets into this file or git.

## Roles

- Coding agents do the work, one phase at a time. **Agents never commit or push**: stop at the end of each phase,
  and Emmanuel commits after the supervisor's review.
- The supervisor (Claude chat) writes no code: it briefs agents and reviews each phase before the next starts.
- Never run migrations or tests against the hosted Supabase database. Set `DATABASE_URL` to the local one explicitly; `.env.local` may still point to Supabase.

## If hosting moves to the hospital server (not decided)

- Ask first: OS, CPU, RAM, free disk; what already uses ports 80, 443, 3000 (the portal is at 10.10.10.5:8081);
  outbound internet; who manages hospital DNS; Cloudflare access; UPS; who maintains it.
- Keep the same hostname `uath-tracker.betacare.com.ng`: split DNS to the LAN IP, certificate via DNS-01,
  Cloudflare tunnel from the hospital server for remote access.
- One database only. Move with `pg_dump`/restore and a bucket mirror; carry over `SESSION_SECRET`,
  `FIELD_ENCRYPTION_KEY`, `FIELD_INDEX_KEY`. Back up off the server.
- Check `PRINTER_HOST` is reachable from the server.

## Goal (betacare lead dev)

Remove Supabase completely and leave Netlify. Everything else keeps working.
Supabase Auth -> custom auth. Supabase DB -> plain Postgres. Supabase Storage -> MinIO. Netlify -> Dokploy.

## Context

- Testing only; nothing in production. No data migration needed (recreate test users).
- Dokploy: https://dokploy.betacare.com.ng (v0.29.13). Project `uath-tracker`, environment `production` (created 2026-12-12).
- The Dokploy server is inside the hospital (LAN). HTTPS for remote staff comes from Cloudflare Tunnel (cloudflared), not from
  Let's Encrypt. Target domain: `uath-tracker.betacare.com.ng`. The session cookie is `secure` in production, so sign-in needs HTTPS
  (or localhost); camera scanning and Web Serial also need a secure context.
- MinIO: use MinIO as asked. Official images are archived/unpullable, so the compose file uses the
  community fork (same S3 API and `MINIO_*` variables), image set by `MINIO_IMAGE`.
  **Lead dev confirmed 2026-12-12: use the fork, image `pgsty/minio:RELEASE.2026-06-18T00-00-00Z` (the one he runs).**
  Use this exact image on Dokploy too.

## Audit findings (2026-12-12)

No RLS policies exist (RLS is only enabled), so no access rule is lost.

| Where | Supabase use | Replacement |
| --- | --- | --- |
| `server/auth/session.ts` | GoTrue sign in, refresh, user check, outage fallback | Sessions table in Postgres |
| `server/auth/jwt.ts` | Local check of Supabase tokens | Delete |
| `server/auth/supabase-admin.ts` | Create/delete user, set password, storage upload/delete/URL | `password.ts` + `server/storage/s3.ts` |
| `proxy.ts` | Refresh token exchange | Session cookie check |
| `server/services/users.service.ts` | create/delete user, set password | Own `password_hash` |
| `server/services/password-reset.service.ts` | `setAuthPassword` (tokens and mail are already ours) | Own `password_hash` |
| `server/services/login-picture.service.ts` | Storage (the only storage use) | S3 |
| `app/api/ext/login`, `ext/refresh` | Extension tokens | Same response shape, own tokens |
| `scripts/bootstrap-admin.ts` | Admin API | Insert user directly |
| `server/env-schema.ts`, `.env.example` | `SUPABASE_*` | `S3_*` |
| `server/db/client.ts` | Pooler comment only | Check `prepare` setting |
| `app/(app)/error.tsx`, `layout.tsx`, `OfflineNotice.tsx`, `lib/staff-id.ts` | Wording, unreachable handling, synthetic email | Keep behaviour, reword |
| `extension/sidepanel.js` (and check `manifest.json`) | Host `uath-consumables.netlify.app` | New domain |
| `package.json` | `supabase` CLI and `db:*` scripts | `scripts/migrate.mjs` |
| `supabase/migrations/20261006000000_consumables_schema.sql` | grants to `anon`, `authenticated`, `service_role` | Remove those lines |
| `.../20261006000100_init.sql` | `users.id references auth.users` | Drop the reference, default `gen_random_uuid()` |
| `.../20261006000200_events_append_only.sql` | `revoke ... from service_role` | Remove revoke, keep the append-only guard |
| `.../20261126000100_login_pictures.sql` | `insert into storage.buckets` | Remove; app/compose creates bucket |

`service_role` in `20261011000100_consumables_list_fit.sql` is a column name. Leave it.

## Tasks

### Phase 0: Audit
- [x] Confirm repo and search for Supabase/Netlify use
- [x] Commit current work, then branch `migrate/dokploy` (clean tree confirmed 2026-12-12)
- [x] Baseline: tsc, lint, test, build recorded (see Progress log)

### Phase 1: Database
- [x] `docker-compose.local.yml` (Postgres 17 + MinIO) - running 2026-12-12, Postgres healthy, console on :9001
- [x] `scripts/migrate.mjs` - written, not yet run
- [x] Edit the four SQL files above; move migrations to `db/migrations` (verified 2026-12-12 with `git diff -M --numstat`: only the four files differ)
- [x] All migrations apply to an empty database, and a second run applies nothing (verified by the user 2026-12-12: 77 applied, second run "up to date")
- [x] Seed scripts load via `npm run db:seed` (`scripts/seed.mjs`; verified twice, 2026-12-12)
- [x] Replace `db:*` scripts in `package.json` (`db:migrate`, `db:seed`)

### Phase 2: Auth
- [x] New migration: `users.password_hash`, `sessions` table (hashed token, expiry, revoked) (integration auth tests pass)
- [x] Password hashing with `node:crypto` scrypt (no new dependency) (unit tests pass)
- [ ] Rewrite session.ts, proxy.ts, users and password-reset services, ext login/refresh
- [x] Login rate limit; account disable revokes sessions (tests, and the user's browser check)
- [ ] Offline queue keeps scans when a session expires
- [x] Rewrite bootstrap-admin (used by the user to create the local admin)

### Phase 3: Storage
- [x] S3 client, bucket, public read (or app route) for login pictures (app route; storage tests and the user's browser check)

### Phase 4: Cleanup
- [x] Remove Supabase package, `supabase/`, env vars; update CI, README, env example (`npm uninstall supabase` run by the user; tsc exit 0; `npm run build` passes, 82 pages; CI needs no Supabase change)

### Phase 5: Dokploy
- [x] Postgres, MinIO, app (Dockerfile, port 3000); database and console not public (deployed 2026-12-12: `tracker-db` Postgres 17, `tracker-minio` fork image, `tracker-app` from GitHub branch `migrate/dokploy`; no domain or public port on db/minio)
- [x] Env vars, including the existing field-encryption secrets (set on `tracker-app` 2026-12-12; new field keys chosen, kept in the password manager; names listed in the Progress log)
- [x] Migrate on deploy (all migrations applied on the fresh Dokploy DB, health check 200 from inside the container); first admin created with `bootstrap-admin.ts`
- [ ] Seed (optional, not run on Dokploy)
- [ ] HTTPS domain: Dokploy Domains entry (HTTPS off, port 3000) and Cloudflare tunnel hostname `uath-tracker.betacare.com.ng` (needs the Cloudflare account owner)
- [ ] Sign-in tested over HTTPS on the new domain
- [ ] Off-server backups (Postgres, MinIO volume) and a restore test; back up the field keys in two places
- [x] Extension host and permissions (`extension/sidepanel.js`, `manifest.json`) (edited 2026-12-12; not tried in Chrome)
- [ ] Remove the temporary `8082` port mapping on `tracker-app` after testing

### Phase 6: Verify
- [ ] Checks pass; full dispatch to return flow, labels, exports, offline sync, extension
- [ ] Date boundaries in Africa/Lagos (server is UTC); lead dev sign-off

## Progress log

> 2026-12-14: Domain live over HTTPS (proxied Cloudflare A record to 2.24.139.79, Dokploy domain port 3000 with Let's Encrypt; no
> tunnel). Login page loads; sign-in not yet tested. Confirm with lead where the server is (notes above say hospital LAN).

- 2026-12-12: Audit done. Added this file, compose file and migration runner. No existing file changed.
  Next: commit, then Phase 1 SQL edits.
- 2026-12-12: Snapshot committed, local stack verified. Next: coding agent does the baseline and Phase 1.
- 2026-12-12 (Phase 1, partial, uncommitted): Baseline with no DB access: tsc exit 0; lint exit 1 (12 errors, 3 warnings, all
  existing); build exit 1 (existing prerender error: `PageHeader.tsx` `usePathname()` outside Suspense on
  `/store/stock-in/[batchCode]`); test not run (vitest loads `.env.local`, which may point at hosted Supabase).
  Done: the four SQL files edited, `supabase/migrations` moved to `db/migrations`, `scripts/migrate.mjs` default dir,
  `server/db/schema.ts` users.id default, all `auth.users` inserts removed from `tests/integration/*`, `db:*` scripts
  replaced, `scripts/seed.mjs` added (order: seed-consumables, test-catalog, seed-lab-items, seed-lab-tests).
  After these edits: tsc exit 0, lint unchanged (12 errors, 3 warnings).
  Blocked: the agent had no shell, so migrations (twice), seeds, tests and the moved-files comparison were not run.
  Next: run those against `postgresql://tracker:localdev@127.0.0.1:5433/tracker`, then Phase 2.
- 2026-12-12 (Phase 1, later): migrations applied twice on an empty local DB (second run applied nothing). First seed run failed:
  `seed-consumables.sql` used category `LABELLING` (sticker, marker), which `20261204000100_item_categories.sql` no longer allows.
  Changed both rows to `LAB_SUPPLY` (the migration's own remap). Other seed files only use REAGENT and LAB_SUPPLY.
  Still to run: `npm run db:seed` (twice), tests, build, with the explicit DATABASE_URL.
- 2026-12-12 (Phase 1, tests): `npm test` against the local DB: 40 files, 625 tests, 619 passed, 6 failed. All 7 integration files pass
  (transfers, batch-parts, sync, issue-register, issue-privacy, collection-register, stock-in). The 6 failures are unit tests in files
  and sources this migration did not touch (`git diff --stat` shows no change to them): `permissions.test.ts` (3: `check_labels`
  listed twice in `PERMISSION_GROUPS`, an `also` pointing across modules, an administration permission a non-admin role holds),
  `stock-count-rules.test.ts` (1: fractional counts now accepted, after the decimal-quantities migration), `units.test.ts` (2:
  `scaleQuantity` and `scaleQuantityUp` expect whole numbers, result is 1.5). Looks like drift from the later migrations, not from
  Phase 1. No baseline test run exists to compare, so this is the baseline for later phases. Not fixed (out of scope).
- 2026-12-12 (Phase 1, closed): seeds load twice. Moved migrations verified: only the four listed files differ. Build re-run: same
  prerender failure as baseline. tsc exit 0, lint unchanged (12 errors, 3 warnings), tests as above. Phase 1 complete, uncommitted.
  Next: Phase 2 (auth). No agent has a shell: the user runs the commands and pastes the output.
- 2026-12-12: Phase 1 partial, uncommitted (no shell). Baseline: tsc passes; lint 12 errors, 3 warnings; build fails prerendering
  `/store/stock-in/[batchCode]` (`PageHeader.tsx` needs Suspense; must be fixed before deploy); tests not run.
  Supervisor checked: no Supabase roles/schemas left in `db/migrations` SQL. Remaining: stock-in test,
  `db:*` scripts, apply twice, seeds, checks, commit.
- 2026-12-12 (Phase 2, code written, uncommitted): migration `20261212000100_own_auth.sql`, scrypt passwords, `sessions` table,
  new session.ts/proxy.ts, users and password-reset services, ext login/refresh, bootstrap-admin; `jwt.ts` deleted;
  `supabase-admin.ts` now storage only (Phase 3 replaces it). Lifetimes (user's decision): web 1 h, or 30 d with "Keep me logged in";
  extension access 1 h, refresh 30 d; env vars in `server/env-schema.ts`. Disable and password reset revoke sessions.
  Login limit: 10 tries per staff ID per 15 min, in memory. Offline queue: no change needed, `offline/sync.ts` already keeps
  scans on 401 (read, not yet tried). New tests: `tests/unit/auth.test.ts`, `tests/integration/auth.test.ts`.
  Verified: tsc exit 0; lint unchanged (12 errors, 3 warnings); build fails on the same `PageHeader` Suspense error.
  Still to run by the user with the local DATABASE_URL: `db:migrate`, `npm test`, `bootstrap-admin`, sign-in in the browser.
  Phase 2 boxes stay unticked until then.
- 2026-12-12 (Phase 2, tests): user ran `npm test` on the local DB: 42 files, 636 tests, 630 passed, 6 failed (the same 6 as the
  baseline). The 11 new auth tests pass. Still to check: `bootstrap-admin` and sign-in, "Keep me logged in", disable and
  reset in the browser, offline scans across an expired session, extension login and refresh (needs the extension pointed at
  the local app).
- 2026-12-12 (Phase 2, browser): user confirmed all good: admin created with `bootstrap-admin`, wrong and right password,
  new user with "Keep me logged in", disable signs them out and enabling does not restore it, password reset signs them out.
  Not yet tried: offline scans across an expired session, `/api/ext/login` and `/api/ext/refresh`. Next: commit, then Phase 3.
- 2026-12-12 (Phase 3, code written, uncommitted): `server/storage/s3.ts` (SigV4 with `node:crypto`, no new dependency; bucket made
  on first upload), pictures served by `app/api/login-picture/[name]` so the bucket and MinIO stay private (no public read or
  public MinIO domain needed in Phase 5). `supabase-admin.ts` deleted. `SUPABASE_*` replaced by `S3_ENDPOINT`, `S3_ACCESS_KEY`,
  `S3_SECRET_KEY`, `S3_BUCKET`, `S3_REGION` in env schema and `.env.example`. tsc exit 0; lint and build unchanged from baseline.
  Still to run by the user: `npm test` with the S3 variables set, upload and view a picture in the browser.
- 2026-12-12 (Phase 3, closed): user ran `npm test`: 44 files, 639 tests, 633 passed, 6 failed (baseline), including both
  storage tests. Browser check all good: upload, shown on login page, switch off, delete. Next: commit Phases 1-3, then Phase 4.
- 2026-12-12: lead dev approved the MinIO fork and gave his image. Default `MINIO_IMAGE` in `docker-compose.local.yml` changed from
  `pgsty/silo:RELEASE.2026-09-16T00-00-00Z` to `pgsty/minio:RELEASE.2026-06-18T00-00-00Z`. Not yet run: the user pulls it and
  reruns `npm test` with the `S3_*` variables to confirm the storage tests still pass.
- 2026-12-12 (Phase 3, image check): user reran `npm test` on `pgsty/minio:RELEASE.2026-06-18T00-00-00Z`: 44 files, 639 tests, 633 passed,
  6 failed (baseline); `login-picture-storage.test.ts` passes (2 tests). The lead dev's image works.
- 2026-12-12 (Phase 4, partial, uncommitted): deleted `supabase/` (only CLI config and `.temp`; migrations were already in `db/migrations`).
  `.env.example`: Supabase text removed, local `DATABASE_URL`, S3 and session lifetime notes kept. README rewritten for local Postgres and
  MinIO, `db:migrate`, `db:seed`, Dokploy deployment. `architecture.md` key lines updated. Comments reworded in `app/(app)/error.tsx`,
  `app/(app)/layout.tsx`, `OfflineNotice.tsx`, `server/db/client.ts` (kept `prepare: false`, harmless on a direct connection),
  `field-crypto.ts`, two SQL scripts. PageHeader fix: `<PageHeader />` wrapped in `<Suspense fallback={null}>` in `app/(app)/layout.tsx`.
  CI (`.github/workflows/ci.yml`) has no Supabase use, left unchanged. Left on purpose: history in `build.md`, `corrections.md`, `docs/`,
  applied migration comments; the extension host `uath-consumables.netlify.app` (needs the new domain, Phase 5).
  Still to do by the user: `npm uninstall supabase`, then `npm run typecheck`, `npm run build` (expect the Suspense error gone), `npm test`.
  Phase 4 box stays unticked until the build passes.
- 2026-12-12 (Phase 4, closed): user ran `npm uninstall supabase` (123 added, 8 removed, `npm audit` reports 21 vulnerabilities, not looked at),
  `npm run typecheck` exit 0, `npm run build` passes (the `PageHeader` Suspense error is gone). Not yet rerun after the uninstall:
  `npm test` and `npm run lint`. Next: Phase 5 (Dokploy).
- 2026-12-12 (Phase 4, verified): after the uninstall the user ran `npm test`: 44 files, 639 tests, 633 passed, 6 failed (baseline); `npm run lint`:
  12 errors, 3 warnings (baseline). Phase 4 complete.
- 2026-12-12 (Phase 5, started, uncommitted): `Dockerfile` runner stage now also copies `db/`, `scripts/`, `server/auth/password.ts` and
  `lib/staff-id.ts`, and starts with `node scripts/migrate.mjs && node server.js` (migrate on deploy; the advisory lock in `migrate.mjs`
  stops two instances racing). Reason: the runner image held only the built app, so migrations and `bootstrap-admin` could not run
  on Dokploy. NOT yet tested: the user builds the image and runs `node scripts/migrate.mjs` in it against the local Postgres.
  First try failed: `Cannot find package 'postgres'` (the app bundles it, so the standalone output has no copy). Fixed by copying
  `node_modules/postgres` from the deps stage into the runner. To retest.
  `docker-compose.yml` (app only, `env_file: .env.local`) is unchanged and unused on Dokploy.
- 2026-12-12 (Phase 5, Dockerfile verified): user rebuilt the image and ran `node scripts/migrate.mjs` in it: "Migrations are up to date."
  The Dockerfile fix (copy `node_modules/postgres`) works. Committed and pushed as `9077449` on `migrate/dokploy`.
- 2026-12-12 (Phase 5, deployed on Dokploy): project `uath-tracker/production` with three services.
  `tracker-db`: `postgres:17`, db and user `tracker`, no external port. `tracker-minio`: image `pgsty/minio:RELEASE.2026-06-18T00-00-00Z`,
  Run Command `minio`, args `server /data --console-address :9001`, volume at `/data`, no domain or port. `tracker-app`: GitHub App
  provider (new app `Dokploy-2026-12-12-y57o5i`, installed on `consumable-tracker` only; `Dokploy-Medlira` left alone), branch
  `migrate/dokploy`, Dockerfile build, port 3000. Services reach each other by their internal Dokploy names.
  Env var names set on `tracker-app` (values are not recorded here): `DATABASE_URL`, `S3_ENDPOINT`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`,
  `SESSION_SECRET`, `FIELD_ENCRYPTION_KEY`, `FIELD_INDEX_KEY`, `APP_BASE_URL`, `PORTAL_LINKS`, `PRINTER_HOST`, `OUTSTANDING_HOURS`,
  `REFERENCE_PROVIDER`. `APP_BASE_URL` was missing from the original plan: in production it is required for email links.
  First deploy looped on `password authentication failed for user "tracker"` (stale password in `DATABASE_URL`); fixed by using Dokploy's
  Internal Connection URL. After that: all migrations applied through `20261212000100_own_auth.sql`, Next.js ready on 3000,
  `/api/health` returned 200 `{ok:true, database:"reachable"}` from inside the container (`schemaVersion "0"` is just the seeded marker).
  First admin (staff ID 9004) created from the Dokploy terminal: `cd /app && node --experimental-strip-types scripts/bootstrap-admin.ts`
  (must run from `/app`; the module-type warning is harmless).
  A temporary port mapping 8082 -> 3000 was added for LAN testing (plain HTTP cannot sign in because of the secure cookie).
  Blocked: the Cloudflare tunnel hostname `uath-tracker.betacare.com.ng` -> Dokploy server port 80 needs the Cloudflare account owner
  (the user has no access). A request message was drafted for them.
  Next: add the Dokploy Domains entry (HTTPS off, container port 3000); once the tunnel exists, test sign-in over HTTPS; set up off-server
  backups and a restore test (ask the lead dev for the destination); back up the field keys and secrets in two places; point the extension
  at the new domain; remove the 8082 mapping; then Phase 6.
- 2026-12-12 (extension, uncommitted): `TRACKER_HOSTS` now `uath-tracker.betacare.com.ng`; content scripts exclude that host;
  version 0.3.0. Login and refresh responses match what `sidepanel.js` reads (by reading code). Next: reload in Chrome,
  set the address in Settings, sign in, test once the tunnel is live.

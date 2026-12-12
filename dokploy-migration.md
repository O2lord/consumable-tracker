# Dokploy migration: Consumables Barcode Tracker

Last updated: 2026-12-12

## How to use this file (agents read first)

1. Read this file, run `git status`, then read the Progress log at the bottom.
2. Start at the first unchecked task. Tick it only once verified, and log how.
3. Before stopping, log: done, in progress, blocked, next step.
4. Never write secrets into this file or git.

## Goal (betacare lead dev)

Remove Supabase completely and leave Netlify. Everything else keeps working.
Supabase Auth -> custom auth. Supabase DB -> plain Postgres. Supabase Storage -> MinIO. Netlify -> Dokploy.

## Context

- Testing only; nothing in production. No data migration needed (recreate test users).
- Dokploy: https://dokploy.betacare.com.ng (v0.29.13, empty on 2026-12-12).
- MinIO: use MinIO as asked. Official images are archived/unpullable, so the compose file uses the
  `pgsty/silo` fork (same S3 API and `MINIO_*` variables), image set by `MINIO_IMAGE`.
  **Lead dev still to confirm.**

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
- [ ] **Commit current work, then branch `migrate/dokploy`** (large uncommitted tree)
- [ ] Baseline: tsc, lint, test, build

### Phase 1: Database
- [x] `docker-compose.local.yml` (Postgres 17 + MinIO) - written, not yet run
- [x] `scripts/migrate.mjs` - written, not yet run
- [ ] Edit the four SQL files above; move migrations to `db/migrations`
- [ ] All migrations apply to an empty database
- [ ] Replace `db:*` scripts in `package.json`

### Phase 2: Auth
- [ ] New migration: `users.password_hash`, `sessions` table (hashed token, expiry, revoked)
- [ ] Password hashing with `node:crypto` scrypt (no new dependency)
- [ ] Rewrite session.ts, proxy.ts, users and password-reset services, ext login/refresh
- [ ] Login rate limit; account disable revokes sessions
- [ ] Offline queue keeps scans when a session expires
- [ ] Rewrite bootstrap-admin

### Phase 3: Storage
- [ ] S3 client, bucket, public read (or app route) for login pictures

### Phase 4: Cleanup
- [ ] Remove Supabase package, `supabase/`, env vars; update CI, README, env example

### Phase 5: Dokploy
- [ ] Postgres, MinIO, app (Dockerfile, port 3000); database and console not public
- [ ] Env vars, including the existing field-encryption secrets (see `server/security/field-crypto.ts`)
- [ ] Migrate on deploy, seed, HTTPS domain, off-server backups and a restore test
- [ ] Extension host and permissions

### Phase 6: Verify
- [ ] Checks pass; full dispatch to return flow, labels, exports, offline sync, extension
- [ ] Date boundaries in Africa/Lagos (server is UTC); lead dev sign-off

## Progress log

- 2026-12-12: Audit done. Added this file, compose file and migration runner. No existing file changed.
  Next: commit, then Phase 1 SQL edits.

// Applies the SQL migrations to any PostgreSQL database, once each, in file name order.
// Usage: DATABASE_URL=postgresql://... node scripts/migrate.mjs
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import postgres from "postgres";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set.");
const dir = process.env.MIGRATIONS_DIR ?? "supabase/migrations";

const sql = postgres(url, { max: 1, onnotice: () => {} });
try {
  // One connection, so this lock stops two deploys migrating at the same time.
  await sql`select pg_advisory_lock(hashtext('consumables_migrations'))`;
  await sql`create table if not exists public.schema_migrations (
    name text primary key,
    applied_at timestamptz not null default now()
  )`;
  const done = new Set((await sql`select name from public.schema_migrations`).map((r) => r.name));
  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();

  for (const name of files) {
    if (done.has(name)) continue;
    const body = await readFile(path.join(dir, name), "utf8");
    console.log(`Applying ${name}`);
    await sql.begin(async (tx) => {
      await tx.unsafe(body);
      await tx`insert into public.schema_migrations (name) values (${name})`;
    });
  }
  console.log("Migrations are up to date.");
} finally {
  await sql.end();
}

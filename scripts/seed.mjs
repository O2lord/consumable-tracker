// Loads the seed SQL files, in dependency order, into the database named by DATABASE_URL.
// Usage: DATABASE_URL=postgresql://... node scripts/seed.mjs
// Every seed file is safe to run again. reset-test-data.sql is NOT a seed and is never run from here.
import { readFile } from "node:fs/promises";
import postgres from "postgres";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set.");

const files = [
  "scripts/seed-consumables.sql",
  "scripts/test-catalog.sql",
  "scripts/seed-lab-items.sql",
  "scripts/seed-lab-tests.sql",
];

const sql = postgres(url, { max: 1, onnotice: () => {} });
try {
  for (const file of files) {
    console.log(`Loading ${file}`);
    // No parameters, so the whole file goes through the simple query protocol (several statements, begin/commit).
    await sql.unsafe(await readFile(file, "utf8"));
  }
  console.log("Seeds loaded.");
} finally {
  await sql.end();
}

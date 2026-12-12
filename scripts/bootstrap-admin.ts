// Creates the very first ADMIN account. This is the only record that is seeded: everything else
// (locations, item types, staff, roles) is entered through the admin screens once this admin can log in.
//
// Run:  npm run bootstrap-admin
// Needs DATABASE_URL, from the shell or .env.local (a value set in the shell wins).
// Refuses to run if an ADMIN who can sign in already exists, so it cannot be used to add accounts later. An ADMIN
// with no password (made before the tracker kept its own passwords) can be given one by entering their staff ID.

import postgres from "postgres";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { hashPassword } from "../server/auth/password.ts";
import { normalizeStaffId, staffIdKey } from "../lib/staff-id.ts";

const MIN_PASSWORD_LENGTH = 8;

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is missing. Set it in the shell or in .env.local first.`);
  return value;
}

async function ask(question: string): Promise<string> {
  const rl = createInterface({ input: stdin, output: stdout });
  try {
    return (await rl.question(question)).trim();
  } finally {
    rl.close();
  }
}

/** Reads a line without echoing it. */
async function askHidden(question: string): Promise<string> {
  if (!stdin.isTTY) throw new Error("Run this script in an interactive terminal to enter a password.");
  stdout.write(question);
  return new Promise((resolve) => {
    let value = "";
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off("data", onData);
          stdout.write("\n");
          resolve(value);
          return;
        }
        if (ch === "\u0003") {
          stdout.write("\n");
          process.exit(130);
        }
        if (ch === "\u007f" || ch === "\b") value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.on("data", onData);
  });
}

async function main() {
  const url = requireEnv("DATABASE_URL");
  // Say where this is about to write: .env.local may still point at the old hosted database.
  console.log(`Database: ${new URL(url).host}`);
  const sql = postgres(url, { max: 1 });

  try {
    const [{ count }] = await sql<{ count: number }[]>`
      select count(*)::int as count from consumables.users
      where role = 'ADMIN' and active and password_hash is not null
    `;
    if (count > 0) {
      console.error("An ADMIN account already exists. Create further users in the admin screens.");
      process.exitCode = 1;
      return;
    }

    const staffId = normalizeStaffId(await ask("Staff ID: "));
    const key = staffIdKey(staffId);
    if (!key) throw new Error("Staff ID is required.");
    const [existing] = await sql<{ id: string; role: string; name: string }[]>`
      select id, role, name from consumables.users
      where btrim(regexp_replace(lower(staff_id), '[^a-z0-9]+', '.', 'g'), '.') = ${key}
    `;
    if (existing && existing.role !== "ADMIN") {
      throw new Error("That staff ID belongs to an account that is not an ADMIN. Use a different staff ID.");
    }
    const name = existing ? existing.name : await ask("Full name: ");
    if (!name) throw new Error("Name is required.");

    const password = await askHidden(`Password (min ${MIN_PASSWORD_LENGTH} characters): `);
    if (password.length < MIN_PASSWORD_LENGTH) {
      throw new Error(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
    }
    if (password !== (await askHidden("Confirm password: "))) throw new Error("Passwords do not match.");
    const passwordHash = await hashPassword(password);

    if (existing) {
      await sql`update consumables.users set password_hash = ${passwordHash}, active = true where id = ${existing.id}`;
      console.log(`Set the password for ADMIN ${staffId} (${name}). Log in with this staff ID and password.`);
    } else {
      await sql`
        insert into consumables.users (staff_id, name, role, password_hash)
        values (${staffId}, ${name}, 'ADMIN', ${passwordHash})
      `;
      console.log(`Created ADMIN ${staffId} (${name}). Log in with this staff ID and password.`);
    }
  } finally {
    await sql.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});

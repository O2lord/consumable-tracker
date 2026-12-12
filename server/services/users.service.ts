import "server-only";
import { and, asc, count, eq, inArray, ne, sql } from "drizzle-orm";
import { db } from "../db/client";
import { dbErrorInfo, isUniqueViolation } from "../db/errors";
import { locations, roles, users } from "../db/schema";
import { NotFoundError, ValidationError } from "../domain/errors";
import { createAuthUser, deleteAuthUser, setAuthPassword } from "../auth/supabase-admin";
import { forgetSession } from "../auth/session";
import { generateTemporaryPassword } from "../auth/temp-password";
import { sendMail } from "../mail/mailer";
import { welcomeMail } from "../mail/templates";
import { staffIdToEmail } from "../../lib/staff-id";
import type { UserCreateInput, UserUpdateInput } from "../../types/admin";
import type { DbOrTx } from "../audit/events";

// Staff accounts. Passwords live in Supabase Auth; the `users` row holds role and home location.
// The caller checks the manage_users permission and passes the acting admin's id.

export async function listUsers(conn: DbOrTx = db()) {
  return conn
    .select({
      id: users.id,
      staffId: users.staffId,
      name: users.name,
      email: users.email,
      role: users.role,
      roleName: roles.name,
      active: users.active,
      homeLocationId: users.homeLocationId,
      homeLocationName: locations.name,
      extraLocationIds: users.extraLocationIds,
    })
    .from(users)
    .innerJoin(roles, eq(users.role, roles.code))
    .leftJoin(locations, eq(users.homeLocationId, locations.id))
    .orderBy(asc(users.staffId));
}

async function assertRoleExists(conn: DbOrTx, code: string) {
  const [role] = await conn.select({ code: roles.code }).from(roles).where(eq(roles.code, code));
  if (!role) throw new ValidationError("That role does not exist. Choose one from the list.");
}

/** Codes of the locked roles (Admin). Their holders are the people who can always manage the system. */
async function lockedRoleCodes(conn: DbOrTx): Promise<string[]> {
  const rows = await conn.select({ code: roles.code }).from(roles).where(eq(roles.locked, true));
  return rows.map((r) => r.code);
}

async function assertActiveLocation(conn: DbOrTx, id: string | undefined) {
  if (!id) return;
  const [loc] = await conn.select({ active: locations.active }).from(locations).where(eq(locations.id, id));
  if (!loc || !loc.active) throw new ValidationError("The home location is not an active location");
}

/** The "Also works at" list as stored: no repeats, never the home location, and every entry an active location. */
async function cleanExtraLocations(conn: DbOrTx, ids: string[], homeId: string | undefined): Promise<string[]> {
  const wanted = [...new Set(ids)].filter((id) => id !== homeId);
  if (wanted.length === 0) return [];
  const found = await conn
    .select({ id: locations.id })
    .from(locations)
    .where(and(inArray(locations.id, wanted), eq(locations.active, true)));
  if (found.length !== wanted.length) throw new ValidationError("One of the \"Also works at\" locations is not an active location");
  return wanted;
}

/** True when `exceptUserId` is not the only active holder of a locked role (an admin). */
async function anotherActiveAdminExists(conn: DbOrTx, exceptUserId: string): Promise<boolean> {
  const locked = await lockedRoleCodes(conn);
  if (locked.length === 0) return false;
  const [row] = await conn
    .select({ n: count() })
    .from(users)
    .where(and(inArray(users.role, locked), eq(users.active, true), ne(users.id, exceptUserId)));
  return (row?.n ?? 0) > 0;
}

async function isLockedRole(conn: DbOrTx, code: string): Promise<boolean> {
  return (await lockedRoleCodes(conn)).includes(code);
}

const EMAIL_TAKEN = "That email address already belongs to another account. Each person needs their own address.";

/** Throws when another account already uses this address (letter case ignored). */
async function assertEmailFree(conn: DbOrTx, email: string, exceptUserId?: string) {
  const [taken] = await conn
    .select({ id: users.id })
    .from(users)
    .where(and(sql`lower(${users.email}) = ${email.toLowerCase()}`, exceptUserId ? ne(users.id, exceptUserId) : undefined));
  if (taken) throw new ValidationError(EMAIL_TAKEN);
}

export interface CreatedUser {
  user: typeof users.$inferSelect;
  /** The generated first password. The caller shows it to the admin only when it could not be emailed. */
  temporaryPassword: string;
  /** True when the welcome email (staff ID and password) was handed to the mail service. */
  emailed: boolean;
}

/**
 * Makes the login and the tracker profile. The first password is generated here, never typed by an admin, and is
 * emailed to the person. `loginUrl` is the sign-in address to put in that email; null means no email can be sent.
 */
export async function createUser(
  input: UserCreateInput,
  opts: { loginUrl: string | null },
  conn: DbOrTx = db(),
): Promise<CreatedUser> {
  await assertActiveLocation(conn, input.homeLocationId);
  const extraLocationIds = await cleanExtraLocations(conn, input.extraLocationIds, input.homeLocationId);
  await assertRoleExists(conn, input.role);

  const [existing] = await conn.select({ id: users.id }).from(users).where(eq(users.staffId, input.staffId));
  if (existing) throw new ValidationError(`Staff ID ${input.staffId} already has an account`);
  await assertEmailFree(conn, input.email);

  const temporaryPassword = generateTemporaryPassword();
  const authId = await createAuthUser({
    email: staffIdToEmail(input.staffId),
    password: temporaryPassword,
    staffId: input.staffId,
  });
  let user: typeof users.$inferSelect;
  try {
    const [row] = await conn
      .insert(users)
      .values({
        id: authId,
        staffId: input.staffId,
        name: input.name,
        email: input.email,
        role: input.role,
        homeLocationId: input.homeLocationId ?? null,
        extraLocationIds,
      })
      .returning();
    if (!row) throw new Error("The account was not saved");
    user = row;
  } catch (err) {
    // Do not leave a login behind without a tracker profile.
    await deleteAuthUser(authId).catch(() => undefined);
    if (isUniqueViolation(err)) {
      throw new ValidationError(
        dbErrorInfo(err)?.constraint === "users_email_unique" ? EMAIL_TAKEN : `Staff ID ${input.staffId} already has an account`,
      );
    }
    throw err;
  }

  let emailed = false;
  if (opts.loginUrl) {
    const result = await sendMail(
      welcomeMail({ to: input.email, name: input.name, staffId: input.staffId, password: temporaryPassword, loginUrl: opts.loginUrl }),
    );
    emailed = result.sent;
  }
  return { user, temporaryPassword, emailed };
}

export async function updateUser(input: UserUpdateInput, actorId: string, conn: DbOrTx = db()) {
  const [current] = await conn.select().from(users).where(eq(users.id, input.id));
  if (!current) throw new NotFoundError("User");
  await assertActiveLocation(conn, input.homeLocationId);
  const extraLocationIds = await cleanExtraLocations(conn, input.extraLocationIds, input.homeLocationId);
  await assertRoleExists(conn, input.role);
  if (input.email) await assertEmailFree(conn, input.email, input.id);

  if (current.role !== input.role) {
    if (current.id === actorId) throw new ValidationError("You cannot change your own role");
    if (current.active && (await isLockedRole(conn, current.role)) && !(await anotherActiveAdminExists(conn, current.id))) {
      throw new ValidationError("This is the only active admin, so their role cannot be changed");
    }
  }

  const [row] = await conn
    .update(users)
    .set({
      name: input.name,
      // Left out (not cleared) when the form sent none, so saving a person made before email existed keeps working.
      ...(input.email ? { email: input.email } : {}),
      role: input.role,
      homeLocationId: input.homeLocationId ?? null,
      extraLocationIds,
    })
    .where(eq(users.id, input.id))
    .returning();
  forgetSession(input.id);
  return row;
}

/** Deactivating blocks login at once: every request re-checks `active`. History is kept. */
export async function setUserActive(id: string, active: boolean, actorId: string, conn: DbOrTx = db()) {
  const [current] = await conn.select().from(users).where(eq(users.id, id));
  if (!current) throw new NotFoundError("User");
  if (!active) {
    if (current.id === actorId) throw new ValidationError("You cannot deactivate your own account");
    if (current.active && (await isLockedRole(conn, current.role)) && !(await anotherActiveAdminExists(conn, current.id))) {
      throw new ValidationError("This is the only active admin and cannot be deactivated");
    }
  }
  await conn.update(users).set({ active }).where(eq(users.id, id));
  forgetSession(id);
}

export async function resetUserPassword(id: string, password: string, conn: DbOrTx = db()) {
  const [current] = await conn.select({ id: users.id }).from(users).where(eq(users.id, id));
  if (!current) throw new NotFoundError("User");
  await setAuthPassword(id, password);
}

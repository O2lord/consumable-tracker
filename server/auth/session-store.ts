import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, inArray, isNull, lt, sql } from "drizzle-orm";
import { db } from "../db/client";
import { sessions, users } from "../db/schema";
import { env } from "../env";
import { staffIdKey } from "../../lib/staff-id";
import { hashPassword, verifyPassword } from "./password";
import { clearLoginAttempts, takeLoginAttempt } from "./rate-limit";
import type { DbOrTx } from "../audit/events";

// The database side of login: checking passwords and keeping sessions. No cookies or Next.js here (see session.ts).
// A token is 32 random bytes handed to the browser or extension; only its SHA-256 hash is stored.

export type SessionKind = (typeof sessions.$inferSelect)["kind"];

/** A rotated extension refresh token still works this long, so two requests at once do not sign the person out. */
export const REFRESH_REUSE_SECONDS = 10;
/** A "Keep me logged in" session is pushed forward once it has been this long since the last push. */
const SLIDE_AFTER_MS = 60 * 60_000;

export function sessionLifetime(kind: SessionKind): number {
  const e = env();
  return {
    WEB: e.SESSION_TTL_SECONDS,
    WEB_REMEMBER: e.SESSION_REMEMBER_TTL_SECONDS,
    EXT_ACCESS: e.EXT_ACCESS_TTL_SECONDS,
    EXT_REFRESH: e.EXT_REFRESH_TTL_SECONDS,
  }[kind];
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function createSession(userId: string, kind: SessionKind, conn: DbOrTx = db()) {
  const token = randomBytes(32).toString("base64url");
  const expiresIn = sessionLifetime(kind);
  // Tidy up as we go: this person's dead rows are of no further use.
  await conn.delete(sessions).where(and(eq(sessions.userId, userId), lt(sessions.expiresAt, new Date())));
  await conn
    .insert(sessions)
    .values({ userId, kind, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + expiresIn * 1000) });
  return { token, expiresIn };
}

/** The live session for this token, if it is one of the kinds asked for. */
export async function findSession(token: string, kinds: SessionKind[], conn: DbOrTx = db()) {
  const [row] = await conn
    .select({ id: sessions.id, userId: sessions.userId, kind: sessions.kind, expiresAt: sessions.expiresAt })
    .from(sessions)
    .where(
      and(
        eq(sessions.tokenHash, hashToken(token)),
        inArray(sessions.kind, kinds),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, new Date()),
      ),
    );
  return row ?? null;
}

/** Keeps a "Keep me logged in" session alive while it is being used. Returns its expiry after the call. */
export async function slideSession(
  found: { id: string; expiresAt: Date },
  conn: DbOrTx = db(),
): Promise<Date> {
  const full = sessionLifetime("WEB_REMEMBER") * 1000;
  if (found.expiresAt.getTime() - Date.now() > full - SLIDE_AFTER_MS) return found.expiresAt;
  const expiresAt = new Date(Date.now() + full);
  await conn.update(sessions).set({ expiresAt }).where(and(eq(sessions.id, found.id), isNull(sessions.revokedAt)));
  return expiresAt;
}

/**
 * Uses up an extension refresh token and returns whose it was, or null if it is dead. The caller issues the new pair.
 * The old token is not killed at once but cut down to REFRESH_REUSE_SECONDS.
 */
export async function rotateRefreshToken(token: string, conn: DbOrTx = db()): Promise<string | null> {
  const found = await findSession(token, ["EXT_REFRESH"], conn);
  if (!found) return null;
  const cutOff = new Date(Date.now() + REFRESH_REUSE_SECONDS * 1000);
  if (found.expiresAt > cutOff) {
    await conn.update(sessions).set({ expiresAt: cutOff }).where(eq(sessions.id, found.id));
  }
  return found.userId;
}

export async function revokeSession(token: string, conn: DbOrTx = db()): Promise<void> {
  await conn.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.tokenHash, hashToken(token)));
}

/** Signs a person out everywhere. */
export async function revokeUserSessions(userId: string, conn: DbOrTx = db()): Promise<void> {
  await conn.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
}

/** Stores a new password and signs the person out everywhere. */
export async function setUserPassword(userId: string, password: string, conn: DbOrTx = db()): Promise<void> {
  const passwordHash = await hashPassword(password);
  const staffId = await conn.transaction(async (tx) => {
    const [row] = await tx.update(users).set({ passwordHash }).where(eq(users.id, userId)).returning({ staffId: users.staffId });
    if (!row) throw new Error("The password was not saved: no such account");
    await revokeUserSessions(userId, tx);
    return row.staffId;
  });
  clearLoginAttempts(staffIdKey(staffId));
}

export type CredentialCheck = { status: "ok"; userId: string } | { status: "bad" | "inactive" | "limited" };

export async function checkCredentials(staffIdInput: string, password: string, conn: DbOrTx = db()): Promise<CredentialCheck> {
  const key = staffIdKey(staffIdInput);
  if (!key || !password) return { status: "bad" };
  if (!takeLoginAttempt(key)) return { status: "limited" };

  const [user] = await conn
    .select({ id: users.id, passwordHash: users.passwordHash, active: users.active })
    .from(users)
    .where(sql`btrim(regexp_replace(lower(${users.staffId}), '[^a-z0-9]+', '.', 'g'), '.') = ${key}`);
  // Checked even when there is no such person, so both take as long.
  const matches = await verifyPassword(password, user?.passwordHash);
  if (!user || !matches) return { status: "bad" };
  clearLoginAttempts(key);
  // Only said to someone who knows the password.
  return user.active ? { status: "ok", userId: user.id } : { status: "inactive" };
}

import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, gt, isNull } from "drizzle-orm";
import { db } from "../db/client";
import { passwordResetTokens, users } from "../db/schema";
import { ValidationError } from "../domain/errors";
import { setUserPassword } from "../auth/session-store";
import { forgetSession } from "../auth/session";
import { passwordResetMail } from "../mail/templates";
import type { Mail } from "../mail/mailer";
import { normalizeStaffId } from "../../lib/staff-id";
import type { DbOrTx } from "../audit/events";

// "Forgot password": a person gives their staff ID, a one-time link is emailed to the address on their account, and
// the link opens a page where they choose a new password.
//
//   * Only a SHA-256 hash of the token is stored, so a copy of the table cannot be used to reset anyone.
//   * A link works once and expires after RESET_TOKEN_MINUTES. Asking again cancels any earlier link.
//   * Whether a staff ID exists, is active or has an email is never revealed to the person asking: the caller shows the
//     same reply every time.

export const RESET_TOKEN_MINUTES = 30;
/** Asking again within this many seconds sends nothing new, so the form cannot be used to flood someone's inbox. */
const COOLDOWN_SECONDS = 60;

const INVALID_LINK = "This link has expired or has already been used. Ask for a new one on the sign-in page.";

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Starts a reset: stores a fresh token and returns the email to send, or null when nothing should be sent (no such
 * staff ID, inactive account, no email on file, a link was sent a moment ago, or no public address is known).
 * It does not send: the caller sends after the reply is given, so the reply takes as long for an unknown staff ID
 * as for a real one.
 */
export async function createPasswordResetMail(
  staffIdInput: string,
  baseUrl: string | null,
  conn: DbOrTx = db(),
): Promise<Mail | null> {
  const staffId = normalizeStaffId(staffIdInput);
  if (!staffId) return null;

  const [user] = await conn
    .select({ id: users.id, name: users.name, email: users.email, active: users.active })
    .from(users)
    .where(eq(users.staffId, staffId));
  if (!user || !user.active || !user.email) return null;
  if (!baseUrl) return null;

  const [latest] = await conn
    .select({ createdAt: passwordResetTokens.createdAt })
    .from(passwordResetTokens)
    .where(eq(passwordResetTokens.userId, user.id))
    .orderBy(desc(passwordResetTokens.createdAt))
    .limit(1);
  if (latest && Date.now() - latest.createdAt.getTime() < COOLDOWN_SECONDS * 1000) return null;

  const token = randomBytes(32).toString("base64url");
  // Any link sent earlier stops working: only the newest one is valid.
  await conn
    .update(passwordResetTokens)
    .set({ usedAt: new Date() })
    .where(and(eq(passwordResetTokens.userId, user.id), isNull(passwordResetTokens.usedAt)));
  await conn.insert(passwordResetTokens).values({
    userId: user.id,
    tokenHash: hashToken(token),
    expiresAt: new Date(Date.now() + RESET_TOKEN_MINUTES * 60_000),
  });

  return passwordResetMail({
    to: user.email,
    name: user.name,
    resetUrl: `${baseUrl}/reset-password?token=${encodeURIComponent(token)}`,
    minutes: RESET_TOKEN_MINUTES,
  });
}

/** True when the token is real, unused and not expired, for an active account. Lets the page say so before asking for a password. */
export async function isResetTokenValid(token: string, conn: DbOrTx = db()): Promise<boolean> {
  if (!token) return false;
  const [row] = await conn
    .select({ id: passwordResetTokens.id })
    .from(passwordResetTokens)
    .innerJoin(users, eq(users.id, passwordResetTokens.userId))
    .where(
      and(
        eq(passwordResetTokens.tokenHash, hashToken(token)),
        isNull(passwordResetTokens.usedAt),
        gt(passwordResetTokens.expiresAt, new Date()),
        eq(users.active, true),
      ),
    );
  return Boolean(row);
}

/** Sets the new password for whoever the link was sent to, and uses the link up. Throws a ValidationError for a dead link. */
export async function resetPasswordWithToken(token: string, password: string, conn: DbOrTx = db()): Promise<void> {
  const [row] = await conn
    .select({ id: passwordResetTokens.id, userId: passwordResetTokens.userId })
    .from(passwordResetTokens)
    .innerJoin(users, eq(users.id, passwordResetTokens.userId))
    .where(
      and(
        eq(passwordResetTokens.tokenHash, hashToken(token)),
        isNull(passwordResetTokens.usedAt),
        gt(passwordResetTokens.expiresAt, new Date()),
        eq(users.active, true),
      ),
    );
  if (!row) throw new ValidationError(INVALID_LINK);

  // Claim the link first. Two people (or two clicks) cannot both use it: only one update finds it still unused.
  const claimed = await conn
    .update(passwordResetTokens)
    .set({ usedAt: new Date() })
    .where(and(eq(passwordResetTokens.id, row.id), isNull(passwordResetTokens.usedAt)))
    .returning({ id: passwordResetTokens.id });
  if (claimed.length === 0) throw new ValidationError(INVALID_LINK);

  try {
    // Also signs the person out everywhere.
    await setUserPassword(row.userId, password, conn);
  } catch (err) {
    // The password was not changed, so give the link back to try again.
    await conn.update(passwordResetTokens).set({ usedAt: null }).where(eq(passwordResetTokens.id, row.id));
    throw err;
  }

  // Cancel anything else outstanding for this person, and make this server notice the change at once.
  await conn
    .update(passwordResetTokens)
    .set({ usedAt: new Date() })
    .where(and(eq(passwordResetTokens.userId, row.userId), isNull(passwordResetTokens.usedAt)));
  forgetSession(row.userId);
}

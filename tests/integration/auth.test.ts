import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";
import type { Tx } from "../../server/audit/events";
import { db, sql as pg } from "../../server/db/client";
import { sessions, users } from "../../server/db/schema";
import { checkCredentials, createSession, findSession, hashToken, rotateRefreshToken } from "../../server/auth/session-store";
import { createPasswordResetMail, resetPasswordWithToken } from "../../server/services/password-reset.service";
import { resetUserPassword, setUserActive } from "../../server/services/users.service";

// The cookie side of sessions needs a Next.js request; the services only use this one function from it.
vi.mock("../../server/auth/session", () => ({ forgetSession: vi.fn() }));

// Always rolled back. Skipped when DATABASE_URL is not set.
const hasDb = Boolean(process.env.DATABASE_URL);

class Rollback extends Error {}

async function inRollback(fn: (tx: Tx) => Promise<void>) {
  try {
    await db().transaction(async (tx) => {
      await fn(tx);
      throw new Rollback();
    });
  } catch (e) {
    if (!(e instanceof Rollback)) throw e;
  }
}

async function person(tx: Tx) {
  const tag = randomUUID().slice(0, 8).toUpperCase();
  const staffId = `T/AUTH/${tag}`;
  const [row] = await tx
    .insert(users)
    .values({ staffId, name: "Test Person", email: `${tag}@example.test`, role: "STORE_KEEPER" })
    .returning();
  // Gives the person a password the same way an admin reset does.
  await resetUserPassword(row.id, "first-password", tx);
  return { id: row.id, staffId };
}

async function signedInEverywhere(tx: Tx, userId: string) {
  const web = await createSession(userId, "WEB_REMEMBER", tx);
  const ext = await createSession(userId, "EXT_REFRESH", tx);
  return async () =>
    Boolean(await findSession(web.token, ["WEB_REMEMBER"], tx)) || Boolean(await findSession(ext.token, ["EXT_REFRESH"], tx));
}

afterAll(async () => {
  if (hasDb) await pg().end();
});

describe.skipIf(!hasDb)("own auth", () => {
  it("checks the password, whatever the punctuation of the staff ID", async () => {
    await inRollback(async (tx) => {
      const p = await person(tx);
      const dotted = p.staffId.toLowerCase().replaceAll("/", ".");
      expect(await checkCredentials(dotted, "first-password", tx)).toEqual({ status: "ok", userId: p.id });
      expect(await checkCredentials(p.staffId, "wrong-password", tx)).toEqual({ status: "bad" });
    });
  });

  it("stores only a hash of the token, and ignores other kinds and expired sessions", async () => {
    await inRollback(async (tx) => {
      const p = await person(tx);
      const { token } = await createSession(p.id, "WEB", tx);
      const [row] = await tx.select().from(sessions).where(eq(sessions.userId, p.id));
      expect(row.tokenHash).toBe(hashToken(token));
      expect(await findSession(token, ["EXT_ACCESS"], tx)).toBeNull();
      expect(await findSession(token, ["WEB"], tx)).not.toBeNull();
      await tx.update(sessions).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(sessions.id, row.id));
      expect(await findSession(token, ["WEB"], tx)).toBeNull();
    });
  });

  it("disabling an account revokes its sessions, and enabling does not bring them back", async () => {
    await inRollback(async (tx) => {
      const p = await person(tx);
      const alive = await signedInEverywhere(tx, p.id);
      await setUserActive(p.id, false, randomUUID(), tx);
      expect(await alive()).toBe(false);
      expect(await checkCredentials(p.staffId, "first-password", tx)).toEqual({ status: "inactive" });
      await setUserActive(p.id, true, randomUUID(), tx);
      expect(await alive()).toBe(false);
    });
  });

  it("an admin password reset revokes sessions and replaces the password", async () => {
    await inRollback(async (tx) => {
      const p = await person(tx);
      const alive = await signedInEverywhere(tx, p.id);
      await resetUserPassword(p.id, "second-password", tx);
      expect(await alive()).toBe(false);
      expect(await checkCredentials(p.staffId, "first-password", tx)).toEqual({ status: "bad" });
      expect(await checkCredentials(p.staffId, "second-password", tx)).toEqual({ status: "ok", userId: p.id });
    });
  });

  it("a Forgot password link does the same", async () => {
    await inRollback(async (tx) => {
      const p = await person(tx);
      const alive = await signedInEverywhere(tx, p.id);
      const mail = await createPasswordResetMail(p.staffId, "http://localhost:3000", tx);
      const token = JSON.stringify(mail).match(/reset-password\?token=([A-Za-z0-9_-]+)/)?.[1];
      expect(token).toBeTruthy();
      await resetPasswordWithToken(token!, "third-password", tx);
      expect(await alive()).toBe(false);
      expect(await checkCredentials(p.staffId, "third-password", tx)).toEqual({ status: "ok", userId: p.id });
    });
  });

  it("a used refresh token stops working after a short overlap", async () => {
    await inRollback(async (tx) => {
      const p = await person(tx);
      const { token } = await createSession(p.id, "EXT_REFRESH", tx);
      expect(await rotateRefreshToken(token, tx)).toBe(p.id);
      const found = await findSession(token, ["EXT_REFRESH"], tx);
      expect(found!.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 10_000);
    });
  });
});

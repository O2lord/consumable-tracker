import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "../../server/auth/password";
import { clearLoginAttempts, LOGIN_MAX_ATTEMPTS, LOGIN_WINDOW_MS, takeLoginAttempt } from "../../server/auth/rate-limit";
import { parseEnv } from "../../server/env-schema";
import { staffIdKey } from "../../lib/staff-id";

describe("password hashing", () => {
  it("accepts the right password only, and salts each hash", async () => {
    const stored = await hashPassword("correct horse");
    expect(stored).not.toContain("correct horse");
    expect(await verifyPassword("correct horse", stored)).toBe(true);
    expect(await verifyPassword("Correct horse", stored)).toBe(false);
    expect(await hashPassword("correct horse")).not.toBe(stored);
  });

  it("refuses when no password is stored", async () => {
    expect(await verifyPassword("anything", null)).toBe(false);
    expect(await verifyPassword("anything", "not-a-hash")).toBe(false);
  });
});

describe("login rate limit", () => {
  it("stops after the limit, and opens again after the window or a clear", () => {
    const key = "rate.limit.test";
    const now = 1_000_000;
    for (let i = 0; i < LOGIN_MAX_ATTEMPTS; i++) expect(takeLoginAttempt(key, now)).toBe(true);
    expect(takeLoginAttempt(key, now)).toBe(false);
    expect(takeLoginAttempt(key, now + LOGIN_WINDOW_MS)).toBe(true);
    for (let i = 0; i < LOGIN_MAX_ATTEMPTS; i++) takeLoginAttempt(key, now + LOGIN_WINDOW_MS);
    clearLoginAttempts(key);
    expect(takeLoginAttempt(key, now + LOGIN_WINDOW_MS)).toBe(true);
  });
});

describe("session lifetimes", () => {
  it("default to 1 hour, or 30 days with Keep me logged in", () => {
    const env = parseEnv({ DATABASE_URL: "postgresql://x" });
    expect(env.SESSION_TTL_SECONDS).toBe(3600);
    expect(env.SESSION_REMEMBER_TTL_SECONDS).toBe(2_592_000);
    expect(env.EXT_ACCESS_TTL_SECONDS).toBe(3600);
    expect(env.EXT_REFRESH_TTL_SECONDS).toBe(2_592_000);
  });
});

describe("staffIdKey", () => {
  it("ignores letter case and punctuation", () => {
    expect(staffIdKey(" UATH/STF/001 ")).toBe("uath.stf.001");
    expect(staffIdKey("uath.stf.001")).toBe("uath.stf.001");
    expect(staffIdKey("//")).toBe("");
  });
});

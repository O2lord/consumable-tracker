// Password hashing with node:crypto scrypt. No "server-only" import: scripts/bootstrap-admin.ts uses this too.
// Stored as scrypt$N$r$p$salt$hash, so the cost can be raised later without breaking existing passwords.

import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

const N = 2 ** 15;
const R = 8;
const P = 1;
const KEY_BYTES = 64;

function derive(password: string, salt: Buffer, n: number, r: number, p: number, length: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // Node's default memory limit (32 MB) is just too small for N = 2^15, r = 8.
    scrypt(password, salt, length, { N: n, r, p, maxmem: 256 * n * r }, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, N, R, P, KEY_BYTES);
  return ["scrypt", N, R, P, salt.toString("base64url"), key.toString("base64url")].join("$");
}

/**
 * True when the password matches the stored hash. With nothing stored (no such person, or no password set) it still
 * does the same work and returns false, so the time taken does not show which staff IDs exist.
 */
export async function verifyPassword(password: string, stored: string | null | undefined): Promise<boolean> {
  const [scheme, n, r, p, salt, hash] = (stored ?? "").split("$");
  if (scheme !== "scrypt" || !n || !r || !p || !salt || !hash) {
    await derive(password, Buffer.alloc(16), N, R, P, KEY_BYTES);
    return false;
  }
  const expected = Buffer.from(hash, "base64url");
  const actual = await derive(password, Buffer.from(salt, "base64url"), Number(n), Number(r), Number(p), expected.length);
  return timingSafeEqual(actual, expected);
}

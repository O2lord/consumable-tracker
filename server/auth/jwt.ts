import "server-only";
import { createHmac, createPublicKey, timingSafeEqual, verify, type JsonWebKey, type KeyObject } from "node:crypto";

// Checks a Supabase access token on this server, without asking Supabase Auth. Asking costs a full round trip to the
// Supabase region (Ireland) on every request that misses the short session cache in session.ts, so doing the check here
// removes that trip.
//
// This only ever says "yes, this token is genuine and not expired". Anything else (an algorithm it does not know, a
// missing secret, a key it cannot fetch, a bad signature) returns null, and the caller then asks Supabase Auth exactly as
// before. So a wrong guess here can slow a request down but can never let someone in or lock someone out.
//
// What is not noticed: a token that Supabase has revoked (for example after "sign out everywhere") stays valid here until
// its own expiry (one hour by default). The tracker still reads the person's row on every cache miss, so a deactivated
// account or a changed role is noticed as before.

type Jwk = JsonWebKey & { kid?: string };
type Header = { alg?: string; kid?: string };
type Claims = { sub?: string; exp?: number; role?: string };

/** How soon a second fetch of the public keys may be made when a token names a key that is not known yet. */
const JWKS_REFETCH_MS = 60_000;
const JWKS_TIMEOUT_MS = 4000;

type JwksState = { keys: Map<string, KeyObject>; fetchedAt: number; inflight?: Promise<void> };
// Kept on globalThis so a hot reload in development does not empty it.
const globalJwks = globalThis as typeof globalThis & { __ctJwks?: JwksState };
const jwks: JwksState = (globalJwks.__ctJwks ??= { keys: new Map<string, KeyObject>(), fetchedAt: 0 });

/** Fetches the project's public signing keys (asymmetric keys: ES256 or RS256). One fetch at a time. */
function loadJwks(baseUrl: string): Promise<void> {
  if (jwks.inflight) return jwks.inflight;
  jwks.inflight = (async () => {
    try {
      const res = await fetch(`${baseUrl}/auth/v1/.well-known/jwks.json`, {
        cache: "no-store",
        signal: AbortSignal.timeout(JWKS_TIMEOUT_MS),
      });
      if (!res.ok) return;
      const body = (await res.json()) as { keys?: Jwk[] };
      const next = new Map<string, KeyObject>();
      for (const jwk of body.keys ?? []) {
        if (typeof jwk.kid !== "string") continue;
        try {
          next.set(jwk.kid, createPublicKey({ key: jwk, format: "jwk" }));
        } catch {
          // A key this runtime cannot read: skip it, tokens signed with it go to Supabase Auth instead.
        }
      }
      jwks.keys = next;
    } catch {
      // Network trouble: the caller falls back to Supabase Auth.
    } finally {
      jwks.fetchedAt = Date.now();
      jwks.inflight = undefined;
    }
  })();
  return jwks.inflight;
}

async function publicKeyFor(kid: string, baseUrl: string): Promise<KeyObject | null> {
  let key = jwks.keys.get(kid);
  if (!key && Date.now() - jwks.fetchedAt > JWKS_REFETCH_MS) {
    await loadJwks(baseUrl);
    key = jwks.keys.get(kid);
  }
  return key ?? null;
}

function decodeJson<T>(part: string): T | null {
  try {
    return JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as T;
  } catch {
    return null;
  }
}

/**
 * The user id inside `token` when its signature is valid and it has not expired, otherwise null.
 * `baseUrl` is the Supabase project address (public keys are read from it); `hmacSecret` is the project's legacy JWT
 * secret, only needed when the project still signs with HS256.
 */
export async function verifyAccessTokenLocally(
  token: string,
  baseUrl: string,
  hmacSecret?: string,
): Promise<{ userId: string } | null> {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [headerPart, payloadPart, signaturePart] = parts as [string, string, string];
  const header = decodeJson<Header>(headerPart);
  const claims = decodeJson<Claims>(payloadPart);
  if (!header || !claims) return null;
  if (typeof claims.sub !== "string" || typeof claims.exp !== "number" || claims.exp * 1000 <= Date.now()) return null;
  if (claims.role !== "authenticated") return null;

  const signed = Buffer.from(`${headerPart}.${payloadPart}`);
  const signature = Buffer.from(signaturePart, "base64url");

  let valid = false;
  if (header.alg === "HS256") {
    if (!hmacSecret) return null;
    const expected = createHmac("sha256", hmacSecret).update(signed).digest();
    valid = expected.length === signature.length && timingSafeEqual(expected, signature);
  } else if (header.alg === "ES256" || header.alg === "RS256") {
    if (!header.kid) return null;
    const key = await publicKeyFor(header.kid, baseUrl);
    if (!key) return null;
    try {
      valid =
        header.alg === "ES256"
          ? verify("sha256", signed, { key, dsaEncoding: "ieee-p1363" }, signature)
          : verify("sha256", signed, key, signature);
    } catch {
      return null;
    }
  } else {
    return null;
  }
  return valid ? { userId: claims.sub } : null;
}

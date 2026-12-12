import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { eq, sql } from "drizzle-orm";
import { env } from "../env";
import { db, resetSql } from "../db/client";
import { locations, roles, users } from "../db/schema";
import type { UserRole } from "../domain/types";
import { staffIdToEmail, normalizeStaffId } from "../../lib/staff-id";
import { ADMIN_PERMISSIONS, can, canWorkAtAnyLocation, registerRole, type Permission } from "./permissions";
import { verifyAccessTokenLocally } from "./jwt";

// Session handling on top of Supabase Auth (GoTrue), using its REST API directly.
// Staff log in with their staff ID; it maps to a synthetic email (lib/staff-id.ts).
// The access token lives in an httpOnly cookie and is checked with Supabase on each request,
// then matched to the tracker's own `users` row for role and active status.
//
// Limitation: there is no silent token refresh yet. When the access token expires
// (Supabase default: 1 hour, see Project Settings > JWT), staff log in again.

const ACCESS_COOKIE = "ct-access";
// Only set when the person ticks "Keep me logged in". proxy.ts trades it for a new access token when the
// access cookie has expired, so the person stays signed in for REMEMBER_DAYS without typing the password.
const REFRESH_COOKIE = "ct-refresh";
const REMEMBER_DAYS = 30;

/**
 * How long to wait for each Supabase Auth attempt, and how many attempts to make. A connection that stalls while
 * opening is abandoned early and retried on a fresh one, which rides out a flaky network far better than waiting
 * out one long attempt. A real outage still fails after about AUTH_ATTEMPTS * AUTH_ATTEMPT_TIMEOUT_MS.
 */
const AUTH_ATTEMPT_TIMEOUT_MS = 6000;
const AUTH_ATTEMPTS = 3;

/**
 * Short-lived memory of sessions that were just verified, keyed by access token. Without it every request pays two
 * round trips to Ireland (Supabase Auth, then the profile query) before it does any work. With it, a person who is
 * clicking or scanning pays them at most once per SESSION_CACHE_TTL_MS.
 *
 * Trade-off: for up to that long, a deactivated account, an edited role or a changed work location is not noticed
 * by this server process. Signing out clears the entry at once, and so does `forgetSession` (call it after an
 * admin changes a user or role if the change must apply immediately). The token is held in memory only.
 */
const SESSION_CACHE_TTL_MS = 30_000;
const SESSION_CACHE_MAX = 500;

/**
 * Outage fallback. When Supabase Auth or the database cannot be reached, a session that was verified within this
 * long is trusted instead of failing the page, so a flaky network does not lock staff out mid-shift. It is only
 * used when the check itself cannot be made: while the servers answer, every session older than
 * SESSION_CACHE_TTL_MS is verified afresh as before. The cost is that during an outage a deactivated account or an
 * edited role is not noticed for up to this long. The access token's own expiry is still honoured.
 */
const SESSION_STALE_GRACE_MS = 5 * 60_000;

type CachedSession = { session: Session; expires: number; verifiedAt: number };
// Kept on globalThis so a hot reload in development does not empty it.
const globalCache = globalThis as typeof globalThis & { __ctSessionCache?: Map<string, CachedSession> };
const sessionCache = (globalCache.__ctSessionCache ??= new Map<string, CachedSession>());

function cachedSession(token: string): Session | null {
  const hit = sessionCache.get(token);
  if (!hit) return null;
  if (hit.expires > Date.now()) return hit.session;
  // Past the fresh window but kept for the outage fallback, until the grace period ends too.
  if (Date.now() - hit.verifiedAt > SESSION_STALE_GRACE_MS) sessionCache.delete(token);
  return null;
}

/** True when the access token's `exp` has passed, or it cannot be read. Not a verification, only a sanity check. */
function tokenExpired(token: string): boolean {
  try {
    const payload = token.split(".")[1];
    if (!payload) return true;
    const { exp } = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { exp?: number };
    return typeof exp === "number" && exp * 1000 <= Date.now();
  } catch {
    return true;
  }
}

/** A session verified within the grace period, for use only when Supabase cannot be reached. */
function staleSession(token: string): Session | null {
  const hit = sessionCache.get(token);
  if (!hit) return null;
  if (Date.now() - hit.verifiedAt > SESSION_STALE_GRACE_MS || tokenExpired(token)) {
    sessionCache.delete(token);
    return null;
  }
  return hit.session;
}

function rememberSession(token: string, session: Session) {
  if (sessionCache.size >= SESSION_CACHE_MAX) {
    const now = Date.now();
    for (const [key, value] of sessionCache) if (now - value.verifiedAt > SESSION_STALE_GRACE_MS) sessionCache.delete(key);
    // Still full of live entries: drop the oldest.
    if (sessionCache.size >= SESSION_CACHE_MAX) {
      const oldest = sessionCache.keys().next().value;
      if (oldest !== undefined) sessionCache.delete(oldest);
    }
  }
  const now = Date.now();
  sessionCache.set(token, { session, expires: now + SESSION_CACHE_TTL_MS, verifiedAt: now });
}

/** Drops every remembered session, so the next request of each person is checked afresh. */
export function forgetSession(userId?: string) {
  if (!userId) {
    sessionCache.clear();
    return;
  }
  for (const [key, value] of sessionCache) if (value.session.userId === userId) sessionCache.delete(key);
}

/**
 * Patches what is remembered for a person after they switch work location, instead of forgetting it. The new location
 * is already checked and saved, so the next request can use it without asking Supabase Auth and the database for the
 * same session again (two trips to Ireland). Freshness windows are left as they were.
 */
export function updateCachedWorkLocation(userId: string, workLocationId: string) {
  for (const [key, value] of sessionCache) {
    if (value.session.userId !== userId) continue;
    // Someone who cannot work anywhere has no separate "home" to keep: both follow the switch (see toRestrictedSession).
    const moved = canWorkAtAnyLocation(value.session.role)
      ? { workLocationId }
      : { workLocationId, homeLocationId: workLocationId };
    sessionCache.set(key, { ...value, session: { ...value.session, ...moved } });
  }
}

/** fetch with a per-attempt timeout and retries on network errors (not on HTTP error responses). */
async function fetchAuth(input: string, init: Omit<RequestInit, "signal">, attempts = AUTH_ATTEMPTS): Promise<Response> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await fetch(input, { ...init, signal: AbortSignal.timeout(AUTH_ATTEMPT_TIMEOUT_MS) });
    } catch (err) {
      // Next.js rejects fetches that are still running when a prerender ends. That is not a network fault, so
      // retrying is pointless and only floods the log. getSession waits for a real request (connection()) before
      // it gets here, so this should not happen; if it does, fail at once instead of retrying.
      if (err instanceof Error && err.message.includes("prerender")) throw err;
      lastErr = err;
      if (attempt < attempts) console.warn(`[auth] attempt ${attempt}/${attempts} failed, retrying`);
    }
  }
  throw lastErr;
}

/**
 * The user only ever sees a generic message, so log the real reason (ECONNREFUSED, ENOTFOUND, ETIMEDOUT,
 * a TimeoutError from AbortSignal, a bad DB connection string...) on the server where it can be diagnosed.
 * Node's fetch hides the useful code in `err.cause`.
 */
function logUnreachable(context: string, err: unknown, target?: string) {
  const cause = err instanceof Error ? (err as Error & { cause?: unknown }).cause : undefined;
  console.error(`[auth] ${context}${target ? ` (${target})` : ""}`, {
    name: err instanceof Error ? err.name : typeof err,
    message: err instanceof Error ? err.message : String(err),
    code: (err as { code?: string } | null)?.code,
    cause,
  });
}

/** Thrown when Supabase Auth or the database cannot be reached. Not the same as "not signed in". */
export class ServiceUnavailableError extends Error {
  constructor(message = "Cannot reach the server. Check your connection and try again.") {
    super(message);
    this.name = "ServiceUnavailableError";
  }
}

export interface Session {
  userId: string;
  staffId: string;
  name: string;
  /** The role's code, for example DISTRIBUTOR. Stable; what the permission checks use. */
  role: UserRole;
  /** The role's name as admins have written it, for showing to people. */
  roleName: string;
  /**
   * Where the person belongs, and what several checks (receiving, requests, access to a page) compare against. For a
   * role that can work at any location it is their real home location. For anyone else it is the location they are
   * working at right now: their home location, or another of their assigned locations once they have switched to it
   * in the app bar. That way every "own location only" check follows the switch without being changed.
   */
  homeLocationId: string | null;
  /**
   * Where the person is working right now. For someone who may work at any location it is the one they chose in
   * the app bar, as long as that location is still active; otherwise, and for everyone else, it is their home
   * location (for a person with several assigned locations, the one they switched to). Issue, Return, Void, Used for
   * test, Stock and the Chrome extension all work at this location.
   */
  workLocationId: string | null;
  /**
   * For someone who cannot work at any location but has been given several: every location they may switch between
   * (home first). Empty for everyone else, who have nothing to switch.
   */
  locationChoices: string[];
}

function authConfig() {
  const { SUPABASE_URL, SUPABASE_ANON_KEY } = env();
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    throw new Error("SUPABASE_URL and SUPABASE_ANON_KEY must be set to use login.");
  }
  return { url: SUPABASE_URL.replace(/\/$/, ""), apikey: SUPABASE_ANON_KEY };
}

export type SignInResult = { ok: true; role: string } | { ok: false; message: string };

const BAD_CREDENTIALS: SignInResult = { ok: false, message: "Staff ID or password is incorrect." };
const BAD_CREDENTIALS_MESSAGE = "Staff ID or password is incorrect.";

/** Verifies the staff ID and password with Supabase Auth and starts a session. Call from a server action. */
export async function signIn(staffIdInput: string, password: string, remember = false): Promise<SignInResult> {
  const staffId = normalizeStaffId(staffIdInput);
  if (!staffId || !password) return BAD_CREDENTIALS;

  let email: string;
  try {
    email = staffIdToEmail(staffId);
  } catch {
    return BAD_CREDENTIALS;
  }

  const { url, apikey } = authConfig();
  const UNAVAILABLE: SignInResult = { ok: false, message: "Cannot reach the server. Check your connection and try again." };
  let res: Response;
  const startedAt = Date.now();
  try {
    res = await fetchAuth(`${url}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey },
      body: JSON.stringify({ email, password }),
      cache: "no-store",
    });
    console.info(`[auth] signIn: Supabase responded ${res.status} in ${Date.now() - startedAt}ms`);
  } catch (err) {
    logUnreachable(`signIn: Supabase Auth request failed after ${Date.now() - startedAt}ms`, err, `${url}/auth/v1/token`);
    return UNAVAILABLE;
  }
  if (!res.ok) {
    if (res.status >= 500) return { ok: false, message: "Login is unavailable right now. Try again shortly." };
    return BAD_CREDENTIALS;
  }
  const body = (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    user?: { id?: string };
  };
  if (!body.access_token || !body.user?.id) return BAD_CREDENTIALS;

  // A valid Supabase login is not enough: the person needs an active tracker account.
  let profile: Session | null;
  try {
    profile = await loadProfile(body.user.id);
  } catch (e) {
    if (e instanceof ServiceUnavailableError) return UNAVAILABLE;
    throw e;
  }
  if (!profile) return { ok: false, message: "This account is not active in the tracker." };

  const jar = await cookies();
  jar.set(ACCESS_COOKIE, body.access_token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: body.expires_in ?? 3600,
  });
  if (remember && body.refresh_token) {
    jar.set(REFRESH_COOKIE, body.refresh_token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: REMEMBER_DAYS * 24 * 60 * 60,
    });
  } else {
    jar.delete(REFRESH_COOKIE);
  }
  return { ok: true, role: profile.role };
}

/** How long one profile query may take before the connection is treated as dead. */
const PROFILE_QUERY_TIMEOUT_MS = 8000;
/** The single attempt made when a recently verified session is available as a fallback. */
const PROFILE_QUICK_TIMEOUT_MS = 4000;

/** Rejects if `work` has not finished in `ms`. The work itself is not cancelled; the pool reset below drops its socket. */
function withTimeout<T>(work: PromiseLike<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Database query timed out after ${ms}ms`)), ms);
    Promise.resolve(work).then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

/**
 * Runs the profile query with a time limit. If it stalls or fails (usually a socket the network dropped while
 * idle), the pool is reset and the query is tried once more on a fresh connection.
 */
async function queryProfileResilient(userId: string, quick = false) {
  // `quick` is for a caller that has a recently verified session to fall back on: one shorter attempt, then fail,
  // instead of waiting out two long ones. The pool is still reset so the next request starts on a fresh connection.
  const timeoutMs = quick ? PROFILE_QUICK_TIMEOUT_MS : PROFILE_QUERY_TIMEOUT_MS;
  try {
    return await withTimeout(queryProfile(userId), timeoutMs);
  } catch (err) {
    if (quick) {
      logUnreachable("loadProfile: quick attempt failed", err);
      await resetSql();
      throw err;
    }
    logUnreachable("loadProfile: first attempt failed, retrying on a fresh connection", err);
    await resetSql();
    return await withTimeout(queryProfile(userId), timeoutMs);
  }
}

async function loadProfile(userId: string, quick = false): Promise<Session | null> {
  let rows;
  try {
    rows = await queryProfileResilient(userId, quick);
  } catch (err) {
    logUnreachable("loadProfile: database query failed", err);
    throw new ServiceUnavailableError();
  }
  const [row] = rows;
  if (!row || !row.active) return null;
  return toSession(row);
}

function queryProfile(userId: string) {
  return db()
    .select({
      id: users.id,
      staffId: users.staffId,
      name: users.name,
      role: users.role,
      active: users.active,
      homeLocationId: users.homeLocationId,
      chosenLocationId: users.workLocationId,
      chosenLocationActive: locations.active,
      // The other locations this person was given, only the ones still active, as one comma-separated text so they
      // arrive in the same trip as the rest of the row (an array column would need a second query to check "active").
      activeExtraLocations: sql<string>`coalesce((select string_agg(l.id::text, ',') from consumables.locations l where l.id = any(${users.extraLocationIds}) and l.active), '')`,
      roleName: roles.name,
      rolePermissions: roles.permissions,
      roleLocked: roles.locked,
    })
    .from(users)
    .innerJoin(roles, eq(roles.code, users.role))
    .leftJoin(locations, eq(locations.id, users.workLocationId))
    .where(eq(users.id, userId))
    .limit(1);
}

function toSession(row: Awaited<ReturnType<typeof queryProfile>>[number]): Session {
  // Read on every request, so editing a role takes effect the next time its people load a page.
  // A locked role (Admin) ignores the stored list, so it can never be edited into a lockout.
  registerRole(row.role, row.roleLocked ? ADMIN_PERMISSIONS : row.rolePermissions);
  // The chosen location only counts for someone who may work anywhere (a role change can take that away) and
  // while it is still active (an admin may have switched it off). Otherwise the person is at their home location.
  if (!canWorkAtAnyLocation(row.role)) return toRestrictedSession(row);
  const chosen = row.chosenLocationId && row.chosenLocationActive ? row.chosenLocationId : null;
  return {
    userId: row.id,
    staffId: row.staffId,
    name: row.name,
    role: row.role,
    roleName: row.roleName,
    homeLocationId: row.homeLocationId,
    workLocationId: chosen ?? row.homeLocationId,
    locationChoices: [],
  };
}

/**
 * A role that cannot work at any location works at home, or at one of the other locations an admin gave the person
 * (Admin > Users > "Also works at"). The one they picked in the app bar counts only while it is still one of theirs and
 * active. Both homeLocationId and workLocationId are set to where they are working now, so every check that compares
 * against "their location" follows the switch (see the note on Session.homeLocationId).
 */
function toRestrictedSession(row: Awaited<ReturnType<typeof queryProfile>>[number]): Session {
  const extras = row.activeExtraLocations ? row.activeExtraLocations.split(",") : [];
  const choices = [...new Set([row.homeLocationId, ...extras].filter((id): id is string => Boolean(id)))];
  const chosen = row.chosenLocationId && choices.includes(row.chosenLocationId) ? row.chosenLocationId : null;
  const at = chosen ?? choices[0] ?? null;
  return {
    userId: row.id,
    staffId: row.staffId,
    name: row.name,
    role: row.role,
    roleName: row.roleName,
    homeLocationId: at,
    workLocationId: at,
    locationChoices: choices.length > 1 ? choices : [],
  };
}

/** The signed-in user, or null. Memoised per request. Accepts the cookie, or `Authorization: Bearer` (the Chrome extension). */
export const getSession = cache(async (): Promise<Session | null> => {
  // The session belongs to one request (cookie or bearer token), so it can never be prerendered. Waiting for a
  // real request here stops Next.js trying the Supabase call at build time.
  await connection();
  const bearer = (await headers()).get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  const token = bearer || (await cookies()).get(ACCESS_COOKIE)?.value;
  if (!token) return null;

  const remembered = cachedSession(token);
  if (remembered) return remembered;

  // A session verified a few minutes ago, if there is one. It is only used when the check below cannot be made, and
  // its existence shortens the attempts, because there is something to fall back on.
  const fallback = staleSession(token);
  const useFallback = (reason: string): Session | null => {
    if (!fallback) return null;
    console.warn(`[auth] getSession: ${reason}; using a session verified less than 5 minutes ago`);
    return fallback;
  };

  const { url, apikey } = authConfig();
  // Most tokens can be checked right here (see jwt.ts), which saves a round trip to Supabase Auth. When that cannot
  // decide, Supabase Auth is asked as before.
  let userId: string | undefined = (await verifyAccessTokenLocally(token, url, env().SUPABASE_JWT_SECRET))?.userId;
  if (!userId) {
    let res: Response;
    try {
      res = await fetchAuth(
        `${url}/auth/v1/user`,
        {
          headers: { apikey, Authorization: `Bearer ${token}` },
          cache: "no-store",
        },
        fallback ? 1 : AUTH_ATTEMPTS,
      );
    } catch (err) {
      // Network down, DNS failure or timeout: we could not check, which is not the same as signed out.
      logUnreachable("getSession: Supabase Auth request failed", err, `${url}/auth/v1/user`);
      const used = useFallback("Supabase Auth unreachable");
      if (used) return used;
      throw new ServiceUnavailableError();
    }
    if (res.status >= 500) {
      const used = useFallback(`Supabase Auth answered ${res.status}`);
      if (used) return used;
      throw new ServiceUnavailableError();
    }
    if (!res.ok) {
      // The token was rejected: signed out or expired. Never fall back on that, and forget what was remembered.
      sessionCache.delete(token);
      return null;
    }
    const user = (await res.json()) as { id?: string };
    if (!user.id) return null;
    userId = user.id;
  }

  let session: Session | null;
  try {
    session = await loadProfile(userId, Boolean(fallback));
  } catch (err) {
    if (err instanceof ServiceUnavailableError) {
      const used = useFallback("the database is unreachable");
      if (used) return used;
    }
    throw err;
  }
  if (session) rememberSession(token, session);
  else sessionCache.delete(token);
  return session;
});

/** Ends the session. Call from a server action. */
export async function signOut(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(ACCESS_COOKIE)?.value;
  jar.delete(ACCESS_COOKIE);
  jar.delete(REFRESH_COOKIE);
  if (!token) return;
  sessionCache.delete(token);
  try {
    const { url, apikey } = authConfig();
    await fetch(`${url}/auth/v1/logout`, {
      method: "POST",
      headers: { apikey, Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
  } catch {
    // The cookie is already gone; revoking the token server-side is best effort.
  }
}

export interface TokenSignIn {
  accessToken: string;
  refreshToken: string | null;
  expiresIn: number;
  profile: Session;
}

async function tokenGrant(
  grant: "password" | "refresh_token",
  body: Record<string, string>,
): Promise<{ ok: true; value: TokenSignIn } | { ok: false; message: string; unavailable: boolean }> {
  const { url, apikey } = authConfig();
  const res = await fetch(`${url}/auth/v1/token?grant_type=${grant}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  if (!res.ok) {
    return res.status >= 500
      ? { ok: false, message: "Login is unavailable right now. Try again shortly.", unavailable: true }
      : { ok: false, message: grant === "password" ? BAD_CREDENTIALS_MESSAGE : "Sign in again.", unavailable: false };
  }
  const data = (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    user?: { id?: string };
  };
  if (!data.access_token || !data.user?.id) return { ok: false, message: "Sign in again.", unavailable: false };
  const profile = await loadProfile(data.user.id);
  if (!profile) return { ok: false, message: "This account is not active in the tracker.", unavailable: false };
  return {
    ok: true,
    value: {
      accessToken: data.access_token,
      refreshToken: data.refresh_token ?? null,
      expiresIn: data.expires_in ?? 3600,
      profile,
    },
  };
}

/** Like signIn, but hands the tokens back instead of setting a cookie. For the Chrome extension. */
export async function signInForToken(staffIdInput: string, password: string) {
  const staffId = normalizeStaffId(staffIdInput);
  if (!staffId || !password) return { ok: false as const, message: BAD_CREDENTIALS_MESSAGE, unavailable: false };
  let email: string;
  try {
    email = staffIdToEmail(staffId);
  } catch {
    return { ok: false as const, message: BAD_CREDENTIALS_MESSAGE, unavailable: false };
  }
  return tokenGrant("password", { email, password });
}

/** Trades a refresh token for a new access token, so a shift is not cut off every hour. */
export async function refreshForToken(refreshToken: string) {
  if (!refreshToken) return { ok: false as const, message: "Sign in again.", unavailable: false };
  return tokenGrant("refresh_token", { refresh_token: refreshToken });
}

/** For pages and layouts: the session, or a redirect to the login page. */
export async function requireSession(): Promise<Session> {
  const session = await getSession();
  if (!session) redirect("/login");
  return session;
}

/** For pages, actions and route handlers: the session, if the role may do this. */
export async function requirePermission(permission: Permission): Promise<Session> {
  const session = await requireSession();
  if (!can(session.role, permission)) redirect("/dashboard");
  return session;
}

/** Like requirePermission, but holding any one of the permissions is enough (a read-only permission and the one that edits). */
export async function requireAnyPermission(...permissions: Permission[]): Promise<Session> {
  const session = await requireSession();
  if (!permissions.some((p) => can(session.role, p))) redirect("/dashboard");
  return session;
}

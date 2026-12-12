// The cookie names, shared by proxy.ts and server/auth/session.ts.

export const SESSION_COOKIE = "ct-session";
/** Present only when the person ticked "Keep me logged in". It carries no secret; proxy.ts uses it to renew cookies. */
export const REMEMBER_COOKIE = "ct-remember";

/** The default for SESSION_REMEMBER_TTL_SECONDS: 30 days. */
export const DEFAULT_REMEMBER_TTL_SECONDS = 30 * 24 * 60 * 60;

export function sessionCookieOptions(maxAge: number) {
  return { httpOnly: true, sameSite: "lax" as const, secure: process.env.NODE_ENV === "production", path: "/", maxAge };
}

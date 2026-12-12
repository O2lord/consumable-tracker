import "server-only";
import { headers } from "next/headers";
import { env } from "../env";

/**
 * This app's public address with no trailing slash, for links inside emails. Set APP_BASE_URL.
 *
 * Without it, development falls back to the address the request came in on. Production does NOT: a request's Host
 * header can be set by whoever sends it, so trusting it would let someone ask for a reset email whose link points at
 * their own site ("reset link poisoning"). Production without APP_BASE_URL returns null, and callers send no mail.
 */
export async function appBaseUrl(): Promise<string | null> {
  const configured = env().APP_BASE_URL;
  if (configured) return configured.replace(/\/$/, "");
  if (process.env.NODE_ENV === "production") {
    console.error("[mail] APP_BASE_URL is not set, so no link can be put in an email. Set it to this app's public address.");
    return null;
  }
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  if (!host) return null;
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  return `${proto}://${host}`;
}

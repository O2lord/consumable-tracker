import "server-only";
import { env } from "../env";
import { ConfigurationError, ValidationError } from "../domain/errors";

// Supabase Auth admin calls (create, delete, reset password), made with the service role key.
// Server only: the key must never reach the browser. scripts/bootstrap-admin.ts has its own copy
// of the create/delete logic because scripts cannot import `server-only` modules.

function config() {
  const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = env();
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    throw new ConfigurationError("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set to manage staff accounts.");
  }
  return { url: SUPABASE_URL.replace(/\/$/, ""), key: SUPABASE_SERVICE_ROLE_KEY };
}

/** New-style secret keys (sb_secret_...) are not JWTs and go in the apikey header only. */
function headers(key: string): Record<string, string> {
  const base = { "Content-Type": "application/json" };
  return key.startsWith("sb_secret_")
    ? { ...base, apikey: key }
    : { ...base, apikey: key, Authorization: `Bearer ${key}` };
}

type AuthBody = { id?: string; msg?: string; message?: string; error_description?: string };

function describe(body: AuthBody): string {
  return body.msg ?? body.message ?? body.error_description ?? "unknown error";
}

/** Creates a confirmed Auth user and returns its id. */
export async function createAuthUser(args: { email: string; password: string; staffId: string }): Promise<string> {
  const { url, key } = config();
  const res = await fetch(`${url}/auth/v1/admin/users`, {
    method: "POST",
    headers: headers(key),
    body: JSON.stringify({
      email: args.email,
      password: args.password,
      email_confirm: true,
      user_metadata: { staff_id: args.staffId },
    }),
    cache: "no-store",
  });
  const body = (await res.json().catch(() => ({}))) as AuthBody;
  if (!res.ok || !body.id) {
    if (res.status === 422) {
      throw new ValidationError(`Could not create the login: ${describe(body)}`);
    }
    throw new Error(`Supabase Auth refused the account (${res.status}): ${describe(body)}`);
  }
  return body.id;
}

/** Best-effort cleanup, used when the tracker row could not be written. */
export async function deleteAuthUser(id: string): Promise<void> {
  const { url, key } = config();
  await fetch(`${url}/auth/v1/admin/users/${id}`, { method: "DELETE", headers: headers(key), cache: "no-store" });
}

// --- Storage (the public "login-pictures" bucket) ---------------------------------------------------

/** The address anyone can load an object of a public bucket from. Needs only SUPABASE_URL. */
export function publicStorageUrl(bucket: string, objectPath: string): string | null {
  const { SUPABASE_URL } = env();
  if (!SUPABASE_URL) return null;
  return `${SUPABASE_URL.replace(/\/$/, "")}/storage/v1/object/public/${bucket}/${objectPath}`;
}

/** Uploads one file to a bucket. Never overwrites: a name that already exists is an error. */
export async function uploadStorageObject(args: {
  bucket: string;
  objectPath: string;
  body: ArrayBuffer;
  contentType: string;
}): Promise<void> {
  const { url, key } = config();
  const res = await fetch(`${url}/storage/v1/object/${args.bucket}/${args.objectPath}`, {
    method: "POST",
    headers: { ...headers(key), "Content-Type": args.contentType, "x-upsert": "false" },
    body: args.body,
    cache: "no-store",
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as AuthBody & { error?: string };
    throw new Error(`Supabase Storage refused the upload (${res.status}): ${body.message ?? body.error ?? describe(body)}`);
  }
}

/** Best-effort delete of one object. A missing object is not an error. */
export async function deleteStorageObject(bucket: string, objectPath: string): Promise<void> {
  const { url, key } = config();
  await fetch(`${url}/storage/v1/object/${bucket}/${objectPath}`, {
    method: "DELETE",
    headers: headers(key),
    cache: "no-store",
  }).catch(() => {});
}

export async function setAuthPassword(id: string, password: string): Promise<void> {
  const { url, key } = config();
  const res = await fetch(`${url}/auth/v1/admin/users/${id}`, {
    method: "PUT",
    headers: headers(key),
    body: JSON.stringify({ password }),
    cache: "no-store",
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as AuthBody;
    if (res.status === 422) throw new ValidationError(`Password not accepted: ${describe(body)}`);
    throw new Error(`Supabase Auth refused the password change (${res.status}): ${describe(body)}`);
  }
}

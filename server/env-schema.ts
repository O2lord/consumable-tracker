import { z } from "zod";

// Pure (no server-only import) so it can be unit-tested. Use env() from ./env in app code.
const schema = z.object({
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  SUPABASE_URL: z.string().optional(),
  SUPABASE_ANON_KEY: z.string().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),
  // Only for projects that still sign tokens with the legacy HS256 secret (Project Settings > API > JWT Secret). Lets
  // the server check a login token itself instead of asking Supabase Auth on every request. Projects with the newer
  // asymmetric signing keys need nothing here: the public keys are fetched. Leave unset and nothing changes.
  SUPABASE_JWT_SECRET: z.string().optional(),
  SESSION_SECRET: z.string().optional(),
  PRINTER_HOST: z.string().optional(),
  // A USB label printer's local queue name; labels go to it as TSPL. Takes priority over PRINTER_HOST when set.
  PRINTER_QUEUE: z.string().optional(),
  // The staff portal's address, used for "View result" links to an investigation (<this>/lab-tests/<id>).
  PORTAL_BASE_URL: z.string().url().default("https://uath-staff-staging.betacare.com.ng"),
  // Outgoing email (first passwords, password reset links), sent through Resend (https://resend.com).
  // Leave RESEND_API_KEY unset to send nothing: the admin is then shown a new account's password on screen, and
  // "Forgot password" mails nothing. MAIL_FROM must be an address on a domain verified in Resend,
  // for example "UATH Consumables Tracker <no-reply@your-domain>".
  RESEND_API_KEY: z.string().optional(),
  MAIL_FROM: z.string().optional(),
  // This app's public address (no trailing slash), used for links in emails (sign-in, password reset). REQUIRED in
  // production: without it no email with a link is sent, because the address a request came in on can be faked.
  // In development it falls back to the address of the request.
  APP_BASE_URL: z.string().url().optional(),
  OUTSTANDING_HOURS: z.coerce.number().positive().default(24),
  // Where investigations are looked up: the imported files (csv, the default) or format checks only (manual).
  REFERENCE_PROVIDER: z.enum(["csv", "manual"]).default("csv"),
});

export type Env = z.infer<typeof schema>;

export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = schema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
    throw new Error(`Invalid environment: ${problems}`);
  }
  return result.data;
}

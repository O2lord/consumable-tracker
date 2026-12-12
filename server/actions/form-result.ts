import "server-only";
import { DomainError } from "../domain/errors";
import { describeDbError, friendlyDbMessage } from "../db/errors";
import type { FormState } from "../../components/forms/form-state";

const GENERIC = "Something went wrong. Nothing was saved. Try again, and tell an admin if it keeps happening.";

/**
 * Turns anything a service throws into a message for the form.
 *
 * - A domain error already has a message written for the person: it is shown as it is.
 * - A database error with a clear meaning (a rule refused a value, a number too large, a lost connection, a migration
 *   not applied) gets a plain sentence saying what to do.
 * - Anything else gets the generic text.
 *
 * Every error that is not a domain error is written to the server log with the action's name (`context`) and the real
 * cause pulled out of Drizzle's wrapper, so the log says what failed rather than just "Failed query". While developing
 * (not in production) the cause is also added to the message on screen, so a failure never hides behind the generic text.
 */
export function toFormError(err: unknown, context?: string): FormState {
  if (err instanceof DomainError) return { error: err.message };

  const label = context ? `[${context}]` : "[action]";
  const cause = describeDbError(err);
  console.error(label, cause ?? (err instanceof Error ? err.message : String(err)), err);

  const message = friendlyDbMessage(err) ?? GENERIC;
  if (process.env.NODE_ENV !== "production") {
    const technical = cause ?? (err instanceof Error ? `${err.name}: ${err.message}` : String(err));
    return { error: `${message} [${technical}]` };
  }
  return { error: message };
}

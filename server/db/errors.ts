// Postgres error helpers. Drizzle wraps driver errors, so the SQLSTATE can sit on `cause`.

function sqlState(err: unknown): string | undefined {
  let current: unknown = err;
  for (let depth = 0; depth < 4 && current && typeof current === "object"; depth++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string") return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

/** True for a UNIQUE constraint violation (SQLSTATE 23505). */
export function isUniqueViolation(err: unknown): boolean {
  return sqlState(err) === "23505";
}

/** What the database said, pulled out of whatever Drizzle wrapped it in. */
export interface DbErrorInfo {
  /** The five-character SQLSTATE, for example 23514 (check violation). */
  code: string;
  /** The database's own message ("new row ... violates check constraint ..."). */
  message: string;
  constraint?: string;
  table?: string;
  column?: string;
  detail?: string;
}

const SQLSTATE = /^[0-9A-Z]{5}$/;

const text = (value: unknown): string | undefined => (typeof value === "string" && value !== "" ? value : undefined);

/**
 * The Postgres error inside `err`, or null when `err` did not come from the database. Drizzle puts the driver's error on
 * `cause` (sometimes more than one level down), and the Drizzle wrapper's own message is only "Failed query: ...", so
 * the SQLSTATE, constraint and message are read from the inner error.
 */
export function dbErrorInfo(err: unknown): DbErrorInfo | null {
  let current: unknown = err;
  for (let depth = 0; depth < 5 && current && typeof current === "object"; depth++) {
    const e = current as Record<string, unknown>;
    if (typeof e.code === "string" && SQLSTATE.test(e.code)) {
      return {
        code: e.code,
        message: text(e.message) ?? "Database error",
        constraint: text(e.constraint_name) ?? text(e.constraint),
        table: text(e.table_name) ?? text(e.table),
        column: text(e.column_name) ?? text(e.column),
        detail: text(e.detail),
      };
    }
    current = e.cause;
  }
  return null;
}

/** True when the connection to the database itself failed or dropped, before or while the statement ran. */
function isConnectionProblem(err: unknown, info: DbErrorInfo | null): boolean {
  if (info && (info.code.startsWith("08") || info.code === "53300" || info.code === "57P01" || info.code === "57P03")) return true;
  let current: unknown = err;
  for (let depth = 0; depth < 5 && current && typeof current === "object"; depth++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string" && /^(ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EPIPE|CONNECTION_)/.test(code)) return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

/**
 * A sentence a person can act on for the database errors that have a clear meaning, or null for anything else (the caller
 * then shows its generic text). Nothing here repeats SQL or table internals: those go to the server log.
 */
export function friendlyDbMessage(err: unknown): string | null {
  const info = dbErrorInfo(err);
  if (isConnectionProblem(err, info)) {
    return "Could not reach the database. Nothing was saved. Check the connection and try again.";
  }
  if (!info) return null;
  switch (info.code) {
    case "23514":
      return "The database refused one of the amounts or values as not allowed. Nothing was saved. Check what was typed, and tell an admin if it looks right.";
    case "22003":
      return "A number is too large for the database to hold. Nothing was saved. Use a smaller amount.";
    case "22P02":
    case "22007":
    case "22008":
      return "A value was in a format the database could not read. Nothing was saved. Check the amounts and dates typed.";
    case "23502":
      return "Something required was left out. Nothing was saved. Fill in every field marked with a star and try again.";
    case "23503":
      return "Something this refers to no longer exists (it may have been removed or changed by someone else). Nothing was saved. Reload the page and try again.";
    case "23505":
      return "That was already recorded. Nothing was saved. Reload the page to see it.";
    case "40001":
    case "40P01":
      return "Someone else changed the same stock at the same moment. Nothing was saved. Try again.";
    case "57014":
      return "The database took too long to answer. Nothing was saved. Try again.";
    case "42703":
    case "42P01":
    case "42883":
      return "The database is behind the app (a column, table or function is missing). Nothing was saved. Tell an admin to apply the latest migrations.";
    default:
      return null;
  }
}

/** One line for the server log: the SQLSTATE, the constraint or column involved and the database's message. */
export function describeDbError(err: unknown): string | null {
  const info = dbErrorInfo(err);
  if (!info) return null;
  const where = [info.table && `table ${info.table}`, info.column && `column ${info.column}`, info.constraint && `constraint ${info.constraint}`]
    .filter(Boolean)
    .join(", ");
  return `${info.code}${where ? ` (${where})` : ""}: ${info.message}${info.detail ? `. ${info.detail}` : ""}`;
}

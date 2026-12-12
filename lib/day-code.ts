// Day codes for the collection register: the day's letter plus a running number, for example M1, TH14.
// A day runs from 12:00 am to 11:59 pm Africa/Lagos time and the counter resets at midnight.
// Shifts are not modelled: a night shift past midnight simply takes the new day's code (docs/registers.md, section 1).
// The number itself is handed out by the server (collection_day_counters), never by this file or by a device.

export const REGISTER_TIME_ZONE = "Africa/Lagos";

/** Index is Date#getUTCDay(): 0 = Sunday ... 6 = Saturday. */
const DAY_LETTERS = ["SU", "M", "T", "W", "TH", "F", "S"] as const;

export type DayLetter = (typeof DAY_LETTERS)[number];

const lagosParts = new Intl.DateTimeFormat("en-US", {
  timeZone: REGISTER_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function lagosYmd(date: Date): { y: number; m: number; d: number } {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) throw new RangeError("Not a valid date");
  const parts = lagosParts.formatToParts(date);
  const pick = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return { y: pick("year"), m: pick("month"), d: pick("day") };
}

/** The Lagos calendar date of an instant as YYYY-MM-DD. This is the key of the day counter. */
export function lagosDay(date: Date): string {
  const { y, m, d } = lagosYmd(date);
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/**
 * The first instant of a Lagos calendar date (YYYY-MM-DD). Lagos is UTC+1 all year with no daylight saving, so a Lagos
 * day is always exactly 24 hours. Used to read the issue register (stamped with a time) by Lagos day.
 */
export function lagosDayStart(day: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new RangeError("Not a calendar date (YYYY-MM-DD)");
  const start = new Date(`${day}T00:00:00+01:00`);
  if (Number.isNaN(start.getTime())) throw new RangeError("Not a calendar date (YYYY-MM-DD)");
  return start;
}

/** The first instant AFTER a Lagos calendar date, so a range [lagosDayStart(from), lagosDayEnd(to)) covers whole days. */
export function lagosDayEnd(day: string): Date {
  return new Date(lagosDayStart(day).getTime() + 24 * 3600 * 1000);
}

/** The register letter for the Lagos weekday of an instant: M, T, W, TH, F, S or SU. */
export function dayLetter(date: Date): DayLetter {
  const { y, m, d } = lagosYmd(date);
  // The weekday of a calendar date does not depend on the zone, so read it from the same date in UTC.
  return DAY_LETTERS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

/** formatDayCode("TH", 14) -> "TH14". The number is a whole number from 1. */
export function formatDayCode(letter: string, n: number): string {
  if (!(DAY_LETTERS as readonly string[]).includes(letter)) throw new RangeError("Unknown day letter");
  if (!Number.isInteger(n) || n < 1) throw new RangeError("Day number must be a whole number from 1");
  return `${letter}${n}`;
}

/** Turns a value that may have come back as text (a raw query, a cache, JSON) into a Date, or null when empty or unreadable. */
export function toDate(value: Date | string | number | null | undefined): Date | null {
  if (value === null || value === undefined || value === "") return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Formats a date for display. Accepts a Date or anything `new Date()` can read (an ISO string, a timestamp), so a value
 * that lost its Date type on the way (a raw query, a cache, JSON) still shows correctly instead of crashing the page.
 * Returns "-" for an empty or unreadable value.
 */
export function formatDate(
  value: Date | string | number | null | undefined,
  options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" },
): string {
  if (value === null || value === undefined || value === "") return "-";
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? "-" : date.toLocaleDateString("en-GB", options);
}

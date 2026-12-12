// A date period for list pages (today, this week, this month, a chosen range, or everything). Days are calendar days
// read in UTC, the same way the reports read them (see startOfDay / endOfDay in report.service).

export interface Period {
  /** True for "all time": no date limit. */
  all: boolean;
  /** First and last day of the period, yyyy-mm-dd. Both set even when `all` is true (they show this month). */
  from: string;
  to: string;
  /** "Today", "This week", "This month", "All time", a single day or "1 Nov 2026 - 29 Nov 2026". */
  label: string;
  /** True when the period is the page's default, this month. */
  isDefault: boolean;
}

export interface PeriodDays {
  today: string;
  /** The Monday of this week. */
  week: string;
  /** The 1st of this month. */
  month: string;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const iso = (d: Date) => d.toISOString().slice(0, 10);

function valid(value: string | undefined): value is string {
  return Boolean(value) && ISO.test(value as string) && !Number.isNaN(new Date(`${value}T00:00:00.000Z`).getTime());
}

function day(value: string) {
  return new Date(`${value}T00:00:00.000Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

/** Today, the start of this week (Monday) and the start of this month. */
export function periodDays(now: Date = new Date()): PeriodDays {
  const today = iso(now);
  const monday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  return { today, week: iso(monday), month: `${today.slice(0, 8)}01` };
}

/**
 * Reads ?from= ?to= ?range=all. With none of them the period is this month so far. One end alone gives a period that
 * runs to today (or to that day, if it is in the future); an end before the start is swapped.
 */
export function resolvePeriod(input: { from?: string; to?: string; range?: string }, now: Date = new Date()): Period {
  const d = periodDays(now);
  if (input.range === "all") return { all: true, from: d.month, to: d.today, label: "All time", isDefault: false };

  let from = valid(input.from) ? input.from : undefined;
  let to = valid(input.to) ? input.to : undefined;
  if (!from && !to) {
    from = d.month;
    to = d.today;
  } else if (!from) {
    from = to;
  } else if (!to) {
    to = from > d.today ? from : d.today;
  }
  if (from! > to!) [from, to] = [to, from];

  const start = from!;
  const end = to!;
  const label =
    start === d.today && end === d.today
      ? "Today"
      : start === d.week && end === d.today
        ? "This week"
        : start === d.month && end === d.today
          ? "This month"
          : start === end
            ? day(start)
            : `${day(start)} - ${day(end)}`;
  return { all: false, from: start, to: end, label, isDefault: start === d.month && end === d.today };
}

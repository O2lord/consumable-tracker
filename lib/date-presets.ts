// Quick date ranges for a report's filter: Today, This week, This month. Days are yyyy-mm-dd, worked out the same way as
// the rest of the app's reports (UTC days). The week starts on Monday.

const DAY = 24 * 3600 * 1000;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

export interface DatePreset {
  label: string;
  from: string;
  to: string;
  /** The range a page uses when its URL has no dates. Choosing it clears the dates from the URL instead of setting them. */
  isDefault?: boolean;
}

/** The first day of this month up to today. */
export function thisMonthRange(now = new Date()): { from: string; to: string } {
  return { from: isoDay(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))), to: isoDay(now) };
}

/** Today, this week (Monday to today) and this month (the default). */
export function datePresets(now = new Date()): DatePreset[] {
  const today = isoDay(now);
  const sinceMonday = (now.getUTCDay() + 6) % 7;
  return [
    { label: "Today", from: today, to: today },
    { label: "This week", from: isoDay(new Date(now.getTime() - sinceMonday * DAY)), to: today },
    { label: "This month", ...thisMonthRange(now), isDefault: true },
  ];
}

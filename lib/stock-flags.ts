// What the Stock page says about a line beyond its quantities: is it low, is it close to expiry, must it be kept cold.
// Kept apart from the page so the rules are one place and can be tested.

/** Stock that expires within this many days (or already has) is flagged "Expiring". Same as the first window on the expiring report. */
export const EXPIRING_SOON_DAYS = 30;

export interface StockFlags {
  /** Below the item's reorder level (same rule as the dashboard's "below reorder level"). */
  low: boolean;
  /** Expires within EXPIRING_SOON_DAYS, or already expired and still on the shelf. */
  expiring: boolean;
  /** Part of `expiring`: the date has passed. */
  expired: boolean;
  /** The item must be stored in the fridge. */
  cold: boolean;
  /** Days from today to the soonest expiry on the line, negative once passed; null when no date is set. */
  daysLeft: number | null;
}

/** Whole days from `today` to `expiry` (both YYYY-MM-DD). Negative once the date has passed; null with no date. */
export function daysUntil(expiry: string | null | undefined, today: string): number | null {
  if (!expiry) return null;
  const to = Date.parse(`${expiry.slice(0, 10)}T00:00:00Z`);
  const from = Date.parse(`${today.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(to) || Number.isNaN(from)) return null;
  return Math.round((to - from) / 86_400_000);
}

/** Low means a reorder level is set and the item's total on hand is under it. No reorder level, never low. */
export function isLow(onHand: number, reorderLevel: number): boolean {
  return reorderLevel > 0 && onHand < reorderLevel;
}

export function stockFlags(args: {
  /** The item's total on hand at the location (all its batches), in the same unit as the reorder level. */
  onHand: number;
  reorderLevel: number;
  /** Soonest expiry of what is on the shelf for this line, YYYY-MM-DD, or null. */
  expiry: string | null;
  cold: boolean;
  today: string;
}): StockFlags {
  const daysLeft = daysUntil(args.expiry, args.today);
  return {
    low: isLow(args.onHand, args.reorderLevel),
    expiring: daysLeft !== null && daysLeft <= EXPIRING_SOON_DAYS,
    expired: daysLeft !== null && daysLeft < 0,
    cold: args.cold,
    daysLeft,
  };
}

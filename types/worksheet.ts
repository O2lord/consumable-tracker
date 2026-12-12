import { z } from "zod";

// Validation for the lab worksheets (docs/lab-worksheets.md). Shared by the server actions and worksheet.service.ts.
// What each worksheet's cells are, and how a value is read, is in lib/worksheets.ts (parseWorksheetEntry): the service
// runs that too, so nothing a screen sends is trusted.

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date");

/** One result line: which book, which IN, what was typed. `values` maps an analyte code to the text typed in its cell. */
export const addResultSchema = z.object({
  worksheetCode: z.string().trim().min(1, "Choose a worksheet").max(40),
  invoiceNumber: z.string().trim().min(1, "Enter the IN").max(40),
  /** The collected bottle the IN was picked from. Blank when the IN is not in the collection register. */
  collectionEntryId: z.uuid().optional(),
  values: z.record(z.string(), z.string().max(20).nullish()),
  testType: z.string().trim().max(20).optional(),
  reagentSerial: z.string().trim().max(40).optional(),
  /** The row this repeats or corrects (same book, same day). Leave out for a first entry. */
  repeatOfId: z.uuid().optional(),
  /** A title for the result ("Call", "Tuesday call"). Leave out for none. */
  title: z.string().trim().max(40, "Keep the title under 40 characters").optional(),
  locationId: z.uuid().optional(),
});
export type AddResultInput = z.input<typeof addResultSchema>;

/**
 * A Q Control I or II row: no IN, no patient, just the figures, for one duty period (and title) on one book. `values` is
 * read the same way as a patient row's.
 */
export const addControlSchema = z.object({
  worksheetCode: z.string().trim().min(1, "Choose a worksheet").max(40),
  controlNo: z.union([z.literal(1), z.literal(2)]),
  title: z.string().trim().max(40, "Keep the title under 40 characters").optional(),
  values: z.record(z.string(), z.string().max(20).nullish()),
  repeatOfId: z.uuid().optional(),
  locationId: z.uuid().optional(),
});
export type AddControlInput = z.input<typeof addControlSchema>;

/** Voiding a result: which one, and why. The reason is free text and required, so the history says what went wrong. */
export const voidResultSchema = z.object({
  resultId: z.uuid(),
  reason: z.string().trim().min(3, "Say why it is being voided").max(200, "Keep the reason under 200 characters"),
  locationId: z.uuid().optional(),
});
export type VoidResultInput = z.input<typeof voidResultSchema>;

/** The day view's query: one book, one day. */
export const worksheetDaySchema = z.object({
  worksheetCode: z.string().trim().min(1).max(40),
  day,
});

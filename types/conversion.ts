import { z } from "zod";
import { CONVERSION_AMOUNT_MAX } from "../server/domain/types";

// Validation for lab conversions. Shared by the server actions and conversion.service.ts.

const emptyToUndefined = (v: unknown) => (v === "" || v === null || v === undefined ? undefined : v);

const amount = (what: string) =>
  z.coerce
    .number({ message: `${what}: enter a number` })
    .positive(`${what}: enter an amount above 0`)
    .max(CONVERSION_AMOUNT_MAX, `${what}: that quantity is too large`);

const unitText = z.string().trim().min(1, "Choose the unit").max(20, "Use at most 20 characters");

/** One item taken off the shelf: which item, how much, and in which unit the amount is typed. The amount may be a decimal (0.5 litre). */
const inputLineSchema = z.object({
  itemTypeId: z.uuid({ message: "Choose the item to take" }),
  quantity: amount("Amount to take"),
  unit: unitText,
});

/** One item made: the name of an existing item, or a new name (which adds the item), how much, and in which unit. */
const outputLineSchema = z.object({
  name: z.string().trim().min(1, "Choose or type the item that is made").max(120, "Keep the name under 120 characters"),
  quantity: amount("Amount made"),
  unit: unitText,
});

/**
 * One conversion, typed by the lab: one or more items it holds with how much of each to take, then one or more items that
 * are made (the name of an existing item, or a new name, which adds the item) with how much of each. Every line has its
 * own unit, and the amounts may be decimals. `expiresOn` is optional: left out, what is made takes the earliest
 * expiry of the stock it was made from. `code` is the code the screen showed in the preview, sent back so the label the
 * scientist saw is the one that is recorded.
 */
export const conversionInputSchema = z.object({
  inputs: z.array(inputLineSchema).min(1, "Add at least one item to take").max(10, "Take at most 10 items in one conversion"),
  outputs: z.array(outputLineSchema).min(1, "Add at least one item to make").max(10, "Make at most 10 items in one conversion"),
  expiresOn: z.preprocess(emptyToUndefined, z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick the expiry date").optional()),
  code: z.string().trim().max(40).optional(),
  note: z.string().trim().max(200, "Keep the note under 200 characters").optional(),
  locationId: z.uuid().optional(),
});
export type ConversionInput = z.input<typeof conversionInputSchema>;

/** Voiding a conversion: which one, and why. The reason is free text and required, so the history says what went wrong. */
export const voidConversionSchema = z.object({
  conversionId: z.uuid(),
  reason: z.string().trim().min(3, "Say why it is being voided").max(200, "Keep the reason under 200 characters"),
  locationId: z.uuid().optional(),
});
export type VoidConversionInput = z.input<typeof voidConversionSchema>;

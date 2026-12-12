// Pure rules for lab conversions (concentrate into a dilute solution). No I/O, no framework imports, so they are easy
// to unit-test. conversion.service.ts does the database work and calls these for every decision.
//
// A conversion is typed by the lab, not defined by an admin: the lab picks an item it holds, says how much to take, then
// names what it makes and how much of it. There is no fixed ratio. Amounts are counted in the measure each item has at
// the bench:
//   * the input is counted in loose pieces when it is a pack item (unit "Pack", pack size above 1), otherwise in its
//     own unit. A 1 L bottle of concentrate is one sealed pack of 1,000 pieces, a piece being 1 mL.
//   * the output is always counted in its own unit (an item in mL with pack size 1), never in pieces or tests.

import { isPackUnit } from "../../lib/pack-size";
import { MAX_LEDGER_QUANTITY, amountInUnit, convertAmount, findUnit, formatQuantity, sameFamily, wholeAmountIn } from "../../lib/units";

/** The most one conversion may make, so the output always fits the ledger's whole-number columns. */
export const MAX_OUTPUT_QUANTITY = 100_000_000;

/** The parts of an item type the rules need. */
export interface ConversionItem {
  name: string;
  trackingMode: string;
  unitOfMeasure: string;
  packSize: number;
  testsPerUnit: number | null;
}

/** How an input item is taken off the shelf. */
export type InputMeasure = { kind: "PIECES"; packSize: number } | { kind: "UNITS" };

/** Why an item cannot be converted (taken off the shelf), or null when it can. */
export function inputItemProblem(input: ConversionItem): string | null {
  if (input.trackingMode !== "QUANTITY") {
    return `${input.name} is a serialized item, so it cannot be converted. Serialized bottles are scanned and issued with Issue`;
  }
  if (input.testsPerUnit !== null) {
    return `${input.name} is counted in tests, so it cannot be converted. Its tests done are recorded under Used for test`;
  }
  return null;
}

/** Why a conversion cannot make this item, or null when it can. */
export function outputItemProblem(output: ConversionItem): string | null {
  if (output.trackingMode !== "QUANTITY") {
    return `${output.name} is a serialized item, so a conversion cannot make it`;
  }
  if (output.testsPerUnit !== null || (isPackUnit(output.unitOfMeasure) && output.packSize > 1)) {
    return `${output.name} is counted in packs of pieces or in tests. What a conversion makes must be counted in one plain unit, such as an item in mL with pack size 1`;
  }
  return null;
}

/** The measure the input is counted in. Call it only for an input that passed inputItemProblem. */
export function inputMeasure(input: Pick<ConversionItem, "unitOfMeasure" | "packSize">): InputMeasure {
  return isPackUnit(input.unitOfMeasure) && input.packSize > 1 ? { kind: "PIECES", packSize: input.packSize } : { kind: "UNITS" };
}

/**
 * The unit an item's stock is shown in for a conversion. An item counted in a measured unit (litre, mL, kg) is shown in
 * that unit, because that is what the ledger holds. Any other item (a pack counted in loose pieces) has no unit of its
 * own to show, so it uses the unit label the lab typed, as before.
 */
export function stockUnitLabel(itemUnit: string, measureLabel: string): string {
  return findUnit(itemUnit) ? itemUnit.trim() : measureLabel;
}

/**
 * What `typed` of the unit the lab chose comes to in the item's own stock unit, which is what the ledger moves.
 *   * An item counted in loose pieces, or in a unit that is not a measured one (roll, box, each), keeps the old
 *     behaviour: the unit is only a label and the number is the quantity.
 *   * An item counted in a measured unit follows the unit chosen. 2 litre from an item held in mL is 2,000 mL. A unit
 *     of another kind (kg for a litre item) is refused. An amount that is not a whole number of the item's unit (10 mL
 *     from an item held in litres is 0.01 litre) is refused, because the ledger holds whole numbers only.
 * `name` is the item, for the refusal text.
 */
export function resolveAmount(args: {
  name: string;
  unitOfMeasure: string;
  kind: InputMeasure["kind"];
  typed: number;
  measureLabel: string;
}): { quantity: number; unit: string } | { error: string } {
  const { name, unitOfMeasure, kind, typed, measureLabel } = args;
  if (kind === "PIECES") return { quantity: typed, unit: measureLabel };
  const family = sameFamily(unitOfMeasure, measureLabel);
  if (family === null) return { quantity: typed, unit: measureLabel };
  const unit = unitOfMeasure.trim();
  if (!family) {
    return { error: `${measureLabel} cannot be used for ${name}, which is counted in ${unit}. Choose a ${findUnit(unit)?.family} unit` };
  }
  const whole = wholeAmountIn(typed, measureLabel, unit);
  if (whole === null) {
    const exact = convertAmount(typed, measureLabel, unit);
    return {
      error: `${typed.toLocaleString("en-GB")} ${measureLabel} is ${exact === null ? "a part of" : formatQuantity(exact)} ${unit}, but ${name} is counted in whole ${unit}. Choose ${unit} as the unit, or change the unit of measure of ${name} to ${measureLabel} on the Item types page first`,
    };
  }
  return { quantity: whole, unit };
}

export interface ConversionPlan {
  inputQuantity: number;
  outputQuantity: number;
}

/** What one line of a conversion (one item, one amount, one unit) comes to on the shelf. */
export interface LineAmount {
  /** In `unit`: what the ledger moves. A part of the unit (0.1 litre) for an item counted in a measured unit, otherwise a whole number. */
  quantity: number;
  /** The unit `quantity` is counted in. It is always the item's own unit; a conversion never changes it. */
  unit: string;
}

/**
 * What one line of a conversion moves, in the item's own unit. An item counted in a measured unit keeps that unit and
 * holds decimals: 0.1 litre from an item counted in litres is 0.1 litre, 250 mL is 0.25 litre. An amount needing more
 * than 6 decimals of the item's unit is refused. A new item has no unit yet, so it is made in the unit typed (pass
 * `unitOfMeasure` as null). Loose pieces and items that are not counted in a measured unit (roll, box, each) keep the
 * unit as a label, so their amount must be whole.
 */
export function planLineAmount(args: {
  name: string;
  unitOfMeasure: string | null;
  kind: InputMeasure["kind"];
  typed: number;
  measureLabel: string;
}): LineAmount | { error: string } {
  const { name, unitOfMeasure, kind, typed, measureLabel } = args;
  if (!Number.isFinite(typed) || typed <= 0) return { error: `Enter an amount above 0 for ${name}` };
  const typedUnit = findUnit(measureLabel);

  // A new item is made in the unit typed.
  if (unitOfMeasure === null) {
    if (typedUnit) {
      const quantity = amountInUnit(typed, typedUnit.name, typedUnit.name);
      if (quantity === null) {
        return { error: `${formatQuantity(typed)} ${typedUnit.name} of ${name} is too small an amount to record. Use a smaller unit` };
      }
      return { quantity, unit: typedUnit.name };
    }
    if (!Number.isInteger(typed)) return { error: `${name} is counted in whole ${measureLabel}. Enter a whole number` };
    return { quantity: typed, unit: measureLabel };
  }

  const itemUnit = findUnit(unitOfMeasure);
  if (kind === "PIECES" || !itemUnit || !typedUnit) {
    if (!Number.isInteger(typed)) {
      return { error: `${name} is counted in whole ${kind === "PIECES" ? measureLabel : unitOfMeasure.trim()}. Enter a whole number` };
    }
    return { quantity: typed, unit: kind === "PIECES" ? measureLabel : stockUnitLabel(unitOfMeasure, measureLabel) };
  }

  if (itemUnit.family !== typedUnit.family) {
    return { error: `${measureLabel} cannot be used for ${name}, which is counted in ${itemUnit.name}. Choose a ${itemUnit.family} unit` };
  }
  const quantity = amountInUnit(typed, typedUnit.name, itemUnit.name);
  if (quantity === null) {
    return { error: `${formatQuantity(typed)} ${typedUnit.name} is too small an amount of ${name} to record in ${itemUnit.name}. Use a smaller unit` };
  }
  if (quantity > MAX_LEDGER_QUANTITY) return { error: `${formatQuantity(typed)} ${typedUnit.name} of ${name} is too large an amount to record` };
  return { quantity, unit: itemUnit.name };
}

/**
 * Checks the whole set of lines before anything is read from the shelf: at least one item taken and one made, no item
 * named twice (a line for the same item twice would be two amounts for one item), and nothing both taken and made.
 * `inputs` are item ids; `outputs` are the ids of the items made that already exist (a new name has no id yet).
 */
export function checkLineSet(args: {
  inputIds: readonly string[];
  outputNames: readonly string[];
  outputIds: readonly (string | null)[];
}): string | null {
  if (args.inputIds.length === 0) return "Add at least one item to take";
  if (args.outputNames.length === 0) return "Add at least one item to make";
  if (new Set(args.inputIds).size !== args.inputIds.length) return "An item to take is listed twice. Combine its amounts into one line";
  const names = args.outputNames.map((n) => n.replace(/\s+/g, " ").trim().toLowerCase());
  if (new Set(names).size !== names.length) return "An item to make is listed twice. Combine its amounts into one line";
  const taken = new Set(args.inputIds);
  if (args.outputIds.some((id) => id !== null && taken.has(id))) {
    return "An item cannot be both taken and made in one conversion";
  }
  return null;
}

/**
 * Checks the two amounts the lab typed. Both must be whole numbers of at least 1 (the ledger holds whole numbers only),
 * and what is made must not pass MAX_OUTPUT_QUANTITY.
 */
export function planConversion(inputQuantity: number, outputQuantity: number): ConversionPlan | { error: string } {
  if (!Number.isInteger(inputQuantity) || inputQuantity < 1) return { error: "Enter a whole number to take, at least 1" };
  if (!Number.isInteger(outputQuantity) || outputQuantity < 1) return { error: "Enter a whole number made, at least 1" };
  if (outputQuantity > MAX_OUTPUT_QUANTITY) {
    return { error: `That would make more than ${MAX_OUTPUT_QUANTITY.toLocaleString("en-GB")}. Convert a smaller amount` };
  }
  return { inputQuantity, outputQuantity };
}

export type OutputExpiry =
  | { expiryDate: string | null }
  | { problem: "PAST" }
  | { problem: "AFTER_INPUT"; latest: string };

/**
 * When what a conversion makes expires. The lab may give a date; it cannot be in the past, and it cannot be later than
 * the earliest expiry among the input batches the output is made from: the working solution is not kept past its
 * concentrate. With no date given, the output takes that earliest input expiry (null when none of the input expires).
 * Dates are YYYY-MM-DD, which sort in date order as plain strings.
 */
export function outputExpiryDate(args: {
  convertedOn: string;
  requested: string | null;
  inputExpiries: readonly (string | null)[];
}): OutputExpiry {
  const earliestInput = args.inputExpiries.filter((e): e is string => e !== null).sort()[0] ?? null;
  if (!args.requested) return { expiryDate: earliestInput };
  if (args.requested < args.convertedOn) return { problem: "PAST" };
  if (earliestInput !== null && args.requested > earliestInput) return { problem: "AFTER_INPUT", latest: earliestInput };
  return { expiryDate: args.requested };
}

/**
 * A code for a new item type, made from its name: upper case, letters and digits joined by hyphens, at most 30
 * characters (the shape item codes have). `taken` holds the codes already in use; a clash gets -2, -3 and so on.
 */
export function itemCodeFromName(name: string, taken: ReadonlySet<string>): string {
  const slug = name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 26)
    .replace(/-+$/g, "");
  const base = slug.length >= 2 ? slug : "ITEM";
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

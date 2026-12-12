// Units of measure and how they convert (volume and mass). Pure and shared by the screens and the server, so a unit
// dropdown and the stock rules always agree. The ledger counts an item in its own unit, in whole numbers or (for a
// measured unit such as litre or kg) up to 6 decimals; this module says how many of one unit make another, so an amount
// typed in mL can be checked against stock held in litres. Amounts that need finer than 6 decimals are refused.

export type UnitFamily = "volume" | "mass";

export interface UnitDef {
  /** The value stored on an item type and shown beside quantities. */
  name: string;
  /** The text in a dropdown, searchable by name, symbol or long name. */
  label: string;
  family: UnitFamily;
  /**
   * How many of the family's smallest unit make one of this (a whole number, so conversions between units are exact).
   * Volume counts in microlitres, mass in micrograms.
   */
  factor: number;
  /** Other spellings people use, lower case. Matched by findUnit, never stored. */
  aliases: readonly string[];
}

export const VOLUME_UNITS: readonly UnitDef[] = [
  { name: "µL", label: "µL (microlitre)", family: "volume", factor: 1, aliases: ["ul", "µl", "μl", "microlitre", "microlitres", "microliter", "microliters"] },
  { name: "mL", label: "mL (millilitre)", family: "volume", factor: 1_000, aliases: ["ml", "millilitre", "millilitres", "milliliter", "milliliters"] },
  { name: "cL", label: "cL (centilitre)", family: "volume", factor: 10_000, aliases: ["cl", "centilitre", "centilitres", "centiliter", "centiliters"] },
  { name: "dL", label: "dL (decilitre)", family: "volume", factor: 100_000, aliases: ["dl", "decilitre", "decilitres", "deciliter", "deciliters"] },
  { name: "litre", label: "litre (L)", family: "volume", factor: 1_000_000, aliases: ["l", "litres", "liter", "liters", "ltr", "ltrs"] },
];

export const MASS_UNITS: readonly UnitDef[] = [
  { name: "µg", label: "µg (microgram)", family: "mass", factor: 1, aliases: ["ug", "µg", "μg", "mcg", "microgram", "micrograms"] },
  { name: "mg", label: "mg (milligram)", family: "mass", factor: 1_000, aliases: ["milligram", "milligrams"] },
  { name: "g", label: "g (gram)", family: "mass", factor: 1_000_000, aliases: ["gram", "grams", "gm"] },
  { name: "kg", label: "kg (kilogram)", family: "mass", factor: 1_000_000_000, aliases: ["kilogram", "kilograms", "kgs"] },
];

/** Units that are things, not amounts of a substance. They do not convert into one another. */
export const COUNT_UNITS: readonly string[] = ["each", "Pack", "Pieces", "Roll", "Box", "Bottle", "Vial", "Tube", "Kit"];

const MEASURED: readonly UnitDef[] = [...VOLUME_UNITS, ...MASS_UNITS];

const normalise = (text: string) => text.trim().replace(/\.$/, "").replace(/\s+/g, " ").toLowerCase();

/** The unit a piece of text means ("Litres", "ml", "L" and "litre" are all litre), or null when it is not a measured unit. */
export function findUnit(text: string | null | undefined): UnitDef | null {
  const key = normalise(text ?? "");
  if (key === "") return null;
  return MEASURED.find((u) => u.name.toLowerCase() === key || u.aliases.includes(key)) ?? null;
}

/** Every unit of one family, smallest first. */
export function unitsInFamily(family: UnitFamily): readonly UnitDef[] {
  return family === "volume" ? VOLUME_UNITS : MASS_UNITS;
}

/** True when both are measured units of the same family, false when both are measured but differ, null when either is not measured. */
export function sameFamily(a: string | null | undefined, b: string | null | undefined): boolean | null {
  const x = findUnit(a);
  const y = findUnit(b);
  if (!x || !y) return null;
  return x.family === y.family;
}

/** `amount` of `from` expressed in `to`, possibly fractional. Null when either is not a measured unit or the families differ. */
export function convertAmount(amount: number, from: string, to: string): number | null {
  const a = findUnit(from);
  const b = findUnit(to);
  if (!a || !b || a.family !== b.family) return null;
  return (amount * a.factor) / b.factor;
}

/**
 * `amount` of `unit` as a whole number of the family's smallest unit (µL or µg), or null when the unit is not a measured
 * one, the amount is not above zero, or it is finer than the smallest unit (0.0000001 litre). Decimal amounts such as
 * 0.1 dL are exact: the product is rounded to the nearest whole number when it is within floating-point noise of one.
 */
export function toBaseUnits(amount: number, unit: string | null | undefined): number | null {
  const u = findUnit(unit);
  if (!u || !Number.isFinite(amount) || amount <= 0) return null;
  const exact = amount * u.factor;
  const rounded = Math.round(exact);
  if (Math.abs(exact - rounded) > 1e-4 || !Number.isSafeInteger(rounded) || rounded < 1) return null;
  return rounded;
}

/** The most decimals a stored quantity has (the ledger's numeric(18,6) columns). */
export const QUANTITY_DECIMALS = 6;

/** `value` rounded to the ledger's decimals, so 0.1 + 0.2 is stored as 0.3 and never 0.30000000000000004. */
export function roundQuantity(value: number): number {
  const factor = 10 ** QUANTITY_DECIMALS;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

/** True when an item counted in this unit can hold a part of it (litre, mL, kg ...). Packs, rolls, boxes and the like are whole only. */
export function acceptsDecimals(unit: string | null | undefined): boolean {
  return findUnit(unit) !== null;
}

/**
 * True when `value` is a quantity the ledger can hold: a whole number, or (when `allowDecimals`, which is for an item
 * counted in a measured unit) a number with at most 6 decimals. Float noise within 1e-9 counts as none.
 */
export function isLedgerQuantity(value: number, allowDecimals = false): boolean {
  if (!Number.isFinite(value)) return false;
  if (!allowDecimals) return Number.isInteger(value);
  return Math.abs(value - roundQuantity(value)) < 1e-9;
}

/** The refusal text for a quantity that is not above zero or not a number the ledger can hold, or null when it is fine. */
export function quantityProblem(value: number, allowDecimals = false, opts: { allowZero?: boolean } = {}): string | null {
  const floor = opts.allowZero ? ", zero or more" : " greater than zero";
  const whole = `Enter a whole number${floor}`;
  const decimal = `Enter an amount${floor}${allowDecimals ? ", with at most 6 decimals" : ""}`;
  if (!isLedgerQuantity(value, allowDecimals)) return allowDecimals ? decimal : whole;
  if (opts.allowZero ? value < 0 : value <= 0) return allowDecimals ? decimal : whole;
  return null;
}

/**
 * `amount` of `from` expressed in `to`, to the ledger's 6 decimals (0.1 litre is 0.1 litre, 250 mL is 0.25 litre). Null
 * when either is not a measured unit, the families differ, the amount is not above zero, or it needs more than 6
 * decimals in `to` (0.0000001 litre). Exact: it goes through whole micro-units.
 */
export function amountInUnit(amount: number, from: string, to: string): number | null {
  const a = findUnit(from);
  const b = findUnit(to);
  if (!a || !b || a.family !== b.family) return null;
  const base = toBaseUnits(amount, from);
  if (base === null) return null;
  const exact = base / b.factor;
  const rounded = roundQuantity(exact);
  if (rounded <= 0 || Math.abs(exact - rounded) > 1e-9 * Math.max(1, exact)) return null;
  return rounded;
}

/**
 * `amount` of `from` as a whole number of `to`, or null when it does not come to one (10 mL is 0.01 litre) or the units
 * cannot be converted. Exact: every factor is a whole number and each unit divides the next one up.
 */
export function wholeAmountIn(amount: number, from: string, to: string): number | null {
  const b = findUnit(to);
  const a = findUnit(from);
  if (!a || !b || a.family !== b.family) return null;
  const base = toBaseUnits(amount, from);
  if (base === null || base % b.factor !== 0) return null;
  return base / b.factor;
}

/**
 * The unit an item must be counted in so that `amount` of `from` is a whole number of it, when it is not whole in the
 * item's current unit. It is the largest unit of the family below `current` that divides the amount exactly (0.1 litre
 * is 1 dL, 10 mL is 10 mL, 2.5 mL is 2,500 µL). Null when no unit fits, or `from` and `current` are not of one family.
 */
export function finerUnitFor(amount: number, from: string, current: string): UnitDef | null {
  const a = findUnit(from);
  const c = findUnit(current);
  if (!a || !c || a.family !== c.family) return null;
  const base = toBaseUnits(amount, from);
  if (base === null) return null;
  const finer = unitsInFamily(c.family)
    .filter((u) => u.factor < c.factor)
    .sort((x, y) => y.factor - x.factor);
  return finer.find((u) => base % u.factor === 0) ?? null;
}

/** A number for people: grouped, with at most 6 decimals and no trailing zeros ("0.01", "1,000"). */
export function formatQuantity(value: number): string {
  return value.toLocaleString("en-GB", { maximumFractionDigits: 6 });
}

// --- Changing an item's unit of measure -------------------------------------------------------------------------------
// Switching an item from litre to mL multiplies every quantity held in litres by 1,000 (and mL to litre divides by
// 1,000), exactly, to the ledger's 6 decimals. These are the pure rules; the service applies them.

export type UnitChangePlan =
  /** The same unit, or one spelled differently ("Litres" to "litre"): nothing to convert. */
  | { kind: "NONE" }
  /** Both are measured units of one kind: every quantity is multiplied by `multiply` or divided by `divide` (one of them is 1). */
  | { kind: "RESCALE"; multiply: number; divide: number }
  /** A measured volume unit to a measured mass unit, or the reverse. Stock cannot be carried across. */
  | { kind: "INCOMPATIBLE" }
  /** At least one side is not a measured unit (each, Pack, Roll...). The unit is just a label, as before. */
  | { kind: "RELABEL" };

/** What changing an item's unit from `from` to `to` means for the quantities held in the old unit. */
export function planUnitChange(from: string | null | undefined, to: string | null | undefined): UnitChangePlan {
  const a = findUnit(from);
  const b = findUnit(to);
  if (!a || !b) return (from ?? "").trim() === (to ?? "").trim() ? { kind: "NONE" } : { kind: "RELABEL" };
  if (a.family !== b.family) return { kind: "INCOMPATIBLE" };
  if (a.factor === b.factor) return { kind: "NONE" };
  return a.factor > b.factor
    ? { kind: "RESCALE", multiply: a.factor / b.factor, divide: 1 }
    : { kind: "RESCALE", multiply: 1, divide: b.factor / a.factor };
}

/** The largest quantity the ledger's numeric(18, 6) columns can hold (12 digits before the decimal point). */
export const MAX_LEDGER_QUANTITY = 999_999_999_999;

/**
 * `quantity` carried into the new unit, to the ledger's 6 decimals, or null when it would need more than 6 decimals
 * there (0.0000005 mL in litres) or would not fit.
 */
export function scaleQuantity(quantity: number, plan: Extract<UnitChangePlan, { kind: "RESCALE" }>): number | null {
  const exact = (quantity * plan.multiply) / plan.divide;
  const scaled = roundQuantity(exact);
  if (Math.abs(exact - scaled) > 1e-9 * Math.max(1, Math.abs(exact))) return null;
  return Math.abs(scaled) <= MAX_LEDGER_QUANTITY ? scaled : null;
}

/** Like scaleQuantity, but anything finer than 6 decimals rounds up. For targets and thresholds (a reorder level), where a part is not a problem. */
export function scaleQuantityUp(quantity: number, plan: Extract<UnitChangePlan, { kind: "RESCALE" }>): number {
  const exact = (quantity * plan.multiply) / plan.divide;
  const factor = 10 ** QUANTITY_DECIMALS;
  return Math.ceil(exact * factor - 1e-6) / factor;
}

export interface UnitOption {
  value: string;
  label: string;
}

const toOption = (u: UnitDef): UnitOption => ({ value: u.name, label: u.label });

/**
 * The choices for an item type's "Unit of measure": volume, mass, then counted things. A value already saved that is
 * not in the list (an older free-typed unit such as "Litres" or "Cuvette") is kept as a choice, so editing an item
 * never silently changes its unit. `countedOnly` offers only counted things (pack, box, pieces ...), for items such as
 * sample containers that are never measured in litres or kilograms.
 */
export function unitOfMeasureOptions(current?: string | null, countedOnly = false): UnitOption[] {
  const counted: UnitOption[] = COUNT_UNITS.map((u) => ({ value: u, label: u }));
  const options: UnitOption[] = countedOnly ? counted : [...VOLUME_UNITS.map(toOption), ...MASS_UNITS.map(toOption), ...counted];
  const saved = (current ?? "").trim();
  if (saved !== "" && !options.some((o) => o.value === saved)) options.push({ value: saved, label: saved });
  return options;
}

/**
 * The choices for the unit of a conversion. An item counted in a measured unit offers that unit's whole family (litre
 * offers µL to litre, never kg). Any other item (a pack, a roll) has no family to follow, so every volume and mass unit
 * is offered, plus the item's own unit, as before.
 */
export function conversionUnitOptions(itemUnit: string | null | undefined): UnitOption[] {
  const unit = findUnit(itemUnit);
  if (unit) return unitsInFamily(unit.family).map(toOption);
  const options = MEASURED.map(toOption);
  const own = (itemUnit ?? "").trim();
  if (own !== "" && !options.some((o) => o.value === own)) options.unshift({ value: own, label: own });
  return options;
}

/** The unit a conversion form starts on for this item: the item's own unit when it is measured, otherwise mL. */
export function defaultConversionUnit(itemUnit: string | null | undefined): string {
  return findUnit(itemUnit)?.name ?? "mL";
}

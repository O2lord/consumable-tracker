import { describe, expect, it } from "vitest";
import {
  COUNT_UNITS,
  conversionUnitOptions,
  convertAmount,
  defaultConversionUnit,
  finerUnitFor,
  findUnit,
  formatQuantity,
  acceptsDecimals,
  isLedgerQuantity,
  quantityProblem,
  roundQuantity,
  planUnitChange,
  sameFamily,
  scaleQuantity,
  scaleQuantityUp,
  toBaseUnits,
  unitOfMeasureOptions,
  wholeAmountIn,
} from "../../lib/units";
import { checkLineSet, planLineAmount, resolveAmount, stockUnitLabel } from "../../server/domain/conversion-rules";
import { planReceipt } from "../../lib/pack-size";

describe("findUnit", () => {
  it("knows each unit by name, symbol and common spellings", () => {
    expect(findUnit("litre")?.name).toBe("litre");
    expect(findUnit("Litres")?.name).toBe("litre");
    expect(findUnit("L")?.name).toBe("litre");
    expect(findUnit(" ml ")?.name).toBe("mL");
    expect(findUnit("Millilitres")?.name).toBe("mL");
    expect(findUnit("KG")?.name).toBe("kg");
    expect(findUnit("mcg")?.name).toBe("µg");
  });

  it("returns null for things that are not an amount of a substance", () => {
    for (const unit of ["Pack", "each", "Roll", "", "  ", null, undefined]) expect(findUnit(unit)).toBeNull();
  });
});

describe("convertAmount and wholeAmountIn", () => {
  it("converts volume both ways", () => {
    expect(wholeAmountIn(1, "litre", "mL")).toBe(1000);
    expect(wholeAmountIn(2000, "mL", "litre")).toBe(2);
    expect(wholeAmountIn(5, "dL", "mL")).toBe(500);
    expect(wholeAmountIn(1, "cL", "mL")).toBe(10);
    expect(wholeAmountIn(1, "mL", "µL")).toBe(1000);
  });

  it("converts mass both ways", () => {
    expect(wholeAmountIn(1, "kg", "g")).toBe(1000);
    expect(wholeAmountIn(1500, "mg", "g")).toBeNull();
    expect(wholeAmountIn(2000, "mg", "g")).toBe(2);
  });

  it("is null when the amount is not a whole number of the other unit", () => {
    expect(wholeAmountIn(10, "mL", "litre")).toBeNull();
    expect(convertAmount(10, "mL", "litre")).toBeCloseTo(0.01);
  });

  it("refuses to mix kinds or to convert what is not measured", () => {
    expect(convertAmount(1, "litre", "kg")).toBeNull();
    expect(wholeAmountIn(1, "mL", "Pack")).toBeNull();
    expect(sameFamily("litre", "kg")).toBe(false);
    expect(sameFamily("litre", "mL")).toBe(true);
    expect(sameFamily("Pack", "mL")).toBeNull();
  });
});

describe("formatQuantity", () => {
  it("groups and trims", () => {
    expect(formatQuantity(1000)).toBe("1,000");
    expect(formatQuantity(0.01)).toBe("0.01");
  });
});

describe("unit options", () => {
  it("lists volume, mass and counted units for an item type, and keeps an older free-typed unit", () => {
    const values = unitOfMeasureOptions("each").map((o) => o.value);
    expect(values).toContain("litre");
    expect(values).toContain("mL");
    expect(values).toContain("kg");
    for (const unit of COUNT_UNITS) expect(values).toContain(unit);
    expect(unitOfMeasureOptions("Cuvette").map((o) => o.value)).toContain("Cuvette");
    expect(unitOfMeasureOptions("litre").filter((o) => o.value === "litre")).toHaveLength(1);
  });

  it("offers a conversion only the units of the item's own family", () => {
    expect(conversionUnitOptions("litre").map((o) => o.value)).toEqual(["µL", "mL", "cL", "dL", "litre"]);
    expect(conversionUnitOptions("Litres").map((o) => o.value)).toEqual(["µL", "mL", "cL", "dL", "litre"]);
    expect(conversionUnitOptions("g").map((o) => o.value)).toEqual(["µg", "mg", "g", "kg"]);
  });

  it("offers every measured unit for an item that is not counted in one", () => {
    const values = conversionUnitOptions("Pack").map((o) => o.value);
    expect(values).toContain("mL");
    expect(values).toContain("kg");
    expect(conversionUnitOptions(null).map((o) => o.value)).toContain("mL");
  });

  it("starts on the item's own unit when it is measured, otherwise mL", () => {
    expect(defaultConversionUnit("Litres")).toBe("litre");
    expect(defaultConversionUnit("mL")).toBe("mL");
    expect(defaultConversionUnit("Pack")).toBe("mL");
    expect(defaultConversionUnit(null)).toBe("mL");
  });
});

describe("resolveAmount", () => {
  const base = { name: "Formalin", kind: "UNITS" as const };

  it("converts to the item's own unit", () => {
    expect(resolveAmount({ ...base, unitOfMeasure: "mL", typed: 2, measureLabel: "litre" })).toEqual({ quantity: 2000, unit: "mL" });
    expect(resolveAmount({ ...base, unitOfMeasure: "litre", typed: 2000, measureLabel: "mL" })).toEqual({ quantity: 2, unit: "litre" });
    expect(resolveAmount({ ...base, unitOfMeasure: "litre", typed: 3, measureLabel: "litre" })).toEqual({ quantity: 3, unit: "litre" });
  });

  it("refuses a part of the item's unit, and says how to fix it", () => {
    const result = resolveAmount({ ...base, unitOfMeasure: "litre", typed: 10, measureLabel: "mL" });
    expect(result).toHaveProperty("error");
    expect((result as { error: string }).error).toMatch(/10 mL is 0\.01 litre/);
    expect((result as { error: string }).error).toMatch(/whole litre/);
  });

  it("refuses a unit of another kind", () => {
    const result = resolveAmount({ ...base, unitOfMeasure: "litre", typed: 1, measureLabel: "kg" });
    expect((result as { error: string }).error).toMatch(/cannot be used for Formalin/);
  });

  it("treats the unit as a label for loose pieces and for items that are not counted in a measured unit", () => {
    expect(resolveAmount({ ...base, kind: "PIECES", unitOfMeasure: "Pack", typed: 10, measureLabel: "mL" })).toEqual({ quantity: 10, unit: "mL" });
    expect(resolveAmount({ ...base, unitOfMeasure: "Roll", typed: 4, measureLabel: "mL" })).toEqual({ quantity: 4, unit: "mL" });
  });
});

describe("planUnitChange", () => {
  it("multiplies going to a smaller unit and divides going to a larger one", () => {
    expect(planUnitChange("litre", "mL")).toEqual({ kind: "RESCALE", multiply: 1000, divide: 1 });
    expect(planUnitChange("mL", "litre")).toEqual({ kind: "RESCALE", multiply: 1, divide: 1000 });
    expect(planUnitChange("kg", "g")).toEqual({ kind: "RESCALE", multiply: 1000, divide: 1 });
    expect(planUnitChange("dL", "cL")).toEqual({ kind: "RESCALE", multiply: 10, divide: 1 });
  });

  it("converts nothing for the same unit spelled differently, or for a unit that is only a label", () => {
    expect(planUnitChange("Litres", "litre")).toEqual({ kind: "NONE" });
    expect(planUnitChange("each", "each")).toEqual({ kind: "NONE" });
    expect(planUnitChange("each", "Pack")).toEqual({ kind: "RELABEL" });
    expect(planUnitChange("litre", "bottle")).toEqual({ kind: "RELABEL" });
  });

  it("flags a volume to mass change as incompatible", () => {
    expect(planUnitChange("litre", "kg")).toEqual({ kind: "INCOMPATIBLE" });
  });
});

describe("scaleQuantity", () => {
  const toMl = { kind: "RESCALE" as const, multiply: 1000, divide: 1 };
  const toLitre = { kind: "RESCALE" as const, multiply: 1, divide: 1000 };

  it("carries a quantity across exactly", () => {
    expect(scaleQuantity(1, toMl)).toBe(1000);
    expect(scaleQuantity(3000, toLitre)).toBe(3);
    expect(scaleQuantity(-2, toMl)).toBe(-2000);
  });

  it("keeps a part of the new unit, to the ledger's 6 decimals", () => {
    expect(scaleQuantity(1500, toLitre)).toBe(1.5);
    expect(scaleQuantity(2500, toLitre)).toBe(2.5);
  });

  it("refuses a part finer than 6 decimals, and a result the ledger cannot hold", () => {
    expect(scaleQuantity(0.0015, toLitre)).toBeNull();
    expect(scaleQuantity(2_000_000_000, toMl)).toBeNull();
  });

  it("rounds a division up to 6 decimals for targets and thresholds", () => {
    expect(scaleQuantityUp(1500, toLitre)).toBe(1.5);
    expect(scaleQuantityUp(0.0015, toLitre)).toBe(0.000002);
    expect(scaleQuantityUp(3, toMl)).toBe(3000);
  });
});

describe("stockUnitLabel", () => {
  it("uses the item's own unit when it is measured, otherwise the label typed", () => {
    expect(stockUnitLabel("litre", "mL")).toBe("litre");
    expect(stockUnitLabel("Pack", "mL")).toBe("mL");
  });
});

describe("toBaseUnits", () => {
  it("counts decimals exactly, without floating-point noise", () => {
    expect(toBaseUnits(0.1, "dL")).toBe(10_000);
    expect(toBaseUnits(0.3, "litre")).toBe(300_000);
    expect(toBaseUnits(2.5, "mL")).toBe(2_500);
    expect(toBaseUnits(1, "kg")).toBe(1_000_000_000);
  });

  it("is null for an amount finer than the smallest unit, zero, or a unit that is not measured", () => {
    expect(toBaseUnits(0.0000001, "litre")).toBeNull();
    expect(toBaseUnits(0, "mL")).toBeNull();
    expect(toBaseUnits(-1, "mL")).toBeNull();
    expect(toBaseUnits(5, "Pack")).toBeNull();
  });
});

describe("wholeAmountIn with decimals", () => {
  it("converts a decimal amount exactly when it comes to a whole number", () => {
    expect(wholeAmountIn(0.5, "litre", "mL")).toBe(500);
    expect(wholeAmountIn(0.1, "litre", "dL")).toBe(1);
    expect(wholeAmountIn(1.5, "litre", "dL")).toBe(15);
    expect(wholeAmountIn(2.5, "dL", "litre")).toBeNull();
  });
});

describe("finerUnitFor", () => {
  it("finds the coarsest finer unit that makes the amount whole", () => {
    expect(finerUnitFor(1, "dL", "litre")?.name).toBe("dL");
    expect(finerUnitFor(10, "mL", "litre")?.name).toBe("cL");
    expect(finerUnitFor(2.5, "mL", "litre")?.name).toBe("µL");
    expect(finerUnitFor(250, "mL", "litre")?.name).toBe("cL");
  });

  it("is null when nothing finer fits or the units are not of one kind", () => {
    expect(finerUnitFor(1, "µL", "µL")).toBeNull();
    expect(finerUnitFor(1, "mL", "kg")).toBeNull();
  });
});

describe("planLineAmount", () => {
  const base = { name: "Formalin", kind: "UNITS" as const };

  it("takes a whole amount of the item's own unit as it is", () => {
    expect(planLineAmount({ ...base, unitOfMeasure: "litre", typed: 1, measureLabel: "litre" })).toEqual({ quantity: 1, unit: "litre" });
    expect(planLineAmount({ ...base, unitOfMeasure: "mL", typed: 2, measureLabel: "litre" })).toEqual({ quantity: 2000, unit: "mL" });
    expect(planLineAmount({ ...base, unitOfMeasure: "litre", typed: 2000, measureLabel: "mL" })).toEqual({ quantity: 2, unit: "litre" });
  });

  it("keeps the item's own unit and holds a part of it (0.1 L comes off a litre item as 0.1 litre)", () => {
    expect(planLineAmount({ ...base, unitOfMeasure: "litre", typed: 1, measureLabel: "dL" })).toEqual({ quantity: 0.1, unit: "litre" });
    expect(planLineAmount({ ...base, unitOfMeasure: "litre", typed: 10, measureLabel: "mL" })).toEqual({ quantity: 0.01, unit: "litre" });
    expect(planLineAmount({ ...base, unitOfMeasure: "litre", typed: 0.5, measureLabel: "litre" })).toEqual({ quantity: 0.5, unit: "litre" });
    expect(planLineAmount({ ...base, unitOfMeasure: "litre", typed: 250, measureLabel: "mL" })).toEqual({ quantity: 0.25, unit: "litre" });
    expect(planLineAmount({ ...base, unitOfMeasure: "litre", typed: 1, measureLabel: "µL" })).toEqual({ quantity: 0.000001, unit: "litre" });
  });

  it("never asks for a unit change: no rescaleTo comes back", () => {
    const result = planLineAmount({ ...base, unitOfMeasure: "litre", typed: 1, measureLabel: "dL" });
    expect(result).not.toHaveProperty("rescaleTo");
  });

  it("refuses an amount needing more than 6 decimals of the item's unit", () => {
    expect(planLineAmount({ ...base, unitOfMeasure: "litre", typed: 0.0000001, measureLabel: "litre" })).toHaveProperty("error");
    expect(planLineAmount({ ...base, unitOfMeasure: "litre", typed: 0.5, measureLabel: "µL" })).toHaveProperty("error");
  });

  it("refuses an amount too small to count, and a unit of another kind", () => {
    expect(planLineAmount({ ...base, unitOfMeasure: "µL", typed: 0.5, measureLabel: "µL" })).toHaveProperty("error");
    expect((planLineAmount({ ...base, unitOfMeasure: "litre", typed: 1, measureLabel: "kg" }) as { error: string }).error).toMatch(/cannot be used for Formalin/);
    expect(planLineAmount({ ...base, unitOfMeasure: "litre", typed: 0, measureLabel: "litre" })).toHaveProperty("error");
  });

  it("makes a new item in the unit typed, decimals included", () => {
    expect(planLineAmount({ ...base, unitOfMeasure: null, typed: 3, measureLabel: "dL" })).toEqual({ quantity: 3, unit: "dL" });
    expect(planLineAmount({ ...base, unitOfMeasure: null, typed: 2.5, measureLabel: "litre" })).toEqual({ quantity: 2.5, unit: "litre" });
    expect(planLineAmount({ ...base, unitOfMeasure: null, typed: 4, measureLabel: "Bottle" })).toEqual({ quantity: 4, unit: "Bottle" });
    expect(planLineAmount({ ...base, unitOfMeasure: null, typed: 1.5, measureLabel: "Bottle" })).toHaveProperty("error");
  });

  it("keeps the unit a label for loose pieces and for items not counted in a measured unit, which need whole numbers", () => {
    expect(planLineAmount({ ...base, kind: "PIECES", unitOfMeasure: "Pack", typed: 10, measureLabel: "mL" })).toEqual({ quantity: 10, unit: "mL" });
    expect(planLineAmount({ ...base, unitOfMeasure: "Roll", typed: 4, measureLabel: "mL" })).toEqual({ quantity: 4, unit: "mL" });
    expect(planLineAmount({ ...base, kind: "PIECES", unitOfMeasure: "Pack", typed: 2.5, measureLabel: "mL" })).toHaveProperty("error");
  });
});

describe("decimal quantities", () => {
  it("rounds float noise away", () => {
    expect(roundQuantity(0.1 + 0.2)).toBe(0.3);
    expect(roundQuantity(0.3 - 0.1 - 0.2)).toBe(0);
    expect(roundQuantity(2.5)).toBe(2.5);
  });

  it("allows decimals only for measured units", () => {
    expect(acceptsDecimals("litre")).toBe(true);
    expect(acceptsDecimals("kg")).toBe(true);
    expect(acceptsDecimals("Pack")).toBe(false);
    expect(acceptsDecimals("Roll")).toBe(false);
    expect(acceptsDecimals(null)).toBe(false);
  });

  it("checks a quantity against the item's counting rule", () => {
    expect(isLedgerQuantity(3)).toBe(true);
    expect(isLedgerQuantity(0.1)).toBe(false);
    expect(isLedgerQuantity(0.1, true)).toBe(true);
    expect(isLedgerQuantity(0.1 + 0.2, true)).toBe(true);
    expect(isLedgerQuantity(0.0000001, true)).toBe(false);
    expect(isLedgerQuantity(Number.NaN, true)).toBe(false);
  });

  it("words the refusal for whole and for part numbers", () => {
    expect(quantityProblem(1)).toBeNull();
    expect(quantityProblem(0.5, true)).toBeNull();
    expect(quantityProblem(0.5)).toBe("Enter a whole number greater than zero");
    expect(quantityProblem(0, true)).toMatch(/greater than zero/);
    expect(quantityProblem(0, false, { allowZero: true })).toBeNull();
    expect(quantityProblem(-1, false, { allowZero: true })).toBe("Enter a whole number, zero or more");
  });
});

describe("receiving parts of a measured unit", () => {
  const litreItem = { unit: "litre", packSize: 1, packsPerCarton: null, testsPerUnit: null };

  it("accepts 2.5 litres of an item counted in litres", () => {
    const plan = planReceipt({ ...litreItem, entry: undefined, quantity: 2.5, serial: false });
    expect(plan).toMatchObject({ quantity: 2.5, packs: 0, cartons: 0 });
    expect(planReceipt({ ...litreItem, entry: "pieces", quantity: 0.1, serial: false })).toMatchObject({ quantity: 0.1 });
  });

  it("still needs whole numbers for packs, rolls, tests and bottles", () => {
    expect(planReceipt({ unit: "Pack", packSize: 10, packsPerCarton: null, testsPerUnit: null, entry: "pack", quantity: 1.5, serial: false })).toHaveProperty("error");
    expect(planReceipt({ unit: "Roll", packSize: 1, packsPerCarton: null, testsPerUnit: null, entry: undefined, quantity: 1.5, serial: false })).toHaveProperty("error");
    expect(planReceipt({ ...litreItem, testsPerUnit: 50, entry: undefined, quantity: 1.5, serial: false })).toHaveProperty("error");
    expect(planReceipt({ ...litreItem, entry: undefined, quantity: 1.5, serial: true })).toHaveProperty("error");
  });
});

describe("checkLineSet", () => {
  it("accepts several items taken and several made", () => {
    expect(checkLineSet({ inputIds: ["a", "b"], outputNames: ["10% formalin", "5% formalin"], outputIds: [null, "c"] })).toBeNull();
  });

  it("needs at least one of each", () => {
    expect(checkLineSet({ inputIds: [], outputNames: ["x"], outputIds: [null] })).toMatch(/at least one item to take/);
    expect(checkLineSet({ inputIds: ["a"], outputNames: [], outputIds: [] })).toMatch(/at least one item to make/);
  });

  it("refuses an item listed twice, or both taken and made", () => {
    expect(checkLineSet({ inputIds: ["a", "a"], outputNames: ["x"], outputIds: [null] })).toMatch(/listed twice/);
    expect(checkLineSet({ inputIds: ["a"], outputNames: ["X ", " x"], outputIds: [null, null] })).toMatch(/listed twice/);
    expect(checkLineSet({ inputIds: ["a"], outputNames: ["Formalin"], outputIds: ["a"] })).toMatch(/both taken and made/);
  });
});

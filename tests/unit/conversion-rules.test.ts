import { describe, expect, it } from "vitest";
import {
  MAX_OUTPUT_QUANTITY,
  inputItemProblem,
  inputMeasure,
  itemCodeFromName,
  outputExpiryDate,
  outputItemProblem,
  planConversion,
  type ConversionItem,
} from "../../server/domain/conversion-rules";
import { generateConversionCode, isValidConversionCode, parseConversionCode } from "../../lib/serial";

const concentrate: ConversionItem = {
  name: "Formalin 40%",
  trackingMode: "QUANTITY",
  unitOfMeasure: "Pack",
  packSize: 1000,
  testsPerUnit: null,
};
const dilute: ConversionItem = {
  name: "Formalin 10%",
  trackingMode: "QUANTITY",
  unitOfMeasure: "mL",
  packSize: 1,
  testsPerUnit: null,
};

describe("inputItemProblem", () => {
  it("accepts a pack of concentrate and a plain unit item", () => {
    expect(inputItemProblem(concentrate)).toBeNull();
    expect(inputItemProblem(dilute)).toBeNull();
  });

  it("refuses a serialized item", () => {
    expect(inputItemProblem({ ...concentrate, trackingMode: "SERIAL" })).toMatch(/serialized/);
  });

  it("refuses an item counted in tests", () => {
    expect(inputItemProblem({ ...concentrate, testsPerUnit: 200 })).toMatch(/counted in tests/);
  });
});

describe("outputItemProblem", () => {
  it("accepts a plain mL item", () => {
    expect(outputItemProblem(dilute)).toBeNull();
  });

  it("refuses a serialized item", () => {
    expect(outputItemProblem({ ...dilute, trackingMode: "SERIAL" })).toMatch(/serialized/);
  });

  it("refuses an item that is a pack of pieces or counted in tests", () => {
    expect(outputItemProblem({ ...dilute, unitOfMeasure: "Pack", packSize: 500 })).toMatch(/plain unit/);
    expect(outputItemProblem({ ...dilute, testsPerUnit: 100 })).toMatch(/plain unit/);
  });

  it("allows an item in a pack unit with pack size 1", () => {
    expect(outputItemProblem({ ...dilute, unitOfMeasure: "Pack", packSize: 1 })).toBeNull();
  });
});

describe("inputMeasure", () => {
  it("counts a pack item in loose pieces", () => {
    expect(inputMeasure(concentrate)).toEqual({ kind: "PIECES", packSize: 1000 });
  });

  it("counts anything else in its own unit", () => {
    expect(inputMeasure({ unitOfMeasure: "mL", packSize: 1 })).toEqual({ kind: "UNITS" });
    expect(inputMeasure({ unitOfMeasure: "Pack", packSize: 1 })).toEqual({ kind: "UNITS" });
    expect(inputMeasure({ unitOfMeasure: "Bottle", packSize: 12 })).toEqual({ kind: "UNITS" });
  });
});

describe("planConversion", () => {
  it("accepts any two whole amounts, with no ratio between them", () => {
    expect(planConversion(200, 2000)).toEqual({ inputQuantity: 200, outputQuantity: 2000 });
    expect(planConversion(1, 1)).toEqual({ inputQuantity: 1, outputQuantity: 1 });
    expect(planConversion(7, 3)).toEqual({ inputQuantity: 7, outputQuantity: 3 });
  });

  it("refuses an amount taken that is not a whole number of at least 1", () => {
    expect(planConversion(0, 10)).toHaveProperty("error");
    expect(planConversion(-5, 10)).toHaveProperty("error");
    expect(planConversion(2.5, 10)).toHaveProperty("error");
    expect(planConversion(Number.NaN, 10)).toHaveProperty("error");
  });

  it("refuses an amount made that is not a whole number of at least 1", () => {
    expect(planConversion(10, 0)).toHaveProperty("error");
    expect(planConversion(10, -1)).toHaveProperty("error");
    expect(planConversion(10, 1.5)).toHaveProperty("error");
    expect(planConversion(10, Number.NaN)).toHaveProperty("error");
  });

  it("refuses an amount made above the ledger limit and allows exactly the limit", () => {
    expect(planConversion(1, MAX_OUTPUT_QUANTITY)).toEqual({ inputQuantity: 1, outputQuantity: MAX_OUTPUT_QUANTITY });
    expect(planConversion(1, MAX_OUTPUT_QUANTITY + 1)).toHaveProperty("error");
  });
});

describe("outputExpiryDate", () => {
  const convertedOn = "2026-11-03";

  it("takes the earliest input expiry when no date is given", () => {
    expect(outputExpiryDate({ convertedOn, requested: null, inputExpiries: ["2027-03-01", "2026-12-15", null] })).toEqual({
      expiryDate: "2026-12-15",
    });
  });

  it("is null when no date is given and none of the input expires", () => {
    expect(outputExpiryDate({ convertedOn, requested: null, inputExpiries: [] })).toEqual({ expiryDate: null });
    expect(outputExpiryDate({ convertedOn, requested: null, inputExpiries: [null] })).toEqual({ expiryDate: null });
  });

  it("uses the date the lab gives when it is allowed", () => {
    expect(outputExpiryDate({ convertedOn, requested: "2026-12-01", inputExpiries: ["2026-12-15"] })).toEqual({
      expiryDate: "2026-12-01",
    });
    expect(outputExpiryDate({ convertedOn, requested: "2030-01-01", inputExpiries: [null] })).toEqual({
      expiryDate: "2030-01-01",
    });
  });

  it("allows today and the exact input expiry", () => {
    expect(outputExpiryDate({ convertedOn, requested: convertedOn, inputExpiries: [] })).toEqual({ expiryDate: convertedOn });
    expect(outputExpiryDate({ convertedOn, requested: "2026-12-15", inputExpiries: ["2026-12-15"] })).toEqual({
      expiryDate: "2026-12-15",
    });
  });

  it("refuses a date in the past", () => {
    expect(outputExpiryDate({ convertedOn, requested: "2026-11-02", inputExpiries: [] })).toEqual({ problem: "PAST" });
  });

  it("refuses a date later than the earliest input expiry", () => {
    expect(outputExpiryDate({ convertedOn, requested: "2026-12-16", inputExpiries: ["2027-03-01", "2026-12-15"] })).toEqual({
      problem: "AFTER_INPUT",
      latest: "2026-12-15",
    });
  });
});

describe("itemCodeFromName", () => {
  it("makes an upper case code of letters and digits joined by hyphens", () => {
    expect(itemCodeFromName("Formalin 10%", new Set())).toBe("FORMALIN-10");
    expect(itemCodeFromName("  working   stain (Giemsa)  ", new Set())).toBe("WORKING-STAIN-GIEMSA");
  });

  it("keeps the code to at most 30 characters with no trailing hyphen", () => {
    const code = itemCodeFromName("Phosphate buffered saline working solution for staining", new Set());
    expect(code.length).toBeLessThanOrEqual(30);
    expect(code).not.toMatch(/-$/);
  });

  it("falls back to ITEM when the name has no usable letters or digits", () => {
    expect(itemCodeFromName("%%", new Set())).toBe("ITEM");
    expect(itemCodeFromName("A", new Set())).toBe("ITEM");
  });

  it("adds -2, -3 and so on when the code is taken", () => {
    expect(itemCodeFromName("Formalin 10%", new Set(["FORMALIN-10"]))).toBe("FORMALIN-10-2");
    expect(itemCodeFromName("Formalin 10%", new Set(["FORMALIN-10", "FORMALIN-10-2"]))).toBe("FORMALIN-10-3");
  });
});

describe("conversion codes", () => {
  it("generates a CNV code that validates and normalises", () => {
    const code = generateConversionCode();
    expect(code).toMatch(/^CNV[0-9A-Z]{9}$/);
    expect(code).toHaveLength(12);
    expect(isValidConversionCode(code)).toBe(true);
    expect(parseConversionCode(code.toLowerCase())).toBe(code);
  });

  it("rejects a mistyped code and other kinds of code", () => {
    const code = generateConversionCode();
    const last = code.slice(-1);
    const wrongCheck = code.slice(0, -1) + (last === "0" ? "1" : "0");
    expect(isValidConversionCode(wrongCheck)).toBe(false);
    expect(parseConversionCode("BT7K2M9QXR4")).toBeNull();
    expect(parseConversionCode("")).toBeNull();
  });
});

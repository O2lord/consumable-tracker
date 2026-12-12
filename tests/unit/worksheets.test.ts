import { describe, expect, it } from "vitest";
import {
  CHEM_PATH,
  WORKSHEETS,
  bottleFitsWorksheet,
  findWorksheet,
  initialsOf,
  normalizeInvoiceNumber,
  parseResultValue,
  parseWorksheetEntry,
  worksheetsForLocation,
} from "@/lib/worksheets";

const sheet = (code: string) => {
  const w = findWorksheet(code);
  if (!w) throw new Error(`no worksheet ${code}`);
  return w;
};

describe("the worksheet config", () => {
  it("has the seven Chem Path books, one per paper book", () => {
    expect(WORKSHEETS.map((w) => w.code)).toEqual([
      "GLUCOSE",
      "HBA1C",
      "LIPID",
      "EUCR",
      "LFT",
      "HORMONE",
      "CA_PO4_UA",
    ]);
    expect(worksheetsForLocation(CHEM_PATH)).toHaveLength(7);
  });

  it("has unique worksheet codes and unique analyte codes within each worksheet", () => {
    expect(new Set(WORKSHEETS.map((w) => w.code)).size).toBe(WORKSHEETS.length);
    for (const w of WORKSHEETS) {
      expect(new Set(w.analytes.map((a) => a.code)).size).toBe(w.analytes.length);
      expect(w.analytes.length).toBeGreaterThan(0);
    }
  });

  it("makes single worksheets one column and panels more than one", () => {
    for (const w of WORKSHEETS) {
      if (w.kind === "single") expect(w.analytes).toHaveLength(1);
      else expect(w.analytes.length).toBeGreaterThan(1);
    }
  });

  it("keeps the analyte order of the paper books", () => {
    expect(sheet("EUCR").analytes.map((a) => a.label)).toEqual(["Na", "K", "Cl", "HCO3", "Urea", "Creatinine"]);
    expect(sheet("LFT").analytes.map((a) => a.label)).toEqual(["TB", "DB", "ALP", "AST", "ALT", "TP", "ALB"]);
    expect(sheet("LIPID").analytes.map((a) => a.label)).toEqual(["TC", "TG", "HDL", "LDL"]);
  });

  it("gives glucose its test types and HbA1c its per-row serial", () => {
    expect(sheet("GLUCOSE").testTypes).toEqual(["FBS", "RBS", "2hPP"]);
    expect(sheet("HBA1C").perRowSerial).toBeFalsy();
  });

  it("finds a worksheet by code, and none for an unknown code", () => {
    expect(findWorksheet("LIPID")?.name).toBe("Lipid profile");
    expect(findWorksheet("NOPE")).toBeUndefined();
    expect(findWorksheet(null)).toBeUndefined();
  });

  it("lists no worksheets for a location without a book, or no location", () => {
    expect(worksheetsForLocation("HAEMATOLOGY")).toEqual([]);
    expect(worksheetsForLocation(null)).toEqual([]);
    expect(worksheetsForLocation(undefined)).toEqual([]);
  });
});

describe("parseResultValue", () => {
  it("reads plain numbers", () => {
    expect(parseResultValue("140")).toEqual({ ok: true, value: 140 });
    expect(parseResultValue(" 4.1 ")).toEqual({ ok: true, value: 4.1 });
    expect(parseResultValue("0")).toEqual({ ok: true, value: 0 });
  });

  it("reads a comma as the decimal point", () => {
    expect(parseResultValue("5,6")).toEqual({ ok: true, value: 5.6 });
  });

  it("treats blank and dashes as not done", () => {
    for (const t of ["", "   ", "-", "\u2013", "\u2014", "--", null, undefined]) {
      expect(parseResultValue(t)).toEqual({ ok: true, value: undefined });
    }
  });

  it("refuses anything that is not a plain non-negative number", () => {
    for (const t of ["abc", "1e3", "-5", "+5", "<0.1", "4.1 mmol/L", "1.2.3", "12,345.6", "."]) {
      expect(parseResultValue(t).ok).toBe(false);
    }
  });

  it("refuses a number that is far too large", () => {
    expect(parseResultValue("100000")).toEqual({ ok: true, value: 100000 });
    expect(parseResultValue("100001").ok).toBe(false);
  });
});

describe("parseWorksheetEntry", () => {
  it("keeps the filled cells and leaves blanks out", () => {
    const r = parseWorksheetEntry(sheet("HORMONE"), { values: { lh: "4.2", fsh: "-", prl: "", e2: "120" } });
    expect(r).toEqual({
      ok: true,
      entry: { values: { lh: 4.2, e2: 120 }, testType: null, reagentSerial: null },
    });
  });

  it("ignores keys that are not on the worksheet", () => {
    const r = parseWorksheetEntry(sheet("LIPID"), { values: { tc: "5.1", nonsense: "9" } });
    expect(r.ok && Object.keys(r.entry.values)).toEqual(["tc"]);
  });

  it("needs at least one result", () => {
    const r = parseWorksheetEntry(sheet("LFT"), { values: { tb: "", db: "-" } });
    expect(r).toEqual({ ok: false, error: "Type at least one result.", fields: [] });
  });

  it("names the cells with a bad value", () => {
    const r = parseWorksheetEntry(sheet("EUCR"), { values: { na: "140", k: "four", urea: "x" } });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.fields).toEqual(["k", "urea"]);
      expect(r.error.startsWith("K:")).toBe(true);
    }
  });

  it("requires a glucose test type and accepts it in any case", () => {
    const w = sheet("GLUCOSE");
    const missing = parseWorksheetEntry(w, { values: { glucose: "5.2" } });
    expect(missing.ok).toBe(false);
    const wrong = parseWorksheetEntry(w, { values: { glucose: "5.2" }, testType: "XYZ" });
    expect(wrong.ok).toBe(false);
    const ok = parseWorksheetEntry(w, { values: { glucose: "5.2" }, testType: "2hpp" });
    expect(ok.ok && ok.entry.testType).toBe("2hPP");
  });

  it("does not ask for a test type on a book that has none, and ignores one that is sent", () => {
    const r = parseWorksheetEntry(sheet("LIPID"), { values: { tc: "5" }, testType: "FBS" });
    expect(r.ok && r.entry.testType).toBeNull();
  });

  it("keeps a reagent serial, trimmed, on a book that has one per row, and allows it blank", () => {
    const w = { ...sheet("HBA1C"), perRowSerial: true };
    const withSerial = parseWorksheetEntry(w, { values: { hba1c: "6.1" }, reagentSerial: "  AB123  " });
    expect(withSerial.ok && withSerial.entry.reagentSerial).toBe("AB123");
    const without = parseWorksheetEntry(w, { values: { hba1c: "6.1" }, reagentSerial: "  " });
    expect(without.ok && without.entry.reagentSerial).toBeNull();
  });

  it("refuses an over-long serial, and drops a serial on a book that keeps none", () => {
    const long = parseWorksheetEntry({ ...sheet("HBA1C"), perRowSerial: true }, { values: { hba1c: "6.1" }, reagentSerial: "x".repeat(41) });
    expect(long.ok).toBe(false);
    const other = parseWorksheetEntry(sheet("LIPID"), { values: { tc: "5" }, reagentSerial: "AB123" });
    expect(other.ok && other.entry.reagentSerial).toBeNull();
  });
});

describe("normalizeInvoiceNumber", () => {
  it("tidies case and spaces", () => {
    expect(normalizeInvoiceNumber(" in4123456 ")).toBe("IN4123456");
    expect(normalizeInvoiceNumber("IN 4123456")).toBe("IN4123456");
  });

  it("refuses what cannot be an IN", () => {
    for (const t of ["", "  ", null, undefined, "IN", "IN4/123", "-IN4123", "x".repeat(31)]) {
      expect(normalizeInvoiceNumber(t)).toBeNull();
    }
  });
});

describe("initialsOf", () => {
  it("takes the first letter of each word", () => {
    expect(initialsOf("Ade Bola Okafor")).toBe("ABO");
    expect(initialsOf("  musa   ibrahim ")).toBe("MI");
    expect(initialsOf("Mary-Ann Obi")).toBe("MO");
  });

  it("stops at four letters", () => {
    expect(initialsOf("A B C D E F")).toBe("ABCD");
  });

  it("gives nothing without a name", () => {
    expect(initialsOf(null)).toBeNull();
    expect(initialsOf("   ")).toBeNull();
  });
});

describe("bottleFitsWorksheet", () => {
  it("fits when a test reference starts with a code that feeds the book", () => {
    expect(bottleFitsWorksheet(["LIPID IXS12", "GXM IXS13"], sheet("LIPID"))).toBe(true);
    expect(bottleFitsWorksheet(["fbs IXS12"], sheet("GLUCOSE"))).toBe(true);
  });

  it("does not fit another book's test, or a bare IX number", () => {
    expect(bottleFitsWorksheet(["LFT IXS12"], sheet("LIPID"))).toBe(false);
    expect(bottleFitsWorksheet(["IXS12"], sheet("LIPID"))).toBe(false);
    expect(bottleFitsWorksheet([], sheet("LIPID"))).toBe(false);
  });

  it("fits nothing on a book the catalog has no code for yet", () => {
    expect(bottleFitsWorksheet(["LIPID IXS12"], sheet("HORMONE"))).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { lagosDayEnd, lagosDayStart } from "../../lib/day-code";
import { csvLine, registerFileStem, registerRangeLabel, registerTime, safeCell } from "../../lib/register-format";
import { rowMatches, searchTerms } from "../../lib/register-search";

describe("Lagos day bounds", () => {
  it("starts a Lagos day at 23:00 UTC the evening before, and ends it 24 hours later", () => {
    expect(lagosDayStart("2026-11-23").toISOString()).toBe("2026-11-22T23:00:00.000Z");
    expect(lagosDayEnd("2026-11-23").toISOString()).toBe("2026-11-23T23:00:00.000Z");
  });

  it("puts 23:59 and 00:00 Lagos time on different days", () => {
    const lastMinute = new Date("2026-11-23T22:59:00.000Z"); // 23:59 Lagos on the 23rd
    const midnight = new Date("2026-11-23T23:00:00.000Z"); // 00:00 Lagos on the 24th
    expect(lastMinute >= lagosDayStart("2026-11-23") && lastMinute < lagosDayEnd("2026-11-23")).toBe(true);
    expect(midnight < lagosDayEnd("2026-11-23")).toBe(false);
    expect(midnight >= lagosDayStart("2026-11-24")).toBe(true);
  });

  it("refuses something that is not a date", () => {
    expect(() => lagosDayStart("23/11/2026")).toThrow(RangeError);
    expect(() => lagosDayStart("2026-13-45")).toThrow(RangeError);
  });
});

describe("register search", () => {
  const fields = ["Adaeze Okonkwo", "INV-1001, INV-1002", "Full blood count", "PT123456789"];

  it("matches every term somewhere, ignoring case", () => {
    expect(rowMatches(fields, searchTerms("adaeze inv-1002"))).toBe(true);
    expect(rowMatches(fields, searchTerms("adaeze inv-9999"))).toBe(false);
  });

  it("matches everything when nothing is typed", () => {
    expect(rowMatches(fields, searchTerms("   "))).toBe(true);
    expect(rowMatches(fields, searchTerms(undefined))).toBe(true);
  });

  it("treats a day code as exact, so M1 does not pull in M10", () => {
    expect(rowMatches(fields, searchTerms("m1"), "M1")).toBe(true);
    expect(rowMatches(fields, searchTerms("m1"), "M10")).toBe(false);
    expect(rowMatches(fields, searchTerms("th14"), "TH14")).toBe(true);
  });

  it("still finds a name when a term only looks like a day code", () => {
    expect(rowMatches(["Su1ayman"], searchTerms("su1"), "M2")).toBe(true);
  });

  it("copes with a row that has no name (issued before go-live)", () => {
    expect(rowMatches([null, "INV-7"], searchTerms("inv-7"))).toBe(true);
    expect(rowMatches([null, "INV-7"], searchTerms("ade"))).toBe(false);
  });
});

describe("register export and labels", () => {
  it("shows time in Lagos, not the server's zone", () => {
    expect(registerTime(new Date("2026-11-23T22:59:00.000Z"))).toContain("11:59 pm");
    expect(registerTime(new Date("2026-11-23T23:00:00.000Z"))).toContain("24 Nov 2026");
  });

  it("guards formulas in CSV but leaves phone numbers alone", () => {
    expect(safeCell("=HYPERLINK(\"x\")")).toBe("'=HYPERLINK(\"x\")");
    expect(safeCell("@cmd")).toBe("'@cmd");
    expect(safeCell("-2+3+cmd")).toBe("'-2+3+cmd");
    expect(safeCell("+2348012345678")).toBe("+2348012345678");
    expect(safeCell("Adaeze")).toBe("Adaeze");
  });

  it("quotes CSV cells with commas and quotes", () => {
    expect(csvLine(["a,b", 'say "hi"', "plain"])).toBe('"a,b","say ""hi""","plain"');
  });

  it("names the file and the range", () => {
    expect(registerFileStem("collection", "2026-11-23", "2026-11-23")).toBe("collection-register-2026-11-23");
    expect(registerFileStem("issue", "2026-11-20", "2026-11-23")).toBe("issue-register-2026-11-20_to_2026-11-23");
    expect(registerRangeLabel("2026-11-23", "2026-11-23")).toContain("Monday");
  });
});

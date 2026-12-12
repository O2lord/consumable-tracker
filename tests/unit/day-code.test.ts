import { describe, expect, it } from "vitest";
import { dayLetter, formatDayCode, lagosDay } from "@/lib/day-code";

// Lagos is UTC+1 all year (no daylight saving), so 23:59 Lagos is 22:59Z and 00:00 Lagos is 23:00Z the day before.
// 2026-11-23 is a Monday.

describe("dayLetter", () => {
  it("gives each weekday its letter", () => {
    expect(dayLetter(new Date("2026-11-23T10:00:00+01:00"))).toBe("M");
    expect(dayLetter(new Date("2026-11-24T10:00:00+01:00"))).toBe("T");
    expect(dayLetter(new Date("2026-11-25T10:00:00+01:00"))).toBe("W");
    expect(dayLetter(new Date("2026-11-26T10:00:00+01:00"))).toBe("TH");
    expect(dayLetter(new Date("2026-11-27T10:00:00+01:00"))).toBe("F");
    expect(dayLetter(new Date("2026-11-28T10:00:00+01:00"))).toBe("S");
    expect(dayLetter(new Date("2026-11-29T10:00:00+01:00"))).toBe("SU");
  });

  it("keeps Tuesday T, Thursday TH, Saturday S and Sunday SU apart", () => {
    const letters = new Set(
      [24, 26, 28, 29].map((d) => dayLetter(new Date(`2026-11-${d}T12:00:00+01:00`))),
    );
    expect(letters).toEqual(new Set(["T", "TH", "S", "SU"]));
  });

  it("changes the letter at midnight Lagos time, not midnight UTC", () => {
    // Monday 23:59 Lagos is still Monday, even though it is 22:59 UTC.
    expect(dayLetter(new Date("2026-11-23T22:59:00Z"))).toBe("M");
    // 23:00 UTC Monday is 00:00 Tuesday in Lagos, so the letter has already changed.
    expect(dayLetter(new Date("2026-11-23T23:00:00Z"))).toBe("T");
    // The first and last minute of a day in Lagos.
    expect(dayLetter(new Date("2026-11-24T00:00:00+01:00"))).toBe("T");
    expect(dayLetter(new Date("2026-11-23T23:59:59+01:00"))).toBe("M");
  });

  it("rolls Sunday over to Monday at midnight Lagos", () => {
    expect(dayLetter(new Date("2026-11-29T22:59:00Z"))).toBe("SU");
    expect(dayLetter(new Date("2026-11-29T23:00:00Z"))).toBe("M");
  });

  it("uses the Lagos day when UTC is still on the previous date", () => {
    // 00:30 Tuesday in Lagos is 23:30 Monday in UTC.
    expect(dayLetter(new Date("2026-11-23T23:30:00Z"))).toBe("T");
  });

  it("rolls over a new year in Lagos time", () => {
    // 2026-12-31 is a Thursday; 23:00Z is already 1 January 2027 (a Friday) in Lagos.
    expect(dayLetter(new Date("2026-12-31T22:59:00Z"))).toBe("TH");
    expect(dayLetter(new Date("2026-12-31T23:00:00Z"))).toBe("F");
  });

  it("rejects an invalid date", () => {
    expect(() => dayLetter(new Date("not a date"))).toThrow(RangeError);
  });
});

describe("lagosDay", () => {
  it("gives the Lagos calendar date as YYYY-MM-DD", () => {
    expect(lagosDay(new Date("2026-11-23T10:00:00+01:00"))).toBe("2026-11-23");
  });

  it("moves to the next date at midnight Lagos", () => {
    expect(lagosDay(new Date("2026-11-23T22:59:00Z"))).toBe("2026-11-23");
    expect(lagosDay(new Date("2026-11-23T23:00:00Z"))).toBe("2026-11-24");
  });

  it("crosses month and year ends", () => {
    expect(lagosDay(new Date("2026-11-30T23:00:00Z"))).toBe("2026-12-01");
    expect(lagosDay(new Date("2026-12-31T23:00:00Z"))).toBe("2027-01-01");
  });
});

describe("formatDayCode", () => {
  it("joins the letter and the number", () => {
    expect(formatDayCode("M", 1)).toBe("M1");
    expect(formatDayCode("TH", 14)).toBe("TH14");
    expect(formatDayCode("SU", 120)).toBe("SU120");
  });

  it("rejects an unknown letter", () => {
    expect(() => formatDayCode("X", 1)).toThrow(RangeError);
    expect(() => formatDayCode("m", 1)).toThrow(RangeError);
  });

  it("rejects numbers that are not whole and positive", () => {
    expect(() => formatDayCode("M", 0)).toThrow(RangeError);
    expect(() => formatDayCode("M", -3)).toThrow(RangeError);
    expect(() => formatDayCode("M", 1.5)).toThrow(RangeError);
  });
});

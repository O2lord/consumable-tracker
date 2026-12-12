import { describe, expect, it } from "vitest";
import {
  DEFAULT_TITLES,
  formatMinute,
  parseClock,
  parseTitleList,
  resolvedTitle,
  sortTitles,
  titleForTime,
  titleLabel,
} from "@/lib/worksheets";

// Lagos is UTC+1 all year, so 14:00 in Lagos is 13:00 UTC.
const lagos = (h: number, m = 0) => new Date(Date.UTC(2026, 10, 28, h - 1, m));

describe("titleForTime with the default duty periods", () => {
  it("puts each Lagos time in its duty period, with the start included and the end excluded", () => {
    expect(titleForTime(DEFAULT_TITLES, lagos(8, 0))).toBe("Morning duty");
    expect(titleForTime(DEFAULT_TITLES, lagos(13, 59))).toBe("Morning duty");
    expect(titleForTime(DEFAULT_TITLES, lagos(14, 0))).toBe("Afternoon duty");
    expect(titleForTime(DEFAULT_TITLES, lagos(19, 59))).toBe("Afternoon duty");
    expect(titleForTime(DEFAULT_TITLES, lagos(20, 0))).toBe("Night duty");
  });

  it("runs night duty past midnight", () => {
    expect(titleForTime(DEFAULT_TITLES, lagos(23, 30))).toBe("Night duty");
    expect(titleForTime(DEFAULT_TITLES, lagos(0, 30))).toBe("Night duty");
    expect(titleForTime(DEFAULT_TITLES, lagos(7, 59))).toBe("Night duty");
  });

  it("finds nothing when no duty period covers the time, and ignores titles with no time", () => {
    const list = [
      { name: "Call", startMinute: null, endMinute: null },
      { name: "Day", startMinute: 8 * 60, endMinute: 16 * 60 },
    ];
    expect(titleForTime(list, lagos(12))).toBe("Day");
    expect(titleForTime(list, lagos(18))).toBeNull();
  });
});

describe("labels", () => {
  it("writes times the way the lab says them", () => {
    expect(formatMinute(8 * 60)).toBe("8am");
    expect(formatMinute(14 * 60)).toBe("2pm");
    expect(formatMinute(12 * 60)).toBe("12pm");
    expect(formatMinute(0)).toBe("12am");
    expect(formatMinute(8 * 60 + 30)).toBe("8:30am");
    expect(titleLabel(DEFAULT_TITLES[2])).toBe("Night duty (8pm-8am)");
    expect(titleLabel({ name: "Call", startMinute: null, endMinute: null })).toBe("Call");
  });

  it("reads a time field", () => {
    expect(parseClock("08:00")).toBe(480);
    expect(parseClock("23:59")).toBe(1439);
    expect(parseClock("")).toBeNull();
    expect(parseClock("24:00")).toBeNull();
    expect(parseClock("8am")).toBeNull();
  });
});

describe("sortTitles", () => {
  it("puts the duty periods first by start time, then the titles with no time in the order listed", () => {
    const sorted = sortTitles([
      { name: "Call", startMinute: null, endMinute: null },
      { name: "Night duty", startMinute: 20 * 60, endMinute: 8 * 60 },
      { name: "Teaching", startMinute: null, endMinute: null },
      { name: "Morning duty", startMinute: 8 * 60, endMinute: 14 * 60 },
    ]);
    expect(sorted.map((t) => t.name)).toEqual(["Morning duty", "Night duty", "Call", "Teaching"]);
  });
});

describe("parseTitleList", () => {
  it("accepts duty periods and a title with no time", () => {
    const r = parseTitleList([
      { name: "Morning duty", from: "08:00", to: "14:00" },
      { name: "Night duty", from: "20:00", to: "08:00" },
      { name: " Call ", from: "", to: "" },
    ]);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.titles[2]).toEqual({ name: "Call", startMinute: null, endMinute: null });
      expect(r.titles[1]).toEqual({ name: "Night duty", startMinute: 1200, endMinute: 480 });
    }
  });

  it("accepts an empty list, which means the defaults", () => {
    expect(parseTitleList([])).toEqual({ ok: true, titles: [] });
  });

  it("refuses a blank name, a repeated name, one time without the other, and equal times", () => {
    expect(parseTitleList([{ name: "  ", from: "", to: "" }]).ok).toBe(false);
    expect(
      parseTitleList([
        { name: "Call", from: "", to: "" },
        { name: "call", from: "", to: "" },
      ]).ok,
    ).toBe(false);
    expect(parseTitleList([{ name: "Day", from: "08:00", to: "" }]).ok).toBe(false);
    expect(parseTitleList([{ name: "Day", from: "08:00", to: "08:00" }]).ok).toBe(false);
  });

  it("refuses duty periods that overlap, including across midnight", () => {
    const overlap = parseTitleList([
      { name: "Morning", from: "08:00", to: "14:00" },
      { name: "Midday", from: "13:00", to: "17:00" },
    ]);
    expect(overlap.ok).toBe(false);
    if (!overlap.ok) expect(overlap.error).toContain("overlap");
    expect(
      parseTitleList([
        { name: "Night", from: "20:00", to: "08:00" },
        { name: "Early", from: "06:00", to: "09:00" },
      ]).ok,
    ).toBe(false);
  });

  it("allows periods that only touch, and refuses a list that is not a list", () => {
    expect(
      parseTitleList([
        { name: "Morning", from: "08:00", to: "14:00" },
        { name: "Afternoon", from: "14:00", to: "20:00" },
      ]).ok,
    ).toBe(true);
    expect(parseTitleList("nope").ok).toBe(false);
  });
});

describe("resolvedTitle", () => {
  const at = lagos(15);
  it("uses the title the row was saved with", () => {
    expect(resolvedTitle({ title: "Call", session: "ROUTINE", enteredAt: at }, DEFAULT_TITLES)).toBe("Call");
  });
  it("shows an old call-block row as Call", () => {
    expect(resolvedTitle({ title: null, session: "CALL", enteredAt: at }, DEFAULT_TITLES)).toBe("Call");
  });
  it("files an untitled row under the duty period of its time", () => {
    expect(resolvedTitle({ title: null, session: "ROUTINE", enteredAt: at }, DEFAULT_TITLES)).toBe("Afternoon duty");
  });
});

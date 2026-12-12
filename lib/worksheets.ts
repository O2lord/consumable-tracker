// Lab worksheets (docs/lab-worksheets.md): the paper result books, one per test, as configuration. A new book or a new
// department is an entry here, not a new screen. Pure, so it is easy to test. The server re-checks everything the screen
// sends with parseWorksheetEntry; nothing here is trusted from a device.


export interface WorksheetAnalyte {
  /** The key the value is stored under in worksheet_results.values. Lower case, never renamed once results exist. */
  code: string;
  /** The column heading, as the paper book writes it. */
  label: string;
  /** For display only. The paper books write no units, so none is set until the lab confirms them. */
  unit?: string;
}

export interface Worksheet {
  /** Stored on every result row. Never renamed once results exist. */
  code: string;
  name: string;
  /** The code of the location (department) whose bench keeps this book, for example CHEM-PATH. */
  locationCode: string;
  /** "single" is one value per row (glucose, HbA1c); "panel" is several columns. */
  kind: "panel" | "single";
  analytes: readonly WorksheetAnalyte[];
  /** Glucose: what the row is (FBS, RBS, 2hPP). When set, every row must carry one. */
  testTypes?: readonly string[];
  /** A book that writes a reagent serial on each row. Optional on entry. No book sets it now: in the HbA1c book the long number on each row is the IN. */
  perRowSerial?: boolean;
  /** The book has Q Control I and II rows at the top of each duty period (and title). */
  hasControls?: boolean;
  /** The catalog tests that feed this book. Empty where the catalog has no code yet. */
  catalogTestCodes: readonly string[];
}

export const CHEM_PATH = "CHEM-PATH";

export const WORKSHEETS: readonly Worksheet[] = [
  {
    code: "GLUCOSE",
    name: "Glucose",
    locationCode: CHEM_PATH,
    kind: "single",
    analytes: [{ code: "glucose", label: "Glucose" }],
    testTypes: ["FBS", "RBS", "2hPP"],
    catalogTestCodes: ["FBS"],
  },
  {
    code: "HBA1C",
    name: "HbA1c",
    locationCode: CHEM_PATH,
    kind: "single",
    // The long number on each row of the paper book is the IN (the lab confirmed), not a reagent serial.
    analytes: [{ code: "hba1c", label: "HbA1c" }],
    catalogTestCodes: ["HBA1C"],
  },
  {
    code: "LIPID",
    name: "Lipid profile",
    locationCode: CHEM_PATH,
    kind: "panel",
    analytes: [
      { code: "tc", label: "TC" },
      { code: "tg", label: "TG" },
      { code: "hdl", label: "HDL" },
      { code: "ldl", label: "LDL" },
    ],
    catalogTestCodes: ["LIPID"],
  },
  {
    code: "EUCR",
    name: "Electrolytes, urea & creatinine",
    locationCode: CHEM_PATH,
    kind: "panel",
    analytes: [
      { code: "na", label: "Na" },
      { code: "k", label: "K" },
      { code: "cl", label: "Cl" },
      { code: "hco3", label: "HCO3" },
      { code: "urea", label: "Urea" },
      { code: "creatinine", label: "Creatinine" },
    ],
    hasControls: true,
    catalogTestCodes: ["RFT"],
  },
  {
    code: "LFT",
    name: "LFT",
    locationCode: CHEM_PATH,
    kind: "panel",
    analytes: [
      { code: "tb", label: "TB" },
      { code: "db", label: "DB" },
      { code: "alp", label: "ALP" },
      { code: "ast", label: "AST" },
      { code: "alt", label: "ALT" },
      { code: "tp", label: "TP" },
      { code: "alb", label: "ALB" },
    ],
    hasControls: true,
    catalogTestCodes: ["LFT"],
  },
  {
    code: "HORMONE",
    name: "Hormone profile",
    locationCode: CHEM_PATH,
    kind: "panel",
    // Headings from the paper book's photo, confirmed by the lab: LH, FSH, PRL, PROG, E2, Testosterone.
    analytes: [
      { code: "lh", label: "LH" },
      { code: "fsh", label: "FSH" },
      { code: "prl", label: "PRL" },
      { code: "prog", label: "PROG" },
      { code: "e2", label: "E2" },
      { code: "testosterone", label: "Testosterone" },
    ],
    // One combined catalog test; the book records only the hormones that were done and dashes the rest.
    catalogTestCodes: ["HORMONE"],
  },
  {
    code: "CA_PO4_UA",
    name: "Calcium, phosphate & uric acid",
    locationCode: CHEM_PATH,
    kind: "panel",
    // Headings as the paper book writes them (confirmed by the lab): Ca²⁺, PO₄³⁻, Uric Acid, in this order.
    // Its Saturday call block has Control I and II rows of its own.
    analytes: [
      { code: "ca", label: "Ca²⁺" },
      { code: "po4", label: "PO₄³⁻" },
      { code: "ua", label: "Uric Acid" },
    ],
    hasControls: true,
    // One combined catalog test; the book records only the columns that were done and dashes the rest.
    catalogTestCodes: ["CA-PO4-UA"],
  },
];

export function findWorksheet(code: string | null | undefined): Worksheet | undefined {
  return WORKSHEETS.find((w) => w.code === code);
}

/** The books kept at one location, in the order above. Empty for a location with none, which hides Lab > Worksheets. */
export function worksheetsForLocation(locationCode: string | null | undefined): Worksheet[] {
  if (!locationCode) return [];
  return WORKSHEETS.filter((w) => w.locationCode === locationCode);
}

// --- creating a worksheet ------------------------------------------------------------------------

export const MAX_WORKSHEET_COLUMNS = 12;
export const MAX_COLUMN_LABEL = 20;

export type ParsedColumns = { ok: true; analytes: WorksheetAnalyte[] } | { ok: false; error: string };

/**
 * The columns typed in the Create worksheet form: one per line (a comma works too). Each label is kept as typed; its code
 * (the key values are stored under) is the label in lower case without spaces or punctuation.
 */
export function parseWorksheetColumns(text: string | null | undefined): ParsedColumns {
  const labels = (text ?? "")
    .split(/[\n,]/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (labels.length === 0) return { ok: false, error: "Add at least one column." };
  if (labels.length > MAX_WORKSHEET_COLUMNS) return { ok: false, error: `Most ${MAX_WORKSHEET_COLUMNS} columns.` };
  const analytes: WorksheetAnalyte[] = [];
  for (const label of labels) {
    if (label.length > MAX_COLUMN_LABEL) return { ok: false, error: `Keep each column name under ${MAX_COLUMN_LABEL} characters.` };
    const code = label.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (!code || !/^[a-z]/.test(code)) return { ok: false, error: `Start the column "${label}" with a letter.` };
    if (analytes.some((a) => a.code === code)) return { ok: false, error: `The column "${label}" is listed twice.` };
    analytes.push({ code, label });
  }
  return { ok: true, analytes };
}

/** The code stored on every result of a created worksheet: the location's code and the name, upper case, at most 40. */
export function worksheetCodeFor(locationCode: string, name: string): string {
  const slug = `${locationCode}_${name}`.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return slug.slice(0, 40);
}

// --- duty periods, titles and controls --------------------------------------------------------------

/**
 * A title a result can be saved under (Lab > Worksheets > Settings). With a window it is a duty period ("Morning duty",
 * 8am to 2pm); without one it is just a name ("Call"). Minutes are after midnight, Lagos time, and a window may run past
 * midnight (night duty, 8pm to 8am).
 */
export interface TitleDef {
  name: string;
  startMinute: number | null;
  endMinute: number | null;
}

/** What a location uses until it saves its own list: the lab's three duty periods. */
export const DEFAULT_TITLES: readonly TitleDef[] = [
  { name: "Morning duty", startMinute: 8 * 60, endMinute: 14 * 60 },
  { name: "Afternoon duty", startMinute: 14 * 60, endMinute: 20 * 60 },
  { name: "Night duty", startMinute: 20 * 60, endMinute: 8 * 60 },
];

/** The most titles one location can keep. */
export const MAX_TITLES = 20;

const lagosClockFormat = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** Minutes after midnight in Lagos. */
export function lagosMinuteOfDay(at: Date): number {
  const parts = lagosClockFormat.formatToParts(at);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return (part("hour") % 24) * 60 + part("minute");
}

export const isTimed = (t: TitleDef): t is TitleDef & { startMinute: number; endMinute: number } =>
  t.startMinute !== null && t.endMinute !== null;

/** True when the minute of the day falls in the title's window (the start is included, the end is not). */
function windowHas(t: TitleDef, minute: number): boolean {
  if (!isTimed(t)) return false;
  return t.startMinute < t.endMinute ? minute >= t.startMinute && minute < t.endMinute : minute >= t.startMinute || minute < t.endMinute;
}

/** The name of the timed title a moment falls in, by Lagos time, or null when none does. */
export function titleForTime(titles: readonly TitleDef[], at: Date): string | null {
  const minute = lagosMinuteOfDay(at);
  return titles.find((t) => windowHas(t, minute))?.name ?? null;
}

/** "8am", "2pm", "8:30am". */
export function formatMinute(total: number): string {
  const h = Math.floor(total / 60) % 24;
  const m = total % 60;
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}${m ? `:${String(m).padStart(2, "0")}` : ""}${h < 12 ? "am" : "pm"}`;
}

/** "Afternoon duty (2pm-8pm)", or just the name when it has no time. */
export const titleLabel = (t: TitleDef): string =>
  isTimed(t) ? `${t.name} (${formatMinute(t.startMinute)}-${formatMinute(t.endMinute)})` : t.name;

/** The label for a title name as stored on a row: with its times when the list has it, else the name alone. */
export const labelForName = (titles: readonly TitleDef[], name: string): string => {
  const found = titles.find((t) => t.name.toLowerCase() === name.toLowerCase());
  return found ? titleLabel(found) : name;
};

/** Duty periods first, by the time they start in the day, then the titles with no time in the order they were listed. */
export function sortTitles(titles: readonly TitleDef[]): TitleDef[] {
  const timed = titles.filter(isTimed).sort((a, b) => a.startMinute - b.startMinute);
  return [...timed, ...titles.filter((t) => !isTimed(t))];
}

/** "08:00" from a time field to minutes, or null for blank or anything else. */
export function parseClock(s: unknown): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(typeof s === "string" ? s.trim() : "");
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h < 24 && min < 60 ? h * 60 + min : null;
}

/** Minutes to "08:00", for a time field. */
export const clockOf = (minute: number): string =>
  `${String(Math.floor(minute / 60) % 24).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;

export const MAX_TITLE_LENGTH = 40;
/** A title as typed, tidied: spaces squeezed, blank means none. */
export const normalizeTitle = (t: string | null | undefined): string | null => {
  const s = (t ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_TITLE_LENGTH);
  return s || null;
};

/**
 * Reads the list typed in Settings: each line is a name with, optionally, a "from" and a "to" time ("08:00"). A time is
 * given for both or for neither, the two must differ, names must not repeat, and two duty periods must not overlap.
 */
export function parseTitleList(raw: unknown): { ok: true; titles: TitleDef[] } | { ok: false; error: string } {
  if (!Array.isArray(raw)) return { ok: false, error: "That list was not understood. Reload the page and try again." };
  if (raw.length > MAX_TITLES) return { ok: false, error: `Keep the list to ${MAX_TITLES} titles or fewer.` };
  const titles: TitleDef[] = [];
  for (const item of raw) {
    const o = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    const name = normalizeTitle(typeof o.name === "string" ? o.name : "");
    if (!name) return { ok: false, error: "Every title needs a name. Fill it in or remove the line." };
    if (titles.some((t) => t.name.toLowerCase() === name.toLowerCase())) return { ok: false, error: `"${name}" is listed twice.` };
    const from = typeof o.from === "string" ? o.from.trim() : "";
    const to = typeof o.to === "string" ? o.to.trim() : "";
    if (!from && !to) {
      titles.push({ name, startMinute: null, endMinute: null });
      continue;
    }
    const start = parseClock(from);
    const end = parseClock(to);
    if (start === null || end === null) return { ok: false, error: `"${name}": give both a from and a to time, or leave both empty.` };
    if (start === end) return { ok: false, error: `"${name}": the from and to times must be different.` };
    titles.push({ name, startMinute: start, endMinute: end });
  }
  // Two duty periods must not share a minute, or a result saved then could belong to either.
  const owner: (string | undefined)[] = new Array(1440).fill(undefined);
  for (const t of titles.filter(isTimed)) {
    for (let i = 0, m = t.startMinute; i < 1440; i += 1, m = (m + 1) % 1440) {
      if (m === t.endMinute) break;
      if (owner[m] !== undefined) return { ok: false, error: `"${owner[m]}" and "${t.name}" overlap. Change their times so they do not.` };
      owner[m] = t.name;
    }
  }
  return { ok: true, titles };
}

/**
 * The routine run, or the out-of-routine "call" block the books keep apart ("Saturday call"). Rows entered before titles
 * existed carry this; the app shows a CALL row as titled "Call". New rows do not use it.
 */
export const SESSIONS = ["ROUTINE", "CALL"] as const;
export type WorksheetSession = (typeof SESSIONS)[number];
/** Q Control I and II. */
export const CONTROL_NUMBERS = [1, 2] as const;
export type ControlNo = (typeof CONTROL_NUMBERS)[number];

/** The title a stored row shows: its own, or "Call" for a row from before titles existed. */
export const effectiveTitle = (row: { title: string | null; session: WorksheetSession }): string | null =>
  row.title ?? (row.session === "CALL" ? "Call" : null);
/**
 * The title a stored row is grouped under: its own, "Call" for a row from before titles existed, else the duty period its
 * time of entry falls in (so a row saved "by time", or before titles existed, still lands in the right block).
 */
export const resolvedTitle = (
  row: { title: string | null; session: WorksheetSession; enteredAt: Date },
  titles: readonly TitleDef[],
): string | null => effectiveTitle(row) ?? titleForTime(titles, row.enteredAt);
/** How the paper writes it: Q Control I, Q Control II. */
export const controlLabel = (n: number) => `Q Control ${n === 2 ? "II" : "I"}`;

// --- reading what was typed ----------------------------------------------------------------------

/** A dash, or nothing: the test was not done. The paper books write "-" in the cell. */
const NOT_DONE = /^[-\u2013\u2014]*$/;
const NUMBER = /^\d+(\.\d{1,6})?$/;
/** Far above any real result, so a stray extra digit or a pasted number is caught. */
export const MAX_RESULT_VALUE = 100000;
export const MAX_SERIAL_LENGTH = 40;

export type ParsedValue = { ok: true; value: number | undefined } | { ok: false; error: string };

/**
 * One cell. Blank or a dash is "not done" (undefined, so the key is left out). Otherwise a plain non-negative number;
 * a comma is read as the decimal point. No units, no signs, no "<": the books hold figures only.
 */
export function parseResultValue(text: string | null | undefined): ParsedValue {
  const t = (text ?? "").trim().replace(",", ".");
  if (NOT_DONE.test(t)) return { ok: true, value: undefined };
  if (!NUMBER.test(t)) return { ok: false, error: "Type a number, or leave it blank." };
  const value = Number(t);
  if (!Number.isFinite(value) || value > MAX_RESULT_VALUE) return { ok: false, error: "That number is too large." };
  return { ok: true, value };
}

export interface WorksheetEntryInput {
  /** Analyte code -> what was typed. */
  values: Readonly<Record<string, string | null | undefined>>;
  testType?: string | null;
  reagentSerial?: string | null;
}

export interface ParsedEntry {
  /** Analyte code -> number, with the blanks left out. */
  values: Record<string, number>;
  testType: string | null;
  reagentSerial: string | null;
}

export type ParsedEntryResult =
  | { ok: true; entry: ParsedEntry }
  | { ok: false; error: string; /** Analyte codes with a problem, for marking the cells. */ fields: string[] };

/**
 * Checks one row for a worksheet: every value is a number or blank, at least one is filled, the test type is one of the
 * book's (and required when the book has them), and the serial only counts on a book that keeps one per row.
 */
export function parseWorksheetEntry(worksheet: Worksheet, input: WorksheetEntryInput): ParsedEntryResult {
  const values: Record<string, number> = {};
  const bad: { code: string; label: string; error: string }[] = [];
  for (const analyte of worksheet.analytes) {
    const parsed = parseResultValue(input.values[analyte.code]);
    if (!parsed.ok) bad.push({ code: analyte.code, label: analyte.label, error: parsed.error });
    else if (parsed.value !== undefined) values[analyte.code] = parsed.value;
  }
  if (bad.length) {
    const first = bad[0];
    return { ok: false, error: `${first.label}: ${first.error}`, fields: bad.map((b) => b.code) };
  }
  if (Object.keys(values).length === 0) {
    return { ok: false, error: "Type at least one result.", fields: [] };
  }

  let testType: string | null = null;
  if (worksheet.testTypes?.length) {
    const wanted = (input.testType ?? "").trim();
    const match = worksheet.testTypes.find((t) => t.toLowerCase() === wanted.toLowerCase());
    if (!match) return { ok: false, error: `Choose the test: ${worksheet.testTypes.join(", ")}.`, fields: [] };
    testType = match;
  }

  let reagentSerial: string | null = null;
  if (worksheet.perRowSerial) {
    const serial = (input.reagentSerial ?? "").trim();
    if (serial.length > MAX_SERIAL_LENGTH) {
      return { ok: false, error: `The reagent serial is too long (most ${MAX_SERIAL_LENGTH} characters).`, fields: [] };
    }
    reagentSerial = serial || null;
  }

  return { ok: true, entry: { values, testType, reagentSerial } };
}

// --- the IN, the patient's initials, and which bottles fit a book ----------------------------------

const INVOICE_NUMBER = /^[A-Z0-9][A-Z0-9-]{2,29}$/;

/** What was typed as the IN, tidied (spaces dropped, upper case), or null when it cannot be an IN. */
export function normalizeInvoiceNumber(text: string | null | undefined): string | null {
  const t = (text ?? "").replace(/\s+/g, "").toUpperCase();
  return INVOICE_NUMBER.test(t) ? t : null;
}

/**
 * The initials the paper books carry instead of a name: the first letter of each word, up to four. Worked out when a day
 * is read, from the decrypted name on the collection row, and never stored. Null when there is no name.
 */
export function initialsOf(name: string | null | undefined): string | null {
  const words = (name ?? "").split(/[\s.]+/).filter(Boolean);
  if (words.length === 0) return null;
  return words
    .slice(0, 4)
    .map((w) => w.charAt(0).toUpperCase())
    .join("");
}

/**
 * Whether a collected bottle carries a test that feeds this worksheet. A register test reference is the catalog code and
 * the IX number ("FBS IXS797"), so the code is its first word. Used only to list fitting bottles first: any bottle can
 * still be chosen.
 */
export function bottleFitsWorksheet(testRefs: readonly string[], worksheet: Worksheet): boolean {
  if (worksheet.catalogTestCodes.length === 0) return false;
  const codes = new Set(worksheet.catalogTestCodes.map((c) => c.toUpperCase()));
  return testRefs.some((ref) => codes.has(ref.trim().split(/\s+/)[0]?.toUpperCase() ?? ""));
}

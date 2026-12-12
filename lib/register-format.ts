// What the two registers show, as plain text cells. One place for the page, the print view and the export, so the
// three can never disagree about the columns (docs/registers.md, section 2). Times are shown in Lagos time.

import { REGISTER_TIME_ZONE } from "./day-code";

export interface IssueRegisterRow {
  id: string;
  issuedAt: Date;
  invoiceNumbers: string[];
  patientName: string;
  /** The patient's hospital number (MRN). Null when the row has none and its bottle's links are gone. */
  hospitalNo: string | null;
  sex: string;
  ageText: string;
  tests: string[];
  /** Test code and IX number, "GXM IXS797". Empty for a row written before this was recorded. */
  testRefs: string[];
  serial: string;
  /** Shown in the details pop-up only, not as columns. */
  issuedByName: string;
  locationName: string;
}

export interface CollectionRegisterRow {
  id: string;
  collectedAt: Date;
  /** The Lagos calendar date, YYYY-MM-DD. */
  day: string;
  dayNo: number;
  dayCode: string;
  /** The department (lab) whose book the code is in. */
  locationName: string;
  invoiceNumbers: string[];
  /** Null for a bottle issued before the registers went live (no issue row to copy from). */
  patientName: string | null;
  hospitalNo: string | null;
  ageText: string | null;
  sex: string | null;
  patientLocation: string | null;
  patientPhone: string | null;
  specimen: string | null;
  tests: string[];
  testRefs: string[];
  serial: string;
  collectedByName: string;
}

export type RegisterTab = "issue" | "collection";

export const ISSUE_COLUMNS = [
  "Time issued",
  "Invoice no.",
  "Hospital no.",
  "Name",
  "Sex",
  "Age",
  "Test(s)",
  "IX no.",
  "Bottle",
] as const;

/**
 * On screen the time, the hospital number and the bottle are not columns (they took room): a details button opens them
 * in a pop-up instead. The exports keep all three, as the paper book had them.
 */
const ISSUE_POPUP_ONLY: readonly string[] = ["Time issued", "Hospital no.", "Bottle"];
const issueOnScreen = ISSUE_COLUMNS.map((c) => !ISSUE_POPUP_ONLY.includes(c));
export const ISSUE_SCREEN_COLUMNS: readonly string[] = ISSUE_COLUMNS.filter((_, i) => issueOnScreen[i]);

export const COLLECTION_COLUMNS = [
  "Code",
  "Department",
  "Invoice no.",
  "Hospital no.",
  "Name",
  "Age",
  "Sex",
  "Ward",
  "Bed",
  "Phone",
  "Specimen",
  "Test(s)",
  "IX no.",
  "Time collected",
  "Collected by",
  "Bottle",
] as const;

/**
 * On screen the department, time collected, collected by and bottle are not columns (they took room): the details button
 * opens them in a pop-up instead. The exports keep every column.
 */
const COLLECTION_POPUP_ONLY: readonly string[] = ["Department", "Hospital no.", "Time collected", "Collected by", "Bottle"];
const collectionOnScreen = COLLECTION_COLUMNS.map((c) => !COLLECTION_POPUP_ONLY.includes(c));
export const COLLECTION_SCREEN_COLUMNS: readonly string[] = COLLECTION_COLUMNS.filter((_, i) => collectionOnScreen[i]);

const timeFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: REGISTER_TIME_ZONE,
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
});

/** "23 Nov 2026, 11:37 pm" in Lagos time. */
export function registerTime(date: Date): string {
  return timeFormat.format(date).replace(/\b(am|pm)\b/i, (m) => m.toLowerCase());
}

/** "Monday, 23 November 2026" for a YYYY-MM-DD date. */
export function registerDayLabel(day: string): string {
  const d = new Date(`${day}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return day;
  return d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

/** The title for a range: one day, or "from - to". */
export function registerRangeLabel(from: string, to: string): string {
  return from === to ? registerDayLabel(from) : `${registerDayLabel(from)} to ${registerDayLabel(to)}`;
}

const sexLabel = (sex: string | null) => (sex ? sex.charAt(0).toUpperCase() + sex.slice(1).toLowerCase() : "");
const list = (values: readonly string[]) => values.join(", ");
/** "26 years" is shown as "26", since years are the usual unit. Months, weeks and days keep their unit ("8 months"). */
const ageLabel = (age: string | null) => (age ?? "").trim().replace(/^(\d+)\s*(?:years?|yrs?|y)\.?$/i, "$1");
/**
 * The test and its IX number as two separate cells. Each stored ref is "GXM IXS797" (code, then IX number); a ref with
 * no code is the IX number alone. A row written before refs were recorded has only the test names, so its IX cell is empty.
 */
function testAndIx(r: { tests: readonly string[]; testRefs: readonly string[] }): { test: string; ix: string } {
  if (!r.testRefs.length) return { test: list(r.tests), ix: "" };
  const codes: string[] = [];
  const ixs: string[] = [];
  for (const ref of r.testRefs) {
    const at = ref.lastIndexOf(" ");
    if (at === -1) ixs.push(ref);
    else {
      codes.push(ref.slice(0, at));
      ixs.push(ref.slice(at + 1));
    }
  }
  return { test: list(codes), ix: list(ixs) };
}

export function issueCells(r: IssueRegisterRow): string[] {
  return [
    registerTime(r.issuedAt),
    list(r.invoiceNumbers),
    r.hospitalNo ?? "",
    r.patientName,
    sexLabel(r.sex),
    ageLabel(r.ageText),
    testAndIx(r).test,
    testAndIx(r).ix,
    r.serial,
  ];
}

/** The cells shown on screen: the same as issueCells without the pop-up-only columns. */
export function issueScreenCells(r: IssueRegisterRow): string[] {
  return issueCells(r).filter((_, i) => issueOnScreen[i]);
}

/** The heading of the details pop-up: the hospital number, or the name for a row that has none. */
export const issueDetailsTitle = (r: IssueRegisterRow): string => r.hospitalNo || r.patientName;

/** Everything about one issued bottle, for the details pop-up. Strings only, so it can go to a client component. */
export function issueDetails(r: IssueRegisterRow): { label: string; value: string }[] {
  return [
    { label: "Time issued", value: registerTime(r.issuedAt) },
    { label: "Name", value: r.patientName },
    { label: "Sex", value: sexLabel(r.sex) },
    { label: "Age", value: ageLabel(r.ageText) },
    { label: "Invoice no.", value: list(r.invoiceNumbers) },
    { label: "Test(s)", value: testAndIx(r).test },
    { label: "IX no.", value: testAndIx(r).ix },
    { label: "Bottle", value: r.serial },
    { label: "Issued by", value: r.issuedByName },
    { label: "Issued at", value: r.locationName },
  ];
}

/**
 * Splits a patient's location such as "Male Medical Ward, Bed 1" into the ward, abbreviated to the first letters of its
 * words ("MMW"), and the bed number ("1"). A one-word ward ("ICU") is kept as written, and small joining words
 * (and, of, the) are left out of the letters. A location with no bed part is all ward.
 */
export function wardAndBed(location: string | null): { ward: string; bed: string } {
  const text = (location ?? "").trim();
  if (!text) return { ward: "", bed: "" };
  const comma = text.lastIndexOf(",");
  const wardText = (comma === -1 ? text : text.slice(0, comma)).trim();
  const bedText = comma === -1 ? "" : text.slice(comma + 1).trim();
  const bed = bedText.replace(/^bed\b[\s.:#-]*/i, "").trim();
  const words = wardText.split(/\s+/).filter((w) => w && w !== "&" && !/^(and|of|the)$/i.test(w));
  const ward = words.length > 1 ? words.map((w) => w.charAt(0).toUpperCase()).join("") : wardText;
  return { ward, bed };
}

export function collectionCells(r: CollectionRegisterRow): string[] {
  const { ward, bed } = wardAndBed(r.patientLocation);
  return [
    r.dayCode,
    r.locationName,
    list(r.invoiceNumbers),
    r.hospitalNo ?? "",
    r.patientName ?? "",
    ageLabel(r.ageText),
    sexLabel(r.sex),
    ward,
    bed,
    r.patientPhone ?? "",
    r.specimen ?? "",
    testAndIx(r).test,
    testAndIx(r).ix,
    registerTime(r.collectedAt),
    r.collectedByName,
    r.serial,
  ];
}

/** The cells shown on screen: the same as collectionCells without the pop-up-only columns. */
export function collectionScreenCells(r: CollectionRegisterRow): string[] {
  return collectionCells(r).filter((_, i) => collectionOnScreen[i]);
}

/** The heading of the details pop-up: the hospital number, or the name (or day code) for a row that has none. */
export const collectionDetailsTitle = (r: CollectionRegisterRow): string => r.hospitalNo || r.patientName || r.dayCode;

/** Everything about one collected bottle, for the details pop-up. Strings only, so it can go to a client component. */
export function collectionDetails(r: CollectionRegisterRow): { label: string; value: string }[] {
  const { test, ix } = testAndIx(r);
  const { ward, bed } = wardAndBed(r.patientLocation);
  return [
    { label: "Code", value: r.dayCode },
    { label: "Department", value: r.locationName },
    { label: "Time collected", value: registerTime(r.collectedAt) },
    { label: "Collected by", value: r.collectedByName },
    { label: "Bottle", value: r.serial },
    { label: "Name", value: r.patientName ?? "" },
    { label: "Sex", value: sexLabel(r.sex) },
    { label: "Age", value: ageLabel(r.ageText) },
    { label: "Invoice no.", value: list(r.invoiceNumbers) },
    { label: "Location", value: r.patientLocation ?? "" },
    { label: "Ward", value: ward },
    { label: "Bed", value: bed },
    { label: "Phone", value: r.patientPhone ?? "" },
    { label: "Specimen", value: r.specimen ?? "" },
    { label: "Test(s)", value: test },
    { label: "IX no.", value: ix },
  ];
}

/**
 * A CSV cell safe to open in a spreadsheet: one that starts with = or @ (or + or - followed by anything other than
 * digits, spaces and brackets) would be read as a formula, so it gets a leading apostrophe. A phone number such as
 * +2348012345678 is left alone. Names and locations come from outside, so this is applied to every CSV cell. (An .xlsx
 * cell written as a string is never a formula, so it needs no such guard.)
 */
export function safeCell(value: string): string {
  return /^[=@\t\r]/.test(value) || /^[+-](?![\d\s()-]*$)/.test(value) ? `'${value}` : value;
}

/** One CSV line (RFC 4180 quoting). */
export function csvLine(cells: readonly string[]): string {
  return cells.map((c) => `"${safeCell(c).replace(/"/g, '""')}"`).join(",");
}

/** File name stem for an export: registers-collection-2026-11-23 or registers-issue-2026-11-20_to_2026-11-23. A department adds its name. */
export function registerFileStem(tab: RegisterTab, from: string, to: string, department?: string): string {
  const dept = department ? `-${department.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")}` : "";
  return `${tab}-register${dept}-${from === to ? from : `${from}_to_${to}`}`;
}

import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { and, asc, eq, gte, isNull, lte, notExists, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { DbOrTx } from "../audit/events";
import { db } from "../db/client";
import { isUniqueViolation } from "../db/errors";
import { collectionRegisterEntries, locations, users, worksheetDefinitions, worksheetResults, worksheetTitles } from "../db/schema";
import { NotFoundError, ValidationError } from "../domain/errors";
import { resolveWorkLocation } from "../domain/issue-rules";
import type { Actor } from "../domain/types";
import { dayLetter, formatDayCode, lagosDay, lagosDayStart } from "../../lib/day-code";
import { searchTerms } from "../../lib/register-search";
import {
  DEFAULT_TITLES,
  bottleFitsWorksheet,
  controlLabel,
  findWorksheet,
  initialsOf,
  normalizeInvoiceNumber,
  normalizeTitle,
  parseTitleList,
  parseWorksheetColumns,
  parseWorksheetEntry,
  resolvedTitle,
  sortTitles,
  titleForTime,
  worksheetCodeFor,
  worksheetsForLocation,
  type TitleDef,
  type Worksheet,
} from "../../lib/worksheets";
import {
  addControlSchema,
  addResultSchema,
  voidResultSchema,
  worksheetDaySchema,
  type AddControlInput,
  type AddResultInput,
  type VoidResultInput,
} from "../../types/worksheet";
import { listCollectionRegister } from "./register.service";

// The lab worksheets (docs/lab-worksheets.md): the paper result books, one per test. Callers check the `record_results`
// permission (and `void` for voiding). Which books exist and how a cell is read lives in lib/worksheets.ts.
//
// Privacy: a result row holds the IN and, when the bottle is in the collection register, a link to that row. No patient
// data is copied. The initials a day view shows are worked out here from the decrypted name on the linked row, and the
// search for a bottle shows initials too: the people who enter results do not necessarily hold view_registers, so full
// names stay on the registers. Nothing here goes into the events ledger.
//
// A repeat or correction is a new row that supersedes the old one (same book, same IN, same day); nothing is ever
// overwritten. A wrong entry is voided, with a reason.
//
// The day code the day view shows is the worksheet's own: the order results were entered on that book that day (entry_no),
// with the weekday letter in front. It has nothing to do with the collection register's day code.

/** How far back the Add search looks for a collected bottle. */
export const BOTTLE_SEARCH_DAYS = 7;
/** The most bottles the Add search lists. */
export const BOTTLE_SEARCH_LIMIT = 15;
/** The most rows one day view reads. A book's day is far below this. */
const DAY_ROW_CAP = 2000;

/** The books kept at a location, by its id. Empty when the location keeps none (the Lab > Worksheets page then says so). */
export async function worksheetsAtLocation(locationId: string, conn: DbOrTx = db()): Promise<Worksheet[]> {
  // One statement (the location and its created worksheets together): the database is a round trip away, so two cost twice as much.
  const rows = await conn
    .select({ code: locations.code, created: worksheetDefinitions })
    .from(locations)
    .leftJoin(
      worksheetDefinitions,
      and(eq(worksheetDefinitions.locationId, locations.id), eq(worksheetDefinitions.active, true)),
    )
    .where(eq(locations.id, locationId))
    .orderBy(asc(worksheetDefinitions.createdAt));
  const location = rows[0];
  if (!location) return [];
  const created = rows.flatMap((r) => (r.created ? [r.created] : []));
  return [...worksheetsForLocation(location.code), ...created.map((d) => definitionToWorksheet(d, location.code))];
}

/** Cache tag for the sidebar's "does this location keep worksheets" answer. Call updateTag(WORKSHEETS_TAG) after creating one. */
export const WORKSHEETS_TAG = "worksheets";

/**
 * Whether a location keeps any worksheet. The sidebar asks this on every page load to decide whether to list Lab >
 * Worksheets, and the answer only changes when a worksheet is created, so it is kept in the server's cache.
 */
export async function locationKeepsWorksheets(locationId: string): Promise<boolean> {
  "use cache";
  cacheTag(WORKSHEETS_TAG);
  cacheLife("minutes");
  return (await worksheetsAtLocation(locationId)).length > 0;
}

function definitionToWorksheet(d: typeof worksheetDefinitions.$inferSelect, locationCode: string): Worksheet {
  return {
    code: d.code,
    name: d.name,
    locationCode,
    kind: d.analytes.length === 1 ? "single" : "panel",
    analytes: d.analytes,
    hasControls: d.hasControls,
    catalogTestCodes: [],
  };
}

/** A worksheet created on the page, by its code, with its location's code. Undefined when there is none or it is switched off. */
async function createdWorksheet(conn: DbOrTx, code: string): Promise<Worksheet | undefined> {
  const [row] = await conn
    .select({ def: worksheetDefinitions, locationCode: locations.code })
    .from(worksheetDefinitions)
    .innerJoin(locations, eq(locations.id, worksheetDefinitions.locationId))
    .where(and(eq(worksheetDefinitions.code, code), eq(worksheetDefinitions.active, true)));
  return row ? definitionToWorksheet(row.def, row.locationCode) : undefined;
}

/**
 * Creates a worksheet at the location the person is working at. The name is one of that location's, the columns are read
 * by parseWorksheetColumns. Needs manage_test_catalog (the caller checks it).
 */
export async function createWorksheet(
  input: { name: string; columns: string; hasControls: boolean; locationId?: string },
  actor: Actor,
  conn: DbOrTx = db(),
): Promise<{ code: string; name: string }> {
  const name = input.name.trim();
  if (!name) throw new ValidationError("Enter a name for the worksheet");
  if (name.length > 60) throw new ValidationError("Keep the name under 60 characters");
  const columns = parseWorksheetColumns(input.columns);
  if (!columns.ok) throw new ValidationError(columns.error);

  const locationId = resolveWorkLocation(actor, input.locationId);
  const [location] = await conn
    .select({ code: locations.code, active: locations.active })
    .from(locations)
    .where(eq(locations.id, locationId));
  if (!location || !location.active) throw new NotFoundError("Location");

  const code = worksheetCodeFor(location.code, name);
  const clash = worksheetsForLocation(location.code).some((w) => w.name.toLowerCase() === name.toLowerCase());
  if (clash) throw new ValidationError(`There is already a worksheet called ${name} here`);
  try {
    await conn.insert(worksheetDefinitions).values({
      code,
      name,
      locationId,
      analytes: columns.analytes.map((a) => ({ code: a.code, label: a.label })),
      hasControls: input.hasControls,
      createdBy: actor.userId,
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new ValidationError(`There is already a worksheet called ${name} here`);
    throw err;
  }
  return { code, name };
}

// --- titles (Settings) --------------------------------------------------------------------------

/**
 * The titles a location offers in the Add panel: the list saved in Settings, with the duty periods first in the order
 * they start and the titles with no time after them, or the three default duty periods when nothing is saved.
 */
export async function listTitles(locationId: string, conn: DbOrTx = db()): Promise<TitleDef[]> {
  const rows = await conn
    .select()
    .from(worksheetTitles)
    .where(eq(worksheetTitles.locationId, locationId))
    .orderBy(asc(worksheetTitles.sortOrder), asc(worksheetTitles.createdAt));
  if (rows.length === 0) return [...DEFAULT_TITLES];
  return sortTitles(rows.map((r) => ({ name: r.name, startMinute: r.startsAtMinute, endMinute: r.endsAtMinute })));
}

/**
 * Replaces the location's list of titles with the one typed in Settings (see parseTitleList for what is checked). Old
 * results keep the title they were saved with, since a row stores the name. An empty list goes back to the defaults.
 * Needs manage_test_catalog (the caller checks it).
 */
export async function saveTitles(
  input: { titles: unknown; locationId?: string },
  actor: Actor,
  conn: DbOrTx = db(),
): Promise<{ count: number }> {
  const parsed = parseTitleList(input.titles);
  if (!parsed.ok) throw new ValidationError(parsed.error);
  const locationId = resolveWorkLocation(actor, input.locationId);
  const [location] = await conn.select({ active: locations.active }).from(locations).where(eq(locations.id, locationId));
  if (!location || !location.active) throw new NotFoundError("Location");
  await conn.transaction(async (tx) => {
    await tx.delete(worksheetTitles).where(eq(worksheetTitles.locationId, locationId));
    if (parsed.titles.length === 0) return;
    await tx.insert(worksheetTitles).values(
      parsed.titles.map((t, i) => ({
        locationId,
        name: t.name,
        startsAtMinute: t.startMinute,
        endsAtMinute: t.endMinute,
        sortOrder: i,
        createdBy: actor.userId,
      })),
    );
  });
  return { count: parsed.titles.length };
}

/** The worksheet, checked to belong at this location. Refuses a code that is unknown or kept somewhere else. */
async function worksheetAt(conn: DbOrTx, worksheetCode: string, locationId: string): Promise<Worksheet> {
  const worksheet = findWorksheet(worksheetCode) ?? (await createdWorksheet(conn, worksheetCode));
  if (!worksheet) throw new NotFoundError("Worksheet");
  const [location] = await conn
    .select({ code: locations.code, active: locations.active })
    .from(locations)
    .where(eq(locations.id, locationId));
  if (!location || !location.active) throw new NotFoundError("Location");
  if (worksheet.locationCode !== location.code) {
    throw new ValidationError(`${worksheet.name} is not kept at this location`);
  }
  return worksheet;
}

/** The next running number on this book at this location today. Voided and replaced rows keep their number, so none is reused. */
async function nextEntryNo(conn: DbOrTx, worksheetCode: string, locationId: string, day: string): Promise<number> {
  const [r] = await conn
    .select({ max: sql<number | null>`max(${worksheetResults.entryNo})` })
    .from(worksheetResults)
    .where(
      and(
        eq(worksheetResults.worksheetCode, worksheetCode),
        eq(worksheetResults.locationId, locationId),
        eq(worksheetResults.day, day),
      ),
    );
  return Number(r?.max ?? 0) + 1;
}

// --- adding a result -----------------------------------------------------------------------------

export interface AddResultOutcome {
  id: string;
  worksheetName: string;
  invoiceNumber: string;
  /** True when the row replaced an earlier one on the same day. */
  repeated: boolean;
  /** True when the IN is not on any collected bottle, so the day view marks it "not in collection register". */
  notInRegister: boolean;
}

/**
 * Records one result line. Everything is checked again here: the book belongs at this location, every cell is a number or
 * blank (lib/worksheets.ts), the IN is tidied, and a bottle chosen from the search must be this location's and carry
 * that IN. An IN that already has a live result on this book today (same test type for glucose) is refused unless the
 * caller names the row it repeats, so a double click does not write the line twice.
 */
export async function addResult(rawInput: AddResultInput, actor: Actor, conn: DbOrTx = db()): Promise<AddResultOutcome> {
  const parsed = addResultSchema.safeParse(rawInput);
  if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => i.message).join("; "));
  const input = parsed.data;

  const locationId = resolveWorkLocation(actor, input.locationId);
  const worksheet = await worksheetAt(conn, input.worksheetCode, locationId);

  const entry = parseWorksheetEntry(worksheet, {
    values: input.values,
    testType: input.testType,
    reagentSerial: input.reagentSerial,
  });
  if (!entry.ok) throw new ValidationError(entry.error);

  const invoiceNumber = normalizeInvoiceNumber(input.invoiceNumber);
  if (!invoiceNumber) throw new ValidationError("That is not a valid IN. Check it and try again");

  const day = lagosDay(new Date());
  // Left blank, the title is the duty period the time falls in, saved as its name so later changes to Settings do not move it.
  const title = normalizeTitle(input.title) ?? titleForTime(await listTitles(locationId, conn), new Date());

  if (input.collectionEntryId) {
    const [bottle] = await conn
      .select({ locationId: collectionRegisterEntries.locationId, invoiceNumbers: collectionRegisterEntries.invoiceNumbers })
      .from(collectionRegisterEntries)
      .where(eq(collectionRegisterEntries.id, input.collectionEntryId));
    if (!bottle) throw new NotFoundError("Collected bottle");
    if (bottle.locationId !== locationId) throw new ValidationError("That bottle was collected at another location");
    if (!bottle.invoiceNumbers.some((n) => normalizeInvoiceNumber(n) === invoiceNumber)) {
      throw new ValidationError("That bottle does not carry this IN");
    }
  }

  const newer = alias(worksheetResults, "newer");
  // The live rows for this IN on this book today: not voided, and nothing has superseded them.
  const live = await conn
    .select({ id: worksheetResults.id, testType: worksheetResults.testType, entryNo: worksheetResults.entryNo })
    .from(worksheetResults)
    .where(
      and(
        eq(worksheetResults.worksheetCode, worksheet.code),
        eq(worksheetResults.locationId, locationId),
        eq(worksheetResults.day, day),
        eq(worksheetResults.invoiceNumber, invoiceNumber),
        eq(worksheetResults.entryKind, "PATIENT"),
        isNull(worksheetResults.voidedAt),
        notExists(conn.select({ one: sql`1` }).from(newer).where(eq(newer.supersedesId, worksheetResults.id))),
      ),
    );
  const sameTest = live.filter((r) => (r.testType ?? null) === entry.entry.testType);

  let supersedesId: string | null = null;
  // A repeat keeps the number of the row it replaces; a new result takes the next one.
  let inheritedNo: number | null = null;
  if (input.repeatOfId) {
    const target = sameTest.find((r) => r.id === input.repeatOfId);
    if (!target) {
      throw new ValidationError("That result was already repeated, voided or is from another day. Reload the page");
    }
    supersedesId = target.id;
    inheritedNo = target.entryNo;
  } else if (sameTest.length > 0) {
    throw new ValidationError(`${invoiceNumber} already has a result on ${worksheet.name} today. Use Repeat on its row to replace it`);
  }

  // Two people saving at the same moment can pick the same next number; the unique index refuses the second, which
  // then looks again and takes the one after.
  for (let attempt = 0; ; attempt++) {
    try {
      const entryNo = inheritedNo ?? (await nextEntryNo(conn, worksheet.code, locationId, day));
      const [row] = await conn
        .insert(worksheetResults)
        .values({
          worksheetCode: worksheet.code,
          locationId,
          day,
          invoiceNumber,
          collectionEntryId: input.collectionEntryId ?? null,
          resultValues: entry.entry.values,
          testType: entry.entry.testType,
          reagentSerial: entry.entry.reagentSerial,
          title,
          entryNo,
          supersedesId,
          enteredBy: actor.userId,
        })
        .returning({ id: worksheetResults.id });
      return {
        id: row.id,
        worksheetName: worksheet.name,
        invoiceNumber,
        repeated: supersedesId !== null,
        notInRegister: !input.collectionEntryId,
      };
    } catch (err) {
      if (isUniqueViolation(err)) {
        // A new result that lost the race for its number: try again with the next one.
        if (supersedesId === null && attempt < 4) continue;
        // The unique index on supersedes_id: someone else repeated the same row a moment ago.
        throw new ValidationError("Someone else already repeated that result. Reload the page");
      }
      throw err;
    }
  }
}

// --- adding a control row ------------------------------------------------------------------------

export interface AddControlOutcome {
  id: string;
  worksheetName: string;
  /** "Q Control I" or "Q Control II". */
  label: string;
  title: string | null;
  repeated: boolean;
}

/**
 * Records a Q Control I or II row for a title (a duty period or another title) of a book that keeps controls. It has no
 * IN and no patient. Like a patient row it is checked again here, and a control that already stands for this title today
 * is refused unless the caller names the row it repeats, so a double click does not write it twice.
 */
export async function addControl(rawInput: AddControlInput, actor: Actor, conn: DbOrTx = db()): Promise<AddControlOutcome> {
  const parsed = addControlSchema.safeParse(rawInput);
  if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => i.message).join("; "));
  const input = parsed.data;

  const locationId = resolveWorkLocation(actor, input.locationId);
  const worksheet = await worksheetAt(conn, input.worksheetCode, locationId);
  if (!worksheet.hasControls) throw new ValidationError(`${worksheet.name} has no control rows`);

  const entry = parseWorksheetEntry(worksheet, { values: input.values });
  if (!entry.ok) throw new ValidationError(entry.error);

  const now = new Date();
  const day = lagosDay(now);
  const label = controlLabel(input.controlNo);
  const titles = await listTitles(locationId, conn);
  // Left blank, the title is the duty period the time falls in.
  const title = normalizeTitle(input.title) ?? titleForTime(titles, now);

  const newer = alias(worksheetResults, "newer");
  const standing = await conn
    .select({
      id: worksheetResults.id,
      title: worksheetResults.title,
      session: worksheetResults.session,
      enteredAt: worksheetResults.enteredAt,
    })
    .from(worksheetResults)
    .where(
      and(
        eq(worksheetResults.worksheetCode, worksheet.code),
        eq(worksheetResults.locationId, locationId),
        eq(worksheetResults.day, day),
        eq(worksheetResults.entryKind, "CONTROL"),
        eq(worksheetResults.controlNo, input.controlNo),
        isNull(worksheetResults.voidedAt),
        notExists(conn.select({ one: sql`1` }).from(newer).where(eq(newer.supersedesId, worksheetResults.id))),
      ),
    );

  let supersedesId: string | null = null;
  let repeatTitle = title;
  if (input.repeatOfId) {
    const target = standing.find((r) => r.id === input.repeatOfId);
    if (!target) {
      throw new ValidationError("That control was already repeated, voided or is from another day. Reload the page");
    }
    supersedesId = target.id;
    // A repeat stays under the title of the row it replaces.
    repeatTitle = resolvedTitle(target, titles);
  } else if (standing.some((r) => resolvedTitle(r, titles) === title)) {
    throw new ValidationError(
      `${label} is already entered${title ? ` for ${title}` : ""} today. Use Repeat on its row to replace it`,
    );
  }

  try {
    const [row] = await conn
      .insert(worksheetResults)
      .values({
        worksheetCode: worksheet.code,
        locationId,
        day,
        invoiceNumber: null,
        collectionEntryId: null,
        resultValues: entry.entry.values,
        entryKind: "CONTROL",
        controlNo: input.controlNo,
        title: repeatTitle,
        supersedesId,
        enteredBy: actor.userId,
      })
      .returning({ id: worksheetResults.id });
    return { id: row.id, worksheetName: worksheet.name, label, title: repeatTitle, repeated: supersedesId !== null };
  } catch (err) {
    if (isUniqueViolation(err)) throw new ValidationError("Someone else already repeated that control. Reload the page");
    throw err;
  }
}

// --- voiding a result ----------------------------------------------------------------------------

export interface VoidResultOutcome {
  id: string;
  worksheetName: string;
  invoiceNumber: string | null;
}

/**
 * Voids a result entered by mistake (the wrong patient, say). The row stays, marked with who, when and why; the day view
 * shows it greyed. Only the latest row of a chain can be voided, and only at the person's working location.
 */
export async function voidResult(rawInput: VoidResultInput, actor: Actor, conn: DbOrTx = db()): Promise<VoidResultOutcome> {
  const parsed = voidResultSchema.safeParse(rawInput);
  if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => i.message).join("; "));
  const input = parsed.data;
  const locationId = resolveWorkLocation(actor, input.locationId);

  return conn.transaction(async (tx) => {
    const [row] = await tx
      .select({
        id: worksheetResults.id,
        worksheetCode: worksheetResults.worksheetCode,
        locationId: worksheetResults.locationId,
        invoiceNumber: worksheetResults.invoiceNumber,
        controlNo: worksheetResults.controlNo,
        voidedAt: worksheetResults.voidedAt,
      })
      .from(worksheetResults)
      .where(eq(worksheetResults.id, input.resultId))
      .for("update");
    if (!row || row.locationId !== locationId) throw new NotFoundError("Result");
    if (row.voidedAt) throw new ValidationError("That result is already voided");

    const newer = alias(worksheetResults, "newer");
    const [repeat] = await tx.select({ id: newer.id }).from(newer).where(eq(newer.supersedesId, row.id)).limit(1);
    if (repeat) throw new ValidationError("That result was repeated since. Void the newer one instead");

    await tx
      .update(worksheetResults)
      .set({ voidedAt: new Date(), voidedBy: actor.userId, voidReason: input.reason })
      .where(eq(worksheetResults.id, row.id));
    return {
      id: row.id,
      worksheetName: (findWorksheet(row.worksheetCode) ?? (await createdWorksheet(tx, row.worksheetCode)))?.name ?? row.worksheetCode,
      invoiceNumber: row.invoiceNumber ?? (row.controlNo ? controlLabel(row.controlNo) : null),
    };
  });
}

// --- the day view --------------------------------------------------------------------------------

export interface WorksheetDayRow {
  id: string;
  invoiceNumber: string | null;
  /** The collected bottle the IN was picked from. Null when the IN is not in the collection register. */
  collectionEntryId: string | null;
  /** From the linked collection row's name. Null when the IN is not in the collection register, or the row has no name. */
  initials: string | null;
  /** The patient's hospital number from the linked collection row, for the details pop-up. Null when there is none. */
  hospitalNo: string | null;
  /** The worksheet's own day code, from the order results were entered on this book that day (T1, TH14). Null on a control row. */
  dayCode: string | null;
  notInRegister: boolean;
  /** Analyte code -> number. A blank cell has no key. */
  values: Record<string, number>;
  testType: string | null;
  reagentSerial: string | null;
  /** The title the row is grouped under: the one it was saved with, "Call" for an old call-block row, else the duty period its time falls in. */
  title: string | null;
  /** "CONTROL" rows are the Q Control I and II rows: no IN, no patient. */
  entryKind: "PATIENT" | "CONTROL";
  /** 1 = Q Control I, 2 = Q Control II; null on a patient row. */
  controlNo: 1 | 2 | null;
  enteredAt: Date;
  enteredByName: string;
  /** This row replaced an earlier one. */
  repeated: boolean;
  voidedAt: Date | null;
  voidReason: string | null;
}

export interface WorksheetDay {
  worksheet: Worksheet;
  day: string;
  rows: WorksheetDayRow[];
  /** The location's titles, in the order the day view groups by, for the group headings and the Add panel's dropdown. */
  titles: TitleDef[];
  /** True when the day holds more rows than the cap, so the list stops early. */
  truncated: boolean;
}

/**
 * Every result of one book on one Lagos day at the working location, oldest first like the paper. A repeated result shows
 * only its latest row (the earlier ones stay in the table); a voided one shows greyed with its reason.
 */
export async function listWorksheetDay(
  query: { worksheetCode: string; day: string; locationId?: string },
  actor: Actor,
  conn: DbOrTx = db(),
): Promise<WorksheetDay> {
  const parsed = worksheetDaySchema.safeParse(query);
  if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => i.message).join("; "));
  const locationId = resolveWorkLocation(actor, query.locationId);
  const worksheet = await worksheetAt(conn, parsed.data.worksheetCode, locationId);

  const newer = alias(worksheetResults, "newer");
  const rows = await conn
    .select({
      id: worksheetResults.id,
      invoiceNumber: worksheetResults.invoiceNumber,
      collectionEntryId: worksheetResults.collectionEntryId,
      patientName: collectionRegisterEntries.patientName,
      patientHospitalNo: collectionRegisterEntries.patientHospitalNo,
      entryNo: worksheetResults.entryNo,
      values: worksheetResults.resultValues,
      testType: worksheetResults.testType,
      reagentSerial: worksheetResults.reagentSerial,
      session: worksheetResults.session,
      title: worksheetResults.title,
      entryKind: worksheetResults.entryKind,
      controlNo: worksheetResults.controlNo,
      enteredAt: worksheetResults.enteredAt,
      enteredByName: users.name,
      supersedesId: worksheetResults.supersedesId,
      voidedAt: worksheetResults.voidedAt,
      voidReason: worksheetResults.voidReason,
    })
    .from(worksheetResults)
    .innerJoin(users, eq(users.id, worksheetResults.enteredBy))
    .leftJoin(collectionRegisterEntries, eq(collectionRegisterEntries.id, worksheetResults.collectionEntryId))
    .where(
      and(
        eq(worksheetResults.worksheetCode, worksheet.code),
        eq(worksheetResults.locationId, locationId),
        eq(worksheetResults.day, parsed.data.day),
        notExists(conn.select({ one: sql`1` }).from(newer).where(eq(newer.supersedesId, worksheetResults.id))),
      ),
    )
    .orderBy(asc(worksheetResults.enteredAt), asc(worksheetResults.id))
    .limit(DAY_ROW_CAP + 1);

  // Grouped by title, in the order of the list in Settings: the duty periods by the time they start, then the other titles.
  // Rows with no title come first, and a title that is no longer in the list comes after the others. Inside a title, the
  // two controls come first, then patients in the order they were entered (the sort is stable).
  const titles = await listTitles(locationId, conn);
  const order = titles.map((t) => t.name.toLowerCase());
  const rank = (name: string | null) => {
    if (name === null) return -1;
    const i = order.indexOf(name.toLowerCase());
    return i === -1 ? order.length : i;
  };
  const titled = rows.map((r) => ({ ...r, resolved: resolvedTitle(r, titles) }));
  titled.sort(
    (a, b) =>
      rank(a.resolved) - rank(b.resolved) ||
      (rank(a.resolved) >= order.length ? (a.resolved ?? "").localeCompare(b.resolved ?? "", "en") : 0) ||
      (a.entryKind === "CONTROL" ? 0 : 1) - (b.entryKind === "CONTROL" ? 0 : 1) ||
      (a.controlNo ?? 0) - (b.controlNo ?? 0),
  );

  return {
    worksheet,
    day: parsed.data.day,
    titles,
    truncated: titled.length > DAY_ROW_CAP,
    rows: titled.slice(0, DAY_ROW_CAP).map((r) => ({
      id: r.id,
      invoiceNumber: r.invoiceNumber,
      collectionEntryId: r.collectionEntryId,
      initials: initialsOf(r.patientName),
      hospitalNo: r.patientHospitalNo ?? null,
      dayCode: r.entryNo === null ? null : formatDayCode(dayLetter(lagosDayStart(parsed.data.day)), r.entryNo),
      notInRegister: r.entryKind === "PATIENT" && r.collectionEntryId === null,
      values: r.values,
      testType: r.testType,
      reagentSerial: r.reagentSerial,
      title: r.resolved,
      entryKind: r.entryKind,
      controlNo: r.controlNo as 1 | 2 | null,
      enteredAt: r.enteredAt,
      enteredByName: r.enteredByName,
      repeated: r.supersedesId !== null,
      voidedAt: r.voidedAt,
      voidReason: r.voidReason,
    })),
  };
}

/**
 * The Lagos days between two dates (inclusive) on which this book has at least one result at the working location, for the
 * day picker to mark. A day whose results were all voided is not marked. A repeated result counts once: only days are
 * returned. The range is capped to about two months, since the picker asks for one month at a time.
 */
export async function listWorksheetEntryDays(
  query: { worksheetCode: string; from: string; to: string; locationId?: string },
  actor: Actor,
  conn: DbOrTx = db(),
): Promise<string[]> {
  const locationId = resolveWorkLocation(actor, query.locationId);
  const worksheet = await worksheetAt(conn, query.worksheetCode, locationId);
  const start = new Date(`${query.from}T00:00:00Z`).getTime();
  const end = new Date(`${query.to}T00:00:00Z`).getTime();
  if (Number.isNaN(start) || Number.isNaN(end) || end < start || end - start > 62 * 86_400_000) {
    throw new ValidationError("Ask for a range of at most two months.");
  }
  const rows = await conn
    .selectDistinct({ day: worksheetResults.day })
    .from(worksheetResults)
    .where(
      and(
        eq(worksheetResults.worksheetCode, worksheet.code),
        eq(worksheetResults.locationId, locationId),
        gte(worksheetResults.day, query.from),
        lte(worksheetResults.day, query.to),
        isNull(worksheetResults.voidedAt),
      ),
    )
    .orderBy(asc(worksheetResults.day));
  return rows.map((r) => String(r.day));
}

// --- finding the bottle to add a result for ------------------------------------------------------

export interface BottleCandidate {
  /** The collection row, sent back when the result is added. */
  collectionEntryId: string;
  /** The IN to record. A bottle with several INs lists one candidate for each. */
  invoiceNumber: string;
  /** Initials, not the name: the people entering results may not hold view_registers. */
  initials: string | null;
  /** Test code and IX number ("LIPID IXS12"), so the right bottle is picked. */
  testRefs: string[];
  dayCode: string;
  collectedAt: Date;
  /** The bottle carries a test that feeds the open worksheet; these are listed first. */
  fits: boolean;
}

/**
 * Searches this location's collected bottles of the last few days by what was typed: an IN, a patient name or a hospital
 * number. It reuses the collection register's read, so it matches the same way (names are decrypted and matched in the
 * app, there is no blind index). Bottles whose tests feed the open worksheet are listed first, but any bottle can be
 * chosen. A bottle with no IN cannot be recorded against, so it is left out.
 */
export async function searchBottlesForResult(
  query: { q: string; worksheetCode: string; locationId?: string },
  actor: Actor,
  conn: DbOrTx = db(),
): Promise<BottleCandidate[]> {
  const locationId = resolveWorkLocation(actor, query.locationId);
  const worksheet = await worksheetAt(conn, query.worksheetCode, locationId);
  const terms = searchTerms(query.q);
  if (terms.join("").length < 2) return [];

  const now = Date.now();
  const { rows } = await listCollectionRegister(
    {
      from: lagosDay(new Date(now - (BOTTLE_SEARCH_DAYS - 1) * 86_400_000)),
      to: lagosDay(new Date(now)),
      q: query.q,
      locationId,
    },
    conn,
  );

  const candidates: BottleCandidate[] = [];
  for (const r of rows) {
    // When the search hit one IN of a bottle with several, offer that one; otherwise offer them all.
    const hit = r.invoiceNumbers.filter((inv) => terms.some((t) => inv.toLowerCase().includes(t)));
    for (const invoiceNumber of hit.length ? hit : r.invoiceNumbers) {
      candidates.push({
        collectionEntryId: r.id,
        invoiceNumber,
        initials: initialsOf(r.patientName),
        testRefs: r.testRefs,
        dayCode: r.dayCode,
        collectedAt: r.collectedAt,
        fits: bottleFitsWorksheet(r.testRefs, worksheet),
      });
    }
  }
  // Fitting bottles first, then the most recently collected.
  candidates.sort((a, b) => Number(b.fits) - Number(a.fits) || b.collectedAt.getTime() - a.collectedAt.getTime());
  return candidates.slice(0, BOTTLE_SEARCH_LIMIT);
}

// --- bottles collected with no result yet ----------------------------------------------------------

export interface AwaitingBottle {
  collectionEntryId: string;
  /** The bottle's serial, shown in the Send on pop-up. */
  serial: string;
  /** Every IN the bottle carries. */
  invoiceNumbers: string[];
  /** Initials, not the name, like the Add search. */
  initials: string | null;
  dayCode: string;
  /** The Lagos day it was collected. */
  day: string;
  testRefs: string[];
  collectedAt: Date;
}

export interface AwaitingResults {
  worksheet: Worksheet;
  /** The window looked at: the last BOTTLE_SEARCH_DAYS Lagos days, today included. */
  from: string;
  to: string;
  bottles: AwaitingBottle[];
  /** True when the collection register held more rows than it will read, so the list may be missing bottles. */
  truncated: boolean;
}

/**
 * The bottles collected at this location in the last few days that carry a test feeding this book and have no result on
 * it yet, oldest first. A bottle has a result when any of its INs has a live row on the book since the day it could have
 * been collected: not voided, and not replaced. A bottle with no IN cannot be recorded against, so it is left out, the
 * same as in the Add search. It reads the collection register, so initials come from the decrypted name there.
 */
export async function listAwaitingResults(
  query: { worksheetCode: string; locationId?: string },
  actor: Actor,
  conn: DbOrTx = db(),
): Promise<AwaitingResults> {
  const locationId = resolveWorkLocation(actor, query.locationId);
  const worksheet = await worksheetAt(conn, query.worksheetCode, locationId);

  const now = Date.now();
  const from = lagosDay(new Date(now - (BOTTLE_SEARCH_DAYS - 1) * 86_400_000));
  const to = lagosDay(new Date(now));
  const { rows, truncated } = await listCollectionRegister({ from, to, locationId }, conn);

  const fitting = rows.filter((r) => r.invoiceNumbers.length > 0 && bottleFitsWorksheet(r.testRefs, worksheet));
  if (fitting.length === 0) return { worksheet, from, to, bottles: [], truncated };

  const newer = alias(worksheetResults, "newer");
  const done = await conn
    .select({ invoiceNumber: worksheetResults.invoiceNumber })
    .from(worksheetResults)
    .where(
      and(
        eq(worksheetResults.worksheetCode, worksheet.code),
        eq(worksheetResults.locationId, locationId),
        gte(worksheetResults.day, from),
        eq(worksheetResults.entryKind, "PATIENT"),
        isNull(worksheetResults.voidedAt),
        notExists(conn.select({ one: sql`1` }).from(newer).where(eq(newer.supersedesId, worksheetResults.id))),
      ),
    );
  const resulted = new Set(done.map((d) => d.invoiceNumber).filter((n): n is string => n !== null));

  const bottles = fitting
    .filter((r) =>
      !r.invoiceNumbers.some((n) => {
        const tidy = normalizeInvoiceNumber(n);
        return tidy !== null && resulted.has(tidy);
      }),
    )
    .map((r) => ({
      collectionEntryId: r.id,
      serial: r.serial,
      invoiceNumbers: r.invoiceNumbers,
      initials: initialsOf(r.patientName),
      dayCode: r.dayCode,
      day: r.day,
      testRefs: r.testRefs,
      collectedAt: r.collectedAt,
    }));
  return { worksheet, from, to, bottles, truncated };
}

export interface AwaitingCounts {
  /** Bottles awaiting a result, by worksheet code. Every book at the location has an entry, even when it is 0. */
  counts: Map<string, number>;
  /** True when the collection register held more rows than it will read, so a count may be low. */
  truncated: boolean;
}

/**
 * How many collected bottles await a result on each of the location's books, for the lab dashboard. The rule is the same
 * as listAwaitingResults (collected in the last few days, carries a test that feeds the book, has an IN, and none of its
 * INs has a live result on the book), but the collection register is read once for every book instead of once per book,
 * because the dashboard shows them all at the same time.
 */
export async function countAwaitingByWorksheet(locationId: string, conn: DbOrTx = db()): Promise<AwaitingCounts> {
  const worksheets = await worksheetsAtLocation(locationId, conn);
  const counts = new Map<string, number>(worksheets.map((w) => [w.code, 0]));
  if (worksheets.length === 0) return { counts, truncated: false };

  const now = Date.now();
  const from = lagosDay(new Date(now - (BOTTLE_SEARCH_DAYS - 1) * 86_400_000));
  const to = lagosDay(new Date(now));
  const { rows, truncated } = await listCollectionRegister({ from, to, locationId }, conn);
  const withIn = rows.filter((r) => r.invoiceNumbers.length > 0);
  if (withIn.length === 0) return { counts, truncated };

  const newer = alias(worksheetResults, "newer");
  const done = await conn
    .select({ code: worksheetResults.worksheetCode, invoiceNumber: worksheetResults.invoiceNumber })
    .from(worksheetResults)
    .where(
      and(
        eq(worksheetResults.locationId, locationId),
        gte(worksheetResults.day, from),
        eq(worksheetResults.entryKind, "PATIENT"),
        isNull(worksheetResults.voidedAt),
        notExists(conn.select({ one: sql`1` }).from(newer).where(eq(newer.supersedesId, worksheetResults.id))),
      ),
    );
  const resulted = new Map<string, Set<string>>();
  for (const d of done) {
    if (d.invoiceNumber === null) continue;
    const set = resulted.get(d.code) ?? new Set<string>();
    set.add(d.invoiceNumber);
    resulted.set(d.code, set);
  }

  for (const w of worksheets) {
    const doneHere = resulted.get(w.code);
    let waiting = 0;
    for (const r of withIn) {
      if (!bottleFitsWorksheet(r.testRefs, w)) continue;
      const hasResult = r.invoiceNumbers.some((n) => {
        const tidy = normalizeInvoiceNumber(n);
        return tidy !== null && doneHere?.has(tidy) === true;
      });
      if (!hasResult) waiting += 1;
    }
    counts.set(w.code, waiting);
  }
  return { counts, truncated };
}

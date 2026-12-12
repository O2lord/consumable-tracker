import "server-only";
import { and, arrayOverlaps, asc, desc, eq, gte, inArray, lt, lte, ne, or, sql } from "drizzle-orm";
import type { DbOrTx, Tx } from "../audit/events";
import { db } from "../db/client";
import {
  collectionDayCounters,
  collectionRegisterEntries,
  investigationImports,
  issueRegisterEntries,
  itemTypes,
  links,
  locations,
  testCatalog,
  units,
  users,
} from "../db/schema";
import { ValidationError } from "../domain/errors";
import type { PatientType } from "../domain/types";
import type { RegisterPatientInput } from "../../types/issue";
import { dayLetter, formatDayCode, lagosDay, lagosDayEnd, lagosDayStart } from "../../lib/day-code";
import type { CollectionRegisterRow, IssueRegisterRow } from "../../lib/register-format";
import { registerLocationText } from "../../lib/register-location";
import { rowMatches, searchTerms } from "../../lib/register-search";

// The registers (docs/registers.md). Everything here runs inside the caller's transaction, so a register row exists if
// and only if the ledger event it belongs to does.
//
// Privacy: name and phone pass through the encrypted columns in schema.ts, which decrypt on read and encrypt on write
// with each column's own context, so copying a value from the issue row to the collection row is a plain assignment.
// None of it ever goes into the `events` ledger.

export interface DayCode {
  /** The Lagos calendar date, YYYY-MM-DD. */
  day: string;
  dayNo: number;
  /** For example "TH14". */
  dayCode: string;
}

/**
 * Hands out the next number of the Lagos day for one department, atomically. Each lab keeps its own paper collection
 * book, so the counter is one row per day AND location: Chem Path and Haematology can both have TH14. The upsert takes
 * a lock on that counter row, so two people collecting in the same lab at once are serialised and never get the same
 * number; the lock lasts until the caller's transaction ends, so a failed return rolls the increment back and no
 * number is burnt. The server does this, never a device, which is why a code is never made offline.
 */
export async function takeDayCode(tx: Tx, at: Date, locationId: string): Promise<DayCode> {
  const day = lagosDay(at);
  const [row] = await tx
    .insert(collectionDayCounters)
    .values({ day, locationId, lastNo: 1 })
    .onConflictDoUpdate({
      target: [collectionDayCounters.day, collectionDayCounters.locationId],
      set: { lastNo: sql`${collectionDayCounters.lastNo} + 1` },
    })
    .returning({ lastNo: collectionDayCounters.lastNo });
  return { day, dayNo: row.lastNo, dayCode: formatDayCode(dayLetter(at), row.lastNo) };
}

export interface RecordIssueInput {
  unitId: string;
  serial: string;
  /** The bottle's ISSUED event, which this row belongs to. */
  issueEventId: string;
  /** The investigations this bottle was issued for, with the test code each carries when it has one. */
  references: readonly { ref: string; testCode: string | null }[];
  patientContext: PatientType | null;
  patient: RegisterPatientInput;
  /** The patient's hospital number (MRN), copied to the row. Null when the bottle has none. */
  hospitalNo?: string | null;
  issuedBy: string;
  locationId: string;
  at: Date;
}

/** Drops blanks and repeats, keeping the first occurrence's order. */
const uniqueNonBlank = (values: readonly (string | null | undefined)[]): string[] => [
  ...new Set(values.map((v) => v?.trim()).filter((v): v is string => Boolean(v))),
];

/**
 * Records one issued bottle: copies the patient's name, sex, age and phone, every invoice of the investigations linked
 * to the bottle, and the name of every test linked to it. Runs inside the issue transaction, after the ISSUED event is
 * written, so the row exists if and only if the event does.
 *
 * Invoices come from the investigation rows the portal sync keeps (a web-issued bottle with no import has none). Test
 * names come from the catalog by test code, falling back to the name the portal sent.
 */
export async function recordIssue(tx: Tx, input: RecordIssueInput): Promise<{ id: string }> {
  const refs = input.references.map((r) => r.ref);
  const imports = refs.length
    ? await tx
        .select({
          ref: investigationImports.investigationRef,
          invoice: investigationImports.invoiceNumber,
          testName: investigationImports.testName,
        })
        .from(investigationImports)
        .where(inArray(investigationImports.investigationRef, refs))
    : [];
  const importByRef = new Map(imports.map((i) => [i.ref, i]));

  const codes = uniqueNonBlank(input.references.map((r) => r.testCode));
  const catalog = codes.length
    ? await tx.select({ code: testCatalog.code, name: testCatalog.name }).from(testCatalog).where(inArray(testCatalog.code, codes))
    : [];
  const nameByCode = new Map(catalog.map((c) => [c.code, c.name]));

  const tests = uniqueNonBlank(
    input.references.map((r) => (r.testCode ? nameByCode.get(r.testCode) : undefined) ?? importByRef.get(r.ref)?.testName),
  );
  const invoiceNumbers = uniqueNonBlank(input.references.map((r) => importByRef.get(r.ref)?.invoice));
  // What the registers show: the test's code with the investigation (IX) number beside it. A bottle with no code (a
  // web-issued one with no import) shows the imported name if there is one, else the number alone.
  const testRefs = uniqueNonBlank(
    input.references.map((r) => {
      const code = r.testCode?.trim() || importByRef.get(r.ref)?.testName?.trim();
      return code ? `${code} ${r.ref}` : r.ref;
    }),
  );

  const [row] = await tx
    .insert(issueRegisterEntries)
    .values({
      unitId: input.unitId,
      issueEventId: input.issueEventId,
      serial: input.serial,
      invoiceNumbers,
      tests,
      testRefs,
      patientName: input.patient.name,
      sex: input.patient.sex,
      ageText: input.patient.ageText,
      patientPhone: clean(input.patient.phone) ?? null,
      patientHospitalNo: input.hospitalNo?.trim() || null,
      patientContext: input.patientContext,
      patientLocation: clean(input.patient.location) ?? null,
      issuedBy: input.issuedBy,
      locationId: input.locationId,
      issuedAt: input.at,
    })
    .returning({ id: issueRegisterEntries.id });
  return row;
}

export interface RecordCollectionInput {
  unitId: string;
  serial: string;
  /** The bottle's container type. No longer the default for the specimen (PLAIN is a tube, not a specimen); kept for callers. */
  containerType: string | null;
  /** The bottle's RETURNED event, which this row belongs to. */
  returnEventId: string;
  collectedBy: string;
  /** The department whose book this is: the location the bottle is returned at. It numbers its own day codes. */
  locationId: string;
  /** One instant for the event, the row and the day code, so they cannot disagree about which day it was. */
  at: Date;
  /**
   * What the collector typed. Blank or missing keeps the default: the issue row's value for the location and phone, and
   * nothing for the specimen. The portal only knows the specimen once the test is started, so the extension fills it
   * in later (see setCollectionSpecimen).
   */
  patientLocation?: string;
  patientPhone?: string;
  specimen?: string;
}

export interface CollectionEntryResult extends DayCode {
  id: string;
}

const clean = (value: string | undefined): string | undefined => {
  const v = value?.trim();
  return v ? v : undefined;
};

/**
 * Blocks collecting the same sample twice. Another bottle that is still collected (not voided) and holds the same
 * investigation (same test code and IX number) in the same kind of specimen means this bottle is a double entry, so it
 * is refused with a message saying where the first one is. A bottle that was voided (for example "Sample not
 * adequate") no longer counts, so a proper re-collection goes through. The same bottle handed to another lab is one
 * bottle, not a duplicate, so rows of this unit are ignored.
 */
async function assertNotDuplicateCollection(
  tx: Tx,
  input: { unitId: string; locationId: string; testRefs: readonly string[]; specimen: string | null },
): Promise<void> {
  if (input.testRefs.length === 0) return; // an old bottle with no investigation recorded has nothing to compare
  const [dup] = await tx
    .select({
      serial: collectionRegisterEntries.serial,
      dayCode: collectionRegisterEntries.dayCode,
      entryLocationId: collectionRegisterEntries.locationId,
      currentLocationId: units.currentLocationId,
      testRefs: collectionRegisterEntries.testRefs,
    })
    .from(collectionRegisterEntries)
    .innerJoin(units, eq(units.id, collectionRegisterEntries.unitId))
    .where(
      and(
        ne(collectionRegisterEntries.unitId, input.unitId),
        eq(units.state, "RETURNED"),
        arrayOverlaps(collectionRegisterEntries.testRefs, [...input.testRefs]),
        // A blank specimen on either side matches anything: it is usually just not known yet (the portal sets it when the
        // test is started), so a blank must not let a second bottle for the same sample slip past.
        sql`(${(input.specimen ?? "").toLowerCase()} = '' or lower(coalesce(${collectionRegisterEntries.specimen}, '')) in ('', ${(input.specimen ?? "").toLowerCase()}))`,
      ),
    )
    .orderBy(asc(collectionRegisterEntries.collectedAt))
    .limit(1);
  if (!dup) return;

  const placeId = dup.currentLocationId ?? dup.entryLocationId;
  const [place] = await tx.select({ name: locations.name }).from(locations).where(eq(locations.id, placeId));
  const shared = input.testRefs.filter((r) => dup.testRefs.includes(r)).join(", ");
  const sample = [shared, input.specimen].filter(Boolean).join(", ");
  const where =
    placeId === input.locationId
      ? `It is in this lab's collection book as ${dup.dayCode}. If it was entered twice, return this bottle as unusable. If the first sample was no good, void ${dup.serial} as "Sample not adequate" first.`
      : `It is at ${place?.name ?? "another location"}. Ask them to send it back, or return this bottle as unusable.`;
  throw new ValidationError(`${dup.serial} already holds this sample (${sample}). ${where}`);
}

/**
 * Records one collected bottle (the Return used step): takes the day code and writes the collection row, copying the
 * patient's name, sex, age and phone, the invoices and the tests from the bottle's latest issue row. A bottle with no
 * issue row (issued before the registers went live) still gets a code and a row, just with no patient details. A
 * second bottle for a sample already collected is refused (assertNotDuplicateCollection).
 */
export async function recordCollection(tx: Tx, input: RecordCollectionInput): Promise<CollectionEntryResult> {
  const [issue] = await tx
    .select()
    .from(issueRegisterEntries)
    .where(eq(issueRegisterEntries.unitId, input.unitId))
    .orderBy(desc(issueRegisterEntries.issuedAt))
    .limit(1);

  await assertNotDuplicateCollection(tx, {
    unitId: input.unitId,
    locationId: input.locationId,
    testRefs: issue?.testRefs ?? [],
    specimen: clean(input.specimen) ?? null,
  });

  const code = await takeDayCode(tx, input.at, input.locationId);

  const [row] = await tx
    .insert(collectionRegisterEntries)
    .values({
      unitId: input.unitId,
      returnEventId: input.returnEventId,
      serial: input.serial,
      day: code.day,
      dayNo: code.dayNo,
      dayCode: code.dayCode,
      locationId: input.locationId,
      invoiceNumbers: issue?.invoiceNumbers ?? [],
      tests: issue?.tests ?? [],
      testRefs: issue?.testRefs ?? [],
      patientName: issue?.patientName ?? null,
      patientHospitalNo: issue?.patientHospitalNo ?? null,
      sex: issue?.sex ?? null,
      ageText: issue?.ageText ?? null,
      patientPhone: clean(input.patientPhone) ?? issue?.patientPhone ?? null,
      patientLocation:
        clean(input.patientLocation) ?? registerLocationText(issue?.patientLocation, issue?.patientContext) ?? null,
      specimen: clean(input.specimen) ?? null,
      collectedBy: input.collectedBy,
      collectedAt: input.at,
    })
    .returning({ id: collectionRegisterEntries.id });

  return { id: row.id, ...code };
}

/**
 * Fills in the specimen of the collection rows that hold an investigation, from what the portal says (its specimen
 * type, which it only knows once the test is started). Only a blank specimen is filled, or one that is just a
 * container type (PLAIN, EDTA ...), which older rows got as a default: what a collector typed is never overwritten.
 * Returns how many rows changed.
 */
export async function setCollectionSpecimen(conn: DbOrTx, investigationRef: string, specimen: string): Promise<number> {
  const value = specimen.trim().slice(0, 60);
  if (!value) return 0;
  const rows = await conn
    .update(collectionRegisterEntries)
    .set({ specimen: value })
    .where(
      and(
        // test_refs holds "RFT IXS967" (test code, then the IX number); the reference is checked as the whole entry or its end.
        sql`exists (select 1 from unnest(${collectionRegisterEntries.testRefs}) as r where r = ${investigationRef} or r like ${"% " + investigationRef})`,
        or(
          sql`coalesce(btrim(${collectionRegisterEntries.specimen}), '') = ''`,
          sql`upper(${collectionRegisterEntries.specimen}) in (select upper(${itemTypes.containerType}) from ${itemTypes} where ${itemTypes.containerType} is not null)`,
        ),
        sql`lower(coalesce(${collectionRegisterEntries.specimen}, '')) <> ${value.toLowerCase()}`,
      ),
    )
    .returning({ id: collectionRegisterEntries.id });
  return rows.length;
}

// --- reading the registers ---------------------------------------------------------------------

/**
 * The most rows read for one view. A day is far below this; a long range of busy days could reach it, and then the
 * page says the list was cut short and the range should be narrowed. Search and export use the same cap.
 */
export const REGISTER_ROW_CAP = 5000;

export interface RegisterQuery {
  /** First and last Lagos calendar date, YYYY-MM-DD, both included. */
  from: string;
  to: string;
  /** What was typed in the search box (name, invoice number, day code, test, bottle...). */
  q?: string;
  /** Only this department (location). Blank or missing means every department. */
  locationId?: string;
  /** Collection register only: also include these rows even when collected on an earlier day (bottles sent on during the range). */
  alsoEntryIds?: string[];
}

export interface RegisterResult<T> {
  rows: T[];
  /** True when the range holds more rows than REGISTER_ROW_CAP, so the list stops early. */
  truncated: boolean;
}

/**
 * The issue register for a range of Lagos days, oldest first like the paper book. Name and phone are decrypted by the
 * column type, so the search runs here on the decrypted names (there is no blind index, on purpose). The caller checks
 * the view_registers permission.
 */
export async function listIssueRegister(query: RegisterQuery, conn: DbOrTx = db()): Promise<RegisterResult<IssueRegisterRow>> {
  const rows = await conn
    .select({
      id: issueRegisterEntries.id,
      issueEventId: issueRegisterEntries.issueEventId,
      issuedAt: issueRegisterEntries.issuedAt,
      invoiceNumbers: issueRegisterEntries.invoiceNumbers,
      patientName: issueRegisterEntries.patientName,
      hospitalNo: issueRegisterEntries.patientHospitalNo,
      sex: issueRegisterEntries.sex,
      ageText: issueRegisterEntries.ageText,
      tests: issueRegisterEntries.tests,
      testRefs: issueRegisterEntries.testRefs,
      serial: issueRegisterEntries.serial,
      issuedByName: users.name,
      locationName: locations.name,
    })
    .from(issueRegisterEntries)
    .innerJoin(users, eq(users.id, issueRegisterEntries.issuedBy))
    .innerJoin(locations, eq(locations.id, issueRegisterEntries.locationId))
    .where(
      and(
        gte(issueRegisterEntries.issuedAt, lagosDayStart(query.from)),
        lt(issueRegisterEntries.issuedAt, lagosDayEnd(query.to)),
        query.locationId ? eq(issueRegisterEntries.locationId, query.locationId) : undefined,
      ),
    )
    .orderBy(asc(issueRegisterEntries.issuedAt), asc(issueRegisterEntries.id))
    .limit(REGISTER_ROW_CAP + 1);

  const truncated = rows.length > REGISTER_ROW_CAP;
  const terms = searchTerms(query.q);
  const withNumbers = await fillIssueHospitalNos(conn, rows.slice(0, REGISTER_ROW_CAP));
  const kept = withNumbers.filter((r) =>
    rowMatches([r.patientName, r.hospitalNo, ...r.invoiceNumbers, ...r.tests, ...r.testRefs, r.serial], terms),
  );
  return { rows: kept, truncated };
}

/**
 * The collection register for a range of Lagos days, in code order (day, department, then number) like the paper
 * books. Each department has its own numbering, so with every department showing, two rows can share a code on one
 * day; the department column tells them apart. The patient columns are empty for a bottle issued before the registers
 * went live.
 */
export async function listCollectionRegister(
  query: RegisterQuery,
  conn: DbOrTx = db(),
): Promise<RegisterResult<CollectionRegisterRow>> {
  const rows = await conn
    .select({
      id: collectionRegisterEntries.id,
      unitId: collectionRegisterEntries.unitId,
      collectedAt: collectionRegisterEntries.collectedAt,
      day: collectionRegisterEntries.day,
      dayNo: collectionRegisterEntries.dayNo,
      dayCode: collectionRegisterEntries.dayCode,
      locationName: locations.name,
      invoiceNumbers: collectionRegisterEntries.invoiceNumbers,
      patientName: collectionRegisterEntries.patientName,
      hospitalNo: collectionRegisterEntries.patientHospitalNo,
      ageText: collectionRegisterEntries.ageText,
      sex: collectionRegisterEntries.sex,
      patientLocation: collectionRegisterEntries.patientLocation,
      patientPhone: collectionRegisterEntries.patientPhone,
      specimen: collectionRegisterEntries.specimen,
      tests: collectionRegisterEntries.tests,
      testRefs: collectionRegisterEntries.testRefs,
      serial: collectionRegisterEntries.serial,
      collectedByName: users.name,
    })
    .from(collectionRegisterEntries)
    .innerJoin(users, eq(users.id, collectionRegisterEntries.collectedBy))
    .innerJoin(locations, eq(locations.id, collectionRegisterEntries.locationId))
    .where(
      and(
        or(
          and(gte(collectionRegisterEntries.day, query.from), lte(collectionRegisterEntries.day, query.to)),
          query.alsoEntryIds?.length ? inArray(collectionRegisterEntries.id, query.alsoEntryIds) : undefined,
        ),
        query.locationId ? eq(collectionRegisterEntries.locationId, query.locationId) : undefined,
      ),
    )
    .orderBy(asc(collectionRegisterEntries.day), asc(locations.name), asc(collectionRegisterEntries.dayNo))
    .limit(REGISTER_ROW_CAP + 1);

  const truncated = rows.length > REGISTER_ROW_CAP;
  const terms = searchTerms(query.q);
  const withNumbers = await fillCollectionHospitalNos(conn, rows.slice(0, REGISTER_ROW_CAP));
  const kept = withNumbers.filter((r) =>
    rowMatches(
      [r.patientName, r.hospitalNo, ...r.invoiceNumbers, ...r.tests, ...r.testRefs, r.serial, r.patientLocation, r.patientPhone, r.specimen, r.collectedByName],
      terms,
      r.dayCode,
    ),
  );
  return { rows: kept, truncated };
}

/**
 * The Lagos days in a range (both included) on which a register has at least one row, for the date pickers to mark.
 * Reads only the days, never names. The issue register stores a time, so its days are the Lagos calendar day of that
 * time; the collection register stores its day. The range is capped to about two months (the picker asks for one month).
 */
export async function listRegisterDays(
  query: { tab: "issue" | "collection"; from: string; to: string; locationId?: string },
  conn: DbOrTx = db(),
): Promise<string[]> {
  const start = new Date(`${query.from}T00:00:00Z`).getTime();
  const end = new Date(`${query.to}T00:00:00Z`).getTime();
  if (Number.isNaN(start) || Number.isNaN(end) || end < start || end - start > 62 * 86_400_000) return [];

  if (query.tab === "issue") {
    const day = sql<string>`to_char(${issueRegisterEntries.issuedAt} AT TIME ZONE 'Africa/Lagos', 'YYYY-MM-DD')`;
    const rows = await conn
      .selectDistinct({ day })
      .from(issueRegisterEntries)
      .where(
        and(
          gte(issueRegisterEntries.issuedAt, lagosDayStart(query.from)),
          lt(issueRegisterEntries.issuedAt, lagosDayEnd(query.to)),
          query.locationId ? eq(issueRegisterEntries.locationId, query.locationId) : undefined,
        ),
      );
    return rows.map((r) => String(r.day)).sort();
  }
  const rows = await conn
    .selectDistinct({ day: collectionRegisterEntries.day })
    .from(collectionRegisterEntries)
    .where(
      and(
        gte(collectionRegisterEntries.day, query.from),
        lte(collectionRegisterEntries.day, query.to),
        query.locationId ? eq(collectionRegisterEntries.locationId, query.locationId) : undefined,
      ),
    )
    .orderBy(asc(collectionRegisterEntries.day));
  return rows.map((r) => String(r.day));
}

// --- hospital numbers of rows written before the column existed ---------------------------------

/**
 * A row written before the registers kept the hospital number has none of its own. Its bottle's links still hold the
 * patient's MRN (decrypted by the column type), so it is read from there, one query for the whole page. A row whose
 * links are gone stays without one.
 */
async function fillIssueHospitalNos<T extends { issueEventId: string; hospitalNo: string | null }>(
  conn: DbOrTx,
  rows: T[],
): Promise<T[]> {
  const missing = rows.filter((r) => !r.hospitalNo).map((r) => r.issueEventId);
  if (!missing.length) return rows;
  const found = await conn
    .select({ eventId: links.issueEventId, mrn: links.patientHospitalNo })
    .from(links)
    .where(inArray(links.issueEventId, missing));
  const byEvent = new Map(found.filter((f) => f.mrn).map((f) => [f.eventId, f.mrn as string]));
  return rows.map((r) => (r.hospitalNo ? r : { ...r, hospitalNo: byEvent.get(r.issueEventId) ?? null }));
}

/** The same for collection rows: the latest link of the bottle that has a number. */
async function fillCollectionHospitalNos<T extends { unitId: string; hospitalNo: string | null }>(
  conn: DbOrTx,
  rows: T[],
): Promise<T[]> {
  const missing = [...new Set(rows.filter((r) => !r.hospitalNo).map((r) => r.unitId))];
  if (!missing.length) return rows;
  const found = await conn
    .select({ unitId: links.unitId, mrn: links.patientHospitalNo })
    .from(links)
    .where(inArray(links.unitId, missing))
    .orderBy(asc(links.createdAt));
  // Oldest first, so a later link for the same bottle replaces an earlier one: the latest wins.
  const byUnit = new Map<string, string>();
  for (const f of found) if (f.unitId && f.mrn) byUnit.set(f.unitId, f.mrn);
  return rows.map((r) => (r.hospitalNo ? r : { ...r, hospitalNo: byUnit.get(r.unitId) ?? null }));
}

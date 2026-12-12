import "server-only";
import { and, eq, gte, isNull, lt, lte, notExists, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { DbOrTx } from "../audit/events";
import { db } from "../db/client";
import { collectionRegisterEntries, issueRegisterEntries, worksheetResults } from "../db/schema";
import { daysBetween } from "../../lib/dashboard";
import { lagosDayEnd, lagosDayStart } from "../../lib/day-code";

// The lab dashboard's numbers (Lab > Lab dashboard): what one lab did on each Lagos day. Everything here is a count, so no
// patient data is read or decrypted.
//
//   issued     bottles issued at the location (one issue register row each)
//   collected  bottles collected at the location (one collection register row each)
//   tested     results entered on the lab's worksheets: patient rows only (controls are not tests), voided rows left out,
//              and a repeated result counted once (only the newest row of a chain counts)

export interface LabDayCounts {
  day: string;
  issued: number;
  collected: number;
  tested: number;
}

export interface LabDashboardData {
  /** Every Lagos day in the range, oldest first, with a zero on days with nothing. */
  days: LabDayCounts[];
  /** Tests done over the whole range, by worksheet code. */
  testedByWorksheet: Map<string, number>;
}

/** What a lab did on each Lagos day from `from` to `to` (both inclusive), at one location. */
export async function getLabDashboard(
  args: { locationId: string; from: string; to: string },
  conn: DbOrTx = db(),
): Promise<LabDashboardData> {
  const { locationId, from, to } = args;

  const issuedDay = sql<string>`to_char(${issueRegisterEntries.issuedAt} AT TIME ZONE 'Africa/Lagos', 'YYYY-MM-DD')`;
  const newer = alias(worksheetResults, "newer");

  const [issuedRows, collectedRows, testedRows] = await Promise.all([
    conn
      .select({ day: issuedDay, n: sql<number>`count(*)::int` })
      .from(issueRegisterEntries)
      .where(
        and(
          eq(issueRegisterEntries.locationId, locationId),
          gte(issueRegisterEntries.issuedAt, lagosDayStart(from)),
          lt(issueRegisterEntries.issuedAt, lagosDayEnd(to)),
        ),
      )
      .groupBy(issuedDay),
    conn
      .select({ day: collectionRegisterEntries.day, n: sql<number>`count(*)::int` })
      .from(collectionRegisterEntries)
      .where(
        and(
          eq(collectionRegisterEntries.locationId, locationId),
          gte(collectionRegisterEntries.day, from),
          lte(collectionRegisterEntries.day, to),
        ),
      )
      .groupBy(collectionRegisterEntries.day),
    conn
      .select({ day: worksheetResults.day, code: worksheetResults.worksheetCode, n: sql<number>`count(*)::int` })
      .from(worksheetResults)
      .where(
        and(
          eq(worksheetResults.locationId, locationId),
          gte(worksheetResults.day, from),
          lte(worksheetResults.day, to),
          eq(worksheetResults.entryKind, "PATIENT"),
          isNull(worksheetResults.voidedAt),
          notExists(conn.select({ one: sql`1` }).from(newer).where(eq(newer.supersedesId, worksheetResults.id))),
        ),
      )
      .groupBy(worksheetResults.day, worksheetResults.worksheetCode),
  ]);

  const byDay = new Map<string, LabDayCounts>(
    daysBetween(from, to).map((day) => [day, { day, issued: 0, collected: 0, tested: 0 }]),
  );
  for (const r of issuedRows) {
    const d = byDay.get(String(r.day));
    if (d) d.issued += r.n;
  }
  for (const r of collectedRows) {
    const d = byDay.get(String(r.day));
    if (d) d.collected += r.n;
  }
  const testedByWorksheet = new Map<string, number>();
  for (const r of testedRows) {
    const day = String(r.day);
    const d = byDay.get(day);
    if (d) d.tested += r.n;
    testedByWorksheet.set(r.code, (testedByWorksheet.get(r.code) ?? 0) + r.n);
  }

  return { days: [...byDay.values()], testedByWorksheet };
}

import "server-only";
import { and, asc, desc, eq, gte, inArray, isNull, lt } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { DbOrTx } from "../audit/events";
import { db } from "../db/client";
import { collectionRegisterEntries, handoffReturnRequests, locations, specimenHandoffs, units, users } from "../db/schema";
import { NotFoundError, ValidationError } from "../domain/errors";
import { resolveWorkLocation } from "../domain/issue-rules";
import type { Actor } from "../domain/types";
import { takeDayCode } from "./register.service";
import { lagosDay, lagosDayEnd, lagosDayStart } from "../../lib/day-code";

// Sending a collected bottle on to another location (docs/handoffs.md). A hand-off is two steps:
//   SEND      the location holding the bottle names the destination. The bottle is now "in transit": it shows as
//             waiting on both screens and nobody at the destination owns it yet.
//   CONFIRM   the destination confirms it has the bottle. This writes the destination's own collection register row,
//             with that location's own day code, so its worksheets and Awaiting list work from its own book.
// The sender can CANCEL while it is still waiting. Once the destination has confirmed, the bottle is theirs: a sent-by-
// mistake bottle is asked back with a RETURN REQUEST (docs/handoffs.md). The holder accepts (which sends the bottle back
// to the asker, who confirms it on arrival), declines, or the asker withdraws.
//
// The events ledger and the unit's state are never touched: this is a movement of the sample, not of stock. Only the
// unit's current location follows the bottle, so location reports count it where it is. Callers check the `return`
// permission (the same people who collect bottles).

export interface SendOnInput {
  /** The sender's own collection row for the bottle. */
  entryId: string;
  toLocationId: string;
  note?: string;
}

export interface HandoffRow {
  id: string;
  unitId: string;
  serial: string;
  /** The day code the bottle has in the sender's book. */
  fromDayCode: string;
  fromLocationName: string;
  toLocationName: string;
  tests: string[];
  status: "SENT" | "CONFIRMED" | "CANCELLED";
  note: string | null;
  sentByName: string;
  sentAt: Date;
  confirmedByName: string | null;
  confirmedAt: Date | null;
  /** The day code the bottle was given at the destination, once confirmed. */
  toDayCode: string | null;
  cancelledAt: Date | null;
}

const isUniqueViolation = (err: unknown): boolean =>
  typeof err === "object" && err !== null && (err as { code?: string }).code === "23505";

export async function sendOn(input: SendOnInput, actor: Actor, locationId?: string, conn: DbOrTx = db()): Promise<{ id: string }> {
  const workLocationId = resolveWorkLocation(actor, locationId);
  const note = input.note?.trim() || null;

  return conn.transaction(async (tx) => {
    const [entry] = await tx
      .select()
      .from(collectionRegisterEntries)
      .where(eq(collectionRegisterEntries.id, input.entryId))
      .for("update");
    if (!entry) throw new NotFoundError("That collected bottle was not found");
    if (entry.locationId !== workLocationId) {
      throw new ValidationError(`${entry.serial} is in another location's book. Only the location holding it can send it on`);
    }
    if (input.toLocationId === workLocationId) {
      throw new ValidationError("Choose a different location to send it to");
    }
    const [dest] = await tx.select({ id: locations.id }).from(locations).where(eq(locations.id, input.toLocationId));
    if (!dest) throw new NotFoundError("That location was not found");

    const [unit] = await tx.select({ state: units.state }).from(units).where(eq(units.id, entry.unitId));
    if (!unit || unit.state !== "RETURNED") {
      throw new ValidationError(`${entry.serial} is not a collected bottle, so it cannot be sent on`);
    }

    // A row that was already sent on (waiting or confirmed) cannot be sent again. Checked first for a clear message;
    // the partial unique index is the safety net if two people press Send at the same moment.
    const openRows = await tx
      .select({ status: specimenHandoffs.status })
      .from(specimenHandoffs)
      .where(and(eq(specimenHandoffs.fromEntryId, entry.id), isNull(specimenHandoffs.returnedAt)));
    if (openRows.some((r) => r.status === "SENT")) {
      throw new ValidationError(`${entry.serial} is already waiting to be received at another location`);
    }
    if (openRows.some((r) => r.status === "CONFIRMED")) {
      throw new ValidationError(`${entry.serial} has already been sent on and received`);
    }

    try {
      const [row] = await tx
        .insert(specimenHandoffs)
        .values({
          unitId: entry.unitId,
          fromEntryId: entry.id,
          fromLocationId: workLocationId,
          toLocationId: input.toLocationId,
          note,
          sentBy: actor.userId,
        })
        .returning({ id: specimenHandoffs.id });
      return row;
    } catch (err) {
      if (isUniqueViolation(err)) throw new ValidationError(`${entry.serial} was just sent on by someone else`);
      throw err;
    }
  });
}

/**
 * The destination confirms it has the bottle. Makes its collection row with its own day code, copying the patient and
 * the tests from the sender's row (the encrypted columns decrypt on read and encrypt on write, so this is a plain
 * assignment), and moves the unit's current location here.
 */
export async function confirmHandoff(
  handoffId: string,
  actor: Actor,
  locationId?: string,
  conn: DbOrTx = db(),
): Promise<{ serial: string; dayCode: string }> {
  const workLocationId = resolveWorkLocation(actor, locationId);

  return conn.transaction(async (tx) => {
    const [handoff] = await tx.select().from(specimenHandoffs).where(eq(specimenHandoffs.id, handoffId)).for("update");
    if (!handoff) throw new NotFoundError("That hand-off was not found");
    if (handoff.status !== "SENT") {
      throw new ValidationError(
        handoff.status === "CONFIRMED" ? "That bottle has already been received" : "The sender took that hand-off back",
      );
    }
    if (handoff.toLocationId !== workLocationId) {
      throw new ValidationError("That bottle was sent to a different location");
    }

    const [from] = await tx
      .select()
      .from(collectionRegisterEntries)
      .where(eq(collectionRegisterEntries.id, handoff.fromEntryId));
    if (!from) throw new NotFoundError("The sender's collection row was not found");

    const now = new Date();

    // A bottle coming back to the location that first sent it goes back into its ORIGINAL row (same day code) instead
    // of getting a second row. The hand-off that sent it away is marked returned, so that row reads "here" again.
    const [away] = await tx
      .select({ id: specimenHandoffs.id, fromEntryId: specimenHandoffs.fromEntryId })
      .from(specimenHandoffs)
      .where(
        and(
          eq(specimenHandoffs.unitId, handoff.unitId),
          eq(specimenHandoffs.fromLocationId, workLocationId),
          eq(specimenHandoffs.status, "CONFIRMED"),
          isNull(specimenHandoffs.returnedAt),
        ),
      )
      .orderBy(desc(specimenHandoffs.confirmedAt))
      .limit(1)
      .for("update");
    if (away) {
      const [original] = await tx
        .select({ dayCode: collectionRegisterEntries.dayCode })
        .from(collectionRegisterEntries)
        .where(eq(collectionRegisterEntries.id, away.fromEntryId));
      if (original) {
        await tx.update(specimenHandoffs).set({ returnedAt: now }).where(eq(specimenHandoffs.id, away.id));
        await tx
          .update(specimenHandoffs)
          .set({ status: "CONFIRMED", confirmedBy: actor.userId, confirmedAt: now, toEntryId: away.fromEntryId })
          .where(eq(specimenHandoffs.id, handoff.id));
        await tx.update(units).set({ currentLocationId: workLocationId }).where(eq(units.id, handoff.unitId));
        return { serial: from.serial, dayCode: original.dayCode };
      }
    }

    const code = await takeDayCode(tx, now, workLocationId);
    const [entry] = await tx
      .insert(collectionRegisterEntries)
      .values({
        unitId: from.unitId,
        returnEventId: null,
        receivedFromEntryId: from.id,
        serial: from.serial,
        day: code.day,
        dayNo: code.dayNo,
        dayCode: code.dayCode,
        locationId: workLocationId,
        invoiceNumbers: from.invoiceNumbers,
        tests: from.tests,
        testRefs: from.testRefs,
        patientName: from.patientName,
        patientHospitalNo: from.patientHospitalNo,
        sex: from.sex,
        ageText: from.ageText,
        patientPhone: from.patientPhone,
        patientLocation: from.patientLocation,
        specimen: from.specimen,
        collectedBy: actor.userId,
        collectedAt: now,
      })
      .returning({ id: collectionRegisterEntries.id });

    await tx
      .update(specimenHandoffs)
      .set({ status: "CONFIRMED", confirmedBy: actor.userId, confirmedAt: now, toEntryId: entry.id })
      .where(eq(specimenHandoffs.id, handoff.id));
    await tx.update(units).set({ currentLocationId: workLocationId }).where(eq(units.id, handoff.unitId));

    return { serial: from.serial, dayCode: code.dayCode };
  });
}

/** The sender takes the bottle back while it is still waiting. */
export async function cancelHandoff(handoffId: string, actor: Actor, locationId?: string, conn: DbOrTx = db()): Promise<void> {
  const workLocationId = resolveWorkLocation(actor, locationId);
  await conn.transaction(async (tx) => {
    const [handoff] = await tx.select().from(specimenHandoffs).where(eq(specimenHandoffs.id, handoffId)).for("update");
    if (!handoff) throw new NotFoundError("That hand-off was not found");
    if (handoff.status !== "SENT") {
      throw new ValidationError(
        handoff.status === "CONFIRMED" ? "That bottle has already been received, so it cannot be taken back" : "Already taken back",
      );
    }
    if (handoff.fromLocationId !== workLocationId) {
      throw new ValidationError("Only the location that sent it can take it back");
    }
    await tx
      .update(specimenHandoffs)
      .set({ status: "CANCELLED", cancelledBy: actor.userId, cancelledAt: new Date() })
      .where(eq(specimenHandoffs.id, handoff.id));
  });
}

const fromLoc = alias(locations, "from_loc");
const toLoc = alias(locations, "to_loc");
const sender = alias(users, "sender");
const confirmer = alias(users, "confirmer");
const toEntry = alias(collectionRegisterEntries, "to_entry");

function baseSelect(conn: DbOrTx) {
  return conn
    .select({
      id: specimenHandoffs.id,
      unitId: specimenHandoffs.unitId,
      serial: collectionRegisterEntries.serial,
      fromDayCode: collectionRegisterEntries.dayCode,
      fromLocationName: fromLoc.name,
      toLocationName: toLoc.name,
      tests: collectionRegisterEntries.tests,
      status: specimenHandoffs.status,
      note: specimenHandoffs.note,
      sentByName: sender.name,
      sentAt: specimenHandoffs.sentAt,
      confirmedByName: confirmer.name,
      confirmedAt: specimenHandoffs.confirmedAt,
      toDayCode: toEntry.dayCode,
      cancelledAt: specimenHandoffs.cancelledAt,
    })
    .from(specimenHandoffs)
    .innerJoin(collectionRegisterEntries, eq(collectionRegisterEntries.id, specimenHandoffs.fromEntryId))
    .innerJoin(fromLoc, eq(fromLoc.id, specimenHandoffs.fromLocationId))
    .innerJoin(toLoc, eq(toLoc.id, specimenHandoffs.toLocationId))
    .innerJoin(sender, eq(sender.id, specimenHandoffs.sentBy))
    .leftJoin(confirmer, eq(confirmer.id, specimenHandoffs.confirmedBy))
    .leftJoin(toEntry, eq(toEntry.id, specimenHandoffs.toEntryId));
}

/** Bottles sent to this location and waiting for it to confirm, oldest first. */
export async function listIncoming(locationId: string, conn: DbOrTx = db()): Promise<HandoffRow[]> {
  return baseSelect(conn)
    .where(and(eq(specimenHandoffs.toLocationId, locationId), eq(specimenHandoffs.status, "SENT")))
    .orderBy(asc(specimenHandoffs.sentAt));
}

/** Bottles this location sent on that the destination has not confirmed yet, oldest first. */
export async function listOutgoing(locationId: string, conn: DbOrTx = db()): Promise<HandoffRow[]> {
  return baseSelect(conn)
    .where(and(eq(specimenHandoffs.fromLocationId, locationId), eq(specimenHandoffs.status, "SENT")))
    .orderBy(asc(specimenHandoffs.sentAt));
}

/** Every hand-off of one bottle, oldest first: the custody history. */
export async function listCustodyHistory(unitId: string, conn: DbOrTx = db()): Promise<HandoffRow[]> {
  return baseSelect(conn).where(eq(specimenHandoffs.unitId, unitId)).orderBy(asc(specimenHandoffs.sentAt));
}

export interface SendableRow {
  entryId: string;
  serial: string;
  dayCode: string;
  tests: string[];
  collectedAt: Date;
}

/**
 * The bottles in this location's book from the last `days` days that can be sent on: not already waiting at another
 * location and not already received there. Newest first, so the one just collected is at the top.
 */
export async function listSendable(locationId: string, days = 7, conn: DbOrTx = db()): Promise<SendableRow[]> {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const rows = await conn
    .select({
      entryId: collectionRegisterEntries.id,
      serial: collectionRegisterEntries.serial,
      dayCode: collectionRegisterEntries.dayCode,
      tests: collectionRegisterEntries.tests,
      collectedAt: collectionRegisterEntries.collectedAt,
    })
    .from(collectionRegisterEntries)
    .where(and(eq(collectionRegisterEntries.locationId, locationId), gte(collectionRegisterEntries.collectedAt, since)))
    .orderBy(desc(collectionRegisterEntries.collectedAt))
    .limit(500);
  if (rows.length === 0) return [];
  const taken = await conn
    .select({ fromEntryId: specimenHandoffs.fromEntryId })
    .from(specimenHandoffs)
    .where(
      and(
        inArray(
          specimenHandoffs.fromEntryId,
          rows.map((r) => r.entryId),
        ),
        inArray(specimenHandoffs.status, ["SENT", "CONFIRMED"]),
        isNull(specimenHandoffs.returnedAt),
      ),
    );
  const gone = new Set(taken.map((t) => t.fromEntryId));
  return rows.filter((r) => !gone.has(r.entryId));
}

/**
 * The rows of a location's collection register that were collected on an earlier day but sent on during the viewed
 * days. They are listed on the day they were sent, so that day's register shows the movement while the day they were
 * collected stays untouched.
 */
export async function listEntryIdsSentDuring(
  locationId: string,
  from: string,
  to: string,
  conn: DbOrTx = db(),
): Promise<{ entryId: string; sentDay: string }[]> {
  const rows = await conn
    .select({ entryId: specimenHandoffs.fromEntryId, sentAt: specimenHandoffs.sentAt })
    .from(specimenHandoffs)
    .where(
      and(
        eq(specimenHandoffs.fromLocationId, locationId),
        inArray(specimenHandoffs.status, ["SENT", "CONFIRMED"]),
        isNull(specimenHandoffs.returnedAt),
        gte(specimenHandoffs.sentAt, lagosDayStart(from)),
        lt(specimenHandoffs.sentAt, lagosDayEnd(to)),
      ),
    );
  return rows.map((r) => ({ entryId: r.entryId, sentDay: lagosDay(r.sentAt) }));
}

/** The places a bottle can be sent to: every location except this one. */
export async function listDestinations(excludeLocationId: string, conn: DbOrTx = db()): Promise<{ id: string; name: string }[]> {
  const rows = await conn.select({ id: locations.id, name: locations.name }).from(locations).orderBy(asc(locations.name));
  return rows.filter((l) => l.id !== excludeLocationId);
}

export interface HandoffMark {
  status: "SENT" | "CONFIRMED";
  /** The Lagos day the bottle was sent on. The row only shows this hand-off from that day on; earlier days stay as they were. */
  sentDay: string;
  toLocationName: string;
  /** The hand-off itself, so a confirmed one can be asked back. */
  handoffId: string;
  /** CONFIRMED only: the open return request on it (asked, not yet answered), if any. */
  openRequestId: string | null;
  /** CONFIRMED only: the bottle was accepted back and is on its way here; confirming this hand-off collects it. */
  returningHandoffId: string | null;
  /** CONFIRMED only: the bottle is still where it was sent, so it can still be asked for back. */
  canAskBack: boolean;
}

/**
 * For the rows of a register page: which collection rows have already been sent on, and to where. A row missing from
 * the map can still be sent. Taken-back hand-offs are left out, because they free the row to be sent again.
 */
export async function listHandoffMarks(entryIds: string[], conn: DbOrTx = db()): Promise<Map<string, HandoffMark>> {
  const marks = new Map<string, HandoffMark>();
  if (entryIds.length === 0) return marks;
  const rows = await conn
    .select({
      id: specimenHandoffs.id,
      fromEntryId: specimenHandoffs.fromEntryId,
      toEntryId: specimenHandoffs.toEntryId,
      status: specimenHandoffs.status,
      sentAt: specimenHandoffs.sentAt,
      toLocationName: toLoc.name,
    })
    .from(specimenHandoffs)
    .innerJoin(toLoc, eq(toLoc.id, specimenHandoffs.toLocationId))
    .where(
      and(
        inArray(specimenHandoffs.fromEntryId, entryIds),
        inArray(specimenHandoffs.status, ["SENT", "CONFIRMED"]),
        isNull(specimenHandoffs.returnedAt),
      ),
    );

  const confirmed = rows.filter((r) => r.status === "CONFIRMED");
  const openRequests = confirmed.length
    ? await conn
        .select({ id: handoffReturnRequests.id, handoffId: handoffReturnRequests.handoffId })
        .from(handoffReturnRequests)
        .where(
          and(
            inArray(
              handoffReturnRequests.handoffId,
              confirmed.map((r) => r.id),
            ),
            eq(handoffReturnRequests.status, "REQUESTED"),
          ),
        )
    : [];
  const requestByHandoff = new Map(openRequests.map((q) => [q.handoffId, q.id]));
  // An accepted request whose return hand-off is still waiting: the bottle is on its way back and can be collected.
  const retHandoff = alias(specimenHandoffs, "ret_handoff");
  const comingBack = confirmed.length
    ? await conn
        .select({ handoffId: handoffReturnRequests.handoffId, returnHandoffId: retHandoff.id })
        .from(handoffReturnRequests)
        .innerJoin(retHandoff, eq(retHandoff.id, handoffReturnRequests.returnHandoffId))
        .where(
          and(
            inArray(
              handoffReturnRequests.handoffId,
              confirmed.map((r) => r.id),
            ),
            eq(handoffReturnRequests.status, "ACCEPTED"),
            eq(retHandoff.status, "SENT"),
          ),
        )
    : [];
  const returningByHandoff = new Map(comingBack.map((c) => [c.handoffId, c.returnHandoffId]));
  // A confirmed bottle that its new holder has already passed on (or sent back) is no longer there to ask for.
  const receivedIds = confirmed.map((r) => r.toEntryId).filter((id): id is string => id !== null);
  const movedOn = receivedIds.length
    ? await conn
        .select({ fromEntryId: specimenHandoffs.fromEntryId })
        .from(specimenHandoffs)
        .where(
          and(
            inArray(specimenHandoffs.fromEntryId, receivedIds),
            inArray(specimenHandoffs.status, ["SENT", "CONFIRMED"]),
            isNull(specimenHandoffs.returnedAt),
          ),
        )
    : [];
  const moved = new Set(movedOn.map((m) => m.fromEntryId));

  for (const r of rows) {
    marks.set(r.fromEntryId, {
      status: r.status as "SENT" | "CONFIRMED",
      sentDay: lagosDay(r.sentAt),
      toLocationName: r.toLocationName,
      handoffId: r.id,
      openRequestId: requestByHandoff.get(r.id) ?? null,
      returningHandoffId: returningByHandoff.get(r.id) ?? null,
      canAskBack: r.status === "CONFIRMED" && r.toEntryId !== null && !moved.has(r.toEntryId),
    });
  }
  return marks;
}

// --- several bottles at once ----------------------------------------------------------------------

/** What a bulk action did: how many went through, and the bottles that were skipped with the reason. */
export interface BulkResult {
  done: number;
  skipped: { serial: string; reason: string }[];
}

const MAX_BULK = 200;

function reasonOf(err: unknown): string {
  // Only our own plain-language errors are shown; a database or code error must not reach the screen.
  if (err instanceof ValidationError || err instanceof NotFoundError) return err.message;
  console.error(err);
  return "Something went wrong";
}

/**
 * Runs `one` for each id on its own transaction, so a bottle that cannot go through is skipped and listed rather than
 * stopping the rest. `label` gives the bottle's serial for the skipped list.
 */
async function runEach(
  ids: string[],
  label: (id: string) => Promise<string>,
  one: (id: string) => Promise<unknown>,
): Promise<BulkResult> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) throw new ValidationError("Tick at least one bottle first");
  if (unique.length > MAX_BULK) throw new ValidationError(`Choose at most ${MAX_BULK} bottles at a time`);
  const result: BulkResult = { done: 0, skipped: [] };
  for (const id of unique) {
    try {
      await one(id);
      result.done += 1;
    } catch (err) {
      let serial = id;
      try {
        serial = (await label(id)) || id;
      } catch {
        // keep the id as the label
      }
      result.skipped.push({ serial, reason: reasonOf(err) });
    }
  }
  return result;
}

async function entrySerial(id: string): Promise<string> {
  const [e] = await db().select({ serial: collectionRegisterEntries.serial }).from(collectionRegisterEntries).where(eq(collectionRegisterEntries.id, id));
  return e?.serial ?? "";
}

async function handoffSerial(id: string): Promise<string> {
  const [h] = await db()
    .select({ serial: collectionRegisterEntries.serial })
    .from(specimenHandoffs)
    .innerJoin(collectionRegisterEntries, eq(collectionRegisterEntries.id, specimenHandoffs.fromEntryId))
    .where(eq(specimenHandoffs.id, id));
  return h?.serial ?? "";
}

async function requestSerial(id: string): Promise<string> {
  const [r] = await db()
    .select({ serial: collectionRegisterEntries.serial })
    .from(handoffReturnRequests)
    .innerJoin(specimenHandoffs, eq(specimenHandoffs.id, handoffReturnRequests.handoffId))
    .innerJoin(collectionRegisterEntries, eq(collectionRegisterEntries.id, specimenHandoffs.fromEntryId))
    .where(eq(handoffReturnRequests.id, id));
  return r?.serial ?? "";
}

/** Send several of this location's bottles to one destination with one note. */
export async function sendOnMany(
  input: { entryIds: string[]; toLocationId: string; note?: string },
  actor: Actor,
  locationId?: string,
): Promise<BulkResult> {
  return runEach(input.entryIds, entrySerial, (entryId) =>
    sendOn({ entryId, toLocationId: input.toLocationId, note: input.note }, actor, locationId),
  );
}

/**
 * Ask for several bottles back at once. Each ticked row is looked up to find its confirmed hand-off; a row that was not
 * sent on, is still waiting, or has moved on is skipped and listed.
 */
export async function requestReturnMany(
  input: { entryIds: string[]; note?: string },
  actor: Actor,
  locationId?: string,
): Promise<BulkResult> {
  return runEach(input.entryIds, entrySerial, async (entryId) => {
    const [handoff] = await db()
      .select({ id: specimenHandoffs.id, status: specimenHandoffs.status })
      .from(specimenHandoffs)
      .where(
        and(
          eq(specimenHandoffs.fromEntryId, entryId),
          inArray(specimenHandoffs.status, ["SENT", "CONFIRMED"]),
          isNull(specimenHandoffs.returnedAt),
        ),
      );
    if (!handoff) throw new ValidationError("It has not been sent on");
    await requestReturn({ handoffId: handoff.id, note: input.note }, actor, locationId);
  });
}

/** The destination confirms several waiting bottles in one go. */
export async function confirmMany(handoffIds: string[], actor: Actor, locationId?: string): Promise<BulkResult> {
  return runEach(handoffIds, handoffSerial, (id) => confirmHandoff(id, actor, locationId));
}

/** The holder agrees to several return requests, sending each bottle back. */
export async function acceptReturnMany(requestIds: string[], actor: Actor, locationId?: string): Promise<BulkResult> {
  return runEach(requestIds, requestSerial, (id) => acceptReturn(id, actor, locationId));
}

// --- return requests ----------------------------------------------------------------------------

export interface ReturnRequestRow {
  id: string;
  handoffId: string;
  unitId: string;
  serial: string;
  status: "REQUESTED" | "ACCEPTED" | "DECLINED" | "WITHDRAWN";
  note: string | null;
  /** The location asking for the bottle back (the one that sent it) and the one holding it. */
  requesterLocationName: string;
  holderLocationName: string;
  requestedByName: string;
  requestedAt: Date;
  resolvedByName: string | null;
  resolvedAt: Date | null;
  /** The holder's own day code for the bottle, and the asker's code when they sent it. */
  holderDayCode: string | null;
  requesterDayCode: string;
  tests: string[];
}

const reqLoc = alias(locations, "req_loc");
const holdLoc = alias(locations, "hold_loc");
const asker = alias(users, "asker");
const answerer = alias(users, "answerer");
const reqFromEntry = alias(collectionRegisterEntries, "req_from_entry");
const reqToEntry = alias(collectionRegisterEntries, "req_to_entry");

function requestSelect(conn: DbOrTx) {
  return conn
    .select({
      id: handoffReturnRequests.id,
      handoffId: handoffReturnRequests.handoffId,
      unitId: handoffReturnRequests.unitId,
      serial: reqFromEntry.serial,
      status: handoffReturnRequests.status,
      note: handoffReturnRequests.note,
      requesterLocationName: reqLoc.name,
      holderLocationName: holdLoc.name,
      requestedByName: asker.name,
      requestedAt: handoffReturnRequests.requestedAt,
      resolvedByName: answerer.name,
      resolvedAt: handoffReturnRequests.resolvedAt,
      holderDayCode: reqToEntry.dayCode,
      requesterDayCode: reqFromEntry.dayCode,
      tests: reqFromEntry.tests,
    })
    .from(handoffReturnRequests)
    .innerJoin(specimenHandoffs, eq(specimenHandoffs.id, handoffReturnRequests.handoffId))
    .innerJoin(reqFromEntry, eq(reqFromEntry.id, specimenHandoffs.fromEntryId))
    .leftJoin(reqToEntry, eq(reqToEntry.id, specimenHandoffs.toEntryId))
    .innerJoin(reqLoc, eq(reqLoc.id, handoffReturnRequests.requesterLocationId))
    .innerJoin(holdLoc, eq(holdLoc.id, handoffReturnRequests.holderLocationId))
    .innerJoin(asker, eq(asker.id, handoffReturnRequests.requestedBy))
    .leftJoin(answerer, eq(answerer.id, handoffReturnRequests.resolvedBy));
}

/** Requests other locations have made for bottles this location holds, waiting for its answer, oldest first. */
export async function listReturnRequestsToAnswer(locationId: string, conn: DbOrTx = db()): Promise<ReturnRequestRow[]> {
  return requestSelect(conn)
    .where(and(eq(handoffReturnRequests.holderLocationId, locationId), eq(handoffReturnRequests.status, "REQUESTED")))
    .orderBy(asc(handoffReturnRequests.requestedAt));
}

/** Every return request on one bottle, oldest first: part of the custody history. */
export async function listReturnRequestsForUnit(unitId: string, conn: DbOrTx = db()): Promise<ReturnRequestRow[]> {
  return requestSelect(conn).where(eq(handoffReturnRequests.unitId, unitId)).orderBy(asc(handoffReturnRequests.requestedAt));
}

/**
 * The sender asks for a bottle back after the other location already confirmed it. Only the location that sent it can
 * ask, and only while the bottle is still where it was sent (the holder has not passed it on). One open request per
 * hand-off.
 */
export async function requestReturn(
  input: { handoffId: string; note?: string },
  actor: Actor,
  locationId?: string,
  conn: DbOrTx = db(),
): Promise<{ id: string }> {
  const workLocationId = resolveWorkLocation(actor, locationId);
  const note = input.note?.trim() || null;

  return conn.transaction(async (tx) => {
    const [handoff] = await tx.select().from(specimenHandoffs).where(eq(specimenHandoffs.id, input.handoffId)).for("update");
    if (!handoff) throw new NotFoundError("That hand-off was not found");
    if (handoff.fromLocationId !== workLocationId) {
      throw new ValidationError("Only the location that sent the bottle can ask for it back");
    }
    if (handoff.status === "SENT") {
      throw new ValidationError("The other location has not confirmed it yet. Use Take back instead");
    }
    if (handoff.returnedAt) {
      throw new ValidationError("That bottle is already back with you");
    }
    if (handoff.status !== "CONFIRMED" || !handoff.toEntryId) {
      throw new ValidationError("That hand-off was taken back, so there is nothing to ask for");
    }

    const [movedOn] = await tx
      .select({ id: specimenHandoffs.id })
      .from(specimenHandoffs)
      .where(
        and(
          eq(specimenHandoffs.fromEntryId, handoff.toEntryId),
          inArray(specimenHandoffs.status, ["SENT", "CONFIRMED"]),
          isNull(specimenHandoffs.returnedAt),
        ),
      );
    if (movedOn) {
      throw new ValidationError("The location that received it has already sent it on. Open the bottle history to see where it is now");
    }

    try {
      const [row] = await tx
        .insert(handoffReturnRequests)
        .values({
          handoffId: handoff.id,
          unitId: handoff.unitId,
          requesterLocationId: workLocationId,
          holderLocationId: handoff.toLocationId,
          note,
          requestedBy: actor.userId,
        })
        .returning({ id: handoffReturnRequests.id });
      return row;
    } catch (err) {
      if (isUniqueViolation(err)) throw new ValidationError("You have already asked for this bottle back");
      throw err;
    }
  });
}

/** Loads a request for update and checks it is still open. */
async function lockOpenRequest(tx: DbOrTx, requestId: string) {
  const [req] = await tx.select().from(handoffReturnRequests).where(eq(handoffReturnRequests.id, requestId)).for("update");
  if (!req) throw new NotFoundError("That request was not found");
  if (req.status !== "REQUESTED") {
    throw new ValidationError(
      req.status === "ACCEPTED"
        ? "That request was already accepted"
        : req.status === "DECLINED"
          ? "That request was already declined"
          : "The other location withdrew that request",
    );
  }
  return req;
}

/**
 * The location holding the bottle accepts: it sends the bottle back to the asker in the same step (a normal hand-off,
 * so the asker confirms it when it arrives and it gets a fresh code in their book).
 */
export async function acceptReturn(
  requestId: string,
  actor: Actor,
  locationId?: string,
  conn: DbOrTx = db(),
): Promise<{ serial: string; toLocationName: string }> {
  const workLocationId = resolveWorkLocation(actor, locationId);

  return conn.transaction(async (tx) => {
    const req = await lockOpenRequest(tx, requestId);
    if (req.holderLocationId !== workLocationId) {
      throw new ValidationError("That request is for a bottle held at a different location");
    }
    const [handoff] = await tx.select().from(specimenHandoffs).where(eq(specimenHandoffs.id, req.handoffId));
    if (!handoff?.toEntryId) throw new NotFoundError("This location's collection row for the bottle was not found");

    const sent = await sendOn(
      { entryId: handoff.toEntryId, toLocationId: req.requesterLocationId, note: "Sent back at their request" },
      actor,
      workLocationId,
      tx,
    );
    await tx
      .update(handoffReturnRequests)
      .set({ status: "ACCEPTED", resolvedBy: actor.userId, resolvedAt: new Date(), returnHandoffId: sent.id })
      .where(eq(handoffReturnRequests.id, req.id));

    const [entry] = await tx
      .select({ serial: collectionRegisterEntries.serial })
      .from(collectionRegisterEntries)
      .where(eq(collectionRegisterEntries.id, handoff.toEntryId));
    const [to] = await tx.select({ name: locations.name }).from(locations).where(eq(locations.id, req.requesterLocationId));
    return { serial: entry?.serial ?? "", toLocationName: to?.name ?? "" };
  });
}

/** The location holding the bottle keeps it. */
export async function declineReturn(requestId: string, actor: Actor, locationId?: string, conn: DbOrTx = db()): Promise<void> {
  const workLocationId = resolveWorkLocation(actor, locationId);
  await conn.transaction(async (tx) => {
    const req = await lockOpenRequest(tx, requestId);
    if (req.holderLocationId !== workLocationId) {
      throw new ValidationError("That request is for a bottle held at a different location");
    }
    await tx
      .update(handoffReturnRequests)
      .set({ status: "DECLINED", resolvedBy: actor.userId, resolvedAt: new Date() })
      .where(eq(handoffReturnRequests.id, req.id));
  });
}

/** The asker changes their mind before it is answered. */
export async function withdrawReturn(requestId: string, actor: Actor, locationId?: string, conn: DbOrTx = db()): Promise<void> {
  const workLocationId = resolveWorkLocation(actor, locationId);
  await conn.transaction(async (tx) => {
    const req = await lockOpenRequest(tx, requestId);
    if (req.requesterLocationId !== workLocationId) {
      throw new ValidationError("Only the location that asked can withdraw the request");
    }
    await tx
      .update(handoffReturnRequests)
      .set({ status: "WITHDRAWN", resolvedBy: actor.userId, resolvedAt: new Date() })
      .where(eq(handoffReturnRequests.id, req.id));
  });
}

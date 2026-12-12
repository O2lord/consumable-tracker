import "server-only";
import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { appendEvents, type DbOrTx, type NewEvent, type Tx } from "../audit/events";
import { db } from "../db/client";
import { batches, cartons, itemTypes, packs, transferItemPacks, transferItems, transfers, units } from "../db/schema";
import { DomainError, InvalidSerialError, NotFoundError, ValidationError, WrongTransferError } from "../domain/errors";
import {
  assertCanReceiveAt,
  assertCountPlausible,
  assertStatus,
  assertUnitOnTransfer,
  isScanLine,
  receiptOutcome,
  statusAfterClose,
  type ReceiptItem,
} from "../domain/rules";
import { transition } from "../domain/state-machine";
import type { Actor } from "../domain/types";
import { isValidBatchCode, normalizeCode, parseCartonCode, parsePackCode, parseSerial, parseTransferCode } from "../../lib/serial";
import { toLineQuantity, type CountUnit } from "../../lib/pack-size";
import { acceptsDecimals, roundQuantity } from "../../lib/units";
import { closePackLinks } from "./pack.service";
import { syncRequestFromTransfers } from "./request-sync.service";

// Receive (architecture 7.3): open a receipt from the slip, scan every SERIAL unit, count every
// QUANTITY batch blind, then close. Closing turns whatever was not scanned or counted into a
// discrepancy: MISSING_IN_TRANSIT units and quantity shortfalls.
// Callers check the `receive` permission; the location rule is enforced here.

const CHUNK = 1000;
function chunks<T>(items: readonly T[], size = CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** How many scanned packs make up a transfer line, and how many of those have been scanned in at the destination. */
const linkedPacksOf = () =>
  sql<number>`(select count(*) from ${transferItemPacks} where ${transferItemPacks.transferItemId} = ${transferItems.id})::int`;
const receivedPacksOf = () =>
  sql<number>`(select count(*) from ${transferItemPacks} where ${transferItemPacks.transferItemId} = ${transferItems.id} and ${transferItemPacks.receivedAt} is not null)::int`;

async function lockTransfer(tx: Tx, transferId: string) {
  const [row] = await tx.select().from(transfers).where(eq(transfers.id, transferId)).for("update");
  if (!row) throw new NotFoundError("Transfer");
  return row;
}

/**
 * What the receiver has to scan, said in labels: a whole carton is one label, a whole pack is one, and a bottle that
 * did not come in a whole pack or carton is one. A carton or pack counts as scanned once every bottle of it is received.
 * Counts only (never codes), and the same blind rule as the bottle count: nothing here says which labels are missing.
 */
async function receiptLabels(conn: DbOrTx, transferId: string) {
  const rows = await conn.execute<{ kind: string; item_name: string; sent: number; received: number }>(sql`
    with lines as (
      select u.pack_id, u.carton_id, u.item_type_id, (ti.received_at is not null) as received
      from consumables.transfer_items ti
      join consumables.units u on u.id = ti.unit_id
      where ti.transfer_id = ${transferId}::uuid
    ),
    whole_cartons as (
      select u.carton_id as id
      from consumables.units u
      where u.carton_id in (select carton_id from lines where carton_id is not null)
      group by u.carton_id
      having count(*) = (select count(*) from lines l where l.carton_id = u.carton_id)
    ),
    whole_packs as (
      select u.pack_id as id
      from consumables.units u
      where u.pack_id in (select pack_id from lines where pack_id is not null)
      group by u.pack_id
      having count(*) = (select count(*) from lines l where l.pack_id = u.pack_id)
    ),
    labels as (
      select 'carton'::text as kind, (array_agg(l.item_type_id))[1] as item_type_id, bool_and(l.received) as done
      from lines l
      where l.carton_id in (select id from whole_cartons)
      group by l.carton_id
      union all
      select 'pack'::text, (array_agg(l.item_type_id))[1], bool_and(l.received)
      from lines l
      where l.pack_id in (select id from whole_packs)
        and (l.carton_id is null or l.carton_id not in (select id from whole_cartons))
      group by l.pack_id
      union all
      select 'bottle'::text, l.item_type_id, l.received
      from lines l
      where (l.pack_id is null or l.pack_id not in (select id from whole_packs))
        and (l.carton_id is null or l.carton_id not in (select id from whole_cartons))
    )
    select x.kind, it.name as item_name, count(*)::int as sent, (count(*) filter (where x.done))::int as received
    from labels x
    join consumables.item_types it on it.id = x.item_type_id
    group by x.kind, it.name
    order by it.name
  `);
  const tally = {
    cartons: { sent: 0, received: 0 },
    packs: { sent: 0, received: 0 },
    loose: { sent: 0, received: 0 },
  };
  const byItem = new Map<string, { itemName: string; cartons: number; packs: number; bottles: number }>();
  for (const r of rows) {
    const bucket = r.kind === "carton" ? tally.cartons : r.kind === "pack" ? tally.packs : tally.loose;
    bucket.sent += r.sent;
    bucket.received += r.received;
    const left = r.sent - r.received;
    if (left <= 0) continue;
    const entry = byItem.get(r.item_name) ?? { itemName: r.item_name, cartons: 0, packs: 0, bottles: 0 };
    if (r.kind === "carton") entry.cartons += left;
    else if (r.kind === "pack") entry.packs += left;
    else entry.bottles += left;
    byItem.set(r.item_name, entry);
  }
  return { labels: tally, unscannedLabels: [...byItem.values()] };
}

/**
 * What the receive screen shows. It deliberately omits quantities that were dispatched, so batch
 * counts are blind. Serialized units are shown as "x of y" and how many of each item are still unscanned, never
 * their codes: a list of codes could be copied into the scan box and marked received without the bottle being there.
 */
export async function getReceiptProgress(transferId: string, conn: DbOrTx = db()) {
  const [t] = await conn.select().from(transfers).where(eq(transfers.id, transferId));
  if (!t) throw new NotFoundError("Transfer");

  const { labels, unscannedLabels } = await receiptLabels(conn, t.id);

  const [counts] = await conn
    .select({
      expected: sql<number>`count(*) filter (where ${transferItems.unitId} is not null)::int`,
      scanned: sql<number>`count(*) filter (where ${transferItems.unitId} is not null and ${transferItems.receivedAt} is not null)::int`,
    })
    .from(transferItems)
    .where(eq(transferItems.transferId, t.id));

  // Whole packs that were scanned one by one at dispatch. Only how many have been scanned in is shown, never how many
  // were sent, so the batch count stays blind.
  const [packCounts] = await conn
    .select({
      linked: sql<number>`count(*)::int`,
      received: sql<number>`count(*) filter (where ${transferItemPacks.receivedAt} is not null)::int`,
    })
    .from(transferItemPacks)
    .innerJoin(transferItems, eq(transferItems.id, transferItemPacks.transferItemId))
    .where(eq(transferItems.transferId, t.id));

  const unscannedByItem = await conn
    .select({ itemName: itemTypes.name, count: sql<number>`count(*)::int` })
    .from(transferItems)
    .innerJoin(units, eq(units.id, transferItems.unitId))
    .innerJoin(itemTypes, eq(itemTypes.id, units.itemTypeId))
    .where(and(eq(transferItems.transferId, t.id), isNull(transferItems.receivedAt)))
    .groupBy(itemTypes.name)
    .orderBy(asc(itemTypes.name));

  const quantityLines = await conn
    .select({
      itemId: transferItems.id,
      batchCode: batches.code,
      itemName: itemTypes.name,
      // Shows a "Keep cold" tag, so the receiver puts it in the fridge. Display only.
      coldStorage: itemTypes.coldStorage,
      // True when this line is counted in loose pieces (the count is then a number of pieces, not packs).
      inPieces: transferItems.inPieces,
      // Lets the receiver say whether they counted packs or pieces. Never the dispatched quantity.
      unit: itemTypes.unitOfMeasure,
      packSize: itemTypes.packSize,
      counted: transferItems.quantityReceived,
      // Used only to tell whether the line is received by scanning its packs. The dispatched number is not passed on.
      dispatched: transferItems.quantityDispatched,
      linkedPacks: linkedPacksOf(),
      packsScanned: receivedPacksOf(),
    })
    .from(transferItems)
    .innerJoin(batches, eq(batches.id, transferItems.batchId))
    .innerJoin(itemTypes, eq(itemTypes.id, batches.itemTypeId))
    .where(eq(transferItems.transferId, t.id))
    .orderBy(asc(batches.code));

  return {
    transferId: t.id,
    code: t.code,
    status: t.status,
    toLocationId: t.toLocationId,
    carriedByName: t.carriedByName,
    serialExpected: counts?.expected ?? 0,
    serialScanned: counts?.scanned ?? 0,
    unscannedByItem,
    labels,
    unscannedLabels,
    quantityLines: quantityLines.map(({ dispatched, linkedPacks, ...line }) => ({
      ...line,
      // True when every pack of this line was scanned at dispatch, so it is received by scanning them in.
      byScan: isScanLine({ inPieces: line.inPieces, linkedPacks, dispatched }),
    })),
    packsOnSlip: (packCounts?.linked ?? 0) > 0,
    packsReceived: packCounts?.received ?? 0,
  };
}
export type ReceiptProgress = Awaited<ReturnType<typeof getReceiptProgress>>;

/** Cheap lookup by slip code, for pages that only need the id, status, destination and who carried it. */
export async function findTransferByCode(codeInput: string, conn: DbOrTx = db()) {
  const code = parseTransferCode(codeInput);
  if (!code) return null;
  const [row] = await conn
    .select({
      id: transfers.id,
      code: transfers.code,
      status: transfers.status,
      toLocationId: transfers.toLocationId,
      carriedByName: transfers.carriedByName,
    })
    .from(transfers)
    .where(eq(transfers.code, code));
  return row ?? null;
}

/** Scan the slip: opens the receipt (first time) or resumes it. */
export async function openReceipt(slipInput: string, actor: Actor, conn: DbOrTx = db()): Promise<ReceiptProgress> {
  const code = parseTransferCode(slipInput);
  if (!code) throw new ValidationError("That is not a transfer slip code. Scan the barcode on the slip");

  const transferId = await conn.transaction(async (tx) => {
    const [found] = await tx.select({ id: transfers.id }).from(transfers).where(eq(transfers.code, code));
    if (!found) throw new NotFoundError("Transfer");
    const transfer = await lockTransfer(tx, found.id);
    assertCanReceiveAt(actor, transfer.toLocationId);
    assertStatus(transfer.status, ["DISPATCHED", "RECEIVING"], "receive");

    if (transfer.status === "DISPATCHED") {
      await tx
        .update(transfers)
        .set({ status: "RECEIVING", receiptStartedBy: actor.userId, receiptStartedAt: new Date() })
        .where(eq(transfers.id, transfer.id));
    }
    return transfer.id;
  });
  return getReceiptProgress(transferId, conn);
}

export type ReceiveUnitResult =
  | { status: "received"; serial: string; itemName: string; scanned: number; expected: number }
  | { status: "duplicate"; serial: string; itemName: string; scanned: number; expected: number };

/** Set when the scan came from the offline queue (sync.service.ts). */
export interface ReceiveUnitOptions {
  /** The id the device gave the scan; becomes the event id, so a replay is a no-op. */
  eventId?: string;
  /** When the scan happened on the device (events.occurred_at). Defaults to now. */
  occurredAt?: Date;
  deviceId?: string;
  /** Extra detail stored in the event payload (for example a clock-skew flag). */
  payload?: Record<string, unknown>;
}

/** One bottle scanned at the destination. A repeat scan is ignored with a clear message. */
export async function receiveUnit(
  transferId: string,
  serialInput: string,
  actor: Actor,
  conn: DbOrTx = db(),
  options: ReceiveUnitOptions = {},
): Promise<ReceiveUnitResult> {
  const serial = parseSerial(serialInput);
  if (!serial) throw new InvalidSerialError(serialInput);

  return conn.transaction(async (tx) => {
    const transfer = await lockTransfer(tx, transferId);
    assertCanReceiveAt(actor, transfer.toLocationId);
    assertStatus(transfer.status, ["RECEIVING"], "receive items");

    // Lock the unit row on its own: FOR UPDATE OF cannot take a schema-qualified table name.
    await tx.select({ id: units.id }).from(units).where(eq(units.serial, serial)).for("update");
    const [unit] = await tx
      .select({
        id: units.id,
        state: units.state,
        transferId: units.currentTransferId,
        batchId: units.batchId,
        itemName: itemTypes.name,
      })
      .from(units)
      .innerJoin(itemTypes, eq(itemTypes.id, units.itemTypeId))
      .where(eq(units.serial, serial));
    if (!unit) throw new ValidationError(`${serial} is not in the system`);

    const [item] = await tx
      .select({ id: transferItems.id, receivedAt: transferItems.receivedAt })
      .from(transferItems)
      .where(and(eq(transferItems.transferId, transfer.id), eq(transferItems.unitId, unit.id)));
    if (!item) {
      throw new WrongTransferError(`${serial} is not on this transfer. Check the slip and the destination`);
    }

    const progress = async (extra = 0) => {
      const [c] = await tx
        .select({
          expected: sql<number>`count(*) filter (where ${transferItems.unitId} is not null)::int`,
          scanned: sql<number>`count(*) filter (where ${transferItems.unitId} is not null and ${transferItems.receivedAt} is not null)::int`,
        })
        .from(transferItems)
        .where(eq(transferItems.transferId, transfer.id));
      return { scanned: (c?.scanned ?? 0) + extra, expected: c?.expected ?? 0 };
    };

    if (item.receivedAt) {
      return { status: "duplicate" as const, serial, itemName: unit.itemName, ...(await progress()) };
    }

    assertUnitOnTransfer(unit.transferId, transfer.id, serial);
    const step = transition(unit.state, "RECEIVE"); // IN_TRANSIT -> IN_STOCK, else a clear error

    const now = new Date();
    await tx
      .update(units)
      .set({ state: step.to, currentLocationId: transfer.toLocationId, currentTransferId: null })
      .where(eq(units.id, unit.id));
    await tx
      .update(transferItems)
      .set({ receivedAt: now, receivedBy: actor.userId })
      .where(eq(transferItems.id, item.id));
    await appendEvents(tx, [
      {
        id: options.eventId ?? randomUUID(),
        unitId: unit.id,
        batchId: unit.batchId,
        quantity: 1,
        type: step.event,
        fromState: unit.state,
        toState: step.to,
        locationId: transfer.toLocationId,
        userId: actor.userId,
        transferId: transfer.id,
        occurredAt: options.occurredAt ?? now,
        deviceId: options.deviceId ?? null,
        payload: {
          transferCode: transfer.code,
          fromLocationId: transfer.fromLocationId,
          ...(options.payload ?? {}),
        },
      },
    ]);

    return { status: "received" as const, serial, itemName: unit.itemName, ...(await progress()) };
  });
}

export type ReceivePackResult = { status: "received" | "duplicate"; packCode: string; itemName: string; received: number };

/** One scan in a bulk receive. */
export interface BulkReceiveScan {
  /** The id the device gave the scan; becomes the event id, so a replay is a no-op. */
  eventId: string;
  serial: string;
  occurredAt: Date;
  deviceId?: string;
  payload?: Record<string, unknown>;
}

/** What happened to one scan of a bulk receive: the same answer receiveUnit would have given, or the reason it was refused. */
export type BulkReceiveOutcome = { ok: true; result: ReceiveUnitResult } | { ok: false; error: DomainError };

/**
 * Many bottles of ONE transfer scanned at the destination, applied in a single transaction: the transfer is locked
 * once, the units and their transfer lines are read with one query each, every scan is checked in memory, and the
 * state changes and ledger events are written in bulk. A scan the rules refuse (unknown serial, not on this transfer,
 * wrong state) is reported on its own and does not stop the others. The answers come back in the order the scans
 * were given, and are the same as receiveUnit gives one at a time, including repeats inside the batch.
 *
 * Throws (a DomainError) when the whole transfer cannot take scans: it is missing, at another location, or not being received.
 */
export async function receiveUnits(
  transferId: string,
  scans: readonly BulkReceiveScan[],
  actor: Actor,
  conn: DbOrTx = db(),
): Promise<BulkReceiveOutcome[]> {
  return conn.transaction(async (tx) => {
    const transfer = await lockTransfer(tx, transferId);
    assertCanReceiveAt(actor, transfer.toLocationId);
    assertStatus(transfer.status, ["RECEIVING"], "receive items");

    const parsed = scans.map((s) => parseSerial(s.serial));
    const serials = [...new Set(parsed.filter((s): s is NonNullable<typeof s> => Boolean(s)))];

    // The units, locked in a stable order so two overlapping batches cannot wait on each other.
    type UnitRow = { id: string; serial: string | null; state: (typeof units.$inferSelect)["state"]; transferId: string | null; batchId: string | null; itemName: string };
    const unitBySerial = new Map<string, UnitRow>();
    for (const part of chunks(serials)) {
      await tx.select({ id: units.id }).from(units).where(inArray(units.serial, part)).orderBy(asc(units.id)).for("update");
      const rows = await tx
        .select({
          id: units.id,
          serial: units.serial,
          state: units.state,
          transferId: units.currentTransferId,
          batchId: units.batchId,
          itemName: itemTypes.name,
        })
        .from(units)
        .innerJoin(itemTypes, eq(itemTypes.id, units.itemTypeId))
        .where(inArray(units.serial, part));
      for (const r of rows) if (r.serial) unitBySerial.set(r.serial, r);
    }

    // Which of them are lines of this transfer, and which are already received.
    const lineByUnit = new Map<string, { id: string; receivedAt: Date | null }>();
    for (const part of chunks([...unitBySerial.values()].map((u) => u.id))) {
      const rows = await tx
        .select({ id: transferItems.id, unitId: transferItems.unitId, receivedAt: transferItems.receivedAt })
        .from(transferItems)
        .where(and(eq(transferItems.transferId, transfer.id), inArray(transferItems.unitId, part)));
      for (const r of rows) if (r.unitId) lineByUnit.set(r.unitId, { id: r.id, receivedAt: r.receivedAt });
    }

    const [c] = await tx
      .select({
        expected: sql<number>`count(*) filter (where ${transferItems.unitId} is not null)::int`,
        scanned: sql<number>`count(*) filter (where ${transferItems.unitId} is not null and ${transferItems.receivedAt} is not null)::int`,
      })
      .from(transferItems)
      .where(eq(transferItems.transferId, transfer.id));
    const expected = c?.expected ?? 0;
    let scanned = c?.scanned ?? 0;

    const outcomes: BulkReceiveOutcome[] = [];
    const accepted: { unit: UnitRow; lineId: string; scan: BulkReceiveScan; step: ReturnType<typeof transition> }[] = [];
    const takenUnits = new Set<string>();
    scans.forEach((scan, i) => {
      try {
        const serial = parsed[i];
        if (!serial) throw new InvalidSerialError(scan.serial);
        const unit = unitBySerial.get(serial);
        if (!unit) throw new ValidationError(`${serial} is not in the system`);
        const line = lineByUnit.get(unit.id);
        if (!line) throw new WrongTransferError(`${serial} is not on this transfer. Check the slip and the destination`);
        if (line.receivedAt || takenUnits.has(unit.id)) {
          outcomes.push({ ok: true, result: { status: "duplicate", serial, itemName: unit.itemName, scanned, expected } });
          return;
        }
        assertUnitOnTransfer(unit.transferId, transfer.id, serial);
        const step = transition(unit.state, "RECEIVE"); // IN_TRANSIT -> IN_STOCK, else a clear error
        takenUnits.add(unit.id);
        scanned += 1;
        accepted.push({ unit, lineId: line.id, scan, step });
        outcomes.push({ ok: true, result: { status: "received", serial, itemName: unit.itemName, scanned, expected } });
      } catch (err) {
        if (!(err instanceof DomainError)) throw err;
        outcomes.push({ ok: false, error: err });
      }
    });

    if (accepted.length > 0) {
      const now = new Date();
      // Every RECEIVE lands in the same state, but group by it anyway so the update never assumes that.
      const idsByState = new Map<string, string[]>();
      for (const a of accepted) idsByState.set(a.step.to, [...(idsByState.get(a.step.to) ?? []), a.unit.id]);
      for (const [to, ids] of idsByState) {
        for (const part of chunks(ids)) {
          await tx
            .update(units)
            .set({ state: to as UnitRow["state"], currentLocationId: transfer.toLocationId, currentTransferId: null })
            .where(inArray(units.id, part));
        }
      }
      for (const part of chunks(accepted.map((a) => a.lineId))) {
        await tx
          .update(transferItems)
          .set({ receivedAt: now, receivedBy: actor.userId })
          .where(inArray(transferItems.id, part));
      }
      await appendEvents(
        tx,
        accepted.map(({ unit, scan, step }) => ({
          id: scan.eventId,
          unitId: unit.id,
          batchId: unit.batchId,
          quantity: 1,
          type: step.event,
          fromState: unit.state,
          toState: step.to,
          locationId: transfer.toLocationId,
          userId: actor.userId,
          transferId: transfer.id,
          occurredAt: scan.occurredAt,
          deviceId: scan.deviceId ?? null,
          payload: {
            transferCode: transfer.code,
            fromLocationId: transfer.fromLocationId,
            ...(scan.payload ?? {}),
          },
        })),
      );
    }

    return outcomes;
  });
}

/**
 * One whole pack or roll scanned at the destination. Only packs that were scanned one by one when the transfer was
 * sent can be scanned in. Scanning moves the pack's location to this store. The batch ledger is not touched here: it
 * moves when the receipt closes, from the packs scanned in (a line sent pack by pack) or from the blind count (any
 * other line).
 */
export async function receivePack(
  transferId: string,
  packInput: string,
  actor: Actor,
  conn: DbOrTx = db(),
): Promise<ReceivePackResult> {
  const packCode = parsePackCode(packInput);
  if (!packCode) throw new ValidationError("That is not a pack label. Scan the PK label on the pack or roll");

  return conn.transaction(async (tx) => {
    const transfer = await lockTransfer(tx, transferId);
    assertCanReceiveAt(actor, transfer.toLocationId);
    assertStatus(transfer.status, ["RECEIVING"], "receive items");

    const [found] = await tx.select({ batchId: packs.batchId }).from(packs).where(eq(packs.code, packCode));
    if (!found) throw new ValidationError(`${packCode} is not in the system`);
    // Same lock order as dispatch: transfer, then batch, then pack.
    await tx.select({ id: batches.id }).from(batches).where(eq(batches.id, found.batchId)).for("update");
    const [pack] = await tx.select().from(packs).where(eq(packs.code, packCode)).for("update");
    if (!pack) throw new ValidationError(`${packCode} is not in the system`);

    const [link] = await tx
      .select({ id: transferItemPacks.id, receivedAt: transferItemPacks.receivedAt })
      .from(transferItemPacks)
      .innerJoin(transferItems, eq(transferItems.id, transferItemPacks.transferItemId))
      .where(and(eq(transferItemPacks.packId, pack.id), eq(transferItems.transferId, transfer.id)));
    if (!link) {
      throw new WrongTransferError(
        `${packCode} was not scanned when this transfer was sent. Check the slip and the destination`,
      );
    }

    const [type] = await tx.select({ name: itemTypes.name }).from(itemTypes).where(eq(itemTypes.id, pack.itemTypeId));
    const itemName = type?.name ?? "Item";
    const receivedCount = async (extra = 0) => {
      const [c] = await tx
        .select({ n: sql<number>`count(*) filter (where ${transferItemPacks.receivedAt} is not null)::int` })
        .from(transferItemPacks)
        .innerJoin(transferItems, eq(transferItems.id, transferItemPacks.transferItemId))
        .where(eq(transferItems.transferId, transfer.id));
      return (c?.n ?? 0) + extra;
    };

    if (link.receivedAt) return { status: "duplicate" as const, packCode, itemName, received: await receivedCount() };

    await tx.update(transferItemPacks).set({ receivedAt: new Date() }).where(eq(transferItemPacks.id, link.id));
    await tx.update(packs).set({ locationId: transfer.toLocationId }).where(eq(packs.id, pack.id));
    return { status: "received" as const, packCode, itemName, received: await receivedCount() };
  });
}

// --- Bottles that were sent as a whole pack or carton -------------------------------------------------------------
// Dispatch puts every bottle of a whole pack or carton on the transfer as its own line, so a pack or carton label scanned
// here is resolved to the bottles of it that are on THIS transfer and they are received through receiveUnits (same state
// change, same events as scanning them one by one). A pack is only taken whole when all of its bottles were sent; when only
// some were, those bottles were sent individually and are scanned individually. Nothing here returns bottle codes.

async function assertReceiving(conn: DbOrTx, transferId: string, actor: Actor, what: string) {
  const [t] = await conn.select().from(transfers).where(eq(transfers.id, transferId));
  if (!t) throw new NotFoundError("Transfer");
  assertCanReceiveAt(actor, t.toLocationId);
  assertStatus(t.status, ["RECEIVING"], what);
  return t;
}

async function findPackByCode(conn: DbOrTx, packCode: string) {
  const [row] = await conn
    .select({
      id: packs.id,
      mode: itemTypes.trackingMode,
      itemName: itemTypes.name,
      cartonCode: cartons.code,
    })
    .from(packs)
    .innerJoin(itemTypes, eq(itemTypes.id, packs.itemTypeId))
    .leftJoin(cartons, eq(cartons.id, packs.cartonId))
    .where(eq(packs.code, packCode));
  return row ?? null;
}

/** The bottles a pack holds, how many of them are on this transfer and how many of those are already received. */
async function bottlePackStats(conn: DbOrTx, transferId: string, packId: string) {
  const [s] = await conn
    .select({
      total: sql<number>`count(*)::int`,
      onTransfer: sql<number>`count(${transferItems.id})::int`,
      received: sql<number>`count(${transferItems.receivedAt})::int`,
    })
    .from(units)
    .leftJoin(transferItems, and(eq(transferItems.unitId, units.id), eq(transferItems.transferId, transferId)))
    .where(eq(units.packId, packId));
  return { total: s?.total ?? 0, onTransfer: s?.onTransfer ?? 0, received: s?.received ?? 0 };
}

/** A pack of bottles scanned at the destination, waiting for the receiver to say whether it is intact. */
export interface BottlePackReceipt {
  code: string;
  itemName: string;
  /** Bottles in the pack (all of them were sent on this transfer). */
  bottles: number;
  /** Bottles of it already received, by an earlier scan of the pack or of the bottles. */
  received: number;
  cartonCode: string | null;
}

export type PackLabelScan =
  | { kind: "packs"; result: ReceivePackResult }
  | { kind: "bottles"; pack: BottlePackReceipt };

/**
 * A pack or roll label scanned in Receive. A pack of bulk stock is received straight away (receivePack). A pack of
 * bottles is NOT: the receiver first says whether it arrived intact (receiveBottlePack), so this only checks that it
 * belongs here and describes it.
 */
export async function scanPackLabel(
  transferId: string,
  packInput: string,
  actor: Actor,
  conn: DbOrTx = db(),
): Promise<PackLabelScan> {
  const packCode = parsePackCode(packInput);
  if (!packCode) throw new ValidationError("That is not a pack label. Scan the PK label on the pack or roll");
  const pack = await findPackByCode(conn, packCode);
  if (!pack) throw new ValidationError(`${packCode} is not in the system`);
  if (pack.mode === "QUANTITY") return { kind: "packs", result: await receivePack(transferId, packCode, actor, conn) };

  await assertReceiving(conn, transferId, actor, "receive items");
  const s = await bottlePackStats(conn, transferId, pack.id);
  if (s.onTransfer === 0) {
    throw new WrongTransferError(`${packCode} is not on this transfer. Check the slip and the destination`);
  }
  if (s.onTransfer < s.total) {
    throw new ValidationError(
      `Only ${s.onTransfer} of the ${s.total} bottles in ${packCode} were sent. Scan those bottles one by one`,
    );
  }
  return {
    kind: "bottles",
    pack: { code: packCode, itemName: pack.itemName, bottles: s.total, received: s.received, cartonCode: pack.cartonCode ?? null },
  };
}

export interface ReceiveBottlePackResult {
  status: "received" | "duplicate";
  packCode: string;
  itemName: string;
  /** Bottles received by this call. */
  newlyReceived: number;
  /** Bottles of the pack received so far, and how many it holds. */
  arrived: number;
  total: number;
  cartonCode: string | null;
  scanned: number;
  expected: number;
}

/**
 * Receives a pack of bottles. `arrived` is how many of its bottles reached the destination; leave it out (null) when the
 * pack is intact and all of them did. When fewer arrived, that many of the pack's bottles are received and the rest stay
 * unscanned, so closing reports them missing like any other unscanned bottle. Which bottles are the missing ones is not
 * known (nobody scanned them), so they are taken in serial order and the event notes that the count came from the pack.
 * `arrived` counts the whole pack, bottles already received included, so confirming the same pack again is safe.
 */
export async function receiveBottlePack(
  transferId: string,
  packInput: string,
  arrived: number | null,
  actor: Actor,
  conn: DbOrTx = db(),
): Promise<ReceiveBottlePackResult> {
  const packCode = parsePackCode(packInput);
  if (!packCode) throw new ValidationError("That is not a pack label. Scan the PK label on the pack");
  const pack = await findPackByCode(conn, packCode);
  if (!pack) throw new ValidationError(`${packCode} is not in the system`);
  if (pack.mode !== "SERIAL") throw new ValidationError(`${packCode} is a pack of bulk stock, not bottles`);

  await assertReceiving(conn, transferId, actor, "receive items");
  const s = await bottlePackStats(conn, transferId, pack.id);
  if (s.onTransfer === 0) throw new WrongTransferError(`${packCode} is not on this transfer. Check the slip and the destination`);
  if (s.onTransfer < s.total) {
    throw new ValidationError(
      `Only ${s.onTransfer} of the ${s.total} bottles in ${packCode} were sent. Scan those bottles one by one`,
    );
  }
  if (arrived !== null) {
    if (!Number.isInteger(arrived) || arrived < 0 || arrived > s.total) {
      throw new ValidationError(`Enter a whole number of bottles from 0 to ${s.total}`);
    }
    if (arrived < s.received) {
      throw new ValidationError(
        `${s.received} bottles of ${packCode} are already received, so the number that arrived cannot be lower than that`,
      );
    }
  }
  const target = arrived ?? s.total;
  const need = Math.max(0, target - s.received);

  const waiting = await conn
    .select({ serial: units.serial })
    .from(units)
    .innerJoin(transferItems, and(eq(transferItems.unitId, units.id), eq(transferItems.transferId, transferId)))
    .where(and(eq(units.packId, pack.id), isNull(transferItems.receivedAt)))
    .orderBy(asc(units.serial));
  const chosen = waiting.slice(0, need).map((w) => w.serial);

  const base = {
    packCode,
    itemName: pack.itemName,
    total: s.total,
    cartonCode: pack.cartonCode ?? null,
  };

  if (chosen.length === 0) {
    const [c] = await conn
      .select({
        expected: sql<number>`count(*) filter (where ${transferItems.unitId} is not null)::int`,
        scanned: sql<number>`count(*) filter (where ${transferItems.unitId} is not null and ${transferItems.receivedAt} is not null)::int`,
      })
      .from(transferItems)
      .where(eq(transferItems.transferId, transferId));
    return {
      ...base,
      status: "duplicate",
      newlyReceived: 0,
      arrived: s.received,
      scanned: c?.scanned ?? 0,
      expected: c?.expected ?? 0,
    };
  }

  const now = new Date();
  const payload: Record<string, unknown> = { viaPack: packCode };
  if (arrived !== null && arrived < s.total) {
    payload.packArrived = arrived;
    payload.packSize = s.total;
  }
  const outcomes = await receiveUnits(
    transferId,
    chosen.map((serial) => ({ eventId: randomUUID(), serial, occurredAt: now, payload })),
    actor,
    conn,
  );
  const refused = outcomes.find((o) => !o.ok);
  if (refused && !refused.ok) throw refused.error;
  const done = outcomes.filter((o): o is { ok: true; result: ReceiveUnitResult } => o.ok);
  const newly = done.filter((o) => o.result.status === "received").length;
  const last = done[done.length - 1]?.result;
  return {
    ...base,
    status: "received",
    newlyReceived: newly,
    arrived: s.received + newly,
    scanned: last?.scanned ?? 0,
    expected: last?.expected ?? 0,
  };
}

/** A carton of bottles scanned at the destination: how its packs on this transfer are getting on. Counts only. */
export interface CartonReceipt {
  code: string;
  itemName: string;
  /** Packs of this carton that were sent on this transfer. */
  packsOnTransfer: number;
  /** Of those, packs with at least one bottle received. */
  packsScanned: number;
  /** Bottles of this carton that sit outside any pack, were sent here and are not received yet: scanned one by one. */
  looseBottles: number;
  /** Every bottle of the carton was sent on this transfer, so the whole carton can be received with one answer. */
  whole: boolean;
  /** Bottles of the carton on this transfer, and how many of them are already received. */
  bottles: number;
  bottlesReceived: number;
}

/**
 * A carton label scanned in Receive. It does not receive anything itself: it checks the carton belongs to this transfer
 * and opens its checklist, and the packs inside are then scanned one by one (receiveBottlePack). Calling it again gives
 * the checklist's current numbers.
 */
export async function scanCartonLabel(
  transferId: string,
  cartonInput: string,
  actor: Actor,
  conn: DbOrTx = db(),
): Promise<CartonReceipt> {
  const cartonCode = parseCartonCode(cartonInput);
  if (!cartonCode) throw new ValidationError("That is not a carton label. Scan the CN label on the carton");
  const [carton] = await conn
    .select({ id: cartons.id, itemName: itemTypes.name, mode: itemTypes.trackingMode })
    .from(cartons)
    .innerJoin(itemTypes, eq(itemTypes.id, cartons.itemTypeId))
    .where(eq(cartons.code, cartonCode));
  if (!carton) throw new ValidationError(`${cartonCode} is not in the system`);
  if (carton.mode !== "SERIAL") {
    throw new ValidationError(`${cartonCode} holds bulk packs. Scan the label on each pack inside it`);
  }

  await assertReceiving(conn, transferId, actor, "receive items");
  const groups = await conn
    .select({
      packId: units.packId,
      total: sql<number>`count(*)::int`,
      onTransfer: sql<number>`count(${transferItems.id})::int`,
      received: sql<number>`count(${transferItems.receivedAt})::int`,
    })
    .from(units)
    .leftJoin(transferItems, and(eq(transferItems.unitId, units.id), eq(transferItems.transferId, transferId)))
    .where(eq(units.cartonId, carton.id))
    .groupBy(units.packId);

  const onThis = groups.filter((g) => g.onTransfer > 0);
  if (onThis.length === 0) {
    throw new WrongTransferError(`${cartonCode} is not on this transfer. Check the slip and the destination`);
  }
  const inPacks = onThis.filter((g) => g.packId !== null);
  const loose = onThis.find((g) => g.packId === null);
  return {
    code: cartonCode,
    itemName: carton.itemName,
    packsOnTransfer: inPacks.length,
    packsScanned: inPacks.filter((g) => g.received > 0).length,
    looseBottles: loose ? loose.onTransfer - loose.received : 0,
    whole: groups.every((g) => g.onTransfer === g.total),
    bottles: onThis.reduce((n, g) => n + g.onTransfer, 0),
    bottlesReceived: onThis.reduce((n, g) => n + g.received, 0),
  };
}

export interface ReceiveCartonResult {
  status: "received" | "duplicate";
  cartonCode: string;
  itemName: string;
  /** Bottles received by this call, and how many the carton holds on this transfer. */
  newlyReceived: number;
  bottles: number;
  scanned: number;
  expected: number;
}

/**
 * A whole carton received with one answer (it arrived intact). Every bottle of it that is on this transfer and not yet
 * received is received through receiveUnits, the same state change and events as scanning them one by one. Only a carton
 * whose every bottle was sent on this transfer can be taken whole; otherwise its packs or bottles are scanned.
 * Nothing here returns bottle codes.
 */
export async function receiveCarton(
  transferId: string,
  cartonInput: string,
  actor: Actor,
  conn: DbOrTx = db(),
): Promise<ReceiveCartonResult> {
  const cartonCode = parseCartonCode(cartonInput);
  if (!cartonCode) throw new ValidationError("That is not a carton label. Scan the CN label on the carton");
  const [carton] = await conn
    .select({ id: cartons.id, itemName: itemTypes.name, mode: itemTypes.trackingMode })
    .from(cartons)
    .innerJoin(itemTypes, eq(itemTypes.id, cartons.itemTypeId))
    .where(eq(cartons.code, cartonCode));
  if (!carton) throw new ValidationError(`${cartonCode} is not in the system`);
  if (carton.mode !== "SERIAL") {
    throw new ValidationError(`${cartonCode} holds bulk packs. Scan the label on each pack inside it`);
  }
  await assertReceiving(conn, transferId, actor, "receive items");

  const [all] = await conn
    .select({ n: sql<number>`count(*)::int` })
    .from(units)
    .where(eq(units.cartonId, carton.id));
  const lines = await conn
    .select({ serial: units.serial, receivedAt: transferItems.receivedAt })
    .from(units)
    .innerJoin(transferItems, and(eq(transferItems.unitId, units.id), eq(transferItems.transferId, transferId)))
    .where(eq(units.cartonId, carton.id))
    .orderBy(asc(units.serial));
  if (lines.length === 0) {
    throw new WrongTransferError(`${cartonCode} is not on this transfer. Check the slip and the destination`);
  }
  if (lines.length < (all?.n ?? 0)) {
    throw new ValidationError(
      `Only ${lines.length} of the ${all?.n ?? 0} bottles in ${cartonCode} were sent. Scan its packs or bottles one by one`,
    );
  }

  const waiting = lines.filter((l) => l.receivedAt === null && l.serial !== null).map((l) => l.serial as string);
  const counts = async () => {
    const [c] = await conn
      .select({
        expected: sql<number>`count(*) filter (where ${transferItems.unitId} is not null)::int`,
        scanned: sql<number>`count(*) filter (where ${transferItems.unitId} is not null and ${transferItems.receivedAt} is not null)::int`,
      })
      .from(transferItems)
      .where(eq(transferItems.transferId, transferId));
    return { scanned: c?.scanned ?? 0, expected: c?.expected ?? 0 };
  };
  const base = { cartonCode, itemName: carton.itemName, bottles: lines.length };
  if (waiting.length === 0) return { ...base, status: "duplicate", newlyReceived: 0, ...(await counts()) };

  const now = new Date();
  const outcomes = await receiveUnits(
    transferId,
    waiting.map((serial) => ({ eventId: randomUUID(), serial, occurredAt: now, payload: { viaCarton: cartonCode } })),
    actor,
    conn,
  );
  const refused = outcomes.find((o) => !o.ok);
  if (refused && !refused.ok) throw refused.error;
  const done = outcomes.filter((o): o is { ok: true; result: ReceiveUnitResult } => o.ok);
  const newly = done.filter((o) => o.result.status === "received").length;
  const last = done[done.length - 1]?.result;
  return { ...base, status: "received", newlyReceived: newly, scanned: last?.scanned ?? 0, expected: last?.expected ?? 0 };
}

/**
 * Blind count of a QUANTITY batch. It can be corrected until the receipt closes. `countedIn` says whether the
 * receiver counted packs or pieces; it is converted to the unit the line was sent in before it is saved.
 */
export async function countQuantity(
  transferId: string,
  batchInput: string,
  counted: number,
  actor: Actor,
  conn: DbOrTx = db(),
  options: { countedIn?: CountUnit } = {},
) {
  const code = normalizeCode(batchInput);
  if (!isValidBatchCode(code)) throw new ValidationError("That is not a valid batch code. Scan the box label");

  return conn.transaction(async (tx) => {
    const transfer = await lockTransfer(tx, transferId);
    assertCanReceiveAt(actor, transfer.toLocationId);
    assertStatus(transfer.status, ["RECEIVING"], "count items");

    const [row] = await tx
      .select({
        itemId: transferItems.id,
        dispatched: transferItems.quantityDispatched,
        inPieces: transferItems.inPieces,
        unit: itemTypes.unitOfMeasure,
        packSize: itemTypes.packSize,
        batchCode: batches.code,
        itemName: itemTypes.name,
        linkedPacks: linkedPacksOf(),
      })
      .from(transferItems)
      .innerJoin(batches, eq(batches.id, transferItems.batchId))
      .innerJoin(itemTypes, eq(itemTypes.id, batches.itemTypeId))
      .where(and(eq(transferItems.transferId, transfer.id), eq(batches.code, code)));
    if (!row) throw new WrongTransferError("That batch is not on this transfer. Check the slip");
    if (isScanLine({ inPieces: row.inPieces, linkedPacks: row.linkedPacks, dispatched: row.dispatched })) {
      throw new ValidationError(
        `${row.batchCode} was sent pack by pack. Scan the label on each pack as it arrives instead of entering a count`,
      );
    }

    let lineCount = counted;
    if (options.countedIn) {
      const converted = toLineQuantity({
        counted,
        countedIn: options.countedIn,
        unit: row.unit,
        inPieces: row.inPieces,
        packSize: row.packSize,
      });
      if ("error" in converted) throw new ValidationError(converted.error);
      lineCount = converted.quantity;
    }

    lineCount = roundQuantity(lineCount);
    assertCountPlausible(lineCount, row.dispatched, !row.inPieces && acceptsDecimals(row.unit));
    await tx.update(transferItems).set({ quantityReceived: lineCount }).where(eq(transferItems.id, row.itemId));
    return { batchCode: row.batchCode, itemName: row.itemName, counted: lineCount };
  });
}

/**
 * Closes the receipt. Scanned units are already received. Every unscanned unit becomes
 * MISSING_IN_TRANSIT and every short quantity is recorded, each with its own event, and the
 * transfer becomes RECEIVED or RECEIVED_WITH_DISCREPANCY. All of it is one transaction. When the
 * transfer is linked to a stock request, the request's received quantities and status follow it here.
 */
export async function closeReceipt(transferId: string, actor: Actor, conn: DbOrTx = db()) {
  return conn.transaction(async (tx) => {
    const transfer = await lockTransfer(tx, transferId);
    assertCanReceiveAt(actor, transfer.toLocationId);
    assertStatus(transfer.status, ["RECEIVING"], "close the receipt");

    const items = await tx
      .select({
        id: transferItems.id,
        unitId: transferItems.unitId,
        batchId: transferItems.batchId,
        inPieces: transferItems.inPieces,
        dispatched: transferItems.quantityDispatched,
        received: transferItems.quantityReceived,
        receivedAt: transferItems.receivedAt,
        serial: units.serial,
        unitBatchId: units.batchId,
        batchCode: batches.code,
        linkedPacks: linkedPacksOf(),
        receivedPacks: receivedPacksOf(),
      })
      .from(transferItems)
      .leftJoin(units, eq(units.id, transferItems.unitId))
      .leftJoin(batches, eq(batches.id, transferItems.batchId))
      .where(eq(transferItems.transferId, transfer.id));

    // A line sent pack by pack is received by scanning its packs in: what was scanned is what arrived, and any pack
    // not scanned counts as short, like an unscanned bottle. Every other line uses the count that was typed.
    const receivedOf = (i: (typeof items)[number]) =>
      isScanLine({ inPieces: i.inPieces, linkedPacks: i.linkedPacks, dispatched: i.dispatched }) ? i.receivedPacks : i.received;

    const receiptItems: ReceiptItem[] = items.map((i) =>
      i.unitId
        ? { kind: "SERIAL", ref: i.serial as string, dispatched: 1, received: i.receivedAt ? 1 : null }
        : { kind: "QUANTITY", ref: i.batchCode as string, dispatched: i.dispatched, received: receivedOf(i) },
    );
    const outcome = receiptOutcome(receiptItems);
    if (outcome.uncounted.length > 0) {
      throw new ValidationError(
        `Count these batches before closing (enter 0 if none arrived): ${outcome.uncounted.join(", ")}`,
      );
    }

    const now = new Date();
    const events: NewEvent[] = [];
    const eventBase = { locationId: transfer.toLocationId, userId: actor.userId, transferId: transfer.id, occurredAt: now };

    // SERIAL: unscanned units go missing.
    const missingUnits = items.filter((i) => i.unitId && !i.receivedAt);
    if (missingUnits.length > 0) {
      const step = transition("IN_TRANSIT", "MARK_MISSING");
      for (const part of chunks(missingUnits.map((i) => i.unitId as string))) {
        const rows = await tx
          .select({ id: units.id, state: units.state })
          .from(units)
          .where(inArray(units.id, part))
          .orderBy(asc(units.id))
          .for("update");
        for (const r of rows) transition(r.state, "MARK_MISSING"); // must still be IN_TRANSIT
        await tx.update(units).set({ state: step.to }).where(inArray(units.id, part));
      }
      for (const i of missingUnits) {
        events.push({
          ...eventBase,
          id: randomUUID(),
          unitId: i.unitId,
          batchId: i.unitBatchId,
          quantity: 1,
          type: step.event,
          fromState: "IN_TRANSIT",
          toState: step.to,
          payload: { transferCode: transfer.code, fromLocationId: transfer.fromLocationId },
        });
      }
      for (const part of chunks(missingUnits.map((i) => i.id))) {
        await tx.update(transferItems).set({ quantityMissing: 1 }).where(inArray(transferItems.id, part));
      }
    }

    // QUANTITY: record what arrived and any shortfall.
    for (const i of items.filter((x) => x.batchId)) {
      const received = receivedOf(i) ?? 0;
      const missing = i.dispatched - received;
      // A line counted in loose pieces moves pieces, not whole packs: its events carry quantity 0 and the number of
      // pieces, so the pack balance never moves and the receiving location holds loose pieces.
      const amount = (n: number) => (i.inPieces ? { quantity: 0, pieces: n } : { quantity: n });
      if (received > 0) {
        events.push({ ...eventBase, id: randomUUID(), batchId: i.batchId, ...amount(received), type: "RECEIVED" });
      }
      if (missing > 0) {
        events.push({
          ...eventBase,
          id: randomUUID(),
          batchId: i.batchId,
          ...amount(missing),
          type: "MISSING_IN_TRANSIT",
          payload: { transferCode: transfer.code, fromLocationId: transfer.fromLocationId },
        });
      }
      await tx
        .update(transferItems)
        .set({ quantityReceived: received, receivedAt: now, receivedBy: actor.userId, quantityMissing: Math.max(missing, 0) })
        .where(eq(transferItems.id, i.id));
    }

    if (events.length > 0) await appendEvents(tx, events);

    // Nothing on this transfer is "open" any more, so its units can travel again once back in stock.
    await tx.update(transferItems).set({ open: false }).where(eq(transferItems.transferId, transfer.id));
    // Likewise its scanned packs: the ones scanned in already sit at this store, the rest stay where they were.
    await closePackLinks(tx, transfer.id);

    const [updated] = await tx
      .update(transfers)
      .set({ status: statusAfterClose(outcome), receiptClosedBy: actor.userId, receiptClosedAt: now })
      .where(eq(transfers.id, transfer.id))
      .returning();

    if (transfer.requestId) await syncRequestFromTransfers(tx, transfer.requestId);

    return { transfer: updated, outcome };
  });
}

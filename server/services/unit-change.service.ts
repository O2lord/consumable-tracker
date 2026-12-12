import "server-only";
import { randomUUID } from "node:crypto";
import { and, count, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { appendEvents, type DbOrTx, type NewEvent } from "../audit/events";
import {
  batches,
  events,
  itemTypes,
  parLevels,
  stockCountLines,
  stockCounts,
  stockRequestLines,
  stockRequests,
  testStandardItems,
  transferItems,
  transfers,
} from "../db/schema";
import { ValidationError } from "../domain/errors";
import type { Actor } from "../domain/types";
import { formatQuantity, planUnitChange, roundQuantity, scaleQuantity, scaleQuantityUp, type UnitChangePlan } from "../../lib/units";

// Changing an item's unit of measure between two measured units of one kind (litre to mL, kg to g).
//
// The ledger counts the item's own unit and never converts, so a unit change on an item that holds stock would
// silently turn 1 litre into 1 mL. Instead the change carries every quantity across (exactly, to the ledger's 6 decimals):
//   * the shelf, by new ADJUSTED events (the ledger is append-only, so nothing is edited): one per batch and location
//     holding stock, whose quantity is the difference. The balance view adds ADJUSTED events, so the shelf follows.
//   * the quantity each batch was received as, par levels and the per-test quantities, which are plain numbers in the
//     item's unit. Reorder level is handled by the caller.
// Old events stay as they were, in the old unit, so history is not rewritten; the adjustment is what ties it together.
//
// It refuses, and writes nothing, when carrying the numbers across would be wrong or lose something: stock counted in
// packs or tests, loose pieces, work still open in the old unit (a transfer on its way, an open request, an open
// count, stock issued and not returned), a quantity that needs more than 6 decimals in the new unit, or a result
// the ledger cannot hold. One transaction: the caller runs this and the item update together.

type Rescale = Extract<UnitChangePlan, { kind: "RESCALE" }>;

export interface UnitChangeItem {
  id: string;
  name: string;
  unitOfMeasure: string;
  trackingMode: string;
  packSize: number;
  testsPerUnit: number | null;
}

export interface UnitChangeResult {
  /** Batch and location lines of stock that were converted. */
  stockLines: number;
}

const OPEN_TRANSFER_STATUSES = ["DRAFT", "DISPATCHED", "RECEIVING", "RECEIVED_WITH_DISCREPANCY"] as const;
const OPEN_REQUEST_STATUSES = ["DRAFT", "SUBMITTED", "APPROVED", "PARTIALLY_FULFILLED"] as const;
const MAX_PER_TEST_QUANTITY = 100_000;

export async function rescaleItemStock(
  tx: DbOrTx,
  item: UnitChangeItem,
  newUnit: string,
  plan: Rescale,
  actor: Actor,
  opts: { dryRun?: boolean; scalePackSize?: boolean } = {},
): Promise<UnitChangeResult> {
  // A serialized item is one bottle per unit; its unit only describes the bottle, so there is no stock to carry across.
  if (item.trackingMode !== "QUANTITY") return { stockLines: 0 };

  const refuse = (why: string): never => {
    throw new ValidationError(`The unit of ${item.name} cannot be changed from ${item.unitOfMeasure} to ${newUnit}: ${why}`);
  };

  // An item counted in tests cannot change unit. A pack size above 1 on an item counted in a measured unit (a 1 litre
  // bottle held as 4 packs, say) is display only, so a caller that carries the pack size across (`scalePackSize`, as a
  // conversion does) is allowed through; everyone else still refuses, as before.
  if (item.testsPerUnit !== null || (item.packSize > 1 && !opts.scalePackSize)) {
    refuse("it is counted in packs or in tests, so its quantities are not in this unit");
  }

  // Lock the item's batches so nothing moves while the numbers are carried across.
  const batchRows = await tx
    .select({ id: batches.id, code: batches.code, quantity: batches.quantity })
    .from(batches)
    .where(eq(batches.itemTypeId, item.id))
    .for("update");
  const batchIds = batchRows.map((b) => b.id);
  let hasPieces = false;

  if (batchIds.length > 0) {
    const [pieces] = await tx
      .select({ n: count() })
      .from(events)
      .where(and(inArray(events.batchId, batchIds), gt(events.pieces, 0)));
    hasPieces = (pieces?.n ?? 0) > 0;
    // Loose pieces are counted against the pack size. A caller that carries the pack size across (`scalePackSize`, as a
    // conversion does) carries the loose pieces too, below; everyone else still refuses, as before.
    if (hasPieces && !opts.scalePackSize) refuse("loose pieces of it have been opened or moved");

    const [moving] = await tx
      .select({ n: count() })
      .from(transferItems)
      .innerJoin(transfers, eq(transfers.id, transferItems.transferId))
      .where(and(inArray(transferItems.batchId, batchIds), inArray(transfers.status, [...OPEN_TRANSFER_STATUSES])));
    if ((moving?.n ?? 0) > 0) refuse("a transfer of it is still open. Finish or cancel the transfer first");

    const [counting] = await tx
      .select({ n: count() })
      .from(stockCountLines)
      .innerJoin(stockCounts, eq(stockCounts.id, stockCountLines.countId))
      .where(and(inArray(stockCountLines.batchId, batchIds), eq(stockCounts.status, "OPEN")));
    if ((counting?.n ?? 0) > 0) refuse("it is in a stock count that is still open. Post or cancel the count first");

    const outstanding = await tx.execute<{ n: string | number }>(sql`
      select coalesce(sum(o.outstanding), 0) as n
      from consumables.v_quantity_issued_outstanding o
      join consumables.batches b on b.id = o.batch_id
      where b.item_type_id = ${item.id}
    `);
    if (Number([...outstanding][0]?.n ?? 0) > 0) refuse("some of it has been issued and not yet returned or written off");
  }

  // Open stock request lines for it are in the old unit. A caller that carries the unit across (`scalePackSize`, as a
  // conversion does) scales every quantity on those lines too, so the request still asks for the same amount; everyone
  // else still refuses, as before.
  const openLines = await tx
    .select({
      id: stockRequestLines.id,
      requested: stockRequestLines.quantityRequested,
      approved: stockRequestLines.quantityApproved,
      dispatched: stockRequestLines.quantityDispatched,
      received: stockRequestLines.quantityReceived,
    })
    .from(stockRequestLines)
    .innerJoin(stockRequests, eq(stockRequests.id, stockRequestLines.requestId))
    .where(
      and(
        eq(stockRequestLines.itemTypeId, item.id),
        inArray(stockRequests.status, [...OPEN_REQUEST_STATUSES]),
        isNull(stockRequestLines.closedAt),
      ),
    );
  if (openLines.length > 0 && !opts.scalePackSize) {
    refuse("it is on a stock request that is still open. Finish or cancel the request first");
  }
  const newRequestLines = new Map<string, { requested: number; approved: number | null; dispatched: number; received: number }>();
  for (const l of openLines) {
    const requested = scaleQuantity(l.requested, plan);
    const approved = l.approved === null ? null : scaleQuantity(l.approved, plan);
    const dispatched = scaleQuantity(l.dispatched, plan);
    const received = scaleQuantity(l.received, plan);
    if (requested === null || (l.approved !== null && approved === null) || dispatched === null || received === null) {
      refuse("an open stock request for it has a quantity that cannot be held in the new unit (it would need more than 6 decimals). Finish or cancel the request first");
    }
    newRequestLines.set(l.id, {
      requested: requested as number,
      approved,
      dispatched: dispatched as number,
      received: received as number,
    });
  }

  // The shelf: one adjustment per batch and location holding stock.
  const balances = await tx.execute<{ batch_id: string; batch_code: string; location_id: string; on_hand: number }>(sql`
    select batch_id, batch_code, location_id, on_hand
    from consumables.v_quantity_balance
    where item_type_id = ${item.id} and on_hand <> 0
  `);
  const now = new Date();
  const rows: NewEvent[] = [];
  for (const b of balances) {
    const after = scaleQuantity(b.on_hand, plan);
    if (after === null) {
      refuse(
        `batch ${b.batch_code} holds ${formatQuantity(b.on_hand)} ${item.unitOfMeasure}, which needs more than 6 decimals in ${newUnit}. Adjust that stock with a count first`,
      );
    }
    rows.push({
      id: randomUUID(),
      unitId: null,
      batchId: b.batch_id,
      quantity: roundQuantity((after as number) - b.on_hand),
      type: "ADJUSTED",
      locationId: b.location_id,
      userId: actor.userId,
      reasonCode: "UNIT_CHANGED",
      note: `Unit of measure changed from ${item.unitOfMeasure} to ${newUnit}`,
      occurredAt: now,
      payload: { source: "UNIT_CHANGE", from: item.unitOfMeasure, to: newUnit, before: b.on_hand, after },
    });
  }

  // Loose pieces, when there are any: scaled with the pack size, so a loose piece stays the same share of a pack.
  // events.pieces is never negative, so a decrease goes in as pieces with the direction in the payload, as a count does.
  if (hasPieces) {
    const looseBalances = await tx.execute<{ batch_id: string; batch_code: string; location_id: string; loose: number }>(sql`
      select l.batch_id, b.code as batch_code, l.location_id, l.loose
      from consumables.v_loose_pieces l
      join consumables.batches b on b.id = l.batch_id
      where b.item_type_id = ${item.id} and l.loose > 0
    `);
    for (const l of looseBalances) {
      const afterPieces = scaleQuantity(l.loose, plan);
      if (afterPieces === null || !Number.isInteger(afterPieces)) {
        refuse(`batch ${l.batch_code} holds ${formatQuantity(l.loose)} loose pieces, which is not a whole number after the change. Adjust that stock with a count first`);
      }
      const delta = (afterPieces as number) - l.loose;
      if (delta === 0) continue;
      rows.push({
        id: randomUUID(),
        unitId: null,
        batchId: l.batch_id,
        quantity: 0,
        pieces: Math.abs(delta),
        type: "ADJUSTED",
        locationId: l.location_id,
        userId: actor.userId,
        reasonCode: "UNIT_CHANGED",
        note: `Unit of measure changed from ${item.unitOfMeasure} to ${newUnit}`,
        occurredAt: now,
        payload: {
          source: "UNIT_CHANGE",
          unit: "PIECES",
          piecesDirection: delta < 0 ? "REMOVE" : "ADD",
          from: item.unitOfMeasure,
          to: newUnit,
          before: l.loose,
          after: afterPieces,
        },
      });
    }
  }

  // The quantity each batch was received as, kept in step so a batch never reads as bigger or smaller than it is.
  const newBatchQuantities = new Map<string, number>();
  for (const b of batchRows) {
    const scaled = scaleQuantity(b.quantity, plan);
    if (scaled === null || scaled <= 0) {
      refuse(
        `batch ${b.code} was received as ${formatQuantity(b.quantity)} ${item.unitOfMeasure}, which cannot be held in ${newUnit} (it would need more than 6 decimals)`,
      );
    }
    newBatchQuantities.set(b.id, scaled as number);
  }

  // Quantities a test normally uses must stay above zero and within what the test list accepts.
  const perTest = await tx
    .select({ id: testStandardItems.id, quantity: testStandardItems.quantity })
    .from(testStandardItems)
    .where(eq(testStandardItems.itemTypeId, item.id));
  const newPerTest = new Map<string, number>();
  for (const t of perTest) {
    const scaled = scaleQuantity(t.quantity, plan);
    if (scaled === null || scaled <= 0 || scaled > MAX_PER_TEST_QUANTITY) {
      refuse(
        `a test uses ${formatQuantity(t.quantity)} ${item.unitOfMeasure} of it, which the test list cannot hold in ${newUnit}. Change the test lists first`,
      );
    }
    newPerTest.set(t.id, scaled as number);
  }

  // All checks passed. A dry run (the preview on the Conversion screen) stops here, having changed nothing.
  if (opts.dryRun) return { stockLines: rows.length };

  // Write.
  await appendEvents(tx, rows);
  for (const [id, quantity] of newBatchQuantities) {
    await tx.update(batches).set({ quantity }).where(eq(batches.id, id));
  }
  for (const [id, quantity] of newPerTest) {
    await tx.update(testStandardItems).set({ quantity }).where(eq(testStandardItems.id, id));
  }
  for (const [id, q] of newRequestLines) {
    await tx
      .update(stockRequestLines)
      .set({ quantityRequested: q.requested, quantityApproved: q.approved, quantityDispatched: q.dispatched, quantityReceived: q.received })
      .where(eq(stockRequestLines.id, id));
  }
  const pars = await tx
    .select({ id: parLevels.id, target: parLevels.targetQuantity, minimum: parLevels.minimumQuantity })
    .from(parLevels)
    .where(eq(parLevels.itemTypeId, item.id));
  for (const p of pars) {
    await tx
      .update(parLevels)
      .set({ targetQuantity: scaleQuantityUp(p.target, plan), minimumQuantity: scaleQuantityUp(p.minimum, plan) })
      .where(eq(parLevels.id, p.id));
  }

  return { stockLines: rows.length };
}

/**
 * Counts an item in another measured unit of the same kind (litre to dL) as part of a larger transaction, such as a
 * conversion that needs 1 dL of an item counted in litres: the stock is carried across by rescaleItemStock and the item's
 * unit and reorder level are saved. Refuses for every reason rescaleItemStock does. With `dryRun` it only checks.
 */
export async function changeItemUnit(
  tx: DbOrTx,
  itemId: string,
  newUnit: string,
  actor: Actor,
  opts: { dryRun?: boolean } = {},
): Promise<UnitChangeResult> {
  const [item] = await tx
    .select({
      id: itemTypes.id,
      name: itemTypes.name,
      unitOfMeasure: itemTypes.unitOfMeasure,
      trackingMode: itemTypes.trackingMode,
      packSize: itemTypes.packSize,
      testsPerUnit: itemTypes.testsPerUnit,
      reorderLevel: itemTypes.reorderLevel,
    })
    .from(itemTypes)
    .where(eq(itemTypes.id, itemId));
  if (!item) throw new ValidationError("Item type not found");
  const plan = planUnitChange(item.unitOfMeasure, newUnit);
  if (plan.kind !== "RESCALE") {
    throw new ValidationError(`${item.name} cannot be counted in ${newUnit}, because it is counted in ${item.unitOfMeasure}`);
  }
  const done = await rescaleItemStock(tx, item, newUnit, plan, actor, { ...opts, scalePackSize: true });
  if (!opts.dryRun) {
    await tx
      .update(itemTypes)
      .set({
        unitOfMeasure: newUnit,
        reorderLevel: scaleQuantityUp(item.reorderLevel, plan),
        // The pack keeps its real size: a pack of 4 litres is a pack of 40 dL. Pack size 1 means no pack, so it stays 1.
        packSize: item.packSize > 1 ? Math.ceil(scaleQuantityUp(item.packSize, plan)) : item.packSize,
      })
      .where(eq(itemTypes.id, item.id));
  }
  return done;
}

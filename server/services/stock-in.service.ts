import "server-only";
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { appendEvents, type DbOrTx } from "../audit/events";
import { db } from "../db/client";
import { batches, itemTypes, locations } from "../db/schema";
import { NotFoundError, ValidationError } from "../domain/errors";
import { generateBatchCode, generateSerial } from "../../lib/serial";
import { planReceipt, splitReceiptQuantity } from "../../lib/pack-size";
import { roundQuantity } from "../../lib/units";
import { ensureLabelCode } from "./catalog.service";
import { createCartonsForBatch, type CartonRef } from "./carton.service";
import { createPacksForBatch, type PackRef } from "./pack.service";
import { MAX_SERIAL_BATCH, stockInInputSchema, type StockInInput } from "../../types/stock-in";

const UNIT_CHUNK = 1000;

/**
 * Temporary timing log for finding out where a slow receipt spends its time. Prints one line per step with the time
 * since the previous step. Set STOCK_IN_TIMING=off in .env.local to silence it, or delete it once the cause is fixed.
 */
function stopwatch(label: string) {
  const enabled = process.env.STOCK_IN_TIMING !== "off";
  const start = Date.now();
  let last = start;
  return {
    label,
    lap(step: string) {
      if (!enabled) return;
      const now = Date.now();
      console.info(`[stock-in] ${this.label}: ${step} +${now - last}ms (total ${now - start}ms)`);
      last = now;
    },
  };
}

/**
 * Rows a caller has already loaded, so a delivery with several lines reads them once instead of once per line.
 * Each is used as-is: the caller must have read it in the same transaction, and it is still checked for active/store.
 */
export interface StockInPreloaded {
  itemType?: typeof itemTypes.$inferSelect;
  location?: typeof locations.$inferSelect;
}

/** The position of `id` in `list`, adding it the first time it is seen. Null in, null out. */
function slotOf(id: string | null, slots: Map<string, number>, list: string[]): number | null {
  if (id === null) return null;
  let slot = slots.get(id);
  if (slot === undefined) {
    slot = list.length;
    slots.set(id, slot);
    list.push(id);
  }
  return slot;
}

export interface StockInResult {
  batch: typeof batches.$inferSelect;
  /** Serials minted for this batch (empty for QUANTITY items). Used to print labels. */
  serials: string[];
}

/** Where a batch came from. Every batch is entered by hand, optionally as a line of a delivery. */
export interface BatchOrigin {
  source: "MANUAL";
  /** The delivery this batch is a line of (deliveries.id). Left out for a one-off receipt. */
  deliveryId?: string | null;
}

/**
 * Receives a batch into a store (manual entry, source = MANUAL).
 * `input.quantity` is counted in `input.entry` (cartons, packs or pieces); without an entry it is in the item's own unit.
 * SERIAL item types get one unit and one STOCKED event per serial.
 * QUANTITY item types get the batch and a single STOCKED event carrying the quantity.
 * A line counted in cartons also gets one carton row per carton; packs (and the bottles in them) point at their pack
 * and carton. Those rows are identity only: the ledger events above are the stock.
 * Everything happens in one transaction. The caller is responsible for checking that
 * `userId` may stock in (STORE_KEEPER, SUPERVISOR or ADMIN).
 */
export async function stockIn(
  rawInput: StockInInput,
  userId: string,
  conn: DbOrTx = db(),
  origin: BatchOrigin = { source: "MANUAL" },
  preloaded: StockInPreloaded = {},
): Promise<StockInResult> {
  const parsed = stockInInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ValidationError(parsed.error.issues.map((i) => i.message).join("; "));
  }
  const input = parsed.data;

  // Expiry is compared as a calendar date (UTC); stock expiring today is still usable today.
  const today = new Date().toISOString().slice(0, 10);
  if (input.expiryDate && input.expiryDate < today) {
    throw new ValidationError("This batch has already expired and cannot be stocked in");
  }

  const t = stopwatch(input.itemTypeId.slice(0, 8));
  const run = async (tx: DbOrTx): Promise<StockInResult> => {
    t.lap("start");
    const itemType =
      preloaded.itemType?.id === input.itemTypeId
        ? preloaded.itemType
        : (await tx.select().from(itemTypes).where(eq(itemTypes.id, input.itemTypeId)))[0];
    if (!itemType || !itemType.active) throw new NotFoundError("Item type");
    t.label = itemType.name;
    t.lap(preloaded.itemType ? "item type (preloaded)" : "select item type");

    const location =
      preloaded.location?.id === input.locationId
        ? preloaded.location
        : (await tx.select().from(locations).where(eq(locations.id, input.locationId)))[0];
    if (!location || !location.active) throw new NotFoundError("Location");
    t.lap(preloaded.location ? "location (preloaded)" : "select location");
    if (location.type !== "STORE") {
      throw new ValidationError("Stock can only be received into a store location");
    }

    // What this line becomes: the stock quantity the ledger records, and how many cartons, packs and bottles get labels.
    const plan = planReceipt({
      unit: itemType.unitOfMeasure,
      packSize: itemType.packSize,
      packsPerCarton: itemType.packsPerCarton,
      testsPerUnit: itemType.testsPerUnit,
      entry: input.entry,
      quantity: roundQuantity(input.quantity),
      serial: itemType.trackingMode === "SERIAL",
    });
    if ("error" in plan) throw new ValidationError(plan.error);

    if (itemType.trackingMode === "SERIAL" && plan.quantity > MAX_SERIAL_BATCH) {
      throw new ValidationError(
        `That comes to ${plan.quantity.toLocaleString("en-GB")} labels, and at most ${MAX_SERIAL_BATCH.toLocaleString("en-GB")} can be made at a time. Receive it in two or more lines`,
      );
    }

    // Packs and rolls each get their own barcode, so the same limit as bottles applies to how many are made at once.
    if (plan.packs > MAX_SERIAL_BATCH) {
      throw new ValidationError(
        `That comes to ${plan.packs.toLocaleString("en-GB")} pack labels, and at most ${MAX_SERIAL_BATCH.toLocaleString("en-GB")} can be made at a time. Receive it in two or more lines`,
      );
    }

    const [batch] = await tx
      .insert(batches)
      .values({
        code: generateBatchCode(),
        itemTypeId: itemType.id,
        lotNo: input.lotNo,
        expiryDate: input.expiryDate,
        supplier: input.supplier,
        quantity: plan.quantity,
        source: origin.source,
        deliveryId: origin.deliveryId ?? null,
        receivedBy: userId,
      })
      .returning();
    t.lap("insert batch");

    const occurredAt = new Date();
    const base = {
      locationId: location.id,
      userId,
      type: "STOCKED" as const,
      toState: "IN_STOCK" as const,
      occurredAt,
      deviceId: input.deviceId,
      payload: { batchCode: batch.code },
    };

    // Cartons first, so the packs and bottles under them can point at them. A carton holds `plan.packsPerCarton` packs
    // (or the items themselves when there is no pack level) and `plan.packsPerCarton * plan.piecesPerPack` pieces.
    let cartonRefs: CartonRef[] = [];
    if (plan.cartons > 0) {
      cartonRefs = await createCartonsForBatch(tx, {
        batchId: batch.id,
        itemTypeId: itemType.id,
        deliveryId: origin.deliveryId ?? null,
        locationId: location.id,
        count: plan.cartons,
        packsCount: plan.packsPerCarton,
        piecesCount: plan.packsPerCarton * plan.piecesPerPack,
      });
      t.lap(`insert ${plan.cartons} cartons`);
    }
    // Position of a pack within the batch -> its carton. Packs fill cartons in order, `packsPerCarton` at a time.
    const cartonOfPack = (index: number): string | null =>
      cartonRefs.length > 0 ? (cartonRefs[Math.floor(index / plan.packsPerCarton)]?.id ?? null) : null;

    if (itemType.trackingMode === "QUANTITY") {
      await appendEvents(tx, [
        { ...base, id: randomUUID(), batchId: batch.id, quantity: plan.quantity },
      ]);
      t.lap("insert 1 event (quantity item)");
      // The ledger above is the stock; the pack rows only give each physical pack a label to scan.
      if (plan.packs > 0) {
        await createPacksForBatch(tx, {
          batchId: batch.id,
          itemTypeId: itemType.id,
          locationId: location.id,
          count: plan.packs,
          // A reagent container starts with all its tests; any other pack with its pack size.
          piecesPerPack: itemType.testsPerUnit ?? itemType.packSize,
          cartonIdOf: cartonOfPack,
        });
        t.lap(`insert ${plan.packs} packs`);
      }
      t.lap("done");
      return { batch, serials: [] };
    }

    // Bottles that arrived in packs get pack rows (and so a PK label) too. Bottle j is in pack floor(j / piecesPerPack).
    let packRefs: PackRef[] = [];
    if (plan.packs > 0) {
      packRefs = await createPacksForBatch(tx, {
        batchId: batch.id,
        itemTypeId: itemType.id,
        locationId: location.id,
        count: plan.packs,
        piecesPerPack: plan.piecesPerPack,
        cartonIdOf: cartonOfPack,
      });
      t.lap(`insert ${plan.packs} packs`);
    }
    const bottlesPerCarton = plan.cartons > 0 ? plan.quantity / plan.cartons : 0;

    // Every bottle's serial starts with its item's label code (PT for a plain tube), so the label says what it is.
    const labelCode = await ensureLabelCode(tx, itemType);
    t.lap("label code");
    const serialSet = new Set<string>();
    while (serialSet.size < plan.quantity) serialSet.add(generateSerial(undefined, labelCode));
    const serials = [...serialSet];
    t.lap(`generate ${serials.length} serials (CPU only)`);

    // One statement per chunk writes both the unit rows and their STOCKED events. Only the serials travel to the
    // database (plus, per row, a small index into the few pack and carton ids of this chunk); Postgres fills in the
    // rest and mints the unit and event ids itself. That is ~10x less to upload than sending every column of every
    // row, which is what dominated the time on a slow link. The events keep the exact shape appendEvents writes.
    const payloadJson = JSON.stringify(base.payload);
    for (let i = 0; i < serials.length; i += UNIT_CHUNK) {
      const slice = serials.slice(i, i + UNIT_CHUNK);
      const packIds: string[] = [];
      const cartonIds: string[] = [];
      const packSlots = new Map<string, number>();
      const cartonSlots = new Map<string, number>();
      const packIdx: (number | null)[] = [];
      const cartonIdx: (number | null)[] = [];
      for (let j = 0; j < slice.length; j++) {
        const position = i + j;
        const packId = packRefs.length > 0 ? (packRefs[Math.floor(position / plan.piecesPerPack)]?.id ?? null) : null;
        const cartonId =
          cartonRefs.length > 0 ? (cartonRefs[Math.floor(position / bottlesPerCarton)]?.id ?? null) : null;
        packIdx.push(slotOf(packId, packSlots, packIds));
        cartonIdx.push(slotOf(cartonId, cartonSlots, cartonIds));
      }

      await tx.execute(sql`
        with src as (
          select
            t.serial,
            (${JSON.stringify(packIdx)}::jsonb ->> (t.ord - 1)::int)::int as pack_slot,
            (${JSON.stringify(cartonIdx)}::jsonb ->> (t.ord - 1)::int)::int as carton_slot
          from jsonb_array_elements_text(${JSON.stringify(slice)}::jsonb) with ordinality as t(serial, ord)
        ),
        new_units as (
          insert into consumables.units (serial, item_type_id, batch_id, state, current_location_id, pack_id, carton_id)
          select
            src.serial,
            ${itemType.id}::uuid,
            ${batch.id}::uuid,
            'IN_STOCK'::consumables.unit_state,
            ${location.id}::uuid,
            (${JSON.stringify(packIds)}::jsonb ->> src.pack_slot)::uuid,
            (${JSON.stringify(cartonIds)}::jsonb ->> src.carton_slot)::uuid
          from src
          returning id
        )
        insert into consumables.events (id, unit_id, batch_id, quantity, type, to_state, location_id, user_id, payload, occurred_at, device_id)
        select
          gen_random_uuid(),
          new_units.id,
          ${batch.id}::uuid,
          1,
          ${base.type}::text,
          ${base.toState}::consumables.unit_state,
          ${location.id}::uuid,
          ${userId}::uuid,
          ${payloadJson}::jsonb,
          ${occurredAt.toISOString()}::timestamptz,
          ${base.deviceId ?? null}::text
        from new_units
      `);
      t.lap(`insert ${slice.length} units + events (one statement)`);
    }

    t.lap("done");
    return { batch, serials };
  };

  // Called from inside a delivery's transaction, join it directly: a nested transaction would cost a SAVEPOINT round
  // trip per line, and every caller already abandons the whole delivery when one line fails.
  return "rollback" in conn ? run(conn) : conn.transaction(run);
}

/**
 * Receives a line like stockIn, but when it comes to more bottle or pack labels than one batch may hold
 * (MAX_SERIAL_BATCH) it is split into as many batches as it takes, each with the same lot, expiry, supplier and
 * delivery. 3 cartons of 1,800 bottles becomes a batch of 2 cartons (3,600 bottles) and a batch of 1 carton (1,800).
 * Cartons are never cut. A line that already fits makes one batch, exactly as stockIn does.
 * All the batches are written in one transaction, so if any part is refused none of them is received.
 * Returns one result per batch, in order. A single unit that is itself over the limit cannot be divided and is
 * refused by stockIn with the usual message.
 */
export async function stockInSplit(
  rawInput: StockInInput,
  userId: string,
  conn: DbOrTx = db(),
  origin: BatchOrigin = { source: "MANUAL" },
  preloaded: StockInPreloaded = {},
): Promise<StockInResult[]> {
  const parsed = stockInInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ValidationError(parsed.error.issues.map((i) => i.message).join("; "));
  }
  const input = parsed.data;

  const run = async (tx: DbOrTx): Promise<StockInResult[]> => {
    const itemType =
      preloaded.itemType?.id === input.itemTypeId
        ? preloaded.itemType
        : (await tx.select().from(itemTypes).where(eq(itemTypes.id, input.itemTypeId)))[0];
    if (!itemType || !itemType.active) throw new NotFoundError("Item type");

    const plan = planReceipt({
      unit: itemType.unitOfMeasure,
      packSize: itemType.packSize,
      packsPerCarton: itemType.packsPerCarton,
      testsPerUnit: itemType.testsPerUnit,
      entry: input.entry,
      quantity: roundQuantity(input.quantity),
      serial: itemType.trackingMode === "SERIAL",
    });
    // A line that cannot be planned goes to stockIn whole, which reports what is wrong with it.
    const parts = "error" in plan ? [input.quantity] : splitReceiptQuantity(plan, roundQuantity(input.quantity), MAX_SERIAL_BATCH);

    const results: StockInResult[] = [];
    for (const quantity of parts) {
      results.push(await stockIn({ ...input, quantity }, userId, tx, origin, { ...preloaded, itemType }));
    }
    return results;
  };

  return "rollback" in conn ? run(conn) : conn.transaction(run);
}

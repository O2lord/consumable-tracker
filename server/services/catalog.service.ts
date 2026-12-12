import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { and, asc, count, eq, gt, inArray, isNotNull, like, ne } from "drizzle-orm";
import { db } from "../db/client";
import { isUniqueViolation } from "../db/errors";
import { batches, events, itemTypes, locations, testStandardItems, units, voidReasons } from "../db/schema";
import { NotFoundError, ValidationError } from "../domain/errors";
import { PROTECTED_VOID_REASONS, type Actor } from "../domain/types";
import type {
  ItemTypeInput,
  ItemTypeUpdate,
  LocationInput,
  LocationUpdate,
  VoidReasonInput,
} from "../../types/admin";
import type { DbOrTx } from "../audit/events";
import { suggestLabelCode } from "../../lib/item-label-code";
import { acceptsDecimals, planUnitChange, quantityProblem, roundQuantity, scaleQuantityUp } from "../../lib/units";
import { rescaleItemStock } from "./unit-change.service";

// Admin-maintained reference data: locations, item types and void reasons.
// The caller checks the manage_* permission; these functions only enforce data rules.

/** Unit states in which a unit still physically exists somewhere and needs accounting for. */
const LIVE_UNIT_STATES = ["IN_STOCK", "IN_TRANSIT", "MISSING_IN_TRANSIT", "ISSUED"] as const;

/**
 * The three lists below are read on almost every page and change only when an admin edits them, so they are kept in
 * the server's cache (tag `catalog`). The admin actions call `updateTag(CATALOG_TAG)` after a change, so edits show
 * at once; the lifetime is only a safety net. They always read from the database pool, never from a transaction,
 * so code that must see its own uncommitted writes should query the tables directly.
 */
export const CATALOG_TAG = "catalog";

// --- locations ---------------------------------------------------------------

export async function listLocations() {
  "use cache";
  cacheTag(CATALOG_TAG);
  cacheLife("minutes");
  return db().select().from(locations).orderBy(asc(locations.code));
}

export async function listActiveLocations() {
  "use cache";
  cacheTag(CATALOG_TAG);
  cacheLife("minutes");
  return db().select().from(locations).where(eq(locations.active, true)).orderBy(asc(locations.name));
}

function checkExternalMapping(input: { externalSystem?: string; externalId?: string }) {
  if (Boolean(input.externalSystem) !== Boolean(input.externalId)) {
    throw new ValidationError("Set both the EMR system and the EMR id, or leave both blank");
  }
}

export async function createLocation(input: LocationInput, conn: DbOrTx = db()) {
  checkExternalMapping(input);
  try {
    const [row] = await conn
      .insert(locations)
      .values({
        code: input.code,
        name: input.name,
        type: input.type,
        externalSystem: input.externalSystem ?? null,
        externalId: input.externalId ?? null,
        allowUnusedReuse: input.allowUnusedReuse,
        serviceRole: input.serviceRole ?? null,
      })
      .returning();
    return row;
  } catch (err) {
    if (isUniqueViolation(err)) throw new ValidationError(`Location code ${input.code} is already in use`);
    throw err;
  }
}

async function liveUnitsAt(conn: DbOrTx, locationId: string): Promise<number> {
  const [row] = await conn
    .select({ n: count() })
    .from(units)
    .where(and(eq(units.currentLocationId, locationId), inArray(units.state, [...LIVE_UNIT_STATES])));
  return row?.n ?? 0;
}

export async function updateLocation(input: LocationUpdate, conn: DbOrTx = db()) {
  checkExternalMapping(input);
  const [current] = await conn.select().from(locations).where(eq(locations.id, input.id));
  if (!current) throw new NotFoundError("Location");

  if (current.type !== input.type && (await liveUnitsAt(conn, current.id)) > 0) {
    throw new ValidationError("This location holds stock, so its type cannot be changed");
  }

  const [row] = await conn
    .update(locations)
    .set({
      name: input.name,
      type: input.type,
      externalSystem: input.externalSystem ?? null,
      externalId: input.externalId ?? null,
      allowUnusedReuse: input.allowUnusedReuse,
      serviceRole: input.serviceRole ?? null,
    })
    .where(eq(locations.id, input.id))
    .returning();
  return row;
}

export async function setLocationActive(id: string, active: boolean, conn: DbOrTx = db()) {
  const [current] = await conn.select().from(locations).where(eq(locations.id, id));
  if (!current) throw new NotFoundError("Location");
  if (!active && (await liveUnitsAt(conn, id)) > 0) {
    throw new ValidationError("This location still holds stock. Move or account for it before deactivating");
  }
  await conn.update(locations).set({ active }).where(eq(locations.id, id));
}

// --- labs ----------------------------------------------------------------------

/**
 * Checks that an item or test is being given real labs: locations of type LAB. Returns the ids to store, without
 * repeats (an empty list means every lab). A lab that has been switched off can still stay on rows that already use it;
 * it just cannot be added to a different row, which `currentLabIds` allows for.
 */
export async function resolveLabIds(conn: DbOrTx, labIds: readonly string[], currentLabIds: readonly string[] = []): Promise<string[]> {
  const wanted = [...new Set(labIds)];
  if (wanted.length === 0) return [];
  const found = await conn
    .select({ id: locations.id, type: locations.type, active: locations.active })
    .from(locations)
    .where(inArray(locations.id, wanted));
  const byId = new Map(found.map((l) => [l.id, l] as const));
  for (const id of wanted) {
    const lab = byId.get(id);
    if (!lab || lab.type !== "LAB") throw new ValidationError("Choose labs from the list. Labs are the locations of type LAB");
    if (!lab.active && !currentLabIds.includes(id)) throw new ValidationError("A lab you chose is switched off. Choose another");
  }
  return wanted;
}

// --- item types --------------------------------------------------------------

export async function listItemTypes(conn: DbOrTx = db()) {
  return conn.select().from(itemTypes).orderBy(asc(itemTypes.code));
}

export async function listActiveItemTypes() {
  "use cache";
  cacheTag(CATALOG_TAG);
  cacheLife("minutes");
  return db().select().from(itemTypes).where(eq(itemTypes.active, true)).orderBy(asc(itemTypes.name));
}

/** Label codes other items already use (all of them, or all but `exceptId`), with the item that has each one. */
async function labelCodesInUse(conn: DbOrTx, exceptId?: string): Promise<Map<string, string>> {
  const rows = await conn
    .select({ id: itemTypes.id, labelCode: itemTypes.labelCode, name: itemTypes.name })
    .from(itemTypes)
    .where(isNotNull(itemTypes.labelCode));
  const used = new Map<string, string>();
  for (const r of rows) if (r.labelCode && r.id !== exceptId) used.set(r.labelCode, r.name);
  return used;
}

async function assertLabelCodeFree(conn: DbOrTx, labelCode: string, exceptId?: string) {
  const owner = (await labelCodesInUse(conn, exceptId)).get(labelCode);
  if (owner) throw new ValidationError(`Label code ${labelCode} already belongs to ${owner}. Choose another`);
}

/** A free label code for an item, suggested from its name. */
async function pickLabelCode(conn: DbOrTx, name: string, exceptId?: string): Promise<string> {
  const taken = new Set((await labelCodesInUse(conn, exceptId)).keys());
  const suggested = suggestLabelCode(name, taken);
  if (!suggested) throw new ValidationError("Every label code is taken");
  return suggested;
}

/**
 * The label code that starts this item's bottle serials. A serial item without one is given a suggested code now, so
 * stock can always be received; an admin can set it first, or change it later until bottles carry it.
 */
export async function ensureLabelCode(
  conn: DbOrTx,
  itemType: { id: string; name: string; labelCode: string | null },
): Promise<string> {
  if (itemType.labelCode) return itemType.labelCode;
  // The item may come from the cached list, so check the database before handing out a new code.
  const [fresh] = await conn.select({ labelCode: itemTypes.labelCode }).from(itemTypes).where(eq(itemTypes.id, itemType.id));
  if (fresh?.labelCode) return fresh.labelCode;
  const labelCode = await pickLabelCode(conn, itemType.name, itemType.id);
  await conn.update(itemTypes).set({ labelCode }).where(eq(itemTypes.id, itemType.id));
  return labelCode;
}

/** How many bottles of this item already carry its label code on their labels. */
async function bottlesWithLabelCode(conn: DbOrTx, itemTypeId: string, labelCode: string): Promise<number> {
  const [row] = await conn
    .select({ n: count() })
    .from(units)
    .where(and(eq(units.itemTypeId, itemTypeId), like(units.serial, `${labelCode}%`)));
  return row?.n ?? 0;
}

/**
 * What an item type's test setting turns into. A reagent counted in tests (tests per container set) is a quantity item,
 * its pack size is kept equal to the tests per container (a container opened at the bench adds that many loose
 * pieces, one per test), and it is recorded under Used for test, so it counts as a bench supply.
 */
function testCounting(input: { testsPerUnit?: number; trackingMode: string; packSize: number; benchSupply: boolean }) {
  const testsPerUnit = input.testsPerUnit ?? null;
  if (testsPerUnit !== null && input.trackingMode !== "QUANTITY") {
    throw new ValidationError("Tests per container is for quantity items. Serialized bottles are scanned one by one");
  }
  return {
    testsPerUnit,
    packSize: testsPerUnit ?? input.packSize,
    benchSupply: input.benchSupply || testsPerUnit !== null,
  };
}

/** The reorder level to store: rounded, and whole unless the item is counted in a measured unit (litre, mL, kg ...). */
function checkedReorderLevel(input: { reorderLevel: number; unitOfMeasure: string }): number {
  const level = roundQuantity(input.reorderLevel);
  const problem = quantityProblem(level, acceptsDecimals(input.unitOfMeasure), { allowZero: true });
  if (problem) throw new ValidationError(`Reorder level: ${problem.charAt(0).toLowerCase()}${problem.slice(1)}`);
  return level;
}

export async function createItemType(input: ItemTypeInput, conn: DbOrTx = db()) {
  const counting = testCounting(input);
  const reorder = checkedReorderLevel(input);
  const labIds = await resolveLabIds(conn, input.labIds);
  // Only serial items have bottle labels. One that is not told its code is given a suggestion from its name.
  let labelCode: string | null = null;
  if (input.trackingMode === "SERIAL") {
    if (input.labelCode) {
      await assertLabelCodeFree(conn, input.labelCode);
      labelCode = input.labelCode;
    } else {
      labelCode = await pickLabelCode(conn, input.name);
    }
  }
  try {
    const [row] = await conn
      .insert(itemTypes)
      .values({
        code: input.code,
        labIds,
        labelCode,
        name: input.name,
        category: input.category,
        trackingMode: input.trackingMode,
        containerType: input.category === "SAMPLE_CONTAINER" ? (input.containerType ?? null) : null,
        unitOfMeasure: input.unitOfMeasure,
        reorderLevel: reorder,
        allowedServiceRoles: input.allowedServiceRoles.length > 0 ? input.allowedServiceRoles : null,
        packSize: counting.packSize,
        packsPerCarton: input.packsPerCarton ?? null,
        testsPerUnit: counting.testsPerUnit,
        coldStorage: input.coldStorage,
        benchSupply: counting.benchSupply,
      })
      .returning();
    return row;
  } catch (err) {
    if (isUniqueViolation(err)) throw new ValidationError(`Item type code ${input.code} is already in use`);
    throw err;
  }
}

/**
 * Saves an item type. Changing its unit of measure between two measured units of one kind (litre to mL) carries the
 * stock, batch quantities, par levels, per-test quantities and the reorder level into the new unit in the same
 * transaction (see unit-change.service.ts); it needs `actor`, who the adjustments are recorded against. A unit change
 * that is only a label (each to Pack) converts nothing, as before. `stockRescaled` is how many shelf lines were converted.
 */
export async function updateItemType(input: ItemTypeUpdate, conn: DbOrTx = db(), actor?: Actor) {
  const counting = testCounting(input);
  const reorder = checkedReorderLevel(input);
  const [current] = await conn.select().from(itemTypes).where(eq(itemTypes.id, input.id));
  if (!current) throw new NotFoundError("Item type");
  const labIds = await resolveLabIds(conn, input.labIds, current.labIds);

  const unitPlan = planUnitChange(current.unitOfMeasure, input.unitOfMeasure);
  if (unitPlan.kind === "INCOMPATIBLE") {
    const [held] = await conn.select({ n: count() }).from(batches).where(eq(batches.itemTypeId, current.id));
    if ((held?.n ?? 0) > 0) {
      throw new ValidationError(
        `Stock of ${current.name} already exists in ${current.unitOfMeasure}, which cannot be carried into ${input.unitOfMeasure}. Choose a unit of the same kind`,
      );
    }
  }
  if (unitPlan.kind === "RESCALE" && !actor) {
    throw new ValidationError("Changing the unit converts stock, which has to be recorded against a signed-in user");
  }

  if (current.trackingMode !== input.trackingMode) {
    const [row] = await conn.select({ n: count() }).from(batches).where(eq(batches.itemTypeId, current.id));
    if ((row?.n ?? 0) > 0) {
      throw new ValidationError("Stock of this type already exists, so its tracking mode cannot be changed");
    }
  }

  // Loose pieces are worked out with the pack size (an opened pack adds one pack's worth of pieces), so once any
  // piece has moved for this item the pack size is fixed: changing it would silently change old balances.
  if (current.packSize !== counting.packSize) {
    const [moved] = await conn
      .select({ n: count() })
      .from(events)
      .innerJoin(batches, eq(batches.id, events.batchId))
      .where(and(eq(batches.itemTypeId, current.id), gt(events.pieces, 0)));
    if ((moved?.n ?? 0) > 0) {
      throw new ValidationError(
        "Pieces of this item have already been opened or sent, so its pack size can no longer be changed",
      );
    }
  }

  // The label code starts every new bottle's serial, so once bottles carry it, it stays. Bottles made before the item
  // had a code (CT...) do not count: they keep their labels, and new ones get the new code.
  let labelCode: string | null = null;
  if (input.trackingMode === "SERIAL") {
    labelCode = input.labelCode ?? current.labelCode;
    if (labelCode && labelCode !== current.labelCode) {
      await assertLabelCodeFree(conn, labelCode, current.id);
      if (current.labelCode && (await bottlesWithLabelCode(conn, current.id, current.labelCode)) > 0) {
        throw new ValidationError(
          `Bottles labelled ${current.labelCode} already exist, so this item's label code can no longer be changed`,
        );
      }
    }
  }

  const save = async (c: DbOrTx) => {
  let stockRescaled = 0;
  // The reorder level on the form is in the old unit unless the admin changed it while changing the unit.
  let reorderLevel = reorder;
  if (unitPlan.kind === "RESCALE") {
    const done = await rescaleItemStock(c, current, input.unitOfMeasure, unitPlan, actor as Actor);
    stockRescaled = done.stockLines;
    if (reorder === roundQuantity(current.reorderLevel)) reorderLevel = scaleQuantityUp(current.reorderLevel, unitPlan);
  }
  const [row] = await c
    .update(itemTypes)
    .set({
      name: input.name,
      labIds,
      labelCode,
      category: input.category,
      trackingMode: input.trackingMode,
      containerType: input.category === "SAMPLE_CONTAINER" ? (input.containerType ?? null) : null,
      unitOfMeasure: input.unitOfMeasure,
      reorderLevel,
      allowedServiceRoles: input.allowedServiceRoles.length > 0 ? input.allowedServiceRoles : null,
      // Pack size is display information until pieces move; after that it is locked (checked above).
      packSize: counting.packSize,
      // Only affects deliveries received from now on, so it is never locked.
      packsPerCarton: input.packsPerCarton ?? null,
      testsPerUnit: counting.testsPerUnit,
      coldStorage: input.coldStorage,
      benchSupply: counting.benchSupply,
    })
    .where(eq(itemTypes.id, input.id))
    .returning();
  // A bench supply is never listed against a test, so making an item one takes it off any list it was on.
  // Stock is untouched.
  if (counting.benchSupply && !current.benchSupply) {
    await c.delete(testStandardItems).where(eq(testStandardItems.itemTypeId, input.id));
  }
  return { ...row, stockRescaled };
  };
  return unitPlan.kind === "RESCALE" ? conn.transaction(save) : save(conn);
}

/** Deactivating hides the type from new stock-in; existing stock and history are untouched. */
export async function setItemTypeActive(id: string, active: boolean, conn: DbOrTx = db()) {
  const result = await conn.update(itemTypes).set({ active }).where(eq(itemTypes.id, id)).returning({ id: itemTypes.id });
  if (result.length === 0) throw new NotFoundError("Item type");
}

// --- void reasons ------------------------------------------------------------

export async function listVoidReasons(conn: DbOrTx = db()) {
  return conn.select().from(voidReasons).orderBy(asc(voidReasons.code));
}

export async function createVoidReason(input: VoidReasonInput, conn: DbOrTx = db()) {
  try {
    const [row] = await conn.insert(voidReasons).values({ code: input.code, label: input.label }).returning();
    return row;
  } catch (err) {
    if (isUniqueViolation(err)) throw new ValidationError(`Void reason ${input.code} already exists`);
    throw err;
  }
}

export async function updateVoidReason(id: string, label: string, conn: DbOrTx = db()) {
  const result = await conn.update(voidReasons).set({ label }).where(eq(voidReasons.id, id)).returning({ id: voidReasons.id });
  if (result.length === 0) throw new NotFoundError("Void reason");
}

export async function setVoidReasonActive(id: string, active: boolean, conn: DbOrTx = db()) {
  const [current] = await conn.select().from(voidReasons).where(eq(voidReasons.id, id));
  if (!current) throw new NotFoundError("Void reason");
  if (!active && (PROTECTED_VOID_REASONS as readonly string[]).includes(current.code)) {
    throw new ValidationError(`${current.code} is used by the return and expiry rules and cannot be deactivated`);
  }
  await conn.update(voidReasons).set({ active }).where(and(eq(voidReasons.id, id), ne(voidReasons.active, active)));
}

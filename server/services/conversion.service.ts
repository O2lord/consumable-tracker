import "server-only";
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, like, lt, ne, or, sql } from "drizzle-orm";
import { appendEvents, type DbOrTx, type NewEvent } from "../audit/events";
import { db } from "../db/client";
import { isUniqueViolation } from "../db/errors";
import { quantityLoose, quantityOnHand } from "../db/queries/quantity";
import { batches, conversionLines, conversions, events, itemTypes, locations, users } from "../db/schema";
import {
  MAX_OUTPUT_QUANTITY,
  checkLineSet,
  inputItemProblem,
  inputMeasure,
  itemCodeFromName,
  outputExpiryDate,
  outputItemProblem,
  planLineAmount,
  stockUnitLabel,
  type ConversionItem,
  type InputMeasure,
  type LineAmount,
} from "../domain/conversion-rules";
import { NotFoundError, ValidationError } from "../domain/errors";
import { resolveWorkLocation } from "../domain/issue-rules";
import type { Actor } from "../domain/types";
import { formatDay } from "../../lib/dashboard";
import { findUnit, formatQuantity, roundQuantity } from "../../lib/units";
import { generateBatchCode, generateConversionCode, parseConversionCode } from "../../lib/serial";
import { pageInfo, type Paged } from "../../lib/pagination";
import {
  conversionInputSchema,
  voidConversionSchema,
  type ConversionInput,
  type VoidConversionInput,
} from "../../types/conversion";
import { createItemType } from "./catalog.service";
import { allocateFromBatches, allocatePiecesFromBatches } from "./issue.service";

// Lab conversions: the lab turns stock it holds into other items (concentrated formalin and water into the 10% working
// solution). The scientist picks one or more items that are on the shelf and types how much of each to take, in any unit
// of its kind, then picks or types one or more items that are made and how much of each. Nothing is defined in advance
// and no ratio is enforced. The expiry and the code are worked out here, never typed. Callers check the
// `record_conversion` permission.
//
// One transaction does all of it, so a failure leaves nothing half done:
//   1. An item counted in a measured unit (litre, mL, kg) keeps that unit and holds decimals: 0.1 litre from an item
//      counted in litres is 0.1 litre. A conversion never changes an item's unit.
//   2. Each input is taken off the shelf the same way Used for test takes it: earliest expiry first, expired batches
//      skipped, a sealed pack opened when loose pieces are needed (an OPENED event), then a CONVERTED_OUT event per
//      batch drawn. A shortfall refuses the whole conversion and writes nothing.
//   3. Each output becomes a new batch of that item, its lot being the conversion code, with one CONVERTED_IN event. It is
//      stored as loose units at that lab: no sealed pack, nothing to open. When the name typed is not an item yet, the
//      item is added first (a plain quantity item, pack size 1, in the unit typed).
//   4. conversions and conversion_lines link them all, so a dilute bottle can be traced to its concentrate batch.
//
// Everything made expires on the date the lab gives, never later than the earliest expiry of the batches it was made
// from; with no date it takes that earliest expiry (see outputExpiryDate). A conversion can be voided while nothing from
// its outputs has moved (see voidConversion): the stock is put back by new reversing events, never by deleting.

const todayUtc = () => new Date().toISOString().slice(0, 10);

/** What the rules need about an item, plus its id and whether it is active. */
type ItemFacts = ConversionItem & { id: string; active: boolean };

const itemFactsColumns = {
  id: itemTypes.id,
  name: itemTypes.name,
  trackingMode: itemTypes.trackingMode,
  unitOfMeasure: itemTypes.unitOfMeasure,
  packSize: itemTypes.packSize,
  testsPerUnit: itemTypes.testsPerUnit,
  active: itemTypes.active,
};

async function loadItem(conn: DbOrTx, id: string): Promise<ItemFacts> {
  const [row] = await conn.select(itemFactsColumns).from(itemTypes).where(eq(itemTypes.id, id));
  if (!row) throw new NotFoundError("Item type");
  return row;
}

/** The item with this name (any capitals), preferring an active one. Null when the name is new. */
async function findItemByName(conn: DbOrTx, name: string): Promise<ItemFacts | null> {
  const rows = await conn
    .select(itemFactsColumns)
    .from(itemTypes)
    .where(sql`lower(${itemTypes.name}) = ${name.toLowerCase()}`);
  return rows.find((r) => r.active) ?? rows[0] ?? null;
}

/**
 * Read-only look at what the shelf can give: how much of the input is available here (expired batches left out) and the
 * expiry of each batch the request would draw from. It walks the batches in the same order the allocators do (earliest
 * expiry first), so the preview and the real conversion agree. The real conversion still locks and re-checks.
 */
async function peekInput(
  conn: DbOrTx,
  itemTypeId: string,
  measure: InputMeasure,
  locationId: string,
  quantity: number,
): Promise<{ available: number; expiries: (string | null)[] }> {
  const candidates = await conn
    .select({ id: batches.id, expiryDate: batches.expiryDate })
    .from(batches)
    .where(and(eq(batches.itemTypeId, itemTypeId), or(isNull(batches.expiryDate), gte(batches.expiryDate, todayUtc()))))
    .orderBy(asc(batches.expiryDate), asc(batches.createdAt), asc(batches.id));

  let available = 0;
  let remaining = quantity;
  const expiries: (string | null)[] = [];
  for (const candidate of candidates) {
    const sealed = Math.max(await quantityOnHand(conn, candidate.id, locationId), 0);
    const loose = measure.kind === "PIECES" ? Math.max(await quantityLoose(conn, candidate.id, locationId), 0) : 0;
    const here = measure.kind === "PIECES" ? sealed * measure.packSize + loose : sealed;
    if (here <= 0) continue;
    available += here;
    if (remaining > 0) {
      expiries.push(candidate.expiryDate);
      remaining -= Math.min(here, remaining);
    }
  }
  return { available, expiries };
}

/** One line of a conversion as the screen shows it before anything is saved, and as the result reports it after. */
export interface ConversionLineSummary {
  itemName: string;
  /** What the lab typed. */
  typed: { quantity: number; unit: string };
  /** What actually moves on the shelf, in the unit the item is counted in. */
  stock: { quantity: number; unit: string };
  /** True for an item made that is not on the item list yet, so the conversion adds it. */
  isNew: boolean;
}

export interface ConversionPreview {
  inputs: ConversionLineSummary[];
  outputs: ConversionLineSummary[];
  /** The day everything made expires. Null when neither the lab nor the stock it is made from gives one. */
  expiryDate: string | null;
  /** The code the output will carry (its lot). Send it back with the confirmation so the label shown is the one recorded. */
  code: string;
}

interface PreparedInput {
  item: ItemFacts;
  measure: InputMeasure;
  typed: { quantity: number; unit: string };
  amount: LineAmount;
  expiries: (string | null)[];
}

interface PreparedOutput {
  /** Null when the name typed is new. */
  item: ItemFacts | null;
  name: string;
  typed: { quantity: number; unit: string };
  amount: LineAmount;
}

interface Prepared {
  locationId: string;
  inputs: PreparedInput[];
  outputs: PreparedOutput[];
  requestedExpiry: string | null;
  note: string | null;
  suppliedCode: string | null;
}

/**
 * Everything both the preview and the real conversion decide: where, what is taken and made, which items have to be
 * counted in a finer unit, and whether the shelf can give it. `checkUnitChanges` makes a dry run of each unit change, so
 * the preview refuses for the same reasons the real conversion would (an open transfer of the item, say) without
 * changing anything.
 */
async function prepare(conn: DbOrTx, rawInput: ConversionInput, actor: Actor, opts: { checkUnitChanges: boolean }): Promise<Prepared> {
  const parsed = conversionInputSchema.safeParse(rawInput);
  if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => i.message).join("; "));
  const data = parsed.data;

  const locationId = resolveWorkLocation(actor, data.locationId);
  const [location] = await conn.select({ id: locations.id, active: locations.active }).from(locations).where(eq(locations.id, locationId));
  if (!location || !location.active) throw new NotFoundError("Location");

  const inputItems: ItemFacts[] = [];
  for (const line of data.inputs) {
    const item = await loadItem(conn, line.itemTypeId);
    if (!item.active) throw new ValidationError(`${item.name} is no longer in use`);
    const problem = inputItemProblem(item);
    if (problem) throw new ValidationError(problem);
    inputItems.push(item);
  }

  const outputNames = data.outputs.map((o) => o.name.replace(/\s+/g, " ").trim());
  const outputItems: (ItemFacts | null)[] = [];
  for (const name of outputNames) {
    const item = await findItemByName(conn, name);
    if (item) {
      if (!item.active) throw new ValidationError(`${item.name} is no longer in use, so it cannot be made`);
      const problem = outputItemProblem(item);
      if (problem) throw new ValidationError(problem);
    }
    outputItems.push(item);
  }

  const setProblem = checkLineSet({
    inputIds: inputItems.map((i) => i.id),
    outputNames,
    outputIds: outputItems.map((i) => i?.id ?? null),
  });
  if (setProblem) throw new ValidationError(setProblem);

  const inputs: PreparedInput[] = [];
  for (const [i, line] of data.inputs.entries()) {
    const item = inputItems[i];
    const measure = inputMeasure(item);
    // The lab types in the unit it chose; the ledger moves whole numbers of each item's own unit. Work out the latter.
    const amount = planLineAmount({
      name: item.name,
      unitOfMeasure: item.unitOfMeasure,
      kind: measure.kind,
      typed: line.quantity,
      measureLabel: line.unit,
    });
    if ("error" in amount) throw new ValidationError(amount.error);

    const peeked = await peekInput(conn, item.id, measure, locationId, amount.quantity);
    const available = roundQuantity(peeked.available);
    if (available < amount.quantity) {
      throw new ValidationError(
        `Only ${formatQuantity(available)} ${amount.unit} of ${item.name} in stock here (expired batches are left out), but ${formatQuantity(amount.quantity)} ${amount.unit} are needed`,
      );
    }
    inputs.push({ item, measure, typed: { quantity: line.quantity, unit: line.unit }, amount, expiries: peeked.expiries });
  }

  const outputs: PreparedOutput[] = [];
  for (const [i, line] of data.outputs.entries()) {
    const item = outputItems[i];
    const name = item?.name ?? outputNames[i];
    // A new item is made in the unit typed. An existing one is counted in its own unit.
    const amount = planLineAmount({ name, unitOfMeasure: item ? item.unitOfMeasure : null, kind: "UNITS", typed: line.quantity, measureLabel: line.unit });
    if ("error" in amount) throw new ValidationError(amount.error);
    if (amount.quantity > MAX_OUTPUT_QUANTITY) {
      throw new ValidationError(`That would make more than ${MAX_OUTPUT_QUANTITY.toLocaleString("en-GB")} ${amount.unit} of ${name}. Convert a smaller amount`);
    }
    outputs.push({ item, name, typed: { quantity: line.quantity, unit: line.unit }, amount });
  }

  return {
    locationId,
    inputs,
    outputs,
    requestedExpiry: data.expiresOn ?? null,
    note: data.note?.trim() || null,
    suppliedCode: data.code?.trim() || null,
  };
}

/** The output's expiry from the lab's date (if any) and the expiries of the batches drawn; refuses a date that cannot stand. */
function resolveExpiry(requestedExpiry: string | null, inputExpiries: readonly (string | null)[]): string | null {
  const result = outputExpiryDate({ convertedOn: todayUtc(), requested: requestedExpiry, inputExpiries });
  if ("problem" in result) {
    throw new ValidationError(
      result.problem === "PAST"
        ? "The expiry date cannot be in the past"
        : `It cannot expire after ${formatDay(result.latest)}, when the stock it is made from expires`,
    );
  }
  return result.expiryDate;
}

const summariseInput = (l: PreparedInput): ConversionLineSummary => ({
  itemName: l.item.name,
  typed: l.typed,
  stock: { quantity: l.amount.quantity, unit: l.amount.unit },
  isNew: false,
});

const summariseOutput = (l: PreparedOutput): ConversionLineSummary => ({
  itemName: l.name,
  typed: l.typed,
  stock: { quantity: l.amount.quantity, unit: l.amount.unit },
  isNew: l.item === null,
});

/**
 * What a conversion would do, before anything is written: each line as it will move on the shelf, the expiry and the
 * code it will carry, and which items are new or will be counted in a finer unit. Refuses for the same reasons a real
 * conversion does (not enough stock, a bad expiry, a unit change that cannot be done), so the screen can show the problem
 * as the scientist types.
 */
export async function previewConversion(rawInput: ConversionInput, actor: Actor, conn: DbOrTx = db()): Promise<ConversionPreview> {
  const p = await prepare(conn, rawInput, actor, { checkUnitChanges: true });
  return {
    inputs: p.inputs.map(summariseInput),
    outputs: p.outputs.map(summariseOutput),
    expiryDate: resolveExpiry(p.requestedExpiry, p.inputs.flatMap((i) => i.expiries)),
    code: generateConversionCode(),
  };
}

export interface ConversionResult {
  id: string;
  code: string;
  inputs: ConversionLineSummary[];
  outputs: (ConversionLineSummary & { batchCode: string })[];
  expiryDate: string | null;
  /** True when an item was added to the item list or counted in a new unit, so the cached item list is out of date. */
  catalogChanged: boolean;
}

/** A plain quantity item for something the lab made that is not on the item list yet. */
async function createOutputItem(conn: DbOrTx, name: string, unit: string): Promise<ItemFacts> {
  const base = itemCodeFromName(name, new Set());
  const used = await conn.select({ code: itemTypes.code }).from(itemTypes).where(like(itemTypes.code, `${base}%`));
  const code = itemCodeFromName(name, new Set(used.map((r) => r.code)));
  const row = await createItemType(
    {
      code,
      name,
      labIds: [],
      labelCode: undefined,
      category: "REAGENT",
      trackingMode: "QUANTITY",
      containerType: undefined,
      unitOfMeasure: unit,
      reorderLevel: 0,
      allowedServiceRoles: [],
      packSize: 1,
      packsPerCarton: undefined,
      coldStorage: false,
      testsPerUnit: undefined,
      // Made and used at the bench, so it is taken off the shelf by what the lab records under Used for test.
      benchSupply: true,
    },
    conn,
  );
  return {
    id: row.id,
    name: row.name,
    trackingMode: row.trackingMode,
    unitOfMeasure: row.unitOfMeasure,
    packSize: row.packSize,
    testsPerUnit: row.testsPerUnit,
    active: row.active,
  };
}

/**
 * Does the conversion. The whole thing is one transaction: if the shelf is short, or anything else fails, nothing is
 * written. The expiry is recomputed here from the batches actually drawn, so what the preview showed is never trusted.
 */
export async function recordConversion(rawInput: ConversionInput, actor: Actor, conn: DbOrTx = db()): Promise<ConversionResult> {
  try {
    return await conn.transaction(async (tx) => {
      const p = await prepare(tx, rawInput, actor, { checkUnitChanges: false });
      const { locationId } = p;

      let code: string;
      if (p.suppliedCode) {
        const parsedCode = parseConversionCode(p.suppliedCode);
        if (!parsedCode) throw new ValidationError(`${p.suppliedCode} is not a valid conversion code. Reload the page and try again`);
        code = parsedCode;
      } else {
        code = generateConversionCode();
      }

      // Nothing here edits an item's unit: an item keeps the unit it was set up in. The item list changes only when an
      // output is a new item.
      let catalogChanged = false;

      // The authoritative take: batches are locked and re-checked here, earliest expiry first.
      const takes = [];
      for (const line of p.inputs) {
        const inPieces = line.measure.kind === "PIECES";
        const taken =
          line.measure.kind === "PIECES"
            ? await allocatePiecesFromBatches(tx, line.item.id, line.item.name, locationId, line.amount.quantity, line.measure.packSize)
            : (await allocateFromBatches(tx, line.item.id, line.item.name, locationId, line.amount.quantity)).map((t) => ({ ...t, opened: 0 }));
        takes.push({ line, inPieces, taken });
      }

      const drawnIds = [...new Set(takes.flatMap((t) => t.taken.map((x) => x.batchId)))];
      const drawn = await tx.select({ id: batches.id, expiryDate: batches.expiryDate }).from(batches).where(inArray(batches.id, drawnIds));
      const expiryDate = resolveExpiry(p.requestedExpiry, drawn.map((d) => d.expiryDate));

      // A name that is not an item yet is added now, inside this transaction, so a refusal below leaves no stray item.
      const madeItems: ItemFacts[] = [];
      for (const out of p.outputs) {
        if (out.item) {
          madeItems.push(out.item);
        } else {
          madeItems.push(await createOutputItem(tx, out.name, out.amount.unit));
          catalogChanged = true;
        }
      }

      const [conversion] = await tx
        .insert(conversions)
        .values({ code, locationId, convertedBy: actor.userId, note: p.note, measureLabel: p.inputs[0].typed.unit })
        .returning({ id: conversions.id });

      const now = new Date();
      const payload = { source: "CONVERSION", conversionCode: code };
      const rows: NewEvent[] = [];
      const lineRows: (typeof conversionLines.$inferInsert)[] = [];

      for (const { line, inPieces, taken } of takes) {
        const packSize = line.measure.kind === "PIECES" ? line.measure.packSize : 1;
        for (const part of taken) {
          if (part.opened > 0) {
            // Opening a pack takes it off the sealed balance and adds its pieces to the loose ones, as Used for test does.
            rows.push({
              id: randomUUID(),
              unitId: null,
              batchId: part.batchId,
              quantity: part.opened,
              pieces: part.opened * packSize,
              type: "OPENED",
              locationId,
              userId: actor.userId,
              occurredAt: now,
              payload: { reason: "OPENED_FOR_PIECES", source: "CONVERSION", conversionCode: code },
            });
          }
          const eventId = randomUUID();
          rows.push({
            id: eventId,
            unitId: null,
            batchId: part.batchId,
            // Pieces move no whole packs: the quantity is 0 and `pieces` carries the amount.
            quantity: inPieces ? 0 : part.quantity,
            ...(inPieces ? { pieces: part.quantity } : {}),
            type: "CONVERTED_OUT",
            locationId,
            userId: actor.userId,
            occurredAt: now,
            payload,
          });
          lineRows.push({
            conversionId: conversion.id,
            direction: "INPUT",
            itemTypeId: line.item.id,
            batchId: part.batchId,
            quantity: part.quantity,
            inPieces,
            unit: line.amount.unit,
            eventId,
          });
        }
      }

      const made: ConversionResult["outputs"] = [];
      for (const [i, out] of p.outputs.entries()) {
        const item = madeItems[i];
        const [outBatch] = await tx
          .insert(batches)
          .values({
            code: generateBatchCode(),
            itemTypeId: item.id,
            // The conversion code is the lot, so the bottle's label and the conversion are the same code.
            lotNo: code,
            expiryDate,
            quantity: out.amount.quantity,
            source: "MANUAL",
            receivedBy: actor.userId,
          })
          .returning({ id: batches.id, code: batches.code });
        const eventId = randomUUID();
        rows.push({
          id: eventId,
          unitId: null,
          batchId: outBatch.id,
          // The output is counted in its own unit (pack size 1), so it is whole units, never pieces.
          quantity: out.amount.quantity,
          type: "CONVERTED_IN",
          locationId,
          userId: actor.userId,
          occurredAt: now,
          payload,
        });
        lineRows.push({
          conversionId: conversion.id,
          direction: "OUTPUT",
          itemTypeId: item.id,
          batchId: outBatch.id,
          quantity: out.amount.quantity,
          inPieces: false,
          unit: out.amount.unit,
          eventId,
        });
        made.push({ ...summariseOutput(out), batchCode: outBatch.code });
      }

      await appendEvents(tx, rows);
      await tx.insert(conversionLines).values(lineRows);

      return {
        id: conversion.id,
        code,
        inputs: p.inputs.map(summariseInput),
        outputs: made,
        expiryDate,
        catalogChanged,
      };
    });
  } catch (err) {
    // The only unique column a conversion can collide on is its code (a code sent back after it was already used).
    if (isUniqueViolation(err)) {
      throw new ValidationError("That conversion was already recorded. Reload the page to see it");
    }
    throw err;
  }
}

// --- void ---------------------------------------------------------------------------------------------------------

/** One item in the text a void reports: how much, in which unit, summed over the batches. */
export interface VoidedLine {
  itemName: string;
  quantity: number;
  unit: string;
}

export interface VoidConversionResult {
  code: string;
  /** What went back on the shelf, per item, in the unit it was taken in. */
  took: VoidedLine[];
  /** What came off the shelf, per item. */
  made: VoidedLine[];
}

/**
 * Voids a conversion made by mistake. Callers check the `void` permission.
 *
 * The stock is put back with new events, never by deleting or editing: each input line gets a CONVERTED_OUT_VOIDED event
 * (the input goes back on the shelf, whole units or loose pieces as it left) and each output gets a CONVERTED_IN_VOIDED
 * event (it comes off the shelf). A pack that was opened for the conversion stays open: its millilitres return to the
 * loose balance they were taken from. An item that the conversion added to the item list stays on it, with no stock.
 *
 * Allowed only while nothing from any output batch has moved: each batch's only event must be the CONVERTED_IN that made
 * it. Once any of what was made has been used, sent, counted or adjusted, the conversion can no longer be undone, because
 * the people using it would be left with stock that vanishes. It also refuses when an input item has been counted in
 * another unit since (a litre item turned into mL), because putting the old number back would be in the wrong unit. The
 * output batches are locked first, so a use recorded at the same moment either lands before the check (and refuses the
 * void) or waits until after it (and finds no stock). One transaction: a refusal writes nothing.
 */
export async function voidConversion(rawInput: VoidConversionInput, actor: Actor, conn: DbOrTx = db()): Promise<VoidConversionResult> {
  const parsed = voidConversionSchema.safeParse(rawInput);
  if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => i.message).join("; "));
  const input = parsed.data;

  return conn.transaction(async (tx) => {
    const [conversion] = await tx.select().from(conversions).where(eq(conversions.id, input.conversionId)).for("update");
    if (!conversion) throw new NotFoundError("Conversion");
    if (conversion.voidedAt) throw new ValidationError(`${conversion.code} has already been voided`);
    // The conversion is voided at the place it was made, by someone working there.
    const locationId = resolveWorkLocation(actor, input.locationId);
    if (locationId !== conversion.locationId) {
      throw new ValidationError(`${conversion.code} was made at another location. Switch to that location to void it`);
    }

    const lines = await tx.select().from(conversionLines).where(eq(conversionLines.conversionId, conversion.id));
    const outputs = lines.filter((l) => l.direction === "OUTPUT");
    const inputs = lines.filter((l) => l.direction === "INPUT");
    if (outputs.length === 0 || inputs.length === 0) throw new ValidationError(`${conversion.code} is incomplete and cannot be voided`);

    const itemRows = await tx
      .select({ id: itemTypes.id, name: itemTypes.name, unitOfMeasure: itemTypes.unitOfMeasure })
      .from(itemTypes)
      .where(inArray(itemTypes.id, [...new Set(lines.map((l) => l.itemTypeId))]));
    const itemOf = (id: string) => {
      const row = itemRows.find((r) => r.id === id);
      if (!row) throw new NotFoundError("Item type");
      return row;
    };
    const unitOf = (l: (typeof lines)[number]) => l.unit ?? stockUnitLabel(itemOf(l.itemTypeId).unitOfMeasure, conversion.measureLabel);

    // Lock every output batch before reading its history.
    await tx.select({ id: batches.id }).from(batches).where(inArray(batches.id, outputs.map((o) => o.batchId))).for("update");
    for (const output of outputs) {
      const [{ others }] = await tx
        .select({ others: sql<number>`count(*)::int` })
        .from(events)
        .where(and(eq(events.batchId, output.batchId), ne(events.id, output.eventId)));
      const onHand = await quantityOnHand(tx, output.batchId, conversion.locationId);
      if (others > 0 || onHand !== output.quantity) {
        throw new ValidationError(
          `Some of the ${itemOf(output.itemTypeId).name} made by ${conversion.code} has already been used, moved or counted, so it can no longer be voided`,
        );
      }
    }

    // An input counted in a measured unit goes back in the unit it left in; an item rescaled since cannot take it.
    for (const line of inputs) {
      if (!line.unit) continue;
      const item = itemOf(line.itemTypeId);
      const was = findUnit(line.unit);
      const now = findUnit(item.unitOfMeasure);
      if (was && now && was.name !== now.name) {
        throw new ValidationError(
          `${item.name} was taken in ${was.name} but is now counted in ${now.name}, so ${conversion.code} can no longer be voided`,
        );
      }
    }

    const now = new Date();
    const reason = input.reason;
    const rows: NewEvent[] = [];
    const reversal = new Map<string, string>(); // conversion line id -> its reversing event id
    for (const line of inputs) {
      const id = randomUUID();
      reversal.set(line.id, id);
      rows.push({
        id,
        unitId: null,
        batchId: line.batchId,
        // Mirrors the original: loose pieces move no whole packs (quantity 0, pieces carries the amount).
        quantity: line.inPieces ? 0 : line.quantity,
        ...(line.inPieces ? { pieces: line.quantity } : {}),
        type: "CONVERTED_OUT_VOIDED",
        locationId: conversion.locationId,
        userId: actor.userId,
        occurredAt: now,
        payload: { source: "CONVERSION_VOID", conversionCode: conversion.code, reverses: line.eventId, reason },
      });
    }
    for (const output of outputs) {
      const id = randomUUID();
      reversal.set(output.id, id);
      rows.push({
        id,
        unitId: null,
        batchId: output.batchId,
        quantity: output.quantity,
        type: "CONVERTED_IN_VOIDED",
        locationId: conversion.locationId,
        userId: actor.userId,
        occurredAt: now,
        payload: { source: "CONVERSION_VOID", conversionCode: conversion.code, reverses: output.eventId, reason },
      });
    }
    await appendEvents(tx, rows);

    for (const line of lines) {
      await tx.update(conversionLines).set({ voidEventId: reversal.get(line.id) }).where(eq(conversionLines.id, line.id));
    }
    await tx
      .update(conversions)
      .set({ voidedAt: now, voidedBy: actor.userId, voidReason: reason })
      .where(eq(conversions.id, conversion.id));

    const total = (set: typeof lines): VoidedLine[] => {
      const sums = new Map<string, VoidedLine>();
      for (const l of set) {
        const unit = unitOf(l);
        const key = `${l.itemTypeId}|${unit}`;
        const sum = sums.get(key) ?? { itemName: itemOf(l.itemTypeId).name, quantity: 0, unit };
        sum.quantity += l.quantity;
        sums.set(key, sum);
      }
      return [...sums.values()];
    };
    return { code: conversion.code, took: total(inputs), made: total(outputs) };
  });
}

// --- what the lab can pick ----------------------------------------------------------------------------------------

/** An item the lab holds that can be converted, with how much is on the shelf at one location. */
export interface ConvertibleItem {
  id: string;
  name: string;
  /** What the shelf holds here now. Expired batches are left out. A pack item is counted in loose pieces. */
  available: number;
  /** True when `available` counts loose pieces of a pack item rather than whole units. */
  inPieces: boolean;
  /** The item's own unit ("Pieces", "mL"...), a starting point for the unit label. */
  unitOfMeasure: string;
}

/**
 * The items the location holds that a conversion can take: plain quantity items (not serialized, not counted in tests)
 * with something on the shelf that has not expired. A pack item is counted in loose pieces (sealed packs times pack size
 * plus the loose pieces of opened packs), whole units otherwise. By name.
 */
export async function listConvertibleStock(locationId: string, conn: DbOrTx = db()): Promise<ConvertibleItem[]> {
  const rows = await conn.execute<{
    item_type_id: string;
    name: string;
    unit_of_measure: string;
    pack_size: number;
    sealed: string | number;
    loose: string | number;
  }>(sql`
    select b.item_type_id, it.name, it.unit_of_measure, it.pack_size,
           sum(q.on_hand) as sealed, coalesce(sum(l.loose), 0) as loose
    from consumables.v_quantity_balance q
    join consumables.batches b on b.id = q.batch_id
    join consumables.item_types it on it.id = b.item_type_id
    left join consumables.v_loose_pieces l on l.batch_id = q.batch_id and l.location_id = q.location_id
    where q.location_id = ${locationId}
      and it.active
      and it.tracking_mode = 'QUANTITY'
      and it.tests_per_unit is null
      and (b.expiry_date is null or b.expiry_date >= ${todayUtc()}::date)
    group by b.item_type_id, it.name, it.unit_of_measure, it.pack_size
    order by it.name
  `);

  const result: ConvertibleItem[] = [];
  for (const r of rows) {
    const measure = inputMeasure({ unitOfMeasure: r.unit_of_measure, packSize: Number(r.pack_size) });
    const sealed = Math.max(Number(r.sealed), 0);
    const available = measure.kind === "PIECES" ? sealed * measure.packSize + Math.max(Number(r.loose), 0) : sealed;
    if (available <= 0) continue;
    result.push({
      id: r.item_type_id,
      name: r.name,
      available,
      inPieces: measure.kind === "PIECES",
      unitOfMeasure: r.unit_of_measure,
    });
  }
  return result;
}

/** An existing item a conversion can make, for the suggestions under "Item being made". */
export interface OutputItemOption {
  name: string;
  /** The unit it is counted in, so the unit choices for the amount made follow it. */
  unitOfMeasure: string;
}

/** The items a conversion can make, by name. Any other name typed adds a new item. */
export async function listOutputItems(conn: DbOrTx = db()): Promise<OutputItemOption[]> {
  const rows = await conn.select(itemFactsColumns).from(itemTypes).where(and(eq(itemTypes.active, true), eq(itemTypes.trackingMode, "QUANTITY"))).orderBy(asc(itemTypes.name));
  return rows.filter((r) => outputItemProblem(r) === null).map((r) => ({ name: r.name, unitOfMeasure: r.unitOfMeasure }));
}

/** One item in a row of the Conversion list: how much, in which unit, summed over the batches drawn. */
export interface ConversionLineView {
  itemName: string;
  quantity: number;
  unit: string;
  /** The batch an output was stored as (BT...), for its label. Empty for an input. */
  batchCode: string;
}

/** One entry on the Conversion page: one conversion, with everything that went in and everything that came out. */
export interface RecentConversion {
  id: string;
  code: string;
  inputs: ConversionLineView[];
  outputs: ConversionLineView[];
  expiryDate: string | null;
  note: string | null;
  locationName: string;
  convertedByName: string;
  convertedAt: Date;
  /** Set when the conversion was voided: when, and the reason given. The row stays in the list. */
  voidedAt: Date | null;
  voidReason: string | null;
}

/**
 * What the Conversion list can be narrowed to. Every part is optional. `to` is exclusive (the start of the day after the
 * last day wanted). `search` matches every word somewhere in the code, the note, who converted, an item taken or made, or a
 * batch code.
 */
export interface ConversionListFilter {
  from?: Date;
  to?: Date;
  /** "active" leaves out voided conversions, "voided" shows only those. */
  status?: "active" | "voided";
  convertedBy?: string;
  search?: string;
}

function conversionFilterWhere(locationId: string | undefined, filter: ConversionListFilter) {
  const conditions = [];
  if (locationId) conditions.push(eq(conversions.locationId, locationId));
  if (filter.from) conditions.push(gte(conversions.convertedAt, filter.from));
  if (filter.to) conditions.push(lt(conversions.convertedAt, filter.to));
  if (filter.status === "active") conditions.push(isNull(conversions.voidedAt));
  if (filter.status === "voided") conditions.push(isNotNull(conversions.voidedAt));
  if (filter.convertedBy) conditions.push(eq(conversions.convertedBy, filter.convertedBy));
  const words = (filter.search ?? "").trim().split(/\s+/).filter(Boolean).slice(0, 6);
  for (const word of words) {
    // % and _ typed by the person are plain characters, not wildcards.
    const pattern = `%${word.replace(/[\\%_]/g, "\\$&")}%`;
    conditions.push(sql`(
      ${conversions.code} ilike ${pattern}
      or coalesce(${conversions.note}, '') ilike ${pattern}
      or exists (select 1 from consumables.users u where u.id = ${conversions.convertedBy} and u.name ilike ${pattern})
      or exists (
        select 1 from consumables.conversion_lines cl
        join consumables.item_types it on it.id = cl.item_type_id
        join consumables.batches b on b.id = cl.batch_id
        where cl.conversion_id = ${conversions.id} and (it.name ilike ${pattern} or b.code ilike ${pattern})
      )
    )`);
  }
  return conditions.length > 0 ? and(...conditions) : undefined;
}

/** The people who have made conversions at a location, for the "Converted by" filter. */
export async function listConverters(locationId: string | undefined, conn: DbOrTx = db()) {
  return conn
    .selectDistinct({ id: users.id, name: users.name })
    .from(conversions)
    .innerJoin(users, eq(users.id, conversions.convertedBy))
    .where(locationId ? eq(conversions.locationId, locationId) : undefined)
    .orderBy(asc(users.name));
}

/** One page (20 entries) of the Conversion list, newest first, plus the total. The filter narrows the list and the total. */
export async function listConversionsPage(
  locationId: string | undefined,
  page: number,
  filter: ConversionListFilter = {},
  conn: DbOrTx = db(),
): Promise<Paged<RecentConversion>> {
  const [{ total }] = await conn
    .select({ total: sql<number>`count(*)::int` })
    .from(conversions)
    .where(conversionFilterWhere(locationId, filter));
  const info = pageInfo(page, total);
  const rows = await listRecentConversions(locationId, info.pageSize, conn, info.offset, filter);
  return { ...info, rows };
}

/** The latest conversions, newest first. Pass a location to see only that one; leave it out to see every location. */
export async function listRecentConversions(
  locationId?: string,
  limit = 20,
  conn: DbOrTx = db(),
  offset = 0,
  filter: ConversionListFilter = {},
): Promise<RecentConversion[]> {
  const heads = await conn
    .select({
      id: conversions.id,
      code: conversions.code,
      measureLabel: conversions.measureLabel,
      note: conversions.note,
      locationName: locations.name,
      convertedByName: users.name,
      convertedAt: conversions.convertedAt,
      voidedAt: conversions.voidedAt,
      voidReason: conversions.voidReason,
    })
    .from(conversions)
    .innerJoin(locations, eq(locations.id, conversions.locationId))
    .innerJoin(users, eq(users.id, conversions.convertedBy))
    .where(conversionFilterWhere(locationId, filter))
    .orderBy(desc(conversions.convertedAt), desc(conversions.id))
    .limit(limit)
    .offset(offset);
  if (heads.length === 0) return [];

  const lines = await conn
    .select({
      conversionId: conversionLines.conversionId,
      direction: conversionLines.direction,
      itemTypeId: conversionLines.itemTypeId,
      itemName: itemTypes.name,
      itemUnit: itemTypes.unitOfMeasure,
      unit: conversionLines.unit,
      quantity: conversionLines.quantity,
      batchCode: batches.code,
      expiryDate: batches.expiryDate,
    })
    .from(conversionLines)
    .innerJoin(itemTypes, eq(itemTypes.id, conversionLines.itemTypeId))
    .innerJoin(batches, eq(batches.id, conversionLines.batchId))
    .where(inArray(conversionLines.conversionId, heads.map((h) => h.id)))
    .orderBy(asc(itemTypes.name), asc(batches.code));

  return heads.map(({ measureLabel, ...head }) => {
    const mine = lines.filter((l) => l.conversionId === head.id);
    // Sum the batches drawn for one item; a line made before units were stored on lines uses the old rule for its unit.
    const view = (direction: "INPUT" | "OUTPUT"): ConversionLineView[] => {
      const sums = new Map<string, ConversionLineView>();
      for (const l of mine.filter((x) => x.direction === direction)) {
        const unit = l.unit ?? stockUnitLabel(l.itemUnit, measureLabel);
        const key = `${l.itemTypeId}|${unit}|${direction === "OUTPUT" ? l.batchCode : ""}`;
        const sum = sums.get(key) ?? { itemName: l.itemName, quantity: 0, unit, batchCode: direction === "OUTPUT" ? l.batchCode : "" };
        sum.quantity += l.quantity;
        sums.set(key, sum);
      }
      return [...sums.values()];
    };
    return {
      ...head,
      inputs: view("INPUT"),
      outputs: view("OUTPUT"),
      expiryDate: mine.find((l) => l.direction === "OUTPUT")?.expiryDate ?? null,
    };
  });
}

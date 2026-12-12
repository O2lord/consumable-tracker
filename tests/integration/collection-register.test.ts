import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import type { Tx } from "../../server/audit/events";
import { db, sql as pg } from "../../server/db/client";
import {
  collectionRegisterEntries,
  events,
  issueRegisterEntries,
  itemTypes,
  locations,
  units,
  users,
} from "../../server/db/schema";
import type { Actor } from "../../server/domain/types";
import { issueUnit } from "../../server/services/issue.service";
import { takeDayCode } from "../../server/services/register.service";
import { returnUnit } from "../../server/services/return.service";
import { stockIn } from "../../server/services/stock-in.service";
import { dayLetter } from "../../lib/day-code";

// The collection register (docs/registers.md, steps 2 and 3): collecting a bottle (Return, used) takes a day code and
// writes a row in the same transaction, copying the patient from the bottle's issue row.
//
// Like the other integration tests: talks to the dev database but ALWAYS rolls back, so the day counter is left as it
// was. Needs supabase/migrations/20261123000100_registers.sql applied. Skipped when DATABASE_URL is not set.
const hasDb = Boolean(process.env.DATABASE_URL);

class Rollback extends Error {}

async function inRollback(fn: (tx: Tx) => Promise<void>) {
  try {
    await db().transaction(async (tx) => {
      await fn(tx);
      throw new Rollback();
    });
  } catch (e) {
    if (!(e instanceof Rollback)) throw e;
  }
}

const NAME = "Adaeze Okonkwo-Testpatient";
const PHONE = "+2348012345678";

/** A store, a supervisor working there, and bottles in stock (issuing from the store keeps the setup small). */
async function fixture(tx: Tx) {
  const tag = randomUUID().slice(0, 8);
  const [store] = await tx.insert(locations).values({ code: `STORE-${tag}`, name: "Test Store", type: "STORE" }).returning();
  const userId = randomUUID();
  await tx.execute(sql`insert into auth.users (id, email) values (${userId}, ${`sup-${tag}@test.local`})`);
  await tx.insert(users).values({ id: userId, staffId: `sup-${tag}`, name: "Test Supervisor", role: "SUPERVISOR", homeLocationId: store.id });
  const actor: Actor = { userId, role: "SUPERVISOR", homeLocationId: store.id };
  const [bottle] = await tx
    .insert(itemTypes)
    .values({ code: `BOTTLE-${tag}`, name: "Test bottle", category: "SAMPLE_CONTAINER", trackingMode: "SERIAL", containerType: "HEPARIN" })
    .returning();
  const { serials } = await stockIn({ itemTypeId: bottle.id, locationId: store.id, quantity: 6 }, userId, tx);
  return { store, actor, serials };
}

const newRef = () => `IXS9${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;

/** Issues one bottle (state ISSUED) and returns the unit id and its ISSUED event id. */
async function issue(tx: Tx, f: Awaited<ReturnType<typeof fixture>>, serial: string) {
  await issueUnit(
    {
      serial,
      references: [{ type: "INVESTIGATION", ref: newRef(), reportedPayment: "PAID" }],
      patientHospitalNo: "UATH/PT/1234567",
      patientType: "OUTPATIENT",
      collectorType: "PATIENT",
      locationId: f.store.id,
    },
    f.actor,
    tx,
  );
  const [unit] = await tx.select({ id: units.id }).from(units).where(eq(units.serial, serial));
  const [issued] = await tx
    .select({ id: events.id })
    .from(events)
    .where(and(eq(events.unitId, unit.id), eq(events.type, "ISSUED")));
  return { unitId: unit.id, issueEventId: issued.id };
}

/** What step 4 will do at issue: the snapshot of the patient. Written by hand here until that step exists. */
async function writeIssueRow(
  tx: Tx,
  f: Awaited<ReturnType<typeof fixture>>,
  serial: string,
  ids: { unitId: string; issueEventId: string },
  extra: Partial<typeof issueRegisterEntries.$inferInsert> = {},
) {
  await tx.insert(issueRegisterEntries).values({
    unitId: ids.unitId,
    issueEventId: ids.issueEventId,
    serial,
    invoiceNumbers: ["INV-1001", "INV-1002"],
    tests: ["Full blood count", "Malaria parasite"],
    patientName: NAME,
    sex: "female",
    ageText: "10 years",
    patientPhone: PHONE,
    patientContext: "OUTPATIENT",
    patientLocation: null,
    issuedBy: f.actor.userId,
    locationId: f.store.id,
    ...extra,
  });
}

async function collectionRow(tx: Tx, serial: string) {
  const [row] = await tx.select().from(collectionRegisterEntries).where(eq(collectionRegisterEntries.serial, serial));
  return row;
}

const numberOf = (code: string) => Number(code.replace(/^[A-Z]+/, ""));

afterAll(async () => {
  if (hasDb) await pg().end();
});

describe.skipIf(!hasDb)("collecting a bottle gives it a day code", () => {
  it("gives a code of today's letter and a running number, one higher for each bottle", async () => {
    await inRollback(async (tx) => {
      const f = await fixture(tx);
      await issue(tx, f, f.serials[0]);
      await issue(tx, f, f.serials[1]);

      const a = await returnUnit({ serial: f.serials[0], outcome: "USED", locationId: f.store.id }, f.actor, tx);
      const b = await returnUnit({ serial: f.serials[1], outcome: "USED", locationId: f.store.id }, f.actor, tx);

      const letter = dayLetter(new Date());
      expect(a.dayCode).toMatch(new RegExp(`^${letter}\\d+$`));
      expect(b.dayCode).toMatch(new RegExp(`^${letter}\\d+$`));
      expect(numberOf(b.dayCode!)).toBe(numberOf(a.dayCode!) + 1);

      const rowA = await collectionRow(tx, f.serials[0]);
      expect(rowA.dayCode).toBe(a.dayCode);
      expect(rowA.dayNo).toBe(numberOf(a.dayCode!));
    });
  });

  it("copies the patient from the issue row, with the location falling back to the context", async () => {
    await inRollback(async (tx) => {
      const f = await fixture(tx);
      const ids = await issue(tx, f, f.serials[0]);
      await writeIssueRow(tx, f, f.serials[0], ids);

      await returnUnit({ serial: f.serials[0], outcome: "USED", locationId: f.store.id }, f.actor, tx);

      const row = await collectionRow(tx, f.serials[0]);
      expect(row.patientName).toBe(NAME);
      expect(row.sex).toBe("female");
      expect(row.ageText).toBe("10 years");
      expect(row.patientPhone).toBe(PHONE);
      expect(row.invoiceNumbers).toEqual(["INV-1001", "INV-1002"]);
      expect(row.tests).toEqual(["Full blood count", "Malaria parasite"]);
      expect(row.patientLocation).toBe("Outpatient");
      expect(row.specimen).toBeNull(); // not known until the portal starts the test; the container type is not a specimen
      expect(row.collectedBy).toBe(f.actor.userId);
    });
  });

  it("uses the ward and bed from the issue row, and lets the collector change location, phone and specimen", async () => {
    await inRollback(async (tx) => {
      const f = await fixture(tx);
      const ids = await issue(tx, f, f.serials[0]);
      await writeIssueRow(tx, f, f.serials[0], ids, { patientLocation: "Male Medical Ward, Bed 1" });
      const ids2 = await issue(tx, f, f.serials[1]);
      await writeIssueRow(tx, f, f.serials[1], ids2, { patientLocation: "Male Medical Ward, Bed 1" });

      await returnUnit({ serial: f.serials[0], outcome: "USED", locationId: f.store.id }, f.actor, tx);
      expect((await collectionRow(tx, f.serials[0])).patientLocation).toBe("Male Medical Ward, Bed 1");

      await returnUnit(
        {
          serial: f.serials[1],
          outcome: "USED",
          locationId: f.store.id,
          patientLocation: "Female Surgical Ward, Bed 4",
          patientPhone: "+2348099999999",
          specimen: "Whole blood",
        },
        f.actor,
        tx,
      );
      const edited = await collectionRow(tx, f.serials[1]);
      expect(edited.patientLocation).toBe("Female Surgical Ward, Bed 4");
      expect(edited.patientPhone).toBe("+2348099999999");
      expect(edited.specimen).toBe("Whole blood");
      expect(edited.patientName).toBe(NAME); // not editable at collection
    });
  });

  it("stores the name and phone encrypted and keeps every patient detail out of the ledger", async () => {
    await inRollback(async (tx) => {
      const f = await fixture(tx);
      const ids = await issue(tx, f, f.serials[0]);
      await writeIssueRow(tx, f, f.serials[0], ids);
      await returnUnit({ serial: f.serials[0], outcome: "USED", locationId: f.store.id }, f.actor, tx);

      const raw = Array.from(
        await tx.execute<{ patient_name: string; patient_phone: string }>(
          sql`select patient_name, patient_phone from consumables.collection_register_entries where unit_id = ${ids.unitId}`,
        ),
      );
      expect(raw[0].patient_name.startsWith("enc:v1:")).toBe(true);
      expect(raw[0].patient_phone.startsWith("enc:v1:")).toBe(true);
      expect(raw[0].patient_name).not.toContain("Adaeze");
      expect(raw[0].patient_phone).not.toContain("8012345678");

      const rows = await tx.select().from(events).where(eq(events.unitId, ids.unitId));
      const ledger = JSON.stringify(rows);
      for (const secret of ["Adaeze", "Okonkwo", "8012345678", "female", "10 years", "INV-1001"]) {
        expect(ledger).not.toContain(secret);
      }
    });
  });

  it("still collects a bottle that has no issue row, with a code and no patient details", async () => {
    await inRollback(async (tx) => {
      const f = await fixture(tx);
      await issue(tx, f, f.serials[0]); // issued "before go-live": no issue register row

      const r = await returnUnit({ serial: f.serials[0], outcome: "USED", locationId: f.store.id }, f.actor, tx);
      expect(r.dayCode).toMatch(/^(M|T|W|TH|F|S|SU)\d+$/);

      const row = await collectionRow(tx, f.serials[0]);
      expect(row.patientName).toBeNull();
      expect(row.sex).toBeNull();
      expect(row.ageText).toBeNull();
      expect(row.invoiceNumbers).toEqual([]);
      expect(row.specimen).toBeNull();
    });
  });

  it("gives no code and writes no row when the bottle comes back unused", async () => {
    await inRollback(async (tx) => {
      const f = await fixture(tx);
      await issue(tx, f, f.serials[0]);

      const r = await returnUnit({ serial: f.serials[0], outcome: "UNUSED", locationId: f.store.id }, f.actor, tx);
      expect(r.dayCode).toBeNull();
      expect(await collectionRow(tx, f.serials[0])).toBeUndefined();
    });
  });

  it("does not burn a number when a collection fails", async () => {
    await inRollback(async (tx) => {
      const f = await fixture(tx);
      await issue(tx, f, f.serials[0]);
      await issue(tx, f, f.serials[1]);

      const first = await returnUnit({ serial: f.serials[0], outcome: "USED", locationId: f.store.id }, f.actor, tx);

      // A collection that takes a number and then fails: its transaction (a savepoint here) rolls back.
      await expect(
        tx.transaction(async (sp) => {
          await takeDayCode(sp, new Date(), f.store.id);
          throw new Rollback();
        }),
      ).rejects.toBeInstanceOf(Rollback);

      const next = await returnUnit({ serial: f.serials[1], outcome: "USED", locationId: f.store.id }, f.actor, tx);
      expect(numberOf(next.dayCode!)).toBe(numberOf(first.dayCode!) + 1);
    });
  });

  it("numbers each department's book on its own, so two labs can both have the same code on one day", async () => {
    await inRollback(async (tx) => {
      const f = await fixture(tx);
      const tag = randomUUID().slice(0, 8);
      const [lab] = await tx.insert(locations).values({ code: `LAB-${tag}`, name: "Second Lab", type: "STORE" }).returning();
      const now = new Date();

      const a1 = await takeDayCode(tx, now, f.store.id);
      const b1 = await takeDayCode(tx, now, lab.id);
      const a2 = await takeDayCode(tx, now, f.store.id);
      const b2 = await takeDayCode(tx, now, lab.id);

      // Each department starts at 1 and counts on its own, so the same code appears in both books.
      expect([a1.dayNo, a2.dayNo]).toEqual([1, 2]);
      expect([b1.dayNo, b2.dayNo]).toEqual([1, 2]);
      expect(a1.dayCode).toBe(b1.dayCode);
    });
  });

  it("records the department the bottle was collected in on the collection row", async () => {
    await inRollback(async (tx) => {
      const f = await fixture(tx);
      await issue(tx, f, f.serials[0]);
      await returnUnit({ serial: f.serials[0], outcome: "USED", locationId: f.store.id }, f.actor, tx);
      expect((await collectionRow(tx, f.serials[0])).locationId).toBe(f.store.id);
    });
  });

  it("refuses a second collection row with the same day and number", async () => {
    await inRollback(async (tx) => {
      const f = await fixture(tx);
      const a = await issue(tx, f, f.serials[0]);
      const b = await issue(tx, f, f.serials[1]);
      const r = await returnUnit({ serial: f.serials[0], outcome: "USED", locationId: f.store.id }, f.actor, tx);
      const row = await collectionRow(tx, f.serials[0]);
      expect(r.dayCode).toBe(row.dayCode);

      // The safety net behind the counter, tried directly: another bottle claiming the same day and number.
      const [evt] = await tx.select({ id: events.id }).from(events).where(and(eq(events.unitId, b.unitId), eq(events.type, "ISSUED")));
      await expect(
        tx.transaction(async (sp) => {
          await sp.insert(collectionRegisterEntries).values({
            unitId: b.unitId,
            returnEventId: evt.id,
            serial: f.serials[1],
            day: row.day,
            dayNo: row.dayNo,
            dayCode: row.dayCode,
            locationId: row.locationId,
            collectedBy: f.actor.userId,
          });
        }),
      ).rejects.toThrow();
      expect(a.unitId).not.toBe(b.unitId);
    });
  });
});

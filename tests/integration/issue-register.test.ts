import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import type { Tx } from "../../server/audit/events";
import { db, sql as pg } from "../../server/db/client";
import {
  collectionRegisterEntries,
  events,
  investigationImports,
  issueRegisterEntries,
  itemTypes,
  locations,
  units,
  users,
} from "../../server/db/schema";
import type { Actor } from "../../server/domain/types";
import { issueUnit } from "../../server/services/issue.service";
import { returnUnit } from "../../server/services/return.service";
import { stockIn } from "../../server/services/stock-in.service";

// The issue register (docs/registers.md, step 4): issuing a bottle with the patient's details writes a snapshot row in
// the same transaction as the ISSUED event, and the collection row later copies from it.
//
// Like the other integration tests: talks to the dev database but ALWAYS rolls back. Needs
// supabase/migrations/20261123000100_registers.sql applied. Skipped when DATABASE_URL is not set.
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
const MRN = "UATH/PT/1234567";
const patient = { name: NAME, sex: "female", ageText: "10 years", phone: PHONE };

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
  const { serials } = await stockIn({ itemTypeId: bottle.id, locationId: store.id, quantity: 4 }, userId, tx);
  return { store, actor, serials };
}

const newRef = () => `IXS9${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;

/** The portal sync keeps one row per open investigation; this is what it would have recorded. */
async function recordImport(tx: Tx, ref: string, testName: string, invoiceNumber: string | null) {
  await tx.insert(investigationImports).values({ investigationRef: ref, patientHospitalNo: MRN, testName, invoiceNumber });
}

type Fixture = Awaited<ReturnType<typeof fixture>>;

function issueInput(f: Fixture, serial: string, refs: string[], extra: Record<string, unknown> = {}) {
  return {
    serial,
    references: refs.map((ref) => ({ type: "INVESTIGATION" as const, ref, reportedPayment: "PAID" as const })),
    patientHospitalNo: MRN,
    patientType: "OUTPATIENT" as const,
    collectorType: "PATIENT" as const,
    locationId: f.store.id,
    ...extra,
  };
}

async function registerRow(tx: Tx, serial: string) {
  const [row] = await tx.select().from(issueRegisterEntries).where(eq(issueRegisterEntries.serial, serial));
  return row;
}

afterAll(async () => {
  if (hasDb) await pg().end();
});

describe.skipIf(!hasDb)("issuing a bottle writes the issue register row", () => {
  it("snapshots the patient, the invoices and the test names of every investigation on the bottle", async () => {
    await inRollback(async (tx) => {
      const f = await fixture(tx);
      const [a, b] = [newRef(), newRef()];
      await recordImport(tx, a, "Full blood count", "INV-2001");
      await recordImport(tx, b, "Malaria parasite", "INV-2001"); // same invoice: listed once

      await issueUnit(issueInput(f, f.serials[0], [a, b], { registerPatient: { ...patient, location: "Male Medical Ward, Bed 1" } }), f.actor, tx);

      const row = await registerRow(tx, f.serials[0]);
      expect(row.patientName).toBe(NAME);
      expect(row.sex).toBe("female");
      expect(row.ageText).toBe("10 years");
      expect(row.patientPhone).toBe(PHONE);
      expect(row.patientContext).toBe("OUTPATIENT");
      expect(row.patientLocation).toBe("Male Medical Ward, Bed 1");
      expect(row.invoiceNumbers).toEqual(["INV-2001"]);
      expect([...row.tests].sort()).toEqual(["Full blood count", "Malaria parasite"]);
      expect(row.issuedBy).toBe(f.actor.userId);
      expect(row.locationId).toBe(f.store.id);
    });
  });

  it("belongs to the ISSUED event, and the collection row copies it", async () => {
    await inRollback(async (tx) => {
      const f = await fixture(tx);
      const ref = newRef();
      await recordImport(tx, ref, "Full blood count", "INV-3001");
      await issueUnit(issueInput(f, f.serials[0], [ref], { registerPatient: patient }), f.actor, tx);

      const row = await registerRow(tx, f.serials[0]);
      const [issued] = await tx.select({ id: events.id }).from(events).where(eq(events.id, row.issueEventId));
      expect(issued.id).toBe(row.issueEventId);

      await returnUnit({ serial: f.serials[0], outcome: "USED", locationId: f.store.id }, f.actor, tx);
      const [collected] = await tx.select().from(collectionRegisterEntries).where(eq(collectionRegisterEntries.serial, f.serials[0]));
      expect(collected.patientName).toBe(NAME);
      expect(collected.sex).toBe("female");
      expect(collected.ageText).toBe("10 years");
      expect(collected.patientPhone).toBe(PHONE);
      expect(collected.invoiceNumbers).toEqual(["INV-3001"]);
      expect(collected.tests).toEqual(["Full blood count"]);
      expect(collected.patientLocation).toBe("Outpatient"); // no ward given: falls back to the context
    });
  });

  it("stores name and phone encrypted, and keeps every patient detail out of the ledger", async () => {
    await inRollback(async (tx) => {
      const f = await fixture(tx);
      await issueUnit(issueInput(f, f.serials[0], [newRef()], { registerPatient: patient }), f.actor, tx);

      const raw = Array.from(
        await tx.execute<{ patient_name: string; patient_phone: string }>(
          sql`select patient_name, patient_phone from consumables.issue_register_entries where serial = ${f.serials[0]}`,
        ),
      );
      const stored = raw[0];
      expect(stored.patient_name).toMatch(/^enc:v1:/);
      expect(stored.patient_phone).toMatch(/^enc:v1:/);
      expect(stored.patient_name).not.toContain("Adaeze");

      const [unit] = await tx.select({ id: units.id }).from(units).where(eq(units.serial, f.serials[0]));
      const ledger = JSON.stringify(await tx.select().from(events).where(eq(events.unitId, unit.id)));
      for (const secret of ["Adaeze", "Okonkwo", PHONE, "10 years", "female"]) expect(ledger).not.toContain(secret);
    });
  });

  it("writes no row when no patient details are given, and the bottle is still issued", async () => {
    await inRollback(async (tx) => {
      const f = await fixture(tx);
      await issueUnit(issueInput(f, f.serials[0], [newRef()]), f.actor, tx);

      expect(await registerRow(tx, f.serials[0])).toBeUndefined();
      const [unit] = await tx.select({ state: units.state }).from(units).where(eq(units.serial, f.serials[0]));
      expect(unit.state).toBe("ISSUED");
    });
  });

  it("refuses incomplete details (a name without sex and age) and issues nothing", async () => {
    await inRollback(async (tx) => {
      const f = await fixture(tx);
      await expect(
        issueUnit(issueInput(f, f.serials[0], [newRef()], { registerPatient: { name: NAME } }), f.actor, tx),
      ).rejects.toThrow();
      const [unit] = await tx.select({ state: units.state }).from(units).where(eq(units.serial, f.serials[0]));
      expect(unit.state).toBe("IN_STOCK");
    });
  });

  it("leaves invoices empty when the investigation was never synced from the portal", async () => {
    await inRollback(async (tx) => {
      const f = await fixture(tx);
      await issueUnit(issueInput(f, f.serials[0], [newRef()], { registerPatient: patient }), f.actor, tx);

      const row = await registerRow(tx, f.serials[0]);
      expect(row.invoiceNumbers).toEqual([]);
      expect(row.tests).toEqual([]);
    });
  });
});

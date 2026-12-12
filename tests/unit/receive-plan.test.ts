import { describe, expect, it } from "vitest";
import { planReceipt, receiveChoices, splitReceiptQuantity, toReceivedQuantity } from "@/lib/pack-size";

// The sizes below are the ones from the hospital list.
const plainTube = { unit: "Piece", packSize: 100, packsPerCarton: 18 };
const gloves = { unit: "Pack", packSize: 100, packsPerCarton: 10 };
const spirit = { unit: "Bottle", packSize: 1, packsPerCarton: 6 };
const swab = { unit: "Pack", packSize: 100, packsPerCarton: null };

describe("receiving by carton, pack or pieces", () => {
  it("2 cartons of plain tubes is 3,600 bottles in 36 packs and 2 cartons", () => {
    const plan = planReceipt({ ...plainTube, entry: "carton", quantity: 2, serial: true });
    expect(plan).toMatchObject({ quantity: 3600, cartons: 2, packs: 36, items: 3600, packsPerCarton: 18 });
  });

  it("gloves counted in cartons are packs: 2 cartons = 20 packs, one PK label each", () => {
    expect(planReceipt({ ...gloves, entry: "carton", quantity: 2, serial: false })).toMatchObject({
      quantity: 20,
      cartons: 2,
      packs: 20,
      items: 0,
    });
  });

  it("a carton of 6 single bottles has a carton label and no pack labels", () => {
    expect(planReceipt({ ...spirit, entry: "carton", quantity: 2, serial: false })).toMatchObject({
      quantity: 12,
      cartons: 2,
      packs: 0,
    });
  });

  it("packs and pieces make no cartons", () => {
    expect(planReceipt({ ...plainTube, entry: "pack", quantity: 5, serial: true })).toMatchObject({
      quantity: 500,
      cartons: 0,
      packs: 5,
    });
    expect(planReceipt({ ...plainTube, entry: "pieces", quantity: 250, serial: true })).toMatchObject({
      quantity: 250,
      cartons: 0,
      packs: 0,
    });
  });

  it("leaving the entry out counts in the item's own unit, as before cartons existed", () => {
    expect(planReceipt({ ...gloves, entry: undefined, quantity: 7, serial: false })).toMatchObject({
      quantity: 7,
      cartons: 0,
      packs: 7,
    });
  });

  it("refuses cartons when no carton size is set, and pieces that are not whole packs", () => {
    expect(toReceivedQuantity({ ...swab, entry: "carton", quantity: 1 })).toHaveProperty("error");
    expect(toReceivedQuantity({ ...swab, entry: "pieces", quantity: 150 })).toHaveProperty("error");
    expect(toReceivedQuantity({ ...swab, entry: "pieces", quantity: 300 })).toMatchObject({ quantity: 3 });
  });

  it("a reagent counted in tests is received in whole containers, one PK label each, never multiplied by its tests", () => {
    // Formalin: 100 tests per container, stock unit is the container (the item's pack size holds the tests).
    const formalin = { unit: "Litre", packSize: 100, packsPerCarton: 6, testsPerUnit: 100 };
    expect(planReceipt({ ...formalin, entry: "pack", quantity: 2, serial: false })).toMatchObject({
      quantity: 2,
      cartons: 0,
      packs: 2,
      piecesPerPack: 100,
    });
    expect(planReceipt({ ...formalin, entry: "carton", quantity: 1, serial: false })).toMatchObject({
      quantity: 6,
      cartons: 1,
      packs: 6,
    });
    expect(receiveChoices(formalin)).toMatchObject({ carton: true, pack: true, default: "carton" });
    expect(receiveChoices({ ...formalin, packsPerCarton: null })).toMatchObject({ carton: false, pack: true, default: "pack" });
  });

  it("offers cartons only when a carton size exists, and starts on the largest level", () => {
    expect(receiveChoices(gloves)).toMatchObject({ carton: true, pack: true, default: "carton" });
    expect(receiveChoices(swab)).toMatchObject({ carton: false, pack: true, default: "pack" });
    expect(receiveChoices({ unit: "Piece", packSize: 1, packsPerCarton: null })).toMatchObject({
      carton: false,
      pack: false,
      default: "pieces",
    });
  });
});

describe("splitting a big line into batches", () => {
  const MAX = 5000;
  // Plain tubes: 18 packs of 100 in a carton, so 1,800 bottles a carton.
  const split = (entry: "carton" | "pack" | "pieces", quantity: number) =>
    splitReceiptQuantity(planReceipt({ ...plainTube, entry, quantity, serial: true }) as never, quantity, MAX);

  it("leaves a line alone when it already fits", () => {
    expect(split("carton", 2)).toEqual([2]); // 3,600 bottles
    expect(split("pieces", 5000)).toEqual([5000]);
  });

  it("splits 3 cartons (5,400 bottles) into 2 cartons and 1 carton, never cutting a carton", () => {
    expect(split("carton", 3)).toEqual([2, 1]);
  });

  it("splits packs and pieces by the same limit", () => {
    expect(split("pack", 60)).toEqual([50, 10]); // 6,000 bottles, 100 a pack
    expect(split("pieces", 5400)).toEqual([5000, 400]);
    expect(split("pieces", 12000)).toEqual([5000, 5000, 2000]);
  });

  it("every part adds back up and stays under the limit", () => {
    for (const quantity of [3, 4, 7, 10]) {
      const parts = split("carton", quantity);
      expect(parts.reduce((a, b) => a + b, 0)).toBe(quantity);
      for (const part of parts) {
        const plan = planReceipt({ ...plainTube, entry: "carton", quantity: part, serial: true });
        expect("error" in plan ? Infinity : Math.max(plan.items, plan.packs)).toBeLessThanOrEqual(MAX);
      }
    }
  });

  it("does not split a pack item received in cartons below the limit, and keeps pack items in whole packs", () => {
    const gloves = { unit: "Pack", packSize: 100, packsPerCarton: 10 };
    const plan = planReceipt({ ...gloves, entry: "carton", quantity: 600, serial: false }); // 6,000 packs
    expect(splitReceiptQuantity(plan as never, 600, MAX)).toEqual([500, 100]);
    const small = planReceipt({ ...gloves, entry: "carton", quantity: 20, serial: false });
    expect(splitReceiptQuantity(small as never, 20, MAX)).toEqual([20]);
  });

  it("gives up (one part) when a single carton is already over the limit", () => {
    const huge = { unit: "Piece", packSize: 100, packsPerCarton: 60 }; // 6,000 bottles a carton
    const plan = planReceipt({ ...huge, entry: "carton", quantity: 2, serial: true });
    expect(splitReceiptQuantity(plan as never, 2, MAX)).toEqual([2]);
  });
});

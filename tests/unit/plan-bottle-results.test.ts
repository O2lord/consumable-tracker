import { describe, expect, it } from "vitest";
import { planBottleResults } from "@/offline/sync-core";
import type { BottleScan, BottleScanOutcome } from "@/types/dispatch-scan";

const scan = (n: number): BottleScan => ({ id: `s${n}`, serial: `CT${String(n).padStart(9, "0")}`, batch: "BTAAAAAAAAA", pack: null });

describe("planBottleResults", () => {
  it("sorts a group into added, duplicate and refused by scan id", () => {
    const sent = [scan(1), scan(2), scan(3)];
    const results: BottleScanOutcome[] = [
      { id: "s1", kind: "ok", message: "Added" },
      { id: "s2", kind: "duplicate", message: "Already on this transfer" },
      { id: "s3", kind: "error", message: "Wrong box" },
    ];
    const plan = planBottleResults(sent, results);
    expect(plan.added.map((s) => s.id)).toEqual(["s1"]);
    expect(plan.duplicates.map((s) => s.id)).toEqual(["s2"]);
    expect(plan.refused).toEqual([{ scan: sent[2], message: "Wrong box" }]);
  });

  it("refuses a bottle the server said nothing about, so the queue cannot spin on it", () => {
    const sent = [scan(1), scan(2)];
    const plan = planBottleResults(sent, [{ id: "s1", kind: "ok", message: "Added" }]);
    expect(plan.added).toHaveLength(1);
    expect(plan.refused).toHaveLength(1);
    expect(plan.refused[0].scan.id).toBe("s2");
  });

  it("accounts for every bottle of a whole pack of 100", () => {
    const sent = Array.from({ length: 100 }, (_, i) => scan(i + 1));
    const results: BottleScanOutcome[] = sent.map((s) => ({ id: s.id, kind: "ok", message: "Added" }));
    const plan = planBottleResults(sent, results);
    expect(plan.added).toHaveLength(100);
    expect(plan.duplicates).toHaveLength(0);
    expect(plan.refused).toHaveLength(0);
  });
});

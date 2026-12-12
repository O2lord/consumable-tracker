import { describe, expect, it } from "vitest";
import { scannedToShow } from "@/offline/sync-core";

describe("scannedToShow", () => {
  it("adds scans still waiting on this device to the confirmed count", () => {
    expect(scannedToShow({ expected: 5, viewScanned: 1, waiting: 1 })).toBe(2);
  });

  it("does not drop when a refresh read before the latest scans landed comes back", () => {
    // The server had confirmed 2, the queue is empty, then a stale page snapshot (1 scanned) arrives.
    expect(scannedToShow({ expected: 5, viewScanned: 1, confirmedScanned: 2, waiting: 0 })).toBe(2);
  });

  it("uses the page's own figure when it is ahead of what the sync loop has seen", () => {
    expect(scannedToShow({ expected: 100, viewScanned: 40, confirmedScanned: 10, waiting: 3 })).toBe(43);
  });

  it("never goes above what was expected", () => {
    expect(scannedToShow({ expected: 5, viewScanned: 5, confirmedScanned: 5, waiting: 3 })).toBe(5);
  });

  it("copes with a whole pack of 100 scanned faster than the server answers", () => {
    expect(scannedToShow({ expected: 100, viewScanned: 0, confirmedScanned: 50, waiting: 50 })).toBe(100);
  });

  it("never returns a negative count", () => {
    expect(scannedToShow({ expected: 5, viewScanned: 0, waiting: -2 })).toBe(0);
  });
});

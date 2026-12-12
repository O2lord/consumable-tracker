import { describe, expect, it } from "vitest";
import { assertReferenceAllowedAtLocation } from "../../server/domain/issue-rules";
import { departmentOnly, referenceAllowedAt } from "../../lib/issue-location";

// Since 2026-11-23 no location is restricted: a bench section or the blood bank may issue per patient like any
// other (lib/issue-location.ts). These tests pin that, so bringing the restriction back is a deliberate change.

const TYPES = ["INVESTIGATION", "ADMISSION", "VISIT", "PROCEDURE", "SURGERY", "DEPARTMENT"];

describe("departmentOnly", () => {
  it("is false for every service role, including a bench section and the blood bank", () => {
    for (const role of ["BENCH", "BLOOD_BANK", "COLLECTION_POINT", "STORE", null, undefined]) {
      expect(departmentOnly(role)).toBe(false);
    }
  });
});

describe("referenceAllowedAt", () => {
  it("allows every kind of reference at every location", () => {
    for (const role of ["BENCH", "BLOOD_BANK", "COLLECTION_POINT", "STORE", null]) {
      for (const type of TYPES) expect(referenceAllowedAt(role, type)).toBe(true);
    }
  });
});

describe("assertReferenceAllowedAtLocation", () => {
  const bench = { name: "Chem Path", serviceRole: "BENCH" };
  const bank = { name: "Blood bank", serviceRole: "BLOOD_BANK" };

  it("lets a bench section issue against an investigation", () => {
    expect(() => assertReferenceAllowedAtLocation(bench, ["INVESTIGATION"])).not.toThrow();
    expect(() => assertReferenceAllowedAtLocation(bench, ["DEPARTMENT", "INVESTIGATION"])).not.toThrow();
  });

  it("lets the blood bank issue against an admission or a department", () => {
    expect(() => assertReferenceAllowedAtLocation(bank, ["ADMISSION"])).not.toThrow();
    expect(() => assertReferenceAllowedAtLocation(bank, ["DEPARTMENT", "DEPARTMENT"])).not.toThrow();
  });

  it("does not restrict a ward, a store or a location with no role", () => {
    const ward = { name: "Fast Track", serviceRole: "COLLECTION_POINT" };
    expect(() => assertReferenceAllowedAtLocation(ward, ["INVESTIGATION", "DEPARTMENT"])).not.toThrow();
    expect(() => assertReferenceAllowedAtLocation({ name: "Main store", serviceRole: "STORE" }, ["SURGERY"])).not.toThrow();
    expect(() => assertReferenceAllowedAtLocation({ name: "Old store", serviceRole: null }, ["INVESTIGATION"])).not.toThrow();
  });
});

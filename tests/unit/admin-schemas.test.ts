import { describe, expect, it } from "vitest";
import {
  forgotPasswordSchema,
  itemTypeInputSchema,
  locationInputSchema,
  passwordResetSchema,
  resetWithTokenSchema,
  roleDeleteSchema,
  roleInputSchema,
  roleUpdateSchema,
  setActiveSchema,
  userCreateSchema,
  userUpdateSchema,
  voidReasonInputSchema,
} from "@/types/admin";
import { testInputSchema, testUpdateSchema } from "@/types/issue";

const uuid = "123e4567-e89b-42d3-a456-426614174000";

describe("admin schemas", () => {
  it("upper-cases codes", () => {
    const r = locationInputSchema.parse({ code: "main-store", name: "Main Store", type: "STORE", allowUnusedReuse: true });
    expect(r.code).toBe("MAIN-STORE");
  });

  it("rejects codes with spaces or too short", () => {
    expect(locationInputSchema.safeParse({ code: "A", name: "x", type: "STORE", allowUnusedReuse: true }).success).toBe(false);
    expect(locationInputSchema.safeParse({ code: "MAIN STORE", name: "x", type: "STORE", allowUnusedReuse: true }).success).toBe(false);
  });

  it("applies item type defaults", () => {
    const r = itemTypeInputSchema.parse({ code: "edta-5", name: "EDTA 5ml", category: "sample_container", trackingMode: "SERIAL" });
    expect(r.unitOfMeasure).toBe("each");
    expect(r.reorderLevel).toBe(0);
    expect(r.category).toBe("SAMPLE_CONTAINER");
  });

  it("accepts only the three item categories (sample container, reagent, lab supply)", () => {
    const base = { code: "X1", name: "Thing", trackingMode: "QUANTITY" } as const;
    for (const category of ["SAMPLE_CONTAINER", "REAGENT", "LAB_SUPPLY", "lab_supply"]) {
      expect(itemTypeInputSchema.safeParse({ ...base, category }).success).toBe(true);
    }
    for (const category of ["GENERAL", "PHLEBOTOMY", "BLOOD_BANK", "PPE", "SURGICAL", ""]) {
      expect(itemTypeInputSchema.safeParse({ ...base, category }).success).toBe(false);
    }
  });

  it("coerces the reorder level typed in a form", () => {
    const r = itemTypeInputSchema.parse({ code: "GLV", name: "Gloves", category: "LAB_SUPPLY", trackingMode: "QUANTITY", reorderLevel: "250" });
    expect(r.reorderLevel).toBe(250);
    expect(itemTypeInputSchema.safeParse({ code: "GLV", name: "G", category: "LAB_SUPPLY", trackingMode: "QUANTITY", reorderLevel: "-1" }).success).toBe(false);
  });

  it("leaves cold storage off unless it is ticked (C9, display only)", () => {
    const base = { code: "ANTI-A", name: "Anti-A", category: "REAGENT", trackingMode: "QUANTITY" } as const;
    expect(itemTypeInputSchema.parse(base).coldStorage).toBe(false);
    expect(itemTypeInputSchema.parse({ ...base, coldStorage: true }).coldStorage).toBe(true);
  });

  it("leaves bench supply off unless it is ticked (a shared supply, never listed per test or patient)", () => {
    const base = { code: "COTTON", name: "Cotton wool 500g", category: "LAB_SUPPLY", trackingMode: "QUANTITY" } as const;
    expect(itemTypeInputSchema.parse(base).benchSupply).toBe(false);
    expect(itemTypeInputSchema.parse({ ...base, benchSupply: true }).benchSupply).toBe(true);
  });

  it("upper-cases a test's required container and reads its alternates as a list (C4)", () => {
    const base = { code: "lft", name: "Liver Function Test", requiredContainerType: "plain", alternateContainerTypes: "gel" };
    const created = testInputSchema.parse(base);
    expect(created.requiredContainerType).toBe("PLAIN");
    expect(created.alternateContainerTypes).toEqual(["GEL"]);
    expect(testUpdateSchema.parse({ id: uuid, name: "LFT", alternateContainerTypes: "" }).alternateContainerTypes).toEqual([]);
  });

  it("normalises staff IDs and the email, and takes no typed password", () => {
    const ok = userCreateSchema.parse({ staffId: " uath/stf/001 ", name: "A", email: "  Ada@Example.COM ", role: "STORE_KEEPER" });
    expect(ok.staffId).toBe("UATH/STF/001");
    expect(ok.email).toBe("ada@example.com");
    expect("password" in ok).toBe(false);
    expect(userCreateSchema.safeParse({ staffId: "X1", name: "A", email: "a@b.co", role: "not a role!" }).success).toBe(false);
  });

  it("requires a valid email when creating an account", () => {
    const base = { staffId: "X1", name: "A", role: "ADMIN" };
    expect(userCreateSchema.safeParse(base).success).toBe(false);
    expect(userCreateSchema.safeParse({ ...base, email: "not-an-email" }).success).toBe(false);
    expect(userCreateSchema.safeParse({ ...base, email: "a@b" }).success).toBe(false);
    expect(userCreateSchema.safeParse({ ...base, email: "a@b.co" }).success).toBe(true);
  });

  it("lets an account made before email existed be edited without one", () => {
    const base = { id: uuid, name: "A", role: "ADMIN" };
    expect(userUpdateSchema.safeParse(base).success).toBe(true);
    expect(userUpdateSchema.safeParse({ ...base, email: "nope" }).success).toBe(false);
    expect(userUpdateSchema.parse({ ...base, email: "A@B.CO" }).email).toBe("a@b.co");
  });

  it("asks only for a staff ID on Forgot password", () => {
    expect(forgotPasswordSchema.safeParse({ staffId: "  1234 " }).success).toBe(true);
    expect(forgotPasswordSchema.parse({ staffId: "  1234 " }).staffId).toBe("1234");
    expect(forgotPasswordSchema.safeParse({ staffId: "   " }).success).toBe(false);
  });

  it("needs a matching, long enough password to use a reset link", () => {
    const token = "t".repeat(43);
    expect(resetWithTokenSchema.safeParse({ token, password: "12345678", confirm: "12345678" }).success).toBe(true);
    expect(resetWithTokenSchema.safeParse({ token, password: "12345678", confirm: "12345679" }).success).toBe(false);
    expect(resetWithTokenSchema.safeParse({ token, password: "short", confirm: "short" }).success).toBe(false);
    expect(resetWithTokenSchema.safeParse({ token: "abc", password: "12345678", confirm: "12345678" }).success).toBe(false);
  });

  it("validates void reason codes", () => {
    expect(voidReasonInputSchema.parse({ code: "leaking", label: "Leaking" }).code).toBe("LEAKING");
    expect(voidReasonInputSchema.safeParse({ code: "1bad", label: "x" }).success).toBe(false);
  });

  it("reads the activate/deactivate hidden field", () => {
    expect(setActiveSchema.parse({ id: uuid, active: "false" }).active).toBe(false);
    expect(setActiveSchema.parse({ id: uuid, active: "true" }).active).toBe(true);
    expect(setActiveSchema.safeParse({ id: uuid, active: "maybe" }).success).toBe(false);
  });

  it("requires a valid id and password for a reset", () => {
    expect(passwordResetSchema.safeParse({ id: "nope", password: "12345678" }).success).toBe(false);
  });

  it("validates a role: a name, and only permissions that exist", () => {
    const ok = roleInputSchema.parse({ name: "  Lab lead  ", permissions: ["issue", "void"] });
    expect(ok.name).toBe("Lab lead");
    expect(ok.description).toBe("");
    expect(roleInputSchema.parse({ name: "Empty" }).permissions).toEqual([]);
    expect(roleInputSchema.safeParse({ name: "   " }).success).toBe(false);
    expect(roleInputSchema.safeParse({ name: "x".repeat(61) }).success).toBe(false);
    expect(roleInputSchema.safeParse({ name: "Odd", permissions: ["fly_a_kite"] }).success).toBe(false);
  });

  it("identifies a role being edited or deleted by its code", () => {
    expect(roleUpdateSchema.parse({ code: "lab_lead", name: "Lab lead" }).code).toBe("LAB_LEAD");
    expect(roleUpdateSchema.safeParse({ code: "not a code!", name: "x" }).success).toBe(false);
    expect(roleDeleteSchema.safeParse({ code: "" }).success).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { patientContextLabel, registerLocationText, wardLocationText } from "@/lib/register-location";

describe("patientContextLabel", () => {
  it("writes each context the way the register shows it", () => {
    expect(patientContextLabel("INPATIENT")).toBe("Inpatient");
    expect(patientContextLabel("OUTPATIENT")).toBe("Outpatient");
    expect(patientContextLabel("WALK_IN")).toBe("Walk-in");
  });

  it("gives nothing when the context is not known", () => {
    expect(patientContextLabel(null)).toBeNull();
    expect(patientContextLabel(undefined)).toBeNull();
  });
});

describe("wardLocationText", () => {
  it("joins the ward and the bed", () => {
    expect(wardLocationText("Male Medical Ward", "Bed 1")).toBe("Male Medical Ward, Bed 1");
  });

  it("leaves the bed out when it is empty", () => {
    expect(wardLocationText("Male Medical Ward", "")).toBe("Male Medical Ward");
    expect(wardLocationText("Male Medical Ward", null)).toBe("Male Medical Ward");
    expect(wardLocationText("Male Medical Ward", "   ")).toBe("Male Medical Ward");
  });

  it("gives nothing without a ward, even when there is a bed", () => {
    expect(wardLocationText(null, "Bed 1")).toBeNull();
    expect(wardLocationText("", "Bed 1")).toBeNull();
    expect(wardLocationText(undefined, undefined)).toBeNull();
  });
});

describe("registerLocationText", () => {
  it("prefers the ward and bed over the context", () => {
    expect(registerLocationText("Male Medical Ward, Bed 1", "OUTPATIENT")).toBe("Male Medical Ward, Bed 1");
  });

  it("falls back to the context when the patient is not admitted", () => {
    expect(registerLocationText(null, "OUTPATIENT")).toBe("Outpatient");
    expect(registerLocationText("  ", "WALK_IN")).toBe("Walk-in");
    expect(registerLocationText(undefined, "INPATIENT")).toBe("Inpatient");
  });

  it("gives nothing when neither is known", () => {
    expect(registerLocationText(null, null)).toBeNull();
  });
});

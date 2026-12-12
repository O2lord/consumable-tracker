import { describe, expect, it } from "vitest";
import { suggestLabelCode } from "../../lib/item-label-code";
import { isValidItemCode } from "../../lib/serial";

const none = new Set<string>();

describe("suggestLabelCode", () => {
  it("uses the initials of the first two words", () => {
    expect(suggestLabelCode("Plain tube 5 mL", none)).toBe("PT");
    expect(suggestLabelCode("Butterfly needle", none)).toBe("BN");
    expect(suggestLabelCode("Gel tube 9ml", none)).toBe("GT");
    expect(suggestLabelCode("Fluoride tube, 4 mL", none)).toBe("FT");
  });

  it("moves on when the first choice is taken", () => {
    const code = suggestLabelCode("Plain tube 5 mL", new Set(["PT"]));
    expect(code).not.toBe("PT");
    expect(code).not.toBeNull();
    expect(isValidItemCode(code!)).toBe(true);
  });

  it("never suggests a reserved prefix", () => {
    // Citrate tube would be CT, which is the old bottle prefix.
    const code = suggestLabelCode("Citrate tube 4 mL", none);
    expect(code).not.toBe("CT");
    expect(isValidItemCode(code!)).toBe(true);
    // Pasteur Kit would be PK, a pack.
    expect(suggestLabelCode("Pasteur kit", none)).not.toBe("PK");
  });

  it("skips letters the code alphabet does not have (I, L, O, U)", () => {
    for (const name of ["Urine container, 30mL", "Slide holder", "Oil immersion", "Iodine ultra"]) {
      const code = suggestLabelCode(name, none);
      expect(code, name).not.toBeNull();
      expect(isValidItemCode(code!), `${name} -> ${code}`).toBe(true);
    }
  });

  it("gives every item in a long list its own valid code", () => {
    const names = [
      "EDTA tube 4 mL",
      "Plain tube 5 mL",
      "Gel tube 9ml",
      "Fluoride tube, 4 mL",
      "Citrate tube 4 mL",
      "ESR tube",
      "Stool container, 30 mL",
      "Urine container, 30mL",
      "Tube rohren",
      "Tube plain large",
      "Tube plain small",
      "Plain tube spare",
    ];
    const taken = new Set<string>();
    for (const name of names) {
      const code = suggestLabelCode(name, taken);
      expect(code, name).not.toBeNull();
      expect(isValidItemCode(code!), `${name} -> ${code}`).toBe(true);
      expect(taken.has(code!), `${name} -> ${code} repeated`).toBe(false);
      taken.add(code!);
    }
  });

  it("copes with a name that has no usable letters", () => {
    const code = suggestLabelCode("1234", none);
    expect(code).not.toBeNull();
    expect(isValidItemCode(code!)).toBe(true);
  });

  it("returns null only when every code is taken", () => {
    const all = new Set<string>();
    for (const a of "ABCDEFGHJKMNPQRSTVWXYZ") for (const b of "ABCDEFGHJKMNPQRSTVWXYZ") all.add(a + b);
    expect(suggestLabelCode("Plain tube", all)).toBeNull();
  });
});

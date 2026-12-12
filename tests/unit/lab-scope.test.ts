import { describe, expect, it } from "vitest";
import { inLab, inLabScope, labScope } from "@/lib/lab-scope";

describe("labScope", () => {
  it("is the location's id only for a lab", () => {
    expect(labScope({ id: "chem", type: "LAB" })).toBe("chem");
    expect(labScope({ id: "ward", type: "WARD" })).toBeNull();
    expect(labScope({ id: "store", type: "STORE" })).toBeNull();
    expect(labScope(undefined)).toBeNull();
  });
});

describe("inLabScope", () => {
  const rows = [
    { name: "AHG", labIds: ["blood"] },
    { name: "Formalin", labIds: ["histo"] },
    { name: "Cotton wool", labIds: [] },
    { name: "Gloves", labIds: ["blood", "histo"] },
  ];

  it("keeps the rows that name the lab, and the rows shared by every lab", () => {
    expect(inLabScope(rows, "blood").map((r) => r.name)).toEqual(["AHG", "Cotton wool", "Gloves"]);
    expect(inLabScope(rows, "histo").map((r) => r.name)).toEqual(["Formalin", "Cotton wool", "Gloves"]);
  });

  it("keeps everything when there is no lab to narrow to", () => {
    expect(inLabScope(rows, null)).toHaveLength(4);
  });

  it("reads an empty list as every lab", () => {
    expect(inLab([], "chem")).toBe(true);
    expect(inLab(["blood"], "chem")).toBe(false);
  });
});

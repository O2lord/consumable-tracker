import { describe, expect, it } from "vitest";
import { inSection, isOutletPath, sectionOfPath, toOutletPath, toStorePath } from "@/lib/section";

describe("store and outlet addresses", () => {
  it("turns a shared store page into its outlet address and back", () => {
    expect(toOutletPath("/store/transfers")).toBe("/outlet/transfers");
    expect(toOutletPath("/store/transfers/TRF123")).toBe("/outlet/transfers/TRF123");
    expect(toOutletPath("/dashboard")).toBe("/outlet/dashboard");
    expect(toStorePath("/outlet/transfers")).toBe("/store/transfers");
    expect(toStorePath("/outlet/stock/ABC")).toBe("/store/stock/ABC");
    expect(toStorePath("/outlet/dashboard")).toBe("/dashboard");
    expect(toStorePath("/outlet")).toBe("/dashboard");
  });

  it("leaves Stock in and pages outside Store and Outlet alone", () => {
    expect(toOutletPath("/store/stock-in")).toBe("/store/stock-in");
    expect(toOutletPath("/store/stock-in/delivery/D1")).toBe("/store/stock-in/delivery/D1");
    expect(toOutletPath("/lab/usage/issue")).toBe("/lab/usage/issue");
    expect(toStorePath("/store/transfers")).toBe("/store/transfers");
  });

  it("says which section an address belongs to", () => {
    expect(sectionOfPath("/store/stock")).toBe("store");
    expect(sectionOfPath("/dashboard")).toBe("store");
    expect(sectionOfPath("/outlet/stock")).toBe("outlet");
    expect(sectionOfPath("/lab/dashboard")).toBeNull();
    expect(sectionOfPath("/admin/overview")).toBeNull();
    expect(isOutletPath("/outlets")).toBe(false);
  });

  it("moves an address to the other section", () => {
    expect(inSection("/store/requests/REQ1", "outlet")).toBe("/outlet/requests/REQ1");
    expect(inSection("/outlet/requests/REQ1", "store")).toBe("/store/requests/REQ1");
    expect(inSection("/outlet/dashboard", "store")).toBe("/dashboard");
  });
});

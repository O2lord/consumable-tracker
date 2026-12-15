import { describe, expect, it } from "vitest";
import { isNewVersion } from "@/lib/app-version";

describe("isNewVersion", () => {
  it("prompts only for a different, non-empty served version", () => {
    expect(isNewVersion("a1", "b2")).toBe(true);
    expect(isNewVersion("a1", "a1")).toBe(false);
    expect(isNewVersion("a1", "")).toBe(false);
    expect(isNewVersion("a1", undefined)).toBe(false);
    expect(isNewVersion(undefined, "b2")).toBe(false);
  });
});

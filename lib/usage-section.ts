// Usage (Issue, Used for test, Return, Hand-offs, Void) is one set of screens under /lab/usage, each showing the location
// being worked at. The sidebar splits it by kind of place: Lab > Usage is for labs, Outlet > Usage for every other outlet.
// No server-only imports: the sidebar (a client component) uses this too.

export type UsageSide = "lab" | "outlet";

/** Left by a click on a sidebar Usage link, so the layout can move the person to a location of that kind. */
export const USAGE_COOKIE = "ct-usage";

/** Which side a location of this type belongs to. A store is neither. */
export function usageSideOf(locationType: string | undefined): UsageSide | null {
  if (locationType === undefined || locationType === "STORE") return null;
  return locationType === "LAB" ? "lab" : "outlet";
}

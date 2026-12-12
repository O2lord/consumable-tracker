// The page title and breadcrumb shown in the top bar, worked out from the address so every page gets one without
// setting it itself (like the staff portal's "Users / Dashboard" over "Dashboard"). No server-only imports: the top bar
// heading is a client component, so it follows client-side navigation.

import { isOutletPath, toStorePath } from "./section";

export interface Crumb {
  label: string;
  /** Set when the crumb is a page of its own that can be opened. */
  href?: string;
}

/** Names of the pages, keyed by their /store address (an /outlet address is looked up as its /store one). */
const PAGE_TITLES: Record<string, string> = {
  "/dashboard": "Dashboard",
  "/store/stock-in": "Stock in",
  "/store/stock-in/received": "Items received",
  "/store/stock-in/carton": "Carton",
  "/store/stock-in/delivery": "Delivery",
  "/store/stock-in/pack": "Pack",
  "/store/transfers": "Transfers",
  "/store/requests": "Requests",
  "/store/requests/new": "New stock request",
  "/store/receive": "Receive",
  "/store/stock": "Stock",
  "/store/stock/counts": "Counts",
  "/store/label-check": "Label check",
  "/lab/dashboard": "Lab dashboard",
  "/lab/transfers": "Transfers",
  "/lab/stock": "Stock",
  "/lab/label-check": "Label check",
  "/lab/usage": "Usage",
  "/lab/usage/issue": "Issue",
  "/lab/usage/used": "Used for test",
  "/lab/usage/return": "Return",
  "/lab/usage/void": "Void",
  "/lab/usage/handoffs": "Hand-offs",
  "/lab/conversion": "Conversion",
  "/lab/worksheets": "Worksheets",
  "/lab/registers": "Registers",
  "/lab/item-types": "Item types",
  "/lab/test-catalog": "Test catalog",
  "/reports/discrepancies": "Discrepancies",
  "/reports/outstanding": "Outstanding",
  "/reports/expiring": "Expiring stock",
  "/reports/stock-counts": "Count variances",
  "/reports/reconciliation": "Reconciliation",
  "/reports/exceptions": "Exceptions",
  "/reports/orphans": "Orphan issues",
  "/reports/bottle": "Bottle history",
  "/reports/batch": "Batch",
  "/reports/location": "Location",
  "/admin/overview": "Overview",
  "/admin/users": "Users",
  "/admin/roles": "Roles",
  "/admin/locations": "Locations",
  "/admin/par-levels": "Target stock",
  "/admin/void-reasons": "Void reasons",
  "/admin/issue-policies": "Issue policies",
  "/admin/imports": "Imports",
  "/admin/login-pictures": "Login pictures",
  "/profile": "My profile",
  "/needs-attention": "Needs attention",
};

/** Addresses that are only a folder, not a page, so their crumb is not a link. */
const NOT_A_PAGE = new Set(["/lab/usage", "/store/stock-in/carton", "/store/stock-in/delivery", "/store/stock-in/pack", "/reports/batch", "/reports/location"]);

const SECTION_NAMES: Record<string, string> = {
  dashboard: "Store",
  store: "Store",
  outlet: "Outlet",
  lab: "Lab",
  reports: "Reports",
  admin: "Admin",
  profile: "Account",
  "needs-attention": "Home",
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function decode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** The section, the pages above this one and this page, e.g. Store / Transfers / TR-0012. The last crumb is the title. */
export function pageCrumbs(pathname: string): Crumb[] {
  const outlet = isOutletPath(pathname);
  const storePath = toStorePath(pathname.replace(/\/+$/, "") || "/");
  const segments = storePath.split("/").filter(Boolean);
  if (segments.length === 0) return [];

  const crumbs: Crumb[] = [{ label: outlet ? "Outlet" : (SECTION_NAMES[segments[0]] ?? "Home") }];
  // /dashboard is a section page on its own; everything else starts below its section folder.
  const start = segments[0] === "dashboard" || segments[0] === "profile" || segments[0] === "needs-attention" ? 0 : 1;
  for (let i = start; i < segments.length; i++) {
    const path = `/${segments.slice(0, i + 1).join("/")}`;
    const known = PAGE_TITLES[path];
    const segment = decode(segments[i]);
    const label = known ?? (UUID.test(segment) ? "Details" : segment);
    const isLast = i === segments.length - 1;
    // Links keep the address the person is on: an Outlet page's parents are Outlet pages too.
    const href = known && !NOT_A_PAGE.has(path) && !isLast ? (outlet ? outletHref(path) : path) : undefined;
    crumbs.push(href ? { label, href } : { label });
  }
  return crumbs;
}

function outletHref(storePath: string): string {
  if (storePath === "/dashboard") return "/outlet/dashboard";
  return storePath.startsWith("/store/") ? `/outlet${storePath.slice("/store".length)}` : storePath;
}

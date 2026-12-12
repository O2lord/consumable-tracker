// Store and Outlet share the same screens (Dashboard, Transfers, Requests, Receive, Stock, Label check). The Store
// group lives under /store (and /dashboard) and works at store locations; the Outlet group lives under /outlet and
// works at outlets (labs, wards, theatres). The /outlet pages are the /store pages served under another address:
// proxy.ts rewrites /outlet/x to /store/x (and /outlet/dashboard to /dashboard), so every permission and menu check
// keeps using the /store addresses. No server-only imports: the sidebar (a client component) uses this too.

export type WorkSection = "store" | "outlet";

/** Pages that only exist for a store. At an outlet they have no Outlet address. */
const STORE_ONLY_PREFIX = "/store/stock-in";

const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);

/** True for an address under /outlet. */
export function isOutletPath(path: string): boolean {
  return under(path, "/outlet");
}

/** True for the shared pages' own addresses: /dashboard and /store/... (not Stock in, which is only for stores). */
export function isSharedStorePath(path: string): boolean {
  return under(path, "/dashboard") || (under(path, "/store") && !under(path, STORE_ONLY_PREFIX));
}

/** True for Stock in and everything under it. */
export function isStoreOnlyPath(path: string): boolean {
  return under(path, STORE_ONLY_PREFIX);
}

/** Which section an address belongs to, or null for a page that is in neither (Lab, Reports, Admin, ...). */
export function sectionOfPath(path: string): WorkSection | null {
  if (isOutletPath(path)) return "outlet";
  if (under(path, "/dashboard") || under(path, "/store")) return "store";
  return null;
}

/** The Outlet address of a shared page: /store/transfers becomes /outlet/transfers, /dashboard becomes /outlet/dashboard. */
export function toOutletPath(path: string): string {
  if (isStoreOnlyPath(path)) return path;
  if (under(path, "/dashboard")) return `/outlet${path}`;
  if (under(path, "/store")) return `/outlet${path.slice("/store".length)}`;
  return path;
}

/** The /store address a /outlet address is served from: /outlet/transfers becomes /store/transfers, /outlet/dashboard becomes /dashboard. */
export function toStorePath(path: string): string {
  if (!isOutletPath(path)) return path;
  const rest = path.slice("/outlet".length) || "/dashboard";
  return under(rest, "/dashboard") ? rest : `/store${rest}`;
}

/** The address of the same page in the other section (used when the person is working at the other kind of location). */
export function inSection(path: string, section: WorkSection): string {
  return section === "outlet" ? toOutletPath(toStorePath(path)) : toStorePath(path);
}

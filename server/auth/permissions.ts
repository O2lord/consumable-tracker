// Roles and what they may do (architecture section 12). No I/O, so it is easy to unit-test.
//
// What each role may do lives in the database (consumables.roles), so an admin can edit roles and add
// new ones. The five roles below are the built-in defaults: they seed the table, they are what the
// checks fall back to when a role has not been loaded from the database (unit tests, scripts), and the
// locked Admin role always takes its permissions from here, so no one can lock themselves out.
//
// How the checks learn about a role: whenever a session is loaded, session.ts calls registerRole()
// with that role's current permissions. can() then reads the registry. The registry sits on globalThis
// because Next.js can load this file more than once (page, route handler, server action) and every copy
// must see the same data. Unknown roles get nothing, so a mistake fails closed.

import type { BuiltInRole } from "../domain/types";

export const PERMISSIONS = [
  "view_dashboard",
  // the dashboard across every location; without it the dashboard shows only the location the person is working at
  "dashboard_all_locations",
  // see deliveries, cartons, packs and batches already received (read-only); stock_in records new ones
  "view_stock_in",
  "stock_in",
  // see the outgoing transfers and open one, read-only; dispatch builds and sends them
  "view_transfers",
  "dispatch",
  // cancel a draft transfer; dispatch builds and sends one
  "cancel_transfer",
  "view_store_reports",
  // open transfer discrepancies, with the exact missing serials
  "view_discrepancies",
  // who dispatched, received and closed a transfer that has a discrepancy
  "view_discrepancy_people",
  // read-only barcode lookup (store and point of distribution)
  "check_labels",
  // point of distribution (own location)
  "receive",
  "issue",
  // end-of-day entry of what the lab used at the bench, with no patient (Used for test)
  "record_usage",
  // turn stock held at the lab into another item, by a fixed recipe (Lab > Conversion)
  "record_conversion",
  // type the results of the lab's paper result books, one worksheet per test (Lab > Worksheets); view_worksheets is the read-only look
  "view_worksheets",
  "record_results",
  // see the lab's own day at the location they work at (Lab > Lab dashboard)
  "view_lab_dashboard",
  // send bottles on to another location, confirm receipt and answer return requests (the hand-offs)
  "manage_handoffs",
  // see the Return page read-only; return is the right to return bottles
  "view_returns",
  "return",
  "void",
  "view_location_stock",
  // count the bulk stock at their own location and post the variance (C7)
  "count_stock",
  // stock requests: a lab asks the store (own location), the store reviews them; view_requests is the read-only look
  "view_requests",
  "create_request",
  "review_requests",
  // supervision
  "resolve_discrepancy",
  "approve_override",
  "view_reports",
  // open the Issue and Collection registers (patient names are on screen, so this is not open to every role)
  "view_registers",
  // work at every location, not only the person's home location
  "work_any_location",
  // administration
  // see the accounts, roles and locations read-only; the manage permission adds, edits and switches them off
  "view_users",
  "manage_users",
  "view_roles",
  "manage_roles",
  "view_locations",
  "manage_locations",
  // see the item types read-only; manage_item_types adds, edits and switches them off
  "view_item_types",
  "manage_item_types",
  // target and minimum stock per location (C7); view_par_levels is the read-only look
  "view_par_levels",
  "manage_par_levels",
  "view_policies",
  "manage_policies",
  // see the test catalog read-only; manage_test_catalog adds, edits and switches tests off
  "view_test_catalog",
  "manage_test_catalog",
  "view_void_reasons",
  "manage_void_reasons",
  "manage_imports",
  // choose the pictures shown on the sign-in page (Admin > Login pictures)
  "manage_login_pictures",
  // --- menu access: what a person sees in the sidebar, and may open ---
  // These only ever hide things. A page still needs the permission for what it does (dispatch, issue, and so on), so a
  // menu permission never gives a person an action they did not have. A section turns a whole sidebar section on or off;
  // a page turns one entry on or off inside it. Both must be ticked for an entry to show.
  "section_store",
  "section_outlet",
  "section_lab",
  "section_reports",
  "section_admin",
  "page_dashboard",
  "page_stock_in",
  "page_transfers",
  "page_requests",
  "page_receive",
  "page_stock",
  "page_label_check",
  "page_lab_dashboard",
  "page_lab_transfers",
  "page_lab_stock",
  "page_lab_label_check",
  "page_issue",
  "page_used_for_test",
  "page_return",
  "page_void",
  "page_conversion",
  "page_worksheets",
  "page_registers",
  "page_item_types",
  "page_test_catalog",
  "page_discrepancies",
  "page_outstanding",
  "page_expiring_stock",
  "page_count_variances",
  "page_reconciliation",
  "page_exceptions",
  "page_orphan_issues",
  "page_bottle_history",
  "page_overview",
  "page_users",
  "page_roles",
  "page_locations",
  "page_target_stock",
  "page_void_reasons",
  "page_issue_policies",
  "page_imports",
  "page_login_pictures",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export function isPermission(value: string): value is Permission {
  return (PERMISSIONS as readonly string[]).includes(value);
}

/** Every menu permission (sections and pages). The built-in roles hold all of them, so what they see is set by what they may do. */
export const MENU_PERMISSIONS: readonly Permission[] = PERMISSIONS.filter((p) => p.startsWith("section_") || p.startsWith("page_"));

// --- how the permissions are laid out on the Roles screen ---------------------------------------------
//
// Modelled on the staff portal's role screen: a module per sidebar section (with a tick that shows or hides the whole
// section), and inside it one card per page (subsection). A card starts with "Open the ... subsection", which is the page's
// menu tick, followed by what the page lets a person see and do. Each card has a select-all tick in its header.
// Every permission appears exactly once (a unit test checks it).

export interface PermissionItem {
  permission: Permission;
  label: string;
  hint?: string;
  /**
   * Ticking this on the Roles screen also ticks these, and unticking one of them unticks this. It is a convenience of the
   * screen only: the checks (can, navFor) never imply anything, so a menu tick still never grants an action.
   */
  also?: readonly Permission[];
}

export interface PermissionCard {
  /** The page (subsection) the card is about. */
  title: string;
  items: readonly PermissionItem[];
}

export interface PermissionModule {
  title: string;
  /** The tick that shows or hides this whole sidebar section. Left out for a module that is not a sidebar section. */
  section?: Permission;
  /** One line under the module title. */
  intro?: string;
  cards: readonly PermissionCard[];
}

function openPage(permission: Permission, page: string, also?: readonly Permission[], hint?: string): PermissionItem {
  return { permission, label: `Open the ${page} subsection.`, ...(hint ? { hint } : {}), ...(also ? { also } : {}) };
}

export const PERMISSION_MODULES: readonly PermissionModule[] = [
  {
    title: "General",
    cards: [
      {
        title: "Access",
        items: [
          {
            permission: "work_any_location",
            label: "Work at any location.",
            hint: "Without this, the person only works at their own home location",
          },
        ],
      },
    ],
  },
  {
    title: "Store",
    section: "section_store",
    intro: "Shown when the person is working at a store. At an outlet these pages sit in the Outlet section instead.",
    cards: [
      {
        title: "Dashboard",
        items: [
          openPage("page_dashboard", "Dashboard", ["view_dashboard"]),
          { permission: "view_dashboard", label: "See the dashboard for the location they are working at." },
          {
            permission: "dashboard_all_locations",
            label: "See the dashboard for every location.",
            hint: "Without this, the dashboard shows only the location the person is working at. It also opens Admin > Overview.",
            also: ["view_dashboard"],
          },
        ],
      },
      {
        title: "Stock in",
        items: [
          openPage("page_stock_in", "Stock in", ["view_stock_in"]),
          {
            permission: "view_stock_in",
            label: "View the deliveries, cartons, packs and batches that were received.",
            hint: "Read-only",
          },
          {
            permission: "stock_in",
            label: "Receive a delivery into the store.",
            hint: "Records the stock and makes its delivery, carton and pack labels",
            also: ["view_stock_in"],
          },
        ],
      },
      {
        title: "Transfers",
        items: [
          openPage("page_transfers", "Transfers", undefined, "The page shows only the tabs (Requests, Outgoing, Incoming) the role has permission for"),
          {
            permission: "view_transfers",
            label: "View outgoing transfers and open one.",
            hint: "Read-only: the Outgoing tab and each transfer's items, route and timeline",
          },
          {
            permission: "dispatch",
            label: "Start transfers, scan stock into them and dispatch them from the store.",
            also: ["view_transfers"],
          },
          { permission: "cancel_transfer", label: "Cancel a draft transfer.", hint: "Scanned items are released", also: ["dispatch"] },
        ],
      },
      {
        title: "Requests",
        items: [
          openPage("page_requests", "Requests", ["view_requests"], "A tab on the Transfers page"),
          { permission: "view_requests", label: "View stock requests.", hint: "Read-only" },
          {
            permission: "create_request",
            label: "Create, edit, send and cancel stock requests for their location.",
            also: ["view_requests"],
          },
          {
            permission: "review_requests",
            label: "Approve and reject stock requests, close request lines and send what was approved.",
            also: ["view_requests"],
          },
        ],
      },
      {
        title: "Receive",
        items: [
          openPage("page_receive", "Receive", undefined, "The Incoming tab on the Transfers page"),
          { permission: "receive", label: "Scan and receive transfers sent to their location, count quantities and close the receipt." },
        ],
      },
      {
        title: "Stock",
        items: [
          openPage("page_stock", "Stock", undefined, "The page shows only the tabs (Stock, Stock count) the role has permission for"),
          { permission: "view_location_stock", label: "See the serialized and bulk stock at their location." },
          { permission: "count_stock", label: "Count the bulk stock at their location and post the variance." },
        ],
      },
      {
        title: "Label check",
        items: [
          openPage("page_label_check", "Label check", ["check_labels"]),
          { permission: "check_labels", label: "Look up a barcode label.", hint: "Read-only" },
        ],
      },
    ],
  },
  {
    title: "Outlet",
    section: "section_outlet",
    intro: "Shown when the person is working at an outlet (lab, ward, theatre). At a store, Usage and Registers sit in the Lab section instead.",
    cards: [
      {
        title: "Issue",
        items: [
          openPage("page_issue", "Usage: Issue"),
          { permission: "issue", label: "Issue bottles for tests." },
          { permission: "approve_override", label: "Approve overrides.", hint: "Issue a bottle that does not match the test" },
        ],
      },
      {
        title: "Used for test",
        items: [
          openPage("page_used_for_test", "Usage: Used for test"),
          {
            permission: "record_usage",
            label: "Record lab usage.",
            hint: "End-of-day entry of what the lab used at the bench, with no patient",
          },
        ],
      },
      {
        title: "Return",
        items: [
          openPage("page_return", "Usage: Return", ["view_returns"]),
          { permission: "view_returns", label: "View the Return page.", hint: "Read-only" },
          {
            permission: "return",
            label: "Return bottles.",
            also: ["view_returns"],
          },
          {
            permission: "manage_handoffs",
            label: "Send bottles on to another location, confirm receipt and answer return requests.",
            hint: "The hand-offs shown on the Lab dashboard, the Registers and the Worksheets",
          },
        ],
      },
      {
        title: "Void",
        items: [
          openPage("page_void", "Usage: Void"),
          { permission: "void", label: "Void bottles.", hint: "Also voids a lab conversion or a lab result made by mistake" },
        ],
      },
      {
        title: "Registers",
        items: [
          openPage("page_registers", "Registers"),
          {
            permission: "view_registers",
            label: "See the Issue and Collection registers.",
            hint: "They show patient names",
          },
        ],
      },
    ],
  },
  {
    title: "Lab",
    section: "section_lab",
    intro: "At a store, Usage and Registers also sit here (see Outlet).",
    cards: [
      {
        title: "Lab dashboard",
        items: [
          openPage("page_lab_dashboard", "Lab dashboard", ["view_lab_dashboard"]),
          {
            permission: "view_lab_dashboard",
            label: "See the lab's own day.",
            hint: "What was issued, collected and tested at the location the person is working at",
          },
        ],
      },
      {
        title: "Transfers",
        items: [
          openPage(
            "page_lab_transfers",
            "Transfers",
            undefined,
            "The Transfers page opened from the Lab section: receive and request, with no Start transfer button. It shows only the tabs the role has permission for (see Store > Transfers)",
          ),
        ],
      },
      {
        title: "Stock",
        items: [
          openPage(
            "page_lab_stock",
            "Stock",
            undefined,
            "The Stock page opened from the Lab section (the same page as Store > Stock). It shows only the tabs (Stock, Stock count) the role has permission for",
          ),
        ],
      },
      {
        title: "Label check",
        items: [
          openPage("page_lab_label_check", "Label check", ["check_labels"], "The Label check page opened from the Lab section (the same page as Store > Label check)"),
          { permission: "check_labels", label: "Look up a barcode label.", hint: "Read-only" },
        ],
      },
      {
        title: "Conversion",
        items: [
          openPage("page_conversion", "Conversion"),
          {
            permission: "record_conversion",
            label: "Record lab conversions.",
            hint: "Turn stock held at the lab into another item, such as diluting formalin",
          },
        ],
      },
      {
        title: "Worksheets",
        items: [
          openPage("page_worksheets", "Worksheets", ["view_worksheets"]),
          { permission: "view_worksheets", label: "View the lab worksheets and each day's results.", hint: "Read-only" },
          {
            permission: "record_results",
            also: ["view_worksheets"],
            label: "Enter lab results.",
            hint: "Type results into the lab worksheets, the paper result books",
          },
        ],
      },
      {
        title: "Item types",
        items: [
          openPage("page_item_types", "Item types", ["view_item_types"]),
          { permission: "view_item_types", label: "View item types.", hint: "Read-only" },
          {
            permission: "manage_item_types",
            label: "Manage item types.",
            hint: "Add, edit and switch off item types",
            also: ["view_item_types"],
          },
        ],
      },
      {
        title: "Test catalog",
        items: [
          openPage("page_test_catalog", "Test catalog", ["view_test_catalog"]),
          { permission: "view_test_catalog", label: "View the test catalog.", hint: "Read-only" },
          {
            permission: "manage_test_catalog",
            label: "Manage the test catalog.",
            hint: "Also creates and titles worksheets",
            also: ["view_test_catalog"],
          },
        ],
      },
    ],
  },
  {
    title: "Reports",
    section: "section_reports",
    cards: [
      {
        title: "All reports",
        items: [
          {
            permission: "view_reports",
            label: "See the report data.",
            hint: "The numbers behind every report page below, the dashboard charts and the exports",
          },
          { permission: "view_store_reports", label: "See the store activity feed." },
        ],
      },
      {
        title: "Discrepancies",
        items: [
          openPage("page_discrepancies", "Discrepancies", ["view_discrepancies"]),
          { permission: "view_discrepancies", label: "See transfer discrepancies." },
          {
            permission: "view_discrepancy_people",
            label: "See who was involved in a discrepancy.",
            hint: "Who dispatched, received and closed the transfer",
            also: ["view_discrepancies"],
          },
          { permission: "resolve_discrepancy", label: "Resolve discrepancies.", also: ["view_discrepancies"] },
        ],
      },
      { title: "Outstanding", items: [openPage("page_outstanding", "Outstanding", ["view_reports"])] },
      { title: "Expiring stock", items: [openPage("page_expiring_stock", "Expiring stock", ["view_reports"])] },
      { title: "Count variances", items: [openPage("page_count_variances", "Count variances", ["view_reports"])] },
      { title: "Reconciliation", items: [openPage("page_reconciliation", "Reconciliation", ["view_reports"])] },
      { title: "Exceptions", items: [openPage("page_exceptions", "Exceptions", ["view_reports"])] },
      { title: "Orphan issues", items: [openPage("page_orphan_issues", "Orphan issues", ["view_reports"])] },
      { title: "Bottle history", items: [openPage("page_bottle_history", "Bottle history", ["view_reports"])] },
    ],
  },
  {
    title: "Admin",
    section: "section_admin",
    cards: [
      {
        title: "Overview",
        items: [
          openPage(
            "page_overview",
            "Overview",
            undefined,
            "Also needs \"See the dashboard for every location\" (Store / Dashboard) to show anything",
          ),
        ],
      },
      {
        title: "Users",
        items: [
          openPage("page_users", "Users", ["view_users"]),
          { permission: "view_users", label: "View users.", hint: "Read-only" },
          { permission: "manage_users", label: "Manage users.", also: ["view_users"] },
        ],
      },
      {
        title: "Roles",
        items: [
          openPage("page_roles", "Roles", ["view_roles"]),
          { permission: "view_roles", label: "View roles.", hint: "Read-only" },
          { permission: "manage_roles", label: "Manage roles.", also: ["view_roles"] },
        ],
      },
      {
        title: "Locations",
        items: [
          openPage("page_locations", "Locations", ["view_locations"]),
          { permission: "view_locations", label: "View locations.", hint: "Read-only" },
          { permission: "manage_locations", label: "Manage locations.", also: ["view_locations"] },
        ],
      },
      {
        title: "Target stock",
        items: [
          openPage("page_target_stock", "Target stock", ["view_par_levels"]),
          { permission: "view_par_levels", label: "View target stock levels.", hint: "Read-only" },
          {
            permission: "manage_par_levels",
            label: "Manage target stock levels.",
            hint: "Target and minimum per location",
            also: ["view_par_levels"],
          },
        ],
      },
      {
        title: "Void reasons",
        items: [
          openPage("page_void_reasons", "Void reasons", ["view_void_reasons"]),
          { permission: "view_void_reasons", label: "View void reasons.", hint: "Read-only" },
          { permission: "manage_void_reasons", label: "Manage void reasons.", also: ["view_void_reasons"] },
        ],
      },
      {
        title: "Issue policies",
        items: [
          openPage("page_issue_policies", "Issue policies", ["view_policies"]),
          { permission: "view_policies", label: "View issue policies.", hint: "Read-only" },
          { permission: "manage_policies", label: "Manage issue policies.", also: ["view_policies"] },
        ],
      },
      {
        title: "Imports",
        items: [
          openPage("page_imports", "Imports", ["manage_imports"]),
          { permission: "manage_imports", label: "Manage imports." },
        ],
      },
      {
        title: "Login pictures",
        items: [
          openPage("page_login_pictures", "Login pictures", ["manage_login_pictures"]),
          {
            permission: "manage_login_pictures",
            label: "Manage login pictures.",
            hint: "Upload, remove and switch off the pictures on the sign-in page",
          },
        ],
      },
    ],
  },
];

/** The same permissions as flat groups (the section tick, then one group per card), for the Profile page. */
export const PERMISSION_GROUPS: readonly {
  title: string;
  items: readonly { permission: Permission; label: string; hint?: string }[];
}[] = PERMISSION_MODULES.flatMap((m) => [
  ...(m.section ? [{ title: m.title, items: [{ permission: m.section, label: `See the ${m.title} section` }] }] : []),
  ...m.cards.map((c) => ({ title: m.title === c.title ? m.title : `${m.title}: ${c.title}`, items: c.items })),
]);

const STORE_KEEPER: readonly Permission[] = [
  ...MENU_PERMISSIONS,
  "view_dashboard",
  "dashboard_all_locations",
  "view_stock_in",
  "stock_in",
  "view_transfers",
  "dispatch",
  "cancel_transfer",
  "view_store_reports",
  "view_discrepancies",
  "check_labels",
  "view_requests",
  "review_requests",
  "count_stock",
];

const DISTRIBUTOR: readonly Permission[] = [
  ...MENU_PERMISSIONS,
  "view_dashboard",
  "receive",
  "issue",
  "record_usage",
  "record_conversion",
  "record_results",
  "view_worksheets",
  "view_lab_dashboard",
  "manage_handoffs",
  "view_returns",
  "return",
  "void",
  "view_location_stock",
  "check_labels",
  "view_requests",
  "create_request",
  "count_stock",
];

/** The Admin role can do everything, so one account can test every screen and action. */
export const ADMIN_PERMISSIONS: readonly Permission[] = [...PERMISSIONS];

export interface DefaultRole {
  code: BuiltInRole;
  name: string;
  description: string;
  permissions: readonly Permission[];
  /** A locked role keeps its permissions from this file and cannot be deleted. */
  locked: boolean;
}

/** Seeds consumables.roles (the SQL migration repeats these lists) and is the fallback for the checks. */
export const DEFAULT_ROLES: readonly DefaultRole[] = [
  {
    code: "STORE_KEEPER",
    name: "Store keeper",
    description: "Receives deliveries into the store, dispatches to the labs and answers their stock requests.",
    permissions: STORE_KEEPER,
    locked: false,
  },
  {
    code: "DISTRIBUTOR",
    name: "Distributor",
    description: "Works at one location: receives, issues, returns and voids bottles, and requests stock.",
    permissions: DISTRIBUTOR,
    locked: false,
  },
  {
    code: "SUPERVISOR",
    name: "Supervisor",
    description: "Everything the store keeper and distributor can do, at any location, plus overrides, resolving discrepancies and all reports.",
    permissions: [...STORE_KEEPER, ...DISTRIBUTOR, "view_discrepancy_people", "resolve_discrepancy", "approve_override", "view_reports", "view_registers", "work_any_location", "view_par_levels", "manage_par_levels"],
    locked: false,
  },
  {
    code: "AUDITOR",
    name: "Auditor",
    description: "Read-only: dashboard, reports and discrepancies.",
    permissions: [...MENU_PERMISSIONS, "view_dashboard", "dashboard_all_locations", "view_reports", "view_requests", "view_discrepancies", "view_discrepancy_people"],
    locked: false,
  },
  {
    code: "ADMIN",
    name: "Admin",
    description: "Does everything: every screen and every action, including overrides and resolving discrepancies, at any location. Cannot be changed or deleted, so there is always someone who can manage the system.",
    permissions: ADMIN_PERMISSIONS,
    locked: true,
  },
];

/** The built-in permission sets, by role code. */
export const ROLE_PERMISSIONS: Record<BuiltInRole, ReadonlySet<Permission>> = Object.fromEntries(
  DEFAULT_ROLES.map((r) => [r.code, new Set<Permission>(r.permissions)]),
) as unknown as Record<BuiltInRole, ReadonlySet<Permission>>;

// --- the registry --------------------------------------------------------------------------------

const REGISTRY_KEY = Symbol.for("consumables.roleRegistry");
type Registry = Map<string, ReadonlySet<Permission>>;

function registry(): Registry {
  const g = globalThis as unknown as Record<symbol, Registry | undefined>;
  return (g[REGISTRY_KEY] ??= new Map());
}

/** Records what a role may do right now. Unknown permission names are ignored. */
export function registerRole(code: string, permissions: readonly string[]): void {
  registry().set(code, new Set(permissions.filter(isPermission)));
}

function permissionsOf(code: string): ReadonlySet<Permission> | undefined {
  return registry().get(code) ?? ROLE_PERMISSIONS[code as BuiltInRole];
}

/** Forgets what was registered, so the built-in defaults apply again. For tests. */
export function resetRoleRegistry(): void {
  registry().clear();
}

export function can(role: string, permission: Permission): boolean {
  return permissionsOf(role)?.has(permission) ?? false;
}

/** Supervisors and admins may work at any location; everyone else only at their own. */
export function canWorkAtAnyLocation(role: string): boolean {
  return can(role, "work_any_location");
}

/**
 * True for staff who receive or issue at one location but neither dispatch from the store nor work
 * anywhere: the built-in Distributor. They only see transfers and bottles at their own location.
 */
export function worksAtOwnLocationOnly(role: string): boolean {
  return (
    (can(role, "receive") || can(role, "issue") || can(role, "return")) &&
    !can(role, "dispatch") &&
    !canWorkAtAnyLocation(role)
  );
}

export interface NavItem {
  label: string;
  href: string;
  /** One permission, or a list where holding any one of them shows the link. */
  permission: Permission | readonly Permission[];
}

// Pages that do not exist yet still appear once built; until then the link would 404,
// so only list routes that exist. Add entries here as each screen lands.
export const NAV_ITEMS: readonly NavItem[] = [
  { label: "Dashboard", href: "/dashboard", permission: "view_dashboard" },
  { label: "Stock in", href: "/store/stock-in", permission: "view_stock_in" },
  { label: "Transfers", href: "/store/transfers", permission: ["view_transfers", "dispatch"] },
  // Same rule as requireRequestsAccess(): anyone who may view requests (labs and the store hold it alongside their own permissions).
  { label: "Requests", href: "/store/requests", permission: "view_requests" },
  { label: "Receive", href: "/store/receive", permission: "receive" },
  // The lab's own day: what was issued, collected and tested at the location the person is working at.
  { label: "Lab dashboard", href: "/lab/dashboard", permission: "view_lab_dashboard" },
  // The lab's Transfers: requests and receiving, no Start transfer (see app/(app)/lab/transfers). Anyone who may use one of the
  // three jobs the Transfers page gathers (send, ask, receive) sees it; the page itself shows only what the role may do.
  { label: "Transfers", href: "/lab/transfers", permission: ["view_transfers", "dispatch", "view_requests", "receive"] },
  { label: "Issue", href: "/lab/usage/issue", permission: "issue" },
  { label: "Used for test", href: "/lab/usage/used", permission: "record_usage" },
  { label: "Return", href: "/lab/usage/return", permission: ["view_returns", "return"] },
  // The same Stock page, opened from the Lab section.
  { label: "Stock", href: "/lab/stock", permission: ["view_location_stock", "count_stock"] },
  { label: "Stock", href: "/store/stock", permission: ["view_location_stock", "count_stock"] },
  { label: "Void", href: "/lab/usage/void", permission: "void" },
  { label: "Conversion", href: "/lab/conversion", permission: "record_conversion" },
  { label: "Worksheets", href: "/lab/worksheets", permission: ["view_worksheets", "record_results"] },
  { label: "Discrepancies", href: "/reports/discrepancies", permission: "view_discrepancies" },
  { label: "Outstanding", href: "/reports/outstanding", permission: "view_reports" },
  { label: "Expiring stock", href: "/reports/expiring", permission: "view_reports" },
  { label: "Count variances", href: "/reports/stock-counts", permission: "view_reports" },
  { label: "Reconciliation", href: "/reports/reconciliation", permission: "view_reports" },
  { label: "Exceptions", href: "/reports/exceptions", permission: "view_reports" },
  { label: "Orphan issues", href: "/reports/orphans", permission: "view_reports" },
  { label: "Bottle history", href: "/reports/bottle", permission: "view_reports" },
  // Names are on screen here, so this has its own permission (Supervisor and Admin by default; set per role in Admin > Roles).
  { label: "Registers", href: "/lab/registers", permission: "view_registers" },
  // The same Label check page, opened from the Lab section.
  { label: "Label check", href: "/lab/label-check", permission: "check_labels" },
  { label: "Label check", href: "/store/label-check", permission: "check_labels" },
  // The dashboard across every location. The location dashboard (above) is the same cards for one location.
  { label: "Overview", href: "/admin/overview", permission: "dashboard_all_locations" },
  { label: "Users", href: "/admin/users", permission: ["view_users", "manage_users"] },
  { label: "Roles", href: "/admin/roles", permission: ["view_roles", "manage_roles"] },
  { label: "Locations", href: "/admin/locations", permission: ["view_locations", "manage_locations"] },
  { label: "Item types", href: "/lab/item-types", permission: ["view_item_types", "manage_item_types"] },
  { label: "Target stock", href: "/admin/par-levels", permission: ["view_par_levels", "manage_par_levels"] },
  { label: "Void reasons", href: "/admin/void-reasons", permission: ["view_void_reasons", "manage_void_reasons"] },
  { label: "Test catalog", href: "/lab/test-catalog", permission: ["view_test_catalog", "manage_test_catalog"] },
  { label: "Issue policies", href: "/admin/issue-policies", permission: ["view_policies", "manage_policies"] },
  { label: "Imports", href: "/admin/imports", permission: "manage_imports" },
  { label: "Login pictures", href: "/admin/login-pictures", permission: "manage_login_pictures" },
];

// --- menu access ----------------------------------------------------------------------------------

/** The sidebar sections. Store and Outlet are one place in the sidebar, named after where the person is working. */
export type MenuSection = "store" | "outlet" | "lab" | "reports" | "admin";

const SECTION_PERMISSION: Record<MenuSection, Permission> = {
  store: "section_store",
  outlet: "section_outlet",
  lab: "section_lab",
  reports: "section_reports",
  admin: "section_admin",
};

/** The page (sub-section) permission for each sidebar link. */
const PAGE_PERMISSION: Record<string, Permission> = {
  "/dashboard": "page_dashboard",
  "/store/stock-in": "page_stock_in",
  "/store/transfers": "page_transfers",
  "/store/requests": "page_requests",
  "/store/receive": "page_receive",
  "/store/stock": "page_stock",
  "/store/label-check": "page_label_check",
  "/lab/dashboard": "page_lab_dashboard",
  "/lab/transfers": "page_lab_transfers",
  "/lab/stock": "page_lab_stock",
  "/lab/label-check": "page_lab_label_check",
  "/lab/usage/issue": "page_issue",
  "/lab/usage/used": "page_used_for_test",
  "/lab/usage/return": "page_return",
  "/lab/usage/void": "page_void",
  "/lab/conversion": "page_conversion",
  "/lab/worksheets": "page_worksheets",
  "/lab/registers": "page_registers",
  "/lab/item-types": "page_item_types",
  "/lab/test-catalog": "page_test_catalog",
  "/reports/discrepancies": "page_discrepancies",
  "/reports/outstanding": "page_outstanding",
  "/reports/expiring": "page_expiring_stock",
  "/reports/stock-counts": "page_count_variances",
  "/reports/reconciliation": "page_reconciliation",
  "/reports/exceptions": "page_exceptions",
  "/reports/orphans": "page_orphan_issues",
  "/reports/bottle": "page_bottle_history",
  "/admin/overview": "page_overview",
  "/admin/users": "page_users",
  "/admin/roles": "page_roles",
  "/admin/locations": "page_locations",
  "/admin/par-levels": "page_target_stock",
  "/admin/void-reasons": "page_void_reasons",
  "/admin/issue-policies": "page_issue_policies",
  "/admin/imports": "page_imports",
  "/admin/login-pictures": "page_login_pictures",
};

/** Lab screens that move into the Outlet section when the person is working at an outlet. */
const OUTLET_OWNED_PREFIXES = ["/lab/usage", "/lab/registers"];

const under = (href: string, prefix: string) => href === prefix || href.startsWith(`${prefix}/`);

/** Which sidebar section a link sits in. At an outlet, Usage and Registers move from Lab into Outlet. */
export function menuSectionOf(href: string, atOutlet = false): MenuSection {
  if (under(href, "/dashboard") || under(href, "/store")) return atOutlet ? "outlet" : "store";
  if (atOutlet && OUTLET_OWNED_PREFIXES.some((p) => under(href, p))) return "outlet";
  if (under(href, "/lab")) return "lab";
  if (under(href, "/reports")) return "reports";
  return "admin";
}

/** The link a page address belongs to (the longest match), or undefined for a page that is not in the sidebar. */
export function navItemForPath(path: string): NavItem | undefined {
  let best: NavItem | undefined;
  for (const item of NAV_ITEMS) {
    if (under(path, item.href) && (!best || item.href.length > best.href.length)) best = item;
  }
  return best;
}

/**
 * Whether the role's menu settings let it see this link: its section and its page must both be ticked. This does not
 * look at what the page does; navFor() and each page check that separately.
 */
export function canSeeMenu(role: string, item: NavItem, atOutlet = false): boolean {
  const page = PAGE_PERMISSION[item.href];
  return (page === undefined || can(role, page)) && can(role, SECTION_PERMISSION[menuSectionOf(item.href, atOutlet)]);
}

/** Whether the role may open a page address. Pages that are not in the sidebar (their own checks apply) are open here. */
export function canOpenPath(role: string, path: string, atOutlet = false): boolean {
  const item = navItemForPath(path);
  if (!item) return true;
  // Someone who may work at any location sees both the Store and Outlet views of the sidebar (see sidebarFor), so a page
  // is open when either view shows it, whichever kind of location they are working at.
  if (canWorkAtAnyLocation(role)) return canSeeMenu(role, item, false) || canSeeMenu(role, item, true);
  return canSeeMenu(role, item, atOutlet);
}

/** The links a role sees: what it may do, narrowed by its menu settings. `atOutlet` is true when working at a non-store location. */
export function navFor(role: string, options: { atOutlet?: boolean } = {}): NavItem[] {
  return NAV_ITEMS.filter(
    (item) =>
      (typeof item.permission === "string" ? can(role, item.permission) : item.permission.some((p) => can(role, p))) &&
      canSeeMenu(role, item, options.atOutlet ?? false),
  );
}

/** A sidebar link together with the sidebar section it sits in. */
export interface SidebarEntry extends NavItem {
  section: MenuSection;
}

/**
 * The links for the sidebar, each with its section. Most roles see what navFor() gives for where they are working: Store at a
 * store, Outlet at an outlet. A role that may work at any location (supervisor, admin) sees both groups whichever location
 * is chosen, without listing a page twice:
 *   - Store keeps the shared pages (Dashboard, Transfers, Requests, Receive, Stock, Label check) and Stock in. At an outlet
 *     the shared pages move to Outlet, named after where they are working, so Store then holds only Stock in.
 *   - Outlet always holds Usage (Issue, Used for test, Return, Void) and Registers, which stay out of Lab for this role.
 * Each link still needs its section and page ticks in the role's menu settings: either view's ticks are enough.
 */
export function sidebarFor(role: string, options: { atOutlet?: boolean } = {}): SidebarEntry[] {
  const atOutlet = options.atOutlet ?? false;
  // The locked Admin role sees everything it holds, at every location. The shared pages (Dashboard, Transfers, Requests,
  // Receive, Stock, Label check) are listed under both Store and Outlet, so switching location never hides a link.
  // Only other roles are narrowed by where they are working.
  if (role === "ADMIN") {
    const entries: SidebarEntry[] = [];
    for (const item of NAV_ITEMS) {
      if (!navFor(role, { atOutlet: false }).some((i) => i.href === item.href) && !navFor(role, { atOutlet: true }).some((i) => i.href === item.href)) continue;
      if (under(item.href, "/dashboard") || under(item.href, "/store")) {
        entries.push({ ...item, section: "store" });
        if (item.href !== "/store/stock-in") entries.push({ ...item, section: "outlet" });
      } else if (OUTLET_OWNED_PREFIXES.some((p) => under(item.href, p))) {
        entries.push({ ...item, section: "outlet" });
      } else {
        entries.push({ ...item, section: menuSectionOf(item.href, false) });
      }
    }
    return entries;
  }
  if (!canWorkAtAnyLocation(role)) {
    return navFor(role, { atOutlet })
      .filter((i) => !(atOutlet && i.href === "/store/stock-in"))
      .map((i) => ({ ...i, section: menuSectionOf(i.href, atOutlet) }));
  }
  const inStoreView = new Set(navFor(role, { atOutlet: false }).map((i) => i.href));
  const inOutletView = new Set(navFor(role, { atOutlet: true }).map((i) => i.href));
  const entries: SidebarEntry[] = [];
  for (const item of NAV_ITEMS) {
    const store = inStoreView.has(item.href);
    const outlet = inOutletView.has(item.href);
    if (!store && !outlet) continue;
    let section: MenuSection;
    if (OUTLET_OWNED_PREFIXES.some((p) => under(item.href, p)) && outlet) {
      section = "outlet";
    } else if (item.href === "/store/stock-in" && store) {
      section = "store";
    } else if (under(item.href, "/dashboard") || under(item.href, "/store")) {
      // The shared pages follow the location being worked at, falling back to the other view if the role only has that one.
      section = atOutlet ? (outlet ? "outlet" : "store") : store ? "store" : "outlet";
    } else {
      section = menuSectionOf(item.href, false);
    }
    entries.push({ ...item, section });
  }
  return entries;
}

/**
 * Where a person lands after signing in. Oversight roles (they see every location and all reports) start on the Overview;
 * staff who work in a lab (they enter results) and cannot see every location start on the lab dashboard; everyone else
 * starts on the location dashboard.
 */
export function landingPathFor(role: string): string {
  // The first of these the person's menu settings allow; failing that, the first page they can see, then their profile.
  const visible = new Set(navFor(role).map((i) => i.href));
  const preferred: string[] = [];
  if (can(role, "dashboard_all_locations") && can(role, "view_reports")) preferred.push("/admin/overview");
  if (can(role, "record_results") && !can(role, "dashboard_all_locations")) preferred.push("/lab/dashboard");
  preferred.push("/dashboard");
  return preferred.find((p) => visible.has(p)) ?? navFor(role)[0]?.href ?? "/profile";
}

/**
 * What a role sees on the Transfers page, which gathers three jobs: sending stock (outgoing), asking for it (requests) and
 * receiving it (incoming). The same rules the three old pages used, one flag each. All false means no access to the page.
 */
export function transferAccessFor(role: string): { outgoing: boolean; requests: boolean; incoming: boolean } {
  return {
    outgoing: can(role, "dispatch") || can(role, "view_transfers"),
    // Same rule as requireRequestsAccess().
    requests: can(role, "view_requests"),
    incoming: can(role, "receive"),
  };
}

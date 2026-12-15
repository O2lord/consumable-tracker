import { afterEach, describe, expect, it } from "vitest";
import { USER_ROLES } from "@/server/domain/types";
import {
  DEFAULT_ROLES,
  MENU_PERMISSIONS,
  NAV_ITEMS,
  PERMISSIONS,
  PERMISSION_GROUPS,
  PERMISSION_MODULES,
  ROLE_PERMISSIONS,
  can,
  canOpenPath,
  canWorkAtAnyLocation,
  landingPathFor,
  navFor,
  registerRole,
  resetRoleRegistry,
  sidebarFor,
  transferAccessFor,
  worksAtOwnLocationOnly,
} from "@/server/auth/permissions";

describe("permissions", () => {
  it("defines a permission set for every role", () => {
    for (const role of USER_ROLES) expect(ROLE_PERMISSIONS[role]).toBeDefined();
  });

  it("only grants permissions that exist", () => {
    const known = new Set<string>(PERMISSIONS);
    for (const role of USER_ROLES) {
      for (const permission of ROLE_PERMISSIONS[role]) expect(known.has(permission)).toBe(true);
    }
  });

  it("lets the store keeper stock in and dispatch, but not issue", () => {
    expect(can("STORE_KEEPER", "stock_in")).toBe(true);
    expect(can("STORE_KEEPER", "dispatch")).toBe(true);
    expect(can("STORE_KEEPER", "issue")).toBe(false);
  });

  it("lets the distributor receive, issue, return and void, but not stock in", () => {
    for (const p of ["receive", "issue", "return", "void"] as const) expect(can("DISTRIBUTOR", p)).toBe(true);
    expect(can("DISTRIBUTOR", "stock_in")).toBe(false);
  });

  it("gives the supervisor everything the store keeper and distributor have, plus oversight", () => {
    for (const role of ["STORE_KEEPER", "DISTRIBUTOR"] as const) {
      for (const p of ROLE_PERMISSIONS[role]) expect(can("SUPERVISOR", p)).toBe(true);
    }
    for (const p of ["resolve_discrepancy", "approve_override", "view_reports"] as const) {
      expect(can("SUPERVISOR", p)).toBe(true);
    }
    expect(can("SUPERVISOR", "manage_users")).toBe(false);
  });

  it("keeps the auditor read-only", () => {
    expect(can("AUDITOR", "view_reports")).toBe(true);
    for (const p of ["stock_in", "dispatch", "receive", "issue", "return", "void", "resolve_discrepancy"] as const) {
      expect(can("AUDITOR", p)).toBe(false);
    }
  });

  it("splits seeing from doing on the Store pages", () => {
    // Whoever records deliveries can also view them; the distributor and the auditor do neither.
    for (const role of ["STORE_KEEPER", "SUPERVISOR", "ADMIN"] as const) {
      expect(can(role, "stock_in")).toBe(true);
      expect(can(role, "view_stock_in")).toBe(true);
    }
    for (const role of ["DISTRIBUTOR", "AUDITOR"] as const) expect(can(role, "view_stock_in")).toBe(false);
    // Everyone who could open the request pages before still can; the auditor only reads.
    for (const role of ["STORE_KEEPER", "DISTRIBUTOR", "SUPERVISOR", "AUDITOR", "ADMIN"] as const) {
      expect(can(role, "view_requests")).toBe(true);
    }
  });

  it("limits administration to the admin, except target stock which the supervisor also manages", () => {
    // manage_handoffs is lab work, not administration: the distributor and the supervisor hold it (see its own test below).
    const manage = PERMISSIONS.filter((p) => p.startsWith("manage_") && p !== "manage_handoffs");
    expect(manage.length).toBeGreaterThan(0);
    // architecture.md: manage_par_levels is given to SUPERVISOR and ADMIN.
    const supervisorAlso: readonly string[] = ["manage_par_levels"];
    for (const p of manage) {
      expect(can("ADMIN", p)).toBe(true);
      for (const role of USER_ROLES.filter((r) => r !== "ADMIN")) {
        expect(can(role, p)).toBe(role === "SUPERVISOR" && supervisorAlso.includes(p));
      }
    }
  });

  it("gives the lab hand-offs to the distributor, the supervisor and the admin only", () => {
    for (const role of ["DISTRIBUTOR", "SUPERVISOR", "ADMIN"] as const) expect(can(role, "manage_handoffs")).toBe(true);
    for (const role of ["STORE_KEEPER", "AUDITOR"] as const) expect(can(role, "manage_handoffs")).toBe(false);
  });

  it("lets only the distributor create requests and only the store keeper review them", () => {
    expect(can("DISTRIBUTOR", "create_request")).toBe(true);
    expect(can("DISTRIBUTOR", "review_requests")).toBe(false);
    expect(can("STORE_KEEPER", "review_requests")).toBe(true);
    expect(can("STORE_KEEPER", "create_request")).toBe(false);
    expect(can("AUDITOR", "create_request")).toBe(false);
    expect(can("AUDITOR", "review_requests")).toBe(false);
    for (const p of ["create_request", "review_requests"] as const) {
      expect(can("SUPERVISOR", p)).toBe(true);
      expect(can("ADMIN", p)).toBe(true);
    }
  });

  it("keeps the registers, which show patient names, to the supervisor and the admin", () => {
    expect(can("SUPERVISOR", "view_registers")).toBe(true);
    expect(can("ADMIN", "view_registers")).toBe(true);
    for (const role of ["STORE_KEEPER", "DISTRIBUTOR", "AUDITOR"] as const) {
      expect(can(role, "view_registers")).toBe(false);
    }
  });

  it("shows each role only the parts of the Transfers page it may use", () => {
    const all = { outgoing: true, requests: true, incoming: true };
    expect(transferAccessFor("ADMIN")).toEqual(all);
    expect(transferAccessFor("SUPERVISOR")).toEqual(all);
    // A lab asks for stock and receives it, but does not dispatch.
    expect(transferAccessFor("DISTRIBUTOR")).toEqual({ outgoing: false, requests: true, incoming: true });
    // The auditor can only read requests.
    expect(transferAccessFor("AUDITOR")).toEqual({ outgoing: false, requests: true, incoming: false });
    expect(transferAccessFor("NO_SUCH_ROLE")).toEqual({ outgoing: false, requests: false, incoming: false });
  });

  it("shows the dashboard link to every role", () => {
    for (const role of USER_ROLES) expect(navFor(role).map((i) => i.href)).toContain("/dashboard");
  });

  it("lets the admin do everything, including overrides and resolving discrepancies", () => {
    const admin = navFor("ADMIN").map((i) => i.href);
    expect(admin).toEqual(NAV_ITEMS.map((i) => i.href));
    for (const p of PERMISSIONS) expect(can("ADMIN", p)).toBe(true);
  });

  it("lets supervisors and admins work at any location", () => {
    expect(canWorkAtAnyLocation("SUPERVISOR")).toBe(true);
    expect(canWorkAtAnyLocation("ADMIN")).toBe(true);
    for (const role of ["STORE_KEEPER", "DISTRIBUTOR", "AUDITOR"] as const) expect(canWorkAtAnyLocation(role)).toBe(false);
  });

  it("limits only the built-in distributor to their own location", () => {
    expect(worksAtOwnLocationOnly("DISTRIBUTOR")).toBe(true);
    for (const role of ["STORE_KEEPER", "SUPERVISOR", "AUDITOR", "ADMIN"] as const) {
      expect(worksAtOwnLocationOnly(role)).toBe(false);
    }
  });
});

describe("editable roles", () => {
  afterEach(() => resetRoleRegistry());

  it("lists every permission on the Roles screen, once, except the ones two pages deliberately share", () => {
    // check_labels is shown in both the Store and the Lab Label check cards (the same page, opened from either section).
    const sharedByTwoCards = ["check_labels"];
    const expected = [...PERMISSIONS, ...sharedByTwoCards].sort();
    const shown = PERMISSION_GROUPS.flatMap((g) => g.items.map((i) => i.permission));
    expect([...shown].sort()).toEqual(expected);
    // The cards the picker draws hold the same permissions, plus each module's section tick.
    const inCards = PERMISSION_MODULES.flatMap((m) => m.cards.flatMap((c) => c.items.map((i) => i.permission)));
    const sections = PERMISSION_MODULES.flatMap((m) => (m.section ? [m.section] : []));
    expect([...inCards, ...sections].sort()).toEqual(expected);
    // Nothing else is listed twice, and everything is listed at least once.
    const counts = new Map<string, number>();
    for (const p of inCards) counts.set(p, (counts.get(p) ?? 0) + 1);
    for (const [p, n] of counts) expect(n).toBe(sharedByTwoCards.includes(p) ? 2 : 1);
  });

  it("only makes a permission select ones that exist, in the same module", () => {
    // A permission can sit in more than one module (check_labels is in Store and Lab), so keep every module it appears in.
    const where = new Map<string, Set<string>>();
    for (const m of PERMISSION_MODULES) {
      for (const c of m.cards) for (const i of c.items) where.set(i.permission, (where.get(i.permission) ?? new Set()).add(m.title));
    }
    for (const m of PERMISSION_MODULES) {
      for (const c of m.cards) {
        for (const i of c.items) {
          for (const also of i.also ?? []) {
            expect(where.get(also)?.has(m.title)).toBe(true);
            expect(also).not.toBe(i.permission);
          }
        }
      }
    }
  });

  it("starts each Store card with the page's own menu tick", () => {
    const store = PERMISSION_MODULES.find((m) => m.title === "Store");
    expect(store?.section).toBe("section_store");
    expect(store?.cards.length).toBeGreaterThan(0);
    for (const card of store?.cards ?? []) expect(card.items[0]?.permission.startsWith("page_")).toBe(true);
  });

  it("starts each Outlet and Lab card with the page's own menu tick", () => {
    for (const title of ["Outlet", "Lab"]) {
      const mod = PERMISSION_MODULES.find((m) => m.title === title);
      expect(mod?.cards.length).toBeGreaterThan(0);
      for (const card of mod?.cards ?? []) expect(card.items[0]?.permission.startsWith("page_")).toBe(true);
    }
  });

  it("gives every Reports and Admin page its own card that starts with its menu tick", () => {
    for (const title of ["Reports", "Admin"]) {
      const mod = PERMISSION_MODULES.find((m) => m.title === title);
      expect(mod?.section).toBe(title === "Reports" ? "section_reports" : "section_admin");
      // The Reports module opens with a card for the data permissions every report page shares.
      const pages = (mod?.cards ?? []).filter((c) => c.title !== "All reports");
      expect(pages.length).toBeGreaterThan(0);
      for (const card of pages) expect(card.items[0]?.permission.startsWith("page_")).toBe(true);
    }
  });

  it("splits cancelling a transfer and the hand-offs from dispatching and returning", () => {
    for (const role of ["STORE_KEEPER", "SUPERVISOR", "ADMIN"] as const) expect(can(role, "cancel_transfer")).toBe(true);
    for (const role of ["DISTRIBUTOR", "AUDITOR"] as const) expect(can(role, "cancel_transfer")).toBe(false);
    for (const role of ["DISTRIBUTOR", "SUPERVISOR", "ADMIN"] as const) expect(can(role, "manage_handoffs")).toBe(true);
    for (const role of ["STORE_KEEPER", "AUDITOR"] as const) expect(can(role, "manage_handoffs")).toBe(false);
  });

  it("opens the lab dashboard with its own permission, which the built-in lab roles hold", () => {
    expect(can("DISTRIBUTOR", "view_lab_dashboard")).toBe(true);
    expect(can("SUPERVISOR", "view_lab_dashboard")).toBe(true);
    expect(can("AUDITOR", "view_lab_dashboard")).toBe(false);
    registerRole("RESULTS_ONLY", [...MENU_PERMISSIONS, "view_dashboard", "record_results"]);
    expect(navFor("RESULTS_ONLY").map((i) => i.href)).not.toContain("/lab/dashboard");
  });

  it("splits viewing from doing on the transfer, return, worksheet, item type and test catalog pages", () => {
    // Whoever could do these before can still see them: the built-in roles that hold the action hold the view too.
    const pairs = [
      ["view_transfers", "dispatch"],
      ["view_returns", "return"],
      ["view_worksheets", "record_results"],
      ["view_item_types", "manage_item_types"],
      ["view_test_catalog", "manage_test_catalog"],
      ["view_users", "manage_users"],
      ["view_roles", "manage_roles"],
      ["view_locations", "manage_locations"],
      ["view_par_levels", "manage_par_levels"],
      ["view_void_reasons", "manage_void_reasons"],
      ["view_policies", "manage_policies"],
    ] as const;
    for (const [view, act] of pairs) {
      for (const role of USER_ROLES) if (can(role, act)) expect(can(role, view)).toBe(true);
    }
    // The auditor sees none of them, as before.
    for (const [view] of pairs) expect(can("AUDITOR", view)).toBe(false);

    // A role with only the view permission and the menu ticks reaches the page but not the action.
    registerRole("VIEWER", [...MENU_PERMISSIONS, "view_dashboard", "view_transfers", "view_returns", "view_worksheets", "view_item_types", "view_test_catalog"]);
    const links = navFor("VIEWER").map((i) => i.href);
    for (const href of ["/store/transfers", "/lab/usage/return", "/lab/worksheets", "/lab/item-types", "/lab/test-catalog"]) {
      expect(links).toContain(href);
    }
    for (const act of ["dispatch", "return", "record_results", "manage_item_types", "manage_test_catalog"] as const) {
      expect(can("VIEWER", act)).toBe(false);
    }
    expect(transferAccessFor("VIEWER")).toEqual({ outgoing: true, requests: false, incoming: false });
  });

  it("keeps the seeded role list in step with the built-in permission sets", () => {
    expect(DEFAULT_ROLES.map((r) => r.code).sort()).toEqual([...USER_ROLES].sort());
    for (const r of DEFAULT_ROLES) expect(new Set(r.permissions)).toEqual(new Set(ROLE_PERMISSIONS[r.code]));
    expect(DEFAULT_ROLES.filter((r) => r.locked).map((r) => r.code)).toEqual(["ADMIN"]);
  });

  it("gives a role nothing when it is unknown, so a mistake fails closed", () => {
    expect(can("NO_SUCH_ROLE", "view_dashboard")).toBe(false);
    expect(navFor("NO_SUCH_ROLE")).toEqual([]);
    expect(canWorkAtAnyLocation("NO_SUCH_ROLE")).toBe(false);
  });

  it("uses what was registered for a custom role", () => {
    registerRole("LAB_LEAD", ["view_dashboard", "issue", "void", "work_any_location", ...MENU_PERMISSIONS]);
    expect(can("LAB_LEAD", "issue")).toBe(true);
    expect(can("LAB_LEAD", "void")).toBe(true);
    expect(can("LAB_LEAD", "stock_in")).toBe(false);
    expect(canWorkAtAnyLocation("LAB_LEAD")).toBe(true);
    expect(worksAtOwnLocationOnly("LAB_LEAD")).toBe(false);
    expect(navFor("LAB_LEAD").map((i) => i.href)).toEqual(["/dashboard", "/lab/usage/issue", "/lab/usage/void"]);
  });

  it("limits a custom role to its home location unless it may work anywhere", () => {
    registerRole("WARD_NURSE", ["view_dashboard", "receive"]);
    expect(worksAtOwnLocationOnly("WARD_NURSE")).toBe(true);
    registerRole("WARD_NURSE", ["view_dashboard", "receive", "work_any_location"]);
    expect(worksAtOwnLocationOnly("WARD_NURSE")).toBe(false);
  });

  it("lets an edited built-in role replace its defaults", () => {
    registerRole("AUDITOR", ["view_dashboard"]);
    expect(can("AUDITOR", "view_reports")).toBe(false);
    resetRoleRegistry();
    expect(can("AUDITOR", "view_reports")).toBe(true);
  });

  it("ignores permission names it does not know", () => {
    registerRole("ODD", ["view_dashboard", "fly_a_kite"]);
    expect(can("ODD", "view_dashboard")).toBe(true);
    expect(can("ODD", "fly_a_kite" as never)).toBe(false);
  });
});

describe("menu settings", () => {
  afterEach(() => resetRoleRegistry());

  const withMenus = (...perms: string[]) => [...perms, ...MENU_PERMISSIONS];
  const without = (...hidden: string[]) => withMenus("view_dashboard", "issue", "view_reports").filter((p) => !hidden.includes(p));

  it("keeps every built-in role's sidebar as it was, because they hold every menu permission", () => {
    for (const role of USER_ROLES) {
      for (const p of MENU_PERMISSIONS) expect(can(role, p)).toBe(true);
    }
  });

  it("hides a whole section when the role does not have it", () => {
    registerRole("NO_REPORTS", without("section_reports"));
    expect(navFor("NO_REPORTS").map((i) => i.href)).not.toContain("/reports/outstanding");
    expect(navFor("NO_REPORTS").map((i) => i.href)).toContain("/dashboard");
  });

  it("hides one page inside a section without hiding the rest", () => {
    registerRole("NO_DASHBOARD", without("page_dashboard"));
    const hrefs = navFor("NO_DASHBOARD").map((i) => i.href);
    expect(hrefs).not.toContain("/dashboard");
    expect(hrefs).toContain("/lab/usage/issue");
  });

  it("never grants an action: a ticked page without the action permission shows nothing", () => {
    registerRole("MENU_ONLY", MENU_PERMISSIONS);
    expect(navFor("MENU_ONLY")).toEqual([]);
  });

  it("moves Usage and Registers from Lab to Outlet when working at an outlet", () => {
    registerRole("OUTLET_ONLY", without("section_lab"));
    // At a store Usage sits in Lab, which this role cannot see; at an outlet it sits in Outlet, which it can.
    expect(navFor("OUTLET_ONLY").map((i) => i.href)).not.toContain("/lab/usage/issue");
    expect(navFor("OUTLET_ONLY", { atOutlet: true }).map((i) => i.href)).toContain("/lab/usage/issue");
    registerRole("NO_OUTLET", without("section_outlet"));
    expect(navFor("NO_OUTLET", { atOutlet: true }).map((i) => i.href)).not.toContain("/dashboard");
  });

  it("shows an any-location role both Store and Outlet at a store, with no page listed twice", () => {
    registerRole("ANY_LOC", [...MENU_PERMISSIONS, ...ROLE_PERMISSIONS.SUPERVISOR]);
    const entries = sidebarFor("ANY_LOC", { atOutlet: false });
    const hrefs = entries.map((e) => e.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
    const section = (href: string) => entries.find((e) => e.href === href)?.section;
    expect(section("/dashboard")).toBe("store");
    expect(section("/store/stock-in")).toBe("store");
    for (const href of ["/lab/usage/issue", "/lab/usage/used", "/lab/usage/return", "/lab/usage/void", "/lab/registers"]) {
      expect(section(href)).toBe("outlet");
    }
    expect(section("/lab/conversion")).toBe("lab");
  });

  it("shows an any-location role working at an outlet the Outlet pages, with Stock in still under Store", () => {
    registerRole("ANY_LOC", [...MENU_PERMISSIONS, ...ROLE_PERMISSIONS.SUPERVISOR]);
    const entries = sidebarFor("ANY_LOC", { atOutlet: true });
    const section = (href: string) => entries.find((e) => e.href === href)?.section;
    expect(section("/dashboard")).toBe("outlet");
    expect(section("/store/stock")).toBe("outlet");
    expect(section("/lab/usage/issue")).toBe("outlet");
    expect(section("/store/stock-in")).toBe("store");
  });

  it("shows the admin every link under both Store and Outlet, whichever location is chosen", () => {
    for (const atOutlet of [false, true]) {
      const entries = sidebarFor("ADMIN", { atOutlet });
      const has = (href: string, section: string) => entries.some((e) => e.href === href && e.section === section);
      for (const href of ["/dashboard", "/store/transfers", "/store/requests", "/store/receive", "/store/stock", "/store/label-check"]) {
        expect(has(href, "store")).toBe(true);
        expect(has(href, "outlet")).toBe(true);
      }
      expect(has("/store/stock-in", "store")).toBe(true);
      for (const href of ["/lab/usage/issue", "/lab/usage/used", "/lab/usage/return", "/lab/usage/void", "/lab/registers"]) {
        expect(has(href, "outlet")).toBe(true);
      }
      for (const item of NAV_ITEMS) expect(entries.some((e) => e.href === item.href)).toBe(true);
    }
  });

  it("keeps Store or Outlet to where a role without any-location access is working", () => {
    expect(sidebarFor("DISTRIBUTOR", { atOutlet: false }).find((e) => e.href === "/dashboard")?.section).toBe("store");
    const atOutlet = sidebarFor("DISTRIBUTOR", { atOutlet: true });
    expect(atOutlet.find((e) => e.href === "/dashboard")?.section).toBe("outlet");
    expect(atOutlet.map((e) => e.href)).not.toContain("/store/stock-in");
  });

  it("opens a page for an any-location role when either view shows it", () => {
    registerRole("OUTLET_LEAD", [...without("section_lab"), "work_any_location"]);
    // Usage sits in Outlet for this role at a store too, so its page is open even though Lab is switched off.
    expect(canOpenPath("OUTLET_LEAD", "/lab/usage/issue", false)).toBe(true);
    expect(sidebarFor("OUTLET_LEAD", { atOutlet: false }).find((e) => e.href === "/lab/usage/issue")?.section).toBe("outlet");
  });

  it("closes a page that is switched off even when its address is typed in", () => {
    registerRole("NO_USAGE", without("page_issue"));
    expect(canOpenPath("NO_USAGE", "/lab/usage/issue")).toBe(false);
    expect(canOpenPath("NO_USAGE", "/lab/usage/issue/ABC123")).toBe(false);
    expect(canOpenPath("NO_USAGE", "/dashboard")).toBe(true);
    // A page that is not in the sidebar keeps its own checks.
    expect(canOpenPath("NO_USAGE", "/profile")).toBe(true);
  });

  it("lands a person on a page they can see", () => {
    registerRole("NO_DASH", without("page_dashboard"));
    // This role holds issue and view_reports, but not view_requests, so the first page it can see is Issue.
    expect(landingPathFor("NO_DASH")).toBe("/lab/usage/issue");
    expect(landingPathFor("NO_SUCH_ROLE")).toBe("/profile");
  });

  it("lists Transfers in the Lab section too, for anyone who may send, ask for or receive stock", () => {
    registerRole("LAB_RECEIVER", withMenus("view_dashboard", "receive"));
    const entry = sidebarFor("LAB_RECEIVER", { atOutlet: true }).find((e) => e.href === "/lab/transfers");
    expect(entry?.section).toBe("lab");
    // It follows the Lab section's tick: a role without it does not see the link.
    registerRole("NO_LAB", without("section_lab").concat("receive"));
    expect(navFor("NO_LAB", { atOutlet: true }).map((i) => i.href)).not.toContain("/lab/transfers");
    // It also has its own page tick (Admin > Roles > Lab > Transfers): without it the link is hidden and the page closed.
    registerRole("NO_LAB_TRANSFERS", without("page_lab_transfers").concat("receive"));
    expect(navFor("NO_LAB_TRANSFERS", { atOutlet: true }).map((i) => i.href)).not.toContain("/lab/transfers");
    expect(canOpenPath("NO_LAB_TRANSFERS", "/lab/transfers", true)).toBe(false);
    expect(canOpenPath("LAB_RECEIVER", "/lab/transfers", true)).toBe(true);
    // A role that can do none of the three jobs does not get it.
    registerRole("NO_TRANSFER_JOBS", withMenus("view_dashboard", "issue"));
    expect(navFor("NO_TRANSFER_JOBS").map((i) => i.href)).not.toContain("/lab/transfers");
  });

  it("shows Requests and Stock in only to a role that may view them", () => {
    registerRole("READS_REQUESTS", withMenus("view_dashboard", "view_requests"));
    expect(navFor("READS_REQUESTS").map((i) => i.href)).toEqual(["/dashboard", "/store/requests", "/lab/transfers"]);
    registerRole("READS_DELIVERIES", withMenus("view_dashboard", "view_stock_in"));
    expect(navFor("READS_DELIVERIES").map((i) => i.href)).toEqual(["/dashboard", "/store/stock-in"]);
    // Report readers no longer get the request pages just for holding view_reports.
    registerRole("REPORTS_ONLY", withMenus("view_dashboard", "view_reports"));
    expect(navFor("REPORTS_ONLY").map((i) => i.href)).not.toContain("/store/requests");
    expect(transferAccessFor("REPORTS_ONLY").requests).toBe(false);
  });
});

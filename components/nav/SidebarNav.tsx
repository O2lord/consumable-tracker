"use client";

import { createContext, useContext, useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { sectionOfPath, toStorePath } from "@/lib/section";
import { USAGE_COOKIE, type UsageSide } from "@/lib/usage-section";

// Small outline icons (24x24, Lucide-style paths) shown beside each link, like the UATH staff portal.
const ICONS: Record<string, React.ReactNode> = {
  chart: <><path d="M3 3v16a2 2 0 0 0 2 2h16" /><path d="M18 17V9" /><path d="M13 17V5" /><path d="M8 17v-3" /></>,
  package: <><path d="M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z" /><path d="M12 22V12" /><path d="m3.3 7 8.7 5 8.7-5" /></>,
  swap: <><path d="M8 3 4 7l4 4" /><path d="M4 7h16" /><path d="m16 21 4-4-4-4" /><path d="M20 17H4" /></>,
  clipboard: <><rect x="8" y="2" width="8" height="4" rx="1" /><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" /><path d="M12 11h4" /><path d="M12 16h4" /><path d="M8 11h.01" /><path d="M8 16h.01" /></>,
  scan: <><path d="M3 7V5a2 2 0 0 1 2-2h2" /><path d="M17 3h2a2 2 0 0 1 2 2v2" /><path d="M21 17v2a2 2 0 0 1-2 2h-2" /><path d="M7 21H5a2 2 0 0 1-2-2v-2" /><path d="M7 12h10" /></>,
  inbox: <><path d="M22 12h-6l-2 3h-4l-2-3H2" /><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" /></>,
  activity: <path d="M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2" />,
  layers: <><path d="m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z" /><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65" /><path d="m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65" /></>,
  ban: <><circle cx="12" cy="12" r="10" /><path d="m4.9 4.9 14.2 14.2" /></>,
  refresh: <><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" /><path d="M21 3v5h-5" /><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" /><path d="M8 16H3v5" /></>,
  file: <><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" /><path d="M14 2v4a2 2 0 0 0 2 2h4" /><path d="M10 9H8" /><path d="M16 13H8" /><path d="M16 17H8" /></>,
  alert: <><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" /><path d="M12 9v4" /><path d="M12 17h.01" /></>,
  clock: <><circle cx="12" cy="12" r="10" /><path d="M12 6v6l4 2" /></>,
  users: <><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></>,
  shield: <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />,
  pin: <><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" /><circle cx="12" cy="10" r="3" /></>,
  sliders: <><path d="M21 4h-7" /><path d="M10 4H3" /><path d="M21 12h-9" /><path d="M8 12H3" /><path d="M21 20h-5" /><path d="M12 20H3" /><path d="M14 2v4" /><path d="M8 10v4" /><path d="M16 18v4" /></>,
  image: <><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="9" cy="9" r="2" /><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" /></>,
  // Lab pages: a results grid (worksheets), a logbook (registers) and a flask (the catalog of tests).
  table: <><path d="M12 3v18" /><path d="M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><path d="M3 9h18" /><path d="M3 15h18" /></>,
  book: <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20" />,
  flask: <><path d="M10 2v7.527a2 2 0 0 1-.211.896L4.72 20.55a1 1 0 0 0 .9 1.45h12.76a1 1 0 0 0 .9-1.45l-5.069-10.127A2 2 0 0 1 14 9.527V2" /><path d="M8.5 2h7" /><path d="M7 16h10" /></>,
  // Report pages: bottles still out (undo), count differences (diff), books that must balance (scale), a plain
  // exception (circle alert), an issue with nothing to link it to (unlink) and a bottle's past (history).
  undo: <><path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11" /></>,
  diff: <><path d="M12 3v14" /><path d="M5 10h14" /><path d="M5 21h14" /></>,
  scale: <><path d="m16 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z" /><path d="m2 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z" /><path d="M7 21h10" /><path d="M12 3v18" /><path d="M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2" /></>,
  circleAlert: <><circle cx="12" cy="12" r="10" /><path d="M12 8v4" /><path d="M12 16h.01" /></>,
  unlink: <><path d="m18.84 12.25 1.72-1.71h-.02a5.004 5.004 0 0 0-.12-7.07 5.006 5.006 0 0 0-6.95 0l-1.72 1.71" /><path d="m5.17 11.75-1.71 1.71a5.004 5.004 0 0 0 .12 7.07 5.006 5.006 0 0 0 6.95 0l1.71-1.71" /><path d="M8 2v3" /><path d="M2 8h3" /><path d="M16 22v-3" /><path d="M22 16h-3" /></>,
  history: <><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" /><path d="M3 3v5h5" /><path d="M12 7v5l4 2" /></>,
  // Admin pages: a target (the stock level to keep), a crossed-out record (void reasons), a rule checklist (issue policies)
  // and a tray with a down arrow (imports bring data in).
  target: <><circle cx="12" cy="12" r="10" /><circle cx="12" cy="12" r="6" /><circle cx="12" cy="12" r="2" /></>,
  fileX: <><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" /><path d="M14 2v4a2 2 0 0 0 2 2h4" /><path d="m14.5 12.5-5 5" /><path d="m9.5 12.5 5 5" /></>,
  listChecks: <><path d="m3 17 2 2 4-4" /><path d="m3 7 2 2 4-4" /><path d="M13 6h8" /><path d="M13 12h8" /><path d="M13 18h8" /></>,
  download: <><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><path d="m7 10 5 5 5-5" /><path d="M12 15V3" /></>,
  // The Overview: a globe, for every location at once.
  globe: <><circle cx="12" cy="12" r="10" /><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" /><path d="M2 12h20" /></>,
};

const ICON_FOR: Record<string, string> = {
  "/dashboard": "chart",
  "/lab/dashboard": "chart",
  "/lab/transfers": "swap",
  "/lab/stock": "layers",
  "/lab/label-check": "scan",
  "/store/stock-in": "package",
  "/store/transfers": "swap",
  "/store/requests": "clipboard",
  "/store/label-check": "scan",
  "/store/receive": "inbox",
  "/lab/usage/issue": "activity",
  "/lab/usage/used": "activity",
  "/lab/usage/return": "activity",
  "/store/stock": "layers",
  "/lab/usage/void": "ban",
  "/lab/conversion": "refresh",
  "/lab/worksheets": "table",
  "/reports/discrepancies": "alert",
  "/reports/exceptions": "circleAlert",
  "/reports/orphans": "unlink",
  "/reports/outstanding": "undo",
  "/reports/expiring": "clock",
  "/reports/stock-counts": "diff",
  "/reports/reconciliation": "scale",
  "/reports/bottle": "history",
  "/lab/registers": "book",
  "/admin/overview": "globe",
  "/admin/users": "users",
  "/admin/roles": "shield",
  "/admin/locations": "pin",
  "/lab/item-types": "package",
  "/admin/par-levels": "target",
  "/admin/void-reasons": "fileX",
  "/admin/issue-policies": "listChecks",
  "/admin/imports": "download",
  "/admin/login-pictures": "image",
  "/lab/test-catalog": "flask",
};

function NavIcon({ href, icon }: { href: string; icon?: string }) {
  const key = icon ?? ICON_FOR[toStorePath(href)] ?? "sliders";
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      {ICONS[key]}
    </svg>
  );
}

export interface SidebarLink {
  label: string;
  href: string;
  /** Other paths that also count as this link's page, so it stays highlighted on them (a link that stands for several tabs). */
  match?: string[];
  /** An icon name from ICONS, for a link that stands for several pages, so its icon does not change with the first page opened. */
  icon?: string;
  /** Set on the Usage link: whether this one is for labs or for other outlets (see lib/usage-section.ts). */
  usageSide?: UsageSide;
}

export interface SidebarGroup {
  title: string;
  items: SidebarLink[];
}

/** The green header card at the top of the sidebar: UATH logo and product name. Also used as the loading placeholder. */
export function SidebarBrand({ compact = false }: { compact?: boolean }) {
  return (
    <Link
      href="/dashboard"
      title="UATH Tracker"
      className={`flex items-center gap-3 rounded-2xl bg-brand px-3 py-3 text-brand-ink ${compact ? "md:justify-center md:px-0" : ""}`}
    >
      <Image src="/logo/UATH-Logo.png" alt="University of Abuja Teaching Hospital" width={40} height={40} className="h-10 w-10 shrink-0 object-contain" priority />
      <span className={`flex flex-col leading-tight ${compact ? "md:hidden" : ""}`}>
        <span className="text-base font-medium">UATH</span>
        <span className="text-sm font-normal opacity-90">Tracker</span>
      </span>
    </Link>
  );
}

/**
 * Left-hand navigation. It is a client component only so it can highlight the current page and,
 * on narrow screens, fold away behind a Menu button.
 */
export function SidebarNav({ groups, activeGroup }: { groups: SidebarGroup[]; activeGroup?: string }) {
  const pathname = usePathname();
  // Desktop only: true when the sidebar is squeezed to a strip of icons (see SidebarFrame).
  const { collapsed: rail } = useContext(SidebarContext);
  const [open, setOpen] = useState(false);
  // Titles of the sections the user has folded away. Everything starts expanded.
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  // The same page can be listed under more than one group (the admin sees Dashboard, Transfers, Stock and so on under both
  // Store and Outlet). Only the group for the location being worked at lights up, so the page is never marked twice.
  const listedTwice = new Set<string>();
  const seen = new Set<string>();
  for (const g of groups) {
    for (const item of g.items) {
      if (seen.has(item.href)) listedTwice.add(item.href);
      seen.add(item.href);
    }
  }
  const isActive = (href: string, match?: string[], groupTitle?: string) =>
    [href, ...(match ?? [])].some((h) => pathname === h || pathname.startsWith(`${h}/`)) &&
    (!listedTwice.has(href) || !activeGroup || groupTitle === activeGroup);

  // Navigating to a page (by link, back button, etc.) always reveals the section it lives in.
  useEffect(() => {
    const current = groups.find((g) => g.items.some((item) => isActive(item.href, item.match, g.title)));
    if (!current) return;
    // Reacting to the route changing, which is outside React's state.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCollapsed((prev) => {
      if (!prev.has(current.title)) return prev;
      const next = new Set(prev);
      next.delete(current.title);
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  const toggle = (title: string) => setCollapsed((prev) => { const next = new Set(prev); if (next.has(title)) next.delete(title); else next.add(title); return next; });

  return (
    <div className="flex flex-col">
      <div className="flex items-center justify-between gap-2 pb-3 md:pb-4">
        <SidebarBrand compact={rail} />
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls="sidebar-links"
          className="rounded-lg border border-side-line bg-surface px-3 py-1 text-sm font-medium text-side-ink md:hidden"
        >
          {open ? "Close" : "Menu"}
        </button>
      </div>

      <nav
        id="sidebar-links"
        aria-label="Main"
        className={`${open ? "flex" : "hidden"} flex-col gap-0.5 md:flex`}
        onClick={() => setOpen(false)}
      >
        {groups.map((group) => {
          const isCollapsed = collapsed.has(group.title);
          const listId = `sidebar-group-${group.title.toLowerCase().replace(/\s+/g, "-")}`;
          return (
          <div key={group.title} className="flex flex-col gap-0.5">
            <button
              type="button"
              onClick={(e) => {
                // Folding a section must not close the mobile menu (the nav's own onClick does that).
                e.stopPropagation();
                toggle(group.title);
              }}
              aria-expanded={!isCollapsed}
              aria-controls={listId}
              className={`mx-2.5 mb-1 flex items-center justify-between border-b border-side-line pt-4 pb-1.5 text-left text-base leading-normal font-medium text-side-ink hover:text-side-title ${rail ? "md:hidden" : ""}`}
            >
              <span>{group.title}</span>
              <svg
                width="14"
                height="14"
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className={`transition-transform ${isCollapsed ? "-rotate-90" : ""}`}
              >
                <path d="M5 8l5 5 5-5" />
              </svg>
            </button>
            {/* In the icon strip the section titles are replaced by a thin line, and every section stays open. */}
            {rail ? <div className="mx-2 my-2 hidden border-t border-side-line md:block" aria-hidden="true" /> : null}
            <div id={listId} className={`${isCollapsed ? "hidden" : "flex"} ${rail ? "md:flex" : ""} flex-col gap-0.5`}>
            {group.items.map((item) => {
              const active = isActive(item.href, item.match, group.title);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  title={item.label}
                  // A click here is a deliberate choice of this section (Store or Outlet). The short-lived cookie tells the
                  // layout so, as opposed to a link inside a page, so it can switch the location to match (see keepToSection).
                  // Crossing from Store to Outlet (or back) is a full page load, not a client-side navigation: /outlet/x is
                  // the /store/x page served under another address, so the layout (and with it the location switcher and the
                  // location switch itself) would not re-run, and the picker would keep showing the old location until a refresh.
                  onClick={(e) => {
                    const plain = e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
                    // Usage: a full load, so the layout can move to a lab or an outlet and the location picker follows.
                    if (item.usageSide) {
                      document.cookie = `${USAGE_COOKIE}=${item.usageSide}; path=/; max-age=8; samesite=lax`;
                      if (plain) {
                        e.preventDefault();
                        window.location.assign(item.href);
                      }
                      return;
                    }
                    document.cookie = "ct-nav=1; path=/; max-age=8; samesite=lax";
                    const from = sectionOfPath(pathname);
                    const to = sectionOfPath(item.href);
                    if (plain && from && to && from !== to) {
                      e.preventDefault();
                      window.location.assign(item.href);
                    }
                  }}
                  className={
                    (active
                      ? "flex items-center gap-3 rounded-xl bg-side-on px-3 py-2.5 text-sm leading-normal font-medium text-side-on-ink"
                      : "flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm leading-normal text-side-ink hover:bg-side-line/60") +
                    (rail ? " md:justify-center md:px-0" : "")
                  }
                >
                  <NavIcon href={item.href} icon={item.icon} />
                  <span className={rail ? "md:sr-only" : ""}>{item.label}</span>
                </Link>
              );
            })}
            </div>
          </div>
          );
        })}
      </nav>
    </div>
  );
}

const SIDEBAR_KEY = "sidebar-collapsed";
const SidebarContext = createContext<{ collapsed: boolean; toggle: () => void }>({ collapsed: false, toggle: () => {} });

/**
 * Wraps the whole app frame so the sidebar can be squeezed to a strip of icons on desktop and opened up again, from the
 * green tab on the sidebar's edge, which only shows while the pointer is over the sidebar (or the tab has keyboard
 * focus). The choice is remembered in this browser. On narrow screens the sidebar keeps its own Menu button and this has no effect.
 */
export function SidebarFrame({ sidebar, children }: { sidebar: React.ReactNode; children: React.ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    try {
      // Read after mount so the server render and the first client render match.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (localStorage.getItem(SIDEBAR_KEY) === "1") setCollapsed(true);
    } catch {
      // Storage can be blocked; the sidebar just starts open.
    }
  }, []);

  const toggle = () =>
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_KEY, next ? "1" : "0");
      } catch {
        // ignore
      }
      return next;
    });

  return (
    <SidebarContext.Provider value={{ collapsed, toggle }}>
      <div className="flex min-h-screen flex-col md:flex-row">
        {/* The wrapper holds the sidebar and the green edge tab that folds it, so the tab is not clipped by the sidebar's own scrolling. */}
        <div
          className={`group relative z-20 md:sticky md:top-0 md:h-screen md:shrink-0 md:transition-[width] md:duration-200 ${collapsed ? "md:w-[76px]" : "md:w-60"}`}
        >
          <aside
            id="app-sidebar"
            className="border-b border-side-line bg-side p-3 md:h-full md:overflow-y-auto md:border-r md:border-b-0 md:pt-[18px]"
          >
            {sidebar}
          </aside>
          <button
            type="button"
            onClick={toggle}
            aria-expanded={!collapsed}
            aria-controls="app-sidebar"
            aria-label={collapsed ? "Expand the sidebar" : "Collapse the sidebar"}
            title={collapsed ? "Expand the sidebar" : "Collapse the sidebar"}
            className="absolute top-[56%] right-0 hidden h-11 w-6 translate-x-1/2 items-center justify-center rounded-md bg-brand text-brand-ink opacity-0 shadow-sm transition-opacity duration-150 group-hover:opacity-100 focus-visible:opacity-100 md:flex"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`transition-transform ${collapsed ? "rotate-180" : ""}`}>
              <path d="m15 18-6-6 6-6" />
            </svg>
          </button>
        </div>
        {children}
      </div>
    </SidebarContext.Provider>
  );
}

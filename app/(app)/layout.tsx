import { Suspense } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getSession, requireSession, ServiceUnavailableError, type Session } from "@/server/auth/session";
import { can, canOpenPath, canWorkAtAnyLocation, sidebarFor, type MenuSection } from "@/server/auth/permissions";
import { listLocations } from "@/server/services/catalog.service";
import { setWorkLocation } from "@/server/services/work-location.service";
import { USAGE_COOKIE, usageSideOf, type UsageSide } from "@/lib/usage-section";
import { inSection, isStoreOnlyPath, sectionOfPath, toOutletPath, toStorePath, type WorkSection } from "@/lib/section";
import { locationKeepsWorksheets } from "@/server/services/worksheet.service";
import { SyncStatus } from "@/components/offline/SyncStatus";
import { OfflineNotice } from "@/components/offline/OfflineNotice";
import { SidebarBrand, SidebarFrame, SidebarNav, type SidebarGroup, type SidebarLink } from "@/components/nav/SidebarNav";
import { UserMenu } from "@/components/nav/UserMenu";
import { DeviceConnect } from "@/components/nav/DeviceConnect";
import { PageHeader } from "@/components/nav/PageHeader";
import { PageExport } from "@/components/ui/PageExport";
import { WorkLocationSwitcher } from "@/components/nav/WorkLocationSwitcher";
import { PageLoading } from "@/components/ui/PageLoading";
import { ToastProvider } from "@/components/ui/Toast";
import { logoutAction, setWorkLocationAction } from "./actions";
import { ISSUE_AND_RETURN_TABS } from "@/lib/issue-return-tabs";
import { TRANSFER_PAGE_HREFS } from "@/lib/transfer-pages";

// Everything under (app) needs a signed-in, active user. Pages check their own permission with
// requirePermission(); this layout decides which links to show.
// The session lives in a cookie, so the parts that read it sit in small Suspense boundaries and
// the frame around them (sidebar, top bar, main) stays static.
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <ToastProvider>
      <SidebarFrame
        sidebar={
          <Suspense fallback={<SidebarBrand />}>
            <SidebarMenu />
          </Suspense>
        }
      >
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Like the staff portal: the page's breadcrumb and title on the left of one card, status and account on the right. */}
          <div className="px-4 pt-4 pb-1 md:px-6">
            <header className="flex flex-wrap items-center gap-4 rounded-xl border border-line bg-surface px-4 py-3">
              {/* PageHeader reads the URL (usePathname), so it sits in its own Suspense boundary, like PageExport below. */}
              <Suspense fallback={null}>
                <PageHeader />
              </Suspense>
              <div className="flex-1" />
              <Suspense fallback={null}>
                <TopBar />
              </Suspense>
            </header>
          </div>
          <main className="flex-1 p-4 md:px-6">
            <Suspense fallback={<PageLoading />}>
              <SessionGate>{children}</SessionGate>
            </Suspense>
            {/* PageExport reads the URL (usePathname), so it streams in on its own and never blocks the page. */}
            <Suspense fallback={null}>
              <PageExport />
            </Suspense>
          </main>
        </div>
      </SidebarFrame>
    </ToastProvider>
  );
}

/** Blocks the page content until the visitor is known to be signed in, and has the page switched on in their role's menu settings. */
async function SessionGate({ children }: { children: React.ReactNode }) {
  // The session is per-request, so never prerender this.
  await connection();
  let session: Session;
  try {
    session = await requireSession();
  } catch (e) {
    // Offline or the database unreachable: show a notice instead of throwing, so no error screen appears.
    if (e instanceof ServiceUnavailableError) return <OfflineNotice />;
    throw e;
  }
  // Menu settings (Admin > Roles > Menu): a page switched off for the role is closed even when typed into the address bar.
  // The address comes from proxy.ts. Pages that are not in the sidebar keep their own checks. An /outlet address is the
  // /store page served under another address, so the menu settings are checked against the /store one.
  const requestHeaders = await headers();
  const path = requestHeaders.get("x-pathname");
  const atOutlet = await isAtOutlet(session);
  if (path) await keepToUsageSide(session, path, requestHeaders.get("x-search") ?? "");
  if (path) await keepToSection(session, path, requestHeaders.get("x-search") ?? "", atOutlet);
  if (path && !canOpenPath(session.role, toStorePath(path), atOutlet)) {
    return (
      <p className="max-w-xl rounded-xl border border-line bg-surface p-4 text-sm">
        Your role does not have this page switched on. Ask an admin if you need it.
      </p>
    );
  }
  return <>{children}</>;
}

/** True when the person is working at a location that is not a store (a lab, ward or theatre). */
async function isAtOutlet(session: Pick<Session, "workLocationId">): Promise<boolean> {
  if (!session.workLocationId) return false;
  const type = (await listLocations()).find((l) => l.id === session.workLocationId)?.type;
  return type !== undefined && type !== "STORE";
}

/**
 * Store and Outlet are separate: /store (and /dashboard) work at a store, /outlet works at an outlet. When the address
 * and the location being worked at disagree, one of them gives way:
 *   - the person just clicked a Store or Outlet link in the sidebar (it leaves the short "ct-nav" cookie), or opened Stock in:
 *     they chose that section, so a supervisor or admin is moved to a location of that kind;
 *   - otherwise it was an ordinary link or redirect inside a page that uses the other section's address, so the address is
 *     changed to the section they are in, keeping the rest of it.
 */
async function keepToSection(session: Session, path: string, search: string, atOutlet: boolean): Promise<void> {
  const wanted = sectionOfPath(path);
  if (!wanted || !session.workLocationId) return;
  const here: WorkSection = atOutlet ? "outlet" : "store";
  if (wanted === here) return;
  const chose = (await cookies()).has("ct-nav") || isStoreOnlyPath(path);
  if (chose && canWorkAtAnyLocation(session.role)) {
    const target = await defaultLocationFor(wanted);
    if (target) {
      await setWorkLocation(session, target);
      redirect(`${path}${search}`);
    }
    return;
  }
  const there = inSection(path, here);
  if (there !== path) redirect(`${there}${search}`);
}

/**
 * Lab > Usage and Outlet > Usage are the same screens, and so are the two Registers links. When someone who may work anywhere clicks one while working at the
 * other kind of place, they are moved to a location of the kind they chose. Everyone else only sees the one that fits.
 */
async function keepToUsageSide(session: Session, path: string, search: string) {
  const split = path.startsWith("/lab/usage") || path.startsWith("/lab/registers");
  if (!split || !canWorkAtAnyLocation(session.role)) return;
  const wanted = (await cookies()).get(USAGE_COOKIE)?.value;
  if (wanted !== "lab" && wanted !== "outlet") return;
  const all = await listLocations();
  if (usageSideOf(all.find((l) => l.id === session.workLocationId)?.type) === wanted) return;
  const target = await usageLocationFor(wanted);
  if (!target) return;
  await setWorkLocation(session, target);
  redirect(`${path}${search}`);
}

/** The lab or other outlet to work at: the outlet used last if it is of this kind, else the first by name. */
async function usageLocationFor(side: UsageSide): Promise<string | null> {
  const kind = (await listLocations()).filter((l) => l.active && usageSideOf(l.type) === side);
  const last = (await cookies()).get("ct-last-outlet")?.value;
  return (kind.find((l) => l.id === last) ?? [...kind].sort((a, b) => a.name.localeCompare(b.name))[0])?.id ?? null;
}

/** The location to work at when someone switches section: the one they used last in it, else the main store or the first outlet. */
async function defaultLocationFor(section: WorkSection): Promise<string | null> {
  const kind = (await listLocations()).filter((l) => l.active && (section === "store" ? l.type === "STORE" : l.type !== "STORE"));
  const last = (await cookies()).get(`ct-last-${section}`)?.value;
  const remembered = kind.find((l) => l.id === last);
  if (remembered) return remembered.id;
  const main = kind.find((l) => l.code.toLowerCase() === "main-store" || l.name.trim().toLowerCase() === "main store");
  return (main ?? [...kind].sort((a, b) => a.name.localeCompare(b.name))[0])?.id ?? null;
}

/** For the chrome around the page: offline just means no menu, SessionGate shows the notice. */
async function getSessionOrNull() {
  // Opt into request-time rendering before anything that could read the clock. SidebarMenu and
  // TopBar both come through here, and each sits inside its own Suspense boundary.
  await connection();
  try {
    return await getSession();
  } catch (e) {
    if (e instanceof ServiceUnavailableError) return null;
    throw e;
  }
}

// Links are grouped by sidebarFor() (server/auth/permissions.ts), which follows where their page lives, so the address
// matches the sidebar group. Store and Outlet are the same screens, named after where the person is working, with Usage and
// Supervisors and admins, who may work anywhere, see both groups at every location, and the shared pages follow the
// location they have chosen. Usage (Issue, Used for test, Return, Hand-offs, Void: one sidebar entry, under /lab/usage)
// and Registers are listed under Lab for labs and under Outlet for other outlets.
const GROUPS: { section: MenuSection; title: string }[] = [
  { section: "store", title: "Store" },
  { section: "outlet", title: "Outlet" },
  { section: "lab", title: "Lab" },
  { section: "reports", title: "Reports" },
  { section: "admin", title: "Admin" },
];

// Issue, Used for test, Return and Void are tabs of one page, so the sidebar shows them as one entry. It sits where the
// first of them would, opens the first one the person may use, and stays highlighted on all of them.
// Transfers, Requests and Receive are one page (Transfers) with the other two as tabs on it, so they fold the same way but
// the entry always opens /store/transfers, whichever of the three the person may use.
const USAGE_HREFS: string[] = ISSUE_AND_RETURN_TABS.map((t) => t.href);
// The links listed under Lab for labs and under Outlet for other outlets: Usage and Registers.
const SPLIT_HREFS: string[] = [...USAGE_HREFS, "/lab/registers"];
function foldTabs(items: SidebarLink[], hrefs: string[], label: string, options: { icon?: string; href?: string }): SidebarLink[] {
  const first = items.find((i) => hrefs.includes(i.href));
  if (!first) return items;
  return items
    .filter((i) => !hrefs.includes(i.href) || i === first)
    .map((i) => (i === first ? { label, href: options.href ?? first.href, match: hrefs, icon: options.icon } : i));
}

async function SidebarMenu() {
  // Does not redirect: SessionGate is the one place that sends signed-out visitors to /login.
  const session = await getSessionOrNull();
  if (!session) return <SidebarBrand />;
  // What the role may do, narrowed by its menu settings (Admin > Roles > Menu). Stock in only ever goes into a store, so
  // an outlet never lists it, except for supervisors and admins, who see both the Store and Outlet groups at any location.
  const atOutlet = await isAtOutlet(session);
  const allowed = sidebarFor(session.role, { atOutlet });
  // Lab > Worksheets shows where the working location keeps worksheets, and for anyone who can create them.
  const showsWorksheets =
    allowed.some((i) => i.href === "/lab/worksheets") && session.workLocationId
      ? can(session.role, "manage_test_catalog") || (await locationKeepsWorksheets(session.workLocationId))
      : false;
  const shown = allowed.filter((i) => i.href !== "/lab/worksheets" || showsWorksheets);

  // Usage and Registers are split by kind of place: Lab for labs, Outlet for the other outlets. Someone who may work anywhere gets both
  // (each only if such a location exists); everyone else gets the one for where they are working.
  const all = await listLocations();
  const here = usageSideOf(all.find((l) => l.id === session.workLocationId)?.type);
  const sides: UsageSide[] = canWorkAtAnyLocation(session.role)
    ? (["lab", "outlet"] as const).filter((side) => all.some((l) => l.active && usageSideOf(l.type) === side))
    : here
      ? [here]
      : [];
  const nav =
    sides.length === 0
      ? shown
      : shown.flatMap((i) => (SPLIT_HREFS.includes(i.href) ? sides.map((side) => ({ ...i, section: side })) : [i]));

  const groups: SidebarGroup[] = GROUPS.map((g) => {
    const items = foldTabs(
      foldTabs(
        nav
          .filter((item) => item.section === g.section)
          .map(({ label, href }) => ({ label, href })),
        USAGE_HREFS,
        "Usage",
        {},
      ),
      TRANSFER_PAGE_HREFS,
      "Transfers",
      { icon: "swap", href: "/store/transfers" },
    );
    // The Outlet group has its own addresses for the shared pages (/outlet/transfers, not /store/transfers).
    // A Usage or Registers link says which kind of place it is for, so clicking it can move there (see keepToUsageSide).
    const side: UsageSide | undefined = g.section === "lab" || g.section === "outlet" ? g.section : undefined;
    const marked = items.map((i) => (side && SPLIT_HREFS.includes(i.href) ? { ...i, usageSide: side } : i));
    return {
      title: g.title,
      items: g.section === "outlet" ? marked.map((i) => ({ ...i, href: toOutletPath(i.href), match: i.match?.map(toOutletPath) })) : marked,
    };
  }).filter((g) => g.items.length > 0);

  // Each pair of Lab and Outlet links shares an address, so only the one for the kind of place being worked at lights up.
  return <SidebarNav groups={groups} activeGroup={here === "lab" ? "Lab" : "Outlet"} />;
}

async function TopBar() {
  // Does not redirect: SessionGate handles signed-out visitors.
  const session = await getSessionOrNull();
  if (!session) return null;

  // Where the person is working, set once here for every page. Supervisors and admins choose any location; everyone else
  // sees their own location, read-only, unless an admin gave them several, in which case they switch between those.
  // The name is looked up among all locations so a deactivated home still shows.
  const all = await listLocations();
  const anywhere = canWorkAtAnyLocation(session.role);
  // Store pages work at stores and Outlet pages at outlets, so the switcher offers only that kind there. Someone with a
  // few assigned locations is offered all of them on every page: switching to a place of the other kind moves them to
  // the matching page (see keepToSection), and the sidebar is built from where they work, so nothing else would get them there.
  const section = sectionOfPath((await headers()).get("x-pathname") ?? "");
  const choices = anywhere
    ? all.filter((l) => l.active && (section === null || (section === "store" ? l.type === "STORE" : l.type !== "STORE")))
    : all.filter((l) => l.active && session.locationChoices.includes(l.id));

  return (
    <>
      <SyncStatus userId={session.userId} />
      <DeviceConnect />
      <WorkLocationSwitcher
        locations={choices.map((l) => ({ id: l.id, name: l.name }))}
        value={session.workLocationId}
        currentName={all.find((l) => l.id === session.workLocationId)?.name ?? null}
        canChoose={anywhere || session.locationChoices.length > 1}
        setLocationAction={setWorkLocationAction}
      />
      <UserMenu name={session.name} roleName={session.roleName} logoutAction={logoutAction} />
    </>
  );
}

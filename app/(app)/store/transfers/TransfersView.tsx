import Link from "next/link";
import { redirect } from "next/navigation";
import { requireSession } from "@/server/auth/session";
import { can, canWorkAtAnyLocation, transferAccessFor } from "@/server/auth/permissions";
import { listActiveItemTypes, listActiveLocations } from "@/server/services/catalog.service";
import { loadActivity, resolveTab, type ActivityFilter, type ActivityScope, type ActivityTab } from "@/server/services/transfer-activity.service";
import { seesAllRequests } from "../requests/access";
import { createRequestAction } from "../requests/actions";
import { RequestForm } from "../requests/RequestForm";
import { ReceiveFlow } from "@/app/(app)/store/receive/OpenReceipt";
import { FormDialogGroup, type DialogSpec } from "@/components/forms/FormDialog";
import { ExportDetails } from "@/components/ui/ExportDetails";
import { ListFilter } from "@/components/ui/ListFilter";
import { Pagination } from "@/components/ui/Pagination";
import { REQUEST_STATUS_LABEL } from "@/types/requests";
import { TRANSFER_STATUS_LABEL } from "@/types/transfers";
import { panelClass, tabClass, tabListClass } from "@/components/ui/styles";
import { parsePage } from "@/lib/pagination";
import { inLabScope, labScope } from "@/lib/lab-scope";
import { ActivityTable } from "./ActivityTable";
import { CreateTransferForm } from "./CreateTransferForm";

export const metadata = { title: "Transfers" };

const EMPTY_TEXT: Record<ActivityTab, string> = {
  all: "Nothing yet.",
  requests: "No requests yet.",
  outgoing: "No transfers yet.",
  incoming: "Nothing has been sent to this location yet.",
};

type TransfersSearchParams = { tab?: string; page?: string; status?: string; type?: string; from?: string; to?: string };

/**
 * Stock requests, outgoing transfers and incoming transfers in one place. Everything follows the location the person is
 * working at (set in the app bar): requests asked by or sent to it, transfers leaving it, and transfers coming to it.
 * Transfers are for people who dispatch. The old Requests and Receive list pages send people here.
 *
 * Served at /store/transfers (and /outlet/transfers), and at /lab/transfers for the Lab section: there `canStart` is false,
 * so the lab can scan a slip to receive and ask for stock, but is not offered "Start transfer".
 */
export default async function TransfersView({
  searchParams,
  basePath = "/store/transfers",
  canStart = true,
}: {
  searchParams: Promise<TransfersSearchParams>;
  /** The address of the page being shown, so its tabs and page links stay on it. */
  basePath?: string;
  /** False hides the Start transfer button (the Lab section receives and requests, it does not send). */
  canStart?: boolean;
}) {
  const session = await requireSession();
  const access = transferAccessFor(session.role);
  if (!access.outgoing && !access.requests && !access.incoming) redirect("/dashboard");
  const sp = await searchParams;

  const canDispatch = can(session.role, "dispatch");
  const canCreateRequest = can(session.role, "create_request");
  const privileged = canWorkAtAnyLocation(session.role);

  // Requests: lab staff see their location's, store keepers the ones sent to their store, everyone else sees all of them.
  const workLocationId = session.workLocationId;
  const requestsNeedLocation = access.requests && !workLocationId && !seesAllRequests(session);
  // Requests asked by the location being worked at or sent to it. Report readers with no location of their own see all.
  const requestScope: ActivityScope["requests"] = !access.requests
    ? null
    : workLocationId && (privileged || !seesAllRequests(session))
      ? { involvingLocationId: workLocationId }
      : seesAllRequests(session)
        ? {}
        : null;
  // Outgoing leaves the location being worked at; incoming arrives there.
  const incomingTo = access.incoming ? workLocationId : null;
  const scope: ActivityScope = {
    requests: requestScope,
    outgoing: access.outgoing ? (workLocationId ? { fromLocationId: workLocationId } : {}) : null,
    incomingTo,
  };

  const tab = resolveTab(sp.tab, scope);
  const filter: ActivityFilter = {
    status: sp.status || undefined,
    // Just requests or just transfers only makes sense on All activity; the other tabs are already one kind.
    type: tab === "all" && (sp.type === "request" || sp.type === "transfer") ? sp.type : undefined,
    from: sp.from || undefined,
    to: sp.to || undefined,
  };
  const { items, info, counts, summary } = await loadActivity(scope, tab, parsePage(sp.page), filter);
  const filterParams = { status: filter.status, from: filter.from, to: filter.to };
  const tabHref = (key: ActivityTab) => {
    const qs = new URLSearchParams();
    if (key !== "all") qs.set("tab", key);
    for (const [k, v] of Object.entries(filterParams)) if (v) qs.set(k, v);
    const s = qs.toString();
    return s ? `${basePath}?${s}` : basePath;
  };
  // One list of statuses for requests and transfers; a status that only one of them has leaves the other empty.
  const statusOptions = [
    { value: "", label: "All statuses" },
    ...Object.entries({ ...REQUEST_STATUS_LABEL, ...TRANSFER_STATUS_LABEL }).map(([value, label]) => ({ value, label })),
  ];
  const filters = [
    ...(tab === "all"
      ? [
          {
            param: "type",
            label: "Type",
            searchable: false,
            options: [
              { value: "", label: "Requests and transfers" },
              { value: "request", label: "Requests" },
              { value: "transfer", label: "Transfers" },
            ],
          },
        ]
      : []),
    { param: "status", label: "Status", searchable: false, options: statusOptions },
    { param: "from", label: "From date", kind: "date" as const },
    { param: "to", label: "To date", kind: "date" as const },
  ];

  // The forms behind the three buttons open in pop-ups, so what they offer is loaded here.
  const showNewRequest = access.requests && canCreateRequest && (privileged || Boolean(session.homeLocationId));
  const needLocations = (canDispatch && canStart) || showNewRequest;
  const [locations, itemTypes] = await Promise.all([
    needLocations ? listActiveLocations() : [],
    showNewRequest ? listActiveItemTypes() : [],
  ]);
  const stores = locations.filter((l) => l.type === "STORE");
  const storeOptions = stores.map((s) => ({ id: s.id, name: s.name }));
  const canStartTransfer = canDispatch && stores.length > 0 && locations.length > 1;
  // The main store is the usual place stock leaves from, so it is preselected; otherwise the person's own store.
  const mainStore = stores.find((s) => s.code.toLowerCase() === "main-store" || s.name.trim().toLowerCase() === "main store");
  const homeStore = stores.find((s) => s.id === session.homeLocationId);

  const requestingOptions = privileged
    ? locations.filter((l) => l.type !== "STORE").map((l) => ({ id: l.id, name: l.name }))
    : undefined;
  // Lab staff ask for their own lab's items (those with no lab yet stay). Supervisors and admins pick the asking location
  // inside the form, so they are offered every item here.
  const labItems = privileged ? null : labScope(locations.find((l) => l.id === session.homeLocationId));
  const requestItems = inLabScope(itemTypes, labItems).map((i) => ({
    id: i.id,
    name: i.name,
    unit: i.unitOfMeasure,
    packSize: i.packSize,
  }));

  const dialogs: DialogSpec[] = [];
  if (incomingTo) {
    dialogs.push({
      buttonLabel: "Scan transfer slip",
      title: "Receive a transfer",
      wide: true,
      primary: false,
      content: <ReceiveFlow userId={session.userId} />,
    });
  }
  if (showNewRequest) {
    dialogs.push({
      buttonLabel: "New request",
      title: "New stock request",
      intro: "Choose the store and what you need. You can check and edit it before sending.",
      disabled: storeOptions.length === 0,
      primary: false,
      content: (
        <RequestForm
          action={createRequestAction}
          submitLabel="Save draft"
          items={requestItems}
          stores={storeOptions}
          requestingOptions={requestingOptions}
        />
      ),
    });
  }
  if (canDispatch && canStart) {
    dialogs.push({
      buttonLabel: "Start transfer",
      title: "Start a transfer",
      disabled: !canStartTransfer,
      primary: true,
      content: (
        <CreateTransferForm
          stores={storeOptions}
          destinations={locations.map((l) => ({ id: l.id, name: l.name }))}
          defaultStoreId={mainStore?.id ?? homeStore?.id}
        />
      ),
    });
  }

  const header = <h1 className="sr-only">Transfers</h1>;

  const cards = [
    { label: "Open requests", value: summary.openRequests },
    { label: "Draft transfers", value: summary.draftTransfers },
    { label: "Waiting to be received", value: summary.waitingToReceive },
  ].filter((c): c is { label: string; value: number } => c.value !== null);

  const tabs: { key: ActivityTab; label: string }[] = [{ key: "all", label: "All activity" }];
  if (counts.requests !== null) tabs.push({ key: "requests", label: `Requests (${counts.requests})` });
  if (counts.outgoing !== null) tabs.push({ key: "outgoing", label: `Outgoing (${counts.outgoing})` });
  if (counts.incoming !== null) tabs.push({ key: "incoming", label: `Incoming (${counts.incoming})` });

  const notices: string[] = [];
  if (requestsNeedLocation) notices.push("Your account has no location yet, so no requests are shown. Ask an admin to set one.");
  if (access.incoming && !incomingTo) {
    notices.push(
      privileged
        ? "Choose where you are working, at the top of the page, to receive stock and see what is coming to you."
        : "Your account has no home location, so you cannot receive stock. Ask an admin to set it.",
    );
  }
  if (canDispatch && canStart && !canStartTransfer) {
    notices.push("A transfer needs a STORE location to send from and at least one other location to send to. Ask an admin to add them.");
  }
  if (showNewRequest && storeOptions.length === 0) notices.push("There is no active store to ask. Ask an admin to add one.");

  return (
    <div className="flex flex-col gap-5">
      {/* The Export button prints the table as it is: nothing from around it (the cards, the tabs). */}
      <ExportDetails details={[]} />
      <FormDialogGroup header={header} dialogs={dialogs} />

      {cards.length > 0 ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {cards.map((c) => (
            <div key={c.label} className="rounded-xl border border-line bg-surface p-4">
              <p className="text-sm text-muted">{c.label}</p>
              <p className="mt-1 text-[28px] font-bold leading-tight tabular-nums">{c.value}</p>
            </div>
          ))}
        </div>
      ) : null}

      {notices.map((n) => (
        <p key={n} className="max-w-2xl rounded-xl border border-line bg-surface p-4 text-sm">
          {n}
        </p>
      ))}

      <div className="flex items-center gap-3">
        <nav aria-label="Transfers" className={`${tabListClass} min-w-0 flex-1`}>
          {tabs.map((t) => (
            <Link
              key={t.key}
              href={tabHref(t.key)}
              aria-current={t.key === tab ? "page" : undefined}
              className={tabClass(t.key === tab)}
            >
              {t.label}
            </Link>
          ))}
        </nav>
        {/* Export sits beside the filter and stays (greyed out) when a filter leaves no rows. */}
        <div data-export-slot="always" className="contents" />
        <ListFilter filters={filters} alignRight />
      </div>

      <section className={`${panelClass} overflow-x-auto px-2 py-1`}>
        <ActivityTable items={items} canOpen={access.outgoing} canDispatch={canDispatch} emptyText={EMPTY_TEXT[tab]} />
        <Pagination info={info} pathname={basePath} params={{ tab: tab === "all" ? undefined : tab, type: filter.type, ...filterParams }} noun="rows" />
      </section>
    </div>
  );
}

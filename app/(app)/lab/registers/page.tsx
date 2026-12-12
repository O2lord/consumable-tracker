import Link from "next/link";
import type { ReactNode } from "react";
import { Suspense } from "react";
import { requirePermission } from "@/server/auth/session";
import { can } from "@/server/auth/permissions";
import {
  listHandoffMarks,
  listEntryIdsSentDuring,
  listDestinations,
  listIncoming,
  listOutgoing,
  listReturnRequestsToAnswer,
} from "@/server/services/handoff.service";
import { listLocations } from "@/server/services/catalog.service";
import { listCollectionRegister, listIssueRegister, REGISTER_ROW_CAP } from "@/server/services/register.service";
import { isIsoDate } from "@/server/services/report.service";
import { ExportMenu } from "@/components/ui/ExportMenu";
import { ListSearch } from "@/components/ui/ListSearch";
import { Pagination } from "@/components/ui/Pagination";
import { RowDetailsButton } from "@/components/registers/RowDetailsButton";
import { HandoffsButton, type HandoffItem, type ReturnRequestItem } from "@/components/registers/HandoffsButton";
import { CancelForm, ConfirmForm, RequestReturnForm, SendOnForm, WithdrawReturnForm } from "@/app/(app)/lab/usage/handoffs/HandoffForms";
import { FilterButton } from "@/components/registers/FilterButton";
import { BulkSelectProvider, RowCheck, SelectAllCheck, type RowKind } from "@/components/registers/BulkSelect";
import { Tag } from "@/components/ui/Tag";
import { tableClass, tabClass, tdClass as baseTdClass, thClass, warnCalloutClass } from "@/components/ui/styles";
import { lagosDay } from "@/lib/day-code";
import { pageOfArray, parsePage } from "@/lib/pagination";
import {
  COLLECTION_SCREEN_COLUMNS,
  ISSUE_SCREEN_COLUMNS,
  collectionDetails,
  collectionDetailsTitle,
  issueDetails,
  issueDetailsTitle,
  issueScreenCells,
  collectionScreenCells,
  type RegisterTab,
} from "@/lib/register-format";

export const metadata = { title: "Registers" };

// The registers show names, so they are read by day and only by people given view_registers (Admin > Roles).
// 20 rows a page. The page opens on today's issue register; the date range is chosen in the Filter pop-up.
const PAGE_SIZE = 20;
// Cells are centred up and down so the text lines up with the eye button on every row.
const tdClass = baseTdClass.replace("align-top", "align-middle");
const handoffTime = (d: Date) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }).format(d);

/** Wraps the table in the tick-box state only when the person can send on; everyone else just gets the table. */
function MaybeBulk({
  on,
  workLocationId,
  destinations,
  children,
}: {
  on: boolean;
  workLocationId: string;
  destinations: { id: string; name: string }[];
  children: ReactNode;
}) {
  return on ? (
    <BulkSelectProvider workLocationId={workLocationId} destinations={destinations}>
      {children}
    </BulkSelectProvider>
  ) : (
    <>{children}</>
  );
}

export default async function RegistersPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; from?: string; to?: string; q?: string; page?: string }>;
}) {
  const session = await requirePermission("view_registers");
  const sp = await searchParams;
  const tab: RegisterTab = sp.tab === "collection" ? "collection" : "issue";
  const today = lagosDay(new Date());
  let from = isIsoDate(sp.from) ? sp.from : today;
  let to = isIsoDate(sp.to) ? sp.to : from;
  if (from > to) [from, to] = [to, from];
  const q = (sp.q ?? "").trim().slice(0, 100);
  // The registers follow the location chosen in the top bar (work_any_location people pick it there, everyone else has
  // their home location). With none chosen, every department shows.
  const department = session.workLocationId ?? undefined;
  // Send on: only on the Collection register, only for people who can collect bottles, and only when a working
  // location is chosen (a bottle can only be sent on by the location holding it).
  const sendLocationId = session.workLocationId ?? null;
  const canSend = tab === "collection" && sendLocationId !== null && can(session.role, "manage_handoffs");
  // A bottle is listed on the day it was collected and again on the day it was sent on, so a send never rewrites
  // an earlier day: that day's row stays as it was.
  const sentOnIds = canSend ? (await listEntryIdsSentDuring(sendLocationId!, from, to)).map((s) => s.entryId) : [];
  const range = { from, to, q: q || undefined, locationId: department, alsoEntryIds: sentOnIds };

  const [issue, collection] = await Promise.all([
    tab === "issue" ? listIssueRegister(range) : null,
    tab === "collection" ? listCollectionRegister(range) : null,
  ]);
  const page = parsePage(sp.page);
  const issuePaged = issue ? pageOfArray(issue.rows, page, PAGE_SIZE) : null;
  const collectionPaged = collection ? pageOfArray(collection.rows, page, PAGE_SIZE) : null;
  // Both carry the same paging numbers, so the pager and the counts read from whichever tab is showing.
  const paged = issuePaged ?? collectionPaged!;
  const result = issue ?? collection!;

  const query = (over: Record<string, string | undefined> = {}) => {
    const qs = new URLSearchParams();
    const all: Record<string, string | undefined> = { tab, from, to, q: q || undefined, ...over };
    for (const [k, v] of Object.entries(all)) if (v) qs.set(k, v);
    return qs.toString();
  };
  const tabHref = (t: RegisterTab) => `/lab/registers?${query({ tab: t, page: undefined })}`;
  const filterOn = from !== today || to !== today;
  const resetHref = `/lab/registers?${new URLSearchParams({ tab, ...(q ? { q } : {}) }).toString()}`;
  const pagerParams = { tab, from, to, q: q || undefined };
  const columns = tab === "issue" ? ISSUE_SCREEN_COLUMNS : COLLECTION_SCREEN_COLUMNS;
  const issueIxCol = ISSUE_SCREEN_COLUMNS.indexOf("IX no.");
  const nameCol = COLLECTION_SCREEN_COLUMNS.indexOf("Name");
  const collectionIxCol = COLLECTION_SCREEN_COLUMNS.indexOf("IX no.");

  const [marks, destinations, incomingRows, outgoingRows, requestRows, allLocations] = canSend
    ? await Promise.all([
        listHandoffMarks(collectionPaged!.rows.map((r) => r.id)),
        listDestinations(sendLocationId),
        listIncoming(sendLocationId),
        listOutgoing(sendLocationId),
        listReturnRequestsToAnswer(sendLocationId),
        listLocations(),
      ])
    : [null, [], [], [], [], []];
  const locationName = allLocations.find((l) => l.id === sendLocationId)?.name ?? "This location";
  const toItem = (h: (typeof incomingRows)[number], other: string): HandoffItem => ({
    id: h.id,
    serial: h.serial,
    otherLocation: other,
    fromDayCode: h.fromDayCode,
    tests: h.tests.join(", "),
    sent: handoffTime(h.sentAt),
    sentBy: h.sentByName,
    note: h.note,
  });
  const incomingItems = incomingRows.map((h) => toItem(h, h.fromLocationName));
  const outgoingItems = outgoingRows.map((h) => toItem(h, h.toLocationName));
  const requestItems: ReturnRequestItem[] = requestRows.map((q) => ({
    id: q.id,
    serial: q.serial,
    askedBy: q.requesterLocationName,
    askedByName: q.requestedByName,
    dayCode: q.holderDayCode ?? "-",
    tests: q.tests.join(", "),
    asked: handoffTime(q.requestedAt),
    note: q.note,
  }));
  const tableColumns = columns.length + 1 + (canSend ? 1 : 0);

  /**
   * A hand-off only shows from the day it was sent. Looking at an earlier day, the row stays as it was then: no
   * colour change and no actions, because the bottle has since been sent on and that is recorded on the day it happened.
   */
  const markFor = (entryId: string) => {
    const m = marks?.get(entryId);
    return m && m.sentDay <= to ? m : undefined;
  };
  const sentAfterViewedDays = (entryId: string) => {
    const m = marks?.get(entryId);
    return !!m && m.sentDay > to;
  };

  /** Colour coding: green = the bottle is here, amber = it has been sent on (waiting or confirmed). */
  const kindOf = (entryId: string): RowKind => {
    if (sentAfterViewedDays(entryId)) return "locked";
    const mark = markFor(entryId);
    if (!mark) return "here";
    if (mark.status === "CONFIRMED" && !mark.openRequestId && mark.canAskBack) return "askable";
    return "locked";
  };

  /**
   * What can be done with one collection row, shown in its details pop-up so the table stays uncrowded: send it on,
   * take it back while it waits, or ask for it back once the other location has confirmed it.
   */
  const actionsFor = (entryId: string) => {
    if (sentAfterViewedDays(entryId)) return null;
    const mark = markFor(entryId);
    if (!mark) {
      return (
        <div className="flex flex-col gap-2 rounded-xl bg-ok-soft p-3">
          <p className="text-sm font-semibold text-ok">
            Here: this bottle is with you.{" "}
            <span className="font-normal text-xs text-zinc-600">You can take it back until the other location confirms it.</span>
          </p>
          <SendOnForm entryId={entryId} workLocationId={sendLocationId!} destinations={destinations} large />
        </div>
      );
    }
    if (mark.status === "SENT") {
      return (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-warn-soft p-3">
          <p className="text-sm font-semibold text-warn">Sent: waiting for {mark.toLocationName} to confirm.</p>
          <CancelForm handoffId={mark.handoffId} workLocationId={sendLocationId!} />
        </div>
      );
    }
    if (mark.returningHandoffId) {
      return (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-ok-soft p-3">
          <p className="text-sm font-semibold text-ok">{mark.toLocationName} sent it back. Collect it when it arrives.</p>
          <ConfirmForm handoffId={mark.returningHandoffId} workLocationId={sendLocationId!} large />
        </div>
      );
    }
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-warn-soft p-3">
        <p className="text-sm font-semibold text-warn">
          {mark.openRequestId ? `Sent to ${mark.toLocationName}. You asked for it back.` : `Sent to ${mark.toLocationName} and confirmed.`}
        </p>
        {mark.openRequestId ? (
          <WithdrawReturnForm requestId={mark.openRequestId} workLocationId={sendLocationId!} />
        ) : mark.canAskBack ? (
          <RequestReturnForm handoffId={mark.handoffId} workLocationId={sendLocationId!} fromName={mark.toLocationName} large />
        ) : null}
      </div>
    );
  };
  return (
    <div className="flex flex-col gap-6">
      <h1 className="sr-only">Registers</h1>

      <nav aria-label="Registers" className="flex w-full max-w-md gap-1 overflow-x-auto rounded-xl bg-[var(--track)] p-1">
        <Link href={tabHref("issue")} aria-current={tab === "issue" ? "page" : undefined} className={tabClass(tab === "issue")}>
          Issue register
        </Link>
        <Link href={tabHref("collection")} aria-current={tab === "collection" ? "page" : undefined} className={tabClass(tab === "collection")}>
          Collection register
        </Link>
      </nav>

      <MaybeBulk on={canSend} workLocationId={sendLocationId ?? ""} destinations={destinations}>
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-60 flex-1">
          <Suspense fallback={null}>
            <ListSearch placeholder="Search name, invoice, code, test, bottle" className="w-full max-w-md" />
          </Suspense>
        </div>
        {canSend ? (
          <HandoffsButton
            workLocationId={sendLocationId!}
            locationName={locationName}
            incoming={incomingItems}
            returnRequests={requestItems}
            outgoing={outgoingItems}
          />
        ) : null}
        <FilterButton tab={tab} from={from} to={to} q={q || undefined} active={filterOn} resetHref={resetHref} />
        <ExportMenu
          choices={[
            { label: "Excel (.xlsx)", href: `/api/registers/export?${query({ format: "xlsx", page: undefined })}` },
            { label: "CSV", href: `/api/registers/export?${query({ format: "csv", page: undefined })}` },
            { label: "PDF", href: `/api/registers/export?${query({ format: "pdf", page: undefined })}`, newTab: true },
          ]}
        />
      </div>

      {result.truncated ? (
        <p className={warnCalloutClass}>
          This range holds more than {REGISTER_ROW_CAP.toLocaleString("en-GB")} rows, so the list stops early. Choose fewer
          days to see all of it.
        </p>
      ) : null}

      <section className="overflow-x-auto rounded-xl border border-line bg-surface px-2 py-1">
        <table className={tableClass}>
          <thead>
            <tr>
              {canSend && collectionPaged ? (
                <SelectAllCheck
                  className={`${thClass} w-8`}
                  rows={collectionPaged.rows.map((r) => ({ id: r.id, kind: kindOf(r.id) }))}
                />
              ) : null}
              <th className={`${thClass} w-12`}>
                <span className="sr-only">Details</span>
              </th>
              {columns.map((c) => (
                <th key={c} className={thClass}>
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {issuePaged
              ? issuePaged.rows.map((r) => (
                  <tr key={r.id}>
                    <td className={tdClass}>
                      <RowDetailsButton title={issueDetailsTitle(r)} lines={issueDetails(r)} />
                    </td>
                    {issueScreenCells(r).map((cell, i) => (
                      <td key={i} className={`${tdClass} ${i === issueIxCol ? "font-mono" : ""}`}>
                        {cell || "-"}
                      </td>
                    ))}
                  </tr>
                ))
              : null}
            {collectionPaged
              ? collectionPaged.rows.map((r) => {
                  const mark = canSend ? markFor(r.id) : undefined;
                  return (
                  <tr key={r.id}>
                    {canSend ? <RowCheck className={`${tdClass} w-8`} id={r.id} kind={kindOf(r.id)} label={r.dayCode} /> : null}
                    <td className={tdClass}>
                      <RowDetailsButton title={collectionDetailsTitle(r)} lines={collectionDetails(r)}>
                        {canSend ? <div className="w-full">{actionsFor(r.id)}</div> : null}
                      </RowDetailsButton>
                    </td>
                    {collectionScreenCells(r).map((cell, i) => (
                      <td key={i} className={`${tdClass} ${i === collectionIxCol ? "font-mono" : ""}`}>
                        {i === 0 ? (
                          <Tag tone={mark ? "warn" : "ok"}>{cell}</Tag>
                        ) : i === nameCol && r.patientName === null ? (
                          <span className="text-zinc-500" title="Issued before the registers went live, so there are no patient details to copy">
                            -
                          </span>
                        ) : (
                          cell || "-"
                        )}
                      </td>
                    ))}
                  </tr>
                  );
                })
              : null}
            {result.rows.length === 0 ? (
              <tr>
                <td className={tdClass} colSpan={tableColumns}>
                  {q || department
                    ? "No rows match that search in this period."
                    : tab === "issue"
                      ? "No bottles were issued in this period."
                      : "No bottles were collected in this period."}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
        <Pagination info={paged} pathname="/lab/registers" params={pagerParams} noun="rows" />
      </section>
      </MaybeBulk>
    </div>
  );
}

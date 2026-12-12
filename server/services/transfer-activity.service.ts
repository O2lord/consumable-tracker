// The Transfers page: stock requests, outgoing transfers and incoming transfers in one list. Each source keeps the
// scoping its own page always had (the caller works that out from the person's role and location and passes it in), and
// this file only gathers them: counts for the summary cards and tabs, and one newest-first page of rows.

import { TRANSFER_STATUSES, type TransferStatus } from "../domain/types";
import { pageInfo, type PageInfo } from "../../lib/pagination";
import { countRequests, listRequests, type RequestListRow } from "./request.service";
import { countTransfers, listTransfers, type TransferListRow } from "./transfer.service";

export type ActivityTab = "all" | "requests" | "outgoing" | "incoming";

export interface ActivityScope {
  /** Filters for the requests this person may see, or null when requests are not theirs to see. */
  requests: { requestingLocationId?: string; storeLocationId?: string; involvingLocationId?: string } | null;
  /** Transfers sent from a location, or null when this person does not dispatch. Without a location: every transfer. */
  outgoing: { fromLocationId?: string } | null;
  /** The location this person receives at, or null when they cannot receive or have not chosen one. */
  incomingTo: string | null;
}

/** What the person narrowed the list to with the filter button. All parts are optional. */
export interface ActivityFilter {
  /** A request or transfer status, for example "APPROVED" or "RECEIVED". */
  status?: string;
  /** On All activity only: just requests, or just transfers. */
  type?: "request" | "transfer";
  /** yyyy-mm-dd, both ends included. Matched against the day the request or transfer was created. */
  from?: string;
  to?: string;
}

export type ActivityItem =
  | { kind: "request"; createdAt: Date; row: RequestListRow }
  | { kind: "transfer"; createdAt: Date; row: TransferListRow };

export interface ActivityCounts {
  /** null: this person has no access to that list. */
  requests: number | null;
  outgoing: number | null;
  incoming: number | null;
}

export interface ActivitySummary {
  openRequests: number | null;
  draftTransfers: number | null;
  waitingToReceive: number | null;
}

// Transfers that have reached the destination or are on their way, which is what the Receive page always listed.
const INCOMING_STATUSES: readonly TransferStatus[] = [
  "DISPATCHED",
  "RECEIVING",
  "RECEIVED",
  "RECEIVED_WITH_DISCREPANCY",
  "DISCREPANCY_RESOLVED",
];
const WAITING_STATUSES: readonly TransferStatus[] = ["DISPATCHED", "RECEIVING"];
// A request is open until it is fulfilled, rejected, closed or cancelled.
const OPEN_REQUEST_STATUSES = ["DRAFT", "SUBMITTED", "APPROVED", "PARTIALLY_FULFILLED"] as const;
const REQUEST_STATUSES = ["DRAFT", "SUBMITTED", "APPROVED", "REJECTED", "PARTIALLY_FULFILLED", "FULFILLED", "CLOSED", "CANCELLED"];

type RequestStatuses = NonNullable<NonNullable<Parameters<typeof countRequests>[0]>["statuses"]>;

/** The tab to show: the one asked for if this person may use it, otherwise All activity. */
export function resolveTab(raw: string | undefined, scope: ActivityScope): ActivityTab {
  if (raw === "requests" && scope.requests) return "requests";
  if (raw === "outgoing" && scope.outgoing) return "outgoing";
  if (raw === "incoming" && scope.incomingTo) return "incoming";
  return "all";
}

function newestFirst(a: ActivityItem, b: ActivityItem): number {
  return b.createdAt.getTime() - a.createdAt.getTime() || (a.row.id < b.row.id ? 1 : -1);
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The filter's days as a created-between range: from the start of the first day to the start of the day after the last. */
function dateRange(filter: ActivityFilter): { createdFrom?: Date; createdBefore?: Date } {
  const range: { createdFrom?: Date; createdBefore?: Date } = {};
  if (filter.from && DAY.test(filter.from)) {
    const d = new Date(`${filter.from}T00:00:00`);
    if (!Number.isNaN(d.getTime())) range.createdFrom = d;
  }
  if (filter.to && DAY.test(filter.to)) {
    const d = new Date(`${filter.to}T00:00:00`);
    if (!Number.isNaN(d.getTime())) {
      d.setDate(d.getDate() + 1);
      range.createdBefore = d;
    }
  }
  return range;
}

export async function loadActivity(
  scope: ActivityScope,
  tab: ActivityTab,
  page: number,
  filter: ActivityFilter = {},
): Promise<{ items: ActivityItem[]; info: PageInfo; counts: ActivityCounts; summary: ActivitySummary }> {
  const range = dateRange(filter);
  const status = filter.status;
  // A status only fits one kind of row (or both, like "Draft"); a source it does not fit shows nothing.
  const requestStatusOk = !status || REQUEST_STATUSES.includes(status);
  const transferStatusOk = !status || (TRANSFER_STATUSES as readonly string[]).includes(status);
  const requestStatuses = status && requestStatusOk ? ([status] as unknown as RequestStatuses) : undefined;

  const requestBase = scope.requests;
  const requestFilter = requestBase && requestStatusOk ? { ...requestBase, ...range, statuses: requestStatuses } : null;

  const outgoingBase = scope.outgoing;
  const outgoingFilter =
    outgoingBase && transferStatusOk
      ? { ...outgoingBase, ...range, statuses: status ? ([status] as TransferStatus[]) : undefined }
      : null;

  // Incoming only ever lists transfers that have been sent, so a status such as "Draft" leaves it empty.
  const incomingStatuses = status
    ? INCOMING_STATUSES.includes(status as TransferStatus)
      ? ([status] as TransferStatus[])
      : null
    : INCOMING_STATUSES;
  const incomingFilter =
    scope.incomingTo && incomingStatuses
      ? { statuses: incomingStatuses, toLocationId: scope.incomingTo, ...range }
      : null;

  // The Incoming tab is what still has to be received. Once a transfer is received it leaves the tab, and stays in
  // All activity (and in Outgoing for the sender).
  const waitingStatuses = status
    ? WAITING_STATUSES.includes(status as TransferStatus)
      ? ([status] as TransferStatus[])
      : null
    : WAITING_STATUSES;
  const incomingTabFilter =
    scope.incomingTo && waitingStatuses
      ? { statuses: waitingStatuses, toLocationId: scope.incomingTo, ...range }
      : null;

  // All activity shows each transfer once: a dispatcher's list is the transfers leaving this location plus the ones
  // arriving, so it is read as one "involving this location" list rather than two merged ones.
  const allTransfersFilter = outgoingFilter
    ? {
        ...(outgoingFilter.fromLocationId ? { involvingLocationId: outgoingFilter.fromLocationId } : {}),
        ...range,
        statuses: outgoingFilter.statuses,
      }
    : incomingFilter;
  const wantRequests = filter.type !== "transfer";
  const wantTransfers = filter.type !== "request";

  const zero = Promise.resolve(0);
  const [requests, outgoing, incoming, allTransfers, openRequests, draftTransfers, waitingToReceive] = await Promise.all([
    scope.requests ? (requestFilter ? countRequests(requestFilter) : zero) : null,
    scope.outgoing ? (outgoingFilter ? countTransfers(outgoingFilter) : zero) : null,
    scope.incomingTo ? (incomingTabFilter ? countTransfers(incomingTabFilter) : zero) : null,
    allTransfersFilter && wantTransfers ? countTransfers(allTransfersFilter) : zero,
    // The cards describe the location as it is now, so the filter does not change them.
    scope.requests ? countRequests({ ...scope.requests, statuses: OPEN_REQUEST_STATUSES }) : null,
    scope.outgoing ? countTransfers({ ...scope.outgoing, statuses: ["DRAFT"] }) : null,
    scope.incomingTo ? countTransfers({ statuses: WAITING_STATUSES, toLocationId: scope.incomingTo }) : null,
  ]);
  const counts: ActivityCounts = { requests, outgoing, incoming };
  const summary: ActivitySummary = { openRequests, draftTransfers, waitingToReceive };

  if (tab === "requests" && requestFilter) {
    const info = pageInfo(page, requests ?? 0);
    const rows = await listRequests({ ...requestFilter, limit: info.pageSize, offset: info.offset });
    return { items: rows.map((row) => ({ kind: "request", createdAt: row.createdAt, row })), info, counts, summary };
  }
  if (tab === "outgoing" || tab === "incoming") {
    const filterFor = tab === "outgoing" ? outgoingFilter : incomingTabFilter;
    const info = pageInfo(page, (tab === "outgoing" ? outgoing : incoming) ?? 0);
    if (!filterFor) return { items: [], info, counts, summary };
    const rows = await listTransfers({ ...filterFor, limit: info.pageSize, offset: info.offset });
    return { items: rows.map((row) => ({ kind: "transfer", createdAt: row.createdAt, row })), info, counts, summary };
  }

  // All activity: two newest-first lists merged. Each source is read down to the end of the wanted page, so the merge is
  // exact; the pages deep in a long history read more rows, which is fine for a list that is mostly read from the top.
  const total = (wantRequests ? (requests ?? 0) : 0) + (wantTransfers ? allTransfers : 0);
  const info = pageInfo(page, total);
  const take = info.offset + info.pageSize;
  const [requestRows, transferRows] = await Promise.all([
    requestFilter && wantRequests ? listRequests({ ...requestFilter, limit: take }) : [],
    allTransfersFilter && wantTransfers ? listTransfers({ ...allTransfersFilter, limit: take }) : [],
  ]);
  const merged: ActivityItem[] = [
    ...requestRows.map((row): ActivityItem => ({ kind: "request", createdAt: row.createdAt, row })),
    ...transferRows.map((row): ActivityItem => ({ kind: "transfer", createdAt: row.createdAt, row })),
  ].sort(newestFirst);
  return { items: merged.slice(info.offset, take), info, counts, summary };
}

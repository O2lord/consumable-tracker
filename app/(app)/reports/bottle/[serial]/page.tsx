import Link from "next/link";
import type { ReactNode } from "react";
import { requirePermission } from "@/server/auth/session";
import { getBottleReport } from "@/server/services/report.service";
import { listCustodyHistory, listReturnRequestsForUnit } from "@/server/services/handoff.service";
import { tableClass, tdClass, thClass } from "@/components/ui/styles";
import { IssueHistoryButton, type IssueRow } from "./IssueHistoryButton";
import { MovementHistory } from "./MovementHistory";

export const metadata = { title: "Bottle history" };

const readable = (value: string) => value.toLowerCase().replace(/_/g, " ");

/** Timeline heading for an event: "Stocked", "Returned (used)", ... */
function eventLabel(type: string) {
  if (type === "RETURNED") return "Returned (used)";
  if (type === "RETURNED_UNUSED") return "Returned (unused)";
  const text = readable(type);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const timelineDate = (d: Date) =>
  d.toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });

function PinIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 21s-7-6.2-7-11a7 7 0 1 1 14 0c0 4.8-7 11-7 11z" />
      <circle cx="12" cy="10" r="2.5" />
    </svg>
  );
}

export default async function BottleHistoryPage({ params }: { params: Promise<{ serial: string }> }) {
  await requirePermission("view_reports");
  const { serial } = await params;
  const report = await getBottleReport(decodeURIComponent(serial));

  if (!report) {
    return (
      <div className="flex max-w-xl flex-col gap-3">
        <h1 className="text-[22px] font-bold tracking-tight">Bottle not found</h1>
        <p className="text-sm text-zinc-500">No bottle with that serial is in the system. Check the label and try again.</p>
        <Link href="/reports/bottle" className="text-sm underline">
          Search again
        </Link>
      </div>
    );
  }

  const { unit, history, issuedFor } = report;
  const custody = await listCustodyHistory(unit.id);
  const returnRequests = await listReturnRequestsForUnit(unit.id);

  const issueRows: IssueRow[] = issuedFor.map((l) => ({
    reference: `${l.referenceType.toLowerCase()} ${l.referenceRef}${l.testCode ? ` (${l.testCode})` : ""}`,
    patient: l.patientHospitalNo ?? "-",
    payment: readable(l.paymentCheck),
    overrideReason: l.overrideReason ?? null,
    collectedBy: [l.collectorType, l.collectorName].filter(Boolean).join(": ") || "-",
    issued: l.issuedAt.toLocaleString("en-GB"),
    status: l.clearedAt ? `cleared ${l.clearedAt.toLocaleString("en-GB")}` : "active",
  }));

  /** Extra info for one event (issue history button, batch link, transfer, reason, note). Null when there is none. */
  const detailsFor = (h: (typeof history)[number]): ReactNode => {
    if (h.type === "ISSUED") {
      return <IssueHistoryButton rows={issueRows} serial={unit.serial} />;
    }
    const parts: ReactNode[] = [];
    if (h.type === "STOCKED") {
      parts.push(
        <Link key="batch" href={`/reports/batch/${encodeURIComponent(unit.batchCode)}`} className="font-mono underline">
          {unit.batchCode}
        </Link>,
      );
    }
    if (h.transferCode) {
      parts.push(
        <span key="transfer">
          transfer{" "}
          <Link href={`/store/transfers/${encodeURIComponent(h.transferCode)}`} className="font-mono underline">
            {h.transferCode}
          </Link>
        </span>,
      );
    }
    const text = [h.reasonCode ?? "", h.note ?? ""].filter(Boolean).join(", ");
    if (text) parts.push(<span key="text">{text}</span>);
    if (parts.length === 0) return null;
    return (
      <>
        {parts.map((p, i) => (
          <span key={i}>
            {i > 0 ? ", " : null}
            {p}
          </span>
        ))}
      </>
    );
  };

  /** One line of the bottle's story: a stock event or a step of a hand-off, so both read in one timeline. */
  type Entry = {
    id: string;
    at: Date;
    label: string;
    event: string;
    change: string;
    where: string;
    by: string;
    details: ReactNode;
    /** A hand-off line: `where` is "From -> To" and the timeline reads "From -> To by Person". */
    moved?: boolean;
  };

  const eventEntries: Entry[] = history.map((h) => ({
    id: h.id,
    at: h.occurredAt,
    label: eventLabel(h.type),
    event: readable(h.type),
    change: h.fromState ? `${readable(h.fromState)} to ${readable(h.toState ?? "")}` : h.toState ? readable(h.toState) : "-",
    where: h.locationName,
    by: h.userName,
    details: detailsFor(h),
  }));

  // A hand-off gives up to two lines: sent (at the sender), then received or taken back.
  const custodyEntries: Entry[] = [];
  for (const c of custody) {
    custodyEntries.push({
      id: `${c.id}-sent`,
      at: c.sentAt,
      label: "Sent on",
      event: "sent on",
      change: "-",
      where: `${c.fromLocationName} -> ${c.toLocationName}`,
      moved: true,
      by: c.sentByName,
      details: [
        `day code ${c.fromDayCode}`,
        c.status === "SENT" ? "waiting to be confirmed" : "",
        c.note ? `note: ${c.note}` : "",
      ]
        .filter(Boolean)
        .join(", "),
    });
    if (c.status === "CONFIRMED" && c.confirmedAt) {
      custodyEntries.push({
        id: `${c.id}-confirmed`,
        at: c.confirmedAt,
        label: "Received",
        event: "hand-off confirmed",
        change: "-",
        where: c.toLocationName,
        by: c.confirmedByName ?? "-",
        details: c.toDayCode ? `day code ${c.toDayCode}` : null,
      });
    }
    if (c.status === "CANCELLED" && c.cancelledAt) {
      custodyEntries.push({
        id: `${c.id}-cancelled`,
        at: c.cancelledAt,
        label: "Taken back",
        event: "hand-off cancelled",
        change: "-",
        where: `${c.fromLocationName} -> ${c.toLocationName}`,
        moved: true,
        by: "-",
        details: null,
      });
    }
  }

  // A return request gives a line when it was made and, unless it was accepted (the hand-off back is its own "Sent on"
  // line), a line when it was answered.
  for (const q of returnRequests) {
    custodyEntries.push({
      id: `${q.id}-asked`,
      at: q.requestedAt,
      label: "Asked for it back",
      event: "return requested",
      change: "-",
      where: q.requesterLocationName,
      by: q.requestedByName,
      details: [`asked ${q.holderLocationName} to send it back`, q.note ? `note: ${q.note}` : ""].filter(Boolean).join(", "),
    });
    if (q.status === "DECLINED" && q.resolvedAt) {
      custodyEntries.push({
        id: `${q.id}-declined`,
        at: q.resolvedAt,
        label: "Return declined",
        event: "return declined",
        change: "-",
        where: q.holderLocationName,
        by: q.resolvedByName ?? "-",
        details: "kept the bottle",
      });
    }
    if (q.status === "WITHDRAWN" && q.resolvedAt) {
      custodyEntries.push({
        id: `${q.id}-withdrawn`,
        at: q.resolvedAt,
        label: "Request withdrawn",
        event: "return request withdrawn",
        change: "-",
        where: q.requesterLocationName,
        by: q.resolvedByName ?? "-",
        details: `no longer asking ${q.holderLocationName}`,
      });
    }
  }

  const entries = [...eventEntries, ...custodyEntries].sort((a, b) => a.at.getTime() - b.at.getTime());

  const tableView = (
    <section className="overflow-x-auto rounded-xl border border-line bg-surface px-2 py-1">
      <table className={tableClass}>
        <thead>
          <tr>
            <th className={thClass}>When</th>
            <th className={thClass}>Event</th>
            <th className={thClass}>Change</th>
            <th className={thClass}>Where</th>
            <th className={thClass}>By</th>
            <th className={thClass}>Details</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((e) => (
            <tr key={e.id}>
              <td className={tdClass}>{e.at.toLocaleString("en-GB")}</td>
              <td className={tdClass}>{e.event}</td>
              <td className={tdClass}>{e.change}</td>
              <td className={tdClass}>{e.where}</td>
              <td className={tdClass}>{e.by}</td>
              <td className={tdClass}>{e.details ?? "-"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );

  const timelineView = (
    <section className="rounded-xl border border-line bg-surface px-5 py-5">
      <ol className="relative ml-1.5 border-l-2 border-line">
        {entries.map((e) => (
          <li key={e.id} className="relative pb-6 pl-6 last:pb-0">
            <span aria-hidden="true" className="absolute -left-[7px] top-1.5 h-3 w-3 rounded-full bg-brand" />
            <p className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-base font-bold">{e.label}</span>
              <span className="text-sm text-zinc-500">{timelineDate(e.at)}</span>
            </p>
            {/* A div, not a p: details can hold the issue-history button, whose pop-up (dialog, heading, table) cannot sit inside a paragraph. */}
            <div className="mt-0.5 text-sm text-zinc-500">
              {e.where}
              {e.by !== "-" ? (e.moved ? <> by {e.by}</> : <> · {e.by}</>) : null}
              {e.details ? <> · {e.details}</> : null}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="sr-only">{unit.serial}</h1>
        <p className="flex flex-wrap items-center gap-x-1.5 text-sm text-zinc-500">
          <span>
            {unit.itemName}
            {unit.lotNo ? `, lot ${unit.lotNo}` : ""}
            {unit.expiryDate ? `, expires ${unit.expiryDate}` : ""}.
          </span>
          <span>Current location:</span>
          <Link href={`/reports/location/${unit.locationId}`} className="inline-flex items-center gap-1 font-medium text-ink underline">
            <PinIcon />
            {unit.locationName}
          </Link>
        </p>
      </div>

      <MovementHistory timeline={timelineView} table={tableView} />
    </div>
  );
}

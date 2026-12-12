import Link from "next/link";
import { requirePermission } from "@/server/auth/session";
import { can } from "@/server/auth/permissions";
import { listActiveLocations } from "@/server/services/catalog.service";
import { listOpenDiscrepanciesForTransfer } from "@/server/services/discrepancy.service";
import { tableClass, tdClass, thClass } from "@/components/ui/styles";
import { StatCard } from "@/components/ui/StatCard";
import { Tag } from "@/components/ui/Tag";
import { Pagination } from "@/components/ui/Pagination";
import { pageOfArray, parsePage } from "@/lib/pagination";
import { formatQuantity } from "@/lib/units";
import { ListSearch } from "@/components/ui/ListSearch";
import { ExportTableData } from "@/components/ui/ExportTableData";
import { ExportDetails } from "@/components/ui/ExportDetails";
import { TRANSFER_STATUS_LABEL } from "@/types/transfers";
import { TraceButton } from "../TraceButton";

export const metadata = { title: "Transfer discrepancies" };

/** Items per page here: a transfer can hold hundreds of missing bottles, and each row carries its own Trace button. */
const ITEMS_PER_PAGE = 25;

/** A quantity worded for people: "10 pieces" when the line is counted in loose pieces, otherwise the bare number. */
function amount(n: number, inPieces: boolean): string {
  return inPieces ? `${n.toLocaleString("en-GB")} ${n === 1 ? "piece" : "pieces"}` : formatQuantity(n);
}

function decodeCode(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export default async function TransferDiscrepanciesPage({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>;
  searchParams: Promise<{ q?: string; page?: string; item?: string }>;
}) {
  const session = await requirePermission("view_discrepancies");
  const code = decodeCode((await params).code);
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 100) : "";
  // Arriving from a label scan: the serial of the bottle whose Trace pop-up should open straight away.
  const focusSerial = typeof sp.item === "string" ? sp.item.trim().slice(0, 100) : "";
  const canResolve = can(session.role, "resolve_discrepancy");
  const canSeeHistory = can(session.role, "view_reports");
  const canOpenTransfer = can(session.role, "dispatch") || can(session.role, "view_transfers");

  const all = await listOpenDiscrepanciesForTransfer(code);
  const pathname = `/reports/discrepancies/${encodeURIComponent(code)}`;

  const back = (
    <Link href="/reports/discrepancies" className="text-sm underline">
      All transfers with discrepancies
    </Link>
  );

  // Resolved in the meantime (or never had any): say so, rather than showing a not-found page.
  if (all.length === 0) {
    return (
      <div className="flex flex-col gap-4">
        {back}
        <h1 className="sr-only">{code}</h1>
        <p className="max-w-xl rounded-xl border border-ok bg-ok-soft p-4 text-sm">Nothing is outstanding on this transfer.</p>
      </div>
    );
  }

  const needle = q.toLowerCase();
  const matching = needle
    ? all.filter((r) => [r.serial ?? "", r.batchCode, r.itemName].some((field) => field.toLowerCase().includes(needle)))
    : all;
  // With no page asked for, go to the page that holds the scanned bottle so its row is on screen behind the pop-up.
  const focusIndex = focusSerial ? matching.findIndex((r) => r.serial === focusSerial) : -1;
  const requestedPage = sp.page === undefined && focusIndex >= 0 ? Math.floor(focusIndex / ITEMS_PER_PAGE) + 1 : parsePage(sp.page);
  const itemPage = pageOfArray(matching, requestedPage, ITEMS_PER_PAGE);
  const missingBottles = all.filter((r) => r.serial !== null).length;
  const countShort = all.length - missingBottles;
  const locations = canResolve ? await listActiveLocations() : [];

  return (
    <div className="flex flex-col gap-6">
      {/* What the Export button prints above the table. A transfer only has open items while it is received with a
          discrepancy (resolving needs that status), so the status line says so. */}
      <ExportDetails
        title="Transfer discrepancies"
        heading={code}
        route={{ from: all[0].fromLocationName, to: all[0].toLocationName }}
        details={[
          { label: "Status", value: TRANSFER_STATUS_LABEL.RECEIVED_WITH_DISCREPANCY },
          ...(all[0].closedAt ? [{ label: "Receipt closed", value: all[0].closedAt.toLocaleString("en-GB") }] : []),
          { label: "Open items", value: all.length.toLocaleString("en-GB") },
          { label: "Missing bottles", value: missingBottles.toLocaleString("en-GB") },
          ...(countShort > 0 ? [{ label: "Bulk lines counted short", value: countShort.toLocaleString("en-GB") }] : []),
        ]}
      />
      <div className="flex flex-col gap-2">
        {back}
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="sr-only">{code}</h1>
          <span className="text-sm text-zinc-500">
            {all[0].fromLocationName} to {all[0].toLocationName}
          </span>
          {canOpenTransfer ? (
            <Link href={`/store/transfers/${encodeURIComponent(code)}`} className="text-sm underline" title="Open this transfer">
              Open transfer
            </Link>
          ) : null}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard value={all.length} label="open items" tone="bad" />
        <StatCard value={missingBottles} label="missing bottles" tone={missingBottles > 0 ? "bad" : "ok"} />
        <StatCard value={countShort} label="bulk lines counted short" tone={countShort > 0 ? "warn" : "ok"} />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="w-full sm:max-w-md">
          <ListSearch placeholder="Search serial, batch or item" />
        </div>
        {/* The Export button (components/ui/PageExport.tsx) fills this slot, so it sits on the same row as the search. */}
        <div className="sm:ml-auto">
          <div data-export-slot className="contents" />
        </div>
      </div>

      {matching.length === 0 ? (
        <p className="max-w-xl rounded-xl border border-line bg-surface p-4 text-sm">
          No open item on {code} matches &ldquo;{q}&rdquo;.
        </p>
      ) : (
        <>
          <section className="overflow-x-auto rounded-xl border border-line bg-surface px-2 py-1">
            <table className={tableClass}>
              <thead>
                <tr>
                  <th className={thClass}>Item</th>
                  <th className={thClass}>Serial or batch</th>
                  <th className={thClass}>Sent</th>
                  <th className={thClass}>Received</th>
                  <th className={thClass}>Still missing</th>
                  <th className={thClass}>Trace</th>
                </tr>
              </thead>
              <tbody>
                {itemPage.rows.map((r) => (
                  <tr key={r.transferItemId}>
                    <td className={tdClass}>{r.itemName}</td>
                    <td className={`${tdClass} font-mono`}>
                      {r.serial !== null && canSeeHistory ? (
                        <Link href={`/reports/bottle/${encodeURIComponent(r.serial)}`} className="underline" title="See this bottle's full history">
                          {r.serial}
                        </Link>
                      ) : r.serial === null && canSeeHistory ? (
                        <Link href={`/reports/batch/${encodeURIComponent(r.batchCode)}`} className="underline" title="See this batch">
                          {r.batchCode}
                        </Link>
                      ) : (
                        (r.serial ?? r.batchCode)
                      )}
                    </td>
                    <td className={tdClass}>{amount(r.dispatched, r.inPieces)}</td>
                    <td className={tdClass}>{amount(r.received, r.inPieces)}</td>
                    <td className={tdClass}>
                      {amount(r.outstanding, r.inPieces)} {r.serial !== null ? <Tag tone="bad">Missing</Tag> : <Tag tone="warn">Count short</Tag>}
                    </td>
                    <td className={tdClass}>
                      <TraceButton
                        item={{
                          transferItemId: r.transferItemId,
                          transferId: r.transferId,
                          transferCode: r.transferCode,
                          serial: r.serial,
                          batchCode: r.batchCode,
                          itemName: r.itemName,
                          fromName: r.fromLocationName,
                          toName: r.toLocationName,
                          outstanding: r.outstanding,
                          inPieces: r.inPieces,
                          acceptsParts: r.acceptsParts,
                        }}
                        canResolve={canResolve}
                        canSeeHistory={canSeeHistory}
                        autoOpen={focusSerial !== "" && r.serial === focusSerial}
                        otherLocations={locations.filter((l) => l.name !== r.toLocationName).map((l) => ({ id: l.id, name: l.name }))}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <Pagination info={itemPage} pathname={pathname} params={{ q: q || undefined }} noun="items" />
          {/* Export takes every item that matches the search, not only the page showing, and leaves out the Trace buttons. */}
          <ExportTableData
            tables={[
              {
                heading: "",
                columns: ["Item", "Serial or batch", "Sent", "Received", "Still missing", "Status"],
                rows: matching.map((r) => [
                  r.itemName,
                  r.serial ?? r.batchCode,
                  amount(r.dispatched, r.inPieces),
                  amount(r.received, r.inPieces),
                  amount(r.outstanding, r.inPieces),
                  r.serial !== null ? "Missing" : "Count short",
                ]),
              },
            ]}
          />
        </>
      )}
    </div>
  );
}

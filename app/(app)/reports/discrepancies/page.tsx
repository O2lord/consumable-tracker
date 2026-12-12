import Link from "next/link";
import { requirePermission } from "@/server/auth/session";
import { can } from "@/server/auth/permissions";
import { listOpenDiscrepancyTransfers, listResolvedDiscrepanciesPage } from "@/server/services/discrepancy.service";
import { endOfDay, isIsoDate, startOfDay } from "@/server/services/report.service";
import { linkButtonClass, tableClass, tabClass, tdClass, thClass } from "@/components/ui/styles";
import { StatCard } from "@/components/ui/StatCard";
import { Tag } from "@/components/ui/Tag";
import { Pagination } from "@/components/ui/Pagination";
import { pageOfArray, parsePage } from "@/lib/pagination";
import { HistoryFilter } from "./HistoryFilter";
import { HistoryStats, ResolvedHistory } from "./ResolvedHistory";
import { ListSearch } from "@/components/ui/ListSearch";
import { ExportTableData } from "@/components/ui/ExportTableData";
import { formatDate } from "@/lib/format-date";
import { periodDays, resolvePeriod } from "@/lib/period";
import { OpenFilter } from "./OpenFilter";

export const metadata = { title: "Discrepancies" };

const PLACEHOLDER = "Search transfer, serial, batch, item or location";

export default async function DiscrepanciesPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; outcome?: string; from?: string; to?: string; range?: string; page?: string; q?: string }>;
}) {
  const session = await requirePermission("view_discrepancies");
  const sp = await searchParams;
  const tab = sp.tab === "history" ? "history" : "open";
  const outcome = sp.outcome === "FOUND" || sp.outcome === "WRITTEN_OFF" ? sp.outcome : undefined;
  const from = isIsoDate(sp.from) ? sp.from : undefined;
  const to = isIsoDate(sp.to) ? sp.to : undefined;
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 100) : "";
  const canSeePeople = can(session.role, "view_discrepancy_people");
  const canSeeHistory = can(session.role, "view_reports");

  const page = parsePage(sp.page);
  // One row per transfer. The totals in the cards and the tab count always cover every open transfer; a search only
  // narrows the list below them.
  const transfers = await listOpenDiscrepancyTransfers({ q });
  const openItems = transfers.reduce((n, t) => n + t.items, 0);
  const missingBottles = transfers.reduce((n, t) => n + t.bottles, 0);
  const shown = q ? transfers.filter((t) => t.matches > 0) : transfers;
  // The open list shows the transfers whose receipt closed in the chosen period (this month unless told otherwise). The
  // cards and the tab count above still cover every open transfer, so an old one is never hidden from the totals.
  const period = resolvePeriod({ from: sp.from, to: sp.to, range: sp.range });
  const periodStart = startOfDay(period.from);
  const periodEnd = endOfDay(period.to);
  const inPeriod = period.all
    ? shown
    : shown.filter((t) => t.oldestClosedAt && t.oldestClosedAt >= periodStart && t.oldestClosedAt < periodEnd);
  const days = periodDays();
  // "this month" reads fine in a sentence; a date range keeps its capitals.
  const periodPhrase = ["Today", "This week", "This month"].includes(period.label) ? period.label.toLowerCase() : period.label;
  const keep = (extra: Record<string, string>) => {
    const qs = new URLSearchParams(extra);
    if (q) qs.set("q", q);
    return `/reports/discrepancies?${qs.toString()}`;
  };
  const presets = [
    { label: "Today", href: keep({ from: days.today, to: days.today }) },
    { label: "This week", href: keep({ from: days.week, to: days.today }) },
    { label: "This month", href: keep({ from: days.month, to: days.today }) },
    { label: "All time", href: keep({ range: "all" }) },
  ];
  const transferPage = pageOfArray(inPeriod, page);
  const history =
    tab === "history"
      ? await listResolvedDiscrepanciesPage(
          {
            outcome,
            from: from ? startOfDay(from) : undefined,
            to: to ? endOfDay(to) : undefined,
          },
          page,
        )
      : null;

  return (
    <div className="flex flex-col gap-6">
      <h1 className="sr-only">{tab === "history" ? "Discrepancy history" : "Open discrepancies"}</h1>

      {history ? (
        <HistoryStats summary={history.summary} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-3">
          <StatCard value={openItems} label="open items" tone={openItems > 0 ? "bad" : "ok"} />
          <StatCard value={missingBottles} label="missing bottles" tone={missingBottles > 0 ? "bad" : "ok"} />
          <StatCard value={transfers.length} label="transfers affected" tone={transfers.length > 0 ? "warn" : "ok"} />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <nav aria-label="Discrepancy views" className="flex gap-1 overflow-x-auto rounded-xl bg-[var(--track)] p-1">
          <Link href="/reports/discrepancies" aria-current={tab === "open" ? "page" : undefined} className={tabClass(tab === "open")}>
            Open ({openItems})
          </Link>
          <Link
            href="/reports/discrepancies?tab=history"
            aria-current={tab === "history" ? "page" : undefined}
            className={tabClass(tab === "history")}
          >
            History
          </Link>
        </nav>
        {tab === "history" ? (
          <>
            <HistoryFilter filters={{ outcome, from, to }} />
            {/* The Export button (components/ui/PageExport.tsx) fills this slot, at the right of the toolbar. */}
            <div className="sm:ml-auto">
              <div data-export-slot="always" className="contents" />
            </div>
          </>
        ) : null}
        {tab === "open" && transfers.length > 0 ? (
          <div className="flex w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto sm:flex-nowrap">
            <OpenFilter
              label={period.label}
              from={period.from}
              to={period.to}
              active={!period.isDefault}
              presets={presets}
              q={q || undefined}
            />
            <div className="w-full sm:w-80">
              <ListSearch placeholder={PLACEHOLDER} />
            </div>
            {/* The Export button (components/ui/PageExport.tsx) fills this slot, after the search. */}
            <div data-export-slot="always" className="contents" />
          </div>
        ) : null}
      </div>

      {history ? (
        <ResolvedHistory
          rows={history.rows}
          info={history}
          canSeePeople={canSeePeople}
          canSeeHistory={canSeeHistory}
          canOpenTransfer={can(session.role, "dispatch") || can(session.role, "view_transfers")}
          filters={{ outcome, from, to }}
        />
      ) : transfers.length === 0 ? (
        <p className="max-w-xl rounded-xl border border-ok bg-ok-soft p-4 text-sm">Nothing is outstanding.</p>
      ) : inPeriod.length === 0 ? (
        <div className="flex max-w-xl flex-col gap-2 rounded-xl border border-line bg-surface p-4 text-sm">
          <p>
            {q
              ? <>No open discrepancy matches &ldquo;{q}&rdquo; in {periodPhrase}.</>
              : <>No open discrepancy has a receipt closed in {periodPhrase}.</>}
          </p>
          {!period.all ? (
            <Link href={presets[3].href} className="underline">
              Show all time
            </Link>
          ) : null}
        </div>
      ) : (
        <>
          <section className="overflow-x-auto rounded-xl border border-line bg-surface px-2 py-1">
            <table className={tableClass}>
              <thead>
                <tr>
                  <th className={thClass}>Transfer</th>
                  <th className={thClass}>From</th>
                  <th className={thClass}>To</th>
                  <th className={thClass}>Receipt closed</th>
                  <th className={thClass}>Still open</th>
                  <th className={thClass}>
                    <span className="sr-only">Open</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {transferPage.rows.map((t) => {
                  const href = `/reports/discrepancies/${encodeURIComponent(t.transferCode)}`;
                  return (
                    <tr key={t.transferId}>
                      <td className={`${tdClass} font-mono`}>
                        <Link href={href} className="underline" title="See the items missing on this transfer">
                          {t.transferCode}
                        </Link>
                      </td>
                      <td className={tdClass}>{t.fromLocationName}</td>
                      <td className={tdClass}>{t.toLocationName}</td>
                      <td className={tdClass}>{formatDate(t.oldestClosedAt)}</td>
                      <td className={tdClass}>
                        <span className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold">{t.items.toLocaleString("en-GB")}</span>
                          {t.bottles > 0 ? <Tag tone="bad">{t.bottles.toLocaleString("en-GB")} missing</Tag> : null}
                          {t.countShort > 0 ? <Tag tone="warn">{t.countShort.toLocaleString("en-GB")} count short</Tag> : null}
                        </span>
                        {q ? (
                          <span className="mt-1 block text-xs text-muted">
                            {t.matches.toLocaleString("en-GB")} {t.matches === 1 ? "item matches" : "items match"}
                          </span>
                        ) : null}
                      </td>
                      <td className={`${tdClass} text-right`}>
                        <Link href={q ? `${href}?q=${encodeURIComponent(q)}` : href} className={linkButtonClass}>
                          View items
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
          <Pagination
            info={transferPage}
            pathname="/reports/discrepancies"
            params={{ q: q || undefined, from: sp.from, to: sp.to, range: sp.range }}
            noun="transfers"
          />
          {/* Export takes every transfer in the chosen period (and search), not only the page showing. */}
          <ExportTableData
            tables={[
              {
                heading: "",
                columns: ["Transfer", "From", "To", "Receipt closed", "Open items", "Missing bottles", "Counted short"],
                rows: inPeriod.map((t) => [
                  t.transferCode,
                  t.fromLocationName,
                  t.toLocationName,
                  formatDate(t.oldestClosedAt),
                  String(t.items),
                  String(t.bottles),
                  String(t.countShort),
                ]),
              },
            ]}
          />
        </>
      )}
    </div>
  );
}

import { requirePermission } from "@/server/auth/session";
import { formatQuantity } from "@/lib/units";
import { COUNT_REASON_LABEL } from "@/server/domain/stock-count-rules";
import { listActiveLocations } from "@/server/services/catalog.service";
import { endOfDay, isIsoDate, startOfDay } from "@/server/services/report.service";
import { listCountVariances } from "@/server/services/stock-count.service";
import { ListFilter } from "@/components/ui/ListFilter";
import { PackEquivalent } from "@/components/ui/PackEquivalent";
import { StatCard } from "@/components/ui/StatCard";
import { Tag } from "@/components/ui/Tag";
import { tableClass, tdClass, thClass } from "@/components/ui/styles";
import { Pagination } from "@/components/ui/Pagination";
import { pageOfArray, parsePage } from "@/lib/pagination";

export const metadata = { title: "Count variances" };

const DAY = 24 * 3600 * 1000;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const when = (d: Date) => d.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });

export default async function CountVariancesPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string; location?: string; page?: string }>;
}) {
  await requirePermission("view_reports");
  const sp = await searchParams;
  const now = new Date();
  const from = isIsoDate(sp.from) ? sp.from : isoDay(new Date(now.getTime() - 90 * DAY));
  const to = isIsoDate(sp.to) ? sp.to : isoDay(now);
  const locationId = sp.location || undefined;

  const [report, locations] = await Promise.all([
    listCountVariances({ from: startOfDay(from), to: endOfDay(to), locationId }),
    listActiveLocations(),
  ]);
  const differences = report.rows.filter((r) => r.variance !== 0);
  const differencePage = pageOfArray(differences, parsePage(sp.page));

  return (
    <div className="flex flex-col gap-6">
      <h1 className="sr-only">Count variances</h1>

      {/* Export and the filter sit together at the top right. Export stays (greyed out) when a filter leaves no rows. */}
      <div className="flex items-center justify-end gap-3">
        <div data-export-slot="always" className="contents" />
        <ListFilter
          alignRight
          filters={[
            { param: "from", label: "From", kind: "date", fallback: from },
            { param: "to", label: "To", kind: "date", fallback: to },
            {
              param: "location",
              label: "Location",
              options: [{ value: "", label: "All locations" }, ...locations.map((l) => ({ value: l.id, label: l.name }))],
            },
          ]}
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-6">
        <StatCard value={report.linesCounted} label="figures counted" />
        <StatCard value={report.linesWithVariance} label="figures that differed" tone={report.linesWithVariance > 0 ? "bad" : "ok"} />
        <StatCard value={report.unitsShort} label="units short" tone={report.unitsShort > 0 ? "bad" : "ok"} />
        <StatCard value={report.unitsOver} label="units over" />
        <StatCard value={report.piecesShort} label="loose pieces short" tone={report.piecesShort > 0 ? "bad" : "ok"} />
        <StatCard value={report.piecesOver} label="loose pieces over" />
      </div>

      <section className="overflow-x-auto rounded-xl border border-line bg-surface px-2 py-1">
        <table className={tableClass}>
          <thead>
            <tr>
              <th className={thClass}>Posted</th>
              <th className={thClass}>Location</th>
              <th className={thClass}>Item</th>
              <th className={thClass}>Batch</th>
              <th className={thClass}>Counted</th>
              <th className={thClass}>Expected</th>
              <th className={thClass}>Difference</th>
              <th className={thClass}>Reason</th>
              <th className={thClass}>Counted by</th>
            </tr>
          </thead>
          <tbody>
            {differencePage.rows.map((r) => (
              <tr key={`${r.countId}|${r.batchCode}|${r.kind}`}>
                <td className={tdClass}>{when(r.postedAt)}</td>
                <td className={tdClass}>{r.locationName}</td>
                <td className={tdClass}>
                  {r.itemName}
                  {r.kind === "PIECES" ? <span className="block text-xs text-zinc-500">Loose pieces</span> : null}
                </td>
                <td className={`${tdClass} font-mono`}>{r.batchCode}</td>
                <td className={tdClass}>
                  {formatQuantity(r.counted)}
                  {r.kind === "PACKS" ? (
                    <PackEquivalent quantity={r.counted} unit={r.unit} packSize={r.packSize} />
                  ) : null}
                </td>
                <td className={tdClass}>
                  {formatQuantity(r.expected)}
                  {r.kind === "PACKS" ? (
                    <PackEquivalent quantity={r.expected} unit={r.unit} packSize={r.packSize} />
                  ) : null}
                </td>
                <td className={tdClass}>
                  <Tag tone="bad">
                    {r.variance > 0 ? "+" : ""}
                    {formatQuantity(r.variance)}
                  </Tag>
                </td>
                <td className={tdClass}>
                  {r.reasonCode ? (COUNT_REASON_LABEL[r.reasonCode as keyof typeof COUNT_REASON_LABEL] ?? r.reasonCode) : "-"}
                  {r.note ? <span className="block text-xs text-zinc-500">{r.note}</span> : null}
                </td>
                <td className={tdClass}>{r.countedByName}</td>
              </tr>
            ))}
            {differences.length === 0 ? (
              <tr>
                <td className={tdClass} colSpan={9}>
                  {report.linesCounted === 0
                    ? "No counts were posted in this period."
                    : "Every counted line matched what the ledger expected."}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
        <Pagination
          info={differencePage}
          pathname="/reports/stock-counts"
          params={{ from, to, location: locationId }}
          noun="differences"
        />
      </section>
    </div>
  );
}

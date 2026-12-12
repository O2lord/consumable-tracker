import { requirePermission } from "@/server/auth/session";
import { formatQuantity } from "@/lib/units";
import { EXPIRY_WINDOWS, listExpiringStock } from "@/server/services/report.service";
import { PackEquivalent } from "@/components/ui/PackEquivalent";
import { Tag } from "@/components/ui/Tag";
import { tableClass, tdClass, thClass } from "@/components/ui/styles";
import { ListFilter } from "@/components/ui/ListFilter";
import { Pagination } from "@/components/ui/Pagination";
import { pageOfArray, parsePage } from "@/lib/pagination";

export const metadata = { title: "Expiring stock" };

type WindowDays = (typeof EXPIRY_WINDOWS)[number];

function parseWindow(value: string | undefined): WindowDays {
  const n = Number(value);
  return (EXPIRY_WINDOWS as readonly number[]).includes(n) ? (n as WindowDays) : 30;
}

export default async function ExpiringStockPage({
  searchParams,
}: {
  searchParams: Promise<{ days?: string; page?: string }>;
}) {
  await requirePermission("view_reports");
  const { days, page } = await searchParams;
  const window = parseWindow(days);
  const rows = await listExpiringStock(window);
  const rowPage = pageOfArray(rows, parsePage(page));

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="sr-only">Expiring stock</h1>
        <div className="flex flex-wrap items-center gap-3">
          {/* 30 days is what the page shows with no filter on, so it is the first ("no filter") choice. */}
          <ListFilter
            filters={[
              {
                param: "days",
                label: "Expiring within",
                searchable: false,
                options: EXPIRY_WINDOWS.map((d) => ({ value: d === 30 ? "" : String(d), label: `Within ${d} days` })),
              },
            ]}
          />
        </div>
      </div>

      <section className="overflow-x-auto rounded-xl border border-line bg-surface px-2 py-1">
        <table className={tableClass}>
          <thead>
            <tr>
              <th className={thClass}>Expires</th>
              <th className={thClass}>Status</th>
              <th className={thClass}>Item</th>
              <th className={thClass}>Batch</th>
              <th className={thClass}>Location</th>
              <th className={thClass}>On shelf</th>
            </tr>
          </thead>
          <tbody>
            {rowPage.rows.map((r) => (
              <tr key={`${r.locationName}|${r.batchCode}`}>
                <td className={tdClass}>{r.expiryDate}</td>
                <td className={tdClass}>
                  {r.daysLeft < 0 ? (
                    <Tag tone="bad">Expired {-r.daysLeft} {r.daysLeft === -1 ? "day" : "days"} ago</Tag>
                  ) : r.daysLeft === 0 ? (
                    <Tag tone="warn">Expires today</Tag>
                  ) : (
                    <Tag tone="warn">
                      {r.daysLeft} {r.daysLeft === 1 ? "day" : "days"} left
                    </Tag>
                  )}
                </td>
                <td className={tdClass}>{r.itemName}</td>
                <td className={`${tdClass} font-mono`}>{r.batchCode}</td>
                <td className={tdClass}>{r.locationName}</td>
                <td className={tdClass}>
                  {formatQuantity(r.quantity)}
                  <PackEquivalent quantity={r.quantity} unit={r.unit} packSize={r.packSize} />
                </td>
              </tr>
            ))}
            {rows.length === 0 ? (
              <tr>
                <td className={tdClass} colSpan={6}>
                  Nothing on the shelf expires within {window} days.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
        <Pagination info={rowPage} pathname="/reports/expiring" params={{ days: String(window) }} noun="lines" />
      </section>
    </div>
  );
}

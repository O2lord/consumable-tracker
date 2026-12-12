import Link from "next/link";
import { requirePermission } from "@/server/auth/session";
import { can, canWorkAtAnyLocation } from "@/server/auth/permissions";
import { listIncoming, listReturnRequestsToAnswer } from "@/server/services/handoff.service";
import { getLabDashboard } from "@/server/services/lab-dashboard.service";
import { isIsoDate } from "@/server/services/report.service";
import { countAwaitingByWorksheet, worksheetsAtLocation } from "@/server/services/worksheet.service";
import { DonutCard } from "@/components/dashboard/DonutCard";
import { KpiCard, percentChange } from "@/components/dashboard/KpiCard";
import { LabFlowChart } from "@/components/dashboard/LabFlowChart";
import { RangeSelect } from "@/components/dashboard/RangeSelect";
import { tableClass, tdClass, thClass } from "@/components/ui/styles";
import { daysBetween, formatDay, parseCustomRange, parseRange, shiftDay, type CustomRange } from "@/lib/dashboard";
import { lagosDay } from "@/lib/day-code";

export const metadata = { title: "Lab dashboard" };

/** How many days the trend chart covers when a single day is chosen. */
const TREND_DAYS = 7;

// One lab's activity: what was issued, collected and tested at the location the person is working at (docs: Lab > Lab dashboard).
// The range is the last 7, 14 or 30 days or a custom start and end (?range= or ?from=&to=); one day (?day=, or a custom range
// with the same start and end) shows that day with a 7-day trend. Tests done means results entered on the worksheets, not
// counting voided ones and not counting controls. Awaiting results and hand-offs are how things stand right now.
export default async function LabDashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ day?: string | string[]; range?: string | string[]; from?: string | string[]; to?: string | string[] }>;
}) {
  const session = await requirePermission("view_lab_dashboard");
  const sp = await searchParams;
  const workLocationId = session.workLocationId;

  if (!workLocationId) {
    return (
      <p className="max-w-xl rounded-xl border border-line bg-surface p-4 text-sm">
        {canWorkAtAnyLocation(session.role)
          ? "Choose where you are working, at the top of the page, to see its dashboard."
          : "Your account has no home location, so there is nothing to show here. Ask an admin to set one."}
      </p>
    );
  }

  const today = lagosDay(new Date());
  const asked = Array.isArray(sp.day) ? sp.day[0] : sp.day;
  const custom = parseCustomRange(sp.from, sp.to);
  const preset = parseRange(sp.range);

  let from: string;
  let to: string;
  let picked: CustomRange | null = null;
  if (custom) {
    to = custom.to > today ? today : custom.to;
    from = custom.from > to ? to : custom.from;
    picked = { from, to };
  } else if (isIsoDate(asked) && asked <= today) {
    from = to = asked;
    picked = { from, to };
  } else {
    to = today;
    from = shiftDay(today, -(preset - 1));
  }
  const single = from === to;
  const length = daysBetween(from, to).length;
  const prevTo = shiftDay(from, -1);
  const prevFrom = shiftDay(prevTo, -(length - 1));
  const chartFrom = single ? shiftDay(to, -(TREND_DAYS - 1)) : from;

  const rangeText = single
    ? to === today
      ? "today"
      : `on ${formatDay(to)}`
    : picked
      ? `from ${formatDay(from)} to ${formatDay(to)}`
      : `in the last ${preset} days`;

  const showHandoffs = can(session.role, "manage_handoffs");
  const showRegisters = can(session.role, "view_registers");

  const trendRequest = getLabDashboard({ locationId: workLocationId, from: chartFrom, to });
  // A single day needs its own numbers for the cards and rings; a longer range already has them in the trend.
  const rangeRequest = single ? getLabDashboard({ locationId: workLocationId, from, to }) : trendRequest;
  const [trend, data, previous, awaiting, worksheets, incoming, returnRequests] = await Promise.all([
    trendRequest,
    rangeRequest,
    getLabDashboard({ locationId: workLocationId, from: prevFrom, to: prevTo }),
    countAwaitingByWorksheet(workLocationId),
    worksheetsAtLocation(workLocationId),
    showHandoffs ? listIncoming(workLocationId) : Promise.resolve([]),
    showHandoffs ? listReturnRequestsToAnswer(workLocationId) : Promise.resolve([]),
  ]);

  const total = (d: typeof data, key: "issued" | "collected" | "tested") => d.days.reduce((sum, x) => sum + x[key], 0);
  const totalAwaiting = [...awaiting.counts.values()].reduce((sum, n) => sum + n, 0);
  const actions = incoming.length + returnRequests.length;

  // Tests done on results whose book is no longer listed (a switched-off worksheet) still count in the total.
  const listed = new Set(worksheets.map((w) => w.code));
  const otherTests = [...data.testedByWorksheet].filter(([code]) => !listed.has(code)).reduce((sum, [, n]) => sum + n, 0);
  const worksheetHref = (code: string) =>
    `/lab/worksheets?${new URLSearchParams({ w: code, ...(to === today ? {} : { day: to }) }).toString()}`;

  // The two rings: each worksheet's share of the tests done in the range, and of the bottles still waiting for a result.
  const testedSlices = [
    ...worksheets.map((w) => ({ label: w.name, value: data.testedByWorksheet.get(w.code) ?? 0 })),
    { label: "Other worksheets", value: otherTests },
  ];
  const awaitingSlices = worksheets.map((w) => ({ label: w.name, value: awaiting.counts.get(w.code) ?? 0 }));

  return (
    <div className="flex max-w-6xl flex-col gap-4">
      <div className="flex flex-wrap items-start justify-end gap-3">
        <h1 className="sr-only">Lab dashboard</h1>
        <RangeSelect range={preset} custom={picked} basePath="/lab/dashboard" />
      </div>

      {/* gap-y-0: the cards' own bottom margin spaces wrapped rows, so the shared rows inside each card stay tight. */}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(145px,1fr))] gap-x-3 gap-y-0">
        <KpiCard
          title="Issued"
          value={total(data, "issued")}
          delta={percentChange(total(data, "issued"), total(previous, "issued"))}
          {...(showRegisters ? { href: "/lab/registers", linkLabel: "Open the registers" } : {})}
        />
        <KpiCard
          title="Collected"
          value={total(data, "collected")}
          delta={percentChange(total(data, "collected"), total(previous, "collected"))}
          {...(showRegisters ? { href: "/lab/registers", linkLabel: "Open the registers" } : {})}
        />
        <KpiCard
          title="Tests done"
          value={total(data, "tested")}
          delta={percentChange(total(data, "tested"), total(previous, "tested"))}
          href="/lab/worksheets"
          linkLabel="Open worksheets"
        />
        <KpiCard
          title="Awaiting results"
          value={totalAwaiting}
          tone={totalAwaiting > 0 ? "warn" : "ok"}
          href="/lab/worksheets"
          linkLabel="Open worksheets"
        />
        {showHandoffs ? (
          <KpiCard
            title="Needs your action"
            value={actions}
            tone={actions > 0 ? "warn" : "ok"}
            href="/lab/usage/handoffs"
            linkLabel="Hand-offs"
          />
        ) : null}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <DonutCard title="Tests done by worksheet" slices={testedSlices} emptyText={`No results entered ${rangeText}.`} />
        <DonutCard title="Awaiting results by worksheet" slices={awaitingSlices} emptyText="Nothing is waiting for a result." />
      </div>

      <LabFlowChart days={trend.days} />

      {/* Table card like the portal's "Longest waiting": Actions (eye) column first, grey headings. */}
      <section className="min-w-0 rounded-xl border border-line bg-surface p-4">
          <h2 className="mb-3 text-[12.5px] font-medium text-muted">By worksheet</h2>
          {worksheets.length === 0 ? (
            <p className="text-sm text-muted">This location has no worksheets yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className={tableClass}>
                <thead>
                  <tr>
                    <th className={thClass}>Actions</th>
                    <th className={thClass}>Worksheet</th>
                    <th className={`${thClass} text-right`}>Tests done</th>
                    <th className={`${thClass} text-right`}>Awaiting</th>
                  </tr>
                </thead>
                <tbody>
                  {worksheets.map((w) => (
                    <tr key={w.code}>
                      <td className={tdClass}>
                        <Link href={worksheetHref(w.code)} aria-label={`Open ${w.name}`} className="inline-flex text-brand hover:brightness-90">
                          <svg aria-hidden viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                            <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
                            <circle cx={12} cy={12} r={3} />
                          </svg>
                        </Link>
                      </td>
                      <td className={tdClass}>
                        <Link href={worksheetHref(w.code)}>
                          {w.name}
                        </Link>
                      </td>
                      <td className={`${tdClass} text-right tabular-nums`}>{data.testedByWorksheet.get(w.code) ?? 0}</td>
                      <td className={`${tdClass} text-right tabular-nums`}>{awaiting.counts.get(w.code) ?? 0}</td>
                    </tr>
                  ))}
                  {otherTests > 0 ? (
                    <tr>
                      <td className={tdClass} />
                      <td className={tdClass}>Other worksheets</td>
                      <td className={`${tdClass} text-right tabular-nums`}>{otherTests}</td>
                      <td className={`${tdClass} text-right tabular-nums`}>-</td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          )}
          <p className="mt-3 text-xs text-muted">
            Awaiting is how things stand now. A bottle that feeds more than one worksheet is counted on each.
          </p>
        </section>
    </div>
  );
}

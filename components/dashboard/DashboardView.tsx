import { cookies } from "next/headers";
import type { Session } from "@/server/auth/session";
import { can } from "@/server/auth/permissions";
import { countOpenDiscrepancies } from "@/server/services/discrepancy.service";
import { getDashboardInsights } from "@/server/services/dashboard.service";
import { getReportCounts } from "@/server/services/report.service";
import { countRequests } from "@/server/services/request.service";
import { listActiveItemTypes, listActiveLocations } from "@/server/services/catalog.service";
import { listTransfers } from "@/server/services/transfer.service";
import { customRangeLabel, parseCustomRange, parseRange } from "@/lib/dashboard";
import { PREFS_COOKIE, MAX_LOCATIONS, parsePrefs } from "@/lib/dashboard-prefs";
import { FlowChart } from "./FlowChart";
import { KpiCard } from "./KpiCard";
import { LocationBreakdown } from "./LocationBreakdown";
import { RangeSelect } from "./RangeSelect";
import { StateDonut } from "./StateDonut";
import { StockHealthCard } from "./StockHealthCard";
import { WidgetSettings, type ItemOption, type LocationOption } from "./WidgetSettings";

const percentLabel = (percent: number | null, text: string) => (percent === null ? null : { percent, label: `${percent}% ${text}` });

export interface DashboardQuery {
  range?: string | string[];
  from?: string | string[];
  to?: string | string[];
}

/**
 * The store dashboard's cards and charts, in one of two scopes:
 *
 *   "location"  the location the person is working at (/dashboard). Everyone sees this, Admin included, and a person with
 *               no location sees a note instead of numbers rather than everything.
 *   "all"       every location at once (/admin/overview), for roles that may see them all. It adds the per-location
 *               comparison, which means nothing for a single location.
 *
 * The page that renders this checks the permission; this only decides what to count.
 */
export async function DashboardView({
  session,
  query,
  basePath,
  scope,
}: {
  session: Session;
  query: DashboardQuery;
  basePath: string;
  scope: "location" | "all";
}) {
  const range = parseRange(query.range);
  // A custom range (?from=&to=) takes the place of the preset one when it is valid.
  const custom = parseCustomRange(query.from, query.to);
  const prefs = parsePrefs((await cookies()).get(PREFS_COOKIE)?.value);

  const showTransfers =
    can(session.role, "dispatch") || can(session.role, "view_transfers") || can(session.role, "receive") || can(session.role, "view_reports");
  const showDiscrepancies = can(session.role, "view_discrepancies");
  const showReports = can(session.role, "view_reports");

  const workLocationId = session.workLocationId ?? null;
  const scopeLocationId: string | undefined = scope === "all" ? undefined : (workLocationId ?? undefined);
  const noLocation = scope === "location" && !workLocationId;

  const [openTransfers, discrepancies, reportCounts, activeItemTypes, activeLocations] = await Promise.all([
    showTransfers && !noLocation
      ? listTransfers({
          statuses: ["DISPATCHED", "RECEIVING"],
          // Sent from this location or headed to it.
          ...(scopeLocationId ? { involvingLocationId: scopeLocationId } : {}),
          limit: 200,
        })
      : Promise.resolve([]),
    showDiscrepancies && !noLocation ? countOpenDiscrepancies(scopeLocationId ? { locationId: scopeLocationId } : {}) : Promise.resolve(0),
    showReports && !noLocation ? getReportCounts(scopeLocationId ? { locationId: scopeLocationId } : {}) : Promise.resolve(null),
    // Only the widget settings use these, and they do not depend on the counts, so they load alongside them.
    showReports ? listActiveItemTypes() : Promise.resolve([]),
    listActiveLocations(),
  ]);
  const transfers = openTransfers;
  const activeLocationType = activeLocations.find((l) => l.id === workLocationId)?.type;
  // A store distributes to outlets; it never issues or takes returns. Outlets (labs, wards, theatres) do.
  const isStore = scope === "location" && activeLocationType === "STORE";
  // Outlet requests the store still has to act on: approve them, or send what was approved.
  const requestsToFill =
    isStore && scopeLocationId && reportCounts
      ? await countRequests({ storeLocationId: scopeLocationId, statuses: ["SUBMITTED", "APPROVED", "PARTIALLY_FULFILLED"] })
      : 0;

  // The charts are for people who can see reports.
  const insights = reportCounts
    ? await getDashboardInsights({
        days: range,
        ...(custom ? { custom } : {}),
        ...(scopeLocationId ? { locationId: scopeLocationId } : {}),
        outstanding: reportCounts.outstanding,
        ...(isStore ? { flowKind: "distributed" as const } : {}),
        scopes: { states: prefs.states.scope, locations: prefs.locations.scope, health: prefs.health.scope },
        units: { states: prefs.states.unit, locations: prefs.locations.unit, health: prefs.health.unit },
        items: { states: prefs.states.items, locations: prefs.locations.items, health: prefs.health.items },
        places: { locations: prefs.locations.places, health: prefs.health.places },
      })
    : null;

  // What each widget's settings pop-up offers to tick: bottles first, then bulk items. Only items this location holds
  // (or has held), so the list is what the store or lab actually has, not the whole catalogue.
  const held = insights ? new Set(insights.heldItemIds) : null;
  const itemOptions: ItemOption[] = activeItemTypes
    .filter((i) => !held || held.has(i.id))
    .map((i) => ({
      id: i.id,
      name: i.name,
      kind: i.trackingMode === "SERIAL" ? ("bottle" as const) : ("bulk" as const),
    }));
  const locationOptions: LocationOption[] = activeLocations
    .filter((l) => !scopeLocationId || l.id === scopeLocationId)
    .map((l) => ({ id: l.id, name: l.name }));
  const scopeName = activeLocations.find((l) => l.id === (scopeLocationId ?? workLocationId))?.name ?? "This location";

  return (
    <div className="flex max-w-6xl flex-col gap-4">
      <div className="flex items-start justify-end gap-3">
        <h1 className="sr-only">{scope === "all" ? "Overview" : "Dashboard"}</h1>
        {insights ? (
          <div className="flex flex-wrap items-start justify-end gap-2">
            <RangeSelect range={range} custom={custom} basePath={basePath} />
          </div>
        ) : null}
      </div>

      {noLocation ? (
        <p className="max-w-xl rounded-xl border border-line bg-surface p-4 text-sm">
          {can(session.role, "work_any_location")
            ? "Choose where you are working, at the top of the page, to see its dashboard."
            : "Your account has no location, so there is nothing to show here. Ask an admin to set one."}
        </p>
      ) : null}

      {/* gap-y-0: the cards' own bottom margin spaces wrapped rows, so the shared rows inside each card stay tight. */}
      {!noLocation ? (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(145px,1fr))] gap-x-3 gap-y-0">
          {showTransfers ? (
            <KpiCard
              title="Open transfers"
              value={transfers.length}
              progress={percentLabel(insights?.transferReceivedPercent ?? null, "received")}
              {...(can(session.role, "dispatch") || can(session.role, "view_transfers")
                ? { href: "/store/transfers", linkLabel: "All transfers" }
                : can(session.role, "receive")
                  ? { href: "/store/receive", linkLabel: "Receive" }
                  : {})}
            />
          ) : null}

          {showDiscrepancies ? (
            <KpiCard
              title="Open discrepancies"
              value={discrepancies}
              tone={discrepancies > 0 ? "bad" : "ok"}
              progress={percentLabel(insights?.discrepancyResolvedPercent ?? null, "resolved")}
              href="/reports/discrepancies"
              linkLabel={discrepancies > 0 ? "See the exact serials" : "Open the report"}
            />
          ) : null}

          {reportCounts && !isStore ? (
            <>
              <KpiCard
                title="Outstanding bottles"
                value={reportCounts.outstanding}
                tone={reportCounts.outstanding > 0 ? "warn" : "ok"}
                progress={percentLabel(insights?.outstandingOfIssuedPercent ?? null, "of issued")}
                href="/reports/outstanding"
                linkLabel="Open the report"
              />
              <KpiCard
                title="Exceptions"
                value={reportCounts.unverified + reportCounts.overrides + reportCounts.mismatches}
                tone={reportCounts.mismatches > 0 ? "bad" : null}
                progress={percentLabel(insights?.unverifiedClearedPercent ?? null, "of unverified payments cleared")}
                href="/reports/exceptions"
                linkLabel="Open the report"
              />
            </>
          ) : null}

          {/* A store distributes to outlets, so its cards are about requests and stock, not issues and returns. */}
          {reportCounts && isStore && insights ? (
            <>
              <KpiCard
                title="Requests to fill"
                value={requestsToFill}
                tone={requestsToFill > 0 ? "warn" : "ok"}
                href="/store/requests"
                linkLabel="Open requests"
              />
              <KpiCard
                title="Below reorder level"
                value={insights.health.belowReorder}
                tone={insights.health.belowReorder > 0 ? "warn" : "ok"}
                href="/store/stock"
                linkLabel="See stock"
              />
            </>
          ) : null}
        </div>
      ) : null}

      {insights ? (
        <>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(280px,1fr))] gap-3">
            <FlowChart flow={insights.flow} range={insights.range} kind={insights.flowKind} {...(custom ? { period: customRangeLabel(custom) } : {})} />
            <StateDonut
              states={insights.states}
              scope={prefs.states.scope}
              kind={insights.flowKind}
              settings={<WidgetSettings widget="states" title="Items by state" initial={prefs.states} options={itemOptions} />}
            />
          </div>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(280px,1fr))] gap-3">
            {/* Comparing locations only makes sense across all of them. */}
            {scope === "all" ? (
              <LocationBreakdown
                rows={insights.byLocation}
                locationNames={insights.locationNames}
                scope={prefs.locations.scope}
                settings={
                  <WidgetSettings
                    widget="locations"
                    title="Items per location"
                    initial={prefs.locations}
                    options={itemOptions}
                    locations={locationOptions}
                    maxLocations={MAX_LOCATIONS}
                    defaultPlaceIds={insights.locationIds}
                  />
                }
              />
            ) : null}
            <StockHealthCard
              health={insights.health}
              scope={prefs.health.scope}
              unit={prefs.health.unit}
              // On a location's own dashboard the card follows the page heading; only the all-locations overview picks one.
              pickLocation={scope === "all"}
              {...(scope === "location" ? { locationName: scopeName } : {})}
              settings={<WidgetSettings widget="health" title="Stock health" initial={prefs.health} options={itemOptions} locations={locationOptions} dark />}
            />
          </div>
        </>
      ) : null}
    </div>
  );
}

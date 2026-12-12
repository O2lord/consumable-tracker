import { requireSession } from "@/server/auth/session";
import { can, canWorkAtAnyLocation } from "@/server/auth/permissions";
import { listLocations } from "@/server/services/catalog.service";
import { getLocationStock } from "@/server/services/stock.service";
import { Tabs } from "@/components/ui/Tabs";
import { parsePage } from "@/lib/pagination";
import { stockFlags } from "@/lib/stock-flags";
import { notFound } from "next/navigation";
import { itemKey, type StockEntry } from "./BulkStock";
import { CountTab } from "./CountTab";
import { StockView } from "./StockView";

export type StockSearchParams = { tab?: string; cpage?: string; cfrom?: string; cto?: string; cstatus?: string; cby?: string };

/**
 * The Stock page: stock and stock counts for the location the person is working at. Served at /store/stock (and
 * /outlet/stock), and at /lab/stock for the Lab section, where `basePath` keeps the count tab's filter and pager on that address.
 */
export async function StockPageView({
  searchParams,
  basePath = "/store/stock",
}: {
  searchParams: Promise<StockSearchParams>;
  basePath?: string;
}) {
  const session = await requireSession();
  // Stock and stock counts share this page: each tab appears for the people allowed to use it.
  const mayView = can(session.role, "view_location_stock");
  const mayCount = can(session.role, "count_stock");
  if (!mayView && !mayCount) notFound();
  const { tab, cpage, cfrom, cto, cstatus, cby } = await searchParams;
  // Where the person is working: set in the app bar (a supervisor's choice, or everyone else's home location).
  const locationId = session.workLocationId;

  if (!locationId) {
    return (
      <p className="max-w-xl rounded-xl border border-line bg-surface p-4 text-sm">
        {canWorkAtAnyLocation(session.role)
          ? "Choose where you are working, at the top of the page, to see its stock."
          : "Your account has no home location. Ask an admin to set one."}
      </p>
    );
  }

  const stock = mayView ? await getLocationStock(locationId) : null;
  const name = (await listLocations()).find((l) => l.id === locationId)?.name ?? "this location";
  const firstTab = stock ? "stock" : "count";
  const initialId = (tab === "count" || cpage || cfrom || cto || cstatus || cby) && mayCount ? "count" : firstTab;
  // Other query values a page link has to carry along.
  const keep = { cpage };

  // Serialized and bulk items in one table, by name. Each line carries what is worth a look (low, expiring, kept cold).
  const entries: StockEntry[] = [];
  if (stock) {
    const today = new Date().toISOString().slice(0, 10);
    // Low is about the whole item, so a bulk item's batches are added up first: one small batch of three is not a low item.
    const bulkOnHand = new Map<string, number>();
    for (const r of stock.quantity) bulkOnHand.set(r.itemCode, (bulkOnHand.get(r.itemCode) ?? 0) + r.onHand);

    for (const row of stock.serial) {
      entries.push({
        kind: "serial",
        row,
        flags: stockFlags({ onHand: row.inStock, reorderLevel: row.reorderLevel, expiry: row.nextExpiry, cold: row.coldStorage, today }),
      });
    }
    for (const row of stock.quantity) {
      entries.push({
        kind: "bulk",
        row,
        flags: stockFlags({ onHand: bulkOnHand.get(row.itemCode) ?? row.onHand, reorderLevel: row.reorderLevel, expiry: row.expiryDate, cold: row.coldStorage, today }),
      });
    }
    entries.sort((a, b) => a.row.itemName.localeCompare(b.row.itemName));
  }
  // The tab counts items, not lines (a bulk item has a line for each batch).
  const itemCount = new Set(entries.map(itemKey)).size;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-end gap-3">
        <h1 className="sr-only">Stock at {name}</h1>
        {/* The Stock tab puts the page's Export button here (see StockView), so it sits top right as in the design. */}
        <div id="stock-title-actions" />
      </div>

      <Tabs
        // A new working location starts the tabs over, so no open count sheet belongs to the old place.
        key={locationId}
        label="Stock"
        initialId={initialId}
        tabs={[
          ...(stock
            ? [
                {
                  id: "stock",
                  label: "Stock",
                  count: itemCount,
                  content: <StockView entries={entries} locationName={name} />,
                },
              ]
            : []),
          ...(mayCount
            ? [
                {
                  id: "count",
                  label: "Stock count",
                  content: (
                    <CountTab
                      locationId={locationId}
                      locationName={name}
                      page={parsePage(cpage)}
                      keep={keep}
                      filter={{ from: cfrom, to: cto, status: cstatus, countedBy: cby }}
                      basePath={basePath}
                    />
                  ),
                },
              ]
            : []),
        ]}
      />
    </div>
  );
}

import Link from "next/link";
import { can } from "@/server/auth/permissions";
import { requirePermission } from "@/server/auth/session";
import { listActiveItemTypes, listActiveLocations } from "@/server/services/catalog.service";
import { listDeliveriesPage, listBatchesWithoutDeliveryPage } from "@/server/services/delivery.service";
import { Pagination } from "@/components/ui/Pagination";
import { parsePage } from "@/lib/pagination";
import { StockInForm } from "./StockInForm";
import { describeRequestQuantity } from "@/lib/pack-size";
import {
  linkButtonClass,
  panelClass,
  tableClass,
  tdClass,
  thClass,
} from "@/components/ui/styles";

export const metadata = { title: "Stock in" };

export default async function StockInPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; bpage?: string }>;
}) {
  const session = await requirePermission("view_stock_in");
  // Viewing the deliveries is one permission, recording a new one is another: without stock_in only the lists show.
  const mayRecord = can(session.role, "stock_in");
  const sp = await searchParams;
  const [itemTypes, locations, deliveryPage, legacyPage] = await Promise.all([
    mayRecord ? listActiveItemTypes() : [],
    mayRecord ? listActiveLocations() : [],
    listDeliveriesPage(parsePage(sp.page)),
    listBatchesWithoutDeliveryPage(parsePage(sp.bpage)),
  ]);
  const deliveries = deliveryPage.rows;
  const legacyBatches = legacyPage.rows;
  const stores = locations.filter((l) => l.type === "STORE");
  // Deliveries arrive at the main store, so that is the default. Fall back to the person's own store, then the first.
  const mainStore = stores.find((s) => s.code === "MAIN-STORE" || s.name.trim().toLowerCase() === "main store");
  const homeStore = stores.find((s) => s.id === session.homeLocationId);
  const defaultStore = mainStore ?? homeStore;

  const header = (
    <>
      <h1 className="sr-only">Stock in</h1>
    </>
  );

  return (
    <div className="flex flex-col gap-6">
      {!mayRecord ? (
        header
      ) : itemTypes.length === 0 || stores.length === 0 ? (
        <>
          {header}
          <p className="max-w-xl rounded-xl border border-line bg-surface p-4 text-sm">
            {stores.length === 0 ? "No store location exists yet. " : ""}
            {itemTypes.length === 0 ? "No item types exist yet. " : ""}
            Ask an admin to add {stores.length === 0 ? "a STORE location" : ""}
            {stores.length === 0 && itemTypes.length === 0 ? " and " : ""}
            {itemTypes.length === 0 ? "an item type" : ""} first.
          </p>
        </>
      ) : (
        <StockInForm
          header={header}
          itemTypes={itemTypes.map((i) => ({
            id: i.id,
            name: i.name,
            code: i.code,
            trackingMode: i.trackingMode,
            unit: i.unitOfMeasure,
            packSize: i.packSize,
                    packsPerCarton: i.packsPerCarton,
            testsPerUnit: i.testsPerUnit,
          }))}
          stores={stores.map((s) => ({ id: s.id, name: s.name }))}
          defaultStoreId={defaultStore?.id}
        />
      )}

      <section className={`${panelClass} overflow-x-auto`}>
        <h2 className="mb-3 text-[17px] font-semibold">Recent deliveries</h2>
        <table className={tableClass}>
          <thead>
            <tr>
              <th className={thClass}>Delivery</th>
              <th className={thClass}>Supplier</th>
              <th className={thClass}>Items</th>
              <th className={thClass}>Received</th>
              <th className={`${thClass} text-right`}>
                <span className="sr-only">Open</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {deliveries.map((d) => (
              <tr key={d.code}>
                <td className={`${tdClass} font-mono text-[13px]`}>{d.code}</td>
                <td className={tdClass}>
                  {d.supplier ?? "-"}
                  {d.reference ? <div className="text-xs text-muted">{d.reference}</div> : null}
                </td>
                <td className={tdClass}>
                  <span title={d.itemNames || undefined} className="cursor-default underline decoration-dotted underline-offset-4">
                    {d.itemCount} {d.itemCount === 1 ? "item" : "items"}
                  </span>
                </td>
                <td className={tdClass}>{d.receivedAt.toLocaleString("en-GB")}</td>
                <td className={`${tdClass} text-right`}>
                  <Link href={`/store/stock-in/delivery/${d.code}`} className={linkButtonClass}>
                    Open delivery
                  </Link>
                </td>
              </tr>
            ))}
            {deliveries.length === 0 ? (
              <tr>
                <td className={tdClass} colSpan={5}>
                  Nothing received yet.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
        <Pagination
          info={deliveryPage}
          pathname="/store/stock-in"
          params={{ bpage: sp.bpage }}
          noun="deliveries"
        />
      </section>

      {legacyBatches.length > 0 ? (
        <section className={`${panelClass} overflow-x-auto`}>
          <h2 className="text-[17px] font-semibold">Received before deliveries</h2>
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>Batch</th>
                <th className={thClass}>Item</th>
                <th className={`${thClass} text-left`}>Quantity</th>
                <th className={thClass}>Received</th>
                <th className={`${thClass} text-right`}>
                  <span className="sr-only">Labels</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {legacyBatches.map((b) => (
                <tr key={b.code}>
                  <td className={`${tdClass} font-mono text-[13px]`}>{b.code}</td>
                  <td className={tdClass}>{b.itemName}</td>
                  <td className={`${tdClass} text-left`}>
                    {b.trackingMode === "SERIAL" ? b.quantity : describeRequestQuantity(b.quantity, b.unit, false)}
                  </td>
                  <td className={tdClass}>{b.createdAt.toLocaleString("en-GB")}</td>
                  <td className={`${tdClass} text-right`}>
                    <Link href={`/store/stock-in/${b.code}`} className={linkButtonClass}>
                      Open labels
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pagination info={legacyPage} pathname="/store/stock-in" params={{ page: sp.page }} param="bpage" noun="batches" />
        </section>
      ) : null}
    </div>
  );
}

import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePermission } from "@/server/auth/session";
import { canWorkAtAnyLocation } from "@/server/auth/permissions";
import { getContainerAtLocation } from "@/server/services/stock.service";
import { BackButton } from "@/components/ui/BackButton";
import { Pagination } from "@/components/ui/Pagination";
import { pageOfArray, parsePage } from "@/lib/pagination";
import { tableClass, tdClass, thClass } from "@/components/ui/styles";

export const metadata = { title: "Stock item" };

/** A carton lists its packs; a pack lists its bottles. Only what is on this location's shelf. */
export default async function StockContainerPage({
  params,
  searchParams,
}: {
  params: Promise<{ code: string; container: string }>;
  searchParams: Promise<{ location?: string; page?: string }>;
}) {
  const session = await requirePermission("view_location_stock");
  const { code, container } = await params;
  const { location, page } = await searchParams;
  const locationId = canWorkAtAnyLocation(session.role) && location ? location : session.workLocationId;

  if (!locationId) {
    return (
      <p className="max-w-xl rounded-xl border border-line bg-surface p-4 text-sm">
        Your account has no home location. Ask an admin to set one.
      </p>
    );
  }

  const itemCode = decodeURIComponent(code);
  const data = await getContainerAtLocation(locationId, itemCode, decodeURIComponent(container));
  if (!data) notFound();

  const q = location ? `?location=${encodeURIComponent(location)}` : "";
  const itemHref = `/store/stock/${encodeURIComponent(itemCode)}${q}`;
  const containerHref = (label: string) => `/store/stock/${encodeURIComponent(itemCode)}/${encodeURIComponent(label)}${q}`;
  const bottleHref = (serial: string) => `/lab/usage/issue/${encodeURIComponent(serial)}`;
  // A pack that came in a carton goes back to that carton while the carton still has packs here; otherwise to the item.
  const backHref = data.kind === "pack" && data.cartonCode ? containerHref(data.cartonCode) : itemHref;
  // A pack lists its bottles ten at a time.
  const bottlePage = pageOfArray(data.kind === "pack" ? data.bottles : [], parsePage(page), 10);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center gap-3">
        <BackButton href={data.kind === "pack" ? backHref : itemHref} label={`Back to ${data.itemName}`} />
        <h1 className="text-[22px] font-bold tracking-tight">
          {data.kind === "carton" ? "Carton" : "Pack"} <span className="font-mono">{data.code}</span>
        </h1>
      </div>
      <p className={`text-sm text-muted ${data.kind === "pack" ? "hidden" : ""}`}>
        {data.itemName} · batch <span className="font-mono">{data.batchCode}</span>
        {data.expiryDate ? ` · expires ${data.expiryDate}` : ""}
      </p>

      {data.kind === "carton" ? (
        <>
          <section className="overflow-x-auto rounded-xl border border-line bg-surface px-2 py-1">
            <table className={tableClass}>
              <thead>
                <tr>
                  <th className={thClass}>Pack</th>
                  <th className={thClass}>Bottles here</th>
                </tr>
              </thead>
              <tbody>
                {data.packs.map((p) => (
                  <tr key={p.code}>
                    <td className={tdClass}>
                      <Link href={containerHref(p.code)} className="font-mono underline">
                        {p.code}
                      </Link>
                    </td>
                    <td className={tdClass}>
                      {p.here.toLocaleString("en-GB")}
                      {p.here < p.total ? ` of ${p.total.toLocaleString("en-GB")}` : ""}
                    </td>
                  </tr>
                ))}
                {data.packs.length === 0 ? (
                  <tr>
                    <td className={tdClass} colSpan={2}>
                      No packs of this carton are here.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </section>
          {data.bottles.length > 0 ? (
            <section className="overflow-x-auto rounded-xl border border-line bg-surface px-2 py-1">
              <table className={tableClass}>
                <thead>
                  <tr>
                    <th className={thClass}>Bottles not in a pack</th>
                  </tr>
                </thead>
                <tbody>
                  {data.bottles.map((b) => (
                    <tr key={b.serial}>
                      <td className={tdClass}>
                        <Link href={bottleHref(b.serial)} className="font-mono underline">
                          {b.serial}
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ) : null}
        </>
      ) : (
        <div className="flex flex-col gap-6 lg:flex-row">
          <aside className="flex w-full flex-col gap-5 self-start rounded-3xl bg-[#16231b] p-8 text-white lg:sticky lg:top-6 lg:w-80 lg:shrink-0">
            <div className="text-xs font-semibold tracking-wider opacity-70">PACK</div>
            <div className="font-mono text-2xl font-bold">{data.code}</div>
            <div
              className="my-2 flex h-44 w-44 items-center justify-center self-center rounded-full"
              style={{
                background: `conic-gradient(#5fd68a ${data.total > 0 ? Math.round((data.bottles.length / data.total) * 100) : 0}%, #33433a 0)`,
              }}
            >
              <div className="flex h-[8.5rem] w-[8.5rem] flex-col items-center justify-center rounded-full bg-[#16231b]">
                <div className="text-4xl font-bold tabular-nums">{data.bottles.length.toLocaleString("en-GB")}</div>
                <div className="text-xs opacity-70">of {data.total.toLocaleString("en-GB")} left</div>
              </div>
            </div>
            <dl className="flex flex-col gap-2 text-sm">
              <div className="flex justify-between gap-4">
                <dt className="opacity-70">Item</dt>
                <dd className="text-right">{data.itemName}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="opacity-70">Pack size</dt>
                <dd className="tabular-nums">{data.total.toLocaleString("en-GB")}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="opacity-70">Available</dt>
                <dd className="tabular-nums">{data.bottles.length.toLocaleString("en-GB")}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="opacity-70">Batch</dt>
                <dd className="font-mono">{data.batchCode}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="opacity-70">Expires</dt>
                <dd>{data.expiryDate ?? "Not set"}</dd>
              </div>
            </dl>
          </aside>
          <section className="min-w-0 flex-1 overflow-x-auto rounded-xl border border-line bg-surface px-2 py-1">
            <table className={tableClass}>
              <thead>
                <tr>
                  <th className={`${thClass} w-10`}>#</th>
                  <th className={thClass}>Bottle</th>
                  <th className={thClass}>Status</th>
                </tr>
              </thead>
              <tbody>
                {bottlePage.rows.map((b, i) => (
                  <tr key={b.serial}>
                    <td className={`${tdClass} text-muted tabular-nums`}>{bottlePage.offset + i + 1}</td>
                    <td className={tdClass}>
                      <Link href={bottleHref(b.serial)} className="font-mono underline">
                        {b.serial}
                      </Link>
                    </td>
                    <td className={tdClass}>
                      <span className="inline-flex rounded-full bg-ok-soft px-2.5 py-0.5 text-xs font-semibold text-ok">Available</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pagination
              info={bottlePage}
              pathname={`/store/stock/${encodeURIComponent(itemCode)}/${encodeURIComponent(data.code)}`}
              params={{ location }}
              noun="bottles"
            />
          </section>
        </div>
      )}
    </div>
  );
}

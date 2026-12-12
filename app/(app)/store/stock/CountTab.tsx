import Link from "next/link";
import { listCountableBatches, getOpenCount, listCountsPage, listCounters } from "@/server/services/stock-count.service";
import { endOfDay, isIsoDate, startOfDay } from "@/server/services/report.service";
import { COUNT_STATUS_LABEL } from "@/types/stock-counts";
import { ActionForm } from "@/components/forms/ActionForm";
import { FormDialog } from "@/components/forms/FormDialog";
import { ExportDetails } from "@/components/ui/ExportDetails";
import { Field } from "@/components/ui/Field";
import { Tag } from "@/components/ui/Tag";
import { Pagination } from "@/components/ui/Pagination";
import { inputClass, tableClass, tdClass, thClass } from "@/components/ui/styles";
import { acceptsDecimals } from "@/lib/units";
import { submitCountAction } from "./counts/actions";
import { CountFilter } from "./CountFilter";

const when = (d: Date) => d.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
const isoDay = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });

/** The history of counts for one location, with a button that opens the count sheet in a pop-up. Shown as a tab on the Stock page. */
export async function CountTab({
  locationId,
  locationName,
  page = 1,
  keep = {},
  filter = {},
  basePath = "/store/stock",
}: {
  locationId: string;
  /** Printed in the PDF/Excel details. */
  locationName?: string;
  page?: number;
  /** Other query values the page links must carry (the location and the other lists' pages). */
  keep?: Record<string, string | undefined>;
  /** The history filter as it came in the URL: dates as YYYY-MM-DD, a status, and who counted. */
  filter?: { from?: string; to?: string; status?: string; countedBy?: string };
  /** The address of the page this tab is on, so the filter and the pager stay on it (Store, Outlet or Lab). */
  basePath?: string;
}) {
  const from = isIsoDate(filter.from) ? filter.from : undefined;
  const to = isIsoDate(filter.to) ? filter.to : undefined;
  const status = filter.status && filter.status in COUNT_STATUS_LABEL ? filter.status : undefined;
  const countedBy = filter.countedBy || undefined;
  const filtering = Boolean(from || to || status || countedBy);
  const backwards = Boolean(from && to && from > to);

  const [open, batches, historyPage, counters] = await Promise.all([
    getOpenCount(locationId),
    listCountableBatches(locationId),
    listCountsPage(locationId, page, {
      from: from ? startOfDay(from) : undefined,
      to: to ? endOfDay(to) : undefined,
      status,
      countedBy,
    }),
    listCounters(locationId),
  ]);
  const history = historyPage.rows;
  // The filter values the page links carry, so changing page keeps the filter.
  const filterParams = { cfrom: from, cto: to, cstatus: status, cby: countedBy };

  const nothingToCount = batches.length === 0;

  // What the PDF and Excel say above the table, so a printed page shows which filter it was made with.
  const exportDetails = [
    ...(locationName ? [{ label: "Location", value: locationName }] : []),
    ...(from ? [{ label: "From", value: isoDay(from) }] : []),
    ...(to ? [{ label: "To", value: isoDay(to) }] : []),
    ...(status ? [{ label: "Status", value: COUNT_STATUS_LABEL[status] ?? status }] : []),
    ...(countedBy ? [{ label: "Counted by", value: counters.find((u) => u.id === countedBy)?.name ?? "" }] : []),
  ].filter((d) => d.value);

  return (
    <div className="flex flex-col gap-6">
      <ExportDetails title="Stock count history" details={exportDetails} />
      {open ? (
        <p className="max-w-3xl rounded-xl border border-line bg-warn-soft p-4 text-sm">
          A count from {when(open.countedAt)} is waiting to be posted.{" "}
          <Link href={`/store/stock/counts/${open.id}`} className="font-semibold underline">
            Open it
          </Link>{" "}
          to post it or cancel it before starting another.
        </p>
      ) : nothingToCount ? (
        <p className="max-w-3xl rounded-xl border border-line bg-surface p-4 text-sm">
          Nothing to count here: no bulk batches (sealed packs or loose pieces) are on the books at this location.
        </p>
      ) : null}

      <FormDialog
        header={
          <div>
            <h2 className="text-base font-semibold">Count history</h2>
          </div>
        }
        buttonLabel="New stock count"
        actions={
          <>
            <CountFilter
              from={from}
              to={to}
              status={status}
              countedBy={countedBy}
              statusOptions={Object.entries(COUNT_STATUS_LABEL).map(([value, label]) => ({ value, label }))}
              counterOptions={counters.map((u) => ({ value: u.id, label: u.name }))}
              keep={{ spage: keep.spage, bpage: keep.bpage }}
              basePath={basePath}
            />
            {/* Where the page-level Export button goes, so Filter, Export and New stock count share one row. */}
            <div data-export-slot className="contents" />
          </>
        }
        title="New stock count"
        wide
        disabled={Boolean(open) || nothingToCount}
        intro={
          <p className="max-w-3xl">
            Count what is physically on the shelf for each bulk item and enter it here. The system does not show what it
            expects until you submit, so count first. Leave a box blank to skip it. Anything that differs is explained
            and posted on the next page. Enter <strong>sealed packs</strong> and <strong>loose pieces</strong> in their
            own boxes: a pack that has been opened and partly used is not a sealed pack, so count its pieces in the
            pieces box.
          </p>
        }
      >
        <ActionForm
          key={locationId}
          action={submitCountAction}
          submitLabel="Submit count"
          resetOnSuccess={false}
          className="flex flex-col gap-4"
        >
          <input type="hidden" name="locationId" value={locationId} />
          <section className="overflow-x-auto rounded-xl border border-line bg-surface px-2 py-1">
            <table className={tableClass}>
              <thead>
                <tr>
                  <th className={thClass}>Item</th>
                  <th className={thClass}>Batch</th>
                  <th className={thClass}>Lot</th>
                  <th className={thClass}>Expires</th>
                  <th className={thClass}>Sealed packs / units</th>
                  <th className={thClass}>Loose pieces</th>
                </tr>
              </thead>
              <tbody>
                {batches.map((b) => (
                  <tr key={b.batchId}>
                    <td className={tdClass}>
                      {b.itemName} <span className="text-xs text-zinc-500">({b.unit})</span>
                      <input type="hidden" name="batchId" value={b.batchId} />
                    </td>
                    <td className={`${tdClass} font-mono`}>{b.batchCode}</td>
                    <td className={tdClass}>{b.lotNo ?? "-"}</td>
                    <td className={tdClass}>{b.expiryDate ?? "-"}</td>
                    <td className={tdClass}>
                      <input
                        name="counted"
                        type="number"
                        inputMode={acceptsDecimals(b.unit) ? "decimal" : "numeric"}
                        min={0}
                        step={acceptsDecimals(b.unit) ? "any" : 1}
                        aria-label={`Sealed packs counted ${b.itemName} ${b.batchCode}`}
                        className={`${inputClass} w-28`}
                      />
                    </td>
                    <td className={tdClass}>
                      {b.acceptsPieces ? (
                        <input
                          name="countedPieces"
                          type="number"
                          inputMode="numeric"
                          min={0}
                          step={1}
                          aria-label={`Loose pieces counted ${b.itemName} ${b.batchCode}`}
                          className={`${inputClass} w-28`}
                        />
                      ) : (
                        <>
                          {/* Keeps the pieces list lined up with the batch list when an item has no pieces. */}
                          <input type="hidden" name="countedPieces" value="" />
                          <span className="text-zinc-400">-</span>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <div className="max-w-xl">
            <Field label="Note (optional)">
              <textarea name="note" rows={2} maxLength={500} className={inputClass} />
            </Field>
          </div>
        </ActionForm>
      </FormDialog>

      {/* The filter is the funnel button in the row above (CountFilter). A From date after the To date matches nothing. */}
      {backwards ? (
        <p role="alert" className="text-sm text-red-600">
          The From date is after the To date, so nothing can match. Swap them.
        </p>
      ) : null}

      <div className="overflow-x-auto rounded-xl border border-line bg-surface px-2 py-1">
        <table className={tableClass}>
          <thead>
            <tr>
              <th className={`${thClass} w-10`}>#</th>
              <th className={thClass}>When</th>
              <th className={thClass}>Counted by</th>
              <th className={thClass}>Lines</th>
              <th className={thClass}>Differences</th>
              <th className={thClass}>Status</th>
            </tr>
          </thead>
          <tbody>
            {history.map((c, i) => (
              <tr key={c.id} className="relative hover:bg-black/[0.03]">
                <td className={`${tdClass} text-muted tabular-nums`}>{historyPage.offset + i + 1}</td>
                <td className={tdClass}>
                  <Link href={`/store/stock/counts/${c.id}`} className="underline after:absolute after:inset-0 after:content-['']">
                    {when(c.countedAt)}
                  </Link>
                </td>
                <td className={tdClass}>{c.countedByName}</td>
                <td className={tdClass}>{c.lineCount}</td>
                <td className={tdClass}>{c.varianceLines}</td>
                <td className={tdClass}>
                  <Tag tone={c.status === "POSTED" ? "ok" : c.status === "OPEN" ? "warn" : "brand"}>
                    {COUNT_STATUS_LABEL[c.status] ?? c.status}
                  </Tag>
                </td>
              </tr>
            ))}
            {history.length === 0 ? (
              <tr>
                <td className={tdClass} colSpan={6}>
                  {filtering ? "No counts match these filters." : "No counts yet."}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
        <Pagination info={historyPage} pathname={basePath} params={{ ...keep, ...filterParams, tab: "count" }} param="cpage" noun="counts" />
      </div>
    </div>
  );
}

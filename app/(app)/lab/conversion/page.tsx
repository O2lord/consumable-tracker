import { requirePermission } from "@/server/auth/session";
import { can, canWorkAtAnyLocation } from "@/server/auth/permissions";
import {
  listConvertibleStock,
  listConversionsPage,
  listConverters,
  listOutputItems,
  type ConversionLineView,
} from "@/server/services/conversion.service";
import { endOfDay, isIsoDate, startOfDay } from "@/server/services/report.service";
import { tableClass, tdClass, thClass } from "@/components/ui/styles";
import { Pagination } from "@/components/ui/Pagination";
import { ListSearch } from "@/components/ui/ListSearch";
import { ExportDetails } from "@/components/ui/ExportDetails";
import { parsePage } from "@/lib/pagination";
import { formatDay } from "@/lib/dashboard";
import { FormDialog } from "@/components/forms/FormDialog";
import { LabelButtons } from "@/app/(app)/store/stock-in/LabelButtons";
import { ConversionForm } from "./ConversionForm";
import { ConversionFilter } from "./ConversionFilter";
import { VoidConversionButton } from "./VoidConversionButton";

export const metadata = { title: "Conversion" };

const n = (v: number) => v.toLocaleString("en-GB", { maximumFractionDigits: 6 });

/** The items of one side of a conversion as lines: "2 litre" with the item's name under it. */
function LineList({ lines, showBatch }: { lines: ConversionLineView[]; showBatch?: boolean }) {
  return (
    <ul className="flex flex-col gap-1.5">
      {lines.map((l) => (
        <li key={`${l.itemName}|${l.unit}|${l.batchCode}`}>
          {n(l.quantity)} {l.unit}
          <span className="block text-xs text-muted">
            {l.itemName}
            {showBatch && l.batchCode ? `, batch ${l.batchCode}` : ""}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** "2 litre of Formalin and 9 litre of Water", for the void pop-up. */
function sentence(lines: ConversionLineView[]): string {
  const parts = lines.map((l) => `${n(l.quantity)} ${l.unit} of ${l.itemName}`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : (parts[0] ?? "");
}

type Search = { page?: string; q?: string; from?: string; to?: string; status?: string; by?: string };

const isoDay = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });

export default async function ConversionPage({ searchParams }: { searchParams: Promise<Search> }) {
  const session = await requirePermission("record_conversion");
  const sp = await searchParams;
  // Where the person is working: set in the app bar (a supervisor's choice, or everyone else's home location).
  const workLocationId = session.workLocationId;

  if (!workLocationId) {
    return (
      <p className="max-w-xl rounded-xl border border-line bg-surface p-4 text-sm">
        {canWorkAtAnyLocation(session.role)
          ? "Choose where you are working, at the top of the page, to record a conversion."
          : "Your account has no home location, so you cannot record a conversion. Ask an admin to set one."}
      </p>
    );
  }

  // The list filter, as it came in the URL: dates as YYYY-MM-DD, whether voided ones show, who converted, and a search.
  const search = (sp.q ?? "").trim() || undefined;
  const from = isIsoDate(sp.from) ? sp.from : undefined;
  const to = isIsoDate(sp.to) ? sp.to : undefined;
  const status = sp.status === "active" || sp.status === "voided" ? sp.status : undefined;
  const convertedBy = sp.by || undefined;
  const filtering = Boolean(search || from || to || status || convertedBy);
  const backwards = Boolean(from && to && from > to);

  const [items, outputItems, recentPage, converters] = await Promise.all([
    // What this location holds on the shelf and could convert, so only real stock is offered.
    listConvertibleStock(workLocationId),
    // Existing items that can be made, as suggestions, with the unit each is counted in. Any other name typed adds a new item.
    listOutputItems(),
    listConversionsPage(workLocationId, parsePage(sp.page), {
      from: from ? startOfDay(from) : undefined,
      to: to ? endOfDay(to) : undefined,
      status,
      convertedBy,
      search,
    }),
    listConverters(workLocationId),
  ]);
  const today = new Date().toISOString().slice(0, 10);
  // The filter values the page links carry, so changing page keeps the filter.
  const filterParams = { q: search, from, to, status, by: convertedBy };
  // What the PDF and Excel say above the table, so a printed page shows which filter it was made with.
  const exportDetails = [
    ...(search ? [{ label: "Search", value: search }] : []),
    ...(from ? [{ label: "From", value: isoDay(from) }] : []),
    ...(to ? [{ label: "To", value: isoDay(to) }] : []),
    ...(status ? [{ label: "Status", value: status === "voided" ? "Voided only" : "Not voided" }] : []),
    ...(convertedBy ? [{ label: "Converted by", value: converters.find((u) => u.id === convertedBy)?.name ?? "" }] : []),
  ].filter((d) => d.value);

  const canVoid = can(session.role, "void");

  return (
    <div className="flex flex-col gap-6">
      <FormDialog
        // A new working location starts the pop-up over, so it never records at the old place.
        key={workLocationId}
        buttonLabel="New conversion"
        title="Convert Stock"
        wide
        disabled={items.length === 0}
        header={
          <div className="max-w-2xl">
            <h1 className="sr-only">Conversion</h1>
          </div>
        }
        intro="Pick the items you have on the shelf and type how much of each to take, in any unit of its kind. Then pick or type what you are making and how much of each. The label code is worked out for you. What you take comes off the shelf here and what you make goes onto it."
      >
        <ConversionForm workLocationId={workLocationId} items={items} outputItems={outputItems} today={today} />
      </FormDialog>

      <section className="overflow-x-auto rounded-xl border border-line bg-surface px-2 py-1">
        <ExportDetails title="Conversions" details={exportDetails} />
        <h2 className="mb-2 font-medium">Recently converted here</h2>
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <ListSearch placeholder="Search code, item, batch or person" className="w-full max-w-sm" />
          <ConversionFilter
            from={from}
            to={to}
            status={status}
            convertedBy={convertedBy}
            search={search}
            statusOptions={[
              { value: "active", label: "Not voided" },
              { value: "voided", label: "Voided only" },
            ]}
            converterOptions={converters.map((u) => ({ value: u.id, label: u.name }))}
          />
          {filtering ? <p className="text-sm text-muted">{recentPage.total} {recentPage.total === 1 ? "conversion" : "conversions"}</p> : null}
          {backwards ? <p className="text-sm text-red-600">The From date is after the To date, so nothing matches.</p> : null}
        </div>
        <table className={tableClass}>
          <thead>
            <tr>
              <th className={thClass}>When</th>
              <th className={thClass}>Code</th>
              <th className={thClass}>Took</th>
              <th className={thClass}>Made</th>
              <th className={thClass}>Expires</th>
              <th className={thClass}>Converted by</th>
              <th className={thClass}>Label</th>
              <th className={thClass}>Status</th>
            </tr>
          </thead>
          <tbody>
            {recentPage.rows.map((r) => (
              <tr key={r.id} className={r.voidedAt ? "text-muted" : undefined}>
                <td className={tdClass}>{r.convertedAt.toLocaleString("en-GB")}</td>
                <td className={tdClass}>
                  <span className="font-mono">{r.code}</span>
                  {r.note ? <span className="block text-xs text-muted">{r.note}</span> : null}
                </td>
                <td className={tdClass}>
                  <LineList lines={r.inputs} />
                </td>
                <td className={tdClass}>
                  <LineList lines={r.outputs} showBatch />
                </td>
                <td className={tdClass}>{r.expiryDate ? formatDay(r.expiryDate) : "Does not expire"}</td>
                <td className={tdClass}>{r.convertedByName}</td>
                <td className={tdClass}>
                  {r.voidedAt ? (
                    "-"
                  ) : (
                    <div className="flex flex-col gap-1">
                      {r.outputs.map((o) => (
                        <LabelButtons key={o.batchCode} batch={o.batchCode} only="batch" label={r.outputs.length > 1 ? `Print label (${o.itemName})` : "Print label"} single />
                      ))}
                    </div>
                  )}
                </td>
                <td className={tdClass}>
                  {r.voidedAt ? (
                    <>
                      <span className="font-medium">Voided</span> {r.voidedAt.toLocaleString("en-GB")}
                      {r.voidReason ? <span className="block text-xs">{r.voidReason}</span> : null}
                    </>
                  ) : canVoid ? (
                    <VoidConversionButton
                      conversionId={r.id}
                      code={r.code}
                      workLocationId={workLocationId}
                      tookText={sentence(r.inputs)}
                      madeText={sentence(r.outputs)}
                    />
                  ) : null}
                </td>
              </tr>
            ))}
            {recentPage.rows.length === 0 ? (
              <tr>
                <td className={tdClass} colSpan={8}>
                  {filtering ? "No conversions match this search or filter." : "Nothing converted yet."}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
        <Pagination info={recentPage} pathname="/lab/conversion" params={filterParams} noun="conversions" />
      </section>
    </div>
  );
}

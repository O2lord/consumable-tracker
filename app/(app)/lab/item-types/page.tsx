import { ITEM_CATEGORIES, ITEM_CATEGORY_LABELS, type ItemCategory } from "@/server/domain/types";
import { requireAnyPermission } from "@/server/auth/session";
import { can } from "@/server/auth/permissions";
import { listItemTypes, listLocations } from "@/server/services/catalog.service";
import { inLabScope, inLab, labScope } from "@/lib/lab-scope";
import { ActionForm } from "@/components/forms/ActionForm";
import { FormDialog, RowFormDialog, RowViewDialog } from "@/components/forms/FormDialog";
import { Tag } from "@/components/ui/Tag";
import { ListSearch } from "@/components/ui/ListSearch";
import { ListFilter } from "@/components/ui/ListFilter";
import { Pagination } from "@/components/ui/Pagination";
import { ExportTableData } from "@/components/ui/ExportTableData";
import { pageOfArray, parsePage } from "@/lib/pagination";
import { activeToggleButtonClass, restoreIcon, trashIcon } from "@/components/ui/icons";
import { tableClass, tdClass, thClass } from "@/components/ui/styles";
import { LabLocationNotice } from "@/components/ui/LabLocationNotice";
import { createItemTypeAction, setItemTypeActiveAction, updateItemTypeAction } from "./actions";
import { ItemTypeFields, type ItemTypeFormRow } from "./ItemTypeFields";

export const metadata = { title: "Item types" };

type ItemTypeRow = Awaited<ReturnType<typeof listItemTypes>>[number];

/** The plain values the form needs, so nothing else from the row is sent to the browser. */
function toFormRow(row: ItemTypeRow): ItemTypeFormRow {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    labIds: row.labIds,
    labelCode: row.labelCode,
    category: row.category,
    trackingMode: row.trackingMode,
    containerType: row.containerType,
    unitOfMeasure: row.unitOfMeasure,
    reorderLevel: row.reorderLevel,
    packSize: row.packSize,
    packsPerCarton: row.packsPerCarton,
    testsPerUnit: row.testsPerUnit,
    coldStorage: row.coldStorage,
    benchSupply: row.benchSupply,
    allowedServiceRoles: row.allowedServiceRoles,
  };
}

type Search = {
  q?: string | string[];
  status?: string | string[];
  lab?: string | string[];
  category?: string | string[];
  tracking?: string | string[];
  page?: string | string[];
};
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() ?? "";

/** What to show for a stored category. Anything unexpected is shown as stored. */
const categoryLabel = (category: string) => ITEM_CATEGORY_LABELS[category as ItemCategory] ?? category;

export default async function ItemTypesPage({ searchParams }: { searchParams: Promise<Search> }) {
  const session = await requireAnyPermission("view_item_types", "manage_item_types");
  // view_item_types opens the page read-only; adding, editing and switching off need manage_item_types (the actions check it too).
  const mayManage = can(session.role, "manage_item_types");
  const sp = await searchParams;
  const query = one(sp.q);
  const statusFilter = one(sp.status);
  const labFilter = one(sp.lab);
  const categoryFilter = one(sp.category);
  const trackingFilter = one(sp.tracking);
  const locations = await listLocations();
  // Item types belong to labs: worked anywhere that is not a lab, nothing is listed and the person is asked to choose a lab.
  // At a lab, only that lab's item types are listed (plus those shared by every lab).
  const scope = labScope(locations.find((l) => l.id === session.workLocationId));
  if (scope === null) {
    const labNamesToPick = locations.filter((l) => l.type === "LAB" && l.active).map((l) => l.name);
    return <LabLocationNotice title="Item types" what="item types" labs={labNamesToPick} />;
  }
  const allRows = inLabScope(await listItemTypes(), scope);
  // Labs are the locations of type LAB. A lab that is switched off is only offered on rows that already use it.
  const labLocations = locations.filter((l) => l.type === "LAB");
  const labName = new Map(labLocations.map((l) => [l.id, l.name] as const));
  const labsFor = (current: readonly string[] = []) =>
    labLocations.filter((l) => l.active || current.includes(l.id)).map((l) => ({ value: l.id, label: l.name }));
  const labNames = (ids: readonly string[]) => (ids.length === 0 ? "All labs" : ids.map((id) => labName.get(id) ?? "-").join(", "));
  // Every word typed must match somewhere in the row (name, code, category, type, unit, label code, where it is allowed).
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const searched = words.length
    ? allRows.filter((row) => {
        const haystack = [
          row.name,
          row.code,
          labNames(row.labIds),
          row.labelCode,
          row.category,
          categoryLabel(row.category),
          row.trackingMode,
          row.containerType,
          row.unitOfMeasure,
          row.coldStorage ? "keep cold" : "",
          row.benchSupply ? "bench supply" : "",
          row.active ? "active" : "inactive",
          ...(row.allowedServiceRoles ?? []),
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        return words.every((w) => haystack.includes(w));
      })
    : allRows;
  const rows = searched.filter((row) => {
    if (statusFilter === "active" && !row.active) return false;
    if (statusFilter === "inactive" && row.active) return false;
    if (labFilter && !inLab(row.labIds, labFilter)) return false;
    if (categoryFilter && row.category !== categoryFilter) return false;
    if (trackingFilter && row.trackingMode !== trackingFilter) return false;
    return true;
  });
  const categories = ITEM_CATEGORIES.filter((c) => allRows.some((r) => r.category === c));
  const trackingModes = [...new Set(allRows.map((r) => r.trackingMode))].sort();
  const filtering = Boolean(query || statusFilter || labFilter || categoryFilter || trackingFilter);
  // 20 per page (PAGE_SIZE). The page number is in the URL; a search or filter keeps its own values when the page changes.
  const paged = pageOfArray(rows, parsePage(sp.page));
  const packText = (row: ItemTypeRow) => {
    const carton = row.packsPerCarton ? ` (${row.packsPerCarton} per carton)` : "";
    if (row.testsPerUnit) return `${row.testsPerUnit.toLocaleString("en-GB")} ${row.testsPerUnit === 1 ? "test" : "tests"}${carton}`;
    if (row.packSize > 1 || row.packsPerCarton || row.trackingMode === "QUANTITY") return `${row.packSize}${carton}`;
    return "-";
  };

  // The search and filter share the top row with Export and Add item type: this is the left side of that row.
  const heading = (
    <div className="flex flex-wrap items-center gap-3">
      <h1 className="sr-only">Item types</h1>
      <ListSearch placeholder="Search item types" className="w-full max-w-sm" />
      <ListFilter
        filters={[
          {
            param: "status",
            label: "Status",
            searchable: false,
            options: [
              { value: "", label: "All statuses" },
              { value: "active", label: "Active" },
              { value: "inactive", label: "Inactive" },
            ],
          },
          {
            param: "lab",
            label: "Lab",
            options: [{ value: "", label: "Any lab" }, ...labLocations.map((l) => ({ value: l.id, label: l.name }))],
          },
          {
            param: "category",
            label: "Type",
            options: [{ value: "", label: "All types" }, ...categories.map((c) => ({ value: c, label: categoryLabel(c) }))],
          },
          {
            param: "tracking",
            label: "Tracking",
            searchable: false,
            options: [{ value: "", label: "All tracking" }, ...trackingModes.map((t) => ({ value: t, label: t }))],
          },
        ]}
      />
      {filtering ? (
        <p className="text-sm text-muted">
          {rows.length} of {allRows.length} {allRows.length === 1 ? "item type" : "item types"}
        </p>
      ) : null}
    </div>
  );

  return (
    <div className="flex flex-col gap-6">
      {mayManage ? (
        // Export sits in the button row, just before Add item type, and stays (greyed out) when a filter leaves no rows.
        <FormDialog
          buttonLabel="Add item type"
          title="Add an item type"
          header={heading}
          actions={<div data-export-slot="always" className="contents" />}
        >
          <ActionForm action={createItemTypeAction} submitLabel="Add item type">
            <ItemTypeFields labs={labsFor()} />
          </ActionForm>
        </FormDialog>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          {heading}
          <div data-export-slot="always" className="contents" />
        </div>
      )}

      <section className="overflow-x-auto rounded-xl border border-line bg-surface px-2 py-1">
        <table className={tableClass}>
          <thead>
            <tr>
              <th className={thClass}>Item</th>
              <th className={thClass}>Status</th>
              <th className={`${thClass} w-px text-right`}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {paged.rows.map((row) => (
              <tr key={row.id}>
                <td className={tdClass}>
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="font-medium">{row.name}</span>
                    {row.coldStorage ? <Tag tone="brand">Keep cold</Tag> : null}
                    {row.benchSupply ? <Tag tone="brand">Bench supply</Tag> : null}
                  </span>
                  <span className="block text-xs text-muted">
                    {row.code}
                    {row.trackingMode === "SERIAL" ? (
                      <>
                        {" · "}
                        {row.labelCode ? (
                          <>
                            bottles start <span className="font-mono font-semibold text-ink">{row.labelCode}</span>
                          </>
                        ) : (
                          "label code set at first stock-in"
                        )}
                      </>
                    ) : null}
                  </span>
                </td>
                <td className={tdClass}>{row.active ? "Active" : "Inactive"}</td>
                <td className={`${tdClass} w-px`}>
                  <div className="flex flex-nowrap items-center justify-end gap-2 whitespace-nowrap">
                    <RowViewDialog buttonLabel="View details" title={`${row.name} (${row.code})`}>
                      <dl>
                        {[
                          ["Labs", labNames(row.labIds)],
                          ["Type", categoryLabel(row.category)],
                          ["Tracking", row.trackingMode],
                          ["Container", row.containerType ?? "-"],
                          ["Unit", row.unitOfMeasure],
                          ["Pack size", packText(row)],
                          ["Allowed at", row.allowedServiceRoles?.join(", ") ?? "Any"],
                          ["Reorder at", String(row.reorderLevel)],
                          ["Keep cold", row.coldStorage ? "Yes" : "No"],
                          ["Bench supply", row.benchSupply ? "Yes" : "No"],
                        ].map(([label, value]) => (
                          <div key={label} className="grid grid-cols-[10rem_1fr] gap-3 border-b border-line py-2 text-sm last:border-0">
                            <dt className="font-medium text-zinc-500">{label}</dt>
                            <dd>{value}</dd>
                          </div>
                        ))}
                      </dl>
                    </RowViewDialog>
                    {mayManage ? (
                      <RowFormDialog buttonLabel="Edit" title={`Edit ${row.code}`}>
                        <ActionForm action={updateItemTypeAction} submitLabel="Save" resetOnSuccess={false}>
                          <input type="hidden" name="id" value={row.id} />
                          <ItemTypeFields row={toFormRow(row)} labs={labsFor(row.labIds)} />
                        </ActionForm>
                      </RowFormDialog>
                    ) : null}
                    {mayManage ? (
                      <ActionForm
                        action={setItemTypeActiveAction}
                        submitLabel={row.active ? "Deactivate" : "Activate"}
                        submitIcon={row.active ? trashIcon : restoreIcon}
                        buttonClassName={activeToggleButtonClass(row.active)}
                        compact
                        className="flex items-center"
                        confirm={row.active ? `Deactivate ${row.code}?` : undefined}
                        danger={row.active}
                      >
                        <input type="hidden" name="id" value={row.id} />
                        <input type="hidden" name="active" value={row.active ? "false" : "true"} />
                      </ActionForm>
                    ) : null}
                  </div>
                </td>
              </tr>
            ))}
            {rows.length === 0 ? (
              <tr>
                <td className={tdClass} colSpan={3}>
                  {filtering
                    ? "No item types match."
                    : "No item types yet. Start with the sample bottles you want to track."}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </section>
      <Pagination
        info={paged}
        pathname="/lab/item-types"
        params={{ q: query, status: statusFilter, lab: labFilter, category: categoryFilter, tracking: trackingFilter }}
        noun="item types"
      />
      {/* Export takes every item type that matches the search and filters, not only the page showing. */}
      <ExportTableData
        tables={[
          {
            heading: "",
            columns: ["Item", "Code", "Status"],
            rows: rows.map((r) => [r.name, r.code, r.active ? "Active" : "Inactive"]),
          },
        ]}
      />
    </div>
  );
}

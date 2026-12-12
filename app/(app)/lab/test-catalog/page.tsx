import { requireAnyPermission } from "@/server/auth/session";
import { can } from "@/server/auth/permissions";
import { formatQuantity } from "@/lib/units";
import { listActiveItemTypes, listLocations } from "@/server/services/catalog.service";
import { listStandardItemsByTest, listTests } from "@/server/services/policy.service";
import { CONTAINER_TYPE_SUGGESTIONS } from "@/server/domain/types";
import { ActionForm } from "@/components/forms/ActionForm";
import { FormDialog, RowFormDialog, RowViewDialog } from "@/components/forms/FormDialog";
import { Field } from "@/components/ui/Field";
import { Combobox, MultiSelect } from "@/components/ui/Dropdown";
import { inputClass, tableClass, tdClass, thClass } from "@/components/ui/styles";
import { ListSearch } from "@/components/ui/ListSearch";
import { ListFilter } from "@/components/ui/ListFilter";
import { activeToggleButtonClass, restoreIcon, trashIcon } from "@/components/ui/icons";
import { perTestUnit } from "@/lib/pack-size";
import { inLab, inLabScope, labScope } from "@/lib/lab-scope";
import { LabLocationNotice } from "@/components/ui/LabLocationNotice";
import { createTestAction, saveTestAction, setTestActiveAction } from "./actions";
import { StandardItemsEditor } from "./StandardItemsEditor";

export const metadata = { title: "Test catalog" };

type Search = { q?: string | string[]; status?: string | string[]; lab?: string | string[]; container?: string | string[] };
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() ?? "";

export default async function TestCatalogPage({ searchParams }: { searchParams: Promise<Search> }) {
  const session = await requireAnyPermission("view_test_catalog", "manage_test_catalog");
  // view_test_catalog opens the page read-only; adding, editing and switching off need manage_test_catalog (the actions check it too).
  const mayManage = can(session.role, "manage_test_catalog");
  const sp = await searchParams;
  const query = one(sp.q);
  const statusFilter = one(sp.status);
  const labFilter = one(sp.lab);
  const containerFilter = one(sp.container);
  const locations = await listLocations();
  // Tests belong to labs: worked anywhere that is not a lab, nothing is listed and the person is asked to choose a lab.
  // At a lab, only that lab's tests are listed (plus those shared by every lab).
  const scope = labScope(locations.find((l) => l.id === session.workLocationId));
  if (scope === null) {
    const labNamesToPick = locations.filter((l) => l.type === "LAB" && l.active).map((l) => l.name);
    return <LabLocationNotice title="Test catalog" what="tests" labs={labNamesToPick} />;
  }
  const allRows = inLabScope(await listTests(), scope);
  const standardByTest = await listStandardItemsByTest();
  // Only bulk items can be listed: a serialized bottle or tube is scanned and issued on its own, and a bench
  // supply (cotton wool, gloves...) is recorded by the lab under Used for test, not listed per test.
  const quantityItems = (await listActiveItemTypes()).filter((i) => i.trackingMode === "QUANTITY" && !i.benchSupply);
  const toChoice = (i: (typeof quantityItems)[number]) => ({ id: i.id, name: i.name, unit: perTestUnit(i.unitOfMeasure, i.packSize) });
  const choices = quantityItems.map(toChoice);
  // A test's list offers the items of its own labs, plus items shared by every lab (and everything while the test is for every lab).
  const choicesFor = (labIds: readonly string[]) =>
    labIds.length === 0 ? choices : quantityItems.filter((i) => labIds.some((id) => inLab(i.labIds, id))).map(toChoice);
  // Labs are the locations of type LAB. A lab that is switched off is only offered on rows that already use it.
  const labLocations = locations.filter((l) => l.type === "LAB");
  const labName = new Map(labLocations.map((l) => [l.id, l.name] as const));
  const labsFor = (current: readonly string[] = []) =>
    labLocations.filter((l) => l.active || current.includes(l.id)).map((l) => ({ value: l.id, label: l.name }));
  const labNames = (ids: readonly string[]) => (ids.length === 0 ? "All labs" : ids.map((id) => labName.get(id) ?? "-").join(", "));

  // Search: every word typed must match the name, code, labs or containers. Filters: status, lab, container.
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const rows = allRows.filter((row) => {
    if (statusFilter === "active" && !row.active) return false;
    if (statusFilter === "inactive" && row.active) return false;
    if (labFilter && !inLab(row.labIds, labFilter)) return false;
    if (containerFilter === "__any__" ? row.requiredContainerType : containerFilter && row.requiredContainerType !== containerFilter) return false;
    if (words.length === 0) return true;
    const haystack = [row.name, row.code, labNames(row.labIds), row.requiredContainerType ?? "any", ...row.alternateContainerTypes]
      .join(" ")
      .toLowerCase();
    return words.every((w) => haystack.includes(w));
  });
  const containerTypes = [...new Set(allRows.map((r) => r.requiredContainerType).filter((c): c is string => Boolean(c)))].sort();
  const filtering = Boolean(query || statusFilter || labFilter || containerFilter);

  // The search and filter share the top row with Add test: this is the left side of that row.
  const heading = (
    <div className="flex flex-wrap items-center gap-3">
      <h1 className="sr-only">Test catalog</h1>
      <ListSearch placeholder="Search tests" className="w-full max-w-sm" />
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
            param: "container",
            label: "Container",
            options: [
              { value: "", label: "All containers" },
              { value: "__any__", label: "No container required" },
              ...containerTypes.map((c) => ({ value: c, label: c })),
            ],
          },
        ]}
      />
      {filtering ? (
        <p className="text-sm text-muted">
          {rows.length} of {allRows.length} {allRows.length === 1 ? "test" : "tests"}
        </p>
      ) : null}
    </div>
  );

  return (
    <div className="flex flex-col gap-6">
      {!mayManage ? heading : null}
      {mayManage ? (
      <FormDialog buttonLabel="Add test" title="Add a test" header={heading}>
        <ActionForm action={createTestAction} submitLabel="Add test">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Name">
              <input name="name" required className={inputClass} />
            </Field>
            <Field label="Code" tip="For example LFT">
              <input name="code" required className={inputClass} autoCapitalize="characters" />
            </Field>
            <Field label="Labs" tip="Tick every lab that runs this test. Leave empty if all labs run it.">
              <MultiSelect name="labIds" options={labsFor()} placeholder="All labs" ariaLabel="Labs" />
            </Field>
            <Field
              label="Required container type"
              tip="Leave blank if any container will do. Must match the item type's container type."
            >
              <Combobox name="requiredContainerType" suggestions={CONTAINER_TYPE_SUGGESTIONS} autoCapitalize="characters" />
            </Field>
            <Field
              label="Also accepts"
              tip="Other containers that are fine for this test (for example GEL when a plain tube or a gel tube will do). Leave blank if only the required one works."
            >
              <MultiSelect name="alternateContainerTypes" options={CONTAINER_TYPE_SUGGESTIONS} placeholder="None" ariaLabel="Also accepts" />
            </Field>

            <div className="flex flex-col gap-3 sm:col-span-2">
              <hr className="border-line" />
              <StandardItemsEditor choices={choices} initial={[]} />
            </div>
          </div>
        </ActionForm>
      </FormDialog>
      ) : null}

      <section className="overflow-x-auto rounded-xl border border-line bg-surface px-2 py-1">
        <table className={tableClass}>
          <thead>
            <tr>
              <th className={thClass}>Name</th>
              <th className={thClass}>Code</th>
              <th className={thClass}>Status</th>
              <th className={`${thClass} w-px text-right`}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td className={tdClass}>{row.name}</td>
                <td className={tdClass}>{row.code}</td>
                <td className={tdClass}>{row.active ? "Active" : "Inactive"}</td>
                <td className={`${tdClass} w-px`}>
                  <div className="flex flex-nowrap items-center justify-end gap-2 whitespace-nowrap">
                    <RowViewDialog buttonLabel="View details" title={`${row.name} (${row.code})`}>
                      {(() => {
                        const items = standardByTest.get(row.id) ?? [];
                        const detail = (label: string, value: string) => (
                          <div className="grid grid-cols-[10rem_1fr] gap-3 border-b border-line py-2 text-sm last:border-0">
                            <dt className="font-medium text-zinc-500">{label}</dt>
                            <dd>{value}</dd>
                          </div>
                        );
                        return (
                          <dl>
                            {detail("Labs", labNames(row.labIds))}
                            {detail("Container", row.requiredContainerType ?? "Any")}
                            {detail("Also accepts", row.alternateContainerTypes.length > 0 ? row.alternateContainerTypes.join(", ") : "-")}
                            <div className="grid grid-cols-[10rem_1fr] gap-3 py-2 text-sm">
                              <dt className="font-medium text-zinc-500">Items used per test</dt>
                              <dd>
                                {items.length === 0 ? (
                                  "-"
                                ) : (
                                  <ul className="flex flex-col gap-1">
                                    {items.map((i) => (
                                      <li key={i.itemTypeId}>
                                        {formatQuantity(i.quantity)} x {i.name}
                                      </li>
                                    ))}
                                  </ul>
                                )}
                              </dd>
                            </div>
                          </dl>
                        );
                      })()}
                    </RowViewDialog>
                    {mayManage ? (
                    <RowFormDialog buttonLabel="Edit" title={`Edit ${row.code}`}>
                      <ActionForm action={saveTestAction} submitLabel="Save" resetOnSuccess={false}>
                        <input type="hidden" name="id" value={row.id} />
                        <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2">
                          <Field label="Name">
                            <input name="name" required defaultValue={row.name} className={inputClass} />
                          </Field>
                          <Field label="Labs" tip="Tick every lab that runs this test. Leave empty if all labs run it.">
                            <MultiSelect
                              name="labIds"
                              options={labsFor(row.labIds)}
                              defaultValues={row.labIds}
                              placeholder="All labs"
                              ariaLabel="Labs"
                            />
                          </Field>
                        </div>
                        <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2">
                          <Field
                            label="Required container type"
                            tip="Leave blank if any container will do. Must match the item type's container type."
                          >
                            <Combobox
                              name="requiredContainerType"
                              suggestions={CONTAINER_TYPE_SUGGESTIONS}
                              defaultValue={row.requiredContainerType ?? ""}
                              placeholder="any container"
                              autoCapitalize="characters"
                            />
                          </Field>
                          <Field
                            label="Also accepts"
                            tip="Other containers that are fine for this test. Leave blank if only the required one works."
                          >
                            <MultiSelect
                              name="alternateContainerTypes"
                              options={CONTAINER_TYPE_SUGGESTIONS}
                              defaultValues={row.alternateContainerTypes}
                              placeholder="None"
                              ariaLabel="Also accepts"
                            />
                          </Field>
                        </div>

                        <hr className="border-line" />

                        <StandardItemsEditor
                          choices={choicesFor(row.labIds)}
                          initial={(standardByTest.get(row.id) ?? []).map((i) => ({
                            itemTypeId: i.itemTypeId,
                            name: i.name,
                            unit: perTestUnit(i.unitOfMeasure, i.packSize),
                            quantity: i.quantity,
                          }))}
                        />
                      </ActionForm>
                    </RowFormDialog>
                    ) : null}
                    {mayManage ? (
                    <ActionForm
                      action={setTestActiveAction}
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
                <td className={tdClass} colSpan={4}>
                  {filtering ? "No tests match." : "No tests yet."}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </section>
    </div>
  );
}

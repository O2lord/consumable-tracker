import { requireAnyPermission } from "@/server/auth/session";
import { can } from "@/server/auth/permissions";
import { listActiveLocations } from "@/server/services/catalog.service";
import { listParLevelsForLocation } from "@/server/services/par-level.service";
import { ActionForm } from "@/components/forms/ActionForm";
import { LocationSwitcher } from "@/components/forms/LocationSwitcher";
import { inputClass, tableClass, tdClass, thClass } from "@/components/ui/styles";
import { acceptsDecimals } from "@/lib/units";
import { saveParLevelsAction } from "./actions";

export const metadata = { title: "Target stock" };

export default async function ParLevelsPage({ searchParams }: { searchParams: Promise<{ location?: string }> }) {
  const session = await requireAnyPermission("view_par_levels", "manage_par_levels");
  // view_par_levels shows the targets read-only; changing and saving them needs manage_par_levels.
  const mayManage = can(session.role, "manage_par_levels");
  const { location } = await searchParams;
  const locations = await listActiveLocations();
  const chosen = locations.find((l) => l.id === location);
  const rows = chosen ? await listParLevelsForLocation(chosen.id) : [];
  const withTarget = rows.filter((r) => r.target !== null).length;

  return (
    <div className="flex flex-col gap-6">
      <h1 className="sr-only">Target stock</h1>

      <LocationSwitcher
        basePath="/admin/par-levels"
        value={chosen?.id ?? ""}
        allowNone="Choose a location"
        options={locations.map((l) => ({ value: l.id, label: l.name }))}
      />

      {chosen && !mayManage ? (
        <section className="overflow-x-auto rounded-xl border border-line bg-surface px-2 py-1">
          <p className="px-2 pt-2 text-sm text-muted">
            {chosen.name}: {withTarget} of {rows.length} items have a target.
          </p>
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>Item</th>
                <th className={thClass}>Unit</th>
                <th className={thClass}>Target</th>
                <th className={thClass}>Minimum</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.itemTypeId}>
                  <td className={tdClass}>{r.itemName}</td>
                  <td className={tdClass}>{r.unit}</td>
                  <td className={tdClass}>{r.target ?? "-"}</td>
                  <td className={tdClass}>{r.target !== null && r.minimum > 0 ? r.minimum : "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : chosen ? (
        <ActionForm
          key={chosen.id}
          action={saveParLevelsAction}
          submitLabel="Save target stock"
          resetOnSuccess={false}
          className="flex flex-col gap-3"
          topBar={
            <>
              {chosen.name}: {withTarget} of {rows.length} items have a target.
            </>
          }
        >
          <input type="hidden" name="locationId" value={chosen.id} />
          <section className="overflow-x-auto rounded-xl border border-line bg-surface px-2 py-1">
            <table className={tableClass}>
              <thead>
                <tr>
                  <th className={thClass}>Item</th>
                  <th className={thClass}>Unit</th>
                  <th className={thClass}>Target</th>
                  <th className={thClass}>Minimum</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.itemTypeId}>
                    <td className={tdClass}>
                      {r.itemName}
                      <input type="hidden" name="itemTypeId" value={r.itemTypeId} />
                    </td>
                    <td className={tdClass}>{r.unit}</td>
                    <td className={tdClass}>
                      <input
                        name="target"
                        type="number"
                        inputMode={acceptsDecimals(r.unit) ? "decimal" : "numeric"}
                        min={acceptsDecimals(r.unit) ? 0 : 1}
                        step={acceptsDecimals(r.unit) ? "any" : 1}
                        defaultValue={r.target ?? ""}
                        aria-label={`Target for ${r.itemName}`}
                        className={`${inputClass} w-28`}
                      />
                    </td>
                    <td className={tdClass}>
                      <input
                        name="minimum"
                        type="number"
                        inputMode={acceptsDecimals(r.unit) ? "decimal" : "numeric"}
                        min={0}
                        step={acceptsDecimals(r.unit) ? "any" : 1}
                        defaultValue={r.target !== null && r.minimum > 0 ? r.minimum : ""}
                        aria-label={`Minimum for ${r.itemName}`}
                        className={`${inputClass} w-28`}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </ActionForm>
      ) : (
        <p className="text-sm text-zinc-500">{mayManage ? "Choose a location to set its targets." : "Choose a location to see its targets."}</p>
      )}
    </div>
  );
}

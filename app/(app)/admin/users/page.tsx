import { requireAnyPermission } from "@/server/auth/session";
import { can } from "@/server/auth/permissions";
import { listUsers } from "@/server/services/users.service";
import { listActiveLocations } from "@/server/services/catalog.service";
import { listRoleOptions } from "@/server/services/roles.service";
import { ActionForm } from "@/components/forms/ActionForm";
import { RowFormDialog } from "@/components/forms/FormDialog";
import { Field } from "@/components/ui/Field";
import { MultiSelect, Select } from "@/components/ui/Dropdown";
import { inputClass, tableClass, tdClass, thClass } from "@/components/ui/styles";
import { setUserActiveAction, updateUserAction } from "./actions";
import { NewAccountDialog } from "./NewAccountDialog";
import { ResetPasswordButton } from "./ResetPasswordButton";

export const metadata = { title: "Users" };

type UserRow = Awaited<ReturnType<typeof listUsers>>[number];
type LocationOption = Awaited<ReturnType<typeof listActiveLocations>>[number];
type RoleOption = Awaited<ReturnType<typeof listRoleOptions>>[number];

export default async function UsersPage() {
  const session = await requireAnyPermission("view_users", "manage_users");
  // view_users lists the accounts read-only; creating, editing, resetting passwords and switching off need manage_users.
  const mayManage = can(session.role, "manage_users");
  const [rows, locations, roleOptions] = await Promise.all([listUsers(), listActiveLocations(), listRoleOptions()]);

  const heading = <h1 className="sr-only">Users</h1>;

  return (
    <div className="flex flex-col gap-6">
      {!mayManage ? heading : null}
      {mayManage ? (
      <NewAccountDialog header={heading}>
        <Field label="Staff ID" tip="Exactly as it appears in the EMR, for example UATH/STF/001">
          <input name="staffId" required autoCapitalize="characters" className={inputClass} />
        </Field>
        <Field label="Full name">
          <input name="name" required className={inputClass} />
        </Field>
        <Field label="Email" tip="Their login details are sent here, and so are password reset links. Each person needs their own address.">
          <input name="email" type="email" required autoComplete="off" className={inputClass} />
        </Field>
        <RoleAndLocation locations={locations} roles={roleOptions} />
        <p className="text-sm text-zinc-500">A password is generated and emailed to them when you create the account.</p>
      </NewAccountDialog>
      ) : null}

      <section className="overflow-x-auto rounded-xl border border-line bg-surface px-2 py-1">
        <table className={tableClass}>
          <thead>
            <tr>
              <th className={thClass}>Staff ID</th>
              <th className={thClass}>Name</th>
              <th className={thClass}>Email</th>
              <th className={thClass}>Role</th>
              <th className={thClass}>Home location</th>
              <th className={thClass}>Status</th>
              {mayManage ? <th className={thClass}>Actions</th> : null}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td className={tdClass}>{row.staffId}</td>
                <td className={tdClass}>{row.name}</td>
                <td className={tdClass}>{row.email ?? "-"}</td>
                <td className={tdClass}>{row.roleName}</td>
                <td className={tdClass}>
                  {row.homeLocationName ?? "-"}
                  {row.extraLocationIds.length > 0 ? (
                    <span className="block text-sm text-muted">
                      Also: {locations.filter((l) => row.extraLocationIds.includes(l.id)).map((l) => l.code).join(", ")}
                    </span>
                  ) : null}
                </td>
                <td className={tdClass}>{row.active ? "Active" : "Inactive"}</td>
                {mayManage ? (
                <td className={tdClass}>
                  <div className="flex flex-nowrap items-center gap-2 whitespace-nowrap">
                    <RowFormDialog buttonLabel="Edit" title={`Edit ${row.staffId}`}>
                      <div className="flex flex-col gap-6">
                        <EditForm row={row} locations={locations} roles={roleOptions} />
                        <div className="border-t border-line pt-4">
                          <h3 className="mb-3 text-sm font-semibold">Reset password</h3>
                          <ResetPasswordButton userId={row.id} staffId={row.staffId} />
                        </div>
                      </div>
                    </RowFormDialog>
                    {row.id === session.userId ? null : (
                      <ActionForm
                        action={setUserActiveAction}
                        submitLabel={row.active ? "Deactivate" : "Activate"}
                        compact
                        className="flex items-center"
                        confirm={row.active ? `Deactivate ${row.staffId}?` : undefined}
                        danger={row.active}
                      >
                        <input type="hidden" name="id" value={row.id} />
                        <input type="hidden" name="active" value={row.active ? "false" : "true"} />
                      </ActionForm>
                    )}
                  </div>
                </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

function EditForm({ row, locations, roles }: { row: UserRow; locations: LocationOption[]; roles: RoleOption[] }) {
  return (
    <ActionForm action={updateUserAction} submitLabel="Save" resetOnSuccess={false}>
      <input type="hidden" name="id" value={row.id} />
      <Field label="Full name">
        <input name="name" required defaultValue={row.name} className={inputClass} />
      </Field>
      <Field
        label="Email"
        tip={row.email ? "Where their password reset links go." : "This account has no email yet, so they cannot use Forgot password. Add one."}
      >
        <input name="email" type="email" defaultValue={row.email ?? ""} autoComplete="off" className={inputClass} />
      </Field>
      <RoleAndLocation locations={locations} roles={roles} row={row} />
    </ActionForm>
  );
}

function RoleAndLocation({
  locations,
  roles,
  row,
}: {
  locations: LocationOption[];
  roles: RoleOption[];
  row?: UserRow;
}) {
  return (
    <>
      <Field label="Role" required>
        <Select
          name="role"
          required
          defaultValue={row?.role ?? roles.find((r) => r.code === "DISTRIBUTOR")?.code ?? roles[0]?.code}
          options={roles.map((r) => ({ value: r.code, label: r.name }))}
        />
      </Field>
      <Field label="Home location (optional)">
        <Select
          name="homeLocationId"
          defaultValue={row?.homeLocationId ?? ""}
          emptyLabel="None"
          options={locations.map((l) => ({ value: l.id, label: `${l.name} (${l.code})` }))}
        />
      </Field>
      <Field
        label="Also works at (optional)"
        tip="Other locations this person can switch to in the top bar. Roles that can work at any location already have all of them."
      >
        <MultiSelect
          name="extraLocationIds"
          options={locations.map((l) => ({ value: l.id, label: `${l.name} (${l.code})`, short: l.code }))}
          // A location switched off since it was ticked is dropped, so it does not block saving the form.
          defaultValues={row?.extraLocationIds.filter((id) => locations.some((l) => l.id === id)) ?? []}
          placeholder="None"
          ariaLabel="Also works at"
        />
      </Field>
    </>
  );
}

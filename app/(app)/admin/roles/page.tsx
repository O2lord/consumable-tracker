import { requireAnyPermission } from "@/server/auth/session";
import { can } from "@/server/auth/permissions";
import { listRoles } from "@/server/services/roles.service";
import { ActionForm } from "@/components/forms/ActionForm";
import { FormDialog, RowFormDialog } from "@/components/forms/FormDialog";
import { Field } from "@/components/ui/Field";
import { inputClass, tableClass, tdClass, thClass } from "@/components/ui/styles";
import { createRoleAction, deleteRoleAction, updateRoleAction } from "./actions";
import { PermissionPicker } from "./PermissionPicker";

export const metadata = { title: "Roles" };

type RoleRow = Awaited<ReturnType<typeof listRoles>>[number];

export default async function RolesPage() {
  const session = await requireAnyPermission("view_roles", "manage_roles");
  // view_roles lists the roles read-only; adding, editing and deleting need manage_roles.
  const mayManage = can(session.role, "manage_roles");
  const rows = await listRoles();
  const heading = <h1 className="sr-only">Roles</h1>;

  return (
    <div className="flex flex-col gap-6">
      {!mayManage ? heading : null}
      {mayManage ? (
      <FormDialog buttonLabel="Add role" title="Add a role" wide header={heading}>
        <ActionForm action={createRoleAction} submitLabel="Create role">
          <Field label="Role name" tip="For example Lab supervisor">
            <input name="name" required maxLength={60} className={inputClass} />
          </Field>
          <Field label="Description (optional)">
            <input name="description" maxLength={300} className={inputClass} />
          </Field>
          <PermissionPicker selected={[]} />
        </ActionForm>
      </FormDialog>
      ) : null}

      <section className="overflow-x-auto rounded-xl border border-line bg-surface px-2 py-1">
        <table className={tableClass}>
          <thead>
            <tr>
              <th className={thClass}>Role</th>
              <th className={thClass}>Description</th>
              <th className={thClass}>People</th>
              <th className={thClass}>Permissions</th>
              {mayManage ? <th className={thClass}>Actions</th> : null}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.code}>
                <td className={tdClass}>
                  {row.name}
                  {row.locked ? <span className="ml-2 text-xs text-muted">Locked</span> : null}
                </td>
                <td className={tdClass}>{row.description || "-"}</td>
                <td className={tdClass}>{row.userCount}</td>
                <td className={tdClass}>{row.permissions.length}</td>
                {mayManage ? (
                <td className={tdClass}>
                  <div className="flex flex-nowrap items-center gap-2 whitespace-nowrap">
                    <RowFormDialog buttonLabel="Edit" title={`Edit ${row.name}`} wide>
                      <EditForm row={row} />
                    </RowFormDialog>
                    {row.locked ? null : <DeleteForm row={row} />}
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

function EditForm({ row }: { row: RoleRow }) {
  return (
    <ActionForm action={updateRoleAction} submitLabel="Save" resetOnSuccess={false}>
      <input type="hidden" name="code" value={row.code} />
      <Field label="Role name">
        <input name="name" required maxLength={60} defaultValue={row.name} className={inputClass} />
      </Field>
      <Field label="Description (optional)">
        <input name="description" maxLength={300} defaultValue={row.description} className={inputClass} />
      </Field>
      {row.locked ? (
        <p className="rounded-lg border border-line bg-brand-soft px-3 py-2 text-sm">
          This role is locked. It always has every administration screen, so there is always someone who can
          manage users and roles. Only its name and description can be changed.
        </p>
      ) : null}
      <PermissionPicker selected={row.permissions} locked={row.locked} />
    </ActionForm>
  );
}

function DeleteForm({ row }: { row: RoleRow }) {
  if (row.userCount > 0) {
    return <span className="text-xs text-muted">In use</span>;
  }
  return (
    <ActionForm
      action={deleteRoleAction}
      submitLabel="Delete"
      compact
      className="flex items-center"
      confirm={`Delete the role ${row.name}?`}
      danger
    >
      <input type="hidden" name="code" value={row.code} />
    </ActionForm>
  );
}

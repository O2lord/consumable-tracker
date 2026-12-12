import { requireAnyPermission } from "@/server/auth/session";
import { can } from "@/server/auth/permissions";
import { listIssuePolicies } from "@/server/services/policy.service";
import { ISSUE_RULES, POLICY_PATIENT_TYPES, REFERENCE_TYPES } from "@/server/domain/types";
import { ActionForm } from "@/components/forms/ActionForm";
import { FormDialog } from "@/components/forms/FormDialog";
import { Field } from "@/components/ui/Field";
import { Select } from "@/components/ui/Dropdown";
import { tableClass, tdClass, thClass } from "@/components/ui/styles";
import { deletePolicyAction, savePolicyAction } from "./actions";

export const metadata = { title: "Issue policies" };

const RULE_HELP: Record<string, string> = {
  MUST_BE_PAID: "Blocked when known to be unpaid. Recorded as unverified when payment cannot be checked.",
  CHARGE_TO_ADMISSION: "No prepayment: the charge goes to the admission's bill.",
  NONE: "No payment check.",
};

const label = (value: string) => value.charAt(0) + value.slice(1).toLowerCase().replace(/_/g, " ");

export default async function IssuePoliciesPage() {
  const session = await requireAnyPermission("view_policies", "manage_policies");
  // view_policies lists the rules read-only; setting and removing them need manage_policies.
  const mayManage = can(session.role, "manage_policies");
  const rows = await listIssuePolicies();
  const heading = <h1 className="sr-only">Issue policies</h1>;

  return (
    <div className="flex flex-col gap-6">
      {!mayManage ? heading : null}
      {mayManage ? (
      <FormDialog buttonLabel="Set a rule" header={heading}>
        <ActionForm action={savePolicyAction} submitLabel="Save rule">
          <Field label="Reference type" required>
            <Select name="referenceType" required defaultValue="INVESTIGATION" options={REFERENCE_TYPES.map((t) => ({ value: t, label: label(t) }))} />
          </Field>
          <Field label="Patient type" required>
            <Select name="patientType" required defaultValue="ANY" options={POLICY_PATIENT_TYPES.map((t) => ({ value: t, label: label(t) }))} />
          </Field>
          <Field label="Rule" required>
            <Select name="rule" required defaultValue="NONE" options={ISSUE_RULES.map((r) => ({ value: r, label: label(r) }))} />
          </Field>
        </ActionForm>
      </FormDialog>
      ) : null}

      <section className="overflow-x-auto rounded-xl border border-line bg-surface px-2 py-1">
        <table className={tableClass}>
          <thead>
            <tr>
              <th className={thClass}>Reference type</th>
              <th className={thClass}>Patient type</th>
              <th className={thClass}>Rule</th>
              {mayManage ? <th className={thClass} /> : null}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td className={tdClass}>{label(row.referenceType)}</td>
                <td className={tdClass}>{label(row.patientType)}</td>
                <td className={tdClass}>
                  {label(row.rule)}
                  <span className="block text-xs text-zinc-500">{RULE_HELP[row.rule]}</span>
                </td>
                {mayManage ? (
                <td className={tdClass}>
                  <ActionForm
                    action={deletePolicyAction}
                    submitLabel="Remove"
                    compact
                    danger
                    confirm="Remove this rule? Issues of this kind will fall back to the Any rule, or no check."
                  >
                    <input type="hidden" name="id" value={row.id} />
                  </ActionForm>
                </td>
                ) : null}
              </tr>
            ))}
            {rows.length === 0 ? (
              <tr>
                <td className={tdClass} colSpan={mayManage ? 4 : 3}>
                  No rules. Nothing is checked before issuing.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </section>
    </div>
  );
}

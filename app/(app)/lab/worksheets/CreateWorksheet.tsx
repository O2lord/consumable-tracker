import type { ReactNode } from "react";
import { ActionForm } from "@/components/forms/ActionForm";
import { FormDialogGroup } from "@/components/forms/FormDialog";
import { Field } from "@/components/ui/Field";
import { inputClass } from "@/components/ui/styles";
import type { TitleDef } from "@/lib/worksheets";
import { createWorksheetAction } from "./actions";
import { TitleSettings } from "./TitleSettings";

/**
 * The page title with two buttons beside it, for people allowed to manage the catalog: "Create worksheet" and "Settings"
 * (the titles and duty periods results are filed under at this location).
 */
export function CreateWorksheet({ header, canCreate, titles }: { header: ReactNode; canCreate: boolean; titles: readonly TitleDef[] }) {
  if (!canCreate) return <>{header}</>;
  return (
    <FormDialogGroup
      header={header}
      dialogs={[
        {
          buttonLabel: "Create worksheet",
          title: "Create a worksheet",
          content: (
            <ActionForm action={createWorksheetAction} submitLabel="Create worksheet">
              <Field label="Name" tip="For example Full blood count">
                <input name="name" required maxLength={60} className={inputClass} />
              </Field>
              <Field label="Columns" tip="One per line, in the order the book writes them. For example Hb, PCV, WBC.">
                <textarea name="columns" required rows={5} className={inputClass} />
              </Field>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="hasControls" />
                Has Q Control I and II rows
              </label>
            </ActionForm>
          ),
        },
        {
          buttonLabel: "Settings",
          title: "Worksheet settings: titles and duty periods",
          wide: true,
          content: <TitleSettings titles={titles} />,
        },
      ]}
    />
  );
}

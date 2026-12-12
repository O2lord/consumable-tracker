"use client";

import { ActionForm } from "@/components/forms/ActionForm";
import { Field } from "@/components/ui/Field";
import { Select } from "@/components/ui/Dropdown";
import { inputClass } from "@/components/ui/styles";
import { createTransferAction } from "./actions";

export interface LocationOption {
  id: string;
  name: string;
}

/** The new-transfer form. The Transfers page shows it in a pop-up; starting one opens its draft. */
export function CreateTransferForm({
  stores,
  destinations,
  defaultStoreId,
}: {
  stores: LocationOption[];
  destinations: LocationOption[];
  defaultStoreId?: string;
}) {
  return (
    <ActionForm action={createTransferAction} submitLabel="Start transfer" resetOnSuccess={false}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Send from" required>
          <Select
            name="fromLocationId"
            required
            ariaLabel="Send from"
            defaultValue={defaultStoreId ?? stores[0]?.id ?? ""}
            options={stores.map((s) => ({ value: s.id, label: s.name }))}
          />
        </Field>
        <Field label="Send to" required>
          <Select
            name="toLocationId"
            required
            ariaLabel="Send to"
            placeholder="Choose a destination"
            defaultValue=""
            options={destinations.map((d) => ({ value: d.id, label: d.name }))}
          />
        </Field>
      </div>
      <Field label="Note (optional)">
        <input name="note" className={inputClass} maxLength={500} />
      </Field>
    </ActionForm>
  );
}

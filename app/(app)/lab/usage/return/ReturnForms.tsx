"use client";

import { useState, type ReactNode } from "react";
import { ActionForm } from "@/components/forms/ActionForm";
import { FormDialogGroup } from "@/components/forms/FormDialog";
import { Select } from "@/components/ui/Dropdown";
import { Field } from "@/components/ui/Field";
import { inputClass } from "@/components/ui/styles";
import { ScanField } from "@/components/scanner/ScanField";
import { returnUnitAction } from "./actions";

interface Props {
  /** The page title and intro, shown on the left with the two buttons on the right. */
  header: ReactNode;
  reasons: { code: string; label: string }[];
  /** Where the person is working (the app bar). Sent so the server refuses a form left open across a switch. */
  workLocationId: string;
}

function ReasonField({ reasons, hint }: { reasons: Props["reasons"]; hint: string }) {
  return (
    <Field label="Reason" tip={hint}>
      <Select
        name="reasonCode"
        ariaLabel="Reason"
        required
        placeholder="Choose a reason"
        options={reasons.map((r) => ({ value: r.code, label: r.label }))}
      />
    </Field>
  );
}

/**
 * The outcome picker. The reason only appears (and is required) when the outcome is the bad one. When the outcome is
 * the collected one, the Collection register's editable columns appear: they are optional, and a blank box keeps what
 * was recorded at issue (the location, the phone) or the bottle's container type (the specimen).
 */
function OutcomeAndReason({
  options,
  defaultOutcome,
  reasonOutcome,
  collectedOutcome,
  reasons,
  hint,
}: {
  options: { value: string; label: string }[];
  defaultOutcome: string;
  reasonOutcome: string;
  collectedOutcome: string;
  reasons: Props["reasons"];
  hint: string;
}) {
  const [outcome, setOutcome] = useState(defaultOutcome);
  return (
    <>
      <Field label="What happened to it">
        <Select name="outcome" ariaLabel="What happened to it" required value={outcome} onChange={setOutcome} options={options} />
      </Field>
      {outcome === reasonOutcome ? <ReasonField reasons={reasons} hint={hint} /> : null}
      {outcome === collectedOutcome ? (
        <>
          <Field label="Location (optional)" tip="Where the patient is now. Blank keeps what was recorded at issue.">
            <input name="patientLocation" maxLength={120} autoComplete="off" className={inputClass} />
          </Field>
          <Field label="Phone (optional)" tip="Blank keeps the number recorded at issue.">
            <input name="patientPhone" type="tel" maxLength={30} autoComplete="off" className={inputClass} />
          </Field>
          <Field label="Specimen (optional)" tip="Blank uses the bottle's container type.">
            <input name="specimen" maxLength={60} autoComplete="off" className={inputClass} />
          </Field>
        </>
      ) : null}
    </>
  );
}

export function ReturnForms({ header, reasons, workLocationId }: Props) {
  return (
    <FormDialogGroup
      header={header}
      dialogs={[
        {
          buttonLabel: "Return bottle",
          title: "Return a bottle",
          intro:
            "Scan the bottle, then say what happened to it. Used means a sample is inside (it goes in the Collection register and gets a day code); unused goes back in stock (where this location allows it); unusable is voided with a reason.",
          content: (
            <ActionForm action={returnUnitAction} submitLabel="Record return">
              <input type="hidden" name="locationId" value={workLocationId} />
              <ScanField name="serial" label="Scan the bottle" autoFocus />
              <OutcomeAndReason
                options={[
                  { value: "USED", label: "Used (sample inside)" },
                  { value: "UNUSED", label: "Unused and intact" },
                  { value: "UNUSABLE", label: "Unusable (broken, contaminated, wrong tube...)" },
                ]}
                defaultOutcome="USED"
                reasonOutcome="UNUSABLE"
                collectedOutcome="USED"
                reasons={reasons}
                hint="Why the bottle cannot be used."
              />
              <Field label="Note (optional)">
                <input name="note" maxLength={500} className={inputClass} />
              </Field>
            </ActionForm>
          ),
        },
      ]}
    />
  );
}

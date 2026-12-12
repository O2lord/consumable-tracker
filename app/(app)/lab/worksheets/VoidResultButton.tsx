"use client";

import { useCallback, useState } from "react";
import { ActionForm } from "@/components/forms/ActionForm";
import { FormDialogProvider } from "@/components/forms/FormDialog";
import { Field } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { inputClass } from "@/components/ui/styles";
import { voidResultAction } from "./actions";

interface Props {
  resultId: string;
  invoiceNumber: string;
  worksheetName: string;
  workLocationId: string;
}

/**
 * A small "Void" button for a row of the day view. It asks for a reason. Use it for a result typed against the wrong IN;
 * to change a figure, use Repeat instead. The row stays on the page, greyed, with the reason.
 */
export function VoidResultButton({ resultId, invoiceNumber, worksheetName, workLocationId }: Props) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded-lg border border-line bg-surface px-2 py-1 text-xs text-ink hover:bg-brand-soft"
      >
        Void
      </button>
      {open ? (
        <Modal title={`Void ${invoiceNumber}`} onClose={close}>
          <FormDialogProvider onSucceeded={close}>
            <ActionForm
              action={voidResultAction}
              submitLabel="Void result"
              danger
              confirm={`Void the ${worksheetName} result for ${invoiceNumber}?`}
            >
              <p className="text-sm text-zinc-500">
                Use this when a result was typed against the wrong IN. To change a figure, use Repeat instead. The row stays
                on the page, greyed, with your reason.
              </p>
              <input type="hidden" name="resultId" value={resultId} />
              <input type="hidden" name="locationId" value={workLocationId} />
              <Field label="Reason" required>
                <input name="reason" required minLength={3} maxLength={200} className={inputClass} autoComplete="off" />
              </Field>
            </ActionForm>
          </FormDialogProvider>
        </Modal>
      ) : null}
    </>
  );
}

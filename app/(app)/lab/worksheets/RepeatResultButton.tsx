"use client";

import { useCallback, useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { controlLabel, type ControlNo, type Worksheet } from "@/lib/worksheets";
import { ResultEntryForm } from "./ResultEntryForm";

interface Props {
  worksheet: Worksheet;
  workLocationId: string;
  row: {
    id: string;
    /** Null on a control row. */
    invoiceNumber: string | null;
    collectionEntryId: string | null;
    /** 1 or 2 on a control row, null on a patient row. */
    controlNo: ControlNo | null;
    /** The title the row carries: the repeat keeps it. */
    title: string | null;
    values: Record<string, number>;
    testType: string | null;
    reagentSerial: string | null;
  };
}

/**
 * A small "Repeat" button for a row of the day view. It opens the same cells, filled with the current figures, and saves
 * the new ones as a row that replaces this one (same IN or control, same title, same day). The old row stays in the table;
 * only the latest shows.
 */
export function RepeatResultButton({ worksheet, workLocationId, row }: Props) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const name = row.controlNo ? controlLabel(row.controlNo) : (row.invoiceNumber ?? "this row");

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded-lg border border-line bg-surface px-2 py-1 text-xs text-ink hover:bg-brand-soft"
      >
        Repeat
      </button>
      {open ? (
        <Modal title={`Repeat ${name}`} onClose={close} wide>
          <p className="mb-3 text-sm text-zinc-500">
            Type the new figures for {worksheet.name}. They replace this row on the day view.
          </p>
          <ResultEntryForm
            worksheet={worksheet}
            workLocationId={workLocationId}
            target={row.controlNo ? undefined : { invoiceNumber: row.invoiceNumber ?? "", collectionEntryId: row.collectionEntryId ?? undefined }}
            controlNo={row.controlNo ?? undefined}
            title={row.title}
            repeatOfId={row.id}
            initial={{ values: row.values, testType: row.testType, reagentSerial: row.reagentSerial }}
            submitLabel="Save repeat"
            onSaved={(message) => {
              toast?.success(message);
              close();
            }}
          />
        </Modal>
      ) : null}
    </>
  );
}

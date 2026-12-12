"use client";

import { useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { ghostButtonClass } from "@/components/ui/styles";
import { SendOnForm } from "@/app/(app)/lab/usage/handoffs/HandoffForms";

/** A "Send on" button for one Collection register row. It opens the same Send on form as the Hand-offs page. */
export function SendOnButton({
  entryId,
  serial,
  workLocationId,
  destinations,
}: {
  entryId: string;
  serial: string;
  workLocationId: string;
  destinations: { id: string; name: string }[];
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={`${ghostButtonClass} py-1`}>
        Send on
      </button>
      {open ? (
        <Modal title={`Send ${serial} on`} onClose={() => setOpen(false)} narrow>
          <p className="mb-3 text-sm text-zinc-500">
            The bottle stays with you until the other location confirms it. You can take it back until then.
          </p>
          <SendOnForm entryId={entryId} workLocationId={workLocationId} destinations={destinations} large />
        </Modal>
      ) : null}
    </>
  );
}

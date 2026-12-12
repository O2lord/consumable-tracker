"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { Modal } from "@/components/ui/Modal";
import { DistributionTabs } from "@/components/nav/DistributionTabs";
import { buttonClass, ghostButtonClass } from "@/components/ui/styles";

interface DialogControl {
  /** Called by ActionForm when a save succeeds: closes the pop-up and shows the message on the page. */
  succeeded: (message: string) => void;
}

const DialogContext = createContext<DialogControl | null>(null);

/** Returns the surrounding pop-up's controls, or null when the form is not inside one. */
export function useFormDialog() {
  return useContext(DialogContext);
}

/**
 * For a pop-up that is not built by FormDialog (it has its own button and content): wrap its forms in this
 * so a saved ActionForm closes it, the same as inside FormDialog.
 */
export function FormDialogProvider({ onSucceeded, children }: { onSucceeded: () => void; children: ReactNode }) {
  const control = useMemo(() => ({ succeeded: () => onSucceeded() }), [onSucceeded]);
  return <DialogContext.Provider value={control}>{children}</DialogContext.Provider>;
}

export interface DialogSpec {
  /** Text on the top-right button, for example "Add location". */
  buttonLabel: string;
  /** Title of the pop-up. Defaults to the button label. */
  title?: string;
  /** Optional line of help shown above the form inside the pop-up. */
  intro?: ReactNode;
  /** Disable the button, for example when there is nothing to choose from yet. */
  disabled?: boolean;
  /** A larger pop-up, for forms with a wide table. */
  wide?: boolean;
  /** Show this icon on the button instead of the text (the label stays as its tooltip and screen-reader name). */
  icon?: ReactNode;
  /** Draw this button filled as the main one. Left out, the first button is the main one. */
  primary?: boolean;
  /** The form to fill in. */
  content: ReactNode;
}

interface GroupProps {
  /** The page title and intro, shown on the left with the buttons on the right. */
  header: ReactNode;
  /** One button and pop-up each. The first is the main (filled) button, the rest are outlined. */
  dialogs: DialogSpec[];
  /** Extra controls (a filter, an export slot) shown in the same row, just before the dialog buttons. */
  actions?: ReactNode;
}

/**
 * A page header with button(s) at the top right that open a form in a pop-up. When a form saves, the
 * pop-up closes and the confirmation appears as a toast; if the save is rejected the pop-up stays open
 * with the error and everything that was typed. The pop-up is only mounted while open, so the form is
 * empty the next time it opens.
 */
export function FormDialogGroup({ header, dialogs, actions }: GroupProps) {
  const [openIndex, setOpenIndex] = useState<number | null>(null);

  // The saved form shows its own toast; all that is left to do here is close the pop-up.
  const succeeded = useCallback(() => setOpenIndex(null), []);
  const control = useMemo(() => ({ succeeded }), [succeeded]);

  const active = openIndex === null ? null : dialogs[openIndex];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-80">{header}</div>
        <div className="flex flex-wrap items-center gap-2">
          {actions}
          {dialogs.map((d, i) => (
            <button
              key={d.buttonLabel}
              type="button"
              disabled={d.disabled}
              onClick={() => setOpenIndex(i)}
              aria-label={d.icon ? d.buttonLabel : undefined}
              title={d.icon ? d.buttonLabel : undefined}
              className={(d.primary ?? i === 0) ? buttonClass : `${ghostButtonClass} py-2.5${d.icon ? " inline-flex items-center justify-center px-3" : ""}`}
            >
              {d.icon ?? d.buttonLabel}
            </button>
          ))}
        </div>
      </div>
      <DistributionTabs />

      {active ? (
        <Modal title={active.title ?? active.buttonLabel} wide={active.wide} onClose={() => setOpenIndex(null)}>
          {active.intro ? <div className="mb-3 text-sm text-zinc-500">{active.intro}</div> : null}
          <DialogContext.Provider value={control}>{active.content}</DialogContext.Provider>
        </Modal>
      ) : null}
    </div>
  );
}

interface RowDialogProps {
  /** Text on the small button, for example "Edit". */
  buttonLabel: string;
  /** Title of the pop-up. Defaults to the button label. */
  title?: string;
  /** A larger pop-up, for forms with a wide table or a long list of choices. */
  wide?: boolean;
  /** The form to fill in. */
  children: ReactNode;
}

function PenIcon() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  );
}

/**
 * A small pen-icon button for use inside a table row that opens a form in a pop-up. buttonLabel is the
 * accessible name and tooltip. A successful save closes the pop-up, and the pop-up is only mounted while
 * open so the form always starts from the saved values.
 */
export function RowFormDialog({ buttonLabel, title, wide, children }: RowDialogProps) {
  const [open, setOpen] = useState(false);
  const succeeded = useCallback(() => setOpen(false), []);
  const control = useMemo(() => ({ succeeded }), [succeeded]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={buttonLabel}
        title={buttonLabel}
        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-surface text-ink hover:bg-brand-soft"
      >
        <PenIcon />
      </button>
      {open ? (
        <Modal title={title ?? buttonLabel} wide={wide} onClose={() => setOpen(false)}>
          <DialogContext.Provider value={control}>{children}</DialogContext.Provider>
        </Modal>
      ) : null}
    </>
  );
}

function EyeIcon() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

/** An eye-icon button for a table row that opens read-only details in a pop-up. buttonLabel is the accessible name and tooltip. */
export function RowViewDialog({ buttonLabel, title, children }: RowDialogProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={buttonLabel}
        title={buttonLabel}
        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-surface text-ink hover:bg-brand-soft"
      >
        <EyeIcon />
      </button>
      {open ? (
        <Modal title={title ?? buttonLabel} onClose={() => setOpen(false)}>
          {children}
        </Modal>
      ) : null}
    </>
  );
}

interface Props extends Omit<DialogSpec, "content"> {
  header: ReactNode;
  /** Extra controls in the button row, before the main button (see FormDialogGroup). */
  actions?: ReactNode;
  /** The form to fill in. */
  children: ReactNode;
}

/** The common case: a header with one button at the top right that opens one form in a pop-up. */
export function FormDialog({ header, actions, children, ...spec }: Props) {
  return <FormDialogGroup header={header} actions={actions} dialogs={[{ ...spec, content: children }]} />;
}

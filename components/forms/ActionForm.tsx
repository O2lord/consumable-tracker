"use client";

import { createContext, startTransition, useActionState, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { FormState } from "./form-state";
import { buttonClass, compactDangerButtonClass, dangerButtonClass, ghostButtonClass } from "../ui/styles";
import { Modal } from "../ui/Modal";
import { useToast } from "../ui/Toast";
import { useFormDialog } from "./FormDialog";

const SubmitSlotContext = createContext<ReactNode>(null);

/**
 * Where the form's submit button (with its extra actions and its error or status line) goes, when the form was given
 * `submitSlot`. Place it anywhere inside the form, for example in a row of other buttons.
 */
export function SubmitSlot() {
  return <>{useContext(SubmitSlotContext)}</>;
}

interface Props {
  action: (prev: FormState, formData: FormData) => Promise<FormState>;
  children: ReactNode;
  submitLabel: string;
  /** Clear the fields after a successful save (default true). */
  resetOnSuccess?: boolean;
  className?: string;
  /** Smaller button, for use inside table rows. */
  compact?: boolean;
  /** Ask "Are you sure?" before submitting. */
  confirm?: string;
  /** The confirmation pop-up's button text. Defaults to the submit label. */
  confirmLabel?: string;
  /** The confirmation pop-up's heading. Defaults to "Please confirm". */
  confirmTitle?: string;
  /** Replace the submit button's classes. */
  buttonClassName?: string;
  /** A destructive action (deactivate, remove, void): the button and its confirmation button are red. */
  danger?: boolean;
  /** Shows this icon on the submit button instead of the label. The label stays as its tooltip and accessible name. */
  submitIcon?: ReactNode;
  /** Grey out the submit button, for example while there is nothing to submit yet. */
  disabled?: boolean;
  /**
   * Moves the submit button (and its error or status line) out of the bottom of the form into a bar at the top,
   * button on the right and this content on the left. The bar stays in view while a long form scrolls, so the
   * person never has to scroll back to save.
   */
  topBar?: ReactNode;
  /** Replace the top bar's classes, for example to match the background of the card it sits in. */
  topBarClassName?: string;
  /** Extra buttons shown in the same row as the submit button (for example a Cancel next to Post). */
  extraActions?: ReactNode;
  /** Leave the submit button out of the form's own bars: the form places it with <SubmitSlot /> instead. */
  submitSlot?: boolean;
  /** A loading screen over the page while the action runs, with this text beside the spinner. */
  busyText?: ReactNode;
  /** Show a failure as a toast instead of a line inside the form (for forms in a tight bar). */
  errorToast?: boolean;
}

/**
 * A form wired to a server action with pending state and an error/success line.
 * It submits through onSubmit rather than the `action` prop on purpose: React resets the form
 * after an `action` submit even when it failed, which would wipe what the person typed.
 */
export function ActionForm({
  action,
  children,
  submitLabel,
  resetOnSuccess = true,
  className,
  compact = false,
  confirm,
  confirmLabel,
  confirmTitle,
  buttonClassName,
  danger = false,
  submitIcon,
  disabled = false,
  topBar,
  topBarClassName,
  extraActions,
  submitSlot = false,
  busyText,
  errorToast = false,
}: Props) {
  // A server action that throws (the server is down, the connection dropped, an unhandled crash) would otherwise unmount
  // the whole page through the error boundary and lose what was typed. Catch it and show it on the form instead.
  const safeAction = async (prev: FormState, formData: FormData): Promise<FormState> => {
    try {
      return await action(prev, formData);
    } catch (err) {
      console.error(err);
      return { error: "Could not reach the server, so nothing was saved. Check the connection and try again." };
    }
  };
  const [state, formAction, pending] = useActionState(safeAction, {} as FormState);
  const formRef = useRef<HTMLFormElement>(null);
  const dialog = useFormDialog();
  const toast = useToast();
  // The form data waiting for the person to confirm. Not null while the confirmation pop-up is open.
  const [awaiting, setAwaiting] = useState<FormData | null>(null);

  useEffect(() => {
    if (resetOnSuccess && state.message && !state.error) formRef.current?.reset();
  }, [state, resetOnSuccess]);

  // A saved form shows its confirmation as a toast, and inside a pop-up it also closes the pop-up.
  useEffect(() => {
    if (state.message && !state.error) {
      toast?.success(state.message);
      dialog?.succeeded(state.message);
    }
  }, [state, dialog, toast]);

  useEffect(() => {
    if (errorToast && state.error) toast?.error(state.error);
  }, [state, errorToast, toast]);

  const submitButton = (
    <button
      type="submit"
      title={submitIcon ? submitLabel : undefined}
      aria-label={submitIcon ? submitLabel : undefined}
      disabled={pending || disabled}
      className={
        buttonClassName ??
        (danger
          ? compact
            ? compactDangerButtonClass
            : dangerButtonClass
          : compact
            ? "rounded-lg border border-line bg-surface px-2 py-1 text-xs text-ink hover:bg-brand-soft disabled:opacity-60"
            : buttonClass)
      }
    >
      {submitIcon ? submitIcon : pending ? "Saving..." : submitLabel}
    </button>
  );
  const feedback = (
    <>
      {state.error && !(errorToast && toast) ? (
        <p role="alert" className="text-sm text-red-600">
          {state.error}
        </p>
      ) : null}
      {state.message && !state.error && !toast ? (
        <p role="status" className="text-sm text-green-700">
          {state.message}
        </p>
      ) : null}
    </>
  );

  return (
    <>
      <form
        ref={formRef}
        className={className ?? "flex flex-col gap-3"}
        // While the action runs nothing in the form can be clicked, typed in or tabbed to, so an entry cannot be changed
        // or sent twice halfway through saving.
        inert={pending}
        aria-busy={pending}
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          if (confirm) {
            setAwaiting(data); // ask first, in our own pop-up rather than the browser's
            return;
          }
          startTransition(() => formAction(data));
        }}
      >
        {!submitSlot && topBar !== undefined ? (
          <div className={topBarClassName ?? "sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 bg-page py-2"}>
            <div className="min-w-0 text-sm text-zinc-500">{topBar}</div>
            <div className="flex flex-wrap items-center justify-end gap-3">
              {feedback}
              {extraActions}
              {submitButton}
            </div>
          </div>
        ) : null}
        <SubmitSlotContext.Provider
          value={
            submitSlot ? (
              <>
                {submitButton}
                {extraActions}
                {feedback}
              </>
            ) : null
          }
        >
          {children}
        </SubmitSlotContext.Provider>
        {pending && busyText ? (
          <div role="status" className="fixed inset-0 z-[300] flex items-center justify-center bg-black/40">
            <div className="flex items-center gap-3 rounded-xl border border-line bg-surface px-5 py-4 text-sm shadow-lg">
              <span aria-hidden className="h-5 w-5 animate-spin rounded-full border-2 border-line border-t-brand" />
              <span>{busyText}</span>
            </div>
          </div>
        ) : null}
        {!submitSlot && topBar === undefined ? (
          <div className="flex flex-wrap items-center gap-3">
            {submitButton}
            {extraActions}
            {feedback}
          </div>
        ) : null}
      </form>

      {awaiting && confirm
        ? createPortal(
            <Modal title={confirmTitle ?? "Please confirm"} narrow closeButton={false} onClose={() => setAwaiting(null)}>
              <p className="text-sm leading-relaxed">{confirm}</p>
              <div className="mt-5 flex justify-end gap-2">
                <button type="button" onClick={() => setAwaiting(null)} className={`${ghostButtonClass} py-2`}>
                  Cancel
                </button>
                <button
                  type="button"
                  className={danger ? dangerButtonClass : buttonClass}
                  onClick={() => {
                    const data = awaiting;
                    setAwaiting(null);
                    startTransition(() => formAction(data));
                  }}
                >
                  {confirmLabel ?? submitLabel}
                </button>
              </div>
            </Modal>,
            document.body,
          )
        : null}
    </>
  );
}

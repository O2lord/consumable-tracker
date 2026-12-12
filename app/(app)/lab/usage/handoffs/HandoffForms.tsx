"use client";

import { useState } from "react";

import { ActionForm, SubmitSlot } from "@/components/forms/ActionForm";
import { Select } from "@/components/ui/Dropdown";
import { inputClass } from "@/components/ui/styles";
import {
  acceptReturnAction,
  acceptReturnManyAction,
  cancelHandoffAction,
  confirmHandoffAction,
  confirmManyAction,
  declineReturnAction,
  requestReturnAction,
  requestReturnManyAction,
  sendOnAction,
  sendOnManyAction,
  withdrawReturnAction,
} from "./actions";

/** The big amber button for "Ask for it back": amber is the colour of everything that has been sent away. */
export const askBackBigButtonClass =
  "rounded-lg bg-warn px-5 py-2 text-sm font-semibold text-white shadow-sm hover:brightness-95 disabled:opacity-60";
const sendBigButtonClass =
  "rounded-lg bg-brand px-5 py-2 text-sm font-semibold text-brand-ink shadow-sm hover:brightness-95 disabled:opacity-60";

/**
 * One row's Send on form: pick the destination, add an optional note.
 * `large` is for the pop-up: full-width fields and a big green Send on button on the right.
 */
export function SendOnForm({
  entryId,
  workLocationId,
  destinations,
  large = false,
}: {
  entryId: string;
  workLocationId: string;
  destinations: { id: string; name: string }[];
  large?: boolean;
}) {
  if (large) {
    return (
      <ActionForm
        action={sendOnAction}
        submitLabel="Send on"
        submitSlot
        buttonClassName="rounded-lg bg-brand px-5 py-2 text-sm font-semibold text-brand-ink shadow-sm hover:brightness-95 disabled:opacity-60"
        className="flex flex-col gap-2"
      >
        <input type="hidden" name="entryId" value={entryId} />
        <input type="hidden" name="locationId" value={workLocationId} />
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-44">
            <Select
              name="toLocationId"
              ariaLabel="Send to"
              required
              placeholder="Send to..."
              options={destinations.map((d) => ({ value: d.id, label: d.name }))}
            />
          </div>
          <input name="note" maxLength={200} placeholder="Note (optional)" aria-label="Note" className={`${inputClass} min-w-0 flex-1`} />
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <SubmitSlot />
        </div>
      </ActionForm>
    );
  }
  return (
    <ActionForm action={sendOnAction} submitLabel="Send on" compact className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="entryId" value={entryId} />
      <input type="hidden" name="locationId" value={workLocationId} />
      <div className="w-44">
        <Select
          name="toLocationId"
          ariaLabel="Send to"
          required
          placeholder="Send to..."
          options={destinations.map((d) => ({ value: d.id, label: d.name }))}
        />
      </div>
      <input name="note" maxLength={200} placeholder="Note (optional)" aria-label="Note" className={`${inputClass} w-40`} />
    </ActionForm>
  );
}

/** The destination's Confirm button ("collect"). `large` is the pop-up's big button. */
export function ConfirmForm({ handoffId, workLocationId, large = false }: { handoffId: string; workLocationId: string; large?: boolean }) {
  return (
    <ActionForm
      action={confirmHandoffAction}
      submitLabel={large ? "Collect" : "Confirm received"}
      compact={!large}
      buttonClassName={large ? sendBigButtonClass : "rounded-lg bg-brand px-3 py-1.5 text-sm font-semibold text-brand-ink hover:brightness-95 disabled:opacity-60"}
      resetOnSuccess={false}
      className="flex items-center gap-2"
    >
      <input type="hidden" name="handoffId" value={handoffId} />
      <input type="hidden" name="locationId" value={workLocationId} />
    </ActionForm>
  );
}

/** The sender's Take back button, for a bottle the other location has not confirmed. */
export function CancelForm({ handoffId, workLocationId }: { handoffId: string; workLocationId: string }) {
  return (
    <ActionForm
      action={cancelHandoffAction}
      submitLabel="Take back"
      compact
      danger
      resetOnSuccess={false}
      confirm="Take this bottle back? The other location will no longer see it."
      className="flex items-center gap-2"
    >
      <input type="hidden" name="handoffId" value={handoffId} />
      <input type="hidden" name="locationId" value={workLocationId} />
    </ActionForm>
  );
}

/** The sender's "Ask for it back" button, for a bottle the other location has already confirmed. */
export function RequestReturnForm({
  handoffId,
  workLocationId,
  fromName,
  large = false,
}: {
  handoffId: string;
  workLocationId: string;
  fromName: string;
  /** The pop-up's big button. */
  large?: boolean;
}) {
  return (
    <ActionForm
      action={requestReturnAction}
      submitLabel="Ask for it back"
      compact={!large}
      buttonClassName={large ? askBackBigButtonClass : undefined}
      resetOnSuccess={false}
      confirmTitle="Ask for it back"
      confirm={`Ask ${fromName} to send this bottle back? They will see your request in their Hand-offs and can accept or decline.`}
      confirmLabel="Ask"
      className="flex items-center gap-2"
    >
      <input type="hidden" name="handoffId" value={handoffId} />
      <input type="hidden" name="locationId" value={workLocationId} />
    </ActionForm>
  );
}

/** The asker's Withdraw button, for a request that has not been answered. */
export function WithdrawReturnForm({ requestId, workLocationId }: { requestId: string; workLocationId: string }) {
  return (
    <ActionForm action={withdrawReturnAction} submitLabel="Withdraw" compact resetOnSuccess={false} className="flex items-center gap-2">
      <input type="hidden" name="requestId" value={requestId} />
      <input type="hidden" name="locationId" value={workLocationId} />
    </ActionForm>
  );
}

/** The holder's green "Send back" button: accepts the request and sends the bottle to the asker. */
export function AcceptReturnForm({ requestId, workLocationId }: { requestId: string; workLocationId: string }) {
  return (
    <ActionForm
      action={acceptReturnAction}
      submitLabel="Send back"
      compact
      buttonClassName="rounded-lg bg-brand px-3 py-1.5 text-sm font-semibold text-brand-ink hover:brightness-95 disabled:opacity-60"
      resetOnSuccess={false}
      className="flex items-center gap-2"
    >
      <input type="hidden" name="requestId" value={requestId} />
      <input type="hidden" name="locationId" value={workLocationId} />
    </ActionForm>
  );
}

/** The holder's Decline button: the bottle stays where it is. */
export function DeclineReturnForm({ requestId, workLocationId }: { requestId: string; workLocationId: string }) {
  return (
    <ActionForm
      action={declineReturnAction}
      submitLabel="Decline"
      compact
      resetOnSuccess={false}
      confirmTitle="Decline"
      confirm="Keep this bottle here? The other location will see that you declined."
      confirmLabel="Decline"
      className="flex items-center gap-2"
    >
      <input type="hidden" name="requestId" value={requestId} />
      <input type="hidden" name="locationId" value={workLocationId} />
    </ActionForm>
  );
}

// --- several bottles at once ---------------------------------------------------------------------

/** Send every ticked bottle to one destination with one note. `inline` is the bar along the bottom of the register. */
export function SendOnManyForm({
  entryIds,
  workLocationId,
  destinations,
  inline = false,
}: {
  entryIds: string[];
  workLocationId: string;
  destinations: { id: string; name: string }[];
  inline?: boolean;
}) {
  // Send stays greyed out until a destination is chosen.
  const [to, setTo] = useState("");
  return (
    <ActionForm
      action={sendOnManyAction}
      submitLabel={entryIds.length > 0 ? `Send ${entryIds.length}` : "Send"}
      disabled={entryIds.length === 0 || !to}
      errorToast
      submitSlot={!inline}
      buttonClassName={inline ? "rounded-lg bg-brand px-5 py-2 text-sm font-semibold text-brand-ink hover:brightness-95 disabled:opacity-50" : sendBigButtonClass}
      resetOnSuccess={false}
      className={inline ? "flex flex-wrap items-center justify-end gap-2" : "flex flex-col gap-4"}
    >
      <input type="hidden" name="locationId" value={workLocationId} />
      {entryIds.map((id) => (
        <input key={id} type="hidden" name="entryIds" value={id} />
      ))}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <div className="w-48">
          <Select
            name="toLocationId"
            ariaLabel="Send to"
            required
            placeholder="Send to..."
            onChange={setTo}
            options={destinations.map((d) => ({ value: d.id, label: d.name }))}
          />
        </div>
        <input name="note" maxLength={200} placeholder="Note (optional)" aria-label="Note" className={`${inputClass} min-w-0 flex-1`} />
      </div>
      {inline ? null : (
        <div className="flex flex-wrap items-center justify-end gap-3">
          <SubmitSlot />
        </div>
      )}
    </ActionForm>
  );
}

/** Ask for every ticked bottle back: one request each. `inline` is the bar along the bottom of the register. */
export function RequestReturnManyForm({
  entryIds,
  workLocationId,
  inline = false,
}: {
  entryIds: string[];
  workLocationId: string;
  inline?: boolean;
}) {
  return (
    <ActionForm
      action={requestReturnManyAction}
      submitLabel={entryIds.length > 0 ? `Ask for ${entryIds.length} back` : "Ask for them back"}
      disabled={entryIds.length === 0}
      errorToast
      submitSlot={!inline}
      buttonClassName={inline ? "rounded-lg bg-warn px-5 py-2 text-sm font-semibold text-white hover:brightness-95 disabled:opacity-50" : askBackBigButtonClass}
      resetOnSuccess={false}
      className={inline ? "flex flex-wrap items-center justify-end gap-2" : "flex flex-col gap-4"}
    >
      <input type="hidden" name="locationId" value={workLocationId} />
      {entryIds.map((id) => (
        <input key={id} type="hidden" name="entryIds" value={id} />
      ))}
      <input name="note" maxLength={200} placeholder="Note (optional)" aria-label="Note" className={`${inputClass} ${inline ? "w-56" : ""}`} />
      {inline ? null : (
        <div className="flex flex-wrap items-center justify-end gap-3">
          <SubmitSlot />
        </div>
      )}
    </ActionForm>
  );
}

/** "Confirm all" on the Waiting for you tab. */
export function ConfirmAllForm({ handoffIds, workLocationId }: { handoffIds: string[]; workLocationId: string }) {
  return (
    <ActionForm
      action={confirmManyAction}
      submitLabel={`Confirm all (${handoffIds.length})`}
      buttonClassName="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-brand-ink hover:brightness-95 disabled:opacity-60"
      resetOnSuccess={false}
      confirmTitle="Confirm all"
      confirm={`Confirm that you have received all ${handoffIds.length} bottles? Each one gets its own code in your book.`}
      confirmLabel="Confirm all"
      className="flex items-center gap-2"
    >
      <input type="hidden" name="locationId" value={workLocationId} />
      {handoffIds.map((id) => (
        <input key={id} type="hidden" name="handoffIds" value={id} />
      ))}
    </ActionForm>
  );
}

/** "Send back all" on the Asked for back tab. */
export function SendBackAllForm({ requestIds, workLocationId }: { requestIds: string[]; workLocationId: string }) {
  return (
    <ActionForm
      action={acceptReturnManyAction}
      submitLabel={`Send back all (${requestIds.length})`}
      buttonClassName="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-brand-ink hover:brightness-95 disabled:opacity-60"
      resetOnSuccess={false}
      confirmTitle="Send back all"
      confirm={`Send all ${requestIds.length} bottles back? They will wait for the other location to confirm them.`}
      confirmLabel="Send back all"
      className="flex items-center gap-2"
    >
      <input type="hidden" name="locationId" value={workLocationId} />
      {requestIds.map((id) => (
        <input key={id} type="hidden" name="requestIds" value={id} />
      ))}
    </ActionForm>
  );
}

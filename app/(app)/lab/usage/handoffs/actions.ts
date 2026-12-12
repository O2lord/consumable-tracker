"use server";

import { revalidatePath } from "next/cache";
import { requirePermission } from "@/server/auth/session";
import {
  acceptReturn,
  acceptReturnMany,
  cancelHandoff,
  confirmHandoff,
  confirmMany,
  declineReturn,
  requestReturn,
  requestReturnMany,
  sendOn,
  sendOnMany,
  withdrawReturn,
  type BulkResult,
} from "@/server/services/handoff.service";
import { toFormError } from "@/server/actions/form-result";
import { formDataToObject } from "@/lib/form";
import type { FormState } from "@/components/forms/form-state";

const PATH = "/lab/usage/handoffs";
// The Collection register also shows each row's hand-off state, so it is refreshed with the Hand-offs page.
const REGISTERS = "/lab/registers";

/** Send a collected bottle on to another location. It waits there until they confirm. */
export async function sendOnAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await requirePermission("manage_handoffs");
  const raw = formDataToObject(formData);
  try {
    await sendOn(
      { entryId: String(raw.entryId ?? ""), toLocationId: String(raw.toLocationId ?? ""), note: raw.note as string | undefined },
      session,
      raw.locationId as string | undefined,
    );
    revalidatePath(PATH);
    revalidatePath(REGISTERS);
    revalidatePath("/lab/worksheets");
    return { message: "Sent. It stays with you until the other location confirms it." };
  } catch (err) {
    return toFormError(err);
  }
}

/** The destination confirms it has the bottle. */
export async function confirmHandoffAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await requirePermission("manage_handoffs");
  const raw = formDataToObject(formData);
  try {
    const r = await confirmHandoff(String(raw.handoffId ?? ""), session, raw.locationId as string | undefined);
    revalidatePath(PATH);
    revalidatePath(REGISTERS);
    revalidatePath("/lab/worksheets");
    return { message: `${r.serial} received. Collection code ${r.dayCode}.` };
  } catch (err) {
    return toFormError(err);
  }
}

/** The sender takes a bottle back while it is still waiting. */
export async function cancelHandoffAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await requirePermission("manage_handoffs");
  const raw = formDataToObject(formData);
  try {
    await cancelHandoff(String(raw.handoffId ?? ""), session, raw.locationId as string | undefined);
    revalidatePath(PATH);
    revalidatePath(REGISTERS);
    revalidatePath("/lab/worksheets");
    return { message: "Taken back." };
  } catch (err) {
    return toFormError(err);
  }
}

function refreshAfterReturnRequest() {
  revalidatePath(PATH);
  revalidatePath(REGISTERS);
  revalidatePath("/lab/worksheets");
}

/** The sender asks for a bottle back that the other location has already confirmed. */
export async function requestReturnAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await requirePermission("manage_handoffs");
  const raw = formDataToObject(formData);
  try {
    await requestReturn(
      { handoffId: String(raw.handoffId ?? ""), note: raw.note as string | undefined },
      session,
      raw.locationId as string | undefined,
    );
    refreshAfterReturnRequest();
    return { message: "Asked. They will see it in their Hand-offs." };
  } catch (err) {
    return toFormError(err);
  }
}

/** The holder agrees and sends the bottle back to the asker. */
export async function acceptReturnAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await requirePermission("manage_handoffs");
  const raw = formDataToObject(formData);
  try {
    const r = await acceptReturn(String(raw.requestId ?? ""), session, raw.locationId as string | undefined);
    refreshAfterReturnRequest();
    return { message: `${r.serial} sent back to ${r.toLocationName}. It stays with you until they confirm it.` };
  } catch (err) {
    return toFormError(err);
  }
}

/** The holder keeps the bottle. */
export async function declineReturnAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await requirePermission("manage_handoffs");
  const raw = formDataToObject(formData);
  try {
    await declineReturn(String(raw.requestId ?? ""), session, raw.locationId as string | undefined);
    refreshAfterReturnRequest();
    return { message: "Declined. The bottle stays here." };
  } catch (err) {
    return toFormError(err);
  }
}

// --- several bottles at once ---------------------------------------------------------------------

/** "5 sent." plus the bottles that were skipped and why. An all-skipped run is shown as an error. */
function bulkMessage(r: BulkResult, doneText: (n: number) => string): FormState {
  const skipped = r.skipped.length ? ` Skipped ${r.skipped.length}: ${r.skipped.map((s) => `${s.serial} (${s.reason})`).join("; ")}.` : "";
  if (r.done === 0) return { error: `Nothing was done.${skipped}` };
  return { message: `${doneText(r.done)}${skipped}` };
}

function refreshAll() {
  revalidatePath(PATH);
  revalidatePath(REGISTERS);
  revalidatePath("/lab/worksheets");
}

const idsOf = (formData: FormData, key: string) => formData.getAll(key).map(String).filter(Boolean);

/** Send every ticked bottle to one destination with one note. */
export async function sendOnManyAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await requirePermission("manage_handoffs");
  const raw = formDataToObject(formData);
  try {
    const r = await sendOnMany(
      { entryIds: idsOf(formData, "entryIds"), toLocationId: String(raw.toLocationId ?? ""), note: raw.note as string | undefined },
      session,
      raw.locationId as string | undefined,
    );
    refreshAll();
    return bulkMessage(r, (n) => `${n} sent. They stay with you until the other location confirms them.`);
  } catch (err) {
    return toFormError(err);
  }
}

/** Ask for every ticked bottle back (one request each). */
export async function requestReturnManyAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await requirePermission("manage_handoffs");
  const raw = formDataToObject(formData);
  try {
    const r = await requestReturnMany(
      { entryIds: idsOf(formData, "entryIds"), note: raw.note as string | undefined },
      session,
      raw.locationId as string | undefined,
    );
    refreshAll();
    return bulkMessage(r, (n) => `Asked for ${n} back. They will see it in their Hand-offs.`);
  } catch (err) {
    return toFormError(err);
  }
}

/** Confirm every waiting bottle sent to this location. */
export async function confirmManyAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await requirePermission("manage_handoffs");
  const raw = formDataToObject(formData);
  try {
    const r = await confirmMany(idsOf(formData, "handoffIds"), session, raw.locationId as string | undefined);
    refreshAll();
    return bulkMessage(r, (n) => `${n} received.`);
  } catch (err) {
    return toFormError(err);
  }
}

/** Send back every bottle that was asked for. */
export async function acceptReturnManyAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await requirePermission("manage_handoffs");
  const raw = formDataToObject(formData);
  try {
    const r = await acceptReturnMany(idsOf(formData, "requestIds"), session, raw.locationId as string | undefined);
    refreshAll();
    return bulkMessage(r, (n) => `${n} sent back. They stay with you until the other location confirms them.`);
  } catch (err) {
    return toFormError(err);
  }
}

/** The asker changes their mind before it is answered. */
export async function withdrawReturnAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await requirePermission("manage_handoffs");
  const raw = formDataToObject(formData);
  try {
    await withdrawReturn(String(raw.requestId ?? ""), session, raw.locationId as string | undefined);
    refreshAfterReturnRequest();
    return { message: "Request withdrawn." };
  } catch (err) {
    return toFormError(err);
  }
}

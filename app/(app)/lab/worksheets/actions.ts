"use server";

import { revalidatePath, updateTag } from "next/cache";
import { requirePermission } from "@/server/auth/session";
import { addControl, addResult, createWorksheet, listWorksheetEntryDays, saveTitles, searchBottlesForResult, voidResult, WORKSHEETS_TAG } from "@/server/services/worksheet.service";
import { isIsoDate } from "@/server/services/report.service";
import { toFormError } from "@/server/actions/form-result";
import { formDataToObject, issuesToMessage } from "@/lib/form";
import { voidResultSchema, type AddControlInput, type AddResultInput } from "@/types/worksheet";
import type { FormState } from "@/components/forms/form-state";

const PATH = "/lab/worksheets";

export interface BottleChoice {
  collectionEntryId: string;
  invoiceNumber: string;
  initials: string | null;
  testRefs: string[];
  dayCode: string;
  /** Lagos time, "14:05". */
  time: string;
  fits: boolean;
}

export type SearchBottlesResult = { ok: true; bottles: BottleChoice[] } | { ok: false; error: string };

/**
 * The Add panel's search: this location's collected bottles of the last few days, by IN, patient name or hospital
 * number. Shows initials only (the people entering results may not hold view_registers). Read-only.
 */
export async function searchBottlesAction(input: {
  q: string;
  worksheetCode: string;
  locationId?: string;
}): Promise<SearchBottlesResult> {
  const session = await requirePermission("record_results");
  try {
    const found = await searchBottlesForResult(input, session);
    return {
      ok: true,
      bottles: found.map((b) => ({
        collectionEntryId: b.collectionEntryId,
        invoiceNumber: b.invoiceNumber,
        initials: b.initials,
        testRefs: b.testRefs,
        dayCode: b.dayCode,
        time: b.collectedAt.toLocaleTimeString("en-GB", { timeZone: "Africa/Lagos", hour: "2-digit", minute: "2-digit" }),
        fits: b.fits,
      })),
    };
  } catch (err) {
    return { ok: false, error: toFormError(err).error ?? "Could not search just now." };
  }
}

export type EntryDaysResult = { ok: true; days: string[] } | { ok: false; error: string };

/**
 * The days in a range on which a worksheet has results at the working location, for the day picker's marks. Read-only.
 */
export async function worksheetEntryDaysAction(input: {
  worksheetCode: string;
  from: string;
  to: string;
  locationId?: string;
}): Promise<EntryDaysResult> {
  const session = await requirePermission("record_results");
  if (!isIsoDate(input.from) || !isIsoDate(input.to)) return { ok: false, error: "That is not a date range." };
  try {
    return { ok: true, days: await listWorksheetEntryDays(input, session) };
  } catch (err) {
    return { ok: false, error: toFormError(err).error ?? "Could not load the marked days." };
  }
}

export type AddResultResult = { ok: true; message: string } | { ok: false; error: string };

/**
 * Saves one result line. The panel sends structured data rather than a form, so it can stay open and refocus the search
 * after each save. The server checks the whole line again (lib/worksheets.ts, worksheet.service.ts).
 */
export async function addResultAction(input: AddResultInput): Promise<AddResultResult> {
  const session = await requirePermission("record_results");
  try {
    const r = await addResult(input, session);
    revalidatePath(PATH);
    const how = r.repeated ? "repeated" : "saved";
    return {
      ok: true,
      message: r.notInRegister
        ? `${r.invoiceNumber} ${how} on ${r.worksheetName} (not in the collection register).`
        : `${r.invoiceNumber} ${how} on ${r.worksheetName}.`,
    };
  } catch (err) {
    return { ok: false, error: toFormError(err).error ?? "Could not save this just now." };
  }
}

/** Saves a Q Control I or II row for a title (a duty period or another one). Same shape as addResultAction: structured data, checked again on the server. */
export async function addControlAction(input: AddControlInput): Promise<AddResultResult> {
  const session = await requirePermission("record_results");
  try {
    const r = await addControl(input, session);
    revalidatePath(PATH);
    const title = r.title ? ` (${r.title})` : "";
    return { ok: true, message: `${r.label}${title} ${r.repeated ? "repeated" : "saved"} on ${r.worksheetName}.` };
  } catch (err) {
    return { ok: false, error: toFormError(err).error ?? "Could not save this just now." };
  }
}

/** Creates a worksheet at the location the person is working at (Lab > Worksheets > Create worksheet). */
export async function createWorksheetAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await requirePermission("manage_test_catalog");
  try {
    const r = await createWorksheet(
      {
        name: String(formData.get("name") ?? ""),
        columns: String(formData.get("columns") ?? ""),
        hasControls: formData.get("hasControls") === "on",
      },
      session,
    );
    updateTag(WORKSHEETS_TAG);
    revalidatePath(PATH);
    revalidatePath("/", "layout");
    return { message: `${r.name} created.` };
  } catch (err) {
    return toFormError(err);
  }
}

/**
 * Saves the titles results can be filed under at the working location (Lab > Worksheets > Settings). The form sends the
 * whole list as JSON in `titles`: [{ name, from, to }], with from and to as "08:00" or empty. Same permission as creating a
 * worksheet.
 */
export async function saveTitlesAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await requirePermission("manage_test_catalog");
  let titles: unknown;
  try {
    titles = JSON.parse(String(formData.get("titles") ?? "[]"));
  } catch {
    return { error: "That list was not understood. Reload the page and try again." };
  }
  try {
    const r = await saveTitles({ titles }, session);
    revalidatePath(PATH);
    return { message: r.count === 0 ? "Back to the default duty periods." : `Saved ${r.count} ${r.count === 1 ? "title" : "titles"}.` };
  } catch (err) {
    return toFormError(err);
  }
}

/** Voids a result entered by mistake. Uses the same permission as voiding a bottle or a conversion. */
export async function voidResultAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await requirePermission("void");
  const parsed = voidResultSchema.safeParse(formDataToObject(formData));
  if (!parsed.success) return { error: issuesToMessage(parsed.error) };
  try {
    const r = await voidResult(parsed.data, session);
    revalidatePath(PATH);
    return { message: `Voided the result for ${r.invoiceNumber ?? "this row"} on ${r.worksheetName}.` };
  } catch (err) {
    return toFormError(err);
  }
}

"use server";

import { revalidatePath, updateTag } from "next/cache";
import { requirePermission } from "@/server/auth/session";
import { CATALOG_TAG } from "@/server/services/catalog.service";
import {
  previewConversion,
  recordConversion,
  voidConversion,
  type ConversionLineSummary,
  type ConversionPreview,
  type VoidedLine,
} from "@/server/services/conversion.service";
import { toFormError } from "@/server/actions/form-result";
import { formDataToObject, issuesToMessage } from "@/lib/form";
import { formatDay } from "@/lib/dashboard";
import { formatQuantity } from "@/lib/units";
import { conversionInputSchema, voidConversionSchema } from "@/types/conversion";
import type { FormState } from "@/components/forms/form-state";

const PATH = "/lab/conversion";

export type PreviewResult = { ok: true; preview: ConversionPreview } | { ok: false; error: string };

/** One line as the screen sends it: the amount is the text typed, so a decimal such as 0.5 arrives intact. */
export interface PreviewInputLine {
  itemTypeId: string;
  quantity: string;
  unit: string;
}
export interface PreviewOutputLine {
  name: string;
  quantity: string;
  unit: string;
}

/**
 * What a conversion would do, for the live preview in the pop-up: each line as it will move on the shelf, the expiry,
 * the code it will carry and which items are new. Read-only: it never adds an
 * item or touches the shelf. A refusal (not enough stock, a bad expiry, an amount finer than 6 decimals) comes back as
 * text to show under the form, the same text a real conversion would refuse with.
 */
export async function previewConversionAction(input: {
  inputs: PreviewInputLine[];
  outputs: PreviewOutputLine[];
  expiresOn?: string;
  locationId?: string;
}): Promise<PreviewResult> {
  const session = await requirePermission("record_conversion");
  const parsed = conversionInputSchema.safeParse({
    inputs: input.inputs,
    outputs: input.outputs,
    expiresOn: input.expiresOn || undefined,
    locationId: input.locationId || undefined,
  });
  if (!parsed.success) return { ok: false, error: issuesToMessage(parsed.error) };
  try {
    return { ok: true, preview: await previewConversion(parsed.data, session) };
  } catch (err) {
    return { ok: false, error: toFormError(err, "previewConversion").error ?? "Could not check this just now." };
  }
}

/** The lines the form keeps in one hidden field named `lines` (a JSON object with `inputs` and `outputs`). */
function conversionFromForm(formData: FormData): Record<string, unknown> {
  const { lines, ...rest } = formDataToObject(formData);
  let parsedLines: Record<string, unknown> = {};
  if (typeof lines === "string") {
    try {
      const value: unknown = JSON.parse(lines);
      if (value && typeof value === "object") parsedLines = value as Record<string, unknown>;
    } catch {
      // Left empty: the schema then says what is missing.
    }
  }
  return { ...rest, ...parsedLines };
}

const n = (v: number) => formatQuantity(v);

/** "2 litre of Formalin and 9 litre of Water", in the units the lab typed. */
function describeTyped(lines: readonly { itemName: string; typed: { quantity: number; unit: string } }[]): string {
  const parts = lines.map((l) => `${n(l.typed.quantity)} ${l.typed.unit} of ${l.itemName}`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : (parts[0] ?? "");
}

function describeVoided(lines: readonly VoidedLine[]): string {
  const parts = lines.map((l) => `${n(l.quantity)} ${l.unit} of ${l.itemName}`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : (parts[0] ?? "");
}

/** Anything about the shelf the lab would not guess from what it typed. Units never change in a conversion, so there is nothing to add. */
function shelfNotes(_lines: readonly ConversionLineSummary[]): string {
  return "";
}

/**
 * Records the conversion. The form sends the items taken and made with their amounts and units (in the `lines` field),
 * the optional expiry and the code the preview showed. The expiry is checked again on the server against the batches
 * actually drawn. When a name typed was not an item yet, the cached item list is
 * refreshed.
 */
export async function recordConversionAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await requirePermission("record_conversion");
  const parsed = conversionInputSchema.safeParse(conversionFromForm(formData));
  if (!parsed.success) return { error: issuesToMessage(parsed.error) };
  try {
    const r = await recordConversion(parsed.data, session);
    if (r.catalogChanged) updateTag(CATALOG_TAG);
    revalidatePath(PATH);
    const expires = r.expiryDate ? `expires ${formatDay(r.expiryDate)}` : "does not expire";
    const added = r.outputs.filter((o) => o.isNew).map((o) => o.itemName);
    const addedText = added.length > 0 ? ` ${added.join(", ")} ${added.length > 1 ? "were" : "was"} added to the item list.` : "";
    return {
      message: `Converted ${describeTyped(r.inputs)} into ${describeTyped(r.outputs)}. Label code ${r.code}, ${expires}.${shelfNotes([...r.inputs, ...r.outputs])}${addedText}`,
    };
  } catch (err) {
    return toFormError(err, "recordConversion");
  }
}

/**
 * Voids a conversion made by mistake: the inputs go back on the shelf and the outputs come off it, by new ledger
 * events. The server refuses when any of the stock made has already been used or moved.
 */
export async function voidConversionAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await requirePermission("void");
  const parsed = voidConversionSchema.safeParse(formDataToObject(formData));
  if (!parsed.success) return { error: issuesToMessage(parsed.error) };
  try {
    const r = await voidConversion(parsed.data, session);
    revalidatePath(PATH);
    return {
      message: `Voided ${r.code}. ${describeVoided(r.took)} is back on the shelf and ${describeVoided(r.made)} is gone.`,
    };
  } catch (err) {
    return toFormError(err, "voidConversion");
  }
}

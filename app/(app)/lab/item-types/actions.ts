"use server";

import { revalidatePath, updateTag } from "next/cache";
import { requirePermission } from "@/server/auth/session";
import { CATALOG_TAG, createItemType, setItemTypeActive, updateItemType } from "@/server/services/catalog.service";
import { toFormError } from "@/server/actions/form-result";
import { formDataToObject, issuesToMessage } from "@/lib/form";
import { itemTypeInputSchema, itemTypeUpdateSchema, setActiveSchema } from "@/types/admin";
import type { FormState } from "@/components/forms/form-state";

const PATH = "/lab/item-types";
const CHECKBOXES = ["coldStorage", "benchSupply"] as const;
const MULTI = ["allowedServiceRoles"] as const;

export async function createItemTypeAction(_prev: FormState, formData: FormData): Promise<FormState> {
  await requirePermission("manage_item_types");
  const parsed = itemTypeInputSchema.safeParse(formDataToObject(formData, CHECKBOXES, MULTI));
  if (!parsed.success) return { error: issuesToMessage(parsed.error) };
  try {
    await createItemType(parsed.data);
  } catch (err) {
    return toFormError(err);
  }
  updateTag(CATALOG_TAG);
  revalidatePath(PATH);
  return { message: `Item type ${parsed.data.code} created.` };
}

export async function updateItemTypeAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await requirePermission("manage_item_types");
  const parsed = itemTypeUpdateSchema.safeParse(formDataToObject(formData, CHECKBOXES, MULTI));
  if (!parsed.success) return { error: issuesToMessage(parsed.error) };
  let stockRescaled = 0;
  try {
    // The signed-in user is who a unit change's stock adjustments are recorded against.
    ({ stockRescaled } = await updateItemType(parsed.data, undefined, session));
  } catch (err) {
    return toFormError(err);
  }
  updateTag(CATALOG_TAG);
  revalidatePath(PATH);
  // A unit change moves stock, so the stock pages must read it again.
  if (stockRescaled > 0) revalidatePath("/", "layout");
  return {
    message:
      stockRescaled > 0
        ? `Saved. The stock of this item was converted to ${parsed.data.unitOfMeasure} (${stockRescaled} shelf ${stockRescaled === 1 ? "line" : "lines"}).`
        : "Saved.",
  };
}

export async function setItemTypeActiveAction(_prev: FormState, formData: FormData): Promise<FormState> {
  await requirePermission("manage_item_types");
  const parsed = setActiveSchema.safeParse(formDataToObject(formData));
  if (!parsed.success) return { error: issuesToMessage(parsed.error) };
  try {
    await setItemTypeActive(parsed.data.id, parsed.data.active);
  } catch (err) {
    return toFormError(err);
  }
  updateTag(CATALOG_TAG);
  revalidatePath(PATH);
  return { message: "Saved." };
}

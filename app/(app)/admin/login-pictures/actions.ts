"use server";

import { revalidatePath } from "next/cache";
import { requirePermission } from "@/server/auth/session";
import { addLoginPicture, removeLoginPicture, setLoginPictureActive, setLoginPictureSeconds } from "@/server/services/login-picture.service";
import { toFormError } from "@/server/actions/form-result";
import { formDataToObject, issuesToMessage } from "@/lib/form";
import { z } from "zod";
import { setActiveSchema } from "@/types/admin";
import type { FormState } from "@/components/forms/form-state";

const PATH = "/admin/login-pictures";

export async function uploadLoginPictureAction(_prev: FormState, formData: FormData): Promise<FormState> {
  await requirePermission("manage_login_pictures");
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a picture to upload" };
  try {
    await addLoginPicture(file);
  } catch (err) {
    return toFormError(err);
  }
  revalidatePath(PATH);
  return { message: "Picture added. It now shows on the sign-in page." };
}

export async function setLoginPictureActiveAction(_prev: FormState, formData: FormData): Promise<FormState> {
  await requirePermission("manage_login_pictures");
  const parsed = setActiveSchema.safeParse(formDataToObject(formData));
  if (!parsed.success) return { error: issuesToMessage(parsed.error) };
  try {
    await setLoginPictureActive(parsed.data.id, parsed.data.active);
  } catch (err) {
    return toFormError(err);
  }
  revalidatePath(PATH);
  return { message: parsed.data.active ? "Picture switched on." : "Picture switched off." };
}

const removeSchema = z.object({ id: z.uuid() });

const secondsSchema = z.object({ seconds: z.coerce.number().int("Enter a whole number of seconds") });

export async function setLoginPictureSecondsAction(_prev: FormState, formData: FormData): Promise<FormState> {
  await requirePermission("manage_login_pictures");
  const parsed = secondsSchema.safeParse(formDataToObject(formData));
  if (!parsed.success) return { error: issuesToMessage(parsed.error) };
  try {
    await setLoginPictureSeconds(parsed.data.seconds);
  } catch (err) {
    return toFormError(err);
  }
  revalidatePath(PATH);
  return { message: `Pictures now change every ${parsed.data.seconds} seconds.` };
}

export async function removeLoginPictureAction(_prev: FormState, formData: FormData): Promise<FormState> {
  await requirePermission("manage_login_pictures");
  const parsed = removeSchema.safeParse(formDataToObject(formData));
  if (!parsed.success) return { error: issuesToMessage(parsed.error) };
  try {
    await removeLoginPicture(parsed.data.id);
  } catch (err) {
    return toFormError(err);
  }
  revalidatePath(PATH);
  return { message: "Picture removed." };
}

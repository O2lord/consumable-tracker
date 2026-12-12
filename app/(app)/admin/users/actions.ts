"use server";

import { revalidatePath } from "next/cache";
import { requirePermission } from "@/server/auth/session";
import { createUser, resetUserPassword, setUserActive, updateUser } from "@/server/services/users.service";
import { appBaseUrl } from "@/server/mail/app-url";
import { toFormError } from "@/server/actions/form-result";
import { formDataToObject, issuesToMessage } from "@/lib/form";
import { adminResetPasswordSchema, setActiveSchema, userCreateSchema, userUpdateSchema } from "@/types/admin";
import { generateTemporaryPassword } from "@/server/auth/temp-password";
import type { FormState } from "@/components/forms/form-state";

const PATH = "/admin/users";

/** What creating an account returns. `credentials` is only set when the email could not be sent, so the admin can pass the password on. */
export interface CreateUserState extends FormState {
  credentials?: { staffId: string; password: string; email: string };
}

export async function createUserAction(_prev: FormState, formData: FormData): Promise<CreateUserState> {
  await requirePermission("manage_users");
  const parsed = userCreateSchema.safeParse(formDataToObject(formData));
  if (!parsed.success) return { error: issuesToMessage(parsed.error) };
  try {
    const base = await appBaseUrl();
    const created = await createUser(parsed.data, { loginUrl: base ? `${base}/login` : null });
    revalidatePath(PATH);
    if (created.emailed) {
      return { message: `Account ${parsed.data.staffId} created. The login details were emailed to ${parsed.data.email}.` };
    }
    return {
      message: `Account ${parsed.data.staffId} created, but the email could not be sent. Give them the password shown on screen.`,
      credentials: { staffId: parsed.data.staffId, password: created.temporaryPassword, email: parsed.data.email },
    };
  } catch (err) {
    return toFormError(err);
  }
}

export async function updateUserAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await requirePermission("manage_users");
  const parsed = userUpdateSchema.safeParse(formDataToObject(formData));
  if (!parsed.success) return { error: issuesToMessage(parsed.error) };
  try {
    await updateUser(parsed.data, session.userId);
  } catch (err) {
    return toFormError(err);
  }
  revalidatePath(PATH);
  return { message: "Saved." };
}

export async function setUserActiveAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await requirePermission("manage_users");
  const parsed = setActiveSchema.safeParse(formDataToObject(formData));
  if (!parsed.success) return { error: issuesToMessage(parsed.error) };
  try {
    await setUserActive(parsed.data.id, parsed.data.active, session.userId);
  } catch (err) {
    return toFormError(err);
  }
  revalidatePath(PATH);
  return { message: "Saved." };
}

/** Length of a password an admin resets to: 8 letters and digits, easy to read out or type. */
const RESET_PASSWORD_LENGTH = 8;

export interface ResetPasswordState extends FormState {
  /** The new password, returned once so the admin can pass it on. */
  password?: string;
}

export async function resetPasswordAction(_prev: FormState, formData: FormData): Promise<ResetPasswordState> {
  await requirePermission("manage_users");
  const parsed = adminResetPasswordSchema.safeParse(formDataToObject(formData));
  if (!parsed.success) return { error: issuesToMessage(parsed.error) };
  try {
    const password = generateTemporaryPassword(RESET_PASSWORD_LENGTH);
    await resetUserPassword(parsed.data.id, password);
    return { message: "Password reset.", password };
  } catch (err) {
    return toFormError(err);
  }
}

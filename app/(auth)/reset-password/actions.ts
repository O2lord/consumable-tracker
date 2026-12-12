"use server";

import { toFormError } from "@/server/actions/form-result";
import { resetPasswordWithToken } from "@/server/services/password-reset.service";
import { resetWithTokenSchema } from "@/types/admin";

export interface ResetPasswordState {
  error?: string;
  /** True once the new password is saved. */
  done?: boolean;
}

export async function resetPasswordWithTokenAction(_prev: ResetPasswordState, formData: FormData): Promise<ResetPasswordState> {
  const parsed = resetWithTokenSchema.safeParse({
    token: formData.get("token"),
    password: formData.get("password"),
    confirm: formData.get("confirm"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the new password" };

  try {
    await resetPasswordWithToken(parsed.data.token, parsed.data.password);
  } catch (err) {
    return { error: toFormError(err, "reset-password").error };
  }
  return { done: true };
}

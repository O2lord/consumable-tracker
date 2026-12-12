"use server";

import { after } from "next/server";
import { appBaseUrl } from "@/server/mail/app-url";
import { sendMail } from "@/server/mail/mailer";
import { createPasswordResetMail } from "@/server/services/password-reset.service";
import { forgotPasswordSchema } from "@/types/admin";

export interface ForgotPasswordState {
  error?: string;
  /** True once the request was taken. The same for every staff ID, so nobody can learn which ones exist. */
  sent?: boolean;
}

export async function forgotPasswordAction(_prev: ForgotPasswordState, formData: FormData): Promise<ForgotPasswordState> {
  const parsed = forgotPasswordSchema.safeParse({ staffId: formData.get("staffId") });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Enter your Staff ID" };

  try {
    const base = await appBaseUrl();
    const mail = await createPasswordResetMail(parsed.data.staffId, base);
    // Sent after the reply, so the reply takes the same time whether or not the staff ID exists.
    if (mail) after(async () => void (await sendMail(mail)));
  } catch (err) {
    console.error("[auth] forgot password failed", err);
    return { error: "Something went wrong. Try again in a moment." };
  }
  return { sent: true };
}

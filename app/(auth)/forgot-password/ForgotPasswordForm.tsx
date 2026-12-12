"use client";

import Link from "next/link";
import { useActionState } from "react";
import { authButtonClass, authFieldClass } from "../auth-styles";
import { forgotPasswordAction, type ForgotPasswordState } from "./actions";

const initialState: ForgotPasswordState = {};

export function ForgotPasswordForm() {
  const [state, formAction, pending] = useActionState(forgotPasswordAction, initialState);

  if (state.sent) {
    return (
      <div className="flex flex-col gap-5">
        <p role="status" className="rounded-lg bg-brand-soft px-4 py-3 text-sm text-ink">
          If that Staff ID has an email address on file, we have sent a link to it for choosing a new password. The link works once
          and expires in 30 minutes. If nothing arrives, check the spam folder, or ask an admin to reset your password from the
          Users page.
        </p>
        <Link href="/login" className="text-center text-[15px] text-muted hover:text-ink">
          Back to sign in
        </Link>
      </div>
    );
  }

  return (
    <form action={formAction} className="flex flex-col gap-5">
      <label className="flex flex-col gap-2 text-[15px] font-medium text-ink">
        <span>
          Staff ID <span className="text-bad">*</span>
        </span>
        <input
          name="staffId"
          type="text"
          autoComplete="username"
          autoCapitalize="characters"
          autoFocus
          required
          placeholder="e.g. 1234 or UATH/ST/1234"
          className={authFieldClass}
        />
      </label>

      {state.error ? (
        <p role="alert" className="rounded-lg bg-bad-soft px-4 py-3 text-sm text-bad">
          {state.error}
        </p>
      ) : null}

      <button type="submit" disabled={pending} className={authButtonClass}>
        {pending ? "Sending..." : "Send reset link"}
      </button>

      <Link href="/login" className="text-center text-[15px] text-muted hover:text-ink">
        Back to sign in
      </Link>
    </form>
  );
}

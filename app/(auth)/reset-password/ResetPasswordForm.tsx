"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { authButtonClass, authFieldClass } from "../auth-styles";
import { resetPasswordWithTokenAction, type ResetPasswordState } from "./actions";

const initialState: ResetPasswordState = {};

export function ResetPasswordForm({ token }: { token: string }) {
  const [state, formAction, pending] = useActionState(resetPasswordWithTokenAction, initialState);
  const [show, setShow] = useState(false);

  if (state.done) {
    return (
      <div className="flex flex-col gap-5">
        <p role="status" className="rounded-lg bg-brand-soft px-4 py-3 text-sm text-ink">
          Your password has been changed. Sign in with the new password.
        </p>
        <Link href="/login" className={`${authButtonClass} flex items-center justify-center`}>
          Go to sign in
        </Link>
      </div>
    );
  }

  return (
    <form action={formAction} className="flex flex-col gap-5">
      <input type="hidden" name="token" value={token} />

      <label className="flex flex-col gap-2 text-[15px] font-medium text-ink">
        <span>
          New password <span className="text-bad">*</span>
        </span>
        <div className="relative">
          <input
            name="password"
            type={show ? "text" : "password"}
            autoComplete="new-password"
            autoFocus
            required
            minLength={8}
            maxLength={72}
            className={`${authFieldClass} pr-20`}
          />
          <button
            type="button"
            onClick={() => setShow((v) => !v)}
            aria-label={show ? "Hide password" : "Show password"}
            className="absolute inset-y-0 right-2 my-auto h-8 rounded-lg px-3 text-sm font-normal text-muted hover:text-ink"
          >
            {show ? "Hide" : "Show"}
          </button>
        </div>
        <span className="text-xs font-normal text-muted">At least 8 characters.</span>
      </label>

      <label className="flex flex-col gap-2 text-[15px] font-medium text-ink">
        <span>
          Type it again <span className="text-bad">*</span>
        </span>
        <input
          name="confirm"
          type={show ? "text" : "password"}
          autoComplete="new-password"
          required
          minLength={8}
          maxLength={72}
          className={authFieldClass}
        />
      </label>

      {state.error ? (
        <p role="alert" className="rounded-lg bg-bad-soft px-4 py-3 text-sm text-bad">
          {state.error}
        </p>
      ) : null}

      <button type="submit" disabled={pending} className={authButtonClass}>
        {pending ? "Saving..." : "Change password"}
      </button>
    </form>
  );
}

"use client";

import { useState, useTransition } from "react";
import { Modal } from "@/components/ui/Modal";
import { buttonClass, ghostButtonClass } from "@/components/ui/styles";
import { resetPasswordAction } from "./actions";

/**
 * "Reset password" for an existing account. There is nothing to type: the server makes an 8-character password,
 * sets it, and it appears here once for the admin to pass on. The old password stops working straight away.
 */
export function ResetPasswordButton({ userId, staffId }: { userId: string; staffId: string }) {
  const [pending, startTransition] = useTransition();
  const [password, setPassword] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  function reset() {
    setError(null);
    startTransition(async () => {
      const formData = new FormData();
      formData.set("id", userId);
      const result = await resetPasswordAction({}, formData);
      if (result.password) {
        setCopied(false);
        setPassword(result.password);
      } else {
        setError(result.error ?? "Could not reset the password.");
      }
    });
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setCopied(false); // The password is on screen to read out or type; copying is only a convenience.
    }
  }

  return (
    <>
      <p className="mb-3 text-sm text-zinc-500">
        Makes a new 8-character password for this person. Their current password stops working immediately.
      </p>
      <button type="button" onClick={reset} disabled={pending} className={buttonClass}>
        {pending ? "Resetting…" : "Reset password"}
      </button>
      {error ? (
        <p role="alert" className="mt-2 text-sm text-red-600">
          {error}
        </p>
      ) : null}

      {password ? (
        <Modal title="New password" narrow onClose={() => setPassword(null)} closeButton={false}>
          <p className="text-sm leading-relaxed">
            The password for <strong>{staffId}</strong> has been reset. Give them this password in private. It is not shown
            again.
          </p>
          <div className="mt-4 select-all rounded-lg border border-line bg-field px-4 py-3 text-center font-mono text-xl tracking-wider">
            {password}
          </div>
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" onClick={() => copy(password)} className={`${ghostButtonClass} py-2`}>
              {copied ? "Copied" : "Copy password"}
            </button>
            <button type="button" onClick={() => setPassword(null)} className={buttonClass}>
              Done
            </button>
          </div>
        </Modal>
      ) : null}
    </>
  );
}

"use client";

import { useEffect, useSyncExternalStore } from "react";
import Link from "next/link";
import { unstable_isUnrecognizedActionError } from "next/navigation";
import { OfflineNotice } from "@/components/offline/OfflineNotice";
import { buttonClass, linkButtonClass } from "@/components/ui/styles";

function subscribeOnline(notify: () => void) {
  window.addEventListener("online", notify);
  window.addEventListener("offline", notify);
  return () => {
    window.removeEventListener("online", notify);
    window.removeEventListener("offline", notify);
  };
}

/** The browser's own idea of whether it has a network. Assumed online while rendering on the server. */
function useOnline(): boolean {
  return useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  );
}

/**
 * True for the error the sign-in check raises when the database cannot be reached (ServiceUnavailableError). Next keeps
 * that error's message in development only: in production it replaces every server error's message with a generic one
 * and sends a reference code (the digest) instead, so there the browser's own online state is the other signal.
 */
function isUnreachable(error: Error): boolean {
  return error.name === "ServiceUnavailableError" || /cannot reach the server/i.test(error.message);
}

/**
 * What shows when a page under (app) throws. Only a real connection problem gets the "Cannot reach the server" notice;
 * every other error is shown as what it is, so a bug is never mistaken for a network fault. The full error with its stack
 * is always in the server's log; the reference code below finds it.
 */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const online = useOnline();
  const unreachable = !online || isUnreachable(error);

  useEffect(() => {
    if (!unreachable) console.error("[page error]", error);
  }, [error, unreachable]);

  const outdated: boolean = unstable_isUnrecognizedActionError(error);
  if (outdated) {
    return (
      <div role="alert" className="mx-auto mt-16 flex max-w-xl flex-col items-start gap-4 p-6">
        <h1 className="text-lg font-semibold">A new version is available</h1>
        <button type="button" onClick={() => window.location.reload()} className={buttonClass}>
          Reload
        </button>
      </div>
    );
  }
  if (unreachable) return <OfflineNotice onRetry={reset} />;

  const development = process.env.NODE_ENV !== "production";
  return (
    <div role="alert" className="mx-auto mt-16 flex max-w-xl flex-col gap-4 p-6">
      <h1 className="text-lg font-semibold">This page could not load</h1>
      <p className="text-sm text-muted">Something went wrong while building this page. Try again, and if it keeps happening, report it with the details below.</p>
      <div className="rounded-xl border border-line bg-surface p-4 text-sm">
        {development ? (
          <>
            <p className="break-words font-mono text-[13px] font-medium">{error.message}</p>
            <p className="mt-2 text-muted">
              The full error and where it happened are in the terminal running the dev server
              {error.digest ? ", under the reference below" : ""}.
            </p>
          </>
        ) : (
          <p className="text-muted">The exact error has been recorded on the server. Give the reference below to whoever looks after the system.</p>
        )}
        {error.digest ? <p className="mt-2 font-mono text-xs text-muted">Reference: {error.digest}</p> : null}
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => reset()} className={buttonClass}>
          Try again
        </button>
        <Link href="/dashboard" className={linkButtonClass}>
          Go to the dashboard
        </Link>
      </div>
    </div>
  );
}

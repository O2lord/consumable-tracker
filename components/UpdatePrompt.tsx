"use client";

import { useEffect, useState } from "react";
import { CHECK_EVERY_MS, isNewVersion } from "@/lib/app-version";

/**
 * Bottom-right card telling people a new build is live. It cannot be dismissed: the only way to clear it is
 * Reload, because an old tab can fail on actions that no longer exist. It never reloads by itself.
 */
export function UpdatePrompt() {
  const [show, setShow] = useState(false);

  useEffect(() => {
    let stopped = false;
    const check = async () => {
      try {
        const res = await fetch("/api/version", { cache: "no-store" });
        if (!res.ok) return;
        const { version } = await res.json();
        if (!stopped && isNewVersion(process.env.NEXT_PUBLIC_APP_BUILD_ID, version)) setShow(true);
      } catch {
        // Offline or mid-deploy: try again later.
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") check();
    };
    check();
    const timer = window.setInterval(check, CHECK_EVERY_MS);
    window.addEventListener("online", check);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      window.removeEventListener("online", check);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  if (!show) return null;

  return (
    <div
      role="status"
      style={{ bottom: "calc(env(safe-area-inset-bottom, 0px) + 1rem)" }}
      className="fixed right-4 z-50 w-72 max-w-[calc(100vw-2rem)] rounded-xl border border-neutral-200 bg-white p-4 text-neutral-900 shadow-lg print:hidden"
    >
      <p className="text-sm font-medium">A new version is available</p>
      <p className="mt-1 text-xs text-neutral-600">Kindly reload to get the latest features.</p>
      <div className="mt-3 flex justify-end">
        <button
          type="button"
          className="rounded-lg bg-green-700 px-3 py-1.5 text-sm font-medium text-white"
          onClick={() => window.location.reload()}
        >
          Reload
        </button>
      </div>
    </div>
  );
}

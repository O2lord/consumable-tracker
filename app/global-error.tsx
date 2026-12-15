"use client";

import { useEffect } from "react";
import { unstable_isUnrecognizedActionError } from "next/navigation";

/**
 * Last resort: catches an error thrown by the root layout itself, which app/(app)/error.tsx cannot. It replaces the
 * whole document, so it brings its own <html> and <body> and uses plain inline styles.
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error("[global error]", error);
  }, [error]);

  const development = process.env.NODE_ENV !== "production";
  // This tab is older than the deployed build: only a full reload fixes that.
  const outdated: boolean = unstable_isUnrecognizedActionError(error);

  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", margin: 0 }}>
        <div role="alert" style={{ maxWidth: 560, margin: "96px auto", padding: 24 }}>
          <h1 style={{ fontSize: 20, margin: "0 0 8px" }}>{outdated ? "A new version is available" : "The app could not load"}</h1>
          <p style={{ fontSize: 14, color: "#555", margin: "0 0 16px" }}>
            {outdated
              ? "Reload to get the new version."
              : development
              ? error.message
              : "The exact error has been recorded on the server. Give the reference below to whoever looks after the system."}
          </p>
          {error.digest ? (
            <p style={{ fontFamily: "monospace", fontSize: 12, color: "#777" }}>Reference: {error.digest}</p>
          ) : null}
          <button type="button" onClick={() => (outdated ? window.location.reload() : reset())} style={{ padding: "8px 16px", cursor: "pointer" }}>
            {outdated ? "Reload" : "Try again"}
          </button>
        </div>
      </body>
    </html>
  );
}

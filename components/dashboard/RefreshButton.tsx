"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { ghostButtonClass } from "@/components/ui/styles";

/** "Refresh" for a server-rendered dashboard: loads the numbers again without leaving the page or losing the chosen day. */
export function RefreshButton() {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      onClick={() => start(() => router.refresh())}
      disabled={pending}
      className={`${ghostButtonClass} inline-flex items-center gap-2 py-2 disabled:opacity-60`}
    >
      <svg
        aria-hidden
        viewBox="0 0 24 24"
        className={`size-4 ${pending ? "animate-spin" : ""}`}
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M21 12a9 9 0 0 0-15.5-6.2L3 8" />
        <path d="M3 3v5h5" />
        <path d="M3 12a9 9 0 0 0 15.5 6.2L21 16" />
        <path d="M16 16h5v5" />
      </svg>
      Refresh
    </button>
  );
}

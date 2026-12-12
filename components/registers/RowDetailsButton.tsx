"use client";

import { useState, type ReactNode } from "react";
import { Modal } from "@/components/ui/Modal";

export interface DetailLine {
  label: string;
  value: string;
}

/** An eye button that opens one register row's details in a pop-up, so the table does not need a column for each. */
export function RowDetailsButton({
  title,
  lines,
  children,
}: {
  title: string;
  lines: readonly DetailLine[];
  /** Optional buttons shown under the details (the worksheets day view puts Repeat and Void here). */
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`View details: ${title}`}
        title="View details"
        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface text-ink hover:bg-brand-soft"
      >
        <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" />
          <circle cx="12" cy="12" r="3" />
        </svg>
      </button>
      {open ? (
        <Modal title={title} onClose={() => setOpen(false)} narrow>
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
            {lines.map((l) => (
              <div key={l.label} className="contents">
                <dt className="text-zinc-500">{l.label}</dt>
                <dd className="break-words font-medium">{l.value || "-"}</dd>
              </div>
            ))}
          </dl>
          {children ? <div className="mt-4 flex gap-2 border-t border-line pt-3">{children}</div> : null}
        </Modal>
      ) : null}
    </>
  );
}

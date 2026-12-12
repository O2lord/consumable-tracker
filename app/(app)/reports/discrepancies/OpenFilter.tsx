"use client";

import Link from "next/link";
import { useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { RangeCalendar, formatRangeDay } from "@/components/ui/RangeCalendar";
import { buttonClass, ghostButtonClass } from "@/components/ui/styles";

interface Props {
  /** The period now applied, shown on the button ("This month", "All time", a range). */
  label: string;
  from: string;
  to: string;
  /** True when the period is not the page's default, so the button can say a filter is on. */
  active: boolean;
  /** Quick choices, already built on the server so they use the same days as the list. */
  presets: readonly { label: string; href: string }[];
  /** The search text, kept when the dates change. */
  q?: string;
}

/**
 * The date filter for the open discrepancies, in a pop-up so the page stays short. A quick choice is a plain link;
 * a range picked on the calendar applies when Apply is pressed, as ?from= and ?to=.
 */
export function OpenFilter({ label, from, to, active, presets, q }: Props) {
  const [open, setOpen] = useState(false);
  // The range being picked. It only applies when Apply is pressed.
  const [range, setRange] = useState({ from, to });

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setRange({ from, to });
          setOpen(true);
        }}
        className={`${ghostButtonClass} inline-flex items-center gap-2 whitespace-nowrap`}
        aria-haspopup="dialog"
      >
        <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3" y="5" width="18" height="16" rx="2" />
          <path d="M3 10h18M8 3v4M16 3v4" />
        </svg>
        {label}
        {active ? <span aria-label="Filter on" className="h-2 w-2 rounded-full bg-brand" /> : null}
      </button>
      {open ? (
        <Modal title="Receipt closed" onClose={() => setOpen(false)} narrow>
          <form method="get" className="flex flex-col gap-4">
            {q ? <input type="hidden" name="q" value={q} /> : null}
            <div className="flex flex-wrap gap-2">
              {presets.map((p) => (
                <Link key={p.label} href={p.href} onClick={() => setOpen(false)} className={`${ghostButtonClass} py-1.5 text-sm`}>
                  {p.label}
                </Link>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-3 text-sm font-medium">
              <div className="flex flex-col gap-1">
                <span>From</span>
                <output className="rounded-xl border border-brand bg-page px-3 py-2 font-normal" aria-label="From date">
                  {formatRangeDay(range.from)}
                </output>
              </div>
              <div className="flex flex-col gap-1">
                <span>To</span>
                <output className="rounded-xl border border-brand bg-page px-3 py-2 font-normal" aria-label="To date">
                  {formatRangeDay(range.to)}
                </output>
              </div>
            </div>
            <input type="hidden" name="from" value={range.from} />
            <input type="hidden" name="to" value={range.to} />
            <RangeCalendar from={range.from} to={range.to} onChange={setRange} />
            <div className="flex items-center justify-end gap-2 pt-1">
              <button type="submit" className={buttonClass}>
                Apply
              </button>
            </div>
          </form>
        </Modal>
      ) : null}
    </>
  );
}

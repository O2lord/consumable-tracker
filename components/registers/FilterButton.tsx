"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { registerDaysAction } from "@/app/(app)/lab/registers/actions";
import { Modal } from "@/components/ui/Modal";
import { RangeCalendar, formatRangeDay } from "@/components/ui/RangeCalendar";
import { buttonClass, ghostButtonClass } from "@/components/ui/styles";

interface Props {
  tab: string;
  from: string;
  to: string;
  /** The search text, kept when the dates change. */
  q?: string;
  /** True when the dates are not just today, so the button can say a filter is on. */
  active: boolean;
  /** Where "Today" goes: this tab with no dates, which the page reads as today. */
  resetHref: string;
}

/** yyyy-mm-dd for a date in the browser's own time zone. */
function iso(d: Date) {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** The date filter, in a pop-up so the page itself stays short. Submitting reloads the page with the chosen days. */
export function FilterButton({ tab, from, to, q, active, resetHref }: Props) {
  const [open, setOpen] = useState(false);
  // The range being picked in the pop-up. It only applies when Apply is pressed.
  const [range, setRange] = useState({ from, to });
  // The days of the month on show that have rows in this register.
  const [marked, setMarked] = useState<string[]>([]);
  // Only the newest request may set the marks, so a slow answer for a month already left never shows.
  const newest = useRef(0);
  const loadMarks = async ({ year, month }: { year: number; month: number }) => {
    const ticket = ++newest.current;
    const p = (n: number) => String(n).padStart(2, "0");
    const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    try {
      const r = await registerDaysAction({ tab, from: `${year}-${p(month + 1)}-01`, to: `${year}-${p(month + 1)}-${p(last)}` });
      if (ticket === newest.current) setMarked(r.ok ? r.days : []);
    } catch {
      if (ticket === newest.current) setMarked([]);
    }
  };

  // Quick ranges, each ending today: this week starts on Monday, this month on the 1st.
  const now = new Date();
  const monday = new Date(now);
  monday.setDate(now.getDate() - ((now.getDay() + 6) % 7));
  const rangeHref = (start: Date) => {
    const qs = new URLSearchParams({ tab, from: iso(start), to: iso(now) });
    if (q) qs.set("q", q);
    return `?${qs.toString()}`;
  };
  const ranges = [
    { label: "Today", href: resetHref },
    { label: "This week", href: rangeHref(monday) },
    { label: "This month", href: rangeHref(new Date(now.getFullYear(), now.getMonth(), 1)) },
  ];

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setRange({ from, to });
          setOpen(true);
        }}
        className={`${ghostButtonClass} inline-flex items-center gap-2`}
      >
        <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 5h18l-7 8v6l-4-2v-4L3 5Z" />
        </svg>
        Filter
        {active ? <span aria-label="Filter on" className="h-2 w-2 rounded-full bg-brand" /> : null}
      </button>
      {open ? (
        <Modal title="Filter" onClose={() => setOpen(false)} narrow>
          <form method="get" className="flex flex-col gap-4">
            <input type="hidden" name="tab" value={tab} />
            {q ? <input type="hidden" name="q" value={q} /> : null}
            <div className="flex flex-wrap gap-2">
              {ranges.map((r) => (
                <Link key={r.label} href={r.href} onClick={() => setOpen(false)} className={`${ghostButtonClass} py-1.5 text-sm`}>
                  {r.label}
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
            <RangeCalendar
              from={range.from}
              to={range.to}
              onChange={setRange}
              markedDays={marked}
              markLabel={tab === "issue" ? "Bottles issued" : "Bottles collected"}
              onViewChange={(v) => void loadMarks(v)}
            />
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

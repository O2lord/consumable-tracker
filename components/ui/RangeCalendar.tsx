"use client";

import { useEffect, useRef, useState } from "react";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const SHORT_MONTHS = MONTHS.map((m) => m.slice(0, 3));
const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

const pad = (n: number) => String(n).padStart(2, "0");
const toIso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;

function parseIso(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return match ? { y: Number(match[1]), m: Number(match[2]) - 1, d: Number(match[3]) } : null;
}

/** "28 Nov 2026" for a yyyy-mm-dd date. */
export function formatRangeDay(value: string) {
  const p = parseIso(value);
  return p ? `${pad(p.d)} ${SHORT_MONTHS[p.m]} ${p.y}` : "";
}

function todayIso() {
  const now = new Date();
  return toIso(now.getFullYear(), now.getMonth(), now.getDate());
}

function Arrow({ dir }: { dir: "left" | "right" }) {
  return (
    <svg aria-hidden viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d={dir === "left" ? "M12 5l-5 5 5 5" : "M8 5l5 5-5 5"} />
    </svg>
  );
}

interface Props {
  from: string;
  to: string;
  onChange: (range: { from: string; to: string }) => void;
  /** Days (YYYY-MM-DD) to mark with a dot, for example the days that have entries. */
  markedDays?: readonly string[];
  /** What the dot means: shown in a small key under the grid. */
  markLabel?: string;
  /** Called when the calendar first shows and whenever the month on show changes, so the page can load that month's marks. */
  onViewChange?: (view: { year: number; month: number }) => void;
  /** Earliest and latest day that can be picked, YYYY-MM-DD. */
  min?: string;
  max?: string;
}

/**
 * One calendar, always open, for picking a range of days: tap the first day, then the last (tap the same day twice for a
 * single day). The days between are shaded, so the range reads at a glance. The pick is reported as soon as it is made;
 * until the second tap the range is just that one day. Days in `markedDays` carry a dot.
 */
export function RangeCalendar({ from, to, onChange, markedDays, markLabel = "Has entries", onViewChange, min, max }: Props) {
  const today = todayIso();
  const [view, setView] = useState(() => {
    const p = parseIso(to) ?? parseIso(from) ?? parseIso(today)!;
    return { y: p.y, m: p.m };
  });
  // The first tap of a range, while the second is still to come.
  const [anchor, setAnchor] = useState<string | null>(null);

  // The month on show is reported once at the start (so its dots load) and again on every change.
  const reportRef = useRef(onViewChange);
  useEffect(() => {
    reportRef.current = onViewChange;
  });
  useEffect(() => {
    reportRef.current?.({ year: view.y, month: view.m });
  }, [view.y, view.m]);

  const shiftMonth = (delta: number) =>
    setView(({ y, m }) => {
      const t = y * 12 + m + delta;
      return { y: Math.floor(t / 12), m: ((t % 12) + 12) % 12 };
    });
  const isDisabled = (iso: string) => Boolean((min && iso < min) || (max && iso > max));

  const pick = (iso: string) => {
    if (isDisabled(iso)) return;
    if (anchor === null) {
      setAnchor(iso);
      onChange({ from: iso, to: iso });
    } else {
      onChange(iso < anchor ? { from: iso, to: anchor } : { from: anchor, to: iso });
      setAnchor(null);
    }
  };

  // Monday-first grid: blanks before the 1st, then one cell per day.
  const firstWeekday = new Date(Date.UTC(view.y, view.m, 1)).getUTCDay();
  const lead = (firstWeekday + 6) % 7;
  const daysInMonth = new Date(Date.UTC(view.y, view.m + 1, 0)).getUTCDate();
  const cells: (number | null)[] = [...Array<null>(lead).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];
  const marked = new Set(markedDays ?? []);

  return (
    <div aria-label={`${MONTHS[view.m]} ${view.y}`}>
      <div className="mb-2 flex items-center justify-between">
        <button type="button" aria-label="Previous month" onClick={() => shiftMonth(-1)} className="rounded-lg p-1.5 text-ink hover:bg-brand-soft">
          <Arrow dir="left" />
        </button>
        <span className="text-sm font-semibold">
          {MONTHS[view.m]} {view.y}
        </span>
        <button type="button" aria-label="Next month" onClick={() => shiftMonth(1)} className="rounded-lg p-1.5 text-ink hover:bg-brand-soft">
          <Arrow dir="right" />
        </button>
      </div>
      <div className="grid grid-cols-7 text-center text-sm">
        {WEEKDAYS.map((d) => (
          <span key={d} className="py-1 text-xs font-medium text-muted">
            {d}
          </span>
        ))}
        {cells.map((day, i) => {
          if (day === null) return <span key={`blank-${i}`} />;
          const iso = toIso(view.y, view.m, day);
          const isStart = iso === from;
          const isEnd = iso === to;
          const inside = iso > from && iso < to;
          const edge = isStart || isEnd;
          const disabled = isDisabled(iso);
          const hasMark = marked.has(iso);
          // The shaded band runs through the days between; its ends are rounded only where the range really ends.
          const shape = isStart && isEnd ? "rounded-lg" : isStart ? "rounded-l-lg" : isEnd ? "rounded-r-lg" : "";
          return (
            <button
              key={iso}
              type="button"
              disabled={disabled}
              aria-pressed={edge}
              aria-label={hasMark ? `${day}, ${markLabel.toLowerCase()}` : undefined}
              onClick={() => pick(iso)}
              className={`relative h-9 w-full ${shape} ${
                edge
                  ? "bg-brand font-semibold text-brand-ink"
                  : inside
                    ? "bg-brand-soft text-ink"
                    : `text-ink hover:bg-brand-soft ${iso === today ? "ring-1 ring-inset ring-brand rounded-lg" : "rounded-lg"}`
              } ${disabled ? "cursor-not-allowed opacity-40 hover:bg-transparent" : ""}`}
            >
              {day}
              {hasMark ? (
                <span
                  aria-hidden
                  className={`absolute bottom-0.5 left-1/2 h-1.5 w-1.5 -translate-x-1/2 rounded-full ${edge ? "bg-brand-ink" : "bg-brand"}`}
                />
              ) : null}
            </button>
          );
        })}
      </div>
      <div className="mt-2 flex items-center justify-between gap-3 text-xs text-muted">
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-brand" />
          {markLabel}
        </span>
        <span role="status">{anchor === null ? "Tap the first day, then the last." : "Now tap the last day."}</span>
      </div>
    </div>
  );
}

"use client";

import { useState } from "react";
import { ActionForm } from "@/components/forms/ActionForm";
import { ghostButtonClass, inputClass } from "@/components/ui/styles";
import { DEFAULT_TITLES, MAX_TITLES, MAX_TITLE_LENGTH, clockOf, type TitleDef } from "@/lib/worksheets";
import { saveTitlesAction } from "./actions";

interface Line {
  key: number;
  name: string;
  /** "08:00", or empty for a title with no time. */
  from: string;
  to: string;
}

const toLines = (titles: readonly TitleDef[]): Line[] =>
  titles.map((t, i) => ({
    key: i,
    name: t.name,
    from: t.startMinute === null ? "" : clockOf(t.startMinute),
    to: t.endMinute === null ? "" : clockOf(t.endMinute),
  }));

/**
 * Lab > Worksheets > Settings: the titles results can be filed under at the working location. A title with a time is a
 * duty period (the Add panel picks it by the clock, and a night period may run past midnight); a title with no time, like
 * "Call", is just a name to pick. The Add panel shows them as a dropdown and the day view groups the rows by title.
 */
export function TitleSettings({ titles }: { titles: readonly TitleDef[] }) {
  const [lines, setLines] = useState<Line[]>(() => toLines(titles));
  const [nextKey, setNextKey] = useState(titles.length);

  const change = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const add = () => {
    setLines((ls) => [...ls, { key: nextKey, name: "", from: "", to: "" }]);
    setNextKey((k) => k + 1);
  };
  const reset = () => {
    setLines(toLines(DEFAULT_TITLES));
    setNextKey(DEFAULT_TITLES.length);
  };

  return (
    <ActionForm action={saveTitlesAction} submitLabel="Save" resetOnSuccess={false}>
      <p className="text-sm text-zinc-500">
        These are the titles staff pick from when they add a result. Give a title a from and to time to make it a duty period: it is
        then picked by the clock, and a period can run past midnight (8pm to 8am). Leave the times empty for a title like Call.
      </p>
      <input type="hidden" name="titles" value={JSON.stringify(lines.map(({ name, from, to }) => ({ name, from, to })))} />

      <div className="flex flex-col gap-2">
        {lines.length > 0 ? (
          <div className="hidden grid-cols-[1fr_7.5rem_7.5rem_2.25rem] gap-2 px-1 text-xs text-zinc-500 sm:grid">
            <span>Title</span>
            <span>From</span>
            <span>To</span>
            <span />
          </div>
        ) : null}
        {lines.map((l) => (
          <div key={l.key} className="grid grid-cols-[1fr_7.5rem_7.5rem_2.25rem] items-center gap-2">
            <input
              aria-label="Title"
              value={l.name}
              onChange={(e) => change(l.key, { name: e.target.value })}
              maxLength={MAX_TITLE_LENGTH}
              placeholder="e.g. Morning duty"
              autoComplete="off"
              className={inputClass}
            />
            <input aria-label="From" type="time" value={l.from} onChange={(e) => change(l.key, { from: e.target.value })} className={inputClass} />
            <input aria-label="To" type="time" value={l.to} onChange={(e) => change(l.key, { to: e.target.value })} className={inputClass} />
            <button
              type="button"
              aria-label={`Remove ${l.name || "this title"}`}
              title="Remove"
              onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-surface text-lg leading-none text-ink hover:bg-brand-soft"
            >
              &times;
            </button>
          </div>
        ))}
        {lines.length === 0 ? (
          <p className="text-sm text-zinc-500">No titles. Saving now goes back to the default duty periods.</p>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={add} disabled={lines.length >= MAX_TITLES} className={`${ghostButtonClass} py-2 disabled:opacity-60`}>
          Add a title
        </button>
        <button type="button" onClick={reset} className={`${ghostButtonClass} py-2`}>
          Use the default duty periods
        </button>
      </div>
      <p className="text-xs text-zinc-500">
        Results already saved keep the title they were saved with, so changing this list never moves them.
      </p>
    </ActionForm>
  );
}

"use client";

import { useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { DatePicker } from "@/components/ui/DatePicker";
import { Select, useClickOutside } from "@/components/ui/Dropdown";
import type { DatePreset } from "@/lib/date-presets";

interface FilterSpec {
  /** The query value the choice is kept in, for example "status" gives ?status=active. */
  param: string;
  label: string;
  /** "date" shows a date picker (the value is yyyy-mm-dd) instead of a list of choices. */
  kind?: "select" | "date";
  /** Date filters only: the day the page uses when this filter is not in the URL, so the picker shows it instead of looking empty. */
  fallback?: string;
  /** The first option stands for "no filter" (for example "All statuses"); its value is ignored. */
  options?: readonly { value: string; label: string }[];
  /** Turn the search box in the list off, for a short list. */
  searchable?: boolean;
}

/** Quick ranges shown as buttons at the top of the panel, for a pair of date filters (`fromParam` and `toParam`). */
interface DatePresets {
  fromParam: string;
  toParam: string;
  presets: readonly DatePreset[];
}

/**
 * One filter button for a list page. It shows a funnel icon (with the number of filters in use) and opens a small
 * panel holding every filter. Each choice goes in the URL right away and the page filters on the server. Other query
 * values (the search) are kept, and the page number starts over.
 */
export function ListFilter({
  filters,
  alignRight,
  datePresets,
}: {
  filters: readonly FilterSpec[];
  alignRight?: boolean;
  datePresets?: DatePresets;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const ref = useClickOutside(open, () => setOpen(false));

  const active = filters.filter((f) => searchParams.get(f.param)).length;

  const go = (qs: URLSearchParams) => {
    qs.delete("page");
    const s = qs.toString();
    startTransition(() => router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false }));
  };
  const set = (param: string, value: string) => {
    const qs = new URLSearchParams(searchParams.toString());
    if (value) qs.set(param, value);
    else qs.delete(param);
    go(qs);
  };
  const clear = () => {
    const qs = new URLSearchParams(searchParams.toString());
    filters.forEach((f) => qs.delete(f.param));
    go(qs);
  };

  // The range the page is showing now: what is in the URL, else the page's own default for each date.
  const dayOf = (param: string) => searchParams.get(param) || filters.find((f) => f.param === param)?.fallback || "";
  const applyPreset = (p: DatePreset) => {
    if (!datePresets) return;
    const qs = new URLSearchParams(searchParams.toString());
    if (p.isDefault) {
      qs.delete(datePresets.fromParam);
      qs.delete(datePresets.toParam);
    } else {
      qs.set(datePresets.fromParam, p.from);
      qs.set(datePresets.toParam, p.to);
    }
    go(qs);
  };

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label="Filters"
        title="Filters"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && open) {
            e.preventDefault();
            setOpen(false);
          }
        }}
        className={`relative inline-flex h-[42px] w-[42px] items-center justify-center rounded-lg border bg-surface text-ink hover:bg-brand-soft ${
          active > 0 ? "border-brand" : "border-line"
        }`}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M3 5h18l-7 8v6l-4 2v-8L3 5Z" />
        </svg>
        {active > 0 ? (
          <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-brand px-1 text-[11px] font-semibold leading-none text-white">
            {active}
          </span>
        ) : null}
      </button>
      {open ? (
        <div
          role="dialog"
          aria-label="Filters"
          className={`absolute top-full z-30 mt-2 flex w-72 flex-col gap-3 rounded-xl border border-line bg-surface p-4 shadow-lg ${
            alignRight ? "right-0" : "left-0"
          }`}
        >
          {datePresets ? (
            <div role="group" aria-label="Quick date ranges" className="flex flex-wrap gap-1.5">
              {datePresets.presets.map((p) => {
                const on = dayOf(datePresets.fromParam) === p.from && dayOf(datePresets.toParam) === p.to;
                return (
                  <button
                    key={p.label}
                    type="button"
                    aria-pressed={on}
                    onClick={() => applyPreset(p)}
                    className={`rounded-full border px-3 py-1 text-xs font-medium text-ink ${
                      on ? "border-brand bg-brand-soft" : "border-line bg-surface hover:bg-brand-soft"
                    }`}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>
          ) : null}
          {filters.map((f) => {
            if (f.kind === "date") {
              const current = searchParams.get(f.param) ?? "";
              return (
                <div key={f.param} className="flex flex-col gap-1 text-sm font-medium">
                  <span>{f.label}</span>
                  {/* The key remounts the picker when the date is cleared from outside, so it does not keep showing the old day. */}
                  <DatePicker
                    key={current}
                    name={f.param}
                    ariaLabel={f.label}
                    defaultValue={current || f.fallback || ""}
                    wrapperClassName="w-full"
                    alignRight={alignRight}
                    onChange={(next) => set(f.param, next)}
                  />
                </div>
              );
            }
            const [all, ...rest] = f.options ?? [{ value: "", label: "All" }];
            const list = [{ value: "", label: all.label }, ...rest];
            const current = searchParams.get(f.param) ?? "";
            return (
              <div key={f.param} className="flex flex-col gap-1 text-sm font-medium">
                <span>{f.label}</span>
                <Select
                  name={f.param}
                  ariaLabel={f.label}
                  options={list}
                  value={list.some((o) => o.value === current) ? current : ""}
                  searchable={f.searchable}
                  onChange={(next) => set(f.param, next)}
                />
              </div>
            );
          })}
          <div className="flex justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={clear}
              disabled={active === 0}
              className="text-sm text-muted hover:underline disabled:opacity-40 disabled:no-underline"
            >
              Clear filters
            </button>
            <button type="button" onClick={() => setOpen(false)} className="text-sm font-medium text-brand hover:underline">
              Done
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

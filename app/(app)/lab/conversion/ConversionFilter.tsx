"use client";

import { useState } from "react";
import Link from "next/link";
import { Modal } from "@/components/ui/Modal";
import { DatePicker } from "@/components/ui/DatePicker";
import { Select } from "@/components/ui/Dropdown";
import { buttonClass, ghostButtonClass } from "@/components/ui/styles";

interface Option {
  value: string;
  label: string;
}

function FunnelIcon() {
  return (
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
      <path d="M3 5h18l-7 8.5V20l-4-2v-4.5z" />
    </svg>
  );
}

const PATH = "/lab/conversion";

/**
 * The filter for the Conversion list: one funnel button that opens a pop-up with the date range, whether voided
 * conversions are shown, and who converted. Applying it is a plain GET to the page, so the filter lives in the URL (it can
 * be bookmarked, and Export reads exactly the rows on screen). The search box next to it keeps working: its text rides
 * along as `q`. A small number on the button says how many filters are on.
 */
export function ConversionFilter({
  from,
  to,
  status,
  convertedBy,
  search,
  statusOptions,
  converterOptions,
}: {
  from?: string;
  to?: string;
  status?: string;
  convertedBy?: string;
  /** The search text, carried along so applying a filter does not clear it. */
  search?: string;
  statusOptions: Option[];
  converterOptions: Option[];
}) {
  const [open, setOpen] = useState(false);
  const activeCount = [from || to, status, convertedBy].filter(Boolean).length;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={activeCount > 0 ? `Filter (${activeCount} on)` : "Filter"}
        title="Filter"
        className={`${ghostButtonClass} relative inline-flex items-center`}
      >
        <FunnelIcon />
        {activeCount > 0 ? (
          <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-brand px-1 text-xs font-semibold text-brand-ink">
            {activeCount}
          </span>
        ) : null}
      </button>

      {open ? (
        <Modal title="Filter conversions" narrow onClose={() => setOpen(false)}>
          <form method="get" action={PATH} className="flex flex-col gap-4">
            {search ? <input type="hidden" name="q" value={search} /> : null}
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1 text-sm font-medium">
                <span>From</span>
                <DatePicker name="from" defaultValue={from ?? ""} ariaLabel="From date" placeholder="Any date" wrapperClassName="w-full" />
              </div>
              <div className="flex flex-col gap-1 text-sm font-medium">
                <span>To</span>
                <DatePicker name="to" defaultValue={to ?? ""} ariaLabel="To date" placeholder="Any date" wrapperClassName="w-full" alignRight />
              </div>
            </div>
            <div className="flex flex-col gap-1 text-sm font-medium">
              <span>Status</span>
              <Select name="status" ariaLabel="Status" emptyLabel="All conversions" defaultValue={status ?? ""} options={statusOptions} />
            </div>
            <div className="flex flex-col gap-1 text-sm font-medium">
              <span>Converted by</span>
              <Select name="by" ariaLabel="Converted by" emptyLabel="Everyone" defaultValue={convertedBy ?? ""} options={converterOptions} />
            </div>
            <div className="flex items-center justify-between gap-3 pt-1">
              {activeCount > 0 ? (
                <Link
                  href={{ pathname: PATH, query: search ? { q: search } : {} }}
                  onClick={() => setOpen(false)}
                  className="text-sm text-muted hover:underline"
                >
                  Clear filters
                </Link>
              ) : (
                <span />
              )}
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

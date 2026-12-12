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

/**
 * The filter for the count history: one funnel button that opens a pop-up with the date range, status and who counted.
 * Applying it is a plain GET to the page, so the filter lives in the URL: it can be bookmarked, and Export and the PDF
 * preview read exactly the rows on screen. A small number on the button says how many filters are on.
 */
export function CountFilter({
  from,
  to,
  status,
  countedBy,
  statusOptions,
  counterOptions,
  keep,
  basePath = "/store/stock",
}: {
  from?: string;
  to?: string;
  status?: string;
  countedBy?: string;
  statusOptions: Option[];
  counterOptions: Option[];
  /** The other tabs' pages, carried along so applying a filter does not move them. */
  keep: { spage?: string; bpage?: string };
  /** The page the filter is on, so applying or clearing it stays there (Store, Outlet or Lab). */
  basePath?: string;
}) {
  const [open, setOpen] = useState(false);
  const activeCount = [from || to, status, countedBy].filter(Boolean).length;
  const clearQuery = {
    tab: "count",
    ...(keep.spage ? { spage: keep.spage } : {}),
    ...(keep.bpage ? { bpage: keep.bpage } : {}),
  };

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
        <Modal title="Filter count history" narrow onClose={() => setOpen(false)}>
          <form method="get" action={basePath} className="flex flex-col gap-4">
            <input type="hidden" name="tab" value="count" />
            {keep.spage ? <input type="hidden" name="spage" value={keep.spage} /> : null}
            {keep.bpage ? <input type="hidden" name="bpage" value={keep.bpage} /> : null}
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1 text-sm font-medium">
                <span>From</span>
                <DatePicker name="cfrom" defaultValue={from ?? ""} ariaLabel="From date" placeholder="Any date" wrapperClassName="w-full" />
              </div>
              <div className="flex flex-col gap-1 text-sm font-medium">
                <span>To</span>
                <DatePicker name="cto" defaultValue={to ?? ""} ariaLabel="To date" placeholder="Any date" wrapperClassName="w-full" alignRight />
              </div>
            </div>
            <div className="flex flex-col gap-1 text-sm font-medium">
              <span>Status</span>
              <Select name="cstatus" ariaLabel="Status" emptyLabel="All statuses" defaultValue={status ?? ""} options={statusOptions} />
            </div>
            <div className="flex flex-col gap-1 text-sm font-medium">
              <span>Counted by</span>
              <Select name="cby" ariaLabel="Counted by" emptyLabel="Everyone" defaultValue={countedBy ?? ""} options={counterOptions} />
            </div>
            <div className="flex items-center justify-between gap-3 pt-1">
              {activeCount > 0 ? (
                <Link href={{ pathname: basePath, query: clearQuery }} onClick={() => setOpen(false)} className="text-sm text-muted hover:underline">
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

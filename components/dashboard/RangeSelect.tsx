"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { MAX_CUSTOM_DAYS, RANGE_OPTIONS, daysBetween, type CustomRange, type DashboardRange } from "@/lib/dashboard";
import { DatePicker } from "@/components/ui/DatePicker";
import { Dropdown } from "@/components/ui/Dropdown";
import { Modal } from "@/components/ui/Modal";
import { ghostButtonClass } from "@/components/ui/styles";

const CUSTOM = "custom";
const OPTIONS = [...RANGE_OPTIONS.map((d) => ({ value: String(d), label: `Last ${d} days` })), { value: CUSTOM, label: "Custom" }];

const pad = (n: number) => String(n).padStart(2, "0");
/** Today on the person's own clock, as YYYY-MM-DD: the latest day they can pick. */
function todayLocal() {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * The "Last 7 days" pill in the dashboard header, with a Custom choice that opens a start and end date.
 * The range lives in the URL (?range= or ?from=&to=) so the page re-fetches on the server.
 */
export function RangeSelect({
  range,
  custom,
  basePath = "/dashboard",
}: {
  range: DashboardRange;
  custom: CustomRange | null;
  /** The page the range lives on, so the same pill works on the location dashboard and the admin overview. */
  basePath?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  // Choosing Custom opens a pop-up with the start and end date; it is only mounted while open.
  const [open, setOpen] = useState(false);

  const go = (url: string) => startTransition(() => router.push(url, { scroll: false }));
  return (
    <div className={`flex flex-col items-end gap-1 ${pending ? "opacity-60 transition-opacity" : "transition-opacity"}`} aria-busy={pending}>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Dropdown
          ariaLabel="Date range"
          options={OPTIONS}
          value={custom ? CUSTOM : String(range)}
          onChange={(value) => {
            if (value === CUSTOM) {
              setOpen(true);
              return;
            }
            go(`${basePath}?range=${value}`);
          }}
        />
        {custom ? (
          // The dropdown does not fire when Custom is re-picked, so the applied dates reopen the pop-up.
          <button type="button" onClick={() => setOpen(true)} className={`${ghostButtonClass} py-1.5`} aria-label="Change custom date range">
            {formatDay(custom.from)} – {formatDay(custom.to)}
          </button>
        ) : null}
      </div>
      {open ? (
        <CustomRangeDialog
          custom={custom}
          pending={pending}
          onClose={() => setOpen(false)}
          onApply={(from, to) => {
            setOpen(false);
            go(`${basePath}?from=${from}&to=${to}`);
          }}
        />
      ) : null}
    </div>
  );
}

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** YYYY-MM-DD as "04 Dec 2026". */
function formatDay(iso: string) {
  const [y, m, d] = iso.split("-");
  return `${d} ${SHORT_MONTHS[Number(m) - 1] ?? m} ${y}`;
}

/** The Custom pop-up: pick a start and end date, then Apply. Cancel, Escape or a click outside closes it unchanged. */
function CustomRangeDialog({
  custom,
  pending,
  onClose,
  onApply,
}: {
  custom: CustomRange | null;
  pending: boolean;
  onClose: () => void;
  onApply: (from: string, to: string) => void;
}) {
  const [from, setFrom] = useState(custom?.from ?? "");
  const [to, setTo] = useState(custom?.to ?? "");
  const today = todayLocal();

  const bothPicked = from !== "" && to !== "";
  const order = bothPicked && from > to ? "The start date must be on or before the end date." : null;
  const tooLong = bothPicked && !order && daysBetween(from, to).length > MAX_CUSTOM_DAYS ? `Pick at most ${MAX_CUSTOM_DAYS} days.` : null;
  const problem = order ?? tooLong;
  const unchanged = custom !== null && custom.from === from && custom.to === to;

  return (
    <Modal title="Custom date range" narrow closeButton={false} onClose={onClose}>
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <span className="text-sm font-medium">Start date</span>
          <DatePicker
            name="from"
            ariaLabel="Start date"
            placeholder="Start date"
            defaultValue={from}
            required
            max={to && to < today ? to : today}
            wrapperClassName="w-full"
            onChange={setFrom}
          />
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-sm font-medium">End date</span>
          <DatePicker
            name="to"
            ariaLabel="End date"
            placeholder="End date"
            defaultValue={to}
            required
            {...(from ? { min: from } : {})}
            max={today}
            wrapperClassName="w-full"
            onChange={setTo}
          />
        </div>
        {problem ? (
          <p role="alert" className="text-xs text-bad">
            {problem}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={ghostButtonClass}>
            Cancel
          </button>
          <button
            type="button"
            onClick={() => bothPicked && !problem && onApply(from, to)}
            disabled={!bothPicked || problem !== null || unchanged || pending}
            className="rounded-lg bg-brand px-4 py-1.5 text-sm font-semibold text-brand-ink disabled:opacity-50"
          >
            Apply
          </button>
        </div>
      </div>
    </Modal>
  );
}

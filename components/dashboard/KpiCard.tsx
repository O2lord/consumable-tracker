import Link from "next/link";

type Tone = "bad" | "warn" | "ok" | null;

// The figure is plain ink; it only changes colour when the card needs a look (like the staff portal's stat cards).
const VALUE_COLOUR: Record<Exclude<Tone, null>, string> = {
  bad: "text-bad",
  warn: "text-warn",
  ok: "text-ink",
};

export function ProgressBar({ percent, className = "" }: { percent: number; className?: string }) {
  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      className={`h-2 overflow-hidden rounded-full bg-track ${className}`}
    >
      <i className="block h-full rounded-full bg-chart-green" style={{ width: `${percent}%` }} />
    </div>
  );
}

/** Percent change from `previous` to `current`, or null when both are zero (nothing to compare). */
export function percentChange(current: number, previous: number): number | null {
  if (current === 0 && previous === 0) return null;
  if (previous === 0) return 100;
  return Math.round(((current - previous) / previous) * 100);
}

/** The small "+100%" next to a figure: green when up, red when down, grey when flat. */
function Delta({ percent }: { percent: number }) {
  const colour = percent > 0 ? "text-ok" : percent < 0 ? "text-bad" : "text-muted";
  return (
    <span className={`text-xs font-medium ${colour}`}>
      {percent > 0 ? "+" : ""}
      {percent}%
    </span>
  );
}

export function KpiCard({
  title,
  value,
  tone = null,
  progress,
  href,
  linkLabel,
  delta,
}: {
  title: string;
  value: number;
  tone?: Tone;
  /** Percent filled and what it means, e.g. { percent: 58, label: "58% received" }. Left out when there is nothing to measure. */
  progress?: { percent: number; label: string } | null;
  href?: string;
  linkLabel?: string;
  /** Change against the period before, in percent. Left out (or null) when there is nothing to compare. */
  delta?: number | null;
}) {
  return (
    // Each card spans four rows of the dashboard grid and shares them (subgrid), so the title, figure,
    // progress bar and link line up across cards whether or not a card has a bar or link.
    <section className="mb-3 row-span-4 grid min-w-0 grid-rows-subgrid rounded-xl border border-line bg-surface p-4">
      <h2 className="row-start-1 text-sm text-muted">{title}</h2>
      <p className="row-start-2 mt-1 flex items-baseline gap-2">
        <span className={`text-3xl leading-none font-semibold tabular-nums ${VALUE_COLOUR[tone ?? "ok"]}`}>{value}</span>
        {delta == null ? null : <Delta percent={delta} />}
      </p>
      {progress ? (
        <div className="row-start-3 mt-2">
          <ProgressBar percent={progress.percent} />
          <p className="mt-1 text-xs text-muted">{progress.label}</p>
        </div>
      ) : null}
      {href && linkLabel ? (
        <Link href={href} className="row-start-4 mt-2 self-start justify-self-start text-xs font-normal text-brand underline">
          {linkLabel}
        </Link>
      ) : null}
    </section>
  );
}

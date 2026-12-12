import { ChartCard } from "./ChartCard";

const R = 36;
const C = 2 * Math.PI * R;
const COLOURS = [
  "var(--chart-green)",
  "var(--chart-red)",
  "var(--chart-amber)",
  "var(--chart-blue)",
  "var(--chart-green-soft)",
  "var(--muted)",
];

export interface DonutSlice {
  label: string;
  value: number;
}

/**
 * A ring with the key beside it, like the staff portal's "By status" cards: each entry shows its name,
 * then its count and share ("1 · 50%"). Pure SVG, so it renders on the server. Slices with nothing in them are left out.
 */
export function DonutCard({ title, slices, emptyText }: { title: string; slices: DonutSlice[]; emptyText: string }) {
  const shown = slices.filter((s) => s.value > 0);
  const total = shown.reduce((sum, s) => sum + s.value, 0);

  // Where each slice starts along the ring: the total of the slices before it.
  const starts = shown.map((_, i) => shown.slice(0, i).reduce((sum, s) => sum + (s.value / total) * C, 0));
  return (
    <ChartCard title={title}>
      {total === 0 ? (
        <p className="py-10 text-center text-sm text-muted">{emptyText}</p>
      ) : (
        <div className="flex flex-wrap items-center justify-center gap-6 py-2">
          <svg
            role="img"
            aria-label={`${title}: ${shown.map((s) => `${s.value} ${s.label}`).join(", ")}`}
            viewBox="0 0 100 100"
            className="block size-[150px] shrink-0"
          >
            {shown.map((s, i) => {
              const len = (s.value / total) * C;
              return (
                <circle
                  key={s.label}
                  cx={50}
                  cy={50}
                  r={R}
                  fill="none"
                  stroke={COLOURS[i % COLOURS.length]}
                  strokeWidth={20}
                  strokeDasharray={`${len} ${C - len}`}
                  strokeDashoffset={-(starts[i] ?? 0)}
                  transform="rotate(-90 50 50)"
                />
              );
            })}
          </svg>
          <ul className="flex min-w-[130px] flex-col gap-3">
            {shown.map((s, i) => (
              <li key={s.label} className="flex items-start gap-2">
                <span aria-hidden className="mt-1 inline-block size-2.5 shrink-0 rounded-[3px]" style={{ background: COLOURS[i % COLOURS.length] }} />
                <span>
                  <span className="block text-sm font-medium text-ink">{s.label}</span>
                  <span className="block text-xs text-muted tabular-nums">
                    {s.value} · {Math.round((s.value / total) * 100)}%
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </ChartCard>
  );
}

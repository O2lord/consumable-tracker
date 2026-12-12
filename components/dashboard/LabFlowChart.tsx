import { dayLabel } from "@/lib/dashboard";
import type { LabDayCounts } from "@/server/services/lab-dashboard.service";
import { ChartCard, Legend } from "./ChartCard";

const W = 700;
const H = 220;
const PAD = { left: 28, right: 16, top: 14, bottom: 30 };
const SERIES = [
  { key: "issued", label: "Issued", color: "var(--chart-green)" },
  { key: "collected", label: "Collected", color: "var(--chart-blue)" },
  { key: "tested", label: "Tests done", color: "var(--chart-amber)" },
] as const;

type Point = [number, number];

/** A smooth line through the points (Catmull-Rom turned into curves), kept between the top and bottom of the plot so it never dips below zero. */
function smoothPath(points: Point[], top: number, bottom: number): string {
  const first = points[0];
  if (!first) return "";
  const clamp = (y: number) => Math.min(bottom, Math.max(top, y));
  let d = `M${first[0]},${first[1]}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] ?? points[i]!;
    const p1 = points[i]!;
    const p2 = points[i + 1]!;
    const p3 = points[i + 2] ?? p2;
    const c1y = clamp(p1[1] + (p2[1] - p0[1]) / 6);
    const c2y = clamp(p2[1] - (p3[1] - p1[1]) / 6);
    d += ` C${p1[0] + (p2[0] - p0[0]) / 6},${c1y} ${p2[0] - (p3[0] - p1[0]) / 6},${c2y} ${p2[0]},${p2[1]}`;
  }
  return d;
}

/** Whole-number gridlines from 0 up to the top of the chart: every step of 1 when small, four steps otherwise. */
function yTicks(max: number): number[] {
  const step = max <= 4 ? 1 : Math.ceil(max / 4);
  const count = max <= 4 ? max : 4;
  return Array.from({ length: count + 1 }, (_, i) => i * step);
}

/** Issued, collected and tests done per day as three smooth lines with a dot on each day, like the portal's daily chart. Pure SVG, so it renders on the server with no script. */
export function LabFlowChart({ days }: { days: LabDayCounts[] }) {
  const max = Math.max(1, ...days.flatMap((d) => SERIES.map((s) => d[s.key])));
  const ticks = yTicks(max);
  const topValue = ticks[ticks.length - 1] ?? 1;
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const yOf = (v: number) => PAD.top + plotH - (v / topValue) * plotH;
  const xOf = (i: number) => PAD.left + (days.length === 1 ? plotW / 2 : (i / (days.length - 1)) * plotW);
  const totals = SERIES.map((s) => ({ ...s, total: days.reduce((sum, d) => sum + d[s.key], 0) }));
  // Long ranges: name only some days under the axis and draw smaller dots.
  const labelEvery = Math.max(1, Math.ceil(days.length / 10));
  const dotR = days.length > 31 ? 2 : days.length > 14 ? 3 : 4;

  return (
    <ChartCard title={`Issued, collected and tests done (daily, ${days.length} ${days.length === 1 ? "day" : "days"})`}>
      <svg
        role="img"
        aria-label={totals.map((t) => `${t.label} ${t.total}`).join(", ") + ` over ${days.length} ${days.length === 1 ? "day" : "days"}`}
        viewBox={`0 0 ${W} ${H}`}
        className="block h-auto w-full"
      >
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={W - PAD.right} y1={yOf(t)} y2={yOf(t)} stroke="var(--line)" strokeWidth={1} />
            <text x={PAD.left - 8} y={yOf(t) + 3.5} textAnchor="end" fontSize={11} fill="var(--muted)">
              {t}
            </text>
          </g>
        ))}
        {days.map((d, i) =>
          i % labelEvery === 0 ? (
            <text key={d.day} x={xOf(i)} y={H - 8} textAnchor="middle" fontSize={11} fill="var(--muted)">
              {dayLabel(d.day, days.length)}
            </text>
          ) : null,
        )}
        {SERIES.map((s) => {
          const points: Point[] = days.map((d, i) => [xOf(i), yOf(d[s.key])]);
          return (
            <g key={s.key}>
              <path d={smoothPath(points, PAD.top, PAD.top + plotH)} fill="none" stroke={s.color} strokeWidth={2.5} strokeLinecap="round" />
              {days.map((d, i) => (
                <circle key={d.day} cx={xOf(i)} cy={yOf(d[s.key])} r={dotR} fill={s.color} stroke="var(--surface)" strokeWidth={1.5}>
                  <title>{`${d.day}: ${d[s.key]} ${s.label.toLowerCase()}`}</title>
                </circle>
              ))}
            </g>
          );
        })}
      </svg>
      <Legend items={totals.map((t) => ({ label: `${t.label} ${t.total}`, color: t.color }))} />
    </ChartCard>
  );
}

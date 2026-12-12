"use client";

import { useState, type ReactNode } from "react";
import { Dropdown } from "@/components/ui/Dropdown";
import { Modal } from "@/components/ui/Modal";
import { levelTone, type LevelTone } from "@/lib/dashboard";
import { pieceEquivalent } from "@/lib/pack-size";
import { formatQuantity } from "@/lib/units";
import type { ItemScope, QuantityUnit } from "@/lib/dashboard-prefs";
import type { DashboardInsights } from "@/server/services/dashboard.service";

const R = 40;
const C = 2 * Math.PI * R;
const ALL = "all";
/** How many items the card itself lists; the rest are behind "View all". */
const SHOWN = 5;

type HealthItem = DashboardInsights["health"]["items"][number];

/** "40 packs on hand" or "4,000 pieces on hand": what an item with no reorder level holds. */
function holdText(i: HealthItem, unit: QuantityUnit): string {
  const pieces = pieceEquivalent(i.onHand, i.unit, i.packSize);
  if (pieces === null) return `${formatQuantity(i.onHand)} on hand`;
  return unit === "pieces" ? `${pieces.toLocaleString("en-GB")} pieces on hand` : `${i.onHand} packs on hand`;
}

/**
 * "40 on hand, reorder at 10" in packs, or "4,000 pieces on hand, reorder at 1,000 pieces" in pieces. Only items counted
 * in packs change; everything else reads as it is.
 */
function stockText(i: HealthItem, unit: QuantityUnit): string {
  if (i.reorderLevel <= 0) return holdText(i, unit);
  const onHandPieces = pieceEquivalent(i.onHand, i.unit, i.packSize);
  const reorderPieces = pieceEquivalent(i.reorderLevel, i.unit, i.packSize);
  if (onHandPieces === null || reorderPieces === null) return `${formatQuantity(i.onHand)} on hand, reorder at ${formatQuantity(i.reorderLevel)}`;
  if (unit === "pieces") {
    return `${onHandPieces.toLocaleString("en-GB")} pieces on hand (${i.onHand} packs), reorder at ${reorderPieces.toLocaleString("en-GB")} pieces`;
  }
  return `${i.onHand} packs on hand (${onHandPieces.toLocaleString("en-GB")} pieces), reorder at ${i.reorderLevel} packs`;
}

// Lighter than the page's status colours so they stay readable on the dark green card.
const TONE: Record<LevelTone, string> = { bad: "#ff8a73", warn: "#f2c14e", ok: "#9fe0b8" };
// The same three on the pop-up's white background.
const POPUP_TONE: Record<LevelTone, string> = { bad: "var(--chart-red)", warn: "var(--chart-amber)", ok: "var(--chart-green)" };

/**
 * Dark hero card: share of items at or above reorder level, plus a bar for the lowest items (the rest are behind
 * "View all"). The items are what the location holds, or has held. It follows the location the person is working at;
 * only the all-locations overview offers a location picker, because a full store hides a lab that has run out.
 */
export function StockHealthCard({
  health,
  scope = "bottles",
  unit = "packs",
  settings,
  pickLocation = false,
  locationName,
}: {
  health: DashboardInsights["health"];
  scope?: ItemScope;
  unit?: QuantityUnit;
  settings?: ReactNode;
  /** Shows the location dropdown (the all-locations overview). Off on a location's own dashboard, which has its own heading. */
  pickLocation?: boolean;
  /** The location this card is for when it is not picking one, for the line under the figure and the pop-up title. */
  locationName?: string;
}) {
  const [where, setWhere] = useState(ALL);
  const [open, setOpen] = useState(false);
  const location = pickLocation ? health.byLocation.find((l) => l.locationId === where) : undefined;
  const view = location ?? health;
  const { items, belowReorder, healthyPercent, inStore } = view;
  const percent = healthyPercent ?? 0;
  const placeName = location?.locationName ?? locationName;

  const options = [
    { value: ALL, label: "All locations" },
    ...health.byLocation.map((l) => ({ value: l.locationId, label: l.locationName })),
  ];

  return (
    <section
      className="min-w-0 rounded-xl p-4"
      style={{ background: "var(--hero)", color: "var(--hero-ink)" }}
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-[12.5px] font-medium" style={{ color: "var(--hero-muted)" }}>
          Stock health
        </h2>
        <div className="flex items-center gap-2">
          {pickLocation && health.byLocation.length > 0 ? (
            <Dropdown ariaLabel="Location" options={options} value={where} onChange={setWhere} />
          ) : null}
          {settings}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3.5">
        <svg
          role="img"
          aria-label={healthyPercent === null ? "No items have a reorder level" : `${percent}% of items at or above reorder level`}
          viewBox="0 0 100 100"
          className="block size-[120px] shrink-0"
        >
          <circle cx={50} cy={50} r={R} fill="none" stroke="rgba(255,255,255,.2)" strokeWidth={12} />
          {healthyPercent !== null && percent > 0 ? (
            <circle
              cx={50}
              cy={50}
              r={R}
              fill="none"
              stroke={TONE.ok}
              strokeWidth={12}
              strokeLinecap="round"
              strokeDasharray={`${(percent / 100) * C} ${C}`}
              transform="rotate(-90 50 50)"
            />
          ) : null}
          <text x={50} y={57} textAnchor="middle" fontSize={22} fontWeight={700} fill="#fff">
            {healthyPercent === null ? "n/a" : `${percent}%`}
          </text>
        </svg>

        <div className="min-w-[120px] flex-1">
          <p className="mb-1.5 text-3xl leading-none font-medium tabular-nums">{inStore}</p>
          <p className="text-xs" style={{ color: "var(--hero-muted)" }}>
            {scope === "bottles" ? "bottles" : scope === "bulk" ? "bulk units" : "items"} in store{placeName ? ` at ${placeName}` : ""}.{" "}
            {healthyPercent === null
              ? "Set a reorder level on an item type to see its stock health."
              : belowReorder === 0
                ? "Every item is at or above its reorder level."
                : `${belowReorder} ${belowReorder === 1 ? "item" : "items"} below reorder level.`}
          </p>
        </div>
      </div>

      {items.length === 0 ? (
        <p className="mt-3 text-xs" style={{ color: "var(--hero-muted)" }}>
          {placeName ? `${placeName} has not held any items yet.` : "No items held yet."}
        </p>
      ) : null}

      {items.slice(0, SHOWN).map((i) => (
        <div key={i.itemName}>
          <div className="mt-2.5 mb-1 flex justify-between gap-2 text-xs">
            <span>{i.itemName}</span>
            {i.reorderLevel > 0 ? (
              <b className="tabular-nums" title={stockText(i, unit)}>
                {i.level}%
              </b>
            ) : (
              <span className="tabular-nums" style={{ color: "var(--hero-muted)" }}>
                {holdText(i, unit)}
              </span>
            )}
          </div>
          {i.reorderLevel > 0 ? (
            <div
              role="progressbar"
              aria-label={`${i.itemName} stock level`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={i.level}
              aria-valuetext={stockText(i, unit)}
              className="h-2 overflow-hidden rounded-full bg-white/20"
            >
              <i className="block h-full rounded-full" style={{ width: `${i.level}%`, background: TONE[levelTone(i.level)] }} />
            </div>
          ) : null}
        </div>
      ))}

      {items.length > SHOWN ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="mt-3 text-xs font-medium underline underline-offset-2 hover:opacity-80"
          style={{ color: "var(--hero-ink)" }}
        >
          View all {items.length} items
        </button>
      ) : null}

      {open ? (
        <Modal title={`Stock${placeName ? ` at ${placeName}` : " at all locations"}`} onClose={() => setOpen(false)}>
          <div className="flex flex-col gap-4 p-5">
            <p className="text-sm text-muted">
              {items.length} {items.length === 1 ? "item" : "items"}, lowest first. A bar shows how full an item is, with its reorder level at the
              halfway mark. Items with no reorder level are listed last.
            </p>
            <ul className="flex flex-col divide-y divide-line">
              {items.map((i) => (
                <li key={i.itemName} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="font-medium">{i.itemName}</span>
                    {i.reorderLevel > 0 ? (
                      <b className="tabular-nums">{i.level}%</b>
                    ) : (
                      <span className="text-xs text-muted">No reorder level</span>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-muted">{stockText(i, unit)}</p>
                  {i.reorderLevel > 0 ? (
                    <div
                      role="progressbar"
                      aria-label={`${i.itemName} stock level`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={i.level}
                      aria-valuetext={stockText(i, unit)}
                      className="mt-2 h-2 overflow-hidden rounded-full bg-track"
                    >
                      <i className="block h-full rounded-full" style={{ width: `${i.level}%`, background: POPUP_TONE[levelTone(i.level)] }} />
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        </Modal>
      ) : null}
    </section>
  );
}

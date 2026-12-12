"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { ExportDetails } from "@/components/ui/ExportDetails";
import { inputClass } from "@/components/ui/styles";
import { itemKey, StockTable, type StockEntry } from "./BulkStock";

type Chip = "low" | "expiring" | "cold";

const CHIPS: { id: Chip; label: string }[] = [
  { id: "low", label: "Low" },
  { id: "expiring", label: "Expiring" },
  { id: "cold", label: "Cold storage" },
];

/** A figure that needs a look turns amber, like the dashboard cards; zero stays plain ink. */
function Tile({ label, value, warn }: { label: string; value: number; warn?: boolean }) {
  return (
    <section className="min-w-0 rounded-xl border border-line bg-surface p-4">
      <h2 className="text-sm text-muted">{label}</h2>
      <p className={`mt-1 text-3xl leading-none font-semibold tabular-nums ${warn && value > 0 ? "text-warn" : "text-ink"}`}>{value}</p>
    </section>
  );
}

/**
 * The Stock tab: four summary tiles (items, low, expiring, cold storage), a search box with one chip per filter, and the
 * table. Nothing is paged: the search and chips only leave fewer lines, and Export reads what is on screen. The tiles
 * always count the whole location, so they do not change while someone searches. A chip shows the items that have that
 * flag; with several chips on, an item shows if it has any of them.
 */
export function StockView({ entries, locationName }: { entries: StockEntry[]; locationName: string }) {
  const [query, setQuery] = useState("");
  const [on, setOn] = useState<Chip[]>([]);
  // The spot beside the page title, where Export goes. It is on the page, not in this tab, so the Stock count tab keeps its own Export.
  const titleSlot = useSyncExternalStore(
    () => () => {},
    () => document.getElementById("stock-title-actions"),
    () => null,
  );

  const totals = useMemo(() => {
    // One count per item (a bulk item has a line per batch), so a flag on two batches still counts the item once.
    const all = new Set<string>();
    const low = new Set<string>();
    const expiring = new Set<string>();
    const cold = new Set<string>();
    for (const e of entries) {
      const k = itemKey(e);
      all.add(k);
      if (e.flags.low) low.add(k);
      if (e.flags.expiring) expiring.add(k);
      if (e.flags.cold) cold.add(k);
    }
    return { items: all.size, low: low.size, expiring: expiring.size, cold: cold.size };
  }, [entries]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter((e) => {
      if (q && !`${e.row.itemName} ${e.row.itemCode}`.toLowerCase().includes(q)) return false;
      return on.length === 0 || on.some((c) => e.flags[c]);
    });
  }, [entries, query, on]);

  const toggle = (c: Chip) => setOn((cur) => (cur.includes(c) ? cur.filter((x) => x !== c) : [...cur, c]));
  const filtering = query.trim() !== "" || on.length > 0;

  return (
    <div className="flex flex-col gap-4">
      {/* What the PDF and Excel say above the table, including the search and chips that were on. */}
      <ExportDetails
        title="Stock"
        details={[
          { label: "Location", value: locationName },
          { label: "Items held", value: String(totals.items) },
          { label: "Low on stock", value: String(totals.low) },
          { label: "Expiring soon", value: String(totals.expiring) },
          { label: "Cold storage", value: String(totals.cold) },
          ...(query.trim() ? [{ label: "Search", value: query.trim() }] : []),
          ...(on.length ? [{ label: "Showing", value: CHIPS.filter((c) => on.includes(c.id)).map((c) => c.label).join(", ") }] : []),
        ]}
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label="Items held" value={totals.items} />
        <Tile label="Low on stock" value={totals.low} warn />
        <Tile label="Expiring soon" value={totals.expiring} warn />
        <Tile label="Cold storage" value={totals.cold} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search items"
          aria-label="Search items"
          className={`${inputClass} h-[42px] w-full max-w-xs sm:w-72`}
        />
        <div role="group" aria-label="Show only" className="flex flex-wrap gap-2">
          {CHIPS.map((c) => {
            const pressed = on.includes(c.id);
            return (
              <button
                key={c.id}
                type="button"
                aria-pressed={pressed}
                onClick={() => toggle(c.id)}
                className={`h-[42px] rounded-full border px-4 text-sm font-medium text-ink ${
                  pressed ? "border-brand bg-brand-soft" : "border-line bg-surface hover:bg-brand-soft"
                }`}
              >
                {c.label}
              </button>
            );
          })}
        </div>
      </div>
      {/* The page-level Export button lands beside the title and stays (greyed out) when a filter leaves no lines. */}
      {titleSlot ? createPortal(<div data-export-slot="always" className="contents" />, titleSlot) : null}

      <StockTable entries={shown} emptyText={filtering ? "No items match." : "Nothing is held here."} />
    </div>
  );
}

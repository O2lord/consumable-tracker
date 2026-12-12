import Link from "next/link";
import { PackEquivalent } from "@/components/ui/PackEquivalent";
import { Tag } from "@/components/ui/Tag";
import { tableClass, tdClass, thClass } from "@/components/ui/styles";
import { isPackUnit, isPieceUnit } from "@/lib/pack-size";
import type { StockFlags } from "@/lib/stock-flags";
import { formatQuantity } from "@/lib/units";
import type { getLocationStock } from "@/server/services/stock.service";

type Stock = Awaited<ReturnType<typeof getLocationStock>>;
type BulkRow = Stock["quantity"][number];
type SerialRow = Stock["serial"][number];

/**
 * One line of the stock table: a bulk item (counted in packs, pieces or its own unit) or a serialized item (opens its page).
 * `flags` say whether the line is low, expiring or kept cold; the Status column and the filter chips read them.
 */
export type StockEntry = ({ kind: "bulk"; row: BulkRow } | { kind: "serial"; row: SerialRow }) & { flags: StockFlags };

/** One key per item (a bulk item has a line per batch), so the summary tiles count items and not lines. */
export const itemKey = (e: StockEntry) => `${e.kind}:${e.row.itemCode}`;

const num = (n: number) => formatQuantity(n);
const plural = (n: number, one: string, many: string) => `${num(n)} ${n === 1 ? one : many}`;

/** "1 roll", "3 rolls", "2 boxes": the item's own unit, for items that are neither packs nor pieces. */
function otherText(n: number, unit: string): string {
  const word = (unit ?? "").trim().toLowerCase() || "unit";
  const many = /(s|x|ch|sh)$/.test(word) ? `${word}es` : `${word}s`;
  return `${num(n)} ${n === 1 ? word : many}`;
}

/** One line in a cell ("6 packs", "12 pieces"). `packs` adds the small "i" that shows the piece count. */
interface Line {
  text: string;
  packs?: { quantity: number; unit: string; packSize: number };
}

/**
 * What a line holds, said the way it is kept, as a short stack: the main figure first, then anything smaller under it
 * ("6 packs" over "12 pieces"). Sealed packs, loose pieces and any other unit are never added into one number.
 * A pack item says packs (and pieces once a pack is opened), a piece item says pieces, and anything else (roll, box,
 * litre) says its own unit. A serialized item says cartons, packs and loose bottles; what was issued of it is counted in bottles.
 */
function figures(e: StockEntry): { shelf: Line[]; used: Line[] } {
  if (e.kind === "serial") {
    const c = e.row.contents;
    const shelf: Line[] = [];
    if (c.cartons > 0) shelf.push({ text: plural(c.cartons, "carton", "cartons") });
    if (c.packs > 0) shelf.push({ text: plural(c.packs, "pack", "packs") });
    if (c.bottles > 0) shelf.push({ text: plural(c.bottles, "bottle", "bottles") });
    return { shelf, used: e.row.issued > 0 ? [{ text: plural(e.row.issued, "bottle", "bottles") }] : [] };
  }
  const r = e.row;
  const outOf = r.issuedOut + r.usedOut;
  const piecesOut = r.issuedPieces + r.usedPieces;
  const pieces = (n: number): Line[] => (n > 0 ? [{ text: plural(n, "piece", "pieces") }] : []);
  if (isPieceUnit(r.unit)) {
    return { shelf: pieces(r.onHand + r.loose), used: pieces(outOf + piecesOut) };
  }
  if (isPackUnit(r.unit)) {
    const packs = (n: number): Line[] => (n > 0 ? [{ text: plural(n, "pack", "packs"), packs: { quantity: n, unit: r.unit, packSize: r.packSize } }] : []);
    return { shelf: [...packs(r.onHand), ...pieces(r.loose)], used: [...packs(outOf), ...pieces(piecesOut)] };
  }
  const own = (n: number): Line[] => (n > 0 ? [{ text: otherText(n, r.unit) }] : []);
  return { shelf: [...own(r.onHand), ...pieces(r.loose)], used: [...own(outOf), ...pieces(piecesOut)] };
}

const dash = <span className="text-muted">-</span>;

/** A cell's figures: the first line in full ink, the rest smaller and muted underneath. */
function Stack({ lines }: { lines: Line[] }) {
  if (lines.length === 0) return dash;
  return (
    <div className="flex flex-col">
      {lines.map((l, i) => (
        <span key={l.text} className={i === 0 ? undefined : "text-muted"}>
          {l.text}
          {l.packs ? <PackEquivalent {...l.packs} /> : null}
        </span>
      ))}
    </div>
  );
}

/** What is worth knowing about a line: Expired / Expiring, Low, Cold storage, or just In stock. Separated by spaces so an export reads them apart. */
function StatusTags({ flags }: { flags: StockFlags }) {
  const tags: React.ReactNode[] = [];
  if (flags.expired) tags.push(<Tag key="expired" tone="bad">Expired</Tag>);
  else if (flags.expiring) tags.push(<Tag key="expiring" tone="warn">Expiring</Tag>);
  if (flags.low) tags.push(<Tag key="low" tone="warn">Low</Tag>);
  if (flags.cold) tags.push(<Tag key="cold" tone="brand">Cold storage</Tag>);
  if (tags.length === 0) tags.push(<Tag key="ok" tone="ok">In stock</Tag>);
  return (
    <div className="flex flex-wrap gap-1.5">
      {tags.flatMap((t, i) => (i === 0 ? [t] : [" ", t]))}
    </div>
  );
}

/**
 * Everything the location holds, serialized and bulk items together: #, Item, On the shelf, Used and Status. The figures
 * in On the shelf and Used are stacked in one cell each. Every line is shown (no pages), so a search or filter above it
 * simply leaves fewer lines and Export reads what is on screen.
 */
export function StockTable({ entries, emptyText = "None." }: { entries: StockEntry[]; emptyText?: string }) {
  return (
    <section className="overflow-x-auto rounded-xl border border-line bg-surface px-2 py-1">
      <table className={tableClass}>
        <thead>
          <tr>
            <th className={`${thClass} w-12`}>#</th>
            <th className={thClass}>Item</th>
            <th className={thClass}>On the shelf</th>
            <th className={thClass}>Used</th>
            <th className={thClass}>Status</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((e, i) => {
            const { shelf, used } = figures(e);
            return (
              <tr key={e.kind === "serial" ? `s-${e.row.itemCode}` : `b-${e.row.batchCode}`} className={e.kind === "serial" ? "relative hover:bg-black/[0.03]" : undefined}>
                <td className={`${tdClass} text-muted`}>{i + 1}</td>
                <td className={tdClass}>
                  {e.kind === "serial" ? (
                    <Link href={`/store/stock/${encodeURIComponent(e.row.itemCode)}`} className="underline after:absolute after:inset-0 after:content-['']">
                      {e.row.itemName}
                    </Link>
                  ) : (
                    e.row.itemName
                  )}
                </td>
                <td className={tdClass}>
                  <Stack lines={shelf} />
                </td>
                <td className={tdClass}>
                  <Stack lines={used} />
                </td>
                <td className={tdClass}>
                  <StatusTags flags={e.flags} />
                </td>
              </tr>
            );
          })}
          {entries.length === 0 ? (
            <tr>
              <td className={tdClass} colSpan={5}>
                {emptyText}
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>
    </section>
  );
}

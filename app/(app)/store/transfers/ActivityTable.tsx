import Link from "next/link";
import { formatQuantity } from "@/lib/units";
import type { ActivityItem } from "@/server/services/transfer-activity.service";
import { REQUEST_STATUS_LABEL } from "@/types/requests";
import { Tag } from "@/components/ui/Tag";
import { ClickableRow } from "@/components/ui/ClickableRow";
import { TransferRoute, TransferStatusPill } from "@/components/ui/TransferMeta";
import { linkButtonClass, tableClass, tdClass as baseTdClass, thClass } from "@/components/ui/styles";
import { STATUS_TONE } from "../requests/status";

// Cells are centred vertically so the text lines up with the status pill and the "Continue scanning" button.
const tdClass = baseTdClass.replace("align-top", "align-middle");

/** Whole units and loose pieces cannot be added together, so a total shows them side by side: "2 + 10 pieces". */
function withPieces(units: number, pieces: number): string {
  if (pieces === 0) return String(units);
  const label = `${pieces.toLocaleString("en-GB")} ${pieces === 1 ? "piece" : "pieces"}`;
  return units > 0 ? `${units} + ${label}` : label;
}

/**
 * Cartons sent whole read as cartons, with their bottles beside them: "1 carton (1,000 bottles)". Bottles that went outside
 * a whole carton follow: "1 carton (1,000 bottles), 20 bottles".
 */
function transferItems(serialCount: number, cartonCount: number, cartonBottles: number, bulk: number, pieces: number): string {
  const bottle = (n: number) => `${n.toLocaleString("en-GB")} bottle${n === 1 ? "" : "s"}`;
  const looseBottles = serialCount - cartonBottles;
  const parts = [
    cartonCount ? `${cartonCount} carton${cartonCount === 1 ? "" : "s"} (${bottle(cartonBottles)})` : "",
    looseBottles > 0 ? bottle(looseBottles) : "",
    bulk ? `${formatQuantity(bulk)} bulk` : "",
    pieces ? `${pieces.toLocaleString("en-GB")} ${pieces === 1 ? "piece" : "pieces"}` : "",
  ].filter(Boolean);
  return parts.join(", ") || "-";
}

const OPENABLE_BY_RECEIVER = new Set(["RECEIVING", "RECEIVED", "RECEIVED_WITH_DISCREPANCY", "DISCREPANCY_RESOLVED"]);

/**
 * One table for requests and transfers, newest first. A request links to its own page and a transfer to its own, and a
 * transfer made for a request names it underneath, so the two read as one trail even though a request can be filled by
 * several transfers.
 */
export function ActivityTable({
  items,
  canOpen,
  canDispatch,
  emptyText,
}: {
  items: ActivityItem[];
  /** May open a transfer's page (view_transfers or dispatch). */
  canOpen: boolean;
  /** May carry on building a draft (dispatch). */
  canDispatch: boolean;
  emptyText: string;
}) {
  return (
    <table className={tableClass}>
      <thead>
        <tr>
          <th className={thClass}>Reference</th>
          <th className={thClass}>Type</th>
          <th className={thClass}>Route</th>
          <th className={thClass}>Items</th>
          <th className={thClass}>Stage</th>
          <th className={thClass}>Date</th>
          <th className={`${thClass} text-right`}>
            <span className="sr-only">Open</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {items.map((item) => {
          if (item.kind === "request") {
            const r = item.row;
            return (
              <ClickableRow key={`request-${r.id}`} href={`/store/requests/${r.code}`}>
                <td className={tdClass}>
                  <Link href={`/store/requests/${r.code}`} className="font-mono text-[13px]">
                    {r.code}
                  </Link>
                </td>
                <td className={tdClass}>Request</td>
                <td className={tdClass}>
                  <TransferRoute from={r.requestingName} to={r.storeName} />
                </td>
                <td className={tdClass}>{withPieces(r.requestedTotal, r.requestedPieces)}</td>
                <td className={tdClass}>
                  <Tag tone={STATUS_TONE[r.status] ?? "brand"}>{REQUEST_STATUS_LABEL[r.status] ?? r.status}</Tag>
                </td>
                <td className={`${tdClass} text-muted`}>{r.createdAt.toLocaleDateString("en-GB")}</td>
                <td className={tdClass} />
              </ClickableRow>
            );
          }

          const t = item.row;
          const href = canOpen
            ? `/store/transfers/${t.code}`
            : OPENABLE_BY_RECEIVER.has(t.status)
              ? `/store/receive/${t.code}`
              : null;
          return (
            <ClickableRow key={`transfer-${t.id}`} href={href}>
              <td className={tdClass}>
                {href ? (
                  <Link href={href} className="font-mono text-[13px]">
                    {t.code}
                  </Link>
                ) : (
                  // A transfer that is on its way opens when its slip is scanned, so it has no page to link to yet.
                  <span className="font-mono text-[13px]">{t.code}</span>
                )}
                {t.requestCode ? (
                  <div className="text-xs text-muted">
                    for{" "}
                    <Link href={`/store/requests/${t.requestCode}`} className="font-mono underline">
                      {t.requestCode}
                    </Link>
                  </div>
                ) : null}
              </td>
              <td className={tdClass}>Transfer</td>
              <td className={tdClass}>
                <TransferRoute from={t.fromName} to={t.toName} />
              </td>
              <td className={tdClass}>{transferItems(t.serialCount, t.cartonCount, t.cartonBottles, t.quantityTotal, t.pieceTotal)}</td>
              <td className={tdClass}>
                <TransferStatusPill status={t.status} />
              </td>
              <td className={`${tdClass} text-muted`}>{t.createdAt.toLocaleDateString("en-GB")}</td>
              <td className={`${tdClass} text-right`}>
                {canDispatch && t.status === "DRAFT" ? (
                  <Link href={`/store/transfers/${t.code}`} className={linkButtonClass}>
                    Continue scanning
                  </Link>
                ) : null}
              </td>
            </ClickableRow>
          );
        })}
        {items.length === 0 ? (
          <tr>
            <td className={tdClass} colSpan={7}>
              {emptyText}
            </td>
          </tr>
        ) : null}
      </tbody>
    </table>
  );
}

import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAnyPermission } from "@/server/auth/session";
import { can } from "@/server/auth/permissions";
import { formatQuantity } from "@/lib/units";
import {
  getTransferDetail,
  listRecentCarriers,
  listTransferContainers,
  type TransferContainerRow,
  type TransferDetail,
} from "@/server/services/transfer.service";
import { ActionForm } from "@/components/forms/ActionForm";
import { ColdStorageTag } from "@/components/ui/ColdStorageTag";
import { ExportDetails } from "@/components/ui/ExportDetails";
import { PackEquivalent } from "@/components/ui/PackEquivalent";
import { TransferRoute, TransferStatusPill } from "@/components/ui/TransferMeta";
import {
  linkButtonClass,
  monoChipClass,
  pageSubtitleClass,
  panelClass,
  tableClass,
  tdClass,
} from "@/components/ui/styles";
import { Tabs } from "@/components/ui/Tabs";
import { TRANSFER_STATUS_LABEL } from "@/types/transfers";
import { ConfirmDispatchBar } from "./ConfirmDispatchBar";
import { DraftBuilder } from "./DraftBuilder";
import { cancelTransferAction, removeAllItemsAction, removeContainerAction, removeItemAction } from "./actions";

export const metadata = { title: "Transfer" };

const SERIAL_ROWS_SHOWN = 300;

/** Small uppercase column headings, as in the transfer design. */
const headClass =
  "border-b border-line px-2.5 py-2 text-xs font-semibold uppercase tracking-wider text-side-title";

/** A bulk quantity: "10 pieces" when the line is counted in loose pieces, else the number with its pack equivalent. */
function BulkAmount({ value, item }: { value: number; item: TransferDetail["quantityItems"][number] }) {
  if (item.inPieces) {
    return (
      <>
        {value.toLocaleString("en-GB")}
        <span className="ml-1 text-xs text-muted">{value === 1 ? "piece" : "pieces"}</span>
      </>
    );
  }
  return (
    <>
      {formatQuantity(value)}
      <PackEquivalent quantity={value} unit={item.unit} packSize={item.packSize} />
    </>
  );
}

function serialStatus(i: TransferDetail["serialItems"][number], draft: boolean): string {
  if (draft) return "On draft";
  if (i.resolution === "FOUND") return "Missing, then found";
  if (i.resolution === "WRITTEN_OFF") return "Missing, written off";
  if (i.received) return "Received";
  if (i.missing > 0) return "Missing";
  return "In transit";
}

/** How a whole carton or pack of bottles stands: on the draft, in transit, received (or part of it). */
function containerStatus(c: TransferContainerRow, draft: boolean): string {
  if (draft) return "On draft";
  if (c.received >= c.bottles) return "Received";
  if (c.missing > 0) return c.missing >= c.bottles ? "Missing" : `${c.missing.toLocaleString("en-GB")} missing`;
  if (c.received > 0) return `${c.received.toLocaleString("en-GB")} of ${c.bottles.toLocaleString("en-GB")} received`;
  return "In transit";
}

/** One label-over-value pair in the timeline card. */
function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="text-[13px] text-muted">
      {label}
      <b className="mt-0.5 block text-sm font-semibold text-ink">{children}</b>
    </div>
  );
}

export default async function TransferPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const session = await requireAnyPermission("view_transfers", "dispatch");
  // Viewing is open to view_transfers; building, removing items and dispatching need dispatch (the actions check it too).
  const mayEdit = can(session.role, "dispatch");
  const mayCancel = mayEdit && can(session.role, "cancel_transfer");
  const detail = await getTransferDetail(decodeURIComponent(code));
  if (!detail) notFound();

  const { transfer: t, serialItems, quantityItems, totals } = detail;
  const draft = t.status === "DRAFT";
  // Bottles that went in a whole carton or pack are shown as that carton or pack. Only bottles that went on their
  // own are listed one by one.
  const containers = await listTransferContainers(t.id);
  const looseIds = new Set(containers.looseItemIds);
  const looseItems = serialItems.filter((i) => looseIds.has(i.itemId));
  const labelCount = containers.cartons.length + containers.packs.length + looseItems.length;
  const hasContainers = containers.cartons.length + containers.packs.length > 0;
  // A draft can be changed only by someone who may dispatch; everyone else sees it read-only.
  const editing = draft && mayEdit;
  const recentCarriers = editing ? await listRecentCarriers() : [];
  const hasSlip = t.status !== "DRAFT" && t.status !== "CANCELLED";
  // Open on the tab with more in it (the same numbers the tab labels show), so a bottles-only transfer does not open
  // on an empty list. A tie, or an empty transfer, opens on bulk.
  const bulkCount = totals.quantityTotal + totals.pieceTotal;
  const firstTab = totals.serialCount > bulkCount ? "bottles" : "bulk";

  // How the bottles stand once the receipt has closed. "Received" is what was scanned at the door; a bottle that turned
  // up later through Resolve is counted as found, so a transfer with found bottles does not read as if nothing arrived.
  const bottlesFound = serialItems.filter((i) => i.resolution === "FOUND").length;
  const bottlesWrittenOff = serialItems.filter((i) => i.resolution === "WRITTEN_OFF").length;
  const bottlesStillMissing = serialItems.filter((i) => i.missing > 0 && !i.resolution).length;
  const bottleBreakdown = [
    `${totals.serialReceived.toLocaleString("en-GB")} received`,
    bottlesFound > 0 ? `${bottlesFound.toLocaleString("en-GB")} found later` : null,
    bottlesWrittenOff > 0 ? `${bottlesWrittenOff.toLocaleString("en-GB")} written off` : null,
    bottlesStillMissing > 0 ? `${bottlesStillMissing.toLocaleString("en-GB")} still missing` : null,
  ]
    .filter(Boolean)
    .join(", ");

  // Same rule as the slip: name only the level one step above what was sent. Bottles from a pack -> the pack's
  // part, packs from a carton -> the carton's part, whole cartons -> the batch's part. Lowest level with parts wins.
  const packParts = detail.containerParts.filter((p) => p.level === "pack");
  const cartonParts = detail.containerParts.filter((p) => p.level === "carton");
  const shownParts =
    packParts.length > 0
      ? packParts.map((p) => ({ code: p.code, letter: p.letter }))
      : cartonParts.length > 0
        ? cartonParts.map((p) => ({ code: p.code, letter: p.letter }))
        : detail.parts.map((p) => ({ code: p.batchCode, letter: p.letter }));

  // What the Export button prints above the table: the code and route sit in the title row, so this holds only the
  // rest, in the same order as the timeline card on the page, four to a row. The status leads, so a transfer that was
  // received with a discrepancy says so on the printout too, not only in the pill on the page.
  const exportDetails: { label: string; value: string }[] = [
    { label: "Status", value: TRANSFER_STATUS_LABEL[t.status] ?? t.status },
    { label: "Started by", value: detail.createdByName },
    ...(t.dispatchedAt ? [{ label: "Dispatched", value: t.dispatchedAt.toLocaleString("en-GB") }] : []),
    ...(t.dispatchedAt ? [{ label: "Carried by", value: t.carriedByName ?? "Not recorded" }] : []),
    ...(detail.receiptStartedByName ? [{ label: "Received by", value: detail.receiptStartedByName }] : []),
    ...(detail.receiptClosedByName && t.receiptClosedAt
      ? [{ label: "Receipt closed", value: t.receiptClosedAt.toLocaleString("en-GB") }]
      : []),
    ...(totals.serialCount > 0
      ? [
          {
            label: "Bottles",
            value: draft ? `${totals.serialCount}` : `${totals.serialCount} (${bottleBreakdown})`,
          },
        ]
      : []),
    ...(bulkCount > 0 ? [{ label: "Bulk items", value: `${bulkCount.toLocaleString("en-GB")}` }] : []),
    ...(shownParts.length > 0
      ? [{ label: "Parts", value: shownParts.map((p) => `${p.code} part ${p.letter}`).join(", ") }]
      : []),
    ...(detail.requestCode ? [{ label: "For request", value: detail.requestCode }] : []),
    ...(t.note ? [{ label: "", value: `Note: ${t.note}` }] : []),
  ];

  // A whole carton or pack of bottles: one row, with the way to take it off the draft.
  const containerTable = (kind: "carton" | "pack", rows: TransferContainerRow[]) => (
    <div className="mb-4">
      <h3 className="mb-1 text-sm font-semibold">
        {kind === "carton" ? "Cartons" : "Packs"} ({rows.length.toLocaleString("en-GB")})
      </h3>
      <table className={tableClass}>
        <thead>
          <tr>
            <th className={headClass}>{kind === "carton" ? "Carton" : "Pack"}</th>
            <th className={headClass}>Item</th>
            <th className={headClass}>{kind === "carton" ? "Packs" : "In carton"}</th>
            <th className={headClass}>Bottles</th>
            <th className={headClass}>Status</th>
            {editing ? (
              <th className={headClass}>
                <span className="sr-only">Remove</span>
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => (
            <tr key={c.code}>
              <td className={`${tdClass} font-mono text-[13px]`}>{c.code}</td>
              <td className={tdClass}>{c.itemName}</td>
              <td className={`${tdClass} ${kind === "pack" ? "font-mono text-[13px]" : ""}`}>
                {kind === "carton" ? c.packs.toLocaleString("en-GB") : (c.cartonCode ?? "-")}
              </td>
              <td className={tdClass}>{c.bottles.toLocaleString("en-GB")}</td>
              <td className={tdClass}>{containerStatus(c, draft)}</td>
              {editing ? (
                <td className={tdClass}>
                  <ActionForm action={removeContainerAction} submitLabel="Remove" compact className="flex gap-2">
                    <input type="hidden" name="transferId" value={t.id} />
                    <input type="hidden" name="code" value={t.code} />
                    <input type="hidden" name="kind" value={kind} />
                    <input type="hidden" name="containerCode" value={c.code} />
                  </ActionForm>
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="flex flex-col gap-5">
      <ExportDetails
        title="Transfer"
        heading={t.code}
        route={{ from: detail.fromName, to: detail.toName }}
        details={exportDetails}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <TransferStatusPill status={t.status} withIcon />
        {editing ? (
          <div className="flex flex-wrap items-center gap-3">
            <DraftBuilder
              transferId={t.id}
              code={t.code}
              fromName={detail.fromName}
              toName={detail.toName}
              bottleCount={totals.serialCount}
              bulkTotal={totals.quantityTotal}
              pieceTotal={totals.pieceTotal}
              bottles={looseItems.map((i) => ({ id: i.itemId, serial: i.serial, itemName: i.itemName }))}
              containers={[
                ...containers.cartons.map((c) => ({ kind: "carton" as const, code: c.code, itemName: c.itemName, bottles: c.bottles })),
                ...containers.packs.map((c) => ({ kind: "pack" as const, code: c.code, itemName: c.itemName, bottles: c.bottles })),
              ]}
              bulk={quantityItems.map((i) => ({
                id: i.itemId,
                batchCode: i.batchCode,
                itemName: i.itemName,
                quantity: i.dispatched,
                inPieces: i.inPieces,
              }))}
            />
            {mayCancel ? (
              <ActionForm
                action={cancelTransferAction}
                submitLabel="Cancel this draft"
                danger
                buttonClassName="rounded-lg border border-red-300 bg-surface px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-60"
                confirm="Cancel this draft? Scanned items are released."
              >
                <input type="hidden" name="transferId" value={t.id} />
              </ActionForm>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <h1 className="sr-only">{t.code}</h1>
          <div className="text-[15px]">
            <TransferRoute from={detail.fromName} to={detail.toName} plain={draft} />
          </div>
          {draft ? <p className={pageSubtitleClass}>Started by {detail.createdByName}</p> : null}
        </div>
        {hasSlip ? (
          <div className="flex flex-wrap gap-3">
            <a href={`/api/transfers/${t.code}?format=label`} target="_blank" rel="noreferrer" className={linkButtonClass}>
              Open barcode label (PDF)
            </a>
            <a href={`/api/transfers/${t.code}?format=pdf`} target="_blank" rel="noreferrer" className={linkButtonClass}>
              Open transfer slip (PDF)
            </a>
            {t.status === "RECEIVED_WITH_DISCREPANCY" ? (
              <Link href="/reports/discrepancies" className={linkButtonClass}>
                See discrepancies
              </Link>
            ) : null}
            {/* The Export button (components/ui/PageExport.tsx) fills this, so it sits beside the print buttons. */}
            <div data-export-slot className="contents" />
          </div>
        ) : (
          <div data-export-slot className="contents" />
        )}
      </div>

      {!draft || detail.parts.length > 0 || t.note || detail.requestCode ? (
        <section className={`${panelClass} flex flex-col gap-4`}>
          {!draft ? (
            <div className="flex flex-wrap gap-x-8 gap-y-3">
              <Fact label="Started by">{detail.createdByName}</Fact>
              {detail.dispatchedByName && t.dispatchedAt ? (
                <Fact label="Dispatched">{t.dispatchedAt.toLocaleString("en-GB")}</Fact>
              ) : null}
              {t.dispatchedAt ? <Fact label="Carried by">{t.carriedByName ?? "Not recorded"}</Fact> : null}
              {detail.receiptStartedByName ? (
                <Fact label="Received by">{detail.receiptStartedByName}</Fact>
              ) : null}
              {detail.receiptClosedByName && t.receiptClosedAt ? (
                <Fact label="Receipt closed">
                  {t.receiptClosedAt.toLocaleString("en-GB")} by {detail.receiptClosedByName}
                </Fact>
              ) : null}
              {detail.requestCode ? (
                <Fact label="For request">
                  <Link href={`/store/requests/${detail.requestCode}`} className="font-mono text-side-title underline">
                    {detail.requestCode}
                  </Link>
                </Fact>
              ) : null}
            </div>
          ) : detail.requestCode ? (
            <p className="text-sm">
              For request{" "}
              <Link href={`/store/requests/${detail.requestCode}`} className="font-mono font-semibold text-side-title underline">
                {detail.requestCode}
              </Link>
            </p>
          ) : null}

          {t.note ? <p className="text-sm">Note: {t.note}</p> : null}
          {shownParts.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
              <span>Parts on this transfer:</span>
              {shownParts.map((p) => (
                <span key={`${p.code}-${p.letter}`} className={monoChipClass}>
                  {p.code} part {p.letter}
                </span>
              ))}
            </div>
          ) : null}
        </section>
      ) : null}

      <Tabs
        label="Transfer items"
        initialId={firstTab}
        tabs={[
          {
            id: "bulk",
            label: "Bulk items",
            count: bulkCount,
            content: (
              <section className={`${panelClass} overflow-x-auto`}>
                <h2 className="sr-only">Bulk items</h2>
                {editing && quantityItems.length > 0 ? (
                  <div className="mb-3 flex justify-end">
                    <ActionForm
                      action={removeAllItemsAction}
                      submitLabel="Remove all"
                      compact
                      danger
                      className="flex gap-2"
                      confirm="Remove all bulk items from this draft? They are released and can be scanned again."
                    >
                      <input type="hidden" name="transferId" value={t.id} />
                      <input type="hidden" name="code" value={t.code} />
                      <input type="hidden" name="scope" value="bulk" />
                    </ActionForm>
                  </div>
                ) : null}
                {quantityItems.length > 0 ? (
                  <p className="mb-2 text-sm text-muted">
                    {[
                      totals.quantityTotal > 0 ? `${formatQuantity(totals.quantityTotal)}` : null,
                      totals.pieceTotal > 0
                        ? `${totals.pieceTotal.toLocaleString("en-GB")} ${totals.pieceTotal === 1 ? "piece" : "pieces"}`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" and ")}{" "}
                    in {quantityItems.length} batch{quantityItems.length === 1 ? "" : "es"}
                  </p>
                ) : null}
                <table className={tableClass}>
                  <thead>
                    <tr>
                      <th className={headClass}>Batch</th>
                      <th className={headClass}>Item</th>
                      <th className={headClass}>Sent</th>
                      {!draft ? <th className={headClass}>Received</th> : null}
                      {!draft ? <th className={headClass}>Missing</th> : null}
                      {editing ? (
                        <th className={headClass}>
                          <span className="sr-only">Remove</span>
                        </th>
                      ) : null}
                    </tr>
                  </thead>
                  <tbody>
                    {quantityItems.map((i) => (
                      <tr key={i.itemId}>
                        <td className={`${tdClass} font-mono text-[13px]`}>{i.batchCode}</td>
                        <td className={tdClass}>
                          {i.itemName}
                          <ColdStorageTag cold={i.coldStorage} />
                        </td>
                        <td className={tdClass}>
                          <BulkAmount value={i.dispatched} item={i} />
                        </td>
                        {!draft ? (
                          <td className={tdClass}>
                            {i.received != null ? <BulkAmount value={i.received} item={i} /> : "-"}
                          </td>
                        ) : null}
                        {!draft ? (
                          <td className={tdClass}>
                            {i.missing > 0
                              ? `${i.missing}${i.inPieces ? (i.missing === 1 ? " piece" : " pieces") : ""} (found ${i.found}, written off ${i.writtenOff})`
                              : "-"}
                          </td>
                        ) : null}
                        {editing ? (
                          <td className={tdClass}>
                            <ActionForm action={removeItemAction} submitLabel="Remove" compact className="flex gap-2">
                              <input type="hidden" name="transferId" value={t.id} />
                              <input type="hidden" name="code" value={t.code} />
                              <input type="hidden" name="itemId" value={i.itemId} />
                            </ActionForm>
                          </td>
                        ) : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {quantityItems.length === 0 ? (
                  <p className="py-9 text-center text-sm text-muted">
                    {draft ? "No bulk items added yet." : "No bulk items on this transfer."}
                  </p>
                ) : null}
              </section>
            ),
          },
          {
            id: "bottles",
            label: hasContainers ? "Cartons and bottles" : "Bottles",
            count: labelCount,
            content: (
              <section className={`${panelClass} overflow-x-auto`}>
                <h2 className="sr-only">Bottles</h2>
                {editing && serialItems.length > 0 ? (
                  <div className="mb-3 flex justify-end">
                    <ActionForm
                      action={removeAllItemsAction}
                      submitLabel="Remove all"
                      compact
                      danger
                      className="flex gap-2"
                      confirm={`Remove everything bottle-tracked (${totals.serialCount.toLocaleString("en-GB")} bottles) from this draft? It is released and can be scanned again.`}
                    >
                      <input type="hidden" name="transferId" value={t.id} />
                      <input type="hidden" name="code" value={t.code} />
                      <input type="hidden" name="scope" value="bottles" />
                    </ActionForm>
                  </div>
                ) : null}
                {containers.cartons.length > 0 ? containerTable("carton", containers.cartons) : null}
                {containers.packs.length > 0 ? containerTable("pack", containers.packs) : null}
                {!draft && t.status !== "CANCELLED" && serialItems.length > 0 ? (
                  <p className="mb-2 text-sm text-muted">{bottleBreakdown}</p>
                ) : null}
                {looseItems.length > 0 ? (
                  <>
                {hasContainers ? <h3 className="mb-1 text-sm font-semibold">Single bottles ({looseItems.length.toLocaleString("en-GB")})</h3> : null}
                <table className={tableClass}>
                  <thead>
                    <tr>
                      <th className={headClass}>Serial</th>
                      <th className={headClass}>Item</th>
                      <th className={headClass}>Status</th>
                      {editing ? (
                        <th className={headClass}>
                          <span className="sr-only">Remove</span>
                        </th>
                      ) : null}
                    </tr>
                  </thead>
                  <tbody>
                    {looseItems.slice(0, SERIAL_ROWS_SHOWN).map((i) => (
                      <tr key={i.itemId}>
                        <td className={`${tdClass} font-mono text-[13px]`}>{i.serial}</td>
                        <td className={tdClass}>{i.itemName}</td>
                        <td className={tdClass}>{serialStatus(i, draft)}</td>
                        {editing ? (
                          <td className={tdClass}>
                            <ActionForm action={removeItemAction} submitLabel="Remove" compact className="flex gap-2">
                              <input type="hidden" name="transferId" value={t.id} />
                              <input type="hidden" name="code" value={t.code} />
                              <input type="hidden" name="itemId" value={i.itemId} />
                            </ActionForm>
                          </td>
                        ) : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
                  </>
                ) : null}
                {serialItems.length === 0 ? (
                  <p className="py-9 text-center text-sm text-muted">
                    {draft ? "No bottles added yet." : "No bottles on this transfer."}
                  </p>
                ) : null}
                {looseItems.length > SERIAL_ROWS_SHOWN ? (
                  <p className="mt-2 text-sm text-muted">
                    Showing the first {SERIAL_ROWS_SHOWN} of {looseItems.length}. The full list is in the transfer
                    JSON at /api/transfers/{t.code}.
                  </p>
                ) : null}
              </section>
            ),
          },
        ]}
      />

      {editing ? (
        <ConfirmDispatchBar
          transferId={t.id}
          code={t.code}
          total={totals.all}
          pieceTotal={totals.pieceTotal}
          recentCarriers={recentCarriers}
        />
      ) : null}
    </div>
  );
}

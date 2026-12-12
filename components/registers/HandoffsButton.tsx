"use client";

import { useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { ghostButtonClass, tableClass, tabClass, tdClass as baseTdClass, thClass } from "@/components/ui/styles";
import { useBulkStart } from "@/components/registers/BulkSelect";
import { AcceptReturnForm, CancelForm, ConfirmAllForm, ConfirmForm, DeclineReturnForm, SendBackAllForm } from "@/app/(app)/lab/usage/handoffs/HandoffForms";

const tdClass = baseTdClass.replace("align-top", "align-middle");

/** One hand-off as the pop-up shows it: plain text only, with the time already written out in Lagos time. */
export interface HandoffItem {
  id: string;
  serial: string;
  /** The other location: where it came from (incoming) or where it was sent (outgoing). */
  otherLocation: string;
  /** The day code the bottle has in the sender's book. */
  fromDayCode: string;
  tests: string;
  sent: string;
  sentBy: string;
  note: string | null;
}

/** A request from another location to get a bottle back, which this location holds and has to answer. */
export interface ReturnRequestItem {
  id: string;
  serial: string;
  /** The location asking for it, and the person who asked. */
  askedBy: string;
  askedByName: string;
  /** This location's own day code for the bottle. */
  dayCode: string;
  tests: string;
  asked: string;
  note: string | null;
}

type Tab = "incoming" | "outgoing" | "requests";

/**
 * The "Hand-offs" button on the Collection register. It opens a pop-up with three tabs: the bottles other locations have
 * sent here (Confirm received), the requests other locations made to get a bottle back that this location holds (Send
 * back or Decline), and the ones this location sent that are not confirmed yet (Take back), so a bottle can
 * be received without leaving the register. The count on the button is the bottles and requests waiting for this
 * location.
 */
export function HandoffsButton({
  workLocationId,
  incoming,
  returnRequests,
  outgoing,
}: {
  workLocationId: string;
  /** Kept so the register page can keep passing it; the pop-up no longer exports. */
  locationName?: string;
  incoming: HandoffItem[];
  returnRequests: ReturnRequestItem[];
  outgoing: HandoffItem[];
}) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>("incoming");
  const startPicking = useBulkStart();
  // Send / Ask for back close this pop-up and show tick boxes on the register; the bar at the bottom finishes the job.
  const pick = (mode: "send" | "ask") => {
    setOpen(false);
    startPicking(mode);
  };

  const rowsOfTab = tab === "incoming" ? incoming : tab === "requests" ? returnRequests : outgoing;
  const waiting = incoming.length + returnRequests.length;

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={`${ghostButtonClass} inline-flex items-center gap-2`}>
        Hand-offs
        {waiting > 0 ? (
          <span
            className="rounded-full bg-brand px-2 text-xs font-semibold text-brand-ink"
            aria-label={`${waiting} waiting for you`}
          >
            {waiting}
          </span>
        ) : null}
      </button>
      {open ? (
        <Modal title="Hand-offs" onClose={() => setOpen(false)} wide>
          <div className="flex flex-col gap-4">
            <nav aria-label="Hand-offs" className="flex w-fit max-w-full gap-1 overflow-x-auto rounded-xl bg-[var(--track)] p-1">
              <button type="button" aria-current={tab === "incoming" ? "page" : undefined} onClick={() => setTab("incoming")} className={tabClass(tab === "incoming")}>
                Waiting to Accept ({incoming.length})
              </button>
              <button type="button" aria-current={tab === "outgoing" ? "page" : undefined} onClick={() => setTab("outgoing")} className={tabClass(tab === "outgoing")}>
                Sent ({outgoing.length})
              </button>
              <button type="button" aria-current={tab === "requests" ? "page" : undefined} onClick={() => setTab("requests")} className={tabClass(tab === "requests")}>
                Returns ({returnRequests.length})
              </button>
            </nav>

            {tab === "incoming" && incoming.length > 1 ? (
              <div className="flex justify-end">
                <ConfirmAllForm handoffIds={incoming.map((h) => h.id)} workLocationId={workLocationId} />
              </div>
            ) : null}
            {tab === "requests" && returnRequests.length > 1 ? (
              <div className="flex justify-end">
                <SendBackAllForm requestIds={returnRequests.map((q) => q.id)} workLocationId={workLocationId} />
              </div>
            ) : null}

            <div className="overflow-x-auto rounded-xl border border-line bg-surface px-2 py-1">
              {tab === "incoming" ? (
                <table className={tableClass}>
                  <thead>
                    <tr>
                      <th className={thClass}>Bottle</th>
                      <th className={thClass}>From</th>
                      <th className={thClass}>Their code</th>
                      <th className={thClass}>Tests</th>
                      <th className={thClass}>Sent</th>
                      <th className={thClass}>
                        <span className="sr-only">Confirm</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {incoming.map((h) => (
                      <tr key={h.id}>
                        <td className={`${tdClass} font-mono`}>{h.serial}</td>
                        <td className={tdClass}>
                          {h.otherLocation}
                          <span className="block text-xs text-zinc-500">by {h.sentBy}</span>
                        </td>
                        <td className={tdClass}>{h.fromDayCode}</td>
                        <td className={tdClass}>{h.tests || "-"}</td>
                        <td className={tdClass}>
                          {h.sent}
                          {h.note ? <span className="block text-xs text-zinc-500">{h.note}</span> : null}
                        </td>
                        <td className={tdClass}>
                          <ConfirmForm handoffId={h.id} workLocationId={workLocationId} />
                        </td>
                      </tr>
                    ))}
                    {rowsOfTab.length === 0 ? (
                      <tr>
                        <td className={tdClass} colSpan={6}>
                          Nothing is waiting to be received here.
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              ) : tab === "requests" ? (
                <table className={tableClass}>
                  <thead>
                    <tr>
                      <th className={thClass}>Bottle</th>
                      <th className={thClass}>Asked by</th>
                      <th className={thClass}>Your code</th>
                      <th className={thClass}>Tests</th>
                      <th className={thClass}>Asked</th>
                      <th className={`${thClass} text-right`}>
                        <button
                          type="button"
                          onClick={() => pick("ask")}
                          className="rounded-lg bg-warn px-4 py-2 text-sm font-semibold text-white hover:brightness-95"
                        >
                          Create Ask
                        </button>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {returnRequests.map((q) => (
                      <tr key={q.id}>
                        <td className={`${tdClass} font-mono`}>{q.serial}</td>
                        <td className={tdClass}>
                          {q.askedBy}
                          <span className="block text-xs text-zinc-500">by {q.askedByName}</span>
                        </td>
                        <td className={tdClass}>{q.dayCode}</td>
                        <td className={tdClass}>{q.tests || "-"}</td>
                        <td className={tdClass}>
                          {q.asked}
                          {q.note ? <span className="block text-xs text-zinc-500">{q.note}</span> : null}
                        </td>
                        <td className={tdClass}>
                          <div className="flex items-center gap-2">
                            <AcceptReturnForm requestId={q.id} workLocationId={workLocationId} />
                            <DeclineReturnForm requestId={q.id} workLocationId={workLocationId} />
                          </div>
                        </td>
                      </tr>
                    ))}
                    {rowsOfTab.length === 0 ? (
                      <tr>
                        <td className={tdClass} colSpan={6}>
                          Nobody is asking for a bottle back.
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              ) : (
                <table className={tableClass}>
                  <thead>
                    <tr>
                      <th className={thClass}>Bottle</th>
                      <th className={thClass}>Your code</th>
                      <th className={thClass}>Sent to</th>
                      <th className={thClass}>Sent</th>
                      <th className={`${thClass} text-right`}>
                        <button
                          type="button"
                          onClick={() => pick("send")}
                          className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-brand-ink hover:brightness-95"
                        >
                          Send Bottle
                        </button>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {outgoing.map((h) => (
                      <tr key={h.id}>
                        <td className={`${tdClass} font-mono`}>{h.serial}</td>
                        <td className={tdClass}>{h.fromDayCode}</td>
                        <td className={tdClass}>{h.otherLocation}</td>
                        <td className={tdClass}>{h.sent}</td>
                        <td className={tdClass}>
                          <CancelForm handoffId={h.id} workLocationId={workLocationId} />
                        </td>
                      </tr>
                    ))}
                    {rowsOfTab.length === 0 ? (
                      <tr>
                        <td className={tdClass} colSpan={5}>
                          Nothing is in transit from here.
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </Modal>
      ) : null}
    </>
  );
}

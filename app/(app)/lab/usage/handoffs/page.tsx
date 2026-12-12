import { requirePermission } from "@/server/auth/session";
import { canWorkAtAnyLocation } from "@/server/auth/permissions";
import { listDestinations, listIncoming, listOutgoing, listReturnRequestsToAnswer, listSendable } from "@/server/services/handoff.service";
import { tableClass, tdClass as baseTdClass, thClass } from "@/components/ui/styles";
import { AcceptReturnForm, CancelForm, ConfirmForm, DeclineReturnForm, SendOnForm } from "./HandoffForms";

export const metadata = { title: "Hand-offs" };

const tdClass = baseTdClass.replace("align-top", "align-middle");
const when = (d: Date) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }).format(d);

export default async function HandoffsPage() {
  const session = await requirePermission("manage_handoffs");
  const workLocationId = session.workLocationId;

  if (!workLocationId) {
    return (
      <p className="max-w-xl rounded-xl border border-line bg-surface p-4 text-sm">
        {canWorkAtAnyLocation(session.role)
          ? "Choose where you are working, at the top of the page, to send or receive bottles."
          : "Your account has no home location. Ask an admin to set one."}
      </p>
    );
  }

  const [incoming, requests, outgoing, sendable, destinations] = await Promise.all([
    listIncoming(workLocationId),
    listReturnRequestsToAnswer(workLocationId),
    listOutgoing(workLocationId),
    listSendable(workLocationId),
    listDestinations(workLocationId),
  ]);

  return (
    <div className="flex flex-col gap-6">
      <h1 className="sr-only">Hand-offs</h1>

      <section className="flex flex-col gap-2">
        <h2 className="text-base font-semibold">Waiting for you to confirm ({incoming.length})</h2>
        <div className="overflow-x-auto rounded-xl border border-line bg-surface px-2 py-1">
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
                    {h.fromLocationName}
                    <span className="block text-xs text-zinc-500">by {h.sentByName}</span>
                  </td>
                  <td className={tdClass}>{h.fromDayCode}</td>
                  <td className={tdClass}>{h.tests.join(", ") || "-"}</td>
                  <td className={tdClass}>
                    {when(h.sentAt)}
                    {h.note ? <span className="block text-xs text-zinc-500">{h.note}</span> : null}
                  </td>
                  <td className={tdClass}>
                    <ConfirmForm handoffId={h.id} workLocationId={workLocationId} />
                  </td>
                </tr>
              ))}
              {incoming.length === 0 ? (
                <tr>
                  <td className={tdClass} colSpan={6}>
                    Nothing is waiting to be received here.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-base font-semibold">Asked for back ({requests.length})</h2>
        <div className="overflow-x-auto rounded-xl border border-line bg-surface px-2 py-1">
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>Bottle</th>
                <th className={thClass}>Asked by</th>
                <th className={thClass}>Your code</th>
                <th className={thClass}>Tests</th>
                <th className={thClass}>Asked</th>
                <th className={thClass}>
                  <span className="sr-only">Answer</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {requests.map((q) => (
                <tr key={q.id}>
                  <td className={`${tdClass} font-mono`}>{q.serial}</td>
                  <td className={tdClass}>
                    {q.requesterLocationName}
                    <span className="block text-xs text-zinc-500">by {q.requestedByName}</span>
                  </td>
                  <td className={tdClass}>{q.holderDayCode ?? "-"}</td>
                  <td className={tdClass}>{q.tests.join(", ") || "-"}</td>
                  <td className={tdClass}>
                    {when(q.requestedAt)}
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
              {requests.length === 0 ? (
                <tr>
                  <td className={tdClass} colSpan={6}>
                    Nobody is asking for a bottle back.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-base font-semibold">Sent by you, not yet confirmed ({outgoing.length})</h2>
        <div className="overflow-x-auto rounded-xl border border-line bg-surface px-2 py-1">
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>Bottle</th>
                <th className={thClass}>Your code</th>
                <th className={thClass}>Sent to</th>
                <th className={thClass}>Sent</th>
                <th className={thClass}>
                  <span className="sr-only">Take back</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {outgoing.map((h) => (
                <tr key={h.id}>
                  <td className={`${tdClass} font-mono`}>{h.serial}</td>
                  <td className={tdClass}>{h.fromDayCode}</td>
                  <td className={tdClass}>{h.toLocationName}</td>
                  <td className={tdClass}>{when(h.sentAt)}</td>
                  <td className={tdClass}>
                    <CancelForm handoffId={h.id} workLocationId={workLocationId} />
                  </td>
                </tr>
              ))}
              {outgoing.length === 0 ? (
                <tr>
                  <td className={tdClass} colSpan={5}>
                    Nothing is in transit from here.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-base font-semibold">Send a collected bottle on</h2>
        <div className="overflow-x-auto rounded-xl border border-line bg-surface px-2 py-1">
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>Code</th>
                <th className={thClass}>Bottle</th>
                <th className={thClass}>Tests</th>
                <th className={thClass}>Collected</th>
                <th className={thClass}>Send to</th>
              </tr>
            </thead>
            <tbody>
              {sendable.map((r) => (
                <tr key={r.entryId}>
                  <td className={tdClass}>{r.dayCode}</td>
                  <td className={`${tdClass} font-mono`}>{r.serial}</td>
                  <td className={tdClass}>{r.tests.join(", ") || "-"}</td>
                  <td className={tdClass}>{when(r.collectedAt)}</td>
                  <td className={tdClass}>
                    <SendOnForm entryId={r.entryId} workLocationId={workLocationId} destinations={destinations} />
                  </td>
                </tr>
              ))}
              {sendable.length === 0 ? (
                <tr>
                  <td className={tdClass} colSpan={5}>
                    No collected bottles to send on.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

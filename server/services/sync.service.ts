import "server-only";
import { inArray } from "drizzle-orm";
import type { DbOrTx } from "../audit/events";
import { db } from "../db/client";
import { events } from "../db/schema";
import { DomainError } from "../domain/errors";
import type { Actor } from "../domain/types";
import { clampOccurredAt } from "../../lib/sync-time";
import type { SyncEvent, SyncResult } from "../../types/sync";
import { receiveUnits, type BulkReceiveScan } from "./receive.service";

// Accepts scans that were queued on a device (architecture section 10). Every one is checked against the
// CURRENT state, not the state the device saw when it was scanned:
//   - a replayed event id is a no-op (DUPLICATE), whatever has happened since
//   - a scan made by someone else is held, never applied under the wrong name
//   - a scan that is no longer valid (the receipt closed, the bottle is on another transfer, ...) is
//     REJECTED with the reason, so it can be shown on the "needs attention" list
// events.occurred_at keeps the device time, events.recorded_at the server's, so a delayed sync shows.
//
// A batch costs a fixed handful of queries however many scans it holds: one lookup for replayed ids, then one
// transaction per transfer (receiveUnits). One bad scan never blocks the rest. The caller checks the `receive`
// permission.

export async function processSyncEvents(
  batch: readonly SyncEvent[],
  actor: Actor,
  conn: DbOrTx = db(),
  now: Date = new Date(),
): Promise<SyncResult[]> {
  // Oldest first, so scans apply in the order they happened.
  const ordered = [...batch].sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt));
  const answers = new Map<string, SyncResult>();

  // Someone else's scans are held, never applied under this sign-in.
  const mine: SyncEvent[] = [];
  for (const event of ordered) {
    if (event.userId !== actor.userId) {
      answers.set(event.id, { id: event.id, status: "HOLD", message: "Scanned by another user. Sign in as that person to send it" });
    } else {
      mine.push(event);
    }
  }

  // Retries of something already applied (the reply may have been lost on the way back): one query for all of them.
  const seen = new Set<string>();
  if (mine.length > 0) {
    const rows = await conn.select({ id: events.id }).from(events).where(inArray(events.id, mine.map((e) => e.id)));
    for (const r of rows) seen.add(r.id);
  }
  const fresh: SyncEvent[] = [];
  for (const event of mine) {
    if (seen.has(event.id)) answers.set(event.id, { id: event.id, status: "DUPLICATE", message: "Already received by the server" });
    else fresh.push(event);
  }

  // One transaction per transfer. A batch is normally for a single transfer.
  const byTransfer = new Map<string, SyncEvent[]>();
  for (const event of fresh) byTransfer.set(event.transferId, [...(byTransfer.get(event.transferId) ?? []), event]);
  for (const [transferId, group] of byTransfer) {
    const scans: BulkReceiveScan[] = group.map((event) => {
      const { at, skewed } = clampOccurredAt(new Date(event.occurredAt), now);
      return {
        eventId: event.id,
        serial: event.serial,
        occurredAt: at,
        deviceId: event.deviceId,
        payload: { synced: true, ...(skewed ? { clockSkew: true, deviceTime: event.occurredAt } : {}) },
      };
    });
    try {
      const outcomes = await receiveUnits(transferId, scans, actor, conn);
      group.forEach((event, i) => {
        const o = outcomes[i];
        if (!o.ok) {
          answers.set(event.id, { id: event.id, status: "REJECTED", message: o.error.message });
          return;
        }
        const r = o.result;
        const progress = { scanned: r.scanned, expected: r.expected };
        answers.set(
          event.id,
          r.status === "duplicate"
            ? { id: event.id, status: "DUPLICATE", message: `${r.serial} was already scanned (${r.scanned} of ${r.expected})`, progress }
            : { id: event.id, status: "OK", message: `${r.serial}, ${r.itemName} (${r.scanned} of ${r.expected})`, progress },
        );
      });
    } catch (err) {
      for (const event of group) {
        if (err instanceof DomainError) {
          // The whole transfer cannot take scans (closed, another location, missing): each scan says why.
          answers.set(event.id, { id: event.id, status: "REJECTED", message: err.message });
        } else {
          console.error(err);
          answers.set(event.id, { id: event.id, status: "RETRY", message: "The server had a problem. It will try again" });
        }
      }
    }
  }

  return ordered.map((e) => answers.get(e.id) as SyncResult);
}

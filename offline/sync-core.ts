// The pure parts of the offline queue: batching, backoff, and what to do with the server's reply.
// No browser APIs here, so it is unit-tested directly (tests/unit/offline-sync-core.test.ts).

import type { SyncEvent, SyncEventKind, SyncResult } from "../types/sync";
import type { BottleScan, BottleScanOutcome } from "../types/dispatch-scan";

export interface QueuedEvent {
  /** Generated on the device when the scan happens. The server applies each id at most once. */
  id: string;
  kind: SyncEventKind;
  transferId: string;
  /** Only for showing the person which slip a scan belonged to. */
  transferCode: string;
  serial: string;
  /** Who scanned. Only that person's session can send it. */
  userId: string;
  /** Device time of the scan (ISO). */
  occurredAt: string;
  deviceId: string;
  /** PENDING: waiting to be sent. REJECTED: the server refused it; it stays until someone dismisses it. */
  status: "PENDING" | "REJECTED";
  attempts: number;
  /** Why it was rejected, or why it is on hold. */
  message?: string;
}

export const BATCH_SIZE = 50;

/** 2s, 4s, 8s ... up to a minute, so a dead connection is not hammered. `attempts` starts at 0. */
export function backoffMs(attempts: number, baseMs = 2_000, capMs = 60_000): number {
  const n = Math.max(0, Math.floor(attempts));
  return Math.min(capMs, baseMs * 2 ** Math.min(n, 20));
}

export function chunk<T>(items: readonly T[], size = BATCH_SIZE): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Exactly what goes over the wire: nothing local to the device. */
export function toWire(event: QueuedEvent): SyncEvent {
  return {
    id: event.id,
    kind: event.kind,
    transferId: event.transferId,
    serial: event.serial,
    userId: event.userId,
    occurredAt: event.occurredAt,
    deviceId: event.deviceId,
  };
}

export interface ResultPlan {
  /** Applied (or already applied): drop them from the queue. */
  remove: string[];
  /** Refused by the server: keep them, flagged, for the needs-attention list. */
  rejected: { id: string; message: string }[];
  /** Not processed under this sign-in: keep them waiting. */
  held: { id: string; message: string }[];
  /** Server trouble, or no answer for them at all: keep them and try again. */
  retry: string[];
}

/** Sorts the server's reply into what to do with each event that was sent. */
export function planResults(sent: readonly string[], results: readonly SyncResult[]): ResultPlan {
  const byId = new Map(results.map((r) => [r.id, r]));
  const plan: ResultPlan = { remove: [], rejected: [], held: [], retry: [] };
  for (const id of sent) {
    const r = byId.get(id);
    if (!r) plan.retry.push(id);
    else if (r.status === "OK" || r.status === "DUPLICATE") plan.remove.push(id);
    else if (r.status === "REJECTED") plan.rejected.push({ id, message: r.message });
    else if (r.status === "HOLD") plan.held.push({ id, message: r.message });
    else plan.retry.push(id);
  }
  return plan;
}

/**
 * The bottle count a receiving screen shows: what the server has confirmed plus what is still waiting on this device.
 *
 * The confirmed part is the HIGHEST of the page's own figure and the last count the sync loop got back from the server,
 * so a page or pop-up refresh that was read before the latest scans landed can never make the count drop. The result
 * never goes above what was expected.
 */
export function scannedToShow(input: {
  expected: number;
  /** The count the screen was last given by a page or pop-up refresh. */
  viewScanned: number;
  /** The highest count the sync loop has had confirmed for this transfer, if any. */
  confirmedScanned?: number;
  /** Scans for this transfer saved on this device and not yet settled by the server. */
  waiting: number;
}): number {
  const confirmed = Math.max(input.viewScanned, input.confirmedScanned ?? 0);
  return Math.max(0, Math.min(input.expected, confirmed + Math.max(0, input.waiting)));
}

export interface BottlePlan {
  /** Newly put on the draft. */
  added: BottleScan[];
  /** Already on the draft (a repeat, or put there from another screen): nothing to send again. */
  duplicates: BottleScan[];
  /** Refused by the server, with the reason. They stay on screen for a person to look at. */
  refused: { scan: BottleScan; message: string }[];
}

/**
 * Sorts the server's answer for a group of dispatch bottles into what to do with each one. A bottle the server said
 * nothing about is treated as refused rather than sent again, so a server that keeps leaving one out can never keep
 * the queue spinning.
 */
export function planBottleResults(sent: readonly BottleScan[], results: readonly BottleScanOutcome[]): BottlePlan {
  const byId = new Map(results.map((r) => [r.id, r]));
  const plan: BottlePlan = { added: [], duplicates: [], refused: [] };
  for (const scan of sent) {
    const r = byId.get(scan.id);
    if (!r) plan.refused.push({ scan, message: `${scan.serial}: the server gave no answer for it. Scan it again` });
    else if (r.kind === "ok") plan.added.push(scan);
    else if (r.kind === "duplicate") plan.duplicates.push(scan);
    else plan.refused.push({ scan, message: r.message });
  }
  return plan;
}

export interface QueueSummary {
  /** Waiting to be sent (includes held). */
  pending: number;
  /** Waiting for someone else to sign in. */
  held: number;
  /** Refused by the server, needing a person to look. */
  rejected: number;
}

export function summarize(events: readonly QueuedEvent[], sessionUserId: string | null): QueueSummary {
  let pending = 0;
  let held = 0;
  let rejected = 0;
  for (const e of events) {
    if (e.status === "REJECTED") rejected += 1;
    else {
      pending += 1;
      if (sessionUserId && e.userId !== sessionUserId) held += 1;
    }
  }
  return { pending, held, rejected };
}

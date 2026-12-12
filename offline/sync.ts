// The sync loop: send queued scans to POST /api/events, retry with backoff, and keep a small store
// the UI reads (offline/use-sync-state.ts). Browser-only.
//
// A scan is saved on the device FIRST and the person is told straight away; sending happens in the
// background. While one send is in flight new scans pile up, and the next send takes all of them in
// one request, so a fast scanner makes a few big requests instead of one request per bottle.
// The server applies each scan at most once (by its id) and re-checks it against the current state.
// A scan the server refuses stays on the needs-attention list (status REJECTED) until someone dismisses it.

import { parseSerial } from "../lib/serial";
import type { SyncEvent, SyncResult } from "../types/sync";
import { getDeviceId } from "./device";
import { isQueueSupported, listEvents, putEvent, QUEUE_CHANGED, removeEvents } from "./queue";
import {
  BATCH_SIZE,
  backoffMs,
  chunk,
  planResults,
  summarize,
  toWire,
  type QueuedEvent,
  type QueueSummary,
} from "./sync-core";

// --- state the UI reads --------------------------------------------------------

/** How many of a transfer's bottles the server says are scanned in, and how many were sent. */
export interface TransferProgress {
  scanned: number;
  expected: number;
}

export interface SyncState {
  online: boolean;
  syncing: boolean;
  /** The server said the sign-in has ended: scans are kept and sent after signing in again. */
  authRequired: boolean;
  sessionUserId: string | null;
  events: QueuedEvent[];
  summary: QueueSummary;
  /**
   * The highest bottle count the server has confirmed for each transfer (by transfer id) since this page loaded.
   * Screens never show less than this, so a page refresh that was read before the last scans landed cannot make
   * the count drop back.
   */
  progress: Record<string, TransferProgress>;
}

// What the server render and the first client render both show, so they cannot disagree.
const SERVER_STATE: SyncState = {
  online: true,
  syncing: false,
  authRequired: false,
  sessionUserId: null,
  events: [],
  summary: { pending: 0, held: 0, rejected: 0 },
  progress: {},
};

let state: SyncState = SERVER_STATE;
const listeners = new Set<() => void>();

function setState(patch: Partial<Omit<SyncState, "summary">>) {
  const next = { ...state, ...patch };
  state = { ...next, summary: summarize(next.events, next.sessionUserId) };
  for (const listener of listeners) listener();
}

export function subscribeSync(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export const getSyncSnapshot = (): SyncState => state;
export const getServerSnapshot = (): SyncState => SERVER_STATE;

async function reload() {
  if (!isQueueSupported()) return;
  try {
    setState({ events: await listEvents() });
  } catch {
    // An unreadable queue must not break the page; the indicator just shows nothing waiting.
  }
}

/** Tells the loop who is signed in, so only that person's scans are sent under that sign-in. */
export function setSessionUser(userId: string | null) {
  if (state.sessionUserId === userId) return;
  setState({ sessionUserId: userId });
  void syncNow();
}

// --- talking to the server -----------------------------------------------------

type PostOutcome = { kind: "results"; results: SyncResult[] } | { kind: "auth" } | { kind: "down" };

async function post(events: SyncEvent[]): Promise<PostOutcome> {
  let response: Response;
  try {
    response = await fetch("/api/events", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ events }),
    });
  } catch {
    return { kind: "down" };
  }
  if (response.status === 401 || response.status === 403) return { kind: "auth" };
  if (!response.ok) return { kind: "down" };
  try {
    const body = (await response.json()) as { results?: SyncResult[] };
    return { kind: "results", results: body.results ?? [] };
  } catch {
    return { kind: "down" };
  }
}

// --- the loop -------------------------------------------------------------------

/** Bottles the server has taken for a transfer on this page, so a repeat can be answered without a round trip. */
const confirmed = new Map<string, Set<string>>();
function markConfirmed(transferId: string, serial: string) {
  let set = confirmed.get(transferId);
  if (!set) confirmed.set(transferId, (set = new Set()));
  set.add(serial.toUpperCase());
}

let retryTimer: number | null = null;
function scheduleRetry(attempts: number) {
  if (retryTimer !== null) return;
  retryTimer = window.setTimeout(() => {
    retryTimer = null;
    void syncNow();
  }, backoffMs(attempts));
}

async function bumpAttempts(events: readonly QueuedEvent[]) {
  for (const e of events) await putEvent({ ...e, attempts: e.attempts + 1 });
}

/** Handles the server's answers for one request. Returns how many scans are settled (applied or refused). */
async function applyResults(part: readonly QueuedEvent[], results: readonly SyncResult[]): Promise<number> {
  const plan = planResults(
    part.map((e) => e.id),
    results,
  );
  const byId = new Map(part.map((e) => [e.id, e]));

  await removeEvents(plan.remove);
  for (const r of plan.rejected) {
    const e = byId.get(r.id);
    if (e) await putEvent({ ...e, status: "REJECTED", message: r.message });
  }
  for (const r of plan.held) {
    const e = byId.get(r.id);
    if (e) await putEvent({ ...e, message: r.message });
  }

  // The count and the queue change together, so a screen never sees the scan gone from the queue but not yet counted.
  const progress = { ...state.progress };
  for (const r of results) {
    const e = byId.get(r.id);
    if (!e) continue;
    if (r.status === "OK" || r.status === "DUPLICATE") markConfirmed(e.transferId, e.serial);
    if (r.progress && (r.status === "OK" || r.status === "DUPLICATE")) {
      const before = progress[e.transferId];
      if (!before || r.progress.scanned > before.scanned) progress[e.transferId] = r.progress;
    }
  }
  const gone = new Set(plan.remove);
  const rejected = new Map(plan.rejected.map((r) => [r.id, r.message]));
  setState({
    progress,
    events: state.events
      .filter((e) => !gone.has(e.id))
      .map((e) => (rejected.has(e.id) ? { ...e, status: "REJECTED" as const, message: rejected.get(e.id) } : e)),
  });

  const retry = plan.retry.map((id) => byId.get(id)).filter((e): e is QueuedEvent => Boolean(e));
  if (retry.length > 0) {
    await bumpAttempts(retry);
    scheduleRetry(Math.max(...retry.map((e) => e.attempts + 1)));
  }
  return plan.remove.length + plan.rejected.length;
}

// A safety stop: more passes than any real queue needs.
const MAX_PASSES = 50;

async function run() {
  if (!isQueueSupported() || !navigator.onLine) return;
  try {
    // Each pass sends everything waiting. Scans made while a pass was in flight are picked up by the next one,
    // so a slow connection gives bigger batches and a fast one smaller batches, never a queue of single sends.
    for (let pass = 0; pass < MAX_PASSES; pass++) {
      let all: QueuedEvent[];
      try {
        all = await listEvents();
      } catch {
        return;
      }
      setState({ events: all });

      const mine = all.filter(
        (e) => e.status === "PENDING" && (state.sessionUserId === null || e.userId === state.sessionUserId),
      );
      if (mine.length === 0) {
        if (state.authRequired) setState({ authRequired: false });
        return;
      }

      if (!state.syncing) setState({ syncing: true });
      let settled = 0;
      for (const part of chunk(mine, BATCH_SIZE)) {
        const outcome = await post(part.map(toWire));
        if (outcome.kind === "auth") {
          setState({ authRequired: true });
          return;
        }
        if (outcome.kind === "down") {
          await bumpAttempts(part);
          scheduleRetry(Math.max(...part.map((e) => e.attempts + 1)));
          return;
        }
        setState({ authRequired: false });
        settled += await applyResults(part, outcome.results);
      }
      // Nothing was settled (all held or to be retried): stop rather than send the same scans again at once.
      if (settled === 0) return;
    }
  } finally {
    await reload();
    setState({ syncing: false });
  }
}

let inFlight: Promise<void> | null = null;

/** Sends whatever is waiting. Safe to call at any time: a run already in progress is shared and picks up new scans. */
export function syncNow(): Promise<void> {
  inFlight ??= run().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

let started = false;

/** Starts the background sync once per page: on reconnect, on returning to the tab, and every 30s. */
export function startAutoSync() {
  if (started || typeof window === "undefined") return;
  started = true;

  setState({ online: navigator.onLine });
  window.addEventListener("online", () => {
    setState({ online: true });
    void syncNow();
  });
  window.addEventListener("offline", () => setState({ online: false }));
  window.addEventListener(QUEUE_CHANGED, () => void reload());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void syncNow();
  });
  window.setInterval(() => void syncNow(), 30_000);

  void reload().then(() => syncNow());
}

// --- scanning -------------------------------------------------------------------

export interface ScanSubmitResult {
  /** `ok`: taken on this device and being sent. `queued`: taken, and waiting for the connection. */
  kind: "ok" | "duplicate" | "error" | "queued";
  message: string;
}

/**
 * One bottle scanned at the destination. The scan is checked for shape and for repeats on this device, saved,
 * and answered at once; the server checks it a moment later together with the scans around it. If the server
 * refuses it (not on this transfer, receipt closed, ...) it shows on the receipt as needing attention.
 */
export async function submitScan(input: {
  transferId: string;
  transferCode: string;
  serial: string;
  userId: string;
}): Promise<ScanSubmitResult> {
  const typed = input.serial.trim();
  if (!typed) return { kind: "error", message: "Scan a bottle label" };

  // The same shape and check-character test the server applies, so a misread is caught without a round trip.
  const serial = parseSerial(typed);
  if (!serial) return { kind: "error", message: `${typed} is not a bottle label. Scan the barcode on the bottle` };

  if (confirmed.get(input.transferId)?.has(serial)) {
    return { kind: "duplicate", message: `${serial} was already scanned` };
  }
  const waiting = state.events.some(
    (e) => e.status === "PENDING" && e.transferId === input.transferId && e.serial.toUpperCase() === serial,
  );
  if (waiting) {
    return { kind: "duplicate", message: `${serial} was already scanned on this device and is waiting to be sent` };
  }

  const event: QueuedEvent = {
    id: crypto.randomUUID(),
    kind: "RECEIVE_UNIT",
    transferId: input.transferId,
    transferCode: input.transferCode,
    serial,
    userId: input.userId,
    occurredAt: new Date().toISOString(),
    deviceId: getDeviceId(),
    status: "PENDING",
    attempts: 0,
  };

  // A browser that cannot keep a queue can still scan while the connection is up.
  if (!isQueueSupported()) {
    const outcome = await post([toWire(event)]);
    const result = outcome.kind === "results" ? outcome.results.find((r) => r.id === event.id) : undefined;
    if (!result) {
      return { kind: "error", message: "Could not reach the server, and this browser cannot save scans offline. Scan again when connected" };
    }
    if (result.status === "OK") return { kind: "ok", message: result.message };
    if (result.status === "DUPLICATE") return { kind: "duplicate", message: result.message };
    return { kind: "error", message: result.message };
  }

  try {
    await putEvent(event);
  } catch {
    return { kind: "error", message: "Could not save that scan on this device. Scan it again" };
  }
  // Show it in the count now, without waiting for the queue to be read back.
  if (!state.events.some((e) => e.id === event.id)) setState({ events: [...state.events, event] });

  if (!navigator.onLine) {
    return { kind: "queued", message: `${serial} saved on this device. It will be sent and checked when the connection returns` };
  }
  // Not awaited: the person goes on to the next bottle while this one travels. A send already running will take it
  // on its next pass, so this never queues up a send per scan.
  void syncNow();
  return { kind: "ok", message: `${serial} scanned` };
}

/** Removes a scan from the needs-attention list once someone has dealt with it. */
export async function dismissEvent(id: string): Promise<void> {
  await removeEvents([id]);
}

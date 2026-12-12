"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { backoffMs, planBottleResults } from "./sync-core";
import { MAX_BOTTLES_PER_CALL, type BottleBatchResponse, type BottleScan } from "../types/dispatch-scan";

/**
 * A device-side outbox for bottles scanned on the dispatch screen.
 *
 * A scan is answered on the device at once and put in the outbox. One loop sends everything waiting in a single call
 * whenever nothing is in flight, so a slow connection makes bigger groups and a fast one smaller groups, and 100
 * bottles are a handful of calls instead of 100. The server applies each bottle once (a repeat comes back as a
 * duplicate), so a group sent twice does no harm. Waiting scans are kept in localStorage per transfer, so a refresh or
 * a dropped connection does not lose them.
 */

export type BottleBatchOk = Extract<BottleBatchResponse, { ok: true }>;

export interface RefusedBottle {
  id: string;
  serial: string;
  message: string;
}

export interface ConfirmedCounts {
  batchCounts: Record<string, number>;
  serialCount: number;
}

export type CancelResult = { kind: "removed"; scan: BottleScan } | { kind: "inflight" | "sent" };

interface Options {
  transferId: string;
  send: (scans: BottleScan[]) => Promise<BottleBatchResponse>;
  /** Called after each answered group, with the scans that are still waiting behind it. */
  onConfirmed?: (response: BottleBatchOk, waiting: readonly BottleScan[]) => void;
}

const storageKey = (transferId: string) => `dispatch-outbox:v1:${transferId}`;

/** Fired on this tab whenever the saved outbox changes, so other parts of the page can follow it. */
const OUTBOX_EVENT = "dispatch-outbox-change";

function newId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function isScan(v: unknown): v is BottleScan {
  if (typeof v !== "object" || v === null) return false;
  const s = v as Record<string, unknown>;
  return typeof s.id === "string" && typeof s.serial === "string";
}

function load(transferId: string): BottleScan[] {
  try {
    const raw = window.localStorage.getItem(storageKey(transferId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter(isScan).map((s) => ({ id: s.id, serial: s.serial, batch: s.batch ?? null, pack: s.pack ?? null }))
      : [];
  } catch {
    return [];
  }
}

function save(transferId: string, scans: readonly BottleScan[]) {
  try {
    if (scans.length === 0) window.localStorage.removeItem(storageKey(transferId));
    else window.localStorage.setItem(storageKey(transferId), JSON.stringify(scans));
  } catch {
    // Storage full or blocked: the scans still go out from memory.
  }
  try {
    window.dispatchEvent(new Event(OUTBOX_EVENT));
  } catch {
    // Nothing is listening in this environment.
  }
}

/**
 * How many bottles of this transfer are saved on this device and not yet confirmed by the server. Lets the Confirm
 * dispatch bar stay off until the scan pop-up has finished sending, even after a refresh.
 */
export function useSavedBottleCount(transferId: string): number {
  return useSyncExternalStore(
    (onChange) => {
      window.addEventListener(OUTBOX_EVENT, onChange);
      window.addEventListener("storage", onChange);
      return () => {
        window.removeEventListener(OUTBOX_EVENT, onChange);
        window.removeEventListener("storage", onChange);
      };
    },
    () => load(transferId).length,
    () => 0,
  );
}

export function useBottleOutbox({ transferId, send, onConfirmed }: Options) {
  const queue = useRef<BottleScan[]>([]);
  const inFlight = useRef<BottleScan[]>([]);
  const running = useRef<Promise<void> | null>(null);
  const sendRef = useRef(send);
  const confirmedRef = useRef(onConfirmed);
  useEffect(() => {
    sendRef.current = send;
    confirmedRef.current = onConfirmed;
  });

  // Scans waiting or being sent. Drives "Sending N..." and keeps Done from closing on unsent bottles.
  const [pending, setPending] = useState(0);
  const [refused, setRefused] = useState<RefusedBottle[]>([]);
  // How many bottles the server said were already on the draft.
  const [alreadyOn, setAlreadyOn] = useState(0);
  const [confirmed, setConfirmed] = useState<ConfirmedCounts | null>(null);
  // Set while a group could not be sent and is waiting to be tried again.
  const [trouble, setTrouble] = useState<string | null>(null);

  const sync = useCallback(() => {
    const all = [...inFlight.current, ...queue.current];
    setPending(all.length);
    save(transferId, all);
  }, [transferId]);

  const run = useCallback((): Promise<void> => {
    if (running.current) return running.current;
    const loop = (async () => {
      let attempts = 0;
      while (queue.current.length > 0) {
        const group = queue.current.splice(0, MAX_BOTTLES_PER_CALL);
        inFlight.current = group;
        sync();
        let res: BottleBatchResponse;
        try {
          res = await sendRef.current(group);
        } catch {
          res = { ok: false, message: "Could not reach the server. The scans are kept and will be sent again", retry: true };
        }
        inFlight.current = [];
        if (res.ok) {
          attempts = 0;
          setTrouble(null);
          const plan = planBottleResults(group, res.results);
          if (plan.duplicates.length > 0) setAlreadyOn((n) => n + plan.duplicates.length);
          if (plan.refused.length > 0) {
            setRefused((prev) => [
              ...prev,
              ...plan.refused.map((r) => ({ id: r.scan.id, serial: r.scan.serial, message: r.message })),
            ]);
          }
          setConfirmed({ batchCounts: res.batchCounts, serialCount: res.serialCount });
          sync();
          confirmedRef.current?.(res, [...queue.current]);
        } else if (res.retry) {
          // Put the group back at the front and wait, longer each time, so a dead connection is not hammered.
          queue.current.unshift(...group);
          setTrouble(res.message);
          sync();
          await new Promise((resolve) => window.setTimeout(resolve, backoffMs(attempts)));
          attempts += 1;
        } else {
          // A rule the whole call broke will not pass by itself: show each bottle as not added instead of looping.
          setRefused((prev) => [...prev, ...group.map((s) => ({ id: s.id, serial: s.serial, message: res.message }))]);
          sync();
        }
      }
    })().finally(() => {
      running.current = null;
    });
    running.current = loop;
    return loop;
  }, [sync]);

  /** Answers a scan on the device and queues it. A bottle already waiting here comes back as a duplicate. */
  const enqueue = useCallback(
    (scan: Omit<BottleScan, "id">): "queued" | "duplicate" => {
      const waiting = [...inFlight.current, ...queue.current];
      if (waiting.some((s) => s.serial === scan.serial)) return "duplicate";
      queue.current.push({ ...scan, id: newId() });
      sync();
      void run();
      return "queued";
    },
    [run, sync],
  );

  /** Takes a bottle back out of the outbox if it has not been sent yet. */
  const cancel = useCallback(
    (serial: string): CancelResult => {
      const i = queue.current.findIndex((s) => s.serial === serial);
      if (i >= 0) {
        const [scan] = queue.current.splice(i, 1);
        sync();
        return { kind: "removed", scan };
      }
      return inFlight.current.some((s) => s.serial === serial) ? { kind: "inflight" } : { kind: "sent" };
    },
    [sync],
  );

  /** Resolves when everything waiting has been answered. */
  const drain = useCallback(() => run(), [run]);

  /** Bottles waiting or in flight for one box, so a screen can add them to the server's count. */
  const pendingFor = useCallback((batch: string | null): number => {
    return [...inFlight.current, ...queue.current].filter((s) => s.batch === batch).length;
  }, []);

  // Scans saved by an earlier visit (a refresh, a closed tab, a dropped connection) go out again on open.
  useEffect(() => {
    const saved = load(transferId);
    if (saved.length === 0) return;
    const have = new Set([...inFlight.current, ...queue.current].map((s) => s.id));
    queue.current.push(...saved.filter((s) => !have.has(s.id)));
    sync();
    void run();
  }, [transferId, run, sync]);

  // Retry at once when the connection comes back, instead of waiting out the backoff.
  useEffect(() => {
    const onOnline = () => {
      if (queue.current.length > 0) void run();
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [run]);

  // Leaving the page with unsent bottles asks first. (They are kept either way, and go out on the next visit.)
  useEffect(() => {
    if (pending === 0) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [pending]);

  return {
    enqueue,
    cancel,
    drain,
    pendingFor,
    pending,
    refused,
    dismissRefused: (id: string) => setRefused((prev) => prev.filter((r) => r.id !== id)),
    clearRefused: () => setRefused([]),
    alreadyOn,
    clearAlreadyOn: () => setAlreadyOn(0),
    confirmed,
    resetConfirmed: () => setConfirmed(null),
    trouble,
  };
}

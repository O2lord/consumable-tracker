"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Refreshes a screen from the server ONCE after scanning has paused, instead of after every scan.
 *
 * A refresh costs a full round trip to the database (several seconds on a slow link), and server calls from one page
 * run one at a time, so refreshing per scan makes a fast scanner build a queue and shows a snapshot that was read
 * before the latest scans were written. Here the scans themselves stay on the device and in the sync loop's batches,
 * and the screen asks the server for fresh numbers only when:
 *   - `settled` is true (nothing for this screen is waiting to be sent or being sent), and
 *   - nothing has been scanned for `delayMs` (a pause in scanning, not just a gap between two bottles).
 *
 * Call the returned function after each scan. It does no network work itself: it only notes that the screen is out of
 * date. A new scan before the pause ends cancels the pending refresh.
 */
export function useSettledRefresh({
  refresh,
  settled,
  delayMs = 1_500,
}: {
  refresh: () => void | Promise<void>;
  settled: boolean;
  delayMs?: number;
}): () => void {
  const [tick, setTick] = useState(0);
  const stale = useRef(false);
  const latest = useRef(refresh);
  useEffect(() => {
    latest.current = refresh;
  }, [refresh]);

  const markChanged = useCallback(() => {
    stale.current = true;
    setTick((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!settled || !stale.current) return;
    const id = window.setTimeout(() => {
      stale.current = false;
      void latest.current();
    }, delayMs);
    return () => window.clearTimeout(id);
  }, [settled, tick, delayMs]);

  return markChanged;
}

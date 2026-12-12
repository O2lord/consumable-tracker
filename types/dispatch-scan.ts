// What a dispatch scan sends back to the screen. A scanned box (BT...) returns `batch`, which becomes
// the active batch; a scanned bottle (CT...) returns `batchCount` when it was scanned under a box.

import type { ScanResult } from "@/components/scanner/ScanSession";
import type { DispatchBatchInfo } from "@/server/services/transfer.service";

export type { DispatchBatchInfo };

export interface DispatchScanResult extends ScanResult {
  /** Set when the scan was a box label. */
  batch?: DispatchBatchInfo;
  /** Bottles of the active batch on the draft after this scan. */
  batchCount?: number;
}

// --- bottles sent in batches ----------------------------------------------------------------------------------
// Bottle scans on the dispatch screen are answered on the device at once and sent to the server in groups, so a
// whole pack of 100 is a handful of calls instead of 100.

/** One bottle waiting to be sent, with the box and pack that were open when it was scanned. */
export interface BottleScan {
  /** Made on the device when the bottle is scanned. Ties the server's answer to the scan. */
  id: string;
  serial: string;
  /** The box the bottle must belong to, if one was open. */
  batch: string | null;
  /** The pack the bottle must belong to, if "send bottles from this pack" was chosen. */
  pack: string | null;
}

/** What happened to one bottle. `duplicate` means it was already on this draft. */
export interface BottleScanOutcome {
  id: string;
  kind: "ok" | "duplicate" | "error";
  message: string;
}

export type BottleBatchResponse =
  | {
      ok: true;
      results: BottleScanOutcome[];
      /** Bottles of each touched batch on the draft after this call, by batch code. */
      batchCounts: Record<string, number>;
      /** Bottles on the whole draft after this call. */
      serialCount: number;
    }
  | {
      ok: false;
      message: string;
      /** True when it was a passing problem (database or connection), so the same scans can be sent again. */
      retry: boolean;
    };

/** The most bottles one call takes. */
export const MAX_BOTTLES_PER_CALL = 100;

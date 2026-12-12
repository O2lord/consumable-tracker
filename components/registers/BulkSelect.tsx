"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { FormDialogProvider } from "@/components/forms/FormDialog";
import { ghostButtonClass } from "@/components/ui/styles";
import { RequestReturnManyForm, SendOnManyForm } from "@/app/(app)/lab/usage/handoffs/HandoffForms";

/**
 * What can be done with a Collection register row:
 *   here     the bottle is in this book and can be sent on (green)
 *   askable  it was sent on and confirmed, so it can be asked for back (amber)
 *   locked   waiting at the other location, already asked for, or passed on again: nothing to tick
 */
export type RowKind = "here" | "askable" | "locked";

/** Which job the tick boxes are for. Send ticks bottles that are here; ask ticks bottles that were sent and confirmed. */
export type BulkMode = "send" | "ask";

const KIND_FOR_MODE: Record<BulkMode, RowKind> = { send: "here", ask: "askable" };

interface Selection {
  /** Set while the tick boxes are showing (the Hand-offs pop-up starts it and closes itself). */
  mode: BulkMode | null;
  start: (mode: BulkMode) => void;
  stop: () => void;
  picked: Set<string>;
  toggle: (id: string) => void;
  setMany: (ids: string[], on: boolean) => void;
}

const SelectionContext = createContext<Selection | null>(null);

function useSelection(): Selection {
  const s = useContext(SelectionContext);
  if (!s) throw new Error("BulkSelect pieces must sit inside <BulkSelectProvider>");
  return s;
}

/** For the Hand-offs pop-up: start a send or an ask-back pick. */
export function useBulkStart(): (mode: BulkMode) => void {
  return useSelection().start;
}

/**
 * Holds which Collection register rows are ticked and draws the bar along the bottom while picking. The flow: the
 * Hand-offs pop-up's Send / Ask for back button closes the pop-up and calls start(); the tick boxes appear; the person
 * ticks bottles; the bar at the bottom has the destination (for Send), a note and the final button.
 */
export function BulkSelectProvider({
  workLocationId,
  destinations,
  children,
}: {
  workLocationId: string;
  destinations: { id: string; name: string }[];
  children: ReactNode;
}) {
  const [mode, setMode] = useState<BulkMode | null>(null);
  const [picked, setPicked] = useState<Set<string>>(() => new Set());

  const start = useCallback((m: BulkMode) => {
    setPicked(new Set());
    setMode(m);
  }, []);
  const stop = useCallback(() => {
    setMode(null);
    setPicked(new Set());
  }, []);
  const toggle = useCallback((id: string) => {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  const setMany = useCallback((ids: string[], on: boolean) => {
    setPicked((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }, []);
  const value = useMemo(() => ({ mode, start, stop, picked, toggle, setMany }), [mode, start, stop, picked, toggle, setMany]);
  const ids = [...picked];

  // The bar is fixed to the bottom of the screen but must stay inside the page column (clear of the sidebar), so it
  // takes its left edge and width from a marker that sits in the column. It follows the sidebar opening and closing.
  const marker = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ left: number; width: number } | null>(null);
  useEffect(() => {
    const el = marker.current;
    if (!mode || !el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      setBox({ left: r.left, width: r.width });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [mode]);

  return (
    <SelectionContext.Provider value={value}>
      {children}
      {mode ? (
        <>
          {/* Marks the column and leaves room under the table so the bar never covers the last rows. */}
          <div ref={marker} aria-hidden className="h-20" />
          <div
            role="region"
            aria-label={mode === "send" ? "Send selected bottles" : "Ask for selected bottles back"}
            style={box ? { left: box.left, width: box.width } : { visibility: "hidden" }}
            className="fixed bottom-4 z-40 flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-surface px-4 py-3 shadow-xl"
          >
          <div className="min-w-32">
            <p className="text-sm font-semibold">{ids.length === 0 ? "Tick the bottles" : `${ids.length} selected`}</p>
            <p className="text-xs text-zinc-500">{mode === "send" ? "Bottles that are here" : "Bottles that were sent and confirmed"}</p>
          </div>
          <div className="ml-auto flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2">
            <FormDialogProvider onSucceeded={stop}>
              {mode === "send" ? (
                <SendOnManyForm entryIds={ids} workLocationId={workLocationId} destinations={destinations} inline />
              ) : (
                <RequestReturnManyForm entryIds={ids} workLocationId={workLocationId} inline />
              )}
            </FormDialogProvider>
            <button type="button" className={ghostButtonClass} onClick={stop}>
              Cancel
            </button>
          </div>
          </div>
        </>
      ) : null}
    </SelectionContext.Provider>
  );
}

/** The tick box cell on one row. Only while picking (the whole column is absent otherwise). Rows that do not fit the job are greyed. */
export function RowCheck({ id, kind, label, className }: { id: string; kind: RowKind; label: string; className?: string }) {
  const { mode, picked, toggle } = useSelection();
  if (!mode) return null;
  return (
    <td className={className}>
      <input
        type="checkbox"
        aria-label={`Select ${label}`}
        disabled={kind !== KIND_FOR_MODE[mode]}
        checked={picked.has(id)}
        onChange={() => toggle(id)}
        className="h-4 w-4 accent-[var(--brand)] disabled:opacity-30"
      />
    </td>
  );
}

/** The header cell with the select-all tick box: ticks (or clears) every row on this page that fits the job. */
export function SelectAllCheck({ rows, className }: { rows: { id: string; kind: RowKind }[]; className?: string }) {
  const { mode, picked, setMany } = useSelection();
  if (!mode) return null;
  const ids = rows.filter((r) => r.kind === KIND_FOR_MODE[mode]).map((r) => r.id);
  const all = ids.length > 0 && ids.every((id) => picked.has(id));
  return (
    <th className={className}>
      <input
        type="checkbox"
        aria-label="Select all bottles on this page"
        disabled={ids.length === 0}
        checked={all}
        onChange={() => setMany(ids, !all)}
        className="h-4 w-4 accent-[var(--brand)] disabled:opacity-30"
      />
    </th>
  );
}

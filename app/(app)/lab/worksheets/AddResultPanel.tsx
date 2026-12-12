"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { useSerialScanner } from "@/components/scanner/useSerialScanner";
import { Modal } from "@/components/ui/Modal";
import { ghostButtonClass, inputClass, warnCalloutClass } from "@/components/ui/styles";
import { useToast } from "@/components/ui/Toast";
import { normalizeInvoiceNumber, type Worksheet } from "@/lib/worksheets";
import { searchBottlesAction, type BottleChoice } from "./actions";
import { PICK_BOTTLE_EVENT, type PickBottleDetail } from "./CollectionRegisterPanel";
import { ResultEntryForm, type ResultTarget } from "./ResultEntryForm";

// Loaded only when the camera is opened, so the decoder stays out of the page's first load.
const CameraScanner = dynamic(() => import("@/components/scanner/CameraScanner").then((m) => m.CameraScanner), { ssr: false });

interface Props {
  worksheet: Worksheet;
  workLocationId: string;
  /** The title typed above the panel ("Call"), put on every result saved from it. Blank means none. */
  title: string;
}

/**
 * Adds results to the open worksheet. The search is on the page and the cells for the chosen bottle open in a pop-up, which
 * closes after each save and hands the cursor back to the search, because staff enter dozens in a row. Type an IN,
 * the day code written in the book's margin (T14), a patient name or a hospital number; the matching collected bottles list under the box and the IN of the one picked is
 * what gets recorded. Enter picks the first match, or the typed IN when nothing matches. After a save the search clears and
 * takes the cursor back, and the test type and reagent serial stay for the next line.
 *
 * Scanning: a USB scanner in keyboard mode types the IN and presses Enter into the box; one in USB serial (CDC) mode, which
 * is what a Mac needs, is read through useSerialScanner (picked once from Devices in the top bar); the camera is the stand-in.
 * Whatever the route, the code is looked up fresh on the server and the exact IN is picked, so a scan never races the
 * typing search or lands on a bottle from an older, shorter search.
 */
export function AddResultPanel({ worksheet, workLocationId, title }: Props) {
  const toast = useToast();
  const searchRef = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState("");
  const [bottles, setBottles] = useState<BottleChoice[]>([]);
  const [searching, setSearching] = useState(false);
  // The text the list on screen answers, so "nothing matches" is never said while the next search is still waiting.
  const [answeredFor, setAnsweredFor] = useState("");
  const [searchError, setSearchError] = useState<string | null>(null);
  const [target, setTarget] = useState<ResultTarget | null>(null);
  const [kept, setKept] = useState({ testType: "", reagentSerial: "" });
  const [cameraOpen, setCameraOpen] = useState(false);
  // True while a scan or Enter is being looked up, so a second one waits instead of picking twice.
  const resolving = useRef(false);
  // Only the newest request may update the list, so a slow answer for older text never shows.
  const newest = useRef(0);

  const typedIn = normalizeInvoiceNumber(q);
  const searchable = q.replace(/\s+/g, "").length >= 2;
  // What is shown follows the box: text that is too short, or a bottle already chosen, shows no list, whatever an older
  // search left in state.
  const active = searchable && !target;
  const list = active ? bottles : [];
  const isSearching = active && searching;
  const shownError = active ? searchError : null;

  useEffect(() => {
    // Whatever is still on its way for older text is dropped.
    const ticket = ++newest.current;
    if (!searchable || target) return;
    const timer = setTimeout(async () => {
      setSearching(true);
      let result;
      try {
        result = await searchBottlesAction({ q, worksheetCode: worksheet.code, locationId: workLocationId });
      } catch {
        result = { ok: false as const, error: "Could not search just now. Check your connection and try again." };
      }
      if (ticket !== newest.current) return;
      setSearching(false);
      setAnsweredFor(q);
      if (result.ok) {
        setBottles(result.bottles);
        setSearchError(null);
      } else {
        setBottles([]);
        setSearchError(result.error);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [q, searchable, target, worksheet.code, workLocationId]);

  // A bottle clicked in the collection register panel opens the same pop-up as picking it from the search.
  useEffect(() => {
    const onPick = (e: Event) => {
      const d = (e as CustomEvent<PickBottleDetail>).detail;
      if (!d?.invoiceNumber) return;
      setCameraOpen(false);
      setTarget({ invoiceNumber: d.invoiceNumber, collectionEntryId: d.collectionEntryId, initials: d.initials });
    };
    window.addEventListener(PICK_BOTTLE_EVENT, onPick);
    return () => window.removeEventListener(PICK_BOTTLE_EVENT, onPick);
  }, []);

  const choose = (b: BottleChoice) =>
    setTarget({ invoiceNumber: b.invoiceNumber, collectionEntryId: b.collectionEntryId, initials: b.initials });

  const chooseTyped = () => {
    if (typedIn) setTarget({ invoiceNumber: typedIn });
  };

  /**
   * Looks the text up now (not from the list on screen, which may still be answering shorter text) and picks the bottle:
   * the exact IN when there is one, else the first match. A scan picks only a sure match (exact IN, or the only hit);
   * otherwise the code is left in the box so the person sees what it found. Enter with no match records the typed IN.
   */
  const pick = async (text: string, fromScan: boolean) => {
    const raw = text.trim();
    if (!raw || resolving.current) return;
    resolving.current = true;
    try {
      let found: BottleChoice[] = [];
      try {
        const r = await searchBottlesAction({ q: raw, worksheetCode: worksheet.code, locationId: workLocationId });
        if (!r.ok) {
          setQ(raw);
          setSearchError(r.error);
          return;
        }
        found = r.bottles;
      } catch {
        setQ(raw);
        setSearchError("Could not search just now. Check your connection and try again.");
        return;
      }
      const typed = normalizeInvoiceNumber(raw);
      const exact = typed ? found.find((b) => b.invoiceNumber === typed) : undefined;
      if (exact) return choose(exact);
      if (fromScan) {
        if (found.length === 1) return choose(found[0]);
        setQ(raw);
        setBottles(found);
        setAnsweredFor(raw);
        setSearchError(null);
        return;
      }
      if (found.length > 0) return choose(found[0]);
      if (typed) setTarget({ invoiceNumber: typed });
    } finally {
      resolving.current = false;
    }
  };

  // A scanner (USB serial or camera) sends the whole code at once.
  const onScan = (code: string) => {
    setCameraOpen(false);
    return pick(code, true);
  };
  const { canUseSerial, serialConnected, serialError } = useSerialScanner(onScan, Boolean(target));

  const done = (message: string, keep: { testType: string; reagentSerial: string }) => {
    toast?.success(message);
    setKept(keep);
    setTarget(null);
    setQ("");
    setBottles([]);
    setSearchError(null);
    // The form unmounts with the target, so the cursor goes back to the search box for the next IN.
    requestAnimationFrame(() => searchRef.current?.focus());
  };

  // Closing the pop-up without saving: back to the search, with what was typed still in the box.
  const cancelEntry = () => {
    setTarget(null);
    requestAnimationFrame(() => searchRef.current?.focus());
  };

  const exactBottle = typedIn ? list.some((b) => b.invoiceNumber === typedIn) : false;

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4">
      <h2 className="font-medium">Add a result</h2>

      {/* The search stays on the page; the cells for the chosen bottle open in a pop-up (below). */}
      {(
        <>
          <input
            ref={searchRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              void pick(e.currentTarget.value, false);
            }}
            placeholder="IN, day code (T14), patient name or hospital number"
            autoComplete="off"
            autoFocus
            className={`${inputClass} w-full max-w-md`}
            aria-label="Find the bottle by IN, day code, patient name or hospital number"
          />

          {cameraOpen ? (
            <CameraScanner onCode={(code) => void onScan(code)} paused={false} onClose={() => setCameraOpen(false)} />
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => setCameraOpen(true)} className={`${ghostButtonClass} py-1`}>
                Scan with camera
              </button>
              {serialConnected ? (
                <span className="text-xs text-muted">USB scanner connected.</span>
              ) : serialError ? (
                <span className="text-xs text-bad">Could not open the scanner. {serialError}</span>
              ) : canUseSerial ? (
                <span className="text-xs text-muted">USB scanner: connect it from Devices in the top bar.</span>
              ) : null}
            </div>
          )}

          {isSearching ? (
            <p role="status" className="text-sm text-zinc-500">
              Searching...
            </p>
          ) : null}
          {shownError ? (
            <p role="alert" className={warnCalloutClass}>
              {shownError}
            </p>
          ) : null}

          {list.length > 0 ? (
            <ul className="flex max-w-3xl flex-col divide-y divide-line rounded-lg border border-line">
              {list.map((b) => (
                <li key={`${b.collectionEntryId}-${b.invoiceNumber}`}>
                  <button
                    type="button"
                    onClick={() => choose(b)}
                    className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 text-left text-sm hover:bg-brand-soft"
                  >
                    <span className="font-mono font-medium">{b.invoiceNumber}</span>
                    <span>{b.initials ?? "-"}</span>
                    <span className="text-zinc-500">{b.testRefs.join(", ") || "-"}</span>
                    <span className="text-zinc-500">
                      {b.dayCode} at {b.time}
                    </span>
                    {b.fits ? <span className="text-xs font-medium text-green-700">Fits this worksheet</span> : null}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}

          {searchable && !isSearching && list.length === 0 && !shownError && answeredFor === q ? (
            <p className="text-sm text-zinc-500">No collected bottle in the last few days matches that.</p>
          ) : null}

          {typedIn && !exactBottle && !isSearching ? (
            <div>
              <button type="button" onClick={chooseTyped} className="text-sm underline">
                Record {typedIn} without a bottle
              </button>
              <span className="ml-2 text-xs text-zinc-500">It will show as not in the collection register.</span>
            </div>
          ) : null}
        </>
      )}

      {target ? (
        <Modal title={`Add a result: ${worksheet.name}`} onClose={cancelEntry} wide>
          <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
            <span className="rounded-lg bg-brand-soft px-2 py-1 font-mono font-medium">{target.invoiceNumber}</span>
            {target.initials ? <span className="text-zinc-500">{target.initials}</span> : null}
            {target.collectionEntryId ? null : <span className="text-zinc-500">Not in the collection register</span>}
            <span className="text-zinc-500">{title ? `Saved under "${title}"` : "No title: filed under the duty period of the time it is saved"}</span>
          </div>
          <ResultEntryForm
            key={target.invoiceNumber}
            worksheet={worksheet}
            workLocationId={workLocationId}
            target={target}
            title={title}
            initial={{ testType: kept.testType, reagentSerial: kept.reagentSerial }}
            onSaved={done}
            extra={
              <button type="button" onClick={cancelEntry} className={`${ghostButtonClass} py-2`}>
                Cancel
              </button>
            }
          />
        </Modal>
      ) : null}
    </section>
  );
}

"use client";

import { useState, type FormEvent } from "react";
import { ScanSession } from "@/components/scanner/ScanSession";
import { buttonClass, ghostButtonClass, inputClass, warnCalloutClass } from "@/components/ui/styles";
import { isValidCartonCode, isValidPackCode } from "@/lib/serial";
import { submitScan } from "@/offline/sync";
import type { BottlePackReceipt, CartonReceipt } from "@/server/services/receive.service";
import { receiveBottlePackAction, receiveCartonAction, scanCartonLabelAction, scanPackLabelAction } from "./actions";

interface Props {
  transferId: string;
  code: string;
  /** Who is scanning. Bottle scans queued on this device are only ever sent under this person's sign-in. */
  userId: string;
  label: string;
  onChanged?: () => void;
  compact?: boolean;
  historyPopup?: boolean;
  historyContainer?: HTMLElement | null;
}

function refocusScanner() {
  window.setTimeout(() => document.querySelector<HTMLInputElement>("input[data-autofocus]")?.focus(), 0);
}

/**
 * The one scanner of the receiving screens. It works out from the label what was scanned:
 * - a bottle: saved on this device first, then sent (works through a dropped connection);
 * - a carton (CN) sent whole: the receiver says whether it arrived intact. Yes receives every bottle of it at once;
 *   no opens its checklist, and its packs are then scanned one by one;
 * - a carton (CN) sent in part: opens its checklist, and its packs are then scanned one by one;
 * - a pack (PK) of bottles: the receiver says whether it arrived intact, or how many bottles did, before anything
 *   is received. Nothing is received until they answer, so the scanner waits;
 * - a pack or roll of bulk stock: received straight away.
 * Pack and carton labels are checked on the server, so they need a connection.
 */
export function ReceiveScanner({ transferId, code, userId, label, onChanged, compact, historyPopup, historyContainer }: Props) {
  const [pack, setPack] = useState<BottlePackReceipt | null>(null);
  const [carton, setCarton] = useState<CartonReceipt | null>(null);
  // A carton sent whole is asked about first; "Not intact" switches to its checklist of packs.
  const [checkingPacks, setCheckingPacks] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const askingCarton = carton !== null && carton.whole && !checkingPacks && carton.bottlesReceived < carton.bottles;

  return (
    <div className="flex flex-col gap-3">
      <ScanSession
        compact={compact}
        historyPopup={historyPopup}
        historyContainer={historyContainer}
        label={pack ? "Answer for the pack below first" : askingCarton ? "Answer for the carton below first" : label}
        disabled={pack !== null || askingCarton}
        onChanged={onChanged}
        onScan={async (value) => {
          setNotice(null);
          if (isValidCartonCode(value)) {
            const r = await scanCartonLabelAction(transferId, value);
            // A carton that is already fully received needs no answer, so it is only reported.
            if (r.carton && !(r.carton.whole && r.carton.bottlesReceived >= r.carton.bottles)) {
              setCarton(r.carton);
              setCheckingPacks(false);
            }
            return r;
          }
          if (isValidPackCode(value)) {
            const r = await scanPackLabelAction(transferId, code, value);
            if (r.pack) setPack(r.pack);
            return r;
          }
          return submitScan({ transferId, transferCode: code, serial: value, userId });
        }}
      />

      {carton && askingCarton ? (
        <CartonQuestion
          key={carton.code}
          transferId={transferId}
          code={code}
          carton={carton}
          onCheckPacks={() => setCheckingPacks(true)}
          onCancel={() => {
            setCarton(null);
            refocusScanner();
          }}
          onAnswered={(result) => {
            setCarton(null);
            setNotice({ ok: result.kind !== "error", text: result.message });
            onChanged?.();
            refocusScanner();
          }}
        />
      ) : null}

      {carton && !askingCarton ? <CartonCard carton={carton} onClose={() => setCarton(null)} /> : null}

      {pack ? (
        <PackQuestion
          key={pack.code}
          transferId={transferId}
          code={code}
          pack={pack}
          onCancel={() => {
            setPack(null);
            refocusScanner();
          }}
          onAnswered={(result) => {
            setPack(null);
            setNotice({ ok: result.kind !== "error", text: result.message });
            if (result.carton) setCarton((now) => (now && now.code === result.carton?.code ? (result.carton ?? now) : now));
            onChanged?.();
            refocusScanner();
          }}
        />
      ) : null}

      {notice ? (
        <p role="status" className={`text-sm ${notice.ok ? "text-ok" : "text-bad"}`}>
          {notice.text}
        </p>
      ) : null}
    </div>
  );
}

function CartonCard({ carton, onClose }: { carton: CartonReceipt; onClose: () => void }) {
  const left = Math.max(0, carton.packsOnTransfer - carton.packsScanned);
  return (
    <section className="flex flex-col gap-2 rounded-xl border border-line bg-page p-3 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span>
          Carton <span className="font-mono font-semibold">{carton.code}</span> · {carton.itemName}
        </span>
        <button type="button" onClick={onClose} className="text-sm text-muted underline">
          Done with this carton
        </button>
      </div>
      <p>
        <span className="font-medium text-ok">
          {carton.packsScanned} of {carton.packsOnTransfer}
        </span>{" "}
        {carton.packsOnTransfer === 1 ? "pack" : "packs"} received.
        {left > 0 ? ` Scan the label on each of the other ${left}.` : " All of its packs are in."}
      </p>
      {carton.looseBottles > 0 ? (
        <p className="text-zinc-500">
          {carton.looseBottles} bottle{carton.looseBottles === 1 ? "" : "s"} in this carton are not in a pack. Scan them one
          by one.
        </p>
      ) : null}
    </section>
  );
}

function CartonQuestion({
  transferId,
  code,
  carton,
  onCheckPacks,
  onCancel,
  onAnswered,
}: {
  transferId: string;
  code: string;
  carton: CartonReceipt;
  onCheckPacks: () => void;
  onCancel: () => void;
  onAnswered: (result: Awaited<ReturnType<typeof receiveCartonAction>>) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const packsLabel = `${carton.packsOnTransfer} ${carton.packsOnTransfer === 1 ? "pack" : "packs"}`;

  async function confirmIntact() {
    setBusy(true);
    setError(null);
    try {
      const result = await receiveCartonAction(transferId, code, carton.code);
      if (result.kind === "error") setError(result.message);
      else onAnswered(result);
    } catch {
      setError("Could not save that. Check the connection and try again");
    }
    setBusy(false);
  }

  return (
    <section className={`flex flex-col gap-3 ${warnCalloutClass}`}>
      <div className="flex flex-col gap-0.5">
        <span>
          Carton <span className="font-mono font-semibold">{carton.code}</span> · {carton.itemName}
        </span>
        <span className="font-medium">
          Is the carton complete and intact? It holds {packsLabel}.
        </span>
        {carton.packsScanned > 0 ? (
          <span className="text-xs">
            {carton.packsScanned} of {carton.packsOnTransfer} {carton.packsOnTransfer === 1 ? "pack was" : "packs were"} already scanned in.
          </span>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy} onClick={confirmIntact} className={`${buttonClass} disabled:opacity-60`}>
          {busy ? "Saving..." : `Complete, all ${packsLabel} arrived`}
        </button>
        <button type="button" disabled={busy} onClick={onCheckPacks} className={ghostButtonClass}>
          Not complete, check the packs
        </button>
        <button type="button" disabled={busy} onClick={onCancel} className="text-sm underline">
          Cancel
        </button>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-bad">
          {error}
        </p>
      ) : null}
    </section>
  );
}

function PackQuestion({
  transferId,
  code,
  pack,
  onCancel,
  onAnswered,
}: {
  transferId: string;
  code: string;
  pack: BottlePackReceipt;
  onCancel: () => void;
  onAnswered: (result: Awaited<ReturnType<typeof receiveBottlePackAction>>) => void;
}) {
  const [counting, setCounting] = useState(false);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function answer(arrived: number | null) {
    setBusy(true);
    setError(null);
    try {
      const result = await receiveBottlePackAction(transferId, code, pack.code, arrived);
      if (result.kind === "error") setError(result.message);
      else onAnswered(result);
    } catch {
      setError("Could not save that. Check the connection and try again");
    }
    setBusy(false);
  }

  function submitCount(event: FormEvent) {
    event.preventDefault();
    const n = Number(value);
    if (value.trim() === "" || !Number.isInteger(n) || n < 0 || n > pack.bottles) {
      setError(`Enter a whole number of bottles from 0 to ${pack.bottles}`);
      return;
    }
    void answer(n);
  }

  return (
    <section className={`flex flex-col gap-3 ${warnCalloutClass}`}>
      <div className="flex flex-col gap-0.5">
        <span>
          Pack <span className="font-mono font-semibold">{pack.code}</span> · {pack.itemName}
        </span>
        <span className="font-medium">Is the pack intact? It holds {pack.bottles} bottles.</span>
        {pack.received > 0 ? <span className="text-xs">{pack.received} of its bottles were already scanned in.</span> : null}
      </div>

      {counting ? (
        <form onSubmit={submitCount} className="flex flex-wrap items-center gap-2">
          <input
            type="number"
            min={0}
            max={pack.bottles}
            step={1}
            required
            autoFocus
            inputMode="numeric"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            aria-label={`Bottles of ${pack.code} that arrived`}
            className={`${inputClass} w-28`}
          />
          <span className="text-sm">bottles arrived</span>
          <button type="submit" disabled={busy} className={`${buttonClass} disabled:opacity-60`}>
            {busy ? "Saving..." : "Save"}
          </button>
          <button type="button" disabled={busy} onClick={() => setCounting(false)} className={ghostButtonClass}>
            Back
          </button>
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" disabled={busy} onClick={() => answer(null)} className={`${buttonClass} disabled:opacity-60`}>
            {busy ? "Saving..." : `Intact, all ${pack.bottles} arrived`}
          </button>
          <button type="button" disabled={busy} onClick={() => setCounting(true)} className={ghostButtonClass}>
            Not intact
          </button>
          <button type="button" disabled={busy} onClick={onCancel} className="text-sm underline">
            Cancel
          </button>
        </div>
      )}
      {error ? (
        <p role="alert" className="text-sm text-bad">
          {error}
        </p>
      ) : null}
    </section>
  );
}

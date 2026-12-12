"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { buttonClass, inputClass } from "@/components/ui/styles";
import { Select } from "@/components/ui/Dropdown";
import type { ControlNo, Worksheet } from "@/lib/worksheets";
import { addControlAction, addResultAction } from "./actions";

export interface ResultTarget {
  invoiceNumber: string;
  /** The collected bottle the IN was picked from. Missing when the IN is not in the collection register. */
  collectionEntryId?: string;
  /** Initials of the patient, when the bottle has a name. */
  initials?: string | null;
}

export interface ResultInitial {
  values?: Record<string, number>;
  testType?: string | null;
  reagentSerial?: string | null;
}

interface Props {
  worksheet: Worksheet;
  workLocationId: string;
  /** The patient line's IN. Leave out for a control row (give controlNo instead). */
  target?: ResultTarget;
  /** Makes this a Q Control I or II row: no IN, no patient. */
  controlNo?: ControlNo;
  /** The title typed on the line ("Call"). Leave out for none. */
  title?: string | null;
  /** Put the cursor on the first cell when the form appears. Off for the controls block, so it does not take it from the search box. */
  focusOnMount?: boolean;
  /** The row this repeats (same book, same day). Leave out for a first entry. */
  repeatOfId?: string;
  initial?: ResultInitial;
  submitLabel?: string;
  /** Called with the server's message after the line is saved. */
  onSaved: (message: string, kept: { testType: string; reagentSerial: string }) => void;
  /** Extra button beside Save, for example Cancel. */
  extra?: React.ReactNode;
}

/**
 * The cells of one result line for one worksheet, and the Save button. The first cell is focused when it appears; Tab
 * moves along the cells and Enter saves, so a whole line can be typed without the mouse. A refusal from the server shows
 * under the cells and keeps what was typed.
 */
export function ResultEntryForm({
  worksheet,
  workLocationId,
  target,
  controlNo,
  title,
  focusOnMount = true,
  repeatOfId,
  initial,
  submitLabel = "Save",
  onSaved,
  extra,
}: Props) {
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(worksheet.analytes.map((a) => [a.code, initial?.values?.[a.code]?.toString() ?? ""])),
  );
  const [testType, setTestType] = useState(initial?.testType ?? "");
  const [serial, setSerial] = useState(initial?.reagentSerial ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  // First cell: an analyte input, or the wrapper of the Test dropdown (whose button takes the focus).
  const firstRef = useRef<HTMLInputElement & HTMLDivElement>(null);

  // A new target (the next IN) puts the cursor back on the first cell. Inside a pop-up this waits a frame, because the
  // dialog moves the focus to its Close button when it opens, after this form has mounted.
  useEffect(() => {
    if (!focusOnMount) return;
    const frame = requestAnimationFrame(() => {
      const first = firstRef.current;
      if (first instanceof HTMLInputElement) first.focus();
      else (first as HTMLElement | null)?.querySelector<HTMLButtonElement>("button")?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [target?.invoiceNumber, focusOnMount]);

  const save = () => {
    setError(null);
    if (hasTestTypes && !controlNo && !testType) {
      setError("Choose the test first.");
      return;
    }
    startTransition(async () => {
      const result = controlNo
        ? await addControlAction({
            worksheetCode: worksheet.code,
            controlNo,
            title: title || undefined,
            values,
            repeatOfId,
            locationId: workLocationId,
          })
        : target
          ? await addResultAction({
              worksheetCode: worksheet.code,
              invoiceNumber: target.invoiceNumber,
              collectionEntryId: target.collectionEntryId,
              values,
              testType: testType || undefined,
              reagentSerial: serial || undefined,
              repeatOfId,
              title: title || undefined,
              locationId: workLocationId,
            })
          : { ok: false as const, error: "Choose a bottle first." };
      if (result.ok) onSaved(result.message, { testType, reagentSerial: serial });
      else setError(result.error);
    });
  };

  const hasTestTypes = Boolean(worksheet.testTypes?.length) && !controlNo;

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!pending) save();
      }}
    >
      <div className="flex flex-wrap items-end gap-3">
        {hasTestTypes ? (
          <div className="flex flex-col gap-1 text-sm">
            <span className="font-medium">
              Test
              <span className="ml-0.5 text-red-600" aria-hidden="true">
                *
              </span>
            </span>
            <div ref={firstRef} className="w-28">
              <Select
                name="testType"
                ariaLabel="Test"
                required
                value={testType}
                onChange={setTestType}
                placeholder="Choose"
                options={worksheet.testTypes!}
              />
            </div>
          </div>
        ) : null}

        {worksheet.analytes.map((a, i) => (
          <label key={a.code} className="flex flex-col gap-1 text-sm">
            <span className="font-medium">
              {a.label}
              {a.unit ? <span className="ml-1 font-normal text-zinc-500">{a.unit}</span> : null}
            </span>
            <input
              ref={i === 0 && !hasTestTypes ? firstRef : undefined}
              value={values[a.code] ?? ""}
              onChange={(e) => setValues((v) => ({ ...v, [a.code]: e.target.value }))}
              inputMode="decimal"
              autoComplete="off"
              maxLength={20}
              className={`${inputClass} w-24`}
              aria-label={a.label}
            />
          </label>
        ))}

        {worksheet.perRowSerial && !controlNo ? (
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Reagent serial</span>
            <input
              value={serial}
              onChange={(e) => setSerial(e.target.value)}
              autoComplete="off"
              maxLength={40}
              className={`${inputClass} w-40`}
            />
          </label>
        ) : null}

      </div>

      <div className="flex items-center gap-2">
        <button type="submit" disabled={pending} className={buttonClass}>
          {pending ? "Saving..." : submitLabel}
        </button>
        {extra}
      </div>

      <p className="text-xs text-zinc-500">Leave a cell blank, or type -, when that test was not done.</p>
      {error ? (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      ) : null}
    </form>
  );
}

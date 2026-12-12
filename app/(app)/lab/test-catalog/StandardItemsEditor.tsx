"use client";

import { useState } from "react";
import { MultiSelect } from "@/components/ui/Dropdown";
import { ghostButtonClass, inputClass } from "@/components/ui/styles";
import { acceptsDecimals } from "@/lib/units";

export interface ItemChoice {
  id: string;
  name: string;
  unit: string;
}

interface Props {
  /** The bulk item types that can be listed. Serialized items are scanned one by one, so they are not offered. */
  choices: ItemChoice[];
  /** What is saved for this test now. Names come with it so a deactivated item is still readable. */
  initial: { itemTypeId: string; name: string; unit: string; quantity: number }[];
}

const TIP =
  "The bulk items one run of this test normally uses. They come up when someone issues for this test and can be changed there. Nothing moves stock from here.";

/**
 * The list of items one run of a test uses, with a quantity for each. Rows are submitted as paired
 * `itemTypeId` / `quantity` fields in the same order. Saving an empty list clears the test's items.
 */
export function StandardItemsEditor({ choices, initial }: Props) {
  const [rows, setRows] = useState(initial.map((r) => ({ itemTypeId: r.itemTypeId, quantity: String(r.quantity) })));
  const [toAdd, setToAdd] = useState<string[]>([]);
  const [pickerKey, setPickerKey] = useState(0);

  const known = new Map<string, ItemChoice>([
    ...choices.map((c) => [c.id, c] as const),
    ...initial.map((r) => [r.itemTypeId, { id: r.itemTypeId, name: r.name, unit: r.unit }] as const),
  ]);
  const addable = choices.filter((c) => !rows.some((r) => r.itemTypeId === c.id));

  return (
    <div className="flex flex-col gap-2">
      <p className="flex items-center gap-1.5 text-sm font-medium">
        Items used per test
        <span className="group relative inline-flex">
          <span
            tabIndex={0}
            role="note"
            aria-label={TIP}
            className="inline-flex h-4 w-4 cursor-help items-center justify-center rounded-full border border-zinc-400 text-[10px] font-semibold leading-none text-zinc-500 outline-none focus-visible:ring-2 focus-visible:ring-zinc-400"
          >
            i
          </span>
          <span
            role="tooltip"
            className="pointer-events-none absolute left-0 top-full z-20 mt-1 hidden w-64 rounded-lg border border-line bg-surface px-3 py-2 text-xs font-normal text-zinc-600 shadow-lg group-focus-within:block group-hover:block"
          >
            {TIP}
          </span>
        </span>
      </p>
      {rows.length === 0 ? <p className="text-sm text-zinc-500">No items listed yet.</p> : null}
      {rows.map((row, index) => {
        const item = known.get(row.itemTypeId);
        return (
          <div key={row.itemTypeId} className="grid grid-cols-[1fr_7rem_auto] items-center gap-2">
            <span className="min-w-0 truncate text-sm">
              {item?.name ?? "Item"}
              {item ? <span className="text-zinc-500"> ({item.unit})</span> : null}
            </span>
            <input type="hidden" name="itemTypeId" value={row.itemTypeId} />
            <input
              name="quantity"
              type="number"
              min={acceptsDecimals(item?.unit) ? 0 : 1}
              step={acceptsDecimals(item?.unit) ? "any" : 1}
              required
              inputMode={acceptsDecimals(item?.unit) ? "decimal" : "numeric"}
              aria-label={`Quantity of ${item?.name ?? "item"} per test`}
              value={row.quantity}
              onChange={(e) => setRows(rows.map((r, i) => (i === index ? { ...r, quantity: e.target.value } : r)))}
              className={inputClass}
            />
            <button
              type="button"
              onClick={() => {
                setRows(rows.filter((_, i) => i !== index));
              }}
              className={ghostButtonClass}
              aria-label={`Remove ${item?.name ?? "item"}`}
            >
              Remove
            </button>
          </div>
        );
      })}
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          {/* Remounted after each add (the key) so the ticks go back to empty. */}
          <MultiSelect
            key={pickerKey}
            ariaLabel="Items to add"
            placeholder="Tick the items to add"
            options={addable.map((c) => ({ value: c.id, label: `${c.name} (${c.unit})` }))}
            onChange={setToAdd}
          />
        </div>
        <button
          type="button"
          disabled={toAdd.length === 0}
          onClick={() => {
            setRows([...rows, ...toAdd.map((id) => ({ itemTypeId: id, quantity: "1" }))]);
            setToAdd([]);
            setPickerKey((k) => k + 1);
          }}
          className={ghostButtonClass}
        >
          {toAdd.length > 1 ? `Add ${toAdd.length}` : "Add"}
        </button>
      </div>
    </div>
  );
}

"use client";

import { useState } from "react";
import {
  CONTAINER_TYPE_SUGGESTIONS,
  ITEM_CATEGORIES,
  ITEM_CATEGORY_LABELS,
  PACK_SIZE_MAX,
  SERVICE_ROLES,
  TRACKING_MODES,
  type ItemCategory,
} from "@/server/domain/types";
import { Field } from "@/components/ui/Field";
import { Combobox, MultiSelect, Select } from "@/components/ui/Dropdown";
import { inputClass, warnCalloutClass } from "@/components/ui/styles";
import { acceptsDecimals, convertAmount, formatQuantity, planUnitChange, unitOfMeasureOptions } from "@/lib/units";

/** What the form needs from an existing item type. Plain values only, so it can cross from the server page. */
export interface ItemTypeFormRow {
  id: string;
  code: string;
  name: string;
  labIds: string[];
  labelCode: string | null;
  category: string;
  trackingMode: (typeof TRACKING_MODES)[number];
  containerType: string | null;
  unitOfMeasure: string;
  reorderLevel: number;
  packSize: number;
  packsPerCarton: number | null;
  testsPerUnit: number | null;
  coldStorage: boolean;
  benchSupply: boolean;
  allowedServiceRoles: string[] | null;
}

const CATEGORY_OPTIONS = ITEM_CATEGORIES.map((value) => ({ value, label: ITEM_CATEGORY_LABELS[value] }));

/** A saved category that is not one of the three (an old row not yet migrated) is shown as a lab supply. */
const asCategory = (value: string | undefined): ItemCategory =>
  (ITEM_CATEGORIES as readonly string[]).includes(value ?? "") ? (value as ItemCategory) : "LAB_SUPPLY";

/** A lab to pick: the location's id and its name. */
export interface LabOption {
  value: string;
  label: string;
}

/**
 * The add and edit fields for an item type. The fields that apply depend on the category:
 * - Sample container: container type, tracking mode (serial by default), pack size. No bench supply option.
 * - Reagent: a quantity item counted in tests (how many tests one container covers), so no bottle label, container
 *   type, tracking mode or separate pack size.
 * - Lab supply: tracking mode (quantity by default; blood bags are serial), pack size, bench supply. No container type.
 * The label code follows tracking mode, not category: it shows whenever the item is serial.
 * Fields that do not apply are not drawn, so they are not submitted and the server stores them empty.
 */
export function ItemTypeFields({ row, labs }: { row?: ItemTypeFormRow; labs: readonly LabOption[] }) {
  const [category, setCategory] = useState<ItemCategory>(asCategory(row?.category ?? "SAMPLE_CONTAINER"));
  const [tracking, setTracking] = useState<(typeof TRACKING_MODES)[number]>(row?.trackingMode ?? "SERIAL");
  const reagent = category === "REAGENT";
  const sampleContainer = category === "SAMPLE_CONTAINER";
  const labSupply = category === "LAB_SUPPLY";
  // Picking a category on a new item sets the usual tracking mode for it. An existing item keeps its own.
  const chooseCategory = (next: string) => {
    const value = asCategory(next);
    setCategory(value);
    if (!row) setTracking(value === "LAB_SUPPLY" ? "QUANTITY" : "SERIAL");
  };
  const [unit, setUnit] = useState(row?.unitOfMeasure ?? "each");
  // Tests per container is typed here so the amount-per-container field can step aside while it is filled in.
  const [tests, setTests] = useState(row?.testsPerUnit != null ? String(row.testsPerUnit) : "");
  // An item counted in litres, mL or kg: its pack size is the amount one container holds, in that unit.
  const measured = acceptsDecimals(unit);
  const amountField = (
    <Field
      label={`Amount per container (${unit})`}
      tip={`How much one container holds, in ${unit}, as a whole number. When a delivery is counted in containers, stock goes up by this amount for each one: 10 containers of 100 ${unit} come in as 1,000 ${unit}. Leave it at 1 to count the ${unit} directly. For a part such as half a litre, use mL as the unit instead. Changing it never changes stock already on the shelf.`}
    >
      <input
        name="packSize"
        type="number"
        min={1}
        max={PACK_SIZE_MAX}
        step={1}
        defaultValue={row?.testsPerUnit != null ? 1 : (row?.packSize ?? 1)}
        className={inputClass}
      />
    </Field>
  );
  // Editing an item and moving it between two measured units (litre to mL) converts its stock, so say so before saving.
  const unitPlan = row ? planUnitChange(row.unitOfMeasure, unit) : null;
  const oneOldInNew = row && unitPlan?.kind === "RESCALE" ? convertAmount(1, row.unitOfMeasure, unit) : null;

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <Field label="Name">
        <input name="name" required defaultValue={row?.name} className={inputClass} />
      </Field>
      <Field label="Code" tip={row ? "Permanent, cannot be changed" : "Short and permanent, for example EDTA-5ML"}>
        {row ? (
          <input value={row.code} disabled readOnly className={`${inputClass} opacity-70`} />
        ) : (
          <input name="code" required className={inputClass} autoCapitalize="characters" />
        )}
      </Field>
      <Field label="Labs" tip="Tick every lab that uses this item. Leave empty if all labs use it.">
        <MultiSelect name="labIds" options={labs} defaultValues={row?.labIds ?? []} placeholder="All labs" ariaLabel="Labs" />
      </Field>
      <Field label="Category">
        <Select name="category" required options={CATEGORY_OPTIONS} value={category} onChange={chooseCategory} />
      </Field>

      {reagent ? (
        <>
          {/* A reagent is always a quantity item. Kept as hidden values so the rest of the app is unchanged. */}
          <input type="hidden" name="trackingMode" value="QUANTITY" />
          {measured && tests === "" ? null : <input type="hidden" name="packSize" value={row?.packSize ?? 1} />}
          {row?.benchSupply ? <input type="hidden" name="benchSupply" value="on" /> : null}

          <Field
            label="Unit of measure"
            tip="What stock of this item is counted in, for example litre, mL, bottle or vial. Volume and mass units convert: a conversion can take mL from an item counted in mL, or litres from one counted in litres. Changing it does not change the quantities already on the shelf."
          >
            <Select
              name="unitOfMeasure"
              required
              options={unitOfMeasureOptions(row?.unitOfMeasure)}
              value={unit}
              onChange={setUnit}
            />
          </Field>
          {measured && tests === "" ? amountField : null}
          <Field
            label="Tests per container"
            tip="How many tests one container covers, for example 100 for a container that does 100 tests. The lab records tests done under Used for test, and a container left part-used carries its remaining tests forward. It cannot be changed once tests have been recorded."
          >
            <input
              name="testsPerUnit"
              type="number"
              min={1}
              max={PACK_SIZE_MAX}
              step={1}
              value={tests}
              onChange={(e) => setTests(e.target.value)}
              className={inputClass}
            />
          </Field>
          <Field label="Reorder level" tip={measured && tests === "" ? `In ${unit}.` : "In containers."}>
            <input
              name="reorderLevel"
              type="number"
              min={0}
              step={acceptsDecimals(unit) ? "any" : 1}
              defaultValue={row?.reorderLevel ?? 0}
              className={inputClass}
            />
          </Field>
          <Field
            label="Containers per carton (optional)"
            tip="Containers in one carton as delivered. Leave empty if it does not come in cartons."
          >
            <input
              name="packsPerCarton"
              type="number"
              min={1}
              max={PACK_SIZE_MAX}
              step={1}
              defaultValue={row?.packsPerCarton ?? ""}
              className={inputClass}
            />
          </Field>
        </>
      ) : (
        <>
          <Field label="Tracking mode" tip="Serial: every bottle or bag is scanned one by one. Quantity: counted by amount. Cannot be changed once stock of this type exists.">
            <Select name="trackingMode" required options={TRACKING_MODES} value={tracking} onChange={(v) => setTracking(v as (typeof TRACKING_MODES)[number])} />
          </Field>
          {tracking === "SERIAL" ? (
            <Field
              label="Label code (bottles)"
              tip="Two letters that start every bottle's serial, so its label says what it is: PT for a plain tube, ED for an EDTA tube. Leave blank to choose one from the name. Not I, L, O or U, and not CT, BT, DV, PK or CN. It can be changed until bottles carry it."
            >
              <input
                name="labelCode"
                maxLength={2}
                defaultValue={row?.labelCode ?? ""}
                placeholder="PT"
                className={`${inputClass} font-mono uppercase`}
                autoCapitalize="characters"
                autoComplete="off"
              />
            </Field>
          ) : null}
          {sampleContainer ? (
            <Field label="Container type" tip="Matched against what each test requires">
              <Combobox name="containerType" required suggestions={CONTAINER_TYPE_SUGGESTIONS} defaultValue={row?.containerType ?? ""} />
            </Field>
          ) : null}
          <Field
            label="Unit of measure"
            tip="What stock of this item is counted in. Changing it does not change the quantities already on the shelf."
          >
            <Select
              name="unitOfMeasure"
              required
              options={unitOfMeasureOptions(row?.unitOfMeasure)}
              value={unit}
              onChange={setUnit}
            />
          </Field>
          {measured ? amountField : null}
          <Field label="Reorder level">
            <input
              name="reorderLevel"
              type="number"
              min={0}
              step={acceptsDecimals(unit) ? "any" : 1}
              defaultValue={row?.reorderLevel ?? 0}
              className={inputClass}
            />
          </Field>
          {measured ? null : (
            <Field
              label="Pack size"
              tip="Pieces in one pack. Used to show equivalents and to open a pack when pieces are sent. It cannot be changed once any pieces of this item have been opened or sent."
            >
              <input
                name="packSize"
                type="number"
                min={1}
                max={PACK_SIZE_MAX}
                step={1}
                defaultValue={row?.packSize ?? 1}
                className={inputClass}
              />
            </Field>
          )}
          <Field
            label="Packs per carton (optional)"
            tip="Packs, bags, rolls or bottles in one carton as delivered. Leave empty if it does not come in cartons. Lets a delivery be counted in cartons."
          >
            <input
              name="packsPerCarton"
              type="number"
              min={1}
              max={PACK_SIZE_MAX}
              step={1}
              defaultValue={row?.packsPerCarton ?? ""}
              className={inputClass}
            />
          </Field>
        </>
      )}

      {row && unitPlan?.kind === "RESCALE" && oneOldInNew !== null ? (
        <p role="status" className={`${warnCalloutClass} sm:col-span-2`}>
          Saving converts this item&apos;s stock from {row.unitOfMeasure} to {unit}: 1 {row.unitOfMeasure} becomes {formatQuantity(oneOldInNew)}{" "}
          {unit}. The stock on the shelf, each batch&apos;s received quantity, the reorder level, par levels and per-test quantities
          are converted. The shelf is adjusted with a recorded stock adjustment, and older records stay in {row.unitOfMeasure}.
          It is refused while a transfer, request or count of this item is open, or when a quantity would need more than
          6 decimals in {unit}.
        </p>
      ) : null}
      {row && unitPlan?.kind === "INCOMPATIBLE" ? (
        <p role="status" className={`${warnCalloutClass} sm:col-span-2`}>
          {row.unitOfMeasure} and {unit} are different kinds of unit, so stock cannot be carried across. This is refused
          while the item has stock.
        </p>
      ) : null}
      <label className="flex items-center gap-2 text-sm sm:col-span-2">
        <input type="checkbox" name="coldStorage" defaultChecked={row?.coldStorage ?? false} />
        Needs cold storage (shows a &quot;Keep cold&quot; tag on stock, transfer and receive screens)
      </label>
      {labSupply ? (
        <label className="flex items-start gap-2 text-sm sm:col-span-2">
          <input type="checkbox" name="benchSupply" defaultChecked={row?.benchSupply ?? false} className="mt-1" />
          <span>
            Bench supply (shared by many patients, like cotton wool or gloves). Send it to the lab with a transfer, then
            the lab records what it used under Used for test and counts it in stock counts. It is not listed against a
            test or a patient, and ticking this removes it from any test list it is on.
          </span>
        </label>
      ) : null}
      <fieldset className="sm:col-span-2">
        <legend className="mb-1 text-sm font-medium">Can be sent to</legend>
        <p className="mb-2 text-xs text-zinc-500">Tick the kinds of location this item may go to. Tick none for anywhere.</p>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {SERVICE_ROLES.map((role) => (
            <label key={role} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="allowedServiceRoles"
                value={role}
                defaultChecked={row?.allowedServiceRoles?.includes(role) ?? false}
              />
              {role}
            </label>
          ))}
        </div>
      </fieldset>
    </div>
  );
}

import { Children, isValidElement, type ReactNode } from "react";

/** True when any control written inside the children carries `required`, so the label can show the red asterisk by itself. */
function hasRequiredControl(children: ReactNode): boolean {
  return Children.toArray(children).some((child) => {
    if (!isValidElement(child)) return false;
    const props = child.props as { required?: unknown; children?: ReactNode };
    return props.required === true || hasRequiredControl(props.children);
  });
}

/** The red asterisk for a label written by hand (outside `Field`). Put it right after the label text. */
export function RequiredMark() {
  return (
    <>
      <span className="ml-0.5 text-red-600" aria-hidden="true">
        *
      </span>
      <span className="sr-only"> (required)</span>
    </>
  );
}

interface FieldProps {
  label: string;
  hint?: string;
  /** Help shown in a small pop-up when the (i) beside the label is hovered or focused, instead of text under the field. */
  tip?: string;
  /**
   * Marks the field with a red asterisk. It is switched on automatically when a control inside the field has `required`;
   * pass it only when the requirement is enforced some other way (for example by the server).
   */
  required?: boolean;
  children: ReactNode;
}

/** A labelled form control. Pass the input, select or textarea as children. */
export function Field({ label, hint, tip, required: requiredProp, children }: FieldProps) {
  const required = requiredProp ?? hasRequiredControl(children);
  return (
    <label className="flex flex-col gap-1 text-sm font-medium">
      <span className="relative flex items-center gap-1.5">
        <span>
          {label}
          {required ? <RequiredMark /> : null}
        </span>
        {tip ? (
          <span className="group inline-flex">
            <span
              tabIndex={0}
              role="note"
              aria-label={tip}
              className="inline-flex h-4 w-4 cursor-help items-center justify-center rounded-full border border-zinc-400 text-[10px] font-semibold leading-none text-zinc-500 outline-none focus-visible:ring-2 focus-visible:ring-zinc-400"
            >
              i
            </span>
            <span
              role="tooltip"
              className="pointer-events-none absolute left-0 top-full z-20 mt-1 hidden w-64 max-w-full rounded-lg border border-line bg-surface px-3 py-2 text-xs font-normal text-zinc-600 shadow-lg group-focus-within:block group-hover:block"
            >
              {tip}
            </span>
          </span>
        ) : null}
      </span>
      {children}
      {hint ? <span className="text-xs font-normal text-zinc-500">{hint}</span> : null}
    </label>
  );
}

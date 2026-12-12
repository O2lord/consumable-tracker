/** Small line icons and the matching button class for table action buttons (view, restore, delete). */

const props = {
  width: 15,
  height: 15,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

export const trashIcon = (
  <svg {...props}>
    <path d="M3 6h18" />
    <path d="M8 6V4h8v2" />
    <path d="M19 6l-1 14H6L5 6" />
    <path d="M10 11v6M14 11v6" />
  </svg>
);

export const restoreIcon = (
  <svg {...props}>
    <path d="M3 12a9 9 0 1 0 3-6.7" />
    <path d="M3 4v5h5" />
  </svg>
);

const base = "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border disabled:opacity-60";

/** Classes for the square icon button that deactivates (red) or activates (neutral) a row. */
export const activeToggleButtonClass = (active: boolean) =>
  active
    ? `${base} border-red-200 bg-red-50 text-red-700 hover:bg-red-100`
    : `${base} border-line bg-surface text-ink hover:bg-brand-soft`;

"use client";

import { useEffect, useRef, useState } from "react";
import { useClickOutside } from "@/components/ui/Dropdown";
import { ghostButtonClass } from "@/components/ui/styles";

export interface ExportChoice {
  label: string;
  /** A plain link to a download. */
  href?: string;
  /** Open the link in a new tab instead of leaving the page, for a PDF the browser can preview. */
  newTab?: boolean;
  /** Runs instead of following a link, for exports that have to be built from the page first. */
  onSelect?: () => void;
}

/**
 * One Export button with a short list under it (Excel, CSV, PDF). A choice with an href is a plain link to a download,
 * so it works without scripting beyond opening and closing the list; one with onSelect runs that instead.
 */
export function ExportMenu({
  choices,
  label = "Export",
  disabled = false,
  align = "left",
}: {
  choices: readonly ExportChoice[];
  label?: string;
  disabled?: boolean;
  /** Which edge of the button the list lines up with. Right for a button near the right edge of the screen. */
  align?: "left" | "right";
}) {
  const [open, setOpen] = useState(false);
  // The list is placed with fixed coordinates taken from the button, so a card with overflow set (a table's box) cannot
  // clip it. It stays inside this wrapper, so clicking outside still closes it.
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [spot, setSpot] = useState<{ top: number; left?: number; right?: number } | null>(null);
  const ref = useClickOutside(open, () => setOpen(false));

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  const toggle = () => {
    if (!open && buttonRef.current) {
      const r = buttonRef.current.getBoundingClientRect();
      setSpot({ top: r.bottom + 4, ...(align === "right" ? { right: window.innerWidth - r.right } : { left: r.left }) });
    }
    setOpen((o) => !o);
  };

  return (
    <div ref={ref} className="relative inline-block">
      <button
        ref={buttonRef}
        type="button"
        disabled={disabled}
        className={`${ghostButtonClass} inline-flex items-center gap-2 disabled:opacity-60`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggle}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
        }}
      >
        {label}
        <svg aria-hidden viewBox="0 0 20 20" className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} fill="currentColor">
          <path d="M5.5 7.5 10 12l4.5-4.5-1-1L10 10 6.5 6.5z" />
        </svg>
      </button>
      {open && spot ? (
        <ul
          role="menu"
          style={spot}
          className="fixed z-[200] min-w-40 max-w-72 overflow-hidden rounded-xl border border-line bg-surface py-1 shadow-lg"
        >
          {choices.map((c) => (
            <li key={c.label} role="none">
              {c.onSelect ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    c.onSelect?.();
                  }}
                  className="block w-full px-3 py-2 text-left text-sm text-ink hover:bg-brand-soft"
                >
                  {c.label}
                </button>
              ) : (
                <a
                  role="menuitem"
                  href={c.href}
                  {...(c.newTab ? { target: "_blank", rel: "noreferrer" } : {})}
                  onClick={() => setOpen(false)}
                  className="block px-3 py-2 text-left text-sm text-ink hover:bg-brand-soft"
                >
                  {c.label}
                </a>
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

import Link from "next/link";

/**
 * The back button used at the top of every detail page: a square, rounded, outlined button holding just an
 * arrow. `label` is the accessible name only ("Back to stock"); nothing is printed beside the arrow.
 */
export function BackButton({ href, label = "Back", className = "" }: { href: string; label?: string; className?: string }) {
  return (
    <Link
      href={href}
      aria-label={label}
      title={label}
      className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-line bg-surface text-ink transition-colors hover:bg-page focus-visible:outline-2 focus-visible:outline-offset-2 ${className}`}
    >
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M19 12H5" />
        <path d="M12 19l-7-7 7-7" />
      </svg>
    </Link>
  );
}

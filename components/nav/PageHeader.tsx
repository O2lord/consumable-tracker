"use client";

import { usePathname } from "next/navigation";
import { pageCrumbs } from "@/lib/page-titles";

/**
 * The page's title in the top bar, worked out from the address so every page has one. Pages do not render their own
 * big heading; they keep a visually hidden h1 for screen readers.
 */
export function PageHeader() {
  const crumbs = pageCrumbs(usePathname());
  if (crumbs.length === 0) return null;
  const title = crumbs[crumbs.length - 1].label;
  return <p className="min-w-0 truncate text-[22px] leading-tight font-bold tracking-tight text-ink">{title}</p>;
}

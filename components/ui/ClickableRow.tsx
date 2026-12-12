"use client";

import { useRouter } from "next/navigation";
import type { ReactNode } from "react";

/**
 * A table row that opens `href` when it is clicked anywhere, not just on the link in one cell. Links and buttons inside
 * the row keep doing their own thing, and selecting text in the row does not open it. Ctrl or Cmd click opens a new
 * tab. With no `href` it is a plain row.
 */
export function ClickableRow({ href, children }: { href: string | null; children: ReactNode }) {
  const router = useRouter();
  if (!href) return <tr>{children}</tr>;
  return (
    <tr
      className="cursor-pointer hover:bg-black/[0.03]"
      onClick={(event) => {
        if ((event.target as HTMLElement).closest("a, button")) return;
        if (window.getSelection()?.toString()) return;
        if (event.metaKey || event.ctrlKey) {
          window.open(href, "_blank");
          return;
        }
        router.push(href);
      }}
    >
      {children}
    </tr>
  );
}

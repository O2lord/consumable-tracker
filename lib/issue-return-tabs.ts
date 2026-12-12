import type { Permission } from "@/server/auth/permissions";

/**
 * The pages that share one tab strip (and one sidebar entry), in tab order, each with the permission that opens it.
 * A tab with a list opens for anyone who holds any one of them (the read-only permission and the one that acts).
 * A layout file cannot export extra values in Next.js, so the list lives here for the layout and the sidebar to share.
 */
export const ISSUE_AND_RETURN_TABS: readonly { label: string; href: string; permission: Permission | readonly Permission[] }[] = [
  { label: "Issue", href: "/lab/usage/issue", permission: "issue" },
  { label: "Used for test", href: "/lab/usage/used", permission: "record_usage" },
  { label: "Return", href: "/lab/usage/return", permission: ["view_returns", "return"] },
  { label: "Hand-offs", href: "/lab/usage/handoffs", permission: "manage_handoffs" },
  { label: "Void", href: "/lab/usage/void", permission: "void" },
];

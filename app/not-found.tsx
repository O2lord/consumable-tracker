import Link from "next/link";
import { primaryLinkButtonClass } from "@/components/ui/styles";

/** Shown for an address that matches no page at all. Pages inside the app use app/(app)/not-found.tsx instead. */
export default function NotFound() {
  return (
    <div className="mx-auto mt-24 flex max-w-md flex-col items-center gap-3 p-6 text-center">
      <p className="text-sm font-semibold text-muted">404</p>
      <h1 className="text-xl font-semibold">Page not found</h1>
      <p className="text-sm text-muted">This address does not match any page. The link may be mistyped or out of date.</p>
      <Link href="/dashboard" className={`${primaryLinkButtonClass} mt-2`}>
        Go to the dashboard
      </Link>
    </div>
  );
}

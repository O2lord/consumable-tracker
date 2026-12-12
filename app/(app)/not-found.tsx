import Link from "next/link";
import { primaryLinkButtonClass } from "@/components/ui/styles";

/**
 * Shown, inside the app's menu and top bar, when a page calls notFound(): a transfer, bottle, batch or request code
 * that does not exist, or one the person may not open.
 */
export default function AppNotFound() {
  return (
    <div className="mx-auto mt-16 flex max-w-md flex-col items-center gap-3 p-6 text-center">
      <p className="text-sm font-semibold text-muted">404</p>
      <h1 className="text-xl font-semibold">Page not found</h1>
      <p className="text-sm text-muted">
        There is nothing here. The code or link may be mistyped, or what you were looking for is not available to you.
      </p>
      <Link href="/dashboard" className={`${primaryLinkButtonClass} mt-2`}>
        Go to the dashboard
      </Link>
    </div>
  );
}

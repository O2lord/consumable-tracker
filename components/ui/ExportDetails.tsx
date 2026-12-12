import type { ExportDetail } from "@/lib/table-export";

/**
 * Tells the page-level Export button exactly what to print above the table in the PDF (and put on the Details sheet in
 * Excel), instead of letting it work that out from the page's text. Renders nothing visible.
 *
 * - `title` replaces the page's h1 in the PDF's top-right header (for example "Transfer").
 * - `heading` is the bold line in the title row (for example the transfer's code); it also goes in the file name.
 * - `route` draws "from -> to" under that line.
 * - `details` are short label / value pairs in reading order, laid out four to a row. A pair with an empty label is a plain
 *   line across the page, so use it sparingly (a note).
 */
export function ExportDetails({
  title,
  heading,
  route,
  details,
}: {
  title?: string;
  heading?: string;
  route?: { from: string; to: string };
  details: readonly ExportDetail[];
}) {
  const json = JSON.stringify({ title, heading, route, details }).replace(/</g, "\\u003c");
  return <script type="application/json" data-export-details dangerouslySetInnerHTML={{ __html: json }} />;
}

import type { ExportTable } from "@/lib/table-export";
import { EXPORT_LIMITS } from "@/lib/table-export";

/**
 * Gives the page-level Export button the full table to export, instead of the rows that happen to be on screen. Use it
 * on a list that is paged (or that hides action columns): the page passes every row it matches, as plain text, and the
 * Export button sends those. Renders nothing visible. When it is present, the page's own tables are not exported.
 *
 * Only as many rows as the export allows (EXPORT_LIMITS.rows) are sent along.
 *
 * `together`: for several tables with the same columns (one per location, say). The PDF then holds all of them in one file,
 * each starting on its own page under its heading, instead of offering one PDF per table. Excel gets a sheet for each.
 */
export function ExportTableData({ tables, together = false }: { tables: readonly ExportTable[]; together?: boolean }) {
  const capped = tables.slice(0, EXPORT_LIMITS.tables).map((t) => ({ ...t, rows: t.rows.slice(0, EXPORT_LIMITS.rows) }));
  const json = JSON.stringify(capped).replace(/</g, "\\u003c");
  return (
    <script
      type="application/json"
      data-export-tables
      data-export-together={together ? "true" : undefined}
      dangerouslySetInnerHTML={{ __html: json }}
    />
  );
}

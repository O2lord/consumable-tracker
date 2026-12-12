// What the page-level Export button sends to /api/export/table: the tables as they are on screen, as plain text.
// Shared by the button (components/ui/PageExport.tsx) and the route, so both agree on the shape and the limits.

export interface ExportTable {
  /** The heading above the table on the page, or empty when it has none. */
  heading: string;
  /** One name per column. For a table with grouped headers this is the full name ("On the shelf Packs"), which reads well in Excel and CSV. */
  columns: string[];
  rows: string[][];
  /**
   * For a table whose header has a group row above the column names ("On the shelf" over Packs, Pieces, Other): the groups
   * left to right, each with how many columns it covers. A column with no group has an empty label. The spans add up to
   * the number of columns. Used by the PDF; Excel and CSV use the full names in `columns`.
   */
  groups?: { label: string; span: number }[];
  /** With `groups`: the name each column has under its group ("Packs"). Same length as `columns`. */
  subColumns?: string[];
  /**
   * Centred divider rows inside the table (a duty period, a title): `before` is the index in `rows` of the row the band
   * sits above, `level` 1 is the big one (shaded), 2 the smaller one inside it. Bands with the same `before` keep their
   * order. Read from rows marked data-export-band on the page.
   */
  bands?: { before: number; label: string; level: 1 | 2 }[];
}

export type ExportFormat = "xlsx" | "csv" | "pdf";

/**
 * Something on the page that is not in a table: a label with its value ("Started by" / "Emmanuel Otu"), or a plain
 * line of text, which has an empty label (the status, the route "Main Store -> Fast Track Lab", a note).
 */
export interface ExportDetail {
  label: string;
  value: string;
}

export interface ExportRequest {
  /** The page's title (its h1). */
  title: string;
  /** Replaces the table's heading in the PDF's title row (a transfer's code, say). Also goes in the file name. */
  heading?: string;
  /** A "from -> to" line drawn under the title row, with an arrow. */
  route?: { from: string; to: string };
  /** The facts and lines on the page around the tables, in the order they appear. */
  details?: ExportDetail[];
  tables: ExportTable[];
  format: ExportFormat;
  /** For a PDF: which table to print (a PDF holds one table). Ignored for Excel and CSV, which hold them all. */
  tableIndex?: number;
  /**
   * For a PDF: print every table in one file, each on its own page under its heading. Only used when all the tables have
   * the same columns; otherwise the PDF holds the table at `tableIndex` as usual.
   */
  allTables?: boolean;
}

export const EXPORT_LIMITS = {
  tables: 20,
  columns: 40,
  rows: 5000,
  cellChars: 500,
  details: 40,
  detailChars: 300,
} as const;

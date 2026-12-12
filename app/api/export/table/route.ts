import { NextResponse } from "next/server";
import { apiFailure } from "@/server/auth/api-guard";
import { getSession } from "@/server/auth/session";
import { lagosDay, REGISTER_TIME_ZONE } from "@/lib/day-code";
import { csvLine } from "@/lib/register-format";
import { renderRegisterPdf } from "@/lib/register-pdf";
import { EXPORT_LIMITS, type ExportDetail, type ExportFormat, type ExportRequest, type ExportTable } from "@/lib/table-export";

// POST /api/export/table   { title, tables: [{ heading, columns, rows }], format: "xlsx" | "csv" | "pdf", tableIndex? }
// The Export button in the top bar (components/ui/PageExport.tsx) reads the tables on the page and sends them here to be
// made into a file, so every list page can export without its own route. It only formats what it is sent, and it is not
// a way to read anything: the rows are what the person already had on screen. Any signed-in user may use it. The
// registers keep their own export (/api/registers/export), which reads every row of the range, not just one screen.

const printedFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: REGISTER_TIME_ZONE,
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

const FORMATS: readonly ExportFormat[] = ["xlsx", "csv", "pdf"];

const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

/** Checks and trims what was sent. Returns null when it is not the shape the button sends. */
function parse(body: unknown): ExportRequest | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  if (!FORMATS.includes(b.format as ExportFormat) || !Array.isArray(b.tables)) return null;
  if (b.tables.length === 0 || b.tables.length > EXPORT_LIMITS.tables) return null;

  let rowsLeft = EXPORT_LIMITS.rows;
  const tables: ExportTable[] = [];
  for (const raw of b.tables) {
    if (!raw || typeof raw !== "object") return null;
    const t = raw as Record<string, unknown>;
    if (!Array.isArray(t.columns) || !Array.isArray(t.rows)) return null;
    if (t.columns.length === 0 || t.columns.length > EXPORT_LIMITS.columns) return null;
    const columns = t.columns.map((c) => text(c, EXPORT_LIMITS.cellChars));
    // A header with a group row (see ExportTable): kept only when it is well formed and covers every column exactly.
    let groups: ExportTable["groups"];
    let subColumns: ExportTable["subColumns"];
    if (Array.isArray(t.groups) && Array.isArray(t.subColumns) && t.subColumns.length === columns.length) {
      const g = t.groups.map((x) => {
        const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
        return { label: text(o.label, 120), span: typeof o.span === "number" && Number.isInteger(o.span) && o.span >= 1 ? o.span : 0 };
      });
      if (g.length > 0 && g.every((x) => x.span > 0) && g.reduce((a, x) => a + x.span, 0) === columns.length) {
        groups = g;
        subColumns = t.subColumns.map((c) => text(c, EXPORT_LIMITS.cellChars));
      }
    }
    const rows: string[][] = [];
    for (const r of t.rows) {
      if (!Array.isArray(r) || rowsLeft <= 0) break;
      rowsLeft -= 1;
      rows.push(columns.map((_, i) => text(r[i], EXPORT_LIMITS.cellChars)));
    }
    // Divider rows (see ExportTable): kept when well formed, each pointing at a row that exists.
    const bands: NonNullable<ExportTable["bands"]> = [];
    if (Array.isArray(t.bands)) {
      for (const x of t.bands.slice(0, 200)) {
        const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
        const label = text(o.label, 120).trim();
        if (!label || typeof o.before !== "number" || !Number.isInteger(o.before) || o.before < 0) continue;
        bands.push({ before: Math.min(o.before, rows.length), label, level: o.level === 2 ? 2 : 1 });
      }
    }
    tables.push({
      heading: text(t.heading, 120),
      columns,
      rows,
      ...(groups && subColumns ? { groups, subColumns } : {}),
      ...(bands.length > 0 ? { bands } : {}),
    });
  }
  const tableIndex = typeof b.tableIndex === "number" && Number.isInteger(b.tableIndex) ? b.tableIndex : 0;
  const details: ExportDetail[] = [];
  if (Array.isArray(b.details)) {
    for (const raw of b.details.slice(0, EXPORT_LIMITS.details)) {
      if (!raw || typeof raw !== "object") continue;
      const d = raw as Record<string, unknown>;
      const value = text(d.value, EXPORT_LIMITS.detailChars).trim();
      if (value) details.push({ label: text(d.label, 80).trim(), value });
    }
  }
  const from = text((b.route as Record<string, unknown> | undefined)?.from, 120).trim();
  const to = text((b.route as Record<string, unknown> | undefined)?.to, 120).trim();
  return {
    title: text(b.title, 120).trim() || "Export",
    heading: text(b.heading, 120).trim() || undefined,
    route: from && to ? { from, to } : undefined,
    details,
    tables,
    format: b.format as ExportFormat,
    tableIndex: Math.min(Math.max(tableIndex, 0), tables.length - 1),
    allTables: b.allTables === true,
  };
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "export";

/** An Excel sheet name: at most 31 characters, none of []:*?/\ , and different from the others. */
function sheetName(wanted: string, fallback: string, used: Set<string>): string {
  const base = (wanted.replace(/[[\]:*?/\\]/g, " ").replace(/\s+/g, " ").trim() || fallback).slice(0, 31);
  let name = base;
  for (let n = 2; used.has(name.toLowerCase()); n += 1) name = `${base.slice(0, 31 - String(n).length - 1)} ${n}`;
  used.add(name.toLowerCase());
  return name;
}

export async function POST(request: Request) {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: "Sign in first" }, { status: 401 });

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "That export request was not understood" }, { status: 400 });
    }
    const req = parse(body);
    if (!req) return NextResponse.json({ error: "That export request was not understood" }, { status: 400 });

    const stem = `${slug(req.heading ? `${req.title} ${req.heading}` : req.title)}-${lagosDay(new Date())}`;
    const noStore = { "Cache-Control": "no-store" };

    if (req.format === "pdf") {
      const table = req.tables[req.tableIndex ?? 0];
      // Every table in one PDF, each on its own page, when asked and when they all have the same columns.
      const sameColumns = req.tables.every((t) => t.columns.join("\u0000") === req.tables[0].columns.join("\u0000"));
      const all = req.allTables === true && req.tables.length > 1 && sameColumns;
      const first = all ? req.tables[0] : table;
      const bytes = await renderRegisterPdf({
        title: req.title,
        period: "",
        // With one table the heading (a code) names it; with several, each table's own heading says which one this is.
        department: all ? req.heading : (req.tables.length === 1 && req.heading) || table.heading || req.heading || undefined,
        route: req.route,
        details: req.details,
        columns: first.subColumns ?? first.columns,
        groups: first.groups,
        rows: all ? req.tables.flatMap((t) => t.rows) : table.rows,
        bands: all ? undefined : table.bands,
        sections: all
          ? req.tables.map((t) => ({
              label: `${t.heading || "Table"} (${t.rows.length} ${t.rows.length === 1 ? "row" : "rows"})`,
              rows: t.rows,
            }))
          : undefined,
        emptyText: "Nothing to show.",
        printedLine: `Printed by ${session.name} on ${printedFormat.format(new Date()).replace(",", "")}`,
      });
      const name = !all && table.heading && req.tables.length > 1 ? `${stem}-${slug(table.heading)}` : stem;
      return new Response(bytes as unknown as BodyInit, {
        headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${name}.pdf"`, ...noStore },
      });
    }

    if (req.format === "csv") {
      // A byte-order mark so Excel reads the text as UTF-8. With several tables, each follows its heading and a blank line.
      const lines: string[] = [];
      if (req.details && req.details.length > 0) {
        lines.push(csvLine(["Field", "Value"]), ...req.details.map((d) => csvLine([d.label, d.value])), "");
      }
      req.tables.forEach((t, i) => {
        if (i > 0) lines.push("");
        if (req.tables.length > 1) lines.push(csvLine([t.heading || `Table ${i + 1}`]));
        lines.push(csvLine(t.columns));
        t.rows.forEach((r, ri) => {
          for (const b of t.bands ?? []) if (b.before === ri) lines.push(csvLine([b.label]));
          lines.push(csvLine(r));
        });
      });
      return new Response(`\uFEFF${lines.join("\r\n")}\r\n`, {
        headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${stem}.csv"`, ...noStore },
      });
    }

    const { default: ExcelJS } = await import("exceljs");
    const workbook = new ExcelJS.Workbook();
    const used = new Set<string>();
    if (req.details && req.details.length > 0) {
      // The facts around the tables go on a sheet of their own, first, so the table sheets stay plain tables.
      const sheet = workbook.addWorksheet(sheetName("Details", "Details", used));
      sheet.addRow(["Field", "Value"]);
      for (const d of req.details) sheet.addRow([d.label, d.value]);
      sheet.getRow(1).font = { bold: true };
      sheet.getColumn(1).width = Math.min(Math.max(...req.details.map((d) => d.label.length), 5) + 2, 40);
      sheet.getColumn(2).width = Math.min(Math.max(...req.details.map((d) => d.value.length), 5) + 2, 80);
      sheet.eachRow((row) => row.eachCell((cell) => void (cell.numFmt = "@")));
    }
    req.tables.forEach((t, i) => {
      const sheet = workbook.addWorksheet(sheetName(t.heading, req.tables.length > 1 ? `Table ${i + 1}` : req.title, used), {
        views: [{ state: "frozen", ySplit: 1 }],
      });
      sheet.addRow(t.columns);
      const bandRows: number[] = [];
      t.rows.forEach((row, ri) => {
        for (const b of t.bands ?? []) {
          if (b.before === ri) bandRows.push(sheet.addRow([b.label]).number);
        }
        sheet.addRow(row); // strings only: a cell that starts with "=" stays text, never a formula
      });
      sheet.getRow(1).font = { bold: true };
      for (const n of bandRows) sheet.getRow(n).font = { bold: true };
      sheet.columns.forEach((col, c) => {
        const longest = Math.max(t.columns[c].length, ...t.rows.map((r) => (r[c] ?? "").length));
        col.width = Math.min(Math.max(longest + 2, 8), 48);
      });
      // Phone numbers, invoice numbers and codes must stay text, so a leading + or zeros are not lost.
      sheet.eachRow((row) => row.eachCell((cell) => void (cell.numFmt = "@")));
    });
    const bytes = await workbook.xlsx.writeBuffer();
    return new Response(bytes as unknown as BodyInit, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${stem}.xlsx"`,
        ...noStore,
      },
    });
  } catch (err) {
    return apiFailure(err);
  }
}

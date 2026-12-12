"use client";

import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { ExportMenu, type ExportChoice } from "@/components/ui/ExportMenu";
import { useToast } from "@/components/ui/Toast";
import type { ExportDetail, ExportFormat, ExportRequest, ExportTable } from "@/lib/table-export";
import { EXPORT_LIMITS } from "@/lib/table-export";

/**
 * An Export button for every page that lists something. It sits right above the first table, on the right, and shows
 * only when the page has a table with rows. Choosing Excel, CSV or PDF sends the tables as they are on
 * screen to /api/export/table, which makes the file. So it exports what is on the screen: a list with several pages
 * exports the page showing, and a search or filter that is on is respected. Pages with their own export are left out.
 */

// A page can take over two things:
//  - Where the button sits: put <div data-export-slot className="contents" /> where it should go (next to the page's
//    print buttons, say). Without a slot the button sits right above the first table.
//  - What the PDF/Excel details say: render <ExportDetails title="..." details={[...]} /> (components/ui/ExportDetails.tsx).
//    Without it the details are worked out from the page's own text, which is a guess.

//  - Keeping the button when the list is empty: use <div data-export-slot="always" className="contents" />. The button then
//    stays in its place (disabled) when a filter leaves no rows, so the toolbar does not change shape.
//  - Exporting every row of a paged list, not just the page showing: render <ExportTableData tables={[...]} />
//    (components/ui/ExportTableData.tsx) with the full rows. Those replace the tables read from the screen.

// The registers have their own export, which reads every row of the chosen days rather than one screen of them.
const OWN_EXPORT = ["/lab/registers"];
// A pack or carton page (/store/stock/<item>/<label>, or the same under /outlet) lists one pack's bottles: no export there.
const NO_EXPORT = /^\/(store|outlet)\/stock\/[^/]+\/[^/]+\/?$/;

const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

/**
 * A cell's text as a person reads it: without screen-reader-only text and icons, and, for a body cell, without button
 * labels (they are actions, not data). A cell that is only a field gives the field's value.
 */
function cellText(cell: Element, header: boolean): string {
  // Read in order, so "Main Store" and "Fast Track Lab" either side of an arrow icon come out as "Main Store → Fast Track Lab"
  // and not run together. Screen-reader-only text and buttons are left out (textOf skips them).
  const own = textOf(cell);
  if (own || header) return own;
  const select = cell.querySelector("select");
  if (select) return clean(select.selectedOptions[0]?.textContent);
  const input = cell.querySelector("input, textarea") as HTMLInputElement | HTMLTextAreaElement | null;
  if (!input) return "";
  if (input instanceof HTMLInputElement && ["hidden", "checkbox", "radio", "submit", "button", "file"].includes(input.type)) return "";
  return clean(input.value);
}

/** The heading just above a table: its caption, else the nearest h2 to h4 before it (not the page's own h1). */
function headingFor(table: HTMLTableElement, root: Element): string {
  const caption = clean(table.caption?.textContent);
  if (caption) return caption;
  let el: Element | null = table;
  while (el && el !== root) {
    for (let sib = el.previousElementSibling; sib; sib = sib.previousElementSibling) {
      if (sib.tagName === "TABLE" || sib.querySelector("table")) break; // another table's area: stop at this level
      const h = /^H[2-4]$/.test(sib.tagName) ? sib : sib.querySelector("h2, h3, h4");
      const text = clean(h?.textContent);
      if (text) return text;
    }
    el = el.parentElement;
  }
  return "";
}

/**
 * The column names of a table whose header has more than one row (a group over sub-columns, with some cells spanning rows
 * or columns): for each column, its group and then its own name, for example ["On the shelf", "Packs"]. A column whose cell
 * spans both rows ("Item") has just one part. Without this the exported header would be the sub-column row alone and
 * would not line up with the body.
 */
function headerParts(thead: HTMLTableSectionElement): string[][] {
  const parts: string[][] = [];
  const taken: boolean[][] = [];
  Array.from(thead.rows).forEach((tr, r) => {
    taken[r] ??= [];
    let c = 0;
    Array.from(tr.cells).forEach((cell) => {
      while (taken[r][c]) c += 1;
      const label = cellText(cell, true);
      const cols = Math.max(cell.colSpan, 1);
      const rows = Math.max(cell.rowSpan, 1);
      for (let dr = 0; dr < rows; dr += 1) {
        taken[r + dr] ??= [];
        for (let dc = 0; dc < cols; dc += 1) {
          taken[r + dr][c + dc] = true;
          if (dr === 0 && label) (parts[c + dc] ??= []).push(label);
        }
      }
      c += cols;
    });
  });
  const width = Math.max(parts.length, ...taken.map((t) => t.length));
  return Array.from({ length: width }, (_, i) => parts[i] ?? []);
}

function readTable(table: HTMLTableElement, root: Element): ExportTable | null {
  const headRow = table.tHead?.rows[table.tHead.rows.length - 1] ?? table.rows[0];
  if (!headRow) return null;
  const grouped = table.tHead && table.tHead.rows.length > 1;
  const parts = grouped ? headerParts(table.tHead!) : null;
  const headers = parts ? parts.map((p) => p.join(" ")) : Array.from(headRow.cells).map((c) => cellText(c, true));
  // A column whose heading is only for screen readers ("Actions", "Open", "Labels") holds buttons and links, not data.
  const actionCol = grouped ? headers.map(() => false) : Array.from(headRow.cells).map((c, i) => headers[i] === "" && c.querySelector(".sr-only") !== null);
  const bodyRows = Array.from(table.tBodies)
    .flatMap((b) => Array.from(b.rows))
    .filter((r) => r !== headRow);
  // A row marked data-export-band is a centred divider (a duty period, a title), kept as a band above the next data row.
  const bands: NonNullable<ExportTable["bands"]> = [];
  const body: HTMLTableRowElement[] = [];
  for (const r of bodyRows) {
    const mark = r.getAttribute("data-export-band");
    if (mark !== null) {
      const label = cellText(r.cells[0], false);
      if (label) bands.push({ before: body.length, label, level: mark === "2" ? 2 : 1 });
      continue;
    }
    // A single cell stretched across the table is a message ("No rows match"), not a row.
    if (r.cells.length === 1 && headers.length > 1) continue;
    body.push(r);
  }
  const rows = body.map((r) => Array.from(r.cells).map((c) => cellText(c, false)));
  if (rows.length === 0) return null;

  // Leave out columns with nothing in them to export: the details eye button, an action button column.
  const keep = headers.map((h, i) => !actionCol[i] && (h !== "" || rows.some((r) => (r[i] ?? "") !== "")));
  const columns = headers.flatMap((h, i) => (keep[i] ? [h || `Column ${i + 1}`] : []));
  if (columns.length === 0) return null;

  // A header with a group row above the names ("On the shelf" over Packs / Pieces / Other): keep the groups and the short
  // names too, so the PDF can draw the two rows as on screen. Excel and CSV use the full names in `columns`.
  let groups: ExportTable["groups"];
  let subColumns: ExportTable["subColumns"];
  if (parts && parts.some((p) => p.length > 1)) {
    const kept = parts.flatMap((p, i) => (keep[i] ? [p] : []));
    subColumns = kept.map((p, i) => (p.length > 1 ? p[p.length - 1] : columns[i]));
    groups = [];
    for (const p of kept) {
      const label = p.length > 1 ? p.slice(0, -1).join(" ") : "";
      const last = groups[groups.length - 1];
      if (label && last && last.label === label) last.span += 1;
      else groups.push({ label, span: 1 });
    }
  }
  return {
    heading: headingFor(table, root),
    columns,
    rows: rows.map((r) => headers.flatMap((_, i) => (keep[i] ? [r[i] ?? ""] : []))),
    ...(bands.length > 0 ? { bands } : {}),
    ...(groups && subColumns ? { groups, subColumns } : {}),
  };
}

// --- The rest of the page: facts and lines that are not in a table ----------------------------------------------------

// Never part of the details: tables (exported on their own), forms and fields, buttons, tab strips, pop-ups, headings
// (the h1 is the title), the Export button's own row, and anything only for screen readers.
const SKIP =
  'table, form, nav, button, dialog, svg, script, style, h1, h2, h3, h4, h5, h6, [role="dialog"], [role="tablist"], [role="tab"], [aria-hidden="true"], [data-page-export], .sr-only';
const FIELDS = 'input:not([type="hidden"]), select, textarea';
const LABEL_MAX = 40;

const isShown = (el: Element) => {
  const s = getComputedStyle(el);
  return s.display !== "none" && s.visibility !== "hidden";
};
const isBlock = (el: Element) => !getComputedStyle(el).display.startsWith("inline");
/** Children worth looking at: not skipped, not hidden, and not holding a form field. */
const liveKids = (el: Element) =>
  Array.from(el.children).filter((k) => !k.matches(SKIP) && isShown(k) && !k.querySelector(FIELDS) && !k.matches(FIELDS));

/**
 * Text of an element in reading order. An icon sitting between two pieces of text (the route arrow) reads as "->" ... as an
 * arrow; one at the start or end (a status tick) is dropped. With `links: false`, text inside links is left out.
 */
function textOf(el: Element, links = true, structure = false): string {
  let out = "";
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      out += node.textContent ?? "";
      return;
    }
    if (!(node instanceof Element)) return;
    if (node.matches("svg")) {
      if (clean(out)) out += " \u0001 "; // marks an icon; kept only if text follows
      return;
    }
    // For page details only: tables are exported on their own and headings are the title, so neither is ever part of a
    // detail line. Cell text (the default) is left whole.
    if (node.matches("script, style, button, .sr-only, [aria-hidden='true']")) return;
    if (structure && node.matches("table, h1, h2, h3, h4, h5, h6")) return;
    if (!links && node.matches("a")) return;
    const block = isBlock(node);
    if (block) out += " ";
    node.childNodes.forEach(walk);
    if (block) out += " ";
  };
  walk(el);
  return clean(out)
    .replace(/(^| )\u0001( |$)/g, " ") // an icon with nothing on one side
    .replace(/ ?\u0001 ?/g, " \u2192 ")
    .trim();
}

/** A label and its value: text then one value element ("Started by" over a bold name), or two elements, label then value. */
function pairOf(el: Element): ExportDetail | null {
  const kids = liveKids(el);
  const own = clean(
    Array.from(el.childNodes)
      .filter((n) => n.nodeType === Node.TEXT_NODE)
      .map((n) => n.textContent)
      .join(" "),
  );
  const noBlocks = (k: Element) => liveKids(k).every((g) => !isBlock(g));
  let label = "";
  let value = "";
  if (own && kids.length === 1 && isBlock(kids[0]) && noBlocks(kids[0])) {
    label = own;
    value = textOf(kids[0], true, true);
  } else if (!own && kids.length === 2 && kids.every(noBlocks)) {
    // A label is plain text. Link text (a "Back to ..." link) is navigation, so it never makes a label.
    label = textOf(kids[0], false, true);
    value = textOf(kids[1], true, true);
  }
  label = label.replace(/\s*:\s*$/, "");
  if (!label || !value || label.length > LABEL_MAX || label === value) return null;
  return { label, value };
}

function collectDetails(main: Element): ExportDetail[] {
  const out: ExportDetail[] = [];
  const seen = new Set<string>();
  const add = (d: ExportDetail) => {
    const value = d.value.slice(0, EXPORT_LIMITS.detailChars);
    const key = `${d.label}\u0000${value}`;
    if (value.length < 2 || seen.has(key) || out.length >= EXPORT_LIMITS.details) return;
    seen.add(key);
    out.push({ label: d.label, value });
  };
  const visit = (el: Element) => {
    if (out.length >= EXPORT_LIMITS.details) return;
    const pair = pairOf(el);
    if (pair) {
      add(pair);
      return;
    }
    const kids = liveKids(el);
    // Something with block children that have block children of their own is a container: look inside it.
    if (kids.some((k) => isBlock(k) && liveKids(k).some(isBlock))) {
      kids.forEach(visit);
      return;
    }
    // Otherwise it is one line (a status, a route, a note). Skip it when all its text is inside links (action buttons).
    if (el !== main && textOf(el, false, true)) add({ label: "", value: textOf(el, true, true) });
  };
  visit(main);
  return out;
}

/** What the page said about itself with <ExportDetails>, or null when it said nothing. */
function explicitDetails(main: Element): { title: string; heading: string; route?: { from: string; to: string }; details: ExportDetail[] } | null {
  const node = main.querySelector("script[data-export-details]");
  if (!node?.textContent) return null;
  try {
    const data = JSON.parse(node.textContent) as { title?: unknown; heading?: unknown; route?: { from?: unknown; to?: unknown }; details?: unknown };
    const details = Array.isArray(data.details)
      ? data.details.flatMap((d): ExportDetail[] => {
          const label = clean(typeof d?.label === "string" ? d.label : "");
          const value = clean(typeof d?.value === "string" ? d.value : "").slice(0, EXPORT_LIMITS.detailChars);
          return value ? [{ label, value }] : [];
        })
      : [];
    const from = clean(typeof data.route?.from === "string" ? data.route.from : "");
    const to = clean(typeof data.route?.to === "string" ? data.route.to : "");
    return {
      title: typeof data.title === "string" ? clean(data.title) : "",
      heading: typeof data.heading === "string" ? clean(data.heading) : "",
      route: from && to ? { from, to } : undefined,
      details: details.slice(0, EXPORT_LIMITS.details),
    };
  } catch {
    return null;
  }
}

/**
 * The full tables a page supplied with <ExportTableData>, or null when it supplied none. These replace the tables read
 * from the screen, so a paged list exports every row it matches rather than the page showing.
 */
function suppliedTables(main: Element): ExportTable[] | null {
  const node = main.querySelector("script[data-export-tables]");
  if (!node?.textContent) return null;
  try {
    const data = JSON.parse(node.textContent) as unknown;
    if (!Array.isArray(data)) return null;
    const tables = data.flatMap((t): ExportTable[] => {
      if (!t || !Array.isArray(t.columns) || !Array.isArray(t.rows) || t.columns.length === 0 || t.rows.length === 0) return [];
      const columns = t.columns.map((c: unknown) => clean(String(c ?? "")));
      const rows = t.rows.map((r: unknown) => (Array.isArray(r) ? r : []).map((c: unknown) => clean(String(c ?? ""))));
      return [{ ...t, heading: clean(typeof t.heading === "string" ? t.heading : ""), columns, rows }];
    });
    return tables.length > 0 ? tables : null;
  } catch {
    return null;
  }
}

function readPage(withDetails = true): {
  title: string;
  heading: string;
  route?: { from: string; to: string };
  tables: ExportTable[];
  anchors: Element[];
  details: ExportDetail[];
  /** The page asked for its tables to be printed together in one PDF (see ExportTableData's `together`). */
  together: boolean;
} {
  const main = document.querySelector("main");
  if (!main) return { title: "", heading: "", tables: [], anchors: [], details: [], together: false };
  const explicit = explicitDetails(main);
  const title = explicit?.title || clean(main.querySelector("h1")?.textContent) || clean(document.title.split("|")[0]) || "Export";
  const tables: ExportTable[] = [];
  // The box each table sits in (its card), which is where the Export button goes: just above it.
  const anchors: Element[] = [];
  main.querySelectorAll("table").forEach((t) => {
    if (t.closest('dialog, [role="dialog"], [aria-hidden="true"]')) return; // pop-ups are not the page's list
    if (t.getClientRects().length === 0) return; // hidden
    const read = readTable(t, main);
    if (!read) return;
    tables.push(read);
    const card = t.closest("section");
    anchors.push(card && card !== main && main.contains(card) ? card : t);
  });
  const supplied = suppliedTables(main);
  const all = supplied ?? tables;
  const details = all.length === 0 || !withDetails ? [] : explicit ? explicit.details : collectDetails(main);
  const together = Boolean(supplied) && main.querySelector("script[data-export-tables]")?.getAttribute("data-export-together") === "true";
  return { title, heading: explicit?.heading ?? "", route: explicit?.route, tables: all, anchors, details, together };
}

/** The small row that holds the button, kept right before the first table's card. Made once and moved if the page changes. */
function placeHost(current: HTMLElement | null, anchor: Element | undefined, slot: HTMLElement | null): HTMLElement | null {
  // Only a row made here is ours to remove; a page's own slot stays where the page put it.
  const dropCurrent = () => {
    if (current?.hasAttribute("data-page-export")) current.remove();
  };
  if (slot) {
    if (current !== slot) dropCurrent();
    return slot;
  }
  if (!anchor || !anchor.parentElement) {
    dropCurrent();
    return null;
  }
  if (current && current.isConnected && current.nextElementSibling === anchor) return current;
  dropCurrent();
  const host = document.createElement("div");
  host.className = "flex justify-end";
  host.setAttribute("data-page-export", "");
  anchor.parentElement.insertBefore(host, anchor);
  return host;
}

export function PageExport() {
  const pathname = usePathname();
  const toast = useToast();
  // One entry per table on the page (its heading), enough to know whether to show the button and to name the PDFs.
  const [headings, setHeadings] = useState<string[]>([]);
  // True when the page wants all its tables in one PDF, one per page, so the menu offers a single PDF choice.
  const [together, setTogether] = useState(false);
  const [host, setHost] = useState<HTMLElement | null>(null);
  // True when the page's slot asks for the button to stay even with no rows (data-export-slot="always").
  const [alwaysShow, setAlwaysShow] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const main = document.querySelector("main");
    if (!main) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let current: HTMLElement | null = null;
    const scan = () => {
      try {
        // Only the tables are needed to place the button; the page's details are read when a file is asked for.
        const { tables, anchors, together: asOne } = readPage(false);
        setTogether((prev) => (prev === asOne ? prev : asOne));
        const next = tables.map((t) => t.heading);
        setHeadings((prev) => (prev.length === next.length && prev.every((p, i) => p === next[i]) ? prev : next));
        const slot = main.querySelector<HTMLElement>("[data-export-slot]");
        const always = slot?.getAttribute("data-export-slot") === "always";
        setAlwaysShow((prev) => (prev === always ? prev : always));
        const placed = placeHost(current, anchors[0], slot);
        current = placed;
        setHost((prev) => (prev === placed ? prev : placed));
      } catch (e) {
        console.error("Export button could not read this page", e);
      }
    };
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(scan, 250);
    };
    const observer = new MutationObserver(soon);
    observer.observe(main, { childList: true, subtree: true });
    soon();
    return () => {
      observer.disconnect();
      clearTimeout(timer);
      if (current?.hasAttribute("data-page-export")) current.remove();
      setHost(null);
      setAlwaysShow(false);
    };
  }, [pathname]);

  const run = useCallback(
    async (format: ExportFormat, tableIndex = 0) => {
      // Read again now, so the file matches what is on screen at this moment.
      const { title, heading, route, tables, details, together: asOne } = readPage();
      if (tables.length === 0) {
        toast?.error("There is no table on this page to export.");
        return;
      }
      // A PDF opens in a new tab to look at first (print or download from its viewer). The tab has to be opened right
      // now, while the click is still being handled, or the browser blocks it; it is pointed at the file once it is made.
      const preview = format === "pdf" ? window.open("", "_blank") : null;
      if (preview) preview.document.title = "Preparing PDF...";
      setBusy(true);
      try {
        const body: ExportRequest = { title, heading, route, details, tables, format, tableIndex, allTables: asOne && tables.length > 1 ? true : undefined };
        let res: Response;
        try {
          res = await fetch("/api/export/table", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          });
        } catch {
          throw new Error("Could not reach the server to make the file. Check the connection and try again.");
        }
        if (!res.ok) {
          const data = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(data?.error ?? "The export did not work. Try again.");
        }
        const blob = await res.blob();
        const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? `export.${format}`;
        const url = URL.createObjectURL(blob);
        if (preview && !preview.closed) {
          // Left un-revoked on purpose: the viewer needs it for print, download and reload while the tab is open.
          preview.location.href = url;
          return;
        }
        const a = document.createElement("a");
        a.href = url;
        a.download = name;
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
      } catch (e) {
        if (preview && !preview.closed) preview.close();
        toast?.error(e instanceof Error ? e.message : "The export did not work. Try again.");
      } finally {
        setBusy(false);
      }
    },
    [toast],
  );

  const empty = headings.length === 0;
  if (OWN_EXPORT.includes(pathname) || NO_EXPORT.test(pathname) || (empty && !alwaysShow) || !host || !host.isConnected) return null;

  // A PDF holds one table, so a page with several lists each as its own PDF choice. Excel and CSV hold them all.
  const choices: ExportChoice[] = [
    { label: "Excel (.xlsx)", onSelect: () => void run("xlsx") },
    { label: "CSV", onSelect: () => void run("csv") },
    ...(headings.length > 1 && !together
      ? headings.map((h, i) => ({ label: `PDF: ${h || `Table ${i + 1}`}`, onSelect: () => void run("pdf", i) }))
      : [{ label: "PDF", onSelect: () => void run("pdf") }]),
  ];
  return createPortal(<ExportMenu choices={choices} disabled={busy || empty} align="right" />, host);
}

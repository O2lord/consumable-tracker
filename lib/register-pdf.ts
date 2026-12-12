// The registers as a PDF: landscape A4, small type, the header row repeated on every page, every matching row. Drawn
// with pdf-lib (already used for labels), so there is no browser print dialog and the file is the same everywhere.
// The look follows the hospital's other exports: Betacare logo on the left, the report name and the hospital with the
// UATH logo on the right, a green rule, a green table header, light row lines and a rounded outline.

import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  PDFDocument,
  StandardFonts,
  clip,
  endPath,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  rgb,
  type PDFFont,
  type PDFImage,
  type PDFPage,
} from "pdf-lib";

const MM = 72 / 25.4;
const PAGE_W = 297 * MM;
const PAGE_H = 210 * MM;
const MARGIN = 10 * MM;
// Rows stop above this line, which leaves room for the footer (rule, print line, page number) under the table.
const BOTTOM = 15 * MM;
const FONT_SIZE = 7;
const HEAD_SIZE = 6.5;
const LINE_H = FONT_SIZE * 1.25;
const CELL_PAD_X = 4;
const CELL_PAD_Y = 3;
const GREEN = rgb(0.286, 0.651, 0.404);
const TEAL = rgb(0.16, 0.54, 0.5);
const PILL_BG = rgb(0.88, 0.95, 0.94);
const LINE = rgb(0.9, 0.91, 0.9);
const OUTLINE = rgb(0.82, 0.84, 0.83);
const GREY = rgb(0.4, 0.42, 0.41);
const INK = rgb(0.08, 0.08, 0.08);

const TAGLINE = "AFRICA'S INTELLIGENT HEALTHCARE OS";
const HOSPITAL = "UNIVERSITY OF ABUJA TEACHING HOSPITAL, GWAGWALADA";

export interface RegisterPdfInput {
  title: string;
  /** The day or range, for the "Period" tag, for example "28 Nov 2026" or "1 Nov 2026 to 28 Nov 2026". Empty leaves the tag out. */
  period: string;
  /** The department the register is for, shown on the left of the title row. Falls back to the title. */
  department?: string;
  /** "From -> to", drawn with an arrow under the title row, as the transfer page shows it. */
  route?: { from: string; to: string };
  /** Shown in bold under the summary when the list was cut short. */
  warning?: string;
  columns: readonly string[];
  /** A group row above the column names ("On the shelf" over three columns): each group and how many columns it covers. */
  groups?: readonly { label: string; span: number }[];
  rows: readonly (readonly string[])[];
  /**
   * Centred divider rows inside the table (a duty period, a title). `before` is the index in `rows` of the row a band sits
   * above; level 1 is shaded, level 2 is plain and smaller. Not used with `sections`.
   */
  bands?: readonly { before: number; label: string; level: 1 | 2 }[];
  /**
   * The same rows split into blocks (one per day). With two or more blocks, each block starts on its own page under its
   * label, and a long block repeats the label on its next pages. `rows` still holds every row, for the column widths.
   */
  sections?: readonly { label: string; rows: readonly (readonly string[])[] }[];
  /** The footer's left side, for example "Printed by Otu Emmanuel on 28 Nov 2026 10:11". */
  printedLine?: string;
  /** Facts from the page shown above the table: label over value in a grid, and lines with no label across the width. */
  details?: readonly { label: string; value: string }[];
  /** Columns set in the mono face (the code and the bottle), so they read clearly on paper. */
  monoColumns?: readonly string[];
  /** Columns set in bold, so the ones people look up by (hospital no., IX no., bottle) stand out. */
  boldColumns?: readonly string[];
  emptyText: string;
}

/** Helvetica and Courier in pdf-lib only draw Latin-1; anything else would throw, so swap it for "?". */
const safe = (text: string) => text.replace(/\u2192/g, "->").replace(/[^\x20-\x7e\u00a0-\u00ff]/g, "?");

/** Breaks text into lines no wider than `width`, splitting a long word (a serial, an invoice number) if it must. */
function wrap(text: string, font: PDFFont, width: number, size: number = FONT_SIZE): string[] {
  const t = safe(text).replace(/\s+/g, " ").trim();
  if (!t) return ["-"];
  const fits = (s: string) => font.widthOfTextAtSize(s, size) <= width;
  const lines: string[] = [];
  let line = "";
  for (const word of t.split(" ")) {
    const next = line ? `${line} ${word}` : word;
    if (fits(next)) {
      line = next;
      continue;
    }
    if (line) lines.push(line);
    line = "";
    let rest = word;
    while (!fits(rest)) {
      let cut = rest.length - 1;
      while (cut > 1 && !fits(rest.slice(0, cut))) cut -= 1;
      lines.push(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    line = rest;
  }
  if (line) lines.push(line);
  return lines;
}

/**
 * Column widths that add up to the usable width: each column gets what its longest cell wants, within a floor and a cap.
 * A "#" (row number) column keeps its own small width and is never stretched; the other columns share what is left.
 */
function columnWidths(
  input: RegisterPdfInput,
  fontFor: (column: string) => PDFFont,
  bold: PDFFont,
  usable: number,
  padX: number,
): number[] {
  const isIndex = input.columns.map((c) => c.trim() === "#");
  const want = input.columns.map((c, i) => {
    const font = fontFor(c);
    const longest = Math.max(
      bold.widthOfTextAtSize(safe(c).toUpperCase(), HEAD_SIZE),
      ...input.rows.slice(0, 400).map((r) => font.widthOfTextAtSize(safe(r[i] ?? ""), FONT_SIZE)),
    );
    return Math.min(Math.max(longest + padX * 2, isIndex[i] ? 20 : 30), 150);
  });
  // When the columns cannot all have the width they want (a wide table), each keeps at least what the longest word in its
  // cells and in its heading needs, so a word like "serialized" is not split and a heading does not run into the next
  // one. What is left over is shared out by how much each column wants. Headings wrap onto more lines where they must.
  const wantTotal = want.reduce((a, w) => a + w, 0);
  if (wantTotal > usable) {
    const wordW = (s: string, font: PDFFont, size: number) =>
      Math.max(0, ...safe(s).split(/\s+/).map((w) => font.widthOfTextAtSize(w, size)));
    const min = input.columns.map((c, i) => {
      if (isIndex[i]) return want[i];
      const font = fontFor(c);
      const word = Math.max(
        wordW(c.toUpperCase(), bold, HEAD_SIZE),
        ...input.rows.slice(0, 400).map((r) => wordW(r[i] ?? "", font, FONT_SIZE)),
      );
      return Math.min(Math.max(word + padX * 2, 20), want[i]);
    });
    const minTotal = min.reduce((a, w) => a + w, 0);
    if (minTotal >= usable) return min.map((w) => (w / minTotal) * usable);
    const share = (usable - minTotal) / (wantTotal - minTotal);
    return min.map((m, i) => m + (want[i] - m) * share);
  }
  const fixedTotal = want.reduce((a, w, i) => a + (isIndex[i] ? w : 0), 0);
  const flexTotal = want.reduce((a, w, i) => a + (isIndex[i] ? 0 : w), 0);
  if (flexTotal === 0) return want.map((w) => (w / (fixedTotal || 1)) * usable);
  const scale = (usable - fixedTotal) / flexTotal;
  return want.map((w, i) => (isIndex[i] ? w : w * scale));
}

/** A rounded rectangle with its top edge at `top`. Fill, outline, or both. */
function roundRect(
  page: PDFPage,
  x: number,
  top: number,
  w: number,
  h: number,
  r: number,
  style: { color?: ReturnType<typeof rgb>; borderColor?: ReturnType<typeof rgb>; borderWidth?: number },
) {
  const d = `M ${r} 0 H ${w - r} A ${r} ${r} 0 0 1 ${w} ${r} V ${h - r} A ${r} ${r} 0 0 1 ${w - r} ${h} H ${r} A ${r} ${r} 0 0 1 0 ${h - r} V ${r} A ${r} ${r} 0 0 1 ${r} 0 Z`;
  page.drawSvgPath(d, { x, y: top, ...style });
}

/** Reads a logo from public/logo. A missing file only means the header goes without it. */
async function logo(pdf: PDFDocument, file: string): Promise<PDFImage | null> {
  try {
    const bytes = await readFile(path.join(process.cwd(), "public", "logo", file));
    return file.endsWith(".png") ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
  } catch {
    return null;
  }
}

/**
 * The Betacare JPEG is the logo with a margin of white around it. These are the fractions of the image that hold just the
 * logo; it is drawn larger and clipped to them, so the logo's own edges are the ones that line up on the page.
 */
const BETACARE_CROP = { left: 0.11, right: 0.91, top: 0.27, bottom: 0.7 };
const BC_FRAC_W = BETACARE_CROP.right - BETACARE_CROP.left;
const BC_FRAC_H = BETACARE_CROP.bottom - BETACARE_CROP.top;

/** Width the visible Betacare logo takes when it is `h` tall. */
function betacareWidth(img: PDFImage, h: number): number {
  return ((img.width * BC_FRAC_W) / (img.height * BC_FRAC_H)) * h;
}

/** Draws just the Betacare logo, `h` tall, with its left edge at `x` and its bottom edge at `bottom`. */
function drawBetacare(page: PDFPage, img: PDFImage, x: number, bottom: number, h: number) {
  const w = betacareWidth(img, h);
  const fullW = w / BC_FRAC_W;
  const fullH = h / BC_FRAC_H;
  page.pushOperators(pushGraphicsState(), rectangle(x, bottom, w, h), clip(), endPath());
  page.drawImage(img, {
    x: x - BETACARE_CROP.left * fullW,
    y: bottom - (1 - BETACARE_CROP.bottom) * fullH,
    width: fullW,
    height: fullH,
  });
  page.pushOperators(popGraphicsState());
}

export async function renderRegisterPdf(input: RegisterPdfInput): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const mono = await pdf.embedFont(StandardFonts.Courier);
  const monoBold = await pdf.embedFont(StandardFonts.CourierBold);
  const betacare = await logo(pdf, "betacare-white-bg.jpeg");
  const uath = await logo(pdf, "UATH-Logo.png");
  const usable = PAGE_W - 2 * MARGIN;
  // A table with many columns gets tighter side padding in its cells, so more of the width goes to the text.
  const padX = input.columns.length > 14 ? 2.5 : CELL_PAD_X;
  const monoCols = new Set(input.monoColumns ?? []);
  const boldCols = new Set(input.boldColumns ?? []);
  const fontFor = (column: string): PDFFont =>
    monoCols.has(column) ? (boldCols.has(column) ? monoBold : mono) : boldCols.has(column) ? bold : regular;
  const widths = columnWidths(input, fontFor, bold, usable, padX);
  // Where each named group starts (left edge), so a clear vertical line can separate "On the shelf" from "Used" and so on.
  const groupEdges: number[] = [];
  if (input.groups) {
    let col = 0;
    let gx = MARGIN;
    for (const g of input.groups) {
      const span = Math.max(1, g.span);
      if (g.label && col > 0) groupEdges.push(gx);
      gx += widths.slice(col, col + span).reduce((a, b) => a + b, 0);
      col += span;
    }
  }
  let headerH = 0;

  let page = pdf.addPage([PAGE_W, PAGE_H]);
  let y = PAGE_H - MARGIN;

  const text = (s: string, x: number, yy: number, size: number, font: PDFFont, color = INK) =>
    page.drawText(safe(s), { x, y: yy, size, font, color });
  const rightText = (s: string, rightX: number, yy: number, size: number, font: PDFFont, color = INK) =>
    text(s, rightX - font.widthOfTextAtSize(safe(s), size), yy, size, font, color);

  // --- Brand header, on the first page only -------------------------------------------------------------------------
  const top = y;
  // Laid out like the hospital's other exports: two rows. Row 1 is the Betacare logo with the report name on the same
  // line; row 2 is the tagline with the hospital name on the same baseline. The UATH crest sits on the right, centred
  // across both rows.
  const bcH = 7 * MM; // height of the visible Betacare logo (the image file has white space around it, cropped below)
  const uathH = 11 * MM;
  const row2Y = top - bcH - 9; // baseline of the tagline and the hospital name
  const headerMid = top - 15.5; // centre line of the two rows, for the crest
  if (betacare) drawBetacare(page, betacare, MARGIN, top - bcH, bcH);
  text(TAGLINE, MARGIN + 2, row2Y, 5.5, regular, GREY);
  let textRight = PAGE_W - MARGIN;
  if (uath) {
    const w = (uath.width / uath.height) * uathH;
    page.drawImage(uath, { x: PAGE_W - MARGIN - w, y: headerMid - uathH / 2, width: w, height: uathH });
    textRight -= w + 8;
  }
  rightText(input.title.toUpperCase(), textRight, top - 14, 12, bold);
  rightText(HOSPITAL, textRight, row2Y, 6.5, regular, GREY);
  const headerBottom = row2Y - 2;
  page.drawRectangle({ x: MARGIN, y: headerBottom - 6, width: usable, height: 1.6, color: GREEN });

  // --- Title row: the lab on the left, the period on the right. Left out when it would only repeat the header's title. ---
  const sameWords = (a: string, b: string) => a.replace(/\s+/g, " ").trim().toLowerCase() === b.replace(/\s+/g, " ").trim().toLowerCase();
  const rowLabel = input.department && !sameWords(input.department, input.title) ? input.department : null;
  const rowY = headerBottom - (rowLabel || input.period ? 24 : 12);
  if (rowLabel) {
    page.drawCircle({ x: MARGIN + 4, y: rowY + 1, size: 3.5, color: TEAL });
    text(rowLabel, MARGIN + 14, rowY - 3, 11, bold);
  }
  if (input.period) {
    const periodLabel = `Period: ${input.period}`;
    const periodW = bold.widthOfTextAtSize(safe(periodLabel), 7.5) + 16;
    roundRect(page, PAGE_W - MARGIN - periodW, rowY + 8, periodW, 16, 8, { color: PILL_BG });
    text(periodLabel, PAGE_W - MARGIN - periodW + 8, rowY - 2.5, 7.5, bold, TEAL);
  }

  y = rowY - 14;
  if (input.route) {
    // "Main Store -> Fast Track Lab": the arrow is drawn, since the built-in font has no arrow character.
    const size = 9.5;
    const ry = rowY - 19;
    const x0 = MARGIN + 14;
    const fromW = bold.widthOfTextAtSize(safe(input.route.from), size);
    text(input.route.from, x0, ry, size, bold);
    const ax = x0 + fromW + 6;
    const ay = ry + size * 0.33;
    const alen = 16;
    const arrow = { thickness: 0.9, color: GREY };
    page.drawLine({ start: { x: ax, y: ay }, end: { x: ax + alen, y: ay }, ...arrow });
    page.drawLine({ start: { x: ax + alen - 3, y: ay + 2.4 }, end: { x: ax + alen, y: ay }, ...arrow });
    page.drawLine({ start: { x: ax + alen - 3, y: ay - 2.4 }, end: { x: ax + alen, y: ay }, ...arrow });
    text(input.route.to, ax + alen + 6, ry, size, bold);
    y = rowY - 28;
  }
  if (input.warning) {
    text(input.warning, MARGIN, y, 7.5, bold);
    y -= 11;
  }
  y -= 4;

  // --- Details from the page, above the table: label over value in a grid; a line with no label runs across ---------
  if (input.details && input.details.length > 0) {
    const COLS = 4;
    const GAP = 12;
    const colW = (usable - GAP * (COLS - 1)) / COLS;
    let col = 0;
    let rowH = 0;
    const endRow = () => {
      y -= rowH;
      col = 0;
      rowH = 0;
    };
    for (const d of input.details.slice(0, 24)) {
      if (!d.label) {
        if (col > 0) endRow();
        for (const ln of wrap(d.value, regular, usable, 7.5).slice(0, 3)) {
          text(ln, MARGIN, y - 7.5, 7.5, regular);
          y -= 10;
        }
        y -= 2;
        continue;
      }
      const x = MARGIN + col * (colW + GAP);
      const valueLines = wrap(d.value, bold, colW, 8).slice(0, 2);
      text(d.label, x, y - 6.5, 6.5, regular, GREY);
      valueLines.forEach((ln, k) => text(ln, x, y - 17 - k * 10, 8, bold));
      rowH = Math.max(rowH, 19 + valueLines.length * 10);
      col += 1;
      if (col === COLS) endRow();
    }
    if (col > 0) endRow();
    y -= 4;
  }

  // --- Table ---------------------------------------------------------------------------------------------------------
  const segments: { page: PDFPage; top: number; bottom: number }[] = [];
  let tableTop = y;
  // With one block per day, the day's label sits above the table header on every page of that day.
  const sectioned = input.sections && input.sections.length > 1 ? input.sections : null;
  let sectionLabel = "";

  const drawHeader = () => {
    if (sectionLabel) {
      text(sectionLabel, MARGIN + 2, y - 9, 9, bold);
      y -= 16;
    }
    tableTop = y;
    const baseRowH = HEAD_SIZE + CELL_PAD_Y * 2 + 2;
    const groups = input.groups && input.groups.length > 0 ? input.groups : null;
    // A heading that is too wide for its column wraps onto a second or third line, and the header row grows to fit.
    const headLines = groups
      ? []
      : input.columns.map((c, i) => (c.trim() ? wrap(c.toUpperCase(), bold, widths[i] - padX * 2, HEAD_SIZE) : []));
    const headLineH = HEAD_SIZE * 1.2;
    const rowH = baseRowH + (groups ? 0 : (Math.max(1, ...headLines.map((l) => l.length)) - 1) * headLineH);
    const h = groups ? rowH * 2 : rowH;
    roundRect(page, MARGIN, y, usable, h, 3, { color: GREEN });
    page.drawRectangle({ x: MARGIN, y: y - h, width: usable, height: h / 2, color: GREEN }); // square off the bottom corners
    const white = rgb(1, 1, 1);
    if (!groups) {
      let x = MARGIN;
      headLines.forEach((lines, i) => {
        lines.forEach((ln, k) => text(ln, x + padX, y - CELL_PAD_Y - HEAD_SIZE - 1 - k * headLineH, HEAD_SIZE, bold, white));
        x += widths[i];
      });
    } else {
      // Two header rows, as on screen: a group name centred over its columns, the column names under it. A column with no
      // group ("#", "Item") has its name centred across both rows.
      const rule = rgb(0.72, 0.87, 0.78);
      let col = 0;
      let x = MARGIN;
      for (const g of groups) {
        const span = Math.max(1, g.span);
        const groupW = widths.slice(col, col + span).reduce((a, b) => a + b, 0);
        if (g.label) {
          const label = g.label.toUpperCase();
          const labelW = bold.widthOfTextAtSize(safe(label), HEAD_SIZE);
          text(label, x + (groupW - labelW) / 2, y - CELL_PAD_Y - HEAD_SIZE - 1, HEAD_SIZE, bold, white);
          page.drawLine({ start: { x: x + 3, y: y - rowH }, end: { x: x + groupW - 3, y: y - rowH }, thickness: 0.5, color: rule });
          let cx = x;
          for (let j = col; j < col + span; j += 1) {
            text((input.columns[j] ?? "").toUpperCase(), cx + padX, y - rowH - CELL_PAD_Y - HEAD_SIZE - 1, HEAD_SIZE, bold, white);
            cx += widths[j];
          }
        } else {
          text((input.columns[col] ?? "").toUpperCase(), x + padX, y - h / 2 - HEAD_SIZE * 0.35, HEAD_SIZE, bold, white);
        }
        x += groupW;
        col += span;
      }
    }
    y -= h;
    headerH = h;
  };

  const blocks = sectioned ?? [{ label: "", rows: input.rows }];
  for (let bi = 0; bi < blocks.length; bi += 1) {
    const block = blocks[bi];
    sectionLabel = sectioned ? block.label : "";
    if (bi > 0) {
      // A new day starts on a fresh page.
      segments.push({ page, top: tableTop, bottom: y });
      page = pdf.addPage([PAGE_W, PAGE_H]);
      y = PAGE_H - MARGIN;
    }
    drawHeader();

    if (block.rows.length === 0) {
      const h = LINE_H + CELL_PAD_Y * 2;
      text(input.emptyText, MARGIN + CELL_PAD_X, y - CELL_PAD_Y - FONT_SIZE, FONT_SIZE, regular);
      y -= h;
    }

    for (let ri = 0; ri < block.rows.length; ri += 1) {
      const row = block.rows[ri];
      // Centred divider rows above this row (a duty period, a title), kept with the row under them.
      const bandsHere = sectioned ? [] : (input.bands ?? []).filter((b) => b.before === ri);
      const cells = input.columns.map((c, i) => wrap(row[i] ?? "", fontFor(c), widths[i] - padX * 2));
      const rowHeight = Math.max(...cells.map((l) => l.length)) * LINE_H + CELL_PAD_Y * 2;
      const bandH = (level: 1 | 2) => (level === 1 ? 9 : 8) + CELL_PAD_Y * 2 + 2;
      const bandsTotal = bandsHere.reduce((a, b) => a + bandH(b.level), 0);
      // A band is never left alone at the foot of a page: it moves to the next page with its row.
      if (bandsHere.length > 0 && y - bandsTotal - rowHeight < BOTTOM) {
        segments.push({ page, top: tableTop, bottom: y });
        page = pdf.addPage([PAGE_W, PAGE_H]);
        y = PAGE_H - MARGIN;
        drawHeader();
      }
      for (const b of bandsHere) {
        const bh = bandH(b.level);
        const size = b.level === 1 ? 8.5 : 7.5;
        if (b.level === 1) page.drawRectangle({ x: MARGIN, y: y - bh, width: usable, height: bh, color: PILL_BG });
        const label = b.level === 1 ? b.label.toUpperCase() : b.label;
        const labelW = bold.widthOfTextAtSize(safe(label), size);
        text(label, MARGIN + (usable - labelW) / 2, y - bh / 2 - size * 0.35, size, bold, b.level === 1 ? TEAL : INK);
        y -= bh;
        page.drawLine({ start: { x: MARGIN, y }, end: { x: MARGIN + usable, y }, thickness: 0.4, color: LINE });
      }
      const h = rowHeight;
      // A row is never split across pages: start a new page, with the header row again, when it will not fit.
      if (y - h < BOTTOM) {
        segments.push({ page, top: tableTop, bottom: y });
        page = pdf.addPage([PAGE_W, PAGE_H]);
        y = PAGE_H - MARGIN;
        drawHeader();
      }
      let x = MARGIN;
      cells.forEach((lines, i) => {
        lines.forEach((ln, k) =>
          text(ln, x + padX, y - CELL_PAD_Y - FONT_SIZE - k * LINE_H, FONT_SIZE, fontFor(input.columns[i])),
        );
        x += widths[i];
      });
      y -= h;
      page.drawLine({ start: { x: MARGIN, y }, end: { x: MARGIN + usable, y }, thickness: 0.4, color: LINE });
    }
  }
  segments.push({ page, top: tableTop, bottom: y });

  // A light rounded outline around the table on each page.
  for (const s of segments) {
    roundRect(s.page, MARGIN, s.top, usable, s.top - s.bottom, 3, { borderColor: OUTLINE, borderWidth: 0.6 });
    // A clear line between the groups: pale across the green header, darker down the rows.
    for (const x of groupEdges) {
      const headBottom = Math.max(s.bottom, s.top - headerH);
      s.page.drawLine({ start: { x, y: s.top }, end: { x, y: headBottom }, thickness: 1, color: rgb(1, 1, 1) });
      if (headBottom > s.bottom) {
        s.page.drawLine({ start: { x, y: headBottom }, end: { x, y: s.bottom }, thickness: 0.8, color: rgb(0.62, 0.65, 0.63) });
      }
    }
  }

  // Footer on every page, like the hospital's other exports: a rule, who printed it and when on the left, the small
  // Betacare logo and "Page 2/2" on the right, so a printed register can be kept in order.
  const pages = pdf.getPages();
  const ruleY = 11 * MM;
  const footY = ruleY - 12;
  const footRight = PAGE_W - MARGIN - 4;
  pages.forEach((p, i) => {
    p.drawLine({ start: { x: MARGIN, y: ruleY }, end: { x: MARGIN + usable, y: ruleY }, thickness: 0.6, color: OUTLINE });
    if (input.printedLine) {
      p.drawText(safe(input.printedLine), { x: MARGIN + 4, y: footY, size: 7, font: regular, color: GREY });
    }
    const label = `Page ${i + 1}/${pages.length}`;
    const labelW = regular.widthOfTextAtSize(label, 7);
    p.drawText(label, { x: footRight - labelW, y: footY, size: 7, font: regular, color: GREY });
    if (betacare) {
      const fh = 3.4 * MM;
      drawBetacare(p, betacare, footRight - labelW - 8 - betacareWidth(betacare, fh), footY - 2.5, fh);
    }
  });

  return pdf.save();
}

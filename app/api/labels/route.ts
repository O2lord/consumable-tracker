import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/server/auth/session";
import { can } from "@/server/auth/permissions";
import { DomainError } from "@/server/domain/errors";
import { printLabels, renderPdf, renderTspl, renderTsplPreview, renderZpl, type LabelTarget } from "@/server/services/labels.service";
import { TURNS, type PdfOptions, type Turn } from "@/lib/label-pdf";

// GET  /api/labels?batch=BT...|carton=CN...|serial=CT...|delivery=DV...&format=pdf|zpl|tspl|preview[&layout=label|a4]&only=...][&pick=1,3,5-7]  -> file
// POST /api/labels  { batch } or { carton } or { serial } or { delivery }, with optional { only }          -> prints (USB queue as TSPL, or network Zebra as ZPL)
//
// `only` narrows a delivery to its own label (delivery) or its batch labels (batches), and a batch to its own
// label (batch) or the carton, pack, roll or bottle labels under it (items). Leave it out for everything together.
// A carton gives its own label and the packs and bottles in it. A serial can also be a carton or pack code (CN, PK).

async function authorize() {
  const session = await getSession();
  if (!session) return { error: NextResponse.json({ error: "Sign in first" }, { status: 401 }) };
  // Whoever records a conversion prints the label for what it made, so that permission is enough too.
  if (
    !can(session.role, "stock_in") &&
    !can(session.role, "view_stock_in") &&
    !can(session.role, "view_location_stock") &&
    !can(session.role, "record_conversion")
  ) {
    return { error: NextResponse.json({ error: "You are not allowed to print labels" }, { status: 403 }) };
  }
  return { session };
}

function targetFrom(
  batch: unknown,
  serial: unknown,
  delivery: unknown,
  only: unknown,
  carton?: unknown,
  pack?: unknown,
): LabelTarget | { error: string } | null {
  const scope = typeof only === "string" && only ? only : undefined;
  if (typeof carton === "string" && carton) {
    if (scope === undefined) return { carton };
    if (scope === "carton" || scope === "packs" || scope === "bottles") return { carton, only: scope };
    return { error: "For a carton, only must be carton, packs or bottles" };
  }
  if (typeof pack === "string" && pack) {
    if (scope === undefined) return { pack };
    if (scope === "pack" || scope === "bottles") return { pack, only: scope };
    return { error: "For a pack, only must be pack or bottles" };
  }
  if (typeof batch === "string" && batch) {
    if (scope === undefined) return { batch };
    if (scope === "batch" || scope === "items" || scope === "cartons" || scope === "packs" || scope === "bottles") {
      return { batch, only: scope };
    }
    return { error: "For a batch, only must be batch, cartons, packs, bottles or items" };
  }
  if (typeof serial === "string" && serial) return { serial };
  if (typeof delivery === "string" && delivery) {
    if (scope === undefined) return { delivery };
    if (scope === "delivery" || scope === "batches") return { delivery, only: scope };
    return { error: "For a delivery, only must be delivery or batches" };
  }
  return null;
}

/**
 * `pick` chooses labels by their position in the preview, counting from 1: "1,3,5-7". Leave it out for all of them.
 * Returns undefined when absent, an error string when malformed.
 */
function parsePick(raw: unknown): number[] | undefined | { error: string } {
  if (typeof raw === "number") raw = String(raw);
  if (Array.isArray(raw)) raw = raw.join(",");
  if (typeof raw !== "string" || raw.trim() === "") return undefined;
  const out = new Set<number>();
  for (const part of raw.split(",")) {
    const m = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(part);
    if (!m) return { error: "pick must look like 1,3,5-7" };
    const a = Number(m[1]);
    const b = m[2] ? Number(m[2]) : a;
    if (a < 1 || b < a || b - a > 5000) return { error: "pick has a position out of range" };
    for (let n = a; n <= b; n++) out.add(n);
  }
  return [...out].sort((x, y) => x - y);
}

/**
 * The shape of a PDF label can be tuned from the URL while calibrating a printer: w and h (label width and height
 * in mm), pw (page width in mm), turn (none, cw, ccw, flip), portrait (cw or ccw: a tall page with the label turned
 * inside it), shift (mm, negative = left) and outline=1 (border at the
 * label's edges). Anything left out or out of range keeps the default (see lib/label-pdf.ts).
 */
function pdfOptionsFrom(params: URLSearchParams): PdfOptions {
  const num = (name: string): number | undefined => {
    const raw = params.get(name);
    if (raw === null || raw.trim() === "") return undefined;
    const value = Number(raw);
    return Number.isFinite(value) ? value : undefined;
  };
  const turn = params.get("turn");
  const portrait = params.get("portrait");
  return {
    labelW: num("w"),
    labelH: num("h"),
    pageW: num("pw"),
    shiftX: num("shift"),
    turn: turn && (TURNS as readonly string[]).includes(turn) ? (turn as Turn) : undefined,
    portrait: portrait === "cw" || portrait === "ccw" ? portrait : undefined,
    outline: params.get("outline") === "1" ? true : undefined,
  };
}

function failure(err: unknown) {
  if (err instanceof DomainError) {
    const status = err.code === "NOT_FOUND" ? 404 : err.code === "CONFIGURATION" ? 500 : 400;
    return NextResponse.json({ error: err.message }, { status });
  }
  console.error(err);
  return NextResponse.json({ error: "Could not produce the labels" }, { status: 500 });
}

export async function GET(request: NextRequest) {
  const auth = await authorize();
  if (auth.error) return auth.error;

  const params = request.nextUrl.searchParams;
  const target = targetFrom(params.get("batch"), params.get("serial"), params.get("delivery"), params.get("only"), params.get("carton"), params.get("pack"));
  if (!target) return NextResponse.json({ error: "Give a batch, a carton, a pack, a serial or a delivery" }, { status: 400 });
  if ("error" in target) return NextResponse.json({ error: target.error }, { status: 400 });

  const format = params.get("format") ?? "pdf";
  const pick = parsePick(params.get("pick"));
  if (pick && !Array.isArray(pick)) return NextResponse.json({ error: pick.error }, { status: 400 });
  try {
    if (format === "zpl") {
      const { zpl, name } = await renderZpl(target, pick);
      return new Response(zpl, {
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Content-Disposition": `attachment; filename="labels-${name}.zpl"`,
          "Cache-Control": "no-store",
        },
      });
    }
    if (format === "preview") {
      const { html } = await renderTsplPreview(target);
      return new Response(html, {
        headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
      });
    }
    if (format === "tspl") {
      const { tspl, name } = await renderTspl(target, pick);
      return new Response(tspl, {
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Content-Disposition": `attachment; filename="labels-${name}.tspl"`,
          "Cache-Control": "no-store",
        },
      });
    }
    if (format === "pdf") {
      const layout = params.get("layout") === "a4" ? "a4" : "label";
      const { bytes, name } = await renderPdf(target, layout, pick, pdfOptionsFrom(params));
      return new Response(bytes as unknown as BodyInit, {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `inline; filename="labels-${name}.pdf"`,
          "Cache-Control": "no-store",
        },
      });
    }
    return NextResponse.json({ error: "format must be pdf, zpl, tspl or preview" }, { status: 400 });
  } catch (err) {
    return failure(err);
  }
}

export async function POST(request: NextRequest) {
  const auth = await authorize();
  if (auth.error) return auth.error;

  const body = (await request.json().catch(() => ({}))) as {
    batch?: unknown;
    carton?: unknown;
    pack?: unknown;
    serial?: unknown;
    delivery?: unknown;
    only?: unknown;
    pick?: unknown;
  };
  const target = targetFrom(body.batch, body.serial, body.delivery, body.only, body.carton, body.pack);
  if (!target) return NextResponse.json({ error: "Give a batch, a carton, a pack, a serial or a delivery" }, { status: 400 });
  if ("error" in target) return NextResponse.json({ error: target.error }, { status: 400 });
  const pick = parsePick(body.pick);
  if (pick && !Array.isArray(pick)) return NextResponse.json({ error: pick.error }, { status: 400 });

  try {
    const sent = await printLabels(target, pick);
    return NextResponse.json({ ok: true, sent });
  } catch (err) {
    if (err instanceof DomainError) return failure(err);
    // Printer connection problems are worth showing: they carry the host and reason.
    const message = err instanceof Error ? err.message : "Printing failed";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}

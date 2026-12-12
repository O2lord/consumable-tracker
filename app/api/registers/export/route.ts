import { apiFailure, guard } from "@/server/auth/api-guard";
import { listLocations } from "@/server/services/catalog.service";
import { can } from "@/server/auth/permissions";
import { listEntryIdsSentDuring } from "@/server/services/handoff.service";
import { listCollectionRegister, listIssueRegister, REGISTER_ROW_CAP } from "@/server/services/register.service";
import { isIsoDate } from "@/server/services/report.service";
import { lagosDay, REGISTER_TIME_ZONE } from "@/lib/day-code";
import {
  COLLECTION_COLUMNS,
  ISSUE_COLUMNS,
  collectionCells,
  csvLine,
  issueCells,
  registerFileStem,
  registerDayLabel,
  registerRangeLabel,
  type RegisterTab,
} from "@/lib/register-format";
import { renderRegisterPdf } from "@/lib/register-pdf";

// GET /api/registers/export?tab=issue|collection&from=YYYY-MM-DD&to=YYYY-MM-DD&q=...&format=xlsx|csv|pdf
// Every row that matches (not one page), for the lab's own records. Scoped to the location chosen in the top bar (the
// session's working location), like the page. The registers hold names and phone numbers, so this needs view_registers
// like the page does, and nothing is cached.

const printedFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: REGISTER_TIME_ZONE,
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

/** Now in Lagos time for the footer, for example "28 Nov 2026 10:11" (en-GB puts a comma after the year; drop it). */
const printedStamp = () => printedFormat.format(new Date()).replace(",", "");

export async function GET(request: Request) {
  const auth = await guard("view_registers");
  if (auth.error) return auth.error;

  try {
    const sp = new URL(request.url).searchParams;
    const tab: RegisterTab = sp.get("tab") === "issue" ? "issue" : "collection";
    const today = lagosDay(new Date());
    const fromRaw = sp.get("from") ?? undefined;
    const toRaw = sp.get("to") ?? undefined;
    let from = isIsoDate(fromRaw) ? fromRaw : today;
    let to = isIsoDate(toRaw) ? toRaw : from;
    if (from > to) [from, to] = [to, from];
    const q = (sp.get("q") ?? "").trim().slice(0, 100) || undefined;
    const requested = sp.get("format");
    const format = requested === "csv" ? "csv" : requested === "pdf" ? "pdf" : "xlsx";
    const department = auth.session.workLocationId
      ? (await listLocations()).find((l) => l.id === auth.session.workLocationId)
      : undefined;

    const columns: readonly string[] = tab === "issue" ? ISSUE_COLUMNS : COLLECTION_COLUMNS;
    // The same rows as the screen for the chosen range: on the collection register that includes bottles collected on an
    // earlier day but sent on within the range (the page lists them on the day they were sent).
    const workLocationId = auth.session.workLocationId ?? null;
    const sentOn =
      tab === "collection" && workLocationId && can(auth.session.role, "manage_handoffs")
        ? await listEntryIdsSentDuring(workLocationId, from, to)
        : [];
    const alsoEntryIds = sentOn.map((s) => s.entryId);
    const sentDayOf = new Map(sentOn.map((s) => [s.entryId, s.sentDay]));
    const range = { from, to, q, locationId: department?.id, alsoEntryIds };
    const result = tab === "issue" ? await listIssueRegister(range) : await listCollectionRegister(range);
    const cells: string[][] =
      tab === "issue"
        ? (result.rows as Parameters<typeof issueCells>[0][]).map(issueCells)
        : (result.rows as Parameters<typeof collectionCells>[0][]).map(collectionCells);
    const stem = registerFileStem(tab, from, to, department?.name);
    const noStore = { "Cache-Control": "no-store" };

    if (format === "pdf") {
      // The department is already the heading above the table, so the PDF leaves its column out. With no department
      // chosen (every department), the heading is just the title, so the column stays.
      const deptIdx = columns.indexOf("Department");
      const hideDept = deptIdx >= 0 && Boolean(department?.name);
      const pdfColumns = hideDept ? columns.filter((_, i) => i !== deptIdx) : columns;
      const pdfRows = hideDept ? cells.map((r) => r.filter((_, i) => i !== deptIdx)) : cells;
      // One block per day, so a register for several days prints each day on its own page. A bottle collected before
      // the range but sent on inside it is listed under the day it was sent (after that day's own rows), so a single
      // day still prints on one page. Its Time collected column shows when it was really collected.
      const days = new Map<string, { own: string[][]; carried: string[][] }>();
      const slot = (day: string) => {
        let s = days.get(day);
        if (!s) days.set(day, (s = { own: [], carried: [] }));
        return s;
      };
      if (tab === "issue") {
        (result.rows as { issuedAt: Date }[]).forEach((r, i) => slot(lagosDay(r.issuedAt)).own.push(pdfRows[i]));
      } else {
        (result.rows as { id: string; day: string }[]).forEach((r, i) => {
          if (r.day < from) slot(sentDayOf.get(r.id) ?? from).carried.push(pdfRows[i]);
          else slot(r.day).own.push(pdfRows[i]);
        });
      }
      const sections: { label: string; rows: string[][] }[] = [...days.keys()].sort().map((day) => {
        const s = days.get(day)!;
        return { label: registerDayLabel(day), rows: [...s.own, ...s.carried] };
      });
      for (const s of sections) s.label = `${s.label} (${s.rows.length} ${s.rows.length === 1 ? "row" : "rows"})`;
      const bytes = await renderRegisterPdf({
        printedLine: `Printed by ${auth.session.name} on ${printedStamp()}`,
        title: tab === "issue" ? "Issue register" : "Collection register",
        period: registerRangeLabel(from, to),
        department: department?.name,
        warning: result.truncated
          ? `This range holds more than ${REGISTER_ROW_CAP.toLocaleString("en-GB")} rows, so the list stops early. Choose fewer days to get all of it.`
          : undefined,
        columns: pdfColumns,
        rows: pdfRows,
        sections,
        boldColumns: tab === "collection" ? ["Hospital no.", "IX no.", "Bottle"] : [],
        emptyText: q ? "No rows match that search in this period." : "Nothing in this period.",
      });
      return new Response(bytes as unknown as BodyInit, {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `inline; filename="${stem}.pdf"`,
          ...noStore,
        },
      });
    }

    if (format === "csv") {
      // A byte-order mark so Excel reads the names as UTF-8.
      const body = `\uFEFF${[csvLine(columns), ...cells.map(csvLine)].join("\r\n")}\r\n`;
      return new Response(body, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${stem}.csv"`,
          ...noStore,
        },
      });
    }

    const { default: ExcelJS } = await import("exceljs");
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet(tab === "issue" ? "Issue register" : "Collection register", {
      views: [{ state: "frozen", ySplit: 1 }],
    });
    sheet.addRow([...columns]);
    for (const row of cells) sheet.addRow(row); // strings only: a cell that starts with "=" stays text, never a formula
    sheet.getRow(1).font = { bold: true };
    sheet.columns.forEach((col, i) => {
      const longest = Math.max(columns[i].length, ...cells.map((r) => (r[i] ?? "").length));
      col.width = Math.min(Math.max(longest + 2, 8), 48);
    });
    // Phone numbers and invoice numbers must stay text, so a leading + or zeros are not lost.
    sheet.eachRow((row) => row.eachCell((cell) => void (cell.numFmt = "@")));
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

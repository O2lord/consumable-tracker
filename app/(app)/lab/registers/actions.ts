"use server";

import { requirePermission } from "@/server/auth/session";
import { listRegisterDays } from "@/server/services/register.service";
import { isIsoDate } from "@/server/services/report.service";

export type RegisterDaysResult = { ok: true; days: string[] } | { ok: false; error: string };

/**
 * The days in a range on which a register has rows, for the Filter pop-up's calendars to mark. Follows the location
 * chosen in the top bar, like the register itself, and needs the same view_registers permission. Days only, no names.
 */
export async function registerDaysAction(input: { tab: string; from: string; to: string }): Promise<RegisterDaysResult> {
  const session = await requirePermission("view_registers");
  if (!isIsoDate(input.from) || !isIsoDate(input.to)) return { ok: false, error: "That is not a date range." };
  try {
    const days = await listRegisterDays({
      tab: input.tab === "collection" ? "collection" : "issue",
      from: input.from,
      to: input.to,
      locationId: session.workLocationId ?? undefined,
    });
    return { ok: true, days };
  } catch {
    return { ok: false, error: "Could not load the marked days." };
  }
}

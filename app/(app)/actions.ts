"use server";

import { cookies } from "next/headers";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireSession, signOut } from "@/server/auth/session";
import { USAGE_COOKIE } from "@/lib/usage-section";
import { setWorkLocation } from "@/server/services/work-location.service";
import { listLocations } from "@/server/services/catalog.service";
import { toFormError } from "@/server/actions/form-result";

export async function logoutAction(): Promise<void> {
  await signOut();
  redirect("/login");
}

const locationIdSchema = z.uuid();

/**
 * Sets where a supervisor or admin is working, from the switcher in the app bar. Everything under (app) shows
 * the new place at once, so the whole screen is refreshed, not one page.
 */
export async function setWorkLocationAction(locationId: string): Promise<{ error?: string }> {
  const session = await requireSession();
  const parsed = locationIdSchema.safeParse(locationId);
  if (!parsed.success) return { error: "Choose a location from the list" };
  try {
    // Picking a location in the top bar wins over a Usage link clicked a moment ago.
    (await cookies()).delete(USAGE_COOKIE);
    await setWorkLocation(session, parsed.data);
    // Remember the choice per kind of location, so switching between Store and Outlet returns to where you were.
    const type = (await listLocations()).find((l) => l.id === parsed.data)?.type;
    if (type) {
      (await cookies()).set(`ct-last-${type === "STORE" ? "store" : "outlet"}`, parsed.data, {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        maxAge: 60 * 60 * 24 * 365,
      });
    }
  } catch (err) {
    return { error: toFormError(err).error };
  }
  // refresh() re-renders what is on screen with the new location. revalidatePath("/", "layout") did that too, but it
  // also threw away the server's cached lists (locations, item types...) that have nothing to do with where someone
  // works, so the page then had to fetch them again from the database.
  refresh();
  return {};
}

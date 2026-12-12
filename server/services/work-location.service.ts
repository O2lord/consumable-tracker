import "server-only";
import { and, eq, exists, or, sql } from "drizzle-orm";
import { db } from "../db/client";
import { locations, users } from "../db/schema";
import { canWorkAtAnyLocation } from "../auth/permissions";
import { updateCachedWorkLocation } from "../auth/session";
import { NotFoundError, PermissionDeniedError } from "../domain/errors";
import type { Actor } from "../domain/types";
import type { DbOrTx } from "../audit/events";

// Where a person is working, chosen once in the app bar and used on every page and by the Chrome extension. It is
// stored on the user (not in a cookie) so every tab and device agree. The session turns it into `workLocationId`
// (see server/auth/session.ts), falling back to the home location.
//
// Who may choose what:
//   - a role that can work at any location (Supervisor, Admin): any active location;
//   - every other role: their home location or one of the extra locations an admin gave them (users.extra_location_ids).

/**
 * Sets the location the person is working at. The location must exist and be active, and be one the person may work at
 * (see above).
 *
 * One statement does the checks and the save (the database is a round trip away, so several statements cost several
 * trips): the row is only updated when an active location with that id exists and is one of the person's.
 */
export async function setWorkLocation(
  actor: Pick<Actor, "userId" | "role">,
  locationId: string,
  conn: DbOrTx = db(),
): Promise<void> {
  const anywhere = canWorkAtAnyLocation(actor.role);
  const updated = await conn
    .update(users)
    .set({ workLocationId: locationId })
    .where(
      and(
        eq(users.id, actor.userId),
        anywhere
          ? undefined
          : or(eq(users.homeLocationId, locationId), sql`${locationId}::uuid = any(${users.extraLocationIds})`),
        exists(
          conn
            .select({ id: locations.id })
            .from(locations)
            .where(and(eq(locations.id, locationId), eq(locations.active, true))),
        ),
      ),
    )
    .returning({ id: users.id });
  if (updated.length === 0) {
    if (anywhere) throw new NotFoundError("Location");
    throw new PermissionDeniedError("You can only work at the locations you have been given, and only while they are switched on");
  }
  // The new place is saved and was just checked, so patch the remembered session rather than throwing it away.
  updateCachedWorkLocation(actor.userId, locationId);
}

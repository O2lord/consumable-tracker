import { NextResponse } from "next/server";
import { apiFailure, guard } from "@/server/auth/api-guard";
import { listActiveItemTypes, listActiveLocations } from "@/server/services/catalog.service";
import { inLabScope, labScope } from "@/lib/lab-scope";
import { isPackUnit, perTestUnit } from "@/lib/pack-size";

// GET /api/ext/bulk-items -> the bulk (quantity-tracked) items that can be added to the "items used" list in the
// panel. Serialized items (bottles, tubes) are left out: they are scanned and issued on their own. So are bench
// supplies (cotton wool, gloves...): the lab records those under Used for test, not per patient. When the person is
// working at a lab, only that lab's items are listed (those with no lab yet stay), like the Issue screen.

export async function GET() {
  const auth = await guard("issue");
  if (auth.error) return auth.error;
  try {
    const [items, locations] = await Promise.all([listActiveItemTypes(), listActiveLocations()]);
    const scope = labScope(locations.find((l) => l.id === auth.session.workLocationId));
    return NextResponse.json({
      items: inLabScope(
        items.filter((i) => i.trackingMode === "QUANTITY" && !i.benchSupply),
        scope,
      )
        .map((i) => ({
          itemTypeId: i.id,
          name: i.name,
          unitOfMeasure: perTestUnit(i.unitOfMeasure, i.packSize),
          packItem: isPackUnit(i.unitOfMeasure) && i.packSize > 1,
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    });
  } catch (err) {
    return apiFailure(err);
  }
}

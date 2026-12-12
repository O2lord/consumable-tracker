/** What a location holds of one serialized item, said the way it is kept: whole cartons, whole packs, loose bottles. */
export interface StockContents {
  cartons: number;
  /** Whole packs that are not inside a whole carton. */
  packs: number;
  /** Bottles that are not part of a whole pack or carton. */
  bottles: number;
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;

/**
 * "1 carton", "9 packs, 20 bottles", "35 bottles". A carton is said as a carton and not as the packs or bottles in it.
 * Nothing in stock reads "0".
 */
export function describeContents(c: StockContents): string {
  const parts = [
    c.cartons > 0 ? plural(c.cartons, "carton", "cartons") : "",
    c.packs > 0 ? plural(c.packs, "pack", "packs") : "",
    c.bottles > 0 ? plural(c.bottles, "bottle", "bottles") : "",
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : "0";
}

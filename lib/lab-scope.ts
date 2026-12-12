// Items and tests belong to one or more labs (item_types.lab_ids, test_catalog.lab_ids: locations of type LAB). An empty
// list means every lab. A screen worked at a lab shows that lab's items and tests. Pure: no I/O, so it can be unit tested.

/**
 * The lab a working location stands for, or null when it is not a lab (a collection point, a ward, the store...). Only a
 * location of type LAB narrows what is shown; everywhere else sees everything, as before.
 */
export function labScope(location: { id: string; type: string } | undefined | null): string | null {
  return location && location.type === "LAB" ? location.id : null;
}

/** True when a row with these labs is available at the lab: it names no lab (every lab) or names this one. */
export function inLab(labIds: readonly string[], scope: string | null): boolean {
  return scope === null || labIds.length === 0 || labIds.includes(scope);
}

/**
 * Keeps the rows that belong to the lab, plus rows that name no lab (shared by every lab, or made before labs were
 * assigned), so nothing disappears just because nobody has assigned it. With no scope every row is kept.
 */
export function inLabScope<T extends { labIds: readonly string[] }>(rows: readonly T[], scope: string | null): T[] {
  return rows.filter((row) => inLab(row.labIds, scope));
}

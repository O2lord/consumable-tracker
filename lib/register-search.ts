// Searching the registers (docs/registers.md). Names are encrypted at rest with no blind index, so the search runs in
// the app, on the rows of the chosen days, after they are decrypted. Pure, so it is easy to test.

const DAY_CODE_TERM = /^(m|t|w|th|f|s|su)\d+$/i;

/** Splits what was typed into lower-case terms. All of them must match (a row matches "ade INV-1001"). */
export function searchTerms(q: string | undefined): string[] {
  return (q ?? "")
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

/**
 * Whether a row matches what was typed. Each term must appear in at least one of the row's text fields (name, invoice
 * numbers, tests, serial, ...). A term that looks like a day code ("th14", "m1") must equal the row's day code, so "m1"
 * does not also pull in M10 to M19; if it is not the row's code it can still match a text field.
 */
export function rowMatches(fields: readonly (string | null | undefined)[], terms: readonly string[], dayCode?: string): boolean {
  if (terms.length === 0) return true;
  const haystack = fields
    .filter((f): f is string => Boolean(f))
    .join("\n")
    .toLowerCase();
  const code = dayCode?.toLowerCase();
  return terms.every((term) => {
    if (code && DAY_CODE_TERM.test(term) && term === code) return true;
    return haystack.includes(term);
  });
}

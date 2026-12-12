// What the registers show in the Location column (docs/registers.md, section 3).
//
// A patient who is admitted right now is shown by ward and bed ("Male Medical Ward, Bed 1"), even when the
// investigation itself was raised as an outpatient or walk-in one, because the register records where the patient is
// now. Anyone not admitted shows the investigation's context instead: Inpatient (raised during an admission that has
// since ended), Outpatient or Walk-in. No clinic name is available for outpatients.

import type { PatientType } from "../server/domain/types";

const CONTEXT_LABELS: Record<PatientType, string> = {
  INPATIENT: "Inpatient",
  OUTPATIENT: "Outpatient",
  WALK_IN: "Walk-in",
};

/** "Inpatient", "Outpatient" or "Walk-in"; null when the context is not known. */
export function patientContextLabel(context: PatientType | null | undefined): string | null {
  return context ? CONTEXT_LABELS[context] : null;
}

/** The ward and, if there is one, the bed: "Male Medical Ward, Bed 1". Null when there is no ward. */
export function wardLocationText(ward: string | null | undefined, bed: string | null | undefined): string | null {
  const w = (ward ?? "").trim();
  if (!w) return null;
  const b = (bed ?? "").trim();
  return b ? `${w}, ${b}` : w;
}

/** The text for the Location column: the ward and bed when given, otherwise the context, otherwise null. */
export function registerLocationText(
  location: string | null | undefined,
  context: PatientType | null | undefined,
): string | null {
  const loc = (location ?? "").trim();
  return loc || patientContextLabel(context);
}

// Which kinds of issue a location may do, from its service role (corrections C2). Pure, so the server rule
// and the Issue screen use the same answer.
//
// DECISION (2026-11-23): no location is restricted any more. A bench section or the blood bank used to issue only
// against a department, but the labs already issue per patient from their benches, so the rule only got in the way
// (the extension panel refused with "Use Issue on the tracker instead"). To bring the restriction back, list the
// service roles in DEPARTMENT_ONLY_ROLES; the server, the web Issue form and the extension panel all follow it.
// The service role still drives which item types a location may be sent (the dispatch rule in confirmTransfer).

const DEPARTMENT_ONLY_ROLES: readonly string[] = [];

/** True when this location may only issue stock for its department. */
export function departmentOnly(serviceRole: string | null | undefined): boolean {
  return serviceRole != null && DEPARTMENT_ONLY_ROLES.includes(serviceRole);
}

/** Whether a location with this service role may issue against this kind of reference. */
export function referenceAllowedAt(serviceRole: string | null | undefined, referenceType: string): boolean {
  return !departmentOnly(serviceRole) || referenceType === "DEPARTMENT";
}

/** The message shown when a department-only location is asked to issue against a patient or procedure. */
export function departmentOnlyMessage(locationName: string, serviceRole: string | null | undefined): string {
  const kind = serviceRole === "BLOOD_BANK" ? "the blood bank" : "a bench section";
  return `${locationName} is ${kind}: it uses stock for the department, not per patient. Issue it for a Department instead`;
}

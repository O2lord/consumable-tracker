// Staff log in with their staff ID. Letter case and punctuation do not matter: "uath.stf.001" signs in the same
// account as "UATH/STF/001".

/** Canonical staff ID as stored: trimmed and uppercased ("uath/stf/001 " becomes "UATH/STF/001"). */
export function normalizeStaffId(staffId: string): string {
  return staffId.trim().toUpperCase();
}

/**
 * What a staff ID is matched by at login: lower case, with every run of other characters as one dot. Empty when
 * there is no letter or digit. The unique index users_staff_key_unique computes the same thing in SQL.
 */
export function staffIdKey(staffId: string): string {
  return normalizeStaffId(staffId)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ".")
    .replace(/^\.+|\.+$/g, "");
}

import { z } from "zod";
import { EXTERNAL_SYSTEMS, ITEM_CATEGORIES, LOCATION_TYPES, PACK_SIZE_MAX, SERVICE_ROLES, TRACKING_MODES } from "../server/domain/types";
import { PERMISSIONS } from "../server/auth/permissions";
import { isValidItemCode } from "../lib/serial";

// Validation for the admin screens. Shared by the forms (server actions) and the services.
// Codes are stored upper-case so "lab-1" and "LAB-1" cannot both exist.

const code = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9_-]{1,29}$/, "Use 2 to 30 letters, digits, hyphens or underscores");

const name = z.string().trim().min(1, "Required").max(120);

/**
 * An item's label code: two letters that start its bottles' serials (PT for a plain tube). Blank means "choose one for
 * me". No I, L, O or U, and not CT, BT, DV, PK or CN, which already mean something.
 */
const labelCode = z.preprocess(
  (v) => (v === "" || v === null || v === undefined ? undefined : v),
  z
    .string()
    .trim()
    .toUpperCase()
    .refine(isValidItemCode, "Use 2 letters, not I, L, O or U, and not CT, BT, DV, PK or CN")
    .optional(),
);

/**
 * The labs (locations) an item or test belongs to. The admin forms send the ticked labs as a comma-separated list; an
 * empty list means every lab, so something shared by all labs is entered once. It can be left out entirely, so items the
 * app makes itself (a conversion's output) still validate.
 */
export const labIdsField = z.preprocess(
  (v) => {
    if (Array.isArray(v)) return v;
    if (typeof v === "string") return v.split(",").map((s) => s.trim()).filter(Boolean);
    return [];
  },
  z.array(z.uuid("Choose labs from the list")).max(50, "Too many labs"),
);

// --- locations ---------------------------------------------------------------
export const locationInputSchema = z.object({
  code,
  name,
  type: z.enum(LOCATION_TYPES),
  externalSystem: z.enum(EXTERNAL_SYSTEMS).optional(),
  externalId: z.string().trim().max(100).optional(),
  allowUnusedReuse: z.boolean(),
  /** What the location does for stock. Blank means no restriction. */
  serviceRole: z.enum(SERVICE_ROLES).optional(),
});
export type LocationInput = z.infer<typeof locationInputSchema>;

export const locationUpdateSchema = locationInputSchema.omit({ code: true }).extend({ id: z.uuid() });
export type LocationUpdate = z.infer<typeof locationUpdateSchema>;

// --- item types --------------------------------------------------------------
export const itemTypeInputSchema = z.object({
  code,
  name,
  labIds: labIdsField,
  labelCode,
  category: z.string().trim().toUpperCase().pipe(z.enum(ITEM_CATEGORIES, { error: "Choose a category" })),
  trackingMode: z.enum(TRACKING_MODES),
  containerType: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9_-]{1,30}$/, "Use letters, digits, hyphens or underscores")
    .optional(),
  unitOfMeasure: z.string().trim().min(1).max(30).default("each"),
  // Whole or part: catalog.service refuses a part unless the unit is a measured one (litre, mL, kg ...).
  reorderLevel: z.coerce.number().min(0).max(1_000_000).default(0),
  /** Roles this item may be sent to. Empty means anywhere. */
  allowedServiceRoles: z.array(z.enum(SERVICE_ROLES)).default([]),
  /** Display only: changing it never changes a stock count or an event. */
  packSize: z.coerce.number().int().min(1).max(PACK_SIZE_MAX).default(1),
  /** Packs (bags, rolls, bottles) in one carton as delivered. Left empty when the item has no carton size. */
  packsPerCarton: z.preprocess(
    (v) => (v === "" || v === null || v === undefined ? undefined : v),
    z.coerce.number().int().min(1).max(PACK_SIZE_MAX).optional(),
  ),
  /** Display only: shows a "Keep cold" tag. It blocks nothing. */
  coldStorage: z.boolean().default(false),
  /**
   * Reagents: how many tests one container covers. Left empty for items not counted in tests. When set, the item is
   * a quantity item recorded by tests done under Used for test, and its pack size is kept equal to this.
   */
  testsPerUnit: z.preprocess(
    (v) => (v === "" || v === null || v === undefined ? undefined : v),
    z.coerce.number().int().min(1).max(PACK_SIZE_MAX).optional(),
  ),
  /** A shared bench supply: issued in bulk and counted, never listed against a test or a patient. */
  benchSupply: z.boolean().default(false),
});
export type ItemTypeInput = z.infer<typeof itemTypeInputSchema>;

export const itemTypeUpdateSchema = itemTypeInputSchema.omit({ code: true }).extend({ id: z.uuid() });
export type ItemTypeUpdate = z.infer<typeof itemTypeUpdateSchema>;

// --- void reasons ------------------------------------------------------------
export const voidReasonInputSchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z][A-Z0-9_]{1,39}$/, "Use letters, digits and underscores"),
  label: z.string().trim().min(1, "Required").max(200),
});
export type VoidReasonInput = z.infer<typeof voidReasonInputSchema>;

export const voidReasonUpdateSchema = z.object({
  id: z.uuid(),
  label: z.string().trim().min(1, "Required").max(200),
});

// --- roles -------------------------------------------------------------------
/** A role's code. Whether it exists is checked where it is used. */
const roleCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z][A-Z0-9_]{1,39}$/, "Choose a role");

export const roleInputSchema = z.object({
  name: z.string().trim().min(1, "Required").max(60, "Use at most 60 characters"),
  description: z.string().trim().max(300, "Use at most 300 characters").default(""),
  permissions: z.array(z.enum(PERMISSIONS)).default([]),
});
export type RoleInput = z.infer<typeof roleInputSchema>;

export const roleUpdateSchema = roleInputSchema.extend({ code: roleCode });
export type RoleUpdate = z.infer<typeof roleUpdateSchema>;

export const roleDeleteSchema = z.object({ code: roleCode });

// --- users -------------------------------------------------------------------
export const MIN_PASSWORD_LENGTH = 8;

/** The locations ticked under "Also works at": a comma-separated list from the form, empty when none (or left out). */
const extraLocationIdsField = z.preprocess(
  (v) => {
    if (Array.isArray(v)) return v;
    if (typeof v === "string") return v.split(",").map((s) => s.trim()).filter(Boolean);
    return [];
  },
  z.array(z.uuid("Choose locations from the list")).max(50, "Too many locations"),
);

// GoTrue hashes with bcrypt, which ignores everything after 72 bytes.
const password = z
  .string()
  .min(MIN_PASSWORD_LENGTH, `Use at least ${MIN_PASSWORD_LENGTH} characters`)
  .max(72, "Use at most 72 characters");

// A real, deliverable address. Stored in lower case so the same address is never kept twice.
const email = z
  .string({ error: "Enter an email address" })
  .trim()
  .toLowerCase()
  .max(254, "Use at most 254 characters")
  .pipe(z.email("Enter a valid email address"));

// There is no password field: a new account gets a generated first password, which is emailed to `email`.
export const userCreateSchema = z.object({
  staffId: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9/._-]{1,49}$/, "Use letters, digits and / . _ - only"),
  name,
  email,
  role: roleCode,
  homeLocationId: z.uuid().optional(),
  /** Other locations the person may work at, besides home. Used only by a role that cannot work at any location. */
  extraLocationIds: extraLocationIdsField,
});
export type UserCreateInput = z.infer<typeof userCreateSchema>;

export const userUpdateSchema = z.object({
  id: z.uuid(),
  name,
  // Optional here so a person made before email was collected can still be edited; once set, it must be valid.
  email: email.optional(),
  role: roleCode,
  homeLocationId: z.uuid().optional(),
  extraLocationIds: extraLocationIdsField,
});
export type UserUpdateInput = z.infer<typeof userUpdateSchema>;

export const passwordResetSchema = z.object({ id: z.uuid(), password });

/** Admin "Reset password": only says whose password; the server makes the new one. */
export const adminResetPasswordSchema = z.object({ id: z.uuid() });

/** "Forgot password?" on the sign-in page: the person says who they are by staff ID. */
export const forgotPasswordSchema = z.object({
  staffId: z.string().trim().min(1, "Enter your Staff ID").max(60, "That Staff ID is too long"),
});

/** The page the emailed link opens: the token from the link, and the new password typed twice. */
export const resetWithTokenSchema = z
  .object({
    token: z.string().min(20, "This link is not valid").max(200, "This link is not valid"),
    password,
    confirm: z.string({ error: "Type the new password again" }),
  })
  .refine((v) => v.password === v.confirm, { path: ["confirm"], message: "The two passwords do not match" });

/** Used by the activate/deactivate buttons: the hidden field arrives as "true" or "false". */
export const setActiveSchema = z.object({
  id: z.uuid(),
  active: z.enum(["true", "false"]).transform((v) => v === "true"),
});

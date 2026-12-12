import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  customType,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import {
  BATCH_SOURCES,
  COLLECTOR_TYPES,
  CONVERSION_DIRECTIONS,
  EVENT_TYPES,
  EXTERNAL_SYSTEMS,
  IMPORT_KINDS,
  IMPORT_PAYMENT_STATUSES,
  INVESTIGATION_QUEUES,
  ISSUE_RULES,
  ITEM_RESOLUTIONS,
  LOCATION_TYPES,
  PATIENT_TYPES,
  PAYMENT_CHECKS,
  POLICY_PATIENT_TYPES,
  REFERENCE_SOURCES,
  REFERENCE_TYPES,
  REQUEST_STATUSES,
  SERVICE_ROLES,
  STOCK_COUNT_STATUSES,
  TRACKING_MODES,
  TRANSFER_STATUSES,
  UNIT_STATES,
} from "../domain/types";
import { decryptField, encryptField } from "../security/field-crypto";

// Mirrors db/migrations/*.sql. The SQL is the source of truth: change it there first.
// All tracker tables live in their own Postgres schema (architecture 16.6),
// so they can later move into the EMR's database.
export const consumables = pgSchema("consumables");

/**
 * A text column that is encrypted on the way in and decrypted on the way out, so the rest of the code sees the
 * plain value and the database only ever holds scrambled text (server/security/field-crypto.ts). The stored
 * value is different every time, so it can NOT be compared or searched: use the matching `_idx` blind index
 * column for that. Raw SQL and the report views return the scrambled value; decrypt it with decryptField.
 */
const encryptedText = (name: string, context: string) =>
  customType<{ data: string; driverData: string }>({
    dataType: () => "text",
    toDriver: (value) => (value == null ? value : encryptField(value, context)),
    fromDriver: (value) => (value == null ? value : decryptField(value, context)),
  })(name);

/** The column context each encrypted column is bound to (also what raw-SQL readers pass to decryptField). */
export const ENC_CONTEXT = {
  linksMrn: "links.patient_hospital_no",
  importsMrn: "investigation_imports.patient_hospital_no",
  // The registers (docs/registers.md). One context per column, so a value copied from one register table to the
  // other is decrypted with its own context and encrypted again with the new one.
  issueRegisterName: "issue_register_entries.patient_name",
  issueRegisterPhone: "issue_register_entries.patient_phone",
  collectionRegisterName: "collection_register_entries.patient_name",
  collectionRegisterPhone: "collection_register_entries.patient_phone",
  issueRegisterMrn: "issue_register_entries.patient_hospital_no",
  collectionRegisterMrn: "collection_register_entries.patient_hospital_no",
} as const;

/**
 * An amount of an item's own unit: numeric(18,6) in the database (so 0.1 litre is stored exactly), a plain JS number
 * in the code. The driver hands numeric back as text, so it is parsed here; every value has at most 6 decimals, which
 * a double holds exactly enough. Mirrors 20261128000500_decimal_quantities.sql. Loose pieces and pack counts are NOT
 * this type: they stay whole-number `integer` columns.
 */
const quantity = (name: string) =>
  customType<{ data: number; driverData: string }>({
    dataType: () => "numeric(18, 6)",
    toDriver: (value) => String(value),
    fromDriver: (value) => Number(value),
  })(name);

const createdAt = timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

// --- enums (values come from domain/types.ts) --------------------------------
export const locationType = consumables.enum("location_type", LOCATION_TYPES);
export const trackingMode = consumables.enum("tracking_mode", TRACKING_MODES);
export const unitState = consumables.enum("unit_state", UNIT_STATES);
export const batchSource = consumables.enum("batch_source", BATCH_SOURCES);

// --- Phase 0 ---------------------------------------------------------------
export const appMeta = consumables.table("app_meta", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  createdAt,
});

// --- Phase 1 ---------------------------------------------------------------
export const locations = consumables.table("locations", {
  id: uuid("id").primaryKey().defaultRandom(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  type: locationType("type").notNull(),
  externalSystem: text("external_system", { enum: EXTERNAL_SYSTEMS }),
  externalId: text("external_id"),
  allowUnusedReuse: boolean("allow_unused_reuse").notNull().default(true),
  // What this location does for stock (C2). Null means no restriction.
  serviceRole: text("service_role", { enum: SERVICE_ROLES }),
  active: boolean("active").notNull().default(true),
  createdAt,
  updatedAt,
});

/** What a person may do. Edited under Admin > Roles; the built-in rows are seeded by the SQL migration. */
export const roles = consumables.table("roles", {
  // Stable. Users point at it, so it never changes even when the name does.
  code: text("code").primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  permissions: text("permissions").array().notNull().default([]),
  locked: boolean("locked").notNull().default(false),
  createdAt,
  updatedAt,
});

/** The photos on the sign-in page. The files are in the public Storage bucket "login-pictures" (Admin > Login pictures). */
export const loginPictures = consumables.table("login_pictures", {
  id: uuid("id").primaryKey().defaultRandom(),
  // The object's name inside the bucket.
  storagePath: text("storage_path").notNull().unique(),
  // The name the file had when it was uploaded.
  fileName: text("file_name").notNull(),
  active: boolean("active").notNull().default(true),
  createdAt,
  updatedAt,
});

export const users = consumables.table("users", {
  // Generated by the database (gen_random_uuid()); there is no other table behind it.
  id: uuid("id").primaryKey().defaultRandom(),
  staffId: text("staff_id").notNull().unique(),
  name: text("name").notNull(),
  // The person's real email, for their first password and password reset links. Login does not use it (see
  // lib/staff-id.ts). Null for accounts made before email was collected. Mirrors 20261205000100_staff_email_password_reset.sql.
  email: text("email"),
  // scrypt hash (server/auth/password.ts). Null means no password has been set, so the person cannot sign in.
  // Mirrors 20261212000100_own_auth.sql.
  passwordHash: text("password_hash"),
  // The role's code (roles.code).
  role: text("role").notNull().references(() => roles.code),
  homeLocationId: uuid("home_location_id").references(() => locations.id),
  // Where a supervisor or admin is working right now, chosen in the app bar. Null means their home location.
  workLocationId: uuid("work_location_id").references(() => locations.id),
  // The other locations someone who cannot work at any location may work at, besides home (they switch in the app bar).
  // Ignored for a role that can work anywhere. Mirrors 20261209000200_user_extra_locations.sql.
  extraLocationIds: uuid("extra_location_ids").array().notNull().default(sql`'{}'::uuid[]`),
  active: boolean("active").notNull().default(true),
  createdAt,
  updatedAt,
});

// Signed-in browsers and extensions. Only a hash of each token is kept (server/auth/session-store.ts).
export const sessions = consumables.table("sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  kind: text("kind", { enum: ["WEB", "WEB_REMEMBER", "EXT_ACCESS", "EXT_REFRESH"] }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdAt,
});

// The links sent by "Forgot password". Only a hash of the token is kept; a link works once, until expires_at.
export const passwordResetTokens = consumables.table("password_reset_tokens", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt,
});

export const itemTypes = consumables.table("item_types", {
  id: uuid("id").primaryKey().defaultRandom(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  category: text("category").notNull(),
  trackingMode: trackingMode("tracking_mode").notNull(),
  // The first two characters of this item's bottle serials (PT, ED...), so a label says what the bottle is. Serial
  // items only; set when bottles are first made if an admin has not. Mirrors 20261027000100_item_label_codes.sql.
  labelCode: text("label_code").unique(),
  containerType: text("container_type"),
  unitOfMeasure: text("unit_of_measure").notNull().default("each"),
  reorderLevel: quantity("reorder_level").notNull().default(0),
  // The labs that use this item (locations of type LAB). Empty means every lab.
  // Mirrors 20261128000300_multi_lab_catalog.sql.
  labIds: uuid("lab_ids").array().notNull().default(sql`'{}'::uuid[]`),
  // Which location service roles this item may be sent to (C2). Null means anywhere.
  allowedServiceRoles: text("allowed_service_roles").array(),
  // Display only: the ledger counts in the stock unit and never converts (C3).
  packSize: integer("pack_size").notNull().default(1),
  packSizeConfirmed: boolean("pack_size_confirmed").notNull().default(false),
  // Packs (bags, rolls, bottles) in one carton as delivered. Null when the item has no carton size. With pack_size it
  // lets a delivery be counted in cartons. Mirrors 20261026000100_cartons.sql.
  packsPerCarton: integer("packs_per_carton"),
  // Reagents: how many tests one container covers (100 litres of formalin = 100 tests). Null means the item is not
  // counted in tests. When set, pack_size is kept equal to it, so a container opened at the bench adds that many
  // loose pieces (one piece is one test). Mirrors 20261028000200_tests_per_unit.sql.
  testsPerUnit: integer("tests_per_unit"),
  // Display only: items that must be kept in the fridge show a "Keep cold" tag (C9). Blocks nothing.
  coldStorage: boolean("cold_storage").notNull().default(false),
  // A shared bench supply (cotton wool, gloves, markers...): sent to the lab with a transfer, then taken off the
  // shelf by what the lab records under Used for test and checked in stock counts. Never listed against a test or a
  // patient. Blocks nothing on stock; it keeps the item out of the per-test lists, the extension's items-used list
  // and the Issue screen.
  benchSupply: boolean("bench_supply").notNull().default(false),
  active: boolean("active").notNull().default(true),
  createdAt,
  updatedAt,
});

/**
 * Everything that arrived from a supplier together. Each item line is a batch (own lot, expiry, quantity and label)
 * that points back here. Mirrors 20261015000300_deliveries.sql.
 */
export const deliveries = consumables.table(
  "deliveries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: text("code").notNull().unique(),
    supplier: text("supplier"),
    locationId: uuid("location_id")
      .notNull()
      .references(() => locations.id),
    // The supplier's invoice or delivery note number. Optional.
    reference: text("reference"),
    receivedBy: uuid("received_by")
      .notNull()
      .references(() => users.id),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt,
    updatedAt,
  },
  (t) => [index("deliveries_location_idx").on(t.locationId, t.receivedAt)],
);

export const batches = consumables.table(
  "batches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: text("code").notNull().unique(),
    itemTypeId: uuid("item_type_id")
      .notNull()
      .references(() => itemTypes.id),
    lotNo: text("lot_no"),
    expiryDate: date("expiry_date"),
    supplier: text("supplier"),
    quantity: quantity("quantity").notNull(),
    source: batchSource("source").notNull().default("MANUAL"),
    // The delivery this batch arrived in. Null for batches received before deliveries existed.
    deliveryId: uuid("delivery_id").references(() => deliveries.id),
    receivedBy: uuid("received_by")
      .notNull()
      .references(() => users.id),
    createdAt,
    updatedAt,
  },
  (t) => [index("batches_item_type_idx").on(t.itemTypeId)],
);

/**
 * One physical carton with its own barcode (CN...), received as part of a batch (one item line of a delivery).
 * Identity and containment only, like packs: the batch ledger is the only authority on quantity. The packs and bottles
 * inside point back here (packs.carton_id, units.carton_id). Mirrors 20261026000100_cartons.sql.
 */
export const cartons = consumables.table(
  "cartons",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: text("code").notNull().unique(),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => batches.id),
    itemTypeId: uuid("item_type_id")
      .notNull()
      .references(() => itemTypes.id),
    deliveryId: uuid("delivery_id").references(() => deliveries.id),
    locationId: uuid("location_id")
      .notNull()
      .references(() => locations.id),
    // What the carton held when received: packs, or the items themselves when the item has no pack level.
    packsCount: integer("packs_count").notNull(),
    piecesCount: integer("pieces_count").notNull(),
    createdAt,
    updatedAt,
  },
  (t) => [
    index("cartons_batch_idx").on(t.batchId),
    index("cartons_location_idx").on(t.locationId),
  ],
);

export const transfers = consumables.table(
  "transfers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: text("code").notNull().unique(),
    fromLocationId: uuid("from_location_id")
      .notNull()
      .references(() => locations.id),
    toLocationId: uuid("to_location_id")
      .notNull()
      .references(() => locations.id),
    status: text("status", { enum: TRANSFER_STATUSES }).notNull().default("DRAFT"),
    note: text("note"),
    // The stock request this transfer fills, if any (stock_requests, defined below).
    requestId: uuid("request_id"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    dispatchedBy: uuid("dispatched_by").references(() => users.id),
    dispatchedAt: timestamp("dispatched_at", { withTimezone: true }),
    // Typed by the store keeper at dispatch; write-once in the database (C5). Null on transfers from before it existed.
    carriedByName: text("carried_by_name"),
    receiptStartedBy: uuid("receipt_started_by").references(() => users.id),
    receiptStartedAt: timestamp("receipt_started_at", { withTimezone: true }),
    receiptClosedBy: uuid("receipt_closed_by").references(() => users.id),
    receiptClosedAt: timestamp("receipt_closed_at", { withTimezone: true }),
    createdAt,
    updatedAt,
  },
  (t) => [
    index("transfers_status_idx").on(t.status),
    index("transfers_from_idx").on(t.fromLocationId),
    index("transfers_to_idx").on(t.toLocationId),
  ],
);

export const units = consumables.table(
  "units",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    serial: text("serial").notNull().unique(),
    itemTypeId: uuid("item_type_id")
      .notNull()
      .references(() => itemTypes.id),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => batches.id),
    state: unitState("state").notNull().default("IN_STOCK"),
    currentLocationId: uuid("current_location_id")
      .notNull()
      .references(() => locations.id),
    currentTransferId: uuid("current_transfer_id").references(() => transfers.id),
    // The pack and carton this bottle was received in. Null for a bottle received loose (by the piece) or before
    // cartons existed. The foreign key to packs is in SQL only (packs is defined below).
    packId: uuid("pack_id"),
    cartonId: uuid("carton_id").references(() => cartons.id),
    createdAt,
    updatedAt,
  },
  (t) => [
    index("units_state_idx").on(t.state),
    index("units_location_idx").on(t.currentLocationId),
    index("units_batch_idx").on(t.batchId),
  ],
);

/**
 * One physical pack or roll with its own barcode (PK...). Packs stay QUANTITY stock: the batch ledger is the only
 * authority on quantity, and nothing that reads it looks at this table. Not `units`, which means "a bottle" across
 * the app. Mirrors 20261015000400_pack_labels.sql (the check on pieces_remaining lives in the migration only).
 */
export const packs = consumables.table(
  "packs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: text("code").notNull().unique(),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => batches.id),
    itemTypeId: uuid("item_type_id")
      .notNull()
      .references(() => itemTypes.id),
    locationId: uuid("location_id")
      .notNull()
      .references(() => locations.id),
    piecesPerPack: integer("pieces_per_pack").notNull(),
    piecesRemaining: integer("pieces_remaining").notNull(),
    // The carton this pack was received in. Null for a pack received loose or before cartons existed.
    cartonId: uuid("carton_id").references(() => cartons.id),
    // When this pack's label was last printed (PDF or printer job; the preview does not count) and how many times.
    // Null means never printed. Mirrors 20261027000200_pack_label_printed.sql.
    labelPrintedAt: timestamp("label_printed_at", { withTimezone: true }),
    labelPrintCount: integer("label_print_count").notNull().default(0),
    createdAt,
    updatedAt,
  },
  (t) => [index("packs_batch_idx").on(t.batchId), index("packs_location_idx").on(t.locationId)],
);

export const events = consumables.table(
  "events",
  {
    // Client-generated UUID: makes offline sync idempotent.
    id: uuid("id").primaryKey(),
    unitId: uuid("unit_id").references(() => units.id),
    batchId: uuid("batch_id").references(() => batches.id),
    quantity: quantity("quantity").notNull().default(1),
    // Loose pieces this event adds or removes (bulk batches only). Whole packs stay in `quantity`; a pure piece
    // movement has quantity 0. Mirrors 20261012000200_loose_pieces.sql.
    pieces: integer("pieces").notNull().default(0),
    type: text("type", { enum: EVENT_TYPES }).notNull(),
    fromState: unitState("from_state"),
    toState: unitState("to_state"),
    locationId: uuid("location_id")
      .notNull()
      .references(() => locations.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    transferId: uuid("transfer_id").references(() => transfers.id),
    referenceType: text("reference_type"),
    referenceRef: text("reference_ref"),
    reasonCode: text("reason_code"),
    note: text("note"),
    payload: jsonb("payload").notNull().default({}),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
    deviceId: text("device_id"),
  },
  (t) => [
    index("events_unit_idx").on(t.unitId, t.recordedAt),
    index("events_batch_idx").on(t.batchId, t.recordedAt),
    index("events_location_idx").on(t.locationId, t.recordedAt),
    index("events_user_idx").on(t.userId, t.recordedAt),
  ],
);

export const voidReasons = consumables.table("void_reasons", {
  id: uuid("id").primaryKey().defaultRandom(),
  code: text("code").notNull().unique(),
  label: text("label").notNull(),
  active: boolean("active").notNull().default(true),
  createdAt,
  updatedAt,
});

// --- Phase 2 ---------------------------------------------------------------
// The partial unique indexes on transfer_items (one row per unit or batch per transfer, and one
// serialized unit on at most one open transfer) live in the SQL migration only.
export const transferItems = consumables.table(
  "transfer_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    transferId: uuid("transfer_id")
      .notNull()
      .references(() => transfers.id),
    unitId: uuid("unit_id").references(() => units.id),
    batchId: uuid("batch_id").references(() => batches.id),
    quantityDispatched: quantity("quantity_dispatched").notNull().default(1),
    // True when every quantity on this row (dispatched, received, missing, found, written off) is in loose pieces
    // rather than the item's own unit.
    inPieces: boolean("in_pieces").notNull().default(false),
    // The scanned pack these pieces come from, when a pack label was scanned. Mirrors 20261015000500_transfer_item_pack.sql.
    packId: uuid("pack_id").references(() => packs.id),
    quantityReceived: quantity("quantity_received"),
    receivedAt: timestamp("received_at", { withTimezone: true }),
    receivedBy: uuid("received_by").references(() => users.id),
    quantityMissing: quantity("quantity_missing").notNull().default(0),
    quantityFound: quantity("quantity_found").notNull().default(0),
    quantityWrittenOff: quantity("quantity_written_off").notNull().default(0),
    resolution: text("resolution", { enum: ITEM_RESOLUTIONS }),
    resolvedBy: uuid("resolved_by").references(() => users.id),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolutionNote: text("resolution_note"),
    open: boolean("open").notNull().default(true),
    createdAt,
    updatedAt,
  },
  (t) => [index("transfer_items_transfer_idx").on(t.transferId)],
);

// Which scanned packs make up a whole-pack transfer line. Mirrors 20261015000600_transfer_item_packs.sql (the partial
// unique index that keeps a pack on one open transfer lives in the migration only).
export const transferItemPacks = consumables.table(
  "transfer_item_packs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    transferItemId: uuid("transfer_item_id")
      .notNull()
      .references(() => transferItems.id, { onDelete: "cascade" }),
    packId: uuid("pack_id")
      .notNull()
      .references(() => packs.id),
    open: boolean("open").notNull().default(true),
    receivedAt: timestamp("received_at", { withTimezone: true }),
    createdAt,
  },
  (t) => [index("transfer_item_packs_item_idx").on(t.transferItemId)],
);

// One row per batch per transfer: the batch's lettered part (A, B, C ...) in dispatch order. Assigned
// when the transfer is confirmed. The unique constraints (batch, letter) and (batch, transfer) live in
// the SQL migration only.
export const transferBatchParts = consumables.table(
  "transfer_batch_parts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => batches.id),
    transferId: uuid("transfer_id")
      .notNull()
      .references(() => transfers.id),
    partLetter: text("part_letter").notNull(),
    createdAt,
  },
  (t) => [index("transfer_batch_parts_transfer_idx").on(t.transferId)],
);

// The same, one level down: a carton's part is assigned when a transfer takes some of its packs but not all of it, and
// a pack's part when a transfer takes some of its bottles (or pieces) but not all of it. One that goes whole has no
// part. The unique constraints live in the SQL migration only (20261028000100_carton_pack_parts.sql).
export const transferCartonParts = consumables.table(
  "transfer_carton_parts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    cartonId: uuid("carton_id")
      .notNull()
      .references(() => cartons.id),
    transferId: uuid("transfer_id")
      .notNull()
      .references(() => transfers.id),
    partLetter: text("part_letter").notNull(),
    createdAt,
  },
  (t) => [index("transfer_carton_parts_transfer_idx").on(t.transferId)],
);

export const transferPackParts = consumables.table(
  "transfer_pack_parts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    packId: uuid("pack_id")
      .notNull()
      .references(() => packs.id),
    transferId: uuid("transfer_id")
      .notNull()
      .references(() => transfers.id),
    partLetter: text("part_letter").notNull(),
    createdAt,
  },
  (t) => [index("transfer_pack_parts_transfer_idx").on(t.transferId)],
);

// --- Phase 3 ---------------------------------------------------------------
// The partial unique index on links (one active link per unit and reference) lives in SQL only.
export const testCatalog = consumables.table("test_catalog", {
  id: uuid("id").primaryKey().defaultRandom(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  requiredContainerType: text("required_container_type"),
  /** The labs that run this test (locations of type LAB). Empty means every lab. */
  labIds: uuid("lab_ids").array().notNull().default(sql`'{}'::uuid[]`),
  /** Other containers that also satisfy the test (corrections C4). Empty means only the required one. */
  alternateContainerTypes: text("alternate_container_types").array().notNull().default(sql`'{}'::text[]`),
  /** True once the lab has confirmed this test's container and its alternates. Display only: it blocks nothing. */
  containersConfirmed: boolean("containers_confirmed").notNull().default(false),
  /** True once the lab has confirmed this test's standard items and quantities. Display only: it blocks nothing. */
  consumptionConfirmed: boolean("consumption_confirmed").notNull().default(false),
  active: boolean("active").notNull().default(true),
  createdAt,
  updatedAt,
});

/**
 * What one run of a test normally uses (QUANTITY items only). It pre-fills the items on the Issue screen; the
 * person can change it there, and nothing leaves stock until they confirm. The unique (test, item) pair lives in SQL.
 */
export const testStandardItems = consumables.table(
  "test_standard_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    testId: uuid("test_id")
      .notNull()
      .references(() => testCatalog.id, { onDelete: "cascade" }),
    itemTypeId: uuid("item_type_id")
      .notNull()
      .references(() => itemTypes.id),
    quantity: quantity("quantity").notNull(),
    createdAt,
    updatedAt,
  },
  (t) => [index("test_standard_items_item_idx").on(t.itemTypeId)],
);

export const issuePolicies = consumables.table("issue_policies", {
  id: uuid("id").primaryKey().defaultRandom(),
  referenceType: text("reference_type", { enum: REFERENCE_TYPES }).notNull(),
  patientType: text("patient_type", { enum: POLICY_PATIENT_TYPES }).notNull(),
  rule: text("rule", { enum: ISSUE_RULES }).notNull(),
  createdAt,
  updatedAt,
});

export const links = consumables.table(
  "links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    unitId: uuid("unit_id").references(() => units.id),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => batches.id),
    quantity: quantity("quantity").notNull().default(1),
    /** True when `quantity` is loose pieces of a pack item rather than the item's own unit (a per-test issue in pieces). */
    inPieces: boolean("in_pieces").notNull().default(false),
    referenceType: text("reference_type", { enum: REFERENCE_TYPES }).notNull(),
    referenceRef: text("reference_ref").notNull(),
    referenceSource: text("reference_source", { enum: REFERENCE_SOURCES }).notNull().default("manual"),
    testCode: text("test_code"),
    patientHospitalNo: encryptedText("patient_hospital_no", ENC_CONTEXT.linksMrn),
    // Searchable fingerprint of the MRN (HMAC, see field-crypto.ts). Set wherever patientHospitalNo is set.
    patientHospitalNoIdx: text("patient_hospital_no_idx"),
    patientType: text("patient_type", { enum: PATIENT_TYPES }),
    paymentCheck: text("payment_check", { enum: PAYMENT_CHECKS }).notNull(),
    issueEventId: uuid("issue_event_id")
      .notNull()
      .references(() => events.id),
    issuedBy: uuid("issued_by")
      .notNull()
      .references(() => users.id),
    locationId: uuid("location_id")
      .notNull()
      .references(() => locations.id),
    collectorType: text("collector_type", { enum: COLLECTOR_TYPES }),
    collectorName: text("collector_name"),
    overrideBy: uuid("override_by").references(() => users.id),
    overrideReason: text("override_reason"),
    clearedAt: timestamp("cleared_at", { withTimezone: true }),
    createdAt,
    updatedAt,
  },
  (t) => [
    index("links_unit_idx").on(t.unitId),
    index("links_reference_idx").on(t.referenceType, t.referenceRef),
    index("links_batch_idx").on(t.batchId),
  ],
);

// --- Phase 6 ---------------------------------------------------------------
export const syncLog = consumables.table("sync_log", {
  id: uuid("id").primaryKey().defaultRandom(),
  kind: text("kind", { enum: IMPORT_KINDS }).notNull(),
  source: text("source", { enum: ["FILE", "API"] }).notNull().default("FILE"),
  fileName: text("file_name"),
  detail: jsonb("detail").notNull().default({}),
  rowsTotal: integer("rows_total").notNull().default(0),
  rowsInserted: integer("rows_inserted").notNull().default(0),
  rowsUpdated: integer("rows_updated").notNull().default(0),
  rowsRejected: integer("rows_rejected").notNull().default(0),
  errors: jsonb("errors").notNull().default([]),
  importedBy: uuid("imported_by").references(() => users.id),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
});

export const investigationImports = consumables.table(
  "investigation_imports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    investigationRef: text("investigation_ref").notNull().unique(),
    patientHospitalNo: encryptedText("patient_hospital_no", ENC_CONTEXT.importsMrn).notNull(),
    // Searchable fingerprint of the MRN (HMAC, see field-crypto.ts). Set wherever patientHospitalNo is set.
    patientHospitalNoIdx: text("patient_hospital_no_idx"),
    queue: text("queue", { enum: INVESTIGATION_QUEUES }).notNull().default("LAB"),
    testCode: text("test_code"),
    testName: text("test_name").notNull(),
    patientType: text("patient_type", { enum: PATIENT_TYPES }),
    paymentStatus: text("payment_status", { enum: IMPORT_PAYMENT_STATUSES }),
    destination: text("destination"),
    status: text("status"),
    amount: numeric("amount", { precision: 14, scale: 2 }),
    raisedAt: timestamp("raised_at", { withTimezone: true }),
    // Written by the Chrome extension from the portal page; see the 20261007001100 migration.
    invoiceNumber: text("invoice_number"),
    portalSyncedAt: timestamp("portal_synced_at", { withTimezone: true }),
    portalSyncedBy: uuid("portal_synced_by").references(() => users.id),
    // What the portal shows about progress (times and staff names only, never result values); see the
    // 20261008000100 migration.
    portalId: text("portal_id"),
    portalStartedAt: timestamp("portal_started_at", { withTimezone: true }),
    portalStartedBy: text("portal_started_by"),
    portalPreparedAt: timestamp("portal_prepared_at", { withTimezone: true }),
    portalPreparedBy: text("portal_prepared_by"),
    portalVerifiedAt: timestamp("portal_verified_at", { withTimezone: true }),
    portalVerifiedBy: text("portal_verified_by"),
    portalCompletedAt: timestamp("portal_completed_at", { withTimezone: true }),
    raw: jsonb("raw").notNull().default({}),
    syncLogId: uuid("sync_log_id").references(() => syncLog.id),
    importedAt: timestamp("imported_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt,
    updatedAt,
  },
  (t) => [
    index("investigation_imports_patient_idx").on(t.patientHospitalNoIdx),
    index("investigation_imports_status_idx").on(t.status),
  ],
);

// --- Phase 7 ---------------------------------------------------------------

// Mirrors 20261007000900_stock_requests_v2.sql. transfers.request_id references this table (foreign
// key in SQL only, to avoid a circular definition).
export const stockRequests = consumables.table(
  "stock_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: text("code").notNull().unique(),
    requestingLocationId: uuid("requesting_location_id")
      .notNull()
      .references(() => locations.id),
    storeLocationId: uuid("store_location_id")
      .notNull()
      .references(() => locations.id),
    status: text("status", { enum: REQUEST_STATUSES }).notNull().default("DRAFT"),
    note: text("note"),
    requestedBy: uuid("requested_by")
      .notNull()
      .references(() => users.id),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    reviewedBy: uuid("reviewed_by").references(() => users.id),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewNote: text("review_note"),
    createdAt,
    updatedAt,
  },
  (t) => [
    index("stock_requests_status_idx").on(t.status, t.createdAt),
    index("stock_requests_requesting_idx").on(t.requestingLocationId, t.createdAt),
    index("stock_requests_store_idx").on(t.storeLocationId, t.status),
  ],
);

// One line per item type per request (unique constraint in SQL).
export const stockRequestLines = consumables.table(
  "stock_request_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    requestId: uuid("request_id")
      .notNull()
      .references(() => stockRequests.id),
    itemTypeId: uuid("item_type_id")
      .notNull()
      .references(() => itemTypes.id),
    // True when the quantities below (requested, approved, dispatched, received) are in loose pieces.
    inPieces: boolean("in_pieces").notNull().default(false),
    quantityRequested: quantity("quantity_requested").notNull(),
    quantityApproved: quantity("quantity_approved"),
    quantityDispatched: quantity("quantity_dispatched").notNull().default(0),
    quantityReceived: quantity("quantity_received").notNull().default(0),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    closedBy: uuid("closed_by").references(() => users.id),
    closeReason: text("close_reason"),
    createdAt,
    updatedAt,
  },
  (t) => [index("stock_request_lines_request_idx").on(t.requestId)],
);

// --- C7: par levels and stock counts ---------------------------------------------
// Mirrors 20261011000400_stock_counts.sql.

/** Target and minimum stock for one item type at one location (unique per pair in SQL). */
export const parLevels = consumables.table(
  "par_levels",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    locationId: uuid("location_id")
      .notNull()
      .references(() => locations.id),
    itemTypeId: uuid("item_type_id")
      .notNull()
      .references(() => itemTypes.id),
    targetQuantity: quantity("target_quantity").notNull(),
    minimumQuantity: quantity("minimum_quantity").notNull().default(0),
    createdAt,
    updatedAt,
  },
  (t) => [index("par_levels_item_idx").on(t.itemTypeId)],
);

/** One count at one location. OPEN until posted or cancelled; one open count per location (partial unique index in SQL). */
export const stockCounts = consumables.table(
  "stock_counts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    locationId: uuid("location_id")
      .notNull()
      .references(() => locations.id),
    status: text("status", { enum: STOCK_COUNT_STATUSES }).notNull().default("OPEN"),
    countedBy: uuid("counted_by")
      .notNull()
      .references(() => users.id),
    countedAt: timestamp("counted_at", { withTimezone: true }).notNull().defaultNow(),
    note: text("note"),
    postedBy: uuid("posted_by").references(() => users.id),
    postedAt: timestamp("posted_at", { withTimezone: true }),
    createdAt,
    updatedAt,
  },
  (t) => [index("stock_counts_location_idx").on(t.locationId, t.countedAt)],
);

/** One batch counted in a count (unique per count and batch in SQL). */
export const stockCountLines = consumables.table(
  "stock_count_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    countId: uuid("count_id")
      .notNull()
      .references(() => stockCounts.id),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => batches.id),
    // Sealed packs. Null when the packs of this batch were not counted (only the loose pieces were).
    countedQuantity: quantity("counted_quantity"),
    expectedQuantity: quantity("expected_quantity").notNull(),
    reasonCode: text("reason_code"),
    note: text("note"),
    adjustmentEventId: uuid("adjustment_event_id").references(() => events.id),
    // Loose pieces, counted separately from the sealed packs. Null when the pieces were not counted.
    // Mirrors 20261013000100_stock_count_pieces.sql.
    countedPieces: integer("counted_pieces"),
    expectedPieces: integer("expected_pieces").notNull().default(0),
    piecesReasonCode: text("pieces_reason_code"),
    piecesNote: text("pieces_note"),
    piecesAdjustmentEventId: uuid("pieces_adjustment_event_id").references(() => events.id),
    createdAt,
    updatedAt,
  },
  (t) => [index("stock_count_lines_count_idx").on(t.countId), index("stock_count_lines_batch_idx").on(t.batchId)],
);

// --- Lab conversions ---------------------------------------------------------------
// Mirrors 20261103000100_conversions.sql and 20261128000100_conversions_free_form.sql. A conversion takes stock off a
// location's shelf (CONVERTED_OUT) and puts a different item on it (CONVERTED_IN, against a new batch). The ledger events
// are the only authority on quantity. The lab types each conversion; nothing is defined in advance.

/**
 * One conversion: who did it, where and when. The stock it moved, and which items, are in conversion_lines.
 * `measureLabel` is the word shown beside the amounts ("mL"); display only.
 */
export const conversions = consumables.table(
  "conversions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: text("code").notNull().unique(),
    locationId: uuid("location_id")
      .notNull()
      .references(() => locations.id),
    convertedBy: uuid("converted_by")
      .notNull()
      .references(() => users.id),
    convertedAt: timestamp("converted_at", { withTimezone: true }).notNull().defaultNow(),
    note: text("note"),
    measureLabel: text("measure_label").notNull().default("pieces"),
    // Set together when the conversion is voided (20261103000300_conversion_void.sql). The stock is put back by new
    // ledger events; the conversion row stays so the history is complete.
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    voidedBy: uuid("voided_by").references(() => users.id),
    voidReason: text("void_reason"),
    createdAt,
  },
  (t) => [index("conversions_location_idx").on(t.locationId, t.convertedAt)],
);

/** The batches a conversion took (INPUT, one per batch drawn) and the batch it made (OUTPUT), each with its ledger event. */
export const conversionLines = consumables.table(
  "conversion_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversionId: uuid("conversion_id")
      .notNull()
      .references(() => conversions.id),
    direction: text("direction", { enum: CONVERSION_DIRECTIONS }).notNull(),
    itemTypeId: uuid("item_type_id")
      .notNull()
      .references(() => itemTypes.id),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => batches.id),
    // In loose pieces when `inPieces`, otherwise in the item's own unit.
    quantity: quantity("quantity").notNull(),
    inPieces: boolean("in_pieces").notNull().default(false),
    // The unit `quantity` was counted in when the line was made. Null on lines made before 20261128000400.
    unit: text("unit"),
    // The CONVERTED_OUT (INPUT) or CONVERTED_IN (OUTPUT) event that moved the stock.
    eventId: uuid("event_id")
      .notNull()
      .unique()
      .references(() => events.id),
    // The CONVERTED_OUT_VOIDED / CONVERTED_IN_VOIDED event that undid this line, once the conversion is voided.
    voidEventId: uuid("void_event_id")
      .unique()
      .references(() => events.id),
    createdAt,
  },
  (t) => [index("conversion_lines_conversion_idx").on(t.conversionId), index("conversion_lines_batch_idx").on(t.batchId)],
);

// --- Registers ---------------------------------------------------------------------
// Mirrors 20261123000100_registers.sql and docs/registers.md. Each row is a snapshot copied at the moment of issue or
// collection (not a join: the portal sync keeps only open investigations). Names are kept for good. Name and phone are
// encrypted with their own context; there is no blind index. Date of birth is never stored, and none of this ever goes
// into the `events` ledger.

/** One row per bottle issued: the paper issue book. Written in the issue transaction. */
export const issueRegisterEntries = consumables.table(
  "issue_register_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    unitId: uuid("unit_id")
      .notNull()
      .references(() => units.id),
    // The bottle's ISSUED event. Unique, so a replayed issue cannot write a second row.
    issueEventId: uuid("issue_event_id")
      .notNull()
      .unique()
      .references(() => events.id),
    serial: text("serial").notNull(),
    invoiceNumbers: text("invoice_numbers").array().notNull().default(sql`'{}'::text[]`),
    tests: text("tests").array().notNull().default(sql`'{}'::text[]`),
    // Each investigation on the bottle as its test code and IX number, "GXM IXS797". What the registers show; `tests`
    // keeps the full names for search and for rows written before this column.
    testRefs: text("test_refs").array().notNull().default(sql`'{}'::text[]`),
    patientName: encryptedText("patient_name", ENC_CONTEXT.issueRegisterName).notNull(),
    sex: text("sex").notNull(),
    // Age at the time of issue, as text: "12 days", "8 months", "10 years".
    ageText: text("age_text").notNull(),
    // Kept so the collection row can copy it; not shown on the Issue register.
    patientPhone: encryptedText("patient_phone", ENC_CONTEXT.issueRegisterPhone),
    // The patient's hospital number (MRN), the heading of the details pop-up. Null for a row from before this column.
    patientHospitalNo: encryptedText("patient_hospital_no", ENC_CONTEXT.issueRegisterMrn),
    // Null when it is not known (a bottle issued on the web with no import).
    patientContext: text("patient_context", { enum: PATIENT_TYPES }),
    // "Male Medical Ward, Bed 1" while the patient is admitted; copied to the collection row.
    patientLocation: text("patient_location"),
    issuedBy: uuid("issued_by")
      .notNull()
      .references(() => users.id),
    locationId: uuid("location_id")
      .notNull()
      .references(() => locations.id),
    issuedAt: timestamp("issued_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt,
  },
  (t) => [
    index("issue_register_entries_issued_at_idx").on(t.issuedAt),
    index("issue_register_entries_unit_idx").on(t.unitId, t.issuedAt),
  ],
);

/**
 * The last number handed out on each Lagos calendar day, for each department (location). Each lab keeps its own paper
 * collection book, so each numbers its own codes. Taken with an atomic upsert in the return transaction.
 */
export const collectionDayCounters = consumables.table(
  "collection_day_counters",
  {
    day: date("day").notNull(),
    locationId: uuid("location_id")
      .notNull()
      .references(() => locations.id),
    lastNo: integer("last_no").notNull(),
  },
  (t) => [primaryKey({ columns: [t.day, t.locationId] })],
);

/**
 * One row per collected bottle (the Return step): the paper collection book. The day code (M1, TH14 ...) belongs to the
 * collected bottle, not to each investigation, and is assigned by the server, never by a device. The patient columns are
 * null when the bottle has no issue row (issued before go-live).
 */
export const collectionRegisterEntries = consumables.table(
  "collection_register_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    unitId: uuid("unit_id")
      .notNull()
      .references(() => units.id),
    // The bottle's RETURNED event. A re-collection after "Sample not adequate" is a new collection with a new code.
    // Null on a row made by confirming a hand-off (specimen_handoffs): that row did not come from a return.
    returnEventId: uuid("return_event_id")
      .unique()
      .references(() => events.id),
    // The row this one was received from, when it was made by confirming a hand-off.
    receivedFromEntryId: uuid("received_from_entry_id").references((): AnyPgColumn => collectionRegisterEntries.id),
    serial: text("serial").notNull(),
    // The Lagos calendar date, the number taken from collection_day_counters, and the text (the letter plus the number).
    day: date("day").notNull(),
    dayNo: integer("day_no").notNull(),
    dayCode: text("day_code").notNull(),
    // The department (lab) whose book this row is in: the location the bottle was returned at. The code is unique per
    // day AND department, so two labs can both have TH14.
    locationId: uuid("location_id")
      .notNull()
      .references(() => locations.id),
    invoiceNumbers: text("invoice_numbers").array().notNull().default(sql`'{}'::text[]`),
    tests: text("tests").array().notNull().default(sql`'{}'::text[]`),
    testRefs: text("test_refs").array().notNull().default(sql`'{}'::text[]`),
    patientName: encryptedText("patient_name", ENC_CONTEXT.collectionRegisterName),
    sex: text("sex"),
    ageText: text("age_text"),
    patientPhone: encryptedText("patient_phone", ENC_CONTEXT.collectionRegisterPhone),
    // Copied from the issue row.
    patientHospitalNo: encryptedText("patient_hospital_no", ENC_CONTEXT.collectionRegisterMrn),
    // Copied from the issue row, editable at collection (the patient may have moved).
    patientLocation: text("patient_location"),
    // Optional, blank at first. The portal sets the specimen type when the test is started, and the extension copies it
    // here (setCollectionSpecimen). A collector can also type one.
    specimen: text("specimen"),
    collectedBy: uuid("collected_by")
      .notNull()
      .references(() => users.id),
    collectedAt: timestamp("collected_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt,
  },
  (t) => [
    // The safety net behind the counter: no two bottles in one department's book share a code on one day.
    unique("collection_register_entries_day_location_no_key").on(t.day, t.locationId, t.dayNo),
    index("collection_register_entries_location_idx").on(t.locationId, t.day),
    index("collection_register_entries_collected_at_idx").on(t.collectedAt),
    index("collection_register_entries_unit_idx").on(t.unitId),
  ],
);

/**
 * A collected bottle sent on to another location, and confirmed there (docs/handoffs.md). SENT waits for the
 * destination; confirming makes the destination's own collection row (to_entry_id) with its own day code. The unit and
 * the events ledger are untouched: this is a movement of the sample, and this table is its custody history.
 * Mirrors 20261124000600_specimen_handoffs.sql (the checks and the partial unique index live in the migration).
 */
export const specimenHandoffs = consumables.table(
  "specimen_handoffs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    unitId: uuid("unit_id")
      .notNull()
      .references(() => units.id),
    fromEntryId: uuid("from_entry_id")
      .notNull()
      .references(() => collectionRegisterEntries.id),
    fromLocationId: uuid("from_location_id")
      .notNull()
      .references(() => locations.id),
    toLocationId: uuid("to_location_id")
      .notNull()
      .references(() => locations.id),
    status: text("status", { enum: ["SENT", "CONFIRMED", "CANCELLED"] as const })
      .notNull()
      .default("SENT"),
    note: text("note"),
    sentBy: uuid("sent_by")
      .notNull()
      .references(() => users.id),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
    confirmedBy: uuid("confirmed_by").references(() => users.id),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    toEntryId: uuid("to_entry_id").references(() => collectionRegisterEntries.id),
    cancelledBy: uuid("cancelled_by").references(() => users.id),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    /** Set when the bottle came back to the sender's row (20261128000800_handoff_returned.sql): the hand-off no longer counts as open. */
    returnedAt: timestamp("returned_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("specimen_handoffs_open_key")
      .on(t.fromEntryId)
      .where(sql`${t.status} in ('SENT', 'CONFIRMED') and ${t.returnedAt} is null`),
    index("specimen_handoffs_to_idx").on(t.toLocationId, t.status),
    index("specimen_handoffs_from_idx").on(t.fromLocationId, t.status),
    index("specimen_handoffs_unit_idx").on(t.unitId, t.sentAt),
  ],
);

/**
 * A sender asking for a bottle back after the other location already confirmed it (docs/handoffs.md). The holder
 * answers: accepting sends the bottle back (return_handoff_id), declining keeps it. Mirrors
 * 20261128000700_handoff_return_requests.sql (the checks and the partial unique index live in the migration).
 */
export const handoffReturnRequests = consumables.table(
  "handoff_return_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    handoffId: uuid("handoff_id")
      .notNull()
      .references(() => specimenHandoffs.id),
    unitId: uuid("unit_id")
      .notNull()
      .references(() => units.id),
    requesterLocationId: uuid("requester_location_id")
      .notNull()
      .references(() => locations.id),
    holderLocationId: uuid("holder_location_id")
      .notNull()
      .references(() => locations.id),
    status: text("status", { enum: ["REQUESTED", "ACCEPTED", "DECLINED", "WITHDRAWN"] as const })
      .notNull()
      .default("REQUESTED"),
    note: text("note"),
    requestedBy: uuid("requested_by")
      .notNull()
      .references(() => users.id),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
    resolvedBy: uuid("resolved_by").references(() => users.id),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    returnHandoffId: uuid("return_handoff_id").references(() => specimenHandoffs.id),
  },
  (t) => [
    uniqueIndex("handoff_return_requests_open_key")
      .on(t.handoffId)
      .where(sql`${t.status} = 'REQUESTED'`),
    index("handoff_return_requests_holder_idx").on(t.holderLocationId, t.status),
    index("handoff_return_requests_requester_idx").on(t.requesterLocationId, t.status),
    index("handoff_return_requests_unit_idx").on(t.unitId, t.requestedAt),
  ],
);

/**
 * One row per result line typed on a lab worksheet (docs/lab-worksheets.md): the paper result books. Which worksheets
 * exist and what their analytes are lives in lib/worksheets.ts. No patient data is copied here: the row holds the IN
 * and, when the bottle is in the collection register, a link to that row; initials are worked out when the day is read.
 * A repeat or correction is a new row that supersedes the old one, never an overwrite.
 */
export const worksheetResults = consumables.table(
  "worksheet_results",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    worksheetCode: text("worksheet_code").notNull(),
    locationId: uuid("location_id")
      .notNull()
      .references(() => locations.id),
    // The Lagos calendar date of entry.
    day: date("day").notNull(),
    // The IN. Null only for a control row.
    invoiceNumber: text("invoice_number"),
    // Null = "not in the collection register".
    collectionEntryId: uuid("collection_entry_id").references(() => collectionRegisterEntries.id),
    // Analyte code -> number as entered, blanks left out.
    resultValues: jsonb("result_values").$type<Record<string, number>>().notNull(),
    testType: text("test_type"),
    reagentSerial: text("reagent_serial"),
    session: text("session", { enum: ["ROUTINE", "CALL"] as const }).notNull().default("ROUTINE"),
    // A title the person typed on the result ("Call", "Tuesday call"). Null = none. Rows are grouped by duty period from entered_at.
    title: text("title"),
    entryKind: text("entry_kind", { enum: ["PATIENT", "CONTROL"] as const }).notNull().default("PATIENT"),
    // Which control a control row is: 1 = Q Control I, 2 = Q Control II. Null on a patient row.
    controlNo: integer("control_no"),
    // The worksheet's own running number for the day (shown as T1, TH14): 1 for the first result entered on this book
    // today, and so on. A repeat keeps the number of the row it replaces. Null on a control row.
    entryNo: integer("entry_no"),
    // The row this one repeats or corrects. At most one row can supersede a given row (unique index).
    supersedesId: uuid("supersedes_id").references((): AnyPgColumn => worksheetResults.id),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    voidedBy: uuid("voided_by").references(() => users.id),
    voidReason: text("void_reason"),
    enteredBy: uuid("entered_by")
      .notNull()
      .references(() => users.id),
    enteredAt: timestamp("entered_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("worksheet_results_day_idx").on(t.worksheetCode, t.locationId, t.day),
    index("worksheet_results_invoice_idx").on(t.invoiceNumber),
    unique("worksheet_results_supersedes_key").on(t.supersedesId),
    uniqueIndex("worksheet_results_entry_no_key")
      .on(t.worksheetCode, t.locationId, t.day, t.entryNo)
      .where(sql`${t.entryNo} is not null and ${t.supersedesId} is null`),
  ],
);

/**
 * A worksheet a person created on Lab > Worksheets, kept at one location. The books built into lib/worksheets.ts are not
 * rows here; the page shows both together. `code` is what worksheet_results.worksheet_code stores: never changed once
 * results exist.
 */
export const worksheetDefinitions = consumables.table(
  "worksheet_definitions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: text("code").notNull().unique(),
    name: text("name").notNull(),
    locationId: uuid("location_id")
      .notNull()
      .references(() => locations.id),
    // The columns, in order: { code, label }. The code is the key a value is stored under in worksheet_results.
    analytes: jsonb("analytes").$type<{ code: string; label: string }[]>().notNull(),
    // Q Control I and II rows at the top of each run.
    hasControls: boolean("has_controls").notNull().default(false),
    active: boolean("active").notNull().default(true),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt,
    updatedAt,
  },
  (t) => [unique("worksheet_definitions_location_name_key").on(t.locationId, t.name)],
);

/**
 * A title a result can be saved under at one location (Lab > Worksheets > Settings). With a window (minutes after midnight,
 * Lagos time, which may run past midnight) it is a duty period; without one it is just a name, like "Call". Results keep
 * the name as text in worksheet_results.title, so changing this list never changes old rows. No rows for a location means
 * the default duty periods in lib/worksheets.ts apply.
 */
export const worksheetTitles = consumables.table(
  "worksheet_titles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    locationId: uuid("location_id")
      .notNull()
      .references(() => locations.id),
    name: text("name").notNull(),
    startsAtMinute: integer("starts_at_minute"),
    endsAtMinute: integer("ends_at_minute"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt,
  },
  (t) => [index("worksheet_titles_location_idx").on(t.locationId, t.sortOrder)],
);

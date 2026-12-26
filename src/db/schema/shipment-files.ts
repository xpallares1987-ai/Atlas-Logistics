/**
 * @file shipment-files.ts
 * @description Drizzle ORM SQLite WAL schema for the role-aware door-to-door
 * shipment file (expediente): the file, its 11 phase segments, the single
 * milestone table, the append-only estimate history and the federation links
 * to existing operational records (real foreign keys plus a one-target CHECK).
 * @module @atlas/db/schema/shipment-files
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { commonAuditFields } from "./_common.js";
import { companies } from "./core/entities.js";
import { addresses } from "./core/addresses.js";
import { shipments, bookings } from "./operations.js";
import { purchaseOrders } from "./po.js";
import { airwayBills } from "./air_cargo.js";
import { roadConsignments } from "./road_freight.js";
import { customsClearances } from "./customs_brokerage.js";
import { commercialContracts } from "./incoterms.js";
import { consolidations } from "./consolidations.js";
import {
  CORRECTION_FIELDS,
  FILE_FINANCIAL_STATUSES,
  FILE_LINK_ROLES,
  FILE_OPS_STATUSES,
  FILE_PRIMARY_MODES,
  FILE_PRINCIPALS,
  FILE_USER_ROLES,
  INCOTERM_RULES,
  LEG_LOAD_TYPES,
  LEG_MODES,
  MILESTONE_CODES,
  MILESTONE_OWNER_SIDES,
  MILESTONE_SCOPE_TYPES,
  MILESTONE_SOURCES,
  SEGMENT_CODES,
  SEGMENT_OWNERSHIPS,
} from "../../scm/engines/shipment-file.vocabulary.js";

// ============================================================================
// 1. SHIPMENT FILES
// ============================================================================

export const shipmentFiles = sqliteTable(
  "shipment_files",
  {
    id: text("id").primaryKey(),
    companyId: text("company_id")
      .notNull()
      .references(() => companies.id),
    fileNumber: text("file_number").notNull(),
    title: text("title"),
    userRole: text("user_role", { enum: FILE_USER_ROLES }).notNull(),
    actingFor: text("acting_for", { enum: FILE_PRINCIPALS }),
    sellerAddressId: text("seller_address_id").references(() => addresses.id),
    buyerAddressId: text("buyer_address_id").references(() => addresses.id),
    primaryMode: text("primary_mode", { enum: FILE_PRIMARY_MODES }).notNull(),
    incotermRule: text("incoterm_rule", { enum: INCOTERM_RULES }),
    incotermVersion: text("incoterm_version").notNull().default("2020"),
    incotermNamedPlace: text("incoterm_named_place"),
    namedPlaceAddressId: text("named_place_address_id").references(
      () => addresses.id,
    ),
    originAddressId: text("origin_address_id").references(() => addresses.id),
    destinationAddressId: text("destination_address_id").references(
      () => addresses.id,
    ),
    fcaOnboardBlRequested: integer("fca_onboard_bl_requested", {
      mode: "boolean",
    })
      .notNull()
      .default(false),
    namedPlaceIsSellerPremises: integer("named_place_is_seller_premises", {
      mode: "boolean",
    }),
    /** Trader files only: the Incoterm agreed with the supplier (CHECK-guarded). */
    purchaseIncotermRule: text("purchase_incoterm_rule", {
      enum: INCOTERM_RULES,
    }),
    /** `"2020"` whenever a purchase rule is set, else null. */
    purchaseIncotermVersion: text("purchase_incoterm_version"),
    purchaseIncotermNamedPlace: text("purchase_incoterm_named_place"),
    purchaseNamedPlaceIsSellerPremises: integer(
      "purchase_named_place_is_seller_premises",
      { mode: "boolean" },
    ),
    /** Derived cache: written only by the status deriver, never by a PATCH. */
    opsStatus: text("ops_status", { enum: FILE_OPS_STATUSES })
      .notNull()
      .default("DRAFT"),
    financialStatus: text("financial_status", {
      enum: FILE_FINANCIAL_STATUSES,
    })
      .notNull()
      .default("OPEN"),
    cancelledAt: integer("cancelled_at", { mode: "timestamp" }),
    /** Derived cache: `actual_at` of the DELIVERED_PER_INCOTERM milestone. */
    incotermDeliveredAt: integer("incoterm_delivered_at", {
      mode: "timestamp",
    }),
    ...commonAuditFields,
  },
  (table) => ({
    companyFileNumberUnique: uniqueIndex(
      "idx_shipment_files_company_file_number",
    ).on(table.companyId, table.fileNumber),
    companyOpsStatusIdx: index("idx_shipment_files_company_ops_status").on(
      table.companyId,
      table.opsStatus,
    ),
    purchaseIncotermTraderOnly: check(
      "shipment_files_purchase_incoterm_trader_only",
      sql`user_role = 'TRADER' OR (purchase_incoterm_rule IS NULL AND purchase_incoterm_version IS NULL AND purchase_incoterm_named_place IS NULL AND purchase_named_place_is_seller_premises IS NULL)`,
    ),
  }),
);

// ============================================================================
// 2. PHASE SEGMENTS
// ============================================================================

export const filePhaseSegments = sqliteTable(
  "file_phase_segments",
  {
    id: text("id").primaryKey(),
    fileId: text("file_id")
      .notNull()
      .references(() => shipmentFiles.id, { onDelete: "cascade" }),
    segmentCode: text("segment_code", { enum: SEGMENT_CODES }).notNull(),
    sequence: integer("sequence").notNull(),
    arranges: text("arranges", { enum: FILE_PRINCIPALS }),
    /** Trader files: who arranges the phase under the purchase Incoterm. */
    purchaseArranges: text("purchase_arranges", { enum: FILE_PRINCIPALS }),
    pays: text("pays", { enum: FILE_PRINCIPALS }),
    risk: text("risk", { enum: FILE_PRINCIPALS }),
    ownership: text("ownership", { enum: SEGMENT_OWNERSHIPS }),
    inServiceScope: integer("in_service_scope", { mode: "boolean" })
      .notNull()
      .default(false),
    overrideArranges: text("override_arranges", { enum: FILE_PRINCIPALS }),
    overrideReason: text("override_reason"),
    ...commonAuditFields,
  },
  (table) => ({
    fileSegmentUnique: uniqueIndex("idx_file_phase_segments_file_code").on(
      table.fileId,
      table.segmentCode,
    ),
  }),
);

// ============================================================================
// 3. MILESTONES & ESTIMATE HISTORY
// ============================================================================

export const fileMilestones = sqliteTable(
  "file_milestones",
  {
    id: text("id").primaryKey(),
    fileId: text("file_id")
      .notNull()
      .references(() => shipmentFiles.id, { onDelete: "cascade" }),
    segmentId: text("segment_id").references(() => filePhaseSegments.id, {
      onDelete: "cascade",
    }),
    scopeType: text("scope_type", { enum: MILESTONE_SCOPE_TYPES }).notNull(),
    /** Empty string (not NULL) so the unique index below treats rows as equal. */
    scopeRefId: text("scope_ref_id").notNull().default(""),
    code: text("code", { enum: MILESTONE_CODES }).notNull(),
    /** Repeat index for repeatable codes such as TRANSHIPPED (0, 1, 2, ...). */
    occurrence: integer("occurrence").notNull().default(0),
    ownerSide: text("owner_side", { enum: MILESTONE_OWNER_SIDES }).notNull(),
    plannedAt: integer("planned_at", { mode: "timestamp" }),
    estimatedAt: integer("estimated_at", { mode: "timestamp" }),
    actualAt: integer("actual_at", { mode: "timestamp" }),
    isDeadline: integer("is_deadline", { mode: "boolean" })
      .notNull()
      .default(false),
    source: text("source", { enum: MILESTONE_SOURCES })
      .notNull()
      .default("MANUAL"),
    sourceCode: text("source_code"),
    sourceTrustRank: integer("source_trust_rank").notNull().default(50),
    quantity: real("quantity"),
    quantityUnit: text("quantity_unit"),
    ...commonAuditFields,
  },
  (table) => ({
    milestoneUnique: uniqueIndex("idx_file_milestones_unique").on(
      table.fileId,
      table.scopeType,
      table.scopeRefId,
      table.code,
      table.occurrence,
    ),
    fileSegmentIdx: index("idx_file_milestones_file_segment").on(
      table.fileId,
      table.segmentId,
    ),
  }),
);

/** Append-only: there is no update or delete path. */
export const fileMilestoneEstimates = sqliteTable(
  "file_milestone_estimates",
  {
    id: text("id").primaryKey(),
    milestoneId: text("milestone_id")
      .notNull()
      .references(() => fileMilestones.id, { onDelete: "cascade" }),
    estimatedAt: integer("estimated_at", { mode: "timestamp" }).notNull(),
    recordedAt: integer("recorded_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(strftime('%s', 'now'))`),
    source: text("source", { enum: MILESTONE_SOURCES }).notNull(),
    sourceCode: text("source_code"),
    ...commonAuditFields,
  },
  (table) => ({
    milestoneIdx: index("idx_file_milestone_estimates_milestone").on(
      table.milestoneId,
    ),
  }),
);

/**
 * Append-only audit of manual corrections to a milestone's actual/planned date.
 * `user_id` deliberately has no foreign key: system writes store null and the
 * id must survive user deletion.
 */
export const fileMilestoneCorrections = sqliteTable(
  "file_milestone_corrections",
  {
    id: text("id").primaryKey(),
    milestoneId: text("milestone_id")
      .notNull()
      .references(() => fileMilestones.id, { onDelete: "cascade" }),
    fileId: text("file_id")
      .notNull()
      .references(() => shipmentFiles.id, { onDelete: "cascade" }),
    field: text("field", { enum: CORRECTION_FIELDS }).notNull(),
    previousAt: integer("previous_at", { mode: "timestamp" }),
    newAt: integer("new_at", { mode: "timestamp" }),
    previousSource: text("previous_source", { enum: MILESTONE_SOURCES }),
    previousTrustRank: integer("previous_trust_rank"),
    // Null on PLANNED rows: a planned change carries no source or trust.
    newSource: text("new_source", { enum: MILESTONE_SOURCES }),
    newTrustRank: integer("new_trust_rank"),
    reason: text("reason"),
    userId: text("user_id"),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  },
  (table) => ({
    milestoneCreatedIdx: index(
      "file_milestone_corrections_milestone_created_idx",
    ).on(table.milestoneId, table.createdAt),
  }),
);

export type FileMilestoneCorrectionRow =
  typeof fileMilestoneCorrections.$inferSelect;

// ============================================================================
// 4. FILE LINKS (FEDERATION WITH REAL FOREIGN KEYS)
// ============================================================================

/** Target column that must be the only non-null one, per link role. */
const LINK_ROLE_TARGETS: ReadonlyArray<readonly [string, string[]]> = [
  ["shipment_id", ["PRIMARY_SHIPMENT", "HOUSE_SHIPMENT"]],
  ["purchase_order_id", ["PURCHASE_ORDER"]],
  ["booking_id", ["BOOKING"]],
  ["airway_bill_id", ["AIRWAY_BILL"]],
  ["road_consignment_id", ["ROAD_CONSIGNMENT"]],
  ["customs_clearance_id", ["CUSTOMS_CLEARANCE"]],
  ["commercial_contract_id", ["COMMERCIAL_CONTRACT"]],
];

/** SQL expression: exactly one target column is non-null and it matches `link_role`. */
const fileLinksOneTargetSql = sql.raw(
  LINK_ROLE_TARGETS.map(([target, roles]) => {
    const others = LINK_ROLE_TARGETS.filter(([t]) => t !== target)
      .map(([t]) => `${t} IS NULL`)
      .join(" AND ");
    const roleList = roles.map((r) => `'${r}'`).join(", ");
    return `(link_role IN (${roleList}) AND ${target} IS NOT NULL AND ${others})`;
  }).join(" OR "),
);

export const fileLinks = sqliteTable(
  "file_links",
  {
    id: text("id").primaryKey(),
    fileId: text("file_id")
      .notNull()
      .references(() => shipmentFiles.id, { onDelete: "cascade" }),
    companyId: text("company_id")
      .notNull()
      .references(() => companies.id),
    linkRole: text("link_role", { enum: FILE_LINK_ROLES }).notNull(),
    shipmentId: text("shipment_id").references(() => shipments.id, {
      onDelete: "restrict",
    }),
    purchaseOrderId: text("purchase_order_id").references(
      () => purchaseOrders.id,
      { onDelete: "restrict" },
    ),
    bookingId: text("booking_id").references(() => bookings.id, {
      onDelete: "restrict",
    }),
    airwayBillId: text("airway_bill_id").references(() => airwayBills.id, {
      onDelete: "restrict",
    }),
    roadConsignmentId: text("road_consignment_id").references(
      () => roadConsignments.id,
      { onDelete: "restrict" },
    ),
    customsClearanceId: text("customs_clearance_id").references(
      () => customsClearances.id,
      { onDelete: "restrict" },
    ),
    commercialContractId: text("commercial_contract_id").references(
      () => commercialContracts.id,
      { onDelete: "restrict" },
    ),
    ...commonAuditFields,
  },
  (table) => ({
    fileIdx: index("idx_file_links_file").on(table.fileId),
    companyIdx: index("idx_file_links_company").on(table.companyId),
    oneTarget: check("file_links_one_target", fileLinksOneTargetSql),
    primaryShipmentUnique: uniqueIndex("idx_file_links_primary_shipment")
      .on(table.shipmentId)
      .where(sql`link_role = 'PRIMARY_SHIPMENT'`),
  }),
);

// ============================================================================
// 5. FILE LEGS
// ============================================================================

const legModesSql = sql.raw(LEG_MODES.map((m) => `'${m}'`).join(", "));
const legLoadTypesSql = sql.raw(LEG_LOAD_TYPES.map((t) => `'${t}'`).join(", "));

/**
 * Ordered transport legs of a file, each inside a PRE_CARRIAGE, MAIN_CARRIAGE
 * or ON_CARRIAGE segment (service check). `sequence` is unique per file.
 */
export const fileLegs = sqliteTable(
  "file_legs",
  {
    id: text("id").primaryKey(),
    fileId: text("file_id")
      .notNull()
      .references(() => shipmentFiles.id, { onDelete: "cascade" }),
    segmentId: text("segment_id")
      .notNull()
      .references(() => filePhaseSegments.id, { onDelete: "cascade" }),
    sequence: integer("sequence").notNull(),
    mode: text("mode", { enum: LEG_MODES }).notNull(),
    fromAddressId: text("from_address_id").references(() => addresses.id),
    toAddressId: text("to_address_id").references(() => addresses.id),
    /** The carrier the cargo is booked with. */
    contractingCarrierAddressId: text(
      "contracting_carrier_address_id",
    ).references(() => addresses.id),
    /** The carrier operating the vehicle; null means same as contracting. */
    performingCarrierAddressId: text(
      "performing_carrier_address_id",
    ).references(() => addresses.id),
    /** Vessel or train name. */
    transportMeansName: text("transport_means_name"),
    /** Voyage, flight number, truck plate or train number. */
    transportRef: text("transport_ref"),
    /** SEA and BARGE only (CHECK-guarded). */
    imoNumber: text("imo_number"),
    /** SEA and BARGE only (CHECK-guarded). */
    loadType: text("load_type", { enum: LEG_LOAD_TYPES }),
    /** Provenance of a proposed leg; display only. */
    proposedFromLinkId: text("proposed_from_link_id").references(
      () => fileLinks.id,
      { onDelete: "set null" },
    ),
    /** Set while the leg is a consolidation member; the leg is then locked. */
    consolidationId: text("consolidation_id").references(
      () => consolidations.id,
      { onDelete: "set null" },
    ),
    ...commonAuditFields,
  },
  (table) => ({
    consolidationIdx: index("idx_file_legs_consolidation").on(
      table.consolidationId,
    ),
    fileSequenceUnique: uniqueIndex("idx_file_legs_file_sequence").on(
      table.fileId,
      table.sequence,
    ),
    segmentIdx: index("idx_file_legs_segment").on(table.segmentId),
    modeCheck: check("file_legs_mode", sql`mode IN (${legModesSql})`),
    loadTypeCheck: check(
      "file_legs_load_type",
      sql`load_type IS NULL OR load_type IN (${legLoadTypesSql})`,
    ),
    vesselFieldsCheck: check(
      "file_legs_vessel_fields",
      sql`mode IN ('SEA','BARGE') OR (imo_number IS NULL AND load_type IS NULL)`,
    ),
  }),
);

export type FileLegRow = typeof fileLegs.$inferSelect;
export type NewFileLegRow = typeof fileLegs.$inferInsert;

/**
 * @file consolidation-costing.ts
 * @description Drizzle ORM SQLite WAL schema of a consolidation's capacity and
 * cost allocation (ADR 0092, delivery 5): its loading units, the master cost
 * lines entered against it, and the computed shares of each line per member
 * file, each posted as one `costs` row.
 * @module @atlas/db/schema/consolidation-costing
 * @see docs/adr/0092-file-legs-documents-consolidations.md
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
import { consolidations } from "./consolidations.js";
import { consolidationMembers } from "./consolidation-members.js";
import { containerIsoTypes } from "./containers.js";
import { addresses } from "./core/addresses.js";
import { costs } from "./finance.js";
import { shipmentContainers, shipments } from "./operations.js";
import { shipmentFiles } from "./shipment-files.js";
import {
  ALLOCATION_BASES,
  ALLOCATION_STATUSES,
  CAPACITY_UNIT_KINDS,
  COST_CATEGORIES,
} from "../../scm/engines/shipment-file.vocabulary.js";

/** SQL list of quoted literals for a CHECK built from a vocabulary tuple. */
const sqlList = (values: readonly string[]) =>
  sql.raw(values.map((v) => `'${v}'`).join(", "));

// ============================================================================
// 1. CAPACITY UNITS
// ============================================================================

/** One container, ULD or truck whose payload and volume add to the capacity. */
export const consolidationCapacityUnits = sqliteTable(
  "consolidation_capacity_units",
  {
    id: text("id").primaryKey(),
    consolidationId: text("consolidation_id")
      .notNull()
      .references(() => consolidations.id, { onDelete: "cascade" }),
    unitKind: text("unit_kind", { enum: CAPACITY_UNIT_KINDS }).notNull(),
    /** CONTAINER only: payload and volume are copied from this catalogue row. */
    containerIsoCode: text("container_iso_code").references(
      () => containerIsoTypes.isoCode,
    ),
    /** Container number, ULD id or plate. */
    unitRef: text("unit_ref"),
    maxPayloadKg: real("max_payload_kg").notNull(),
    maxVolumeCbm: real("max_volume_cbm").notNull(),
    shipmentContainerId: text("shipment_container_id").references(
      () => shipmentContainers.id,
      { onDelete: "set null" },
    ),
    ...commonAuditFields,
  },
  (table) => ({
    consolidationIdx: index("idx_consolidation_capacity_units_cons").on(
      table.consolidationId,
    ),
    kindCheck: check(
      "consolidation_capacity_units_kind",
      sql`unit_kind IN (${sqlList(CAPACITY_UNIT_KINDS)})`,
    ),
    limitsCheck: check(
      "consolidation_capacity_units_limits",
      sql`max_payload_kg > 0 AND max_volume_cbm > 0`,
    ),
    isoCheck: check(
      "consolidation_capacity_units_iso",
      sql`(unit_kind = 'CONTAINER') = (container_iso_code IS NOT NULL)`,
    ),
  }),
);

export type ConsolidationCapacityUnitRow =
  typeof consolidationCapacityUnits.$inferSelect;

// ============================================================================
// 2. MASTER COST LINES
// ============================================================================

/** A cost of the whole consolidation, as the user entered it. */
export const consolidationMasterCosts = sqliteTable(
  "consolidation_master_costs",
  {
    id: text("id").primaryKey(),
    consolidationId: text("consolidation_id")
      .notNull()
      .references(() => consolidations.id, { onDelete: "cascade" }),
    description: text("description").notNull(),
    costCategory: text("cost_category", { enum: COST_CATEGORIES }).notNull(),
    vendorAddressId: text("vendor_address_id").references(() => addresses.id),
    amount: real("amount").notNull(),
    currency: text("currency").notNull(),
    allocationBasis: text("allocation_basis", { enum: ALLOCATION_BASES })
      .notNull()
      .default("CHARGEABLE_WEIGHT"),
    ...commonAuditFields,
  },
  (table) => ({
    consolidationIdx: index("idx_consolidation_master_costs_cons").on(
      table.consolidationId,
    ),
    amountCheck: check("consolidation_master_costs_amount", sql`amount > 0`),
    currencyCheck: check(
      "consolidation_master_costs_currency",
      sql`length(currency) = 3`,
    ),
    categoryCheck: check(
      "consolidation_master_costs_category",
      sql`cost_category IN (${sqlList(COST_CATEGORIES)})`,
    ),
    basisCheck: check(
      "consolidation_master_costs_basis",
      sql`allocation_basis IN (${sqlList(ALLOCATION_BASES)})`,
    ),
  }),
);

export type ConsolidationMasterCostRow =
  typeof consolidationMasterCosts.$inferSelect;

// ============================================================================
// 3. SHARES
// ============================================================================

/**
 * One member file's share of one master cost line. Recalculation voids the
 * active shares and inserts new ones; a VOID share keeps no `costs` row.
 */
export const consolidationCostAllocations = sqliteTable(
  "consolidation_cost_allocations",
  {
    id: text("id").primaryKey(),
    masterCostId: text("master_cost_id")
      .notNull()
      .references(() => consolidationMasterCosts.id, { onDelete: "cascade" }),
    memberId: text("member_id").references(() => consolidationMembers.id, {
      onDelete: "set null",
    }),
    fileId: text("file_id")
      .notNull()
      .references(() => shipmentFiles.id, { onDelete: "cascade" }),
    /** SET NULL, so a VOID share never blocks deleting its shipment (D10). */
    shipmentId: text("shipment_id").references(() => shipments.id, {
      onDelete: "set null",
    }),
    basisValue: real("basis_value").notNull(),
    shareRatio: real("share_ratio").notNull(),
    amount: real("amount").notNull(),
    currency: text("currency").notNull(),
    status: text("status", { enum: ALLOCATION_STATUSES }).notNull(),
    costId: text("cost_id").references(() => costs.id, {
      onDelete: "set null",
    }),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(strftime('%s', 'now'))`),
    voidedAt: integer("voided_at", { mode: "timestamp" }),
  },
  (table) => ({
    activeShareUnique: uniqueIndex("idx_consolidation_allocations_active")
      .on(table.masterCostId, table.fileId)
      .where(sql`status <> 'VOID'`),
    fileIdx: index("idx_consolidation_allocations_file").on(table.fileId),
    memberIdx: index("idx_consolidation_allocations_member").on(table.memberId),
    costIdx: index("idx_consolidation_allocations_cost").on(table.costId),
    statusCheck: check(
      "consolidation_cost_allocations_status",
      sql`status IN (${sqlList(ALLOCATION_STATUSES)})`,
    ),
    amountCheck: check(
      "consolidation_cost_allocations_amount",
      sql`amount >= 0`,
    ),
    voidedCheck: check(
      "consolidation_cost_allocations_voided",
      sql`(status = 'VOID') = (voided_at IS NOT NULL)`,
    ),
  }),
);

export type ConsolidationCostAllocationRow =
  typeof consolidationCostAllocations.$inferSelect;

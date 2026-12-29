/**
 * @file consolidations.ts
 * @description Drizzle ORM SQLite WAL schema of a consolidation header: an LCL
 * or air console, a road groupage or a buyer's consolidation that shares one
 * transport leg among the legs of several shipment files. Kept as a leaf file
 * (companies, addresses and vocabulary only) so file legs and transport
 * documents can reference it without import cycles.
 * @module @atlas/db/schema/consolidations
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { commonAuditFields } from "./_common.js";
import { companies } from "./core/entities.js";
import { addresses } from "./core/addresses.js";
import {
  CONSOLIDATION_STATUSES,
  CONSOLIDATION_TYPES,
  LEG_MODES,
} from "../../scm/engines/shipment-file.vocabulary.js";

/** SQL list of quoted literals for a CHECK built from a vocabulary tuple. */
const sqlList = (values: readonly string[]) =>
  sql.raw(values.map((v) => `'${v}'`).join(", "));

/**
 * One consolidation and its shared leg. The shared fields are copied onto every
 * member leg, which stays locked while it belongs here.
 */
export const consolidations = sqliteTable(
  "consolidations",
  {
    id: text("id").primaryKey(),
    companyId: text("company_id")
      .notNull()
      .references(() => companies.id),
    /** From the CONSOLIDATION number series, e.g. CONS-2026-00012. */
    consolidationNumber: text("consolidation_number").notNull(),
    type: text("type", { enum: CONSOLIDATION_TYPES }).notNull(),
    status: text("status", { enum: CONSOLIDATION_STATUSES })
      .notNull()
      .default("OPEN"),
    /** Same company, no cycles (service check). */
    parentConsolidationId: text("parent_consolidation_id"),
    mode: text("mode", { enum: LEG_MODES }).notNull(),
    fromAddressId: text("from_address_id").references(() => addresses.id),
    toAddressId: text("to_address_id").references(() => addresses.id),
    contractingCarrierAddressId: text(
      "contracting_carrier_address_id",
    ).references(() => addresses.id),
    performingCarrierAddressId: text(
      "performing_carrier_address_id",
    ).references(() => addresses.id),
    transportMeansName: text("transport_means_name"),
    transportRef: text("transport_ref"),
    /** SEA and BARGE only (CHECK-guarded). */
    imoNumber: text("imo_number"),
    /** Why the capacity block was forced (D4); cleared at 100% or below. */
    capacityOverrideReason: text("capacity_override_reason"),
    /** Plain text, so adding it did not rebuild the table (D10). */
    capacityOverrideBy: text("capacity_override_by"),
    capacityOverrideAt: integer("capacity_override_at", { mode: "timestamp" }),
    ...commonAuditFields,
  },
  (table) => ({
    parentFk: foreignKey({
      columns: [table.parentConsolidationId],
      foreignColumns: [table.id],
      name: "consolidations_parent_fk",
    }).onDelete("restrict"),
    companyNumberUnique: uniqueIndex("idx_consolidations_company_number").on(
      table.companyId,
      table.consolidationNumber,
    ),
    companyStatusIdx: index("idx_consolidations_company_status").on(
      table.companyId,
      table.status,
    ),
    typeCheck: check(
      "consolidations_type",
      sql`type IN (${sqlList(CONSOLIDATION_TYPES)})`,
    ),
    statusCheck: check(
      "consolidations_status",
      sql`status IN (${sqlList(CONSOLIDATION_STATUSES)})`,
    ),
    modeCheck: check(
      "consolidations_mode",
      sql`mode IN (${sqlList(LEG_MODES)})`,
    ),
    typeModeCheck: check(
      "consolidations_type_mode",
      sql`type = 'BUYERS_CONSOLIDATION' OR (type = 'LCL_CONSOLE' AND mode IN ('SEA','BARGE')) OR (type = 'AIR_CONSOLE' AND mode = 'AIR') OR (type = 'ROAD_GROUPAGE' AND mode = 'ROAD')`,
    ),
    vesselFieldsCheck: check(
      "consolidations_vessel_fields",
      sql`mode IN ('SEA','BARGE') OR imo_number IS NULL`,
    ),
  }),
);

export type ConsolidationRow = typeof consolidations.$inferSelect;
export type NewConsolidationRow = typeof consolidations.$inferInsert;

/**
 * @file consolidation-members.ts
 * @description Drizzle ORM SQLite WAL schema of the members of a consolidation
 * (one file leg each, with its cargo) and of the consolidation milestones that
 * propagate to the member legs.
 * @module @atlas/db/schema/consolidation-members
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
import { fileLegs, shipmentFiles } from "./shipment-files.js";
import { transportDocuments } from "./shipment-file-transport.js";
import {
  CONSOLIDATION_MILESTONE_CODES,
  MILESTONE_SOURCES,
} from "../../scm/engines/shipment-file.vocabulary.js";

/** SQL list of quoted literals for a CHECK built from a vocabulary tuple. */
const sqlList = (values: readonly string[]) =>
  sql.raw(values.map((v) => `'${v}'`).join(", "));

/** Sources a consolidation milestone may come from: all but CONSOLIDATION. */
const CONSOLIDATION_MILESTONE_SOURCES = MILESTONE_SOURCES.filter(
  (s) => s !== "CONSOLIDATION",
);

// ============================================================================
// 1. MEMBERS
// ============================================================================

/**
 * One file leg in a consolidation. A leg belongs to at most one consolidation
 * (`leg_id` UNIQUE) and a file joins a consolidation once.
 */
export const consolidationMembers = sqliteTable(
  "consolidation_members",
  {
    id: text("id").primaryKey(),
    consolidationId: text("consolidation_id")
      .notNull()
      .references(() => consolidations.id, { onDelete: "cascade" }),
    fileId: text("file_id")
      .notNull()
      .references(() => shipmentFiles.id, { onDelete: "cascade" }),
    legId: text("leg_id")
      .notNull()
      .references(() => fileLegs.id, { onDelete: "restrict" }),
    houseDocumentId: text("house_document_id").references(
      () => transportDocuments.id,
      { onDelete: "set null" },
    ),
    packages: integer("packages"),
    grossWeightKg: real("gross_weight_kg"),
    volumeCbm: real("volume_cbm"),
    joinedAt: integer("joined_at", { mode: "timestamp" }).notNull(),
  },
  (table) => ({
    legUnique: uniqueIndex("idx_consolidation_members_leg").on(table.legId),
    consolidationFileUnique: uniqueIndex(
      "idx_consolidation_members_consolidation_file",
    ).on(table.consolidationId, table.fileId),
    fileIdx: index("idx_consolidation_members_file").on(table.fileId),
    cargoCheck: check(
      "consolidation_members_cargo",
      sql`house_document_id IS NOT NULL OR (gross_weight_kg IS NOT NULL AND volume_cbm IS NOT NULL)`,
    ),
  }),
);

export type ConsolidationMemberRow = typeof consolidationMembers.$inferSelect;

// ============================================================================
// 2. MILESTONES
// ============================================================================

/** A milestone of the shared leg; written through to every member leg. */
export const consolidationMilestones = sqliteTable(
  "consolidation_milestones",
  {
    id: text("id").primaryKey(),
    consolidationId: text("consolidation_id")
      .notNull()
      .references(() => consolidations.id, { onDelete: "cascade" }),
    code: text("code", { enum: CONSOLIDATION_MILESTONE_CODES }).notNull(),
    occurrence: integer("occurrence").notNull().default(0),
    plannedAt: integer("planned_at", { mode: "timestamp" }),
    actualAt: integer("actual_at", { mode: "timestamp" }),
    source: text("source", { enum: MILESTONE_SOURCES })
      .notNull()
      .default("MANUAL"),
    sourceTrustRank: integer("source_trust_rank").notNull().default(50),
    ...commonAuditFields,
  },
  (table) => ({
    codeOccurrenceUnique: uniqueIndex(
      "idx_consolidation_milestones_code_occurrence",
    ).on(table.consolidationId, table.code, table.occurrence),
    codeCheck: check(
      "consolidation_milestones_code",
      sql`code IN (${sqlList(CONSOLIDATION_MILESTONE_CODES)})`,
    ),
    sourceCheck: check(
      "consolidation_milestones_source",
      sql`source IN (${sqlList(CONSOLIDATION_MILESTONE_SOURCES)})`,
    ),
  }),
);

export type ConsolidationMilestoneRow =
  typeof consolidationMilestones.$inferSelect;

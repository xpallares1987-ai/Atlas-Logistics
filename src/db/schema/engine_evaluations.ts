/**
 * @file engine_evaluations.ts
 * @description Drizzle ORM SQLite WAL schema for the unified polymorphic Engine Evaluations Ledger (ADR 0077).
 * Stores inputs, calculation outputs, cryptographic SHA-256 seals, XML/EDI envelopes, and optional links
 * to canonical shipments and domain lifecycle tables across all sovereign Atlas Logistics engines.
 * @module @atlas/backend/db/schema/engine_evaluations
 * @see {@link docs/adr/0077-unified-engine-evaluation-persistence-and-live-entity-binding.md}
 */

import { sqliteTable, text, index } from "drizzle-orm/sqlite-core";
import { commonAuditFields } from "./_common.js";
import { shipments } from "./operations.js";

export const ENGINE_EVALUATION_STATUSES = [
  "EVALUATED",
  "DRAFT_DOSSIER",
  "FILED",
  "DISPUTED",
  "APPROVED",
  "ARCHIVED",
] as const;

export type EngineEvaluationStatus =
  (typeof ENGINE_EVALUATION_STATUSES)[number];

export const engineEvaluations = sqliteTable(
  "engine_evaluations",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id").notNull().default("c-1"),
    stationId: text("station_id").notNull().default("ALL"),
    shipmentId: text("shipment_id").references(() => shipments.id, {
      onDelete: "set null",
    }),
    engineDomain: text("engine_domain").notNull(),
    engineAction: text("engine_action").notNull(),
    referenceCode: text("reference_code"),
    status: text("status", { enum: ENGINE_EVALUATION_STATUSES })
      .notNull()
      .default("EVALUATED"),
    inputPayload: text("input_payload", { mode: "json" })
      .$type<Record<string, unknown>>()
      .notNull(),
    resultPayload: text("result_payload", { mode: "json" })
      .$type<Record<string, unknown>>()
      .notNull(),
    xmlEnvelope: text("xml_envelope"),
    auditSealSha256: text("audit_seal_sha256"),
    linkedEntityTable: text("linked_entity_table"),
    linkedEntityId: text("linked_entity_id"),
    createdBy: text("created_by").notNull().default("usr_ops_coordinator_01"),
    ...commonAuditFields,
  },
  (table) => ({
    tenantDomainCreatedIdx: index("idx_engine_eval_tenant_domain_created").on(
      table.tenantId,
      table.engineDomain,
      table.createdAt,
    ),
    shipmentDomainIdx: index("idx_engine_eval_shipment_domain").on(
      table.shipmentId,
      table.engineDomain,
    ),
    refIdx: index("idx_engine_eval_reference").on(table.referenceCode),
  }),
);

export type EngineEvaluationRow = typeof engineEvaluations.$inferSelect;
export type NewEngineEvaluationRow = typeof engineEvaluations.$inferInsert;

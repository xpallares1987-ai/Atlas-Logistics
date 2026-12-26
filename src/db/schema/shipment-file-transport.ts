/**
 * @file shipment-file-transport.ts
 * @description Drizzle ORM SQLite WAL schema for the transport documents of a
 * shipment file (house and master bills, air waybills, CMR, CIM) and the
 * per-company number series of the documents Atlas issues.
 * @module @atlas/db/schema/shipment-file-transport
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
import { companies } from "./core/entities.js";
import { addresses } from "./core/addresses.js";
import { documents } from "./support.js";
import { airwayBills } from "./air_cargo.js";
import { roadConsignments } from "./road_freight.js";
import { fileLegs, shipmentFiles } from "./shipment-files.js";
import { consolidations } from "./consolidations.js";
import { mletrTransferableRecords } from "./smart_contracts.js";
import {
  FREIGHT_TERMS,
  HOUSE_DOCUMENT_TYPES,
  MASTER_DOCUMENT_TYPES,
  NUMBER_SERIES_TYPES,
  RELEASE_TYPES,
  TRANSPORT_DOCUMENT_LEVELS,
  TRANSPORT_DOCUMENT_STATUSES,
  TRANSPORT_DOCUMENT_TYPES,
} from "../../scm/engines/shipment-file.vocabulary.js";

// ============================================================================
// 1. TRANSPORT DOCUMENTS
// ============================================================================

/** SQL list of quoted literals for a CHECK built from a vocabulary tuple. */
const sqlList = (values: readonly string[]) =>
  sql.raw(values.map((v) => `'${v}'`).join(", "));

/**
 * One house, master or submaster transport document. `from_leg_id` and
 * `to_leg_id` do not cascade, so a leg in use cannot be deleted.
 */
export const transportDocuments = sqliteTable(
  "transport_documents",
  {
    id: text("id").primaryKey(),
    companyId: text("company_id")
      .notNull()
      .references(() => companies.id),
    /** Owner when the document belongs to a file (exactly one owner, CHECK). */
    fileId: text("file_id").references(() => shipmentFiles.id, {
      onDelete: "cascade",
    }),
    /** Owner of a consolidation's MASTER or SUBMASTER document. */
    consolidationId: text("consolidation_id").references(
      () => consolidations.id,
      { onDelete: "cascade" },
    ),
    level: text("level", { enum: TRANSPORT_DOCUMENT_LEVELS }).notNull(),
    documentType: text("document_type", {
      enum: TRANSPORT_DOCUMENT_TYPES,
    }).notNull(),
    /** Null only on a DRAFT that Atlas will issue. */
    number: text("number"),
    status: text("status", { enum: TRANSPORT_DOCUMENT_STATUSES }).notNull(),
    releaseType: text("release_type", { enum: RELEASE_TYPES }),
    issuedByAtlas: integer("issued_by_atlas", { mode: "boolean" }).notNull(),
    issuerAddressId: text("issuer_address_id").references(() => addresses.id),
    shipperAddressId: text("shipper_address_id").references(() => addresses.id),
    consigneeAddressId: text("consignee_address_id").references(
      () => addresses.id,
    ),
    notifyAddressId: text("notify_address_id").references(() => addresses.id),
    fromLegId: text("from_leg_id").references(() => fileLegs.id),
    toLegId: text("to_leg_id").references(() => fileLegs.id),
    packages: integer("packages"),
    /** UN/ECE rec. 21 code when known. */
    packageType: text("package_type"),
    grossWeightKg: real("gross_weight_kg"),
    volumeCbm: real("volume_cbm"),
    goodsDescription: text("goods_description"),
    marksAndNumbers: text("marks_and_numbers"),
    freightTerms: text("freight_terms", { enum: FREIGHT_TERMS }),
    placeOfIssue: text("place_of_issue"),
    /** ORIGINAL release only. */
    numberOfOriginals: integer("number_of_originals").default(3),
    revision: integer("revision").notNull().default(0),
    issuedAt: integer("issued_at", { mode: "timestamp" }),
    releasedAt: integer("released_at", { mode: "timestamp" }),
    voidedAt: integer("voided_at", { mode: "timestamp" }),
    voidReason: text("void_reason"),
    /** Current PDF. */
    pdfDocumentId: text("pdf_document_id").references(() => documents.id, {
      onDelete: "set null",
    }),
    /** HAWB and MAWB. */
    airwayBillId: text("airway_bill_id").references(() => airwayBills.id, {
      onDelete: "restrict",
    }),
    /** CMR. */
    roadConsignmentId: text("road_consignment_id").references(
      () => roadConsignments.id,
      { onDelete: "restrict" },
    ),
    /** eBL: the MLETR transferable record an Atlas-issued HBL is bound to. */
    mletrRecordId: text("mletr_record_id").references(
      () => mletrTransferableRecords.id,
      { onDelete: "restrict" },
    ),
    ...commonAuditFields,
  },
  (table) => ({
    atlasNumberUnique: uniqueIndex("idx_transport_documents_atlas_number")
      .on(table.companyId, table.documentType, table.number)
      .where(sql`issued_by_atlas = 1`),
    fileNumberUnique: uniqueIndex("idx_transport_documents_file_number").on(
      table.fileId,
      table.documentType,
      table.number,
    ),
    airwayBillUnique: uniqueIndex("idx_transport_documents_airway_bill").on(
      table.airwayBillId,
    ),
    mletrRecordUnique: uniqueIndex("transport_documents_mletr_record_idx").on(
      table.mletrRecordId,
    ),
    fileIdx: index("idx_transport_documents_file").on(table.fileId),
    consolidationIdx: index("idx_transport_documents_consolidation").on(
      table.consolidationId,
    ),
    ownerCheck: check(
      "transport_documents_owner",
      sql`(file_id IS NULL) <> (consolidation_id IS NULL)`,
    ),
    consolidationLevelCheck: check(
      "transport_documents_consolidation_level",
      sql`consolidation_id IS NULL OR level IN ('MASTER','SUBMASTER')`,
    ),
    levelCheck: check(
      "transport_documents_level",
      sql`level IN (${sqlList(TRANSPORT_DOCUMENT_LEVELS)})`,
    ),
    typeCheck: check(
      "transport_documents_document_type",
      sql`document_type IN (${sqlList(TRANSPORT_DOCUMENT_TYPES)})`,
    ),
    statusCheck: check(
      "transport_documents_status",
      sql`status IN (${sqlList(TRANSPORT_DOCUMENT_STATUSES)})`,
    ),
    releaseTypeCheck: check(
      "transport_documents_release_type",
      sql`release_type IS NULL OR release_type IN (${sqlList(RELEASE_TYPES)})`,
    ),
    freightTermsCheck: check(
      "transport_documents_freight_terms",
      sql`freight_terms IS NULL OR freight_terms IN (${sqlList(FREIGHT_TERMS)})`,
    ),
    houseTypeCheck: check(
      "transport_documents_house_type",
      sql`level <> 'HOUSE' OR document_type IN (${sqlList(HOUSE_DOCUMENT_TYPES)})`,
    ),
    masterTypeCheck: check(
      "transport_documents_master_type",
      sql`level = 'HOUSE' OR document_type IN (${sqlList(MASTER_DOCUMENT_TYPES)})`,
    ),
    numberRequired: check(
      "transport_documents_number_required",
      sql`status = 'DRAFT' OR number IS NOT NULL`,
    ),
  }),
);

export type TransportDocumentRow = typeof transportDocuments.$inferSelect;

// ============================================================================
// 2. NUMBER SERIES
// ============================================================================

/** Next number of the documents Atlas issues, per company, type and year. */
export const documentNumberSeries = sqliteTable(
  "document_number_series",
  {
    id: text("id").primaryKey(),
    companyId: text("company_id")
      .notNull()
      .references(() => companies.id),
    documentType: text("document_type", {
      enum: NUMBER_SERIES_TYPES,
    }).notNull(),
    year: integer("year").notNull(),
    prefix: text("prefix").notNull(),
    nextNumber: integer("next_number").notNull().default(1),
    padding: integer("padding").notNull().default(5),
    ...commonAuditFields,
  },
  (table) => ({
    companyTypeYearUnique: uniqueIndex(
      "idx_document_number_series_company_type_year",
    ).on(table.companyId, table.documentType, table.year),
  }),
);

export type DocumentSeriesRow = typeof documentNumberSeries.$inferSelect;

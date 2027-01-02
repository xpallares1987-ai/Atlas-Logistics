/**
 * @file einvoicing.ts
 * @description Drizzle ORM SQLite WAL schema of the per-company e-invoicing profile: the inputs the applicability rules need (prior-year VAT turnover and entity kind). One row per company; no value is assumed when absent.
 * @module @atlas/db/schema/einvoicing
 * @see docs/superpowers/specs/2026-12-26-b2b-einvoicing-phase-1-scope-design.md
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
import { companies } from "./core/entities.js";

export const einvoicingProfiles = sqliteTable(
  "einvoicing_profiles",
  {
    companyId: text("company_id")
      .primaryKey()
      .references(() => companies.id, { onDelete: "cascade" }),
    /** Prior-year VAT turnover in EUR; NULL until the company enters it. */
    priorYearVatTurnoverEur: real("prior_year_vat_turnover_eur"),
    /** LEGAL_ENTITY | INDIVIDUAL | INCOME_ATTRIBUTION; NULL until entered. */
    entityKind: text("entity_kind"),
    /** SPFE | PRIVATE_PLATFORM | BOTH; NULL until the company selects its exchange channel. */
    channelMode: text("channel_mode"),
    updatedAt: text("updated_at")
      .notNull()
      .default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`),
    updatedBy: text("updated_by"),
  },
  (table) => [
    check(
      "einvoicing_profiles_turnover_nonnegative",
      sql`${table.priorYearVatTurnoverEur} IS NULL OR ${table.priorYearVatTurnoverEur} >= 0`,
    ),
    check(
      "einvoicing_profiles_entity_kind_enum",
      sql`${table.entityKind} IS NULL OR ${table.entityKind} IN ('LEGAL_ENTITY', 'INDIVIDUAL', 'INCOME_ATTRIBUTION')`,
    ),
    check(
      "einvoicing_profiles_channel_mode_enum",
      sql`${table.channelMode} IS NULL OR ${table.channelMode} IN ('SPFE', 'PRIVATE_PLATFORM', 'BOTH')`,
    ),
  ],
);

export interface StoredValidationIssue {
  ruleId: string;
  severity: "ERROR" | "WARNING";
  field: string;
  message: string;
}

/**
 * Immutable metadata record for archived UBL 2.1 electronic invoice documents.
 * Original XML bytes (and optional companion PDF) live in StorageService (S3/MinIO);
 * sha256 and byteSize guarantee integrity verification on retrieval.
 */
export const einvoicingDocuments = sqliteTable(
  "einvoicing_documents",
  {
    id: text("id").primaryKey(),
    companyId: text("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "restrict" }),
    invoiceId: text("invoice_id"),
    direction: text("direction").notNull(),
    /** Orden HAC/1028/2026 art. 6: NIF_EMISOR|SERIE|NUMERO|YYYY-MM-DD */
    uniqueInvoiceCode: text("unique_invoice_code").notNull(),
    /** Link to the rejected original invoice code when this document replaces it. */
    replacesInvoiceCode: text("replaces_invoice_code"),
    documentType: text("document_type").notNull(),
    syntax: text("syntax").notNull(),
    schemaVersion: text("schema_version").notNull(),
    rulesetVersion: text("ruleset_version").notNull(),
    objectKey: text("object_key").notNull(),
    sha256: text("sha256").notNull(),
    byteSize: integer("byte_size").notNull(),
    pdfCompanionObjectKey: text("pdf_companion_object_key"),
    pdfCompanionSha256: text("pdf_companion_sha256"),
    validationStatus: text("validation_status").notNull(),
    validationErrors: text("validation_errors", { mode: "json" }).$type<
      StoredValidationIssue[] | null
    >(),
    createdAt: text("created_at")
      .notNull()
      .default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`),
    createdBy: text("created_by"),
    deletedAt: text("deleted_at"),
  },
  (table) => [
    uniqueIndex("einvoicing_documents_company_code_dir_uq").on(
      table.companyId,
      table.uniqueInvoiceCode,
      table.direction,
    ),
    index("einvoicing_documents_company_status_idx").on(
      table.companyId,
      table.validationStatus,
    ),
    check(
      "einvoicing_documents_direction_enum",
      sql`${table.direction} IN ('OUTBOUND', 'INBOUND')`,
    ),
    check(
      "einvoicing_documents_type_enum",
      sql`${table.documentType} IN ('INVOICE', 'CREDIT_NOTE')`,
    ),
    check(
      "einvoicing_documents_syntax_enum",
      sql`${table.syntax} IN ('UBL_2_1')`,
    ),
    check(
      "einvoicing_documents_validation_status_enum",
      sql`${table.validationStatus} IN ('VALID', 'INVALID')`,
    ),
    check(
      "einvoicing_documents_byte_size_nonnegative",
      sql`${table.byteSize} >= 0`,
    ),
    check("einvoicing_documents_sha256_len", sql`length(${table.sha256}) = 64`),
  ],
);

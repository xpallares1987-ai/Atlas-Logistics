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

/**
 * Transactional idempotent outbox for outbound e-invoicing messages (SPFE / private platform).
 * Uniqueness on (company_id, unique_invoice_code, message_kind) guarantees retries and
 * concurrent enqueues never emit duplicate ISSUE or FAITHFUL_COPY transmissions.
 */
export const einvoicingOutbox = sqliteTable(
  "einvoicing_outbox",
  {
    id: text("id").primaryKey(),
    companyId: text("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "restrict" }),
    documentId: text("document_id")
      .notNull()
      .references(() => einvoicingDocuments.id, { onDelete: "restrict" }),
    /** Orden HAC/1028/2026 art. 6: NIF_EMISOR|SERIE|NUMERO|YYYY-MM-DD */
    uniqueInvoiceCode: text("unique_invoice_code").notNull(),
    /** ISSUE | FAITHFUL_COPY | STATUS_REPORT | PAYMENT_REPORT */
    messageKind: text("message_kind").notNull(),
    /** SPFE | PRIVATE_PLATFORM */
    channel: text("channel").notNull(),
    /** PENDING | SENDING | ACKED | REJECTED | FAILED_PERMANENT */
    status: text("status").notNull(),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(8),
    nextAttemptAt: text("next_attempt_at").notNull(),
    externalMessageId: text("external_message_id"),
    ackPayload: text("ack_payload", { mode: "json" }).$type<Record<
      string,
      unknown
    > | null>(),
    lastError: text("last_error"),
    createdAt: text("created_at")
      .notNull()
      .default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`),
    updatedAt: text("updated_at")
      .notNull()
      .default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`),
  },
  (table) => [
    uniqueIndex("einvoicing_outbox_company_code_kind_uq").on(
      table.companyId,
      table.uniqueInvoiceCode,
      table.messageKind,
    ),
    index("einvoicing_outbox_status_next_idx").on(
      table.status,
      table.nextAttemptAt,
    ),
    index("einvoicing_outbox_company_doc_idx").on(
      table.companyId,
      table.documentId,
    ),
    check(
      "einvoicing_outbox_message_kind_enum",
      sql`${table.messageKind} IN ('ISSUE', 'FAITHFUL_COPY', 'STATUS_REPORT', 'PAYMENT_REPORT')`,
    ),
    check(
      "einvoicing_outbox_channel_enum",
      sql`${table.channel} IN ('SPFE', 'PRIVATE_PLATFORM')`,
    ),
    check(
      "einvoicing_outbox_status_enum",
      sql`${table.status} IN ('PENDING', 'SENDING', 'ACKED', 'REJECTED', 'FAILED_PERMANENT')`,
    ),
    check(
      "einvoicing_outbox_attempts_nonnegative",
      sql`${table.attempts} >= 0`,
    ),
    check(
      "einvoicing_outbox_max_attempts_positive",
      sql`${table.maxAttempts} >= 1`,
    ),
  ],
);

export type EinvoicingDocumentRow = typeof einvoicingDocuments.$inferSelect;
export type EinvoicingOutboxRow = typeof einvoicingOutbox.$inferSelect;

/**
 * Append-only status & payment event log for B2B e-invoices (RD 238/2026, #291).
 * Never mutates historical rows; out-of-order inbound events are stored with
 * applied = false and automatically promoted once their predecessor arrives.
 */
export const einvoicingStatusEvents = sqliteTable(
  "einvoicing_status_events",
  {
    id: text("id").primaryKey(),
    companyId: text("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "restrict" }),
    documentId: text("document_id")
      .notNull()
      .references(() => einvoicingDocuments.id, { onDelete: "restrict" }),
    /** Orden HAC/1028/2026 art. 6: NIF_EMISOR|SERIE|NUMERO|YYYY-MM-DD */
    uniqueInvoiceCode: text("unique_invoice_code").notNull(),
    /** ISSUED | ACCEPTED | REJECTED | DUE_DATE_SET | PAID_IN_FULL */
    eventType: text("event_type").notNull(),
    /** YYYY-MM-DD effective date of the transition. */
    effectiveDate: text("effective_date").notNull(),
    /** Optional YYYY-MM-DD payment due date. */
    dueDate: text("due_date"),
    reason: text("reason"),
    /** MESSAGE | USER | SYSTEM */
    source: text("source").notNull(),
    actorUserId: text("actor_user_id"),
    externalEventId: text("external_event_id"),
    sequenceNo: integer("sequence_no"),
    /** False when an inbound event arrived out of order and awaits its predecessor. */
    applied: integer("applied", { mode: "boolean" }).notNull().default(true),
    createdAt: text("created_at")
      .notNull()
      .default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`),
  },
  (table) => [
    uniqueIndex("einvoicing_status_events_company_ext_id_uq")
      .on(table.companyId, table.externalEventId)
      .where(sql`${table.externalEventId} IS NOT NULL`),
    index("einvoicing_status_events_company_doc_idx").on(
      table.companyId,
      table.documentId,
      table.createdAt,
    ),
    index("einvoicing_status_events_company_code_seq_idx").on(
      table.companyId,
      table.uniqueInvoiceCode,
      table.sequenceNo,
    ),
    check(
      "einvoicing_status_events_type_enum",
      sql`${table.eventType} IN ('ISSUED', 'ACCEPTED', 'REJECTED', 'DUE_DATE_SET', 'PAID_IN_FULL')`,
    ),
    check(
      "einvoicing_status_events_source_enum",
      sql`${table.source} IN ('MESSAGE', 'USER', 'SYSTEM')`,
    ),
    check(
      "einvoicing_status_events_applied_bool",
      sql`${table.applied} IN (0, 1)`,
    ),
  ],
);

export type EinvoicingStatusEventRow =
  typeof einvoicingStatusEvents.$inferSelect;

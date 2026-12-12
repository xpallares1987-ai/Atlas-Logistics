/**
 * @file freight_matching.ts
 * @description Drizzle ORM SQLite schema for Freight Invoice OCR Extractions, Line-Item Normalization,
 * and 3-Way Match Reconciliations (ADR 0045).
 * @module @atlas/db/schema/freight_matching
 * @see {@link docs/adr/0045-freight-invoice-ocr-extraction-and-3way-match-reconciler.md}
 */

import {
  sqliteTable,
  text,
  integer,
  real,
  index,
} from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";
import { documents } from "./support.js";
import { addresses } from "./core.js";
import { shipments } from "./operations.js";

// ============================================================================
// 1. FREIGHT OCR EXTRACTIONS (INVOICE HEADERS)
// ============================================================================

export const freightOcrExtractions = sqliteTable(
  "freight_ocr_extractions",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id").notNull().default("tenant-default"),
    documentId: text("document_id").references(() => documents.id, {
      onDelete: "set null",
    }),
    carrierAddressId: text("carrier_address_id").references(
      () => addresses.id,
      { onDelete: "set null" },
    ),
    carrierName: text("carrier_name").notNull(),
    carrierInvoiceNumber: text("carrier_invoice_number").notNull().unique(),
    invoiceDate: text("invoice_date").notNull(),
    dueDate: text("due_date"),
    invoiceCurrency: text("invoice_currency").notNull().default("EUR"),
    exchangeRateToEur: real("exchange_rate_to_eur").notNull().default(1.0),
    totalInvoiceAmountEur: real("total_invoice_amount_eur")
      .notNull()
      .default(0),
    totalTaxAmountEur: real("total_tax_amount_eur").notNull().default(0),
    shipmentReference: text("shipment_reference"),
    mblReference: text("mbl_reference"),
    rawOcrText: text("raw_ocr_text"),
    extractionConfidence: real("extraction_confidence").notNull().default(0.95),
    extractionStatus: text("extraction_status", {
      enum: [
        "PENDING",
        "PARSED_NORMALIZED",
        "RECONCILED_MATCH",
        "DISCREPANCY_DETECTED",
        "APPROVED_PAYMENT",
        "DISPUTED_REJECTED",
      ],
    })
      .notNull()
      .default("PARSED_NORMALIZED"),
    lineCount: integer("line_count").notNull().default(0),
    discrepancyCount: integer("discrepancy_count").notNull().default(0),
    notes: text("notes"),
    createdAt: text("created_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("idx_freight_ocr_tenant_status").on(
      table.tenantId,
      table.extractionStatus,
    ),
    index("idx_freight_ocr_carrier_invoice").on(table.carrierInvoiceNumber),
    index("idx_freight_ocr_shipment_ref").on(table.shipmentReference),
  ],
);

// ============================================================================
// 2. FREIGHT INVOICE ITEMIZED LINES
// ============================================================================

export const freightInvoiceLines = sqliteTable(
  "freight_invoice_lines",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id").notNull().default("tenant-default"),
    extractionId: text("extraction_id")
      .notNull()
      .references(() => freightOcrExtractions.id, { onDelete: "cascade" }),
    lineIndex: integer("line_index").notNull(),
    chargeCode: text("charge_code", {
      enum: [
        "BAS_FREIGHT",
        "BAF_FUEL",
        "CAF_CURRENCY",
        "THC_ORIGIN",
        "THC_DESTINATION",
        "DEMURRAGE",
        "DETENTION",
        "SECURITY_ISPS",
        "CUSTOMS_CLEARANCE",
        "DOCUMENTATION_FEE",
        "STORAGE_PORT",
        "MISCELLANEOUS",
      ],
    }).notNull(),
    chargeDescription: text("charge_description").notNull(),
    billedAmount: real("billed_amount").notNull(),
    billedCurrency: text("billed_currency").notNull().default("EUR"),
    exchangeRateToEur: real("exchange_rate_to_eur").notNull().default(1.0),
    billedAmountEur: real("billed_amount_eur").notNull(),
    containerNumber: text("container_number"),
    hblNumber: text("hbl_number"),
    mblNumber: text("mbl_number"),
    expectedAmountEur: real("expected_amount_eur").default(0),
    varianceAmountEur: real("variance_amount_eur").default(0),
    matchingStatus: text("matching_status", {
      enum: [
        "MATCH_EXACT",
        "MATCH_WITHIN_TOLERANCE",
        "RATE_DISCREPANCY",
        "UNEXPECTED_CHARGE",
        "CONTAINER_MISMATCH",
      ],
    })
      .notNull()
      .default("MATCH_EXACT"),
    notes: text("notes"),
    createdAt: text("created_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("idx_freight_lines_extraction").on(table.extractionId),
    index("idx_freight_lines_charge_code").on(table.chargeCode),
    index("idx_freight_lines_container").on(table.containerNumber),
  ],
);

// ============================================================================
// 3. 3-WAY MATCH RECONCILIATION AUDITS
// ============================================================================

export const threeWayMatchAudits = sqliteTable(
  "three_way_match_audits",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id").notNull().default("tenant-default"),
    extractionId: text("extraction_id")
      .notNull()
      .references(() => freightOcrExtractions.id, { onDelete: "cascade" }),
    shipmentId: text("shipment_id").references(() => shipments.id, {
      onDelete: "set null",
    }),
    quoteId: text("quote_id"),
    /** ADR 0083 correlation to linked AP invoice (one-way FK lives on invoices.source_extraction_id). */
    apInvoiceId: text("ap_invoice_id"),
    carrierInvoiceTotalEur: real("carrier_invoice_total_eur").notNull(),
    expectedTotalEur: real("expected_total_eur").notNull(),
    netVarianceEur: real("net_variance_eur").notNull(),
    toleranceThresholdEur: real("tolerance_threshold_eur")
      .notNull()
      .default(25.0),
    tolerancePercent: real("tolerance_percent").notNull().default(2.0),
    variancePercent: real("variance_percent").notNull().default(0.0),
    toleranceExceeded: integer("tolerance_exceeded", { mode: "boolean" })
      .notNull()
      .default(false),
    auditVerdict: text("audit_verdict", {
      enum: ["APPROVED_AUTO", "APPROVED_MANUAL", "DISPUTED_REJECTED"],
    }).notNull(),
    auditedBy: text("audited_by").notNull().default("SYSTEM_3WAY_ENGINE"),
    auditedAt: text("audited_at").notNull(),
    disputeReason: text("dispute_reason"),
    blockingExceptionId: text("blocking_exception_id"),
    disputeDraftJson: text("dispute_draft_json"),
    createdAt: text("created_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("idx_3way_audits_extraction").on(table.extractionId),
    index("idx_3way_audits_shipment").on(table.shipmentId),
    index("idx_3way_audits_verdict").on(table.auditVerdict),
    index("idx_3way_audits_ap_invoice").on(table.apInvoiceId),
  ],
);

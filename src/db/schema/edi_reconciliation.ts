/**
 * @file edi_reconciliation.ts
 * @description Drizzle ORM SQLite schema for B2B EDI 310/315/214 carrier status events,
 * freight invoices, itemized line charges, and automated discrepancy reconciliation.
 * @module @atlas/db/schema/edi_reconciliation
 * @see {@link docs/adr/0058-b2b-edi-310-315-214-gateway-and-discrepancy-reconciliation.md}
 */

import {
  sqliteTable,
  text,
  integer,
  real,
  index,
} from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";
import { shipments } from "./operations.js";
import { companies } from "./core.js";

// ============================================================================
// 1. EDI STATUS MILESTONES (315 OCEAN & 214 MOTOR STATUS EVENTS)
// ============================================================================

export const ediStatusMilestones = sqliteTable(
  "edi_status_milestones",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id").notNull().default("tenant-default"),
    shipmentId: text("shipment_id").references(() => shipments.id, {
      onDelete: "set null",
    }),
    bookingReference: text("booking_reference").notNull(),
    containerNumber: text("container_number"),
    carrierScac: text("carrier_scac").notNull(),
    transactionSet: text("transaction_set", {
      enum: ["315_OCEAN", "214_MOTOR"],
    }).notNull(),
    statusCode: text("status_code").notNull(), // e.g. 'VA' (Vessel Arrival), 'VD' (Vessel Departure), 'X3' (Arrived at Terminal)
    milestoneName: text("milestone_name").notNull(),
    eventTimestamp: text("event_timestamp").notNull(), // ISO-8601
    sequenceIndex: integer("sequence_index").notNull().default(0),
    isChronologicallyValid: integer("is_chronologically_valid", {
      mode: "boolean",
    })
      .notNull()
      .default(true),
    locationUnlocode: text("location_unlocode"),
    locationCity: text("location_city"),
    locationState: text("location_state"),
    locationCountry: text("location_country"),
    vesselName: text("vessel_name"),
    voyageNumber: text("voyage_number"),
    latitude: real("latitude"),
    longitude: real("longitude"),
    isException: integer("is_exception", { mode: "boolean" })
      .notNull()
      .default(false),
    exceptionReason: text("exception_reason"),
    rawEdiSegment: text("raw_edi_segment"),
    createdAt: text("created_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("idx_edi_milestones_shipment").on(table.shipmentId),
    index("idx_edi_milestones_booking").on(
      table.tenantId,
      table.bookingReference,
    ),
    index("idx_edi_milestones_container").on(table.containerNumber),
    index("idx_edi_milestones_carrier").on(table.carrierScac),
    index("idx_edi_milestones_timestamp").on(table.eventTimestamp),
  ],
);

// ============================================================================
// 2. EDI CARRIER INVOICES (310 OCEAN FREIGHT & 210 MOTOR FREIGHT INVOICES)
// ============================================================================

export const ediCarrierInvoices = sqliteTable(
  "edi_carrier_invoices",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id").notNull().default("tenant-default"),
    carrierId: text("carrier_id").references(() => companies.id, {
      onDelete: "set null",
    }),
    carrierScac: text("carrier_scac").notNull(),
    invoiceNumber: text("invoice_number").notNull().unique(),
    transactionSet: text("transaction_set", {
      enum: ["310_OCEAN_FREIGHT", "210_MOTOR_FREIGHT"],
    }).notNull(),
    invoiceDate: text("invoice_date").notNull(),
    dueDate: text("due_date"),
    bookingReference: text("booking_reference").notNull(),
    billOfLadingNumber: text("bill_of_lading_number"),
    currency: text("currency").notNull().default("USD"),
    exchangeRateToBase: real("exchange_rate_to_base").notNull().default(1.0),
    totalBilledAmount: text("total_billed_amount").notNull(), // Fixed-point string (e.g. "3250.0000")
    totalExpectedAmount: text("total_expected_amount"), // Contract rate snapshot
    netVarianceAmount: text("net_variance_amount"),
    reconciliationStatus: text("reconciliation_status", {
      enum: [
        "PENDING_AUDIT",
        "AUTO_APPROVED",
        "DISCREPANCY_FLAGGED",
        "MANUALLY_APPROVED",
        "DISPUTED",
        "REJECTED",
      ],
    })
      .notNull()
      .default("PENDING_AUDIT"),
    paymentTerms: text("payment_terms"),
    notes: text("notes"),
    createdAt: text("created_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("idx_edi_invoices_carrier").on(table.tenantId, table.carrierScac),
    index("idx_edi_invoices_booking").on(table.bookingReference),
    index("idx_edi_invoices_status").on(table.reconciliationStatus),
    index("idx_edi_invoices_date").on(table.invoiceDate),
  ],
);

// ============================================================================
// 3. EDI CARRIER INVOICE LINES (ITEMIZED CHARGE BREAKDOWN - L1 SEGMENTS)
// ============================================================================

export const ediCarrierInvoiceLines = sqliteTable(
  "edi_carrier_invoice_lines",
  {
    id: text("id").primaryKey(),
    invoiceId: text("invoice_id")
      .notNull()
      .references(() => ediCarrierInvoices.id, { onDelete: "cascade" }),
    lineNumber: integer("line_number").notNull(),
    chargeCode: text("charge_code").notNull(), // Raw X12 code, e.g. '400' (Ocean Freight), '405' (BAF), '370' (THC)
    canonicalChargeCategory: text("canonical_charge_category", {
      enum: [
        "OCEAN_BASIC_FREIGHT",
        "BUNKER_ADJUSTMENT_FACTOR",
        "TERMINAL_HANDLING_ORIGIN",
        "TERMINAL_HANDLING_DEST",
        "SECURITY_CHARGE",
        "PEAK_SEASON_SURCHARGE",
        "CHASSIS_USAGE_SPLIT",
        "DEMURRAGE_DETENTION",
        "DOCUMENTATION_FEE",
        "CUSTOMS_CLEARANCE",
        "INLAND_HAULAGE",
        "MISCELLANEOUS_ACCESSORIAL",
      ],
    }).notNull(),
    description: text("description").notNull(),
    containerNumber: text("container_number"),
    rateAmount: text("rate_amount").notNull(),
    billedAmount: text("billed_amount").notNull(),
    contractedExpectedAmount: text("contracted_expected_amount"),
    varianceAmount: text("variance_amount"),
    isUnexpectedCharge: integer("is_unexpected_charge", { mode: "boolean" })
      .notNull()
      .default(false),
    createdAt: text("created_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("idx_edi_inv_lines_invoice").on(table.invoiceId),
    index("idx_edi_inv_lines_category").on(table.canonicalChargeCategory),
    index("idx_edi_inv_lines_container").on(table.containerNumber),
  ],
);

// ============================================================================
// 4. EDI CHARGE DISCREPANCIES (AUDIT VARIANCE & DISPUTE LEDGER)
// ============================================================================

export const ediChargeDiscrepancies = sqliteTable(
  "edi_charge_discrepancies",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id").notNull().default("tenant-default"),
    invoiceId: text("invoice_id")
      .notNull()
      .references(() => ediCarrierInvoices.id, { onDelete: "cascade" }),
    lineId: text("line_id").references(() => ediCarrierInvoiceLines.id, {
      onDelete: "set null",
    }),
    carrierScac: text("carrier_scac").notNull(),
    bookingReference: text("booking_reference").notNull(),
    discrepancyType: text("discrepancy_type", {
      enum: [
        "BASE_RATE_OVERCHARGE",
        "UNAUTHORIZED_BAF_HIKE",
        "NON_CONTRACTED_ACCESSORIAL",
        "INCORRECT_CONTAINER_COUNT",
        "PREMATURE_DEMURRAGE_ASSESSMENT",
        "CURRENCY_EXCHANGE_DISPARITY",
      ],
    }).notNull(),
    billedAmount: text("billed_amount").notNull(),
    expectedAmount: text("expected_amount").notNull(),
    varianceAmount: text("variance_amount").notNull(),
    variancePercentage: real("variance_percentage").notNull(),
    disputeStatus: text("dispute_status", {
      enum: [
        "OPEN",
        "PROTEST_TRANSMITTED",
        "CARRIER_CREDIT_ISSUED",
        "ACCEPTED_WITH_CONCESSION",
        "REJECTED_FINAL",
      ],
    })
      .notNull()
      .default("OPEN"),
    disputeNoticeReference: text("dispute_notice_reference"),
    resolutionNotes: text("resolution_notes"),
    resolvedAt: text("resolved_at"),
    createdAt: text("created_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("idx_edi_discrepancies_invoice").on(table.invoiceId),
    index("idx_edi_discrepancies_carrier").on(
      table.tenantId,
      table.carrierScac,
    ),
    index("idx_edi_discrepancies_booking").on(table.bookingReference),
    index("idx_edi_discrepancies_status").on(table.disputeStatus),
  ],
);

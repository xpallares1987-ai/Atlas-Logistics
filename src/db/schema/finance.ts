import {
  sqliteTable,
  text,
  integer,
  real,
  check,
  index,
} from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";
import { commonAuditFields } from "./_common.js";
import { shipments } from "./operations.js";
import { companies, users, addresses } from "./core.js";
import { freightOcrExtractions } from "./freight_matching.js";

export const invoices = sqliteTable(
  "invoices",
  {
    id: text("id").primaryKey(),
    invoiceNumber: text("invoiceNumber").notNull().unique(),
    type: text("type").notNull().default("AR"), // AR, AP, CN, DN
    shipmentId: text("shipment_id").references(() => shipments.id),
    companyId: text("company_id")
      .notNull()
      .references(() => companies.id),
    /** Integer cents (minor units of `currency`). */
    amountCents: integer("amount_cents").notNull(),
    taxAmountCents: integer("tax_amount_cents").default(0),
    taxRate: real("tax_rate").default(0),
    currency: text("currency").notNull(),
    status: text("status").notNull(), // DRAFT, ISSUED, PARTIAL, PAID, OVERDUE
    dueDate: integer("due_date", { mode: "timestamp" }),
    paidDate: integer("paid_date", { mode: "timestamp" }),
    /** ADR 0083 Procure-to-Pay (AP) matching & approval lifecycle state. */
    matchStatus: text("match_status"), // UNMATCHED | MATCHED_PENDING_APPROVAL | VARIANCE_DISPUTED | APPROVED_FOR_PAYMENT | PAID
    sourceExtractionId: text("source_extraction_id").references(
      () => freightOcrExtractions.id,
      { onDelete: "set null" },
    ),
    expectedAccrualCents: integer("expected_accrual_cents"),
    varianceCents: integer("variance_cents"),
    approvedByUserId: text("approved_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    approvedAt: integer("approved_at", { mode: "timestamp" }),
    payoutTransmissionId: text("payout_transmission_id"),
    createdBy: text("created_by").references(() => users.id),
    updatedBy: text("updated_by").references(() => users.id),
    ...commonAuditFields,
  },
  (table) => ({
    amountCheck: check("invoices_amount_check", sql`${table.amountCents} >= 0`),
    taxCheck: check("invoices_tax_check", sql`${table.taxAmountCents} >= 0`),
    typeCreatedAtIdx: index("idx_invoices_type_created_at").on(
      table.type,
      table.createdAt,
    ),
    shipmentTypeIdx: index("idx_invoices_shipment_type").on(
      table.shipmentId,
      table.type,
    ),
    matchStatusIdx: index("idx_invoices_match_status").on(table.matchStatus),
    sourceExtractionIdx: index("idx_invoices_source_extraction").on(
      table.sourceExtractionId,
    ),
  }),
);

export const invoiceItems = sqliteTable(
  "invoice_items",
  {
    id: text("id").primaryKey(),
    invoiceId: text("invoice_id")
      .notNull()
      .references(() => invoices.id),
    description: text("description").notNull(),
    quantity: real("quantity").notNull(),
    /** Integer cents. */
    unitPriceCents: integer("unit_price_cents").notNull(),
    totalCents: integer("total_cents").notNull(),
    ...commonAuditFields,
  },
  (table) => ({
    qtyCheck: check("invoice_items_qty_check", sql`${table.quantity} > 0`),
    priceCheck: check(
      "invoice_items_price_check",
      sql`${table.unitPriceCents} >= 0`,
    ),
  }),
);

export const payments = sqliteTable(
  "payments",
  {
    id: text("id").primaryKey(),
    invoiceId: text("invoice_id")
      .notNull()
      .references(() => invoices.id),
    amount: real("amount").notNull(),
    /** ADR 0085 integer minor units (cents) for exact AR/AP reconciliation. */
    amountCents: integer("amount_cents"),
    paymentDate: integer("payment_date", { mode: "timestamp" }).notNull(),
    reference: text("reference"),
    /** ADR 0085 ISO 20022 camt.053 / pacs.008 CRDT reference. */
    iso20022Ref: text("iso20022_ref"),
    reconciliationStatus: text("reconciliation_status", {
      enum: ["PENDING", "APPLIED", "REVERSED"],
    })
      .notNull()
      .default("APPLIED"),
    ...commonAuditFields,
  },
  (table) => ({
    amountCheck: check("payments_amount_check", sql`${table.amount} >= 0`),
    invoiceIdIdx: index("idx_payments_invoice_id").on(table.invoiceId),
    iso20022RefIdx: index("idx_payments_iso20022_ref").on(table.iso20022Ref),
  }),
);

/**
 * ADR 0085: Persistent AR Dunning Escalation Ledger (L1 15d, L2 30d, L3 60d).
 */
export const arDunningNotices = sqliteTable(
  "ar_dunning_notices",
  {
    id: text("id").primaryKey(),
    invoiceId: text("invoice_id")
      .notNull()
      .references(() => invoices.id, { onDelete: "cascade" }),
    companyId: text("company_id")
      .notNull()
      .references(() => companies.id),
    dunningLevel: integer("dunning_level").notNull(),
    overdueDays: integer("overdue_days").notNull(),
    outstandingCents: integer("outstanding_cents").notNull(),
    currency: text("currency").notNull(),
    status: text("status", {
      enum: ["SENT", "ACKNOWLEDGED", "RESOLVED", "CANCELLED"],
    })
      .notNull()
      .default("SENT"),
    sentAt: integer("sent_at", { mode: "timestamp" }).notNull(),
    createdBy: text("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    ...commonAuditFields,
  },
  (table) => ({
    levelCheck: check(
      "ar_dunning_level_check",
      sql`${table.dunningLevel} >= 1 AND ${table.dunningLevel} <= 3`,
    ),
    outstandingCheck: check(
      "ar_dunning_outstanding_check",
      sql`${table.outstandingCents} >= 0`,
    ),
    invoiceLevelIdx: index("idx_ar_dunning_invoice_level").on(
      table.invoiceId,
      table.dunningLevel,
    ),
    companyStatusIdx: index("idx_ar_dunning_company_status").on(
      table.companyId,
      table.status,
    ),
  }),
);

export const exchangeRates = sqliteTable("exchange_rates", {
  id: text("id").primaryKey(),
  baseCurrency: text("base_currency").notNull(),
  targetCurrency: text("target_currency").notNull(),
  rate: real("rate").notNull(),
  date: integer("date", { mode: "timestamp" }).notNull(),
});

export const costs = sqliteTable(
  "costs",
  {
    id: text("id").primaryKey(),
    shipmentId: text("shipment_id")
      .notNull()
      .references(() => shipments.id),
    vendorId: text("vendor_id").references(() => addresses.id),
    amount: real("amount").notNull(),
    currency: text("currency").notNull(),
    description: text("description"),
    /** ADR 0083 operational cost categorization & idempotent source correlation (D&D, WMS/CFS, Freight). */
    costCategory: text("cost_category"), // FREIGHT_BUY | DEMURRAGE | DETENTION | WMS_STORAGE | CFS_HANDLING | CUSTOMS_DISBURSEMENT | OTHER
    sourceType: text("source_type"), // QUOTE_ACCRUAL | DEMURRAGE_ALERT | WMS_CFS | MANUAL | CONSOLIDATION_PRORATE
    sourceEntityId: text("source_entity_id"),
    reconciledApInvoiceId: text("reconciled_ap_invoice_id").references(
      () => invoices.id,
      { onDelete: "set null" },
    ),
    ...commonAuditFields,
  },
  (table) => ({
    amountCheck: check("costs_amount_check", sql`${table.amount} >= 0`),
    shipmentCategoryIdx: index("idx_costs_shipment_category").on(
      table.shipmentId,
      table.costCategory,
    ),
    sourceEntityIdx: index("idx_costs_source_entity").on(
      table.sourceType,
      table.sourceEntityId,
    ),
    reconciledApIdx: index("idx_costs_reconciled_ap_invoice").on(
      table.reconciledApInvoiceId,
    ),
  }),
);

export const revenues = sqliteTable(
  "revenues",
  {
    id: text("id").primaryKey(),
    shipmentId: text("shipment_id")
      .notNull()
      .references(() => shipments.id),
    amount: real("amount").notNull(),
    currency: text("currency").notNull(),
    description: text("description"),
    ...commonAuditFields,
  },
  (table) => ({
    amountCheck: check("revenues_amount_check", sql`${table.amount} >= 0`),
  }),
);

export const agentSettlements = sqliteTable("agent_settlements", {
  id: text("id").primaryKey(),
  statementNumber: text("statement_number").notNull().unique(),
  agentId: text("agent_id")
    .notNull()
    .references(() => companies.id),
  periodStart: integer("period_start", { mode: "timestamp" }).notNull(),
  periodEnd: integer("period_end", { mode: "timestamp" }).notNull(),
  /** Integer cents. */
  netBalanceCents: integer("net_balance_cents").notNull(),
  currency: text("currency").notNull().default("USD"),
  status: text("status").notNull().default("Pending"), // Pending, Paid
  ...commonAuditFields,
});

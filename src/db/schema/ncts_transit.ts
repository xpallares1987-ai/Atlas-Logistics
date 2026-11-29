/**
 * @file ncts_transit.ts
 * @description Drizzle ORM SQLite schema for EU NCTS Phase 5 Transit Operations, Common Transit Convention (T1/T2), and Electronic Message Transmissions.
 * @module @atlas/db/schema/ncts_transit
 * @see {@link docs/adr/0044-ncts-phase-5-transit-gateway-and-guarantee-ledger.md}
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
import { customsClearances } from "./customs_brokerage.js";
import { customsGuarantees } from "./customs_warehouse.js";

// ============================================================================
// 1. NCTS PHASE 5 TRANSIT OPERATIONS (T1 / T2)
// ============================================================================

export const nctsTransitOperations = sqliteTable(
  "ncts_transit_operations",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id").notNull().default("tenant-default"),
    shipmentId: text("shipment_id")
      .notNull()
      .references(() => shipments.id, { onDelete: "cascade" }),
    clearanceId: text("clearance_id").references(() => customsClearances.id, {
      onDelete: "set null",
    }),
    lrn: text("lrn").notNull().unique(), // Local Reference Number
    mrn: text("mrn"), // 18-character official Movement Reference Number
    declarationType: text("declaration_type", {
      enum: ["T1", "T2", "T2F", "TIR"],
    })
      .notNull()
      .default("T1"),
    transitStatus: text("transit_status", {
      enum: [
        "DRAFT",
        "SUBMITTED",
        "RELEASED_FOR_TRANSIT",
        "ARRIVED_AT_DESTINATION",
        "UNDER_INSPECTION",
        "DISCHARGED_COMPLETED",
        "REJECTED",
      ],
    })
      .notNull()
      .default("DRAFT"),
    customsOfficeOfDeparture: text("customs_office_of_departure").notNull(), // e.g. ES000801 (Barcelona Port)
    customsOfficeOfDestination: text("customs_office_of_destination").notNull(), // e.g. FR000240 (Paris CDG)
    guaranteeReferenceNumber: text("guarantee_reference_number").references(
      () => customsGuarantees.id,
      { onDelete: "set null" },
    ),
    guaranteeAmountEur: real("guarantee_amount_eur").notNull().default(0),
    holderOfTransitEori: text("holder_of_transit_eori").notNull(),
    holderOfTransitName: text("holder_of_transit_name").notNull(),
    consigneeEori: text("consignee_eori"),
    consigneeName: text("consignee_name"),
    carrierEori: text("carrier_eori"),
    carrierName: text("carrier_name"),
    totalGrossMassKg: real("total_gross_mass_kg").notNull().default(0),
    totalNetMassKg: real("total_net_mass_kg").notNull().default(0),
    numberOfPackages: integer("numberOfPackages").notNull().default(1),
    containerNumber: text("container_number"),
    sealNumber: text("seal_number"),
    securityLevel: text("security_level", {
      enum: ["NO_SECURITY", "SAFETY_SECURITY_ENS", "COMBINED"],
    })
      .notNull()
      .default("NO_SECURITY"),
    departureDate: text("departure_date"),
    expectedArrivalDate: text("expected_arrival_date"),
    actualArrivalDate: text("actual_arrival_date"),
    dischargeDate: text("discharge_date"),
    tadPdfPath: text("tad_pdf_path"),
    notes: text("notes"),
    createdAt: text("created_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("idx_ncts_transit_tenant_status").on(
      table.tenantId,
      table.transitStatus,
    ),
    index("idx_ncts_transit_shipment").on(table.shipmentId),
    index("idx_ncts_transit_lrn").on(table.lrn),
    index("idx_ncts_transit_mrn").on(table.mrn),
    index("idx_ncts_transit_guarantee").on(table.guaranteeReferenceNumber),
  ],
);

// ============================================================================
// 2. NCTS MESSAGE TRANSMISSIONS AUDIT LEDGER (CC015C, CC029C, CC007A, CC025A)
// ============================================================================

export const nctsMessageTransmissions = sqliteTable(
  "ncts_message_transmissions",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id").notNull().default("tenant-default"),
    transitOperationId: text("transit_operation_id")
      .notNull()
      .references(() => nctsTransitOperations.id, { onDelete: "cascade" }),
    messageType: text("message_type", {
      enum: [
        "CC015C_DECLARATION",
        "CC029C_RELEASE",
        "CC007A_ARRIVAL",
        "CC043C_UNLOADING_PERMIT",
        "CC025A_DISCHARGE",
        "CC056C_REJECTION",
      ],
    }).notNull(),
    direction: text("direction", {
      enum: ["OUTBOUND", "INBOUND"],
    }).notNull(),
    messagePayload: text("message_payload").notNull(), // Canonical XML string
    payloadSha256: text("payload_sha256").notNull(),
    rawResponseXml: text("raw_response_xml"),
    httpStatus: integer("http_status").default(200),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    sentAt: text("sent_at"),
    receivedAt: text("received_at"),
    createdAt: text("created_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("idx_ncts_msgs_transit_op").on(table.transitOperationId),
    index("idx_ncts_msgs_type").on(table.messageType),
    index("idx_ncts_msgs_sha").on(table.payloadSha256),
  ],
);

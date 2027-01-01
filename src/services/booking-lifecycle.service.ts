/**
 * @file booking-lifecycle.service.ts
 * @description End-to-end ocean and multimodal booking lifecycle service orchestrator and CRUD entry points.
 * @module @atlas/api/services/booking-lifecycle
 * @see {@link docs/adr/0014-rate-comparer-port-drayage-booking-dispatch.md}
 */

import crypto from "crypto";
import { v4 as uuidv4 } from "uuid";
import { db } from "../db/index.js";
import {
  bookings,
  shipments,
  customsDeclarations,
} from "../db/schema/operations.js";
import { shipmentEventLogs } from "../db/schema/audit.js";
import { documents } from "../db/schema/support.js";
import { companies } from "../db/schema/core.js";
import { eq, desc, or } from "drizzle-orm";
import { bookingVisibleToCompany } from "../lib/tenancy/linked-bookings.js";
import { ensureOperationsSeedData } from "../routes/operations/seed-data.js";
import type {
  BlPartiesBoxesSnapshot,
  BlPartiesSnapshotInput,
  BookingCargoDetails,
  BookingCommodityItem,
  ConfirmBookingInput,
  CreateBookingInput,
  DrayageQuotePayload,
  MaterializedCustomsDeclarationSummary,
  MaterializedDrayageOrderSummary,
  ShipmentEventLogRow,
} from "./booking-lifecycle/types.js";
import {
  formatBookingRecord,
  parseCargoDetails,
  resolveBlPartiesSnapshot,
} from "./booking-lifecycle/parties.js";
import { confirmBookingToShipment } from "./booking-lifecycle/confirm.js";

export type {
  BlPartiesBoxesSnapshot,
  BlPartiesSnapshotInput,
  BookingCargoDetails,
  BookingCommodityItem,
  ConfirmBookingInput,
  CreateBookingInput,
  DrayageQuotePayload,
  MaterializedCustomsDeclarationSummary,
  MaterializedDrayageOrderSummary,
};
export {
  formatBookingRecord,
  resolveBlPartiesSnapshot,
  confirmBookingToShipment,
};

export async function createBookingRequest(input: CreateBookingInput) {
  await ensureOperationsSeedData();

  const now = new Date();
  const yyyymm = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}`;
  const randomSuffix = crypto.randomInt(1000, 10000);
  const id = `bkg_${uuidv4().substring(0, 8)}`;
  const referenceNumber =
    input.referenceNumber ||
    input.bookingReference ||
    `BKG-${yyyymm}-${randomSuffix}`;

  const customerId = input.customerId || "c-1";

  // Ensure customer exists in companies
  const existingCustomer = await db
    .select({ id: companies.id })
    .from(companies)
    .where(eq(companies.id, customerId))
    .limit(1);

  if (existingCustomer.length === 0) {
    await db
      .insert(companies)
      .values({
        id: customerId,
        name: input.customerName || customerId,
        taxId: "ESA00000000",
      })
      .onConflictDoNothing();
  }

  const weightKg =
    Number(input.weight) ||
    (input.commodities?.[0]?.grossWeightKg
      ? Number(input.commodities[0].grossWeightKg)
      : 12000);

  const commodityDesc =
    input.commodity ||
    input.commodities?.[0]?.description ||
    "General Merchandising Cargo";

  const cargoDetailsObj = {
    carrier: input.carrier || "Maersk",
    commodity: commodityDesc,
    weightKg,
    poNumber: input.poNumber || "",
    incoterm: input.incoterm || "FOB",
    rateAmount: Number(input.rateAmount ?? 2450),
    currency: input.currency || "USD",
    transitDays: Number(input.transitDays ?? 25),
    customerName: input.customerName || "Demo Customer Ltd",
    consigneeName: input.consigneeName || "Continental Distribution Hub",
    commodities: input.commodities || [
      { description: commodityDesc, grossWeightKg: weightKg },
    ],
    drayageQuote: input.drayageQuote || null,
    haulierAddressId: input.haulierAddressId || null,
    drayageDestinationAddressId:
      input.drayageDestinationAddressId ||
      input.drayageQuote?.destinationAddressId ||
      null,
  };

  const estDep = input.estimatedDeparture
    ? new Date(input.estimatedDeparture)
    : new Date(Date.now() + 5 * 24 * 60 * 60 * 1000);

  let blSnapshot = input.blPartiesSnapshot || null;
  if (!blSnapshot && (input.shipperAddressId || input.consigneeAddressId)) {
    blSnapshot = await resolveBlPartiesSnapshot({
      shipperAddressId: input.shipperAddressId,
      consigneeAddressId: input.consigneeAddressId,
      notifyAddressId: input.notifyAddressId,
      dischargeAgentAddressId: input.dischargeAgentAddressId,
      isToOrder: input.isToOrder,
      orderOf: input.orderOf,
      fallbackShipperName: input.customerName,
      fallbackConsigneeName: input.consigneeName,
    });
  }

  const inserted = await db
    .insert(bookings)
    .values({
      id,
      referenceNumber,
      customerId,
      quoteId: input.quoteId || null,
      status: input.status || "PENDING",
      origin: input.origin || "CNSHA",
      destination: input.destination || "ESBCN",
      serviceType: input.serviceType || "FCL",
      equipment: input.equipment || "40HC",
      vessel:
        input.vessel || `${(input.carrier || "ATLAS").toUpperCase()} HORIZON`,
      voyage: input.voyage || "2610W",
      cargoDetails: JSON.stringify(cargoDetailsObj),
      estimatedDeparture: estDep,
      shipperAddressId: input.shipperAddressId || null,
      consigneeAddressId: input.consigneeAddressId || null,
      notifyAddressId: input.notifyAddressId || null,
      dischargeAgentAddressId: input.dischargeAgentAddressId || null,
      isToOrder: !!input.isToOrder,
      orderOf: input.orderOf || null,
      blPartiesSnapshot: blSnapshot ? JSON.stringify(blSnapshot) : null,
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  return formatBookingRecord(inserted[0]);
}

export async function listBookings(filters?: {
  status?: string;
  customerId?: string;
  /** Company whose own bookings and file-linked bookings are returned. */
  visibleToCompany?: string;
  limit?: number;
}) {
  await ensureOperationsSeedData();
  const limit = filters?.limit || 100;
  const scope = filters?.visibleToCompany
    ? bookingVisibleToCompany(filters.visibleToCompany)
    : undefined;
  const rows = await db
    .select()
    .from(bookings)
    .where(scope)
    .orderBy(desc(bookings.createdAt))
    .limit(limit);

  let formatted = rows.map(formatBookingRecord);

  if (filters?.status) {
    const target = filters.status.toUpperCase();
    formatted = formatted.filter(
      (b) => (b.status || "").toUpperCase() === target,
    );
  }
  if (filters?.customerId) {
    formatted = formatted.filter((b) => b.customerId === filters.customerId);
  }

  return formatted;
}

export async function getBookingById(idOrRef: string) {
  await ensureOperationsSeedData();
  const rows = await db
    .select()
    .from(bookings)
    .where(or(eq(bookings.id, idOrRef), eq(bookings.referenceNumber, idOrRef)))
    .limit(1);

  if (rows.length === 0) return null;
  const formatted = formatBookingRecord(rows[0]);

  let linkedShipment = null;
  let linkedEvents: ShipmentEventLogRow[] = [];
  let linkedDocument = null;

  if (formatted.shipmentId) {
    const shp = await db
      .select()
      .from(shipments)
      .where(eq(shipments.id, formatted.shipmentId))
      .limit(1);
    linkedShipment = shp[0] || null;

    linkedEvents = await db
      .select()
      .from(shipmentEventLogs)
      .where(eq(shipmentEventLogs.shipmentId, formatted.shipmentId));

    const docs = await db
      .select()
      .from(documents)
      .where(eq(documents.shipmentId, formatted.shipmentId));
    linkedDocument = docs[0] || null;
  }

  return {
    ...formatted,
    shipment: linkedShipment,
    events: linkedEvents,
    blDocument: linkedDocument,
  };
}

export async function cancelBookingRequest(idOrRef: string, reason?: string) {
  const existing = await db
    .select()
    .from(bookings)
    .where(or(eq(bookings.id, idOrRef), eq(bookings.referenceNumber, idOrRef)))
    .limit(1);

  if (existing.length === 0) {
    throw new Error(`Booking '${idOrRef}' not found`);
  }

  const bkg = existing[0];
  const details = parseCargoDetails(bkg.cargoDetails);
  const updatedDetails = {
    ...details,
    cancelReason: reason || "Cancelled by operator",
    cancelledAt: new Date().toISOString(),
  };

  const updated = await db
    .update(bookings)
    .set({
      status: "CANCELLED",
      cargoDetails: JSON.stringify(updatedDetails),
      updatedAt: new Date(),
    })
    .where(eq(bookings.id, bkg.id))
    .returning();

  return formatBookingRecord(updated[0]);
}

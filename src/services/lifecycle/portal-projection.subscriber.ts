/**
 * @file portal-projection.subscriber.ts
 * @description Idempotent TransactionalOutboxBus projector that synchronizes sanitized
 * Customer & Vendor portal projections (`portal_po_projections`) on operational lifecycle
 * events, plus a canonical Zero-Leak alert sanitizer shared with `/api/tracking/my-shipments`
 * (ADR 0035, ADR 0082 §6).
 * @module @atlas/services/lifecycle/portal-projection-subscriber
 * @see {@link docs/adr/0035-b2b-customer-and-vendor-portal-architecture.md}
 * @see {@link docs/adr/0082-unified-operational-cohesion-event-backbone.md}
 */

import { eq, inArray } from "drizzle-orm";
import { db } from "../../db/index.js";
import { bookings } from "../../db/schema/operations.js";
import { poLineItems, purchaseOrders } from "../../db/schema/po.js";
import { outboxBus } from "../../scm/kernel/outbox-bus.js";
import type { DomainEventEnvelope } from "../../scm/kernel/primitives.js";
import { syncPoProjection } from "../portal-vendor.service.js";
import { logger } from "../../config/logger.js";

// ============================================================================
// 1. CONSTANTS & ZERO-LEAK ALLOWLIST SANITIZER
// ============================================================================

export const PORTAL_PROJECTION_CONSUMER = "portal-projection-sync-subscriber";

export const PORTAL_PROJECTION_EVENT_TYPES = [
  "booking.confirmed",
  "shipment.milestone.recorded",
  "customs.status.changed",
  "exception.opened",
  "exception.resolved",
  "exception.mitigation_approved",
  "shipment.delivered_pod",
  "demurrage.accrued",
  "demurrage.dispute_opened",
  "warehouse.cargo_received",
  "warehouse.cfs_stuffed",
  "carrier.milestone.ingested",
  "shipment.eta_slipped",
] as const;

/**
 * Strictly whitelisted customer-safe alert projection.
 * NEVER exposes internal buy rates, AP vendor costs, profit margins, financial risk
 * estimates, internal assignees, or internal root-cause/resolution notes.
 */
export interface SanitizedCustomerPortalAlert {
  id: string;
  category: string;
  severity: string;
  status: string;
  customerMessage: string;
  recordedAt: string;
}

const CUSTOMER_SAFE_MESSAGES_BY_CATEGORY: Readonly<Record<string, string>> = {
  CUSTOMS_HOLD:
    "Customs clearance inspection or additional documentation review is in progress.",
  CARRIER_ROLL:
    "Carrier schedule adjustment detected; operations team is evaluating routing options.",
  WEATHER_DELAY:
    "Transit delay reported due to weather or port conditions; ETA is being monitored.",
  TERMINAL_CONGESTION:
    "Port or terminal congestion reported; container release schedule is being monitored.",
  ROUTE_DEVIATION:
    "Routing schedule update under operational review; updated ETA will follow.",
  EQUIPMENT_DEFECT:
    "Equipment inspection in progress at terminal; operations team is coordinating.",
  DOCUMENTATION_ERROR:
    "Shipping documentation verification is in progress with operations.",
  SLA_BREACH:
    "Shipment schedule variance detected and under active operational review.",
  SECURITY_AUDIT_HOLD:
    "Regulatory compliance screening is in progress; release update will follow.",
};

/**
 * Projects a raw operational exception record into a strictly sanitized Customer Portal alert.
 * Uses an explicit field allowlist so internal financial or triage fields can never leak.
 */
export function sanitizeCustomerPortalAlert(raw: {
  exceptionId: string;
  category: string;
  severity: string;
  status: string;
  createdAt?: Date | string | number | null;
}): SanitizedCustomerPortalAlert {
  const normalizedCategory = (raw.category || "OPERATIONAL")
    .trim()
    .toUpperCase();
  const normalizedStatus = (raw.status || "OPEN").trim().toUpperCase();
  const normalizedSeverity = (raw.severity || "MEDIUM").trim().toUpperCase();

  const baseMessage =
    CUSTOMER_SAFE_MESSAGES_BY_CATEGORY[normalizedCategory] ||
    "Operational status update is under review by your logistics coordinator.";

  const customerMessage =
    normalizedStatus === "RESOLVED" || normalizedStatus === "WAIVED"
      ? `Resolved: ${baseMessage}`
      : baseMessage;

  let recordedAt: string;
  if (raw.createdAt instanceof Date) {
    recordedAt = raw.createdAt.toISOString();
  } else if (typeof raw.createdAt === "number") {
    recordedAt = new Date(raw.createdAt).toISOString();
  } else if (typeof raw.createdAt === "string" && raw.createdAt.trim()) {
    recordedAt = raw.createdAt;
  } else {
    recordedAt = new Date().toISOString();
  }

  return {
    id: String(raw.exceptionId),
    category: normalizedCategory,
    severity: normalizedSeverity,
    status: normalizedStatus,
    customerMessage,
    recordedAt,
  };
}

// ============================================================================
// 2. PO LINKAGE RESOLUTION & OUTBOX PROJECTOR
// ============================================================================

interface PortalSyncPayload {
  poId?: string | null;
  poIds?: string[] | null;
  bookingId?: string | null;
  shipmentId?: string | null;
  shipmentIds?: string[] | null;
  companyId?: string | null;
}

/**
 * Resolves all Purchase Orders associated with a domain event envelope via
 * direct `poId`, `bookingId`, or `shipmentId -> bookings.shipmentId -> po_line_items.bookingId`.
 */
export async function resolveLinkedPurchaseOrders(
  payload: PortalSyncPayload | null | undefined,
): Promise<Array<{ id: string; tenantId: string }>> {
  if (!payload) return [];

  const directPoIds = new Set<string>();
  if (typeof payload.poId === "string" && payload.poId.trim()) {
    directPoIds.add(payload.poId.trim());
  }
  if (Array.isArray(payload.poIds)) {
    for (const id of payload.poIds) {
      if (typeof id === "string" && id.trim()) directPoIds.add(id.trim());
    }
  }

  const bookingIds = new Set<string>();
  if (typeof payload.bookingId === "string" && payload.bookingId.trim()) {
    bookingIds.add(payload.bookingId.trim());
  }

  const shipmentIds = new Set<string>();
  if (typeof payload.shipmentId === "string" && payload.shipmentId.trim()) {
    shipmentIds.add(payload.shipmentId.trim());
  }
  if (Array.isArray(payload.shipmentIds)) {
    for (const id of payload.shipmentIds) {
      if (typeof id === "string" && id.trim()) shipmentIds.add(id.trim());
    }
  }

  if (shipmentIds.size > 0) {
    const linkedBookings = await db
      .select({ id: bookings.id })
      .from(bookings)
      .where(inArray(bookings.shipmentId, Array.from(shipmentIds)));
    for (const b of linkedBookings) {
      bookingIds.add(b.id);
    }
  }

  if (bookingIds.size > 0) {
    const linkedLines = await db
      .select({ poId: poLineItems.poId })
      .from(poLineItems)
      .where(inArray(poLineItems.bookingId, Array.from(bookingIds)));
    for (const line of linkedLines) {
      directPoIds.add(line.poId);
    }
  }

  if (directPoIds.size === 0) {
    return [];
  }

  return db
    .select({ id: purchaseOrders.id, tenantId: purchaseOrders.tenantId })
    .from(purchaseOrders)
    .where(inArray(purchaseOrders.id, Array.from(directPoIds)));
}

/**
 * Refreshes sanitized `portal_po_projections` rows for all POs impacted by a lifecycle event.
 */
export async function handlePortalProjectionSync(
  envelope: DomainEventEnvelope<PortalSyncPayload>,
): Promise<number> {
  const linkedPos = await resolveLinkedPurchaseOrders(envelope.payload);
  if (linkedPos.length === 0) {
    return 0;
  }

  let synced = 0;
  for (const po of linkedPos) {
    try {
      await syncPoProjection(po.id, po.tenantId);
      synced += 1;
    } catch (err: unknown) {
      logger.warn(
        { err, poId: po.id, eventType: envelope.eventType },
        "Portal projection sync skipped for PO",
      );
    }
  }

  return synced;
}

/**
 * Registers the sanitized external portal projector across lifecycle outbox events (idempotent).
 */
export function registerPortalProjectionSubscriber(): void {
  for (const eventType of PORTAL_PROJECTION_EVENT_TYPES) {
    outboxBus.subscribe<PortalSyncPayload>(
      eventType,
      `${PORTAL_PROJECTION_CONSUMER}:${eventType}`,
      async (envelope) => {
        await handlePortalProjectionSync(envelope);
      },
    );
  }
}

export async function getSanitizedAlertsForShipments(
  shipmentIds: string[],
  loadRows: (ids: string[]) => Promise<
    Array<{
      exceptionId: string;
      shipmentId: string;
      category: string;
      severity: string;
      status: string;
      createdAt: Date | string | number | null;
    }>
  >,
): Promise<Map<string, SanitizedCustomerPortalAlert[]>> {
  const alertsByShipment = new Map<string, SanitizedCustomerPortalAlert[]>();
  if (shipmentIds.length === 0) return alertsByShipment;

  const rows = await loadRows(shipmentIds);
  for (const row of rows) {
    const list = alertsByShipment.get(row.shipmentId) ?? [];
    list.push(sanitizeCustomerPortalAlert(row));
    alertsByShipment.set(row.shipmentId, list);
  }
  return alertsByShipment;
}

/**
 * Looks up the booking/PO company owner for a shipment if needed by callers.
 */
export async function findBookingForShipment(
  shipmentId: string,
): Promise<{ id: string; customerId: string } | null> {
  const [row] = await db
    .select({ id: bookings.id, customerId: bookings.customerId })
    .from(bookings)
    .where(eq(bookings.shipmentId, shipmentId))
    .limit(1);
  return row ?? null;
}

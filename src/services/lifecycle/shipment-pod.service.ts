/**
 * @file shipment-pod.service.ts
 * @description Shared Proof-of-Delivery (POD) execution service for ADR 0082 Wave 4.
 * Enforces open blocking-exception and Customs HOLD guards via `assertShipmentDeliverable`,
 * transitions `shipments.status` to `DELIVERED` idempotently, appends a `shipment_event_logs`
 * milestone entry, and emits `shipment.delivered_pod` on `outboxBus`.
 * @module @atlas/services/lifecycle/shipment-pod
 * @see {@link docs/adr/0082-unified-operational-cohesion-event-backbone.md}
 */

import crypto from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { db } from "../../db/index.js";
import { shipments } from "../../db/schema/operations.js";
import {
  customsClearances,
  customsClearanceShipments,
} from "../../db/schema/customs_brokerage.js";
import { scmOperationalExceptionsV2 } from "../../db/schema/scm_operational_intelligence_sqlite.js";
import { shipmentEventLogs } from "../../db/schema/audit.js";
import { outboxBus } from "../../scm/kernel/outbox-bus.js";
import {
  DEFAULT_OPERATOR_ACTOR,
  type SecurityActorContext,
} from "../../scm/kernel/primitives.js";
import { assertShipmentDeliverable } from "./operational-lifecycle-guard.js";

// ============================================================================
// TYPES
// ============================================================================

export interface RecordShipmentPodInput {
  shipmentId: string;
  actor?: Partial<SecurityActorContext>;
  receiverName?: string | null;
  podReference?: string | null;
  notes?: string | null;
  location?: string | null;
  deliveredAt?: string | null;
  forceOverride?: boolean;
  isAdmin?: boolean;
  /** When caller already wrote `DELIVERED` to `shipments.status` (e.g. AIS webhook), still enforce holds. */
  wasAlreadyMarkedDeliveredByCaller?: boolean;
  source: "api-deliver" | "tracking-ais" | "drayage-order";
}

export interface RecordShipmentPodResult {
  shipment: typeof shipments.$inferSelect;
  alreadyDelivered: boolean;
  deliveredAt: string;
  eventLogId: string | null;
}

// ============================================================================
// CORE EXECUTION
// ============================================================================

/**
 * Transitions a shipment to `DELIVERED` and emits `shipment.delivered_pod` on `outboxBus`
 * after verifying no open blocking exception or un-released Customs HOLD blocks delivery.
 */
export async function recordShipmentPodDelivery(
  input: RecordShipmentPodInput,
): Promise<RecordShipmentPodResult | null> {
  const [shipment] = await db
    .select()
    .from(shipments)
    .where(eq(shipments.id, input.shipmentId))
    .limit(1);

  if (!shipment) {
    return null;
  }

  // 1. Load linked customs clearances
  const clearanceLinks = await db
    .select({ clearanceId: customsClearanceShipments.clearanceId })
    .from(customsClearanceShipments)
    .where(eq(customsClearanceShipments.shipmentId, shipment.id));

  const clearances =
    clearanceLinks.length > 0
      ? await db
          .select({
            id: customsClearances.id,
            clearanceNumber: customsClearances.clearanceNumber,
            status: customsClearances.status,
            routingChannel: customsClearances.routingChannel,
          })
          .from(customsClearances)
          .where(
            inArray(
              customsClearances.id,
              clearanceLinks.map((l) => l.clearanceId),
            ),
          )
      : [];

  // 2. Load operational exceptions (Wave 3)
  const rawExceptions = await db
    .select({
      exceptionId: scmOperationalExceptionsV2.exceptionId,
      category: scmOperationalExceptionsV2.category,
      status: scmOperationalExceptionsV2.status,
      isBlocking: scmOperationalExceptionsV2.isBlocking,
    })
    .from(scmOperationalExceptionsV2)
    .where(eq(scmOperationalExceptionsV2.shipmentId, shipment.id));

  // 3. Enforce blocking-exception and Customs HOLD guards
  const { alreadyDelivered } = assertShipmentDeliverable(
    {
      id: shipment.id,
      trackingNumber: shipment.trackingNumber,
      status: input.wasAlreadyMarkedDeliveredByCaller
        ? "IN_TRANSIT"
        : shipment.status,
      clearanceStatus: shipment.clearanceStatus,
    },
    clearances,
    rawExceptions,
    {
      forceOverride: input.forceOverride,
      isAdmin: input.isAdmin,
    },
  );

  const now = new Date();
  const deliveredAtIso = input.deliveredAt || now.toISOString();
  let eventLogId: string | null = null;
  let updatedShipment = shipment;

  if (!alreadyDelivered) {
    const [updated] = await db
      .update(shipments)
      .set({
        status: "DELIVERED",
        updatedAt: now,
      })
      .where(eq(shipments.id, shipment.id))
      .returning();

    if (updated) {
      updatedShipment = updated;
    }

    eventLogId = `evt_pod_${crypto.randomBytes(6).toString("hex")}`;
    const podLocationParts = [
      input.location || shipment.destination || "Consignee Facility",
      input.receiverName ? `Signed by: ${input.receiverName}` : null,
      input.podReference ? `POD Ref: ${input.podReference}` : null,
    ].filter(Boolean);

    await db.insert(shipmentEventLogs).values({
      id: eventLogId,
      shipmentId: shipment.id,
      status: "DELIVERED",
      location: podLocationParts.join(" | "),
      recordedAt: now,
    });
  }

  // 4. Always publish `shipment.delivered_pod` (downstream subscribers are idempotent)
  await outboxBus.publish({
    eventType: "shipment.delivered_pod",
    producerContext: input.source,
    aggregateType: "Shipment",
    aggregateId: shipment.id,
    correlationId: shipment.trackingNumber || shipment.id,
    causationId: eventLogId || `${input.source}_${shipment.id}`,
    actor: {
      ...DEFAULT_OPERATOR_ACTOR,
      ...input.actor,
      organizationId:
        input.actor?.organizationId ||
        shipment.companyId ||
        DEFAULT_OPERATOR_ACTOR.organizationId,
    },
    payload: {
      shipmentId: shipment.id,
      trackingNumber: shipment.trackingNumber,
      companyId: shipment.companyId,
      status: "DELIVERED",
      deliveredAt: deliveredAtIso,
      receiverName: input.receiverName ?? null,
      podReference: input.podReference ?? null,
      notes: input.notes ?? null,
      source: input.source,
      forceOverride: Boolean(input.forceOverride && input.isAdmin),
    },
  });

  return {
    shipment: updatedShipment,
    alreadyDelivered,
    deliveredAt: deliveredAtIso,
    eventLogId,
  };
}

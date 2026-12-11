/**
 * @file sse-outbox-bridge.ts
 * @description Wildcard TransactionalOutboxBus subscriber that bridges persisted domain events
 * to tenant-scoped live Server-Sent Events (SSE) / WebSocket subscribers via `broadcastEvent`.
 * Strictly enforces fail-closed company ownership resolution (ADR 0076, ADR 0082).
 * @module @atlas/scm/kernel/sse-outbox-bridge
 * @see {@link docs/adr/0076-central-tenant-isolation-guard.md}
 * @see {@link docs/adr/0082-unified-operational-cohesion-event-backbone.md}
 */

import { outboxBus } from "./outbox-bus.js";
import type { DomainEventEnvelope } from "./primitives.js";
import {
  broadcastEvent,
  type OperationalEvent,
} from "../../routes/events.routes.js";
import { TENANT_RESOURCE_OWNERS } from "../../lib/tenancy/tenant-guard.js";
import { logger } from "../../config/logger.js";

// ============================================================================
// 1. CONSTANTS & HELPERS
// ============================================================================

export const SSE_OUTBOX_BRIDGE_CONSUMER = "sse-outbox-bridge";

const GENERIC_TENANT_PLACEHOLDERS = new Set([
  "tenant-default",
  "tenant_default",
  "default",
  "system",
  "org_atlas_global",
]);

function readNonEmptyString(
  record: Record<string, unknown> | null,
  keys: readonly string[],
): string | undefined {
  if (!record) return undefined;
  for (const key of keys) {
    const val = record[key];
    if (typeof val === "string" && val.trim().length > 0) {
      return val.trim();
    }
  }
  return undefined;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function normalizeCompanyCandidate(
  candidate: string | undefined,
): string | null {
  if (!candidate) return null;
  if (GENERIC_TENANT_PLACEHOLDERS.has(candidate.toLowerCase())) {
    return null;
  }
  return candidate;
}

/**
 * Resolves the owning companyId for a domain event envelope.
 * Returns `null` when ownership cannot be proven; `broadcastEvent` then fails closed
 * (delivering only to super-admin subscribers and never leaking to tenant sessions).
 */
export async function resolveEnvelopeCompanyId(
  envelope: DomainEventEnvelope<unknown>,
): Promise<string | null> {
  const payload = asRecord(envelope.payload);

  const directCompany = normalizeCompanyCandidate(
    readNonEmptyString(payload, [
      "companyId",
      "owningOrganizationId",
      "organizationId",
      "customerId",
      "importerCompanyId",
    ]),
  );
  if (directCompany) {
    return directCompany;
  }

  const shipmentId =
    readNonEmptyString(payload, ["shipmentId", "logicalShipmentId"]) ??
    (envelope.aggregateType.toLowerCase().includes("shipment")
      ? envelope.aggregateId
      : undefined);

  if (shipmentId) {
    const owner = await TENANT_RESOURCE_OWNERS.shipment(shipmentId);
    if (owner) return owner;
  }

  const bookingId =
    readNonEmptyString(payload, ["bookingId", "convertedBookingId"]) ??
    (envelope.aggregateType.toLowerCase().includes("booking")
      ? envelope.aggregateId
      : undefined);

  if (bookingId) {
    const owner = await TENANT_RESOURCE_OWNERS.booking(bookingId);
    if (owner) return owner;
  }

  const quoteId =
    readNonEmptyString(payload, ["quoteId"]) ??
    (envelope.aggregateType.toLowerCase().includes("quote")
      ? envelope.aggregateId
      : undefined);

  if (quoteId) {
    const owner = await TENANT_RESOURCE_OWNERS.quote(quoteId);
    if (owner) return owner;
  }

  const invoiceId =
    readNonEmptyString(payload, ["invoiceId"]) ??
    (envelope.aggregateType.toLowerCase().includes("invoice")
      ? envelope.aggregateId
      : undefined);

  if (invoiceId) {
    const owner = await TENANT_RESOURCE_OWNERS.invoice(invoiceId);
    if (owner) return owner;
  }

  const actorOrg = normalizeCompanyCandidate(envelope.actor?.organizationId);
  if (actorOrg) {
    return actorOrg;
  }

  return null;
}

/**
 * Builds a compact, safe OperationalEvent suitable for SSE fan-out.
 * Strips raw financial/sensitive nested structures and retains only routing identifiers.
 */
export function buildSseOperationalEvent(
  envelope: DomainEventEnvelope<unknown>,
  companyId: string | null,
): OperationalEvent {
  const payload = asRecord(envelope.payload);
  const shipmentId =
    readNonEmptyString(payload, ["shipmentId", "logicalShipmentId"]) ??
    (envelope.aggregateType.toLowerCase().includes("shipment")
      ? envelope.aggregateId
      : undefined);
  const status = readNonEmptyString(payload, ["status", "newStatus", "state"]);
  const reference = readNonEmptyString(payload, [
    "referenceNumber",
    "quoteNumber",
    "invoiceNumber",
    "transmissionNumber",
    "trackingNumber",
  ]);

  return {
    id: envelope.eventId,
    type: envelope.eventType,
    eventType: envelope.eventType,
    aggregateType: envelope.aggregateType,
    aggregateId: envelope.aggregateId,
    producerContext: envelope.producerContext,
    correlationId: envelope.correlationId,
    shipmentId,
    companyId,
    global: false,
    timestamp: envelope.occurredAt,
    metadata: {
      aggregateType: envelope.aggregateType,
      aggregateId: envelope.aggregateId,
      producerContext: envelope.producerContext,
      ...(status ? { status } : {}),
      ...(reference ? { reference } : {}),
    },
  };
}

// ============================================================================
// 2. WILDCARD SUBSCRIBER REGISTRATION
// ============================================================================

/**
 * Registers the wildcard `*` SSE outbox bridge subscriber on `outboxBus` (idempotent).
 */
export function registerSseOutboxBridge(): void {
  outboxBus.subscribe<unknown>(
    "*",
    SSE_OUTBOX_BRIDGE_CONSUMER,
    async (envelope) => {
      try {
        const companyId = await resolveEnvelopeCompanyId(envelope);
        const sseEvent = buildSseOperationalEvent(envelope, companyId);
        broadcastEvent(sseEvent);
      } catch (err: unknown) {
        logger.warn(
          { err, eventId: envelope.eventId, eventType: envelope.eventType },
          "SSE outbox bridge skipped event due to owner resolution error",
        );
      }
    },
  );
}

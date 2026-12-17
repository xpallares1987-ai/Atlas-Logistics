/**
 * @file sse-query-invalidation.ts
 * @description Maps incoming Server-Sent Events (SSE) domain event envelopes to targeted
 * TanStack Query cache invalidation keys, coalesced over a short debounce window (ADR 0082).
 * @module @atlas/frontend/lib/realtime/sse-query-invalidation
 * @see {@link docs/adr/0082-unified-operational-cohesion-event-backbone.md}
 */

import type { QueryClient } from "@tanstack/react-query";

// ============================================================================
// 1. TYPES
// ============================================================================

export interface SseDomainEventPayload {
  id?: string;
  type?: string;
  eventType?: string;
  aggregateType?: string;
  aggregateId?: string;
  shipmentId?: string;
  producerContext?: string;
  metadata?: Record<string, unknown>;
}

export interface DebouncedQueryInvalidator {
  enqueueEvent: (event: SseDomainEventPayload) => void;
  flush: () => void;
  dispose: () => void;
}

// ============================================================================
// 2. EVENT-TO-QUERY-KEY RESOLUTION
// ============================================================================

function pushUnique(
  target: Array<readonly string[]>,
  seen: Set<string>,
  key: readonly string[],
): void {
  const sig = JSON.stringify(key);
  if (!seen.has(sig)) {
    seen.add(sig);
    target.push(key);
  }
}

/**
 * Resolves the minimal set of React Query key prefixes to invalidate for a live SSE event.
 */
export function resolveInvalidationQueryKeys(
  event: SseDomainEventPayload,
): ReadonlyArray<readonly string[]> {
  const rawType = (event.eventType || event.type || "").trim();
  const normalized = rawType.toLowerCase();
  const aggregateType = (event.aggregateType || "").toLowerCase();
  const metaShipmentId =
    event.metadata && typeof event.metadata.shipmentId === "string"
      ? event.metadata.shipmentId
      : undefined;
  const rawShipmentId = event.shipmentId || metaShipmentId;
  const shipmentId =
    typeof rawShipmentId === "string" && rawShipmentId.trim().length > 0
      ? rawShipmentId.trim()
      : undefined;

  if (!normalized || normalized === "connected" || normalized === "heartbeat") {
    return [];
  }

  const keys: Array<readonly string[]> = [];
  const seen = new Set<string>();

  // ADR 0091: shipment-file events. Return early so that file.* types do not also
  // fall into the shipment/milestone rules below.
  if (normalized.startsWith("file.")) {
    pushUnique(keys, seen, ["/api/files"]);
    const fileId = (event.aggregateId || "").trim();
    if (fileId.length > 0) {
      pushUnique(keys, seen, ["/api/files", fileId]);
    }
    return keys;
  }

  if (normalized.includes("quote") || aggregateType.includes("quote")) {
    pushUnique(keys, seen, ["quotes"]);
    pushUnique(keys, seen, ["/api/quotes"]);
    pushUnique(keys, seen, ["cockpit"]);
  }

  if (normalized.includes("booking") || aggregateType.includes("booking")) {
    pushUnique(keys, seen, ["bookings"]);
    pushUnique(keys, seen, ["/api/bookings"]);
    pushUnique(keys, seen, ["cockpit"]);
  }

  if (
    normalized.includes("po.") ||
    normalized.includes("purchase_order") ||
    normalized.includes("purchaseorder") ||
    aggregateType.includes("purchase_order")
  ) {
    pushUnique(keys, seen, ["purchase-orders"]);
    pushUnique(keys, seen, ["/api/scm/purchase-orders"]);
    pushUnique(keys, seen, ["bookings"]);
    pushUnique(keys, seen, ["/api/bookings"]);
  }

  if (
    normalized.includes("shipment") ||
    normalized.includes("milestone") ||
    normalized.includes("tracking") ||
    normalized.includes("delivered_pod") ||
    aggregateType.includes("shipment")
  ) {
    pushUnique(keys, seen, ["shipments"]);
    pushUnique(keys, seen, ["/api/shipments"]);
    pushUnique(keys, seen, ["/api/scm/v1/shipments-360"]);
    pushUnique(keys, seen, ["shipment-lifecycle"]);
    pushUnique(keys, seen, ["cockpit"]);
    pushUnique(keys, seen, ["clientShipments"]);
  }

  if (normalized.includes("delivered_pod")) {
    pushUnique(keys, seen, ["invoices"]);
    pushUnique(keys, seen, ["/api/invoices"]);
    pushUnique(keys, seen, ["portal-shipment-dossier"]);
  }

  if (normalized.includes("customs") || aggregateType.includes("customs")) {
    pushUnique(keys, seen, ["customs"]);
    pushUnique(keys, seen, ["customs-release-readiness"]);
    pushUnique(keys, seen, ["portal-shipment-dossier"]);
    pushUnique(keys, seen, ["shipment-job-pnl"]);
    pushUnique(keys, seen, ["/api/customs-declarations"]);
    pushUnique(keys, seen, ["shipments"]);
    pushUnique(keys, seen, ["clientShipments"]);
    pushUnique(keys, seen, ["cockpit"]);
  }

  if (
    normalized.includes("exception") ||
    normalized.includes("disruption") ||
    normalized.includes("incident") ||
    normalized.includes("sla") ||
    aggregateType.includes("exception")
  ) {
    pushUnique(keys, seen, ["exceptions"]);
    pushUnique(keys, seen, ["/api/scm/v1/operational/exceptions"]);
    pushUnique(keys, seen, ["disruption-plans"]);
    pushUnique(keys, seen, ["/api/scm/disruptions/plans"]);
    pushUnique(keys, seen, ["cockpit"]);
    pushUnique(keys, seen, ["clientShipments"]);
  }

  if (
    normalized.includes("invoice") ||
    normalized.includes("billing") ||
    normalized.includes("financial") ||
    normalized.includes("iso20022") ||
    normalized.includes("banking") ||
    normalized.includes("settlement") ||
    normalized.startsWith("ap.") ||
    normalized.startsWith("o2c.") ||
    normalized.includes("agent.settlement") ||
    aggregateType.includes("invoice") ||
    aggregateType.includes("banking") ||
    aggregateType.includes("agentsettlement")
  ) {
    pushUnique(keys, seen, ["invoices"]);
    pushUnique(keys, seen, ["invoice"]);
    pushUnique(keys, seen, ["/api/invoices"]);
    pushUnique(keys, seen, ["o2c-aging"]);
    pushUnique(keys, seen, ["o2c-credit-hold"]);
    pushUnique(keys, seen, ["portal-shipment-dossier"]);
    pushUnique(keys, seen, ["shipment-lifecycle"]);
    pushUnique(keys, seen, ["shipment-job-pnl"]);
    pushUnique(keys, seen, ["iso20022-transmissions"]);
    pushUnique(keys, seen, ["iso20022-statements"]);
    pushUnique(keys, seen, ["agent-settlements"]);
    pushUnique(keys, seen, ["cockpit"]);
    if (normalized.includes("variance_detected")) {
      pushUnique(keys, seen, ["exceptions"]);
      pushUnique(keys, seen, ["/api/scm/v1/operational/exceptions"]);
    }
  }

  if (
    normalized.startsWith("demurrage.") ||
    normalized.includes("demurrage") ||
    aggregateType.includes("demurrage")
  ) {
    pushUnique(keys, seen, ["demurrage"]);
    pushUnique(keys, seen, ["shipment-lifecycle"]);
    pushUnique(keys, seen, ["shipment-job-pnl"]);
    pushUnique(keys, seen, ["shipments"]);
    pushUnique(keys, seen, ["cockpit"]);
    pushUnique(keys, seen, ["clientShipments"]);
  }

  if (
    normalized.startsWith("warehouse.") ||
    normalized.includes("cfs_stuffed") ||
    normalized.includes("cargo_received")
  ) {
    pushUnique(keys, seen, ["warehouse"]);
    pushUnique(keys, seen, ["customs-warehouse"]);
    pushUnique(keys, seen, ["bonded-release-readiness"]);
    pushUnique(keys, seen, ["shipment-lifecycle"]);
    pushUnique(keys, seen, ["shipment-job-pnl"]);
    pushUnique(keys, seen, ["shipments"]);
    pushUnique(keys, seen, ["cockpit"]);
    pushUnique(keys, seen, ["clientShipments"]);
  }

  if (normalized.includes("external_data")) {
    pushUnique(keys, seen, ["external-governance"]);
  }

  if (normalized.startsWith("cbam.") || aggregateType.includes("cbam")) {
    pushUnique(keys, seen, ["cbam-declarations"]);
    pushUnique(keys, seen, ["cbam-definitive-settlement"]);
    pushUnique(keys, seen, ["cbam-inventory"]);
  }

  if (normalized.includes("outbox") || normalized.includes("dlq")) {
    pushUnique(keys, seen, ["outbox-dlq"]);
    pushUnique(keys, seen, ["outbox-summary"]);
  }

  if (
    normalized.startsWith("carrier.") ||
    normalized.includes("eta_slipped") ||
    normalized.includes("dcsa")
  ) {
    pushUnique(keys, seen, ["shipment-carrier-telemetry"]);
    pushUnique(keys, seen, ["shipment-lifecycle"]);
    pushUnique(keys, seen, ["shipments"]);
    pushUnique(keys, seen, ["demurrage"]);
    pushUnique(keys, seen, ["exceptions"]);
    pushUnique(keys, seen, ["/api/scm/v1/operational/exceptions"]);
    pushUnique(keys, seen, ["cockpit"]);
    pushUnique(keys, seen, ["clientShipments"]);
  }

  if (shipmentId) {
    pushUnique(keys, seen, ["shipment-360", shipmentId]);
    pushUnique(keys, seen, ["shipment-lifecycle", shipmentId]);
    pushUnique(keys, seen, ["shipment-job-pnl", shipmentId]);
    pushUnique(keys, seen, ["shipment-carrier-telemetry", shipmentId]);
    pushUnique(keys, seen, ["shipmentDocuments", shipmentId]);
  }

  return keys;
}

// ============================================================================
// 3. DEBOUNCED INVALIDATION COALESCER
// ============================================================================

/**
 * Coalesces bursts of SSE events within `windowMs` into deduplicated `invalidateQueries` calls.
 */
export function createDebouncedQueryInvalidator(
  queryClient: QueryClient,
  windowMs = 250,
): DebouncedQueryInvalidator {
  const pending = new Map<string, readonly string[]>();
  let timer: ReturnType<typeof setTimeout> | null = null;

  const flush = (): void => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (pending.size === 0) return;

    const batch = Array.from(pending.values());
    pending.clear();

    for (const queryKey of batch) {
      void queryClient.invalidateQueries({ queryKey });
    }
  };

  const enqueueEvent = (event: SseDomainEventPayload): void => {
    const keys = resolveInvalidationQueryKeys(event);
    if (keys.length === 0) return;

    for (const key of keys) {
      pending.set(JSON.stringify(key), key);
    }

    if (!timer) {
      timer = setTimeout(flush, windowMs);
    }
  };

  const dispose = (): void => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    pending.clear();
  };

  return { enqueueEvent, flush, dispose };
}

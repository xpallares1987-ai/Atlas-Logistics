/**
 * @file operational-lifecycle-guard.ts
 * @description Centralized transition validator, rate-lock snapshot builder, and idempotency
 * guard for the ADR 0082 Commercial-to-Execution lifecycle (Quote -> Booking -> Shipment -> Customs).
 * @module @atlas/services/lifecycle/operational-lifecycle-guard
 * @see {@link docs/adr/0082-unified-operational-cohesion-event-backbone.md}
 */

import type { LockedQuoteRateSnapshot } from "../../db/schema/pricing.js";

// ============================================================================
// 1. TYPED LIFECYCLE ERRORS
// ============================================================================

export type LifecycleErrorCode =
  | "QUOTE_EXPIRED"
  | "QUOTE_NOT_CONVERTIBLE"
  | "BOOKING_NOT_CONFIRMABLE"
  | "INVALID_CUSTOMS_TRANSITION"
  | "SHIPMENT_NOT_DELIVERABLE"
  | "SHIPMENT_CUSTOMS_HOLD"
  | "SHIPMENT_BLOCKING_EXCEPTION"
  | "INVALID_INVOICE_STATUS"
  | "INVALID_INVOICE_TRANSITION";

export interface DeliveryBlockerDetail {
  type: "CUSTOMS_HOLD" | "BLOCKING_EXCEPTION" | "SHIPMENT_STATUS";
  id: string;
  reference: string;
  detail: string;
}

export class LifecycleTransitionError extends Error {
  public readonly statusCode: number;
  public readonly code: LifecycleErrorCode;
  public readonly blockers?: readonly DeliveryBlockerDetail[];

  constructor(
    code: LifecycleErrorCode,
    message: string,
    statusCode = 409,
    blockers?: readonly DeliveryBlockerDetail[],
  ) {
    super(message);
    this.name = "LifecycleTransitionError";
    this.code = code;
    this.statusCode = statusCode;
    if (blockers && blockers.length > 0) {
      this.blockers = blockers;
    }
  }
}

// ============================================================================
// 2. QUOTE -> BOOKING GUARD
// ============================================================================

export interface QuoteGuardSubject {
  id: string;
  quoteNumber: string;
  equipment: string;
  buyRateTotalCents: number;
  sellMarginCents: number;
  sellRateTotalCents: number;
  status: string;
  validTo: Date | number | string;
  convertedBookingId: string | null;
  convertedAt?: Date | number | string | null;
  lockedRateSnapshotJson?: LockedQuoteRateSnapshot | null;
}

export type QuoteConversionCheck =
  { idempotent: true; existingBookingId: string } | { idempotent: false };

const NON_CONVERTIBLE_QUOTE_STATUSES = new Set([
  "REJECTED",
  "EXPIRED",
  "CANCELLED",
]);

/**
 * Validates that a quote can legally convert into a booking.
 * - If already converted (`convertedBookingId` present), signals idempotent replay.
 * - Rejects explicitly non-convertible statuses and expired `validTo` timestamps with HTTP 409.
 */
export function assertQuoteConvertible(
  quote: QuoteGuardSubject,
  now: Date = new Date(),
): QuoteConversionCheck {
  if (quote.convertedBookingId && quote.convertedBookingId.trim().length > 0) {
    return {
      idempotent: true,
      existingBookingId: quote.convertedBookingId.trim(),
    };
  }

  const normalizedStatus = (quote.status || "").trim().toUpperCase();
  if (NON_CONVERTIBLE_QUOTE_STATUSES.has(normalizedStatus)) {
    throw new LifecycleTransitionError(
      normalizedStatus === "EXPIRED"
        ? "QUOTE_EXPIRED"
        : "QUOTE_NOT_CONVERTIBLE",
      `Quote '${quote.quoteNumber}' cannot be converted from status '${quote.status}'.`,
      409,
    );
  }

  const validToDate =
    quote.validTo instanceof Date ? quote.validTo : new Date(quote.validTo);
  if (
    Number.isNaN(validToDate.getTime()) ||
    validToDate.getTime() < now.getTime()
  ) {
    throw new LifecycleTransitionError(
      "QUOTE_EXPIRED",
      `Quote '${quote.quoteNumber}' expired on ${
        Number.isNaN(validToDate.getTime())
          ? "an invalid date"
          : validToDate.toISOString()
      }.`,
      409,
    );
  }

  return { idempotent: false };
}

/**
 * Builds the immutable commercial rate snapshot frozen onto `quotes.locked_rate_snapshot_json`
 * at the moment a quote converts into an operational booking.
 */
export function buildLockedRateSnapshot(
  quote: QuoteGuardSubject,
  currency = "USD",
  now: Date = new Date(),
): LockedQuoteRateSnapshot {
  if (quote.lockedRateSnapshotJson) {
    return quote.lockedRateSnapshotJson;
  }

  const validToDate =
    quote.validTo instanceof Date ? quote.validTo : new Date(quote.validTo);

  return {
    quoteId: quote.id,
    quoteNumber: quote.quoteNumber,
    equipment: quote.equipment,
    buyRateTotalCents: quote.buyRateTotalCents,
    sellMarginCents: quote.sellMarginCents,
    sellRateTotalCents: quote.sellRateTotalCents,
    currency,
    validTo: Number.isNaN(validToDate.getTime())
      ? now.toISOString()
      : validToDate.toISOString(),
    lockedAt: now.toISOString(),
  };
}

// ============================================================================
// 3. BOOKING -> SHIPMENT GUARD
// ============================================================================

export interface BookingGuardSubject {
  id: string;
  referenceNumber: string | null;
  status: string;
  shipmentId: string | null;
}

const NON_CONFIRMABLE_BOOKING_STATUSES = new Set(["CANCELLED", "REJECTED"]);

/**
 * Validates that a booking can legally transition to CONFIRMED.
 */
export function assertBookingConfirmable(booking: BookingGuardSubject): {
  alreadyConfirmed: boolean;
  shipmentId: string | null;
} {
  const normalizedStatus = (booking.status || "").trim().toUpperCase();
  if (NON_CONFIRMABLE_BOOKING_STATUSES.has(normalizedStatus)) {
    throw new LifecycleTransitionError(
      "BOOKING_NOT_CONFIRMABLE",
      `Booking '${booking.referenceNumber || booking.id}' cannot be confirmed from status '${booking.status}'.`,
      409,
    );
  }

  if (normalizedStatus === "CONFIRMED" && booking.shipmentId) {
    return { alreadyConfirmed: true, shipmentId: booking.shipmentId };
  }

  return { alreadyConfirmed: false, shipmentId: booking.shipmentId };
}

// ============================================================================
// 4. CUSTOMS CLEARANCE TRANSITION GUARD
// ============================================================================

export type CustomsClearanceStatus =
  | "DRAFT"
  | "REGISTERED"
  | "ROUTED"
  | "LEVANTE_RELEASED"
  | "DISCHARGED"
  | "CANCELLED";

export type CustomsRoutingChannel = "PENDING" | "GREEN" | "ORANGE" | "RED";

const LEGAL_CUSTOMS_CLEARANCE_TRANSITIONS: Record<
  CustomsClearanceStatus,
  readonly CustomsClearanceStatus[]
> = {
  DRAFT: ["REGISTERED", "ROUTED", "LEVANTE_RELEASED", "CANCELLED"],
  REGISTERED: ["ROUTED", "LEVANTE_RELEASED", "CANCELLED"],
  ROUTED: ["ROUTED", "LEVANTE_RELEASED", "CANCELLED"],
  LEVANTE_RELEASED: ["DISCHARGED"],
  DISCHARGED: [],
  CANCELLED: [],
};

/**
 * Validates legal state machine transitions for `customs_clearances.status`.
 * Re-applying the same status is allowed only when routingChannel changes (e.g., ROUTED RED -> GREEN).
 */
export function assertCustomsClearanceTransition(
  currentStatus: string,
  nextStatus: CustomsClearanceStatus,
  routingChannelChanged = false,
): void {
  const normalizedCurrent = currentStatus
    .trim()
    .toUpperCase() as CustomsClearanceStatus;
  if (normalizedCurrent === nextStatus) {
    if (routingChannelChanged) return;
    return; // Idempotent status replay
  }

  const allowed = LEGAL_CUSTOMS_CLEARANCE_TRANSITIONS[normalizedCurrent];
  if (!allowed || !allowed.includes(nextStatus)) {
    throw new LifecycleTransitionError(
      "INVALID_CUSTOMS_TRANSITION",
      `Illegal customs clearance transition: '${currentStatus}' -> '${nextStatus}'.`,
      409,
    );
  }
}

/**
 * Maps customs clearance status + routing channel onto canonical ADR 0082 event statuses
 * (`FILED`, `HOLD`, `CLEARED`, `RELEASED`, `CANCELLED`).
 */
export function mapCustomsEventSemanticStatus(
  status: string,
  routingChannel?: string | null,
): "DRAFT" | "FILED" | "HOLD" | "CLEARED" | "RELEASED" | "CANCELLED" {
  const s = (status || "").trim().toUpperCase();
  const channel = (routingChannel || "").trim().toUpperCase();

  if (s === "CANCELLED") return "CANCELLED";
  if (s === "DISCHARGED") return "RELEASED";
  if (s === "LEVANTE_RELEASED" || s === "CLEARED") return "CLEARED";
  if (
    s === "HOLD" ||
    s === "HELD" ||
    channel === "RED" ||
    channel === "ORANGE"
  ) {
    return "HOLD";
  }
  if (s === "REGISTERED" || s === "ROUTED" || s === "FILED") return "FILED";
  return "DRAFT";
}

// ============================================================================
// 5. SHIPMENT POD DELIVERY GUARD (ADR 0082 WAVE 4)
// ============================================================================

export interface ShipmentDeliverableSubject {
  id: string;
  trackingNumber: string | null;
  status: string;
  clearanceStatus: string | null;
}

export interface ShipmentCustomsHoldCheckItem {
  id: string;
  clearanceNumber?: string | null;
  status: string;
  routingChannel?: string | null;
}

export interface ShipmentBlockingExceptionCheckItem {
  exceptionId: string;
  category: string;
  status: string;
  isBlocking: boolean | number;
}

export interface AssertShipmentDeliverableOptions {
  forceOverride?: boolean;
  isAdmin?: boolean;
}

/**
 * Validates that a shipment can legally record Proof of Delivery (`DELIVERED`).
 * - Idempotent if already `DELIVERED`.
 * - Rejects `CANCELLED` shipments with 409 `SHIPMENT_NOT_DELIVERABLE`.
 * - Hard-blocks with 409 `SHIPMENT_BLOCKING_EXCEPTION` if any OPEN blocking operational exception exists.
 * - Hard-blocks with 409 `SHIPMENT_CUSTOMS_HOLD` if any linked customs clearance is on HOLD/RED.
 * - An explicit `forceOverride: true` by an `ADMIN` caller may override active holds for emergency release.
 */
export function assertShipmentDeliverable(
  shipment: ShipmentDeliverableSubject,
  clearances: readonly ShipmentCustomsHoldCheckItem[],
  blockingExceptions: readonly ShipmentBlockingExceptionCheckItem[],
  options: AssertShipmentDeliverableOptions = {},
): { alreadyDelivered: boolean } {
  const normalizedStatus = (shipment.status || "").trim().toUpperCase();
  if (normalizedStatus === "DELIVERED") {
    return { alreadyDelivered: true };
  }
  if (normalizedStatus === "CANCELLED") {
    throw new LifecycleTransitionError(
      "SHIPMENT_NOT_DELIVERABLE",
      `Shipment '${shipment.trackingNumber || shipment.id}' cannot be delivered from status '${shipment.status}'.`,
      409,
      [
        {
          type: "SHIPMENT_STATUS",
          id: shipment.id,
          reference: shipment.trackingNumber || shipment.id,
          detail: `Shipment status is '${shipment.status}'`,
        },
      ],
    );
  }

  const canOverride = Boolean(options.forceOverride && options.isAdmin);
  if (!canOverride) {
    const activeBlocking = blockingExceptions.filter(
      (exc) =>
        Boolean(exc.isBlocking) &&
        (exc.status || "").trim().toUpperCase() !== "RESOLVED",
    );
    if (activeBlocking.length > 0) {
      const refs = activeBlocking
        .map((e) => `${e.exceptionId} (${e.category})`)
        .join(", ");
      throw new LifecycleTransitionError(
        "SHIPMENT_BLOCKING_EXCEPTION",
        `Shipment '${shipment.trackingNumber || shipment.id}' has ${activeBlocking.length} open blocking operational exception(s): ${refs}. Resolve or approve mitigation before recording POD.`,
        409,
        activeBlocking.map((e) => ({
          type: "BLOCKING_EXCEPTION" as const,
          id: e.exceptionId,
          reference: e.category,
          detail: `Open blocking exception (${e.status})`,
        })),
      );
    }

    const heldClearances = clearances.filter((clr) => {
      const semantic = mapCustomsEventSemanticStatus(
        clr.status,
        clr.routingChannel,
      );
      return semantic === "HOLD";
    });
    const shipmentHeld =
      (shipment.clearanceStatus || "").trim().toUpperCase() === "HOLD";
    const allClearancesReleased =
      clearances.length > 0 &&
      clearances.every((clr) => {
        const sem = mapCustomsEventSemanticStatus(
          clr.status,
          clr.routingChannel,
        );
        return sem === "CLEARED" || sem === "RELEASED";
      });

    if (heldClearances.length > 0 || (shipmentHeld && !allClearancesReleased)) {
      const blockers: DeliveryBlockerDetail[] =
        heldClearances.length > 0
          ? heldClearances.map((c) => ({
              type: "CUSTOMS_HOLD" as const,
              id: c.id,
              reference: c.clearanceNumber || c.id,
              detail: `Customs clearance status=${c.status}, channel=${c.routingChannel || "HOLD"}`,
            }))
          : [
              {
                type: "CUSTOMS_HOLD",
                id: shipment.id,
                reference: shipment.trackingNumber || shipment.id,
                detail: "Shipment clearanceStatus is HOLD",
              },
            ];
      const refs = blockers.map((b) => b.reference).join(", ");
      throw new LifecycleTransitionError(
        "SHIPMENT_CUSTOMS_HOLD",
        `Shipment '${shipment.trackingNumber || shipment.id}' cannot record POD while under Customs HOLD (${refs}). Release customs clearance first.`,
        409,
        blockers,
      );
    }
  }

  return { alreadyDelivered: false };
}

// ============================================================================
// 6. INVOICE LIFECYCLE GUARD (ADR 0082 WAVE 4)
// ============================================================================

export type CanonicalInvoiceStatus =
  "Draft" | "Pending" | "Issued" | "Overdue" | "Paid" | "Cancelled";

const CANONICAL_INVOICE_STATUS_MAP: Readonly<
  Record<string, CanonicalInvoiceStatus>
> = {
  DRAFT: "Draft",
  PENDING: "Pending",
  ISSUED: "Issued",
  OVERDUE: "Overdue",
  PAID: "Paid",
  SETTLED: "Paid",
  CANCELLED: "Cancelled",
  CANCELED: "Cancelled",
};

const LEGAL_INVOICE_TRANSITIONS: Readonly<
  Record<CanonicalInvoiceStatus, readonly CanonicalInvoiceStatus[]>
> = {
  Draft: ["Issued", "Pending", "Cancelled"],
  Pending: ["Issued", "Paid", "Overdue", "Cancelled"],
  Issued: ["Paid", "Overdue", "Cancelled"],
  Overdue: ["Paid", "Cancelled"],
  Paid: [],
  Cancelled: [],
};

/**
 * Normalizes case-insensitive invoice status inputs to the canonical Title-case
 * values used by `invoices` & `InvoicingModule`.
 */
export function normalizeInvoiceStatus(raw: string): CanonicalInvoiceStatus {
  const key = (raw || "").trim().toUpperCase();
  const normalized = CANONICAL_INVOICE_STATUS_MAP[key];
  if (!normalized) {
    throw new LifecycleTransitionError(
      "INVALID_INVOICE_STATUS",
      `Unsupported invoice status '${raw}'. Expected one of Draft, Pending, Issued, Overdue, Paid, Cancelled.`,
      400,
    );
  }
  return normalized;
}

/**
 * Enforces strict `Draft -> Issued -> Paid` lifecycle transitions.
 * - Idempotent on same-state replay.
 * - Immutable once `Paid` or `Cancelled`.
 * - Rejects skipping `Issued` (`Draft -> Paid`) with HTTP 409 `INVALID_INVOICE_TRANSITION`.
 */
export function assertInvoiceStatusTransition(
  currentStatus: string,
  nextStatus: CanonicalInvoiceStatus,
): { idempotent: boolean; currentCanonical: CanonicalInvoiceStatus } {
  const currentKey = (currentStatus || "Draft").trim().toUpperCase();
  const currentCanonical: CanonicalInvoiceStatus =
    CANONICAL_INVOICE_STATUS_MAP[currentKey] ?? "Draft";

  if (currentCanonical === nextStatus) {
    return { idempotent: true, currentCanonical };
  }

  const allowed = LEGAL_INVOICE_TRANSITIONS[currentCanonical];
  if (!allowed.includes(nextStatus)) {
    throw new LifecycleTransitionError(
      "INVALID_INVOICE_TRANSITION",
      `Illegal invoice status transition: '${currentCanonical}' -> '${nextStatus}'. Invoices must follow Draft -> Issued -> Paid and are immutable once Paid.`,
      409,
    );
  }

  return { idempotent: false, currentCanonical };
}

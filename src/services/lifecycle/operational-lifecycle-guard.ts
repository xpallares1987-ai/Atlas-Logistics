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
  | "INVALID_CUSTOMS_TRANSITION";

export class LifecycleTransitionError extends Error {
  public readonly statusCode: number;
  public readonly code: LifecycleErrorCode;

  constructor(code: LifecycleErrorCode, message: string, statusCode = 409) {
    super(message);
    this.name = "LifecycleTransitionError";
    this.code = code;
    this.statusCode = statusCode;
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

/**
 * @file shipment-status.ts
 * @description Known shipment statuses and the one rule every external feed must
 * respect when it moves a shipment (audit finding M8, 2026-12-03): the status must
 * be a known value, and a finished shipment is never reopened by a feed.
 * @module @atlas/api/lib/shipment-status
 */

export const SHIPMENT_STATUSES = [
  "DRAFT",
  "PENDING",
  "PLANNED",
  "BOOKED",
  "CONFIRMED",
  "ACTIVE",
  "IN_PROGRESS",
  "IN_TRANSIT",
  "AT_PORT",
  "ARRIVED",
  "CUSTOMS",
  "CUSTOMS_CLEARED",
  "EXCEPTION",
  "DELAYED",
  "DELIVERED",
  "COMPLETED",
  "CLOSED",
  "CANCELLED",
] as const;

export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];

const KNOWN: ReadonlySet<string> = new Set(SHIPMENT_STATUSES);

/** Statuses a carrier or tracking feed may not move a shipment out of. */
export const TERMINAL_SHIPMENT_STATUSES: ReadonlySet<string> = new Set([
  "DELIVERED",
  "COMPLETED",
  "CLOSED",
  "CANCELLED",
]);

export class ShipmentStatusError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ShipmentStatusError";
  }
}

/** Normalizes a status string, or returns null when it is not a known status. */
export function normalizeShipmentStatus(raw: unknown): ShipmentStatus | null {
  if (typeof raw !== "string") return null;
  const upper = raw
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");
  return KNOWN.has(upper) ? (upper as ShipmentStatus) : null;
}

/**
 * Validates a status change coming from an automated feed and returns the
 * normalized next status. Throws ShipmentStatusError when it is not allowed.
 */
export function assertFeedStatusChange(
  previous: string | null | undefined,
  next: unknown,
): ShipmentStatus {
  const normalized = normalizeShipmentStatus(next);
  if (!normalized) {
    throw new ShipmentStatusError(
      `Unknown shipment status: ${String(next).slice(0, 40)}`,
    );
  }
  const prev = (previous ?? "").trim().toUpperCase();
  if (TERMINAL_SHIPMENT_STATUSES.has(prev) && normalized !== prev) {
    throw new ShipmentStatusError(
      `Shipment is ${prev}; a feed cannot move it to ${normalized}`,
    );
  }
  return normalized;
}

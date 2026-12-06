/**
 * @file useShipments.ts
 * @description Shared React Query hooks and dynamic entity selector helpers for live shipments and bookings.
 * @module @atlas/frontend/hooks/useShipments
 * @see {@link AGENTS.md}
 */

import { useApiQuery } from "./useApiQuery";

export const CANONICAL_FALLBACK_SHIPMENT_ID = "sh_demo_01";
export const CANONICAL_FALLBACK_BOOKING_ID = "bkg_demo_01";

export interface Shipment {
  id: string;
  trackingNumber: string;
  status: string;
  origin: string;
  destination: string;
  vesselName: string;
  voyageNumber: string;
  serviceType: string;
  createdAt: string;
  type?: string;
  vessel?: string;
  progress?: number;
  eta?: string;
}

export interface BookingSummary {
  id: string;
  referenceNumber?: string | null;
  origin?: string | null;
  destination?: string | null;
  vessel?: string | null;
  status?: string | null;
}

/**
 * Resolves the active entity identifier from loaded DB records without hardcoding
 * a demo ID when live tenant records exist. Keeps valid current selections,
 * otherwise defaults to the first live item or canonical fallback when empty.
 */
export function resolveDefaultEntityId<T extends { id: string }>(
  items: readonly T[],
  currentId?: string | null,
  preferredFallback = CANONICAL_FALLBACK_SHIPMENT_ID,
): string {
  const trimmedCurrent = typeof currentId === "string" ? currentId.trim() : "";
  if (items.length === 0) {
    return trimmedCurrent || preferredFallback;
  }
  if (trimmedCurrent && items.some((item) => item.id === trimmedCurrent)) {
    return trimmedCurrent;
  }
  return items[0].id;
}

export function formatShipmentOptionLabel(
  shipment: Pick<Shipment, "id" | "trackingNumber" | "origin" | "destination">,
): string {
  const ref = shipment.trackingNumber || shipment.id;
  if (shipment.origin && shipment.destination) {
    return `${ref} · ${shipment.origin} → ${shipment.destination}`;
  }
  return ref;
}

export function useShipments() {
  return useApiQuery<Shipment[]>(["shipments"], "/shipments");
}

export function useBookings() {
  return useApiQuery<BookingSummary[]>(["/api/bookings"], "/bookings");
}

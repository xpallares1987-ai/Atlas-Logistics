/**
 * @file invoice-traceability.service.ts
 * @description Batch Quote -> Booking -> Shipment traceability resolver for AR/AP invoices,
 * eliminating N+1 database lookups across invoice list and detail endpoints.
 * @module @atlas/services/accounting/invoice-traceability
 * @see {@link docs/adr/0082-unified-operational-cohesion-event-backbone.md}
 */

import { inArray } from "drizzle-orm";
import { db } from "../../db/index.js";
import { bookings, shipments } from "../../db/schema/operations.js";
import { quotes } from "../../db/schema/pricing.js";

export interface InvoiceTraceabilitySummary {
  quoteId: string | null;
  quoteNumber: string | null;
  bookingId: string | null;
  bookingReference: string | null;
  shipmentId: string | null;
  shipmentTrackingNumber: string | null;
}

/**
 * Batch-resolves upstream Quote -> Booking -> Shipment traceability for a set of shipment IDs
 * without N+1 queries.
 */
export async function resolveInvoiceTraceabilityMap(
  shipmentIds: readonly string[],
): Promise<Map<string, InvoiceTraceabilitySummary>> {
  const uniqueIds = Array.from(new Set(shipmentIds.filter(Boolean)));
  const map = new Map<string, InvoiceTraceabilitySummary>();
  if (uniqueIds.length === 0) return map;

  const shipmentRows = await db
    .select({
      id: shipments.id,
      trackingNumber: shipments.trackingNumber,
    })
    .from(shipments)
    .where(inArray(shipments.id, uniqueIds));

  const bookingRows = await db
    .select({
      id: bookings.id,
      referenceNumber: bookings.referenceNumber,
      shipmentId: bookings.shipmentId,
      quoteId: bookings.quoteId,
    })
    .from(bookings)
    .where(inArray(bookings.shipmentId, uniqueIds));

  const bookingByShipmentId = new Map<string, (typeof bookingRows)[number]>();
  const quoteIds: string[] = [];
  const bookingIdsWithoutQuoteId: string[] = [];

  for (const b of bookingRows) {
    if (b.shipmentId && !bookingByShipmentId.has(b.shipmentId)) {
      bookingByShipmentId.set(b.shipmentId, b);
      if (b.quoteId) {
        quoteIds.push(b.quoteId);
      } else {
        bookingIdsWithoutQuoteId.push(b.id);
      }
    }
  }

  const quoteById = new Map<string, { id: string; quoteNumber: string }>();
  const quoteByConvertedBookingId = new Map<
    string,
    { id: string; quoteNumber: string }
  >();

  if (quoteIds.length > 0) {
    const qRows = await db
      .select({ id: quotes.id, quoteNumber: quotes.quoteNumber })
      .from(quotes)
      .where(inArray(quotes.id, quoteIds));
    for (const q of qRows) {
      quoteById.set(q.id, q);
    }
  }

  if (bookingIdsWithoutQuoteId.length > 0) {
    const qRows = await db
      .select({
        id: quotes.id,
        quoteNumber: quotes.quoteNumber,
        convertedBookingId: quotes.convertedBookingId,
      })
      .from(quotes)
      .where(inArray(quotes.convertedBookingId, bookingIdsWithoutQuoteId));
    for (const q of qRows) {
      if (q.convertedBookingId) {
        quoteByConvertedBookingId.set(q.convertedBookingId, {
          id: q.id,
          quoteNumber: q.quoteNumber,
        });
      }
    }
  }

  for (const s of shipmentRows) {
    const booking = bookingByShipmentId.get(s.id) ?? null;
    const quote = booking
      ? ((booking.quoteId ? quoteById.get(booking.quoteId) : undefined) ??
        quoteByConvertedBookingId.get(booking.id) ??
        null)
      : null;

    map.set(s.id, {
      quoteId: quote?.id ?? null,
      quoteNumber: quote?.quoteNumber ?? null,
      bookingId: booking?.id ?? null,
      bookingReference: booking?.referenceNumber ?? null,
      shipmentId: s.id,
      shipmentTrackingNumber: s.trackingNumber ?? null,
    });
  }

  return map;
}

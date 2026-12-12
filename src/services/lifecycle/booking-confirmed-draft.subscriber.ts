/**
 * @file booking-confirmed-draft.subscriber.ts
 * @description Idempotent TransactionalOutboxBus subscriber for `booking.confirmed` events.
 * Auto-provisions strictly non-binding safe-draft downstream records (ADR 0082 §5):
 * 1. `DRAFT` `customs_clearances` + `customs_clearance_shipments` brokerage dossier.
 * 2. Initial freight cost accrual in `costs` seeded from `quotes.locked_rate_snapshot_json`
 *    (or booking buy-rate estimate when standalone).
 * @module @atlas/services/lifecycle/booking-confirmed-draft-subscriber
 * @see {@link docs/adr/0082-unified-operational-cohesion-event-backbone.md}
 */

import { eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import {
  customsClearances,
  customsClearanceShipments,
} from "../../db/schema/customs_brokerage.js";
import { addresses } from "../../db/schema/core.js";
import { costs } from "../../db/schema/finance.js";
import { quotes } from "../../db/schema/pricing.js";
import { bookings, shipments } from "../../db/schema/operations.js";
import { outboxBus } from "../../scm/kernel/outbox-bus.js";
import type { DomainEventEnvelope } from "../../scm/kernel/primitives.js";
import { fromCents } from "../../lib/money.js";
import { logger } from "../../config/logger.js";

// ============================================================================
// 1. TYPES & CONSTANTS
// ============================================================================

export const BOOKING_CONFIRMED_DRAFT_CONSUMER =
  "booking-confirmed-draft-subscriber";

export interface BookingConfirmedPayload {
  bookingId: string;
  shipmentId: string;
  companyId: string;
  quoteId?: string | null;
  referenceNumber?: string | null;
  trackingNumber?: string | null;
  origin?: string | null;
  destination?: string | null;
  equipment?: string | null;
  weightKg?: number | null;
  commodity?: string | null;
  rateAmount?: number | null;
  buyRateTotalCents?: number | null;
  currency?: string | null;
}

// ============================================================================
// 2. HELPERS
// ============================================================================

function normalizeCodeSuffix(raw: string, maxLen: number): string {
  const cleaned = raw.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  return (cleaned || "000000").slice(-maxLen).padStart(maxLen, "0");
}

async function resolveDeclarantAddressId(): Promise<string | null> {
  const rows = await db
    .select({ id: addresses.id, addressType: addresses.addressType })
    .from(addresses)
    .limit(20);

  if (rows.length === 0) return null;

  const broker = rows.find((r) =>
    (r.addressType || "").toUpperCase().includes("CUSTOMS"),
  );
  return (broker ?? rows[0]).id;
}

function resolveOriginCountryCode(origin: string | null | undefined): string {
  const cleaned = (origin || "").trim().toUpperCase();
  if (/^[A-Z]{2}/.test(cleaned)) {
    return cleaned.slice(0, 2);
  }
  return "CN";
}

function resolveCustomsOfficeCode(
  destination: string | null | undefined,
): string {
  const cleaned = (destination || "").trim().toUpperCase();
  if (cleaned.startsWith("ES")) return "ES000801";
  if (cleaned.startsWith("NL")) return "NL000396";
  if (cleaned.startsWith("DE")) return "DE004851";
  return "ES000801";
}

// ============================================================================
// 3. SAFE-DRAFT PROVISIONING HANDLER
// ============================================================================

/**
 * Idempotently provisions the `DRAFT` customs brokerage dossier and initial cost accrual
 * for a newly confirmed booking's shipment. Safe to re-run on outbox replay.
 */
export async function handleBookingConfirmedDraftProvisioning(
  envelope: DomainEventEnvelope<BookingConfirmedPayload>,
): Promise<void> {
  const payload = envelope.payload;
  if (!payload || !payload.shipmentId || !payload.companyId) {
    logger.warn(
      { eventId: envelope.eventId },
      "Skipping booking-confirmed draft provisioning: missing shipmentId or companyId",
    );
    return;
  }

  const { shipmentId, companyId } = payload;

  // Verify target shipment exists before inserting FK-dependent records
  const shipmentRows = await db
    .select({
      id: shipments.id,
      origin: shipments.origin,
      destination: shipments.destination,
      weight: shipments.weight,
      companyId: shipments.companyId,
    })
    .from(shipments)
    .where(eq(shipments.id, shipmentId))
    .limit(1);

  if (shipmentRows.length === 0) {
    logger.warn(
      { eventId: envelope.eventId, shipmentId },
      "Skipping booking-confirmed draft provisioning: shipment not found",
    );
    return;
  }

  const shipment = shipmentRows[0];
  const ownerCompanyId = shipment.companyId || companyId;

  // 1. Idempotent DRAFT customs_clearances + customs_clearance_shipments dossier
  const existingLink = await db
    .select({
      id: customsClearanceShipments.id,
      clearanceId: customsClearanceShipments.clearanceId,
    })
    .from(customsClearanceShipments)
    .where(eq(customsClearanceShipments.shipmentId, shipmentId))
    .limit(1);

  if (existingLink.length === 0) {
    const declarantAddressId = await resolveDeclarantAddressId();
    if (declarantAddressId) {
      const year = new Date().getFullYear();
      const suffix = normalizeCodeSuffix(shipmentId, 8);
      const clearanceId = `clr_${suffix.toLowerCase()}`;
      const clearanceNumber = `DUA-${year}-AUTO-${suffix}`;
      const mrn = `${String(year).slice(-2)}ES000801${suffix}`;
      const grossMassKg = Math.max(
        1,
        Number(payload.weightKg ?? shipment.weight ?? 12000),
      );
      const netMassKg = Math.round(grossMassKg * 0.92 * 100) / 100;
      const customsValueEur = Math.max(
        1000,
        Math.round(Number(payload.rateAmount ?? 2500) * 10),
      );

      await db
        .insert(customsClearances)
        .values({
          id: clearanceId,
          clearanceNumber,
          mrn,
          procedureType: "IMPORT_4000",
          customsOfficeCode: resolveCustomsOfficeCode(
            payload.destination ?? shipment.destination,
          ),
          importerCompanyId: ownerCompanyId,
          declarantAddressId,
          taricCode: "8471300000",
          goodsDescription:
            payload.commodity || "General Commercial Cargo (Auto-Draft)",
          originCountryCode: resolveOriginCountryCode(
            payload.origin ?? shipment.origin,
          ),
          grossMassKg,
          netMassKg,
          customsValueEur,
          dutyTariffRatePercent: 0,
          assessedDutyAmountEur: 0,
          importVatRatePercent: 21,
          assessedVatAmountEur: Math.round(customsValueEur * 0.21 * 100) / 100,
          totalDisbursementEur: 0,
          routingChannel: "PENDING",
          status: "DRAFT",
          tenantId: ownerCompanyId,
        })
        .onConflictDoNothing();

      await db
        .insert(customsClearanceShipments)
        .values({
          id: `ccs_${suffix.toLowerCase()}`,
          clearanceId,
          shipmentId,
          allocatedNetMassKg: netMassKg,
          proratedDutyEur: 0,
          proratedVatEur: Math.round(customsValueEur * 0.21 * 100) / 100,
          proratedDisbursementEur: 0,
        })
        .onConflictDoNothing();
    } else {
      logger.warn(
        { eventId: envelope.eventId, shipmentId },
        "No address available for declarantAddressId; skipping DRAFT customs_clearances creation",
      );
    }
  }

  // 2. Idempotent initial cost accrual in `costs`
  const accrualId = `accrual_${shipmentId}`;
  const existingAccrual = await db
    .select({ id: costs.id })
    .from(costs)
    .where(eq(costs.id, accrualId))
    .limit(1);

  if (existingAccrual.length === 0) {
    let buyRateCents: number | null =
      typeof payload.buyRateTotalCents === "number" &&
      payload.buyRateTotalCents >= 0
        ? payload.buyRateTotalCents
        : null;
    let currency = (payload.currency || "USD").toUpperCase();

    // Prefer the frozen quote snapshot when a quoteId is linked via payload or booking FK
    let effectiveQuoteId = payload.quoteId ?? null;
    if (!effectiveQuoteId && payload.bookingId) {
      const bookingRow = await db
        .select({ quoteId: bookings.quoteId })
        .from(bookings)
        .where(eq(bookings.id, payload.bookingId))
        .limit(1);
      effectiveQuoteId = bookingRow[0]?.quoteId ?? null;
    }

    if (effectiveQuoteId) {
      const quoteRow = await db
        .select({
          buyRateTotalCents: quotes.buyRateTotalCents,
          lockedRateSnapshotJson: quotes.lockedRateSnapshotJson,
        })
        .from(quotes)
        .where(eq(quotes.id, effectiveQuoteId))
        .limit(1);
      if (quoteRow.length > 0) {
        const snap = quoteRow[0].lockedRateSnapshotJson;
        if (snap && typeof snap.buyRateTotalCents === "number") {
          buyRateCents = snap.buyRateTotalCents;
          if (snap.currency) currency = snap.currency.toUpperCase();
        } else if (typeof quoteRow[0].buyRateTotalCents === "number") {
          buyRateCents = quoteRow[0].buyRateTotalCents;
        }
      }
    }

    const amount =
      buyRateCents !== null
        ? fromCents(Math.max(0, buyRateCents))
        : Math.max(
            0,
            Math.round(Number(payload.rateAmount ?? 0) * 0.85 * 100) / 100,
          );

    if (amount > 0) {
      const now = new Date();
      await db
        .insert(costs)
        .values({
          id: accrualId,
          shipmentId,
          vendorId: null,
          amount,
          currency,
          description: `Initial freight cost accrual (${payload.referenceNumber || payload.bookingId})`,
          costCategory: "FREIGHT_BUY",
          sourceType: "QUOTE_ACCRUAL",
          sourceEntityId: effectiveQuoteId || payload.bookingId || shipmentId,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing();
    }
  }
}

/**
 * Registers the `booking.confirmed` safe-draft subscriber on the unified `outboxBus`.
 */
export function registerBookingConfirmedDraftSubscriber(): void {
  outboxBus.subscribe<BookingConfirmedPayload>(
    "booking.confirmed",
    BOOKING_CONFIRMED_DRAFT_CONSUMER,
    handleBookingConfirmedDraftProvisioning,
  );
}

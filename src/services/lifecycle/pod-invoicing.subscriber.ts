/**
 * @file pod-invoicing.subscriber.ts
 * @description Idempotent TransactionalOutboxBus subscriber for ADR 0082 Wave 4.
 * Upon `shipment.delivered_pod`, automatically provisions a safe-draft (`Draft`) AR invoice
 * seeded in integer cents from `quotes.lockedRateSnapshotJson` / `sellRateTotalCents` (fallback
 * to shipment `revenues`) plus zero-markup `SUPLIDO` pass-through lines from unbilled
 * `customs_disbursements` and released `customs_clearances` (duties + import VAT) so
 * `GlSyncService.mapGlAccount` segregates GL `475000` (Suplidos) from GL `700000` (Freight).
 * Skips auto-drafting when total billable amount is 0 cents.
 * @module @atlas/services/lifecycle/pod-invoicing-subscriber
 * @see {@link docs/adr/0082-unified-operational-cohesion-event-backbone.md}
 */

import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import { db } from "../../db/index.js";
import { bookings, shipments } from "../../db/schema/operations.js";
import { quotes } from "../../db/schema/pricing.js";
import {
  customsClearances,
  customsClearanceShipments,
  customsDisbursements,
} from "../../db/schema/customs_brokerage.js";
import { invoices, invoiceItems, revenues } from "../../db/schema/finance.js";
import { outboxBus } from "../../scm/kernel/outbox-bus.js";
import {
  DEFAULT_OPERATOR_ACTOR,
  type DomainEventEnvelope,
} from "../../scm/kernel/primitives.js";
import { toCents } from "../../lib/money.js";
import { logger } from "../../config/logger.js";

// ============================================================================
// CONSTANTS & TYPES
// ============================================================================

export const POD_DRAFT_INVOICE_CONSUMER = "pod-draft-ar-invoice-subscriber";

export interface PodDeliveredEventPayload {
  shipmentId?: string;
  companyId?: string;
  trackingNumber?: string;
  deliveredAt?: string;
  podReference?: string | null;
}

export interface PodInvoicingResult {
  created: boolean;
  invoiceId: string | null;
  invoiceNumber: string | null;
  amountCents: number;
  lineCount: number;
  suplidoLineCount: number;
  skippedReason?:
    "MISSING_SHIPMENT" | "ALREADY_EXISTS" | "ZERO_BILLABLE_AMOUNT";
}

interface DraftLineSpec {
  idSuffix: string;
  description: string;
  quantity: number;
  unitPriceCents: number;
  totalCents: number;
  isSuplido: boolean;
}

const RELEASED_CLEARANCE_STATUSES = new Set(["LEVANTE_RELEASED", "DISCHARGED"]);

// ============================================================================
// CORE IDEMPOTENT HANDLER
// ============================================================================

/**
 * Idempotently provisions a `Draft` AR invoice for a delivered shipment.
 * Safe to invoke multiple times or via outbox DLQ replay.
 */
export async function handleShipmentDeliveredPodInvoicing(
  event: DomainEventEnvelope<unknown>,
): Promise<PodInvoicingResult> {
  const payload = (event.payload ?? {}) as PodDeliveredEventPayload;
  const shipmentId = payload.shipmentId || event.aggregateId;
  if (!shipmentId) {
    return {
      created: false,
      invoiceId: null,
      invoiceNumber: null,
      amountCents: 0,
      lineCount: 0,
      suplidoLineCount: 0,
      skippedReason: "MISSING_SHIPMENT",
    };
  }

  // 1. Load shipment
  const [shipment] = await db
    .select()
    .from(shipments)
    .where(eq(shipments.id, shipmentId))
    .limit(1);

  if (!shipment) {
    logger.warn(
      { shipmentId, eventId: event.eventId },
      "PodInvoicingSubscriber: shipment not found, skipping auto-draft",
    );
    return {
      created: false,
      invoiceId: null,
      invoiceNumber: null,
      amountCents: 0,
      lineCount: 0,
      suplidoLineCount: 0,
      skippedReason: "MISSING_SHIPMENT",
    };
  }

  // 2. Idempotency check: reuse existing non-cancelled AR invoice for this shipment
  const [existingAr] = await db
    .select({
      id: invoices.id,
      invoiceNumber: invoices.invoiceNumber,
      amountCents: invoices.amountCents,
    })
    .from(invoices)
    .where(
      and(
        eq(invoices.shipmentId, shipmentId),
        eq(invoices.type, "AR"),
        ne(invoices.status, "Cancelled"),
      ),
    )
    .limit(1);

  if (existingAr) {
    return {
      created: false,
      invoiceId: existingAr.id,
      invoiceNumber: existingAr.invoiceNumber,
      amountCents: existingAr.amountCents,
      lineCount: 0,
      suplidoLineCount: 0,
      skippedReason: "ALREADY_EXISTS",
    };
  }

  // 3. Resolve commercial freight sell rate (integer cents)
  const [booking] = await db
    .select()
    .from(bookings)
    .where(eq(bookings.shipmentId, shipmentId))
    .limit(1);

  let quoteRow: typeof quotes.$inferSelect | null = null;
  if (booking?.quoteId) {
    const [q] = await db
      .select()
      .from(quotes)
      .where(eq(quotes.id, booking.quoteId))
      .limit(1);
    quoteRow = q ?? null;
  } else if (booking?.id) {
    const [q] = await db
      .select()
      .from(quotes)
      .where(eq(quotes.convertedBookingId, booking.id))
      .limit(1);
    quoteRow = q ?? null;
  }

  const lockedSnapshot = quoteRow?.lockedRateSnapshotJson ?? null;
  let freightCents = 0;
  let currency = lockedSnapshot?.currency || "EUR";
  let freightDescription = `International Freight Transport — ${
    shipment.trackingNumber || shipment.id
  }`;

  if (lockedSnapshot && lockedSnapshot.sellRateTotalCents > 0) {
    freightCents = Math.round(lockedSnapshot.sellRateTotalCents);
    freightDescription = `International Freight (${lockedSnapshot.equipment || "STD"}) — Quote ${lockedSnapshot.quoteNumber} / ${shipment.trackingNumber || shipment.id}`;
  } else if (quoteRow && quoteRow.sellRateTotalCents > 0) {
    freightCents = Math.round(quoteRow.sellRateTotalCents);
    freightDescription = `International Freight (${quoteRow.equipment || "STD"}) — Quote ${quoteRow.quoteNumber} / ${shipment.trackingNumber || shipment.id}`;
  } else {
    const revRows = await db
      .select({ amount: revenues.amount, currency: revenues.currency })
      .from(revenues)
      .where(eq(revenues.shipmentId, shipmentId));
    if (revRows.length > 0) {
      freightCents = revRows.reduce(
        (acc, row) => acc + Math.max(0, toCents(row.amount)),
        0,
      );
      if (revRows[0]?.currency) {
        currency = revRows[0].currency;
      }
    }
  }

  const draftLines: DraftLineSpec[] = [];
  if (freightCents > 0) {
    draftLines.push({
      idSuffix: "freight",
      description: freightDescription,
      quantity: 1,
      unitPriceCents: freightCents,
      totalCents: freightCents,
      isSuplido: false,
    });
  }

  // 4. Resolve zero-markup SUPLIDO pass-through lines:
  //    (a) Unbilled customs_disbursements (stamping arInvoiceId to prevent double billing)
  const unbilledDisbursements = await db
    .select()
    .from(customsDisbursements)
    .where(
      and(
        eq(customsDisbursements.shipmentId, shipmentId),
        eq(customsDisbursements.isZeroMarkupValidated, true),
        isNull(customsDisbursements.arInvoiceId),
      ),
    );

  const coveredClearanceTypes = new Set<string>();
  const disbursementIdsToStamp: string[] = [];

  for (const disb of unbilledDisbursements) {
    const disbCents = Math.max(0, toCents(disb.billedRevenueAmountEur));
    if (disbCents <= 0) continue;

    coveredClearanceTypes.add(`${disb.clearanceId}:${disb.disbursementType}`);
    disbursementIdsToStamp.push(disb.id);

    const typeLabel =
      disb.disbursementType === "IMPORT_DUTY"
        ? "Customs Duty"
        : disb.disbursementType === "IMPORT_VAT"
          ? "Import VAT"
          : disb.disbursementType.replace(/_/g, " ");

    draftLines.push({
      idSuffix: `disb_${disb.id.slice(-8)}`,
      description: `SUPLIDO — ${typeLabel} Pass-Through (Voucher ${disb.officialVoucherNumber})`,
      quantity: 1,
      unitPriceCents: disbCents,
      totalCents: disbCents,
      isSuplido: true,
    });
  }

  //    (b) Released customs_clearances (LEVANTE_RELEASED / DISCHARGED) assessed duty & VAT
  //        when not already itemized in customs_disbursements for that clearance
  const clearanceLinks = await db
    .select({
      clearanceId: customsClearanceShipments.clearanceId,
      proratedDutyEur: customsClearanceShipments.proratedDutyEur,
      proratedVatEur: customsClearanceShipments.proratedVatEur,
    })
    .from(customsClearanceShipments)
    .where(eq(customsClearanceShipments.shipmentId, shipmentId));

  if (clearanceLinks.length > 0) {
    const clearanceIds = clearanceLinks.map((l) => l.clearanceId);
    const clearanceRows = await db
      .select()
      .from(customsClearances)
      .where(inArray(customsClearances.id, clearanceIds));

    const clearanceById = new Map(clearanceRows.map((c) => [c.id, c]));

    for (const link of clearanceLinks) {
      const clr = clearanceById.get(link.clearanceId);
      if (!clr || !RELEASED_CLEARANCE_STATUSES.has(clr.status.toUpperCase())) {
        continue;
      }

      if (!coveredClearanceTypes.has(`${clr.id}:IMPORT_DUTY`)) {
        const dutyEur =
          link.proratedDutyEur > 0
            ? link.proratedDutyEur
            : clr.assessedDutyAmountEur;
        const dutyCents = Math.max(0, toCents(dutyEur));
        if (dutyCents > 0) {
          draftLines.push({
            idSuffix: `duty_${clr.id.slice(-8)}`,
            description: `SUPLIDO — Customs Duty (DUA ${clr.clearanceNumber})`,
            quantity: 1,
            unitPriceCents: dutyCents,
            totalCents: dutyCents,
            isSuplido: true,
          });
        }
      }

      if (!coveredClearanceTypes.has(`${clr.id}:IMPORT_VAT`)) {
        const vatEur =
          link.proratedVatEur > 0
            ? link.proratedVatEur
            : clr.assessedVatAmountEur;
        const vatCents = Math.max(0, toCents(vatEur));
        if (vatCents > 0) {
          draftLines.push({
            idSuffix: `vat_${clr.id.slice(-8)}`,
            description: `SUPLIDO — Import VAT (DUA ${clr.clearanceNumber})`,
            quantity: 1,
            unitPriceCents: vatCents,
            totalCents: vatCents,
            isSuplido: true,
          });
        }
      }
    }
  }

  // 5. Skip auto-drafting when total billable amount is 0 cents
  const totalAmountCents = draftLines.reduce((sum, l) => sum + l.totalCents, 0);
  if (totalAmountCents <= 0) {
    logger.info(
      { shipmentId },
      "PodInvoicingSubscriber: total billable amount is 0 cents, skipping auto-draft",
    );
    return {
      created: false,
      invoiceId: null,
      invoiceNumber: null,
      amountCents: 0,
      lineCount: 0,
      suplidoLineCount: 0,
      skippedReason: "ZERO_BILLABLE_AMOUNT",
    };
  }

  // 6. Atomically create Draft AR invoice + invoice_items + stamp disbursements
  const invoiceId = `inv_ar_pod_${shipmentId}`;
  const cleanRef = (shipment.trackingNumber || shipmentId)
    .replace(/[^A-Za-z0-9_-]/g, "")
    .slice(0, 24);
  const invoiceNumber = `INV-POD-${cleanRef}`;
  const now = new Date();
  const dueDate = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

  let actuallyInserted = false;
  await db.transaction(async (tx) => {
    const [raceCheck] = await tx
      .select({ id: invoices.id })
      .from(invoices)
      .where(
        and(
          eq(invoices.shipmentId, shipmentId),
          eq(invoices.type, "AR"),
          ne(invoices.status, "Cancelled"),
        ),
      )
      .limit(1);

    if (raceCheck) return;

    await tx
      .insert(invoices)
      .values({
        id: invoiceId,
        invoiceNumber,
        type: "AR",
        shipmentId,
        companyId: shipment.companyId,
        amountCents: totalAmountCents,
        taxAmountCents: 0,
        taxRate: 0,
        currency,
        status: "Draft",
        dueDate,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();

    for (let idx = 0; idx < draftLines.length; idx++) {
      const line = draftLines[idx];
      await tx
        .insert(invoiceItems)
        .values({
          id: `item_pod_${shipmentId}_${idx}_${line.idSuffix}`,
          invoiceId,
          description: line.description,
          quantity: line.quantity,
          unitPriceCents: line.unitPriceCents,
          totalCents: line.totalCents,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing();
    }

    if (disbursementIdsToStamp.length > 0) {
      await tx
        .update(customsDisbursements)
        .set({
          arInvoiceId: invoiceId,
          updatedAt: now.toISOString(),
        })
        .where(inArray(customsDisbursements.id, disbursementIdsToStamp));
    }

    actuallyInserted = true;
  });

  if (!actuallyInserted) {
    return {
      created: false,
      invoiceId,
      invoiceNumber,
      amountCents: totalAmountCents,
      lineCount: 0,
      suplidoLineCount: 0,
      skippedReason: "ALREADY_EXISTS",
    };
  }

  const suplidoLineCount = draftLines.filter((l) => l.isSuplido).length;

  await outboxBus.publish({
    eventType: "invoice.draft_created",
    producerContext: "pod-invoicing",
    aggregateType: "Invoice",
    aggregateId: invoiceId,
    correlationId: shipment.trackingNumber || shipmentId,
    causationId: event.eventId,
    actor: {
      ...DEFAULT_OPERATOR_ACTOR,
      organizationId: shipment.companyId,
    },
    payload: {
      invoiceId,
      invoiceNumber,
      shipmentId,
      companyId: shipment.companyId,
      type: "AR",
      status: "Draft",
      amountCents: totalAmountCents,
      currency,
      lineCount: draftLines.length,
      suplidoLineCount,
      createdAt: now.toISOString(),
    },
  });

  logger.info(
    {
      invoiceId,
      invoiceNumber,
      shipmentId,
      amountCents: totalAmountCents,
      lineCount: draftLines.length,
      suplidoLineCount,
    },
    "PodInvoicingSubscriber: auto-provisioned Draft AR invoice on POD",
  );

  return {
    created: true,
    invoiceId,
    invoiceNumber,
    amountCents: totalAmountCents,
    lineCount: draftLines.length,
    suplidoLineCount,
  };
}

// ============================================================================
// REGISTRATION
// ============================================================================

let isRegistered = false;

/**
 * Registers the ADR 0082 Wave 4 POD -> Draft AR Invoice subscriber on `outboxBus`.
 * Safe to invoke repeatedly (idempotent).
 */
export function registerPodInvoicingSubscriber(): void {
  if (isRegistered) return;
  outboxBus.subscribe(
    "shipment.delivered_pod",
    POD_DRAFT_INVOICE_CONSUMER,
    async (event) => {
      await handleShipmentDeliveredPodInvoicing(event);
    },
  );
  isRegistered = true;
}

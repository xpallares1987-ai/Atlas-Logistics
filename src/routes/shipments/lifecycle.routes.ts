/**
 * @file lifecycle.routes.ts
 * @description Tenant-scoped unified lifecycle read model (`GET /api/shipments/:id/lifecycle`)
 * joining Quote -> Booking -> Shipment -> Customs Declarations/Clearances & Cost Accruals
 * via ADR 0082 Wave 1 relational FKs.
 * @module @atlas/routes/shipments/lifecycle
 * @see {@link docs/adr/0082-unified-operational-cohesion-event-backbone.md}
 */

import { FastifyPluginAsync } from "fastify";
import { eq, inArray } from "drizzle-orm";
import { db } from "../../db/index.js";
import {
  shipments,
  bookings,
  customsDeclarations,
} from "../../db/schema/operations.js";
import { quotes } from "../../db/schema/pricing.js";
import { poLineItems } from "../../db/schema/po.js";
import {
  customsClearances,
  customsClearanceShipments,
} from "../../db/schema/customs_brokerage.js";
import { costs } from "../../db/schema/finance.js";
import {
  assertTenantAccess,
  TenantAccessDeniedError,
} from "../../lib/tenancy/index.js";
import { fromCents } from "../../lib/money.js";
import {
  OPENAPI_ID_PARAMS_SCHEMA,
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  buildErrorResponses,
} from "../openapi.schemas.js";

// ============================================================================
// TYPES
// ============================================================================

export type LifecycleStageState =
  "COMPLETED" | "ACTIVE" | "PENDING" | "BLOCKED";

export interface LifecycleStageSummary {
  key: "quote" | "booking" | "shipment" | "customs";
  state: LifecycleStageState;
  statusLabel: string;
  entityId: string | null;
  reference: string | null;
}

// ============================================================================
// ROUTE PLUGIN
// ============================================================================

export const shipmentLifecycleRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get<{ Params: { id: string } }>(
    "/:id/lifecycle",
    {
      schema: {
        tags: ["Shipments"],
        summary:
          "Fetch unified Quote -> Booking -> Shipment -> Customs lifecycle chain for a shipment (ADR 0082)",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const { id } = request.params;

        const shipmentRows = await db
          .select()
          .from(shipments)
          .where(eq(shipments.id, id))
          .limit(1);

        if (shipmentRows.length === 0) {
          return reply.code(404).send({ error: `Shipment '${id}' not found` });
        }

        const shipment = shipmentRows[0];
        assertTenantAccess(shipment.companyId);

        // 1. Linked Booking (via Wave 1 bookings.shipmentId FK)
        const bookingRows = await db
          .select()
          .from(bookings)
          .where(eq(bookings.shipmentId, shipment.id))
          .limit(1);
        const booking = bookingRows[0] ?? null;

        // 2. Linked Quote (via bookings.quoteId FK or quotes.convertedBookingId)
        let quoteRow: typeof quotes.$inferSelect | null = null;
        if (booking?.quoteId) {
          const qRows = await db
            .select()
            .from(quotes)
            .where(eq(quotes.id, booking.quoteId))
            .limit(1);
          quoteRow = qRows[0] ?? null;
        } else if (booking?.id) {
          const qRows = await db
            .select()
            .from(quotes)
            .where(eq(quotes.convertedBookingId, booking.id))
            .limit(1);
          quoteRow = qRows[0] ?? null;
        }

        // 3. Linked PO line items (via poLineItems.bookingId)
        const linkedPoLines = booking
          ? await db
              .select({
                id: poLineItems.id,
                poId: poLineItems.poId,
                skuCode: poLineItems.skuCode,
                quantity: poLineItems.quantity,
              })
              .from(poLineItems)
              .where(eq(poLineItems.bookingId, booking.id))
          : [];

        // 4. Linked Customs Declarations & Brokerage Clearances
        const declarations = await db
          .select({
            id: customsDeclarations.id,
            duaNumber: customsDeclarations.duaNumber,
            status: customsDeclarations.status,
            totalPayable: customsDeclarations.totalPayable,
          })
          .from(customsDeclarations)
          .where(eq(customsDeclarations.shipmentId, shipment.id));

        const clearanceLinks = await db
          .select({
            clearanceId: customsClearanceShipments.clearanceId,
          })
          .from(customsClearanceShipments)
          .where(eq(customsClearanceShipments.shipmentId, shipment.id));

        const clearanceIds = clearanceLinks.map((row) => row.clearanceId);
        const clearances =
          clearanceIds.length > 0
            ? await db
                .select({
                  id: customsClearances.id,
                  clearanceNumber: customsClearances.clearanceNumber,
                  mrn: customsClearances.mrn,
                  status: customsClearances.status,
                  routingChannel: customsClearances.routingChannel,
                  levanteReleasedAt: customsClearances.levanteReleasedAt,
                })
                .from(customsClearances)
                .where(inArray(customsClearances.id, clearanceIds))
            : [];

        // 5. Linked Cost Accruals
        const shipmentCosts = await db
          .select({
            id: costs.id,
            amount: costs.amount,
            currency: costs.currency,
            description: costs.description,
          })
          .from(costs)
          .where(eq(costs.shipmentId, shipment.id));

        // 6. Compute canonical 4-stage stepper states
        const primaryClearance = clearances[0] ?? null;
        const primaryDeclaration = declarations[0] ?? null;

        const customsStatusRaw =
          primaryClearance?.status ||
          primaryDeclaration?.status ||
          shipment.clearanceStatus ||
          "PENDING";
        const customsStatusUpper = customsStatusRaw.toUpperCase();
        const isCustomsBlocked =
          customsStatusUpper.includes("HOLD") ||
          primaryClearance?.routingChannel === "RED";
        const isCustomsCleared =
          customsStatusUpper === "LEVANTE_RELEASED" ||
          customsStatusUpper === "DISCHARGED" ||
          customsStatusUpper === "CLEARED" ||
          customsStatusUpper === "GREEN CHANNEL";

        const stages: LifecycleStageSummary[] = [
          {
            key: "quote",
            state: quoteRow ? "COMPLETED" : "PENDING",
            statusLabel: quoteRow ? quoteRow.status : "UNLINKED",
            entityId: quoteRow?.id ?? null,
            reference: quoteRow?.quoteNumber ?? null,
          },
          {
            key: "booking",
            state: booking
              ? booking.status.toUpperCase() === "CONFIRMED"
                ? "COMPLETED"
                : booking.status.toUpperCase() === "CANCELLED"
                  ? "BLOCKED"
                  : "ACTIVE"
              : "PENDING",
            statusLabel: booking ? booking.status : "UNLINKED",
            entityId: booking?.id ?? null,
            reference: booking?.referenceNumber ?? null,
          },
          {
            key: "shipment",
            state:
              shipment.status.toUpperCase() === "DELIVERED"
                ? "COMPLETED"
                : "ACTIVE",
            statusLabel: shipment.status,
            entityId: shipment.id,
            reference: shipment.trackingNumber ?? shipment.id,
          },
          {
            key: "customs",
            state: isCustomsBlocked
              ? "BLOCKED"
              : isCustomsCleared
                ? "COMPLETED"
                : primaryClearance || primaryDeclaration
                  ? "ACTIVE"
                  : "PENDING",
            statusLabel: customsStatusRaw,
            entityId: primaryClearance?.id ?? primaryDeclaration?.id ?? null,
            reference:
              primaryClearance?.clearanceNumber ??
              primaryDeclaration?.duaNumber ??
              null,
          },
        ];

        return reply.send({
          shipmentId: shipment.id,
          trackingNumber: shipment.trackingNumber,
          companyId: shipment.companyId,
          stages,
          quote: quoteRow
            ? {
                id: quoteRow.id,
                quoteNumber: quoteRow.quoteNumber,
                status: quoteRow.status,
                equipment: quoteRow.equipment,
                buyRateTotal: fromCents(quoteRow.buyRateTotalCents),
                sellRateTotal: fromCents(quoteRow.sellRateTotalCents),
                convertedBookingId: quoteRow.convertedBookingId,
                convertedAt: quoteRow.convertedAt,
                lockedRateSnapshot: quoteRow.lockedRateSnapshotJson ?? null,
              }
            : null,
          booking: booking
            ? {
                id: booking.id,
                referenceNumber: booking.referenceNumber,
                status: booking.status,
                quoteId: booking.quoteId,
                shipmentId: booking.shipmentId,
                origin: booking.origin,
                destination: booking.destination,
                equipment: booking.equipment,
              }
            : null,
          shipment: {
            id: shipment.id,
            trackingNumber: shipment.trackingNumber,
            status: shipment.status,
            origin: shipment.origin,
            destination: shipment.destination,
            vesselName: shipment.vesselName,
            voyageNumber: shipment.voyageNumber,
            clearanceStatus: shipment.clearanceStatus,
          },
          poLineItems: linkedPoLines,
          customs: {
            declarations,
            clearances,
          },
          accruals: shipmentCosts,
        });
      } catch (error: unknown) {
        if (error instanceof TenantAccessDeniedError) {
          return reply.code(403).send({ error: error.message });
        }
        fastify.log.error(error, "Error fetching shipment lifecycle chain");
        return reply.code(500).send({
          error:
            error instanceof Error
              ? error.message
              : "Failed to fetch shipment lifecycle",
        });
      }
    },
  );
};

export default shipmentLifecycleRoutes;

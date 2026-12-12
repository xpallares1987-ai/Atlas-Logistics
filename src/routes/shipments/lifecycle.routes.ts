/**
 * @file lifecycle.routes.ts
 * @description Tenant-scoped unified 5-stage lifecycle read model (`GET /api/shipments/:id/lifecycle`)
 * joining Quote -> Booking -> Shipment -> Customs -> Invoicing & Profitability, plus role-gated
 * Proof-of-Delivery execution (`POST /api/shipments/:id/deliver`) with blocking-exception and
 * Customs HOLD guards (ADR 0082 Waves 2 & 4).
 * @module @atlas/routes/shipments/lifecycle
 * @see {@link docs/adr/0082-unified-operational-cohesion-event-backbone.md}
 */

import { FastifyPluginAsync } from "fastify";
import { eq, inArray } from "drizzle-orm";
import { z } from "zod";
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
import { costs, invoices } from "../../db/schema/finance.js";
import { scmOperationalExceptionsV2 } from "../../db/schema/scm_operational_intelligence_sqlite.js";
import {
  assertTenantAccess,
  TenantAccessDeniedError,
} from "../../lib/tenancy/index.js";
import {
  authMiddleware,
  isRoleAuthorized,
  requireRole,
} from "../../middleware/auth.js";
import { fromCents, toCents } from "../../lib/money.js";
import { LifecycleTransitionError } from "../../services/lifecycle/operational-lifecycle-guard.js";
import { recordShipmentPodDelivery } from "../../services/lifecycle/shipment-pod.service.js";
import { computeShipmentJobPnl } from "../../services/accounting/job-pnl.service.js";
import { getShipmentCarrierTelemetry } from "../../services/lifecycle/carrier-telemetry-ingestion.service.js";
import { EXTERNAL_ROLES } from "../../middleware/route-rbac.js";
import {
  OPENAPI_ID_PARAMS_SCHEMA,
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  buildErrorResponses,
  openApiObject,
} from "../openapi.schemas.js";

// ============================================================================
// TYPES & VALIDATION
// ============================================================================

export type LifecycleStageState =
  "COMPLETED" | "ACTIVE" | "PENDING" | "BLOCKED";

export interface LifecycleStageSummary {
  key: "quote" | "booking" | "shipment" | "customs" | "invoicing";
  state: LifecycleStageState;
  statusLabel: string;
  entityId: string | null;
  reference: string | null;
}

const deliverShipmentBodySchema = z
  .object({
    signedBy: z.string().trim().max(200).optional(),
    receiverName: z.string().trim().max(200).optional(),
    podReference: z.string().trim().max(120).optional(),
    location: z.string().trim().max(240).optional(),
    notes: z.string().trim().max(500).optional(),
    deliveredAt: z.string().datetime().optional(),
    forceOverride: z.boolean().optional(),
  })
  .optional();

// ============================================================================
// ROUTE PLUGIN
// ============================================================================

export const shipmentLifecycleRoutes: FastifyPluginAsync = async (fastify) => {
  // 1. Unified 5-stage operational & financial lifecycle read model
  fastify.get<{ Params: { id: string } }>(
    "/:id/lifecycle",
    {
      schema: {
        tags: ["Shipments"],
        summary:
          "Fetch unified Quote -> Booking -> Shipment -> Customs -> Invoicing lifecycle chain for a shipment (ADR 0082)",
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

        // 5. Linked Cost Accruals & Invoices
        const shipmentCosts = await db
          .select({
            id: costs.id,
            amount: costs.amount,
            currency: costs.currency,
            description: costs.description,
          })
          .from(costs)
          .where(eq(costs.shipmentId, shipment.id));

        const shipmentInvoices = await db
          .select({
            id: invoices.id,
            invoiceNumber: invoices.invoiceNumber,
            type: invoices.type,
            status: invoices.status,
            matchStatus: invoices.matchStatus,
            amountCents: invoices.amountCents,
            taxAmountCents: invoices.taxAmountCents,
            expectedAccrualCents: invoices.expectedAccrualCents,
            varianceCents: invoices.varianceCents,
            payoutTransmissionId: invoices.payoutTransmissionId,
            currency: invoices.currency,
            dueDate: invoices.dueDate,
            paidDate: invoices.paidDate,
          })
          .from(invoices)
          .where(eq(invoices.shipmentId, shipment.id));

        const jobPnl = await computeShipmentJobPnl(shipment.id);

        // 6. Open blocking operational exceptions (Wave 3)
        const shipmentExceptions = await db
          .select({
            exceptionId: scmOperationalExceptionsV2.exceptionId,
            category: scmOperationalExceptionsV2.category,
            status: scmOperationalExceptionsV2.status,
            isBlocking: scmOperationalExceptionsV2.isBlocking,
          })
          .from(scmOperationalExceptionsV2)
          .where(eq(scmOperationalExceptionsV2.shipmentId, shipment.id));

        const openBlockingExceptions = shipmentExceptions.filter(
          (e) => e.isBlocking && e.status.toUpperCase() !== "RESOLVED",
        );

        // 7. Compute canonical 5-stage stepper states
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

        const activeArInvoices = shipmentInvoices.filter(
          (inv) =>
            inv.type === "AR" && inv.status.toUpperCase() !== "CANCELLED",
        );
        const primaryArInvoice = activeArInvoices[0] ?? null;
        const draftArInvoice =
          activeArInvoices.find(
            (inv) => inv.status.toUpperCase() === "DRAFT",
          ) ?? null;

        const allArPaid =
          activeArInvoices.length > 0 &&
          activeArInvoices.every((inv) => inv.status.toUpperCase() === "PAID");

        const totalBilledCents = activeArInvoices.reduce(
          (sum, inv) => sum + inv.amountCents,
          0,
        );
        const totalCostCents = shipmentCosts.reduce(
          (sum, c) => sum + toCents(c.amount),
          0,
        );
        const revenueBaseCents =
          totalBilledCents > 0
            ? totalBilledCents
            : (quoteRow?.lockedRateSnapshotJson?.sellRateTotalCents ??
              quoteRow?.sellRateTotalCents ??
              0);
        const marginCents = revenueBaseCents - totalCostCents;
        const marginPercent =
          revenueBaseCents > 0
            ? Math.round((marginCents / revenueBaseCents) * 1000) / 10
            : 0;
        const financialCurrency =
          primaryArInvoice?.currency ||
          quoteRow?.lockedRateSnapshotJson?.currency ||
          shipmentCosts[0]?.currency ||
          "EUR";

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
                : openBlockingExceptions.length > 0
                  ? "BLOCKED"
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
          {
            key: "invoicing",
            state: allArPaid
              ? "COMPLETED"
              : primaryArInvoice
                ? "ACTIVE"
                : "PENDING",
            statusLabel: primaryArInvoice
              ? primaryArInvoice.status.toUpperCase()
              : "UNBILLED",
            entityId: primaryArInvoice?.id ?? null,
            reference: primaryArInvoice?.invoiceNumber ?? null,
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
          invoices: shipmentInvoices.map((inv) => ({
            ...inv,
            amount: fromCents(inv.amountCents),
          })),
          blockingExceptionsCount: openBlockingExceptions.length,
          canRecordPod:
            shipment.status.toUpperCase() !== "DELIVERED" &&
            shipment.status.toUpperCase() !== "CANCELLED" &&
            !isCustomsBlocked &&
            openBlockingExceptions.length === 0,
          profitability: {
            revenueTotal:
              jobPnl?.revenue.effectiveRevenue ?? fromCents(revenueBaseCents),
            costTotal:
              jobPnl?.profitability.effectiveCost ?? fromCents(totalCostCents),
            marginTotal:
              jobPnl?.profitability.grossMargin ?? fromCents(marginCents),
            marginPercent:
              jobPnl?.profitability.grossMarginPercent ?? marginPercent,
            currency: jobPnl?.currency ?? financialCurrency,
          },
          financialClosure: {
            currency: jobPnl?.currency ?? financialCurrency,
            totalBilledCents,
            totalBilled: fromCents(totalBilledCents),
            totalCostCents:
              jobPnl?.profitability.effectiveCostCents ?? totalCostCents,
            totalCost:
              jobPnl?.profitability.effectiveCost ?? fromCents(totalCostCents),
            marginCents: jobPnl?.profitability.grossMarginCents ?? marginCents,
            margin: jobPnl?.profitability.grossMargin ?? fromCents(marginCents),
            marginPercent:
              jobPnl?.profitability.grossMarginPercent ?? marginPercent,
            draftInvoiceId: draftArInvoice?.id ?? null,
            draftInvoiceNumber: draftArInvoice?.invoiceNumber ?? null,
            apBilledTotalCents: jobPnl?.payables.apBilledTotalCents ?? 0,
            apPaidTotalCents: jobPnl?.payables.apPaidTotalCents ?? 0,
            apDisputedCount: jobPnl?.payables.disputedCount ?? 0,
            apPendingApprovalCount: jobPnl?.payables.pendingApprovalCount ?? 0,
            apApprovedCount: jobPnl?.payables.approvedCount ?? 0,
            apPaidCount: jobPnl?.payables.paidCount ?? 0,
            closureBlockers: jobPnl?.closure.blockers ?? [],
            isFinanciallyClosed:
              jobPnl?.closure.isFinanciallyClosed ?? allArPaid,
          },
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

  // 2. Role-gated Proof of Delivery (POD) execution with hold & exception guards (ADR 0082 Wave 4)
  fastify.post<{
    Params: { id: string };
    Body?: z.infer<typeof deliverShipmentBodySchema>;
  }>(
    "/:id/deliver",
    {
      preHandler: [authMiddleware, requireRole(["OPERATIONS", "ADMIN"])],
      schema: {
        tags: ["Shipments"],
        summary:
          "Record Proof of Delivery (POD) for a shipment, enforcing Customs HOLD and blocking-exception guards, and emit shipment.delivered_pod (ADR 0082 Wave 4)",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        body: openApiObject({
          signedBy: { type: "string" },
          receiverName: { type: "string" },
          podReference: { type: "string" },
          location: { type: "string" },
          notes: { type: "string" },
          deliveredAt: { type: "string" },
          forceOverride: { type: "boolean" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 409, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const { id } = request.params;
        const parsed = deliverShipmentBodySchema.safeParse(request.body ?? {});
        if (!parsed.success) {
          return reply.code(400).send({
            error: "Invalid POD delivery payload",
            details: parsed.error.issues,
          });
        }

        const [existing] = await db
          .select({ id: shipments.id, companyId: shipments.companyId })
          .from(shipments)
          .where(eq(shipments.id, id))
          .limit(1);

        if (!existing) {
          return reply.code(404).send({ error: `Shipment '${id}' not found` });
        }
        assertTenantAccess(existing.companyId);

        const body = parsed.data ?? {};
        const isAdmin = isRoleAuthorized(request.user?.role, ["ADMIN"]);

        const result = await recordShipmentPodDelivery({
          shipmentId: id,
          receiverName: body.signedBy ?? body.receiverName ?? null,
          podReference: body.podReference ?? null,
          location: body.location ?? null,
          notes: body.notes ?? null,
          deliveredAt: body.deliveredAt ?? null,
          forceOverride: Boolean(body.forceOverride),
          isAdmin,
          actor: {
            userId: request.user?.id || "operations_user",
            roles: [request.user?.role || "OPERATIONS"],
            organizationId: existing.companyId,
          },
          source: "api-deliver",
        });

        if (!result) {
          return reply.code(404).send({ error: `Shipment '${id}' not found` });
        }

        return reply.code(200).send({
          success: true,
          shipmentId: result.shipment.id,
          status: result.shipment.status,
          deliveredAt: result.deliveredAt,
          idempotent: result.alreadyDelivered,
          alreadyDelivered: result.alreadyDelivered,
          eventLogId: result.eventLogId,
          shipment: {
            id: result.shipment.id,
            trackingNumber: result.shipment.trackingNumber,
            status: result.shipment.status,
            companyId: result.shipment.companyId,
          },
        });
      } catch (error: unknown) {
        if (error instanceof TenantAccessDeniedError) {
          return reply.code(403).send({ error: error.message });
        }
        if (error instanceof LifecycleTransitionError) {
          return reply.code(error.statusCode).send({
            error: error.message,
            code: error.code,
            blockers: error.blockers ?? [],
          });
        }
        fastify.log.error(error, "Error recording shipment POD delivery");
        return reply.code(500).send({
          error:
            error instanceof Error
              ? error.message
              : "Failed to record shipment POD delivery",
        });
      }
    },
  );

  // 3. Unified Accrual-vs-Actual Job P&L & Financial Closure (ADR 0083 Phase 3A, Zero-Leak)
  fastify.get<{ Params: { id: string } }>(
    "/:id/job-pnl",
    {
      schema: {
        tags: ["Shipments"],
        summary:
          "Fetch Accrual-vs-Actual AR/AP Job P&L breakdown (GL 700000/600000/475000, D&D, WMS/CFS) and strict financial closure state (ADR 0083)",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const callerRole = (request.user?.role || "").trim().toUpperCase();
        if (EXTERNAL_ROLES.has(callerRole)) {
          return reply.code(403).send({
            error:
              "Forbidden: Internal Job P&L and vendor cost breakdowns are restricted to internal staff",
            code: "JOB_PNL_ZERO_LEAK_DENIED",
          });
        }

        const { id } = request.params;
        const [shipmentRow] = await db
          .select({ id: shipments.id, companyId: shipments.companyId })
          .from(shipments)
          .where(eq(shipments.id, id))
          .limit(1);

        if (!shipmentRow) {
          return reply.code(404).send({ error: `Shipment '${id}' not found` });
        }

        assertTenantAccess(shipmentRow.companyId);

        const jobPnl = await computeShipmentJobPnl(id);
        if (!jobPnl) {
          return reply.code(404).send({ error: `Shipment '${id}' not found` });
        }

        return reply.code(200).send(jobPnl);
      } catch (error: unknown) {
        if (error instanceof TenantAccessDeniedError) {
          return reply.code(403).send({ error: error.message });
        }
        fastify.log.error(error, "Error fetching shipment Job P&L closure");
        return reply.code(500).send({
          error:
            error instanceof Error
              ? error.message
              : "Failed to fetch shipment Job P&L",
        });
      }
    },
  );

  // 4. Unified Carrier Telemetry, ETA-Slip & D&D Clock Read Model (ADR 0084, Zero-Leak)
  fastify.get<{ Params: { id: string } }>(
    "/:id/carrier-telemetry",
    {
      schema: {
        tags: ["Shipments"],
        summary:
          "Fetch unified DCSA 3.0, EDI 315/214, and AIS carrier telemetry, ETA-slip status, and container D&D free-time clocks (ADR 0084)",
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
        const [shipmentRow] = await db
          .select({ id: shipments.id, companyId: shipments.companyId })
          .from(shipments)
          .where(eq(shipments.id, id))
          .limit(1);

        if (!shipmentRow) {
          return reply.code(404).send({ error: `Shipment '${id}' not found` });
        }

        assertTenantAccess(shipmentRow.companyId);

        const callerRole = (request.user?.role || "").trim().toUpperCase();
        const telemetry = await getShipmentCarrierTelemetry(id, {
          isExternalRole: EXTERNAL_ROLES.has(callerRole),
        });

        if (!telemetry) {
          return reply.code(404).send({ error: `Shipment '${id}' not found` });
        }

        return reply.code(200).send(telemetry);
      } catch (error: unknown) {
        if (error instanceof TenantAccessDeniedError) {
          return reply.code(403).send({ error: error.message });
        }
        fastify.log.error(error, "Error fetching shipment carrier telemetry");
        return reply.code(500).send({
          error:
            error instanceof Error
              ? error.message
              : "Failed to fetch shipment carrier telemetry",
        });
      }
    },
  );
};

export default shipmentLifecycleRoutes;

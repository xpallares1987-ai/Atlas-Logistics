/**
 * @file invoices-status.handlers.ts
 * @description Modular Fastify route handler for invoice status transitions
 * (`PUT /invoices/:id/status`), GL ERP sync enqueue, outbox events, and
 * 15% destination-agent profit-share settlement (extracted from invoices.routes.ts
 * per ADR 0020 file-size guardrails).
 * @module @atlas/routes/financial/invoices-status
 * @see {@link docs/adr/0020-frontend-modular-decomposition-and-file-size-guardrails.md}
 */

import { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { v4 as uuidv4 } from "uuid";
import { db } from "../../db/index.js";
import { companies } from "../../db/schema/core.js";
import {
  agentSettlements,
  invoiceItems,
  invoices,
  payments,
} from "../../db/schema/finance.js";
import { fromCents } from "../../lib/money.js";
import {
  assertTenantAccess,
  TenantAccessDeniedError,
} from "../../lib/tenancy/index.js";
import { authMiddleware, requireRole } from "../../middleware/auth.js";
import { outboxBus } from "../../scm/kernel/outbox-bus.js";
import { DEFAULT_OPERATOR_ACTOR } from "../../scm/kernel/primitives.js";
import { GlSyncService } from "../../services/accounting/gl-sync.service.js";
import {
  assertInvoiceStatusTransition,
  LifecycleTransitionError,
  normalizeInvoiceStatus,
} from "../../services/lifecycle/operational-lifecycle-guard.js";
import {
  buildErrorResponses,
  OPENAPI_ID_PARAMS_SCHEMA,
  openApiObject,
} from "../openapi.schemas.js";

interface InvoiceIdParams {
  id: string;
}

interface UpdateInvoiceStatusBody {
  status: string;
  /** Destination agent company that receives the 15% profit share when an AR invoice is paid. */
  destinationAgentId?: string;
}

export function registerInvoiceStatusRoutes(fastify: FastifyInstance): void {
  fastify.put<{ Params: InvoiceIdParams; Body: UpdateInvoiceStatusBody }>(
    "/invoices/:id/status",
    {
      preHandler: [authMiddleware, requireRole(["ACCOUNTING", "ADMIN"])],
      schema: {
        tags: ["Invoices"],
        summary:
          "Transition invoice status and trigger GL sync / agent profit-share settlement",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        body: openApiObject({
          status: {
            type: "string",
            description:
              "Target invoice lifecycle state (Draft, Issued, Paid).",
          },
          destinationAgentId: {
            type: "string",
            description:
              "Destination agent company for the 15% profit-share AP invoice. Without it, no profit share is booked.",
          },
        }),
        response: {
          200: openApiObject(
            {
              success: { type: "boolean" },
              id: { type: "string" },
              status: { type: "string" },
              paidDate: { type: ["string", "null"] },
              idempotent: { type: "boolean" },
            },
            "Invoice status transition confirmation",
          ),
          ...buildErrorResponses([400, 401, 403, 404, 409, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const { id } = request.params;
        const { status: rawStatus, destinationAgentId } = request.body;

        const existingRows = await db
          .select()
          .from(invoices)
          .where(eq(invoices.id, id))
          .limit(1);
        if (existingRows.length === 0) {
          return reply.code(404).send({ error: "Invoice not found" });
        }
        const existing = existingRows[0];
        assertTenantAccess(existing.companyId);

        if (destinationAgentId) {
          const agentRows = await db
            .select({ id: companies.id })
            .from(companies)
            .where(eq(companies.id, destinationAgentId))
            .limit(1);
          if (agentRows.length === 0) {
            return reply
              .code(400)
              .send({ error: "destinationAgentId is not a known company" });
          }
        }

        const canonicalStatus = normalizeInvoiceStatus(rawStatus);
        const { idempotent } = assertInvoiceStatusTransition(
          existing.status,
          canonicalStatus,
        );

        if (idempotent) {
          return reply.send({
            success: true,
            id,
            status: canonicalStatus,
            paidDate: existing.paidDate
              ? existing.paidDate.toISOString()
              : null,
            idempotent: true,
          });
        }

        const now = new Date();
        const nextPaidDate =
          canonicalStatus === "Paid"
            ? (existing.paidDate ?? now)
            : existing.paidDate;

        await db.transaction(async (tx) => {
          await tx
            .update(invoices)
            .set({
              status: canonicalStatus,
              paidDate: nextPaidDate,
              ...(existing.type === "AP" && canonicalStatus === "Paid"
                ? { matchStatus: "PAID" }
                : {}),
              updatedAt: now,
            })
            .where(eq(invoices.id, id));

          if (canonicalStatus === "Paid") {
            await tx.insert(payments).values({
              id: `pay_${uuidv4().substring(0, 12)}`,
              invoiceId: id,
              amount: fromCents(existing.amountCents),
              paymentDate: now,
              reference: existing.invoiceNumber,
              createdAt: now,
              updatedAt: now,
            });
          }
        });

        if (canonicalStatus === "Issued" || canonicalStatus === "Paid") {
          await GlSyncService.enqueueInvoiceGlSync({ invoiceId: id }).catch(
            (err) => {
              fastify.log.warn({ err }, "GL Sync enqueue notice");
            },
          );
        }

        if (canonicalStatus === "Issued") {
          await outboxBus.publish({
            eventType: "invoice.issued",
            producerContext: "financial-invoicing",
            aggregateType: "Invoice",
            aggregateId: id,
            correlationId: existing.shipmentId || existing.invoiceNumber,
            causationId: `inv_issue_${id}`,
            actor: {
              ...DEFAULT_OPERATOR_ACTOR,
              userId: request.user?.id || "accounting_user",
              roles: [request.user?.role || "ACCOUNTING"],
              organizationId: existing.companyId,
            },
            payload: {
              invoiceId: id,
              invoiceNumber: existing.invoiceNumber,
              shipmentId: existing.shipmentId,
              companyId: existing.companyId,
              type: existing.type,
              status: canonicalStatus,
              amountCents: existing.amountCents,
              currency: existing.currency,
              issuedAt: now.toISOString(),
            },
          });
        }

        if (canonicalStatus === "Paid") {
          await outboxBus.publish({
            eventType: "invoice.settled",
            producerContext: "financial-invoicing",
            aggregateType: "Invoice",
            aggregateId: id,
            correlationId: existing.shipmentId || existing.invoiceNumber,
            causationId: `inv_settle_${id}`,
            actor: {
              ...DEFAULT_OPERATOR_ACTOR,
              userId: request.user?.id || "accounting_user",
              roles: [request.user?.role || "ACCOUNTING"],
              organizationId: existing.companyId,
            },
            payload: {
              invoiceId: id,
              invoiceNumber: existing.invoiceNumber,
              shipmentId: existing.shipmentId,
              companyId: existing.companyId,
              type: existing.type,
              status: canonicalStatus,
              amountCents: existing.amountCents,
              currency: existing.currency,
              paidDate: nextPaidDate
                ? nextPaidDate.toISOString()
                : now.toISOString(),
              source: "manual-status-update",
            },
          });

          if (existing.type === "AP") {
            await outboxBus.publish({
              eventType: "ap.invoice.settled",
              producerContext: "financial-invoicing",
              aggregateType: "Invoice",
              aggregateId: id,
              correlationId: existing.shipmentId || existing.invoiceNumber,
              causationId: `ap_settle_${id}`,
              actor: {
                ...DEFAULT_OPERATOR_ACTOR,
                userId: request.user?.id || "accounting_user",
                roles: [request.user?.role || "ACCOUNTING"],
                organizationId: existing.companyId,
              },
              payload: {
                invoiceId: id,
                invoiceNumber: existing.invoiceNumber,
                shipmentId: existing.shipmentId,
                companyId: existing.companyId,
                type: existing.type,
                status: canonicalStatus,
                matchStatus: "PAID",
                amountCents: existing.amountCents,
                currency: existing.currency,
                paidDate: nextPaidDate
                  ? nextPaidDate.toISOString()
                  : now.toISOString(),
                source: "manual-status-update",
              },
            });
          }

          if (
            existing.type === "AR" &&
            existing.shipmentId &&
            destinationAgentId
          ) {
            const profitShareCents = Math.round(
              (existing.amountCents * 15) / 100,
            );
            const agentId = destinationAgentId;
            const apInvoiceId = `inv_ap_${uuidv4().substring(0, 8)}`;

            await db.transaction(async (tx) => {
              await tx.insert(invoices).values({
                id: apInvoiceId,
                invoiceNumber: `AP-${existing.shipmentId}`,
                type: "AP",
                shipmentId: existing.shipmentId,
                companyId: agentId,
                amountCents: profitShareCents,
                currency: existing.currency,
                status: "Draft",
                dueDate: new Date(Date.now() + 15 * 24 * 60 * 60 * 1000),
                createdAt: now,
                updatedAt: now,
              });

              await tx.insert(invoiceItems).values({
                id: `item_ap_${uuidv4().substring(0, 8)}`,
                invoiceId: apInvoiceId,
                description: `Destination Agent Profit Share (15%) - Ref: ${existing.shipmentId}`,
                quantity: 1,
                unitPriceCents: profitShareCents,
                totalCents: profitShareCents,
                createdAt: now,
                updatedAt: now,
              });

              await tx.insert(agentSettlements).values({
                id: `settlement_${uuidv4().substring(0, 8)}`,
                statementNumber: `STMT-${existing.shipmentId}`,
                agentId: agentId,
                periodStart: now,
                periodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
                netBalanceCents: profitShareCents,
                currency: existing.currency,
                status: "Pending",
                createdAt: now,
                updatedAt: now,
              });
            });
          }
        }

        return reply.send({
          success: true,
          id,
          status: canonicalStatus,
          paidDate: nextPaidDate ? nextPaidDate.toISOString() : null,
          idempotent: false,
        });
      } catch (error: unknown) {
        if (error instanceof TenantAccessDeniedError) {
          return reply.code(403).send({ error: error.message });
        }
        if (error instanceof LifecycleTransitionError) {
          return reply
            .code(error.statusCode)
            .send({ error: error.message, code: error.code });
        }
        const message =
          error instanceof Error ? error.message : "Internal Server Error";
        return reply.code(500).send({ error: message });
      }
    },
  );
}

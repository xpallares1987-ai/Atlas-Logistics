/**
 * @file invoices-actions.handlers.ts
 * @description Modular Fastify route handlers for invoice GL ERP sync
 * (`POST /invoices/:id/sync-gl`) and ADR 0083 3-way matched AP approval
 * (`POST /invoices/:id/approve-ap`), extracted from invoices.routes.ts per
 * ADR 0020 file-size guardrails.
 * @module @atlas/routes/financial/invoices-actions
 * @see {@link docs/adr/0020-frontend-modular-decomposition-and-file-size-guardrails.md}
 */

import { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import { invoices } from "../../db/schema/finance.js";
import {
  assertTenantAccess,
  TenantAccessDeniedError,
} from "../../lib/tenancy/index.js";
import { authMiddleware, requireRole } from "../../middleware/auth.js";
import { outboxBus } from "../../scm/kernel/outbox-bus.js";
import { DEFAULT_OPERATOR_ACTOR } from "../../scm/kernel/primitives.js";
import {
  ApApprovalError,
  approveApInvoice,
} from "../../services/accounting/ap-approval.service.js";
import { GlSyncService } from "../../services/accounting/gl-sync.service.js";
import {
  buildErrorResponses,
  OPENAPI_ID_PARAMS_SCHEMA,
  openApiObject,
} from "../openapi.schemas.js";

interface InvoiceIdParams {
  id: string;
}

export function registerInvoiceActionRoutes(fastify: FastifyInstance): void {
  fastify.post<{ Params: InvoiceIdParams }>(
    "/invoices/:id/sync-gl",
    {
      preHandler: [authMiddleware, requireRole(["ACCOUNTING", "ADMIN"])],
      schema: {
        tags: ["Invoices"],
        summary: "Enqueue asynchronous General Ledger ERP synchronization",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          200: openApiObject(
            {
              success: { type: "boolean" },
              message: { type: "string" },
              syncResult: { type: "object", additionalProperties: true },
            },
            "GL synchronization enqueue confirmation",
          ),
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const { id } = request.params;
        const existingRows = await db
          .select({
            id: invoices.id,
            invoiceNumber: invoices.invoiceNumber,
            companyId: invoices.companyId,
            shipmentId: invoices.shipmentId,
            amountCents: invoices.amountCents,
            currency: invoices.currency,
          })
          .from(invoices)
          .where(eq(invoices.id, id))
          .limit(1);
        if (existingRows.length === 0) {
          return reply.code(404).send({ error: "Invoice not found" });
        }
        const existing = existingRows[0];
        assertTenantAccess(existing.companyId);

        const syncResult = await GlSyncService.enqueueInvoiceGlSync({
          invoiceId: id,
        });

        await outboxBus.publish({
          eventType: "invoice.gl_synced",
          producerContext: "financial-invoicing",
          aggregateType: "Invoice",
          aggregateId: id,
          correlationId: existing.shipmentId || existing.invoiceNumber,
          causationId: syncResult.syncJobId,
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
            syncJobId: syncResult.syncJobId,
            amountCents: existing.amountCents,
            currency: existing.currency,
            syncedAt: new Date().toISOString(),
          },
        });

        return reply.code(200).send({
          success: true,
          message:
            "Invoice enqueued for asynchronous General Ledger synchronization",
          syncResult,
        });
      } catch (error: unknown) {
        if (error instanceof TenantAccessDeniedError) {
          return reply.code(403).send({ error: error.message });
        }
        const message =
          error instanceof Error ? error.message : "Internal Server Error";
        const statusCode =
          error instanceof Error && error.message.includes("not found")
            ? 404
            : 500;
        return reply.code(statusCode).send({ error: message });
      }
    },
  );

  fastify.post<{ Params: InvoiceIdParams }>(
    "/invoices/:id/approve-ap",
    {
      preHandler: [authMiddleware, requireRole(["ACCOUNTING", "ADMIN"])],
      schema: {
        tags: ["Invoices"],
        summary:
          "Approve a 3-way matched AP vendor invoice for GL 600000 posting and ISO 20022 payout",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          200: openApiObject(
            {
              success: { type: "boolean" },
              id: { type: "string" },
              invoiceNumber: { type: "string" },
              status: { type: "string" },
              matchStatus: { type: ["string", "null"] },
              approvedByUserId: { type: ["string", "null"] },
              approvedAt: { type: ["string", "null"] },
              reconciledCostIds: { type: "array", items: { type: "string" } },
              glSyncJobId: { type: ["string", "null"] },
              idempotent: { type: "boolean" },
            },
            "AP invoice approval confirmation",
          ),
          ...buildErrorResponses([401, 403, 404, 409, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const { id } = request.params;
        const [existing] = await db
          .select({ id: invoices.id, companyId: invoices.companyId })
          .from(invoices)
          .where(eq(invoices.id, id))
          .limit(1);

        if (!existing) {
          return reply.code(404).send({ error: "Invoice not found" });
        }

        assertTenantAccess(existing.companyId);

        const result = await approveApInvoice({
          invoiceId: id,
          actor: {
            userId: request.user?.id || "accounting_user",
            roles: [request.user?.role || "ACCOUNTING"],
            organizationId: existing.companyId,
          },
        });

        return reply.code(200).send({
          success: true,
          id: result.invoice.id,
          invoiceNumber: result.invoice.invoiceNumber,
          status: result.invoice.status,
          matchStatus: result.invoice.matchStatus,
          approvedByUserId: result.invoice.approvedByUserId,
          approvedAt: result.invoice.approvedAt
            ? result.invoice.approvedAt.toISOString()
            : null,
          reconciledCostIds: result.reconciledCostIds,
          glSyncJobId: result.glSyncJobId,
          idempotent: result.idempotent,
        });
      } catch (error: unknown) {
        if (error instanceof TenantAccessDeniedError)
          return reply.code(403).send({ error: error.message });
        if (error instanceof ApApprovalError)
          return reply
            .code(error.statusCode)
            .send({ error: error.message, code: error.code });
        return reply.code(500).send({
          error:
            error instanceof Error ? error.message : "Internal Server Error",
        });
      }
    },
  );
}

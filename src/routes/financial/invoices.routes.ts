/**
 * @file invoices.routes.ts
 * @description Operational route handlers for financial invoices, PDF invoice generation, status transitions, and profit-share settlements.
 * @module @atlas/routes/financial/invoices
 * @see {@link docs/superpowers/plans/2026-11-15-issue-9-strict-eslint-restoration-routes.md}
 */

import { FastifyPluginAsync } from "fastify";
import { toCents, fromCents } from "../../lib/money.js";
import { authMiddleware, requireRole } from "../../middleware/auth.js";
import { db } from "../../db/index.js";
import { invoices, invoiceItems } from "../../db/schema/finance.js";
import { companies } from "../../db/schema/core.js";
import { eq, sql } from "drizzle-orm";
import { v4 as uuidv4 } from "uuid";
import { PDFService, InvoiceData } from "../../services/pdf.service.js";
import {
  resolveInvoiceTraceabilityMap,
  type InvoiceTraceabilitySummary,
} from "../../services/accounting/invoice-traceability.service.js";
import { outboxBus } from "../../scm/kernel/outbox-bus.js";
import { DEFAULT_OPERATOR_ACTOR } from "../../scm/kernel/primitives.js";
import { registerInvoiceStatusRoutes } from "./invoices-status.handlers.js";
import { registerInvoiceActionRoutes } from "./invoices-actions.handlers.js";
import {
  scopeByTenant,
  getCurrentTenant,
  assertTenantAccess,
  TenantAccessDeniedError,
} from "../../lib/tenancy/index.js";
import {
  OPENAPI_ID_PARAMS_SCHEMA,
  buildErrorResponses,
  openApiArray,
  openApiObject,
} from "../openapi.schemas.js";

const INVOICE_RECORD_PROPERTIES = {
  id: { type: "string" },
  invoiceNumber: { type: "string" },
  type: { type: "string" },
  party: { type: ["string", "null"] },
  partyId: { type: ["string", "null"] },
  amount: { type: "number" },
  currency: { type: "string" },
  status: { type: "string" },
  dueDate: { type: ["string", "null"] },
  paidDate: { type: ["string", "null"] },
  shipmentId: { type: ["string", "null"] },
  matchStatus: { type: ["string", "null"] },
  sourceExtractionId: { type: ["string", "null"] },
  expectedAccrualCents: { type: ["integer", "null"] },
  varianceCents: { type: ["integer", "null"] },
  approvedByUserId: { type: ["string", "null"] },
  approvedAt: { type: ["string", "null"] },
  payoutTransmissionId: { type: ["string", "null"] },
  traceability: {
    type: ["object", "null"],
    additionalProperties: true,
  },
} as const;

// ============================================================================
// TYPE DEFINITIONS
// ============================================================================

interface InvoiceLineInput {
  description: string;
  quantity?: number;
  unitPrice?: number;
  amount?: number;
}

interface CreateInvoiceBody {
  partyId?: string;
  invoiceNumber: string;
  type?: string;
  shipmentId?: string;
  totalAmount?: number;
  taxAmount?: number;
  currency?: string;
  dueDate?: string | Date;
  lines?: InvoiceLineInput[];
}

interface InvoiceIdParams {
  id: string;
}

// ============================================================================
// ROUTE PLUGIN
// ============================================================================

const INVOICE_SELECT_FIELDS = {
  id: invoices.id,
  invoiceNumber: invoices.invoiceNumber,
  type: invoices.type,
  party: companies.name,
  partyId: invoices.companyId,
  amount: sql<number>`${invoices.amountCents} / 100.0`,
  currency: invoices.currency,
  status: invoices.status,
  dueDate: invoices.dueDate,
  paidDate: invoices.paidDate,
  shipmentId: invoices.shipmentId,
  matchStatus: invoices.matchStatus,
  sourceExtractionId: invoices.sourceExtractionId,
  expectedAccrualCents: invoices.expectedAccrualCents,
  varianceCents: invoices.varianceCents,
  approvedByUserId: invoices.approvedByUserId,
  approvedAt: invoices.approvedAt,
  payoutTransmissionId: invoices.payoutTransmissionId,
};

export const invoicesRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get(
    "/invoices",
    {
      schema: {
        tags: ["Invoices"],
        summary: "List AR/AP invoices with counterparty summary",
        response: {
          200: openApiArray(INVOICE_RECORD_PROPERTIES, "Invoice list"),
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (_request, reply) => {
      try {
        const tenantCondition = scopeByTenant(invoices.companyId);
        const baseQuery = db
          .select(INVOICE_SELECT_FIELDS)
          .from(invoices)
          .leftJoin(companies, eq(invoices.companyId, companies.id));

        const allInvoices = await (tenantCondition
          ? baseQuery.where(tenantCondition)
          : baseQuery);

        const traceMap = await resolveInvoiceTraceabilityMap(
          allInvoices
            .map((inv) => inv.shipmentId)
            .filter((sId): sId is string => Boolean(sId)),
        );

        const enriched = allInvoices.map((inv) => ({
          ...inv,
          traceability: inv.shipmentId
            ? (traceMap.get(inv.shipmentId) ?? null)
            : null,
        }));

        return reply.send(enriched);
      } catch (error: unknown) {
        const message =
          error instanceof Error ? error.message : "Internal Server Error";
        return reply.code(500).send({ error: message });
      }
    },
  );

  fastify.get<{ Params: InvoiceIdParams }>(
    "/invoices/:id",
    {
      schema: {
        tags: ["Invoices"],
        summary: "Get invoice detail with itemized line items",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          200: openApiObject(
            {
              ...INVOICE_RECORD_PROPERTIES,
              lines: {
                type: "array",
                items: { type: "object", additionalProperties: true },
              },
            },
            "Invoice detail with line items",
          ),
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const { id } = request.params;
        const invoiceRecords = await db
          .select(INVOICE_SELECT_FIELDS)
          .from(invoices)
          .leftJoin(companies, eq(invoices.companyId, companies.id))
          .where(eq(invoices.id, id))
          .limit(1);

        if (invoiceRecords.length === 0) {
          return reply.code(404).send({ error: "Invoice not found" });
        }

        assertTenantAccess(invoiceRecords[0].partyId);

        const items = await db
          .select()
          .from(invoiceItems)
          .where(eq(invoiceItems.invoiceId, id));

        const traceMap = invoiceRecords[0].shipmentId
          ? await resolveInvoiceTraceabilityMap([invoiceRecords[0].shipmentId])
          : new Map<string, InvoiceTraceabilitySummary>();

        return reply.send({
          ...invoiceRecords[0],
          traceability: invoiceRecords[0].shipmentId
            ? (traceMap.get(invoiceRecords[0].shipmentId) ?? null)
            : null,
          lines: items.map(({ unitPriceCents, totalCents, ...item }) => ({
            ...item,
            unitPrice: fromCents(unitPriceCents),
            total: fromCents(totalCents),
          })),
        });
      } catch (error: unknown) {
        if (error instanceof TenantAccessDeniedError) {
          return reply.code(403).send({ error: error.message });
        }
        const message =
          error instanceof Error ? error.message : "Internal Server Error";
        return reply.code(500).send({ error: message });
      }
    },
  );

  fastify.get<{ Params: InvoiceIdParams }>(
    "/invoices/:id/pdf",
    {
      schema: {
        tags: ["Invoices"],
        summary: "Render and stream an official commercial invoice PDF",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const { id } = request.params;

        const invoiceRecords = await db
          .select({
            companyId: invoices.companyId,
            invoiceNumber: invoices.invoiceNumber,
            type: invoices.type,
            party: companies.name,
            dueDate: invoices.dueDate,
            currency: invoices.currency,
            amount: sql<number>`${invoices.amountCents} / 100.0`,
          })
          .from(invoices)
          .leftJoin(companies, eq(invoices.companyId, companies.id))
          .where(eq(invoices.id, id))
          .limit(1);

        if (invoiceRecords.length === 0) {
          return reply.code(404).send({ error: "Invoice not found" });
        }

        assertTenantAccess(invoiceRecords[0].companyId);

        const items = await db
          .select()
          .from(invoiceItems)
          .where(eq(invoiceItems.invoiceId, id));

        const invoiceData: InvoiceData = {
          ...invoiceRecords[0],
          party: invoiceRecords[0].party || "Unknown Client",
          dueDate: invoiceRecords[0].dueDate
            ? new Date(invoiceRecords[0].dueDate).toISOString()
            : new Date().toISOString(),
          items: items.map((i) => ({
            description: i.description,
            quantity: i.quantity,
            unitPrice: fromCents(i.unitPriceCents),
            total: fromCents(i.totalCents),
          })),
        };

        const pdfBuffer = await PDFService.generateInvoice(invoiceData);

        reply.header("Content-Type", "application/pdf");
        reply.header(
          "Content-Disposition",
          `inline; filename="Invoice-${invoiceData.invoiceNumber}.pdf"`,
        );
        return reply.send(pdfBuffer);
      } catch (error: unknown) {
        if (error instanceof TenantAccessDeniedError) {
          return reply.code(403).send({ error: error.message });
        }
        const message =
          error instanceof Error ? error.message : "Internal Server Error";
        return reply.code(500).send({ error: message });
      }
    },
  );

  fastify.post<{ Body: CreateInvoiceBody }>(
    "/invoices",
    {
      preHandler: [authMiddleware, requireRole(["ACCOUNTING", "ADMIN"])],
      schema: {
        tags: ["Invoices"],
        summary: "Create a draft AR/AP invoice and enqueue accounting sync",
        body: openApiObject({
          partyId: { type: "string" },
          invoiceNumber: { type: "string" },
          type: { type: "string" },
          shipmentId: { type: "string" },
          totalAmount: { type: "number" },
          taxAmount: { type: "number" },
          currency: { type: "string" },
          dueDate: { type: "string" },
          lines: {
            type: "array",
            items: { type: "object", additionalProperties: true },
          },
        }),
        response: {
          201: openApiObject({ id: { type: "string" } }, "Created invoice ID"),
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const data = request.body;
        const invoiceId = uuidv4();
        const tenant = getCurrentTenant();
        let companyId = data.partyId;
        if (tenant && !tenant.isSuperAdmin) {
          if (
            !tenant.organizationId ||
            tenant.organizationId === "org_default"
          ) {
            return reply.code(403).send({
              error:
                "Access denied: authenticated tenant organization context is missing",
            });
          }
          if (data.partyId && data.partyId !== tenant.organizationId) {
            return reply.code(403).send({
              error:
                "Access denied: cannot create invoice for another organization",
            });
          }
          companyId = tenant.organizationId;
        }
        if (!companyId) {
          return reply
            .code(400)
            .send({ error: "partyId is required to create an invoice" });
        }

        await db.transaction(async (tx) => {
          await tx.insert(invoices).values({
            id: invoiceId,
            invoiceNumber: data.invoiceNumber,
            type: data.type || "AR",
            companyId,
            shipmentId: data.shipmentId || null,
            amountCents: toCents(data.totalAmount),
            taxAmountCents: toCents(data.taxAmount),
            currency: data.currency || "USD",
            status: "Draft",
            dueDate: data.dueDate ? new Date(data.dueDate) : new Date(),
            createdAt: new Date(),
          });

          if (data.lines && data.lines.length > 0) {
            const itemsToInsert = data.lines.map((l) => ({
              id: uuidv4(),
              invoiceId,
              description: l.description,
              quantity: l.quantity || 1,
              unitPriceCents: toCents(l.unitPrice),
              totalCents: toCents(l.amount),
              createdAt: new Date(),
            }));
            await tx.insert(invoiceItems).values(itemsToInsert);
          }
        });

        await outboxBus.publish({
          eventType: "invoice.draft_created",
          producerContext: "financial-invoicing",
          aggregateType: "Invoice",
          aggregateId: invoiceId,
          correlationId: data.shipmentId || invoiceId,
          actor: {
            ...DEFAULT_OPERATOR_ACTOR,
            organizationId: companyId || DEFAULT_OPERATOR_ACTOR.organizationId,
          },
          payload: {
            invoiceId,
            invoiceNumber: data.invoiceNumber,
            shipmentId: data.shipmentId ?? null,
            companyId,
            status: "Draft",
            timestamp: new Date().toISOString(),
          },
        });

        return reply.code(201).send({ id: invoiceId });
      } catch (error: unknown) {
        if (error instanceof TenantAccessDeniedError) {
          return reply.code(403).send({ error: error.message });
        }
        const message =
          error instanceof Error ? error.message : "Internal Server Error";
        return reply.code(500).send({ error: message });
      }
    },
  );

  // Modular lifecycle & action handlers (ADR 0020)
  registerInvoiceStatusRoutes(fastify);
  registerInvoiceActionRoutes(fastify);
};

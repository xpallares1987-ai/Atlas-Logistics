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
import {
  invoices,
  invoiceItems,
  agentSettlements,
  payments,
} from "../../db/schema/finance.js";
import { companies } from "../../db/schema/core.js";
import { eq, sql } from "drizzle-orm";
import { v4 as uuidv4 } from "uuid";
import { PDFService, InvoiceData } from "../../services/pdf.service.js";
import { GlSyncService } from "../../services/accounting/gl-sync.service.js";
import {
  approveApInvoice,
  ApApprovalError,
} from "../../services/accounting/ap-approval.service.js";
import {
  resolveInvoiceTraceabilityMap,
  type InvoiceTraceabilitySummary,
} from "../../services/accounting/invoice-traceability.service.js";
import { outboxBus } from "../../scm/kernel/outbox-bus.js";
import { DEFAULT_OPERATOR_ACTOR } from "../../scm/kernel/primitives.js";
import {
  assertInvoiceStatusTransition,
  LifecycleTransitionError,
  normalizeInvoiceStatus,
} from "../../services/lifecycle/operational-lifecycle-guard.js";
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

interface UpdateInvoiceStatusBody {
  status: string;
  /** Destination agent company that receives the 15% profit share when an AR invoice is paid. */
  destinationAgentId?: string;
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
          // Asynchronously trigger GL ERP synchronization outbox event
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
            // 15% of the AR total, rounded half up to the cent.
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
};

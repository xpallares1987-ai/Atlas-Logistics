/**
 * @file settlements.routes.ts
 * @description Operational route handlers for agent billing settlements, statement balances, and PDF statement exports.
 * @module @atlas/routes/financial/settlements
 * @see {@link docs/superpowers/plans/2026-11-15-issue-9-strict-eslint-restoration-routes.md}
 */

import { FastifyPluginAsync } from "fastify";
import { authMiddleware, requireRole } from "../../middleware/auth.js";
import { db } from "../../db/index.js";
import { invoices, agentSettlements } from "../../db/schema/finance.js";
import { companies } from "../../db/schema/core.js";
import { and, eq, sql } from "drizzle-orm";
import { scopeByTenant } from "../../lib/tenancy/index.js";
import { v4 as uuidv4 } from "uuid";
import { PDFService } from "../../services/pdf.service.js";
import {
  OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  OPENAPI_ID_PARAMS_SCHEMA,
  buildErrorResponses,
} from "../openapi.schemas.js";
import { fromCents } from "../../lib/money.js";
import { outboxBus } from "../../scm/kernel/outbox-bus.js";
import { DEFAULT_OPERATOR_ACTOR } from "../../scm/kernel/primitives.js";

const SETTLEMENTS_TAG = ["Financial Settlements"] as const;

// ============================================================================
// TYPE DEFINITIONS
// ============================================================================

interface CreateSettlementBody {
  agentId: string;
  periodStart: string;
  periodEnd: string;
  currency?: string;
}

interface SettlementParams {
  id: string;
}

// ============================================================================
// ROUTE PLUGIN
// ============================================================================

export const settlementsRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get(
    "/agent-settlements",
    {
      schema: {
        tags: [...SETTLEMENTS_TAG],
        summary: "List agent billing settlement statements",
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (_request, reply) => {
      try {
        const settlements = await db
          .select({
            id: agentSettlements.id,
            statementNumber: agentSettlements.statementNumber,
            agentName: companies.name,
            periodStart: agentSettlements.periodStart,
            periodEnd: agentSettlements.periodEnd,
            netBalance: sql<number>`${agentSettlements.netBalanceCents} / 100.0`,
            currency: agentSettlements.currency,
            status: agentSettlements.status,
          })
          .from(agentSettlements)
          .leftJoin(companies, eq(agentSettlements.agentId, companies.id))
          // An agent company sees only its own statements.
          .where(scopeByTenant(agentSettlements.agentId))
          .orderBy(sql`${agentSettlements.createdAt} DESC`);

        return reply.send(settlements);
      } catch (error: unknown) {
        const message =
          error instanceof Error ? error.message : "Internal Server Error";
        return reply.code(500).send({ error: message });
      }
    },
  );

  fastify.post<{ Body: CreateSettlementBody }>(
    "/agent-settlements",
    {
      preHandler: [authMiddleware, requireRole(["ACCOUNTING", "ADMIN"])],
      schema: {
        tags: [...SETTLEMENTS_TAG],
        summary:
          "Generate a new agent settlement statement for a billing period",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const { agentId, periodStart, periodEnd, currency } =
          request.body || {};

        const result = await db
          .select({
            netBalanceCents: sql<number>`COALESCE(SUM(${invoices.amountCents}), 0)`,
          })
          .from(invoices)
          .where(
            sql`${invoices.companyId} = ${agentId} AND ${invoices.type} = 'AP'`,
          );

        const balanceCents = Number(result[0]?.netBalanceCents ?? 0);

        const newSettlement = await db
          .insert(agentSettlements)
          .values({
            id: uuidv4(),
            statementNumber: `STMT-${Date.now()}`,
            agentId,
            periodStart: new Date(periodStart),
            periodEnd: new Date(periodEnd),
            netBalanceCents: balanceCents,
            currency: currency || "USD",
            status: "Pending",
            createdAt: new Date(),
          })
          .returning();

        const { netBalanceCents, ...settlement } = newSettlement[0];

        await outboxBus.publish({
          eventType: "agent.settlement.created",
          producerContext: "agent-network-clearing",
          aggregateType: "AgentSettlement",
          aggregateId: settlement.id,
          correlationId: settlement.statementNumber,
          causationId: `agent_stl_create_${settlement.id}`,
          actor: {
            ...DEFAULT_OPERATOR_ACTOR,
            userId: request.user?.id || "accounting_user",
            roles: [request.user?.role || "ACCOUNTING"],
            organizationId: agentId,
          },
          payload: {
            settlementId: settlement.id,
            statementNumber: settlement.statementNumber,
            agentId,
            netBalanceCents,
            currency: settlement.currency,
            status: settlement.status,
            createdAt: new Date().toISOString(),
          },
        });

        return reply.send({
          ...settlement,
          netBalance: fromCents(netBalanceCents),
        });
      } catch (error: unknown) {
        const message =
          error instanceof Error ? error.message : "Internal Server Error";
        return reply.code(500).send({ error: message });
      }
    },
  );

  fastify.get<{ Params: SettlementParams }>(
    "/agent-settlements/:id/invoices",
    {
      schema: {
        tags: [...SETTLEMENTS_TAG],
        summary: "List AP invoices included in an agent settlement statement",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const { id } = request.params;

        const settlementRecord = await db
          .select()
          .from(agentSettlements)
          .where(
            and(
              eq(agentSettlements.id, id),
              scopeByTenant(agentSettlements.agentId),
            ),
          )
          .limit(1);

        if (settlementRecord.length === 0) {
          return reply.code(404).send({ error: "Settlement not found" });
        }

        const st = settlementRecord[0];

        const apInvoices = await db
          .select({
            id: invoices.id,
            invoiceNumber: invoices.invoiceNumber,
            amount: sql<number>`${invoices.amountCents} / 100.0`,
            currency: invoices.currency,
            status: invoices.status,
            dueDate: invoices.dueDate,
            createdAt: invoices.createdAt,
            shipmentId: invoices.shipmentId,
          })
          .from(invoices)
          .where(
            sql`${invoices.companyId} = ${st.agentId} AND ${invoices.type} = 'AP' AND ${invoices.createdAt} >= ${st.periodStart} AND ${invoices.createdAt} <= ${st.periodEnd}`,
          );

        return reply.send(apInvoices);
      } catch (error: unknown) {
        const message =
          error instanceof Error ? error.message : "Internal Server Error";
        return reply.code(500).send({ error: message });
      }
    },
  );

  fastify.get<{ Params: SettlementParams }>(
    "/agent-settlements/:id/pdf",
    {
      schema: {
        tags: [...SETTLEMENTS_TAG],
        summary: "Download official PDF statement for an agent settlement",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const { id } = request.params;

        const records = await db
          .select({
            id: agentSettlements.id,
            statementNumber: agentSettlements.statementNumber,
            agentName: companies.name,
            periodStart: agentSettlements.periodStart,
            periodEnd: agentSettlements.periodEnd,
            netBalance: sql<number>`${agentSettlements.netBalanceCents} / 100.0`,
            currency: agentSettlements.currency,
            status: agentSettlements.status,
          })
          .from(agentSettlements)
          .leftJoin(companies, eq(agentSettlements.agentId, companies.id))
          .where(
            and(
              eq(agentSettlements.id, id),
              scopeByTenant(agentSettlements.agentId),
            ),
          )
          .limit(1);

        if (records.length === 0) {
          return reply.code(404).send({ error: "Settlement not found" });
        }

        const st = records[0];

        const pdfData = {
          statementNumber: st.statementNumber,
          agentName: st.agentName || "Unknown Agent",
          periodStart: st.periodStart.toISOString(),
          periodEnd: st.periodEnd.toISOString(),
          netBalance: st.netBalance,
          currency: st.currency,
          status: st.status,
        };

        const pdfBuffer = await PDFService.generateAgentSettlement(pdfData);

        reply.header("Content-Type", "application/pdf");
        reply.header(
          "Content-Disposition",
          `attachment; filename=Settlement_${st.statementNumber}.pdf`,
        );
        return reply.send(pdfBuffer);
      } catch (error: unknown) {
        const message =
          error instanceof Error ? error.message : "Internal Server Error";
        return reply.code(500).send({ error: message });
      }
    },
  );

  fastify.put<{ Params: SettlementParams }>(
    "/agent-settlements/:id/settle",
    {
      preHandler: [authMiddleware, requireRole(["ACCOUNTING", "ADMIN"])],
      schema: {
        tags: [...SETTLEMENTS_TAG],
        summary:
          "Mark an agent settlement statement as Settled and emit outbox confirmation",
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
        const [existing] = await db
          .select()
          .from(agentSettlements)
          .where(
            and(
              eq(agentSettlements.id, id),
              scopeByTenant(agentSettlements.agentId),
            ),
          )
          .limit(1);

        if (!existing) {
          return reply.code(404).send({ error: "Settlement not found" });
        }

        if ((existing.status || "").toLowerCase() === "settled") {
          return reply.send({
            success: true,
            id: existing.id,
            statementNumber: existing.statementNumber,
            status: existing.status,
            netBalance: fromCents(existing.netBalanceCents),
            currency: existing.currency,
            idempotent: true,
          });
        }

        const settledAt = new Date();
        await db
          .update(agentSettlements)
          .set({ status: "Settled", updatedAt: settledAt })
          .where(eq(agentSettlements.id, existing.id));

        await outboxBus.publish({
          eventType: "agent.settlement.settled",
          producerContext: "agent-network-clearing",
          aggregateType: "AgentSettlement",
          aggregateId: existing.id,
          correlationId: existing.statementNumber,
          causationId: `agent_stl_settle_${existing.id}`,
          actor: {
            ...DEFAULT_OPERATOR_ACTOR,
            userId: request.user?.id || "accounting_user",
            roles: [request.user?.role || "ACCOUNTING"],
            organizationId: existing.agentId,
          },
          payload: {
            settlementId: existing.id,
            statementNumber: existing.statementNumber,
            agentId: existing.agentId,
            netBalanceCents: existing.netBalanceCents,
            currency: existing.currency,
            status: "Settled",
            settledAt: settledAt.toISOString(),
          },
        });

        return reply.send({
          success: true,
          id: existing.id,
          statementNumber: existing.statementNumber,
          status: "Settled",
          netBalance: fromCents(existing.netBalanceCents),
          currency: existing.currency,
          settledAt: settledAt.toISOString(),
          idempotent: false,
        });
      } catch (error: unknown) {
        const message =
          error instanceof Error ? error.message : "Internal Server Error";
        return reply.code(500).send({ error: message });
      }
    },
  );
};

export default settlementsRoutes;

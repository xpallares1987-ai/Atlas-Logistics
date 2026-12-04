/**
 * @file air-cargo-clearing.routes.ts
 * @description Fastify routes for IATA Air Cargo Messaging (FWB/FHL/FSU), CASS Billing Reconciliation, and Corresponding Agent Network Clearing & Netting.
 * @module @atlas/routes/air-cargo/air-cargo-clearing
 * @see {@link docs/adr/0029-air-cargo-messaging-cass-and-agent-network-clearing.md}
 */

import { refuseTenantBoundCaller } from "../../lib/tenancy/operator-only.js";
import { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { AirCargoMessagingService } from "../../services/air-cargo/air-cargo-messaging.service.js";
import { AgentNetworkClearingService } from "../../services/clearing/agent-network-clearing.service.js";
import {
  synthesizeFwbXml,
  parseIataCargoXml,
  reconcileCassStatementLines,
  validateIataAwbNumber,
  type IataFwbPayload,
  type CassBillingLineItem,
  type ExpectedAwbAccrual,
} from "../../scm/engines/air-cargo-xml.engine.js";
import { db } from "../../db/index.js";
import {
  cassReconciliationBatches,
  cassReconciliationItems,
  airCargoMessages,
} from "../../db/schema/index.js";
import { desc } from "drizzle-orm";
import crypto from "node:crypto";
import { logger } from "../../config/logger.js";
import {
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  buildErrorResponses,
  buildParamSchema,
} from "../openapi.schemas.js";

const AIR_CARGO_CLEARING_TAG = ["Air Cargo Messaging & Clearing"] as const;

// ============================================================================
// VALIDATION SCHEMAS
// ============================================================================

const dispatchFwbSchema = z.object({
  airlinePrefix: z.string().length(3),
  awbSerial7: z.string().length(7),
  originAirport: z.string().length(3),
  destinationAirport: z.string().length(3),
  flightNumber: z.string().min(3),
  flightDayMonth: z.string().min(5),
  shipperName: z.string().min(1),
  shipperAddress: z.string().min(1),
  shipperCity: z.string().min(1),
  shipperCountry: z.string().length(2),
  consigneeName: z.string().min(1),
  consigneeAddress: z.string().min(1),
  consigneeCity: z.string().min(1),
  consigneeCountry: z.string().length(2),
  pieces: z.number().int().positive(),
  grossWeightKg: z.number().positive(),
  volumeCbm: z.number().nonnegative().optional(),
  chargeableWeightKg: z.number().positive().optional(),
  ratePerKg: z.number().positive(),
  currency: z.string().length(3).optional(),
  natureOfGoods: z.string().min(1),
  specialHandlingCodes: z.array(z.string()).optional(),
  fuelSurcharge: z.number().nonnegative().optional(),
  securitySurcharge: z.number().nonnegative().optional(),
  issuingAgentName: z.string().optional(),
  tenantId: z.string().optional(),
});

const dispatchFhlSchema = z.object({
  airlinePrefix: z.string().length(3),
  mawbSerial7: z.string().length(7),
  originAirport: z.string().length(3),
  destinationAirport: z.string().length(3),
  totalPieces: z.number().int().positive(),
  totalGrossWeightKg: z.number().positive(),
  items: z
    .array(
      z.object({
        hawbNumber: z.string().min(1),
        originAirport: z.string().length(3),
        destinationAirport: z.string().length(3),
        pieces: z.number().int().positive(),
        grossWeightKg: z.number().positive(),
        natureOfGoods: z.string().min(1),
        shipperName: z.string().min(1),
        shipperCity: z.string().min(1),
        shipperCountry: z.string().length(2),
        consigneeName: z.string().min(1),
        consigneeCity: z.string().min(1),
        consigneeCountry: z.string().length(2),
      }),
    )
    .min(1),
  tenantId: z.string().optional(),
});

const ingestFsuSchema = z.object({
  teletypeRaw: z.string().min(1),
  tenantId: z.string().optional(),
});

const recordAgentNoteSchema = z.object({
  entryNumber: z.string().optional(),
  noteType: z.enum(["DEBIT_NOTE", "CREDIT_NOTE"]),
  agentCompanyId: z.string().min(1),
  shipmentId: z.string().optional(),
  hblOrHawbNumber: z.string().min(1),
  currency: z.string().length(3),
  amount: z.number().positive(),
  exchangeRateToEur: z.number().positive().optional(),
  description: z.string().min(1),
  verifiedGrossProfitEur: z.number().optional(),
  agentProfitSharePercent: z.number().min(0).max(100).optional(),
  tenantId: z.string().optional(),
});

const calculateProfitShareSchema = z.object({
  agentCompanyId: z.string().min(1),
  shipmentId: z.string().min(1),
  hblOrHawbNumber: z.string().min(1),
  clientGrossRevenueEur: z.number().nonnegative(),
  carrierFreightCostEur: z.number().nonnegative(),
  originTerminalFeesEur: z.number().nonnegative(),
  destinationTerminalFeesEur: z.number().nonnegative(),
  splitPercentageAgent: z.number().min(0).max(100).optional(),
  tenantId: z.string().optional(),
});

const executeNettingSchema = z.object({
  agentCompanyId: z.string().min(1),
  targetCurrency: z.string().length(3).optional(),
  periodStart: z.string().min(1),
  periodEnd: z.string().min(1),
  tenantId: z.string().optional(),
});

// ============================================================================
// ROUTES PLUGIN
// ============================================================================

export const airCargoClearingRoutes: FastifyPluginAsync = async (fastify) => {
  // The CASS-style agent clearing ledger nets every agent's balance with the
  // operator, so it is operator-only like agent settlements.
  fastify.addHook("preHandler", async (_request, reply) => {
    if (refuseTenantBoundCaller(reply, "Air cargo agent clearing"))
      return reply;
  });

  const messagingService = new AirCargoMessagingService();
  const clearingService = new AgentNetworkClearingService();

  // 1. Dispatch e-AWB FWB v16
  fastify.post(
    "/messaging/fwb",
    {
      schema: {
        tags: [...AIR_CARGO_CLEARING_TAG],
        summary:
          "Dispatch an IATA Cargo-IMP FWB v16 Master Air Waybill message",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const parsed = dispatchFwbSchema.safeParse(request.body);
        if (!parsed.success) {
          return reply.status(400).send({
            error: "Validation failed",
            details: parsed.error.format(),
          });
        }

        const result = await messagingService.dispatchMasterFwb(
          parsed.data,
          parsed.data.tenantId,
        );
        return reply.status(201).send(result);
      } catch (error: unknown) {
        logger.error({ err: error }, "Error dispatching Cargo-IMP FWB");
        return reply.status(400).send({
          error: "Failed to dispatch Cargo-IMP FWB",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    },
  );

  // 2. Dispatch e-AWB Consolidation FHL v4
  fastify.post(
    "/messaging/fhl",
    {
      schema: {
        tags: [...AIR_CARGO_CLEARING_TAG],
        summary:
          "Dispatch an IATA Cargo-IMP FHL v4 House Manifest consolidation message",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const parsed = dispatchFhlSchema.safeParse(request.body);
        if (!parsed.success) {
          return reply.status(400).send({
            error: "Validation failed",
            details: parsed.error.format(),
          });
        }

        const result = await messagingService.dispatchHouseFhl(
          parsed.data,
          parsed.data.tenantId,
        );
        return reply.status(201).send(result);
      } catch (error: unknown) {
        logger.error({ err: error }, "Error dispatching Cargo-IMP FHL");
        return reply.status(400).send({
          error: "Failed to dispatch Cargo-IMP FHL",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    },
  );

  // 3. Ingest Airline Status Update FSU
  fastify.post(
    "/messaging/fsu",
    {
      schema: {
        tags: [...AIR_CARGO_CLEARING_TAG],
        summary: "Ingest an airline Cargo-IMP FSU teletype status update",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const parsed = ingestFsuSchema.safeParse(request.body);
        if (!parsed.success) {
          return reply.status(400).send({
            error: "Validation failed",
            details: parsed.error.format(),
          });
        }

        const result = await messagingService.ingestAirlineStatusUpdateFsu(
          parsed.data.teletypeRaw,
          parsed.data.tenantId,
        );
        return reply.status(200).send(result);
      } catch (error: unknown) {
        logger.error({ err: error }, "Error ingesting Cargo-IMP FSU");
        return reply.status(400).send({
          error: "Failed to ingest Cargo-IMP FSU",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    },
  );

  // 4. Retrieve AWB Messaging Audit Log
  fastify.get<{ Params: { awbNumber: string } }>(
    "/messaging/awb/:awbNumber",
    {
      schema: {
        tags: [...AIR_CARGO_CLEARING_TAG],
        summary: "Retrieve Cargo-IMP FWB/FHL/FSU audit log for an Air Waybill",
        params: buildParamSchema(
          "awbNumber",
          "IATA Air Waybill identifier (e.g. 176-12345675).",
        ),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const { awbNumber } = request.params;
        const messages = await messagingService.getMessagesByAwb(awbNumber);
        return reply.status(200).send({ awbNumber, messages });
      } catch (error: unknown) {
        logger.error({ err: error }, "Error fetching AWB messages");
        return reply.status(500).send({
          error: "Failed to fetch AWB messages",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    },
  );

  // 5. Post Debit Note or Credit Note to Agent Clearing Ledger
  fastify.post(
    "/clearing/agent-notes",
    {
      schema: {
        tags: [...AIR_CARGO_CLEARING_TAG],
        summary:
          "Post a bilateral Debit Note or Credit Note to the agent clearing ledger",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const parsed = recordAgentNoteSchema.safeParse(request.body);
        if (!parsed.success) {
          return reply.status(400).send({
            error: "Validation failed",
            details: parsed.error.format(),
          });
        }

        const result = await clearingService.recordAgentNote(parsed.data);
        return reply.status(201).send(result);
      } catch (error: unknown) {
        logger.error({ err: error }, "Error recording agent note");
        return reply.status(400).send({
          error: "Failed to record agent note",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    },
  );

  // 6. Calculate & Post Profit Share
  fastify.post(
    "/clearing/profit-share/calculate",
    {
      schema: {
        tags: [...AIR_CARGO_CLEARING_TAG],
        summary:
          "Calculate and post corresponding agent profit share allocation",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const parsed = calculateProfitShareSchema.safeParse(request.body);
        if (!parsed.success) {
          return reply.status(400).send({
            error: "Validation failed",
            details: parsed.error.format(),
          });
        }

        const result = await clearingService.calculateAndPostProfitShare(
          parsed.data.agentCompanyId,
          {
            shipmentId: parsed.data.shipmentId,
            hblOrHawbNumber: parsed.data.hblOrHawbNumber,
            clientGrossRevenueEur: parsed.data.clientGrossRevenueEur,
            carrierFreightCostEur: parsed.data.carrierFreightCostEur,
            originTerminalFeesEur: parsed.data.originTerminalFeesEur,
            destinationTerminalFeesEur: parsed.data.destinationTerminalFeesEur,
            splitPercentageAgent: parsed.data.splitPercentageAgent,
          },
          parsed.data.tenantId,
        );

        return reply.status(200).send(result);
      } catch (error: unknown) {
        logger.error({ err: error }, "Error calculating agent profit share");
        return reply.status(400).send({
          error: "Failed to calculate agent profit share",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    },
  );

  // 7. Execute Bilateral Period Netting
  fastify.post(
    "/clearing/settlements/netting",
    {
      schema: {
        tags: [...AIR_CARGO_CLEARING_TAG],
        summary:
          "Execute bilateral agent network period netting and settlement",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const parsed = executeNettingSchema.safeParse(request.body);
        if (!parsed.success) {
          return reply.status(400).send({
            error: "Validation failed",
            details: parsed.error.format(),
          });
        }

        const result = await clearingService.executePeriodNetting(
          parsed.data.agentCompanyId,
          parsed.data.targetCurrency || "USD",
          parsed.data.periodStart,
          parsed.data.periodEnd,
          parsed.data.tenantId,
        );

        return reply.status(200).send(result);
      } catch (error: unknown) {
        logger.error({ err: error }, "Error executing period netting");
        return reply.status(400).send({
          error: "Failed to execute period netting",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    },
  );

  // 8. Get Open Clearing Balance for Agent
  fastify.get<{ Params: { agentId: string } }>(
    "/clearing/agents/:agentId/balance",
    {
      schema: {
        tags: [...AIR_CARGO_CLEARING_TAG],
        summary: "Retrieve open bilateral clearing ledger balance for an agent",
        params: buildParamSchema("agentId", "Agent company identifier."),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const { agentId } = request.params;
        const balance = await clearingService.getAgentClearingBalance(agentId);
        return reply.status(200).send(balance);
      } catch (error: unknown) {
        logger.error({ err: error }, "Error fetching agent clearing balance");
        return reply.status(500).send({
          error: "Failed to fetch agent clearing balance",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    },
  );

  // ============================================================================
  // 9. IATA CARGO-XML (XFWB / XFHL / XFSU) ENDPOINTS (ADR 0048)
  // ============================================================================

  // Dispatch / Generate IATA Cargo-XML XFWB v3.0
  fastify.post(
    "/messaging/cargo-xml/xfwb",
    {
      schema: {
        tags: [...AIR_CARGO_CLEARING_TAG],
        summary:
          "Generate and enqueue an official IATA Cargo-XML XFWB v3.0 message",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const payload = request.body as IataFwbPayload & {
          tenantId?: string;
        };
        const xml = synthesizeFwbXml(payload);
        const validation = validateIataAwbNumber(payload.awbNumber);

        const msgId = `msg_xml_fwb_${crypto.randomUUID()}`;
        await db.insert(airCargoMessages).values({
          id: msgId,
          messageType: "FWB",
          messageStandard: "CARGO_XML",
          messageVersion: "3.0",
          awbNumber: validation.isValid
            ? validation.formatted
            : payload.awbNumber,
          flightNumber: payload.flights?.[0]?.flightNumber || null,
          flightDate: payload.flights?.[0]?.departureDate || null,
          originAirport: payload.originAirport.toUpperCase(),
          destinationAirport: payload.destinationAirport.toUpperCase(),
          direction: "OUTBOUND_AIRLINE",
          payloadRaw: xml,
          piecesCount: payload.piecesCount || 1,
          grossWeightKg: payload.grossWeightKg || 0,
          chargeableWeightKg:
            payload.chargeableWeightKg || payload.grossWeightKg || 0,
          transmissionStatus: "QUEUED",
          tenantId: payload.tenantId || "tenant-default",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });

        return reply.status(201).send({
          success: true,
          messageId: msgId,
          awbNumber: validation.isValid
            ? validation.formatted
            : payload.awbNumber,
          xml,
        });
      } catch (error: unknown) {
        logger.error({ err: error }, "Error generating IATA Cargo-XML XFWB");
        return reply.status(400).send({
          error: "Failed to generate Cargo-XML XFWB",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    },
  );

  // Ingest IATA Cargo-XML XFSU Status Update
  fastify.post(
    "/messaging/cargo-xml/xfsu",
    {
      schema: {
        tags: [...AIR_CARGO_CLEARING_TAG],
        summary: "Ingest an inbound IATA Cargo-XML XFSU v3.0 status update",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const body = request.body as { xmlPayload: string; tenantId?: string };
        const parsed = parseIataCargoXml(body.xmlPayload);

        const msgId = `msg_xml_fsu_${crypto.randomUUID()}`;
        await db.insert(airCargoMessages).values({
          id: msgId,
          messageType: "FSU",
          messageStandard: "CARGO_XML",
          messageVersion: "3.0",
          awbNumber: parsed.awbNumber,
          originAirport: parsed.originAirport,
          destinationAirport: parsed.destinationAirport,
          milestoneCode: parsed.milestoneCode,
          direction: "INBOUND_AIRLINE",
          payloadRaw: body.xmlPayload,
          piecesCount: parsed.piecesCount,
          grossWeightKg: parsed.grossWeightKg,
          chargeableWeightKg: parsed.grossWeightKg,
          transmissionStatus: "PROCESSED",
          tenantId: body.tenantId || "tenant-default",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });

        return reply.status(200).send({
          success: true,
          messageId: msgId,
          parsed,
        });
      } catch (error: unknown) {
        logger.error({ err: error }, "Error ingesting Cargo-XML XFSU");
        return reply.status(400).send({
          error: "Failed to ingest Cargo-XML XFSU",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    },
  );

  // ============================================================================
  // 10. IATA CASS BILLING SETTLEMENT & RECONCILIATION ENDPOINTS (ADR 0048)
  // ============================================================================

  // Reconcile CASS statement batch
  fastify.post(
    "/clearing/cass/reconcile",
    {
      schema: {
        tags: [...AIR_CARGO_CLEARING_TAG],
        summary:
          "Reconcile airline CASS billing statement against operational AWB accruals",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const body = request.body as {
          airlineCode: string;
          airlineName: string;
          billingPeriod: string;
          cassLines: CassBillingLineItem[];
          accruals: ExpectedAwbAccrual[];
          toleranceEur?: number;
          tenantId?: string;
        };

        const report = reconcileCassStatementLines(
          body.cassLines,
          body.accruals,
          body.toleranceEur ?? 1.0,
        );

        const batchId = `cass_batch_${crypto.randomUUID()}`;
        const tenantId = body.tenantId || "tenant-default";

        await db.insert(cassReconciliationBatches).values({
          id: batchId,
          tenantId,
          airlineCode: body.airlineCode,
          airlineName: body.airlineName,
          billingPeriod: body.billingPeriod,
          currency: "EUR",
          totalAwbsCount: report.totalLines,
          exactMatchCount: report.matchedLines,
          toleranceMatchCount: 0,
          discrepancyCount: report.discrepancyLines,
          totalForwarderAmount: report.totalExpectedEur,
          totalAirlineAmount: report.totalBilledEur,
          totalNetVariance: report.totalVarianceEur,
          status: report.discrepancyLines > 0 ? "DISPUTED" : "RECONCILED",
        });

        for (const r of report.results) {
          await db.insert(cassReconciliationItems).values({
            id: `cass_item_${crypto.randomUUID()}`,
            tenantId,
            batchId,
            awbNumber: r.awbNumber,
            status:
              r.status === "EXACT_MATCH"
                ? "EXACT_MATCH"
                : r.status === "ACCEPTABLE_TOLERANCE"
                  ? "ACCEPTABLE_TOLERANCE"
                  : "OVERBILLING_DISPUTE",
            forwarderTotal: 0,
            airlineTotal: 0,
            varianceAmount: r.amountVarianceEur,
            weightVarianceKg: r.weightVarianceKg,
            rateVariance: r.rateVariance,
            surchargeVariance: 0,
            autoAccepted: r.isMatched,
            disputeRequired: !r.isMatched,
            notes: r.discrepancies.join("; ") || null,
          });
        }

        return reply.status(200).send({
          success: true,
          batchId,
          report,
        });
      } catch (error: unknown) {
        logger.error({ err: error }, "Error reconciling CASS statement");
        return reply.status(400).send({
          error: "Failed to reconcile CASS statement",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    },
  );

  // List CASS statement batches
  fastify.get(
    "/clearing/cass/statements",
    {
      schema: {
        tags: [...AIR_CARGO_CLEARING_TAG],
        summary: "List historical IATA CASS reconciliation batches",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const batches = await db
          .select()
          .from(cassReconciliationBatches)
          .orderBy(desc(cassReconciliationBatches.createdAt))
          .limit(20);

        return reply.status(200).send({
          success: true,
          data: batches,
        });
      } catch (error: unknown) {
        logger.error({ err: error }, "Error fetching CASS statements");
        return reply.status(500).send({
          error: "Failed to fetch CASS statements",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    },
  );
};

export default airCargoClearingRoutes;

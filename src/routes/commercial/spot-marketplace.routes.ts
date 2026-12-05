/**
 * @file spot-marketplace.routes.ts
 * @description Fastify REST API routes for Autonomous Multimodal Freight Marketplace,
 * spot RFQ aggregate bidding, reverse-auction bid evaluation, instant rate calculation, and atomic booking award.
 * @module @atlas/api/routes/commercial/spot-marketplace-routes
 * @see {@link docs/adr/0057-autonomous-multimodal-freight-marketplace-and-dynamic-spot-surcharges.md}
 */

import { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import { spotRateRequests } from "../../db/schema/index.js";
import {
  getCurrentTenant,
  isTenantBoundCaller,
} from "../../lib/tenancy/tenancy-context.js";
import { refuseTenantBoundCaller } from "../../lib/tenancy/operator-only.js";
import {
  spotMarketplaceService,
  type CreateSpotRfqInput,
  type SubmitCarrierBidInput,
  type AwardSpotBidInput,
} from "../../services/commercial/spot-marketplace.service.js";
import {
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
  buildErrorResponses,
  getErrorMessage,
} from "../openapi.schemas.js";
import { engineEvaluationService } from "../../services/engine-evaluation.service.js";

const SPOT_MARKETPLACE_TAG = [
  "Commercial Spot Marketplace & Dynamic Surcharges",
];

// ============================================================================
// 1. ZOD VALIDATION SCHEMAS
// ============================================================================

const CreateRfqRequestSchema = z.object({
  tenantId: z.string().optional().default("tenant-default"),
  stationCode: z.string().min(2),
  shipperId: z.string().min(1),
  transportMode: z.enum([
    "OCEAN_FCL",
    "OCEAN_LCL",
    "AIR",
    "ROAD_FTL",
    "ROAD_LTL",
    "RAIL_INTERMODAL",
  ]),
  originUnlocode: z.string().length(5),
  destinationUnlocode: z.string().length(5),
  equipmentType: z.string().min(1),
  cargoWeightKg: z.string().min(1),
  cargoVolumeCbm: z.string().min(1),
  commodityDesc: z.string().optional(),
  hsCode: z.string().optional(),
  etdWindowStart: z.string().min(10),
  etdWindowEnd: z.string().min(10),
  biddingExpiresAt: z.string().min(10),
  targetRateAmount: z.string().optional(),
  targetCurrency: z.string().default("USD"),
  maxBudgetAmount: z.string().optional(),
});

const SubmitBidRequestSchema = z.object({
  carrierId: z.string().min(1),
  carrierName: z.string().optional(),
  carrierScac: z.string().optional(),
  totalBuyAmount: z.string().min(1),
  currency: z.string().default("USD"),
  exchangeRate: z.string().optional().default("1.000000"),
  transitTimeHours: z.number().positive(),
  reliabilityScore: z.number().min(0).max(1).optional().default(0.85),
  validUntil: z.string().min(10),
  dynamicSurchargesJson: z.string().optional(),
});

const AwardBidRequestSchema = z.object({
  bidId: z.string().min(1),
  customerSellAmount: z.string().min(1),
  minMarginPct: z.number().min(0).max(100).optional().default(10.0),
  awardedByUserId: z.string().optional().default("user-ops-coordinator"),
});

const InstantCalculationRequestSchema = z.object({
  shipmentId: z.string().optional(),
  dryRun: z.boolean().optional(),
  baseFreightRate: z.number().positive(),
  equipmentUnits: z.number().int().positive().default(1),
  cargoWeightKg: z.number().positive(),
  cargoVolumeCbm: z.number().positive(),
  currency: z.string().default("USD"),
  targetMarginPct: z.number().min(0).max(99).default(15.0),
  surcharges: z
    .array(
      z.object({
        chargeCode: z.string(),
        chargeName: z.string(),
        calculationMethod: z.enum([
          "FLAT",
          "PER_CONTAINER",
          "PER_W_M",
          "PERCENTAGE_OF_BASE",
          "INDEX_LINKED",
        ]),
        rateAmount: z.number(),
        currency: z.string(),
        dynamicRulesJson: z.string().optional(),
      }),
    )
    .optional(),
});

const UpsertFuelIndexSchema = z.object({
  indexCode: z.string().min(2),
  indexName: z.string().min(2),
  fuelType: z.enum(["VLSFO", "MGO", "IFO380", "DIESEL", "LNG", "BIOFUEL"]),
  effectiveDate: z.string().min(10),
  indexValue: z.string().min(1),
  currency: z.string().default("USD"),
  benchmarkSource: z.string().optional(),
});

// ============================================================================
// 2. FASTIFY ROUTE PLUGIN
// ============================================================================

/**
 * A tenant-bound caller always publishes and lists its own company's RFQs,
 * whatever tenantId it sends. Operator staff may name any tenant.
 */
function pinTenant(requested?: string): string | undefined {
  if (isTenantBoundCaller()) {
    return getCurrentTenant()?.organizationId ?? "__UNBOUNDED_TENANT_DENIED__";
  }
  return requested;
}

/** Whether the caller may read, evaluate or award the RFQ. */
async function rfqVisible(id: string): Promise<boolean> {
  const tenant = pinTenant();
  if (tenant === undefined) return true;
  const [row] = await db
    .select({ id: spotRateRequests.id })
    .from(spotRateRequests)
    .where(
      and(eq(spotRateRequests.id, id), eq(spotRateRequests.tenantId, tenant)),
    )
    .limit(1);
  return Boolean(row);
}

export const spotMarketplaceRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.addHook("preHandler", async (request, reply) => {
    const route = request.routeOptions.url ?? "";
    // Fuel benchmark indexes feed every company's surcharges.
    if (request.method === "POST" && route.endsWith("/fuel-indexes")) {
      if (refuseTenantBoundCaller(reply, "Fuel benchmark indexes")) {
        return reply;
      }
      return;
    }
    // Only the publishing company sees an RFQ, its bids and its award.
    // Carriers may still bid on an RFQ by id.
    const id = (request.params as { id?: string } | undefined)?.id;
    if (
      /\/rfq\/:id(\/(evaluate|award))?$/.test(route) &&
      id &&
      !(await rfqVisible(id))
    ) {
      return reply.code(404).send({
        statusCode: 404,
        error: "Not Found",
        message: "RFQ not found",
      });
    }
  });

  /**
   * POST /api/spot-marketplace/rfq - Create new spot RFQ
   */
  fastify.post(
    "/rfq",
    {
      schema: {
        description: "Publish a new spot rate RFQ request for carrier bidding",
        tags: SPOT_MARKETPLACE_TAG,
        response: {
          201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const body = CreateRfqRequestSchema.parse(request.body);
        const rfq = await spotMarketplaceService.createRfq({
          ...body,
          tenantId: pinTenant(body.tenantId) ?? body.tenantId,
        } as CreateSpotRfqInput);
        return reply.status(201).send(rfq);
      } catch (err) {
        return reply.status(400).send({
          statusCode: 400,
          error: "Bad Request",
          message: getErrorMessage(err),
        });
      }
    },
  );

  /**
   * GET /api/spot-marketplace/rfq - List all RFQs
   */
  fastify.get(
    "/rfq",
    {
      schema: {
        description:
          "List spot rate RFQs with optional status, tenant, or station filtering",
        tags: SPOT_MARKETPLACE_TAG,
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...buildErrorResponses([500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const query = request.query as {
          status?:
            | "DRAFT"
            | "OPEN_FOR_BIDS"
            | "EVALUATING"
            | "AWARDED"
            | "EXPIRED"
            | "CANCELLED";
          stationCode?: string;
          tenantId?: string;
        };
        const rfqs = await spotMarketplaceService.listRfqs({
          ...query,
          tenantId: pinTenant(query.tenantId),
        });
        return reply.send(rfqs);
      } catch (err) {
        return reply.status(500).send({
          statusCode: 500,
          error: "Internal Server Error",
          message: getErrorMessage(err),
        });
      }
    },
  );

  /**
   * GET /api/spot-marketplace/rfq/:id - Get RFQ details and submitted bids
   */
  fastify.get(
    "/rfq/:id",
    {
      schema: {
        description:
          "Get full RFQ details including all submitted carrier bids",
        tags: SPOT_MARKETPLACE_TAG,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([404, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const { id } = request.params as { id: string };
        const rfq = await spotMarketplaceService.getRfqById(id);
        if (!rfq) {
          return reply.status(404).send({
            statusCode: 404,
            error: "Not Found",
            message: `RFQ ${id} not found`,
          });
        }
        return reply.send(rfq);
      } catch (err) {
        return reply.status(500).send({
          statusCode: 500,
          error: "Internal Server Error",
          message: getErrorMessage(err),
        });
      }
    },
  );

  /**
   * POST /api/spot-marketplace/rfq/:id/bid - Submit carrier bid
   */
  fastify.post(
    "/rfq/:id/bid",
    {
      schema: {
        description: "Submit a carrier buy-rate bid for an open RFQ",
        tags: SPOT_MARKETPLACE_TAG,
        response: {
          201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 404, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const { id } = request.params as { id: string };
        const body = SubmitBidRequestSchema.parse(request.body);
        const bid = await spotMarketplaceService.submitBid({
          ...body,
          requestId: id,
        } as SubmitCarrierBidInput);
        return reply.status(201).send(bid);
      } catch (err) {
        return reply.status(400).send({
          statusCode: 400,
          error: "Bad Request",
          message: getErrorMessage(err),
        });
      }
    },
  );

  /**
   * GET /api/spot-marketplace/rfq/:id/evaluate - Evaluate and rank submitted bids
   */
  fastify.get(
    "/rfq/:id/evaluate",
    {
      schema: {
        description:
          "Run reverse auction scoring algorithm on all submitted bids for an RFQ",
        tags: SPOT_MARKETPLACE_TAG,
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...buildErrorResponses([500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const { id } = request.params as { id: string };
        const rankedBids = await spotMarketplaceService.evaluateBidsForRfq(id);
        return reply.send(rankedBids);
      } catch (err) {
        return reply.status(500).send({
          statusCode: 500,
          error: "Internal Server Error",
          message: getErrorMessage(err),
        });
      }
    },
  );

  /**
   * POST /api/spot-marketplace/rfq/:id/award - Award bid & atomically clone booking
   */
  fastify.post(
    "/rfq/:id/award",
    {
      schema: {
        description:
          "Award winning carrier bid, validate profit margin, and atomically convert to booking and financial job costing",
        tags: SPOT_MARKETPLACE_TAG,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 409, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const { id } = request.params as { id: string };
        const body = AwardBidRequestSchema.parse(request.body);
        const result = await spotMarketplaceService.awardBid({
          requestId: id,
          bidId: body.bidId,
          customerSellAmount: body.customerSellAmount,
          minMarginPct: body.minMarginPct,
          awardedByUserId: body.awardedByUserId,
        } as AwardSpotBidInput);
        return reply.send(result);
      } catch (err) {
        const msg = getErrorMessage(err);
        const status =
          msg.includes("UNACCEPTABLE_PROFIT_MARGIN") ||
          msg.includes("QUOTE_EXPIRED")
            ? 409
            : 400;
        return reply.status(status).send({
          statusCode: status,
          error: status === 409 ? "Conflict" : "Bad Request",
          message: msg,
        });
      }
    },
  );

  /**
   * POST /api/spot-marketplace/calculate-instant - Instant tariff and dynamic surcharges calculator
   */
  fastify.post(
    "/calculate-instant",
    {
      schema: {
        description:
          "Calculate instant all-in spot quote with layered surcharges, BAF fuel formulas, and target margin",
        tags: SPOT_MARKETPLACE_TAG,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const body = InstantCalculationRequestSchema.parse(request.body);
        const { shipmentId, dryRun, ...calcInput } = body;
        const calculated = spotMarketplaceService.calculateInstant(calcInput);
        const persistence = await engineEvaluationService.tryRecordEvaluation({
          shipmentId,
          dryRun,
          engineDomain: "SPOT_MARKETPLACE",
          engineAction: "calculate-instant",
          referenceCode: `SPOT-${calcInput.currency}-${calcInput.baseFreightRate}`,
          status: "EVALUATED",
          inputPayload: body as unknown as Record<string, unknown>,
          resultPayload: calculated as unknown as Record<string, unknown>,
        });
        return reply.send({
          ...calculated,
          _persistence: persistence,
        });
      } catch (err) {
        return reply.status(400).send({
          statusCode: 400,
          error: "Bad Request",
          message: getErrorMessage(err),
        });
      }
    },
  );

  /**
   * GET /api/spot-marketplace/fuel-indexes - List fuel benchmark indexes
   */
  fastify.get(
    "/fuel-indexes",
    {
      schema: {
        description:
          "List dynamic fuel benchmark indexes (VLSFO, MGO, LNG) for BAF surcharge calculations",
        tags: SPOT_MARKETPLACE_TAG,
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...buildErrorResponses([500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const indexes = await spotMarketplaceService.listFuelIndexes();
        return reply.send(indexes);
      } catch (err) {
        return reply.status(500).send({
          statusCode: 500,
          error: "Internal Server Error",
          message: getErrorMessage(err),
        });
      }
    },
  );

  /**
   * POST /api/spot-marketplace/fuel-indexes - Ingest or update fuel index feed
   */
  fastify.post(
    "/fuel-indexes",
    {
      schema: {
        description: "Ingest or update bunker fuel benchmark price index entry",
        tags: SPOT_MARKETPLACE_TAG,
        response: {
          201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const body = UpsertFuelIndexSchema.parse(request.body);
        const index = await spotMarketplaceService.upsertFuelIndex(body);
        return reply.status(201).send(index);
      } catch (err) {
        return reply.status(400).send({
          statusCode: 400,
          error: "Bad Request",
          message: getErrorMessage(err),
        });
      }
    },
  );
};

export default spotMarketplaceRoutes;

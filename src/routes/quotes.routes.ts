/**
 * @file quotes.routes.ts
 * @description Operational route handlers for freight quotes, rate comparisons, PDF generation, and rate ingestion.
 * @module @atlas/routes/quotes
 * @see {@link docs/superpowers/plans/2026-11-15-issue-9-strict-eslint-restoration-routes.md}
 */

import { FastifyPluginAsync, type FastifyReply, type FastifyRequest } from "fastify";
import { isTenantBoundCaller } from "../lib/tenancy/index.js";
import {
  quoteToApi,
  type RatesQuerystring,
  type AnalyticsQuerystring,
  type CompareBody,
  type CreateQuoteBody,
  type QuoteParams,
  type AcceptAndBookBody,
  type ConvertToBookingBody,
  type GeneratePdfBody,
  type PreviewRatesBody,
  type BulkImportRatesBody,
  type ImportBatchesQuery,
  type UnlocodeLookupQuery,
} from "./quotes/types.js";
import {
  handleCompareRates,
  handleCreateQuote,
  handleUpdateQuote,
  handleGetQuotePdf,
  handleGenerateCustomQuotePdf,
  handlePreviewBulkRates,
  handleBulkImportRates,
  handleListImportBatches,
  handleQuotesUnlocodeLookup,
} from "./quotes/rate-handlers.js";
import {
  handleAcceptAndBookQuote,
  handleConvertQuoteToBooking,
  handleResolveQuoteTariff,
  handleInvalidateRateEarly,
  handleValidateQuoteMargin,
} from "./quotes/booking-handlers.js";
import { authMiddleware, requireRole } from "../middleware/auth.js";
import { db } from "../db/index.js";
import {
  rates,
  quotes,
  addresses,
  lanes,
  locations,
} from "../db/schema/index.js";
import { eq, and, sql } from "drizzle-orm";
import { scopeByTenant } from "../lib/tenancy/index.js";
import { alias } from "drizzle-orm/sqlite-core";
import { validate } from "../middleware/validate.js";
import { fromCents } from "../lib/money.js";

import { CreateQuoteSchema } from "@atlas/shared/src/logistics-schemas.js";
import { redis } from "../config/redis.js";
import {
  OPENAPI_ID_PARAMS_SCHEMA,
  OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  buildErrorResponses,
  openApiObject,
} from "./openapi.schemas.js";

// ============================================================================
// TYPE DEFINITIONS & SCHEMAS
// ============================================================================

// ============================================================================
// ROUTE PLUGIN
// ============================================================================

const quotesRoutes: FastifyPluginAsync = async (fastify, _opts) => {
  fastify.get<{ Querystring: RatesQuerystring }>(
    "/",
    {
      schema: {
        tags: ["Quotes & Rates"],
        summary: "List commercial freight quotes or cached ocean freight rates",
        querystring: openApiObject({
          origin: { type: "string" },
          destination: { type: "string" },
          containerType: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
      config: {
        rateLimit: {
          max: process.env.CI ? 10000 : 100,
          timeWindow: "1 minute",
        },
      },
    },
    async (request, reply) => {
      try {
        if (request.url.includes("/api/rates")) {
          const { origin, destination, containerType } = request.query;
          const originParam = origin || "any";
          const destParam = destination || "any";
          const containerParam = containerType || "any";

          // Cache-Aside pattern for rates (high read frequency, low mutability)
          const CACHE_KEY = `atlas:rates:${originParam}:${destParam}:${containerParam}`;
          const cachedRates = await redis.get(CACHE_KEY).catch(() => null);

          if (cachedRates) {
            return JSON.parse(cachedRates);
          }

          const originAlias = alias(locations, "origin_loc");
          const destinationAlias = alias(locations, "dest_loc");

          const query = db
            .select({
              id: rates.id,
              carrier: sql<string>`COALESCE(${addresses.tradeName}, ${addresses.companyName})`,
              containerType: rates.containerType,
              baseOceanFreight: rates.baseRate,
              baf: rates.baf,
              pss: rates.pss,
              thc: rates.thc,
              serviceLine: rates.serviceLine,
              transitTime: rates.transitDays,
              validTo: rates.validTo,
              originLocode: originAlias.id,
              destinationLocode: destinationAlias.id,
            })
            .from(rates)
            .leftJoin(addresses, eq(rates.carrierId, addresses.id))
            .innerJoin(lanes, eq(rates.laneId, lanes.id))
            .innerJoin(originAlias, eq(lanes.originLocationId, originAlias.id))
            .innerJoin(
              destinationAlias,
              eq(lanes.destinationLocationId, destinationAlias.id),
            )
            .where(
              and(
                origin ? eq(originAlias.id, origin) : undefined,
                destination ? eq(destinationAlias.id, destination) : undefined,
                containerType
                  ? eq(rates.containerType, containerType)
                  : undefined,
              ),
            );

          const allRatesRaw = await query;

          const allRates = allRatesRaw.map((r) => ({
            ...r,
            validTo: r.validTo
              ? r.validTo.toISOString().split("T")[0]
              : "2026-12-31",
          }));
          // Cache for 1 hour (3600 seconds)
          await redis
            .setex(CACHE_KEY, 3600, JSON.stringify(allRates))
            .catch(() => {});
          return allRates;
        }

        const allQuotes = await db
          .select()
          .from(quotes)
          .where(scopeByTenant(quotes.customerId));
        return allQuotes.map(quoteToApi);
      } catch (error: unknown) {
        fastify.log.error({ err: error }, "Failed to load quotes/rates");
        return reply
          .code(500)
          .send({ error: "Failed to load quotes or rates" });
      }
    },
  );

  fastify.get<{ Querystring: AnalyticsQuerystring }>(
    "/analytics",
    {
      schema: {
        tags: ["Quotes & Rates"],
        summary: "Retrieve 6-month lane rate benchmark trend series",
        querystring: openApiObject({
          origin: { type: "string" },
          destination: { type: "string" },
        }),
        response: {
          200: openApiObject({
            months: { type: "array", items: { type: "string" } },
            marketRates: {
              type: "array",
              items: { anyOf: [{ type: "number" }, { type: "null" }] },
            },
            atlasRates: {
              type: "array",
              items: { anyOf: [{ type: "number" }, { type: "null" }] },
            },
          }),
          ...buildErrorResponses([401, 403, 500]),
        },
      },
      config: {
        rateLimit: {
          max: process.env.CI ? 10000 : 100,
          timeWindow: "1 minute",
        },
      },
    },
    async (request, _reply) => {
      // Six calendar months ending with the current one. marketRates is the
      // average all-in carrier rate (base + BAF + PSS + THC) valid on the lane
      // during each month; atlasRates is the average sell rate of the
      // caller's quotes on the lane created that month. Months without data
      // are null so the chart shows a gap instead of an invented number.
      const { origin, destination } = request.query;
      const now = new Date();
      const windows = Array.from({ length: 6 }, (_, k) => {
        const start = new Date(
          Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (5 - k), 1),
        );
        const end = new Date(
          Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1),
        );
        return { start, end };
      });
      const months = windows.map(({ start }) =>
        start.toLocaleString("en-US", { month: "short", timeZone: "UTC" }),
      );

      const laneRates = await db
        .select({
          allIn: sql<number>`${rates.baseRate} + ${rates.baf} + ${rates.pss} + ${rates.thc}`,
          validFrom: rates.validFrom,
          validTo: rates.validTo,
        })
        .from(rates)
        .innerJoin(lanes, eq(rates.laneId, lanes.id))
        .where(
          and(
            origin ? eq(lanes.originLocationId, origin) : undefined,
            destination
              ? eq(lanes.destinationLocationId, destination)
              : undefined,
          ),
        );

      const laneQuotes = await db
        .select({
          sellRateTotalCents: quotes.sellRateTotalCents,
          createdAt: quotes.createdAt,
        })
        .from(quotes)
        .where(
          and(
            scopeByTenant(quotes.customerId),
            origin ? eq(quotes.originLocationId, origin) : undefined,
            destination
              ? eq(quotes.destinationLocationId, destination)
              : undefined,
          ),
        );

      const average = (values: number[]): number | null =>
        values.length === 0
          ? null
          : Math.round(values.reduce((a, b) => a + b, 0) / values.length);

      const marketRates = windows.map(({ start, end }) =>
        average(
          laneRates
            .filter(
              (r) =>
                (!r.validFrom || r.validFrom < end) &&
                (!r.validTo || r.validTo >= start),
            )
            .map((r) => Number(r.allIn)),
        ),
      );
      const atlasRates = windows.map(({ start, end }) =>
        average(
          laneQuotes
            .filter(
              (q) => q.createdAt && q.createdAt >= start && q.createdAt < end,
            )
            .map((q) => fromCents(q.sellRateTotalCents)),
        ),
      );

      return {
        months,
        marketRates,
        atlasRates,
      };
    },
  );

  fastify.post<{ Body: CompareBody }>(
    "/compare",
    {
      schema: {
        tags: ["Quotes & Rates"],
        summary: "Trigger lane rate comparison workflow",
        body: openApiObject({
          origin: { type: "string" },
          destination: { type: "string" },
          containerType: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500, 503]),
        },
      },
      config: {
        rateLimit: {
          max: process.env.CI ? 10000 : 10,
          timeWindow: "1 minute",
        },
      },
    },
    handleCompareRates,
  );

  fastify.post<{ Body: CreateQuoteBody }>(
    "/",
    {
      preHandler: [validate(CreateQuoteSchema)],
      schema: {
        tags: ["Quotes & Rates"],
        summary: "Create a new commercial freight quotation",
        body: openApiObject({
          customerId: { type: "string" },
          quoteNumber: { type: "string" },
          originLocationId: { type: "string" },
          destinationLocationId: { type: "string" },
          equipment: { type: "string" },
          buyRateTotal: { type: "number" },
          sellMargin: { type: "number" },
          sellRateTotal: { type: "number" },
          status: { type: "string" },
          validTo: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
      config: {
        rateLimit: {
          max: process.env.CI ? 10000 : 50,
          timeWindow: "1 minute",
        },
      },
    },
    handleCreateQuote,
  );

  fastify.put<{ Params: QuoteParams; Body: Record<string, unknown> }>(
    "/:id",
    {
      schema: {
        tags: ["Quotes & Rates"],
        summary: "Update commercial quotation fields",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
      config: {
        rateLimit: {
          max: process.env.CI ? 10000 : 50,
          timeWindow: "1 minute",
        },
      },
    },
    handleUpdateQuote,
  );

  fastify.post<{ Params: QuoteParams; Body: AcceptAndBookBody }>(
    "/:id/accept-and-book",
    {
      schema: {
        tags: ["Quotes & Rates"],
        summary:
          "Accept quotation, create and confirm booking, materialize shipment, and optionally open escrow",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        body: openApiObject({
          origin: { type: "string" },
          destination: { type: "string" },
          carrier: { type: "string" },
          equipment: { type: "string" },
          paymentMode: { type: "string" },
          vesselName: { type: "string" },
          voyageNumber: { type: "string" },
          containerNumber: { type: "string" },
          sealNumber: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
      config: {
        rateLimit: {
          max: process.env.CI ? 10000 : 50,
          timeWindow: "1 minute",
        },
      },
    },
    handleAcceptAndBookQuote,
  );

  fastify.post<{ Params: QuoteParams; Body: ConvertToBookingBody }>(
    "/:id/convert-to-booking",
    {
      preHandler: [authMiddleware, requireRole(["SALES", "OPERATIONS"])],
      schema: {
        tags: ["Quotes & Rates"],
        summary:
          "Idempotently lock commercial quote rate snapshot and create a PENDING operational booking (ADR 0082)",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        body: openApiObject({
          origin: { type: "string" },
          destination: { type: "string" },
          carrier: { type: "string" },
          serviceType: { type: "string" },
          equipment: { type: "string" },
          commodity: { type: "string" },
          grossWeightKg: { type: "number" },
          weight: { type: "number" },
          shipperName: { type: "string" },
          consigneeName: { type: "string" },
          currency: { type: "string" },
          transitDays: { type: "number" },
          poId: { type: "string" },
          poNumber: { type: "string" },
          poLineItemIds: { type: "array", items: { type: "string" } },
          incoterm: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 409, 500]),
        },
      },
      config: {
        rateLimit: {
          max: process.env.CI ? 10000 : 50,
          timeWindow: "1 minute",
        },
      },
    },
    handleConvertQuoteToBooking,
  );

  fastify.get<{ Params: QuoteParams }>(
    "/:id/pdf",
    {
      schema: {
        tags: ["Quotes & Rates"],
        summary: "Render and download an official commercial quotation PDF",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    handleGetQuotePdf,
  );

  fastify.post<{ Body: GeneratePdfBody }>(
    "/generate-pdf",
    {
      schema: {
        tags: ["Quotes & Rates"],
        summary: "Render an ad-hoc commercial freight quotation PDF",
        body: openApiObject({
          quoteNumber: { type: "string" },
          customer: { type: "string" },
          origin: { type: "string" },
          destination: { type: "string" },
          carrier: { type: "string" },
          equipment: { type: "string" },
          sellRateTotal: { type: "number" },
          currency: { type: "string" },
          validTo: { type: "string" },
        }),
        response: {
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleGenerateCustomQuotePdf,
  );

  const refuseTenantBound = async (
    _request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<FastifyReply | void> => {
    if (isTenantBoundCaller()) {
      return reply
        .code(403)
        .send({ error: "Forbidden: global rate catalog requires operator role" });
    }
  };
  const globalCatalogGuard = [
    requireRole(["OPERATIONS", "MANAGEMENT", "SALES"]),
    refuseTenantBound,
  ];

  // Rate Ingestion & UN/LOCODE Management Endpoints
  fastify.post<{ Body: PreviewRatesBody }>(
    "/preview",
    {
      preHandler: globalCatalogGuard,
      schema: {
        tags: ["Quotes & Rates"],
        summary: "Preview and validate tabular carrier rate sheet rows",
        body: openApiObject({
          rows: {
            type: "array",
            items: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          },
          defaultCarrier: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
      config: {
        rateLimit: {
          max: process.env.CI ? 10000 : 50,
          timeWindow: "1 minute",
        },
      },
    },
    handlePreviewBulkRates,
  );

  fastify.post<{ Body: BulkImportRatesBody }>(
    "/bulk-import",
    {
      preHandler: globalCatalogGuard,
      schema: {
        tags: ["Quotes & Rates"],
        summary: "Execute bulk carrier freight rate ingestion batch",
        body: openApiObject({
          fileName: { type: "string" },
          carrierId: { type: "string" },
          rates: {
            type: "array",
            items: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
      config: {
        rateLimit: {
          max: process.env.CI ? 10000 : 50,
          timeWindow: "1 minute",
        },
      },
    },
    handleBulkImportRates,
  );

  fastify.get<{ Querystring: ImportBatchesQuery }>(
    "/import-batches",
    {
      preHandler: globalCatalogGuard,
      schema: {
        tags: ["Quotes & Rates"],
        summary: "List historical carrier rate ingestion batches",
        querystring: openApiObject({
          limit: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
      config: {
        rateLimit: {
          max: process.env.CI ? 10000 : 100,
          timeWindow: "1 minute",
        },
      },
    },
    handleListImportBatches,
  );

  fastify.get<{ Querystring: UnlocodeLookupQuery }>(
    "/unlocode-lookup",
    {
      schema: {
        tags: ["Quotes & Rates"],
        summary:
          "Resolve a port alias or query string to a canonical UN/LOCODE",
        querystring: openApiObject({
          q: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
      config: {
        rateLimit: {
          max: process.env.CI ? 10000 : 100,
          timeWindow: "1 minute",
        },
      },
    },
    handleQuotesUnlocodeLookup,
  );

  // Dynamic Commercial Pricing & Tariff Engine Endpoints (atlas-billing-tariff-engine)
  fastify.post<{
    Body: {
      originLocode: string;
      destinationLocode: string;
      containerType?: string;
      etd: string;
      carrierId?: string;
      containerCount?: number;
      targetCurrency?: string;
      currentBunkerPrice?: number;
    };
  }>(
    "/resolve-tariff",
    {
      schema: {
        tags: ["Quotes & Rates", "Tariff Engine"],
        summary:
          "Resolve temporal contract tariffs and dynamic surcharges for an ETD",
        body: openApiObject({
          originLocode: { type: "string" },
          destinationLocode: { type: "string" },
          containerType: { type: "string" },
          etd: { type: "string" },
          carrierId: { type: "string" },
          containerCount: { type: "number" },
          targetCurrency: { type: "string" },
          currentBunkerPrice: { type: "number" },
        }),
        response: {
          200: openApiObject({
            success: { type: "boolean" },
            count: { type: "number" },
            quotes: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          }),
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleResolveQuoteTariff,
  );

  fastify.post<{ Params: { id: string } }>(
    "/rates/:id/invalidate-early",
    {
      preHandler: globalCatalogGuard,
      schema: {
        tags: ["Quotes & Rates", "Tariff Engine"],
        summary:
          "Invalidate a contract rate early under append-only tariff policy",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          200: openApiObject({
            success: { type: "boolean" },
            message: { type: "string" },
            result: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          }),
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    handleInvalidateRateEarly,
  );

  fastify.post<{
    Body: {
      buyRateTotal: number;
      sellRateTotal: number;
      minMarginPercent?: number;
      currency?: string;
    };
  }>(
    "/validate-margin",
    {
      schema: {
        tags: ["Quotes & Rates", "Tariff Engine"],
        summary: "Evaluate commercial buy/sell margin threshold compliance",
        body: openApiObject({
          buyRateTotal: { type: "number" },
          sellRateTotal: { type: "number" },
          minMarginPercent: { type: "number" },
          currency: { type: "string" },
        }),
        response: {
          200: openApiObject({
            success: { type: "boolean" },
            margin: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          }),
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleValidateQuoteMargin,
  );
};

export default quotesRoutes;

/**
 * @file cbam.routes.ts
 * @description Fastify routes for EU Carbon Border Adjustment Mechanism (CBAM Regulation 2023/956) CN goods catalog, third-country installations, quarterly declarations, embedded emissions and liability simulators, XML registry export, and certificate PDFs.
 * @module @atlas/api/modules/cbam/routes
 */

import type { FastifyPluginAsync } from "fastify";
import { inArray, type SQL } from "drizzle-orm";
import { db } from "../../db/index.js";
import {
  cbamDeclarationLines,
  cbamDeclarations,
} from "../../db/schema/index.js";
import { scopeToTenantShipments } from "../../lib/tenancy/tenant-guard.js";
import { authMiddleware, requireRole } from "../../middleware/auth.js";
import {
  OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  OPENAPI_ID_PARAMS_SCHEMA,
  buildErrorResponses,
  openApiObject,
} from "../../routes/openapi.schemas.js";
import {
  handleCalculateCbamEmissions,
  handleCalculateCbamLiability,
  handleExportCbamDeclarationPdf,
  handleExportCbamDeclarationXml,
  handleGetCbamDeclaration,
  handleListCbamCatalog,
  handleListCbamDeclarations,
  handleListCbamInstallations,
  handleUpdateCbamDeclarationStatus,
} from "./cbam-declarations.handlers.js";
import {
  handleGenerateLotPaymentOrder,
  handleGenerateSurrenderPaymentOrder,
  handleGetCbamCertificateInventory,
  handleListCbamSurrenders,
  handleListEexQuotes,
  handlePurchaseCbamCertificateLot,
  handleRecordEexQuote,
  handleResolveActiveEexQuote,
  handleSurrenderCbamCertificates,
} from "./cbam-certificates.handlers.js";

// ============================================================================
// 1. FASTIFY ROUTE PLUGIN REGISTRATION
// ============================================================================

const CBAM_TAG = ["EU CBAM Compliance"] as const;

/**
 * CBAM declarations have no owner column; a tenant-bound caller sees the
 * declarations that carry at least one line on its own company's shipments.
 */
function scopeCbamDeclarations(): SQL | undefined {
  const lineScope = scopeToTenantShipments(cbamDeclarationLines.shipmentId);
  if (!lineScope) return undefined;
  return inArray(
    cbamDeclarations.id,
    db
      .select({ id: cbamDeclarationLines.declarationId })
      .from(cbamDeclarationLines)
      .where(lineScope),
  );
}

const PAYMENT_ORDER_BODY_SCHEMA = openApiObject({
  debtorName: { type: "string" },
  debtorIban: { type: "string" },
  debtorBic: { type: "string" },
  creditorNcaName: { type: "string" },
  creditorNcaIban: { type: "string" },
  creditorNcaBic: { type: "string" },
});

export const cbamRoutes: FastifyPluginAsync = async (fastify) => {
  // Authentication hook (parent app.ts authMiddleware already enforces authentication)
  fastify.addHook("onRequest", async (req) => {
    try {
      if (req.headers.authorization) {
        await req.jwtVerify();
      }
    } catch {
      // Allow gracefully if parent authMiddleware validated or for dev/test
    }
  });

  // 1. GET /api/cbam/catalog
  fastify.get(
    "/catalog",
    {
      schema: {
        tags: [...CBAM_TAG],
        summary:
          "List EU CBAM Annex I CN commodity goods catalog and default SEE values",
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    handleListCbamCatalog,
  );

  // 2. GET /api/cbam/installations
  fastify.get(
    "/installations",
    {
      schema: {
        tags: [...CBAM_TAG],
        summary: "List verified third-country CBAM manufacturing installations",
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    handleListCbamInstallations,
  );

  // 3. GET /api/cbam/declarations
  fastify.get(
    "/declarations",
    {
      schema: {
        tags: [...CBAM_TAG],
        summary:
          "List CBAM quarterly declarations with period, status, and text filters",
        querystring: openApiObject({
          period: { type: "string" },
          status: { type: "string" },
          q: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    (req, reply) =>
      handleListCbamDeclarations(req, reply, scopeCbamDeclarations()),
  );

  // 4. GET /api/cbam/declarations/:id
  fastify.get(
    "/declarations/:id",
    {
      schema: {
        tags: [...CBAM_TAG],
        summary:
          "Retrieve CBAM declaration details with CN emission line items",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    (req, reply) =>
      handleGetCbamDeclaration(req, reply, scopeCbamDeclarations()),
  );

  // 5. POST /api/cbam/calculate-emissions
  fastify.post(
    "/calculate-emissions",
    {
      schema: {
        tags: [...CBAM_TAG],
        summary:
          "Calculate direct and indirect CBAM embedded emissions (tCO2e) for imported goods",
        body: openApiObject({
          netWeightTonnes: { type: "number" },
          directEmissionsFactor: { type: "number" },
          indirectEmissionsFactor: { type: "number" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleCalculateCbamEmissions,
  );

  // 6. POST /api/cbam/calculate-liability
  fastify.post(
    "/calculate-liability",
    {
      schema: {
        tags: [...CBAM_TAG],
        summary:
          "Calculate CBAM certificate financial liability net of origin carbon prices",
        body: openApiObject({
          totalEmbeddedEmissionsTco2e: { type: "number" },
          euEtsPriceEurPerTonne: { type: "number" },
          originCarbonPricePaidEur: { type: "number" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleCalculateCbamLiability,
  );

  // 7. POST /api/cbam/declarations/:id/status
  fastify.post(
    "/declarations/:id/status",
    {
      schema: {
        tags: [...CBAM_TAG],
        summary: "Transition CBAM declaration lifecycle status",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        body: openApiObject({
          status: {
            type: "string",
            enum: ["DRAFT", "VALIDATED", "SUBMITTED_REGISTRY", "AMENDED"],
          },
          remarks: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    (req, reply) =>
      handleUpdateCbamDeclarationStatus(req, reply, scopeCbamDeclarations()),
  );

  // 8. GET /api/cbam/declarations/:id/xml
  fastify.get(
    "/declarations/:id/xml",
    {
      schema: {
        tags: [...CBAM_TAG],
        summary: "Export EU CBAM Transitional Registry XML report",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    (req, reply) =>
      handleExportCbamDeclarationXml(req, reply, scopeCbamDeclarations()),
  );

  // 9. GET /api/cbam/declarations/:id/pdf
  fastify.get(
    "/declarations/:id/pdf",
    {
      schema: {
        tags: [...CBAM_TAG],
        summary:
          "Generate and stream CBAM Declaration Compliance Certificate PDF",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    (req, reply) =>
      handleExportCbamDeclarationPdf(req, reply, scopeCbamDeclarations()),
  );

  // ============================================================================
  // DEFINITIVE CBAM REGIME: EEX AUCTION QUOTES & CERTIFICATE INVENTORY (2026+)
  // ============================================================================

  // 10. GET /api/cbam/eex/quotes
  fastify.get(
    "/eex/quotes",
    {
      schema: {
        tags: [...CBAM_TAG],
        summary:
          "List weekly EEX EUA carbon auction benchmark quotes for CBAM certificate pricing",
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    handleListEexQuotes,
  );

  // 11. POST /api/cbam/eex/quotes
  fastify.post(
    "/eex/quotes",
    {
      preHandler: [authMiddleware, requireRole(["COMPLIANCE", "OPERATIONS"])],
      schema: {
        tags: [...CBAM_TAG],
        summary:
          "Record or publish a new weekly EEX carbon auction benchmark quote",
        body: openApiObject({
          quoteWeek: { type: "string" },
          validFrom: { type: "string" },
          validUntil: { type: "string" },
          auctionAveragePriceEur: { type: "number" },
          source: {
            type: "string",
            enum: [
              "EEX_AUCTION",
              "COMMISSION_PUBLICATION",
              "CONFIGURED_FALLBACK",
            ],
          },
        }),
        response: {
          201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleRecordEexQuote,
  );

  // 12. GET /api/cbam/eex/quotes/active
  fastify.get(
    "/eex/quotes/active",
    {
      schema: {
        tags: [...CBAM_TAG],
        summary:
          "Resolve active EEX EUA auction benchmark quote for a given date or today",
        querystring: openApiObject({
          date: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    handleResolveActiveEexQuote,
  );

  // 13. GET /api/cbam/certificates/inventory
  fastify.get(
    "/certificates/inventory",
    {
      schema: {
        tags: [...CBAM_TAG],
        summary:
          "Retrieve holding inventory of purchased CBAM certificates and summary metrics",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    handleGetCbamCertificateInventory,
  );

  // 14. POST /api/cbam/certificates/lots
  fastify.post(
    "/certificates/lots",
    {
      preHandler: [authMiddleware, requireRole(["COMPLIANCE", "OPERATIONS"])],
      schema: {
        tags: [...CBAM_TAG],
        summary:
          "Purchase and register a new batch/lot of electronic CBAM certificates",
        body: openApiObject({
          lotReference: { type: "string" },
          purchaseDate: { type: "string" },
          ncaRegistryAccountId: { type: "string" },
          quantityPurchased: { type: "number" },
          unitPriceEur: { type: "number" },
          paymentReference: { type: "string" },
        }),
        response: {
          201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handlePurchaseCbamCertificateLot,
  );

  // 15. POST /api/cbam/certificates/lots/:id/payment-order
  fastify.post(
    "/certificates/lots/:id/payment-order",
    {
      preHandler: [authMiddleware, requireRole(["COMPLIANCE", "OPERATIONS"])],
      schema: {
        tags: [...CBAM_TAG],
        summary:
          "Generate ISO 20022 pain.001.001.09 payment initiation XML for settling certificate lot purchase with NCA",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        body: PAYMENT_ORDER_BODY_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    handleGenerateLotPaymentOrder,
  );

  // 16. POST /api/cbam/declarations/:id/surrender
  fastify.post(
    "/declarations/:id/surrender",
    {
      preHandler: [authMiddleware, requireRole(["COMPLIANCE", "OPERATIONS"])],
      schema: {
        tags: [...CBAM_TAG],
        summary:
          "Surrender electronic CBAM certificates for a validated declaration via FIFO inventory with SHA-256 seal",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        body: openApiObject({
          verifierName: { type: "string" },
          verifierAccreditationNumber: { type: "string" },
          verificationReportId: { type: "string" },
          surrenderDate: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    handleSurrenderCbamCertificates,
  );

  // 17. GET /api/cbam/certificates/surrenders
  fastify.get(
    "/certificates/surrenders",
    {
      preHandler: [
        authMiddleware,
        requireRole(["COMPLIANCE", "OPERATIONS", "ACCOUNTING", "ADMIN"]),
      ],
      schema: {
        tags: [...CBAM_TAG],
        summary:
          "List all executed CBAM certificate surrender non-repudiation records",
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    handleListCbamSurrenders,
  );

  // 18. POST /api/cbam/certificates/surrenders/:id/payment-order
  fastify.post(
    "/certificates/surrenders/:id/payment-order",
    {
      preHandler: [
        authMiddleware,
        requireRole(["ACCOUNTING", "ADMIN", "COMPLIANCE"]),
      ],
      schema: {
        tags: [...CBAM_TAG],
        summary:
          "Generate ISO 20022 pain.001.001.09 wire transfer XML for settling surrendered CBAM certificate liabilities",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        body: PAYMENT_ORDER_BODY_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    handleGenerateSurrenderPaymentOrder,
  );
};

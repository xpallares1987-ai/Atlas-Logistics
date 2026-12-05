/**
 * @file trade-finance.routes.ts
 * @description Fastify routes for Documentary Letters of Credit (UCP 600 / ISBP 745), bank guarantees (URDG 758 / ISP98), discrepancy auditing, SWIFT MT700/MT734 export, fee calculations, and trade credit dossier PDFs.
 * @module @atlas/api/modules/trade-finance/routes
 */

import { refuseTenantBoundCaller } from "../../lib/tenancy/operator-only.js";
import { FastifyInstance, FastifyPluginAsync } from "fastify";
import {
  handleListInstruments,
  handleGetInstrumentById,
  handleCreateInstrument,
  handleValidateUcp,
  handleHonourSettlement,
  handleCalculateFees,
} from "./instrument-handlers.js";
import {
  handleExportSwiftMt700,
  handleExportSwiftMt734,
  handlePresentationDossierPdf,
  handleDiscrepancyReportPdf,
  handleGuaranteeCertificatePdf,
  handleParseSwiftMessage,
  handleGenerateMt760,
  handleIngestSwiftMt,
} from "./swift-pdf-handlers.js";
import { db } from "../../db/index.js";
import * as schema from "../../db/schema/index.js";
import { eq, desc, and, or, like, SQL } from "drizzle-orm";
import { UcpDiscrepancyValidatorService } from "./ucp-discrepancy-validator.service.js";
import { TradeFinanceFeeService } from "./trade-finance-fee.service.js";
import { SwiftMessageService } from "./swift-message.service.js";
import { PDFService } from "../../services/pdf.service.js";
import { swiftIso20022Service } from "../../services/swift-iso20022.service.js";
import { domainEventBus } from "../../lib/events/index.js";
import { authMiddleware, requireRole } from "../../middleware/auth.js";
import {
  OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  OPENAPI_ID_PARAMS_SCHEMA,
  buildErrorResponses,
  openApiObject,
} from "../../routes/openapi.schemas.js";

// ============================================================================
// 1. DOMAIN PAYLOAD INTERFACES
// ============================================================================

// ============================================================================
// 2. FASTIFY ROUTE PLUGIN REGISTRATION
// ============================================================================

const TRADE_FINANCE_TAG = ["Trade Finance & Letters of Credit"] as const;

export const tradeFinanceRoutes: FastifyPluginAsync = async (
  app: FastifyInstance,
) => {
  // Letters of credit, bank statements and clearing entries are the operator's
  // treasury book, so they are operator-only: tenant-bound callers are refused.
  app.addHook("preHandler", async (_request, reply) => {
    if (refuseTenantBoundCaller(reply, "Trade finance instruments"))
      return reply;
  });

  // Hook authentication (parent app.ts authMiddleware already enforces authentication)
  app.addHook("onRequest", async (request) => {
    try {
      if (request.headers.authorization) {
        await request.jwtVerify();
      }
    } catch {
      // Allow gracefully if parent authMiddleware validated or for dev/test
    }
  });

  // 1. GET /api/trade-finance/instruments
  app.get(
    "/instruments",
    {
      schema: {
        tags: [...TRADE_FINANCE_TAG],
        summary:
          "List documentary trade credit instruments with type, status, and text filters",
        querystring: openApiObject({
          type: { type: "string" },
          status: { type: "string" },
          q: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    handleListInstruments,
  );

  // 2. GET /api/trade-finance/instruments/:id
  app.get(
    "/instruments/:id",
    {
      schema: {
        tags: [...TRADE_FINANCE_TAG],
        summary:
          "Retrieve trade credit instrument detail with presented documents, discrepancies, fee schedule, and SWIFT messages",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    handleGetInstrumentById,
  );

  // 3. POST /api/trade-finance/instruments
  app.post(
    "/instruments",
    {
      preHandler: [authMiddleware, requireRole(["ACCOUNTING", "CONTROLLING"])],
      schema: {
        tags: [...TRADE_FINANCE_TAG],
        summary: "Create and issue a new documentary trade credit instrument",
        body: openApiObject({
          instrumentReference: { type: "string" },
          instrumentType: { type: "string" },
          applicantName: { type: "string" },
          beneficiaryName: { type: "string" },
          issuingBankBic: { type: "string" },
          issuingBankName: { type: "string" },
          currency: { type: "string" },
          creditAmount: { type: "number" },
          issueDate: { type: "string" },
          latestShipmentDate: { type: "string" },
          expiryDate: { type: "string" },
          portOfLoading: { type: "string" },
          portOfDischarge: { type: "string" },
          goodsDescriptionSummary: { type: "string" },
        }),
        response: {
          201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleCreateInstrument,
  );

  // 4. POST /api/trade-finance/instruments/:id/validate-ucp
  app.post(
    "/instruments/:id/validate-ucp",
    {
      preHandler: [authMiddleware, requireRole(["ACCOUNTING", "CONTROLLING"])],
      schema: {
        tags: [...TRADE_FINANCE_TAG],
        summary:
          "Audit presented trade documents against ICC UCP 600 and ISBP 745 rules",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        body: openApiObject({
          presentationDate: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    handleValidateUcp,
  );

  // 4.5 POST /api/trade-finance/instruments/:id/honour-settlement
  app.post(
    "/instruments/:id/honour-settlement",
    {
      preHandler: [
        authMiddleware,
        requireRole(["ACCOUNTING", "CONTROLLING", "ADMIN"]),
      ],
      schema: {
        tags: [...TRADE_FINANCE_TAG],
        summary:
          "Honour and settle a verified trade credit instrument via ISO 20022 pacs.008 payment transfer",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        body: openApiObject({
          debtorIban: { type: "string" },
          debtorBic: { type: "string" },
          creditorIban: { type: "string" },
          creditorBic: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    handleHonourSettlement,
  );

  // 5. POST /api/trade-finance/calculate-fees
  app.post(
    "/calculate-fees",
    {
      schema: {
        tags: [...TRADE_FINANCE_TAG],
        summary:
          "Calculate bank LC opening fees, confirmation spreads, discrepancy charges, and settlement costs",
        body: openApiObject({
          creditAmount: { type: "number" },
          currency: { type: "string" },
          tenorDays: { type: "number" },
          validityMonths: { type: "number" },
          openingFeeRatePct: { type: "number" },
          confirmationFeeRatePct: { type: "number" },
          discrepanciesCount: { type: "number" },
          amendmentsCount: { type: "number" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleCalculateFees,
  );

  // 6. GET /api/trade-finance/instruments/:id/swift-mt700
  app.get(
    "/instruments/:id/swift-mt700",
    {
      schema: {
        tags: [...TRADE_FINANCE_TAG],
        summary: "Export raw SWIFT FIN MT700 documentary credit message text",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    handleExportSwiftMt700,
  );

  // 7. GET /api/trade-finance/instruments/:id/swift-mt734
  app.get(
    "/instruments/:id/swift-mt734",
    {
      schema: {
        tags: [...TRADE_FINANCE_TAG],
        summary: "Export raw SWIFT FIN MT734 Advice of Refusal message text",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    handleExportSwiftMt734,
  );

  // 8. GET /api/trade-finance/instruments/:id/presentation-dossier-pdf
  app.get(
    "/instruments/:id/presentation-dossier-pdf",
    {
      schema: {
        tags: [...TRADE_FINANCE_TAG],
        summary: "Generate and stream Trade Credit Presentation Dossier PDF",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    handlePresentationDossierPdf,
  );

  // 9. GET /api/trade-finance/instruments/:id/discrepancy-report-pdf
  app.get(
    "/instruments/:id/discrepancy-report-pdf",
    {
      schema: {
        tags: [...TRADE_FINANCE_TAG],
        summary: "Generate and stream UCP 600 Discrepancy Audit Report PDF",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    handleDiscrepancyReportPdf,
  );

  // 10. GET /api/trade-finance/instruments/:id/guarantee-certificate-pdf
  app.get(
    "/instruments/:id/guarantee-certificate-pdf",
    {
      schema: {
        tags: [...TRADE_FINANCE_TAG],
        summary:
          "Generate and stream Demand Guarantee Certificate PDF (URDG 758 / ISP98)",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    handleGuaranteeCertificatePdf,
  );

  // 12. POST /api/trade-finance/messages/parse
  app.post(
    "/messages/parse",
    {
      preHandler: [
        authMiddleware,
        requireRole(["FINANCE", "OPERATIONS", "ADMIN", "ACCOUNTING"]),
      ],
      schema: {
        tags: [...TRADE_FINANCE_TAG],
        summary:
          "Parse raw incoming SWIFT FIN text (MT700 Letter of Credit or MT760 Demand Guarantee)",
        body: openApiObject({
          rawMessage: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleParseSwiftMessage,
  );

  // 13. POST /api/trade-finance/messages/generate-mt760
  app.post(
    "/messages/generate-mt760",
    {
      preHandler: [authMiddleware, requireRole(["FINANCE", "ADMIN"])],
      schema: {
        tags: [...TRADE_FINANCE_TAG],
        summary:
          "Generate SWIFT MT760 message text (Issue of Demand Guarantee under URDG 758 / ISP98)",
        body: openApiObject({
          instrumentReference: { type: "string" },
          senderBic: { type: "string" },
          receiverBic: { type: "string" },
          issueDate: { type: "string" },
          expiryDate: { type: "string" },
          expiryPlace: { type: "string" },
          applicantName: { type: "string" },
          beneficiaryName: { type: "string" },
          currency: { type: "string" },
          guaranteeAmount: { type: "number" },
          applicableRules: { type: "string", enum: ["URDG758", "ISP98"] },
          purposeOfGuarantee: {
            type: "string",
            enum: [
              "PERFORMANCE_BOND",
              "ADVANCE_PAYMENT",
              "BID_BOND",
              "PAYMENT_GUARANTEE",
              "FINANCIAL_GUARANTEE",
            ],
          },
          underlyingContractReference: { type: "string" },
          guaranteeTerms: { type: "string" },
        }),
        response: {
          200: openApiObject({
            messageType: { type: "string" },
            instrumentReference: { type: "string" },
            rawMessage: { type: "string" },
          }),
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleGenerateMt760,
  );

  // 14. POST /api/trade-finance/instruments/ingest-swift-mt
  app.post(
    "/instruments/ingest-swift-mt",
    {
      preHandler: [
        authMiddleware,
        requireRole(["FINANCE", "OPERATIONS", "ADMIN"]),
      ],
      schema: {
        tags: [...TRADE_FINANCE_TAG],
        summary:
          "Ingest and upsert incoming SWIFT MT700 or MT760 into trade credit instruments table",
        body: openApiObject({
          rawMessage: { type: "string" },
          forceUpdate: { type: "boolean" },
          applicantCompanyId: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 409, 500]),
        },
      },
    },
    handleIngestSwiftMt,
  );
};

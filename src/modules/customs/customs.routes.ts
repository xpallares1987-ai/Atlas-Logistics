/**
 * @file customs.routes.ts
 * @description Fastify routes for Customs Declarations (DUA), TARIC/HS Code lookup, deterministic duty calculation, compliance channel auditing, e-Firma clearance, PDF/XML generation, and OCR cross-checking.
 * @module @atlas/api/modules/customs/routes
 */

import { FastifyPluginAsync } from "fastify";
import {
  OCR_EXTRACT_ROUTE_SCHEMA,
  OCR_CROSS_CHECK_ROUTE_SCHEMA,
  type EfirmaStampSummary,
} from "./schemas.js";
import {
  handleOcrExtract,
  handleOcrCrossCheck,
  handleListHsCodes,
  handleCalculateTariff,
  handleComplianceAudit,
  handleAnalyzeDeclaration,
  handleDeclarationPdf,
  handleDeclarationXml,
} from "./declaration-handlers.js";
import {
  handleDispatchClearance,
  handleCreateDeclaration,
} from "./clearance-handlers.js";
import { z } from "zod";
import { createHash } from "node:crypto";
import { db } from "../../db/index.js";
import {
  customsDeclarations,
  hsCodes,
  shipments,
} from "../../db/schema/operations.js";
import { efirmaAuditStamps } from "../../db/schema/efirma.js";
import { costs, revenues } from "../../db/schema/finance.js";
import { shipmentEventLogs } from "../../db/schema/audit.js";
import { scmOutboxMessages } from "../../db/schema/scm_foundation.js";
import { eq, desc, and, inArray, SQL } from "drizzle-orm";
import { PDFService, CustomsData } from "../../services/pdf.service.js";
import { TariffService } from "./tariff.service.js";
import { ComplianceService } from "./compliance.service.js";
import { DuaXmlService, DuaXmlPayload } from "./dua-xml.service.js";
import { domainEventBus } from "../../lib/events/index.js";
import {
  scopeByTenant,
  assertTenantAccess,
  TenantAccessDeniedError,
} from "../../lib/tenancy/index.js";
import { authMiddleware, requireRole } from "../../middleware/auth.js";
import {
  extractCommercialInvoice,
  extractPackingList,
  extractTransportDocument,
  extractCustomsDeclaration,
  performTripartiteCrossCheck,
} from "@atlas/shared";
import {
  OPENAPI_ID_PARAMS_SCHEMA,
  OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  buildErrorResponses,
  getErrorMessage,
  openApiObject,
} from "../../routes/openapi.schemas.js";

// ============================================================================
// 1. VALIDATION SCHEMAS & DOMAIN INTERFACES
// ============================================================================

// ============================================================================
// 2. FASTIFY ROUTE PLUGIN REGISTRATION
// ============================================================================

const customsRoutes: FastifyPluginAsync = async (fastify, _opts) => {
  // 1. List all customs declarations (tenant-scoped & bounded pagination)
  fastify.get(
    "/customs-declarations",
    {
      schema: {
        tags: ["Customs Declarations"],
        summary: "List customs declarations with TARIC and e-Firma metadata",
        querystring: openApiObject({
          limit: { type: "string" },
          offset: { type: "string" },
          cursor: { type: "string" },
          shipmentId: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const query = request.query as {
          limit?: string;
          offset?: string;
          cursor?: string;
          shipmentId?: string;
        };
        const boundedLimit = Math.min(
          Math.max(parseInt(query.limit || "100", 10) || 100, 1),
          500,
        );
        const boundedOffset = Math.max(
          parseInt(query.offset || query.cursor || "0", 10) || 0,
          0,
        );

        const tenantCondition = scopeByTenant(shipments.companyId);
        const conditions: SQL[] = [];
        if (tenantCondition) conditions.push(tenantCondition);
        if (query.shipmentId) {
          conditions.push(eq(customsDeclarations.shipmentId, query.shipmentId));
        }

        const baseQuery = db
          .select({
            decl: customsDeclarations,
            hs: hsCodes,
            shipment: shipments,
          })
          .from(customsDeclarations)
          .leftJoin(hsCodes, eq(customsDeclarations.hsCodeId, hsCodes.id))
          .leftJoin(
            shipments,
            eq(customsDeclarations.shipmentId, shipments.id),
          );

        const records = await (
          conditions.length > 0
            ? baseQuery.where(and(...conditions))
            : baseQuery
        )
          .orderBy(desc(customsDeclarations.createdAt))
          .limit(boundedLimit)
          .offset(boundedOffset);

        reply.header("X-Total-Returned", String(records.length));
        if (records.length === boundedLimit) {
          reply.header("X-Next-Cursor", String(boundedOffset + records.length));
        }

        const shipmentIds = records
          .map((r) => r.decl.shipmentId)
          .filter((id): id is string => Boolean(id));

        const efirmaMap: Record<string, EfirmaStampSummary> = {};
        if (shipmentIds.length > 0) {
          const efirmaList = await db
            .select()
            .from(efirmaAuditStamps)
            .where(
              and(
                inArray(efirmaAuditStamps.shipmentId, shipmentIds),
                eq(efirmaAuditStamps.documentType, "CUSTOMS_RELEASE"),
              ),
            )
            .orderBy(desc(efirmaAuditStamps.createdAt));

          for (const ef of efirmaList) {
            if (ef.shipmentId && !efirmaMap[ef.shipmentId]) {
              efirmaMap[ef.shipmentId] = {
                id: ef.id,
                certificateSerial: ef.certificateSerial,
                rfcTitular: ef.rfcTitular,
                razonSocial: ef.razonSocial,
                selloDigital: ef.selloDigitalBase64,
                tamperSealHash: ef.tamperSealHash,
                status: ef.status,
                verifiedAt: ef.verifiedAt,
              };
            }
          }
        }

        const mapped = records.map(({ decl, hs }) => {
          let uiStatus = decl.status;
          if (decl.status === "PENDING") uiStatus = "Pending";
          if (decl.status === "CLEARED") uiStatus = "Cleared";
          if (decl.status === "HELD") uiStatus = "Hold";

          let riskFlagsParsed: string[] = [];
          try {
            if (decl.riskFlags) {
              riskFlagsParsed = JSON.parse(decl.riskFlags) as string[];
            }
          } catch {
            if (decl.aiRiskFlag) riskFlagsParsed = [decl.aiRiskFlag];
          }

          let duaDataParsed: Record<string, unknown> | null = null;
          try {
            if (decl.duaData) {
              duaDataParsed = JSON.parse(decl.duaData) as Record<
                string,
                unknown
              >;
            }
          } catch {
            // Preserve null when raw JSON is absent or malformed
          }

          return {
            ...decl,
            status: uiStatus,
            channel: decl.status,
            blNumber:
              decl.blNumber || `BL-${decl.id.substring(0, 8).toUpperCase()}`,
            duaNumber:
              decl.duaNumber ||
              `26ES000811${decl.id.substring(0, 8).toUpperCase()}`,
            hsCode: hs?.code || "8504.40.90.90",
            hsDescription:
              hs?.description || "Static converters and power supply units",
            chapter: hs?.chapter || "85 - Electrical Machinery",
            adValoremDuty: hs?.adValoremDuty ?? 0.033,
            vatRate: hs?.vatRate ?? 0.21,
            isDualUse: Boolean(hs?.isDualUse),
            riskFlagsList: riskFlagsParsed,
            duaParsed: duaDataParsed,
            efirma: decl.shipmentId ? efirmaMap[decl.shipmentId] || null : null,
          };
        });

        return reply.send(mapped);
      } catch (error: unknown) {
        return reply.code(500).send({ error: getErrorMessage(error) });
      }
    },
  );

  // 2. Search TARIC / HS Codes catalog
  fastify.get(
    "/customs-declarations/hs-codes",
    {
      schema: {
        tags: ["Customs Declarations"],
        summary: "Search TARIC / HS Codes catalog",
        querystring: openApiObject({
          q: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    handleListHsCodes,
  );

  // 3. Deterministic Tariff & Duty Calculator Endpoint
  fastify.post(
    "/customs-declarations/calculate-tariff",
    {
      schema: {
        tags: ["Customs Declarations"],
        summary: "Calculate customs duties, CIF value, and import VAT",
        body: openApiObject({
          hsCode: { type: "string" },
          fobValue: { type: "number" },
          freightCost: { type: "number" },
          insuranceCost: { type: "number" },
          currency: { type: "string" },
          grossWeightKg: { type: "number" },
          originCountry: { type: "string" },
          destinationCountry: { type: "string" },
          hasPreferentialOriginCert: { type: "boolean" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleCalculateTariff,
  );

  // 4. Deterministic Compliance Audit & Channel Evaluation
  fastify.post(
    "/customs-declarations/compliance-audit",
    {
      schema: {
        tags: ["Customs Declarations"],
        summary:
          "Run deterministic customs compliance audit and channel prediction",
        body: openApiObject({
          eoriNumber: { type: "string" },
          consigneeName: { type: "string" },
          originCountry: { type: "string" },
          destinationCountry: { type: "string" },
          hsCode: { type: "string" },
          customsValue: { type: "number" },
          grossWeightKg: { type: "number" },
          hasPreferentialOriginCert: { type: "boolean" },
          attachedDocumentTypes: { type: "array", items: { type: "string" } },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleComplianceAudit,
  );

  // 5. Analyze and evaluate single declaration
  fastify.post(
    "/customs-declarations/:id/analyze",
    {
      schema: {
        tags: ["Customs Declarations"],
        summary: "Analyze and score an existing customs declaration",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    handleAnalyzeDeclaration,
  );

  // 5.5. Dispatch Customs Clearance / Levante Concedido (e-Firma & Disbursement Sub-Ledger)
  fastify.post(
    "/customs-declarations/:id/clearance",
    {
      preHandler: [authMiddleware, requireRole(["CUSTOMS", "COMPLIANCE"])],
      schema: {
        tags: ["Customs Declarations"],
        summary:
          "Grant customs clearance with e-Firma stamp and zero-markup disbursement ledger entries",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        body: openApiObject({
          channel: { type: "string" },
          certificateSerial: { type: "string" },
          rfcTitular: { type: "string" },
          razonSocial: { type: "string" },
          releaseReference: { type: "string" },
          remarks: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    handleDispatchClearance,
  );

  // 6. Create a new customs declaration with deterministic tax calculations & DUA setup
  fastify.post(
    "/customs-declarations",
    {
      preHandler: [authMiddleware, requireRole(["CUSTOMS", "OPERATIONS"])],
      schema: {
        tags: ["Customs Declarations"],
        summary:
          "Create a customs declaration with automated duty calculation and compliance scoring",
        body: openApiObject({
          shipmentId: { type: "string" },
          brokerId: { type: "string" },
          hsCodeId: { type: "string" },
          hsCode: { type: "string" },
          type: { type: "string" },
          customsValue: { type: "number" },
          originCountry: { type: "string" },
          destinationCountry: { type: "string" },
          eoriNumber: { type: "string" },
          consigneeName: { type: "string" },
          exporterName: { type: "string" },
          grossWeightKg: { type: "number" },
          hasPreferentialOriginCert: { type: "boolean" },
          attachedDocumentTypes: { type: "array", items: { type: "string" } },
        }),
        response: {
          201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleCreateDeclaration,
  );

  // 7. Get Official DUA (Single Administrative Document) PDF
  fastify.get(
    "/customs-declarations/:id/pdf",
    {
      schema: {
        tags: ["Customs Declarations"],
        summary: "Download official Single Administrative Document (DUA) PDF",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    handleDeclarationPdf,
  );

  // 8. Get AEAT / EU Compliant DUA XML Export
  fastify.get(
    "/customs-declarations/:id/xml",
    {
      schema: {
        tags: ["Customs Declarations"],
        summary: "Export AEAT / EU UCC compliant DUA XML",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    handleDeclarationXml,
  );

  // 9. OCR Extraction Endpoint

  fastify.post(
    "/ocr/extract",
    { schema: OCR_EXTRACT_ROUTE_SCHEMA },
    handleOcrExtract,
  );
  fastify.post(
    "/customs/ocr/extract",
    { schema: OCR_EXTRACT_ROUTE_SCHEMA },
    handleOcrExtract,
  );

  // 10. Tripartite Cross-Check Endpoint

  fastify.post(
    "/ocr/cross-check",
    { schema: OCR_CROSS_CHECK_ROUTE_SCHEMA },
    handleOcrCrossCheck,
  );
  fastify.post(
    "/customs/ocr/cross-check",
    { schema: OCR_CROSS_CHECK_ROUTE_SCHEMA },
    handleOcrCrossCheck,
  );
};

export default customsRoutes;

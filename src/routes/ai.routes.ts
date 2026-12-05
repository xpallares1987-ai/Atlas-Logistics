/**
 * @file ai.routes.ts
 * @description Fastify routes for the Gemini-powered AI Logistics Copilot, FMC dispute drafting, 3D stowage audit, DCSA customs check, UCP 600 L/C audit, document extraction, executive briefings, and semantic protocol search.
 * @module @atlas/api/routes/ai
 */

import { FastifyInstance } from "fastify";
import { executiveBriefingSchema, semanticSearchSchema } from "./ai/schemas.js";
import {
  handleAiConfigStatus,
  handleAiClearCache,
  handleAiConfigureKey,
  handleAiAnalyzeDocument,
  handleAiChat,
  handleFmcDisputeDraft,
  handleStowageSafetyAudit,
} from "./ai/compliance-handlers.js";
import {
  handleDcsaCustomsCheck,
  handleUcp600LcAudit,
  handleAiExtractDocument,
} from "./ai/audit-handlers.js";
import { db } from "../db/index.js";
import * as schema from "../db/schema/index.js";
import { scopeToTenantShipments } from "../lib/tenancy/tenant-guard.js";
import { requireRole } from "../middleware/auth.js";
import {
  executeGeminiStructuredOnDemand,
  computeSemanticSimilarityOnDemand,
  SemanticSearchCandidate,
} from "../services/gemini.service.js";
import {
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  buildErrorResponses,
} from "./openapi.schemas.js";

const AI_TAG = ["AI Logistics Copilot"] as const;

export default async function aiRoutes(fastify: FastifyInstance) {
  /**
   * GET /api/ai/config-status
   * Returns current Google AI Studio Free Tier status, per-model quota counters, and cache stats.
   */
  fastify.get(
    "/config-status",
    {
      schema: {
        tags: [...AI_TAG],
        summary:
          "Inspect Gemini AI service quota counters, model readiness, and cache stats",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    handleAiConfigStatus,
  );

  /**
   * POST /api/ai/clear-cache
   * Purges the L1 in-memory Gemini response cache so operators can force fresh evaluations or reset cache stats.
   */
  fastify.post(
    "/clear-cache",
    {
      schema: {
        tags: [...AI_TAG],
        summary: "Purge the L1 in-memory Gemini AI response cache",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    handleAiClearCache,
  );

  /**
   * POST /api/ai/configure-key
   * Links the user's Google AI Studio API Key at runtime and optionally persists to local .env.local.
   */
  fastify.post(
    "/configure-key",
    {
      preHandler: [requireRole(["ADMIN"])],
      schema: {
        tags: [...AI_TAG],
        summary: "Bind a Google AI Studio Gemini API key at runtime",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleAiConfigureKey,
  );

  /**
   * POST /api/ai/analyze-document (Legacy Queue/Review Endpoint)
   */
  fastify.post(
    "/analyze-document",
    {
      schema: {
        tags: [...AI_TAG],
        summary:
          "Queue or execute on-demand AI analysis of a shipment document",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleAiAnalyzeDocument,
  );

  /**
   * POST /api/ai/chat
   * On-Demand Copilot query enriched with real SQLite context for the active shipment.
   */
  fastify.post(
    "/chat",
    {
      schema: {
        tags: [...AI_TAG],
        summary:
          "Query the AI Logistics Copilot enriched with live SQLite shipment context",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleAiChat,
  );

  /**
   * POST /api/ai/fmc-dispute-draft
   * On-Demand Legal Dispute Statement generator under FMC 46 CFR Part 541 using live SQLite invoice data
   * and L2 SQLite metadata persistence.
   */
  fastify.post(
    "/fmc-dispute-draft",
    {
      schema: {
        tags: [...AI_TAG],
        summary:
          "Generate an AI-assisted FMC 46 CFR Part 541 demurrage dispute draft",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleFmcDisputeDraft,
  );

  /**
   * POST /api/ai/stowage-safety-audit (Phase 2 — Flash-Lite Structured JSON + L2 SQLite Cache)
   * Audits 3D container stowage plan under IMO/ILO/UNECE CTU Code & IMDG segregation rules.
   */
  fastify.post(
    "/stowage-safety-audit",
    {
      schema: {
        tags: [...AI_TAG],
        summary:
          "Run AI safety compliance audit on a 3D container stowage plan",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleStowageSafetyAudit,
  );

  /**
   * POST /api/ai/dcsa-customs-check (Phase 2 — Flash-Lite Structured JSON + L2 SQLite Cache)
   * Pre-validates DCSA v3.0 Shipping Instructions, classifies HS/TARIC code, and checks EU CBAM / USMCA rules.
   */
  fastify.post(
    "/dcsa-customs-check",
    {
      schema: {
        tags: [...AI_TAG],
        summary:
          "Pre-validate DCSA v3.0 shipping instructions, HS/TARIC code, and CBAM/USMCA rules",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleDcsaCustomsCheck,
  );

  /**
   * POST /api/ai/ucp600-lc-audit (Phase 2 — Flash Structured JSON)
   * Audits Letter of Credit terms against shipment & Bill of Lading data under ICC UCP 600 rules.
   */
  fastify.post(
    "/ucp600-lc-audit",
    {
      schema: {
        tags: [...AI_TAG],
        summary:
          "Audit Letter of Credit terms against shipment documents under ICC UCP 600",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleUcp600LcAudit,
  );

  /**
   * POST /api/ai/extract-document (Phase 3 — Multimodal Document/Manifest Extractor + SQLite L2 Persistence)
   * Extracts structured shipping & billing fields from raw document text or base64 PDF/Image.
   */
  fastify.post(
    "/extract-document",
    {
      schema: {
        tags: [...AI_TAG],
        summary:
          "Extract structured commercial, shipping, and customs fields from multimodal documents",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleAiExtractDocument,
  );

  /**
   * POST /api/ai/executive-briefing (Phase 3 — 1-Click Control Tower Shift Briefing)
   * Consolidates live SQLite metrics across all 5 phases into a single executive briefing (cached 60 min).
   */
  fastify.post(
    "/executive-briefing",
    {
      schema: {
        tags: [...AI_TAG],
        summary:
          "Generate a Control Tower executive shift briefing across operational phases",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const { bypassCache } = executiveBriefingSchema.parse(
          request.body || {},
        );

        // The briefing only summarises the caller's own company's books.
        const shipmentsList = await db
          .select()
          .from(schema.shipments)
          .where(scopeToTenantShipments(schema.shipments.id))
          .limit(20);
        const demInvoices = await db
          .select()
          .from(schema.demurrageInvoices)
          .where(scopeToTenantShipments(schema.demurrageInvoices.shipmentId))
          .limit(20);
        const oceanBookings = await db
          .select()
          .from(schema.oceanBookingDetails)
          .where(scopeToTenantShipments(schema.oceanBookingDetails.shipmentId))
          .limit(20);
        const stowagePlans = await db
          .select()
          .from(schema.containerStowagePlans)
          .where(
            scopeToTenantShipments(schema.containerStowagePlans.shipmentId),
          )
          .limit(20);

        const totalDemurrageUsd = demInvoices.reduce(
          (acc, inv) => acc + (inv.totalInvoicedUsd || 0),
          0,
        );

        const fallbackData = {
          shiftHeadline: `Torre de Control Operativa: ${shipmentsList.length} expediciones activas y $${totalDemurrageUsd.toLocaleString()} USD en auditoría FMC D&D`,
          overallRiskLevel: "MODERATE",
          estimatedProtectedValueUsd:
            Math.round(totalDemurrageUsd * 0.45) || 750,
          topPriorities: [
            `Expedición canónica sh_demo_01 (BK-2026-67116 • MSC ISABELLA): Factura D&D por $${totalDemurrageUsd.toLocaleString()} USD con exención aplicable bajo 46 CFR § 541.6.`,
            `Bookings DCSA v3.0 (${oceanBookings.length} registros): Verificar cierre documental de Shipping Instructions y pesaje VGM antes del Cut-Off portuario.`,
            `Planes de Estiba 3D (${stowagePlans.length} contenedores): Certificación de estabilidad IMO/CTU completada para MSKU9284712.`,
          ],
          immediateActions: [
            "Presentar dossier de disputa FMC sobre contenedor MSKU9284712 para recuperar cargos durante inspección CBP.",
            "Confirmar emisión de Draft B/L en BookingManagementModule tras validación arancelaria HS/CBAM.",
            "Sincronizar órdenes de compra ERP y sellos de auditoría e-Firma antes del cierre de turno.",
          ],
        };

        const prompt = `Genera un Informe Ejecutivo de Turno (Executive Briefing) para el Director de Operaciones de Atlas Logistics basado en estos datos reales de SQLite:
- Expediciones activas: ${shipmentsList.length} (incluyendo sh_demo_01 / BK-2026-67116 en buque MSC ISABELLA)
- Facturas Demurrage & Detention: ${demInvoices.length} (Total facturado: $${totalDemurrageUsd} USD)
- Bookings Marítimos DCSA: ${oceanBookings.length}
- Planes de Estiba 3D: ${stowagePlans.length}
Devuelve JSON con: shiftHeadline (string), overallRiskLevel ("LOW"|"MODERATE"|"HIGH"), estimatedProtectedValueUsd (number), topPriorities (array de 3 strings), immediateActions (array de 3 strings).`;

        const result = await executeGeminiStructuredOnDemand(prompt, {
          model: "gemini-2.5-flash",
          cacheTtlSeconds: 3600,
          bypassCache,
          fallbackData,
        });

        return {
          success: true,
          briefing: result.data,
          source: result.source,
          model: result.model,
          cached: result.cached,
          latencyMs: result.latencyMs,
          quotaRemainingRpm: Math.max(
            0,
            result.quota.rpmLimit - result.quota.rpmUsed,
          ),
          quota: result.quota,
        };
      } catch (error: unknown) {
        return reply.code(400).send({
          error:
            error instanceof Error
              ? error.message
              : "Error generating executive briefing",
        });
      }
    },
  );

  /**
   * POST /api/ai/semantic-protocol-search (Phase 4 — Free `text-embedding-004` Semantic Search)
   * Ranks resolution protocols & regulatory clauses using `text-embedding-004` without consuming Flash RPM!
   */
  fastify.post(
    "/semantic-protocol-search",
    {
      schema: {
        tags: [...AI_TAG],
        summary:
          "Rank regulatory clauses and resolution protocols by semantic embedding similarity",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const { query, candidates, topK } = semanticSearchSchema.parse(
          request.body || {},
        );

        const defaultProtocols: SemanticSearchCandidate[] = [
          {
            id: "proto-fmc-541",
            title:
              "Exención de Demoras por Inspección Aduanera (FMC 46 CFR § 541.6)",
            category: "CUSTOMS",
            text: "Suspensión formal del reloj de Free Time (Clock-Stop) cuando el contenedor MSKU9284712 permanece retenido por inspección física CBP/Aduana o cierre de puertas de terminal ajeno al consignatario.",
          },
          {
            id: "proto-cold-chain",
            title: "Protocolo de Excursión Térmica Reefer (ATP / GDP Pharma)",
            category: "SLA_RISK",
            text: "Ante desviación de temperatura > ±2.0°C en telemetría IoT Reefer, activar pre-enfriamiento de emergencia, descargar registro termográfico datalogger y notificar a aseguradora de carga.",
          },
          {
            id: "proto-dcsa-vgm",
            title:
              "Rectificación de Discrepancia VGM SOLAS y Draft B/L (DCSA v3.0)",
            category: "DOCUMENTATION",
            text: "Cuando el peso bruto verificado (VGM) difiere en más de ±500 kg respecto al booking marítimo, emitir enmienda de Shipping Instructions antes del VGM Cut-Off para evitar rolado de buque.",
          },
          {
            id: "proto-drayage-port",
            title:
              "Reasignación de Ventana Gate-In / Acarreo Portuario (Drayage)",
            category: "DELAY",
            text: "Congestión severa en acceso a terminal portuaria. Reprogramar cita de transportista en sistema de citas de terminal y documentar captura de pantalla para defensa ante cargos de detención.",
          },
          {
            id: "proto-ucp600-bl",
            title:
              "Subsanación de Discrepancias en Carta de Crédito (ICC UCP 600 Art. 20)",
            category: "DOCUMENTATION",
            text: "Verificación de mención 'Clean On Board', nombre exacto del buque MSC ISABELLA y endoso bancario en el conocimiento de embarque antes de presentación documental.",
          },
        ];

        const pool =
          candidates && candidates.length > 0 ? candidates : defaultProtocols;

        const searchRes = await computeSemanticSimilarityOnDemand(
          query,
          pool,
          topK,
        );

        return {
          success: true,
          query,
          results: searchRes.results,
          source: searchRes.source,
          model: searchRes.model,
          latencyMs: searchRes.latencyMs,
          quotaRemainingRpm: Math.max(
            0,
            searchRes.quota.rpmLimit - searchRes.quota.rpmUsed,
          ),
          quota: searchRes.quota,
        };
      } catch (error: unknown) {
        return reply.code(400).send({
          error:
            error instanceof Error
              ? error.message
              : "Error executing semantic protocol search",
        });
      }
    },
  );
}

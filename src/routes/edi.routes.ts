/**
 * @file edi.routes.ts
 * @description Operational route handlers for Electronic Data Interchange (EDI) processing, parsing, outbound generation, and interchange audit ledger.
 * @module @atlas/routes/edi
 * @see {@link docs/superpowers/plans/2026-11-15-issue-9-strict-eslint-restoration-routes.md}
 */

import { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import { refuseTenantBoundCaller } from "../lib/tenancy/operator-only.js";
import { authMiddleware, requireRole } from "../middleware/auth.js";
import {
  verifyEdiWebhook,
  EdiWebhookRejection,
} from "../lib/edi-webhook-signature.js";
import { EdiDispatcherService } from "../services/edi/index.js";
import {
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  buildErrorResponses,
  buildParamSchema,
  openApiObject,
} from "./openapi.schemas.js";

import {
  handleEdiInbound,
  handleEdiParse,
  handleEdiGenerate,
  handleDispatchCustomsRelease,
  handleDispatchShippingInstructions,
  handleEdiSamples,
} from "./edi/inbound-handlers.js";
import {
  handleDesadvParse,
  handleDesadvGenerate,
  handleDesadvIngest,
  handleIftstaGenerate,
  handleContrlGenerate,
  handleEdifactCatalog,
  handleUncefactCatalog,
  handleUncefactGenerateCii,
  handleUncefactGenerateMmtRdm,
} from "./edi/catalog-handlers.js";
import { type DesadvGenerateQuery } from "./edi/types.js";

const EDI_TAG = ["EDI & UN/EDIFACT Gateway"] as const;

// ============================================================================
// SCHEMAS & TYPE DEFINITIONS
// ============================================================================

const EDI_REJECTION_MESSAGES: Record<EdiWebhookRejection, string> = {
  missing_secret: "EDI webhook signing is not configured on this server",
  missing_timestamp: "Missing x-edi-timestamp header",
  invalid_timestamp: "x-edi-timestamp must be a Unix time in seconds",
  timestamp_out_of_window:
    "x-edi-timestamp is outside the accepted window; check the sender clock",
  invalid_signature: "Invalid EDI HMAC signature",
  replayed: "This signed EDI request was already received",
  replay_store_unavailable:
    "EDI replay protection is temporarily unavailable; retry with a new signature",
};

/**
 * Inbound EDI is reachable without a session (carriers post to it), so it must
 * prove origin: either an authenticated internal user (Bearer JWT / session
 * cookie), or a signed webhook. Signed webhooks send `x-edi-timestamp` (Unix
 * seconds) and `x-edi-signature`, the HMAC-SHA256 of `<timestamp>.<rawPayload>`
 * keyed with EDI_WEBHOOK_SECRET (hex, optionally prefixed with `sha256=`).
 * Each signed request is accepted once across all replicas, within a 5-minute
 * window (ADR 0073).
 */
async function requireEdiInboundAuth(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<FastifyReply | void> {
  const signature = request.headers["x-edi-signature"];
  if (signature !== undefined) {
    const verdict = await verifyEdiWebhook({
      rawPayload: (request.body as { rawPayload?: unknown } | undefined)
        ?.rawPayload,
      signatureHeader: signature,
      timestampHeader: request.headers["x-edi-timestamp"],
    });
    if (verdict.ok) return;
    const status =
      verdict.reason === "replayed"
        ? 409
        : verdict.reason === "replay_store_unavailable"
          ? 503
          : 401;
    return reply.code(status).send({
      success: false,
      error: EDI_REJECTION_MESSAGES[verdict.reason],
      code: verdict.reason,
    });
  }
  return authMiddleware(request, reply);
}

// ============================================================================
// ROUTE PLUGIN
// ============================================================================

export const ediRoutes: FastifyPluginAsync = async (fastify) => {
  /**
   * Process inbound carrier EDI message (AS2, SFTP, Webhook)
   */
  fastify.post(
    "/inbound",
    {
      preHandler: [requireEdiInboundAuth],
      schema: {
        tags: [...EDI_TAG],
        summary:
          "Process an inbound UN/EDIFACT or ANSI X12 carrier interchange",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 409, 500, 503]),
        },
      },
    },
    handleEdiInbound,
  );

  /**
   * Interactive parser endpoint for UI workbench (returns AST & decomposed segments)
   */
  fastify.post(
    "/parse",
    {
      schema: {
        tags: [...EDI_TAG],
        summary:
          "Tokenize and parse raw EDIFACT or ANSI X12 payloads into structured AST",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleEdiParse,
  );

  /**
   * Generate outbound EDI instruction (IFTMIN or ANSI X12 204)
   */
  fastify.post(
    "/generate",
    {
      schema: {
        tags: [...EDI_TAG],
        summary:
          "Generate an outbound EDIFACT (IFTMIN/IFTSTA) or ANSI X12 (204/304/310/315) message",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleEdiGenerate,
  );

  /**
   * Dispatch Carrier Customs Release Status (ANSI X12 315 / UN/EDIFACT IFTSTA)
   */
  fastify.post(
    "/shipments/:shipmentId/dispatch-customs-release",
    {
      schema: {
        tags: [...EDI_TAG],
        summary:
          "Dispatch carrier customs release EDI status (ANSI X12 315 / EDIFACT IFTSTA)",
        params: buildParamSchema("shipmentId", "Target shipment identifier."),
        response: {
          201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    handleDispatchCustomsRelease,
  );

  /**
   * Dispatch Shipping Instructions (ANSI X12 304 / UN/EDIFACT IFTMIN) with SOLAS VGM
   */
  fastify.post(
    "/shipments/:shipmentId/dispatch-shipping-instructions",
    {
      schema: {
        tags: [...EDI_TAG],
        summary:
          "Dispatch ocean Shipping Instructions EDI (X12 304 / IFTMIN) with SOLAS VGM",
        params: buildParamSchema("shipmentId", "Target shipment identifier."),
        response: {
          201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    handleDispatchShippingInstructions,
  );

  /**
   * Retrieve historical audit ledger of interchanges
   */
  fastify.get(
    "/interchanges",
    {
      schema: {
        tags: [...EDI_TAG],
        summary:
          "List historical inbound and outbound EDI interchange audit logs",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (_request, reply) => {
      try {
        if (refuseTenantBoundCaller(reply, "EDI interchanges")) return reply;
        const interchanges = await EdiDispatcherService.listInterchanges(
          100,
          0,
        );
        return reply.send({
          success: true,
          data: interchanges,
        });
      } catch (err: unknown) {
        const message =
          err instanceof Error
            ? err.message
            : "Failed to query EDI interchanges";
        return reply.status(500).send({
          success: false,
          error: message,
        });
      }
    },
  );

  /**
   * Retrieve configured trading partners
   */
  fastify.get(
    "/partners",
    {
      // Trading partner endpoints and AS2/SFTP profiles are integration
      // configuration: operations and management only, not sales.
      preHandler: [requireRole(["ADMIN", "MANAGER", "OPERATIONS"])],
      schema: {
        tags: [...EDI_TAG],
        summary: "List configured EDI trading partners and AS2/SFTP profiles",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (_request, reply) => {
      try {
        if (refuseTenantBoundCaller(reply, "EDI trading partners"))
          return reply;
        const partners = await EdiDispatcherService.listPartners();
        return reply.send({
          success: true,
          data: partners,
        });
      } catch (err: unknown) {
        const message =
          err instanceof Error ? err.message : "Failed to query EDI partners";
        return reply.status(500).send({
          success: false,
          error: message,
        });
      }
    },
  );

  /**
   * Curated ready-to-test sample EDI messages for 1-click execution in UI
   */
  fastify.get(
    "/samples",
    {
      schema: {
        tags: [...EDI_TAG],
        summary:
          "Retrieve curated sample EDIFACT and ANSI X12 messages for workbench testing",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    handleEdiSamples,
  );

  // ==========================================================================
  // UN/EDIFACT D96A DESADV & IFTSTA Gateway Endpoints
  // ==========================================================================

  /**
   * Parse EDIFACT DESADV message into structured JSON DespatchAdvice
   */
  fastify.post(
    "/desadv/parse",
    {
      schema: {
        tags: [...EDI_TAG],
        summary: "Parse a UN/EDIFACT D96A DESADV Despatch Advice message",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleDesadvParse,
  );

  /**
   * Generate EDIFACT D96A DESADV message text from JSON structure
   */
  fastify.post<{ Querystring: DesadvGenerateQuery }>(
    "/desadv/generate",
    {
      schema: {
        tags: [...EDI_TAG],
        summary:
          "Generate a UN/EDIFACT D96A DESADV Despatch Advice transmission",
        querystring: openApiObject({
          senderId: { type: "string" },
          receiverId: { type: "string" },
        }),
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleDesadvGenerate,
  );

  /**
   * Ingest DESADV with transactional outbox event emission
   */
  fastify.post(
    "/desadv/ingest",
    {
      schema: {
        tags: [...EDI_TAG],
        summary:
          "Ingest a UN/EDIFACT DESADV message with transactional outbox emission",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleDesadvIngest,
  );

  /**
   * Generate EDIFACT D96A IFTSTA status message
   */
  fastify.post(
    "/iftsta/generate",
    {
      schema: {
        tags: [...EDI_TAG],
        summary:
          "Generate a UN/EDIFACT D96A IFTSTA multimodal transport status message",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleIftstaGenerate,
  );

  /**
   * Generate technical ACK CONTRL
   */
  fastify.post(
    "/contrl/generate",
    {
      schema: {
        tags: [...EDI_TAG],
        summary:
          "Generate a UN/EDIFACT CONTRL technical syntax acknowledgement",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    handleContrlGenerate,
  );

  // ==========================================================================
  // UN/EDIFACT & UN/CEFACT XML MASTER CATALOGS + LIVE XML GENERATORS
  // ==========================================================================

  /**
   * GET /api/edi/edifact-catalog — Browse official UN/EDIFACT message directory (~212 codes)
   */
  fastify.get<{
    Querystring: {
      domain?: string;
      isLogisticsCore?: string;
      entityType?: string;
      q?: string;
    };
  }>(
    "/edifact-catalog",
    {
      schema: {
        tags: [...EDI_TAG],
        summary:
          "Browse official UN/EDIFACT message directory catalog with domain filters",
        querystring: openApiObject({
          domain: { type: "string" },
          isLogisticsCore: { type: "string" },
          entityType: { type: "string" },
          q: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    handleEdifactCatalog,
  );

  /**
   * GET /api/edi/uncefact-catalog — Browse official UN/CEFACT XML Schemas registry
   */
  fastify.get(
    "/uncefact-catalog",
    {
      schema: {
        tags: [...EDI_TAG],
        summary: "Browse official UN/CEFACT XML schema registry catalog",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    handleUncefactCatalog,
  );

  /**
   * POST /api/edi/uncefact/generate/cii — Generate UN/CEFACT Cross Industry Invoice (CII D23B) XML
   */
  fastify.post<{ Body: { invoiceId?: string } }>(
    "/uncefact/generate/cii",
    {
      schema: {
        tags: [...EDI_TAG],
        summary:
          "Generate a UN/CEFACT Cross Industry Invoice (CII D23B) XML payload",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    handleUncefactGenerateCii,
  );

  /**
   * POST /api/edi/uncefact/generate/mmt-rdm — Generate UN/CEFACT MMT-RDM Consignment XML
   */
  fastify.post<{ Body: { shipmentId?: string } }>(
    "/uncefact/generate/mmt-rdm",
    {
      schema: {
        tags: [...EDI_TAG],
        summary:
          "Generate a UN/CEFACT MMT-RDM Multimodal Consignment XML payload",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    handleUncefactGenerateMmtRdm,
  );
};

export default ediRoutes;

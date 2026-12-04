/**
 * @file freight-matching.routes.ts
 * @description Fastify OpenAPI REST routes for Freight Invoice OCR Extractions and 3-Way Match Reconciliations.
 * @module @atlas/routes/financial/freight-matching
 * @see {@link docs/adr/0045-freight-invoice-ocr-extraction-and-3way-match-reconciler.md}
 */

import { refuseTenantBoundCaller } from "../../lib/tenancy/operator-only.js";
import { FastifyInstance, FastifyPluginAsync } from "fastify";
import { threeWayMatchService } from "../../services/financial/three-way-match.service.js";
import {
  OPENAPI_RESULT_ENVELOPE_SCHEMA,
  buildErrorResponses,
} from "../openapi.schemas.js";

export const freightMatchingRoutes: FastifyPluginAsync = async (
  app: FastifyInstance,
) => {
  // Three-way matching reconciles carrier invoices the operator pays, so it is
  // operator-only: tenant-bound callers are refused.
  app.addHook("preHandler", async (_request, reply) => {
    if (refuseTenantBoundCaller(reply, "Freight invoice matching"))
      return reply;
  });

  // 1. List All Freight Extractions
  app.get(
    "/extractions",
    {
      schema: {
        summary: "List all freight invoice OCR extractions with status",
        tags: ["Financial & Settlement"],
        response: {
          200: OPENAPI_RESULT_ENVELOPE_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const list = await threeWayMatchService.listExtractions();
        return reply.send({ data: list });
      } catch (err: unknown) {
        request.log.error(err, "Failed to list freight extractions");
        return reply.status(500).send({
          statusCode: 500,
          error: "Internal Server Error",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    },
  );

  // 2. Get Single Extraction Details with Lines and 3-Way Match Audit
  app.get<{ Params: { id: string } }>(
    "/extractions/:id",
    {
      schema: {
        summary:
          "Get freight extraction details by ID with itemized lines and audit",
        tags: ["Financial & Settlement"],
        response: {
          200: OPENAPI_RESULT_ENVELOPE_SCHEMA,
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const item = await threeWayMatchService.getExtractionById(
          request.params.id,
        );
        if (!item) {
          return reply.status(404).send({
            statusCode: 404,
            error: "Not Found",
            message: `Freight extraction '${request.params.id}' not found.`,
          });
        }
        return reply.send({ data: item });
      } catch (err: unknown) {
        request.log.error(err, "Failed to get freight extraction");
        return reply.status(500).send({
          statusCode: 500,
          error: "Internal Server Error",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    },
  );

  // 3. Ingest and Parse Raw Freight Invoice Text
  app.post<{
    Body: {
      rawText: string;
      carrierAddressId?: string;
      shipmentReference?: string;
    };
  }>(
    "/extractions/parse",
    {
      schema: {
        summary:
          "Parse unstructured invoice text, normalize charges, and extract lines",
        tags: ["Financial & Settlement"],
        response: {
          201: OPENAPI_RESULT_ENVELOPE_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        if (!request.body.rawText || request.body.rawText.trim().length === 0) {
          return reply.status(400).send({
            statusCode: 400,
            error: "Bad Request",
            message: "Missing required rawText field.",
          });
        }

        const result = await threeWayMatchService.parseAndIngestInvoiceText(
          request.body.rawText,
          {
            carrierAddressId: request.body.carrierAddressId,
            shipmentReference: request.body.shipmentReference,
          },
        );

        return reply.status(201).send({ data: result });
      } catch (err: unknown) {
        request.log.error(err, "Failed to parse invoice text");
        return reply.status(500).send({
          statusCode: 500,
          error: "Internal Server Error",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    },
  );

  // 4. Run 3-Way Match Reconciliation
  app.post<{
    Params: { id: string };
    Body?: { toleranceThresholdEur?: number };
  }>(
    "/extractions/:id/reconcile",
    {
      schema: {
        summary:
          "Reconcile extracted invoice lines against operational quote and demurrage",
        tags: ["Financial & Settlement"],
        response: {
          200: OPENAPI_RESULT_ENVELOPE_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const result = await threeWayMatchService.reconcileInvoice(
          request.params.id,
          request.body?.toleranceThresholdEur ?? 25.0,
        );

        return reply.send({
          message: "3-Way Match reconciliation computed successfully",
          data: result,
        });
      } catch (err: unknown) {
        request.log.error(err, "Failed to reconcile invoice");
        return reply.status(400).send({
          statusCode: 400,
          error: "Bad Request",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    },
  );
};

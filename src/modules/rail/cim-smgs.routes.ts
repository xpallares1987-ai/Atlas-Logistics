/**
 * @file cim-smgs.routes.ts
 * @description Fastify routes for Cross-Border Rail CIM/SMGS Consignment & Transit Engine (ADR 0071).
 * @module @atlas/modules/rail/cim-smgs
 * @see {@link docs/adr/0071-autonomous-cross-border-rail-cim-smgs-engine.md}
 */

import { FastifyInstance, FastifyPluginAsync } from "fastify";
import {
  CrossBorderRailCimSmgsEngine,
  INTERCHANGE_STATIONS,
  type CimSmgsConsignmentRequest,
} from "../../scm/engines/cross-border-rail-cim-smgs.engine.js";
import {
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  buildErrorResponses,
} from "../../routes/openapi.schemas.js";

const engine = new CrossBorderRailCimSmgsEngine();

export const cimSmgsRoutes: FastifyPluginAsync = async (
  app: FastifyInstance,
) => {
  /**
   * GET /api/v1/rail/cim-smgs/interchange-stations
   * Returns list of recognized border interchange stations and technical specifications.
   */
  app.get(
    "/interchange-stations",
    {
      schema: {
        tags: ["Rail CIM-SMGS Consignment"],
        summary:
          "Returns list of border interchange stations and track gauge parameters",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (_request, reply) => {
      return reply.code(200).send({
        interchanges: Object.values(INTERCHANGE_STATIONS),
      });
    },
  );

  /**
   * POST /api/v1/rail/cim-smgs/generate-consignment
   * Generates unified CIT/OSJD CIM/SMGS Common Consignment Note.
   */
  app.post<{ Body: CimSmgsConsignmentRequest }>(
    "/generate-consignment",
    {
      schema: {
        tags: ["Rail CIM-SMGS Consignment"],
        summary: "Generates unified CIT/OSJD CIM/SMGS Common Consignment Note",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      const payload = request.body;

      if (
        !payload ||
        !payload.consignmentId ||
        !payload.interchangeCode ||
        !Array.isArray(payload.wagons)
      ) {
        return reply.code(400).send({
          error:
            "Missing required fields: consignmentId, interchangeCode, wagons (array)",
        });
      }

      try {
        const note = engine.generateCimSmgsConsignment(payload);
        return reply.code(200).send(note);
      } catch (err) {
        return reply.code(400).send({
          error:
            err instanceof Error
              ? err.message
              : "Consignment generation failed",
        });
      }
    },
  );

  /**
   * POST /api/v1/rail/cim-smgs/convert-to-ncts
   * Synthesizes NCTS Phase 5 simplified rail transit declaration (IE015).
   */
  app.post<{
    Body: {
      consignmentRequest: CimSmgsConsignmentRequest;
      declarationType?: "T1" | "T2";
    };
  }>(
    "/convert-to-ncts",
    {
      schema: {
        tags: ["Rail CIM-SMGS Consignment"],
        summary:
          "Synthesizes NCTS Phase 5 electronic rail transit declaration (IE015)",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      const { consignmentRequest, declarationType } = request.body || {};

      if (!consignmentRequest) {
        return reply.code(400).send({
          error: "Missing required field: consignmentRequest",
        });
      }

      try {
        const note = engine.generateCimSmgsConsignment(consignmentRequest);
        const ncts = engine.convertToNctsPhase5(note, declarationType ?? "T1");
        return reply.code(200).send(ncts);
      } catch (err) {
        return reply.code(400).send({
          error: err instanceof Error ? err.message : "NCTS conversion failed",
        });
      }
    },
  );
};

export default cimSmgsRoutes;

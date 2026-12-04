/**
 * @file rail-gauge-axle.routes.ts
 * @description Fastify routes for Cross-Border Rail Wheelset Gauge-Changing & Axle Load Dispatch Engine.
 * Endpoints for train formation auditing, axle-load verification against EN 15528 line categories,
 * and autonomous border gauge transition dispatch.
 * @module @atlas/modules/rail/rail-gauge-axle
 * @see {@link docs/adr/0064-autonomous-cross-border-rail-wheelset-gauge-changing-and-axle-load-engine.md}
 */

import { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import {
  dispatchCrossBorderTrain,
  TrainDispatchManifest,
  EN_15528_LINE_CATEGORIES,
  BORDER_FACILITIES,
} from "../../scm/engines/rail-gauge-axle-load.engine.js";
import {
  OPENAPI_RESULT_ENVELOPE_SCHEMA,
  buildErrorResponses,
} from "../../routes/openapi.schemas.js";
import { engineEvaluationService } from "../../services/engine-evaluation.service.js";

type PersistedTrainDispatchBody = TrainDispatchManifest & {
  shipmentId?: string;
  dryRun?: boolean;
};

export default async function railGaugeAxleRoutes(
  fastify: FastifyInstance,
): Promise<void> {
  /**
   * GET /api/rail/gauge-axle/corridors
   * Returns EN 15528 railway line categories and border transition facility specifications.
   */
  fastify.get(
    "/corridors",
    {
      schema: {
        summary: "List EN 15528 line categories and gauge-change facilities",
        description:
          "Returns statutory EN 15528 line categories and cross-border gauge changing facility specifications.",
        tags: ["Rail", "Axle Load", "Gauge Change", "Intermodal"],
        response: {
          200: OPENAPI_RESULT_ENVELOPE_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    async (_request: FastifyRequest, reply: FastifyReply) => {
      return reply.code(200).send({
        success: true,
        data: {
          lineCategories: EN_15528_LINE_CATEGORIES,
          borderFacilities: BORDER_FACILITIES,
        },
      });
    },
  );

  /**
   * POST /api/rail/gauge-axle/dispatch-train
   * Audits train formation axle loads, validates route line category, and resolves border transition mode.
   */
  fastify.post(
    "/dispatch-train",
    {
      schema: {
        summary: "Audit axle loads and dispatch a cross-border train",
        description:
          "Audits a freight train formation for axle load compliance and dispatches border gauge transition.",
        tags: ["Rail", "Dispatch", "Intermodal"],
        response: {
          200: OPENAPI_RESULT_ENVELOPE_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    async (
      request: FastifyRequest<{ Body: PersistedTrainDispatchBody }>,
      reply: FastifyReply,
    ) => {
      const {
        shipmentId,
        dryRun,
        trainNumber,
        governingLineCategory,
        borderFacility,
        wagons,
        originGauge,
        destinationGauge,
      } = request.body;

      if (
        !trainNumber ||
        !governingLineCategory ||
        !borderFacility ||
        !wagons ||
        !Array.isArray(wagons) ||
        wagons.length === 0
      ) {
        return reply.code(400).send({
          success: false,
          error:
            "Missing mandatory fields: trainNumber, governingLineCategory, borderFacility, and non-empty wagons array.",
        });
      }

      if (!originGauge || !destinationGauge) {
        return reply.code(400).send({
          success: false,
          error: "Missing originGauge or destinationGauge specification.",
        });
      }

      const result = dispatchCrossBorderTrain(request.body);
      const persistence = await engineEvaluationService.tryRecordEvaluation({
        shipmentId,
        dryRun,
        engineDomain: "RAIL_GAUGE_AXLE",
        engineAction: "dispatch-train",
        referenceCode: trainNumber,
        status: "EVALUATED",
        publishOutboxEvent: true,
        inputPayload: request.body as unknown as Record<string, unknown>,
        resultPayload: result as unknown as Record<string, unknown>,
      });
      return reply.code(200).send({
        success: true,
        data: result,
        _persistence: persistence,
      });
    },
  );
}

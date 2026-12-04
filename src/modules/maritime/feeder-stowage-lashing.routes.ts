/**
 * @file feeder-stowage-lashing.routes.ts
 * @description Fastify routes for Feeder Vessel Container Stowage & Stack Lashing Force Calculator.
 * Endpoints for container stack structural audit (IMO CSS Code / DNV rules) and vessel feeder benchmark profiles.
 * @module @atlas/modules/maritime/feeder-stowage-lashing
 * @see {@link docs/adr/0065-autonomous-feeder-vessel-container-stowage-and-lashing-engine.md}
 */

import { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import {
  auditContainerStackStowage,
  FeederVesselDynamics,
  StackConfiguration,
  MAX_CORNER_POST_COMPRESSION_KN,
  MAX_TRANSVERSE_RACKING_KN,
  MAX_LASHING_ROD_TENSION_KN,
  MIN_STATUTORY_SAFETY_FACTOR,
} from "../../scm/engines/feeder-stowage-lashing.engine.js";
import {
  OPENAPI_RESULT_ENVELOPE_SCHEMA,
  buildErrorResponses,
} from "../../routes/openapi.schemas.js";
import { engineEvaluationService } from "../../services/engine-evaluation.service.js";

interface AuditStackBody {
  shipmentId?: string;
  dryRun?: boolean;
  dynamics: FeederVesselDynamics;
  stack: StackConfiguration;
}

export const FEEDER_VESSEL_PROFILES: FeederVesselDynamics[] = [
  {
    vesselId: "FEEDER-1000",
    vesselName: "Atlas Atlantic Feeder (1,000 TEU)",
    lengthBetweenPerpendicularsMeters: 140.0,
    beamMeters: 23.5,
    serviceSpeedKnots: 16.0,
    metacentricHeightGmMeters: 1.85,
  },
  {
    vesselId: "FEEDER-1800",
    vesselName: "Atlas Mediterranean Feeder (1,800 TEU)",
    lengthBetweenPerpendicularsMeters: 172.0,
    beamMeters: 28.0,
    serviceSpeedKnots: 18.5,
    metacentricHeightGmMeters: 2.1,
  },
  {
    vesselId: "FEEDER-2500",
    vesselName: "Atlas Baltic Express (2,500 TEU)",
    lengthBetweenPerpendicularsMeters: 208.0,
    beamMeters: 30.2,
    serviceSpeedKnots: 19.5,
    metacentricHeightGmMeters: 2.45,
  },
];

export default async function feederStowageLashingRoutes(
  fastify: FastifyInstance,
): Promise<void> {
  /**
   * GET /api/maritime/feeder-stowage/vessel-profiles
   * Returns standard feeder vessel dynamics and statutory structural limits.
   */
  fastify.get(
    "/vessel-profiles",
    {
      schema: {
        summary: "List feeder vessel profiles and structural limits",
        description:
          "Returns standard feeder vessel dynamics and statutory structural limits (ISO 1496-1 / IMO CSS Code).",
        tags: ["Maritime", "Stowage", "Lashing", "Feeder"],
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
          profiles: FEEDER_VESSEL_PROFILES,
          statutoryLimits: {
            maxCornerPostCompressionKn: MAX_CORNER_POST_COMPRESSION_KN,
            maxTransverseRackingKn: MAX_TRANSVERSE_RACKING_KN,
            maxLashingRodTensionKn: MAX_LASHING_ROD_TENSION_KN,
            minStatutorySafetyFactor: MIN_STATUTORY_SAFETY_FACTOR,
          },
        },
      });
    },
  );

  /**
   * POST /api/maritime/feeder-stowage/audit-stack
   * Evaluates on-deck container stack structural forces, corner compression, racking, and lashing tensions.
   */
  fastify.post(
    "/audit-stack",
    {
      schema: {
        summary: "Audit on-deck container stack forces",
        description:
          "Audits on-deck container stack structural forces against IMO CSS Code Annex 13 and DNV rules.",
        tags: ["Maritime", "Stowage", "Lashing", "Audit"],
        response: {
          200: OPENAPI_RESULT_ENVELOPE_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    async (
      request: FastifyRequest<{ Body: AuditStackBody }>,
      reply: FastifyReply,
    ) => {
      const { shipmentId, dryRun, dynamics, stack } = request.body;

      if (
        !dynamics ||
        !stack ||
        !stack.containers ||
        !Array.isArray(stack.containers) ||
        stack.containers.length === 0
      ) {
        return reply.code(400).send({
          success: false,
          error:
            "Missing required payload: dynamics object and non-empty stack.containers array.",
        });
      }

      const result = auditContainerStackStowage(dynamics, stack);
      const persistence = await engineEvaluationService.tryRecordEvaluation({
        shipmentId,
        dryRun,
        engineDomain: "FEEDER_STOWAGE",
        engineAction: "audit-stack",
        referenceCode: `${dynamics.vesselId}:${stack.bayRowId}`,
        status: "EVALUATED",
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

/**
 * @file marine-pollutant-spill.routes.ts
 * @description Fastify routes for Dangerous Goods Marine Pollutant (MARPOL Annex III / IMDG) Spill Response.
 * Endpoints for emergency triage, EmS/MFAG protocol lookup, and official IMO POLREP emergency packet compilation.
 * @module @atlas/modules/dangerous-goods/marine-pollutant-spill
 * @see {@link docs/adr/0066-autonomous-dangerous-goods-marine-pollutant-spill-engine.md}
 */

import { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import {
  triageSpillIncident,
  generateImoPolrepPacket,
  SpillIncidentReport,
  DG_SUBSTANCE_REGISTRY,
  MARPOL_PSSA_ZONES,
} from "../../scm/engines/marine-pollutant-spill-response.engine.js";
import {
  OPENAPI_RESULT_ENVELOPE_SCHEMA,
  buildErrorResponses,
} from "../../routes/openapi.schemas.js";
import { engineEvaluationService } from "../../services/engine-evaluation.service.js";

type PersistedSpillIncidentBody = SpillIncidentReport & {
  shipmentId?: string;
  dryRun?: boolean;
};

export default async function marinePollutantSpillRoutes(
  fastify: FastifyInstance,
): Promise<void> {
  /**
   * GET /api/dangerous-goods/spill-response/catalog
   * Returns IMDG Marine Pollutant substance catalog and protected PSSA zones.
   */
  fastify.get(
    "/catalog",
    {
      schema: {
        summary: "List marine pollutant registry and MARPOL PSSA zones",
        description:
          "Returns IMDG dangerous goods marine pollutant registry and MARPOL PSSA geofenced areas.",
        tags: ["Dangerous Goods", "IMDG", "MARPOL", "Spill Response"],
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
          substances: DG_SUBSTANCE_REGISTRY,
          pssaZones: MARPOL_PSSA_ZONES,
        },
      });
    },
  );

  /**
   * POST /api/dangerous-goods/spill-response/triage
   * Evaluates dangerous goods leak/spill, resolves EmS fire/spill schedules, and calculates exclusion radius.
   */
  fastify.post(
    "/triage",
    {
      schema: {
        summary: "Triage a dangerous goods spill incident",
        description:
          "Performs tactical emergency triage on a dangerous goods or marine pollutant leak incident.",
        tags: ["Dangerous Goods", "IMDG", "Triage"],
        response: {
          200: OPENAPI_RESULT_ENVELOPE_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    async (
      request: FastifyRequest<{ Body: PersistedSpillIncidentBody }>,
      reply: FastifyReply,
    ) => {
      const {
        shipmentId,
        dryRun,
        incidentId,
        vesselImo,
        unNumber,
        containerId,
        vesselLatitude,
        vesselLongitude,
      } = request.body;

      if (
        !incidentId ||
        !vesselImo ||
        !unNumber ||
        !containerId ||
        vesselLatitude === undefined ||
        vesselLongitude === undefined
      ) {
        return reply.code(400).send({
          success: false,
          error:
            "Missing mandatory fields: incidentId, vesselImo, unNumber, containerId, vesselLatitude, or vesselLongitude.",
        });
      }

      const result = triageSpillIncident(request.body);
      const persistence = await engineEvaluationService.tryRecordEvaluation({
        shipmentId,
        dryRun,
        engineDomain: "MARINE_POLLUTANT_SPILL",
        engineAction: "triage",
        referenceCode: incidentId,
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

  /**
   * POST /api/dangerous-goods/spill-response/dispatch-polrep
   * Generates and commits a standardized IMO POLREP broadcast packet.
   */
  fastify.post(
    "/dispatch-polrep",
    {
      schema: {
        summary: "Generate an IMO POLREP emergency packet",
        description:
          "Generates an official IMO POLREP emergency broadcast packet with cryptographic seal.",
        tags: ["Dangerous Goods", "POLREP", "Emergency"],
        response: {
          200: OPENAPI_RESULT_ENVELOPE_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    async (
      request: FastifyRequest<{ Body: PersistedSpillIncidentBody }>,
      reply: FastifyReply,
    ) => {
      const {
        shipmentId,
        dryRun,
        incidentId,
        vesselImo,
        unNumber,
        containerId,
      } = request.body;

      if (!incidentId || !vesselImo || !unNumber || !containerId) {
        return reply.code(400).send({
          success: false,
          error: "Missing mandatory fields for IMO POLREP dispatch.",
        });
      }

      const triage = triageSpillIncident(request.body);
      const polrep = generateImoPolrepPacket(request.body, triage);
      const persistence = await engineEvaluationService.tryRecordEvaluation({
        shipmentId,
        dryRun,
        engineDomain: "MARINE_POLLUTANT_SPILL",
        engineAction: "dispatch-polrep",
        referenceCode: incidentId,
        status: "FILED",
        publishOutboxEvent: true,
        inputPayload: request.body as unknown as Record<string, unknown>,
        resultPayload: {
          polrep,
          triageSummary: triage,
        } as unknown as Record<string, unknown>,
      });

      return reply.code(200).send({
        success: true,
        polrep,
        triageSummary: triage,
        _persistence: persistence,
      });
    },
  );
}

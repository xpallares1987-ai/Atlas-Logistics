/**
 * @file port-call-jit.routes.ts
 * @description Fastify routes for Port Call Optimization & Just-In-Time (JIT) Vessel Arrival Engine.
 * Endpoints for voyage JIT speed optimization, DCSA Port Call 2.0 milestone verification, and maritime constants.
 * @module @atlas/modules/maritime/port-call-jit
 * @see {@link docs/adr/0062-autonomous-port-call-optimization-and-jit-vessel-arrival-engine.md}
 */

import { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import {
  optimizeVoyageForJit,
  validateDcsaMilestoneSequence,
  VesselVoyageProfile,
  TerminalBerthWindow,
  PortCallMilestoneEvent,
  CO2_FACTOR_VLSFO,
  DEFAULT_EU_ETS_CARBON_PRICE_EUR,
  DEFAULT_ANCHORAGE_IDLE_FUEL_MT_PER_DAY,
  DEFAULT_BUNKER_PRICE_USD_PER_MT,
  DCSA_PORT_CALL_MILESTONES,
} from "../../scm/engines/port-call-jit-optimization.engine.js";
import {
  OPENAPI_RESULT_ENVELOPE_SCHEMA,
  buildErrorResponses,
} from "../../routes/openapi.schemas.js";

interface OptimizeVoyageBody {
  vessel: VesselVoyageProfile;
  berth: TerminalBerthWindow;
  departureTimeIso: string;
  plannedSpeedKnots?: number;
}

interface ValidateMilestonesBody {
  events: PortCallMilestoneEvent[];
}

export default async function portCallJitRoutes(
  fastify: FastifyInstance,
): Promise<void> {
  /**
   * POST /api/maritime/jit/optimize-voyage
   * Computes optimal slow steaming speed, eliminates anchorage waiting, and outputs fuel / CO2 savings.
   */
  fastify.post(
    "/optimize-voyage",
    {
      schema: {
        summary: "Optimize cruising speed for JIT port arrival",
        description:
          "Optimizes vessel cruising speed for JIT port arrival based on terminal berth availability.",
        tags: ["Maritime", "Port Call", "JIT", "Decarbonization"],
        response: {
          200: OPENAPI_RESULT_ENVELOPE_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    async (
      request: FastifyRequest<{ Body: OptimizeVoyageBody }>,
      reply: FastifyReply,
    ) => {
      const { vessel, berth, departureTimeIso, plannedSpeedKnots } =
        request.body;

      if (!vessel || !berth || !departureTimeIso) {
        return reply.code(400).send({
          success: false,
          error:
            "Missing required payload: vessel profile, berth window, or departureTimeIso.",
        });
      }

      if (vessel.distanceToPbpNm <= 0 || vessel.designSpeedKnots <= 0) {
        return reply.code(400).send({
          success: false,
          error:
            "Invalid vessel nautical parameters: distanceToPbpNm and designSpeedKnots must be positive.",
        });
      }

      const result = optimizeVoyageForJit(
        vessel,
        berth,
        departureTimeIso,
        plannedSpeedKnots,
      );
      return reply.code(200).send({
        success: true,
        data: result,
      });
    },
  );

  /**
   * POST /api/maritime/jit/milestones
   * Validates DCSA Port Call 2.0 milestone timeline integrity.
   */
  fastify.post(
    "/milestones",
    {
      schema: {
        summary: "Validate DCSA port call milestone sequence",
        description:
          "Validates DCSA Port Call 2.0 milestone chronological and sequential integrity.",
        tags: ["Maritime", "DCSA", "Milestones"],
        response: {
          200: OPENAPI_RESULT_ENVELOPE_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    async (
      request: FastifyRequest<{ Body: ValidateMilestonesBody }>,
      reply: FastifyReply,
    ) => {
      const { events } = request.body;

      if (!events || !Array.isArray(events)) {
        return reply.code(400).send({
          success: false,
          error: "Payload must contain an array of 'events'.",
        });
      }

      const report = validateDcsaMilestoneSequence(events);
      return reply.code(200).send({
        success: true,
        data: report,
      });
    },
  );

  /**
   * GET /api/maritime/jit/benchmarks
   * Returns benchmark coefficients for bunker consumption, EU ETS, and DCSA milestone definitions.
   */
  fastify.get(
    "/benchmarks",
    {
      schema: {
        summary: "List JIT benchmark constants and DCSA milestones",
        description:
          "Returns maritime JIT benchmark constants and standard DCSA milestone specifications.",
        tags: ["Maritime", "Port Call", "Benchmarks"],
        response: {
          200: OPENAPI_RESULT_ENVELOPE_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    async (_request: FastifyRequest, reply: FastifyReply) => {
      return reply.code(200).send({
        success: true,
        benchmarks: {
          co2FactorVlsfo: CO2_FACTOR_VLSFO,
          defaultEuEtsCarbonPriceEur: DEFAULT_EU_ETS_CARBON_PRICE_EUR,
          defaultAnchorageIdleFuelMtPerDay:
            DEFAULT_ANCHORAGE_IDLE_FUEL_MT_PER_DAY,
          defaultBunkerPriceUsdPerMt: DEFAULT_BUNKER_PRICE_USD_PER_MT,
          dcsaMilestones: DCSA_PORT_CALL_MILESTONES,
        },
      });
    },
  );
}

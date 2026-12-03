/**
 * @file dry-port-allocator.routes.ts
 * @description Fastify routes for Dry Port (ICD) Rail-Sea Intermodal Slot Allocator (ADR 0072).
 * @module @atlas/modules/intermodal/dry-port-allocator
 * @see {@link docs/adr/0072-autonomous-dry-port-intermodal-slot-allocator.md}
 */

import { FastifyInstance, FastifyPluginAsync } from "fastify";
import {
  DryPortIntermodalAllocatorEngine,
  DRY_PORT_HUBS,
  type RailShuttleService,
  type ContainerBookingCandidate,
} from "../../scm/engines/dry-port-intermodal-allocator.engine.js";
import {
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  buildErrorResponses,
} from "../../routes/openapi.schemas.js";

const engine = new DryPortIntermodalAllocatorEngine();

export const dryPortAllocatorRoutes: FastifyPluginAsync = async (
  app: FastifyInstance,
) => {
  /**
   * GET /api/v1/intermodal/dry-port/hubs
   * Returns list of monitored inland dry ports and terminal facilities.
   */
  app.get(
    "/hubs",
    {
      schema: {
        tags: ["Dry Port Intermodal Slot Allocator"],
        summary:
          "Returns list of dry port hubs and technical rail infrastructure",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (_request, reply) => {
      return reply.code(200).send({
        hubs: Object.values(DRY_PORT_HUBS),
      });
    },
  );

  /**
   * POST /api/v1/intermodal/dry-port/allocate-slots
   * Allocates export/import containers to rail shuttle, evaluating vessel cut-off buffers.
   */
  app.post<{
    Body: {
      shuttleService: RailShuttleService;
      candidates: ContainerBookingCandidate[];
    };
  }>(
    "/allocate-slots",
    {
      schema: {
        tags: ["Dry Port Intermodal Slot Allocator"],
        summary:
          "Allocates container roster to rail shuttle and evaluates maritime closing cut-offs",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      const { shuttleService, candidates } = request.body || {};

      if (!shuttleService || !Array.isArray(candidates)) {
        return reply.code(400).send({
          error:
            "Missing required parameters: shuttleService, candidates (array)",
        });
      }

      try {
        const result = engine.allocateShuttleSlots(shuttleService, candidates);
        return reply.code(200).send(result);
      } catch (err) {
        request.log.error({ err }, "Allocation failed");
        return reply.code(400).send({
          error: err instanceof Error ? err.message : "Allocation failed",
        });
      }
    },
  );
};

export default dryPortAllocatorRoutes;
